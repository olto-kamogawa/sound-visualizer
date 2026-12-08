/*
 * 開発用の試作：レベルスタイル（音の「大きさ」だけに反応するインジケーター）
 *
 * 種類「レベル」のネオン（中の名前は lv）。本番の描画エンジン（engine.js）はそのまま使い、このファイルでスタイルと形を足す（hanabi.js・awa.js・osc.js と同じ作り）。
 * realaudio.js の次に読み込む（プラグインから届く音量 l と帯域 b を受け取るため）。
 *
 * 使う音のデータ（プラグインがすでに送っているもの。プラグインの改修は不要）
 *   l : 全体の音量 [dB]（音の振動の二乗平均。0 dB がいちばん大きい）
 * デモの音（疑似）では l が無いので、帯域の平均から音量らしい値を作る。
 *
 * 大きさ合わせ：ここ最近いちばん大きかった音を基準に自動で合わせる（曲の音量やマイクの音量の差を吸収。感度で微調整）
 *
 * 形：
 *   lvVU    メーター   … 針が振れる昔ながらのメーター
 *   lvBar   バー       … 1本のバーが伸び縮みする。ピークの印つき。縦長の画面でも横向き（縦にしたい人はOBS側で回す・2026/12/08 OLTO）。
 *   lvRing  フレーム   … 縁が大きさに合わせて光り、ふくらむ。音の立ち上がりで波紋。中は透明（カメラやアバターの後ろに）。丸／四角（lvframe）
 *   lvHist  トレイル   … ここ数秒の音量を流す。流れ方（lvtrail）：ライン＝山の形／バー＝バー並び
 *   lvIcon  アイコン   … 中央の画像（アイコン）の縁が光り、話すと弾む。雑談配信向け
 */
(function (AV) {
	'use strict';
	const TAU = Math.PI * 2;
	// 色（#rrggbb）に透明度をつける
	const rgba = (hex, a) => {
		const h = String(hex || '#ffffff');
		return `rgba(${parseInt(h.slice(1, 3), 16)},${parseInt(h.slice(3, 5), 16)},${parseInt(h.slice(5, 7), 16)},${a})`;
	};
	const STYLES = AV.STYLES,
		THEMES = AV.THEMES;
	const FLOOR_DB = -50, // デモの音で使う：音量らしい値の下限と上限
		TOP_DB = -8;

	// 種類「レベル」のネオン（2026/12/05 決定：今の描き方をレベルのネオンとして扱う）。
	// 中の名前は lv のまま。look＝設定画面で「どのスタイルの場所に出すか」（ネオンの準備中の札の代わりにこれを出す）
	STYLES.lv = {
		kind: 'level',
		look: 'neon',
		swatch: STYLES.neon.swatch, // 見本・名前・おすすめ配色はネオンと同じ
		label: STYLES.neon.label,
		sub: STYLES.neon.sub,
		themes: ['lvVU', 'lvBar', 'lvRing', 'lvHist', 'lvIcon'],
		bshape: 'round', // バーの形の初期値（丸）。選べるのは丸と四角
		bshapes: ['round', 'square'],
		palettes: STYLES.neon.palettes.concat([{ name: 'メーター', c1: '#3ee08f', c2: '#ff5a5a' }]), // ネオンの配色＋音量計らしい緑と赤
	};

	/* ---------- 音量を受け取る ---------- */
	// make-demo.cmake の ADDONS で読み込むと realaudio.js より前になるので、そのときはページの読み込み後につなぐ
	function hook() {
		if (!AV.RealAudio || AV.RealAudio.prototype.lvHooked) return;
		const push0 = AV.RealAudio.prototype.push;
		AV.RealAudio.prototype.push = function (d) {
			if (d && isFinite(Number(d.l))) this.lvDb = Number(d.l);
			return push0.call(this, d);
		};
		AV.RealAudio.prototype.lvHooked = true;
	}
	hook();
	// 設定画面の項目をレベルの形にも出す（dev.html を panel.html から作り直しても、このファイルだけで足りるように）
	//   中央の画像 → アイコン、ピークを表示 → バー
	function addFor(sel, theme) {
		for (const el of document.querySelectorAll(sel)) {
			const f = (el.dataset.for || '').split(' ');
			if (!f.includes(theme)) el.dataset.for = f.concat(theme).join(' ');
		}
	}
	function patchPage() {
		hook();
		const img = document.getElementById('img'),
			peaks = document.getElementById('peaks');
		if (img) addFor('[data-for]:has(#img)', 'lvIcon');
		if (peaks) addFor('[data-for]:has(#peaks)', 'lvBar');
		// ポップの設定（縁をつける・縁の色・影）をレベルのポップでも出す
		const popSec = document.querySelector('.group[data-style="pop"]');
		if (popSec) popSec.dataset.style = 'pop lvPop';
		// 「線の太さ」（見た目の調整）をレベルのポップでも出す（縁の太さに効く・2026/12/06）。
		// レベルのネオン・クールには外の縁がないので出さない。「バーの太さ」とバーの説明文はレベルでは隠す
		const lw = document.getElementById('lwidth'),
			lwSec = lw && lw.closest('section[data-for]');
		if (lwSec) {
			for (const t of ['lvVU', 'lvBar', 'lvRing', 'lvHist', 'lvIcon']) addFor('section[data-for]:has(#lwidth)', t);
			const addHide = (el, ks) => {
				const hs = (el.dataset.hideStyle || '').split(' ').filter(Boolean);
				for (const k of ks) if (!hs.includes(k)) hs.push(k);
				el.dataset.hideStyle = hs.join(' ');
			};
			addHide(lwSec, ['lv', 'lvCool']);
			for (const p of lwSec.querySelectorAll('p.hint')) addHide(p, ['lvPop']);
		}
		// バーの形（丸／四角）をレベルのバーにも出す。ブロックはレベルでは選べない
		if (document.getElementById('bshape')) {
			addFor('[data-for]:has(#bshape)', 'lvBar');
			const bl = document.querySelector('#bshape button[data-v="blocks"]');
			if (bl) {
				const hs = (bl.dataset.hideStyle || '').split(' ').filter(Boolean);
				for (const k of ['lv', 'lvPop', 'lvCool']) if (!hs.includes(k)) hs.push(k);
				bl.dataset.hideStyle = hs.join(' ');
			}
		}
	}
	// 「縁の形」（丸／四角）の項目を、ピークの項目のすぐ後ろに足す。
	// dev.html の設定の読み書きより先に足しておく（このファイルは dev.html の設定の処理より前に読み込まれる）
	function addFrameRow() {
		const peaks = document.getElementById('peaks');
		if (!peaks || document.getElementById('lvframe')) return;
		const row = peaks.closest('[data-for]');
		const div = document.createElement('div');
		div.className = 'field';
		div.dataset.for = 'lvRing';
		div.innerHTML = '<span>縁の形</span><div class="seg full" id="lvframe" style="grid-template-columns:1fr 1fr"><button data-v="round">丸</button><button data-v="square">四角</button></div>';
		row.after(div);
		// メーターの「背景を表示」（箱・枠のあり／なし）
		if (!document.getElementById('lvbg')) {
			const t = document.createElement('div');
			t.className = 'toggle';
			t.dataset.for = 'lvVU';
			t.innerHTML = '<span>背景を表示</span><label class="switch"><input type="checkbox" id="lvbg"><span></span></label>';
			div.after(t);
		}
		// トレイルの「流れ方」（ライン＝山の形／バー＝バー並び・2026/12/06）
		if (!document.getElementById('lvtrail')) {
			const f = document.createElement('div');
			f.className = 'field';
			f.dataset.for = 'lvHist';
			f.innerHTML = '<span>流れ方</span><div class="seg full" id="lvtrail" style="grid-template-columns:1fr 1fr"><button data-v="line">ライン</button><button data-v="bars">バー</button></div>';
			(document.getElementById('lvbg') ? document.getElementById('lvbg').closest('.toggle') : div).after(f);
		}
	}
	addFrameRow();
	if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', patchPage);
	else patchPage();
	// 今の音量 [dB]（感度をかけたもの）
	function rawDb(audio, o) {
		let db;
		if (audio.lvDb !== undefined) {
			const quiet = audio.t - (audio.recvT ?? -99) > 0.3; // 音が届いていない
			db = quiet ? -90 : audio.lvDb;
		} else {
			// デモの音：帯域の平均から作る
			const b = audio.bins;
			let s = 0,
				n = 0;
			for (let i = 0; i < b.length; i++, n++) s += b[i];
			db = FLOOR_DB + (TOP_DB - FLOOR_DB) * Math.min(1, ((s / n) * 1.25) / Math.max(0.3, o.intensity || 1));
		}
		return db; // 感度は自動の大きさ合わせのあとにかける（meter。2026-12-06 点検#16）
	}
	const RANGE = 24,
		REF_MIN = -32;

	// 音量の動き：上がるときは速く（約0.03秒）、下がるときはゆっくり（約0.3秒）。ピークは1.2秒止めてから落とす。
	// 音の立ち上がり（急に大きくなった瞬間）も見つける（波紋・弾む動き用）
	function meter(st, audio, o, dt) {
		dt = Math.min(0.1, dt || 1 / 60);
		// 自動の大きさ合わせ：ここ最近いちばん大きかった音量（ref）を 0.9 の位置に置き、そこから 24dB 下までを 0〜0.9 にする。
		// ref は上がるときはすぐ、下がるときは1秒に0.8dBずつ。-32dB より下げない（静かな部屋の雑音を大きく見せない）
		const db = rawDb(audio, o);
		if (st.ref === undefined) st.ref = Math.max(REF_MIN, db);
		st.ref = db > st.ref ? db : Math.max(REF_MIN, st.ref - dt * 0.8);
		// 音の感度（2026-12-06 点検#16）：自動の大きさ合わせ（ref）のあとにかける。前は合わせる前にかけていたので打ち消されていた。
		// 上げると、小さい声でも大きく振れる（大きい音は振り切れやすくなる）。1 で今まで通り
		const x = Math.max(0, Math.min(1, (db + 20 * Math.log10(o.gain || 1) - st.ref) / RANGE + 0.9));
		if (st.v === undefined) Object.assign(st, { v: x, slow: x, peak: x, peakT: 0, onsetT: 99 });
		// なめらかさ（2026-12-06 点検#16）：針が音を追いかける速さ。標準（0.4）で今まで通り、0 で約4倍速く、1 で約2.5倍ゆっくり
		const sm = o.smooth == null ? 0.4 : o.smooth,
			sf = sm <= 0.4 ? 0.25 + 0.75 * (sm / 0.4) : 1 + ((sm - 0.4) / 0.6) * 1.5;
		st.v += (x - st.v) * (1 - Math.exp(-dt / ((x > st.v ? 0.03 : 0.3) * sf)));
		st.slow += (st.v - st.slow) * (1 - Math.exp(-dt / 0.45));
		st.onsetT += dt;
		st.onset = false;
		if (st.v - st.slow > 0.1 && st.v > 0.25 && st.onsetT > 0.22) {
			st.onset = true;
			st.onsetT = 0;
		}
		if (st.v >= st.peak) {
			st.peak = st.v;
			st.peakT = 0;
		} else {
			st.peakT += dt;
			if (st.peakT > 1.2) st.peak = Math.max(st.v, st.peak - dt * 0.6);
		}
		return st.v;
	}

	/* ---------- 共通の部品 ---------- */
	const FONT = '"AV UI","Zen Kaku Gothic New","Segoe UI","Yu Gothic UI",sans-serif';
	function begin(ctx, w, h) {
		ctx.clearRect(0, 0, w, h);
		ctx.lineJoin = 'round';
		ctx.lineCap = 'round';
		return Math.max(0.35, Math.min(w, h) / 1080);
	}
	// メイン → サブ の色を、音量に合わせて（大きい所だけサブ）
	function hexMix(a, b, t) {
		const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
		const A = p(a),
			B = p(b);
		return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join('');
	}
	const HOT = 0.82; // ここから先は「大きすぎ」の色（サブカラー）
	// メーターの色：塗り分けが「グラデーション」なら、目盛りの左端＝c0 から右端＝c1 へなめらかに変える（境目なし・2026/12/06）。
	// それ以外（交互・1色）は今まで通り、大きすぎ（HOT）から先をサブカラーにする
	const meterGrad = (o) => o.cfill === 'grad';
	// バー・フレーム・アイコンの塗り分け（2026/12/06 OLTO決定）
	//   グラデーション＝メイン→サブへなめらかに（バーは左端→右端、輪は上→下→上）
	//   交互＝バーは今まで通り（大きすぎの所からサブ）。フレーム・アイコンは「内側＝メイン、外側＝サブ」で色を分ける（各形の中で）。
	//         クールのアイコンの目盛りは1本ずつ交互
	//   1色＝今まで通り
	const fillMode = (o) => (o.cfill === 'grad' ? 'grad' : '');
	const altOn = (o) => o.cfill === 'alt' && String(o.color1).toLowerCase() !== String(o.color2).toLowerCase();
	// バーの t（0〜1）の位置の色
	function colAlong(o, t) {
		if (fillMode(o) === 'grad') return hexMix(o.color1, o.color2, Math.max(0, Math.min(1, t)));
		return t > HOT ? o.color2 : o.color1;
	}
	// 左右に伸びるバーの塗り（グラデーション。色はバー全体に固定）
	function barPaint(ctx, o, x0, len) {
		const g = ctx.createLinearGradient(x0, 0, x0 + len, 0);
		g.addColorStop(0, o.color1);
		g.addColorStop(1, o.color2);
		return g;
	}
	// 輪（丸・四角の縁）の塗り：中心から見た角度で色を決める。上＝メイン、下＝サブ
	function ringPaint(ctx, o, cx, cy) {
		const g = ctx.createConicGradient(-Math.PI / 2, cx, cy);
		g.addColorStop(0, o.color1);
		g.addColorStop(0.5, o.color2);
		g.addColorStop(1, o.color1);
		return g;
	}
	// 輪のまわりの目盛り（クール）の色：グラデーション＝点く順にメイン→サブ
	function tickCol(o, t) {
		if (fillMode(o) === 'grad') return hexMix(o.color1, o.color2, Math.max(0, Math.min(1, t)));
		return t > HOT ? o.color2 : o.color1;
	}
	function arcGrad(ctx, cx, cy, A0, A1, c0, c1) {
		const g = ctx.createConicGradient(A0, cx, cy),
			span = (A1 - A0) / TAU;
		g.addColorStop(0, c0);
		g.addColorStop(span, c1);
		g.addColorStop(1, c1);
		return g;
	}

	/* ---------- ① VUメーター ---------- */
	THEMES.lvVU = {
		label: 'メーター',
		desc: '針が振れる昔ながらのメーターです。針はなめらかに動きます',
		styles: ['lv'],
		create() {
			return { m: {}, a: 0, va: 0 };
		},
		draw(ctx, w, h, audio, o, st, dt) {
			const u = begin(ctx, w, h),
				v = meter(st.m, audio, o, dt);
			dt = Math.min(0.1, dt || 1 / 60);
			// 針：ばねのように追いかける（本物のVUメーターの「約0.3秒で振れる」動き）。振り切れたら一瞬止まる
			const a = needle(st, v, dt);
			// 大きさ：横長の箱（3:2）を画面に収める
			const bw = Math.min(w * 0.9, h * 0.9 * 1.5),
				bh = bw / 1.5,
				bx = (w - bw) / 2,
				by = (h - bh) / 2,
				s = bw / 900;
			// 文字盤（「背景を表示」がオフなら描かない）
			if (o.lvbg !== false) {
				ctx.fillStyle = rgba(o.color1, 0.07);
				ctx.strokeStyle = rgba(o.color1, 0.35);
				ctx.lineWidth = 2 * s;
				ctx.beginPath();
				ctx.roundRect(bx, by, bw, bh, 28 * s);
				ctx.fill();
				ctx.stroke();
			}
			const cx = w / 2,
				cy = by + bh * 0.92,
				R = bh * 0.68,
				A0 = -Math.PI / 2 - 0.82,
				A1 = -Math.PI / 2 + 0.82;
			const ang = (t) => A0 + (A1 - A0) * t;
			// 目盛りの帯：ふつう＝メイン、大きすぎ＝サブ
			ctx.lineCap = 'butt';
			ctx.lineWidth = 7 * s;
			const gr = meterGrad(o),
				mcol = (t, al) => (gr ? rgba(hexMix(o.color1, o.color2, t), al) : t >= HOT ? o.color2 : rgba(o.color1, al));
			ctx.strokeStyle = gr ? arcGrad(ctx, cx, cy, A0, A1, rgba(o.color1, 0.85), o.color2) : rgba(o.color1, 0.85);
			ctx.beginPath();
			ctx.arc(cx, cy, R, ang(0), ang(HOT));
			ctx.stroke();
			ctx.strokeStyle = gr ? arcGrad(ctx, cx, cy, A0, A1, rgba(o.color1, 0.85), o.color2) : o.color2;
			ctx.lineWidth = 14 * s;
			ctx.beginPath();
			ctx.arc(cx, cy, R + 3.5 * s, ang(HOT), ang(1));
			ctx.stroke();
			// 細かい目盛りと数字
			const marks = [[0, '-20'], [0.24, '-10'], [0.4, '-7'], [0.52, '-5'], [0.64, '-3'], [0.76, '-1'], [HOT, '0'], [0.88, '+1'], [0.94, '+2'], [1, '+3']];
			ctx.font = `600 ${Math.round(30 * s)}px ${FONT}`;
			ctx.textAlign = 'center';
			ctx.textBaseline = 'middle';
			for (const [t, lab] of marks) {
				const an = ang(t);
				ctx.strokeStyle = mcol(t, 0.9);
				ctx.lineWidth = 3 * s;
				ctx.beginPath();
				ctx.moveTo(cx + Math.cos(an) * (R + 8 * s), cy + Math.sin(an) * (R + 8 * s));
				ctx.lineTo(cx + Math.cos(an) * (R + 30 * s), cy + Math.sin(an) * (R + 30 * s));
				ctx.stroke();
				ctx.fillStyle = mcol(t, 0.9);
				ctx.fillText(lab, cx + Math.cos(an) * (R + 58 * s), cy + Math.sin(an) * (R + 58 * s));
			}
			ctx.lineWidth = 2 * s;
			ctx.strokeStyle = rgba(o.color1, 0.5);
			for (let t = 0.04; t < 1; t += 0.04) {
				const an = ang(t);
				ctx.beginPath();
				ctx.moveTo(cx + Math.cos(an) * (R + 8 * s), cy + Math.sin(an) * (R + 8 * s));
				ctx.lineTo(cx + Math.cos(an) * (R + 18 * s), cy + Math.sin(an) * (R + 18 * s));
				ctx.stroke();
			}
			ctx.font = `700 ${Math.round(46 * s)}px ${FONT}`;
			ctx.fillStyle = rgba(o.color1, 0.75);
			ctx.fillText('VU', cx, cy - R * 0.38);
			// 大きすぎのランプ
			const hotOn = v > HOT;
			st.lamp = (st.lamp || 0) + ((hotOn ? 1 : 0) - (st.lamp || 0)) * Math.min(1, dt * (hotOn ? 30 : 4));
			ctx.fillStyle = rgba(o.color2, 0.15 + 0.85 * st.lamp);
			ctx.shadowColor = o.color2;
			ctx.shadowBlur = 24 * s * st.lamp;
			ctx.beginPath();
			ctx.arc(bx + bw - 60 * s, by + 56 * s, 13 * s, 0, TAU);
			ctx.fill();
			ctx.shadowBlur = 0;
			// 針
			const an = ang(a),
				col = hexMix(o.color1, o.color2, Math.max(0, Math.min(1, gr ? a : (a - HOT + 0.05) / 0.1)));
			ctx.lineCap = 'round';
			ctx.strokeStyle = '#ffffff';
			ctx.shadowColor = col;
			ctx.shadowBlur = 18 * s;
			ctx.lineWidth = 5 * s;
			ctx.beginPath();
			ctx.moveTo(cx + Math.cos(an) * R * 0.12, cy + Math.sin(an) * R * 0.12);
			ctx.lineTo(cx + Math.cos(an) * (R + 22 * s), cy + Math.sin(an) * (R + 22 * s));
			ctx.stroke();
			ctx.shadowBlur = 0;
			ctx.fillStyle = col;
			ctx.beginPath();
			ctx.arc(cx, cy, 16 * s, Math.PI, TAU);
			ctx.fill();
		},
	};

	/* ---------- ② バー ---------- */
	THEMES.lvBar = {
		label: 'バー',
		desc: '1本のバーが音の大きさで伸び縮みします',
		styles: ['lv'],
		create() {
			return { m: {} };
		},
		draw(ctx, w, h, audio, o, st, dt) {
			const u = begin(ctx, w, h),
				v = meter(st.m, audio, o, dt);
			// 縦長の画面でも横向きに描く（縦にしたい人はOBS側で回す・2026/12/08 OLTO）
			const [L, T] = [w, h];
			const len = L * 0.88,
				x0 = (L - len) / 2,
				th = Math.min(T * 0.22, Math.max(14 * u, L * 0.045)),
				y0 = T / 2 - th / 2,
				round = AV.barShape(o) === 'round', // バーの形（丸／四角。スペクトラムのバーと同じ設定）
				r = round ? th / 2 : Math.min(th / 2, 3 * u);
			// 下地
			ctx.fillStyle = rgba(o.color1, 0.1);
			ctx.strokeStyle = rgba(o.color1, 0.3);
			ctx.lineWidth = Math.max(1, 2 * u);
			ctx.beginPath();
			ctx.roundRect(x0, y0, len, th, r);
			ctx.fill();
			ctx.stroke();
			// 目盛り（ふつう＝メイン、大きすぎ＝サブ）
			for (let i = 0; i <= 20; i++) {
				const t = i / 20,
					x = x0 + len * t,
					big = i % 5 === 0;
				ctx.strokeStyle = fillMode(o) ? rgba(colAlong(o, Math.min(t, 0.999)), big ? 0.7 : 0.4) : t >= HOT ? rgba(o.color2, 0.8) : rgba(o.color1, big ? 0.6 : 0.3);
				ctx.beginPath();
				ctx.moveTo(x, y0 + th + th * 0.22);
				ctx.lineTo(x, y0 + th + th * (big ? 0.5 : 0.36));
				ctx.stroke();
			}
			// 中身：色はバー全体に対して固定（伸びるほど「大きすぎ」の色に近づく）
			let g = ctx.createLinearGradient(x0, 0, x0 + len, 0);
			g.addColorStop(0, o.color1);
			g.addColorStop(HOT - 0.06, o.color1);
			g.addColorStop(HOT + 0.02, o.color2);
			g.addColorStop(1, o.color2);
			if (fillMode(o)) g = barPaint(ctx, o, x0, len);
			const fw = Math.max(round ? th : 2 * u, len * v);
			ctx.save();
			ctx.beginPath();
			ctx.roundRect(x0, y0, len, th, r);
			ctx.clip();
			ctx.globalAlpha = v < 0.01 ? 0 : Math.min(1, v * 8);
			ctx.fillStyle = g;
			ctx.shadowColor = fillMode(o) ? colAlong(o, Math.min(v, 0.999)) : v > HOT ? o.color2 : o.color1;
			ctx.shadowBlur = 24 * u * (0.4 + v);
			ctx.beginPath();
			ctx.roundRect(x0, y0, fw, th, r);
			ctx.fill();
			ctx.restore();
			// ピークの印
			const pk = st.m.peak;
			if (o.peaks !== false && pk > 0.02) {
				const px = x0 + Math.max(r, len * pk) - 2 * u;
				ctx.fillStyle = pk >= HOT ? o.color2 : '#ffffff';
				ctx.globalAlpha = st.m.peakT > 1.2 ? 0.6 : 0.95;
				ctx.fillRect(px - 2.5 * u, y0 - th * 0.18, 5 * u, th * 1.36);
				ctx.globalAlpha = 1;
			}
		},
	};

	/* ---------- ③ 光の輪 ---------- */
	THEMES.lvRing = {
		label: 'フレーム',
		desc: '縁が音の大きさで光ります。中は透明です',
		styles: ['lv'],
		create() {
			return { m: {}, rip: [] };
		},
		draw(ctx, w, h, audio, o, st, dt) {
			const u = begin(ctx, w, h),
				v = meter(st.m, audio, o, dt);
			dt = Math.min(0.1, dt || 1 / 60);
			const m = Math.min(w, h),
				cx = w / 2,
				cy = h / 2,
				sq = o.lvframe === 'square';
			// 縁の形：丸＝中央の円、四角＝画面いっぱいの角丸の四角（光と波紋が収まる余白を残す）
			const R0 = m * 0.3,
				hw0 = w / 2 - m * 0.17,
				hh0 = h / 2 - m * 0.17,
				cr = m * 0.05;
			const grow = m * 0.024 * v * o.intensity; // 大きい音でふくらむ量
			const outline = (e) => {
				ctx.beginPath();
				if (sq) ctx.roundRect(cx - hw0 - e, cy - hh0 - e, 2 * (hw0 + e), 2 * (hh0 + e), cr + e);
				else ctx.arc(cx, cy, R0 + e, 0, TAU);
			};
			if (st.m.onset) st.rip.push({ e: grow, a: 0.5 + 0.5 * v });
			for (const p of st.rip) {
				p.e += m * 0.32 * dt;
				p.a -= dt * 0.9;
			}
			st.rip = st.rip.filter((p) => p.a > 0 && p.e < m * (sq ? 0.16 : 0.45));
			const col = hexMix(o.color1, o.color2, Math.max(0, (v - 0.55) / 0.4));
			// グラデーション・交互：縁・光・波紋を角度で塗り分ける（音の大きさは明るさ・太さで見せる）
			const fm = fillMode(o),
				paint = fm ? ringPaint(ctx, o, cx, cy) : null,
				alt = altOn(o), // 交互：縁＝メイン、広がる光と波紋＝サブ
				glowCol = alt ? o.color2 : col,
				ink = (a) => {
					if (paint) {
						ctx.strokeStyle = paint;
						ctx.globalAlpha = a;
					} else ctx.strokeStyle = rgba(glowCol, a);
				};
			// 波紋
			ctx.lineWidth = 3 * u;
			for (const p of st.rip) {
				ink(p.a * 0.6 * (sq ? 1 - p.e / (m * 0.16) : 1));
				outline(p.e);
				ctx.stroke();
			}
			ctx.globalAlpha = 1;
			// 外側にひろがる光（にじみ）：外へ行くほど薄くなるよう線を重ねる。縁の内側（カメラなど）には光をかけない
			const gw = m * (0.03 + 0.12 * v);
			ctx.save();
			const out = new Path2D();
			out.rect(0, 0, w, h);
			if (sq) out.roundRect(cx - hw0 - grow, cy - hh0 - grow, 2 * (hw0 + grow), 2 * (hh0 + grow), cr + grow);
			else out.arc(cx, cy, R0 + grow, 0, TAU);
			ctx.clip(out, 'evenodd');
			const L = 14;
			for (let k = L; k >= 1; k--) {
				ink((0.5 * v) / L);
				ctx.lineWidth = ((gw * k) / L) * 2;
				outline(grow);
				ctx.stroke();
			}
			ctx.restore();
			// 静かなときの細い縁
			ink(0.3);
			if (!paint) ctx.strokeStyle = rgba(o.color1, 0.3);
			ctx.lineWidth = 2 * u;
			outline(0);
			ctx.stroke();
			// 本体の縁：大きいほど太く・明るく
			ctx.strokeStyle = paint || (alt ? o.color1 : col);
			ctx.globalAlpha = 0.25 + 0.75 * Math.min(1, v * 1.4);
			ctx.shadowColor = paint ? hexMix(o.color1, o.color2, 0.5) : glowCol;
			ctx.shadowBlur = 30 * u * v;
			ctx.lineWidth = (3 + 14 * v) * u;
			outline(grow);
			ctx.stroke();
			ctx.shadowBlur = 0;
			ctx.globalAlpha = 1;
		},
	};

	/* ---------- ④ アイコン ---------- */
	THEMES.lvIcon = {
		label: 'アイコン',
		desc: '中央の画像の縁が音の大きさで光ります。音声ソースをマイクにすると、話すときだけ光ります',
		styles: ['lv'],
		create() {
			return { m: {}, hop: 0, hv: 0, lit: 0 };
		},
		draw(ctx, w, h, audio, o, st, dt) {
			const u = begin(ctx, w, h),
				v = meter(st.m, audio, o, dt);
			dt = Math.min(0.1, dt || 1 / 60);
			// 話している／黙っている（少し粘ってから切り替える）
			const talk = v > 0.32;
			st.lit += ((talk ? 1 : 0) - st.lit) * Math.min(1, dt * (talk ? 14 : 3));
			// 話しはじめ・強い立ち上がりで、ぴょんと上に
			if (st.m.onset) st.hv = Math.max(st.hv, 1);
			st.hop += st.hv * dt * 9;
			st.hv -= dt * 18;
			if (st.hop <= 0) {
				st.hop = 0;
				st.hv = Math.max(0, st.hv);
			}
			const m = Math.min(w, h),
				r = m * 0.3 * (1 + 0.04 * v * o.intensity),
				cx = w / 2,
				cy = h / 2 - Math.min(1, st.hop) * m * 0.035 * o.intensity;
			// 画像
			if (o.image && st.imgSrc !== o.image) {
				st.imgSrc = o.image;
				st.img = new Image();
				st.img.src = o.image;
			}
			if (!o.image) st.img = null;
			const hasImg = st.img && st.img.complete && st.img.naturalWidth;
			const col = hexMix(o.color1, o.color2, Math.max(0, (v - 0.6) / 0.35));
			// 縁の光
			const gw = m * (0.02 + 0.09 * v) * st.lit;
			const paint = fillMode(o) ? ringPaint(ctx, o, cx, cy) : null;
			if (gw > 0.5 && paint) {
				// グラデーション・交互：外へ行くほど薄くなる線を重ねる（色は角度で塗り分け）
				const L = 12;
				ctx.strokeStyle = paint;
				for (let k = L; k >= 1; k--) {
					ctx.globalAlpha = (0.7 * st.lit) / L;
					ctx.lineWidth = ((gw * k) / L) * 2;
					ctx.beginPath();
					ctx.arc(cx, cy, r, 0, TAU);
					ctx.stroke();
				}
				ctx.globalAlpha = 1;
			} else if (gw > 0.5) {
				const g = ctx.createRadialGradient(cx, cy, r, cx, cy, r + gw);
				if (altOn(o)) {
					// 交互：縁に近い内側＝メイン、外側＝サブ
					g.addColorStop(0, rgba(o.color1, 0.75 * st.lit));
					g.addColorStop(0.4, rgba(o.color2, 0.5 * st.lit));
					g.addColorStop(1, rgba(o.color2, 0));
				} else {
				g.addColorStop(0, rgba(col, 0.7 * st.lit));
				g.addColorStop(1, rgba(col, 0));
				}
				ctx.fillStyle = g;
				ctx.beginPath();
				ctx.arc(cx, cy, r + gw, 0, TAU);
				ctx.fill();
			}
			// 中身
			ctx.save();
			ctx.beginPath();
			ctx.arc(cx, cy, r, 0, TAU);
			ctx.clip();
			if (hasImg) {
				const sc = Math.max((r * 2) / st.img.naturalWidth, (r * 2) / st.img.naturalHeight) * (o.izoom || 1);
				const iw = st.img.naturalWidth * sc,
					ih = st.img.naturalHeight * sc;
				ctx.drawImage(st.img, cx + (o.ix || 0) * r * 2 - iw / 2, cy + (o.iy || 0) * r * 2 - ih / 2, iw, ih);
			} else {
				// 画像がないとき：人の形の見本
				ctx.fillStyle = rgba(o.color1, 0.18);
				ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
				ctx.fillStyle = rgba(o.color1, 0.55);
				ctx.beginPath();
				ctx.arc(cx, cy - r * 0.18, r * 0.36, 0, TAU);
				ctx.fill();
				ctx.beginPath();
				ctx.ellipse(cx, cy + r * 0.82, r * 0.68, r * 0.55, 0, 0, TAU);
				ctx.fill();
			}
			// 黙っているときは少し暗く
			ctx.fillStyle = `rgba(0,0,0,${0.38 * (1 - st.lit)})`;
			ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
			ctx.restore();
			// 縁の線
			ctx.strokeStyle = st.lit > 0.05 ? paint || (altOn(o) ? o.color1 : col) : rgba(o.color1, 0.35);
			ctx.globalAlpha = 0.35 + 0.65 * st.lit;
			ctx.shadowColor = paint ? hexMix(o.color1, o.color2, 0.5) : altOn(o) ? o.color1 : col;
			ctx.shadowBlur = 20 * u * st.lit;
			ctx.lineWidth = (3 + 7 * v * st.lit) * u;
			ctx.beginPath();
			ctx.arc(cx, cy, r, 0, TAU);
			ctx.stroke();
			ctx.shadowBlur = 0;
			ctx.globalAlpha = 1;
		},
	};

	/* ---------- ⑤ 履歴 ---------- */
	THEMES.lvHist = {
		label: 'トレイル',
		desc: '直近6秒の音の大きさを、右から左へ流して見せます',
		styles: ['lv'],
		create() {
			return { m: {}, buf: new Float32Array(240), acc: 0 };
		},
		draw(ctx, w, h, audio, o, st, dt) {
			if (o.lvtrail === 'bars') return trailBars(ctx, w, h, audio, o, st, dt, 'neon');
			const u = begin(ctx, w, h),
				v = meter(st.m, audio, o, dt),
				B = st.buf,
				n = B.length;
			// 1秒に40個ずつ記録（240個＝6秒）
			st.acc += Math.min(0.1, dt || 1 / 60) * 40;
			while (st.acc >= 1) {
				st.acc -= 1;
				B.copyWithin(0, 1);
				B[n - 1] = v;
				st.cnt = (st.cnt || 0) + 1;
			}
			B[n - 1] = Math.max(B[n - 1], v);
			const x0 = w * 0.05,
				x1 = w * 0.95,
				base = h * 0.82,
				top = h * 0.18,
				H = base - top;
			const X = (i) => x0 + ((x1 - x0) * (i + st.acc)) / (n - 1) - ((x1 - x0) * 1) / (n - 1);
			const Y = (t) => base - H * t;
			// 「大きすぎ」の線
			ctx.setLineDash([8 * u, 8 * u]);
			ctx.strokeStyle = rgba(o.color2, 0.55);
			ctx.lineWidth = 1.5 * u;
			ctx.beginPath();
			ctx.moveTo(x0, Y(HOT));
			ctx.lineTo(x1, Y(HOT));
			ctx.stroke();
			ctx.setLineDash([]);
			ctx.strokeStyle = rgba(o.color1, 0.3);
			ctx.beginPath();
			ctx.moveTo(x0, base);
			ctx.lineTo(x1, base);
			ctx.stroke();
			// 山（なめらかにつなぐ）
			const path = new Path2D();
			path.moveTo(X(0), Y(B[0]));
			for (let i = 1; i < n; i++) {
				const xm = (X(i - 1) + X(i)) / 2,
					ym = (Y(B[i - 1]) + Y(B[i])) / 2;
				path.quadraticCurveTo(X(i - 1), Y(B[i - 1]), xm, ym);
			}
			path.lineTo(X(n - 1), Y(B[n - 1]));
			const fill = new Path2D(path);
			fill.lineTo(X(n - 1), base);
			fill.lineTo(X(0), base);
			fill.closePath();
			// 左端はふっと消す
			ctx.save();
			const fade = ctx.createLinearGradient(x0, 0, x0 + (x1 - x0) * 0.25, 0);
			fade.addColorStop(0, 'rgba(0,0,0,0)');
			fade.addColorStop(1, 'rgba(0,0,0,1)');
			const paint = (c1, c2) => {
				const g = ctx.createLinearGradient(0, base, 0, top);
				g.addColorStop(0, rgba(c1, 0));
				g.addColorStop(0.5, rgba(c1, 0.35));
				g.addColorStop(HOT, rgba(c2, 0.5));
				g.addColorStop(1, rgba(c2, 0.6));
				ctx.fillStyle = g;
				ctx.fill(fill);
				const lg = ctx.createLinearGradient(0, base, 0, top);
				lg.addColorStop(0, c1);
				lg.addColorStop(HOT - 0.05, c1);
				lg.addColorStop(HOT + 0.02, c2);
				lg.addColorStop(1, c2);
				ctx.strokeStyle = lg;
				ctx.lineWidth = 3 * u;
				ctx.shadowColor = c1;
				ctx.shadowBlur = 12 * u;
				ctx.stroke(path);
				ctx.shadowBlur = 0;
			};
			// 交互（2026/12/06 OLTO案）：線の色が1秒ごとにメイン⇔サブへ、ぬるっと入れ替わる（1秒目＝メイン、2秒目＝サブ…）。
			// 色は記録した時の色のまま左へ流れる。下の薄い塗りも線の色に合わせる
			if (o.cfill === 'alt') {
				const c = st.cnt || 0,
					colAt = (i) => {
						const t = 0.5 - 0.5 * Math.cos((Math.PI * (c - (n - 1 - i))) / 40);
						return hexMix(o.color1, o.color2, t);
					};
				const hg = (al) => {
					const g = ctx.createLinearGradient(X(0), 0, X(n - 1), 0);
					for (let i = 0; i < n; i += 4) g.addColorStop(Math.max(0, Math.min(1, i / (n - 1))), rgba(colAt(i), al));
					g.addColorStop(1, rgba(colAt(n - 1), al));
					return g;
				};
				// 塗り：横は線の色、縦は下ほど透明（別のキャンバスで作ってから重ねる）
				const off = st.off || (st.off = document.createElement('canvas'));
				if (off.width !== w || off.height !== h) {
					off.width = w;
					off.height = h;
				}
				const oc = off.getContext('2d');
				oc.globalCompositeOperation = 'source-over';
				oc.clearRect(0, 0, w, h);
				oc.fillStyle = hg(1);
				oc.fill(fill);
				oc.globalCompositeOperation = 'destination-in';
				const vg = oc.createLinearGradient(0, base, 0, top);
				vg.addColorStop(0, 'rgba(0,0,0,0)');
				vg.addColorStop(0.5, 'rgba(0,0,0,0.35)');
				vg.addColorStop(HOT, 'rgba(0,0,0,0.5)');
				vg.addColorStop(1, 'rgba(0,0,0,0.6)');
				oc.fillStyle = vg;
				oc.fillRect(0, 0, w, h);
				ctx.drawImage(off, 0, 0);
				// 線：光のにじみは太くて薄い線で（色が場所ごとに違うため）
				ctx.strokeStyle = hg(0.22);
				ctx.lineWidth = 12 * u;
				ctx.stroke(path);
				ctx.strokeStyle = hg(1);
				ctx.lineWidth = 3 * u;
				ctx.stroke(path);
				st.altCol = colAt(n - 1);
			} else paint(o.color1, o.color2);
			ctx.globalCompositeOperation = 'destination-in';
			ctx.fillStyle = fade;
			ctx.fillRect(0, 0, w, h);
			ctx.restore();
			// 今の音の点
			const col = o.cfill === 'alt' && st.altCol ? st.altCol : v > HOT ? o.color2 : o.color1;
			ctx.fillStyle = '#ffffff';
			ctx.shadowColor = col;
			ctx.shadowBlur = 20 * u;
			ctx.beginPath();
			ctx.arc(X(n - 1), Y(v), (6 + 6 * v) * u, 0, TAU);
			ctx.fill();
			ctx.shadowBlur = 0;
		},
	};


	/* ================= ポップ・クール（2026/12/05 試作） =================
	 * 同じ5つの形を、スペクトラムのポップ・クールに合わせて描き分ける。
	 *   ポップ：べた塗り＋白フチ（フチの色・影は「白フチ」「影」の設定に従う）。光のにじみなし。音の立ち上がりでぽよんと弾む
	 *   クール：細い線だけ。塗りなし・光なし。角は四角。小さな目盛りや数字で計測器のように
	 */
	STYLES.lvPop = Object.assign({}, { kind: 'level', look: 'pop', swatch: STYLES.pop.swatch, label: STYLES.pop.label, sub: STYLES.pop.sub, palettes: STYLES.pop.palettes, themes: STYLES.lv.themes, bshape: 'round', bshapes: ['round', 'square'] });
	STYLES.lvCool = Object.assign({}, { kind: 'level', look: 'cool', swatch: STYLES.cool.swatch, label: STYLES.cool.label, sub: STYLES.cool.sub, palettes: STYLES.cool.palettes, themes: STYLES.lv.themes, bshape: 'square', bshapes: ['round', 'square'] });
	const lookOf = (o) => (STYLES[o.style] && STYLES[o.style].look) || 'neon';

	// ---- 共通の部品 ----
	// ポップの弾み：立ち上がりで跳ねて、揺れながら戻る（1＝そのまま）。
	// 立ち上がりごとに「0から始まって、ふくらんで、揺れながら消える」動きを足し合わせる。
	// どの動きも0から始まるので、続けて来ても途中で跳ばない（ばねの計算をコマごとに進める作りではカクついたため・2026/12/05）
	function popScale(st, dt, o, amount = 1) {
		st.kicks = st.kicks || [];
		if (st.m.onset) {
			st.kicks.push({ t: 0, a: (0.075 * amount * (o.intensity || 1)) / (1 + st.kicks.length) });
			if (st.kicks.length > 3) st.kicks.shift();
		}
		const tau = 0.12, // ふくらみきるまでの時間
			f = 2.4; // 揺れの速さ（1秒あたり）
		let sum = 0;
		for (const k of st.kicks) {
			k.t += dt;
			const x = k.t / tau;
			sum += k.a * x * x * Math.exp(2 - 2 * x) * Math.cos(2 * Math.PI * f * Math.max(0, k.t - tau)); // 出だしもゆっくり
		}
		st.kicks = st.kicks.filter((k) => k.t < 1.5);
		st.pcur = sum;
		return 1 + sum;
	}
	// ポップのステッカー：影 → 塗り → フチ
	// 縁の太さ：スペクトラムのポップと同じ（1080pxあたり11px × 設定の「線の太さ」lwidth・2026/12/06）。k は部品ごとの倍率
	const popLW = (o, u, k = 1) => 11 * u * k * (o.lwidth == null ? 1 : o.lwidth);
	// lw は縁の太さ（px）。省略するとスペクトラムと同じ太さ
	function sticker(ctx, o, u, path, fill, lw = popLW(o, u)) {
		if (o.pshadow) {
			ctx.save();
			ctx.translate(5 * u, 7 * u);
			ctx.fillStyle = 'rgba(0,0,0,0.35)';
			ctx.fill(path);
			if (o.pline !== false) {
				ctx.strokeStyle = 'rgba(0,0,0,0.35)';
				ctx.lineWidth = lw;
				ctx.stroke(path);
			}
			ctx.restore();
		}
		if (fill) {
			ctx.fillStyle = fill;
			ctx.fill(path);
		}
		if (o.pline !== false) {
			ctx.strokeStyle = o.pcolor || '#ffffff';
			ctx.lineWidth = lw;
			ctx.lineJoin = 'round';
			ctx.stroke(path);
		}
	}
	const rr = (x, y, w, h, r) => {
		const p = new Path2D();
		p.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
		return p;
	};
	const circ = (x, y, r) => {
		const p = new Path2D();
		p.arc(x, y, Math.max(0, r), 0, TAU);
		return p;
	};
	// 針（メーター）：ばねで追いかける
	// 針：ばねのように追いかける。上がっていた針が下がり始める瞬間（振れの向きがマイナスに変わるとき）に、
	// PIN_HOLD 秒だけその場で止まってから戻る（針が一瞬ためてから戻る感じ・2026/12/06 OLTOの希望）
	const PIN_HOLD = window.LV_PIN_HOLD !== undefined ? window.LV_PIN_HOLD : 0.05;
	function needle(st, v, dt) {
		if (st.pinT > 0) {
			st.pinT -= dt;
			return Math.max(-0.03, Math.min(1.06, st.a));
		}
		const k = 90,
			c = 2 * Math.sqrt(k) * 0.82;
		const up = st.va > 0;
		st.va += (k * (v - st.a) - c * st.va) * dt;
		st.a += st.va * dt;
		if (up && st.va <= 0 && st.a > 0.02 && PIN_HOLD > 0) {
			st.pinT = PIN_HOLD;
			st.va = 0;
		}
		return Math.max(-0.03, Math.min(1.06, st.a));
	}
	// 履歴（トレイル）：1秒に rate 個ずつ記録
	function record(st, v, dt, rate) {
		const B = st.buf,
			n = B.length;
		st.acc += dt * rate;
		while (st.acc >= 1) {
			st.acc -= 1;
			B.copyWithin(0, 1);
			B[n - 1] = v;
			st.cnt = (st.cnt || 0) + 1; // これまでに記録した数（交互の帯を中身と一緒に流すため）
		}
		B[n - 1] = Math.max(B[n - 1], v);
	}
	// 色を暗くする（t＝残す明るさ 0〜1）
	const shade = (hex, t) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(String(hex).slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('');
	const dbText = (t) => {
		const d = Math.round((t - 0.9) * RANGE);
		return d > 0 ? '+' + d : String(d);
	};

	const POPD = {},
		COOLD = {};

	/* ---------- メーター ---------- */
	POPD.lvVU = function (ctx, w, h, audio, o, st, dt) {
		const u = begin(ctx, w, h),
			v = meter(st.m, audio, o, dt),
			a = needle(st, v, dt),
			sc = 1; // 箱ごと弾む動きはなし（2026/12/05）
		const bw = Math.min(w * 0.86, h * 0.86 * 1.5),
			bh = bw / 1.5,
			s = bw / 900;
		ctx.translate(w / 2, h / 2);
		ctx.scale(sc, sc);
		ctx.translate(-w / 2, -h / 2);
		const bx = (w - bw) / 2,
			by = (h - bh) / 2;
		const bg = o.lvbg !== false;
		if (bg) sticker(ctx, o, s * 1.6, rr(bx, by, bw, bh, 60 * s), o.color1, popLW(o, u));
		// 1色（サブカラーを使わない）のときは、大きすぎの帯をメインの濃い色に、針を白にする（箱と同じ色で消えないように）
		// 背景なしのときは、ふつうの帯をメインの色、大きすぎの帯をサブ（1色なら白）にする
		const solid = String(o.color2).toLowerCase() === String(o.color1).toLowerCase(),
			hotCol = bg ? (solid ? shade(o.color1, 0.55) : o.color2) : solid ? '#ffffff' : o.color2,
			normCol = bg ? 'rgba(255,255,255,0.9)' : o.color1,
			needleCol = solid ? '#ffffff' : o.color2;
		const cx = w / 2,
			cy = by + bh * 0.88,
			R = bh * 0.6,
			A0 = -Math.PI / 2 - 0.78,
			A1 = -Math.PI / 2 + 0.78,
			ang = (t) => A0 + (A1 - A0) * t;
		// 目盛りの帯：太い丸い帯。大きすぎの所はサブカラー
		ctx.lineCap = 'round';
		if (!bg && o.pline !== false) {
			// 背景なし：帯にも白フチ
			ctx.strokeStyle = o.pcolor || '#ffffff';
			ctx.lineWidth = 26 * s + popLW(o, u);
			ctx.beginPath();
			ctx.arc(cx, cy, R, ang(0), ang(1));
			ctx.stroke();
		}
		// 帯は針の所まで色がつき、針の位置でぴったり色が変わる（2026/12/06）。
		// 先は丸く、色の境目（針の所・大きすぎの所）は切りっぱなし
		const bw2 = 26 * s;
		ctx.lineWidth = bw2;
		ctx.strokeStyle = bg ? 'rgba(255,255,255,0.3)' : shade(o.color1, 0.35); // まだ届いていない所（背景なしでは白フチが透けないよう、濃いめの色で塗りつぶす）
		ctx.beginPath();
		ctx.arc(cx, cy, R, ang(0), ang(1));
		ctx.stroke();
		const fa = Math.max(0, Math.min(1, a));
		const seg = (t0, t1, col) => {
			if (t1 <= t0) return;
			ctx.strokeStyle = col;
			ctx.lineCap = 'butt';
			ctx.beginPath();
			ctx.arc(cx, cy, R, ang(t0), ang(t1));
			ctx.stroke();
		};
		const cap = (t, col) => {
			ctx.fillStyle = col;
			ctx.beginPath();
			ctx.arc(cx + Math.cos(ang(t)) * R, cy + Math.sin(ang(t)) * R, bw2 / 2, 0, TAU);
			ctx.fill();
		};
		if (fa > 0.002 && meterGrad(o) && !solid) {
			// グラデーション：帯そのものを左（ふつうの色）から右（サブ）へなめらかに。針の所で色を切り替えない
			const c0 = bg ? '#ffffff' : o.color1;
			cap(0, c0);
			seg(0, fa, arcGrad(ctx, cx, cy, A0, A1, c0, hotCol));
			if (fa >= 1) cap(1, hotCol);
		} else if (fa > 0.002) {
			cap(0, normCol); // 根元の丸
			seg(0, Math.min(fa, HOT), normCol);
			seg(HOT, fa, hotCol);
			if (fa >= 1) cap(1, hotCol); // 振り切ったときは先も丸く
		}
		ctx.lineCap = 'round';
		// 目盛りの点
		ctx.fillStyle = 'rgba(255,255,255,0.95)';
		for (let i = 0; i <= 10; i++) {
			const an = ang(i / 10);
			ctx.beginPath();
			ctx.arc(cx + Math.cos(an) * (R + 40 * s), cy + Math.sin(an) * (R + 40 * s), (i % 5 ? 5 : 9) * s, 0, TAU);
			ctx.fill();
		}
		// 針：太い棒＋白フチ
		const an = ang(a),
			L = R + 22 * s;
		ctx.save();
		ctx.translate(cx, cy);
		ctx.rotate(an + Math.PI / 2);
		sticker(ctx, o, s * 1.6, rr(-9 * s, -L, 18 * s, L, 9 * s), needleCol, Math.min(popLW(o, u), 18 * s * 0.4)); // 縁を太くしても針の色が残るように
		ctx.restore();
		sticker(ctx, o, s * 1.6, circ(cx, cy, 30 * s), '#ffffff', popLW(o, u));
		ctx.fillStyle = o.color1;
		ctx.beginPath();
		ctx.arc(cx, cy, 12 * s, 0, TAU);
		ctx.fill();
	};
	COOLD.lvVU = function (ctx, w, h, audio, o, st, dt) {
		const u = begin(ctx, w, h),
			v = meter(st.m, audio, o, dt),
			a = needle(st, v, dt);
		const bw = Math.min(w * 0.9, h * 0.9 * 1.5),
			bh = bw / 1.5,
			bx = (w - bw) / 2,
			by = (h - bh) / 2,
			s = bw / 900,
			lw = Math.max(1, 1.6 * s);
		ctx.lineCap = 'butt';
		ctx.lineWidth = lw;
		if (o.lvbg !== false) {
			ctx.strokeStyle = rgba(o.color1, 0.35);
			ctx.strokeRect(bx, by, bw, bh);
			// 四隅の小さなかぎ
			ctx.strokeStyle = o.color1;
			const k = 22 * s;
			for (const [x, y, sx, sy] of [[bx, by, 1, 1], [bx + bw, by, -1, 1], [bx, by + bh, 1, -1], [bx + bw, by + bh, -1, -1]]) {
				ctx.beginPath();
				ctx.moveTo(x, y + sy * k);
				ctx.lineTo(x, y);
				ctx.lineTo(x + sx * k, y);
				ctx.stroke();
			}
		}
		const cx = w / 2,
			cy = by + bh * 0.9,
			R = bh * 0.66,
			A0 = -Math.PI / 2 - 0.82,
			A1 = -Math.PI / 2 + 0.82,
			ang = (t) => A0 + (A1 - A0) * t;
		const gr = meterGrad(o),
			mcol = (t, al) => (gr ? rgba(hexMix(o.color1, o.color2, Math.max(0, Math.min(1, t))), al) : t > HOT + 0.001 ? o.color2 : rgba(o.color1, al));
		if (gr) {
			ctx.strokeStyle = arcGrad(ctx, cx, cy, A0, A1, o.color1, o.color2);
			ctx.beginPath();
			ctx.arc(cx, cy, R, ang(0), ang(1));
			ctx.stroke();
		} else {
			ctx.strokeStyle = o.color1;
			ctx.beginPath();
			ctx.arc(cx, cy, R, ang(0), ang(HOT));
			ctx.stroke();
			ctx.strokeStyle = o.color2;
			ctx.beginPath();
			ctx.arc(cx, cy, R, ang(HOT), ang(1));
			ctx.stroke();
		}
		ctx.font = `400 ${Math.round(20 * s)}px ${FONT}`;
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		for (let i = 0; i <= 40; i++) {
			const t = i / 40,
				an = ang(t),
				big = i % 8 === 0;
			ctx.strokeStyle = mcol(t, big ? 0.9 : 0.45);
			ctx.beginPath();
			ctx.moveTo(cx + Math.cos(an) * (R + 6 * s), cy + Math.sin(an) * (R + 6 * s));
			ctx.lineTo(cx + Math.cos(an) * (R + (big ? 26 : 14) * s), cy + Math.sin(an) * (R + (big ? 26 : 14) * s));
			ctx.stroke();
			if (big) {
				ctx.fillStyle = mcol(t, 0.8);
				ctx.fillText(dbText(t), cx + Math.cos(an) * (R + 50 * s), cy + Math.sin(an) * (R + 50 * s));
			}
		}
		ctx.textAlign = 'left';
		ctx.fillStyle = rgba(o.color1, 0.6);
		ctx.fillText('dB', bx + 30 * s, by + 34 * s);
		ctx.textAlign = 'right';
		ctx.fillStyle = gr ? mcol(v, 0.9) : v > HOT ? o.color2 : rgba(o.color1, 0.6);
		ctx.fillText(dbText(v), bx + bw - 30 * s, by + 34 * s);
		// 針：細い線
		const an = ang(a);
		ctx.strokeStyle = gr ? hexMix(o.color1, o.color2, Math.max(0, Math.min(1, a))) : a > HOT ? o.color2 : o.color1;
		ctx.lineWidth = lw * 1.3;
		ctx.beginPath();
		ctx.moveTo(cx, cy);
		ctx.lineTo(cx + Math.cos(an) * (R + 20 * s), cy + Math.sin(an) * (R + 20 * s));
		ctx.stroke();
		ctx.beginPath();
		ctx.arc(cx, cy, 8 * s, Math.PI, TAU);
		ctx.stroke();
	};

	/* ---------- バー ---------- */
	// 縦長の画面でも横向きに描く（以前は回して縦にしていた。縦にしたい人はOBS側で回す・2026/12/08 OLTO）
	function barFrame(ctx, w, h) {
		return [w, h];
	}
	POPD.lvBar = function (ctx, w, h, audio, o, st, dt) {
		const u = begin(ctx, w, h),
			v = meter(st.m, audio, o, dt),
			sc = 1; // 弾んで太さが変わる動きはなし（音が急に大きくなる＝色が変わる瞬間に太くなって見えたため・2026/12/05）
		const [L, T] = barFrame(ctx, w, h);
		const len = L * 0.86,
			x0 = (L - len) / 2,
			th = Math.min(T * 0.26, Math.max(18 * u, L * 0.06)),
			y0 = T / 2 - th / 2,
			round = AV.barShape(o) === 'round',
			r = round ? th / 2 : 2 * u;
		// 下地：縁なしのときは、バーの長さが分かるようにメインの色をうっすら敷く
		sticker(ctx, o, u, rr(x0, y0, len, th, r), o.pline === false ? rgba(o.color1, 0.22) : 'rgba(0,0,0,0.25)');
		const fw = Math.max(round ? th : 2 * u, len * v * sc);
		ctx.save();
		ctx.clip(rr(x0, y0, len, th, r));
		if (fillMode(o)) {
			ctx.fillStyle = barPaint(ctx, o, x0, len);
			ctx.fillRect(x0, y0, fw, th);
		} else {
		ctx.fillStyle = o.color1;
		ctx.fillRect(x0, y0, Math.min(fw, len * HOT), th);
		}
		if (!fillMode(o) && fw > len * HOT) {
			ctx.fillStyle = o.color2;
			ctx.fillRect(x0 + len * HOT, y0, fw - len * HOT, th);
		}
		ctx.restore();
		if (o.pline !== false) {
			ctx.strokeStyle = o.pcolor || '#ffffff';
			ctx.lineWidth = popLW(o, u);
			ctx.stroke(rr(x0, y0, len, th, r));
			// 今の音の所に区切り線
			if (fw < len - r) {
				ctx.beginPath();
				ctx.moveTo(x0 + fw, y0 + 2 * u);
				ctx.lineTo(x0 + fw, y0 + th - 2 * u);
				ctx.stroke();
			}
		}
		// ピーク：バーの上に白い丸
		if (o.peaks !== false && st.m.peak > 0.02) sticker(ctx, o, u, circ(x0 + Math.max(r, len * st.m.peak), y0 - th * 0.45, th * 0.17), fillMode(o) ? '#ffffff' : st.m.peak > HOT ? o.color2 : '#ffffff', Math.min(popLW(o, u, 0.7), th * 0.17 * 0.8));
	};
	COOLD.lvBar = function (ctx, w, h, audio, o, st, dt) {
		const u = begin(ctx, w, h),
			v = meter(st.m, audio, o, dt);
		const [L, T] = barFrame(ctx, w, h);
		const len = L * 0.88,
			x0 = (L - len) / 2,
			th = Math.min(T * 0.16, Math.max(12 * u, L * 0.03)),
			y0 = T / 2 - th / 2,
			lw = Math.max(1, 1.5 * u);
		const round = AV.barShape(o) === 'round',
			box = rr(x0, y0, len, th, round ? th / 2 : 0);
		ctx.lineCap = 'butt';
		ctx.lineWidth = lw;
		ctx.strokeStyle = rgba(o.color1, 0.4);
		ctx.stroke(box);
		// 中身：細い縦線を並べる（大きすぎの所はサブカラー）。丸のときは丸い枠の中だけに
		ctx.save();
		ctx.clip(box);
		const N = 72,
			gap = len / N;
		for (let i = 0; i < N; i++) {
			const t = (i + 0.5) / N;
			if (t > v) break;
			ctx.strokeStyle = colAlong(o, t);
			ctx.beginPath();
			ctx.moveTo(x0 + gap * (i + 0.5), y0 + th * 0.18);
			ctx.lineTo(x0 + gap * (i + 0.5), y0 + th * 0.82);
			ctx.stroke();
		}
		ctx.restore();
		// ピーク：細い線
		if (o.peaks !== false && st.m.peak > 0.02) {
			ctx.strokeStyle = colAlong(o, Math.min(st.m.peak, 0.999));
			const px = x0 + len * st.m.peak;
			ctx.beginPath();
			ctx.moveTo(px, y0 - th * 0.35);
			ctx.lineTo(px, y0 + th * 1.35);
			ctx.stroke();
		}
		// 目盛りと数字
		ctx.font = `400 ${Math.round(Math.max(10, th * 0.55))}px ${FONT}`;
		ctx.textAlign = 'center';
		ctx.textBaseline = 'top';
		for (let i = 0; i <= 6; i++) {
			const t = (i / 6) * 0.9 + (i === 6 ? 0.1 : 0),
				x = x0 + len * t,
				hot = t > HOT;
			const tc = fillMode(o) === 'grad' ? rgba(colAlong(o, t), 0.8) : hot ? o.color2 : rgba(o.color1, 0.6);
			ctx.strokeStyle = tc;
			ctx.beginPath();
			ctx.moveTo(x, y0 + th + 4 * u);
			ctx.lineTo(x, y0 + th + th * 0.45);
			ctx.stroke();
			ctx.fillStyle = tc;
			ctx.fillText(dbText(t), x, y0 + th + th * 0.6);
		}
	};

	/* ---------- フレーム ---------- */
	function frameGeo(w, h, o) {
		const m = Math.min(w, h),
			sq = o.lvframe === 'square';
		return { m, sq, cx: w / 2, cy: h / 2, R0: m * 0.3, hw0: w / 2 - m * 0.17, hh0: h / 2 - m * 0.17, cr: m * 0.05 };
	}
	function framePath(g, e, crk = 1) {
		const p = new Path2D();
		if (g.sq) p.roundRect(g.cx - g.hw0 - e, g.cy - g.hh0 - e, 2 * (g.hw0 + e), 2 * (g.hh0 + e), (g.cr + e) * crk);
		else p.arc(g.cx, g.cy, Math.max(0, g.R0 + e), 0, TAU);
		return p;
	}
	// 縁の上の点（0〜1 で一周）。四角は周の長さで割り当てる
	function framePoint(g, t, e) {
		if (!g.sq) {
			const an = -Math.PI / 2 + t * TAU;
			return [g.cx + Math.cos(an) * (g.R0 + e), g.cy + Math.sin(an) * (g.R0 + e), Math.cos(an), Math.sin(an)];
		}
		const W = 2 * (g.hw0 + e),
			H = 2 * (g.hh0 + e),
			P = 2 * (W + H);
		let d = (((t % 1) + 1) % 1) * P;
		const x0 = g.cx - W / 2,
			y0 = g.cy - H / 2;
		if (d < W) return [x0 + d, y0, 0, -1];
		d -= W;
		if (d < H) return [x0 + W, y0 + d, 1, 0];
		d -= H;
		if (d < W) return [x0 + W - d, y0 + H, 0, 1];
		d -= W;
		return [x0, y0 + H - d, -1, 0];
	}
	// 四角の縁の目盛りの位置（上の辺の真ん中から時計回り）。[x, y, 外向きの向きx, y, 長い目盛りか]
	// 間かくはどの辺も同じ。各辺の真ん中に1本置いて左右対称にし、角の丸みのまわり（角から k の範囲）には置かない
	function squareTicks(g, e) {
		const W = 2 * (g.hw0 + e),
			H = 2 * (g.hh0 + e),
			x0 = g.cx - W / 2,
			y0 = g.cy - H / 2,
			k = (g.m * 30) / 1080, // 角から空ける長さ：長い目盛り（16）の倍くらい。22 だと詰まりすぎ（12-08 2:33 OLTO「ほんのちょっとだけ開く」）、0.06×m だとスカスカ（2:25）
			gap = (2 * (W + H)) / 96; // だいたいの間かく（前と同じくらいの本数）
		// 辺ごとに間かくをほんの少しだけ調整して、両端の目盛りがちょうど角から k の所に来るようにする（四隅の空きをそろえる）
		const side = (len) => {
			const reach = Math.max(0, len / 2 - k),
				half = Math.max(1, Math.round(reach / gap)),
				gs = reach / half;
			const r = [];
			for (let j = -half; j <= half; j++) r.push([j * gs, Math.abs(j) % 5 === 0]);
			return r;
		};
		const top = side(W),
			vert = side(H),
			out = [];
		// 上の辺（右半分）→ 右の辺 → 下の辺 → 左の辺 → 上の辺（左半分）
		for (const [d, M] of top) if (d >= 0) out.push([g.cx + d, y0, 0, -1, M]);
		for (const [d, M] of vert) out.push([x0 + W, g.cy + d, 1, 0, M]);
		for (const [d, M] of top) out.push([g.cx - d, y0 + H, 0, 1, M]);
		for (const [d, M] of vert) out.push([x0, g.cy - d, -1, 0, M]);
		for (const [d, M] of top) if (d < 0) out.push([g.cx + d, y0, 0, -1, M]);
		return out;
	}
	POPD.lvRing = function (ctx, w, h, audio, o, st, dt) {
		const u = begin(ctx, w, h),
			v = meter(st.m, audio, o, dt),
			g = frameGeo(w, h, o);
		const t = (8 + 26 * v) * u, // 太さ：大きいほど太い（弾む動きはなし・2026/12/05）
			e = 0;
		// 立ち上がりで、縁と同じ形（丸なら輪、四角なら四角い枠）が外へ飛び出す
		st.pops = st.pops || [];
		if (st.m.onset) st.pops.push({ e: e + t / 2, life: 1 });
		for (const p of st.pops) {
			p.e += g.m * (g.sq ? 0.22 : 0.3) * dt * (0.5 + p.life);
			p.life -= dt * 1.7;
		}
		st.pops = st.pops.filter((p) => p.life > 0);
		const paint = fillMode(o) ? ringPaint(ctx, o, g.cx, g.cy) : null,
			popCol = paint || (String(o.color2).toLowerCase() === String(o.color1).toLowerCase() ? o.color1 : o.color2);
		for (const p of st.pops) {
			const lw = Math.max(1, 7 * u * p.life),
				path = framePath(g, p.e + lw / 2);
			ctx.globalAlpha = Math.min(1, p.life * 1.6);
			if (o.pline !== false) {
				ctx.strokeStyle = o.pcolor || '#ffffff';
				ctx.lineWidth = lw + popLW(o, u, 0.55);
				ctx.stroke(path);
			}
			ctx.strokeStyle = popCol;
			ctx.lineWidth = lw;
			ctx.stroke(path);
			ctx.globalAlpha = 1;
		}
		// 太い縁：縁の中心の線を太く引く（四角の角でも太さが変わらない）。白フチは、少し太い白い線を下に敷く
		const mid = framePath(g, e);
		ctx.lineJoin = 'round';
		// 影（2026-12-06 点検#11）：ほかのポップの部品（sticker）と同じ、右下にずらした半透明の黒
		if (o.pshadow) {
			ctx.save();
			ctx.translate(5 * u, 7 * u);
			ctx.strokeStyle = 'rgba(0,0,0,0.35)';
			ctx.lineWidth = t + (o.pline !== false ? popLW(o, u) : 0);
			ctx.stroke(mid);
			ctx.restore();
		}
		if (o.pline !== false) {
			ctx.strokeStyle = o.pcolor || '#ffffff';
			ctx.lineWidth = t + popLW(o, u);
			ctx.stroke(mid);
		}
		ctx.strokeStyle = paint || (altOn(o) ? o.color1 : v > HOT ? o.color2 : o.color1);
		ctx.lineWidth = t;
		ctx.stroke(mid);
		// 交互：縁の外側の半分をサブで塗る（内側＝メイン、外側＝サブ）
		if (!paint && altOn(o)) {
			ctx.strokeStyle = o.color2;
			ctx.lineWidth = t / 2;
			ctx.stroke(framePath(g, e + t / 4));
		}
	};
	COOLD.lvRing = function (ctx, w, h, audio, o, st, dt) {
		const u = begin(ctx, w, h),
			v = meter(st.m, audio, o, dt),
			g = frameGeo(w, h, o),
			lw = Math.max(1, 1.6 * u);
		dt = Math.min(0.1, dt || 1 / 60);
		ctx.lineCap = 'butt';
		ctx.lineWidth = lw;
		// 細い縁（そのまま）
		const alt = altOn(o); // 交互：内側の線＝メイン、外へ離れる線と波紋＝サブ
		ctx.strokeStyle = alt ? o.color1 : rgba(o.color1, 0.5);
		ctx.stroke(framePath(g, 0));
		// 2本目の線：音の大きさのぶん外へ離れる
		const e = g.m * 0.07 * v;
		const paint = fillMode(o) ? ringPaint(ctx, o, g.cx, g.cy) : null;
		ctx.strokeStyle = paint || (alt ? o.color2 : v > HOT ? o.color2 : o.color1);
		ctx.stroke(framePath(g, e));
		// 立ち上がりの波紋：細い線が外へ
		st.rip = st.rip || [];
		if (st.m.onset) st.rip.push({ e, a: 1 });
		for (const p of st.rip) {
			p.e += g.m * 0.2 * dt;
			p.a -= dt * 1.2;
		}
		st.rip = st.rip.filter((p) => p.a > 0);
		for (const p of st.rip) {
			if (paint) {
				ctx.strokeStyle = paint;
				ctx.globalAlpha = 0.5 * p.a;
			} else ctx.strokeStyle = rgba(alt ? o.color2 : o.color1, 0.5 * p.a);
			ctx.stroke(framePath(g, p.e));
			ctx.globalAlpha = 1;
		}
		// 縁のまわりの目盛り：音の大きさのぶんだけ明るく（上から時計回り）
		// 四角（12-08 OLTO「縦横が混ざって角で重なる」）：辺ごとに同じ間かくで、辺の真ん中から左右対称に並べる。
		// 角のまわりは空けて重ならないようにし、上の辺の真ん中から時計回りに点く。長い目盛りは辺の真ん中から5本おき
		const ticks = g.sq ? squareTicks(g, -g.m * 0.03) : null;
		const N = ticks ? ticks.length : 72;
		for (let i = 0; i < N; i++) {
			const t = i / N,
				[x, y, nx, ny, major] = ticks ? ticks[i] : framePoint(g, t, -g.m * 0.03).concat(i % 6 === 0),
				lit = t < v;
			ctx.strokeStyle = lit ? tickCol(o, t) : rgba(o.color1, 0.15);
			const L = (major ? 16 : 8) * u;
			ctx.beginPath();
			ctx.moveTo(x, y);
			ctx.lineTo(x - nx * L, y - ny * L);
			ctx.stroke();
		}
	};

	/* ---------- トレイル ---------- */
	/* ---------- トレイルの「バー」（流れ方＝バー・2026/12/06）：1秒に5本・8秒ぶんのバーを右から左へ流す ---------- */
	function trailBars(ctx, w, h, audio, o, st, dt, look) {
		const u = begin(ctx, w, h),
			v = meter(st.m, audio, o, dt);
		dt = Math.min(0.1, dt || 1 / 60);
		if (!st.pbuf) st.pbuf = { buf: new Float32Array(40), acc: 0 };
		record(st.pbuf, v, dt, 5);
		const B = st.pbuf.buf,
			n = B.length,
			x0 = w * 0.05,
			x1 = w * 0.95,
			base = h * 0.8,
			H = h * 0.6,
			step = (x1 - x0) / n,
			bw = step * (look === 'cool' ? 0.5 : 0.62),
			sc = look === 'pop' ? popScale(st, dt, o) : 1,
			gr = meterGrad(o),
			col = (t) => (gr ? hexMix(o.color1, o.color2, Math.max(0, Math.min(1, t))) : t > HOT ? o.color2 : o.color1);
		// 細いバーでは縁も同じ割合で細くする（スペクトラムと同じ：幅115px（1080pxあたり）を基準）
		const plw = popLW(o, u, Math.max(0.05, Math.min(1, bw / (115.2 * u))));
		if (look === 'cool') {
			// 「大きすぎ」の線
			ctx.strokeStyle = rgba(o.color2, 0.6);
			ctx.lineWidth = Math.max(1, u);
			ctx.beginPath();
			ctx.moveTo(x0, base - H * HOT);
			ctx.lineTo(x1, base - H * HOT);
			ctx.stroke();
		}
		for (let i = 0; i < n; i++) {
			const t = i === n - 1 ? v : B[i],
				x = x0 + step * (i + 0.5 - st.pbuf.acc) + step,
				c = col(t);
			if (x > x1 + step * 0.5) continue;
			if (look === 'pop') {
				const bh = Math.max(bw, H * t * (i === n - 1 ? sc : 1));
				sticker(ctx, o, u, rr(x - bw / 2, base - bh, bw, bh, bw / 2), c, plw);
			} else if (look === 'cool') {
				// 細い線の四角（塗りはうっすら）
				const bh = Math.max(2 * u, H * t),
					lw = Math.max(1, 1.5 * u);
				ctx.fillStyle = rgba(c, 0.15);
				ctx.fillRect(x - bw / 2, base - bh, bw, bh);
				ctx.strokeStyle = c;
				ctx.lineWidth = lw;
				ctx.strokeRect(x - bw / 2 + lw / 2, base - bh + lw / 2, bw - lw, bh - lw);
			} else {
				// ネオン：光る丸いバー
				const bh = Math.max(bw, H * t);
				ctx.fillStyle = c;
				ctx.shadowColor = c;
				ctx.shadowBlur = 16 * u;
				ctx.fill(rr(x - bw / 2, base - bh, bw, bh, bw / 2));
			}
		}
		ctx.shadowBlur = 0;
	}

	POPD.lvHist = function (ctx, w, h, audio, o, st, dt) {
		if (o.lvtrail === 'bars') return trailBars(ctx, w, h, audio, o, st, dt, 'pop');
		// ネオン・クールと同じく、ここ6秒の音の大きさを山の形で右から左へ流す（2026/12/06 OLTOの希望。以前はバー並び）。
		// ポップらしく、山はべた塗り＋縁、「大きすぎ」より上はサブカラー。いちばん右の今の音は丸いシール
		const u = begin(ctx, w, h),
			v = meter(st.m, audio, o, dt);
		dt = Math.min(0.1, dt || 1 / 60);
		record(st, v, dt, 40);
		const B = st.buf,
			n = B.length,
			x0 = w * 0.06,
			x1 = w * 0.92,
			base = h * 0.8,
			top = h * 0.2,
			H = base - top,
			sc = popScale(st, dt, o);
		const X = (i) => x0 + ((x1 - x0) * (i + st.acc - 1)) / (n - 1),
			Y = (t) => base - H * t;
		// 山の上の線（なめらかにつなぐ）。左端はちょうど x0 で切る
		const pts = [];
		for (let i = 0; i < n; i++) pts.push([Math.max(x0, X(i)), Y(B[i])]);
		pts[n - 1] = [x1, Y(v)];
		const curve = (pth) => {
			for (let i = 1; i < n; i++) {
				const xm = (pts[i - 1][0] + pts[i][0]) / 2,
					ym = (pts[i - 1][1] + pts[i][1]) / 2;
				pth.quadraticCurveTo(pts[i - 1][0], pts[i - 1][1], xm, ym);
			}
			pth.lineTo(pts[n - 1][0], pts[n - 1][1]);
		};
		const line = new Path2D();
		line.moveTo(pts[0][0], pts[0][1]);
		curve(line);
		const fill = new Path2D();
		fill.moveTo(x0, base);
		fill.lineTo(pts[0][0], pts[0][1]);
		curve(fill);
		fill.lineTo(x1, base);
		fill.closePath();
		const plw = popLW(o, u);
		// 影
		if (o.pshadow) {
			ctx.save();
			ctx.translate(5 * u, 7 * u);
			ctx.fillStyle = 'rgba(0,0,0,0.35)';
			ctx.fill(fill);
			ctx.restore();
		}
		// 塗り：ふつう＝メイン、大きすぎより上＝サブ。グラデーションなら下から上へなめらかに
		ctx.save();
		ctx.clip(fill);
		if (meterGrad(o)) {
			const g = ctx.createLinearGradient(0, base, 0, top);
			g.addColorStop(0, o.color1);
			g.addColorStop(1, o.color2);
			ctx.fillStyle = g;
			ctx.fillRect(x0, top - 2, x1 - x0, base - top + 4);
		} else if (o.cfill === 'alt') {
			// 交互（2026/12/06 OLTO決定「2枚重ね」）：外側の山（いつもの形）はメイン。その手前に、同じ形のまま高さだけ下げた
			// サブの山をコピーして重ねる（動きは外側とまったく同じ）。外側の形は変えない。手前の山には縁をつけない
			ctx.fillStyle = o.color1;
			ctx.fillRect(x0, top - H, x1 - x0, base - top + H + 2);
			ctx.save();
			ctx.translate(0, H * 0.28);
			ctx.fillStyle = o.color2;
			ctx.fill(fill);
			ctx.fillRect(x0, base, x1 - x0, H); // 下げたぶんの下側も塗る
			ctx.restore();
		} else {
			ctx.fillStyle = o.color1;
			ctx.fillRect(x0, Y(HOT), x1 - x0, base - Y(HOT) + 2);
			ctx.fillStyle = o.color2;
			ctx.fillRect(x0, top - H, x1 - x0, Y(HOT) - top + H);
		}
		ctx.restore();
		// 縁：山の上の線だけ（横と下には付けない）
		if (o.pline !== false) {
			ctx.strokeStyle = o.pcolor || '#ffffff';
			ctx.lineWidth = plw;
			ctx.lineJoin = 'round';
			ctx.lineCap = 'round';
			ctx.stroke(line);
		}
		// 今の音：丸いシール（音の立ち上がりで少し弾む）
		const r = (16 + 10 * v) * u * sc;
		sticker(ctx, o, u, circ(x1, Y(v), r), v > HOT ? o.color2 : '#ffffff', Math.min(plw, r * 0.6));
	};
	COOLD.lvHist = function (ctx, w, h, audio, o, st, dt) {
		if (o.lvtrail === 'bars') return trailBars(ctx, w, h, audio, o, st, dt, 'cool');
		const u = begin(ctx, w, h),
			v = meter(st.m, audio, o, dt);
		dt = Math.min(0.1, dt || 1 / 60);
		record(st, v, dt, 40);
		const B = st.buf,
			n = B.length,
			x0 = w * 0.06,
			x1 = w * 0.94,
			base = h * 0.82,
			top = h * 0.18,
			H = base - top,
			lw = Math.max(1, 1.6 * u);
		const X = (i) => x0 + ((x1 - x0) * (i + st.acc - 1)) / (n - 1),
			Y = (t) => base - H * t;
		ctx.lineCap = 'butt';
		ctx.lineWidth = Math.max(1, u);
		// 方眼：横は 0.15 ごと、縦は1秒ごと
		ctx.strokeStyle = rgba(o.color1, 0.12);
		ctx.beginPath();
		for (let t = 0; t <= 1.001; t += 0.15) {
			ctx.moveTo(x0, Y(Math.min(t, 1)));
			ctx.lineTo(x1, Y(Math.min(t, 1)));
		}
		for (let s = 0; s <= 6; s++) {
			const x = x1 - ((x1 - x0) * s) / 6;
			ctx.moveTo(x, top);
			ctx.lineTo(x, base);
		}
		ctx.stroke();
		ctx.strokeStyle = rgba(o.color2, 0.6);
		ctx.beginPath();
		ctx.moveTo(x0, Y(HOT));
		ctx.lineTo(x1, Y(HOT));
		ctx.stroke();
		// 線：階段のような細い線（計測器の記録紙のように）
		ctx.lineWidth = lw;
		ctx.strokeStyle = o.color1;
		const trace = new Path2D();
		for (let i = 0; i < n; i++) {
			const x = Math.max(x0, X(i));
			if (i === 0) trace.moveTo(x, Y(B[i]));
			else {
				trace.lineTo(x, Y(B[i - 1]));
				trace.lineTo(x, Y(B[i]));
			}
		}
		ctx.stroke(trace);
		// 交互（2026/12/06 OLTO）：線の色だけを1秒ごとにメイン⇔サブへ入れ替える。切り替わりの前後0.1秒だけなめらかに混ぜる。
		// 色は記録した時の色のまま左へ流れる（背景の帯はなし）
		if (o.cfill === 'alt') {
			const c = st.cnt || 0,
				colAt = (i) => {
					const p = (c - (n - 1 - i)) / 40,
						k = Math.floor(p),
						f = p - k,
						odd = ((k % 2) + 2) % 2;
					// 境目の前後 0.1 秒で 0→1（なめらかに）
					const sm = (x) => x * x * (3 - 2 * x);
					let t = odd;
					if (f < 0.1) t = odd ? 0.5 + 0.5 * sm(f / 0.1) : 0.5 - 0.5 * sm(f / 0.1);
					else if (f > 0.9) t = odd ? 1 - 0.5 * sm((f - 0.9) / 0.1) : 0.5 * sm((f - 0.9) / 0.1);
					return hexMix(o.color1, o.color2, t);
				};
			const g = ctx.createLinearGradient(X(0), 0, X(n - 1), 0);
			for (let i = 0; i < n; i++) g.addColorStop(Math.max(0, Math.min(1, i / (n - 1))), colAt(i));
			ctx.strokeStyle = g;
			ctx.stroke(trace);
		}
		// 今の音：細い十字と数字
		const y = Y(v);
		ctx.strokeStyle = v > HOT ? o.color2 : o.color1;
		ctx.beginPath();
		ctx.moveTo(x1 - 14 * u, y);
		ctx.lineTo(x1 + 14 * u, y);
		ctx.stroke();
		ctx.font = `400 ${Math.round(Math.max(11, 18 * u))}px ${FONT}`;
		ctx.textAlign = 'right';
		ctx.textBaseline = 'bottom';
		ctx.fillStyle = ctx.strokeStyle;
		ctx.fillText(dbText(v) + ' dB', x1, y - 8 * u);
	};

	/* ---------- アイコン ---------- */
	function iconImage(ctx, st, o, cx, cy, r) {
		if (o.image && st.imgSrc !== o.image) {
			st.imgSrc = o.image;
			st.img = new Image();
			st.img.src = o.image;
		}
		if (!o.image) st.img = null;
		ctx.save();
		ctx.beginPath();
		ctx.arc(cx, cy, r, 0, TAU);
		ctx.clip();
		if (st.img && st.img.complete && st.img.naturalWidth) {
			const sc = Math.max((r * 2) / st.img.naturalWidth, (r * 2) / st.img.naturalHeight) * (o.izoom || 1);
			const iw = st.img.naturalWidth * sc,
				ih = st.img.naturalHeight * sc;
			ctx.drawImage(st.img, cx + (o.ix || 0) * r * 2 - iw / 2, cy + (o.iy || 0) * r * 2 - ih / 2, iw, ih);
		} else {
			// 画像がないとき：人の形の見本（後ろの輪の色が透けないよう、下に暗い色を敷く）
			ctx.fillStyle = '#23232b';
			ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
			ctx.fillStyle = rgba(o.color1, 0.18);
			ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
			ctx.fillStyle = rgba(o.color1, 0.55);
			ctx.beginPath();
			ctx.arc(cx, cy - r * 0.18, r * 0.36, 0, TAU);
			ctx.fill();
			ctx.beginPath();
			ctx.ellipse(cx, cy + r * 0.82, r * 0.68, r * 0.55, 0, 0, TAU);
			ctx.fill();
		}
		ctx.fillStyle = `rgba(0,0,0,${0.38 * (1 - st.lit)})`;
		ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
		ctx.restore();
	}
	function talkLit(st, v, dt) {
		const talk = v > 0.32;
		st.lit += ((talk ? 1 : 0) - st.lit) * Math.min(1, dt * (talk ? 14 : 3));
	}
	POPD.lvIcon = function (ctx, w, h, audio, o, st, dt) {
		const u = begin(ctx, w, h),
			v = meter(st.m, audio, o, dt);
		dt = Math.min(0.1, dt || 1 / 60);
		talkLit(st, v, dt);
		const sc = popScale(st, dt, o, 1.4),
			m = Math.min(w, h),
			r = m * 0.28,
			cx = w / 2,
			cy = h / 2;
		// 弾む：横に広がって縦につぶれる（ゴムのように）
		ctx.translate(cx, cy + r);
		ctx.scale(1 + (sc - 1) * 0.8, 1 - (sc - 1) * 0.8);
		ctx.translate(-cx, -cy - r);
		// 後ろの太い輪：話しているとメイン、大きいとサブ。黙っているとグレー
		// 縁を太くしても輪の色が見えるよう、縁の太さのぶん輪を外へ広げる（5px は以前の縁の太さ）
		const ring = r + (10 + 22 * v * st.lit) * u + Math.max(0, popLW(o, u) - 5 * u);
		const lit = st.lit > 0.5,
			alt = lit && altOn(o); // 交互：輪の外側の半分＝サブ、内側の半分＝メイン
		sticker(ctx, o, u, circ(cx, cy, ring), lit ? (fillMode(o) ? ringPaint(ctx, o, cx, cy) : alt ? o.color2 : v > HOT ? o.color2 : o.color1) : '#5a5a66');
		if (alt) {
			ctx.fillStyle = o.color1;
			ctx.fill(circ(cx, cy, (r + ring) / 2));
		}
		iconImage(ctx, st, o, cx, cy, r);
		if (o.pline !== false) {
			ctx.strokeStyle = o.pcolor || '#ffffff';
			ctx.lineWidth = popLW(o, u);
			ctx.beginPath();
			ctx.arc(cx, cy, r, 0, TAU);
			ctx.stroke();
		}
	};
	COOLD.lvIcon = function (ctx, w, h, audio, o, st, dt) {
		const u = begin(ctx, w, h),
			v = meter(st.m, audio, o, dt);
		dt = Math.min(0.1, dt || 1 / 60);
		talkLit(st, v, dt);
		const m = Math.min(w, h),
			r = m * 0.28,
			cx = w / 2,
			cy = h / 2,
			lw = Math.max(1, 1.6 * u);
		iconImage(ctx, st, o, cx, cy, r);
		ctx.lineCap = 'butt';
		ctx.lineWidth = lw;
		ctx.strokeStyle = rgba(o.color1, 0.35 + 0.65 * st.lit);
		ctx.beginPath();
		ctx.arc(cx, cy, r, 0, TAU);
		ctx.stroke();
		// 外側の目盛りの輪：音の大きさのぶんだけ点く（上から時計回り）
		const N = 60,
			R1 = r + 14 * u,
			R2 = r + 30 * u;
		for (let i = 0; i < N; i++) {
			const t = i / N,
				an = -Math.PI / 2 + t * TAU,
				lit = t < v && st.lit > 0.05;
			ctx.strokeStyle = lit ? (altOn(o) ? (i % 2 ? o.color2 : o.color1) : tickCol(o, t)) : rgba(o.color1, 0.12); // 交互：1本ずつ
			ctx.beginPath();
			ctx.moveTo(cx + Math.cos(an) * R1, cy + Math.sin(an) * R1);
			ctx.lineTo(cx + Math.cos(an) * R2, cy + Math.sin(an) * R2);
			ctx.stroke();
		}
	};

	// 形ごとに、スタイル（ネオン・ポップ・クール）で描き分ける
	for (const key of STYLES.lv.themes) {
		const th = THEMES[key],
			neon = th.draw;
		th.styles = ['lv', 'lvPop', 'lvCool'];
		th.draw = function (ctx, w, h, audio, o, st, dt) {
			const lk = lookOf(o),
				f = lk === 'pop' ? POPD[key] : lk === 'cool' ? COOLD[key] : null;
			if (!f) return neon.call(this, ctx, w, h, audio, o, st, dt);
			ctx.save();
			f(ctx, w, h, audio, o, st, Math.min(0.1, dt || 1 / 60));
			ctx.restore();
		};
	}

	// 設定画面のボタンは THEMES に足した順に並ぶので、アイコンを最後に（メーター・バー・フレーム・トレイル・アイコンの順）
	const icon = THEMES.lvIcon;
	delete THEMES.lvIcon;
	THEMES.lvIcon = icon;

	AV.LV = { rawDb, meter };
})(window.AV);
