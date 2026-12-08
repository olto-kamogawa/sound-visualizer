/*
 * OBS Audio Visualizer
 *
 * 選んだ音声ソースの音を解析し、その数値を「内部のブラウザ」に送って描画するソース。
 *
 * ・描画は、プラグインに同梱した web/plugin.html（engine.js）が行う。
 *   このソースは非公開のブラウザソースを1つ持ち、その映像をそのまま表示する。
 * ・内部のブラウザは「OBSへのアクセスなし」に固定し、同梱のファイル以外は開かない。
 * ・プラグイン → ページ へは、音の数値と設定（JSON）を一方通行で送るだけ。
 *   ページからOBSを操作する経路はない。
 */

#include <obs-module.h>
#include <util/threading.h>
#include <util/dstr.h>
#include <util/platform.h>
#include "settings-window.h"
#include "schema.h"
#include <math.h>
#include <stdio.h>
#include <string.h>

OBS_DECLARE_MODULE()
OBS_MODULE_USE_DEFAULT_LOCALE("sound-visualizer", "en-US")

#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif

#define FFT_SIZE 2048  /* FFTの窓サイズ（48kHzで約43ms） */
#define RING_SIZE 32768 /* 音声サンプルのリングバッファ */
#define HOP 1024        /* 1024サンプル進むごとに1回解析する（48kHzで約47回/秒） */
#define MAX_HOPS 16     /* 一度にさかのぼって解析する最大数（約0.34秒ぶん） */
#define RECENT 32       /* 設定画面のプレビュー用に取っておく、直近の解析結果の数（約0.7秒ぶん） */
#define BINS 96        /* ページに送る帯域の数（engine.js と同じ） */
#define LO_HZ 40.0f
#define HI_HZ 16000.0f
#define KICK_LO_HZ 40.0f  /* キック検出に使う低音の範囲 */
#define KICK_HI_HZ 130.0f
#define TILT_DB_PER_OCT 3.0f /* 高音ほど小さく見える分を補う（1kHz基準） */

struct viz {
	obs_source_t *self;
	obs_source_t *browser; /* 描画用の非公開ブラウザソース */
	bool child_added;

	/* 音を拾う対象のソース */
	obs_weak_source_t *target;
	char *target_name;
	char *pending_name; /* update() から tick へ渡す新しい名前 */
	bool attached;
	float retry_timer;

	/* 音声スレッドと描画スレッドで共有するデータ（mutexで保護） */
	pthread_mutex_t mutex;
	float ring[RING_SIZE];
	size_t ring_pos;
	uint64_t total_frames;
	uint64_t last_frames; /* ここまで解析した（サンプル数） */
	char *settings_json; /* ページに送る設定 */
	bool settings_dirty;

	char *recent[RECENT];    /* 直近の解析結果（設定画面のプレビュー用。OBSの画面と同じものを全部渡す） */
	uint64_t recent_seq;     /* これまでに解析した数（recent[seq % RECENT] が最新） */
	uint64_t watch_until_ns; /* 設定画面がプレビューを見ている間は、映っていなくても解析する */

	float settings_timer; /* 設定を定期的に送り直すためのタイマー */
	float age;            /* 作られてからの秒数 */

	uint32_t width, height;

	/* FFT用の作業領域 */
	float re[FFT_SIZE], im[FFT_SIZE], window[FFT_SIZE];
	float work[MAX_HOPS * HOP + FFT_SIZE]; /* 解析する範囲の音をリングバッファから写したもの */
	float mag[FFT_SIZE / 2 + 1];
};

/* ---------- FFT（基数2・インプレース） ---------- */

static void fft(float *re, float *im, int n)
{
	for (int i = 1, j = 0; i < n; i++) {
		int bit = n >> 1;
		for (; j & bit; bit >>= 1)
			j ^= bit;
		j ^= bit;
		if (i < j) {
			float t = re[i];
			re[i] = re[j];
			re[j] = t;
			t = im[i];
			im[i] = im[j];
			im[j] = t;
		}
	}

	for (int len = 2; len <= n; len <<= 1) {
		float ang = (float)(-2.0 * M_PI / len);
		float wr = cosf(ang), wi = sinf(ang);
		for (int i = 0; i < n; i += len) {
			float cr = 1.0f, ci = 0.0f;
			for (int k = 0; k < len / 2; k++) {
				int a = i + k, b = i + k + len / 2;
				float xr = re[b] * cr - im[b] * ci;
				float xi = re[b] * ci + im[b] * cr;
				re[b] = re[a] - xr;
				im[b] = im[a] - xi;
				re[a] += xr;
				im[a] += xi;
				float t = cr * wr - ci * wi;
				ci = cr * wi + ci * wr;
				cr = t;
			}
		}
	}
}

/* ---------- 音声の受け取り ---------- */

static void audio_cb(void *param, obs_source_t *src, const struct audio_data *audio, bool muted)
{
	struct viz *v = param;
	UNUSED_PARAMETER(src);

	const float *l = (const float *)audio->data[0];
	const float *r = (const float *)audio->data[1];
	if (!l)
		return;

	pthread_mutex_lock(&v->mutex);
	for (uint32_t i = 0; i < audio->frames; i++) {
		float s = r ? (l[i] + r[i]) * 0.5f : l[i];
		v->ring[v->ring_pos] = muted ? 0.0f : s;
		v->ring_pos = (v->ring_pos + 1) % RING_SIZE;
	}
	v->total_frames += audio->frames;
	pthread_mutex_unlock(&v->mutex);
}

static void detach(struct viz *v)
{
	if (v->target) {
		obs_source_t *s = obs_weak_source_get_source(v->target);
		if (s) {
			obs_source_remove_audio_capture_callback(s, audio_cb, v);
			obs_source_release(s);
		}
		obs_weak_source_release(v->target);
		v->target = NULL;
	}
	v->attached = false;
}

static void try_attach(struct viz *v)
{
	if (v->attached || !v->target_name || !*v->target_name)
		return;

	obs_source_t *s = obs_get_source_by_name(v->target_name);
	if (!s)
		return;
	if (s == v->self) {
		obs_source_release(s);
		return;
	}

	v->target = obs_source_get_weak_source(s);
	obs_source_add_audio_capture_callback(s, audio_cb, v);
	obs_source_release(s);
	v->attached = true;
}

/* ソースの付け替え・消えたソースの再接続（描画スレッドから呼ぶ） */
static void maintain_target(struct viz *v, float seconds)
{
	pthread_mutex_lock(&v->mutex);
	char *pending = v->pending_name;
	v->pending_name = NULL;
	pthread_mutex_unlock(&v->mutex);

	if (pending) {
		detach(v);
		bfree(v->target_name);
		v->target_name = pending;
		v->retry_timer = 0.0f;
	}

	v->retry_timer -= seconds;
	if (v->retry_timer > 0.0f)
		return;
	v->retry_timer = 1.0f;

	if (v->attached) {
		obs_source_t *s = obs_weak_source_get_source(v->target);
		if (s)
			obs_source_release(s);
		else
			detach(v); /* 対象が削除された → 次回また探す */
	} else {
		try_attach(v);
	}
}

/* ---------- ページへの送信 ---------- */

static void send_event(struct viz *v, const char *name, const char *json)
{
	if (!v->browser)
		return;
	proc_handler_t *ph = obs_source_get_proc_handler(v->browser);
	if (!ph)
		return;
	calldata_t cd = {0};
	calldata_set_string(&cd, "eventName", name);
	calldata_set_string(&cd, "jsonString", json);
	proc_handler_call(ph, "javascript_event", &cd);
	calldata_free(&cd);
}

/* 音 1つぶん（FFT_SIZE サンプル、samples の最後が時刻 t 秒）を解析して、
 * 帯域ごとの強さ（0〜1000の整数）・低音の強さ・全体の音量・時刻をページに送る */
static void analyze_frame(struct viz *v, const float *samples, double t)
{
	for (int i = 0; i < FFT_SIZE; i++)
		v->re[i] = samples[i];

	/* 全体の音量（RMS） */
	double sq = 0.0;
	for (int i = 0; i < FFT_SIZE; i++) {
		sq += (double)v->re[i] * v->re[i];
		v->re[i] *= v->window[i];
		v->im[i] = 0.0f;
	}
	float level_db = 10.0f * log10f((float)(sq / FFT_SIZE) + 1e-12f);

	fft(v->re, v->im, FFT_SIZE);
	for (int k = 0; k <= FFT_SIZE / 2; k++)
		v->mag[k] = sqrtf(v->re[k] * v->re[k] + v->im[k] * v->im[k]) * 4.0f / FFT_SIZE;

	float sr = (float)audio_output_get_sample_rate(obs_get_audio());
	if (sr <= 0.0f)
		sr = 48000.0f;
	float hi_hz = fminf(HI_HZ, sr * 0.5f);
	float hz_to_bin = FFT_SIZE / sr;

	/* キック用：低音の範囲のエネルギー */
	double kick_e = 0.0;
	int k_lo = (int)ceilf(KICK_LO_HZ * hz_to_bin), k_hi = (int)floorf(KICK_HI_HZ * hz_to_bin);
	for (int k = k_lo; k <= k_hi && k <= FFT_SIZE / 2; k++)
		kick_e += (double)v->mag[k] * v->mag[k];
	float kick_db = 10.0f * log10f((float)kick_e + 1e-12f);

	struct dstr js = {0};
	dstr_reserve(&js, 768);
	dstr_cat(&js, "{\"b\":[");

	for (int b = 0; b < BINS; b++) {
		/* 周波数を対数で区切る（低音〜高音を均等に見せる） */
		float f0 = LO_HZ * powf(hi_hz / LO_HZ, (float)b / BINS);
		float f1 = LO_HZ * powf(hi_hz / LO_HZ, (float)(b + 1) / BINS);
		float k0f = f0 * hz_to_bin;
		float k1f = f1 * hz_to_bin;
		float peak = 0.0f;

		if (k1f - k0f < 1.0f) {
			/* 帯域が解析の1マスより狭い（低音側）→ 隣のマスと補間 */
			float kf = sqrtf(f0 * f1) * hz_to_bin;
			int k = (int)kf;
			float t = kf - (float)k;
			if (k >= FFT_SIZE / 2) {
				k = FFT_SIZE / 2 - 1;
				t = 1.0f;
			}
			peak = v->mag[k] * (1.0f - t) + v->mag[k + 1] * t;
		} else {
			int k0 = (int)ceilf(k0f);
			int k1 = (int)floorf(k1f);
			if (k1 > FFT_SIZE / 2)
				k1 = FFT_SIZE / 2;
			for (int k = k0; k <= k1; k++)
				peak = fmaxf(peak, v->mag[k]);
		}

		/* dBにして、高音を少し持ち上げ、-65dB〜-10dB を 0〜1000 に */
		float fc = sqrtf(f0 * f1);
		float db = 20.0f * log10f(peak + 1e-9f) + TILT_DB_PER_OCT * log2f(fc / 1000.0f);
		float val = (db + 65.0f) / 55.0f;
		int iv = (int)(fminf(fmaxf(val, 0.0f), 1.0f) * 1000.0f + 0.5f);
		dstr_catf(&js, b ? ",%d" : "%d", iv);
	}

	dstr_catf(&js, "],\"k\":%.1f,\"l\":%.1f,\"t\":%.4f}", kick_db, level_db, t);
	if (obs_source_showing(v->self))
		send_event(v, "avAudio", js.array);

	pthread_mutex_lock(&v->mutex);
	v->recent_seq++;
	char **slot = &v->recent[v->recent_seq % RECENT];
	bfree(*slot);
	*slot = js.array; /* 中身はそのまま預ける */
	pthread_mutex_unlock(&v->mutex);
}

/*
 * 前回から新しく届いた音を、HOP サンプルごとに順番に解析して送る。
 * 音はOBSの中で 0.1秒ぶんずつなど、まとめて届くことがあるので、
 * 「最新の1つだけ」ではなく、届いた全部を等間隔に解析する（キックの取りこぼしとタイミングのムラを防ぐ）。
 */
static void analyze_and_send(struct viz *v)
{
	pthread_mutex_lock(&v->mutex);
	uint64_t total = v->total_frames;
	uint64_t done = v->last_frames;
	const uint64_t backlog = (uint64_t)MAX_HOPS * HOP;
	if (done > total || total - done > backlog)
		done = total > backlog ? total - backlog : 0; /* 久しぶり・付け替え直後 → 直近だけ */
	if (done < FFT_SIZE - HOP)
		done = FFT_SIZE - HOP; /* 最初の窓がそろうまで待つ */
	int hops = total > done ? (int)((total - done) / HOP) : 0;
	if (hops <= 0) {
		pthread_mutex_unlock(&v->mutex);
		return;
	}
	/* 解析する範囲 [start, end) をまとめて写す（長さは最大 MAX_HOPS*HOP + FFT_SIZE - HOP） */
	uint64_t end = done + (uint64_t)hops * HOP;
	uint64_t start = done + HOP - FFT_SIZE;
	size_t len = (size_t)(end - start);
	for (size_t i = 0; i < len; i++) {
		size_t back = (size_t)(total - (start + i)); /* 最新から何サンプル前か（1〜） */
		v->work[i] = v->ring[(v->ring_pos + RING_SIZE - back) % RING_SIZE];
	}
	v->last_frames = end;
	pthread_mutex_unlock(&v->mutex);

	double sr = (double)audio_output_get_sample_rate(obs_get_audio());
	if (sr <= 0.0)
		sr = 48000.0;
	for (int h = 0; h < hops; h++) {
		uint64_t e = done + (uint64_t)(h + 1) * HOP; /* この回の終わりのサンプル */
		analyze_frame(v, v->work + (size_t)(e - FFT_SIZE - start), (double)e / sr);
	}
}

static void send_settings_if_needed(struct viz *v, float seconds)
{
	v->settings_timer -= seconds;
	pthread_mutex_lock(&v->mutex);
	bool due = v->settings_dirty || v->settings_timer <= 0.0f;
	char *json = due && v->settings_json ? bstrdup(v->settings_json) : NULL;
	v->settings_dirty = false;
	pthread_mutex_unlock(&v->mutex);

	if (!due)
		return;
	/* ページの読み込み直後に取りこぼさないよう、最初の数秒は細かく送り直す */
	v->settings_timer = v->age < 4.0f ? 0.25f : 1.0f;
	if (json) {
		send_event(v, "avSettings", json);
		bfree(json);
	}
}

static void viz_tick(void *data, float seconds)
{
	struct viz *v = data;
	v->age += seconds;

	if (v->browser && !v->child_added)
		v->child_added = obs_source_add_active_child(v->self, v->browser);

	maintain_target(v, seconds);

	/* 画面に映っておらず、設定画面も見ていないときは何もしない（ムダな処理をしない） */
	bool showing = obs_source_showing(v->self);
	pthread_mutex_lock(&v->mutex);
	bool watched = os_gettime_ns() < v->watch_until_ns;
	pthread_mutex_unlock(&v->mutex);
	if (!showing && !watched)
		return;

	if (showing)
		send_settings_if_needed(v, seconds);
	analyze_and_send(v);
}

static void viz_render(void *data, gs_effect_t *effect)
{
	struct viz *v = data;
	UNUSED_PARAMETER(effect);
	if (v->browser)
		obs_source_video_render(v->browser);
}

static void viz_enum_sources(void *data, obs_source_enum_proc_t cb, void *param)
{
	struct viz *v = data;
	if (v->browser)
		cb(v->self, v->browser, param);
}

/* ---------- 設定 ---------- */

/* ページに渡す設定（データだけ。コードは渡さない）。項目は schema.js の一覧のうち page のもの */
static char *build_settings_json(obs_data_t *s)
{
	obs_data_t *o = obs_data_create();
	char hex[8];
	for (size_t i = 0; i < av_schema_count(); i++) {
		const struct av_key *k = av_schema_at(i);
		if (!k->page)
			continue;
		switch (k->type) {
		case AV_NUMBER:
			obs_data_set_double(o, k->key, obs_data_get_double(s, k->key));
			break;
		case AV_INT:
			obs_data_set_int(o, k->key, obs_data_get_int(s, k->key));
			break;
		case AV_BOOL:
			obs_data_set_bool(o, k->key, obs_data_get_bool(s, k->key));
			break;
		case AV_COLOR:
			/* まだ決まっていない色（例：ネオンの縁の光の色＝本体と同じ色）は空で渡す。黒にしない（2.0） */
			if (k->optional && !obs_data_has_user_value(s, k->key)) {
				obs_data_set_string(o, k->key, "");
				break;
			}
			av_color_hex(obs_data_get_int(s, k->key), hex);
			obs_data_set_string(o, k->key, hex);
			break;
		default:
			obs_data_set_string(o, k->key, obs_data_get_string(s, k->key));
			break;
		}
	}
	char *json = bstrdup(obs_data_get_json(o));
	obs_data_release(o);
	return json;
}

static void apply_browser_size(struct viz *v)
{
	if (!v->browser)
		return;
	obs_data_t *bs = obs_data_create();
	obs_data_set_int(bs, "width", v->width);
	obs_data_set_int(bs, "height", v->height);
	obs_source_update(v->browser, bs);
	obs_data_release(bs);
}

static void viz_update(void *data, obs_data_t *settings)
{
	struct viz *v = data;

	const char *name = obs_data_get_string(settings, "audio_source");
	char *json = build_settings_json(settings);

	pthread_mutex_lock(&v->mutex);
	bfree(v->pending_name);
	v->pending_name = bstrdup(name ? name : "");
	bfree(v->settings_json);
	v->settings_json = json;
	v->settings_dirty = true;
	pthread_mutex_unlock(&v->mutex);

	uint32_t w = (uint32_t)obs_data_get_int(settings, "width");
	uint32_t h = (uint32_t)obs_data_get_int(settings, "height");
	if (w != v->width || h != v->height) {
		v->width = w;
		v->height = h;
		apply_browser_size(v);
	}
}

/* 初期値は schema.js の一覧から */
static void viz_defaults(obs_data_t *s)
{
	long long c;
	for (size_t i = 0; i < av_schema_count(); i++) {
		const struct av_key *k = av_schema_at(i);
		switch (k->type) {
		case AV_NUMBER:
			obs_data_set_default_double(s, k->key, k->def_num);
			break;
		case AV_INT:
			obs_data_set_default_int(s, k->key, (long long)k->def_num);
			break;
		case AV_BOOL:
			obs_data_set_default_bool(s, k->key, k->def_bool);
			break;
		case AV_COLOR:
			/* 「自分の色」のように、まだ決まっていない色は初期値を持たない */
			if (av_parse_hex_color(k->def_str, &c))
				obs_data_set_default_int(s, k->key, c);
			break;
		default:
			obs_data_set_default_string(s, k->key, k->def_str ? k->def_str : "");
			break;
		}
	}
}

/* ---------- 前の版（1.x）で作った設定の引き継ぎ（2.0） ----------
 * OBSは「初期値のまま」の項目を保存しない。2.0 で初期値を変えた項目は、前の版で作ったビジュアライザーを
 * 読み込むと見た目が勝手に変わってしまうので、前の版の値を書き込んでおく（前と同じ見た目のまま）。
 * どの版の設定かは SETTINGS_VER_KEY で見分ける（設定画面には出さない、プラグインだけの印）。
 *  ・新しく作ったビジュアライザー：保存するとき（viz_save）に印を付ける
 *  ・保存してあったビジュアライザー：読み込むとき（viz_load）に印がなければ前の版の設定として引き継ぐ */
#define SETTINGS_VER_KEY "sv_settings_ver"
#define SETTINGS_VER 2

void av_mark_settings_current(obs_data_t *s)
{
	obs_data_set_int(s, SETTINGS_VER_KEY, SETTINGS_VER);
}

static void migrate_from_v1(obs_data_t *s)
{
	/* 上下対称（mirror：オン・オフ）→ 出し方（bdir：上側・上下対称・下側） */
	if (obs_data_has_user_value(s, "mirror")) {
		if (!obs_data_has_user_value(s, "bdir"))
			obs_data_set_string(s, "bdir", obs_data_get_bool(s, "mirror") ? "mirror" : "up");
		obs_data_erase(s, "mirror");
	}
	/* 2.0 で初期値を変えた項目は、1.x の初期値のままにする */
	if (!obs_data_has_user_value(s, "drop"))
		obs_data_set_double(s, "drop", 0.7); /* サビの派手さ（2.0 の初期値はオフ） */
	if (!obs_data_has_user_value(s, "calm"))
		obs_data_set_bool(s, "calm", false); /* 光の点滅：1.x はオン（2.0 の初期値はオフ） */
	else if (obs_data_get_bool(s, "calm") && !obs_data_has_user_value(s, "kbounce"))
		obs_data_set_double(s, "kbounce", 0.0); /* 1.x の「点滅をおさえる」は弾む動きも止めていた（2.0 は光る演出だけ止める）→ 弾む強さ 0 */
	if (!obs_data_has_user_value(s, "kflash"))
		obs_data_set_double(s, "kflash", 1.0); /* キックで光る：1.x は標準の強さで光っていた（2.0 の初期値はオフ） */
	if (!obs_data_has_user_value(s, "wreact"))
		obs_data_set_string(s, "wreact", "drops"); /* ウェーブのリズムへの反応（2.0 の初期値は波動） */
	/* オービットの「バー」「ライン」のピークは 2.0 で新しく描くようになった（1.x はスイッチがあっても出なかった）→ 出さない */
	if (strcmp(obs_data_get_string(s, "theme"), "orbit") == 0) {
		const char *os = obs_data_get_string(s, "oshape");
		if (strcmp(os, "bars") == 0 || strcmp(os, "line") == 0)
			obs_data_set_bool(s, "peaks", false);
	}
	/* 描画品質の「高品質」はなくなった → 標準 */
	if (strcmp(obs_data_get_string(s, "quality"), "high") == 0)
		obs_data_set_string(s, "quality", "mid");
}

static void viz_load(void *data, obs_data_t *settings)
{
	if (obs_data_get_int(settings, SETTINGS_VER_KEY) >= SETTINGS_VER)
		return;
	migrate_from_v1(settings);
	av_mark_settings_current(settings);
	blog(LOG_INFO, "[sound-visualizer] 前の版の設定を引き継ぎました（%s）", obs_source_get_name(((struct viz *)data)->self));
	viz_update(data, settings);
}

static void viz_save(void *data, obs_data_t *settings)
{
	UNUSED_PARAMETER(data);
	if (!obs_data_has_user_value(settings, SETTINGS_VER_KEY))
		av_mark_settings_current(settings);
}

static void list_add_unique(obs_property_t *list, const char *name)
{
	if (!name || !*name)
		return;
	size_t count = obs_property_list_item_count(list);
	for (size_t i = 0; i < count; i++) {
		const char *s = obs_property_list_item_string(list, i);
		if (s && strcmp(s, name) == 0)
			return;
	}
	obs_property_list_add_string(list, name, name);
}

static bool enum_audio_source(void *param, obs_source_t *src)
{
	if (obs_source_get_output_flags(src) & OBS_SOURCE_AUDIO)
		list_add_unique(param, obs_source_get_name(src));
	return true;
}

static bool open_settings_clicked(obs_properties_t *props, obs_property_t *p, void *data)
{
	UNUSED_PARAMETER(props);
	UNUSED_PARAMETER(p);
	struct viz *v = data;
	av_settings_window_open(obs_source_get_uuid(v->self));
	return false;
}

#define T(x) obs_module_text(x)

/* OBS標準のプロパティ画面：見た目の設定は専用の設定画面で行う */
static obs_properties_t *viz_properties(void *data)
{
	UNUSED_PARAMETER(data);
	obs_properties_t *props = obs_properties_create();

	obs_properties_add_button(props, "open_settings", T("OpenSettings"), open_settings_clicked);

	obs_property_t *p = obs_properties_add_list(props, "audio_source", T("AudioSource"), OBS_COMBO_TYPE_LIST,
						    OBS_COMBO_FORMAT_STRING);
	obs_property_list_add_string(p, T("None"), "");
	for (uint32_t ch = 1; ch <= 6; ch++) {
		obs_source_t *s = obs_get_output_source(ch);
		if (s) {
			list_add_unique(p, obs_source_get_name(s));
			obs_source_release(s);
		}
	}
	obs_enum_sources(enum_audio_source, p);

	obs_properties_add_text(props, "hint", T("PropsHint"), OBS_TEXT_INFO);
	return props;
}

/* ---------- ソースの生成・破棄 ---------- */

static const char *viz_get_name(void *unused)
{
	UNUSED_PARAMETER(unused);
	return obs_module_text("Name");
}

static obs_source_t *create_browser(uint32_t width, uint32_t height)
{
	char *page = obs_module_file("web/plugin.html");
	if (!page) {
		blog(LOG_WARNING, "[sound-visualizer] web/plugin.html が見つかりません");
		return NULL;
	}

	obs_data_t *bs = obs_data_create();
	obs_data_set_bool(bs, "is_local_file", true); /* 同梱のファイルだけを開く（外部URLは使わない） */
	obs_data_set_string(bs, "local_file", page);
	obs_data_set_int(bs, "width", width);
	obs_data_set_int(bs, "height", height);
	obs_data_set_int(bs, "webpage_control_level", 0); /* OBSへのアクセスなし */
	obs_data_set_bool(bs, "reroute_audio", false);
	obs_data_set_bool(bs, "shutdown", false);
	obs_data_set_bool(bs, "restart_when_active", false);
	obs_data_set_string(bs, "css", "body { background-color: rgba(0, 0, 0, 0); margin: 0; overflow: hidden; }");

	obs_source_t *b = obs_source_create_private("browser_source", "sound-visualizer-renderer", bs);
	obs_data_release(bs);
	bfree(page);

	if (!b)
		blog(LOG_WARNING, "[sound-visualizer] ブラウザソースを作れませんでした（obs-browser が無効？）");
	return b;
}

static void *viz_create(obs_data_t *settings, obs_source_t *source)
{
	struct viz *v = bzalloc(sizeof(struct viz));
	v->self = source;
	pthread_mutex_init(&v->mutex, NULL);

	for (int i = 0; i < FFT_SIZE; i++)
		v->window[i] = 0.5f * (1.0f - cosf((float)(2.0 * M_PI * i / (FFT_SIZE - 1))));

	v->width = (uint32_t)obs_data_get_int(settings, "width");
	v->height = (uint32_t)obs_data_get_int(settings, "height");
	v->browser = create_browser(v->width, v->height);

	viz_update(v, settings);
	return v;
}

static void viz_destroy(void *data)
{
	struct viz *v = data;
	detach(v);
	if (v->browser) {
		if (v->child_added)
			obs_source_remove_active_child(v->self, v->browser);
		obs_source_release(v->browser);
	}
	pthread_mutex_destroy(&v->mutex);
	bfree(v->target_name);
	bfree(v->pending_name);
	bfree(v->settings_json);
	for (int i = 0; i < RECENT; i++)
		bfree(v->recent[i]);
	bfree(v);
}

static uint32_t viz_width(void *data)
{
	return ((struct viz *)data)->width;
}

static uint32_t viz_height(void *data)
{
	return ((struct viz *)data)->height;
}

static struct obs_source_info viz_source_info = {
	.id = "audio_visualizer_source", /* 作成済みのソースが使えなくならないよう、IDは最初のまま */
	.type = OBS_SOURCE_TYPE_INPUT,
	.output_flags = OBS_SOURCE_VIDEO | OBS_SOURCE_CUSTOM_DRAW | OBS_SOURCE_SRGB,
	.get_name = viz_get_name,
	.create = viz_create,
	.destroy = viz_destroy,
	.update = viz_update,
	.load = viz_load,
	.save = viz_save,
	.get_defaults = viz_defaults,
	.get_properties = viz_properties,
	.get_width = viz_width,
	.get_height = viz_height,
	.video_tick = viz_tick,
	.video_render = viz_render,
	.enum_active_sources = viz_enum_sources,
	.enum_all_sources = viz_enum_sources,
	.icon_type = OBS_ICON_TYPE_AUDIO_OUTPUT,
};

/* ---------- 設定画面（settings-window.cpp）から使う ---------- */

const char *av_source_id(void)
{
	return viz_source_info.id;
}

/* プレビュー用：最後に解析した音の数値（JSON）。呼んだ側が bfree する */
char *av_copy_audio_json(void *data, uint64_t *seq)
{
	struct viz *v = data;
	pthread_mutex_lock(&v->mutex);
	v->watch_until_ns = os_gettime_ns() + 1500000000ULL; /* 1.5秒は、映っていなくても解析を続ける */
	uint64_t last = v->recent_seq;
	uint64_t from = *seq;
	if (from > last || last - from > RECENT)
		from = last > RECENT ? last - RECENT : 0; /* 初めて・久しぶり → 取っておいた分だけ */
	char *json = NULL;
	if (last > from) {
		struct dstr js = {0};
		dstr_cat(&js, "[");
		for (uint64_t i = from + 1; i <= last; i++) {
			const char *f = v->recent[i % RECENT];
			if (!f)
				continue;
			if (js.len > 1)
				dstr_cat(&js, ",");
			dstr_cat(&js, f);
		}
		dstr_cat(&js, "]");
		json = js.array;
	}
	*seq = last;
	pthread_mutex_unlock(&v->mutex);
	return json;
}

void obs_module_unload(void)
{
	av_settings_window_shutdown();
	av_schema_free();
}

bool obs_module_load(void)
{
	av_schema_load(); /* 設定項目の一覧（読めなくてもソースは使える。初期値なしで動く） */
	obs_register_source(&viz_source_info);
	av_settings_window_init();
	blog(LOG_INFO, "[sound-visualizer] loaded");
	return true;
}
