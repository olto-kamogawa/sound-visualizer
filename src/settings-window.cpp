/*
 * オーディオビジュアライザーの設定画面（OBSの中に開く別ウインドウ）
 *
 * ・中身は、プラグインに同梱した web/panel.html（OBSのブラウザ部品 QCef で表示）
 * ・パネル → プラグイン : ページのタイトルに「AV:番号:JSON」を入れて知らせる
 *   受け付けるのは決まった命令（hello / select / set / reset / pickImage）だけ。
 *   set で届いた値は、決まった設定項目・型・範囲だけを受け付ける（それ以外は捨てる）。
 * ・プラグイン → パネル : window.AVHost.receive(JSON) を呼ぶ
 * ・パネルからOBSを操作する経路はない（このウインドウは、ビジュアライザーの設定を書き換えるだけ）
 */

#include <obs-module.h>
#include <obs-frontend-api.h>
#include <util/platform.h>

#include <QCloseEvent>
#include <QDialog>
#include <QEvent>
#include <QFileDialog>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QMessageBox>
#include <QPointer>
#include <QScreen>
#include <QTimer>
#include <QUrl>
#include <QVBoxLayout>

#include <cmath>
#include <cstring>
#include <set>
#include <string>
#include <vector>

#include "browser-panel.hpp"
#include "plugin-support.h"
#include "settings-window.h"
#include "schema.h"

/* ---------- 設定項目の決まり ----------
 * 受け付ける項目・型・範囲は data/web/schema.js の一覧（schema.h）で決まる。
 * 一覧に無い項目・範囲外の値は受け付けない。
 * スタイルと形（id）は、今後のアップデートで増やせるよう、名前の形（英小文字・数字・-・_ の32文字以内）だけを確認する。
 * 知らない名前が来ても、描画側（engine.js）が既定のスタイル・形に戻すので安全 */
static const char *IMAGE_EXTS[] = {"png", "jpg", "jpeg", "gif", "webp"};

static bool is_id(const QString &s)
{
	if (s.isEmpty() || s.size() > 32)
		return false;
	for (const QChar c : s) {
		const ushort u = c.unicode();
		if (!((u >= 'a' && u <= 'z') || (u >= '0' && u <= '9') || u == '-' || u == '_'))
			return false;
	}
	return true;
}

static QString to_hex_color(long long c)
{
	char hex[8];
	av_color_hex(c, hex);
	return QString::fromUtf8(hex);
}

static bool is_image_file(const QString &path)
{
	if (path.isEmpty() || path.size() > 2048)
		return false;
	QFileInfo fi(path);
	if (!fi.isAbsolute() || !fi.isFile())
		return false;
	const QString ext = fi.suffix().toLower();
	for (const char *e : IMAGE_EXTS)
		if (ext == e)
			return true;
	return false;
}

/* このプラグインのソースか */
static bool is_our_source(obs_source_t *s)
{
	const char *id = s ? obs_source_get_unversioned_id(s) : nullptr;
	return id && strcmp(id, av_source_id()) == 0;
}

/* uuid からこのプラグインのソースを探す（参照を返すので obs_source_release が必要） */
static obs_source_t *find_source(const QString &uuid)
{
	if (uuid.isEmpty())
		return nullptr;
	obs_source_t *s = obs_get_source_by_uuid(uuid.toUtf8().constData());
	if (s && !is_our_source(s)) {
		obs_source_release(s);
		return nullptr;
	}
	return s;
}

/* ---------- 設定ウインドウ ---------- */

static QCef *g_qcef = nullptr;

class AVSettingsWindow : public QDialog {
public:
	explicit AVSettingsWindow(QWidget *parent) : QDialog(parent)
	{
		setWindowTitle(QString::fromUtf8(obs_module_text("SettingsTitle")));
		setWindowFlags(Qt::Window | Qt::WindowMinMaxButtonsHint | Qt::WindowCloseButtonHint);
		setAttribute(Qt::WA_DeleteOnClose);
		/* 1280×720 で開き、それより小さくはできないようにする（狭いとレイアウトが崩れるため）。
		 * ただし画面がそれより狭いとき（表示の拡大率が大きいノートPCなど）は、はみ出さない大きさにする */
		QSize size(1280, 720);
		QWidget *ref = parent ? parent : this;
		if (QScreen *sc = ref->screen())
			size = size.boundedTo(sc->availableGeometry().size() - QSize(16, 48));
		setMinimumSize(size);
		resize(size);

		box = new QVBoxLayout(this);
		box->setContentsMargins(0, 0, 0, 0);

		char *page = obs_module_file("web/panel.html");
		url = page ? QUrl::fromLocalFile(QString::fromUtf8(page)).toString().toStdString() : "";
		bfree(page);

		if (!createBrowser()) {
			blog(LOG_WARNING, "[sound-visualizer] 設定画面を表示できませんでした");
			return;
		}

		/* プレビュー用の音を、1秒に30回ほど送る */
		audioTimer.setInterval(33);
		connect(&audioTimer, &QTimer::timeout, this, [this]() { pushAudio(); });
		audioTimer.start();
	}

	void selectSource(const QString &uuid)
	{
		if (!uuid.isEmpty())
			current = uuid;
		if (ready)
			sendSources(true);
	}

protected:
	void closeEvent(QCloseEvent *e) override
	{
		audioTimer.stop();
		if (cef && obs_browser_qcef_version() >= 2)
			cef->closeBrowser();
		QDialog::closeEvent(e);
	}

	bool event(QEvent *e) override
	{
		/* ウインドウに戻ってきたら、ソースの一覧と設定を最新にする（プロパティ画面などで変えた分を反映） */
		if (e->type() == QEvent::WindowActivate && ready)
			sendSources(true);
		return QDialog::event(e);
	}

private:
	QCefWidget *cef = nullptr;
	QVBoxLayout *box = nullptr;
	std::string url;
	int dprRetries = 0; /* 表示の倍率がずれたときに作り直した回数 */
	QTimer audioTimer;
	QString current; /* 編集中のソースの uuid */
	bool ready = false;
	uint64_t audioSeq = 0; /* プレビューに渡し済みの音の番号 */
	QString audioSrc;      /* audioSeq がどのソースの番号か */
	QString lastDir;

	bool createBrowser()
	{
		if (!g_qcef || url.empty())
			return false;
		cef = g_qcef->create_widget(this, url, nullptr);
		if (!cef)
			return false;
		box->addWidget(cef);
		connect(cef, &QCefWidget::titleChanged, this, [this](const QString &t) { onTitle(t); });
		return true;
	}

	/*
	 * 画面の表示倍率が違うモニターをつないでいると（例：100%と150%）、ページが別のモニターの倍率で
	 * 作られてしまうことがある。すると文字や部品が大きく描かれて実質の画面が狭くなり、レイアウトが崩れる。
	 * ページが知らせてきた倍率がこのウインドウの倍率と違えば、ページを作り直す（今いるモニターの倍率で作られる）。
	 */
	bool fixScaleIfNeeded(double pageDpr)
	{
		const double want = devicePixelRatioF();
		if (pageDpr <= 0.0 || std::fabs(pageDpr - want) < 0.01 || dprRetries >= 2)
			return false;
		dprRetries++;
		blog(LOG_INFO, "[sound-visualizer] 設定画面の表示倍率がずれていたので作り直します（%.2f → %.2f）", pageDpr, want);
		QCefWidget *old = cef;
		cef = nullptr;
		box->removeWidget(old);
		if (obs_browser_qcef_version() >= 2)
			old->closeBrowser();
		old->deleteLater(); /* このあと、いま処理中の通知から戻ってから消す */
		QTimer::singleShot(0, this, [this]() { createBrowser(); });
		return true;
	}

	/* ---- プラグイン → パネル ---- */
	void post(const QJsonObject &msg)
	{
		if (!cef)
			return;
		const QByteArray json = QJsonDocument(msg).toJson(QJsonDocument::Compact);
		cef->executeJavaScript("window.AVHost&&AVHost.receive(" + json.toStdString() + ");");
	}

	/* ソースの一覧を作るときに使う：一覧そのものと、今あるシーン */
	struct CollectCtx {
		QJsonArray list;
		struct obs_frontend_source_list scenes = {};
	};

	static bool collect(void *param, obs_source_t *s)
	{
		auto *ctx = static_cast<CollectCtx *>(param);
		if (is_our_source(s)) {
			const char *name = obs_source_get_name(s);
			QJsonObject o;
			o["id"] = QString::fromUtf8(obs_source_get_uuid(s));
			o["name"] = QString::fromUtf8(name);
			/* このビジュアライザーが入っているシーンの名前（一覧の「どのシーンにも入っていません」の表示用。2.0） */
			QJsonArray sc;
			for (size_t i = 0; i < ctx->scenes.sources.num && sc.size() < 50; i++) {
				obs_source_t *scene_src = ctx->scenes.sources.array[i];
				obs_scene_t *scene = obs_scene_from_source(scene_src);
				if (scene && name && obs_scene_find_source_recursive(scene, name))
					sc.append(QString::fromUtf8(obs_source_get_name(scene_src)));
			}
			o["scenes"] = sc;
			/* 設定（一覧の小さな絵と「音声ソースが未設定です」の表示用。中身は schema の項目だけ） */
			o["settings"] = settings_json(s);
			ctx->list.append(o);
		}
		return true;
	}

	static void add_name(QJsonArray &arr, const char *name)
	{
		if (!name || !*name)
			return;
		const QString n = QString::fromUtf8(name);
		for (const auto &v : arr)
			if (v.toString() == n)
				return;
		arr.append(n);
	}

	static bool collect_audio(void *param, obs_source_t *s)
	{
		if (obs_source_get_output_flags(s) & OBS_SOURCE_AUDIO)
			add_name(*static_cast<QJsonArray *>(param), obs_source_get_name(s));
		return true;
	}

	static QJsonObject settings_json(obs_source_t *src)
	{
		obs_data_t *s = obs_source_get_settings(src);
		QJsonObject o;
		for (size_t i = 0; i < av_schema_count(); i++) {
			const struct av_key *k = av_schema_at(i);
			switch (k->type) {
			case AV_NUMBER:
				o[k->key] = obs_data_get_double(s, k->key);
				break;
			case AV_INT:
				o[k->key] = (qint64)obs_data_get_int(s, k->key);
				break;
			case AV_BOOL:
				o[k->key] = obs_data_get_bool(s, k->key);
				break;
			case AV_COLOR:
				/* 「自分の色」のように、まだ一度も決めていない色は空 */
				o[k->key] = (k->optional && !obs_data_has_user_value(s, k->key))
						    ? QString()
						    : to_hex_color(obs_data_get_int(s, k->key));
				break;
			default:
				o[k->key] = QString::fromUtf8(obs_data_get_string(s, k->key));
				break;
			}
		}
		obs_data_release(s);
		return o;
	}

	/* ソースの一覧・音声ソースの一覧・編集中のソースの設定を送る */
	void sendSources(bool withSettings)
	{
		CollectCtx ctx;
		obs_frontend_get_scenes(&ctx.scenes);
		obs_enum_sources(collect, &ctx);
		obs_frontend_source_list_free(&ctx.scenes);
		const QJsonArray list = ctx.list;

		bool found = false;
		for (const auto &v : list)
			if (v.toObject()["id"].toString() == current)
				found = true;
		if (!found)
			current = list.isEmpty() ? QString() : list[0].toObject()["id"].toString();

		QJsonArray audio;
		for (uint32_t ch = 1; ch <= 6; ch++) {
			obs_source_t *s = obs_get_output_source(ch);
			if (s) {
				add_name(audio, obs_source_get_name(s));
				obs_source_release(s);
			}
		}
		obs_enum_sources(collect_audio, &audio);

		QJsonObject m;
		m["t"] = "init";
		m["sources"] = list;
		m["current"] = current.isEmpty() ? QJsonValue() : QJsonValue(current);
		m["audioSources"] = audio;
		m["version"] = QString::fromUtf8(PLUGIN_VERSION);
		if (withSettings) {
			if (obs_source_t *src = find_source(current)) {
				m["id"] = current;
				m["settings"] = settings_json(src);
				obs_source_release(src);
			}
		}
		post(m);
	}

	void sendSettings()
	{
		obs_source_t *src = find_source(current);
		if (!src)
			return;
		QJsonObject m;
		m["t"] = "settings";
		m["id"] = current;
		m["settings"] = settings_json(src);
		obs_source_release(src);
		post(m);
	}

	void pushAudio()
	{
		if (!ready || !isVisible())
			return;
		obs_source_t *src = find_source(current);
		if (!src)
			return;
		if (audioSrc != current) {
			audioSrc = current;
			audioSeq = 0;
		}
		/* 前回から新しく解析された音を全部渡す（最新だけだと、OBSの画面とちがってキックを取りこぼす） */
		char *json = av_copy_audio_json(obs_obj_get_data(src), &audioSeq);
		obs_source_release(src);
		if (!json)
			return; /* 新しい音が届いていない */
		QByteArray a(json);
		bfree(json);
		if (cef)
			cef->executeJavaScript("window.AVHost&&AVHost.receive({\"t\":\"audio\",\"d\":" + a.toStdString() + "});");
	}

	/* ---- パネル → プラグイン ---- */
	void onTitle(const QString &title)
	{
		if (!title.startsWith(QLatin1String("AV:")))
			return;
		const int sep = title.indexOf(QLatin1Char(':'), 3);
		if (sep < 0)
			return;
		const QJsonDocument doc = QJsonDocument::fromJson(title.mid(sep + 1).toUtf8());
		if (!doc.isObject())
			return;
		const QJsonObject m = doc.object();
		const QString t = m["t"].toString();

		if (t == "hello") {
			if (fixScaleIfNeeded(m["dpr"].toDouble(0.0)))
				return;
			ready = true;
			sendSources(true);
		} else if (t == "select") {
			current = m["id"].toString();
			sendSources(true);
		} else if (t == "set") {
			applyPatch(m["id"].toString(), m["v"].toObject());
		} else if (t == "reset") {
			if (obs_source_t *src = find_source(m["id"].toString())) {
				/* 音声ソースだけは残して、見た目の設定を最初の状態に戻す */
				obs_data_t *old = obs_source_get_settings(src);
				obs_data_t *fresh = obs_data_create();
				obs_data_set_string(fresh, "audio_source", obs_data_get_string(old, "audio_source"));
				av_mark_settings_current(fresh); /* 2.0 の設定として扱う（前の版からの引き継ぎをもう一度しない） */
				obs_source_reset_settings(src, fresh);
				obs_data_release(fresh);
				obs_data_release(old);
				obs_source_release(src);
				sendSettings();
			}
		} else if (t == "pickImage") {
			pickImage();
		}
	}

	void pickImage()
	{
		const QString path = QFileDialog::getOpenFileName(this, QString::fromUtf8(obs_module_text("PickImage")),
								  lastDir,
								  QString::fromUtf8(obs_module_text("ImageFilter")) +
									  " (*.png *.jpg *.jpeg *.gif *.webp)");
		if (path.isEmpty() || !is_image_file(path))
			return;
		lastDir = QFileInfo(path).absolutePath();
		QJsonObject m;
		m["t"] = "image";
		m["path"] = path;
		post(m);
	}

	/* 届いた値を検査して、正しいものだけをソースの設定に書き込む */
	void applyPatch(const QString &uuid, const QJsonObject &v)
	{
		obs_source_t *src = find_source(uuid);
		if (!src)
			return;
		obs_data_t *d = obs_data_create();
		int n = 0;
		std::vector<const char *> clear; /* 空に戻す色（optional の色だけ） */

		for (size_t i = 0; i < av_schema_count(); i++) {
			const struct av_key *k = av_schema_at(i);
			if (!v.contains(k->key))
				continue;
			const QJsonValue x = v[k->key];
			switch (k->type) {
			case AV_ID:
				if (x.isString() && is_id(x.toString())) {
					obs_data_set_string(d, k->key, x.toString().toUtf8().constData());
					n++;
				}
				break;
			case AV_ENUM:
				if (x.isString()) {
					const QByteArray s = x.toString().toUtf8();
					for (size_t j = 0; j < k->nvalues; j++)
						if (s == k->values[j]) {
							obs_data_set_string(d, k->key, s.constData());
							n++;
							break;
						}
				}
				break;
			case AV_NUMBER:
			case AV_INT:
				if (x.isDouble() && std::isfinite(x.toDouble())) {
					const double c = std::fmin(std::fmax(x.toDouble(), k->min), k->max);
					if (k->type == AV_INT)
						obs_data_set_int(d, k->key, (long long)std::llround(c));
					else
						obs_data_set_double(d, k->key, c);
					n++;
				}
				break;
			case AV_BOOL:
				if (x.isBool()) {
					obs_data_set_bool(d, k->key, x.toBool());
					n++;
				}
				break;
			case AV_COLOR: {
				long long c;
				if (x.isString() && av_parse_hex_color(x.toString().toUtf8().constData(), &c)) {
					obs_data_set_int(d, k->key, c);
					n++;
				} else if (k->optional && x.isString() && x.toString().isEmpty()) {
					/* 決まっていない色（空）に戻す。例：ネオンの縁の光の色を「本体の色に戻す」（2.0） */
					clear.push_back(k->key);
				}
				break;
			}
			case AV_IMAGE:
				if (x.isString() && (x.toString().isEmpty() || is_image_file(x.toString()))) {
					obs_data_set_string(d, k->key, x.toString().toUtf8().constData());
					n++;
				}
				break;
			case AV_SOURCE:
				/* 実在する音声ソース（自分自身は除く）か、空だけ */
				if (x.isString()) {
					const QByteArray name = x.toString().toUtf8();
					obs_source_t *a = name.isEmpty() ? nullptr : obs_get_source_by_name(name.constData());
					if (name.isEmpty() || (a && a != src)) {
						obs_data_set_string(d, k->key, name.constData());
						n++;
					}
					obs_source_release(a);
				}
				break;
			}
		}

		if (!clear.empty()) {
			obs_data_t *cur = obs_source_get_settings(src);
			for (const char *key : clear)
				obs_data_unset_user_value(cur, key);
			obs_data_release(cur);
		}
		if (n || !clear.empty())
			obs_source_update(src, d);
		obs_data_release(d);
		obs_source_release(src);
	}
};

static QPointer<AVSettingsWindow> g_window;

/* ---------- plugin-main.c から呼ばれる ---------- */

extern "C" void av_settings_window_open(const char *uuid)
{
	if (!g_qcef) {
		g_qcef = obs_browser_init_panel();
		if (g_qcef) {
			g_qcef->init_browser();
			g_qcef->wait_for_browser_init();
		}
	}
	auto *main = static_cast<QWidget *>(obs_frontend_get_main_window());
	if (!g_qcef) {
		QMessageBox::warning(main, QString::fromUtf8(obs_module_text("SettingsTitle")),
				     QString::fromUtf8(obs_module_text("BrowserUnavailable")));
		return;
	}
	if (!g_window)
		g_window = new AVSettingsWindow(main);
	g_window->selectSource(uuid ? QString::fromUtf8(uuid) : QString());
	g_window->show();
	g_window->raise();
	g_window->activateWindow();
}

static void close_window()
{
	if (g_window) {
		g_window->close();
		delete g_window;
	}
}

static void on_frontend_event(enum obs_frontend_event event, void *)
{
	/* OBSを閉じるときは、ブラウザ部品が止まる前にウインドウを閉じる */
	if (event == OBS_FRONTEND_EVENT_EXIT || event == OBS_FRONTEND_EVENT_SCRIPTING_SHUTDOWN)
		close_window();
}

static void on_tools_menu(void *)
{
	av_settings_window_open(nullptr);
}

extern "C" void av_settings_window_init(void)
{
	obs_frontend_add_tools_menu_item(obs_module_text("SettingsTitle"), on_tools_menu, nullptr);
	obs_frontend_add_event_callback(on_frontend_event, nullptr);
}

extern "C" void av_settings_window_shutdown(void)
{
	obs_frontend_remove_event_callback(on_frontend_event, nullptr);
	close_window();
}
