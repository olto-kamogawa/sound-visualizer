/*
 * RealAudio - プラグインから届く本物の音の数値を、engine.js が使う形にする。
 * SimAudio と同じ項目（bins / bass / kick / onBeat / section など）を持つ。
 *
 * プラグインから届くデータ（avAudio イベント、音 1024サンプルごとに1つ。48kHzなら約47回/秒）:
 *   b: 帯域ごとの強さ 0〜1000（96個、低音→高音、dBで圧縮済み）
 *   k: 低音（40〜130Hz）のエネルギー [dB]  … キックの検出用
 *   l: 全体の音量 [dB]                     … 曲の展開の判定用
 *   t: その音の時刻 [秒]（届いたサンプル数から計算）
 * 音はOBSの中で 0.1秒ぶんずつなど、まとめて届くことがある。届いた時刻ではなく t を使って、
 * キックの間隔や拍の予測を正確に保つ（届き方のムラで反応がガタつかないように）。
 */
(function (global) {
	'use strict';

	const AV = global.AV;
	const BINS = 96;
	const SEC = {};
	for (const s of AV.SECTIONS) SEC[s.name] = s;

	const SILENT_DB = -55; // これより小さい音は「無音」
	// キックがない曲で「音の立ち上がり」を見るときの、音の高さごとの重み。
	// ハイハット・シンバル・歌の「さ」「し」のような高い音は、細かく鳴りっぱなしなのでリズムの手がかりにしにくい。
	// 1kHz までは全部、1〜4kHz でだんだん減らし、4kHz より上は 1割だけ数える
	const FLUX_W = Float32Array.from({ length: BINS }, (_, i) => {
		const f = 40 * Math.pow(400, i / (BINS - 1));
		if (f <= 1000) return 1;
		if (f >= 4000) return 0.1;
		return 1 - 0.9 * (Math.log(f / 1000) / Math.log(4));
	});
	const FLUX_WSUM = FLUX_W.reduce((a, b) => a + b, 0) / BINS; // 全部数えたときと同じ大きさにそろえる
	const clamp01 = (x) => Math.max(0, Math.min(1, x));
	const ema = (cur, x, dt, tau) => cur + (x - cur) * (1 - Math.exp(-dt / tau));

	// キックの高さの帯域（100Hzまでは全部、170Hzに向けてなめらかに弱める）と、キックで伸ばす高さ
	const KICK_TOP = 0.85;
	const KICK_SHAPE = Array.from({ length: BINS }, (_, i) => {
		const f = 40 * Math.pow(400, (i + 0.5) / BINS); // 帯域の並び（40Hz〜16kHz を対数で96等分）
		const t = Math.max(0, Math.min(1, (170 - f) / 70));
		return t * t * (3 - 2 * t);
	});
	const KICK_BINS = KICK_SHAPE.findIndex((v) => v === 0);

	class RealAudio {
		constructor() {
			this.bins = new Float32Array(BINS);
			this.raw = new Float32Array(BINS);
			this.bass = this.mid = this.high = 0;
			this.gain = 1;
			this.paused = false;

			// キック
			this.kick = 0;
			this.kickT = -99; // 最後に反応した時刻（画面の時計）
			this.onBeat = false;
			this.kickPower = 1; // 今のキックの強さ 0〜1（最近いちばん強いキック＝1）。反応の大きさに使う
			// 拍に合わせる：一定のテンポでキックが続く曲では、次の拍を予測して、拍ちょうどのタイミングで反応する。
			// 検出のゆらぎ（数十ms）や、拍の途中の紛らわしい音に左右されず、曲に「ノって」見えるようにする
			this.lock = { on: false, anchor: 0, period: 0.5, fired: 0, heard: 0, good: 0, off: 0 };
			this.lead = 0; // 予測した拍より少し早めに反応させる秒数（表示までの遅れを打ち消す用）
			this.lastBeat = 0;
			this.beatLen = 0.476; // 拍の長さ（キックの間隔から推定。最初は126BPM相当）
			this.intervals = [];
			this.kickAvg = -60;
			this.kickHist = [];
			this.kickPeak = -60; // 最近のキックの強さ（ゆっくり下がる）
			this.lastKickT = -99;
			this.lastRealKickT = -99; // 低音のキックとして見つけた最後の時刻
			// キックがない曲用：音全体の立ち上がり（スペクトルの増え方）
			this.prevB = null;
			this.fluxAvg = 0;
			this.fluxHist = [];
			this.fluxPeak = 0; // 最近いちばん強かった立ち上がり（だんだん下がる）

			// 曲の展開
			this.section = SEC.intro;
			this.sectionChanged = false;
			this.buildProgress = 0;
			this.energy = 0.4;
			this.fast = null; // 直近の音量（上がるときは速く追う）
			this.slow = null; // 直近6秒くらいの音量
			this.hi = null; // 最近いちばん盛り上がったときの音量
			this.lo = null; // 最近いちばん静かだったときの音量
			this.heard = 0; // 音が鳴っていた合計の秒数
			this.cand = null;
			this.candT = 0;
			this.secT = 0;

			this.ceil = 0.6; // 自動で音の大きさを合わせるための上限
			this.t = 0; // 画面の時計
			this.at = 0; // 解析中の音の時刻（画面の時計に合わせたもの）
			this.queue = [];
			this.lastA = null; // 前の音の時刻（t）
			this.off = null; // 音の時刻 → 画面の時計 のずれ
			this.lastFrameT = 0;
			this.recvT = -99;
		}

		/* プラグインから届いたデータを預かる（解析は描画のタイミングで行う） */
		push(d) {
			if (!d || !Array.isArray(d.b) || d.b.length !== BINS) return;
			this.queue.push(d);
			if (this.queue.length > 64) this.queue.shift();
		}

		update(dt, smooth = 0.4) {
			this.t += dt;
			this.onBeat = false;
			this.sectionChanged = false;

			const q = this.queue;
			this.queue = [];
			for (const d of q) {
				let fdt;
				const a = Number(d.t);
				if (isFinite(a) && this.lastA !== null && a > this.lastA && a - this.lastA < 0.5) {
					fdt = a - this.lastA;
					// 音の時刻を画面の時計に合わせる：いちばん早く届いたときのずれを基準にし、ゆっくり追従する
					const c = this.t - a;
					this.off = c < this.off ? c : this.off + (c - this.off) * Math.min(1, fdt / 20);
					this.at = Math.max(this.at, Math.min(this.t, a + this.off));
				} else {
					// 時刻が付いていない（古いプラグイン）・最初の1つ・音が途切れた後
					fdt = Math.min(0.25, Math.max(0.005, this.t - this.lastFrameT));
					if (isFinite(a)) this.off = this.t - a;
					this.at = this.t;
				}
				this.lastA = isFinite(a) ? a : null;
				this.lastFrameT = this.t;
				this.recvT = this.t;
				this.analyze(d, fdt);
			}
			if (!q.length && this.t - this.recvT > 0.3) {
				// 音が届かない（ソース未選択・停止中）→ 静かに下がっていく
				this.lastA = null;
				this.raw.fill(0);
				if (this.t - this.recvT > 1) this.setSection(SEC.intro);
			}

			this.tickLock();

			// SimAudio と同じ「なめらかに近づく」動き
			// キックの高さ（〜130Hz）は、キックの瞬間に毎回ほぼ同じ高さまで伸ばす。
			// この高さはベースの音程（どの音を弾いているか）でも大きさが変わるので、そのままだと
			// キックのたびに伸び方がばらつき、「だんだん鈍くなってまた戻る」ように見えるため
			const aUp = 1 - Math.exp(-dt / (0.012 + smooth * 0.09));
			const aDn = 1 - Math.exp(-dt / (0.3 + smooth * 0.1));
			// キックから 0.09秒は高さを保ち（バーが伸びきるまで）、そのあと 0.12秒くらいで引く
			const ks = this.t - this.kickT;
			const kb = ks < 0 ? 0 : KICK_TOP * (0.75 + 0.25 * this.kickPower) * (ks < 0.09 ? 1 : Math.exp(-(ks - 0.09) / 0.12));
			for (let i = 0; i < BINS; i++) {
				const target = i < KICK_BINS ? Math.max(this.raw[i], kb * KICK_SHAPE[i]) : this.raw[i];
				const df = target - this.bins[i];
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
			const sinceKick = this.at - this.lastKickT;
			const loudEnough = this.hi === null || k > this.hi - 30;
			const strength = k - this.kickAvg; // どれだけ急に大きくなったか（dB）
			// ベースの音の切り替わりとキックを見分ける：キックは鳴った瞬間に最近のキックと同じくらい強く跳ね上がるが、
			// ベースの音は切り替わっても、それより数dB低いところで止まる
			this.kickPeak = Math.max(k, this.kickPeak - 3 * fdt);
			const kickLike = k > this.kickPeak - 5;
			let hit = !silent && loudEnough && kickLike && strength > 2.5 && k - prevMin > 3 && sinceKick > 0.2;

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
			if (this.prevB) for (let i = 0; i < BINS; i++) flux += (FLUX_W[i] * Math.max(0, d.b[i] - this.prevB[i])) / 1000;
			flux /= FLUX_WSUM;
			this.prevB = d.b.slice();
			const fh = this.fluxHist;
			fh.push(flux);
			if (fh.length > 3) fh.shift();
			if (hit) this.lastRealKickT = this.at;
			const noKick = this.at - this.lastRealKickT > 4;
			// 歌や細かい音の立ち上がりまで拾わないよう、最近の強い立ち上がりの 75%以上あるものだけにする
			this.fluxPeak = Math.max(flux, this.fluxPeak * Math.exp(-fdt / 3));
			if (!hit && noKick && !silent && flux > this.fluxAvg * 2.2 + 1.2 && flux >= Math.max(...fh) && flux > this.fluxPeak * 0.75 && sinceKick > 0.3) hit = true;
			this.fluxAvg = ema(this.fluxAvg, flux, fdt, 0.6);

			if (hit) {
				if (sinceKick > 0.25 && sinceKick < 1.2) {
					this.intervals.push(sinceKick);
					if (this.intervals.length > 12) this.intervals.shift();
					const s = [...this.intervals].sort((a, b) => a - b);
					this.beatLen = Math.max(0.3, Math.min(1.0, s[s.length >> 1]));
				}
				this.lastKickT = this.at;
				// 強さ：最近いちばん強いキックと比べてどのくらいか（キックがない曲の立ち上がりは中くらい）
				const power = this.lastRealKickT === this.at ? Math.max(0.35, Math.min(1, 1 - (this.kickPeak - k) / 10)) : 0.7;
				this.detected(power);
			}

			// --- 曲の展開：その曲の「静かなとき〜盛り上がったとき」の幅の中で、今どのあたりかを見る ---
			// 曲によって音量の差は 2〜3dB しかないこともあるので、決まったdBではなく、その曲の幅に合わせて判定する
			const L = silent ? SILENT_DB : d.l;
			if (this.fast === null) {
				this.fast = this.slow = this.hi = this.lo = L;
			}
			// 速い平均：上がるときはすぐ（サビの入りを逃さない）、下がるときはゆっくり
			this.fast = ema(this.fast, L, fdt, L > this.fast ? 0.25 : 0.8);
			this.slow = ema(this.slow, L, fdt, 6.0);
			if (!silent) {
				this.heard += fdt;
				// 最近いちばん大きかった音量・小さかった音量（ゆっくり今の音量に寄っていく）
				this.hi = this.fast > this.hi ? this.fast : this.hi - 0.025 * fdt;
				this.lo = this.fast < this.lo ? this.fast : this.lo + 0.025 * fdt;
			}
			const contrast = this.hi - this.lo;
			const range = Math.max(3, contrast);
			// 0＝その曲の静かなところ、1＝いちばん盛り上がったところ。
			// まだ静かな所と盛り上がった所の差が見えていない（ずっと同じ音量）うちは、真ん中（0.5）として扱う
			const pos = contrast < 2 ? 0.5 : clamp01((this.fast - this.lo) / range);
			const jump = this.fast - this.slow; // 直近で急に大きくなったか（dB）
			const learned = this.heard > 10; // 曲の幅がある程度わかったか
			const kickNow = this.at - this.lastRealKickT < 0.7;
			const kicking = this.at - this.lastRealKickT < 3;
			const noKickSong = this.at - this.lastRealKickT > 20; // 盛り上がり部分でキックが抜けるのとは区別する
			const cur = this.section.name;

			let c;
			if (silent) c = 'break';
			// キックのない曲（ピアノ・アコースティックなど）は、音量だけでサビを判断する
			else if (cur === 'drop' ? pos > 0.45 || (!learned && jump > -2) : (learned && (kicking || noKickSong) && pos > (noKickSong ? 0.8 : 0.72)) || (kickNow && jump > 2.5 && pos > 0.55)) c = 'drop';
			else if (learned && pos < (cur === 'break' ? 0.3 : 0.18)) c = 'break';
			else if (jump > (cur === 'build' ? 0.4 : 1.0)) c = 'build';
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
				// サビに入るのはすぐ。サビから出るのと、ほかの切り替えは少し様子を見る
				const need = c === 'drop' ? 0.12 : cur === 'drop' ? 1.0 : 1.2;
				const minStay = c === 'drop' ? 0 : 2.0;
				if (this.candT >= need && this.secT >= minStay) this.setSection(SEC[c]);
			}

			this.buildProgress = this.section.name === 'build' ? ema(this.buildProgress, clamp01((pos - 0.3) / 0.45), fdt, 0.3) : 0;
			this.energy = ema(this.energy, silent ? 0 : 0.3 + 0.7 * pos, fdt, 0.25);
		}

		// キックを見つけたとき：拍に合っていれば拍の予測を合わせ直し、反応はまだなら今出す
		detected(power) {
			const L = this.lock;
			const P = this.beatLen;
			if (L.on) {
				const n = Math.round((this.at - L.anchor) / L.period);
				const e = this.at - (L.anchor + n * L.period);
				if (Math.abs(e) < 0.16 * L.period) {
					// 拍に合っている：予測を少しだけ寄せる（急に跳ばないように半分）
					L.anchor += n * L.period + e * 0.5;
					L.period = L.period * 0.9 + P * 0.1;
					L.fired -= n;
					L.heard = 0;
					L.off = 0;
					this.kickPower = power;
					if (L.fired < 0) this.fire(power); // 予測より先に聞こえた → 今出して、その拍は済みにする
					L.fired = Math.max(L.fired, 0);
				} else if (++L.off >= 6) {
					L.on = false; // 拍の途中ばかり → リズムが変わったので、予測をやめる
				}
				return;
			}
			this.fire(power);
			// 一定の間隔で続いたら、拍の予測を始める
			const since = this.at - (L.lastT || -99);
			L.lastT = this.at;
			const r = since / P;
			if (this.tempoSure() && Math.abs(r - Math.round(r)) < 0.1 && Math.round(r) >= 1) L.good++;
			else L.good = 0;
			if (L.good >= 4) Object.assign(L, { on: true, anchor: this.at, period: P, fired: 0, heard: 0, off: 0 });
		}

		// 反応を出す
		fire(power) {
			this.onBeat = true;
			this.lastBeat++;
			this.kick = 1;
			// 低音のバーを伸ばすのは、本物のキック（と、キックで作った拍の予測）のときだけ。
			// 声などの音の立ち上がりで反応したときは伸ばさない
			if (this.lastRealKickT === this.at || this.lock.on) this.kickT = this.t;
			this.kickPower = power;
		}

		// 毎フレーム：拍の予測の時刻になったら反応する。キックが2拍続けて聞こえなければ予測をやめる
		tickLock() {
			const L = this.lock;
			if (!L.on) return;
			const next = L.anchor + (L.fired + 1) * L.period;
			if (this.t >= next - this.lead) {
				L.fired++;
				if (++L.heard > 2) {
					L.on = false;
					L.good = 0;
					return;
				}
				this.fire(this.kickPower);
			}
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
