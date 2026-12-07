/* Procedural WebAudio sound effects. No audio files. */
'use strict';

const Sfx = {
	ctx: null,
	master: null,
	volume: 0.6,
	_muted: false,

	init() {
		if (this.ctx) return;
		try {
			this.ctx = new (window.AudioContext || window.webkitAudioContext)();
			this.master = this.ctx.createGain();
			this.master.gain.value = this.volume;
			this.master.connect(this.ctx.destination);
		} catch (e) { console.warn('no audio', e); }
	},
	setVolume(v) { this.volume = v; if (this.master) this.master.gain.value = v; },
	resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); },

	tone(o) {
		if (!this.ctx) return;
		const t = this.ctx.currentTime;
		const osc = this.ctx.createOscillator();
		const g = this.ctx.createGain();
		osc.type = o.type || 'square';
		osc.frequency.setValueAtTime(o.freq, t);
		if (o.end) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.end), t + (o.dur || 0.1));
		const v = (o.vol || 0.3) * (o.att || 1);
		g.gain.setValueAtTime(v, t);
		g.gain.exponentialRampToValueAtTime(0.001, t + (o.dur || 0.1));
		osc.connect(g); g.connect(this.master);
		osc.start(t);
		osc.stop(t + (o.dur || 0.1) + 0.02);
	},
	noise(o) {
		if (!this.ctx) return;
		const t = this.ctx.currentTime;
		const dur = o.dur || 0.15;
		const len = Math.floor(this.ctx.sampleRate * dur);
		const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
		const d = buf.getChannelData(0);
		for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
		const src = this.ctx.createBufferSource();
		src.buffer = buf;
		const filt = this.ctx.createBiquadFilter();
		filt.type = o.filt || 'lowpass';
		filt.frequency.value = o.freq || 800;
		filt.Q.value = o.q || 0.8;
		const g = this.ctx.createGain();
		const v = (o.vol || 0.3) * (o.att || 1);
		g.gain.setValueAtTime(v, t);
		g.gain.exponentialRampToValueAtTime(0.001, t + dur);
		src.connect(filt); filt.connect(g); g.connect(this.master);
		src.start(t);
	},

	/** play a named sound. att = attenuation by distance. */
	play(name, att) {
		if (!this.ctx || this._muted) return;
		att = att === undefined ? 1 : att;
		if (att <= 0.02) return;
		const A = (o) => Object.assign({}, o, { vol: (o.vol || 0.3) * att, att });
		const N = (o) => Object.assign({}, o, { vol: (o.vol || 0.3) * att, att });
		switch (name) {
			case 'dig_grass': this.noise(N({ dur: 0.09, freq: 900, vol: 0.22 })); break;
			case 'dig_stone': this.noise(N({ dur: 0.07, freq: 2400, filt: 'bandpass', q: 1.4, vol: 0.25 })); this.tone(A({ freq: 220, end: 160, dur: 0.06, type: 'triangle', vol: 0.12 })); break;
			case 'dig_wood': this.tone(A({ freq: 180, end: 120, dur: 0.08, type: 'triangle', vol: 0.25 })); this.noise(N({ dur: 0.05, freq: 1200, vol: 0.1 })); break;
			case 'dig_sand': this.noise(N({ dur: 0.12, freq: 1500, vol: 0.18 })); break;
			case 'dig_snow': this.noise(N({ dur: 0.1, freq: 700, vol: 0.16 })); break;
			case 'dig_glass': this.tone(A({ freq: 1900, end: 900, dur: 0.09, type: 'triangle', vol: 0.16 })); break;
			case 'dig_wool': this.noise(N({ dur: 0.12, freq: 500, vol: 0.2 })); break;
			case 'dig_plant': this.noise(N({ dur: 0.06, freq: 2000, filt: 'highpass', vol: 0.12 })); break;
			case 'dig_water': this.noise(N({ dur: 0.15, freq: 1100, vol: 0.2 })); break;
			case 'place': this.tone(A({ freq: 300, end: 200, dur: 0.07, type: 'triangle', vol: 0.2 })); this.noise(N({ dur: 0.04, freq: 900, vol: 0.12 })); break;
			case 'pop': this.tone(A({ freq: 520, end: 900, dur: 0.07, type: 'sine', vol: 0.22 })); break;
			case 'hurt': this.tone(A({ freq: 280, end: 150, dur: 0.18, type: 'sawtooth', vol: 0.22 })); break;
			case 'mobhurt': this.tone(A({ freq: 200 + Math.random() * 80, end: 120, dur: 0.15, type: 'square', vol: 0.15 })); break;
			case 'eat': for (let i = 0; i < 3; i++) setTimeout(() => this.noise(N({ dur: 0.06, freq: 1400, vol: 0.15 })), i * 150); break;
			case 'burp': this.tone(A({ freq: 180, end: 60, dur: 0.25, type: 'sawtooth', vol: 0.2 })); break;
			case 'door': this.tone(A({ freq: 240, end: 180, dur: 0.12, type: 'triangle', vol: 0.2 })); break;
			case 'chest': this.tone(A({ freq: 160, end: 220, dur: 0.15, type: 'triangle', vol: 0.15 })); break;
			case 'click': this.tone(A({ freq: 700, end: 500, dur: 0.04, type: 'square', vol: 0.1 })); break;
			case 'craft': this.tone(A({ freq: 400, end: 600, dur: 0.08, type: 'triangle', vol: 0.18 })); break;
			case 'bow': this.tone(A({ freq: 300, end: 700, dur: 0.12, type: 'sine', vol: 0.2 })); this.noise(N({ dur: 0.08, freq: 2000, vol: 0.08 })); break;
			case 'arrow_hit': this.tone(A({ freq: 800, end: 400, dur: 0.06, type: 'triangle', vol: 0.15 })); break;
			case 'explosion': this.noise(N({ dur: 0.8, freq: 400, vol: 0.5 })); this.tone(A({ freq: 90, end: 30, dur: 0.7, type: 'sine', vol: 0.4 })); break;
			case 'fuse': this.noise(N({ dur: 1.4, freq: 6000, filt: 'highpass', vol: 0.12 })); break;
			case 'splash': this.noise(N({ dur: 0.3, freq: 900, vol: 0.25 })); break;
			case 'zombie': this.tone(A({ freq: 130 + Math.random() * 40, end: 90, dur: 0.5, type: 'sawtooth', vol: 0.14 })); break;
			case 'skeleton': for (let i = 0; i < 3; i++) setTimeout(() => this.noise(N({ dur: 0.04, freq: 3000, filt: 'bandpass', q: 3, vol: 0.12 })), i * 90); break;
			case 'spider': this.noise(N({ dur: 0.2, freq: 2600, filt: 'bandpass', q: 4, vol: 0.1 })); break;
			case 'creeper': this.noise(N({ dur: 1.3, freq: 3500, filt: 'highpass', vol: 0.16 })); break;
			case 'wolf': this.tone(A({ freq: 400, end: 250, dur: 0.15, type: 'square', vol: 0.15 })); this.tone(A({ freq: 350, end: 180, dur: 0.12, type: 'square', vol: 0.12 })); break;
			case 'pig': this.tone(A({ freq: 500, end: 300, dur: 0.12, type: 'sawtooth', vol: 0.12 })); break;
			case 'cow': this.tone(A({ freq: 160, end: 110, dur: 0.6, type: 'sawtooth', vol: 0.14 })); break;
			case 'sheep': this.tone(A({ freq: 600, end: 400, dur: 0.3, type: 'square', vol: 0.1 })); break;
			case 'chicken': this.tone(A({ freq: 900, end: 1200, dur: 0.07, type: 'square', vol: 0.08 })); break;
			case 'slime': this.tone(A({ freq: 300, end: 180, dur: 0.12, type: 'sine', vol: 0.15 })); break;
			case 'levelup': this.tone(A({ freq: 500, end: 900, dur: 0.2, type: 'sine', vol: 0.15 })); setTimeout(() => this.tone(A({ freq: 700, end: 1200, dur: 0.25, type: 'sine', vol: 0.12 })), 120); break;
			case 'sizzle': this.noise(N({ dur: 0.4, freq: 5000, filt: 'highpass', vol: 0.08 })); break;
			case 'rain': this.noise(N({ dur: 0.9, freq: 900, vol: 0.12 })); this.noise(N({ dur: 0.5, freq: 2600, filt: 'highpass', vol: 0.05 })); break;
			case 'thunder': this.noise(N({ dur: 1.6, freq: 220, vol: 0.5 })); this.tone(A({ freq: 70, end: 32, dur: 1.8, type: 'sine', vol: 0.45 })); setTimeout(() => this.noise(N({ dur: 1.2, freq: 400, vol: 0.25 })), 300); break;
			case 'thud': this.tone(A({ freq: 120, end: 60, dur: 0.12, type: 'sine', vol: 0.25 })); break;
			case 'levelup_tool': this.tone(A({ freq: 400, end: 700, dur: 0.15, type: 'triangle', vol: 0.2 })); break;
			case 'break': this.noise(N({ dur: 0.15, freq: 700, vol: 0.3 })); break;
			case 'teleport': this.tone(A({ freq: 900, end: 200, dur: 0.25, type: 'sine', vol: 0.25 })); this.tone(A({ freq: 1400, end: 400, dur: 0.2, type: 'sine', vol: 0.15 })); break;
			case 'golem': this.tone(A({ freq: 96, end: 64, dur: 0.32, type: 'square', vol: 0.1 })); this.tone(A({ freq: 192, end: 140, dur: 0.22, type: 'triangle', vol: 0.08 })); this.noise(N({ dur: 0.1, freq: 600, filt: 'bandpass', q: 2, vol: 0.08 })); break;
			case 'villager': this.tone(A({ freq: 170 + Math.random() * 50, end: 125, dur: 0.22, type: 'sawtooth', vol: 0.09 })); break;
		case 'pillager': this.tone(A({ freq: 150 + Math.random() * 30, end: 95, dur: 0.26, type: 'square', vol: 0.07 })); break;
			case 'villager_no': this.tone(A({ freq: 150, end: 90, dur: 0.3, type: 'square', vol: 0.08 })); break;
			case 'trade': this.tone(A({ freq: 520, end: 820, dur: 0.12, type: 'sine', vol: 0.18 })); setTimeout(() => this.tone(A({ freq: 720, end: 1150, dur: 0.14, type: 'sine', vol: 0.14 })), 90); break;
		}
	},
	digSound(mat) {
		const map = { grass: 'dig_grass', stone: 'dig_stone', wood: 'dig_wood', sand: 'dig_sand', snow: 'dig_snow', glass: 'dig_glass', wool: 'dig_wool', plant: 'dig_plant', water: 'dig_water', iron: 'dig_stone' };
		return map[mat] || 'dig_stone';
	},
};
