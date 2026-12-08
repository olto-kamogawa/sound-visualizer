/*
 * 開発用の試作：一筆書きスタイル（2026/12/06 スタイル案 No.91 を採用）
 *
 * 1本の線だけで、形の輪郭をとぎれずに描く。中は塗らない（軽く、どんな配信画面にも合う）。
 * engine.js・gl.js・glitch_seiza.js の次に読み込む。形の描き方に「このスタイルのときだけ」割り込む（グリッチ・スターと同じ作り）。
 * 形はバー・オービット・ドットメーター・フレーム・ウェーブの5つ。GPU は使わない（2Dの線だけ）。
 *
 * 線の質感（安っぽく見せない工夫）
 *  ・線は3層：ごく薄い広い光 → 少し薄い光 → 白に寄せた細い芯。lighter で重ねて、細くても光って見える
 *  ・形（設定 ishape）：四角＝角は丸めずカクッと／丸＝バー・オービットは先端を半円、ドットは根元以外の角、フレーム・ウェーブはすべての角をやや丸める（2026/12/06 OLTO）
 *  ・線の光（設定 iglow、オン・オフ）：オンで、線のうしろにぼんやりした色の光（キックで少し強まる）。オフで線だけ。線の上を走る光はなし（2026/12/06 OLTO）
 */
(function (AV) {
	'use strict';
	const { hexToRgb, levelBands, thickGap, TUNE, centerImage } = AV.lib;
	const STYLES = AV.STYLES,
		THEMES = AV.THEMES;
	const TAU = Math.PI * 2;

	STYLES.ippitsu = {
		// 設定画面の見本：暗い帯に、1本の細い線がバーの凸凹を描く
		swatch: 'background:url(data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHZpZXdCb3g9JzAgMCA4NCAxNCcgcHJlc2VydmVBc3BlY3RSYXRpbz0nbm9uZSc+PHJlY3Qgd2lkdGg9Jzg0JyBoZWlnaHQ9JzE0JyBmaWxsPScjMTUxNjFkJy8+PHBhdGggZD0nTTIgMTJINlY1SDEwVjEySDE0VjNIMThWMTJIMjJWN0gyNlYxMkgzMFY0SDM0VjEySDM4VjhINDJWMTJINDZWMkg1MFYxMkg1NFY2SDU4VjEySDYyVjlINjZWMTJINzBWNUg3NFYxMkg3OFY4SDgyJyBmaWxsPSdub25lJyBzdHJva2U9JyNmNGYxZWEnIHN0cm9rZS13aWR0aD0nMC44Jy8+PC9zdmc+) center/100% 100% no-repeat',
		label: 'ストローク',
		sub: '1本の線で輪郭だけを描く',
		themes: ['bars', 'orbit', 'dots', 'frame', 'wave'],
		palettes: [
			{ name: 'しろ', c1: '#ffffff', c2: '#c9d2e0' },
			{ name: 'シャンパン', c1: '#fff3dc', c2: '#e0b679' },
			{ name: 'ミスト', c1: '#dff6ff', c2: '#7fa8ff' },
			{ name: 'ローズ', c1: '#ffe1ea', c2: '#ff7fa6' },
			{ name: 'セージ', c1: '#eaf7e4', c2: '#7fd3a6' },
			{ name: 'サンセット', c1: '#ffd68a', c2: '#ff6f7d' },
		],
	};

	// ---------------------------------------------------------------- 共通の部品
	const css = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
	const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
	const WHITE = [255, 255, 255];
	function punch(vals, i, o) {
		const k = o.intensity || 1;
		const v = Math.max(0, vals[i]);
		if (k === 1) return Math.min(1, v);
		let top = 0.05;
		for (let j = 0; j < vals.length; j++) if (vals[j] > top) top = vals[j];
		return Math.min(1, top * Math.pow(Math.min(1, v / top), k));
	}
	function kickRise(st, audio) {
		const k = audio.kick || 0;
		const rise = k > (st.kPrev || 0) + 0.25 && k > 0.6;
		st.kPrev = k;
		return rise;
	}
	function ringVals(st, audio, n, dt) {
		const half = Math.max(2, Math.floor(n / 2));
		const v = levelBands(st, audio.sample(half), dt, 1);
		const out = new Float32Array(half * 2);
		for (let i = 0; i < half; i++) out[i] = out[half * 2 - 1 - i] = v[i];
		const s = new Float32Array(out.length);
		for (let i = 0; i < out.length; i++) s[i] = (out[(i - 1 + out.length) % out.length] + 2 * out[i] + out[(i + 1) % out.length]) / 4;
		return s;
	}
	function frameRect(w, h, o) {
		const ASPECT = { '16:9': 16 / 9, '4:3': 4 / 3, '1:1': 1, '3:4': 3 / 4, '9:16': 9 / 16 };
		const ratio = ASPECT[o.faspect];
		let m = Math.min(w, h) * 0.13;
		let W = w - 2 * m,
			H = h - 2 * m;
		if (ratio) {
			for (let it = 0; it < 3; it++) {
				const Wmax = w - 2 * m,
					Hmax = h - 2 * m;
				if (Wmax / Hmax > ratio) {
					H = Hmax;
					W = H * ratio;
				} else {
					W = Wmax;
					H = W / ratio;
				}
				if (it < 2) m = Math.min(W + 2 * m, H + 2 * m) * 0.13;
			}
		}
		return { x0: (w - W) / 2, y0: (h - H) / 2, W, H, m };
	}
	function dotGrid(w, h, o) {
		const density = Math.max(12, Math.min(64, Math.round(o.count / 2)));
		let cell = Math.sqrt((w * h) / (1920 * 1080)) * (1920 / density);
		cell = Math.min(cell, (h * 0.94) / 3);
		const cols = Math.max(4, Math.min(128, Math.round(w / cell)));
		cell = w / cols;
		const rows = Math.max(1, Math.floor((h * 0.94) / cell));
		const top = (h - rows * cell) / 2;
		return { cell, cols, rows, top, pos: (c, r) => [(c + 0.5) * cell, top + (rows - r - 0.5) * cell] };
	}

	// ---------------------------------------------------------------- 線を描く
	// 角を小さく丸めた道（arcTo）。半径はとなりの辺の半分までにおさえる
	function roundPath(P, closed, r, path = new Path2D()) {
		// 角の丸め：四角（ishape=square）は r=0 でカクッと。点に r が書いてあればその角だけその半径（0なら丸めない）
		const n = P.length;
		if (n < 2) return path;
		const at = (i) => P[(i + n) % n];
		if (closed) {
			const a = at(-1),
				b = at(0);
			path.moveTo((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
		} else path.moveTo(P[0][0], P[0][1]);
		const last = closed ? n : n - 1;
		for (let i = closed ? 0 : 1; i < last; i++) {
			const p = at(i),
				a = at(i - 1),
				b = at(i + 1);
			const la = Math.hypot(p[0] - a[0], p[1] - a[1]),
				lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
			const rr = Math.min(p.r != null ? p.r : r, la * 0.5, lb * 0.5);
			if (rr < 0.3) path.lineTo(p[0], p[1]);
			else path.arcTo(p[0], p[1], b[0], b[1], rr);
		}
		if (closed) path.closePath();
		else path.lineTo(P[n - 1][0], P[n - 1][1]);
		return path;
	}
	// 3層の光る線。col は色（文字列・グラデーション）
	function glowStroke(ctx, path, paint, k, o, boost) {
		const lw = TUNE.lw;
		const g = (o.glow == null ? 0.7 : o.glow) / 0.7;
		const lit = o.iglow !== false; // 線の光（オン・オフ）
		if (lit) {
		ctx.save();
		ctx.lineJoin = 'miter';
		ctx.miterLimit = 4;
		ctx.lineCap = 'butt';
		ctx.globalCompositeOperation = 'lighter';
		ctx.strokeStyle = paint.glow;
		ctx.globalAlpha = Math.min(1, 0.07 * g * (1 + boost));
		ctx.lineWidth = 9 * k * lw;
		ctx.stroke(path);
		ctx.globalAlpha = Math.min(1, 0.16 * g * (1 + boost));
		ctx.lineWidth = 3.6 * k * lw;
		ctx.stroke(path);
		ctx.restore();
		}
		ctx.save();
		ctx.lineJoin = 'miter';
		ctx.miterLimit = 4;
		ctx.lineCap = 'butt';
		ctx.strokeStyle = paint.core;
		ctx.globalAlpha = lit ? Math.min(1, 0.92 + 0.08 * boost) : 1;
		ctx.lineWidth = Math.max(1, 1.05 * k * lw);
		ctx.stroke(path);
		ctx.restore();
	}
	// 塗り：横のグラデーション（バー・ドット・ウェーブ）／円のグラデーション（オービット・フレーム）
	function paintOf(ctx, o, w, h, round, whCore = 0.28) {
		const A = hexToRgb(o.color1),
			B = hexToRgb(o.color2);
		const mk = (wh, al) => {
			let g;
			if (round) {
				g = ctx.createConicGradient(-Math.PI / 2, w / 2, h / 2);
				g.addColorStop(0, css(lerp(A, WHITE, wh), al));
				g.addColorStop(0.5, css(lerp(B, WHITE, wh), al));
				g.addColorStop(1, css(lerp(A, WHITE, wh), al));
			} else {
				g = ctx.createLinearGradient(w * 0.04, 0, w * 0.96, 0);
				g.addColorStop(0, css(lerp(A, WHITE, wh), al));
				g.addColorStop(1, css(lerp(B, WHITE, wh), al));
			}
			return g;
		};
		return { core: mk(whCore, 1), glow: mk(0, 1) };
	}
	// 光なし：芯の色を白に寄せすぎない（メインとサブの色そのものに近く）
	function paintOff(ctx, o, w, h, round) {
		const P = paintOf(ctx, o, w, h, round, 0.1);
		return P;
	}
	function solidPaint(c) {
		return { core: css(lerp(c, WHITE, 0.28), 1), glow: css(c, 1) };
	}
	// ---- 定規とペンの線（2026/12/06 OLTO：ネオン・クールと差別化。定規を当ててペンで引いたような線）
	// ・光らない、べったりしたインクの線（クールより少し太く、中は塗らない）
	// ・角はすっきり直角に折る（行き過ぎ・インクだまりは 2026/12/06 にやめた）。両端も消さない
	const hash = (i) => {
		const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
		return x - Math.floor(x);
	};
	function runsOf(flat, closed) {
		// 鋭い角（25度以上曲がる所）で区切った「1回の定規の線」の並び
		const n = flat.length;
		const sharp = new Uint8Array(n);
		for (let i = 0; i < n; i++) {
			if (!closed && (i === 0 || i === n - 1)) continue;
			const a = flat[(i - 1 + n) % n],
				p = flat[i],
				b = flat[(i + 1) % n];
			const ax = p[0] - a[0],
				ay = p[1] - a[1],
				bx = b[0] - p[0],
				by = b[1] - p[1];
			const la = Math.hypot(ax, ay),
				lb = Math.hypot(bx, by);
			if (la < 0.01 || lb < 0.01) continue;
			const c = (ax * bx + ay * by) / (la * lb);
			if (c < Math.cos((25 * Math.PI) / 180)) sharp[i] = 1;
		}
		let start = 0;
		if (closed) {
			start = sharp.indexOf(1);
			if (start < 0) return { runs: [flat.concat([flat[0]])], sharp };
		}
		const runs = [];
		let cur = [flat[start]];
		const cnt = closed ? n : n - 1 - start;
		for (let j = 1; j <= cnt; j++) {
			const i = (start + j) % n;
			cur.push(flat[i]);
			if (sharp[i] || j === cnt) {
				runs.push(cur);
				cur = [flat[i]];
			}
		}
		return { runs, sharp };
	}
	function inkLines(ctx, groups, closed, k, o, paint, colors, r) {
		// 角の行き過ぎ・インクだまりはなし（2026/12/06 OLTO）。四角はすっきり直角、丸は角を丸める
		const flat = [];
		groups.forEach((g) => g.forEach((p) => flat.push(p)));
		if (flat.length < 2) return;
		const lw = Math.max(1, 0.95 * k * TUNE.lw);
		ctx.save();
		ctx.lineWidth = lw;
		ctx.lineJoin = 'miter';
		ctx.miterLimit = 10;
		ctx.lineCap = 'butt';
		if (!colors) {
			ctx.strokeStyle = paint;
			ctx.stroke(roundPath(flat, closed, r));
		} else {
			// 交互：グループごとに色を分ける。区切りはとなりの点との中点（まっすぐな所）なので、角の形はくずれない
			const n = groups.length;
			const mid = (a, b) => {
				const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
				return m;
			};
			for (let gi = 0; gi < n; gi++) {
				const g = groups[gi];
				if (!g.length) continue;
				const prev = groups[(gi - 1 + n) % n],
					next = groups[(gi + 1) % n];
				const P = [];
				if (closed || gi > 0) P.push(mid(prev[prev.length - 1], g[0]));
				P.push(...g);
				if (closed || gi < n - 1) P.push(mid(g[g.length - 1], next[0]));
				ctx.strokeStyle = colors[gi % 2];
				ctx.stroke(roundPath(P, false, r));
			}
		}
		ctx.restore();
	}
	function drawGroups(ctx, groups, closed, r, k, o, w, h, round, boost) {
		const alt = o.cfill === 'alt';
		const A = hexToRgb(o.color1),
			B = hexToRgb(o.color2);
		// 線の光（オン）：インクの線のうしろに、うっすら色の光
		if (o.iglow !== false) {
			const flat = [];
			groups.forEach((g) => g.forEach((p) => flat.push(p)));
			const path = roundPath(flat, closed, r);
			const g = (o.glow == null ? 0.7 : o.glow) / 0.7;
			ctx.save();
			ctx.lineJoin = 'round';
			ctx.globalCompositeOperation = 'lighter';
			ctx.strokeStyle = alt ? css(lerp(A, B, 0.5), 1) : paintOf(ctx, o, w, h, round, 0).glow;
			ctx.globalAlpha = Math.min(1, 0.06 * g * (1 + boost));
			ctx.lineWidth = 10 * k * TUNE.lw;
			ctx.stroke(path);
			ctx.globalAlpha = Math.min(1, 0.12 * g * (1 + boost));
			ctx.lineWidth = 4 * k * TUNE.lw;
			ctx.stroke(path);
			ctx.restore();
		}
		const colors = alt ? [css(lerp(A, WHITE, 0.08)), css(lerp(B, WHITE, 0.08))] : null;
		inkLines(ctx, groups, closed, k, o, alt ? null : paintOf(ctx, o, w, h, round, 0.08).core, colors, r);
	}

	// ---- ペン先の光（試し）：線の長さに沿った位置で、光の点と尾を描く
	function measure(P, closed) {
		const pts = closed ? P.concat([P[0]]) : P;
		const cum = [0];
		for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
		return { pts, cum, L: cum[cum.length - 1] };
	}
	function posAt(F, s) {
		const { pts, cum } = F;
		let lo = 0,
			hi = cum.length - 1;
		while (hi - lo > 1) {
			const m = (lo + hi) >> 1;
			if (cum[m] < s) lo = m;
			else hi = m;
		}
		const seg = cum[hi] - cum[lo] || 1,
			t = (s - cum[lo]) / seg;
		return [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * t, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * t, lo, hi];
	}
	function subPath(F, s0, s1, closed) {
		const p = new Path2D();
		if (closed) {
			s0 = ((s0 % F.L) + F.L) % F.L;
			s1 = s0 + (s1 - s0);
		}
		const seg = (a, b) => {
			const A = posAt(F, a),
				B = posAt(F, b);
			p.moveTo(A[0], A[1]);
			for (let i = A[3]; i <= B[2]; i++) p.lineTo(F.pts[i][0], F.pts[i][1]);
			p.lineTo(B[0], B[1]);
		};
		if (!closed) seg(Math.max(0, s0), Math.min(F.L, s1));
		else if (s1 <= F.L) seg(s0, s1);
		else {
			seg(s0, F.L);
			seg(0, s1 - F.L);
		}
		return p;
	}
	function pen(ctx, F, head, tail, closed, col, k, amp) {
		if (amp <= 0.01 || F.L < 1) return;
		ctx.save();
		ctx.globalCompositeOperation = 'lighter';
		ctx.lineCap = 'butt';
		ctx.lineJoin = 'miter';
		ctx.miterLimit = 4;
		const N = 10;
		for (let j = 0; j < N; j++) {
			const a = head - (tail * (j + 1)) / N,
				b = head - (tail * j) / N;
			if (!closed && b <= 0) break;
			const al = Math.pow(1 - j / N, 2) * amp;
			ctx.strokeStyle = css(lerp(col, WHITE, 0.6), al * 0.9);
			ctx.lineWidth = Math.max(1, 1.8 * k * TUNE.lw);
			ctx.stroke(subPath(F, a, b, closed));
			ctx.strokeStyle = css(col, al * 0.18);
			ctx.lineWidth = 7 * k * TUNE.lw;
			ctx.stroke(subPath(F, a, b, closed));
		}
		const hp = posAt(F, closed ? ((head % F.L) + F.L) % F.L : Math.min(F.L, head));
		const R = 7 * k;
		const g = ctx.createRadialGradient(hp[0], hp[1], 0, hp[0], hp[1], R);
		g.addColorStop(0, css(WHITE, 0.95 * amp));
		g.addColorStop(0.18, css(lerp(col, WHITE, 0.6), 0.55 * amp));
		g.addColorStop(1, css(col, 0));
		ctx.fillStyle = g;
		ctx.beginPath();
		ctx.arc(hp[0], hp[1], R, 0, TAU);
		ctx.fill();
		ctx.restore();
	}
	// 線全体の仕上げ：キックのひかり（boost）とペン先
	function finish(ctx, st, audio, o, groups, closed, k, w, h, dt) {
		return; // 2026/12/06 OLTO：線の上を走る光（ペン先の光・キックの光）はなし。ぼんやりした光（線の光）だけオン・オフできる
		const flat = [];
		groups.forEach((g) => g.forEach((p) => flat.push(p)));
		const F = measure(flat, closed);
		const col = lerp(hexToRgb(o.color1), hexToRgb(o.color2), 0.3);
		st.pp = ((st.pp || 0) + dt / 7) % 1; // 7秒でひとまわり
		pen(ctx, F, st.pp * F.L, F.L * 0.06, closed, col, k, 0.85);
		// キック：速い光が線を走る（0.7秒で消える）
		if (!st.runs) st.runs = [];
		if (kickRise(st, audio)) st.runs.push({ p: st.pp, age: 0 });
		st.runs = st.runs.filter((r) => r.age < 0.7);
		for (const r of st.runs) {
			r.age += dt;
			r.p += dt / 1.6;
			const amp = Math.pow(1 - r.age / 0.7, 1.5);
			pen(ctx, F, (r.p % 1) * F.L, F.L * 0.12, closed, col, k, amp);
		}
	}
	// 開いた線の両端をすっと消す
	function fadeEnds(ctx, w, h, x0, x1) {
		ctx.save();
		ctx.globalCompositeOperation = 'destination-out';
		const f = w * 0.045;
		let g = ctx.createLinearGradient(x0, 0, x0 + f, 0);
		g.addColorStop(0, 'rgba(0,0,0,1)');
		g.addColorStop(1, 'rgba(0,0,0,0)');
		ctx.fillStyle = g;
		ctx.fillRect(0, 0, x0 + f, h);
		g = ctx.createLinearGradient(x1, 0, x1 - f, 0);
		g.addColorStop(0, 'rgba(0,0,0,1)');
		g.addColorStop(1, 'rgba(0,0,0,0)');
		ctx.fillStyle = g;
		ctx.fillRect(x1 - f, 0, w - x1 + f, h);
		ctx.restore();
	}
	// キックで線全体が少し明るくなる
	function kickBoost(st, audio, dt) {
		const k = TUNE.calm ? 0 : Math.min(1, audio.kick || 0) * Math.min(1.5, TUNE.flash); // 光の点滅オフでは明るくしない
		st.kb = Math.max(k, (st.kb || 0) - dt / 0.25);
		return st.kb * 0.6;
	}
	function arcPts(cx, cy, r, a0, a1, out, step) {
		const n = Math.max(1, Math.ceil(Math.abs(a1 - a0) / step));
		for (let j = 0; j <= n; j++) {
			const a = a0 + ((a1 - a0) * j) / n;
			out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
		}
	}

	// 丸（ishape=round）のときの先端：p0→p1 を直径にした半円を、out の向きにふくらませて点で返す（p0・p1 は含めない）
	function capPts(p0, p1, out, n = 10) {
		const m = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2];
		const r = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) / 2 || 1;
		const ux = (p0[0] - m[0]) / r,
			uy = (p0[1] - m[1]) / r;
		const pts = [];
		for (let j = 1; j < n; j++) {
			const t = (j / n) * Math.PI;
			pts.push([m[0] + (ux * Math.cos(t) + out[0] * Math.sin(t)) * r, m[1] + (uy * Math.cos(t) + out[1] * Math.sin(t)) * r]);
		}
		return pts;
	}
	const isRound = (o) => o.ishape === 'round';

	const IPPITSU = {
		// バー：左端の床から、バーの左辺→上→右辺→床→次のバー…と1本の線でなぞる
		bars(ctx, w, h, audio, o, st, dt) {
			const k = Math.min(w, h) / 340;
			const n = o.count;
			const vals = audio.sample(n);
			const m = w * 0.03,
				slot = (w - 2 * m) / n;
			const bw = slot * (1 - thickGap(0.44));
			const base = h * 0.92,
				maxH = h * 0.8;
			if (!st.pk || st.pk.length !== n) st.pk = new Float32Array(n);
			const groups = [];
			const x0 = m * 0.4,
				x1 = w - m * 0.4;
			for (let i = 0; i < n; i++) {
				const v = punch(vals, i, o);
				const xa = m + slot * (i + 0.5) - bw / 2,
					xb = xa + bw,
					top = base - Math.max(1.5 * k, v * maxH);
				const g = [];
				if (i === 0) g.push([x0, base]);
				if (isRound(o)) {
					// 丸：先端を半円に（根元の角はそのまま）
					const tp = Math.min(base, top + bw / 2);
					g.push([xa, base], [xa, tp], ...capPts([xa, tp], [xb, tp], [0, -1]), [xb, tp], [xb, base]);
				} else g.push([xa, base], [xa, top], [xb, top], [xb, base]);
				if (i === n - 1) g.push([x1, base]);
				groups.push(g);
			}
			const boost = kickBoost(st, audio, dt);
			drawGroups(ctx, groups, false, 0, k, o, w, h, false, boost);
			// ピーク：細く薄い短い線（線の続きに見えるよう、同じ色でかすかに）
			if (o.peaks !== false) {
				ctx.save();
				ctx.lineCap = 'round';
				ctx.lineWidth = Math.max(1, 0.8 * k * TUNE.lw);
				ctx.strokeStyle = paintOf(ctx, o, w, h, false).core;
				ctx.globalAlpha = 0.6;
				ctx.beginPath();
				for (let i = 0; i < n; i++) {
					const v = punch(vals, i, o);
					st.pk[i] = Math.max(v, st.pk[i] - dt * 0.6 * TUNE.fall);
					if (st.pk[i] - v < 0.03) continue;
					const cx = m + slot * (i + 0.5),
						y = base - st.pk[i] * maxH - 4 * k;
					ctx.moveTo(cx - bw * 0.32, y);
					ctx.lineTo(cx + bw * 0.32, y);
				}
				ctx.stroke();
				ctx.restore();
			}
			finish(ctx, st, audio, o, groups, false, k, w, h, dt);
		},
		// オービット：円のまわりを、外へ出て→弧→戻って→円に沿って次へ、と1周つながった線で
		orbit(ctx, w, h, audio, o, st, dt) {
			const k = Math.min(w, h) / 340;
			const pad = Math.min(w, h) * 0.03;
			const maxR = Math.min(w, h) / 2 - pad;
			const r0 = maxR * (o.orad == null ? 0.36 : o.orad);
			const cx = w / 2,
				cy = h / 2;
			const n = Math.max(16, Math.round((o.count * 0.75) / 2) * 2);
			const v = ringVals(st, audio, n, dt);
			if (o.spin !== false) st.rot = (st.rot || 0) + dt * 0.08 * (o.ospeed == null ? 1 : o.ospeed);
			const rot = st.rot || 0;
			const len = maxR * 0.95 - r0;
			const span = TAU / n,
				gapA = span * thickGap(0.45);
			const step = 0.03;
			const groups = [];
			for (let i = 0; i < n; i++) {
				const vv = Math.min(1, v[i] * (o.intensity || 1));
				const a0 = i * span + gapA / 2 + rot - Math.PI / 2,
					a1 = (i + 1) * span - gapA / 2 + rot - Math.PI / 2;
				const R = r0 + 2 * k + vv * len;
				const g = [];
				g.push([cx + Math.cos(a0) * r0, cy + Math.sin(a0) * r0]);
				if (isRound(o)) {
					// 丸：先端を半円に（弧の両端を結んだ幅を直径に）
					const chord = 2 * R * Math.sin((a1 - a0) / 2);
					const Rs = Math.max(r0 + 0.5 * k, R - chord / 2);
					const p0 = [cx + Math.cos(a0) * Rs, cy + Math.sin(a0) * Rs],
						p1 = [cx + Math.cos(a1) * Rs, cy + Math.sin(a1) * Rs],
						am = (a0 + a1) / 2;
					g.push(p0, ...capPts(p0, p1, [Math.cos(am), Math.sin(am)]), p1);
				} else arcPts(cx, cy, R, a0, a1, g, step);
				g.push([cx + Math.cos(a1) * r0, cy + Math.sin(a1) * r0]);
				// 次のバーまで円に沿って（すき間の弧）
				const b0 = a1,
					b1 = a1 + gapA;
				const tmp = [];
				arcPts(cx, cy, r0, b0, b1, tmp, step);
				g.push(...tmp.slice(1, -1));
				groups.push(g);
			}
			// 中央の画像（2026-12-06 点検#26）：線の円の少し内側に丸く切り抜いて置く
			centerImage(ctx, st, o, cx, cy, r0 - 3 * k * TUNE.lw);
			const boost = kickBoost(st, audio, dt);
			drawGroups(ctx, groups, true, 0, k, o, w, h, true, boost);
			finish(ctx, st, audio, o, groups, true, k, w, h, dt);
		},
		// ドットメーター：列ごとに、マスを細い首でつないだ「くびれた柱」の輪郭を1本の線で。列どうしは床の線でつなぐ
		dots(ctx, w, h, audio, o, st, dt) {
			const k = Math.min(w, h) / 340;
			const D = dotGrid(w, h, o);
			const vals = audio.sample(D.cols);
			const s = D.cell * Math.min(0.86, 0.6 * TUNE.thick),
				nw = s * 0.34;
			const groups = [];
			const yb = D.pos(0, 0)[1] + s / 2;
			const x0 = D.cell * 0.1,
				x1 = w - D.cell * 0.1;
			for (let c = 0; c < D.cols; c++) {
				const lit = Math.round(punch(vals, c, o) * D.rows);
				const x = D.pos(c, 0)[0];
				const g = [];
				if (c === 0) g.push([x0, yb]);
				if (lit <= 0) {
					g.push([x - s / 2, yb], [x - s / 2, yb - 1.5 * k], [x + s / 2, yb - 1.5 * k], [x + s / 2, yb]);
				} else {
					const L = [];
					for (let r = 0; r < lit; r++) {
						const cy = D.pos(c, r)[1];
						L.push([x - s / 2, cy + s / 2], [x - s / 2, cy - s / 2]);
						if (r < lit - 1) {
							const ny = D.pos(c, r + 1)[1] + s / 2;
							L.push([x - nw / 2, cy - s / 2], [x - nw / 2, ny]);
						}
					}
					g.push(...L);
					const R = L.map((p) => [2 * x - p[0], p[1]]).reverse();
					g.push(...R);
				}
				if (c === D.cols - 1) g.push([x1, yb]);
				groups.push(g);
			}
			const boost = kickBoost(st, audio, dt);
			// 丸：根元（床から立ち上がる角）はそのまま、ほかの角だけ丸める
			if (isRound(o)) for (const g of groups) for (const p of g) if (Math.abs(p[1] - yb) < 0.01) p.r = 0;
			drawGroups(ctx, groups, false, isRound(o) ? s * 0.42 : 0, k, o, w, h, false, boost);
			finish(ctx, st, audio, o, groups, false, k, w, h, dt);
		},
		// フレーム：枠のまわりの凸凹を、1周つながった線で（枠の角も線が回り込む）
		frame(ctx, w, h, audio, o, st, dt) {
			const k = Math.min(w, h) / 340;
			const R = frameRect(w, h, o);
			const n = Math.max(32, Math.round((o.count * 1.2) / 2) * 2);
			const v = ringVals(st, audio, n, dt);
			const P = 2 * (R.W + R.H),
				pitch = P / n,
				hw = (pitch * Math.min(0.9, 0.56 * TUNE.thick)) / 2;
			const len = R.m * 0.8;
			// 枠の周りの位置 d（上の辺の真ん中から時計回り）→ 点と外向き
			const at = (d) => {
				d = ((d % P) + P) % P;
				if (d < R.W / 2) return [R.x0 + R.W / 2 + d, R.y0, 0, -1, 0];
				d -= R.W / 2;
				if (d < R.H) return [R.x0 + R.W, R.y0 + d, 1, 0, 1];
				d -= R.H;
				if (d < R.W) return [R.x0 + R.W - d, R.y0 + R.H, 0, 1, 2];
				d -= R.W;
				if (d < R.H) return [R.x0, R.y0 + R.H - d, -1, 0, 3];
				d -= R.H;
				return [R.x0 + d, R.y0, 0, -1, 4];
			};
			// 枠の四隅：丸のときは、凸の角と同じ半径（凸の幅×0.85）で角だけ丸める
			const round = isRound(o);
			const Rc = 0; // 2026/12/06 OLTO：四隅は大きな弧にせず、凸と同じ丸み（凸の幅に比例）で角だけ丸める。凸はそのまま
			const cornerPts = (ci) => {
				const C = [
					[R.x0 + R.W - Rc, R.y0 + Rc, -Math.PI / 2],
					[R.x0 + R.W - Rc, R.y0 + R.H - Rc, 0],
					[R.x0 + Rc, R.y0 + R.H - Rc, Math.PI / 2],
					[R.x0 + Rc, R.y0 + Rc, Math.PI],
				][ci];
				if (!round || Rc <= 0) return [[C[0], C[1]]];
				const pts = [];
				arcPts(C[0], C[1], Rc, C[2], C[2] + Math.PI / 2, pts, 0.08);
				return pts;
			};
			const cd = [R.W / 2, R.W / 2 + R.H, R.W / 2 + R.H + R.W, R.W / 2 + 2 * R.H + R.W];
			const groups = [];
			for (let i = 0; i < n; i++) {
				const dc = (i + 0.5) * pitch;
				const vv = Math.min(1, v[i] * (o.intensity || 1));
				const hgt = 2 * k + vv * len;
				const g = [];
				const A = at(dc - hw),
					B = at(dc + hw);
				// 角をまたぐ凸・丸めた角にかかる凸は作らない
				const near = cd.some((c) => Math.min(Math.abs(c - dc), P - Math.abs(c - dc)) < Rc + hw);
				if (A[4] % 4 === B[4] % 4 && !near)
					g.push([A[0], A[1]], [A[0] + A[2] * hgt, A[1] + A[3] * hgt], [B[0] + B[2] * hgt, B[1] + B[3] * hgt], [B[0], B[1]]);
				// この凸から次の凸までのあいだに枠の角があれば、角（丸のときは弧）を入れる
				cd.forEach((c, ci) => {
					if (c >= dc && c < dc + pitch) g.push(...cornerPts(ci));
				});
				groups.push(g);
			}
			const boost = kickBoost(st, audio, dt);
			drawGroups(ctx, groups.filter((g) => g.length), true, isRound(o) ? hw * 0.85 : 0, k, o, w, h, true, boost); // 丸：凸の角も丸める（半径は凸の幅に比例）
			finish(ctx, st, audio, o, groups.filter((g) => g.length), true, k, w, h, dt);
		},
		// ウェーブ（2026/12/06 OLTOの見本）：長い平らな線と短い段差の「段々」。
		// ・段の幅はばらばら（場所ごとに決まっていて動かない）。段の高さはその範囲の音の強さ
		// ・どこがまとまって上がるか（段の区切り）はランダム。斜め・たわみはなし、段差は垂直（線はほかの形と同じ定規とペンの線）
		wave(ctx, w, h, audio, o, st, dt) {
			const k = Math.min(w, h) / 340;
			const mg = w * 0.04,
				base = h * 0.8,
				H = h * 0.62;
			// 段の区切り（ばらばらの幅。画面の幅から段の数を決める）
			const nS = Math.max(5, Math.min(14, Math.round((w / h) * 4.2 * Math.max(0.5, Math.min(2, o.count / 64)))));
			if (!st.sw || st.sw.length !== nS) {
				const ws = [];
				for (let i = 0; i < nS; i++) ws.push(0.5 + 1.2 * Math.random()); // 段の幅はランダム（表示を始めたときに決める）
				const sum = ws.reduce((a, b) => a + b, 0);
				st.sw = [];
				let acc = 0;
				for (let i = 0; i < nS; i++) {
					st.sw.push([acc / sum, (acc + ws[i]) / sum]);
					acc += ws[i];
				}
				st.lv = new Float32Array(nS);
				st.vel = new Float32Array(nS);
			}
			const B = 64,
				raw = audio.sample(B);
			const target = st.sw.map(([a, b]) => {
				const i0 = Math.floor(a * B),
					i1 = Math.max(i0 + 1, Math.ceil(b * B));
				let s = 0,
					top = 0;
				for (let i = i0; i < Math.min(B, i1); i++) {
					const v = punch(raw, i, o);
					s += v;
					top = Math.max(top, v);
				}
				return Math.min(1, (s / (i1 - i0)) * 0.6 + top * 0.4);
			});
			// 段の高さは少しなめらかに追いかける（パッと上がり、すっと下がる）
			for (let i = 0; i < nS; i++) {
				const tau = target[i] > st.lv[i] ? 0.05 : 0.16;
				st.lv[i] += (target[i] - st.lv[i]) * (1 - Math.exp(-dt / tau));
			}
			const X = (f) => mg + f * (w - 2 * mg);
			const Y = (v) => base - v * H;
			// 平らな段を、垂直な段差でつなぐ（2026/12/06 OLTO：斜め・たわみはなし。平らな面が上下するだけ）
			const groups = [];
			const snap = 1.6 * Math.max(1, 0.95 * k * TUNE.lw); // 線の太さほどの小さな段差は描かない（つぶれた段差がゴミに見えるため）
			let py = null;
			for (let i = 0; i < nS; i++) {
				const [fa, fb] = st.sw[i];
				let y = Y(st.lv[i]);
				if (py !== null && Math.abs(y - py) < snap) y = py;
				py = y;
				groups.push([
					[X(fa), y],
					[X(fb), y],
				]);
			}
			const boost = kickBoost(st, audio, dt);
			drawGroups(ctx, groups, false, isRound(o) ? 0.11 * ((w - 2 * mg) / nS) : 0, k, o, w, h, false, boost); // 丸：すべての角を丸める。半径は段の平均の幅に比例（本数で段の数が変わっても比率は同じ）
			finish(ctx, st, audio, o, groups, false, k, w, h, dt);
		},
	};

	for (const t of ['bars', 'orbit', 'dots', 'frame', 'wave']) {
		const orig = THEMES[t].draw;
		THEMES[t].draw = function (ctx, w, h, audio, o, st, dt) {
			if (o.style !== 'ippitsu') return orig.call(this, ctx, w, h, audio, o, st, dt);
			ctx.clearRect(0, 0, w, h);
			if (!st.ip) st.ip = {};
			ctx.save();
			IPPITSU[t].call(this, ctx, w, h, audio, o, st.ip, dt);
			ctx.restore();
		};
	}
	AV.IPPITSU = IPPITSU;
})(window.AV);
