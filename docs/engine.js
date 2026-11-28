/*
 * Sound Visualizer 描画エンジン
 * ・SimAudio: 本物の音の代わりに「曲っぽい」スペクトラムを作る（展開つき）
 * ・THEMES:   テーマごとの描画処理
 * 製品版では SimAudio の代わりに、プラグインから届く数値を使う。
 */
(function (global) {
	'use strict';

	const BINS = 96; // 低音→高音の帯域の数

	/* ---------- 疑似オーディオ ---------- */

	// 32拍で1ループ：静か → 盛り上がり → サビ → 間奏
	const SECTIONS = [
		{ name: 'intro', label: 'Aメロ', beats: 8, energy: 0.45 },
		{ name: 'build', label: '盛り上がり', beats: 8, energy: 0.6 },
		{ name: 'drop', label: 'サビ', beats: 12, energy: 1.0 },
		{ name: 'break', label: '間奏', beats: 4, energy: 0.3 },
	];
	const LOOP_BEATS = SECTIONS.reduce((s, x) => s + x.beats, 0);

	function rand(seed) {
		const x = Math.sin(seed * 12.9898) * 43758.5453;
		return x - Math.floor(x);
	}

	class SimAudio {
		constructor(bpm = 126) {
			this.bpm = bpm;
			this.t = 0;
			this.bins = new Float32Array(BINS);
			this.raw = new Float32Array(BINS);
			this.lastBeat = -1;
			this.kick = 0; // キック直後に1、だんだん0へ
			this.onBeat = false; // このフレームでキックが鳴った
			this.energy = 0.4;
			this.section = SECTIONS[0];
			this.sectionChanged = false;
			this.buildProgress = 0;
			this.paused = false;
		}

		update(dt, smooth = 0.4) {
			if (!this.paused) this.t += dt;
			const beatLen = 60 / this.bpm;
			const beatF = this.t / beatLen;
			const beat = Math.floor(beatF);
			const phase = beatF - beat;

			// 今どのセクションか
			let b = beat % LOOP_BEATS,
				sec = SECTIONS[0],
				secStart = 0;
			for (const s of SECTIONS) {
				if (b < secStart + s.beats) {
					sec = s;
					break;
				}
				secStart += s.beats;
			}
			this.sectionChanged = sec !== this.section;
			this.section = sec;
			const inSec = (b - secStart + phase) / sec.beats;
			this.buildProgress = sec.name === 'build' ? inSec : 0;

			let targetEnergy = sec.energy;
			if (sec.name === 'build') targetEnergy = 0.5 + inSec * 0.45;
			this.energy += (targetEnergy - this.energy) * (1 - Math.exp(-dt / 0.25));

			// キック：間奏以外は毎拍
			const kickOn = sec.name !== 'break' || beat % 2 === 0;
			this.onBeat = !this.paused && beat !== this.lastBeat && kickOn;
			if (this.onBeat) this.kickPower = beat % 4 === 0 ? 1 : 0.75; // 試作の音：小節の頭を強く
			if (beat !== this.lastBeat) this.lastBeat = beat;
			const kickEnv = kickOn ? Math.exp(-phase * 7) : 0;
			this.kick = kickEnv;

			// 裏拍のハイハット、盛り上がりで細かくなるスネア
			const hatPhase = (beatF * 2) % 1;
			const hat = (hatPhase > 0.5 ? Math.exp(-(hatPhase - 0.5) * 18) : 0) * (sec.name === 'intro' ? 0.5 : 1);
			const rollDiv = sec.name === 'build' ? (inSec < 0.5 ? 2 : 4) : 1;
			const snarePh = (beatF * rollDiv) % 1;
			const snare = sec.name === 'build' || sec.name === 'drop' ? Math.exp(-snarePh * 9) * (sec.name === 'build' ? inSec : 0.7) : 0;

			const e = this.energy;
			for (let i = 0; i < BINS; i++) {
				const x = i / (BINS - 1); // 0=低音 1=高音
				let v = 0.55 - x * 0.35; // 全体の傾き
				v *= 0.35 + e * 0.65;
				v += Math.exp(-x * 14) * kickEnv * (0.55 + e * 0.5); // キック
				v += Math.exp(-Math.pow((x - 0.45) / 0.08, 2)) * snare * 0.45; // スネア
				v += (x > 0.7 ? (x - 0.7) * 2.2 : 0) * hat * 0.5 * e; // ハイハット
				// 動き回るメロディ
				const m1 = 0.3 + 0.12 * Math.sin(this.t * 1.3);
				const m2 = 0.55 + 0.1 * Math.sin(this.t * 0.9 + 2);
				v += Math.exp(-Math.pow((x - m1) / 0.035, 2)) * 0.35 * e;
				v += Math.exp(-Math.pow((x - m2) / 0.03, 2)) * 0.25 * e;
				// ゆらぎ
				v += (rand(i * 7.1 + Math.floor(this.t * 30)) - 0.5) * 0.06;
				this.raw[i] = Math.max(0, Math.min(1, v));
			}

			// プラグインと同じ「なめらかに近づく」動き
			const aUp = 1 - Math.exp(-dt / (0.012 + smooth * 0.09));
			const aDn = 1 - Math.exp(-dt / (0.3 + smooth * 0.1));
			for (let i = 0; i < BINS; i++) {
				const d = this.raw[i] - this.bins[i];
				this.bins[i] += d * (d > 0 ? aUp : aDn);
			}

			let bass = 0,
				mid = 0,
				high = 0;
			for (let i = 0; i < BINS; i++) {
				const x = i / BINS;
				if (x < 0.15) bass += this.bins[i];
				else if (x < 0.6) mid += this.bins[i];
				else high += this.bins[i];
			}
			this.bass = bass / (BINS * 0.15);
			this.mid = mid / (BINS * 0.45);
			this.high = high / (BINS * 0.4);
		}

		// count 本ぶんに並べ直す
		sample(count) {
			const out = new Float32Array(count);
			for (let i = 0; i < count; i++) {
				const f = (i / Math.max(1, count - 1)) * (BINS - 1);
				const k = Math.floor(f),
					t = f - k;
				out[i] = this.bins[k] * (1 - t) + (this.bins[Math.min(BINS - 1, k + 1)] || 0) * t;
			}
			return out;
		}
	}



	/* ---------- 色と共通の道具 ---------- */

	function hexToRgb(hex) {
		const h = String(hex || '#ffffff').replace('#', '');
		const n = parseInt(h.length === 3 ? h.replace(/./g, (c) => c + c) : h, 16) || 0;
		return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
	}
	function mix(c1, c2, t) {
		const a = hexToRgb(c1),
			b = hexToRgb(c2);
		return [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t));
	}
	function rgba(rgb, a) {
		return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
	}
	function lighten(rgb, t) {
		return rgb.map((x) => Math.round(x + (255 - x) * Math.max(0, Math.min(1, t))));
	}
	function darken(rgb, t) {
		return rgb.map((x) => Math.round(x * (1 - t)));
	}
	function clamp01(x) {
		return Math.max(0, Math.min(1, x));
	}
	// 曲の盛り上がり（0.25〜1）
	function hype(audio) {
		return audio.section.name === 'drop' ? 1 : audio.section.name === 'build' ? 0.4 + audio.buildProgress * 0.5 : 0.25;
	}
	// サビの演出の強さ（0〜1）。パネルの「サビの派手さ」を掛ける
	function boost(audio, o) {
		const d = o.drop === undefined ? 0.7 : o.drop;
		if (audio.section.name === 'drop') return d;
		if (audio.section.name === 'build') return d * audio.buildProgress * 0.35;
		return 0;
	}
	// サビ突入とサビ中のキックで光る「フラッシュ」
	function updateFlash(st, audio, o, dt) {
		if (o.calm) return (st.flash = 0); // 点滅をおさえる：キックやサビ入りで光らせない
		const b = boost(audio, o);
		if (audio.sectionChanged && audio.section.name === 'drop') st.flash = 1;
		else if (audio.onBeat && b > 0.05) st.flash = Math.max(st.flash || 0, 0.35 + b * 0.45);
		st.flash = Math.max(0, (st.flash || 0) - dt * 3.2);
		return st.flash;
	}
	// ポップ用：キックでポヨンと弾む倍率（1前後）
	function popBounce(audio, amount) {
		if (audio.kick <= 0.001) return 1;
		const p = -Math.log(audio.kick) / 7; // キックからの経過（拍の割合）
		return 1 + amount * Math.exp(-p * 5) * Math.cos(p * 22);
	}
	function roundRect(ctx, x, y, w, h, r) {
		r = Math.max(0, Math.min(r, w / 2, h / 2));
		ctx.beginPath();
		ctx.moveTo(x + r, y);
		ctx.arcTo(x + w, y, x + w, y + h, r);
		ctx.arcTo(x + w, y + h, x, y + h, r);
		ctx.arcTo(x, y + h, x, y, r);
		ctx.arcTo(x, y, x + w, y, r);
		ctx.closePath();
	}
	function rrPath(x, y, w, h, r) {
		const p = new Path2D();
		r = Math.max(0, Math.min(r, w / 2, h / 2));
		p.moveTo(x + r, y);
		p.arcTo(x + w, y, x + w, y + h, r);
		p.arcTo(x + w, y + h, x, y + h, r);
		p.arcTo(x, y + h, x, y, r);
		p.arcTo(x, y, x + w, y, r);
		p.closePath();
		return p;
	}
	// 円環の一部（扇形の帯）
	function ringSector(p, cx, cy, r0, r1, a0, a1) {
		p.moveTo(cx + Math.cos(a0) * r1, cy + Math.sin(a0) * r1);
		p.arc(cx, cy, r1, a0, a1);
		p.lineTo(cx + Math.cos(a1) * r0, cy + Math.sin(a1) * r0);
		p.arc(cx, cy, r0, a1, a0, true);
		p.closePath();
	}

	/* ---------- スタイル ----------
	 * スタイルを増やすときは、ここに1つ足すだけでよい（設定画面の一覧・見本・配色は自動で出る。
	 * プラグイン本体は名前の形だけを確認するので、作り直しは不要）。描き方は各形の draw の中で style ごとに書く。
	 */

	const STYLES = {
		neon: {
			swatch: 'background:linear-gradient(90deg,#46e0ff,#3d6bff);border:1px solid rgba(255,255,255,.75);box-shadow:0 0 6px #46c8ff,0 0 10px #3d6bff', // 設定画面の見本：光の縁つきグラデーション
			label: 'ネオン',
			sub: '光とグラデーション',
			palettes: [
				{ name: 'ネオン', c1: '#4ac0ff', c2: '#ff6ec7' },
				{ name: 'さくら', c1: '#ff9ac8', c2: '#fff0f6' },
				{ name: 'ミント', c1: '#3ef0c0', c2: '#5a8cff' },
				{ name: '夕焼け', c1: '#ffb347', c2: '#ff4f6d' },
				{ name: 'ゆめかわ', c1: '#b49bff', c2: '#7ff2ff' },
				{ name: 'モノクロ', c1: '#ffffff', c2: '#8a8a96' },
			],
		},
		pop: {
			swatch: 'background:#ff8a3d', // 設定画面の見本：フチなしのべた塗り
			label: 'ポップ',
			sub: 'ステッカーみたいに弾む',
			palettes: [
				{ name: 'キャンディ', c1: '#ff5fa2', c2: '#ffd23f' },
				{ name: 'ソーダ', c1: '#3ec5ff', c2: '#7cf29a' },
				{ name: 'グレープ', c1: '#9b6bff', c2: '#ff8ad8' },
				{ name: 'トマト', c1: '#ff5a4e', c2: '#ffc93c' },
				{ name: 'ラムネ', c1: '#5b8cff', c2: '#c6f2ff' },
				{ name: 'チョコミント', c1: '#5fe0c0', c2: '#7a4b3a' },
			],
		},
		cool: {
			swatch: 'background:transparent;border:1.5px solid #e8f4ff', // 設定画面の見本：輪郭線だけ
			label: 'クール',
			sub: '細い線でミニマルに',
			palettes: [
				{ name: 'アイス', c1: '#e6f1ff', c2: '#5ac8ff' },
				{ name: 'グラファイト', c1: '#d9d9de', c2: '#ff4d5e' },
				{ name: 'ミッドナイト', c1: '#8fa3c7', c2: '#ffffff' },
				{ name: 'シトラス', c1: '#f2f2f2', c2: '#d4ff3a' },
				{ name: 'アンバー', c1: '#ffe7c2', c2: '#ff9a3c' },
				{ name: 'ミント', c1: '#c8f5e6', c2: '#2ee6a8' },
			],
		},
	};

	// 色の塗り分け（全スタイル共通）：grad＝グラデーション / alt＝交互 / solid＝塗り分けなし（メイン1色）
	// solid のときは描く直前に「サブ＝メイン」にしてあるので、ここでは grad と alt だけ考えればよい
	function pcol(o, t, i) {
		if (o.cfill === 'alt') return hexToRgb(i % 2 ? o.color2 : o.color1);
		return mix(o.color1, o.color2, t);
	}
	// 交互のときに i 番目が使う色（クールなど、もともと1色で描く部分用）
	function altCol(o, i) {
		return hexToRgb(o.cfill === 'alt' && i % 2 ? o.color2 : o.color1);
	}

	// 差し色（波紋・光の縁など）。塗り分けなしのときは描く直前にサブ＝メインにしてあるので、自動でメインの色になる
	function popAccent(o) {
		return hexToRgb(o.color2);
	}

	// ポップ：フチ＋ずらした影で「ステッカー」にする
	const POP_LINE = 11; // フチの太さ（1080pxあたり）
	const POP_SHADOW = [5, 7]; // 影のずれ
	const POP = { on: true, color: '#ffffff', shadow: false }; // フチのあり/なしと色、影のあり/なし（描くたびに設定から更新）
	function stickerFill(ctx, path, fill, u, outline = 1) {
		const lw = POP_LINE * u * outline;
		if (POP.shadow) {
			ctx.save();
			ctx.lineJoin = 'round';
			ctx.translate(POP_SHADOW[0] * u, POP_SHADOW[1] * u);
			ctx.fillStyle = ctx.strokeStyle = 'rgba(30,15,60,0.4)';
			if (POP.on) {
				ctx.lineWidth = lw;
				ctx.stroke(path);
			}
			ctx.fill(path);
			ctx.restore();
		}
		ctx.save();
		if (POP.on) {
			ctx.lineJoin = 'round';
			ctx.lineWidth = lw;
			ctx.strokeStyle = POP.color;
			ctx.stroke(path);
		}
		ctx.fillStyle = fill;
		ctx.fill(path);
		ctx.restore();
	}
	function stickerLine(ctx, x1, y1, x2, y2, color, lw, u) {
		ctx.save();
		ctx.lineCap = 'round';
		ctx.lineWidth = lw + (POP.on ? POP_LINE * u : 0);
		if (POP.shadow) {
			ctx.strokeStyle = 'rgba(30,15,60,0.4)';
			ctx.beginPath();
			ctx.moveTo(x1 + POP_SHADOW[0] * u, y1 + POP_SHADOW[1] * u);
			ctx.lineTo(x2 + POP_SHADOW[0] * u, y2 + POP_SHADOW[1] * u);
			ctx.stroke();
		}
		ctx.beginPath();
		ctx.moveTo(x1, y1);
		ctx.lineTo(x2, y2);
		if (POP.on) {
			ctx.strokeStyle = POP.color;
			ctx.stroke();
		}
		ctx.strokeStyle = color;
		ctx.lineWidth = lw;
		ctx.stroke();
		ctx.restore();
	}

	/* ---------- 形（テーマ） ---------- */

	const THEMES = {};

	// クール：中身はほんのり透ける程度、形は輪郭線で見せる
	const COOL_LW = 1.6; // 輪郭線の太さ（1080pxあたり）
	const COOL_WAVE_LW = 2.6; // ウェーブの線と水滴は少し太め
	function outline(ctx, path, rgb, u, k = 1, fillA = 0.08, rule = 'nonzero') {
		ctx.save();
		ctx.lineJoin = 'miter';
		if (fillA > 0) {
			ctx.fillStyle = rgba(rgb, fillA);
			ctx.fill(path, rule);
		}
		ctx.strokeStyle = rgba(rgb, 0.95);
		ctx.lineWidth = Math.max(1, COOL_LW * u * k);
		ctx.stroke(path);
		ctx.restore();
	}
	// 輪郭線（色の代わりにグラデーションも渡せる版）
	function outlineS(ctx, path, stroke, fill, lw, rule = 'nonzero') {
		ctx.save();
		ctx.lineJoin = 'miter';
		if (fill) {
			ctx.fillStyle = fill;
			ctx.fill(path, rule);
		}
		ctx.strokeStyle = stroke;
		ctx.lineWidth = lw;
		ctx.stroke(path);
		ctx.restore();
	}
	// 2色のグラデーション（線用と、うっすら塗る用）を作る。stops: [[位置, rgb], ...]
	function coolGrad(g, stops, alpha) {
		for (const [t, rgb] of stops) g.addColorStop(t, rgba(rgb, alpha));
		return g;
	}

	// 消えている部分：ごく薄い輪郭（計器の目盛りのように）
	function ghost(ctx, path, u, bo = 0) {
		ctx.save();
		ctx.strokeStyle = `rgba(255,255,255,${0.12 + 0.08 * bo})`;
		ctx.lineWidth = Math.max(1, u);
		ctx.stroke(path);
		ctx.restore();
	}
	// 中心(cx,cy)から角度 a の向きに、r0〜r1 まで伸びる幅 w の長方形
	function radialRect(cx, cy, a, r0, r1, w) {
		const c = Math.cos(a),
			s = Math.sin(a),
			tx = -s * (w / 2),
			ty = c * (w / 2);
		const p = new Path2D();
		p.moveTo(cx + c * r0 + tx, cy + s * r0 + ty);
		p.lineTo(cx + c * r1 + tx, cy + s * r1 + ty);
		p.lineTo(cx + c * r1 - tx, cy + s * r1 - ty);
		p.lineTo(cx + c * r0 - tx, cy + s * r0 - ty);
		p.closePath();
		return p;
	}

	// バーの形：丸 / 四角 / ブロック。未設定ならスタイルに合わせる（ポップは丸、ほかは四角）
	function barShape(o) {
		return o.bshape || (o.style === 'pop' ? 'round' : 'square');
	}
	function blockStep(bw, u) {
		return Math.max(4 * u, Math.min(28 * u, bw * 0.55)); // ブロック1個ぶんの高さ（すき間込み）
	}
	// x, base（バーの根元の高さ）, bw（幅）, bh（高さ）から形を作る。mirror なら根元から上下に伸ばす
	function barPath(shape, style, x, base, bw, bh, mirror, u) {
		const p = new Path2D();
		if (shape === 'blocks') {
			const step = blockStep(bw, u),
				g = step * 0.3;
			const cnt = Math.max(1, Math.floor(bh / step));
			for (let k = 0; k < cnt; k++) {
				p.rect(x, base - (k + 1) * step + g / 2, bw, step - g);
				if (mirror) p.rect(x, base + k * step + g / 2, bw, step - g);
			}
			return p;
		}
		const r = shape === 'round' ? bw / 2 : style === 'neon' ? Math.min(bw / 2, 3 * u) : style === 'pop' ? 2 * u : 0;
		p.addPath(rrPath(x, base - bh, bw, mirror ? bh * 2 : bh, r));
		return p;
	}
	// 四角のときのピーク：バーと同じ幅で、ブロック1個より薄い板
	function squarePeakPath(x, base, bw, peak, mirror, u, style) {
		const t = Math.max(2 * u, blockStep(bw, u) * 0.4); // 板の厚さ
		const g = Math.max(3 * u, t * 0.6); // バーとのすき間
		const r = style === 'pop' ? 2 * u : style === 'neon' ? Math.min(t / 2, 2 * u) : 0;
		const p = new Path2D();
		p.addPath(rrPath(x, base - peak - g - t, bw, t, r));
		if (mirror) p.addPath(rrPath(x, base + peak + g, bw, t, r));
		return p;
	}
	// ブロックのときのピーク：ピークの高さにあたるブロック1個
	function blockPeakPath(x, base, bw, peak, mirror, u) {
		const step = blockStep(bw, u),
			g = step * 0.3;
		const k = Math.max(0, Math.floor(peak / step));
		const p = new Path2D();
		p.rect(x, base - (k + 1) * step + g / 2, bw, step - g);
		if (mirror) p.rect(x, base + k * step + g / 2, bw, step - g);
		return p;
	}

	// 1. バー
	THEMES.bars = {
		label: 'バー',
		desc: '定番のスペクトラム。サビで高く、明るく',
		create() {
			return { peaks: new Float32Array(256), peakVel: new Float32Array(256), flash: 0, shift: 0 };
		},
		draw(ctx, w, h, audio, o, st, dt) {
			ctx.clearRect(0, 0, w, h);
			const u = Math.min(w, h) / 1080;
			const n = o.count,
				vals = audio.sample(n);
			const hy = hype(audio),
				bo = boost(audio, o),
				fl = updateFlash(st, audio, o, dt);
			const style = o.style;
			const shape = barShape(o);
			const showPeaks = o.peaks !== false;
			const gapR = style === 'cool' ? 0.34 : style === 'pop' ? 0.4 : 0.28;
			const slot = w / n,
				gap = Math.max(1, slot * gapR),
				bw = slot - gap;
			const base = o.mirror ? h * 0.5 : h * 0.92;
			const bounce = style === 'pop' ? popBounce(audio, 0.12 + 0.18 * bo) : 1;
			const maxH = (o.mirror ? h * 0.45 : h * 0.85) * (0.8 + 0.2 * bo + 0.12 * fl * bo) * (style === 'pop' ? 0.92 : 1);
			st.shift = (st.shift + dt * (0.05 + bo * 0.5)) % 2;

			// ピーク
			const heights = new Float32Array(n);
			for (let i = 0; i < n; i++) {
				const v = Math.min(1, vals[i] * o.intensity);
				heights[i] = Math.max(style === 'cool' ? 1.5 * u : 2, v * maxH * bounce);
				if (heights[i] > st.peaks[i]) {
					st.peaks[i] = heights[i];
					st.peakVel[i] = 0;
				} else {
					st.peakVel[i] += 600 * u * dt;
					st.peaks[i] = Math.max(0, st.peaks[i] - st.peakVel[i] * dt);
				}
			}
			const colorAt = (i) => {
				if (o.cfill === 'alt') return pcol(o, 0, i);
				let t = i / (n - 1) + st.shift * bo;
				t = t % 2;
				t = t > 1 ? 2 - t : t;
				return mix(o.color1, o.color2, t);
			};

			if (style === 'neon') {
				if (bo > 0.05 && !o.mirror) {
					const gh = h * (0.35 + 0.45 * fl) * bo;
					const g = ctx.createLinearGradient(0, base, 0, base - gh);
					g.addColorStop(0, rgba(hexToRgb(o.color1), 0.45 * bo + 0.4 * fl * bo));
					g.addColorStop(0.5, rgba(hexToRgb(o.color2), 0.12 * bo + 0.15 * fl * bo));
					g.addColorStop(1, rgba(hexToRgb(o.color2), 0));
					ctx.fillStyle = g;
					ctx.fillRect(0, base - gh, w, gh);
					if (fl * bo > 0.02) {
						ctx.save();
						ctx.fillStyle = rgba(lighten(hexToRgb(o.color1), 0.7), Math.min(1, fl * bo * 1.2));
						ctx.shadowBlur = 40 * o.glow;
						ctx.shadowColor = o.color1;
						ctx.fillRect(0, base - 2, w, 4);
						ctx.restore();
					}
				}
				ctx.save();
				ctx.shadowBlur = (6 + 18 * hy + 50 * fl * bo) * o.glow;
				for (let i = 0; i < n; i++) {
					const bh = heights[i],
						x = i * slot + gap / 2;
					const c = lighten(colorAt(i), fl * bo * 0.8);
					const g = ctx.createLinearGradient(0, base - bh, 0, base);
					g.addColorStop(0, rgba(c, 1));
					g.addColorStop(1, rgba(c, 0.35));
					ctx.fillStyle = g;
					ctx.shadowColor = rgba(c, 0.9);
					ctx.fill(barPath(shape, style, x, base, bw, bh, o.mirror, u));
					ctx.fillStyle = rgba(lighten(c, 0.3), 0.95);
					if (showPeaks && shape === 'blocks') {
						if (st.peaks[i] > bh + blockStep(bw, u) * 0.5) ctx.fill(blockPeakPath(x, base, bw, st.peaks[i], o.mirror, u));
					} else if (showPeaks && shape === 'square') {
						ctx.fill(squarePeakPath(x, base, bw, st.peaks[i], o.mirror, u, style));
					} else if (showPeaks) {
						ctx.fillRect(x, base - st.peaks[i] - 6 * u, bw, 3 * u);
						if (o.mirror) ctx.fillRect(x, base + st.peaks[i] + 3 * u, bw, 3 * u);
					}
				}
				ctx.restore();
				if (!o.mirror && o.quality !== 'low') {
					ctx.save();
					ctx.globalAlpha = 0.18;
					ctx.scale(1, -1);
					ctx.translate(0, -2 * base);
					for (let i = 0; i < n; i++) {
						ctx.fillStyle = rgba(colorAt(i), 1);
						ctx.fillRect(i * slot + gap / 2, base - heights[i] * 0.35, bw, heights[i] * 0.35);
					}
					ctx.restore();
				}
			} else if (style === 'pop') {
				for (let i = 0; i < n; i++) {
					const bh = heights[i],
						x = i * slot + gap / 2;
					const c = lighten(colorAt(i), fl * bo * 0.35);
					stickerFill(ctx, barPath(shape, style, x, base, bw, bh, o.mirror, u), rgba(c, 1), u, shape === 'blocks' ? 0.5 : 0.8 + 0.3 * fl * bo);
				}
				// ピーク：丸なら丸、四角ならバーと同じ幅の薄い板、ブロックならブロック1個
				for (let i = 0; i < (showPeaks ? n : 0); i++) {
					const pc = rgba(lighten(colorAt(i), 0.75), 1);
					if (shape === 'blocks') {
						if (st.peaks[i] > heights[i] + blockStep(bw, u) * 0.5)
							stickerFill(ctx, blockPeakPath(i * slot + gap / 2, base, bw, st.peaks[i], o.mirror, u), pc, u, 0.5);
						continue;
					}
					if (shape === 'square') {
						stickerFill(ctx, squarePeakPath(i * slot + gap / 2, base, bw, st.peaks[i], o.mirror, u, style), pc, u, 0.5);
						continue;
					}
					const x = i * slot + slot / 2,
						r = bw * 0.32;
					const y = base - st.peaks[i] - r * 2.2;
					const p = new Path2D();
					p.arc(x, y, r, 0, Math.PI * 2);
					stickerFill(ctx, p, pc, u, 0.5);
				}
			} else {
				// クール：輪郭線のバー。一番鳴っている所とピークだけ差し色
				const accent = hexToRgb(o.color2),
					main = hexToRgb(o.color1);
				ctx.fillStyle = rgba(main, 0.35 + 0.25 * bo);
				ctx.fillRect(0, base, w, Math.max(1, u));
				if (o.mirror) ctx.fillRect(0, base - Math.max(1, u), w, Math.max(1, u));
				let maxI = 0;
				for (let i = 1; i < n; i++) if (heights[i] > heights[maxI]) maxI = i;
				const k = 1 + 0.6 * bo + 0.6 * fl * bo; // サビでは線が太くなる
				const grad = o.cfill === 'grad'; // グラデーション：先端（ピーク側）がメイン、根元がサブ
				const peakCol = grad ? main : accent;
				for (let i = 0; i < n; i++) {
					const bh = heights[i],
						x = i * slot + gap / 2;
					const hot = bo > 0.1 && Math.abs(i - maxI) <= 1;
					const path = barPath(shape, style, x, base, bw, bh, o.mirror, u);
					if (grad) {
						const stops = o.mirror ? [[0, main], [0.5, accent], [1, main]] : [[0, main], [1, accent]];
						const y0 = base - bh,
							y1 = o.mirror ? base + bh : base;
						const gs = coolGrad(ctx.createLinearGradient(0, y0, 0, y1), stops, 0.95);
						const gf = coolGrad(ctx.createLinearGradient(0, y0, 0, y1), stops, hot ? 0.16 : 0.08);
						outlineS(ctx, path, gs, gf, Math.max(1, COOL_LW * u * (hot ? k * 1.3 : k)));
					} else outline(ctx, path, hot ? accent : altCol(o, i), u, hot ? k * 1.3 : k, hot ? 0.16 : 0.08);
					if (!showPeaks) continue;
					if (shape === 'blocks') {
						if (st.peaks[i] > bh + blockStep(bw, u) * 0.5) outline(ctx, blockPeakPath(x, base, bw, st.peaks[i], o.mirror, u), peakCol, u, k, 0.2);
					} else if (shape === 'square') outline(ctx, squarePeakPath(x, base, bw, st.peaks[i], o.mirror, u, style), peakCol, u, k, 0.2);
					else {
						ctx.fillStyle = rgba(peakCol, 0.95);
						ctx.fillRect(x, base - st.peaks[i] - 5 * u, bw, Math.max(1, 1.7 * u));
						if (o.mirror) ctx.fillRect(x, base + st.peaks[i] + 3 * u, bw, Math.max(1, 1.7 * u));
					}
				}
				if (fl * bo > 0.02) {
					ctx.fillStyle = rgba(accent, fl * bo);
					ctx.fillRect(0, base, w, Math.max(1, 2 * u));
				}
			}
		},
	};

	// 2. オービット：中央のアイコンを囲む。バー / 区切られた弧
	THEMES.orbit = {
		label: 'オービット',
		desc: 'アイコンや立ち絵の周りを囲む。キックで波紋',
		create() {
			return { rings: [], rot: 0, img: null, imgSrc: null, flash: 0, apeaks: new Float32Array(256), apT: new Float32Array(256) };
		},
		draw(ctx, w, h, audio, o, st, dt) {
			ctx.clearRect(0, 0, w, h);
			const style = o.style;
			const u = Math.min(w, h) / 1080;
			const cx = w / 2,
				cy = h / 2;
			const hy = hype(audio),
				bo = boost(audio, o),
				fl = updateFlash(st, audio, o, dt);
			const glow = style === 'neon' ? o.glow : 0;
			const pad = Math.min(w, h) * (style === 'pop' ? 0.04 : 0.015 + 0.035 * glow);
			const maxR = Math.min(w, h) / 2 - pad;
			const R = maxR * 0.36;
			const bounce = style === 'pop' ? popBounce(audio, 0.08 + 0.1 * bo) : 1;
			// 中央の円の脈：キックだけで「ドン」と膨らむ（強いキックほど大きく）。ベースの鳴り方では動かさない
			// （ベースは周りの形が表しているので、円まで動くと何に合わせているのか分からなくなる）
			const kp = audio.kickPower == null ? 1 : audio.kickPower;
			const thump = audio.kick * kp;
			const pulse = (1 + (thump * (0.09 + 0.11 * bo) + fl * 0.04 * bo) * o.intensity * (style === 'cool' ? 0.4 : 1)) * bounce;
			const core = R * Math.min(pulse, 1.3);
			if (o.spin) st.rot += dt * (0.08 + 0.25 * hy + 0.9 * bo) * (style === 'cool' ? 0.5 : 1);

			// 波紋
			if (audio.onBeat && (style !== 'pop' || bo > 0.05 || audio.lastBeat % 2 === 0))
				st.rings.push({ age: 0, power: (0.5 + hy * 0.4 + bo * 0.5) * (0.55 + 0.45 * kp) });
			if (audio.sectionChanged && audio.section.name === 'drop')
				for (let k = 0; k < (style === 'pop' ? 2 : 4); k++) st.rings.push({ age: -k * 0.09, power: 1 + bo });
			const life = 1.4 - bo * 0.3;
			for (const r of st.rings) {
				r.age += dt;
				if (r.age < 0) continue;
				const t = Math.min(1, r.age / life);
				const rr = core + (1 - Math.pow(1 - t, 3)) * (maxR - core);
				const edge = 1 - t * t;
				ctx.save();
				if (style === 'neon') {
					const lw = Math.max(1, (1 - t) * (5 + 6 * bo) * r.power);
					ctx.strokeStyle = rgba(lighten(hexToRgb(o.color2), 0.2 * bo), Math.min(1, edge * 0.75 * r.power));
					ctx.lineWidth = Math.min(lw, pad * 1.2);
					ctx.shadowBlur = Math.min(pad * 0.8, (10 + 14 * bo) * o.glow);
					ctx.shadowColor = o.color2;
					ctx.beginPath();
					ctx.arc(cx, cy, Math.min(rr, maxR - ctx.lineWidth / 2), 0, Math.PI * 2);
					ctx.stroke();
				} else if (style === 'pop') {
					const lw = (1 - t) * 10 * u * r.power + 2 * u;
					ctx.globalAlpha = Math.min(1, edge * 1.2);
					ctx.beginPath();
					ctx.arc(cx, cy, Math.min(rr, maxR - lw), 0, Math.PI * 2);
					if (POP.on) {
						ctx.lineWidth = lw + 7 * u;
						ctx.strokeStyle = POP.color;
						ctx.stroke();
					}
					ctx.lineWidth = lw;
					ctx.strokeStyle = rgba(popAccent(o), 1);
					ctx.stroke();
				} else {
					ctx.strokeStyle = rgba(hexToRgb(o.color1), edge * 0.6);
					ctx.lineWidth = Math.max(1, 1.2 * u);
					ctx.beginPath();
					ctx.arc(cx, cy, Math.min(rr, maxR - 1), 0, Math.PI * 2);
					ctx.stroke();
				}
				ctx.restore();
			}
			st.rings = st.rings.filter((r) => r.age < life);

			// 周りの形
			const r0 = core + maxR * (o.orim ? 0.085 : 0.04); // 光の縁があるときは、縁のぶん少し離す
			const lenMax = (maxR * 0.92 - r0) * (0.75 + 0.25 * bo);
			if (o.oshape === 'arcs') this.arcs(ctx, cx, cy, r0, lenMax, audio, o, st, dt, u, fl, bo);
			else if (o.oshape === 'line') this.line(ctx, cx, cy, r0, lenMax, audio, o, st, dt, u, fl, bo, pad);
			else this.bars(ctx, cx, cy, r0, lenMax, audio, o, st, dt, u, fl, bo, hy, pad);

			// 中央
			if (o.image && st.imgSrc !== o.image) {
				st.imgSrc = o.image;
				st.img = new Image();
				st.img.src = o.image;
			}
			if (!o.image) st.img = null;
			const hasImg = st.img && st.img.complete && st.img.naturalWidth;
			const ir = core;
			const circle = new Path2D();
			circle.arc(cx, cy, ir, 0, Math.PI * 2);
			const drawImage = () => {
				ctx.save();
				ctx.clip(circle);
				// 切り抜き位置：izoom＝拡大率、ix/iy＝画像の中心のずれ（円の直径に対する割合）
				const sc = Math.max((ir * 2) / st.img.naturalWidth, (ir * 2) / st.img.naturalHeight) * (o.izoom || 1);
				const iw = st.img.naturalWidth * sc,
					ih = st.img.naturalHeight * sc;
				ctx.drawImage(st.img, cx + (o.ix || 0) * ir * 2 - iw / 2, cy + (o.iy || 0) * ir * 2 - ih / 2, iw, ih);
				ctx.restore();
			};
			// 中央を透過：画像がないときは円を塗らず、円の中に重なった光や波もくり抜いて、後ろが見えるようにする
			const hole = o.ohole && !hasImg;
			if (hole) {
				ctx.save();
				ctx.globalCompositeOperation = 'destination-out';
				ctx.fill(circle);
				ctx.restore();
			} else if (style === 'neon') {
				ctx.save();
				ctx.shadowBlur = Math.min(pad * 1.5, (24 + 40 * fl * bo) * o.glow);
				ctx.shadowColor = rgba(lighten(hexToRgb(o.color1), fl * bo * 0.6), 1);
				if (hasImg) {
					ctx.fillStyle = '#000';
					ctx.fill(circle);
					ctx.restore();
					drawImage();
				} else {
					const g = ctx.createRadialGradient(cx - ir * 0.3, cy - ir * 0.3, ir * 0.1, cx, cy, ir);
					g.addColorStop(0, rgba(lighten(hexToRgb(o.color1), 0.5 + fl * bo * 0.4), 1));
					g.addColorStop(1, o.color1);
					ctx.fillStyle = g;
					ctx.fill(circle);
					ctx.restore();
				}
			} else if (style === 'pop') {
				stickerFill(ctx, circle, rgba(hexToRgb(o.color1), 1), u, 1.6);
				if (hasImg) drawImage();
			}
			if (style === 'cool') {
				// クール：二重の輪
				if (hasImg) drawImage();
				ctx.save();
				ctx.strokeStyle = rgba(hexToRgb(o.color1), 0.95);
				ctx.lineWidth = Math.max(1, COOL_LW * u * (1 + 0.5 * fl * bo));
				ctx.stroke(circle);
				ctx.strokeStyle = rgba(hexToRgb(o.color1), 0.4);
				ctx.lineWidth = Math.max(1, u);
				ctx.beginPath();
				ctx.arc(cx, cy, Math.max(1, ir - 8 * u), 0, Math.PI * 2);
				ctx.stroke();
				ctx.restore();
			}

			// 中央の円の光の縁（オン・オフ）
			if (o.orim) {
				const room = r0 - ir; // 円とバーの間のすき間
				const rim = new Path2D();
				ctx.save();
				if (style === 'neon') {
					const lwR = Math.min(room * 0.42, (6 + 4 * thump * o.intensity + 4 * fl * bo) * u);
					rim.arc(cx, cy, ir + room * 0.4, 0, Math.PI * 2);
					const c = lighten(hexToRgb(o.color2), 0.15 + 0.5 * fl * bo);
					ctx.strokeStyle = rgba(c, 1);
					ctx.lineWidth = lwR;
					ctx.shadowBlur = Math.min(pad * 1.3, (22 + 24 * thump + 30 * fl * bo) * o.glow);
					ctx.shadowColor = o.color2;
					ctx.stroke(rim);
					// 芯の細い白い線で、光の縁らしく
					ctx.shadowBlur = 0;
					ctx.strokeStyle = `rgba(255,255,255,${0.55 + 0.4 * fl * bo})`;
					ctx.lineWidth = Math.max(1, lwR * 0.28);
					ctx.stroke(rim);
				} else if (style === 'pop') {
					rim.arc(cx, cy, ir + room * 0.45, 0, Math.PI * 2);
					if (POP.on) {
						ctx.lineWidth = Math.min(room * 0.5, 7 * u) + POP_LINE * u * 0.6;
						ctx.strokeStyle = POP.color;
						ctx.stroke(rim);
					}
					ctx.lineWidth = Math.min(room * 0.5, 7 * u);
					ctx.strokeStyle = rgba(popAccent(o), 1);
					ctx.stroke(rim);
				} else {
					rim.arc(cx, cy, ir + room * 0.4, 0, Math.PI * 2);
					ctx.lineWidth = Math.max(1, 1.5 * u);
					ctx.strokeStyle = rgba(hexToRgb(o.color2), 0.95);
					ctx.stroke(rim);
				}
				ctx.restore();
			}
		},

		// バー：放射状の線
		bars(ctx, cx, cy, r0, lenMax, audio, o, st, dt, u, fl, bo, hy, pad) {
			const style = o.style;
			const n = Math.max(16, Math.floor(o.count / 2) * 2);
			// 低い音に偏った音でも、円の全体がばらけて伸びるように、音の高さごとに反応をならす（フレームと同じ）
			const half = n / 2,
				vals = levelBands(st, audio.sample(half), dt, 1);
			const lwBase = Math.max(2, ((Math.PI * 2 * r0) / n) * 0.55);
			const lw = style === 'cool' ? Math.max(4 * u, lwBase * 0.8) : style === 'pop' ? lwBase * 0.9 : lwBase;
			// 線の端の丸み（ポップは白フチも）のぶん外側から描き始め、外側も同じだけ短くする
			const capExt = style === 'cool' ? 0 : style === 'pop' ? (lw + POP_LINE * u) / 2 : lw / 2;
			const start = r0 + capExt;
			const len = Math.max(2 * u, lenMax - 2 * capExt);
			ctx.save();
			ctx.lineCap = style === 'cool' ? 'butt' : 'round';
			if (style === 'neon') ctx.shadowBlur = Math.min(pad, (6 + 16 * hy + 20 * fl * bo) * o.glow);
			for (let i = 0; i < n; i++) {
				const k = i < half ? i : n - 1 - i;
				const v = Math.min(1, vals[k] * o.intensity);
				const a = (i / n) * Math.PI * 2 + st.rot;
				const r1 = start + 2 * u + v * len;
				const c = lighten(pcol(o, k / (half - 1), k), fl * bo * (style === 'pop' ? 0.3 : 0.5));
				const x1 = cx + Math.cos(a) * start,
					y1 = cy + Math.sin(a) * start,
					x2 = cx + Math.cos(a) * r1,
					y2 = cy + Math.sin(a) * r1;
				if (style === 'pop') {
					stickerLine(ctx, x1, y1, x2, y2, rgba(c, 1), lw, u);
					continue;
				}
				if (style === 'cool') {
					const hot = v > 0.75 && bo > 0.1;
					const path = radialRect(cx, cy, a, start, r1, lw);
					if (o.cfill === 'grad') {
						// 根元（内側）がサブ、先端（外側）がメイン
						const main = hexToRgb(o.color1),
							sub = hexToRgb(o.color2);
						const mk = () => ctx.createLinearGradient(x1, y1, x2, y2); // バーごとに、先端がメインになるように
						outlineS(ctx, path, coolGrad(mk(), [[0, sub], [1, main]], 0.95), coolGrad(mk(), [[0, sub], [1, main]], hot ? 0.18 : 0.08), Math.max(1, COOL_LW * u * (1 + 0.5 * bo) * (hot ? 1.3 : 1)));
					} else outline(ctx, path, hot ? hexToRgb(o.color2) : altCol(o, k), u, 1 + 0.5 * bo, hot ? 0.18 : 0.08);
					continue;
				}
				ctx.strokeStyle = rgba(c, 1);
				ctx.shadowColor = rgba(c, 1);
				ctx.lineWidth = lw;
				ctx.beginPath();
				ctx.moveTo(x1, y1);
				ctx.lineTo(x2, y2);
				ctx.stroke();
			}
			ctx.restore();
		},

		// 区切られた弧：扇形のマスが内側から外側へ点灯する
		// ライン：音の高さごとの強さをなめらかな線でつないで、円の周りを包む（フレームのラインと同じ見せ方）
		line(ctx, cx, cy, r0, lenMax, audio, o, st, dt, u, fl, bo, pad) {
			const style = o.style;
			const n = Math.max(32, Math.min(128, Math.floor(o.count / 2) * 2));
			const half = n / 2,
				vals = levelBands(st, audio.sample(half), dt, 1);
			const base = r0 + 3 * u;
			const pts = [];
			for (let i = 0; i < n; i++) {
				const k = i < half ? i : n - 1 - i;
				const v = Math.min(1, vals[k] * o.intensity);
				const a = (i / n) * Math.PI * 2 + st.rot - Math.PI / 2;
				const r = base + v * lenMax * 0.95;
				pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
			}
			const contour = new Path2D();
			const mid = (i) => [(pts[i][0] + pts[(i + 1) % n][0]) / 2, (pts[i][1] + pts[(i + 1) % n][1]) / 2];
			const m0 = mid(n - 1);
			contour.moveTo(m0[0], m0[1]);
			for (let i = 0; i < n; i++) {
				const m1 = mid(i);
				contour.quadraticCurveTo(pts[i][0], pts[i][1], m1[0], m1[1]);
			}
			contour.closePath();
			const inner = new Path2D();
			inner.arc(cx, cy, r0, 0, Math.PI * 2);
			const band = new Path2D();
			band.addPath(contour);
			band.addPath(inner);
			let g = ctx.createLinearGradient(cx, cy + r0 + lenMax, cx, cy - r0 - lenMax);
			g.addColorStop(0, o.color1);
			g.addColorStop(1, o.color2);
			if (o.cfill !== 'grad' && style !== 'neon') g = o.color1;

			ctx.save();
			ctx.lineJoin = 'round';
			if (style === 'pop') {
				if (POP.shadow) {
					ctx.save();
					ctx.translate(POP_SHADOW[0] * u, POP_SHADOW[1] * u);
					ctx.fillStyle = 'rgba(30,15,60,0.4)';
					ctx.fill(band, 'evenodd');
					ctx.restore();
				}
				if (POP.on) {
					ctx.lineWidth = POP_LINE * u;
					ctx.strokeStyle = POP.color;
					ctx.stroke(contour);
				}
				ctx.fillStyle = g;
				ctx.fill(band, 'evenodd');
			} else if (style === 'neon') {
				ctx.shadowBlur = Math.min(pad, (8 + 24 * fl * bo) * o.glow);
				ctx.globalAlpha = 0.22 + 0.15 * bo;
				ctx.fillStyle = g;
				ctx.fill(band, 'evenodd');
				ctx.globalAlpha = 1;
				ctx.strokeStyle = g;
				ctx.shadowColor = o.color1;
				ctx.lineWidth = (2.5 + 1.5 * fl * bo) * u;
				ctx.stroke(contour);
			} else {
				const coolK = 1 + 0.5 * bo + 0.5 * fl * bo;
				if (o.cfill === 'grad') {
					ctx.fillStyle = rgba(hexToRgb(o.color1), 0.06);
					ctx.fill(band, 'evenodd');
					ctx.lineWidth = Math.max(1, COOL_LW * u * coolK);
					ctx.strokeStyle = rgba(hexToRgb(o.color2), 0.95);
					ctx.stroke(contour);
				} else outline(ctx, band, hexToRgb(o.color1), u, coolK, 0.06, 'evenodd');
			}
			ctx.restore();
		},

		arcs(ctx, cx, cy, r0, lenMax, audio, o, st, dt, u, fl, bo) {
			const style = o.style;
			const sectors = Math.max(16, Math.min(style === 'pop' ? 40 : 72, Math.floor(o.count / (style === 'pop' ? 3 : 2)) * 2));
			const half = sectors / 2,
				vals = levelBands(st, audio.sample(half), dt, 1);
			const S = style === 'cool' ? 12 : style === 'pop' ? 6 : 9; // 1本あたりのマスの数
			const segH = lenMax / S;
			const gapR = segH * (style === 'cool' ? 0.45 : style === 'pop' ? 0.34 : 0.3);
			const span = (Math.PI * 2) / sectors;
			const gapA = span * (style === 'pop' ? 0.26 : style === 'cool' ? 0.4 : 0.22);

			const lit = new Int32Array(sectors);
			for (let i = 0; i < sectors; i++) {
				const k = i < half ? i : sectors - 1 - i;
				const v = Math.min(1, vals[k] * o.intensity);
				lit[i] = Math.round(v * S);
				if (lit[i] >= st.apeaks[i]) {
					st.apeaks[i] = lit[i];
					st.apT[i] = 0;
				} else {
					st.apT[i] += dt;
					if (st.apT[i] > 0.3) st.apeaks[i] = Math.max(lit[i], st.apeaks[i] - dt * 10);
				}
			}
			const seg = (p, i, j) => {
				const a0 = i * span + gapA / 2 + st.rot - Math.PI / 2,
					a1 = (i + 1) * span - gapA / 2 + st.rot - Math.PI / 2;
				ringSector(p, cx, cy, r0 + j * segH, r0 + (j + 1) * segH - gapR, a0, a1);
			};

			// 消えているマス
			const off = new Path2D();
			for (let i = 0; i < sectors; i++) for (let j = lit[i]; j < S; j++) seg(off, i, j);
			if (style === 'cool') ghost(ctx, off, u, bo);
			else {
				ctx.fillStyle = style === 'pop' ? 'rgba(255,255,255,0.12)' : `rgba(255,255,255,${0.05 + 0.08 * bo})`;
				ctx.fill(off);
			}

			// 点灯しているマス：段（色）ごとにまとめる
			for (let j = 0; j < S; j++) {
				const p = new Path2D();
				let any = false;
				for (let i = 0; i < sectors; i++)
					if (j < lit[i]) {
						seg(p, i, j);
						any = true;
					}
				if (!any) continue;
				const c = lighten(pcol(o, j / (S - 1), j), fl * bo * (style === 'pop' ? 0.3 : 0.6));
				if (style === 'pop') {
					stickerFill(ctx, p, rgba(c, 1), u, 0.4);
				} else if (style === 'neon') {
					ctx.save();
					ctx.shadowBlur = (8 + 20 * fl * bo) * o.glow;
					ctx.shadowColor = rgba(c, 1);
					ctx.fillStyle = rgba(c, 1);
					ctx.fill(p);
					ctx.restore();
				} else {
					// グラデーション：内側の段がサブ、外側の段ほどメイン
					const cc = o.cfill === 'grad' ? mix(o.color2, o.color1, j / (S - 1)) : altCol(o, j);
					outline(ctx, p, cc, u, 1 + 0.4 * bo);
				}
			}
			// ピーク
			const pk = new Path2D();
			let anyPk = false;
			for (let i = 0; i < sectors; i++) {
				const j = Math.min(S - 1, Math.round(st.apeaks[i]));
				if (j < lit[i] || st.apeaks[i] < 1) continue;
				seg(pk, i, j);
				anyPk = true;
			}
			if (anyPk && o.peaks !== false) {
				const pc = style === 'neon' ? lighten(hexToRgb(o.color2), 0.5) : hexToRgb(o.color2);
				if (style === 'pop') stickerFill(ctx, pk, '#ffffff', u, 0.4);
				else if (style === 'cool') outline(ctx, pk, o.cfill === 'grad' ? hexToRgb(o.color1) : pc, u, 1.3, 0.2);
				else {
					ctx.save();
					ctx.shadowBlur = 12 * o.glow;
					ctx.shadowColor = o.color2;
					ctx.fillStyle = rgba(pc, 0.95);
					ctx.fill(pk);
					ctx.restore();
				}
			}
		},
	};

	// 3. ドットメーター
	THEMES.dots = {
		label: 'ドットメーター',
		desc: 'LEDのような点が音の大きさだけ点灯。どの音が鳴っているか一目でわかる',
		create() {
			return { peaks: new Float32Array(128), peakT: new Float32Array(128), flash: 0 };
		},
		draw(ctx, w, h, audio, o, st, dt) {
			ctx.clearRect(0, 0, w, h);
			const style = o.style;
			const u = Math.min(w, h) / 1080;
			const bo = boost(audio, o),
				fl = updateFlash(st, audio, o, dt);
			// ドットの大きさは面積から決める（1920×1080 で「本数÷2」列になる密度）。
			// 横長・正方形・縦長・帯のどれでも、同じくらいの大きさのドットで全体を埋める
			const density = Math.max(12, Math.min(64, Math.round(o.count / 2)));
			let cell = Math.sqrt((w * h) / (1920 * 1080)) * (1920 / density);
			cell = Math.min(cell, (h * 0.94) / 3); // 細い帯でも最低3段は入るように
			const cols = Math.max(4, Math.min(128, Math.round(w / cell)));
			cell = w / cols;
			const rows = Math.max(1, Math.floor((h * 0.94) / cell));
			const top = (h - rows * cell) / 2;
			const vals = audio.sample(cols);
			const bounce = style === 'pop' ? popBounce(audio, 0.18 + 0.12 * bo) : 1 + audio.kick * 0.12 * (0.5 + bo);
			const rad = cell * (style === 'pop' ? 0.36 : 0.34) * (style === 'cool' ? 1 : bounce);
			const sq = cell * 0.3; // クールの四角の半分の大きさ
			const lit = new Int32Array(cols);
			for (let c = 0; c < cols; c++) {
				const v = Math.min(1, vals[c] * o.intensity * (0.9 + 0.15 * bo));
				lit[c] = Math.round(v * rows);
				if (lit[c] >= st.peaks[c]) {
					st.peaks[c] = lit[c];
					st.peakT[c] = 0;
				} else {
					st.peakT[c] += dt;
					if (st.peakT[c] > 0.35) st.peaks[c] = Math.max(lit[c], st.peaks[c] - dt * 14);
				}
			}
			const pos = (c, r) => [(c + 0.5) * cell, top + (rows - r - 0.5) * cell];
			const addDot = (p, c, r, size) => {
				const [x, y] = pos(c, r);
				if (style === 'cool') p.rect(x - size, y - size, size * 2, size * 2);
				else {
					p.moveTo(x + size, y);
					p.arc(x, y, size, 0, Math.PI * 2);
				}
			};

			const off = new Path2D();
			for (let c = 0; c < cols; c++) for (let r = lit[c]; r < rows; r++) addDot(off, c, r, style === 'cool' ? sq : cell * 0.3);
			if (style === 'cool') ghost(ctx, off, u, bo);
			else {
				ctx.fillStyle = style === 'pop' ? 'rgba(255,255,255,0.18)' : `rgba(255,255,255,${0.05 + 0.1 * bo * (0.4 + fl)})`;
				ctx.fill(off);
			}

			for (let r = 0; r < rows; r++) {
				const p = new Path2D();
				let any = false;
				for (let c = 0; c < cols; c++)
					if (r < lit[c]) {
						addDot(p, c, r, style === 'cool' ? sq : rad);
						any = true;
					}
				if (!any) continue;
				const col = lighten(pcol(o, r / (rows - 1), r), fl * bo * (style === 'pop' ? 0.3 : 0.6));
				if (style === 'pop') stickerFill(ctx, p, rgba(col, 1), u, 0.5);
				else if (style === 'neon') {
					ctx.save();
					ctx.shadowBlur = (cell * 0.5 + cell * 1.2 * fl * bo) * o.glow;
					ctx.shadowColor = rgba(col, 1);
					ctx.fillStyle = rgba(col, 1);
					ctx.fill(p);
					ctx.restore();
				} else {
					// グラデーション：下の段がサブ、上の段ほどメイン
					const cc = o.cfill === 'grad' ? mix(o.color2, o.color1, r / (rows - 1)) : altCol(o, r);
					outline(ctx, p, cc, u, 1 + 0.5 * bo + 0.5 * fl * bo);
				}
			}
			const pk = new Path2D();
			let anyPk = false;
			for (let c = 0; c < cols; c++) {
				const r = Math.min(rows - 1, Math.round(st.peaks[c]));
				if (r <= lit[c] - 1 || st.peaks[c] < 1) continue;
				addDot(pk, c, r, style === 'cool' ? sq : cell * 0.3);
				anyPk = true;
			}
			if (anyPk && o.peaks !== false) {
				if (style === 'pop') stickerFill(ctx, pk, '#ffffff', u, 0.5);
				else if (style === 'cool') outline(ctx, pk, hexToRgb(o.cfill === 'grad' ? o.color1 : o.color2), u, 1.3, 0.25);
				else {
					ctx.save();
					if (style === 'neon') {
						ctx.shadowBlur = cell * 0.5 * o.glow;
						ctx.shadowColor = o.color2;
					}
					ctx.fillStyle = rgba(style === 'neon' ? lighten(hexToRgb(o.color2), 0.55) : hexToRgb(o.color2), 0.95);
					ctx.fill(pk);
					ctx.restore();
				}
			}
		},
	};

	// 4. フレーム
	function roundRectPoint(x0, y0, W, H, r, t) {
		// 下辺の中央から一周する位置と外向きの向き（t: 0〜1）
		const sw = W - 2 * r,
			sh = H - 2 * r,
			arc = (Math.PI * r) / 2;
		const per = 2 * sw + 2 * sh + 4 * arc;
		let d = (t * per + sw / 2) % per;
		const segs = [
			['L', sw, [x0 + r, y0 + H], [1, 0], [0, 1]],
			['A', arc, [x0 + W - r, y0 + H - r], Math.PI / 2],
			['L', sh, [x0 + W, y0 + H - r], [0, -1], [1, 0]],
			['A', arc, [x0 + W - r, y0 + r], 0],
			['L', sw, [x0 + W - r, y0], [-1, 0], [0, -1]],
			['A', arc, [x0 + r, y0 + r], -Math.PI / 2],
			['L', sh, [x0, y0 + r], [0, 1], [-1, 0]],
			['A', arc, [x0 + r, y0 + H - r], Math.PI],
		];
		for (const sg of segs) {
			if (d <= sg[1] || sg === segs[segs.length - 1]) {
				if (sg[0] === 'L') return { x: sg[2][0] + sg[3][0] * d, y: sg[2][1] + sg[3][1] * d, nx: sg[4][0], ny: sg[4][1] };
				const a = sg[3] - d / Math.max(r, 1e-6);
				return { x: sg[2][0] + Math.cos(a) * r, y: sg[2][1] + Math.sin(a) * r, nx: Math.cos(a), ny: Math.sin(a) };
			}
			d -= sg[1];
		}
	}
	// 音の高さごとに反応をならす：それぞれの高さの「ふだんの大きさ」を覚えておき、それを基準に動かす。
	// 声のように低い〜中くらいの音ばかりの音でも、高い側まで動くようになる。k＝効き具合（0〜1）
	// ただし、キックの高さ（〜130Hzくらい）はならさない。キックが続くと「ふだんの大きさ」が上がって
	// キックへの反応がだんだん鈍く見えてしまうため。110〜170Hz でなめらかに切り替える
	const levelMix = (x) => {
		const f = 40 * Math.pow(400, x); // 並びの位置（0〜1）→ 周波数（帯域の並びと同じ）
		const t = Math.max(0, Math.min(1, (f - 110) / 60));
		return t * t * (3 - 2 * t);
	};
	function levelBands(st, vals, dt, k) {
		const n = vals.length;
		if (!st.lv || st.lv.length !== n) st.lv = Float32Array.from(vals, (v) => Math.max(0.05, v));
		const a = 1 - Math.exp(-dt / 3); // 3秒くらいかけて慣れる
		let g = 0;
		for (let i = 0; i < n; i++) {
			st.lv[i] += (vals[i] - st.lv[i]) * a;
			g += st.lv[i];
		}
		g = g / n + 1e-4;
		const out = new Float32Array(n);
		for (let i = 0; i < n; i++) {
			// それぞれの高さの「ふだんの大きさ」が 0.45 くらいになるようにそろえる。
			// ただし、ほとんど鳴っていない高さ（雑音など）まで目立たないよう、全体の平均の 12% を下限にする
			const gain = 0.45 / (st.lv[i] + 0.12 * g);
			const lev = Math.min(1.15, vals[i] * gain);
			out[i] = vals[i] + (lev - vals[i]) * k * levelMix(i / Math.max(1, n - 1));
		}
		return out;
	}

	THEMES.frame = {
		label: 'フレーム',
		desc: '四角い枠の周りにバー。立ち絵やカメラ、ゲーム画面の枠に',
		create() {
			return { flash: 0 };
		},
		draw(ctx, w, h, audio, o, st, dt) {
			ctx.clearRect(0, 0, w, h);
			const style = o.style;
			const u = Math.min(w, h) / 1080;
			const bo = boost(audio, o),
				fl = updateFlash(st, audio, o, dt);
			// 枠の比率：選んだ比率の枠を、バーの領域（m）ごと画面に収まる最大サイズで中央に置く
			const ASPECT = { '16:9': 16 / 9, '4:3': 4 / 3, '1:1': 1, '3:4': 3 / 4, '9:16': 9 / 16 };
			const ratio = ASPECT[o.faspect];
			let m = Math.min(w, h) * 0.13;
			let W = w - 2 * m,
				H = h - 2 * m;
			if (ratio) {
				// 縦長の枠を横長の画面に置くときなどは、短い辺が変わるので余白も枠に合わせて決め直す
				for (let it = 0; it < 2; it++) {
					const Wmax = w - 2 * m,
						Hmax = h - 2 * m;
					if (Wmax / Hmax > ratio) {
						H = Hmax;
						W = H * ratio;
					} else {
						W = Wmax;
						H = W / ratio;
					}
					m = Math.min(W + 2 * m, H + 2 * m) * 0.13;
				}
				const Wmax = w - 2 * m,
					Hmax = h - 2 * m;
				if (Wmax / Hmax > ratio) {
					H = Hmax;
					W = H * ratio;
				} else {
					W = Wmax;
					H = W / ratio;
				}
			}
			const x0 = (w - W) / 2,
				y0 = (h - H) / 2;
			const rr = Math.min(W, H) * (style === 'cool' ? 0.015 : style === 'pop' ? 0.08 : 0.06);
			const per = 2 * (W + H);
			const n = Math.max(48, Math.round(o.count * (style === 'cool' ? 2.2 : style === 'pop' ? 1.8 : 2.5)));
			const half = Math.ceil(n / 2);
			// 声のように低い音に偏った音でも、枠の全体が動くように、音の高さごとに反応をならす
			const vals = levelBands(st, audio.sample(half), dt, 1);
			const bounce = style === 'pop' ? popBounce(audio, 0.15 + 0.15 * bo) : 1;
			// 枠の脈：キックだけで「ドン」と太く・明るくなる（強いキックほど大きく）。ベースの鳴り方では動かさない
			// （オービットの中央の円と同じ考え方。ベースはバーが表している）
			const thump = audio.kick * (audio.kickPower == null ? 1 : audio.kickPower);
			const fshape0 = o.fshape || 'square';
			const onEdges = fshape0 === 'square' || fshape0 === 'blocks';
			const straightLen = 2 * (W - 2 * rr) + 2 * (H - 2 * rr);
			const pitch = (onEdges ? straightLen : per) / n;
			const lw = Math.max(style === 'cool' ? 3 : 2, pitch * (style === 'cool' ? 0.5 : style === 'pop' ? 0.55 : 0.5));
			// 線の端の丸み（ポップは白フチも）が内側に張り出すぶんを計算に入れて、枠にめり込まないようにする
			const fshape = o.fshape || 'square';
			const capExt = style === 'pop' ? (POP_LINE * u) / 2 : 0; // ポップは白フチのぶんだけ外へ
			const borderHalf = (style === 'pop' ? (14 + POP_LINE / 2) : style === 'cool' ? 1 : 5) * u;
			const gap = borderHalf + capExt + (style === 'pop' ? 8 : 6) * u;
			const avail = Math.max(4 * u, m - gap - capExt - 4 * u);
			const lenMax = avail * (0.7 + 0.25 * bo) * (style === 'pop' ? 0.8 : 1);

			// 枠（ポップは先に描いてバーを上に重ねる）
			const frameStroke = () => {
				const bw = 2 * u + thump * 4 * u * o.intensity + fl * bo * 4 * u;
				ctx.save();
				if (style === 'neon') {
					ctx.lineWidth = bw;
					const g = ctx.createLinearGradient(0, y0 + H, 0, y0);
					g.addColorStop(0, rgba(lighten(hexToRgb(o.color1), fl * bo * 0.6), 0.6 + 0.4 * thump));
					g.addColorStop(1, rgba(lighten(hexToRgb(o.color2), fl * bo * 0.6), 0.6 + 0.4 * thump));
					ctx.strokeStyle = g;
					ctx.shadowBlur = (12 + 30 * thump + 30 * fl * bo) * o.glow;
					ctx.shadowColor = o.color1;
					roundRect(ctx, x0, y0, W, H, rr);
					ctx.stroke();
				} else if (style === 'pop') {
					const p = rrPath(x0, y0, W, H, rr);
					const lwp = (8 + 6 * thump * o.intensity) * u * bounce;
					ctx.lineJoin = 'round';
					ctx.lineWidth = lwp + (POP.on ? 7 * u : 0);
					if (POP.shadow) {
						ctx.translate(4 * u, 5 * u);
						ctx.strokeStyle = 'rgba(30,15,60,0.35)';
						ctx.stroke(p);
						ctx.translate(-4 * u, -5 * u);
					}
					if (POP.on) {
						ctx.strokeStyle = POP.color;
						ctx.stroke(p);
					}
					ctx.strokeStyle = rgba(lighten(hexToRgb(o.color1), fl * bo * 0.3), 1);
					ctx.lineWidth = lwp;
					ctx.stroke(p);
				} else {
					ctx.lineWidth = Math.max(1, COOL_LW * u * 0.7);
					ctx.strokeStyle = rgba(hexToRgb(fl * bo > 0.3 && o.cfill !== 'grad' ? o.color2 : o.color1), 0.85);
					roundRect(ctx, x0, y0, W, H, rr);
					ctx.stroke();
					// 四隅のL字（枠の内側に置いて、外側のバーと重ならないようにする）。角は枠と同じ丸み
					ctx.lineWidth = Math.max(1, COOL_LW * u * 1.2);
					ctx.strokeStyle = rgba(hexToRgb(o.cfill === 'grad' ? o.color1 : o.color2), 0.95);
					ctx.lineCap = 'butt';
					const L = Math.min(W, H) * 0.06,
						e = 10 * u;
					for (const [sx, sy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
						const x = sx ? x0 + W - e : x0 + e,
							y = sy ? y0 + H - e : y0 + e,
							dx = sx ? -1 : 1,
							dy = sy ? -1 : 1;
						ctx.beginPath();
						ctx.moveTo(x + dx * L, y);
						ctx.arcTo(x, y, x, y + dy * L, rr);
						ctx.lineTo(x, y + dy * L);
						ctx.stroke();
					}
				}
				ctx.restore();
			};
			if (style === 'pop') frameStroke();

			// 各バーの位置・長さ・色を先に求める
			const bars = [];
			const addBar = (p, t, corner) => {
				// t: 下の中央から一周した位置（0〜1）。下の中央が低音、上の中央が高音
				const k = Math.min(half - 1, Math.round((t <= 0.5 ? t * 2 : (1 - t) * 2) * (half - 1)));
				const v = Math.min(1, vals[k] * o.intensity);
				const len = 3 * u + v * lenMax * bounce;
				const c = lighten(pcol(o, k / (half - 1), bars.length), fl * bo * (style === 'pop' ? 0.3 : 0.6));
				bars.push({ p, v, len, c, k, corner, idx: bars.length });
			};
			if (onEdges) {
				// 角には置かず、4本の辺に同じ間隔でまっすぐ並べる（向きは縦か横だけ）
				const sw = W - 2 * rr,
					sh = H - 2 * rr;
				// 左下の角の終わりから一周：下 → 右下の角 → 右 → 右上 → 上 → 左上 → 左 → 左下
				const fan = fshape0 === 'blocks'; // ブロックは角に扇形を並べてつなげる
				const arcLen = fan ? (Math.PI / 2) * rr : 0;
				const loopLen = straightLen + 4 * arcLen;
				const parts = [
					{ len: sw, sx: x0 + rr, sy: y0 + H, dx: 1, dy: 0, nx: 0, ny: 1 },
					{ corner: true, cx: x0 + W - rr, cy: y0 + H - rr, a0: Math.PI / 2 },
					{ len: sh, sx: x0 + W, sy: y0 + H - rr, dx: 0, dy: -1, nx: 1, ny: 0 },
					{ corner: true, cx: x0 + W - rr, cy: y0 + rr, a0: 0 },
					{ len: sw, sx: x0 + W - rr, sy: y0, dx: -1, dy: 0, nx: 0, ny: -1 },
					{ corner: true, cx: x0 + rr, cy: y0 + rr, a0: -Math.PI / 2 },
					{ len: sh, sx: x0, sy: y0 + rr, dx: 0, dy: 1, nx: -1, ny: 0 },
					{ corner: true, cx: x0 + rr, cy: y0 + H - rr, a0: Math.PI },
				];
				const tOf = (along) => ((((along - sw / 2) / loopLen) % 1) + 1) % 1; // 下の辺の中央を0にする
				let walked = 0;
				for (const e of parts) {
					if (e.corner) {
						if (!fan) continue;
						// 扇形：ブロックの内側の幅が辺のブロックと同じになるよう、内側の半径で間隔を決める
						const rIn = rr + gap;
						const cnt = Math.max(1, Math.round(((Math.PI / 2) * rIn) / pitch));
						const astep = Math.PI / 2 / cnt;
						const hw = Math.min(astep * 0.45, lw / 2 / rIn);
						for (let j = 0; j < cnt; j++) {
							const ang = e.a0 - (j + 0.5) * astep;
							const p = { x: e.cx + Math.cos(ang) * rr, y: e.cy + Math.sin(ang) * rr, nx: Math.cos(ang), ny: Math.sin(ang) };
							addBar(p, tOf(walked + ((j + 0.5) / cnt) * arcLen), { cx: e.cx, cy: e.cy, a: ang, hw });
						}
						walked += arcLen;
						continue;
					}
					const cnt = Math.max(1, Math.round(e.len / pitch));
					const step = e.len / cnt;
					for (let j = 0; j < cnt; j++) {
						const d = (j + 0.5) * step; // 辺の両端に半分ずつ余白
						addBar({ x: e.sx + e.dx * d, y: e.sy + e.dy * d, nx: e.nx, ny: e.ny }, tOf(walked + d));
					}
					walked += e.len;
				}
			} else {
				for (let i = 0; i < n; i++) addBar(roundRectPoint(x0, y0, W, H, rr, i / n), i / n);
			}
			const coolRGB = (b) => (b.v > 0.8 && bo > 0.1 ? hexToRgb(o.color2) : altCol(o, b.idx));
			const barColor = (b) => (style === 'cool' ? rgba(coolRGB(b), 0.85) : rgba(b.c, 1));
			const coolK = 1 + 0.5 * bo + 0.5 * fl * bo;
			const coolLW = Math.max(1, COOL_LW * u * coolK);
			const coolGradOn = style === 'cool' && o.cfill === 'grad';
			// グラデーション用：枠側（根元）がメイン、外に行くほどサブ。距離で決めるので、外側のブロックほどサブに近い
			const coolPaint = (b) => {
				const main = hexToRgb(o.color1),
					sub = hexToRgb(o.color2);
				const mk = () => {
					if (b.corner) {
						const cr = b.corner;
						return ctx.createRadialGradient(cr.cx, cr.cy, rr + gap, cr.cx, cr.cy, rr + gap + lenMax);
					}
					return ctx.createLinearGradient(b.p.x + b.p.nx * gap, b.p.y + b.p.ny * gap, b.p.x + b.p.nx * (gap + lenMax), b.p.y + b.p.ny * (gap + lenMax));
				};
				return [coolGrad(mk(), [[0, main], [1, sub]], 0.95), coolGrad(mk(), [[0, main], [1, sub]], 0.08)];
			};
			const coolDraw = (pth, b) => {
				if (coolGradOn) {
					const [st2, fi] = coolPaint(b);
					outlineS(ctx, pth, st2, fi, coolLW);
				} else outline(ctx, pth, coolRGB(b), u, coolK);
			};

			ctx.save();
			if (style === 'neon') ctx.shadowBlur = (8 + 24 * fl * bo) * o.glow;
			if (fshape === 'line') {
				// ライン：バーの先端をなめらかにつないだ光の線で枠を包む
				const outer = bars.map((b) => [b.p.x + b.p.nx * (gap + b.len), b.p.y + b.p.ny * (gap + b.len)]);
				const contour = new Path2D();
				const M = outer.length;
				const mid = (i) => [(outer[i][0] + outer[(i + 1) % M][0]) / 2, (outer[i][1] + outer[(i + 1) % M][1]) / 2];
				let m0 = mid(M - 1);
				contour.moveTo(m0[0], m0[1]);
				for (let i = 0; i < M; i++) {
					const m1 = mid(i);
					contour.quadraticCurveTo(outer[i][0], outer[i][1], m1[0], m1[1]);
				}
				contour.closePath();
				const inner = rrPath(x0 - gap * 0.6, y0 - gap * 0.6, W + gap * 1.2, H + gap * 1.2, rr + gap * 0.6);
				const band = new Path2D();
				band.addPath(contour);
				band.addPath(inner);
				let g = ctx.createLinearGradient(0, h, 0, 0);
				g.addColorStop(0, o.color1);
				g.addColorStop(1, o.color2);
				if (style === 'pop' && o.cfill !== 'grad') g = o.color1;
				if (style === 'pop') {
					ctx.restore();
					ctx.save();
					// 白フチと影はリング全体にかける
					if (POP.shadow) {
						ctx.save();
						ctx.translate(POP_SHADOW[0] * u, POP_SHADOW[1] * u);
						ctx.fillStyle = 'rgba(30,15,60,0.4)';
						ctx.fill(band, 'evenodd');
						ctx.restore();
					}
					if (POP.on) {
						ctx.lineWidth = POP_LINE * u;
						ctx.lineJoin = 'round';
						ctx.strokeStyle = POP.color;
						ctx.stroke(contour);
					}
					ctx.fillStyle = g;
					ctx.fill(band, 'evenodd');
				} else if (style === 'neon') {
					ctx.globalAlpha = 0.22 + 0.15 * bo;
					ctx.fillStyle = g;
					ctx.fill(band, 'evenodd');
					ctx.globalAlpha = 1;
					ctx.strokeStyle = g;
					ctx.shadowColor = o.color1;
					ctx.lineWidth = (2.5 + 1.5 * fl * bo) * u;
					ctx.lineJoin = 'round';
					ctx.stroke(contour);
				} else {
					if (o.cfill === 'grad') {
						ctx.save();
						ctx.fillStyle = rgba(hexToRgb(o.color1), 0.06);
						ctx.fill(band, 'evenodd');
						ctx.lineWidth = coolLW;
						ctx.strokeStyle = rgba(hexToRgb(o.color1), 0.95);
						ctx.stroke(inner);
						ctx.strokeStyle = rgba(hexToRgb(o.color2), 0.95);
						ctx.stroke(contour);
						ctx.restore();
					} else outline(ctx, band, hexToRgb(o.color1), u, coolK, 0.06, 'evenodd');
				}
			} else if (fshape === 'blocks') {
				// ブロック：短いブロックを外側へ積み上げる
				const S = 6;
				const segL = (lenMax * (style === 'pop' ? 1 : 1)) / S;
				const segGap = segL * 0.3;
				ctx.lineCap = 'butt';
				for (const b of bars) {
					const lit = Math.max(1, Math.round((b.len / (lenMax * bounce || 1)) * S));
					for (let j = 0; j < Math.min(S, lit); j++) {
						const d0 = gap + j * segL,
							d1 = d0 + segL - segGap;
						if (b.corner) {
							// 角：角の丸みの中心から広がる扇形のブロック
							const cr = b.corner;
							const pth = new Path2D();
							ringSector(pth, cr.cx, cr.cy, rr + d0, rr + d1, cr.a - cr.hw, cr.a + cr.hw);
							const cc = lighten(pcol(o, b.k / (half - 1), j), (o.cfill !== 'grad' ? 0 : (j / (S - 1)) * 0.35) + fl * bo * 0.4);
							if (style === 'pop') stickerFill(ctx, pth, rgba(cc, 1), u, 0.45);
							else if (style === 'cool') coolDraw(pth, b);
							else {
								ctx.fillStyle = rgba(cc, 1);
								ctx.shadowColor = rgba(cc, 1);
								ctx.fill(pth);
							}
							continue;
						}
						const xA = b.p.x + b.p.nx * d0,
							yA = b.p.y + b.p.ny * d0,
							xB = b.p.x + b.p.nx * d1,
							yB = b.p.y + b.p.ny * d1;
						const c = lighten(pcol(o, b.k / (half - 1), j), (o.cfill !== 'grad' ? 0 : (j / (S - 1)) * 0.35) + fl * bo * 0.4);
						if (style === 'pop' || style === 'cool') {
							const pth = new Path2D();
							const hw = lw / 2,
								tx = -b.p.ny * hw,
								ty = b.p.nx * hw;
							pth.moveTo(xA + tx, yA + ty);
							pth.lineTo(xB + tx, yB + ty);
							pth.lineTo(xB - tx, yB - ty);
							pth.lineTo(xA - tx, yA - ty);
							pth.closePath();
							if (style === 'pop') stickerFill(ctx, pth, rgba(c, 1), u, 0.45);
							else coolDraw(pth, b);
							continue;
						}
						ctx.strokeStyle = rgba(c, 1);
						ctx.shadowColor = rgba(c, 1);
						ctx.lineWidth = lw;
						ctx.beginPath();
						ctx.moveTo(xA, yA);
						ctx.lineTo(xB, yB);
						ctx.stroke();
					}
				}
			} else {
				// 角バー
				const hw = lw / 2;
				const barPath = (b) => {
					const bx = b.p.x + b.p.nx * gap,
						by = b.p.y + b.p.ny * gap;
					const tx = -b.p.ny * hw,
						ty = b.p.nx * hw;
					const pth = new Path2D();
					const ex = bx + b.p.nx * b.len,
						ey = by + b.p.ny * b.len;
					pth.moveTo(bx + tx, by + ty);
					pth.lineTo(ex + tx, ey + ty);
					pth.lineTo(ex - tx, ey - ty);
					pth.lineTo(bx - tx, by - ty);
					pth.closePath();
					return pth;
				};
				for (const b of bars) {
					const pth = barPath(b);
					if (style === 'pop') {
						stickerFill(ctx, pth, rgba(b.c, 1), u, 0.6);
						continue;
					}
					if (style === 'cool') {
						coolDraw(pth, b);
						continue;
					}
					ctx.fillStyle = barColor(b);
					ctx.shadowColor = rgba(b.c, 1);
					ctx.fill(pth);
				}
			}
			ctx.restore();
			if (style !== 'pop') frameStroke();
		},
	};

	// 5. ウェーブ
	THEMES.wave = {
		label: 'ウェーブ',
		desc: '重なった波がゆったり流れる。雑談や作業配信向き',
		create() {
			return { flow: 0, calm: null, hyS: 0.25, drops: [], splashes: [], pulses: [] };
		},
		draw(ctx, w, h, audio, o, st, dt) {
			ctx.clearRect(0, 0, w, h);
			const style = o.style;
			const u = Math.min(w, h) / 1080;
			const hy = hype(audio),
				bo = boost(audio, o);
			st.flow += dt * (0.4 + hy * 0.6);
			const N = 64,
				raw = audio.sample(N);
			const vals = new Float32Array(N);
			for (let i = 0; i < N; i++) {
				let sum = 0,
					wsum = 0;
				for (let k = -3; k <= 3; k++) {
					const j = Math.min(N - 1, Math.max(0, i + k)),
						wt = 4 - Math.abs(k);
					sum += raw[j] * wt;
					wsum += wt;
				}
				vals[i] = sum / wsum;
			}
			const layers = Math.max(1, Math.min(5, Math.round(o.layers || 3)));
			// 層が増えても全体が下に寄りすぎないよう、間隔を詰める（3層のときは今までと同じ）
			const stepY = layers > 1 ? Math.min(0.07, 0.18 / (layers - 1)) : 0;
			const bounce = 1; // ドラムで波全体を揺らさない（ドラムは水滴で表す）
			const neon = true; // どのスタイルも、波は穏やかにしてドラムは水滴で表す
			let src = vals,
				hyv = hy;
			if (neon) {
				// ドラムの一瞬の強弱は波に入れず、ゆっくりした変化だけを使う
				if (!st.calm) st.calm = Float32Array.from(vals);
				const a = 1 - Math.exp(-dt / 0.8);
				for (let i = 0; i < N; i++) st.calm[i] += (vals[i] - st.calm[i]) * a;
				st.hyS += (hy - st.hyS) * (1 - Math.exp(-dt / (hy > st.hyS ? 0.35 : 1.5))); // 盛り上がるときは速く、静まるときはゆっくり
				src = st.calm;
				hyv = st.hyS;
			}
			const makePath = (L) => {
				const amp = h * (0.16 + 0.2 * hyv) * o.intensity * (1 - (0.3 * L) / Math.max(2, layers - 1)) * bounce;
				const baseY = h * (0.62 + L * stepY);
				const pts = [];
				const NN = N;
				for (let i = 0; i <= NN; i++) {
					const fi = (i / NN) * N;
					const k = Math.min(N - 1, Math.floor(fi)),
						t = fi - Math.floor(fi);
					const v = src[k] * (1 - t) + src[Math.min(N - 1, k + 1)] * t;
					const wave = Math.sin(fi * 0.16 + st.flow * (1 + L * 0.35) + L * 1.9) * 0.3 + Math.sin(fi * 0.05 - st.flow * 0.6 + L) * 0.2;
					const x = (i / NN) * w;
					pts.push([x, baseY - (v * 0.8 + wave * 0.45) * amp]);
				}
				const path = new Path2D();
				path.moveTo(pts[0][0], pts[0][1]);
				for (let i = 1; i < pts.length - 1; i++)
					path.quadraticCurveTo(pts[i][0], pts[i][1], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2);
				path.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
				return { path, amp, baseY, pts };
			};

			if (style === 'neon') {
				const layerData = [];
				for (let L = 0; L < layers; L++) layerData.push(makePath(L));
				ctx.save();
				ctx.globalCompositeOperation = 'lighter';
				for (let L = 0; L < layers; L++) {
					const c = pcol(o, L / Math.max(1, layers - 1), L);
					const { path, amp, baseY } = layerData[L];
					const fill = new Path2D(path);
					fill.lineTo(w, h);
					fill.lineTo(0, h);
					fill.closePath();
					const g = ctx.createLinearGradient(0, baseY - amp, 0, baseY + amp * 0.9);
					g.addColorStop(0, rgba(c, 0.2));
					g.addColorStop(1, rgba(c, 0));
					ctx.fillStyle = g;
					ctx.fill(fill);
					ctx.strokeStyle = rgba(c, 0.95);
					ctx.lineWidth = 2.5 * Math.max(1, u);
					ctx.shadowBlur = 18 * o.glow;
					ctx.shadowColor = rgba(c, 1);
					ctx.stroke(path);
				}
				ctx.restore();
				this.react(ctx, w, h, u, audio, o, st, dt, bo, hy, layerData[0].pts, null, layerData.slice(1).map((d) => d.pts), 2 * u);
			} else if (style === 'pop') {
				// 切り絵のように、奥の波から順に重ねる
				// 上にある波（L=0）が奥。下の波ほど手前に重ねる
				let topPts = null,
					topColor = null;
				const frontPts = [];
				for (let L = 0; L < layers; L++) {
					const c = lighten(pcol(o, L / Math.max(1, layers - 1), L), 0.12 * (layers - 1 - L));
					const { path, pts } = makePath(L);
					if (L === 0) {
						topPts = pts;
						topColor = c;
					} else frontPts.push(pts);
					const fill = new Path2D(path);
					fill.lineTo(w, h + 20 * u);
					fill.lineTo(0, h + 20 * u);
					fill.closePath();
					stickerFill(ctx, fill, rgba(c, 1), u, 0.8);
				}
				this.react(ctx, w, h, u, audio, o, st, dt, bo, hy, topPts, topColor, frontPts, POP.on ? (POP_LINE * u * 0.8) / 2 : 0);
			} else {
				// クール：輪郭線の波。少し下にもう1本、細く薄い線を引いた二重線
				ctx.save();
				ctx.fillStyle = rgba(hexToRgb(o.color1), 0.2);
				ctx.fillRect(0, h * 0.88, w, Math.max(1, u));
				let topPts = null,
					topColor = null;
				const frontPts = [];
				for (let L = 0; L < layers; L++) {
					const { path, pts } = makePath(L);
					const lc = o.cfill === 'alt' ? altCol(o, L) : hexToRgb(L === 0 ? o.color1 : o.color2);
					if (L === 0) {
						topPts = pts;
						topColor = lc;
					} else frontPts.push(pts);
					ctx.strokeStyle = rgba(lc, L === 0 ? 0.95 : 0.8);
					ctx.lineWidth = Math.max(1, COOL_WAVE_LW * u * (L === 0 ? 1 + 0.5 * bo : 0.8));
					ctx.stroke(path);
					ctx.save();
					ctx.translate(0, 7 * u);
					ctx.strokeStyle = rgba(lc, 0.3);
					ctx.lineWidth = Math.max(1, u);
					ctx.stroke(path);
					ctx.restore();
				}
				ctx.restore();
				this.react(ctx, w, h, u, audio, o, st, dt, bo, hy, topPts, topColor, frontPts, 1 * u);
			}
		},

		// ドラムへの反応：水滴 か 波動
		react(ctx, w, h, u, audio, o, st, dt, bo, hy, pts, color, frontPts, lift) {
			if (o.wreact === 'pulse') this.pulses(ctx, w, h, u, audio, o, st, dt, bo, hy, pts, color);
			else this.droplets(ctx, w, h, u, audio, o, st, dt, bo, hy, pts, color, frontPts, lift);
		},

		// 波動：キックで、一番上の層と同じ形の波が上へふわっと広がって消える
		pulses(ctx, w, h, u, audio, o, st, dt, bo, hy, pts, color) {
			const LIFE = 1.1;
			const add = (power) => {
				st.pulses.push({ age: 0, power });
				if (st.pulses.length > 8) st.pulses.shift();
			};
			// 波動の大きさもキックの強さに合わせる
			if (audio.onBeat) add((0.6 + 0.4 * hy + 0.6 * bo) * (0.55 + 0.45 * (audio.kickPower == null ? 1 : audio.kickPower)));
			if (audio.sectionChanged && audio.section.name === 'drop') add(1.6 + bo);
			for (const p of st.pulses) p.age += dt;
			st.pulses = st.pulses.filter((p) => p.age < LIFE);
			if (!st.pulses.length) return;

			const style = o.style;
			const c = color || pcol(o, 0, 0);
			// なめらかな線を path に足す（向きはそのまま）
			const curve = (path, arr, first) => {
				if (first) path.moveTo(arr[0][0], arr[0][1]);
				else path.lineTo(arr[0][0], arr[0][1]);
				for (let i = 1; i < arr.length - 1; i++) path.quadraticCurveTo(arr[i][0], arr[i][1], (arr[i][0] + arr[i + 1][0]) / 2, (arr[i][1] + arr[i + 1][1]) / 2);
				path.lineTo(arr[arr.length - 1][0], arr[arr.length - 1][1]);
			};
			let top = Infinity;
			for (const q of pts) top = Math.min(top, q[1]);

			ctx.save();
			if (style === 'neon') ctx.globalCompositeOperation = 'lighter';
			for (const p of st.pulses) {
				const t = p.age / LIFE;
				const e = 1 - Math.pow(1 - t, 3); // 最初は速く、だんだんゆっくり
				const rise = h * 0.28 * p.power * o.intensity * e;
				const fade = Math.pow(1 - t, 1.4);
				// 水面と、水面の形のまま上にずらした線のあいだを、上ほど透明になる帯で塗る（輪郭線は描かない）
				const up = pts.map((q) => [q[0], q[1] - rise]);
				const band = new Path2D();
				curve(band, up, true);
				curve(band, pts.slice().reverse(), false);
				band.closePath();
				const g = ctx.createLinearGradient(0, top, 0, top - rise);
				const a0 = (style === 'neon' ? 0.32 : style === 'pop' ? 0.38 : 0.22) * fade;
				g.addColorStop(0, rgba(c, a0));
				g.addColorStop(0.6, rgba(c, a0 * 0.35));
				g.addColorStop(1, rgba(c, 0));
				ctx.fillStyle = g;
				if (o.quality !== 'low') ctx.filter = `blur(${Math.round((3 + 10 * e) * Math.max(1, u))}px)`;
				ctx.fill(band);
				ctx.filter = 'none';
			}
			ctx.restore();
		},

		// 水滴：キックで水面から跳ね、光の軌跡を引いて落ちる
		droplets(ctx, w, h, u, audio, o, st, dt, bo, hy, pts, color, frontPts = [], lift = 0) {
			const pop = o.style === 'pop';
			st.frontPts = frontPts; // 確認用
			const surf = (x) => {
				const f = (x / w) * (pts.length - 1);
				const k = Math.max(0, Math.min(pts.length - 2, Math.floor(f))),
					t = Math.min(1, Math.max(0, f - k));
				return pts[k][1] * (1 - t) + pts[k + 1][1] * t;
			};
			const g = h * 2.4; // 重力
			const launch = (x, height, vx, main) => {
				const y = surf(x);
				const vy = -Math.sqrt(2 * g * height);
				// tail: ポップでときどき付ける細い軌跡（大きい粒の半分強）
				st.drops.push({ x, y, vx, vy, main, tail: main && Math.random() < 0.55, r: (main ? 3.6 : 2.4) * u * (0.8 + Math.random() * 0.5), trail: [], c: Math.random() });
			};
			const spawn = (count, power) => {
				for (let i = 0; i < count && st.drops.length < 70; i++) {
					const x = w * (0.06 + 0.88 * Math.random());
					const height = h * (0.07 + 0.1 * Math.random()) * power * o.intensity;
					// ポップは横に大きく飛ばして、跳ねた場所と落ちる場所をずらす（弧がよく見える）
					const drift = pop ? (Math.random() < 0.5 ? -1 : 1) * w * (0.1 + 0.08 * Math.random()) : (Math.random() - 0.5) * w * 0.012;
					launch(x, height, drift, true);
					// 両脇に小さなしぶき
					const sv = w * (0.015 + 0.02 * Math.random()) * (pop ? 1.4 : 1);
					launch(x, height * 0.45, drift - sv, false);
					launch(x, height * 0.45, drift + sv, false);
				}
			};
			// キックのたびに必ず跳ねる（サビは数を増やす）。高さはキックの強さに合わせる
			const kp = audio.kickPower == null ? 1 : audio.kickPower;
			if (audio.onBeat) spawn(bo > 0.05 ? 1 + Math.round(3 * bo * kp) : 1, (0.55 + 0.45 * kp) * (1 + 0.9 * bo));
			if (audio.sectionChanged && audio.section.name === 'drop') spawn(6, 1.6 + bo);

			// 動かす
			const TRAIL = o.quality === 'low' ? 6 : pop ? 60 : 14; // ポップは弧がほぼ全部見えるよう長く
			for (const d of st.drops) {
				d.vy += g * dt;
				d.x += d.vx * dt;
				d.y += d.vy * dt;
				d.trail.push([d.x, d.y]);
				if (d.trail.length > TRAIL) d.trail.shift();
				if (d.vy > 0 && d.y >= surf(d.x)) {
					d.dead = true;
					if (!pop) st.splashes.push({ x: d.x, y: surf(d.x), age: 0, big: d.main, c: d.c }); // ポップは着水の輪なし
				}
				if (d.x < -20 || d.x > w + 20) d.dead = true;
			}
			st.drops = st.drops.filter((d) => !d.dead);
			const SPLASH = pop ? 0.45 : 0.6;
			for (const sp of st.splashes) sp.age += dt;
			st.splashes = st.splashes.filter((sp) => sp.age < SPLASH);

			// 描く。色は一番上の層にそろえる
			const top = color || hexToRgb(o.color1);
			st.topRGB = top; // 確認用
			// 2層目より手前の波に覆われた範囲には描かない（波が交差して、手前の層が高くなっている場所で水滴が隠れるように）
			ctx.save();
			for (const fp of frontPts) {
				const clip = new Path2D();
				clip.moveTo(-20, -h);
				clip.lineTo(w + 20, -h);
				clip.lineTo(w + 20, fp[fp.length - 1][1] - lift);
				for (let i = fp.length - 1; i >= 0; i--) clip.lineTo(fp[i][0], fp[i][1] - lift);
				clip.lineTo(-20, fp[0][1] - lift);
				clip.closePath();
				ctx.clip(clip);
			}
			this.drawDrops(ctx, u, o, st, top, pop);
			ctx.restore();
		},

		drawDrops(ctx, u, o, st, top, pop) {
			const SPLASH = pop ? 0.45 : 0.6;
			if (o.style === 'cool') {
				// クール：中が空洞の円が跳ね、落ちたところに細い輪が広がる
				ctx.save();
				ctx.strokeStyle = rgba(top, 0.95);
				for (const d of st.drops) {
					ctx.lineWidth = Math.max(1, COOL_WAVE_LW * u * (d.main ? 1 : 0.8));
					ctx.beginPath();
					ctx.arc(d.x, d.y, d.r * (d.main ? 2.2 : 1.8), 0, Math.PI * 2);
					ctx.stroke();
				}
				for (const sp of st.splashes) {
					const t = sp.age / SPLASH;
					const e = 1 - Math.pow(1 - t, 3);
					ctx.strokeStyle = rgba(top, (1 - t) * 0.8);
					ctx.lineWidth = Math.max(1, u);
					ctx.beginPath();
					ctx.arc(sp.x, sp.y, (sp.big ? 5 + 30 * e : 3 + 14 * e) * u, 0, Math.PI * 2);
					ctx.stroke();
				}
				ctx.restore();
				return;
			}
			if (pop) {
				// ポップ：ステッカーの丸い粒が跳ねる。ときどき細い軌跡がついてくる（太さで消える）
				// 弧：粒との間にすき間をあけ、太さはほぼそろえて端は丸く（オタマジャクシに見えないように）
				const DROP_R = 2.8; // 粒の大きさ（d.r に対する倍率）
				ctx.save();
				ctx.lineCap = 'round';
				ctx.lineJoin = 'round';
				ctx.strokeStyle = rgba(top, 1);
				for (const d of st.drops) {
					if (!d.tail) continue;
					const tr = d.trail;
					const n = tr.length;
					if (n < 3) continue;
					// 粒から弧の端までのすき間：粒の半径の1.9倍
					const gapD = d.r * DROP_R * 1.9 + 5 * u; // 線の端の丸みのぶんも足す
					// 粒の側からさかのぼって、すき間より先の点だけを使う
					let acc = 0,
						end = n - 1;
					while (end > 0 && acc < gapD) {
						acc += Math.hypot(tr[end][0] - tr[end - 1][0], tr[end][1] - tr[end - 1][1]);
						end--;
					}
					if (end < 2) continue;
					for (let k = 1; k <= end; k++) {
						const f = k / end; // すき間側ほど1
						ctx.lineWidth = (7 + 3 * f) * u;
						ctx.beginPath();
						ctx.moveTo(tr[k - 1][0], tr[k - 1][1]);
						ctx.lineTo(tr[k][0], tr[k][1]);
						ctx.stroke();
					}
				}
				ctx.restore();
				// 粒：縁とべた塗りだけ（影はつけない）
				for (const d of st.drops) {
					const pth = new Path2D();
					pth.arc(d.x, d.y, d.r * DROP_R, 0, Math.PI * 2);
					ctx.save();
					if (POP.on) {
						ctx.lineWidth = POP_LINE * u * (d.main ? 0.5 : 0.35);
						ctx.strokeStyle = POP.color;
						ctx.stroke(pth);
					}
					ctx.fillStyle = rgba(top, 1);
					ctx.fill(pth);
					ctx.restore();
				}
				return;
			}
			ctx.save();
			ctx.globalCompositeOperation = 'lighter';
			ctx.lineCap = 'round';
			ctx.shadowBlur = 12 * o.glow;
			for (const d of st.drops) {
				const c = top;
				ctx.shadowColor = rgba(c, 1);
				const n = d.trail.length;
				for (let k = 1; k < n; k++) {
					const f = k / n;
					ctx.strokeStyle = rgba(c, f * f * 0.85);
					ctx.lineWidth = d.r * 1.3 * f;
					ctx.beginPath();
					ctx.moveTo(d.trail[k - 1][0], d.trail[k - 1][1]);
					ctx.lineTo(d.trail[k][0], d.trail[k][1]);
					ctx.stroke();
				}
				ctx.fillStyle = rgba(lighten(c, 0.45), 1); // 芯だけ少し明るく
				ctx.beginPath();
				ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
				ctx.fill();
			}
			for (const sp of st.splashes) {
				const t = sp.age / SPLASH;
				const e = 1 - Math.pow(1 - t, 3); // 最初は速く、だんだんゆっくり広がる
				const r = (sp.big ? 4 + 34 * e : 3 + 16 * e) * u;
				ctx.strokeStyle = rgba(top, (1 - t) * 0.9);
				ctx.lineWidth = Math.max(1, (sp.big ? 2.2 : 1.5) * u * (1 - t * 0.6));
				ctx.beginPath();
				ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2);
				ctx.stroke();
			}
			ctx.restore();
		},
	};

	/* ---------- 設定 ---------- */

	// 設定項目の一覧は schema.js（唯一の定義）。engine.js より先に読み込むこと
	const SCHEMA = global.AV_SCHEMA || [];
	if (!SCHEMA.length) console.error('[Sound Visualizer] schema.js が読み込まれていません');
	const SCHEMA_BY_KEY = Object.fromEntries(SCHEMA.map((k) => [k.key, k]));
	const enumValues = (k) => String(k.values || '').split('|');
	// 描画に使う設定の初期値（page: false の項目は含めない）
	const DEFAULTS = Object.fromEntries(SCHEMA.filter((k) => k.page !== false).map((k) => [k.key, k.default]));
	// 設定画面などで使う、全項目の初期値
	const ALL_DEFAULTS = Object.fromEntries(SCHEMA.map((k) => [k.key, k.default]));
	const LEGACY = { neon: 'bars', aurora: 'wave', spark: 'bars' };

	// 古い設定や不正な値を直す
	// スタイルで選べる形（スタイルに themes の指定があればそれだけ。なければ、スタイルを限らない形すべて）
	function allowedThemes(style) {
		const st = STYLES[style];
		if (st && st.themes) return st.themes.filter((k) => THEMES[k]);
		return Object.keys(THEMES).filter((k) => !THEMES[k].styles);
	}

	// 古い設定や不正な値を直す（型・範囲・選べる値は schema.js の一覧で確かめる）
	function normalize(o) {
		if (LEGACY[o.theme]) o.theme = LEGACY[o.theme];
		if (o.cfill === undefined && o.pfill) o.cfill = o.pfill; // 以前の「ポップの塗り方」を引き継ぐ
		for (const k of SCHEMA) {
			if (k.page === false) continue;
			const v = o[k.key];
			if (k.type === 'enum') {
				if (!enumValues(k).includes(v)) o[k.key] = k.default;
			} else if (k.type === 'number' || k.type === 'int') {
				let x = Number(v);
				if (v === '' || v === null || !isFinite(x)) x = k.default;
				x = Math.max(k.min, Math.min(k.max, x));
				o[k.key] = k.type === 'int' ? Math.round(x) : x;
			} else if (k.type === 'bool') {
				o[k.key] = typeof v === 'boolean' ? v : v === undefined ? k.default : !!v;
			} else if (k.type === 'color') {
				if (!/^#[0-9a-f]{6}$/i.test(String(v || ''))) o[k.key] = k.default;
			} else if (typeof v !== 'string') {
				o[k.key] = k.default;
			}
		}
		if (!STYLES[o.style]) o.style = DEFAULTS.style;
		if (!THEMES[o.theme]) o.theme = DEFAULTS.theme;
		const allowed = allowedThemes(o.style);
		if (!allowed.includes(o.theme)) o.theme = allowed[0] || DEFAULTS.theme;
		return o;
	}

	function parseParams(search) {
		const p = new URLSearchParams(search);
		const o = Object.assign({}, DEFAULTS);
		for (const k of Object.keys(DEFAULTS)) {
			if (!p.has(k)) continue;
			const v = p.get(k);
			if (typeof DEFAULTS[k] === 'number') o[k] = parseFloat(v);
			else if (typeof DEFAULTS[k] === 'boolean') o[k] = v === '1' || v === 'true';
			else o[k] = k.startsWith('color') ? '#' + v.replace('#', '') : v;
		}
		return normalize(o);
	}

	/* ---------- 1枚のキャンバスを動かす ---------- */

	class Renderer {
		constructor(canvas, audio, opts) {
			this.canvas = canvas;
			this.ctx = canvas.getContext('2d');
			this.audio = audio;
			this.opts = opts;
			this.states = {};
		}
		resize() {
			const dpr = window.devicePixelRatio || 1;
			const r = this.canvas.getBoundingClientRect();
			const W = Math.max(1, Math.round(r.width * dpr)),
				H = Math.max(1, Math.round(r.height * dpr));
			if (this.canvas.width !== W || this.canvas.height !== H) {
				this.canvas.width = W;
				this.canvas.height = H;
			}
		}
		frame(dt) {
			this.resize();
			// 隠れている・小さすぎるキャンバスは描かない（半径がマイナスになって描画が止まるのを防ぐ）
			if (this.canvas.width < 8 || this.canvas.height < 8) return;
			normalize(this.opts);
			POP.on = this.opts.pline !== false;
			POP.color = this.opts.pcolor || '#ffffff';
			POP.shadow = !!this.opts.pshadow;
			const th = THEMES[this.opts.theme];
			// 点滅をおさえる：キックの余韻を0として渡す（弾む・脈打つ動きが止まる。水滴や波紋は出る）
			let audio = this.audio;
			if (this.opts.calm) {
				if (!this.calmAudio || this.calmBase !== audio) {
					this.calmBase = audio;
					this.calmAudio = Object.create(audio, { kick: { get: () => 0 } });
				}
				audio = this.calmAudio;
			}
			if (!this.states[this.opts.theme]) this.states[this.opts.theme] = th.create();
			// 塗り分けなし：サブの色もメインにして描く（グラデーションも差し色も、すべてメイン1色になる）
			const drawOpts = this.opts.cfill === 'solid' ? Object.assign({}, this.opts, { color2: this.opts.color1 }) : this.opts;
			this.ctx.save();
			th.draw(this.ctx, this.canvas.width, this.canvas.height, audio, drawOpts, this.states[this.opts.theme], dt);
			this.ctx.restore();
		}
	}

	// lib：追加のスタイル・形（開発用の試作など）が使う共通の道具
	const lib = { rgba, hexToRgb, lighten, boost, hype, updateFlash };
	global.AV = { SimAudio, THEMES, STYLES, DEFAULTS, ALL_DEFAULTS, SCHEMA, SCHEMA_BY_KEY, Renderer, parseParams, normalize, allowedThemes, SECTIONS, barShape, lib };
})(window);
