/*
 * RealAudio - プラグインから届く本物の音の数値を、engine.js が使う形にする。
 * SimAudio と同じ項目（bins / bass / kick / onBeat / section など）を持つ。
 *
 * プラグインから届くデータ（avAudio イベント、約47回/秒）:
 *   b: 帯域ごとの強さ 0〜1000（96個、低音→高音、dBで圧縮済み）
 *   k: 低音（40〜130Hz）のエネルギー [dB]  … キックの検出用
 *   l: 全体の音量 [dB]                     … 曲の展開の判定用
 */
(function (global) {
	'use strict';

	const AV = global.AV;
	const BINS = 96;
	const SEC = {};
	for (const s of AV.SECTIONS) SEC[s.name] = s;

	const SILENT_DB = -55; // これより小さい音は「無音」
	const clamp01 = (x) => Math.max(0, Math.min(1, x));
	const ema = (cur, x, dt, tau) => cur + (x - cur) * (1 - Math.exp(-dt / tau));

	class RealAudio {
		constructor() {
			this.bins = new Float32Array(BINS);
			this.raw = new Float32Array(BINS);
			this.bass = this.mid = this.high = 0;
			this.gain = 1;
			this.paused = false;

			// キック
			this.kick = 0;
			this.onBeat = false;
			this.lastBeat = 0;
			this.beatLen = 0.476; // 拍の長さ（キックの間隔から推定。最初は126BPM相当）
			this.intervals = [];
			this.kickAvg = -60;
			this.kickHist = [];
			this.lastKickT = -99;
			this.lastRealKickT = -99; // 低音のキックとして見つけた最後の時刻
			// キックがない曲用：音全体の立ち上がり（スペクトルの増え方）
			this.prevB = null;
			this.fluxAvg = 0;
			this.fluxHist = [];

			// 曲の展開
			this.section = SEC.intro;
			this.sectionChanged = false;
			this.buildProgress = 0;
			this.energy = 0.4;
			this.short = null; // 直近1秒くらいの音量
			this.midTerm = null; // 直近5秒くらいの音量
			this.ref = null; // 最近の「一番盛り上がったときの音量」
			this.cand = null;
			this.candT = 0;
			this.secT = 0;

			this.ceil = 0.6; // 自動で音の大きさを合わせるための上限
			this.t = 0;
			this.pending = null;
			this.lastFrameT = 0;
			this.recvT = -99;
		}

		/* プラグインから届いたデータを預かる（解析は描画のタイミングで行う） */
		push(d) {
			if (d && Array.isArray(d.b) && d.b.length === BINS) this.pending = d;
		}

		update(dt, smooth = 0.4) {
			this.t += dt;
			this.onBeat = false;
			this.sectionChanged = false;

			const d = this.pending;
			this.pending = null;
			if (d) {
				const fdt = Math.min(0.25, Math.max(0.005, this.t - this.lastFrameT));
				this.lastFrameT = this.t;
				this.recvT = this.t;
				this.analyze(d, fdt);
			} else if (this.t - this.recvT > 0.3) {
				// 音が届かない（ソース未選択・停止中）→ 静かに下がっていく
				this.raw.fill(0);
				if (this.t - this.recvT > 1) this.setSection(SEC.intro);
			}

			// SimAudio と同じ「なめらかに近づく」動き
			const aUp = 1 - Math.exp(-dt / (0.012 + smooth * 0.09));
			const aDn = 1 - Math.exp(-dt / (0.3 + smooth * 0.1));
			for (let i = 0; i < BINS; i++) {
				const df = this.raw[i] - this.bins[i];
				this.bins[i] += df * (df > 0 ? aUp : aDn);
			}

			// キックの余韻：1拍でだいたい消える（engine.js の popBounce と同じ前提）
			this.kick *= Math.exp((-dt * 7) / this.beatLen);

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

		analyze(d, fdt) {
			const silent = d.l < SILENT_DB;

			// --- スペクトラム：曲ごとの音量差を自動で吸収する ---
			let fmax = 0;
			for (let i = 0; i < BINS; i++) fmax = Math.max(fmax, d.b[i] / 1000);
			if (fmax > this.ceil) this.ceil += (fmax - this.ceil) * 0.5;
			else this.ceil = ema(this.ceil, fmax, fdt, 8);
			this.ceil = Math.max(0.35, this.ceil);
			const g = this.gain;
			for (let i = 0; i < BINS; i++) {
				const x = clamp01((d.b[i] / 1000 / this.ceil - 0.18) / 0.82); // 底上げ分を引いてメリハリを出す
				this.raw[i] = silent ? 0 : clamp01(x * 0.95 * g);
			}

			// --- キック：低音が直前より急に大きくなった瞬間 ---
			const k = d.k;
			const hist = this.kickHist;
			const prevMin = hist.length ? Math.min(...hist) : k;
			hist.push(k);
			if (hist.length > 3) hist.shift();
			const sinceKick = this.t - this.lastKickT;
			const loudEnough = this.ref === null || k > this.ref - 30;
			const strength = k - this.kickAvg; // どれだけ急に大きくなったか（dB）
			let hit = !silent && loudEnough && strength > 2.5 && k - prevMin > 3 && sinceKick > 0.2;

			// 歌の「ぱ」「た」などの破裂音対策：テンポがはっきりしている曲では、
			// 拍のタイミング（または裏拍）から外れた弱い音は無視する
			if (hit && this.tempoSure() && sinceKick < this.beatLen * 2.5) {
				const ph = (sinceKick / this.beatLen) % 1; // 前のキックから何拍目か（小数部分）
				const offBeat = Math.min(ph, 1 - ph); // 拍からのずれ（0＝ちょうど拍）
				const offHalf = Math.abs(ph - 0.5); // 裏拍からのずれ
				if (!(offBeat < 0.18 || (offHalf < 0.12 && strength > 5) || strength > 9)) hit = false;
			}
			this.kickAvg = ema(this.kickAvg, k, fdt, 0.4);

			// キックがしばらく見つからない曲（ピアノ・アコースティック・lo-fiなど）では、
			// 音全体の立ち上がりで反応する
			let flux = 0;
			if (this.prevB) for (let i = 0; i < BINS; i++) flux += Math.max(0, d.b[i] - this.prevB[i]) / 1000;
			this.prevB = d.b.slice();
			const fh = this.fluxHist;
			fh.push(flux);
			if (fh.length > 3) fh.shift();
			if (hit) this.lastRealKickT = this.t;
			const noKick = this.t - this.lastRealKickT > 4;
			if (!hit && noKick && !silent && flux > this.fluxAvg * 2.2 + 1.2 && flux >= Math.max(...fh) && sinceKick > 0.25) hit = true;
			this.fluxAvg = ema(this.fluxAvg, flux, fdt, 0.6);

			if (hit) {
				if (sinceKick > 0.25 && sinceKick < 1.2) {
					this.intervals.push(sinceKick);
					if (this.intervals.length > 12) this.intervals.shift();
					const s = [...this.intervals].sort((a, b) => a - b);
					this.beatLen = Math.max(0.3, Math.min(1.0, s[s.length >> 1]));
				}
				this.lastKickT = this.t;
				this.onBeat = true;
				this.lastBeat++;
				this.kick = 1;
			}

			// --- 曲の展開：音量の「今」と「最近の最大」を比べる ---
			const L = silent ? SILENT_DB : d.l;
			if (this.short === null) {
				this.short = this.midTerm = L;
				// 最初は「この先もっと盛り上がる部分がある」と仮定する（一般的な曲のサビの音量くらい）
				this.ref = Math.max(L + 5, -16);
			}
			this.short = ema(this.short, L, fdt, 1.0);
			this.midTerm = ema(this.midTerm, L, fdt, 5.0);
			if (this.short > this.ref) this.ref = this.short;
			else this.ref -= 0.1 * fdt; // 静かな曲に変わったら、ゆっくり基準を下げる
			const rel = this.short - this.ref; // 0 に近いほど盛り上がっている
			const rising = this.short - this.midTerm;
			const kicking = this.t - this.lastKickT < 3;
			const cur = this.section.name;

			let c;
			if (silent) c = 'break';
			else if (kicking && rel > (cur === 'drop' ? -4 : -2)) c = 'drop';
			else if (rel < (cur === 'break' ? -6.5 : -8)) c = 'break';
			else if (rising > (cur === 'build' ? 0.4 : 1.2)) c = 'build';
			else c = 'intro';

			this.secT += fdt;
			if (c === cur) {
				this.cand = null;
				this.candT = 0;
			} else {
				if (c !== this.cand) {
					this.cand = c;
					this.candT = 0;
				}
				this.candT += fdt;
				const need = c === 'drop' ? 0.4 : 1.5; // サビはすぐ、それ以外は少し様子を見る
				const minStay = c === 'drop' ? 0 : 2.5; // 切り替わった直後は、すぐには戻らない
				if (this.candT >= need && this.secT >= minStay) this.setSection(SEC[c]);
			}

			this.buildProgress = this.section.name === 'build' ? ema(this.buildProgress, clamp01((rel + 8) / 6), fdt, 0.3) : 0;
			this.energy = ema(this.energy, silent ? 0 : clamp01(1 + rel / 12), fdt, 0.25);
		}

		// テンポがはっきりしているか（キックの間隔がそろっている）
		tempoSure() {
			const iv = this.intervals;
			if (iv.length < 6) return false;
			const s = [...iv].sort((a, b) => a - b);
			const q1 = s[Math.floor(s.length * 0.25)],
				q3 = s[Math.floor(s.length * 0.75)];
			return (q3 - q1) / this.beatLen < 0.15;
		}

		setSection(s) {
			if (s === this.section) return;
			this.section = s;
			this.sectionChanged = true;
			this.secT = 0;
			this.cand = null;
			this.candT = 0;
		}

		// count 本ぶんに並べ直す（SimAudio と同じ）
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

	AV.RealAudio = RealAudio;
})(window);
