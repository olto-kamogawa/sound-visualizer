/*
 * 開発用の試作：GPU（WebGL2）で描く仕上げ
 *
 * 本番の描画エンジン（engine.js）はそのまま使い、このファイルで「GPUで描く層」を重ねる。
 *  ・ネオン・オシロ：2Dで描いたくっきりした絵に、GPUで本物の光のにじみ（ブルーム）をかける
 *  ・泡：泡・管・枠・オービットの泡を、GPUで1点ずつ計算して描く（膜の干渉の色、窓の映り込み、ぷるんと揺れる形）
 * WebGL2 が使えないとき・小さいプレビュー・画質「軽い」のときは、今までの描き方のまま。
 *
 * しくみ：描画先の2Dキャンバスのすぐ上に、同じ大きさのGPU用キャンバスを重ねる。
 */
(function (AV) {
	'use strict';
	const TAU = Math.PI * 2;

	// ---------------------------------------------------------------- シェーダー
	const QUAD_VS = `#version 300 es
	in vec2 p; out vec2 uv; void main(){ uv = p*0.5+0.5; gl_Position = vec4(p,0.,1.); }`;
	const DOWN_FS = `#version 300 es
	precision highp float; in vec2 uv; out vec4 o; uniform sampler2D t; uniform vec2 px;
	void main(){ // 13点で縮める（ちらつきにくい縮め方）
		vec4 a=texture(t,uv+px*vec2(-2,2)),b=texture(t,uv+px*vec2(0,2)),c=texture(t,uv+px*vec2(2,2));
		vec4 d=texture(t,uv+px*vec2(-2,0)),e=texture(t,uv),f=texture(t,uv+px*vec2(2,0));
		vec4 g=texture(t,uv+px*vec2(-2,-2)),h=texture(t,uv+px*vec2(0,-2)),i=texture(t,uv+px*vec2(2,-2));
		vec4 j=texture(t,uv+px*vec2(-1,1)),k=texture(t,uv+px*vec2(1,1)),l=texture(t,uv+px*vec2(-1,-1)),m=texture(t,uv+px*vec2(1,-1));
		o = e*0.125 + (a+c+g+i)*0.03125 + (b+d+f+h)*0.0625 + (j+k+l+m)*0.125; }`;
	const UP_FS = `#version 300 es
	precision highp float; in vec2 uv; out vec4 o; uniform sampler2D t; uniform sampler2D base; uniform vec2 px;
	void main(){ // 9点のテントで広げながら、1段大きい絵に重ねる
		vec4 s = texture(t,uv)*4.
			+ (texture(t,uv+px*vec2(-1,0))+texture(t,uv+px*vec2(1,0))+texture(t,uv+px*vec2(0,-1))+texture(t,uv+px*vec2(0,1)))*2.
			+ texture(t,uv+px*vec2(-1,-1))+texture(t,uv+px*vec2(1,-1))+texture(t,uv+px*vec2(-1,1))+texture(t,uv+px*vec2(1,1));
		o = texture(base,uv) + s/16.; }`;
	const BLOOM_FS = `#version 300 es
	precision highp float; in vec2 uv; out vec4 o; uniform sampler2D src; uniform sampler2D bloom; uniform float strength;
	void main(){
		vec4 s = texture(src,uv); vec4 b = texture(bloom,uv)*strength;
		vec3 c = s.rgb + b.rgb*(1.0 - 0.75*s.a);      // にじみは主に線の外側へ（線の色は保つ）
		c = mix(c, vec3(1.0), s.a*0.15);              // 線の芯だけ、ほんのり白っぽく（ネオン管らしさ）
		c = mix(c, 0.85 + 0.15*(1.0-exp(-(c-0.85)/0.15)), step(0.85, c)); // 明るすぎるところだけ、やわらかく頭打ち
		float a = clamp(max(s.a, max(c.r,max(c.g,c.b))),0.,1.); // 透明な背景（OBSの上）でもそのまま使える
		o = vec4(min(c, vec3(a)), a); }`;

	// グリッチ（2026/12/06）：2Dの絵を、色ずれ・行ごとのズレ・ゆがみ・走査線・ノイズで乱す。g＝乱れの強さ（キックで1）
	// sc＝見本（高さ340px）からの倍率。ズレの幅や帯の高さを画面の大きさに合わせる
	const GLITCH_FS = `#version 300 es
	precision highp float; in vec2 uv; out vec4 o;
	uniform sampler2D t; uniform float g, time, fr, sc, ns; uniform vec2 res; uniform vec3 cA, cB;
	float h(float n){ return fract(sin(n)*43758.5453); }
	void main(){
		// ns＝ノイズの強さ（設定 gnoise。0 で乱れなし、1 が標準、2 で倍）。G＝キックの乱れ、B＝ふだんの乱れ
		float G = g*ns, B = min(ns, 1.5), B1 = min(ns, 1.);
		float ypx = (1.-uv.y)*res.y;
		float wave = (sin(ypx*0.09/sc + time*7.)*(0.45*B+G*4.) + sin(ypx*0.017/sc - time*2.3)*G*7.)*sc;   // ゆるい波のゆがみ
		float bh = (4.+8.*h(fr*1.7))*sc; float row = floor(ypx/bh); float r = h(row*13.1+fr*7.3);      // 行ごとのズレ
		float shift = r > 1.-0.35*G ? (h(row*3.7+fr)-0.5)*90.*G*sc : 0.;
		vec2 u = uv + vec2((wave+shift)/res.x, 0.);
		float off = (1.5*B+G*11.)*sc/res.x;                                                           // 色ずれ
		vec4 cg = texture(t,u), cr = texture(t,u-vec2(off,0.)), cb = texture(t,u+vec2(off,G*2.*sc/res.y));
		vec3 col = cg.rgb + (1.-cg.a)*(cA*cr.a + cB*cb.a)*.85;
		float a = max(cg.a, max(cr.a,cb.a)*.75);
		float sl = mod(floor(gl_FragCoord.y/max(1.,floor(sc*0.6+0.5))), 3.) < 1. ? 1.-0.38*B1 : 1.;        // 走査線
		float sy = fract(time*0.5)*res.y*1.4 - res.y*0.2; col += vec3(.55*B1)*a*exp(-pow((ypx-sy)/(18.*sc),2.)); // 流れる光の帯
		float n = h(dot(floor(gl_FragCoord.xy/vec2(2.,1.)), vec2(12.9898,78.233)) + fr*0.618);       // 細かいノイズ
		col += (n-.5)*(.12*B+.5*G)*a;
		float bx = floor(gl_FragCoord.x/(24.*sc)), by = floor(ypx/(4.*sc)); float hb = h(bx*7.1+by*31.7+fr*3.3); // キックの瞬間の色の四角
		if (hb > 1.-0.03*G && a > 0.05) col = mix(col, (h(hb*9.) > .5 ? cB : cA)*a, .7);
		col = clamp(col*sl, 0., 1.); a = clamp(a*sl, 0., 1.);
		o = vec4(min(col, vec3(a)), a); }`;

	// 泡の図形：1つの図形ごとに四角い範囲を描き、その中を1点ずつ計算する（重なる分だけ計算するので軽い）
	const SHAPE_VS = `#version 300 es
	in vec2 corner;
	in vec4 a0; in vec4 a1; in vec4 a2; in vec4 a3; in vec4 a4;
	uniform vec2 res;
	out vec2 pos; flat out vec4 v0; flat out vec4 v1; flat out vec4 v2; flat out vec4 v3; flat out vec4 v4;
	void main(){
		vec4 bb; float m = 3.0;
		int ty = int(a0.x+0.5);
		if (ty==0) bb = vec4(a1.xy - a1.z*1.15 - m, a1.xy + a1.z*1.15 + m);         // 円（揺れの分だけ広め）
		else if (ty==3) bb = vec4(a1.xy - (a1.z+a1.w)*1.1 - m, a1.xy + (a1.z+a1.w)*1.1 + m); // オービット
		else bb = vec4(a1.xy - m, a1.xy + a1.zw + m);                                // 管・枠（左上と幅・高さ）
		pos = mix(bb.xy, bb.zw, corner);
		v0=a0; v1=a1; v2=a2; v3=a3; v4=a4;
		gl_Position = vec4(pos.x/res.x*2.-1., 1.-pos.y/res.y*2., 0., 1.);
	}`;
	const SHAPE_FS = `#version 300 es
	precision highp float;
	in vec2 pos; flat in vec4 v0; flat in vec4 v1; flat in vec4 v2; flat in vec4 v3; flat in vec4 v4;
	uniform float time; uniform sampler2D radii;
	out vec4 o;
	float h21(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
	float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
		return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
	float fbm(vec2 p){ float s=0.,a=.5; for(int i=0;i<4;i++){ s+=vn(p)*a; p*=2.03; a*=.5; } return s; }
	float sdRoundBox(vec2 p, vec2 b, float r){ vec2 q=abs(p)-b+r; return length(max(q,0.))+min(max(q.x,q.y),0.)-r; }
	// 角丸四角の外向きの向き：角を縁の幅で丸めて考えるので、角でも向きがなめらかに回る
	vec2 gBox(vec2 p, vec2 b, float r){ r=min(r,min(b.x,b.y)); vec2 q=max(abs(p)-b+r, vec2(1e-4)); vec2 sg=vec2(p.x<0.?-1.:1., p.y<0.?-1.:1.); return sg*normalize(q); }
	void main(){
		int ty = int(v0.x+0.5);
		float seed=v0.y, hw=v0.z, cr=v0.w;
		float pulse=v2.x, wph=v2.y, lv=v2.z, alpha=v2.w;
		vec2 c; float sd; vec2 q; vec2 g; float clr = 1.;
		if (ty==0) {          // 円：輪郭がわずかに波打つ（キックでぷるん）
			c=v1.xy; float r=v1.z; vec2 d=pos-c; float th=atan(d.y,d.x);
			float rr = r*(1. + pulse*(0.045*sin(3.*th+wph) + 0.025*sin(5.*th-1.3*wph)) + 0.012*sin(2.*th+time*1.7+seed*9.));
			sd = length(d)-rr; hw = rr; q = d/rr;
			g = d/max(length(d),1e-4);
		} else if (ty==1) {   // 管（縦のバー）：角を丸めた縦長の四角
			vec2 hs=v1.zw*0.5; c=v1.xy+hs; vec2 d=pos-c;
			sd = sdRoundBox(d, hs, min(cr, min(hs.x,hs.y))); hw = hs.x; q = vec2(d.x/hs.x, 1.5*d.y/max(hs.y,1.));
			g = gBox(d, hs, hw);
		} else if (ty==2) {   // 枠：大きな角丸の四角（縁の近くだけ泡の膜）
			vec2 hs=v1.zw*0.5; c=v1.xy+hs; vec2 d=pos-c;
			float wob = (pulse*0.004 + lv*0.003)*sin(atan(d.y,d.x)*7.+wph)*min(hs.x,hs.y);
			sd = sdRoundBox(d, hs, cr) - wob; q = d/min(hs.x,hs.y);
			g = gBox(d, hs, max(cr, hw));
		} else {              // オービット：外周の半径を、角度ごとに音で変える
			c=v1.xy; vec2 d=pos-c; float th=atan(d.y,d.x);
			// 半径は隣り合う2つを自分で混ぜて、なめらかな外周にする
			int K = textureSize(radii,0).x; float u = fract(th/6.28318+1.0)*float(K) - 0.5;
			int i0 = int(floor(u)); float fu = u - floor(u);
			float R = mix(texelFetch(radii, ivec2((i0+K)%K,0),0).r, texelFetch(radii, ivec2((i0+1+K)%K,0),0).r, fu);
			sd = length(d)-R; hw = v1.z*0.6; q = d/v1.z;
			g = d/max(length(d),1e-4);
			// 透明にする範囲（cr：外周に対する割合。0なら今まで通り）：真ん中から、そこまでを完全に透明にする
			if (cr > 0.) clr = smoothstep(cr, cr + 0.08, length(d)/R);
		}
		float aa = clamp(0.5 - sd/max(fwidth(sd),1e-3), 0., 1.);
		if (aa<=0.) discard;
		// 丸み：縁からの深さで、表面の向きを決める（縁ほど横を向く）
		float e = 1.0 - clamp(-sd/hw, 0., 1.);
		// 表面の向き（横方向）は図形ごとに式で求める（画面の微分だと角やつなぎ目で乱れるため）
		float z = sqrt(max(0., 1.-e*e));
		vec3 n = normalize(vec3(g*e, z));
		// 膜の厚さ（ナノメートル）：うず巻くむら＋下ほど厚い。時間とともに流れる
		vec2 fp = q*1.6 + vec2(seed*7.1, seed*3.3);
		vec2 w = vec2(fbm(fp+vec2(0.,time*.12)), fbm(fp+vec2(5.2,1.3)-vec2(time*.09,0.)));
		float thick = 320. + 330.*fbm(fp+2.6*w+vec2(time*.05,0.)) + 200.*clamp(q.y,-1.5,1.5);
		// 干渉の色（赤・緑・青の波長ごとに、強め合う・打ち消し合う）
		float ct = sqrt(max(0., 1.-(1.-z*z)/1.77));
		vec3 film = 0.5-0.5*cos(6.2832*2.*1.33*thick*ct/vec3(650.,532.,450.));
		// 色をメイン・サブに寄せる（左上ほどメイン、右下ほどサブ）
		float gg = clamp(0.5+0.45*dot(normalize(n.xy+1e-4), vec2(0.7071))*min(1.,e*1.5), 0., 1.);
		vec3 pal = mix(v3.rgb, v4.rgb, gg);
		vec3 fc = mix(film, pal*(0.55+0.9*dot(film,vec3(.333))), v3.a);
		// 縁ほど光をよく映す
		float F = 0.025 + 0.975*pow(e, 2.6);
		// 映り込み：反射の向きを1点ずつ計算し、左上の窓（桟で4つに区切られた明るい面）と右下の小さな光を映す
		vec3 r = reflect(vec3(0.,0.,-1.), n);
		vec2 wc = r.xy - vec2(-0.5,-0.55);
		float win = smoothstep(0.24,0.2,abs(wc.x))*smoothstep(0.24,0.2,abs(wc.y));
		win *= smoothstep(0.0,0.025,abs(wc.x))*smoothstep(0.0,0.025,abs(wc.y));
		float sp2 = smoothstep(0.1,0.06,length(r.xy-vec2(0.55,0.5)))*0.45;
		float sky = 0.12 + 0.25*clamp(-r.y,0.,1.);
		float spec = (win*0.95+sp2)*(0.25+0.75*smoothstep(0.,0.6,e+0.3));
		vec3 rgb = fc*F*(0.9+0.6*lv+sky*0.5) + vec3(spec); // 正面を向いた所（真ん中）はほとんど映さない
		float a = clamp(F*(0.85+0.4*lv) + spec*0.9 + 0.015, 0., 1.);
		float k = aa*alpha*clr;
		o = vec4(rgb*k, a*k); // 色はあらかじめ濃さを掛けた形（重ね方をそろえる）
	}`;

	// ---------------------------------------------------------------- GPUの準備
	// キックで光を強める量（0〜1）。点滅をおさえる＝0、キックで光る強さ（kflash）0〜1 でそのぶん弱める（2026-12-07）
	function kickGlow(o, audio) {
		if (o.calm) return 0;
		const kf = o.kflash == null ? 1 : o.kflash;
		return Math.min(1, audio.kick || 0) * Math.min(1, kf);
	}
	function program(gl, vs, fs, attrs) {
		const p = gl.createProgram();
		for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
			const sh = gl.createShader(type);
			gl.shaderSource(sh, src);
			gl.compileShader(sh);
			if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
			gl.attachShader(p, sh);
		}
		(attrs || ['p']).forEach((a, i) => gl.bindAttribLocation(p, i, a));
		gl.linkProgram(p);
		if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
		return p;
	}
	function target(gl, w, h) {
		const t = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, t);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
		for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
		const f = gl.createFramebuffer();
		gl.bindFramebuffer(gl.FRAMEBUFFER, f);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
		return { t, f, w, h };
	}

	// 描画先の2Dキャンバス1枚ごとに、上に重ねるGPU用キャンバスを1枚
	class Layer {
		constructor(base) {
			this.base = base;
			const c = (this.canvas = document.createElement('canvas'));
			c.className = 'av-gl';
			c.style.cssText = 'position:absolute;pointer-events:none;display:none';
			base.insertAdjacentElement('afterend', c);
			const parent = base.parentElement;
			if (parent && getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
			const gl = (this.gl = c.getContext('webgl2', { premultipliedAlpha: true, alpha: true, antialias: false }));
			if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('WebGL2 が使えません');
			const quad = gl.createBuffer();
			gl.bindBuffer(gl.ARRAY_BUFFER, quad);
			gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
			this.quad = quad;
			this.pDown = program(gl, QUAD_VS, DOWN_FS);
			this.pUp = program(gl, QUAD_VS, UP_FS);
			this.pBloom = program(gl, QUAD_VS, BLOOM_FS);
			this.pGlitch = program(gl, QUAD_VS, GLITCH_FS);
			this.pShape = program(gl, SHAPE_VS, SHAPE_FS, ['corner', 'a0', 'a1', 'a2', 'a3', 'a4']);
			this.src = gl.createTexture();
			gl.bindTexture(gl.TEXTURE_2D, this.src);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
			// オービットの外周（角度ごとの半径）を渡す細長い絵
			this.radii = gl.createTexture();
			gl.bindTexture(gl.TEXTURE_2D, this.radii);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); // 小数の絵は、なめらかに引けない環境があるため
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, 1, 1, 0, gl.RED, gl.FLOAT, new Float32Array([0]));
			this.cornerBuf = gl.createBuffer();
			gl.bindBuffer(gl.ARRAY_BUFFER, this.cornerBuf);
			gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
			this.instBuf = gl.createBuffer();
			this.shapes = [];
			this.levels = [];
			this.W = this.H = 0;
		}
		place() {
			// 2Dキャンバスとぴったり同じ位置・大きさに
			const b = this.base,
				c = this.canvas;
			c.style.left = b.offsetLeft + 'px';
			c.style.top = b.offsetTop + 'px';
			c.style.width = b.offsetWidth + 'px';
			c.style.height = b.offsetHeight + 'px';
			const W = b.width,
				H = b.height;
			if (W !== this.W || H !== this.H) {
				c.width = this.W = W;
				c.height = this.H = H;
				this.levels = [];
				let w = W,
					h = H;
				for (let i = 0; i < 6; i++) {
					w = Math.max(1, w >> 1);
					h = Math.max(1, h >> 1);
					this.levels.push({ d: target(this.gl, w, h), u: target(this.gl, w, h) });
				}
			}
		}
		show(on) {
			this.canvas.style.display = on ? 'block' : 'none';
		}
		pass(prog, fb, w, h, tex, uni) {
			const gl = this.gl;
			gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
			gl.viewport(0, 0, w, h);
			gl.useProgram(prog);
			gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
			gl.enableVertexAttribArray(0);
			gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
			tex.forEach(([name, t], i) => {
				gl.activeTexture(gl.TEXTURE0 + i);
				gl.bindTexture(gl.TEXTURE_2D, t);
				gl.uniform1i(gl.getUniformLocation(prog, name), i);
			});
			for (const k in uni) {
				const v = uni[k],
					loc = gl.getUniformLocation(prog, k);
				Array.isArray(v) ? gl.uniform2f(loc, v[0], v[1]) : gl.uniform1f(loc, v);
			}
			gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
		}
		// ネオン：2Dの絵を受け取り、光のにじみをかけて表示する
		bloom(strength) {
			const gl = this.gl;
			this.place();
			gl.disable(gl.BLEND);
			gl.bindTexture(gl.TEXTURE_2D, this.src);
			gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
			gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.base);
			let prev = this.src,
				pw = this.W,
				ph = this.H;
			for (const L of this.levels) {
				this.pass(this.pDown, L.d.f, L.d.w, L.d.h, [['t', prev]], { px: [1 / pw, 1 / ph] });
				prev = L.d.t;
				pw = L.d.w;
				ph = L.d.h;
			}
			let cur = this.levels[this.levels.length - 1].d;
			for (let i = this.levels.length - 2; i >= 0; i--) {
				const L = this.levels[i];
				this.pass(this.pUp, L.u.f, L.u.w, L.u.h, [['t', cur.t], ['base', L.d.t]], { px: [1 / cur.w, 1 / cur.h] });
				cur = L.u;
			}
			this.pass(this.pBloom, null, this.W, this.H, [['src', this.src], ['bloom', cur.t]], { strength: strength / this.levels.length });
		}
		// グリッチ：2Dの絵を受け取り、乱れをかけて表示する
		glitch(g, time, fr, c1, c2, ns = 1) {
			const gl = this.gl;
			this.place();
			gl.disable(gl.BLEND);
			gl.bindTexture(gl.TEXTURE_2D, this.src);
			gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
			gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.base);
			const p = this.pGlitch;
			gl.useProgram(p);
			const U = (n) => gl.getUniformLocation(p, n);
			gl.uniform3f(U('cA'), c1[0] / 255, c1[1] / 255, c1[2] / 255);
			gl.uniform3f(U('cB'), c2[0] / 255, c2[1] / 255, c2[2] / 255);
			this.pass(p, null, this.W, this.H, [['t', this.src]], { g, time, fr, ns, sc: Math.min(this.W, this.H) / 340, res: [this.W, this.H] });
		}
		// 泡：図形をためて、まとめて描く
		begin() {
			this.shapes.length = 0;
			this.radiiData = null;
		}
		add(type, seed, hw, cr, g, x, col1, col2, tint) {
			this.shapes.push(type, seed, hw, cr, g[0], g[1], g[2], g[3], x[0], x[1], x[2], x[3], col1[0] / 255, col1[1] / 255, col1[2] / 255, tint, col2[0] / 255, col2[1] / 255, col2[2] / 255, 0);
		}
		setRadii(arr) {
			this.radiiData = arr;
		}
		flush(time) {
			const gl = this.gl;
			this.place();
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, this.W, this.H);
			gl.clearColor(0, 0, 0, 0);
			gl.clear(gl.COLOR_BUFFER_BIT);
			const n = this.shapes.length / 20;
			if (!n) return;
			gl.useProgram(this.pShape);
			gl.enable(gl.BLEND);
			gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
			gl.bindBuffer(gl.ARRAY_BUFFER, this.cornerBuf);
			gl.enableVertexAttribArray(0);
			gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
			gl.vertexAttribDivisor(0, 0);
			gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
			gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.shapes), gl.DYNAMIC_DRAW);
			for (let i = 0; i < 5; i++) {
				gl.enableVertexAttribArray(1 + i);
				gl.vertexAttribPointer(1 + i, 4, gl.FLOAT, false, 80, i * 16);
				gl.vertexAttribDivisor(1 + i, 1);
			}
			if (this.radiiData) {
				gl.activeTexture(gl.TEXTURE0);
				gl.bindTexture(gl.TEXTURE_2D, this.radii);
				gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, this.radiiData.length, 1, 0, gl.RED, gl.FLOAT, this.radiiData);
				gl.uniform1i(gl.getUniformLocation(this.pShape, 'radii'), 0);
			}
			gl.uniform2f(gl.getUniformLocation(this.pShape, 'res'), this.W, this.H);
			gl.uniform1f(gl.getUniformLocation(this.pShape, 'time'), time);
			gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
			for (let i = 0; i < 5; i++) gl.vertexAttribDivisor(1 + i, 0);
			gl.disable(gl.BLEND);
		}
	}

	// ---------------------------------------------------------------- Renderer への組み込み
	const GL = {
		ok: !!(typeof document !== 'undefined' && document.createElement('canvas').getContext('webgl2')),
		layer: null, // いま描いている Renderer の重ねるキャンバス（泡の描画から使う）
		time: 0,
		// GPUで描くかどうか：使えて、画質が「軽い」でなく、キャンバスが十分大きいとき
		use(r) {
			if (!GL.ok || r.opts.quality === 'low' || r.glFailed) return false;
			if (r.canvas.width < 480) return false; // 小さいプレビューは今の描き方のまま（GPUの数を増やしすぎない）
			return ['neon', 'awa', 'osc', 'glitch', 'seiza'].includes(r.opts.style);
		},
		layerOf(r) {
			if (!r.glLayer) {
				try {
					r.glLayer = new Layer(r.canvas);
				} catch (e) {
					r.glFailed = true;
					console.warn('[sound-visualizer] GPUの描画を使えないので、今の描き方にします:', e.message);
					return null;
				}
			}
			return r.glLayer;
		},
	};
	const frame0 = AV.Renderer.prototype.frame;
	AV.Renderer.prototype.frame = function (dt) {
		const use = GL.use(this);
		const layer = use ? GL.layerOf(this) : null;
		if (!layer) {
			if (this.glLayer) this.glLayer.show(false);
			this.canvas.style.opacity = '';
			GL.layer = null;
			return frame0.call(this, dt);
		}
		GL.time += dt;
		if (this.opts.style === 'glitch') {
			// グリッチ：形だけ2Dで描き、乱れはGPUで。キックで強くなり、すっと戻る
			GL.layer = null;
			frame0.call(this, dt);
			const k = this.audio.kick || 0;
			this.glAmt = Math.max(k, (this.glAmt || 0) * Math.pow(0.02, dt));
			this.glFr = (this.glFr || 0) + 1;
			const hx = (c) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
			const c1 = hx(this.opts.color1),
				c2 = this.opts.cfill === 'solid' ? c1 : hx(this.opts.color2);
			layer.glitch(this.glAmt, GL.time, this.glFr % 997, c1, c2, (this.opts.gnoise == null ? 1 : this.opts.gnoise) * 0.5); // つまみの1（標準）＝見本の半分の乱れ、2（最大）＝見本どおり（2026/12/06 OLTO）
			this.canvas.style.opacity = '0';
			layer.show(true);
		} else if (this.opts.style === 'seiza') {
			// 星座：星と線を2Dで描き、GPUで光のにじみをかける（ネオンより控えめ）
			GL.layer = null;
			frame0.call(this, dt);
			const glow = this.opts.glow == null ? 1 : this.opts.glow;
			const kick = kickGlow(this.opts, this.audio); // 点滅をおさえる・キックで光る強さ 0 なら、キックで光を強めない（2026-12-07 OLTO）
			layer.bloom((1.4 + 1.0 * kick) * glow);
			this.canvas.style.opacity = '0';
			layer.show(true);
		} else if (this.opts.style === 'neon' || this.opts.style === 'osc') {
			// オシロも同じ：線をくっきり2Dで描き、GPUで光のにじみをかける
			// ネオン：にじみなしで2Dに描き、GPUで光のにじみをかける（2Dの絵は見せない）
			const glow = this.opts.glow == null ? 1 : this.opts.glow;
			this.opts.glow = 0;
			GL.layer = null;
			frame0.call(this, dt);
			this.opts.glow = glow;
			const kick = kickGlow(this.opts, this.audio); // 点滅をおさえる・キックで光る強さ 0 なら、キックで光を強めない（2026-12-07 OLTO）
			layer.bloom((2.6 + 1.4 * kick) * glow);
			this.canvas.style.opacity = '0';
			layer.show(true);
		} else {
			// 泡：2Dに描くもの（水・線など）はそのまま、泡の図形はGPUの層に描く
			layer.begin();
			GL.layer = layer;
			frame0.call(this, dt);
			GL.layer = null;
			layer.flush(GL.time);
			this.canvas.style.opacity = '';
			layer.show(true);
		}
	};
	AV.GL = GL;
})(window.AV);
