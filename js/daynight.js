/* Day/night cycle: sky dome, sun/moon/stars, clouds, fog + uDay uniform. */
'use strict';

const DAY_LENGTH = 1200;   // seconds per full cycle (20 min, like Minecraft)

const WASH = new THREE.Color(0.92, 0.95, 1.0);   // lightning wash color

/** Soft radial glow texture for sun/moon halos. */
function makeGlowTexture(r, g, b) {
	const cv = document.createElement('canvas');
	cv.width = 64; cv.height = 64;
	const ctx = cv.getContext('2d');
	const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
	grad.addColorStop(0, `rgba(255,255,255,0.9)`);
	grad.addColorStop(0.25, `rgba(${r * 255 | 0},${g * 255 | 0},${b * 255 | 0},0.55)`);
	grad.addColorStop(1, `rgba(${r * 255 | 0},${g * 255 | 0},${b * 255 | 0},0)`);
	ctx.fillStyle = grad;
	ctx.fillRect(0, 0, 64, 64);
	const t = new THREE.CanvasTexture(cv);
	t.magFilter = THREE.LinearFilter;
	return t;
}

class DayNight {
	constructor(scene, camera) {
		this.scene = scene;
		this.camera = camera;
		this.group = new THREE.Group();
		scene.add(this.group);

		// gradient sky dome (replaces the flat background color)
		this.skyMat = new THREE.ShaderMaterial({
			uniforms: {
				uTop: { value: new THREE.Color(0.32, 0.55, 0.92) },
				uHorizon: { value: new THREE.Color(0.68, 0.82, 0.96) },
				uTint: { value: new THREE.Color(1.0, 0.5, 0.25) },
				uGlow: { value: 0.0 },
				uSunDir: { value: new THREE.Vector3(1, 0, 0) },
			},
			vertexShader: `
				varying vec3 vDir;
				void main() {
					vDir = position;
					gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
				}`,
			fragmentShader: `
				uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uTint;
				uniform float uGlow; uniform vec3 uSunDir;
				varying vec3 vDir;
				void main() {
					vec3 d = normalize(vDir);
					float h = smoothstep(-0.08, 0.5, d.y);
					vec3 col = mix(uHorizon, uTop, h);
					// warm glow around the sun's azimuth, strongest at dawn/dusk
					vec2 dxz = normalize(d.xz + vec2(0.0001));
					vec2 sxz = normalize(uSunDir.xz + vec2(0.0001));
					float az = max(dot(dxz, sxz), 0.0);
					float band = (1.0 - abs(d.y)) * pow(az, 3.0);
					col = mix(col, uTint, band * uGlow);
					// subtle dithering to avoid banding on gradients
					float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
					col += (n - 0.5) * 0.004;
					gl_FragColor = vec4(col, 1.0);
				}`,
			side: THREE.BackSide,
			depthWrite: false,
			fog: false,
		});
		this.sky = new THREE.Mesh(new THREE.SphereGeometry(480, 24, 16), this.skyMat);
		this.sky.frustumCulled = false;
		this.group.add(this.sky);

		// sun & moon (sprites on the sky dome, follow the camera)
		this.sun = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeSunTexture(), transparent: true, depthWrite: false, fog: false }));
		this.sun.scale.set(60, 60, 1);
		this.moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeMoonTexture(), transparent: true, depthWrite: false, fog: false }));
		this.moon.scale.set(40, 40, 1);
		this.group.add(this.sun, this.moon);
		// soft additive halos
		this.sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeGlowTexture(1.0, 0.85, 0.55), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
		this.sunGlow.scale.set(170, 170, 1);
		this.moonGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeGlowTexture(0.7, 0.8, 1.0), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
		this.moonGlow.scale.set(90, 90, 1);
		this.group.add(this.sunGlow, this.moonGlow);

		// stars + a faint milky-way band
		const starGeo = new THREE.BufferGeometry();
		const starPos = [];
		for (let i = 0; i < 420; i++) {
			const t = Math.random() * Math.PI * 2, u = Math.random() * 2 - 1;
			const r = Math.sqrt(1 - u * u);
			starPos.push(Math.cos(t) * r * 440, Math.abs(u) * 440 * 0.9 + 10, Math.sin(t) * r * 440);
		}
		starGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(starPos), 3));
		this.stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 1.8, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false }));
		this.group.add(this.stars);
		const bandN = new THREE.Vector3(0.42, 0.65, 0.62).normalize();
		const bandGeo = new THREE.BufferGeometry();
		const bandPos = [];
		for (let i = 0; i < 400; i++) {
			const t = Math.random() * Math.PI * 2, u = Math.random() * 2 - 1;
			const r = Math.sqrt(1 - u * u);
			const p = new THREE.Vector3(Math.cos(t) * r, u, Math.sin(t) * r);
			if (Math.abs(p.dot(bandN)) > 0.22) continue;   // only near the band plane
			bandPos.push(p.x * 445, Math.abs(p.y) * 400 + 12, p.z * 445);
		}
		bandGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(bandPos), 3));
		this.milkyWay = new THREE.Points(bandGeo, new THREE.PointsMaterial({ color: 0xbcc8ff, size: 1.1, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false }));
		this.group.add(this.milkyWay);
		this.flash = 0;   // lightning brightness 0..1

		// clouds: two layers for parallax depth
		this.clouds = new THREE.Mesh(
			new THREE.PlaneGeometry(1000, 1000),
			new THREE.MeshBasicMaterial({ map: makeCloudTexture(), transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide, fog: false })
		);
		this.clouds.rotation.x = -Math.PI / 2;
		this.clouds.position.y = 108;
		this.group.add(this.clouds);
		this.cloudsHigh = new THREE.Mesh(
			new THREE.PlaneGeometry(1600, 1600),
			new THREE.MeshBasicMaterial({ map: makeCloudTexture(), transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide, fog: false })
		);
		this.cloudsHigh.rotation.x = -Math.PI / 2;
		this.cloudsHigh.position.y = 126;
		this.cloudsHigh.material.map.repeat.set(4, 4);
		this.group.add(this.cloudsHigh);

		this.u = Mesher.uniforms();
		this._topDay = new THREE.Color(0.30, 0.52, 0.93);
		this._topNight = new THREE.Color(0.012, 0.018, 0.045);
		this._horDay = new THREE.Color(0.67, 0.81, 0.96);
		this._horNight = new THREE.Color(0.03, 0.045, 0.08);
		this._duskTint = new THREE.Color(1.0, 0.48, 0.22);
		this._c1 = new THREE.Color();
		this._c2 = new THREE.Color();
		this.time = 0.30;   // fraction of day [0..1): 0 = sunrise
		this.dayFactor = 1;
	}

	/** sky light factor 0..1 (how bright the sun is). */
	dayLight() {
		const t = this.time;
		// sunrise 0..0.04, day 0.04..0.46, sunset 0.46..0.54, night 0.54..0.96
		if (t < 0.04) return t / 0.04;
		if (t < 0.46) return 1;
		if (t < 0.54) return 1 - (t - 0.46) / 0.08;
		if (t < 0.96) return 0;
		return (t - 0.96) / 0.04;
	}
	isNight() { return this.dayLight() < 0.3; }

	update(dt, world, playerPos) {
		this.time = world.time;
		const weather = world.weather || { intensity: 0 };
		const wf = 1 - (weather.intensity || 0) * 0.38;   // rain darkens the world
		this.flash = Math.max(0, (this.flash || 0) - dt * 2.2);
		const fl = this.flash;
		let f = this.dayLight() * wf;
		this.dayFactor = f;
		// uDay: how much skylight contributes (night has moonlight ~0.13)
		// lightning briefly floods the world with light
		this.u.uDay.value = Math.min(1.4, (0.13 + 0.87 * f) + fl * 0.9);

		// sky dome colors (lightning washes them out)
		this._c1.copy(this._topNight).lerp(this._topDay, f).lerp(WASH, fl * 0.7);
		this._c2.copy(this._horNight).lerp(this._horDay, f).lerp(WASH, fl * 0.8);
		const duskAmt = Math.max(0, 1 - Math.abs(f - 0.5) * 2.4);
		const su = this.skyMat.uniforms;
		su.uTop.value.copy(this._c1);
		su.uHorizon.value.copy(this._c2);
		su.uTint.value.copy(this._duskTint);
		su.uGlow.value = duskAmt * 0.85;
		this.stars.material.opacity = Math.max(0, 1 - f * 2.2) * (0.75 + 0.25 * Math.sin(performance.now() / 700)) * wf;
		this.milkyWay.material.opacity = Math.max(0, 1 - f * 2.2) * 0.5 * wf;

		// sun / moon position: angle = (time - 0.25) * 2π so noon at t=0.25
		const ang = (this.time - 0.25) * Math.PI * 2;
		const sunDir = new THREE.Vector3(Math.cos(ang), Math.sin(ang), 0.35).normalize();
		su.uSunDir.value.copy(sunDir);
		const cx = this.camera.position.x, cy = this.camera.position.y, cz = this.camera.position.z;
		this.sun.position.set(cx + sunDir.x * 380, cy + sunDir.y * 380, cz + sunDir.z * 380);
		this.sunGlow.position.copy(this.sun.position);
		this.moon.position.set(cx - sunDir.x * 380, cy - sunDir.y * 380, cz - sunDir.z * 380);
		this.moonGlow.position.copy(this.moon.position);
		// halo strength: strong at dawn/dusk, soft at noon, moon glow at night
		this.sunGlow.material.opacity = 0.25 + duskAmt * 0.55;
		this.moonGlow.material.opacity = Math.max(0, 1 - f * 1.6) * 0.4;

		// sky dome + clouds follow the camera / player
		this.sky.position.set(cx, cy, cz);
		this.clouds.position.x = playerPos.x;
		this.clouds.position.z = playerPos.z;
		this.cloudsHigh.position.x = playerPos.x * 0.9;
		this.cloudsHigh.position.z = playerPos.z * 0.9;
		const t = performance.now() / 1000;
		this.clouds.material.map.offset.set(t * 0.0015, 0);
		this.cloudsHigh.material.map.offset.set(t * 0.0009, 0.0002);
		this.clouds.material.opacity = 0.5 + 0.28 * f;
		// clouds pick up the light: dim at night, warm at dawn/dusk
		const cb = 0.35 + 0.65 * f;
		this.clouds.material.color.setRGB(Math.min(1, cb * (1 + duskAmt * 0.4)), cb * (1 - duskAmt * 0.05), cb * (1 - duskAmt * 0.4));
		this.cloudsHigh.material.color.copy(this.clouds.material.color);

		this.u.uTime.value = t;
		// fog color matches the horizon
		this.u.uFogColor.value.copy(this._c2);
	}

	/** Human clock text. */
	clockText() {
		const mins = Math.floor(((this.time + 0.25) % 1) * 1440);
		const h = Math.floor(mins / 60), m = mins % 60;
		return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
	}

	setTime(t) { /* world.time is authoritative */ }
}
