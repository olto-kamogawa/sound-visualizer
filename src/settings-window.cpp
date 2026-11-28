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
#include <QTimer>
#include <QUrl>
#include <QVBoxLayout>

#include <cmath>
#include <cstring>
#include <set>
#include <string>

#include "browser-panel.hpp"
#include "plugin-support.h"
#include "settings-window.h"

/* ---------- 設定項目の決まり（ここに無い項目・範囲外の値は受け付けない） ---------- */

struct EnumKey {
	const char *key;
	std::set<std::string> values;
};
static const EnumKey ENUM_KEYS[] = {
	{"cfill", {"grad", "alt", "solid"}},
	{"bshape", {"", "round", "square", "blocks"}},
	{"oshape", {"arcs", "bars"}},
	{"fshape", {"square", "blocks", "line"}},
	{"quality", {"low", "mid", "high"}},
	{"wreact", {"drops", "pulse"}},
};
struct NumKey {
	const char *key;
	double lo, hi;
	bool integer;
};
static const NumKey NUM_KEYS[] = {
	{"intensity", 0.4, 2.0, false}, {"smooth", 0.0, 1.0, false}, {"drop", 0.0, 1.0, false},
	{"glow", 0.0, 1.0, false},      {"gain", 0.3, 3.0, false},   {"izoom", 1.0, 5.0, false},
	{"ix", -2.0, 2.0, false},       {"iy", -2.0, 2.0, false},    {"count", 8, 128, true},
	{"layers", 1, 5, true},         {"width", 16, 7680, true},   {"height", 16, 4320, true},
};
/* スタイルと形は、今後のアップデートで増やせるよう、名前の形（英小文字・数字・-・_ の32文字以内）だけを確認する。
   知らない名前が来ても、描画側（engine.js）が既定のスタイル・形に戻すので安全 */
static const char *ID_KEYS[] = {"style", "theme"};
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
static const char *BOOL_KEYS[] = {"mirror", "peaks", "spin", "orim", "ohole", "pline", "pshadow", "calm"};
static const char *COLOR_KEYS[] = {"color1", "color2", "pcolor"};
/* 「自分の色」：おすすめ配色を選ぶ前に自分で決めていた色。設定画面が戻すために覚えておくだけで、描画には使わない */
static const char *MINE_KEYS[] = {"ucolor1", "ucolor2"};
static const char *IMAGE_EXTS[] = {"png", "jpg", "jpeg", "gif", "webp"};

/* "#rrggbb" → OBSの色（0xAABBGGRR）。形が違えば false */
static bool parse_hex_color(const QString &s, long long *out)
{
	if (s.size() != 7 || s.at(0) != QLatin1Char('#'))
		return false;
	bool ok = false;
	uint32_t rgb = s.mid(1).toUInt(&ok, 16);
	if (!ok)
		return false;
	uint32_t r = (rgb >> 16) & 0xff, g = (rgb >> 8) & 0xff, b = rgb & 0xff;
	*out = (long long)(0xFF000000u | (b << 16) | (g << 8) | r);
	return true;
}

static QString to_hex_color(long long c)
{
	uint32_t v = (uint32_t)c;
	return QString::asprintf("#%02x%02x%02x", v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff);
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
		resize(1100, 720);
		setMinimumSize(760, 560);

		auto *layout = new QVBoxLayout(this);
		layout->setContentsMargins(0, 0, 0, 0);

		char *page = obs_module_file("web/panel.html");
		const std::string url = page ? QUrl::fromLocalFile(QString::fromUtf8(page)).toString().toStdString() : "";
		bfree(page);

		if (g_qcef && !url.empty())
			cef = g_qcef->create_widget(this, url, nullptr);
		if (!cef) {
			blog(LOG_WARNING, "[sound-visualizer] 設定画面を表示できませんでした");
			return;
		}
		layout->addWidget(cef);

		connect(cef, &QCefWidget::titleChanged, this, [this](const QString &t) { onTitle(t); });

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
	QTimer audioTimer;
	QString current; /* 編集中のソースの uuid */
	bool ready = false;
	QByteArray lastAudio;
	QString lastDir;

	/* ---- プラグイン → パネル ---- */
	void post(const QJsonObject &msg)
	{
		if (!cef)
			return;
		const QByteArray json = QJsonDocument(msg).toJson(QJsonDocument::Compact);
		cef->executeJavaScript("window.AVHost&&AVHost.receive(" + json.toStdString() + ");");
	}

	static bool collect(void *param, obs_source_t *s)
	{
		auto *list = static_cast<QJsonArray *>(param);
		if (is_our_source(s)) {
			QJsonObject o;
			o["id"] = QString::fromUtf8(obs_source_get_uuid(s));
			o["name"] = QString::fromUtf8(obs_source_get_name(s));
			list->append(o);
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
		for (const auto &k : ENUM_KEYS)
			o[k.key] = QString::fromUtf8(obs_data_get_string(s, k.key));
		for (const char *k : ID_KEYS)
			o[k] = QString::fromUtf8(obs_data_get_string(s, k));
		for (const auto &k : NUM_KEYS)
			o[k.key] = k.integer ? QJsonValue((qint64)obs_data_get_int(s, k.key))
					     : QJsonValue(obs_data_get_double(s, k.key));
		for (const char *k : BOOL_KEYS)
			o[k] = obs_data_get_bool(s, k);
		for (const char *k : COLOR_KEYS)
			o[k] = to_hex_color(obs_data_get_int(s, k));
		for (const char *k : MINE_KEYS) /* まだ一度も自分で選んでいなければ空 */
			o[k] = obs_data_has_user_value(s, k) ? to_hex_color(obs_data_get_int(s, k)) : QString();
		o["image"] = QString::fromUtf8(obs_data_get_string(s, "image"));
		o["audio_source"] = QString::fromUtf8(obs_data_get_string(s, "audio_source"));
		obs_data_release(s);
		return o;
	}

	/* ソースの一覧・音声ソースの一覧・編集中のソースの設定を送る */
	void sendSources(bool withSettings)
	{
		QJsonArray list;
		obs_enum_sources(collect, &list);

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
		char *json = av_copy_audio_json(obs_obj_get_data(src));
		obs_source_release(src);
		if (!json)
			return;
		QByteArray a(json);
		bfree(json);
		if (a == lastAudio)
			return; /* 新しい音が届いていない */
		lastAudio = a;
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

		for (const auto &k : ENUM_KEYS) {
			if (!v.contains(k.key) || !v[k.key].isString())
				continue;
			const std::string s = v[k.key].toString().toStdString();
			if (k.values.count(s)) {
				obs_data_set_string(d, k.key, s.c_str());
				n++;
			}
		}
		for (const char *k : ID_KEYS) {
			if (v.contains(k) && v[k].isString() && is_id(v[k].toString())) {
				obs_data_set_string(d, k, v[k].toString().toUtf8().constData());
				n++;
			}
		}
		for (const auto &k : NUM_KEYS) {
			if (!v.contains(k.key) || !v[k.key].isDouble())
				continue;
			double x = v[k.key].toDouble();
			if (!std::isfinite(x))
				continue;
			x = std::fmin(std::fmax(x, k.lo), k.hi);
			if (k.integer)
				obs_data_set_int(d, k.key, (long long)std::llround(x));
			else
				obs_data_set_double(d, k.key, x);
			n++;
		}
		for (const char *k : BOOL_KEYS) {
			if (v.contains(k) && v[k].isBool()) {
				obs_data_set_bool(d, k, v[k].toBool());
				n++;
			}
		}
		for (const char *k : COLOR_KEYS) {
			long long c;
			if (v.contains(k) && v[k].isString() && parse_hex_color(v[k].toString(), &c)) {
				obs_data_set_int(d, k, c);
				n++;
			}
		}
		for (const char *k : MINE_KEYS) {
			long long c;
			if (v.contains(k) && v[k].isString() && parse_hex_color(v[k].toString(), &c)) {
				obs_data_set_int(d, k, c);
				n++;
			}
		}
		if (v.contains("image") && v["image"].isString()) {
			const QString p = v["image"].toString();
			if (p.isEmpty() || is_image_file(p)) {
				obs_data_set_string(d, "image", p.toUtf8().constData());
				n++;
			}
		}
		if (v.contains("audio_source") && v["audio_source"].isString()) {
			const QByteArray name = v["audio_source"].toString().toUtf8();
			obs_source_t *a = name.isEmpty() ? nullptr : obs_get_source_by_name(name.constData());
			if (name.isEmpty() || (a && a != src)) {
				obs_data_set_string(d, "audio_source", name.constData());
				n++;
			}
			obs_source_release(a);
		}

		if (n)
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
