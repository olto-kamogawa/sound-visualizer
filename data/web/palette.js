/*
 * 色の数が2つより多いスタイルのための「パレット（色のセット）」の仕組み（2026/12/06）
 *
 * ・スタイルは STYLES.xxx.colors に「使う色の数」（1〜6、書かなければ2）を持つ。
 *   線の色（ステンドグラスの鉛の枠など）を使うスタイルは lineColor: true。
 * ・おすすめ配色は、2色なら今まで通り { name, c1, c2 }、3色以上なら { name, c: ['#..', ...] } と書く。
 * ・設定は schema.js の color1〜color6（今の色）・lcolor（線の色）・cassign（色の当て方）・ucolor1〜ucolor6（自分の色）。
 *   どれも決まった型（"#rrggbb" か決まった値）なので、プラグイン側（C++）は今までと同じ検査で受け付けられる。
 * ・描くときは AV.pal.list(o) で今の色の並びを、AV.pal.pick(o, i, n, v) で i 番目に塗る色を受け取る。
 *
 * 試験用のスタイル「色の試験（6色）」は、dev.html?paltest=1 で開いたときだけ出る（本番のスタイル一覧には出ない）。
 */
(function (AV) {
	'use strict';
	const STYLES = AV.STYLES,
		THEMES = AV.THEMES;
	const MAX = 6;
	const isHex = (c) => /^#[0-9a-f]{6}$/i.test(String(c || ''));

	// そのスタイルが使う色の数
	function count(style) {
		const s = STYLES[style];
		const n = s && s.colors;
		return Number.isInteger(n) ? Math.max(1, Math.min(MAX, n)) : 2;
	}
	// おすすめ配色1つ分の色の並び（足りないときは先頭から繰り返して n 個にそろえる）
	function colorsOf(pl, n) {
		const a = (Array.isArray(pl.c) ? pl.c : [pl.c1, pl.c2]).filter(isHex);
		if (!a.length) a.push('#ffffff');
		const out = [];
		for (let i = 0; i < n; i++) out.push(a[i % a.length]);
		return out;
	}
	// 色の並び → 設定（color1〜colorN）
	function toOpts(arr, prefix) {
		const o = {};
		arr.forEach((c, i) => (o[(prefix || 'color') + (i + 1)] = c));
		return o;
	}
	// 今の色の並び
	function list(o, n) {
		n = n || count(o.style);
		const out = [];
		for (let i = 1; i <= n; i++) out.push(isHex(o['color' + i]) ? o['color' + i] : '#ffffff');
		return out;
	}
	// i 番目（全部で n 個、音の強さ v）に塗る色
	//  order＝順番 / shuffle＝ばらばら（毎回同じ並び・ちらつかない） / level＝音が大きいほど後ろの色
	function pick(o, i, n, v, arr) {
		arr = arr || list(o);
		const N = arr.length;
		if (o.cassign === 'level') return arr[Math.max(0, Math.min(N - 1, Math.floor((v || 0) * N)))];
		if (o.cassign === 'shuffle') {
			let h = (i + 1) * 2654435761;
			h ^= h >>> 13;
			h = Math.imul(h, 0x5bd1e995);
			h ^= h >>> 15;
			return arr[(h >>> 0) % N];
		}
		return arr[((i % N) + N) % N];
	}

	/* ---------- 1色から作る ----------
	 * もとの色の「色の種類（色相）」だけをずらして n 色を作る。明るさ・鮮やかさは tone でそろえる
	 *  spread: near＝近い色 / opp＝反対色まで / rainbow＝虹
	 *  tone:   soft＝おだやか / normal＝ふつう / vivid＝くっきり */
	function hexToHsl(h) {
		const [r, g, b] = [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16) / 255);
		const mx = Math.max(r, g, b),
			mn = Math.min(r, g, b),
			l = (mx + mn) / 2;
		let hh = 0,
			s = 0;
		if (mx !== mn) {
			const d = mx - mn;
			s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
			hh = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
			hh *= 60;
		}
		return [hh, s, l];
	}
	function hslToHex(h, s, l) {
		h = ((h % 360) + 360) % 360;
		const a = s * Math.min(l, 1 - l);
		const f = (n) => {
			const k = (n + h / 30) % 12;
			return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
		};
		return '#' + [f(0), f(8), f(4)].map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16).padStart(2, '0')).join('');
	}
	function generate(base, spread, tone, n) {
		if (!isHex(base)) base = '#4ac0ff';
		const [h, s0, l0] = hexToHsl(base);
		const S = tone === 'soft' ? 0.45 : tone === 'vivid' ? 0.9 : 0.68;
		const L = tone === 'soft' ? 0.74 : tone === 'vivid' ? 0.55 : 0.6;
		let step;
		if (spread === 'near') step = n <= 2 ? 40 : 22;
		else if (spread === 'rainbow') step = n <= 2 ? 120 : 360 / n;
		else step = n <= 2 ? 180 : 180 / (n - 1);
		const out = [base.toLowerCase()]; // 1つ目はもとの色そのまま
		for (let i = 1; i < n; i++) out.push(hslToHex(h + step * i, s0 < 0.08 ? 0 : S, s0 < 0.08 ? Math.max(0.2, Math.min(0.9, l0 + (i % 2 ? -0.25 : 0.2))) : L));
		return out;
	}

	AV.pal = { MAX, count, colorsOf, toOpts, list, pick, generate };

	/* ---------- 試験用のスタイル（dev.html?paltest=1 のときだけ） ---------- */
	if (typeof location === 'undefined' || !/[?&]paltest=1\b/.test(location.search)) return;
	const { levelBands } = AV.lib;
	STYLES.paltest = {
		swatch: 'background:conic-gradient(#b3202a 0 60deg,#1f4fa0 0 120deg,#e8b32a 0 180deg,#2e7d4f 0 240deg,#7a3e9d 0 300deg,#e86a1f 0);border:2px solid #1a1a1a',
		label: '色の試験（6色）',
		sub: 'パレットの仕組みの確認用',
		colors: 6,
		lineColor: true,
		themes: ['bars'],
		palettes: [
			{ name: '教会', c: ['#b3202a', '#1f4fa0', '#e8b32a', '#2e7d4f', '#7a3e9d', '#e86a1f'] },
			{ name: 'パステル', c: ['#f4a6b8', '#a6c8f4', '#f7e08c', '#a8e0c0', '#c9b2ee', '#f8c69a'] },
			{ name: 'ビビッド', c: ['#ff2e63', '#08d9d6', '#ffd300', '#3ec300', '#7b2ff7', '#ff7f11'] },
			{ name: 'レトロ', c: ['#c8553d', '#2a6f97', '#f2c14e', '#5b8e7d', '#8c5383', '#e08e45'] },
			{ name: '宝石', c: ['#9b111e', '#0f52ba', '#50c878', '#c58cff', '#ffc87c', '#0a7e8c'] },
		],
	};
	// バーをガラスの小片に分けて、パレットの色を「色の当て方」に従って塗る（見た目は仮。仕組みの確認用）
	const orig = THEMES.bars.draw;
	THEMES.bars.draw = function (ctx, w, h, audio, o, st, dt) {
		if (o.style !== 'paltest') return orig.call(this, ctx, w, h, audio, o, st, dt);
		ctx.clearRect(0, 0, w, h);
		const n = Math.max(8, Math.min(64, o.count | 0));
		const v = levelBands(st, audio.sample(n), dt, 1);
		const arr = list(o);
		const u = h / 1080;
		const sw = w / n,
			bw = sw * Math.min(0.92, 0.72 * (o.thick || 1)),
			lw = Math.max(1, 5 * u * (o.lwidth || 1));
		const base = h * 0.92,
			maxH = h * 0.8,
			cell = Math.max(12 * u, bw * 0.9);
		let k = 0;
		ctx.lineJoin = 'miter';
		for (let i = 0; i < n; i++) {
			const x = i * sw + (sw - bw) / 2,
				bh = Math.min(1.1, v[i]) * maxH;
			const m = Math.max(1, Math.round(bh / cell));
			for (let j = 0; j < m; j++) {
				const y1 = base - (bh * j) / m,
					y0 = base - (bh * (j + 1)) / m;
				const top = j === m - 1;
				ctx.beginPath();
				if (top) {
					ctx.moveTo(x, y1);
					ctx.lineTo(x, y0 + bw * 0.35);
					ctx.lineTo(x + bw / 2, y0 - bw * 0.15);
					ctx.lineTo(x + bw, y0 + bw * 0.35);
					ctx.lineTo(x + bw, y1);
				} else ctx.rect(x, y0, bw, y1 - y0);
				ctx.closePath();
				ctx.fillStyle = pick(o, o.cassign === 'shuffle' ? i * 31 + j : k, 0, (j + 1) / m, arr);
				k++;
				ctx.fill();
				ctx.fillStyle = 'rgba(255,255,255,0.16)';
				ctx.fillRect(x + bw * 0.14, y0 + 3 * u, Math.max(1, bw * 0.12), Math.max(0, y1 - y0 - 6 * u));
				ctx.strokeStyle = o.lcolor || '#1a1a1a';
				ctx.lineWidth = lw;
				ctx.stroke();
			}
		}
	};
})(window.AV);
