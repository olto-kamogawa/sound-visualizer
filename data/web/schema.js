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
		{ "key": "cfill", "type": "enum", "values": "grad|alt|solid", "default": "grad", "note": "塗り分け方（solid＝サブカラーを使わない）" },
		{ "key": "intensity", "type": "number", "min": 0.4, "max": 2, "default": 1, "note": "動きの大きさ" },
		{ "key": "smooth", "type": "number", "min": 0, "max": 1, "default": 0.4, "note": "なめらかさ" },
		{ "key": "drop", "type": "number", "min": 0, "max": 1, "default": 0.7, "note": "サビの派手さ" },
		{ "key": "glow", "type": "number", "min": 0, "max": 1, "default": 0.7, "note": "光の強さ（ネオン）" },
		{ "key": "gain", "type": "number", "min": 0.3, "max": 3, "default": 1, "note": "音の感度" },
		{ "key": "count", "type": "int", "min": 8, "max": 128, "default": 64, "note": "本数" },
		{ "key": "layers", "type": "int", "min": 1, "max": 5, "default": 3, "note": "層の数（ウェーブ）" },
		{ "key": "mirror", "type": "bool", "default": false, "note": "上下対称（バー）" },
		{ "key": "peaks", "type": "bool", "default": true, "note": "ピークを表示" },
		{ "key": "bshape", "type": "enum", "values": "|round|square|blocks", "default": "", "note": "バーの形（空＝スタイルに合わせる）" },
		{ "key": "oshape", "type": "enum", "values": "arcs|bars|line", "default": "arcs", "note": "周りの形（オービット）" },
		{ "key": "fshape", "type": "enum", "values": "square|blocks|line", "default": "square", "note": "バーの形（フレーム）" },
		{ "key": "spin", "type": "bool", "default": true, "note": "回転する（オービット）" },
		{ "key": "orim", "type": "bool", "default": true, "note": "中央の円に光の縁（オービット）" },
		{ "key": "ohole", "type": "bool", "default": false, "note": "中央を透過する（オービット）" },
		{ "key": "image", "type": "image", "default": "", "note": "中央の画像（オービット）" },
		{ "key": "izoom", "type": "number", "min": 1, "max": 5, "default": 1, "note": "中央の画像の拡大率" },
		{ "key": "ix", "type": "number", "min": -2, "max": 2, "default": 0, "note": "中央の画像の位置（横）" },
		{ "key": "iy", "type": "number", "min": -2, "max": 2, "default": 0, "note": "中央の画像の位置（縦）" },
		{ "key": "wreact", "type": "enum", "values": "drops|pulse", "default": "drops", "note": "リズムへの反応（ウェーブ）" },
		{ "key": "calm", "type": "bool", "default": false, "note": "点滅をおさえる" },
		{ "key": "pline", "type": "bool", "default": true, "note": "白フチ（ポップ）" },
		{ "key": "pcolor", "type": "color", "default": "#ffffff", "note": "フチの色（ポップ）" },
		{ "key": "pshadow", "type": "bool", "default": false, "note": "影（ポップ）" },
		{ "key": "quality", "type": "enum", "values": "low|mid|high", "default": "mid", "note": "描画の細かさ" },
		{ "key": "width", "type": "int", "min": 16, "max": 7680, "default": 1920, "page": false, "note": "ソースの幅" },
		{ "key": "height", "type": "int", "min": 16, "max": 4320, "default": 1080, "page": false, "note": "ソースの高さ" },
		{ "key": "audio_source", "type": "source", "default": "", "page": false, "note": "反応する音声ソース" },
		{ "key": "ucolor1", "type": "color", "default": "", "optional": true, "page": false, "note": "自分の色（メイン）" },
		{ "key": "ucolor2", "type": "color", "default": "", "optional": true, "page": false, "note": "自分の色（サブ）" }
	] /*SCHEMA-END*/;
})(typeof window !== 'undefined' ? window : globalThis);
