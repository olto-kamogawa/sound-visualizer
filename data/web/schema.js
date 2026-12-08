/*
 * Sound Visualizer の設定項目の一覧（ここが唯一の定義）
 *
 * 設定項目を増やすときは、ここに1行足すだけでよい。次の場所がこの一覧を使う：
 *  ・プラグイン本体（plugin-main.c）  : 初期値 / 描画ページへ渡す設定
 *  ・設定画面とのやり取り（settings-window.cpp）: 受け付ける項目・型・範囲の検査
 *  ・描画（engine.js）                : 初期値・不正な値の直し方
 *  ・設定画面（panel.html）           : スイッチ・スライダーのつなぎ込み
 *
 * BEGIN と END のあいだは、プラグイン本体が JSON として読む。コメントや末尾のカンマは書かないこと。
 * 型（type）:
 *   id     名前（英小文字・数字・-・_）。スタイルと形。知らない名前は描画側が既定に戻す
 *   enum   values（| で区切った値）のどれか。先頭が空なら「空」も選べる
 *   number 小数（min〜max）   int 整数（min〜max）
 *   bool   オン・オフ         color "#rrggbb"
 *   image  画像ファイルの場所（空なら画像なし）
 *   source 音声ソースの名前
 * page: false … 描画ページには渡さない（設定画面とプラグインだけで使う）
 * optional: true … 色が「まだ決まっていない（空）」ことがある
 */
(function (g) {
	g.AV_SCHEMA = /*SCHEMA-BEGIN*/ [
		{ "key": "style", "type": "id", "default": "neon", "note": "スタイル" },
		{ "key": "theme", "type": "id", "default": "bars", "note": "形" },
		{ "key": "color1", "type": "color", "default": "#4ac0ff", "note": "メインカラー" },
		{ "key": "color2", "type": "color", "default": "#ff6ec7", "note": "サブカラー" },
		{ "key": "color3", "type": "color", "default": "#e8b32a", "note": "3つ目の色（色が3つ以上のスタイル）" },
		{ "key": "color4", "type": "color", "default": "#2e7d4f", "note": "4つ目の色" },
		{ "key": "color5", "type": "color", "default": "#7a3e9d", "note": "5つ目の色" },
		{ "key": "color6", "type": "color", "default": "#e86a1f", "note": "6つ目の色" },
		{ "key": "lcolor", "type": "color", "default": "#1a1a1a", "note": "線の色（ステンドグラスの枠など、線の色を使うスタイル）" },
		{ "key": "cassign", "type": "enum", "values": "order|shuffle|level", "default": "order", "note": "色の当て方（色が3つ以上のスタイル）：順番／ばらばら／音量" },
		{ "key": "cfill", "type": "enum", "values": "grad|alt|solid", "default": "grad", "note": "塗り分け方（solid＝サブカラーを使わない）" },
		{ "key": "intensity", "type": "number", "min": 0.4, "max": 2, "default": 1, "note": "動きの大きさ" },
		{ "key": "smooth", "type": "number", "min": 0, "max": 1, "default": 0.4, "note": "なめらかさ" },
		{ "key": "drop", "type": "number", "min": 0, "max": 1, "default": 0, "std": 0.7, "note": "サビの派手さ。最初はオフ（0）。std＝オンにしたときの標準（つまみの真ん中）（12-08 OLTO）" },
		{ "key": "glow", "type": "number", "min": 0, "max": 1, "default": 0.7, "note": "本体の光量（ネオン。バー・ドット・線などのまわりににじむ光。設定画面の名前は 2026-12-07「光の強さ」→「本体の光量」）" },
		{ "key": "gnoise", "type": "number", "min": 0, "max": 2, "default": 1, "note": "ノイズの強さ（グリッチ。0で乱れなし）" },
		{ "key": "nedge", "type": "bool", "default": false, "note": "縁を光らせる（ネオン）。12-08 6:27 OLTO：ポップの「縁をつける」と UI をそろえるため、オン・オフを戻した（最初はオフ）" },
		{ "key": "eglow", "type": "number", "min": 0, "max": 1, "default": 0.7, "note": "縁の光量（ネオン。nedge がオンのときだけ効く。2026-12-07 OLTO：本体の光量と分けた）" },
		{ "key": "necolor", "type": "color", "default": "", "optional": true, "note": "縁の光の色（ネオン）。空＝本体と同じ色（12-08 6:27 OLTO）" },
		{ "key": "iglow", "type": "bool", "default": true, "note": "線の光（一筆書き。線のうしろのぼんやりした光）" },
		{ "key": "ishape", "type": "enum", "values": "square|round", "default": "square", "note": "形の角（一筆書き。square＝四角・round＝丸。設定画面では形の設定の「バーの形」（バー・フレーム以外は「角の形」）として出す）" },
		{ "key": "gain", "type": "number", "min": 0.3, "max": 3, "default": 1, "note": "音の感度" },
		{ "key": "count", "type": "int", "min": 8, "max": 128, "default": 64, "note": "本数" },
		{ "key": "layers", "type": "int", "min": 1, "max": 5, "default": 3, "note": "層の数（ウェーブ）" },
		{ "key": "bdir", "type": "enum", "values": "up|mirror|down", "default": "up", "note": "出し方（バー）：上側・上下対称・下側。前の mirror（上下対称 true）は mirror に引き継ぐ（2026-12-07 OLTO）" },
		{ "key": "reflect", "type": "bool", "default": true, "note": "映り込み（ネオンのバーの根元の反射。2026-12-07 OLTO）" },
		{ "key": "peaks", "type": "bool", "default": true, "note": "ピークを表示" },
		{ "key": "bshape", "type": "enum", "values": "|round|square|blocks", "default": "", "note": "バーの形（空＝スタイルに合わせる）" },
		{ "key": "oshape", "type": "enum", "values": "arcs|bars|line", "default": "arcs", "note": "周りの形（オービット）" },
		{ "key": "fshape", "type": "enum", "values": "square|blocks|line", "default": "square", "note": "バーの形（フレーム）" },
		{ "key": "orad", "type": "number", "min": 0.2, "max": 0.5, "default": 0.36, "note": "中央の円の大きさ（オービット。外周に対する割合）" },
		{ "key": "ospeed", "type": "number", "min": 0.2, "max": 4, "default": 1, "note": "回転の速さ（オービット。1＝今まで通り）" },
		{ "key": "spin", "type": "bool", "default": true, "note": "回転する（オービット）" },
		{ "key": "orim", "type": "bool", "default": true, "note": "中央の円に光の縁（オービット）" },
		{ "key": "ohole", "type": "bool", "default": false, "note": "中央を透過する（オービット）" },
		{ "key": "oclear", "type": "number", "min": 0, "max": 0.85, "default": 0, "note": "透明にする範囲（泡のオービット。外周に対する割合。0＝今まで通り）" },
		{ "key": "obubble", "type": "bool", "default": true, "note": "気泡を出す（泡のオービット）" },
		{ "key": "odetail", "type": "int", "min": 1, "max": 5, "default": 3, "note": "波形の細かさ（オシロ。1＝大きく伸ばして粗く、5＝長い時間を細かく）" },
		{ "key": "orate", "type": "int", "min": 4, "max": 60, "default": 30, "note": "線が増える速さ（オシロの山並み。1秒に増える線の数）" },
		{ "key": "lvframe", "type": "enum", "values": "round|square", "default": "round", "note": "縁の形（レベルのフレーム。丸／四角）" },
		{ "key": "lvtrail", "type": "enum", "values": "line|bars", "default": "line", "note": "流れ方（レベルのトレイル。ライン＝山の形／バー＝バー並び）" },
		{ "key": "lvbg", "type": "bool", "default": true, "note": "背景を表示（レベルのメーター。箱・枠のあり／なし）" },
		{ "key": "bbounce", "type": "bool", "default": true, "note": "弾む動き（泡のバー）" },
		{ "key": "image", "type": "image", "default": "", "note": "中央の画像（オービット）" },
		{ "key": "izoom", "type": "number", "min": 1, "max": 5, "default": 1, "note": "中央の画像の拡大率" },
		{ "key": "ix", "type": "number", "min": -2, "max": 2, "default": 0, "note": "中央の画像の位置（横）" },
		{ "key": "iy", "type": "number", "min": -2, "max": 2, "default": 0, "note": "中央の画像の位置（縦）" },
		{ "key": "wreact", "type": "enum", "values": "drops|pulse", "default": "pulse", "note": "リズムへの反応（ウェーブ）" },
		{ "key": "calm", "type": "bool", "default": true, "note": "点滅をおさえる（画面では逆にして「光の点滅」。最初はオフ＝calm:true。止めるのはぱっと光る演出だけ・12-08 OLTO）" },
		{ "key": "thick", "type": "number", "min": 0.4, "max": 1.6, "default": 1, "note": "バーの太さ（1＝今まで通り。すき間の広さで調整）" },
		{ "key": "lwidth", "type": "number", "min": 0.5, "max": 2.5, "default": 1, "note": "線の太さ（輪郭線・ライン・ポップの縁）" },
		{ "key": "pfall", "type": "number", "min": 0.3, "max": 3, "default": 1, "note": "ピークの落ちる速さ" },
		{ "key": "kbounce", "type": "number", "min": 0, "max": 2, "default": 1, "note": "キックで弾む強さ" },
		{ "key": "stars", "type": "number", "min": 0.2, "max": 2, "default": 1, "note": "星の量（スター×ウェーブの背景に流れる星の数。1＝標準。12-08 OLTO）" },
		{ "key": "kflash", "type": "number", "min": 0, "max": 2, "default": 0, "std": 1, "note": "キックで光る強さ。最初はオフ（0）。std＝オンにしたときの標準（12-08 OLTO）" },
		{ "key": "pline", "type": "bool", "default": true, "note": "白フチ（ポップ）" },
		{ "key": "pcolor", "type": "color", "default": "#ffffff", "note": "フチの色（ポップ）" },
		{ "key": "pshadow", "type": "bool", "default": false, "note": "影（ポップ）" },
		{ "key": "quality", "type": "enum", "values": "low|mid", "default": "mid", "note": "描画の細かさ（low＝軽量・mid＝標準。2026-12-06 点検#15で「高品質」をなくした。古い設定の high は mid に直る）" },
		{ "key": "width", "type": "int", "min": 16, "max": 7680, "default": 1920, "page": false, "note": "ソースの幅" },
		{ "key": "height", "type": "int", "min": 16, "max": 7680, "default": 1080, "page": false, "note": "ソースの高さ（幅と同じ範囲。縦長の 4320×7680 まで。12-08 OLTO）" },
		{ "key": "audio_source", "type": "source", "default": "", "page": false, "note": "反応する音声ソース" },
		{ "key": "ucolor1", "type": "color", "default": "", "optional": true, "page": false, "note": "自分の色（メイン）" },
		{ "key": "ucolor2", "type": "color", "default": "", "optional": true, "page": false, "note": "自分の色（サブ）" },
		{ "key": "ucolor3", "type": "color", "default": "", "optional": true, "page": false, "note": "自分の色（3つ目・色が3つ以上のスタイル）" },
		{ "key": "ucolor4", "type": "color", "default": "", "optional": true, "page": false, "note": "自分の色（4つ目）" },
		{ "key": "ucolor5", "type": "color", "default": "", "optional": true, "page": false, "note": "自分の色（5つ目）" },
		{ "key": "ucolor6", "type": "color", "default": "", "optional": true, "page": false, "note": "自分の色（6つ目）" }
	] /*SCHEMA-END*/;

	/*
	 * 組み合わせによって設定画面に出さない項目（2026-12-06 設定項目の点検で決定。番号は 設定項目の点検.md の一覧の番号）
	 * その組み合わせでは値を変えても見た目が変わらない項目を隠す。設定の値そのものは消さない（描画は今まで通り受け取る）。
	 * BEGIN と END のあいだは JSON（設定画面 panel.html でも同じものを読む）。1件ずつ：
	 *   keys  隠す項目（上の一覧の key）
	 *   style 当てはまるスタイル（省略＝全部）  theme 当てはまる形（省略＝全部）
	 *   when  ほかの設定の値がこのときだけ（{ "oshape": "line" } や { "pline": false }。値の配列なら、どれか1つに合えばよい）
	 */
	g.AV_HIDE = /*HIDE-BEGIN*/ [
		{ "no": "1", "keys": ["layers", "wreact"], "style": ["glitch", "seiza"], "theme": ["wave"] },
		{ "no": "1", "keys": ["lwidth"], "style": ["seiza"], "theme": ["wave"] },
		{ "no": "2", "keys": ["bshape", "bdir"], "style": ["seiza"], "theme": ["bars"] },
		{ "no": "2", "keys": ["oshape"], "style": ["seiza"], "theme": ["orbit"] },
		{ "no": "2", "keys": ["fshape"], "style": ["seiza"], "theme": ["frame"] },
		{ "no": "5", "keys": ["ohole", "orim"], "style": ["glitch", "seiza"], "theme": ["orbit"] },
		{ "no": "6", "keys": ["peaks", "pfall"], "style": ["glitch", "seiza"], "theme": ["orbit", "dots"] },
		{ "no": "7", "keys": ["lwidth"], "style": ["glitch"], "theme": ["bars", "dots"] },
		{ "no": "10", "keys": ["thick"], "style": ["neon", "pop", "cool", "glitch"], "theme": ["orbit"], "when": { "oshape": "line" } },
		{ "no": "10", "keys": ["thick"], "style": ["neon", "pop", "cool", "glitch"], "theme": ["frame"], "when": { "fshape": "line" } },
		{ "no": "13", "keys": ["ohole"], "style": ["cool"], "theme": ["orbit"] },
		{ "no": "16", "keys": ["intensity"], "style": ["lv", "lvPop", "lvCool"], "theme": ["lvVU", "lvBar", "lvHist"] },
		{ "no": "17", "keys": ["gain", "smooth"], "style": ["osc", "oscPop", "oscCool"] },
		{ "no": "15", "keys": ["quality"], "style": ["pop", "cool", "lv", "lvPop", "lvCool", "oscPop", "oscCool"] },
		{ "no": "18", "keys": ["kbounce"], "style": ["glitch", "seiza", "osc", "oscPop", "oscCool", "lv", "lvPop", "lvCool"] },
		{ "no": "18", "keys": ["kbounce"], "style": ["neon"], "theme": ["bars"] },
		{ "no": "18", "keys": ["kbounce"], "style": ["cool"], "theme": ["bars", "dots", "frame"] },
		{ "no": "23", "keys": ["layers", "wreact"], "style": ["ippitsu"], "theme": ["wave"] },
		{ "no": "24", "keys": ["bshape", "bdir"], "style": ["ippitsu"], "theme": ["bars"] },
		{ "no": "25", "keys": ["oshape", "orim", "ohole", "peaks", "pfall"], "style": ["ippitsu"], "theme": ["orbit"] },
		{ "no": "27", "keys": ["peaks", "pfall"], "style": ["ippitsu"], "theme": ["dots"] },
		{ "no": "28", "keys": ["fshape"], "style": ["ippitsu"], "theme": ["frame"] },
		{ "no": "29,30", "keys": ["kbounce", "quality"], "style": ["ippitsu"] }
	] /*HIDE-END*/;

	/*
	 * 暗くして動かせなくする項目（2026-12-07 OLTO「出たり消えたりより、暗くする方が UI として自然」）
	 * 決まり：ほかの設定しだいで効くようになる項目は、隠さずに暗くする（どれを上げれば使えるかが見える・項目の位置が動かない）。
	 *         今の形・スタイルにそもそも無い項目は、上の AV_HIDE で隠す。
	 * 書き方は AV_HIDE と同じ（BEGIN と END のあいだは JSON）。
	 */
	g.AV_DIM = /*DIM-BEGIN*/ [
		{ "no": "8", "keys": ["lwidth"], "style": ["neon"], "theme": ["bars", "dots"], "when": { "eglow": 0 } },
		{ "no": "8", "keys": ["lwidth"], "style": ["neon"], "theme": ["frame"], "when": { "eglow": 0, "fshape": ["square", "blocks"] } },
		{ "no": "8", "keys": ["lwidth"], "style": ["neon"], "theme": ["orbit"], "when": { "eglow": 0, "oshape": ["arcs", "bars"] } },
		{ "no": "33", "keys": ["eglow"], "style": ["neon"], "when": { "nedge": false } },
		{ "no": "33", "keys": ["lwidth"], "style": ["neon"], "theme": ["bars", "dots"], "when": { "nedge": false } },
		{ "no": "33", "keys": ["lwidth"], "style": ["neon"], "theme": ["frame"], "when": { "nedge": false, "fshape": ["square", "blocks"] } },
		{ "no": "33", "keys": ["lwidth"], "style": ["neon"], "theme": ["orbit"], "when": { "nedge": false, "oshape": ["arcs", "bars"] } },
		{ "no": "32", "keys": ["reflect"], "style": ["neon"], "theme": ["bars"], "when": { "bdir": "mirror" } },
		{ "no": "12", "keys": ["lwidth"], "style": ["pop", "lvPop"], "when": { "pline": false } }
	] /*DIM-END*/;

	function matchKeys(list, o) {
		const out = new Set();
		const has = (l, v) => !l || l.includes(v);
		for (const r of list) {
			if (!has(r.style, o.style) || !has(r.theme, o.theme)) continue;
			if (r.when && !Object.keys(r.when).every((k) => [].concat(r.when[k]).includes(o[k]))) continue;
			for (const k of r.keys) out.add(k);
		}
		return out;
	}
	// この組み合わせ（今の設定 o）で隠す項目・暗くする項目の一覧
	g.AV_HIDDEN_KEYS = (o) => matchKeys(g.AV_HIDE, o);
	g.AV_DIMMED_KEYS = (o) => matchKeys(g.AV_DIM, o);
})(typeof window !== 'undefined' ? window : globalThis);
