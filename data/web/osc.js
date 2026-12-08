/*
 * 開発用の試作：オシロスタイル（音の振動そのものを線にする）
 *
 * 本番の描画エンジン（engine.js）はそのまま使い、このファイルでスタイルと形を足す（hanabi.js・awa.js と同じ作り）。
 * engine.js の次（make-demo の ADDONS）でも realaudio.js の次でもよい。設定項目と設定画面のつまみも、無ければこのファイルが足す。
 *
 * 振動のデータ（プラグインから送る予定のもの。いまは dev.html がブラウザの中で同じ形を作っている）
 *   w  : 直近の振動 1024個。左右を混ぜて、2つずつ平均して間引いたもの（48kHzなら約24kHz、約43ミリ秒ぶん）
 *        16ビット整数（リトルエンディアン）を base64 にした文字列（1回あたり約2.7KB）
 *   wr : 間引いた後の1秒あたりの個数（例 24000）
 *   いままでのデータ（b・k・l・t）と同じ1回の送信に入れる。
 * 振動のデータが無いとき（デモの音・古いプラグイン）は、帯域とキックから振動らしい線を作って描く。
 *
 * 弱い揺れへの反応（osens）：バーで、どのくらい弱い揺れまで描くかを決める（右ほど弱い揺れにも反応。左にすると弱い揺れは平らな線になる）
 *
 * 形：
 *   oscLine  ライン      … 横一列。上向きに0を横切る所から描いて形を止める＋残像2コマ
 *   oscRing  円形        … 円周に巻きつける。キックでふくらむ
 *   oscXY    リサージュ  … 今の振動と約2ミリ秒前の振動を、横と縦にとって描く
 *   oscLed   ドット      … 横96×縦36の点。線が通る点だけ光り、光は少しずつ消える
 *   oscRidge 山並み … 少し前の振動を奥へ重ねる。手前が奥を隠す
 *   oscTri   3本 … 低音・中音・高音に分けて、色違いの3本
 */
(function (AV) {
	'use strict';
	const TAU = Math.PI * 2;
	const STYLES = AV.STYLES,
		THEMES = AV.THEMES;
	const N = 1024; // 受け取る振動の個数
	const BASE_RATE = 22050; // 長さの目安を決めたときの1秒あたりの個数

	STYLES.osc = {
		swatch:
			"background:#0b1020 url('data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 100 18%27 preserveAspectRatio=%27none%27%3E%3Cpath d=%27M0 9 Q6 1 12 9 T24 9 T36 9 Q40 3 44 9 T52 9 Q58 16 64 9 T76 9 T88 9 T100 9%27 fill=%27none%27 stroke=%27%2300e5ff%27 stroke-width=%271.6%27/%3E%3C/svg%3E') center/100% 100% no-repeat;box-shadow:0 0 8px rgba(0,229,255,.35)", // 設定画面の見本：暗い画面に振動の線
		label: 'オシロ',
		sub: '音の振動をそのまま線に',
		themes: ['oscLine', 'oscRing', 'oscXY', 'oscLed', 'oscRidge', 'oscTri'],
		palettes: [
			{ name: 'シアン', c1: '#00e5ff', c2: '#ff3dcb' },
			{ name: '計測器', c1: '#39ff88', c2: '#d4ff4d' },
			{ name: 'アンバー', c1: '#ffb000', c2: '#ff5a1f' },
			{ name: 'ブラウン管', c1: '#a6ffe6', c2: '#4d9dff' },
			{ name: '夕焼け', c1: '#ffd36b', c2: '#ff4f8b' },
			{ name: '白', c1: '#ffffff', c2: '#9ab4ff' },
		],
	};

	/* ---------- 振動のデータ ---------- */
	const WAVE = {
		real: { key: null, arr: new Float32Array(N), rate: BASE_RATE },
		fake: { audio: null, t: NaN, arr: new Float32Array(N), rate: BASE_RATE },
		get(audio, o) {
			return this.gate(this.raw(audio), o);
		},
		/* 弱い揺れへの反応（osens 0〜1）：1（いちばん右）なら何もしない。左にするほど、決めた強さより小さい揺れは0にし、
		 * 大きい揺れはその分を引いて残す。強さは音そのものの大きさで比べる（大きさの自動調整より前） */
		gated: { arr: new Float32Array(N), rate: BASE_RATE },
		gate(src, o) {
			const x = o && o.osens != null ? 1 - o.osens : 0; // 無視する強さ（0＝すべての揺れ）
			if (x <= 0) return src;
			const thr = 0.25 * x * x, // 右寄り（弱い揺れの側）ほど細かく効くように（いちばん左で音の最大の25%）
				g = this.gated,
				a = src.arr;
			for (let i = 0; i < N; i++) {
				const v = a[i],
					m = Math.abs(v) - thr;
				g.arr[i] = m > 0 ? (v > 0 ? m : -m) : 0;
			}
			g.rate = src.rate;
			return g;
		},
		raw(audio) {
			const s = audio.wave;
			if (typeof s === 'string' && s.length) {
				const c = this.real;
				if (c.key !== s) {
					c.key = s;
					c.rate = audio.waveRate > 1000 ? audio.waveRate : BASE_RATE;
					let bin;
					try {
						bin = atob(s);
					} catch (e) {
						bin = '';
					}
					const n = Math.min(N, bin.length >> 1),
						o = N - n;
					c.arr.fill(0, 0, o);
					for (let i = 0; i < n; i++) {
						let v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8);
						if (v > 32767) v -= 65536;
						c.arr[o + i] = v / 32768;
					}
				}
				return c;
			}
			return this.make(audio);
		},
		// 振動のデータが無いとき：低音・中音・高音とキックから、それらしい振動を作る（デモの音用）
		make(audio) {
			const f = this.fake,
				t1 = audio.t || 0;
			if (f.audio === audio && f.t === t1) return f;
			f.audio = audio;
			f.t = t1;
			const R = BASE_RATE,
				a = f.arr;
			const bass = Math.min(1.2, audio.bass || 0),
				mid = Math.min(1.2, audio.mid || 0),
				high = Math.min(1.2, audio.high || 0),
				k = Math.min(1, audio.kick || 0);
			const root = [55, 43.65, 49, 65.41][Math.floor(t1 / 7.6) % 4];
			for (let i = 0; i < N; i++) {
				const x = t1 - (N - 1 - i) / R;
				a[i] =
					bass * 0.42 * Math.sin(TAU * root * x) +
					k * 0.5 * Math.sin(TAU * (45 + 35 * k) * x) +
					mid * 0.2 * (Math.sin(TAU * root * 4 * x) + 0.6 * Math.sin(TAU * root * 6 * x + 1.3) + 0.4 * Math.sin(TAU * root * 10 * x + 0.4)) +
					high * 0.05 * (Math.random() * 2 - 1);
			}
			return f;
		},
	};
	// プラグイン（と dev.html）から届いたデータの中の振動を預かる。
	// make-demo の ADDONS で読み込むと realaudio.js より先に読まれるので、まだ無ければページを読み終えてからつなぐ
	function hookRealAudio() {
		if (!AV.RealAudio || AV.RealAudio.prototype.oscHooked) return !!AV.RealAudio;
		const push0 = AV.RealAudio.prototype.push;
		AV.RealAudio.prototype.push = function (d) {
			if (d && typeof d.w !== 'string' && Array.isArray(d.b)) {
				const tw = tapWave();
				if (tw) Object.assign(d, tw);
			}
			if (d && typeof d.w === 'string') {
				this.wave = d.w;
				this.waveRate = Number(d.wr) || BASE_RATE;
			}
			return push0.call(this, d);
		};
		AV.RealAudio.prototype.oscHooked = true;
		return true;
	}
	if (!hookRealAudio()) setTimeout(hookRealAudio, 0);

	/* ページ側（dev.html の音の解析）が振動のデータ w を付けていないときのため：
	 * ブラウザの解析部品（AnalyserNode）が振動を読み出したら、その中身をここで預かり、届いたデータに同じ形で付け足す。
	 * これで panel.html から dev.html を作り直しても、ファイル・マイク・PCの音で本物の振動が出る */
	const TAP = { data: null, rate: 0, at: 0 };
	if (typeof AnalyserNode !== 'undefined' && !AnalyserNode.prototype.oscTapped) {
		const get0 = AnalyserNode.prototype.getFloatTimeDomainData;
		AnalyserNode.prototype.getFloatTimeDomainData = function (arr) {
			get0.call(this, arr);
			TAP.data = arr;
			TAP.rate = this.context.sampleRate;
			TAP.at = performance.now();
		};
		AnalyserNode.prototype.oscTapped = true;
	}
	function tapWave() {
		const t = TAP.data;
		if (!t || performance.now() - TAP.at > 200) return null;
		const wn = Math.min(N, t.length >> 1),
			wi = new Int16Array(wn);
		const o = t.length - 2 * wn;
		for (let i = 0; i < wn; i++) wi[i] = Math.max(-32768, Math.min(32767, Math.round((t[o + 2 * i] + t[o + 2 * i + 1]) * 16384)));
		const wb = new Uint8Array(wi.buffer);
		let s = '';
		for (let i = 0; i < wb.length; i++) s += String.fromCharCode(wb[i]);
		return { w: btoa(s), wr: TAP.rate / 2 };
	}

	/* ---------- オシロの設定項目（このファイルだけで足す） ----------
	 * dev.html は panel.html から作り直されることがあり、schema.js も本番のものに置き換わることがあるので、
	 * 設定の定義と設定画面のつまみは、無ければここで足す（あれば何もしない）。本番に入れるときは schema.js と panel.html へ移す */
	const OSC_SCHEMA = [
		{ key: 'odetail', type: 'int', min: 1, max: 5, default: 3, note: '波形の細かさ（オシロ。1＝大きく伸ばして粗く、5＝長い時間を細かく）' },
		{ key: 'osens', type: 'number', min: 0, max: 1, default: 1, note: '弱い揺れへの反応（オシロ。1＝すべての揺れ、左にするほど弱い揺れを無視して強い揺れだけ）' },
		{ key: 'orate', type: 'int', min: 4, max: 60, default: 30, note: '線が増える速さ（オシロの山並み。1秒に増える線の数）' },
		{ key: 'ogrid', type: 'bool', default: true, note: '目盛りを表示（オシロのクール。方眼・刻み・数字）' },
	];
	for (const k of OSC_SCHEMA) {
		if (!AV.SCHEMA || AV.SCHEMA_BY_KEY[k.key]) continue;
		AV.SCHEMA.push(k);
		AV.SCHEMA_BY_KEY[k.key] = k;
		AV.DEFAULTS[k.key] = k.default;
		if (AV.ALL_DEFAULTS) AV.ALL_DEFAULTS[k.key] = k.default;
	}
	const OSC_ALL = 'oscLine oscRing oscXY oscLed oscRidge oscTri';
	const OSC_UI = [
		['odetail', `<div class="row" data-for="${OSC_ALL}"><label for="odetail">波形の細かさ</label><input type="range" id="odetail" min="1" max="5" step="1"><output id="odetailV"></output></div>`],
		['osens', `<div class="row" data-for="${OSC_ALL}"><label for="osens">弱い揺れへの反応</label><input type="range" id="osens" min="0" max="1" step="0.05"><output id="osensV"></output></div>`],
		['orate', '<div class="row" data-for="oscRidge"><label for="orate">線が増える速さ</label><input type="range" id="orate" min="4" max="60" step="1"><output id="orateV"></output></div>'],
		['ogrid', `<div class="toggle" data-for="${OSC_ALL}" data-only-style="oscCool"><span>目盛りを表示</span><label class="switch"><input type="checkbox" id="ogrid"><span></span></label></div>`],
	];
	if (typeof document !== 'undefined' && document.getElementById('shapeTitle')) {
		let at = document.getElementById('shapeTitle');
		for (const [id, html] of OSC_UI) {
			const el = document.getElementById(id);
			if (el) {
				at = el.closest('.row') || at;
				continue;
			}
			at.insertAdjacentHTML('afterend', html);
			at = at.nextElementSibling;
		}
		if (!document.querySelector('p.hint[data-for="' + OSC_ALL + '"]'))
			at.insertAdjacentHTML(
				'afterend',
				`<p class="hint" data-for="${OSC_ALL}">波形の細かさは、右にするほど長い時間ぶんを細かく、左にするほど波を大きく伸ばして粗く描きます。弱い揺れへの反応は、右にするほど弱い揺れにも反応し（いちばん右ですべての揺れ）、左にするほど強い揺れだけを描きます。線が増える速さは1秒あたりの本数です。</p>`,
			);
	}

	/* ---------- 共通の部品 ---------- */
	const len = (W, n) => Math.min(N - 8, Math.round((n * W.rate) / BASE_RATE)); // 時間の長さ → 個数
	// 波形の細かさ（1〜5）：描く時間の長さの倍率。3が基準。形を止める所を探す余白（約9ミリ秒）は残す
	const DETAIL = [0.35, 0.6, 1, 1.3, 1.6];
	const span = (W, n, o) => Math.max(32, Math.min(N - len(W, 200), Math.round(len(W, n) * DETAIL[(o.odetail || 3) - 1])));
	const kickOf = (audio) => Math.min(1, audio.kick || 0);
	// 音量に合わせて見やすい大きさに（大きくなるときは速く、小さくなるときはゆっくり）
	function agc(st, key, a, i0, n, target, floor = 0.03) {
		let p = 0;
		for (let i = Math.max(0, i0); i < Math.min(N, i0 + n); i++) p = Math.max(p, Math.abs(a[i]));
		const want = target / Math.max(p, floor);
		if (!st[key]) st[key] = want;
		st[key] += (want - st[key]) * (want < st[key] ? 0.5 : 0.06);
		return st[key];
	}
	// 形を止めて見せる：from〜to の中で、上向きに0を横切る所（いちばん急な所）を探す
	function trigger(a, from, to) {
		// 探す範囲が配列の外（マイナス）にはみ出すときも、配列の中から選ぶ（2026-12-06 点検#22）。
		// 波形の細かさ4・5では範囲の始まりがマイナスになり、0を横切る所が見つからないと配列の外を読んで線が消えていた（ポップのラインで目立った）
		let best = Math.max(4, from),
			bs = -1;
		for (let i = Math.max(4, from); i < to; i++) {
			const p = a[i - 4] + a[i - 3],
				q = a[i - 1] + a[i];
			if (p < 0 && q >= 0 && q - p > bs) {
				bs = q - p;
				best = i;
			}
		}
		return best;
	}
	function grad(ctx, o, x0, y0, x1, y1) {
		const g = ctx.createLinearGradient(x0, y0, x1, y1);
		g.addColorStop(0, o.color1);
		g.addColorStop(1, o.color2);
		return g;
	}
	// ---- 色の塗り分け「交互」（設定 cfill が 'alt'）：2色を混ぜずに、形の意味に合わせてくっきり分ける ----
	const isAlt = (o) => o.cfill === 'alt';
	// 真ん中の線より上＝メイン、下＝サブ（ライン）
	function altY(ctx, o, cy) {
		const g = ctx.createLinearGradient(0, cy - 1, 0, cy + 1);
		g.addColorStop(0, o.color1);
		g.addColorStop(0.5, o.color1);
		g.addColorStop(0.5, o.color2);
		g.addColorStop(1, o.color2);
		return g;
	}
	// 基準の円より外＝メイン、内＝サブ（円形）
	function altR(ctx, o, cx, cy, R0) {
		const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R0 * 2);
		g.addColorStop(0, o.color2);
		g.addColorStop(0.5, o.color2);
		g.addColorStop(0.5, o.color1);
		g.addColorStop(1, o.color1);
		return g;
	}
	// 真ん中から見た向きで12に分けて、メイン・サブを交互に（リサージュ）
	function altA(ctx, o, cx, cy, rot = 0) {
		const g = ctx.createConicGradient(rot, cx, cy),
			K = 12;
		for (let i = 0; i < K; i++) {
			const c = i % 2 ? o.color2 : o.color1;
			g.addColorStop(i / K, c);
			g.addColorStop((i + 1) / K, c);
		}
		return g;
	}
	// 点の列ごとに、メイン・サブを交互に（ドット）。left＝いちばん左の列の左端
	function altX(ctx, o, left, pitch, CO) {
		const g = ctx.createLinearGradient(left, 0, left + pitch * CO, 0);
		for (let c = 0; c < CO; c++) {
			const k = c % 2 ? o.color2 : o.color1;
			g.addColorStop(c / CO, k);
			g.addColorStop((c + 1) / CO, k);
		}
		return g;
	}
	// 山並みの線ごとに交互。線が奥へ流れても色が入れ替わらないように、出てきた順番の番号で決める
	const altN = (o, n) => (n & 1 ? o.color2 : o.color1);

	// 線を引く（下にうっすら太い線を敷いて、GPUの光が無いときも少し光って見えるように）
	function stroke(ctx, p, style, w, a, glow) {
		if (p.length < 4) return;
		ctx.beginPath();
		ctx.moveTo(p[0], p[1]);
		for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
		ctx.strokeStyle = style;
		if (glow) {
			ctx.globalAlpha = a * 0.12;
			ctx.lineWidth = w * 4;
			ctx.stroke();
		}
		ctx.globalAlpha = a;
		ctx.lineWidth = w;
		ctx.stroke();
		ctx.globalAlpha = 1;
	}
	function begin(ctx, w, h) {
		ctx.clearRect(0, 0, w, h);
		ctx.lineJoin = 'round';
		ctx.lineCap = 'round';
		return Math.max(0.35, Math.min(w, h) / 1080);
	}

	/* ---------- ① ライン ---------- */
	THEMES.oscLine = {
		label: 'ライン',
		desc: '音の波を1本の線で描きます。直前の形がうっすら残ります',
		styles: ['osc'],
		create() {
			return { hist: [] };
		},
		draw(ctx, w, h, audio, o, st, dt) {
			const u = begin(ctx, w, h),
				W = WAVE.get(audio, o),
				a = W.arr,
				k = kickOf(audio);
			const n = span(W, 512, o),
				s0 = trigger(a, N - n - len(W, 480), N - n);
			const g = agc(st, 'g', a, s0, n, 0.8);
			const amp = h * 0.21 * (0.6 + 0.4 * o.intensity) * (1 + 0.25 * k);
			const M = Math.min(n, Math.ceil(w / 2)),
				p = [];
			for (let j = 0; j <= M; j++) {
				const v = Math.tanh(a[s0 + Math.floor((j / M) * (n - 1))] * g * 1.1);
				p.push((j / M) * w, h * 0.5 - v * amp);
			}
			st.hist.unshift(p);
			st.hist.length = Math.min(st.hist.length, 3);
			const gr = isAlt(o) ? altY(ctx, o, h * 0.5) : grad(ctx, o, 0, 0, w, 0);
			for (let i = st.hist.length - 1; i >= 0; i--) stroke(ctx, st.hist[i], gr, i ? 1.6 * u : (2.6 + 2 * k) * u, i ? 0.13 * (1 - i / 3) : 1, !i);
		},
	};

	/* ---------- ② 円形 ---------- */
	THEMES.oscRing = {
		label: '円形',
		desc: '音の波を円にして描きます。キックで輪がふくらみます',
		styles: ['osc'],
		create() {
			return { hist: [], rot: 0 };
		},
		draw(ctx, w, h, audio, o, st, dt) {
			const u = begin(ctx, w, h),
				W = WAVE.get(audio, o),
				a = W.arr,
				k = kickOf(audio);
			const n = span(W, 768, o),
				X = len(W, 48),
				s0 = trigger(a, N - n - len(W, 240), N - n);
			const g = agc(st, 'g', a, s0, n, 0.8);
			const m = Math.min(w, h),
				cx = w / 2,
				cy = h / 2,
				R0 = m * 0.27 * (1 + 0.07 * k),
				amp = m * 0.12 * (0.6 + 0.4 * o.intensity) * (1 + 0.3 * k);
			st.rot += (dt || 1 / 60) * 0.18;
			const p = [],
				M = 480;
			for (let j = 0; j <= M; j++) {
				const t = j / M,
					i = s0 + Math.floor(t * (n - X));
				let v = a[i];
				const f = (n - X) * (1 - t);
				if (f < X) {
					const q = f / X; // 継ぎ目をなめらかに閉じる
					v = v * q + a[Math.max(0, s0 - Math.floor(f))] * (1 - q);
				}
				v = Math.tanh(v * g * 1.1);
				const ang = st.rot + t * TAU,
					r = R0 + v * amp;
				p.push(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r);
			}
			st.hist.unshift(p);
			st.hist.length = Math.min(st.hist.length, 4);
			let gr = ctx.createConicGradient(st.rot, cx, cy);
			gr.addColorStop(0, o.color1);
			gr.addColorStop(0.5, o.color2);
			gr.addColorStop(1, o.color1);
			if (isAlt(o)) gr = altR(ctx, o, cx, cy, R0);
			ctx.globalAlpha = 0.25;
			ctx.strokeStyle = gr;
			ctx.lineWidth = 1.5 * u;
			ctx.beginPath();
			ctx.arc(cx, cy, R0 * 0.82, 0, TAU);
			ctx.stroke();
			ctx.globalAlpha = 1;
			for (let i = st.hist.length - 1; i >= 0; i--) stroke(ctx, st.hist[i], gr, i ? 2 * u : (3 + 2.5 * k) * u, i ? 0.25 * (1 - i / 4) : 1, !i);
		},
	};

	/* ---------- ③ リサージュ ---------- */
	THEMES.oscXY = {
		label: 'リサージュ',
		desc: '音の波から図形を描きます。曲や音色で形が大きく変わります',
		styles: ['osc'],
		create() {
			return { hist: [], gu: 0, gv: 0 };
		},
		draw(ctx, w, h, audio, o, st, dt) {
			const u = begin(ctx, w, h),
				W = WAVE.get(audio, o),
				a = W.arr,
				ra = WAVE.raw(audio).arr, // 大きさの基準は、弱い揺れを消す前の振動で決める（消した後で決めると、残った揺れが極端に引き伸ばされる）
				k = kickOf(audio);
			const n = span(W, 512, o),
				D = len(W, 45),
				S = len(W, 6) || 1;
			const sm = (i, b = a) => {
				let z = 0;
				for (let q = 0; q < S; q++) z += b[i - q];
				return z / S;
			};
			const i0 = N - n;
			let su = 0,
				sv = 0;
			const xs = [],
				ys = [];
			for (let i = i0; i < N; i++) {
				const p = sm(i),
					q = sm(i - D);
				xs.push(p - q);
				ys.push(p + q);
				const rp = sm(i, ra),
					rq = sm(i - D, ra);
				su += (rp + rq) * (rp + rq);
				sv += (rp - rq) * (rp - rq);
			}
			const wu = 1 / Math.max(Math.sqrt(su / n), 0.01),
				wv = 1 / Math.max(Math.sqrt(sv / n), 0.005);
			st.gu = st.gu ? st.gu + (wu - st.gu) * 0.15 : wu;
			st.gv = st.gv ? st.gv + (wv - st.gv) * 0.15 : wv;
			const cx = w / 2,
				cy = h / 2,
				R = Math.min(w, h) * 0.36 * (0.7 + 0.3 * o.intensity) * (1 + 0.12 * k);
			const p = [];
			for (let j = 0; j < xs.length; j++) p.push(cx + Math.tanh(xs[j] * st.gv * 0.7) * R, cy - Math.tanh(ys[j] * st.gu * 0.7) * R);
			st.hist.unshift(p);
			st.hist.length = Math.min(st.hist.length, 3);
			let gr = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.75);
			gr.addColorStop(0, o.color1);
			gr.addColorStop(1, o.color2);
			if (isAlt(o)) gr = altA(ctx, o, cx, cy);
			for (let i = st.hist.length - 1; i >= 0; i--) stroke(ctx, st.hist[i], gr, i ? 1.2 * u : (1.8 + 1.4 * k) * u, i ? 0.12 : 0.85, !i);
		},
	};

	/* ---------- ④ ドット（もとの名前はLED） ---------- */
	THEMES.oscLed = {
		label: 'ドット',
		desc: '並んだ点のうち、音の波が通った点だけが光ります',
		styles: ['osc'],
		create() {
			return { led: new Float32Array(96 * 36) };
		},
		draw(ctx, w, h, audio, o, st, dt) {
			begin(ctx, w, h);
			const W = WAVE.get(audio, o),
				a = W.arr,
				k = kickOf(audio);
			const CO = 96,
				RO = 36,
				L = st.led;
			const n = span(W, 512, o),
				s0 = trigger(a, N - n - len(W, 480), N - n);
			const g = agc(st, 'g', a, s0, n, 0.8);
			const fade = Math.pow(0.5, (dt || 1 / 60) * 60); // 前の光は1コマごとに半分に
			for (let i = 0; i < L.length; i++) L[i] *= fade;
			const bn = Math.max(1, Math.floor(n / CO)),
				MID = Math.floor((RO - 1) / 2); // 真ん中の行（縦36は偶数なので、0の揺れがいつも同じ行に乗るように整数にする）
			let prev = -1;
			for (let c = 0; c < CO; c++) {
				let v = 0;
				const b0 = s0 + Math.floor((c / CO) * n);
				for (let q = 0; q < bn; q++) v += a[b0 + q];
				v = Math.tanh((v / bn) * g * 1.1) * (0.6 + 0.4 * o.intensity) * (1 + 0.2 * k);
				const off = v * (RO - 1) * 0.45,
					r = Math.abs(off) < 1 ? MID : Math.max(0, Math.min(RO - 1, Math.round(MID - off))); // 1行に満たない小さな揺れは真ん中の行に（真ん中の光が途切れないように）
				const p0 = prev < 0 ? r : prev,
					lo = Math.min(p0, r),
					hi = Math.max(p0, r);
				for (let y = lo; y <= hi; y++) L[y * CO + c] = Math.max(L[y * CO + c], y === r ? 1 : 0.62); // 縦の飛びもつなぐ
				prev = r;
			}
			const pitch = Math.min((w * 0.94) / CO, (h * 0.9) / RO),
				rad = pitch * 0.32,
				x0 = (w - pitch * CO) / 2 + pitch / 2,
				y0 = (h - pitch * RO) / 2 + pitch / 2;
			const gr = isAlt(o) ? altX(ctx, o, x0 - pitch / 2, pitch, CO) : grad(ctx, o, x0, 0, x0 + pitch * CO, 0);
			ctx.globalAlpha = 0.09;
			ctx.strokeStyle = gr;
			ctx.lineWidth = Math.max(0.6, pitch * 0.06);
			ctx.beginPath();
			for (let y = 0; y < RO; y++)
				for (let c = 0; c < CO; c++) {
					if (L[y * CO + c] > 0.05) continue;
					const X = x0 + c * pitch,
						Y = y0 + y * pitch;
					ctx.moveTo(X + rad, Y);
					ctx.arc(X, Y, rad, 0, TAU);
				}
			ctx.stroke();
			ctx.fillStyle = gr;
			for (const [lo, hi, al] of [
				[0.05, 0.2, 0.18],
				[0.2, 0.4, 0.35],
				[0.4, 0.7, 0.6],
				[0.7, 1.01, 1],
			]) {
				ctx.globalAlpha = al * (0.85 + 0.15 * k);
				ctx.beginPath();
				for (let y = 0; y < RO; y++)
					for (let c = 0; c < CO; c++) {
						const v = L[y * CO + c];
						if (v < lo || v >= hi) continue;
						const X = x0 + c * pitch,
							Y = y0 + y * pitch;
						ctx.moveTo(X + rad, Y);
						ctx.arc(X, Y, rad, 0, TAU);
					}
				ctx.fill();
			}
			ctx.globalAlpha = 1;
		},
	};

	/* ---------- 山並み ---------- */
	THEMES.oscRidge = {
		label: '山並み',
		desc: '少し前の波を奥へ重ねていきます。手前が今の音です',
		styles: ['osc'],
		create() {
			return { hist: [], acc: 0 };
		},
		draw(ctx, w, h, audio, o, st, dt) {
			const u = begin(ctx, w, h),
				W = WAVE.get(audio, o),
				a = W.arr,
				k = kickOf(audio);
			const n = span(W, 512, o),
				s0 = trigger(a, N - n - len(W, 480), N - n);
			const g = agc(st, 'g', a, s0, n, 0.8);
			const M = 200,
				q = new Float32Array(M + 1);
			for (let j = 0; j <= M; j++) {
				const t = j / M;
				q[j] = Math.tanh(a[s0 + Math.floor(t * (n - 1))] * g * 1.1) * Math.pow(Math.sin(Math.PI * t), 1.5);
			}
			// 線が増える速さ：1秒に orate 本、今の振動を奥へ送る（いちばん手前の線は毎コマ今の振動）
			const LINES = 30;
			st.acc += (dt || 1 / 60) * (o.orate || 30);
			while (st.acc >= 1) {
				st.acc -= 1;
				st.hist.unshift(q);
				st.ser = (st.ser || 0) + 1;
			}
			st.hist.length = Math.min(st.hist.length, LINES);
			const f = Math.min(1, st.acc); // 次の線が出るまでの進み具合（奥へなめらかに流す）
			const base = h * 0.82,
				gap = h * 0.019;
			const rows = [{ d: 0, r: q }];
			for (let i = 0; i < st.hist.length; i++) rows.push({ d: i + f, r: st.hist[i] });
			for (let i = rows.length - 1; i >= 0; i--) {
				const d = rows[i].d,
					sc = 1 - d * 0.018,
					x0 = w * 0.5 - w * 0.42 * sc,
					ww = w * 0.84 * sc,
					y0 = base - d * gap,
					amp = h * 0.13 * sc * (0.6 + 0.4 * o.intensity) * (i ? 1 : 1 + 0.25 * k),
					r = rows[i].r,
					pts = [];
				for (let j = 0; j <= M; j++) pts.push(x0 + (j / M) * ww, y0 - r[j] * amp);
				// 手前の線が、奥の線を隠す
				ctx.globalCompositeOperation = 'destination-out';
				ctx.beginPath();
				ctx.moveTo(pts[0], pts[1]);
				for (let j = 2; j < pts.length; j += 2) ctx.lineTo(pts[j], pts[j + 1]);
				ctx.lineTo(pts[pts.length - 2], h);
				ctx.lineTo(pts[0], h);
				ctx.closePath();
				ctx.fill();
				ctx.globalCompositeOperation = 'source-over';
				let gr = ctx.createLinearGradient(0, base, 0, base - LINES * gap);
				gr.addColorStop(0, o.color1);
				gr.addColorStop(1, o.color2);
				if (isAlt(o)) gr = altN(o, (st.ser || 0) + 1 - i);
				// 奥の線は薄く、いちばん奥はふっと消える
				const fadeOut = Math.min(1, (LINES - d) / 1.5);
				stroke(ctx, pts, gr, i ? 1.6 * u : (2.6 + 1.5 * k) * u, i ? Math.max(0.12, 0.85 - d * 0.025) * Math.max(0, fadeOut) : 1, false);
			}
		},
	};

	/* ---------- 3本の振動 ---------- */
	const al = (f, sr) => 1 - Math.exp((-TAU * f) / sr);
	THEMES.oscTri = {
		label: '3本',
		desc: '低音・中音・高音を、色違いの3本の線で描きます',
		styles: ['osc'],
		create() {
			return { lo: new Float32Array(N), mi: new Float32Array(N), hi: new Float32Array(N) };
		},
		draw(ctx, w, h, audio, o, st, dt) {
			const u = begin(ctx, w, h),
				W = WAVE.get(audio, o),
				a = W.arr,
				k = kickOf(audio),
				sr = W.rate;
			const a1 = al(160, sr),
				a2 = al(320, sr),
				a3 = al(2200, sr),
				a4 = al(3200, sr);
			let l1 = 0,
				l2 = 0,
				m1 = 0,
				m2 = 0,
				h1 = 0;
			for (let i = 0; i < N; i++) {
				const x = a[i];
				l1 += a1 * (x - l1);
				l2 += a1 * (l1 - l2);
				m1 += a2 * (x - m1);
				m2 += a3 * (x - m2);
				h1 += a4 * (x - h1);
				st.lo[i] = l2;
				st.mi[i] = m2 - m1;
				st.hi[i] = x - h1;
			}
			const sig = [st.lo, st.mi, st.hi],
				spans = [span(W, 700, o), span(W, 512, o), span(W, 450, o)],
				ys = [0.25, 0.5, 0.75],
				cols = isAlt(o)
					? [
							[o.color1, o.color1],
							[o.color2, o.color2],
							[o.color1, o.color1],
						] // 交互：低・高＝メイン、中＝サブ
					: [
							[o.color1, o.color1],
							[o.color1, o.color2],
							[o.color2, o.color2],
						];
			for (let c = 0; c < 3; c++) {
				const s = sig[c],
					S = Math.min(spans[c], N - 80);
				const st0 = trigger(s, Math.max(64, N - S - len(W, 300)), N - S);
				const g = agc(st, 'g' + c, s, st0, S, 0.85, 0.01);
				const M = Math.min(S, 500),
					p = [];
				const amp = h * (c === 2 ? 0.075 : 0.1) * (0.6 + 0.4 * o.intensity) * (c === 0 ? 1 + 0.3 * k : 1);
				for (let j = 0; j <= M; j++) {
					const t = j / M;
					p.push(w * 0.04 + t * w * 0.92, h * ys[c] - Math.tanh(s[st0 + Math.floor(t * (S - 1))] * g * 1.1) * amp);
				}
				ctx.globalAlpha = 0.18;
				ctx.strokeStyle = cols[c][0];
				ctx.lineWidth = 1 * u;
				ctx.beginPath();
				ctx.moveTo(w * 0.04, h * ys[c]);
				ctx.lineTo(w * 0.96, h * ys[c]);
				ctx.stroke();
				const gr = ctx.createLinearGradient(0, 0, w, 0);
				gr.addColorStop(0, cols[c][0]);
				gr.addColorStop(1, cols[c][1]);
				stroke(ctx, p, gr, (c === 0 ? 2.8 + 2 * k : c === 2 ? 1.6 : 2.2) * u, 1, true);
			}
		},
	};

	/* ---------- スタイル：ネオン・ポップ・クール（2026/12/05） ----------
	 * いままでの描き方を「オシロのネオン」とし、同じ6つの形をスペクトラムのポップ・クールに合わせて描き分ける（level.js と同じ作り）。
	 *   ポップ：べた塗り＋白フチ（「白フチ」「フチの色」「影」の設定に従う）。光のにじみなし。弾む動きなし
	 *   クール：細い線だけ。塗り・光・残像なし。計測器の画面のような目盛り（方眼・目盛りの刻み・小さな数字）。目盛りは設定「目盛りを表示」で消せる
	 * 中の名前：osc（ネオン）・oscPop・oscCool。設定の「線の太さ」はポップ・クールの線に効く */
	const { mix, rgba } = AV.lib;
	const NEON = STYLES.neon || {};
	Object.assign(STYLES.osc, { kind: 'osc', look: 'neon', label: NEON.label || 'ネオン', sub: NEON.sub || STYLES.osc.sub, swatch: NEON.swatch || STYLES.osc.swatch });
	const lookStyle = (key, look) => {
		const b = STYLES[look] || {};
		STYLES[key] = { kind: 'osc', look, swatch: b.swatch, label: b.label || look, sub: b.sub || '', palettes: b.palettes || STYLES.osc.palettes, themes: STYLES.osc.themes };
	};
	lookStyle('oscPop', 'pop');
	lookStyle('oscCool', 'cool');
	const lookOf = (o) => (STYLES[o.style] && STYLES[o.style].look) || 'neon';
	const MONO = 'Consolas,"SF Mono",Menlo,"JetBrains Mono",monospace';
	const lwOf = () => (AV.lib.TUNE && AV.lib.TUNE.lw) || 1;
	const col = (o, t) => rgba(mix(o.color1, o.color2, Math.max(0, Math.min(1, t))), 1);

	// 振動の線の値（-1〜1）を M+1 個。形を止めた所から n 個ぶん
	function samples(W, a, o, st, M, n0 = 512) {
		const n = span(W, n0, o),
			s0 = trigger(a, N - n - len(W, 480), N - n),
			g = agc(st, 'g', a, s0, n, 0.8),
			v = new Float32Array(M + 1);
		for (let j = 0; j <= M; j++) v[j] = Math.tanh(a[s0 + Math.floor((j / M) * (n - 1))] * g * 1.1);
		return { v, n, s0, g };
	}
	const path = (p, close) => {
		const q = new Path2D();
		q.moveTo(p[0], p[1]);
		for (let i = 2; i < p.length; i += 2) q.lineTo(p[i], p[i + 1]);
		if (close) q.closePath();
		return q;
	};

	// ---- ポップの部品：影 → 塗り → フチ ----
	const POP_EDGE = 2.5; // 縁の太さ（1080pxあたり）。はじめは5だったが、細くしてほしいとのことで半分に（2026/12/05）
	function sticker(ctx, o, u, p, fill, rule) {
		const lw = POP_EDGE * u * lwOf();
		if (o.pshadow) {
			ctx.save();
			ctx.translate(5 * u, 7 * u);
			ctx.fillStyle = ctx.strokeStyle = 'rgba(0,0,0,0.35)';
			if (fill) ctx.fill(p, rule);
			if (o.pline !== false) {
				ctx.lineWidth = lw;
				ctx.stroke(p);
			}
			ctx.restore();
		}
		if (fill) {
			ctx.fillStyle = fill;
			ctx.fill(p, rule);
		}
		if (o.pline !== false) {
			ctx.strokeStyle = o.pcolor || '#ffffff';
			ctx.lineWidth = lw;
			ctx.stroke(p);
		}
	}
	// ポップの太い線：影 → フチ（太く） → 色
	function popLine(ctx, o, u, p, style, width) {
		const wd = width * u * lwOf(),
			edge = o.pline !== false ? POP_EDGE * u * lwOf() : 0;
		if (o.pshadow) {
			ctx.save();
			ctx.translate(5 * u, 7 * u);
			ctx.strokeStyle = 'rgba(0,0,0,0.35)';
			ctx.lineWidth = wd + edge * 2;
			ctx.stroke(p);
			ctx.restore();
		}
		if (edge) {
			ctx.strokeStyle = o.pcolor || '#ffffff';
			ctx.lineWidth = wd + edge * 2;
			ctx.stroke(p);
		}
		ctx.strokeStyle = style;
		ctx.lineWidth = wd;
		ctx.stroke(p);
	}

	// ---- クールの部品：計測器の画面の方眼と目盛り ----
	function cGrid(ctx, o, u, x0, y0, gw, gh, cols, rows) {
		if (!GRID) return;
		const c = rgba(mix(o.color1, o.color1, 0), 1);
		ctx.save();
		ctx.lineCap = 'butt';
		ctx.strokeStyle = c;
		ctx.lineWidth = Math.max(1, u);
		ctx.globalAlpha = 0.1;
		ctx.beginPath();
		for (let i = 1; i < cols; i++) {
			const x = Math.round(x0 + (gw * i) / cols) + 0.5;
			ctx.moveTo(x, y0);
			ctx.lineTo(x, y0 + gh);
		}
		for (let i = 1; i < rows; i++) {
			const y = Math.round(y0 + (gh * i) / rows) + 0.5;
			ctx.moveTo(x0, y);
			ctx.lineTo(x0 + gw, y);
		}
		ctx.stroke();
		// 真ん中の十字に細かい刻み（1目盛りを5つに）
		ctx.globalAlpha = 0.35;
		const cx = x0 + gw / 2,
			cy = y0 + gh / 2,
			tk = 5 * u;
		ctx.beginPath();
		for (let i = 0; i <= cols * 5; i++) {
			const x = x0 + (gw * i) / (cols * 5),
				t = i % 5 ? tk : tk * 2;
			ctx.moveTo(x, cy - t);
			ctx.lineTo(x, cy + t);
		}
		for (let i = 0; i <= rows * 5; i++) {
			const y = y0 + (gh * i) / (rows * 5),
				t = i % 5 ? tk : tk * 2;
			ctx.moveTo(cx - t, y);
			ctx.lineTo(cx + t, y);
		}
		ctx.stroke();
		// 四隅のかぎ
		ctx.globalAlpha = 0.6;
		const k = Math.min(gw, gh) * 0.05;
		ctx.beginPath();
		for (const [x, y, sx, sy] of [
			[x0, y0, 1, 1],
			[x0 + gw, y0, -1, 1],
			[x0, y0 + gh, 1, -1],
			[x0 + gw, y0 + gh, -1, -1],
		]) {
			ctx.moveTo(x + sx * k, y);
			ctx.lineTo(x, y);
			ctx.lineTo(x, y + sy * k);
		}
		ctx.stroke();
		ctx.restore();
	}
	function cText(ctx, o, u, s, x, y, align) {
		if (!GRID) return;
		ctx.save();
		ctx.font = `400 ${Math.round(Math.max(10, 15 * u))}px ${MONO}`;
		ctx.fillStyle = o.color1;
		ctx.globalAlpha = 0.65;
		ctx.textAlign = align || 'left';
		ctx.textBaseline = 'alphabetic';
		ctx.fillText(s, x, y);
		ctx.restore();
	}
	const ms = (W, n) => ((n / W.rate) * 1000).toFixed(1) + ' ms';
	// クールの目盛り（方眼・刻み・かぎ・数字）を描くか。設定「目盛りを表示」ogrid（オフで振動の線だけになり、配信画面のデザインに合わせやすい）
	let GRID = true;
	const cWidth = (u) => Math.max(1, 1.6 * u * lwOf());

	// ---- ポップのちらつきをおさえる（2026/12/06 OLTO が3案から「中くらい」を選んだ） ----
	// ポップは塗りの面が大きいので、毎コマ形がまるごと入れ替わると目がチカチカする。そこで
	// t：前のコマの形に少しずつ近づける（1コマで新しい形へ 1-t だけ近づく）
	// s：となりの点と平均して形をなめらかにする幅（点の数）
	// ならすと形が小さくなるので、元のいちばん大きく振れた所に合わせて大きさを戻す。色の鮮やかさは変えない
	const CALM = { t: 0.65, s: 4 };
	// wrap：輪のように最後の点が最初の点と同じ場所（円形）。端をまたいで平均し、つなぎ目に段ができないようにする
	function soft(v, r, stride = 1, wrap = false) {
		if (!r) return v;
		const n = v.length / stride,
			m = wrap ? n - 1 : n,
			out = new Float32Array(v.length);
		for (let k = 0; k < stride; k++)
			for (let i = 0; i < n; i++) {
				let z = 0,
					c = 0;
				for (let d = -r; d <= r; d++) {
					let j = i + d;
					if (wrap) j = ((j % m) + m) % m;
					else if (j < 0 || j >= n) continue;
					z += v[j * stride + k];
					c++;
				}
				out[i * stride + k] = z / c;
			}
		return out;
	}
	const peak = (v) => {
		let m = 0;
		for (let i = 0; i < v.length; i++) m = Math.max(m, Math.abs(v[i]));
		return m;
	};
	function calm(st, key, v, dt, stride = 1, still = false, wrap = false) {
		if (!CALM.t && !CALM.s) return v;
		const want = peak(v);
		v = soft(v, CALM.s, stride, wrap);
		let p = st[key];
		if (still || !CALM.t || !p || p.length !== v.length) p = st[key] = Float32Array.from(v);
		else {
			const k = 1 - Math.pow(CALM.t, (dt || 1 / 60) * 60);
			for (let i = 0; i < v.length; i++) p[i] += (v[i] - p[i]) * k;
		}
		const g = Math.min(3, want / Math.max(1e-4, peak(p))),
			out = new Float32Array(p.length);
		for (let i = 0; i < p.length; i++) out[i] = p[i] * g;
		return out;
	}

	/* ---- ① ライン ---- */
	const POPD = {},
		COOLD = {};
	POPD.oscLine = function (ctx, w, h, audio, o, st, dt, u, W, a) {
		const M = Math.min(400, Math.ceil(w / 4)),
			v = calm(st, 'pv', samples(W, a, o, st, M).v, dt);
		const x0 = w * 0.04,
			ww = w * 0.92,
			cy = h * 0.5,
			amp = h * 0.3 * (0.6 + 0.4 * o.intensity);
		const p = [];
		for (let j = 0; j <= M; j++) p.push(x0 + (j / M) * ww, cy - v[j] * amp);
		// 振動と真ん中の線のあいだを塗る（上下に出た山がステッカーのように見える）
		const fill = [...p, x0 + ww, cy, x0, cy];
		sticker(ctx, o, u, path(fill, true), isAlt(o) ? altY(ctx, o, cy) : grad(ctx, o, x0, 0, x0 + ww, 0));
	};
	COOLD.oscLine = function (ctx, w, h, audio, o, st, dt, u, W, a) {
		const M = Math.min(600, Math.ceil(w / 2)),
			{ v, n } = samples(W, a, o, st, M);
		const x0 = Math.round(w * 0.05),
			y0 = Math.round(h * 0.1),
			gw = w - 2 * x0,
			gh = h - 2 * y0;
		cGrid(ctx, o, u, x0, y0, gw, gh, 10, 8);
		const p = [];
		for (let j = 0; j <= M; j++) p.push(x0 + (j / M) * gw, y0 + gh / 2 - v[j] * gh * 0.4 * (0.6 + 0.4 * o.intensity));
		ctx.strokeStyle = isAlt(o) ? altY(ctx, o, y0 + gh / 2) : grad(ctx, o, x0, 0, x0 + gw, 0);
		ctx.lineWidth = cWidth(u);
		ctx.stroke(path(p));
		cText(ctx, o, u, 'CH1', x0 + 8 * u, y0 - 8 * u);
		cText(ctx, o, u, ms(W, n), x0 + gw - 8 * u, y0 + gh + 22 * u, 'right');
	};

	/* ---- ② 円形 ---- */
	function ringPts(W, a, o, st, dt, cx, cy, R0, amp, M, filt) {
		const n = span(W, 768, o),
			X = len(W, 48),
			s0 = trigger(a, N - n - len(W, 240), N - n),
			g = agc(st, 'g', a, s0, n, 0.8);
		st.rot = (st.rot || 0) + (dt || 1 / 60) * 0.18;
		let vs = new Float32Array(M + 1);
		for (let j = 0; j <= M; j++) {
			const t = j / M,
				i = s0 + Math.floor(t * (n - X));
			let v = a[i];
			const f = (n - X) * (1 - t);
			if (f < X) v = v * (f / X) + a[Math.max(0, s0 - Math.floor(f))] * (1 - f / X);
			vs[j] = Math.tanh(v * g * 1.1);
		}
		if (filt) vs = filt(vs);
		const p = [];
		for (let j = 0; j <= M; j++) {
			const ang = st.rot + (j / M) * TAU,
				r = R0 + vs[j] * amp;
			p.push(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r);
		}
		return { p, n, vs };
	}
	// ポップの円形・交互：輪の形はそのまま（形は塗り分け方で変えない決まり）。輪をメインで塗り、その内側に同じ形の細い帯をサブで入れる
	// （2026/12/06 OLTO が3案から「ふちに沿った細い帯」を選んだ：外のふちのすぐ内側に、ふちと同じ形の細い帯）
	function castle(ctx, o, u, cx, cy, R0, p) {
		const Ri = R0 * 0.72,
			f0 = 0.72,
			f1 = 0.86;
		// 輪の外側の線（振動の形）を、内側の円に向かって縮めた線。f＝0で内側の円、1で元の形
		const shrink = (f) => {
			const q = [];
			for (let i = 0; i < p.length; i += 2) {
				const dx = p[i] - cx,
					dy = p[i + 1] - cy,
					r = Math.hypot(dx, dy) || 1,
					rr = Ri + Math.max(0, r - Ri) * f;
				q.push(cx + (dx / r) * rr, cy + (dy / r) * rr);
			}
			return q;
		};
		const whole = path(p, true);
		whole.moveTo(cx + Ri, cy);
		whole.arc(cx, cy, Ri, 0, TAU, true);
		sticker(ctx, o, u, whole, o.color1, 'evenodd');
		const band = path(shrink(f1), true);
		if (f0 > 0) {
			const inner = shrink(f0),
				rev = [];
			for (let i = inner.length - 2; i >= 0; i -= 2) rev.push(inner[i], inner[i + 1]);
			band.moveTo(rev[0], rev[1]);
			for (let i = 2; i < rev.length; i += 2) band.lineTo(rev[i], rev[i + 1]);
			band.closePath();
		} else {
			band.moveTo(cx + Ri, cy);
			band.arc(cx, cy, Ri, 0, TAU, true);
		}
		ctx.fillStyle = o.color2;
		ctx.fill(band, 'evenodd');
	}
	POPD.oscRing = function (ctx, w, h, audio, o, st, dt, u, W, a) {
		const m = Math.min(w, h),
			cx = w / 2,
			cy = h / 2,
			R0 = m * 0.3,
			amp = m * 0.11 * (0.6 + 0.4 * o.intensity);
		const { p, vs } = ringPts(W, a, o, st, dt, cx, cy, R0, amp, 360, (v) => calm(st, 'pv', v, dt, 1, false, true));
		if (isAlt(o)) return castle(ctx, o, u, cx, cy, R0, p);
		// 振動の輪と内側の円のあいだを塗る（ドーナツ）
		const q = path(p, true);
		q.moveTo(cx + R0 * 0.72, cy);
		q.arc(cx, cy, R0 * 0.72, 0, TAU, true);
		let g = ctx.createConicGradient(st.rot, cx, cy);
		g.addColorStop(0, o.color1);
		g.addColorStop(0.5, o.color2);
		g.addColorStop(1, o.color1);
		if (isAlt(o)) g = altR(ctx, o, cx, cy, R0);
		sticker(ctx, o, u, q, g, 'evenodd');
	};
	COOLD.oscRing = function (ctx, w, h, audio, o, st, dt, u, W, a) {
		const m = Math.min(w, h),
			cx = w / 2,
			cy = h / 2,
			R0 = m * 0.28,
			amp = m * 0.11 * (0.6 + 0.4 * o.intensity);
		// 目盛りの輪：外側に10度ごとの刻み（30度ごとに長く）、十字の補助線
		const Ro = R0 + amp * 1.25;
		if (GRID) {
			ctx.save();
			ctx.strokeStyle = o.color1;
			ctx.lineWidth = Math.max(1, u);
			ctx.lineCap = 'butt';
			ctx.globalAlpha = 0.12;
			ctx.beginPath();
			ctx.moveTo(cx - Ro, cy);
			ctx.lineTo(cx + Ro, cy);
			ctx.moveTo(cx, cy - Ro);
			ctx.lineTo(cx, cy + Ro);
			ctx.moveTo(cx + R0, cy);
			ctx.arc(cx, cy, R0, 0, TAU);
			ctx.stroke();
			ctx.globalAlpha = 0.45;
			ctx.beginPath();
			for (let d = 0; d < 360; d += 5) {
				const t = (d * Math.PI) / 180,
					l = d % 30 === 0 ? 14 * u : d % 10 === 0 ? 8 * u : 4 * u;
				ctx.moveTo(cx + Math.cos(t) * Ro, cy + Math.sin(t) * Ro);
				ctx.lineTo(cx + Math.cos(t) * (Ro + l), cy + Math.sin(t) * (Ro + l));
			}
			ctx.stroke();
			ctx.restore();
		}
		const { p, n } = ringPts(W, a, o, st, dt, cx, cy, R0, amp, 540);
		let g = ctx.createConicGradient(st.rot, cx, cy);
		g.addColorStop(0, o.color1);
		g.addColorStop(0.5, o.color2);
		g.addColorStop(1, o.color1);
		if (isAlt(o)) g = altR(ctx, o, cx, cy, R0);
		ctx.strokeStyle = g;
		ctx.lineWidth = cWidth(u);
		ctx.stroke(path(p, true));
		cText(ctx, o, u, ms(W, n) + ' / 360°', cx, cy + Ro + 44 * u, 'center');
	};

	/* ---- ③ リサージュ ---- */
	function xyPts(W, a, o, st, audio, cx, cy, R, step = 1, part = 1) {
		// ポップ・クールのリサージュ：大きさは「いちばん大きく振れた所」で合わせる（強い音の瞬間に四角い枠へ張りつかないように）
		const ra = WAVE.raw(audio).arr,
			n = span(W, 512, o),
			D = len(W, 45),
			S = len(W, 6) || 1;
		const sm = (i, b) => {
			let z = 0;
			for (let q = 0; q < S; q++) z += b[i - q];
			return z / S;
		};
		let pu = 0,
			pv = 0;
		const xs = [],
			ys = [];
		for (let i = N - n; i < N; i++) {
			const p = sm(i, a),
				q = sm(i - D, a),
				rp = sm(i, ra),
				rq = sm(i - D, ra);
			xs.push(p - q);
			ys.push(p + q);
			pu = Math.max(pu, Math.abs(rp + rq));
			pv = Math.max(pv, Math.abs(rp - rq));
		}
		const m = Math.max(pu, pv, 0.02), // 縦と横は同じ倍率（形がゆがまないように）
			want = 0.95 / m;
		st.xg = st.xg ? st.xg + (want - st.xg) * (want < st.xg ? 0.5 : 0.08) : want;
		const p = [],
			j0 = Math.floor(xs.length * (1 - part)),
			lim = (x) => Math.max(-1, Math.min(1, x));
		for (let j = j0; j < xs.length; j += step) p.push(cx + lim(xs[j] * st.xg) * R, cy - lim(ys[j] * st.xg) * R);
		return { p, n };
	}
	POPD.oscXY = function (ctx, w, h, audio, o, st, dt, u, W, a) {
		const cx = w / 2,
			cy = h / 2,
			R = Math.min(w, h) * 0.34 * (0.7 + 0.3 * o.intensity);
		const q = xyPts(W, a, o, st, audio, 0, 0, R, 2, 0.5).p,
			p = calm(st, 'pv', q, dt, 2, true); // リサージュは毎コマ別の形になるので、時間ではならさず形だけなめらかに
		for (let i = 0; i < p.length; i += 2) {
			p[i] += cx;
			p[i + 1] += cy;
		} // ポップは線が太いので、直近の半分だけを間引いて描く（ごちゃつかないように）
		let g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.8);
		g.addColorStop(0, o.color1);
		g.addColorStop(1, o.color2);
		if (isAlt(o)) g = altA(ctx, o, cx, cy);
		popLine(ctx, o, u, path(p), g, 7);
	};
	COOLD.oscXY = function (ctx, w, h, audio, o, st, dt, u, W, a) {
		const cx = w / 2,
			cy = h / 2,
			R = Math.min(w, h) * 0.36 * (0.7 + 0.3 * o.intensity),
			G = Math.round(Math.min(w, h) * 0.4);
		cGrid(ctx, o, u, Math.round(cx - G), Math.round(cy - G), 2 * G, 2 * G, 8, 8);
		const { p, n } = xyPts(W, a, o, st, audio, cx, cy, R);
		let g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.8);
		g.addColorStop(0, o.color1);
		g.addColorStop(1, o.color2);
		if (isAlt(o)) g = altA(ctx, o, cx, cy);
		ctx.strokeStyle = g;
		ctx.lineWidth = Math.max(1, 1.2 * u * lwOf());
		ctx.globalAlpha = 0.9;
		ctx.stroke(path(p));
		ctx.globalAlpha = 1;
		cText(ctx, o, u, 'X-Y', cx - G + 8 * u, cy - G - 8 * u);
		cText(ctx, o, u, ms(W, n), cx + G - 8 * u, cy + G + 22 * u, 'right');
	};

	/* ---- ④ ドット ---- */
	// 列ごとに、振動の線が通る行を求める（縦の飛びもつなぐ）。each(列, 行, 線そのものか)
	function dotRows(W, a, o, st, CO, RO, each) {
		const n = span(W, 512, o),
			s0 = trigger(a, N - n - len(W, 480), N - n),
			g = agc(st, 'g', a, s0, n, 0.8),
			bn = Math.max(1, Math.floor(n / CO)),
			MID = Math.floor((RO - 1) / 2);
		let prev = -1;
		for (let c = 0; c < CO; c++) {
			let v = 0;
			const b0 = s0 + Math.floor((c / CO) * n);
			for (let q = 0; q < bn; q++) v += a[b0 + q];
			v = Math.tanh((v / bn) * g * 1.1) * (0.6 + 0.4 * o.intensity);
			const off = v * (RO - 1) * 0.45,
				r = Math.abs(off) < 1 ? MID : Math.max(0, Math.min(RO - 1, Math.round(MID - off)));
			const p0 = prev < 0 ? r : prev,
				lo = Math.min(p0, r),
				hi = Math.max(p0, r);
			for (let y = lo; y <= hi; y++) each(c, y, y === r);
			prev = r;
		}
		return n;
	}
	POPD.oscLed = function (ctx, w, h, audio, o, st, dt, u, W, a) {
		// ポップは大きな粒：横48×縦18。光が残る動きはなく、今の線だけがくっきり
		const CO = 48,
			RO = 18,
			on = new Uint8Array(CO * RO);
		dotRows(W, a, o, st, CO, RO, (c, y) => (on[y * CO + c] = 1));
		const pitch = Math.min((w * 0.94) / CO, (h * 0.9) / RO),
			rad = pitch * 0.38,
			x0 = (w - pitch * CO) / 2 + pitch / 2,
			y0 = (h - pitch * RO) / 2 + pitch / 2;
		const off = new Path2D(),
			lit = new Path2D();
		for (let y = 0; y < RO; y++)
			for (let c = 0; c < CO; c++) {
				const X = x0 + c * pitch,
					Y = y0 + y * pitch,
					q = on[y * CO + c] ? lit : off;
				q.moveTo(X + rad, Y);
				q.arc(X, Y, rad, 0, TAU);
			}
		ctx.fillStyle = rgba(mix(o.color1, o.color2, 0.5), 0.14);
		ctx.fill(off);
		sticker(ctx, o, u * 0.5, lit, isAlt(o) ? altX(ctx, o, x0 - pitch / 2, pitch, CO) : grad(ctx, o, x0, 0, x0 + pitch * CO, 0));
	};
	COOLD.oscLed = function (ctx, w, h, audio, o, st, dt, u, W, a) {
		// クールは四角い小さな升：点いている升は輪郭だけ。光は少しずつ消える（ネオンと同じ速さ）
		const CO = 96,
			RO = 36;
		if (!st.cled) st.cled = new Float32Array(CO * RO);
		const L = st.cled,
			fade = Math.pow(0.5, (dt || 1 / 60) * 60);
		for (let i = 0; i < L.length; i++) L[i] *= fade;
		const n = dotRows(W, a, o, st, CO, RO, (c, y, core) => (L[y * CO + c] = Math.max(L[y * CO + c], core ? 1 : 0.62)));
		const pitch = Math.min((w * 0.94) / CO, (h * 0.86) / RO),
			s = pitch * 0.62,
			x0 = (w - pitch * CO) / 2,
			y0 = (h - pitch * RO) / 2;
		const gr = isAlt(o) ? altX(ctx, o, x0, pitch, CO) : grad(ctx, o, x0, 0, x0 + pitch * CO, 0);
		ctx.save();
		ctx.lineWidth = Math.max(1, u * lwOf());
		ctx.strokeStyle = gr;
		ctx.fillStyle = gr;
		// 消えている升は小さな点
		ctx.globalAlpha = GRID ? 0.18 : 0;
		ctx.beginPath();
		const d = Math.max(1, 1.5 * u);
		for (let y = 0; y < RO; y++) for (let c = 0; c < CO; c++) if (L[y * CO + c] < 0.05) ctx.rect(x0 + c * pitch + pitch / 2 - d / 2, y0 + y * pitch + pitch / 2 - d / 2, d, d);
		ctx.fill();
		for (const [lo, hi, al] of [
			[0.05, 0.3, 0.25],
			[0.3, 0.7, 0.55],
			[0.7, 1.01, 1],
		]) {
			ctx.globalAlpha = al;
			ctx.beginPath();
			for (let y = 0; y < RO; y++)
				for (let c = 0; c < CO; c++) {
					const v = L[y * CO + c];
					if (v >= lo && v < hi) ctx.rect(x0 + c * pitch + (pitch - s) / 2, y0 + y * pitch + (pitch - s) / 2, s, s);
				}
			ctx.stroke();
		}
		ctx.restore();
		cText(ctx, o, u, '96 × 36', x0, y0 - 10 * u);
		cText(ctx, o, u, ms(W, n), x0 + pitch * CO, y0 + pitch * RO + 24 * u, 'right');
	};

	/* ---- 山並み ---- */
	function ridgeRows(W, a, o, st, dt, LINES, key) {
		const M = 160,
			{ v } = samples(W, a, o, st, M);
		const q = new Float32Array(M + 1);
		for (let j = 0; j <= M; j++) q[j] = v[j] * Math.pow(Math.sin((Math.PI * j) / M), 1.5);
		const hk = key + 'h',
			ak = key + 'a';
		if (!st[hk]) st[hk] = [];
		st[ak] = (st[ak] || 0) + (dt || 1 / 60) * (o.orate || 30) * (LINES / 30); // 本数が少ないぶん、同じ時間で奥まで流れるように
		while (st[ak] >= 1) {
			st[ak] -= 1;
			st[hk].unshift(q);
			st[key + 'n'] = (st[key + 'n'] || 0) + 1;
		}
		st[hk].length = Math.min(st[hk].length, LINES);
		const f = Math.min(1, st[ak]),
			rows = [{ d: 0, r: q }];
		for (let i = 0; i < st[hk].length; i++) rows.push({ d: i + f, r: st[hk][i] });
		return { rows, M, ser: st[key + 'n'] || 0 };
	}
	POPD.oscRidge = function (ctx, w, h, audio, o, st, dt, u, W, a) {
		const LINES = 12,
			{ rows, M, ser } = ridgeRows(W, a, o, st, dt, LINES, 'p');
		const base = h * 0.84,
			gap = h * 0.045;
		for (let i = rows.length - 1; i >= 0; i--) {
			const d = rows[i].d,
				sc = 1 - d * 0.04,
				x0 = w * 0.5 - w * 0.42 * sc,
				ww = w * 0.84 * sc,
				y0 = base - d * gap,
				amp = h * 0.16 * sc * (0.6 + 0.4 * o.intensity),
				r = rows[i].r,
				p = [];
			for (let j = 0; j <= M; j++) p.push(x0 + (j / M) * ww, y0 - r[j] * amp);
			// 1本ずつ下まで塗った山を奥から重ねる（手前の山が奥を隠す）
			const fill = [...p, x0 + ww, y0 + gap * 1.2, x0, y0 + gap * 1.2];
			ctx.globalAlpha = Math.max(0, Math.min(1, (LINES - d) / 1.2));
			sticker(ctx, o, u * 0.7, path(fill, true), isAlt(o) ? altN(o, ser + 1 - i) : col(o, d / (LINES - 1)));
			ctx.globalAlpha = 1;
		}
	};
	COOLD.oscRidge = function (ctx, w, h, audio, o, st, dt, u, W, a) {
		const LINES = 30,
			{ rows, M, ser } = ridgeRows(W, a, o, st, dt, LINES, 'c');
		const base = h * 0.82,
			gap = h * 0.019;
		ctx.lineWidth = Math.max(1, 1.2 * u * lwOf());
		for (let i = rows.length - 1; i >= 0; i--) {
			const d = rows[i].d,
				sc = 1 - d * 0.018,
				x0 = w * 0.5 - w * 0.42 * sc,
				ww = w * 0.84 * sc,
				y0 = base - d * gap,
				amp = h * 0.13 * sc * (0.6 + 0.4 * o.intensity),
				r = rows[i].r,
				p = [];
			for (let j = 0; j <= M; j++) p.push(x0 + (j / M) * ww, y0 - r[j] * amp);
			ctx.globalCompositeOperation = 'destination-out';
			ctx.fill(path([...p, x0 + ww, h, x0, h], true));
			ctx.globalCompositeOperation = 'source-over';
			ctx.strokeStyle = isAlt(o) ? altN(o, ser + 1 - i) : col(o, d / (LINES - 1));
			ctx.globalAlpha = (i ? Math.max(0.2, 0.9 - d * 0.025) : 1) * Math.max(0, Math.min(1, (LINES - d) / 1.5));
			ctx.stroke(path(p));
			ctx.globalAlpha = 1;
		}
		// 手前の線の下に時間の目盛り
		if (!GRID) return;
		const x0 = w * 0.08,
			ww = w * 0.84;
		ctx.save();
		ctx.strokeStyle = o.color1;
		ctx.globalAlpha = 0.45;
		ctx.lineWidth = Math.max(1, u);
		ctx.beginPath();
		for (let i = 0; i <= 20; i++) {
			const x = x0 + (ww * i) / 20,
				t = i % 5 ? 5 * u : 10 * u;
			ctx.moveTo(x, base + 18 * u);
			ctx.lineTo(x, base + 18 * u + t);
		}
		ctx.stroke();
		ctx.restore();
	};

	/* ---- 3本 ---- */
	function triBands(W, a, o, st) {
		const sr = W.rate,
			a1 = al(160, sr),
			a2 = al(320, sr),
			a3 = al(2200, sr),
			a4 = al(3200, sr);
		if (!st.lo) {
			st.lo = new Float32Array(N);
			st.mi = new Float32Array(N);
			st.hi = new Float32Array(N);
		}
		let l1 = 0,
			l2 = 0,
			m1 = 0,
			m2 = 0,
			h1 = 0;
		for (let i = 0; i < N; i++) {
			const x = a[i];
			l1 += a1 * (x - l1);
			l2 += a1 * (l1 - l2);
			m1 += a2 * (x - m1);
			m2 += a3 * (x - m2);
			h1 += a4 * (x - h1);
			st.lo[i] = l2;
			st.mi[i] = m2 - m1;
			st.hi[i] = x - h1;
		}
		const sig = [st.lo, st.mi, st.hi],
			spans = [span(W, 700, o), span(W, 512, o), span(W, 450, o)];
		return [0, 1, 2].map((c) => {
			const s = sig[c],
				S = Math.min(spans[c], N - 80),
				t0 = trigger(s, Math.max(64, N - S - len(W, 300)), N - S),
				g = agc(st, 'g' + c, s, t0, S, 0.85, 0.01),
				M = Math.min(S, 400),
				v = new Float32Array(M + 1);
			for (let j = 0; j <= M; j++) v[j] = Math.tanh(s[t0 + Math.floor((j / M) * (S - 1))] * g * 1.1);
			return v;
		});
	}
	POPD.oscTri = function (ctx, w, h, audio, o, st, dt, u, W, a) {
		const bands = triBands(W, a, o, st),
			ys = [0.25, 0.5, 0.75];
		for (let c = 0; c < 3; c++) {
			const v = calm(st, 'pv' + c, bands[c], dt),
				M = v.length - 1,
				amp = h * (c === 2 ? 0.07 : 0.09) * (0.6 + 0.4 * o.intensity),
				p = [];
			for (let j = 0; j <= M; j++) p.push(w * 0.05 + (j / M) * w * 0.9, h * ys[c] - v[j] * amp);
			popLine(ctx, o, u, path(p), (isAlt(o) ? (c === 1 ? o.color2 : o.color1) : col(o, c / 2)), c === 0 ? 9 : c === 1 ? 7 : 5);
		}
	};
	COOLD.oscTri = function (ctx, w, h, audio, o, st, dt, u, W, a) {
		const bands = triBands(W, a, o, st),
			ys = [0.25, 0.5, 0.75],
			names = ['LOW', 'MID', 'HIGH'],
			x0 = w * 0.1,
			ww = w * 0.86;
		for (let c = 0; c < 3; c++) {
			const v = bands[c],
				M = v.length - 1,
				cy = h * ys[c],
				amp = h * (c === 2 ? 0.075 : 0.1) * (0.6 + 0.4 * o.intensity),
				p = [];
			// 0の線（点線）と左の目盛り
			if (GRID) {
				ctx.save();
				ctx.strokeStyle = (isAlt(o) ? (c === 1 ? o.color2 : o.color1) : col(o, c / 2));
				ctx.lineWidth = Math.max(1, u);
				ctx.globalAlpha = 0.25;
				ctx.setLineDash([4 * u, 6 * u]);
				ctx.beginPath();
				ctx.moveTo(x0, cy);
				ctx.lineTo(x0 + ww, cy);
				ctx.stroke();
				ctx.setLineDash([]);
				ctx.globalAlpha = 0.5;
				ctx.beginPath();
				ctx.moveTo(x0 - 6 * u, cy - amp);
				ctx.lineTo(x0 - 6 * u, cy + amp);
				for (const t of [-1, 0, 1]) {
					ctx.moveTo(x0 - 12 * u, cy + t * amp);
					ctx.lineTo(x0 - 6 * u, cy + t * amp);
				}
				ctx.stroke();
				ctx.restore();
			}
			cText(ctx, o, u, names[c], x0 - 20 * u, cy + 5 * u, 'right');
			for (let j = 0; j <= M; j++) p.push(x0 + (j / M) * ww, cy - v[j] * amp);
			ctx.strokeStyle = (isAlt(o) ? (c === 1 ? o.color2 : o.color1) : col(o, c / 2));
			ctx.lineWidth = cWidth(u);
			ctx.stroke(path(p));
		}
	};

	// 設定画面：「ポップの設定」（縁をつける・縁の色・影をつける）は、data-style に書かれたスタイルのときだけ出る作り。
	// そこにオシロのポップ（oscPop）を書き足して、オシロのポップでも出るようにする（data-style は空白区切りで複数書ける）。
	// ほかの追加ファイル（level.js）も同じ欄に書き足すので、読み込みが全部終わってから足す。
	// ※前は「隠されたら出し直す」見張りでやっていたが、設定を変えるたびに一瞬隠れてスクロールが上に戻ってしまったのでやめた
	if (typeof document !== 'undefined') {
		const addPop = () => setTimeout(() => {
			const grp = document.querySelector('.group[data-style~="pop"]');
			if (!grp) return;
			const list = grp.dataset.style.split(' ');
			for (const k of Object.keys(STYLES)) if (STYLES[k].kind === 'osc' && STYLES[k].look === 'pop' && !list.includes(k)) list.push(k);
			grp.dataset.style = list.join(' ');
			const cur = document.querySelector('.style-card.on');
			if (cur) grp.classList.toggle('hidden', !list.includes(cur.dataset.style));
		}, 0);
		if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addPop);
		else addPop();
	}

	// 6つの形を3つのスタイルで描き分ける（ネオンはいままでの描き方のまま）
	for (const key of STYLES.osc.themes) {
		const th = THEMES[key],
			neon = th.draw;
		th.styles = ['osc', 'oscPop', 'oscCool'];
		th.draw = function (ctx, w, h, audio, o, st, dt) {
			const lk = lookOf(o),
				f = lk === 'pop' ? POPD[key] : lk === 'cool' ? COOLD[key] : null;
			if (!f) return neon.call(this, ctx, w, h, audio, o, st, dt);
			GRID = o.ogrid !== false;
			const u = begin(ctx, w, h),
				W = WAVE.get(audio, o);
			f(ctx, w, h, audio, o, st, dt, u, W, W.arr);
			ctx.globalAlpha = 1;
		};
	}

	AV.OSC = { WAVE };
})(window.AV);
