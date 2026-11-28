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
#include <math.h>
#include <stdio.h>
#include <string.h>

OBS_DECLARE_MODULE()
OBS_MODULE_USE_DEFAULT_LOCALE("sound-visualizer", "en-US")

#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif

#define FFT_SIZE 2048  /* FFTの窓サイズ（48kHzで約43ms） */
#define RING_SIZE 8192 /* 音声サンプルのリングバッファ */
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
	uint64_t last_frames;
	char *settings_json; /* ページに送る設定 */
	bool settings_dirty;

	char *last_audio;        /* 最後に送った音の数値（設定画面のプレビュー用） */
	uint64_t watch_until_ns; /* 設定画面がプレビューを見ている間は、映っていなくても解析する */

	float settings_timer; /* 設定を定期的に送り直すためのタイマー */
	float age;            /* 作られてからの秒数 */

	uint32_t width, height;

	/* FFT用の作業領域 */
	float re[FFT_SIZE], im[FFT_SIZE], window[FFT_SIZE];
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

/* 解析して、帯域ごとの強さ（0〜1000の整数）・低音の強さ・全体の音量をページに送る */
static void analyze_and_send(struct viz *v)
{
	pthread_mutex_lock(&v->mutex);
	uint64_t frames = v->total_frames;
	bool fresh = frames != v->last_frames;
	if (fresh) {
		size_t pos = v->ring_pos;
		for (int i = 0; i < FFT_SIZE; i++) {
			size_t idx = (pos + RING_SIZE - FFT_SIZE + i) % RING_SIZE;
			v->re[i] = v->ring[idx];
		}
	}
	pthread_mutex_unlock(&v->mutex);
	if (!fresh)
		return; /* 新しい音が届いていない（ページ側でなめらかにつなぐ） */
	v->last_frames = frames;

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

	dstr_catf(&js, "],\"k\":%.1f,\"l\":%.1f}", kick_db, level_db);
	if (obs_source_showing(v->self))
		send_event(v, "avAudio", js.array);

	pthread_mutex_lock(&v->mutex);
	bfree(v->last_audio);
	v->last_audio = bstrdup(js.array);
	pthread_mutex_unlock(&v->mutex);
	dstr_free(&js);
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

/* OBSの色（0xAABBGGRR）→ "#rrggbb" */
static void color_hex(uint32_t c, char out[8])
{
	snprintf(out, 8, "#%02x%02x%02x", c & 0xff, (c >> 8) & 0xff, (c >> 16) & 0xff);
}

static void put_color(obs_data_t *dst, obs_data_t *src, const char *key)
{
	char hex[8];
	color_hex((uint32_t)obs_data_get_int(src, key), hex);
	obs_data_set_string(dst, key, hex);
}

/* ページに渡す設定（データだけ。コードは渡さない） */
static char *build_settings_json(obs_data_t *s)
{
	obs_data_t *o = obs_data_create();

	static const char *strings[] = {"style", "theme", "cfill", "bshape", "oshape", "fshape", "quality", "wreact", "image"};
	for (size_t i = 0; i < sizeof(strings) / sizeof(strings[0]); i++)
		obs_data_set_string(o, strings[i], obs_data_get_string(s, strings[i]));

	static const char *doubles[] = {"intensity", "smooth", "drop", "glow", "gain", "izoom", "ix", "iy"};
	for (size_t i = 0; i < sizeof(doubles) / sizeof(doubles[0]); i++)
		obs_data_set_double(o, doubles[i], obs_data_get_double(s, doubles[i]));

	static const char *ints[] = {"count", "layers"};
	for (size_t i = 0; i < sizeof(ints) / sizeof(ints[0]); i++)
		obs_data_set_int(o, ints[i], obs_data_get_int(s, ints[i]));

	static const char *bools[] = {"mirror", "peaks", "spin", "orim", "ohole", "pline", "pshadow", "calm"};
	for (size_t i = 0; i < sizeof(bools) / sizeof(bools[0]); i++)
		obs_data_set_bool(o, bools[i], obs_data_get_bool(s, bools[i]));

	put_color(o, s, "color1");
	put_color(o, s, "color2");
	put_color(o, s, "pcolor");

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

static void viz_defaults(obs_data_t *s)
{
	obs_data_set_default_string(s, "audio_source", "");
	obs_data_set_default_int(s, "width", 1280);
	obs_data_set_default_int(s, "height", 720);

	obs_data_set_default_string(s, "style", "neon");
	obs_data_set_default_string(s, "theme", "bars");
	/* 色は 0xAABBGGRR（#4ac0ff / #ff6ec7 / #ffffff） */
	obs_data_set_default_int(s, "color1", 0xFFFFC04A);
	obs_data_set_default_int(s, "color2", 0xFFC76EFF);
	obs_data_set_default_string(s, "cfill", "grad");

	obs_data_set_default_double(s, "gain", 1.0);
	obs_data_set_default_double(s, "intensity", 1.0);
	obs_data_set_default_double(s, "smooth", 0.4);
	obs_data_set_default_double(s, "drop", 0.7);
	obs_data_set_default_double(s, "glow", 0.7);
	obs_data_set_default_int(s, "count", 64);
	obs_data_set_default_int(s, "layers", 3);
	obs_data_set_default_bool(s, "peaks", true);
	obs_data_set_default_bool(s, "mirror", false);

	obs_data_set_default_string(s, "bshape", "");
	obs_data_set_default_string(s, "fshape", "square");
	obs_data_set_default_string(s, "oshape", "arcs");
	obs_data_set_default_bool(s, "spin", true);
	obs_data_set_default_bool(s, "orim", true);
	obs_data_set_default_string(s, "image", "");
	obs_data_set_default_double(s, "izoom", 1.0);
	obs_data_set_default_double(s, "ix", 0.0);
	obs_data_set_default_double(s, "iy", 0.0);
	obs_data_set_default_string(s, "wreact", "drops");
	obs_data_set_default_bool(s, "calm", false);

	obs_data_set_default_bool(s, "pline", true);
	obs_data_set_default_int(s, "pcolor", 0xFFFFFFFF);
	obs_data_set_default_bool(s, "pshadow", false);

	obs_data_set_default_string(s, "quality", "mid");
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
	bfree(v->last_audio);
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
char *av_copy_audio_json(void *data)
{
	struct viz *v = data;
	pthread_mutex_lock(&v->mutex);
	v->watch_until_ns = os_gettime_ns() + 1500000000ULL; /* 1.5秒は、映っていなくても解析を続ける */
	char *json = v->last_audio ? bstrdup(v->last_audio) : NULL;
	pthread_mutex_unlock(&v->mutex);
	return json;
}

void obs_module_unload(void)
{
	av_settings_window_shutdown();
}

bool obs_module_load(void)
{
	obs_register_source(&viz_source_info);
	av_settings_window_init();
	blog(LOG_INFO, "[sound-visualizer] loaded");
	return true;
}
