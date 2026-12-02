/* Day/night cycle: sky color, sun/moon/stars, clouds, fog + uDay uniform. */
'use strict';

const DAY_LENGTH = 1200;   // seconds per full cycle (20 min, like Minecraft)

class DayNight {
	constructor(scene, camera) {
		this.scene = scene;
		this.camera = camera;
		this.group = new THREE.Group();
		scene.add(this.group);

		// sun & moon (sprites on the sky dome, follow the camera)
		this.sun = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeSunTexture(), transparent: true, depthWrite: false, fog: false }));
		this.sun.scale.set(60, 60, 1);
		this.moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeMoonTexture(), transparent: true, depthWrite: false, fog: false }));
		this.moon.scale.set(40, 40, 1);
		this.group.add(this.sun, this.moon);

		// stars
		const starGeo = new THREE.BufferGeometry();
		const starPos = [];
		for (let i = 0; i < 420; i++) {
			const t = Math.random() * Math.PI * 2, u = Math.random() * 2 - 1;
			const r = Math.sqrt(1 - u * u);
			starPos.push(Math.cos(t) * r * 440, Math.abs(u) * 440 * 0.9 + 10, Math.sin(t) * r * 440);
		}
		starGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(starPos), 3));
		this.stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false }));
		this.group.add(this.stars);

		// clouds
		this.clouds = new THREE.Mesh(
			new THREE.PlaneGeometry(1000, 1000),
			new THREE.MeshBasicMaterial({ map: makeCloudTexture(), transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide, fog: false })
		);
		this.clouds.rotation.x = -Math.PI / 2;
		this.clouds.position.y = 108;
		this.group.add(this.clouds);

		this.u = Mesher.uniforms();
		this._skyDay = new THREE.Color(0.53, 0.72, 0.94);
		this._skyNight = new THREE.Color(0.012, 0.016, 0.035);
		this._skyDusk = new THREE.Color(0.86, 0.48, 0.3);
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
		const f = this.dayLight();
		this.dayFactor = f;
		// uDay: how much skylight contributes (night has moonlight ~0.13)
		this.u.uDay.value = 0.13 + 0.87 * f;

		// sky color
		this._c1.copy(this._skyNight).lerp(this._skyDay, f);
		const duskAmt = Math.max(0, 1 - Math.abs(f - 0.5) * 2.4) * 0.55;
		this._c2.copy(this._skyDusk).lerp(this._c1, 1 - duskAmt);
		this.scene.background = this._c2.clone();
		this.u.uFogColor.value.copy(this._c2);
		this.stars.material.opacity = Math.max(0, 1 - f * 2.2);

		// sun / moon position: angle = (time - 0.25) * 2π so noon at t=0.25
		const ang = (this.time - 0.25) * Math.PI * 2;
		const cx = this.camera.position.x, cy = this.camera.position.y, cz = this.camera.position.z;
		this.sun.position.set(cx + Math.cos(ang) * 380, cy + Math.sin(ang) * 380, cz);
		this.moon.position.set(cx - Math.cos(ang) * 380, cy - Math.sin(ang) * 380, cz);

		// clouds follow player & drift
		this.clouds.position.x = playerPos.x;
		this.clouds.position.z = playerPos.z;
		const t = performance.now() / 1000;
		this.clouds.material.map.offset.set(t * 0.0015, 0);
		this.clouds.material.opacity = 0.55 + 0.25 * f;

		this.u.uTime.value = t;
	}

	/** Human clock text. */
	clockText() {
		const mins = Math.floor(((this.time + 0.25) % 1) * 1440);
		const h = Math.floor(mins / 60), m = mins % 60;
		return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
	}

	setTime(t) { /* world.time is authoritative */ }
}
