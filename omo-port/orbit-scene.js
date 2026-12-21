import * as THREE from "/vendor/three.module.js";
// src/shapes.js
/** Geometry, LED and lighting helpers shared by ORBIT and the satellites. */
/** 5 x 7 dot matrix. */
var GLYPHS = {
	O: [
		".###.",
		"#...#",
		"#...#",
		"#...#",
		"#...#",
		"#...#",
		".###."
	],
	"^": [
		".....",
		"..#..",
		".#.#.",
		"#...#",
		".....",
		".....",
		"....."
	],
	M: [
		".....",
		".....",
		"#...#",
		"##.##",
		"#.#.#",
		"#...#",
		"#...#"
	],
	_: [
		".....",
		".....",
		".....",
		".....",
		".....",
		".....",
		"#####"
	]
};
/** Closed rounded-rectangle outline around (0, 0), grown by `grow`. */
function roundedOutline(width, height, corner, grow = 0, cornerSteps = 24, edgeSteps = 12) {
	const hw = width / 2 + grow;
	const hh = height / 2 + grow;
	const c = corner + grow;
	const arcs = [
		[1, 1],
		[-1, 1],
		[-1, -1],
		[1, -1]
	].map(([sx, sy], q) => Array.from({ length: cornerSteps + 1 }, (_, i) => {
		const a = (q + i / cornerSteps) * Math.PI / 2;
		return [sx * (hw - c) + c * Math.cos(a), sy * (hh - c) + c * Math.sin(a)];
	}));
	return arcs.flatMap((arc, q) => {
		const [x0, y0] = arc[arc.length - 1];
		const [x1, y1] = arcs[(q + 1) % 4][0];
		const edge = Array.from({ length: edgeSteps - 1 }, (_, i) => {
			const t = (i + 1) / edgeSteps;
			return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t];
		});
		return [...arc, ...edge];
	});
}
/** Skins a list of equally long closed loops, ordered from outside to inside. */
function loft(loops) {
	const n = loops[0].length;
	const positions = loops.flat().flatMap((v) => v.toArray());
	const index = [];
	for (let r = 0; r < loops.length - 1; r++) for (let k = 0; k < n; k++) {
		const a = r * n + k;
		const b = r * n + (k + 1) % n;
		index.push(a, b, a + n, b, b + n, a + n);
	}
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
	geometry.setIndex(index);
	geometry.computeVertexNormals();
	return geometry;
}
/**
* Pixel-LED face; each instance draws its own dot and soft bloom.
* `place(x, y)` puts a front-view point on the screen surface and returns
* { position, normal }. `uniforms.uLid` (1 open, 0 shut) makes it blink.
*/
function pixelFace({ symbols, pitch, radius, centerY, place, color, uniforms }) {
	const dots = [];
	const columns = symbols.length * 7 - 2;
	symbols.forEach((symbol, g) => GLYPHS[symbol].forEach((line, row) => {
		[...line].forEach((cell, col) => {
			if (cell !== "#") return;
			dots.push({
				x: (g * 7 + col - (columns - 1) / 2) * pitch,
				y: centerY + (3 - row) * pitch,
				row: Math.abs(row - 3) / 3
			});
		});
	}));
	const spread = 3.2;
	const geometry = new THREE.PlaneGeometry(2, 2).scale(radius * spread, radius * spread, 1);
	geometry.setAttribute("aRow", new THREE.InstancedBufferAttribute(new Float32Array(dots.map((d) => d.row)), 1));
	const material = new THREE.ShaderMaterial({
		uniforms: {
			...uniforms,
			uLed: { value: new THREE.Color(color) }
		},
		vertexShader: `
      attribute float aRow;
      uniform float uLid;
      varying vec2 vP; varying float vOn;
      void main() {
        vP = (uv * 2.0 - 1.0) * ${spread.toFixed(1)};
        vOn = smoothstep(-0.2, 0.0, uLid - aRow);      // rows switch off towards the middle
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
		fragmentShader: `
      uniform vec3 uLed;
      varying vec2 vP; varying float vOn;
      void main() {
        float r = length(vP);
        float aa = fwidth(r);
        float dot_ = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, r);
        float bloom = exp(-r * r * 0.75) * 0.22 * (1.0 - smoothstep(2.4, 3.2, r));
        gl_FragColor = vec4(uLed, max(dot_, bloom) * vOn);
        #include <colorspace_fragment>
      }`,
		transparent: true,
		depthWrite: false
	});
	const mesh = new THREE.InstancedMesh(geometry, material, dots.length);
	const pose = new THREE.Object3D();
	dots.forEach((d, i) => {
		const { position, normal } = place(d.x, d.y);
		pose.position.copy(position);
		pose.lookAt(position.clone().add(normal));
		pose.updateMatrix();
		mesh.setMatrixAt(i, pose.matrix);
	});
	mesh.frustumCulled = false;
	mesh.renderOrder = 1;
	return mesh;
}
/** Softboxes that show up as studio reflections in glass. Returns a render target. */
function studioEnvironment(renderer, background = "#25262c") {
	const room = new THREE.Scene();
	const box = (w, h, position, power) => {
		const panel = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({
			color: new THREE.Color().setScalar(power),
			side: THREE.DoubleSide
		}));
		panel.position.set(...position);
		panel.lookAt(0, 0, 0);
		room.add(panel);
	};
	room.add(new THREE.Mesh(new THREE.SphereGeometry(20, 32, 16), new THREE.MeshBasicMaterial({
		color: background,
		side: THREE.BackSide
	})));
	box(5, 3.4, [
		-3.6,
		9,
		-.6
	], 7);
	box(1.4, 6, [
		8,
		1.5,
		-1.5
	], 4);
	box(1.2, 5, [
		-8,
		-1,
		-2
	], 1.6);
	const pmrem = new THREE.PMREMGenerator(renderer);
	const target = pmrem.fromScene(room, .008, .1, 50);
	pmrem.dispose();
	room.traverse((o) => {
		o.geometry?.dispose();
		o.material?.dispose();
	});
	return target;
}
/** Blink timer: call with dt, returns how open the eyes are (1 open, 0 shut). */
function blinker(firstIn = 3) {
	let wait = firstIn;
	let time = null;
	return {
		now() {
			time ??= 0;
		},
		step(dt, auto) {
			if (auto) wait -= dt;
			if (wait <= 0) time ??= 0;
			if (time === null) return 1;
			time += dt;
			const phase = time / .24;
			if (phase >= 1) {
				time = null;
				wait = 3 + Math.random() * 4;
				return 1;
			}
			return Math.abs(1 - 2 * phase);
		}
	};
}
function disposeTree(root) {
	root.traverse((o) => {
		o.geometry?.dispose();
		o.material?.map?.dispose();
		o.material?.dispose();
	});
}
// src/orbit-core.js
/**
* OrbitCore - ORBIT, the levitating sphere at the centre of One More Orbit.
* Fully procedural (no model files) and framework-agnostic.
*
*   const orbit = new OrbitCore(element, { onTap: () => {} });
*   orbit.pulse();      // blink, brighten the galaxy, spin the ring up briefly
*   orbit.dispose();    // call on unmount
*
* The canvas is transparent and fills `element`, which needs a size of its own.
* Pass `canvas` to draw on an existing one instead of adding it.
* Units: sphere diameter = 1. The face looks towards +Z.
*/
var SPEC = {
	space: "#090A0F",
	purple: "#4A148C",
	blue: "#1A237E",
	visor: "#0A0A0C",
	led: "#FFFFFF",
	logo: "#D1D1D6",
	ring: [
		"#FFD600",
		"#7C4DFF",
		"#00E676"
	],
	visorWidth: .65,
	visorHeight: .38,
	visorCorner: .13,
	visorY: .15,
	visorInset: .016,
	ledPitch: .022,
	ledRadius: .0088,
	logoY: -.215,
	logoCapHeight: .046,
	logoTracking: .1,
	ringInnerDiameter: 1.45,
	ringThickness: .025,
	ringTilt: 20,
	ringSeconds: 24
};
var R$1 = .5;
var TUBE = SPEC.ringThickness / 2;
var RING_R$1 = SPEC.ringInnerDiameter / 2 + TUBE;
var FLOOR_Y = -.8;
var TAU = Math.PI * 2;
/** A point given in front view (x, y), placed on the sphere at `radius`. */
function onSphere(x, y, radius = R$1) {
	return new THREE.Vector3(x, y, Math.sqrt(Math.max(R$1 * R$1 - x * x - y * y, 0))).setLength(radius);
}
var visorOutline = (grow) => roundedOutline(SPEC.visorWidth, SPEC.visorHeight, SPEC.visorCorner, grow);
var RING_GLSL = `
  uniform vec3 uRing[3];
  vec3 ringColor(vec2 p) {
    float h = fract(atan(p.y, p.x) / ${TAU}) * 3.0;
    float f = smoothstep(0.2, 0.8, fract(h));
    if (h < 1.0) return mix(uRing[0], uRing[1], f);
    if (h < 2.0) return mix(uRing[1], uRing[2], f);
    return mix(uRing[2], uRing[0], f);
  }`;
var REFLECT_GLSL = `
  uniform mat4 uToRing;
  uniform vec3 uEye;
  varying vec3 vObj;
  ${RING_GLSL}
  vec3 ringInGlass() {
    vec3 n = normalize(vObj);
    vec3 v = normalize(vObj - uEye);
    vec3 p = (uToRing * vec4(vObj, 1.0)).xyz;
    vec3 d = mat3(uToRing) * reflect(v, n);
    float t = -p.y / (abs(d.y) < 1e-4 ? 1e-4 : d.y);
    vec2 hit = p.xz + d.xz * t;
    float off = abs(length(hit) - ${RING_R$1});
    float aa = min(fwidth(off), 0.05);
    float line = 1.0 - smoothstep(${TUBE} - aa, ${TUBE} + aa, off);
    float soft = exp(-off * off / 0.006) * 0.22;
    float fresnel = 0.16 + 0.84 * pow(1.0 - max(dot(-v, n), 0.0), 4.0);
    return t > 0.0 ? ringColor(hit) * (line + soft) * fresnel : vec3(0.0);
  }`;
var GALAXY_GLSL = `
  uniform float uTime;
  uniform float uPulse;
  uniform vec3 uPurple;
  uniform vec3 uBlue;

  float hash(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }
  float noise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    vec2 e = vec2(0.0, 1.0);
    return mix(
      mix(mix(hash(i), hash(i + e.yxx), f.x), mix(hash(i + e.xyx), hash(i + e.yyx), f.x), f.y),
      mix(mix(hash(i + e.xxy), hash(i + e.yxy), f.x), mix(hash(i + e.xyy), hash(i + e.yyy), f.x), f.y),
      f.z);
  }
  float fbm(vec3 p) {
    return noise(p) * 0.54 + noise(p * 2.03 + 5.1) * 0.29 + noise(p * 4.1 + 11.7) * 0.17;
  }

  // Stars sit on a shell inside the ball, so they shift against the nebula.
  float stars(vec3 p, vec3 rd, float shell, float cells, float amount) {
    float b = dot(p, rd);
    float h = b * b - 1.0 + shell * shell;
    if (h < 0.0) return 0.0;
    vec3 q = (p + rd * (-b - sqrt(h))) * cells + 40.0;
    vec3 id = floor(q);
    float seed = hash(id);
    if (seed > amount) return 0.0;
    vec3 c = 0.3 + 0.4 * vec3(hash(id + 3.1), hash(id + 7.7), hash(id + 13.3));
    float d = length(fract(q) - c);
    float size = mix(0.1, 0.22, pow(hash(id + 19.9), 3.0));
    float twinkle = 0.55 + 0.45 * sin(uTime * mix(0.5, 1.8, hash(id + 23.0)) + seed * 900.0);
    return (1.0 - smoothstep(0.0, size, d)) * twinkle;
  }

  vec3 galaxy() {
    vec3 p = normalize(vObj);                      // unit sphere
    vec3 rd = refract(normalize(vObj - uEye), p, 1.0 / 1.3);
    float path = -2.0 * dot(p, rd);
    vec3 sum = vec3(0.0);
    float through = 1.0;
    for (int i = 0; i < 6; i++) {
      vec3 q = p + rd * path * (float(i) + 0.3) / 6.0;
      float a = uTime * 0.045 + 1.4 * length(q.xz);   // slow, sheared swirl
      q.xz = mat2(cos(a), -sin(a), sin(a), cos(a)) * q.xz;
      q += 0.5 * (noise(q * 1.7 + uTime * 0.03) - 0.5);
      float cloud = smoothstep(0.48, 0.8, fbm(q * vec3(2.1, 3.0, 2.1) + vec3(0.0, uTime * 0.02, 0.0)));
      float hue = smoothstep(0.38, 0.62, noise(q * 1.5 + 17.0));
      sum += through * cloud * mix(uBlue, uPurple, hue) * (0.45 + 1.3 * cloud);
      through *= 1.0 - 0.3 * cloud;
    }
    float s = stars(p, rd, 0.985, 13.0, 0.3)
            + stars(p, rd, 0.86, 19.0, 0.28) * 0.7
            + stars(p, rd, 0.7, 24.0, 0.3) * 0.45;
    // Keep stars off the lettering, where one can read as punctuation.
    vec2 fromLogo = abs(vObj.xy - vec2(0.0, ${SPEC.logoY})) - vec2(0.14, 0.035);
    if (vObj.z > 0.0) s *= smoothstep(0.0, 0.02, max(fromLogo.x, fromLogo.y));
    return sum * (0.62 + uPulse * 1.2) + vec3(0.82, 0.86, 0.95) * s * (1.5 + uPulse * 0.8);
  }`;
var OrbitCore = class {
	constructor(container, { onTap, canvas } = {}) {
		this.container = container;
		this.onTap = onTap;
		this.calm = window.matchMedia("(prefers-reduced-motion: reduce)");
		this.time = 0;
		this.pulseLeft = 0;
		this.eyes = blinker();
		this.look = new THREE.Vector2();
		this.lookTarget = new THREE.Vector2();
		this.renderer = new THREE.WebGLRenderer({
			canvas,
			antialias: true,
			alpha: true
		});
		this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
		this.renderer.toneMapping = THREE.NoToneMapping;
		this.canvas = this.renderer.domElement;
		this.canvas.style.cssText = "display:block;width:100%;height:100%";
		this.canvas.setAttribute("aria-hidden", "true");
		this.canvas.dataset.omoCanvas = "";
		this.ownsCanvas = !canvas;
		if (this.ownsCanvas) container.append(this.canvas);
		const linear = (hex) => new THREE.Color(hex);
		this.uniforms = {
			uTime: { value: 0 },
			uPulse: { value: 0 },
			uLid: { value: 1 },
			uLift: { value: 0 },
			uPurple: { value: linear(SPEC.purple) },
			uBlue: { value: linear(SPEC.blue) },
			uRing: { value: SPEC.ring.map(linear) },
			uToRing: { value: new THREE.Matrix4() },
			uEye: { value: new THREE.Vector3() }
		};
		this.scene = new THREE.Scene();
		this.camera = new THREE.PerspectiveCamera(24, 1, .1, 50);
		this.environment = studioEnvironment(this.renderer);
		this.scene.environment = this.environment.texture;
		this.ball = new THREE.Group();
		this.ball.add(this.#body(), ...this.#visor(), this.#face(), this.#logo());
		this.ringTilt = new THREE.Group();
		this.ringTilt.rotation.z = THREE.MathUtils.degToRad(SPEC.ringTilt);
		this.ring = this.#ring();
		this.ringTilt.add(this.ring);
		this.float = new THREE.Group();
		this.float.add(this.ball, this.ringTilt);
		this.floor = this.#floorShadow();
		this.scene.add(this.float, this.floor);
		this.#listen();
		this.#resize();
	}
	pulse() {
		this.pulseLeft = 1;
		this.eyes.now();
	}
	dispose() {
		this.renderer.setAnimationLoop(null);
		this.abort.abort();
		this.resizer.disconnect();
		this.visibility.disconnect();
		disposeTree(this.scene);
		this.environment.dispose();
		this.renderer.dispose();
		if (this.ownsCanvas) this.canvas.remove();
	}
	#glass(options, { galaxy = false, cutVisor = false } = {}) {
		const material = new THREE.MeshPhysicalMaterial({
			roughness: .08,
			metalness: 0,
			clearcoat: 1,
			clearcoatRoughness: .08,
			...options
		});
		material.customProgramCacheKey = () => `orbit-glass-${galaxy}-${cutVisor}`;
		material.onBeforeCompile = (shader) => {
			Object.assign(shader.uniforms, this.uniforms);
			shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vObj;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvObj = position;");
			const { visorWidth: w, visorHeight: h, visorCorner: c, visorY: y } = SPEC;
			const cut = cutVisor ? `
        vec3 cutP = normalize(vObj) * ${R$1};
        vec2 cutQ = abs(cutP.xy - vec2(0.0, ${y})) - vec2(${w / 2 - c}, ${h / 2 - c});
        if (cutP.z > 0.0 && length(max(cutQ, 0.0)) + min(max(cutQ.x, cutQ.y), 0.0) < ${c}) discard;` : "";
			shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>\n${REFLECT_GLSL}\n${galaxy ? GALAXY_GLSL : ""}`).replace("#include <clipping_planes_fragment>", `#include <clipping_planes_fragment>\n${cut}`).replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
          totalEmissiveRadiance += ringInGlass()${galaxy ? " + galaxy()" : ""};`);
		};
		return material;
	}
	#body() {
		this.body = new THREE.Mesh(new THREE.SphereGeometry(R$1, 128, 96), this.#glass({ color: SPEC.space }, {
			galaxy: true,
			cutVisor: true
		}));
		return this.body;
	}
	#visor() {
		const loop = (grow, radius) => visorOutline(grow).map(([x, y]) => onSphere(x, y + SPEC.visorY, radius));
		const deep = R$1 - SPEC.visorInset;
		const lip = new THREE.Mesh(loft([
			loop(.006, .4995),
			loop(.004, .5015),
			loop(.001, .5012),
			loop(-.002, .497),
			loop(-.005, deep - .001)
		]), new THREE.MeshStandardMaterial({
			color: "#4a4b54",
			metalness: 1,
			roughness: .28
		}));
		const outline = visorOutline(-.002);
		const steps = 24;
		const loops = Array.from({ length: steps }, (_, i) => {
			const s = 1 - i / steps;
			return outline.map(([x, y]) => onSphere(x * s, y * s + SPEC.visorY, deep));
		});
		loops.push(outline.map(() => onSphere(0, SPEC.visorY, deep)));
		const geometry = loft(loops);
		geometry.setAttribute("normal", geometry.getAttribute("position").clone());
		geometry.normalizeNormals();
		return [lip, new THREE.Mesh(geometry, this.#glass({ color: SPEC.visor }))];
	}
	#face() {
		return pixelFace({
			symbols: [
				"O",
				"M",
				"O"
			],
			pitch: SPEC.ledPitch,
			radius: SPEC.ledRadius,
			centerY: SPEC.visorY,
			color: SPEC.led,
			uniforms: this.uniforms,
			place: (x, y) => {
				const position = onSphere(x, y, R$1 - SPEC.visorInset + .0012);
				return {
					position,
					normal: position.clone().normalize()
				};
			}
		});
	}
	#logo() {
		const size = 200;
		const canvas = document.createElement("canvas");
		const ctx = canvas.getContext("2d");
		const font = `600 ${size}px "Pretendard Variable", Pretendard, sans-serif`;
		ctx.font = font;
		const letters = [..."ORBIT"];
		const widths = letters.map((l) => ctx.measureText(l).width);
		const gap = size * SPEC.logoTracking;
		const textWidth = widths.reduce((a, b) => a + b, 0) + gap * (letters.length - 1);
		const cap = ctx.measureText("I").actualBoundingBoxAscent;
		canvas.width = Math.ceil(textWidth + 40);
		canvas.height = Math.ceil(cap + 40);
		ctx.font = font;
		ctx.fillStyle = "#fff";
		letters.reduce((x, letter, i) => {
			ctx.fillText(letter, x, 20 + cap);
			return x + widths[i] + gap;
		}, 20);
		const unit = SPEC.logoCapHeight / cap;
		const w = canvas.width * unit;
		const h = canvas.height * unit;
		const geometry = new THREE.PlaneGeometry(w, h, 48, 8);
		const position = geometry.getAttribute("position");
		const normal = geometry.getAttribute("normal");
		for (let i = 0; i < position.count; i++) {
			const p = onSphere(position.getX(i), position.getY(i) + SPEC.logoY, .5008);
			position.setXYZ(i, p.x, p.y, p.z);
			p.normalize();
			normal.setXYZ(i, p.x, p.y, p.z);
		}
		const map = new THREE.CanvasTexture(canvas);
		map.colorSpace = THREE.SRGBColorSpace;
		map.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
		const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
			map,
			color: SPEC.logo,
			transparent: true,
			depthWrite: false
		}));
		mesh.renderOrder = 1;
		return mesh;
	}
	#ring() {
		const make = (tube, sides, body, extra) => new THREE.Mesh(new THREE.TorusGeometry(RING_R$1, tube, sides, 220).rotateX(Math.PI / 2), new THREE.ShaderMaterial({
			uniforms: this.uniforms,
			vertexShader: `
          varying vec2 vP; varying vec3 vN; varying vec3 vV;
          void main() {
            vec4 p = modelViewMatrix * vec4(position, 1.0);
            vP = position.xz; vN = normalMatrix * normal; vV = -p.xyz;
            gl_Position = projectionMatrix * p;
          }`,
			fragmentShader: `
          ${RING_GLSL}
          uniform float uPulse;
          varying vec2 vP; varying vec3 vN; varying vec3 vV;
          void main() {
            float f = max(dot(normalize(vN), normalize(vV)), 0.0);
            ${body}
            #include <colorspace_fragment>
          }`,
			...extra
		}));
		const ring = make(TUBE, 20, "gl_FragColor = vec4(ringColor(vP), 1.0);");
		const halo = make(.07, 20, "gl_FragColor = vec4(ringColor(vP), pow(f, 4.0) * (0.3 + 0.25 * uPulse));", {
			transparent: true,
			depthWrite: false
		});
		halo.renderOrder = 2;
		ring.add(halo);
		return ring;
	}
	#floorShadow() {
		const floor = new THREE.Mesh(new THREE.PlaneGeometry(4, 4).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
			uniforms: this.uniforms,
			vertexShader: `
          varying vec2 vP;
          void main() {
            vP = position.xz;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
			fragmentShader: `
          uniform float uLift; varying vec2 vP;
          void main() {
            float r = length(vP) / (0.32 + uLift);
            gl_FragColor = vec4(0.0, 0.0, 0.0, exp(-r * r) * (0.42 - uLift));
          }`,
			transparent: true,
			depthWrite: false
		}));
		floor.position.y = FLOOR_Y;
		return floor;
	}
	#listen() {
		this.abort = new AbortController();
		const { signal } = this.abort;
		const ray = new THREE.Raycaster();
		const point = new THREE.Vector2();
		const hits = (e) => {
			const box = this.canvas.getBoundingClientRect();
			point.set((e.clientX - box.left) / box.width * 2 - 1, 1 - (e.clientY - box.top) / box.height * 2);
			ray.setFromCamera(point, this.camera);
			return ray.intersectObject(this.body, false).length > 0;
		};
		window.addEventListener("pointermove", (e) => {
			const box = this.canvas.getBoundingClientRect();
			const x = (e.clientX - box.left - box.width / 2) / (window.innerWidth / 2);
			const y = (e.clientY - box.top - box.height / 2) / (window.innerHeight / 2);
			this.lookTarget.set(THREE.MathUtils.clamp(x, -1, 1), THREE.MathUtils.clamp(y, -1, 1));
		}, {
			signal,
			passive: true
		});
		document.documentElement.addEventListener("pointerleave", () => this.lookTarget.set(0, 0), { signal });
		this.canvas.addEventListener("pointermove", (e) => {
			this.canvas.style.cursor = hits(e) ? "pointer" : "";
		}, {
			signal,
			passive: true
		});
		this.canvas.addEventListener("click", (e) => {
			if (!hits(e)) return;
			this.pulse();
			this.onTap?.();
		}, { signal });
		this.resizer = new ResizeObserver(() => this.#resize());
		this.resizer.observe(this.container);
		this.visibility = new IntersectionObserver(([entry]) => {
			let last;
			this.renderer.setAnimationLoop(entry.isIntersecting ? (now) => {
				if (last !== void 0 && now - last < 15) return;
				const dt = last === void 0 ? 0 : Math.min((now - last) / 1e3, .05);
				last = now;
				this.#update(dt);
				this.#render();
			} : null);
		});
		this.visibility.observe(this.container);
	}
	#resize() {
		const { clientWidth: w, clientHeight: h } = this.container;
		if (!w || !h) return;
		this.renderer.setSize(w, h, false);
		this.camera.aspect = w / h;
		const half = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
		const distance = Math.max(.88 / half, .86 / (half * this.camera.aspect)) + .3;
		const lift = THREE.MathUtils.degToRad(10);
		this.camera.position.set(0, Math.sin(lift) * distance - .14, Math.cos(lift) * distance);
		this.camera.lookAt(0, -.14, 0);
		this.camera.updateProjectionMatrix();
		this.#render();
	}
	#update(dt) {
		const still = this.calm.matches;
		const u = this.uniforms;
		if (!still) this.time += dt;
		const t = this.time;
		this.pulseLeft = Math.max(this.pulseLeft - dt / 1.6, 0);
		u.uPulse.value = this.pulseLeft ** 2;
		u.uTime.value = t;
		u.uLid.value = this.eyes.step(dt, !still);
		const bob = Math.sin(t * 1.1) * .032;
		this.float.position.y = bob;
		this.float.scale.setScalar(1 + Math.sin(t * 1.6) * .006 + u.uPulse.value * .02);
		u.uLift.value = bob;
		if (!still) this.ring.rotation.y -= dt * (TAU / SPEC.ringSeconds) * (1 + u.uPulse.value * 7);
		const follow = still ? 0 : 1;
		this.look.x = THREE.MathUtils.damp(this.look.x, this.lookTarget.x * follow, 3.5, dt);
		this.look.y = THREE.MathUtils.damp(this.look.y, this.lookTarget.y * follow, 3.5, dt);
		this.ball.rotation.set(this.look.y * .12 + Math.sin(t * .7) * .012 * follow, this.look.x * .2, 0);
	}
	#render() {
		this.scene.updateMatrixWorld();
		const u = this.uniforms;
		const { matrixWorld } = this.body;
		u.uToRing.value.copy(this.ring.matrixWorld).invert().multiply(matrixWorld);
		this.body.worldToLocal(u.uEye.value.copy(this.camera.position));
		this.renderer.render(this.scene, this.camera);
	}
};
// src/page-mirror.js
/**
* PageMirror - a small, rough painting of the page the visitor is looking at,
* used as the faint reflection in the satellites' visors.
*
* Browsers do not let a page photograph itself, so this paints the boxes and
* text lines it finds on screen onto a canvas. Body text becomes plain bars and
* form values are never read. Everything stays in memory on this device.
*/
var WIDTH = 512;
var RGB = /rgba?\([^)]+\)/;
var SKIP = "script,style,noscript,canvas,option,[data-omo-canvas]";
var PageMirror = class {
	constructor(onPaint) {
		this.onPaint = onPaint;
		this.canvas = document.createElement("canvas");
		this.ctx = this.canvas.getContext("2d");
		this.abort = new AbortController();
		const { signal } = this.abort;
		const soon = () => this.#schedule();
		window.addEventListener("scroll", soon, {
			signal,
			passive: true,
			capture: true
		});
		window.addEventListener("resize", soon, {
			signal,
			passive: true
		});
		document.addEventListener("toggle", soon, {
			signal,
			capture: true
		});
		this.observer = new MutationObserver(soon);
		this.observer.observe(document.body, {
			subtree: true,
			childList: true,
			characterData: true,
			attributes: true,
			attributeFilter: [
				"hidden",
				"class",
				"open",
				"aria-current"
			]
		});
		this.observer.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ["data-theme"]
		});
		soon();
	}
	dispose() {
		this.abort.abort();
		this.observer.disconnect();
		clearTimeout(this.timer);
	}
	#schedule() {
		this.timer ??= setTimeout(() => {
			this.timer = void 0;
			if (!document.hidden) this.#paint();
		}, 450);
	}
	#paint() {
		const { ctx, canvas } = this;
		const scale = WIDTH / window.innerWidth;
		const height = Math.max(Math.round(window.innerHeight * scale), 1);
		if (canvas.width !== WIDTH || canvas.height !== height) {
			canvas.width = WIDTH;
			canvas.height = height;
		}
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		const base = getComputedStyle(document.documentElement).backgroundColor;
		ctx.fillStyle = "#fff";
		ctx.fillRect(0, 0, WIDTH, height);
		ctx.fillStyle = base;
		ctx.fillRect(0, 0, WIDTH, height);
		ctx.setTransform(scale, 0, 0, scale, 0, 0);
		this.#element(document.body);
		const [r, g, b] = (base.match(/[\d.]+/g) ?? [
			255,
			255,
			255
		]).map(Number);
		const dark = base !== "rgba(0, 0, 0, 0)" && r * .3 + g * .59 + b * .11 < 110;
		this.onPaint?.(canvas, dark);
	}
	#element(element) {
		if (element.matches(SKIP)) return;
		const box = element.getBoundingClientRect();
		const seen = box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < window.innerHeight && box.right > 0 && box.left < window.innerWidth;
		if (!seen && element.children.length === 0) return;
		const style = getComputedStyle(element);
		if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return;
		const { ctx } = this;
		if (seen) {
			ctx.beginPath();
			ctx.roundRect(box.left, box.top, box.width, box.height, Math.min(parseFloat(style.borderTopLeftRadius) || 0, box.height / 2));
			ctx.fillStyle = style.backgroundColor;
			ctx.fill();
			const tint = style.backgroundImage.match(RGB)?.[0];
			if (tint) {
				ctx.fillStyle = tint;
				ctx.fill();
			}
			if (parseFloat(style.borderTopWidth) > 0 && parseFloat(style.borderLeftWidth) > 0) {
				ctx.strokeStyle = style.borderTopColor;
				ctx.stroke();
			}
		}
		for (const child of element.childNodes) if (child.nodeType === Node.ELEMENT_NODE) this.#element(child);
		else if (seen && child.nodeType === Node.TEXT_NODE && child.data.trim()) this.#text(child, style);
	}
	#text(node, style) {
		const { ctx } = this;
		const size = parseFloat(style.fontSize);
		const range = document.createRange();
		range.selectNodeContents(node);
		const lines = range.getClientRects();
		ctx.fillStyle = style.color;
		if (size >= 18 && lines.length === 1) {
			ctx.font = `${style.fontWeight} ${size}px ${style.fontFamily}`;
			ctx.textBaseline = "middle";
			ctx.fillText(node.data.trim(), lines[0].left, lines[0].top + lines[0].height / 2, lines[0].width);
			return;
		}
		for (const line of lines) ctx.fillRect(line.left, line.top + line.height / 2 - size * .2, line.width, size * .4);
	}
};
// src/satellites.js
/**
* Satellites - Oppo, Obsio and Outo as head-and-shoulders portraits whose
* visors faintly reflect the page. One WebGL context draws all of them and
* copies each picture into the 2D canvas of its slot.
*
*   const trio = new Satellites({ oppo: el, obsio: el, outo: el });
*   trio.setActive('obsio');   // or null
*   trio.hop('oppo');
*   trio.dispose();
*
* Units: body width = 1, feet at y = 0, the face looks towards +Z.
*/
var SATELLITES = {
	oppo: {
		color: "#FFD600",
		face: [
			"O",
			"M",
			"O"
		],
		sway: .05,
		tempo: 2.6,
		hop: .11
	},
	obsio: {
		color: "#7C4DFF",
		face: [
			"O",
			"_",
			"O"
		],
		sway: .03,
		tempo: .9,
		hop: .05
	},
	outo: {
		color: "#00E676",
		face: [
			"^",
			"M",
			"^"
		],
		sway: .028,
		tempo: 1.5,
		hop: .08
	}
};
var R = .5;
var HEIGHT = 1.65;
var BASE_R = .175;
var LOW = Math.sqrt(R * R - BASE_R * BASE_R);
var HIGH = 1.15;
var VISOR_W = .78;
var VISOR_H = HEIGHT * .38;
var VISOR_CORNER = .22;
var VISOR_Y = HEIGHT * .85 - VISOR_H / 2;
var VISOR_RAISE = .012;
var RING_R = .6875;
var RING_TUBE = .0125;
var RING_Y = HEIGHT / 2;
var RING_TILT = THREE.MathUtils.degToRad(20);
/** A front-view point placed on the capsule and pushed out by `offset`. */
function onBody(x, y, offset = 0) {
	const axis = THREE.MathUtils.clamp(y, LOW, HIGH);
	const dy = y - axis;
	const normal = new THREE.Vector3(x, dy, Math.sqrt(Math.max(R * R - x * x - dy * dy, 0))).divideScalar(R);
	const position = normal.clone().multiplyScalar(R + offset);
	position.y += axis;
	return {
		position,
		normal
	};
}
function bodyGeometry() {
	const points = [new THREE.Vector2(0, 0)];
	const start = -Math.acos(BASE_R / R);
	for (let i = 0; i <= 20; i++) {
		const a = start * (1 - i / 20);
		points.push(new THREE.Vector2(R * Math.cos(a), LOW + R * Math.sin(a)));
	}
	for (let i = 0; i <= 28; i++) {
		const a = Math.PI / 2 * (i / 28);
		points.push(new THREE.Vector2(R * Math.cos(a), HIGH + R * Math.sin(a)));
	}
	return new THREE.LatheGeometry(points, 72);
}
function visorGeometry() {
	const outline = roundedOutline(VISOR_W, VISOR_H, VISOR_CORNER, 0, 14, 8);
	const rings = 28;
	const loops = Array.from({ length: rings }, (_, i) => {
		const s = 1 - (i / rings) ** 2.5;
		const offset = -.004 + .016 * Math.sqrt(Math.max(1 - s ** 24, 0));
		return outline.map(([x, y]) => onBody(x * s, y * s + VISOR_Y, offset).position);
	});
	loops.push(outline.map(() => onBody(0, VISOR_Y, VISOR_RAISE).position));
	return loft(loops);
}
var Satellite = class {
	constructor(key, shared) {
		this.mood = SATELLITES[key];
		this.active = false;
		this.busy = false;
		this.lean = 0;
		this.time = Math.random() * 6;
		this.hopTime = null;
		this.eyes = blinker(1.5 + Math.random() * 3);
		this.look = new THREE.Vector2();
		this.lookTarget = new THREE.Vector2();
		this.neon = new THREE.Color(this.mood.color);
		this.uniforms = {
			uLid: { value: 1 },
			uNeon: { value: this.neon },
			uPower: { value: 0 },
			uToRing: { value: new THREE.Matrix4() },
			uPage: shared.page,
			uPageOn: shared.pageOn,
			uPageDark: shared.pageDark
		};
		this.body = new THREE.Mesh(shared.body, this.#bodyMaterial());
		const visor = new THREE.Mesh(shared.visor, this.#visorMaterial());
		const face = pixelFace({
			symbols: this.mood.face,
			pitch: .027,
			radius: .0112,
			centerY: VISOR_Y,
			color: this.mood.color,
			uniforms: this.uniforms,
			place: (x, y) => onBody(x, y, .014)
		});
		this.ring = new THREE.Mesh(shared.ring, new THREE.MeshBasicMaterial({ color: this.neon }));
		this.ring.rotation.z = RING_TILT;
		this.ring.add(new THREE.Mesh(shared.halo, this.#haloMaterial()));
		this.orbit = new THREE.Group();
		this.orbit.position.y = RING_Y;
		this.orbit.add(this.ring);
		this.rig = new THREE.Group();
		this.rig.add(this.body, visor, face, this.orbit);
	}
	hop() {
		this.hopTime ??= 0;
		this.eyes.now();
	}
	update(dt, calm) {
		const { sway, tempo, hop } = this.mood;
		this.time += calm ? 0 : dt;
		this.uniforms.uLid.value = this.eyes.step(dt, !calm);
		this.uniforms.uPower.value = THREE.MathUtils.damp(this.uniforms.uPower.value, this.active ? 1 : 0, 5, dt);
		let lift = 0;
		this.orbit.rotation.y = 0;
		if (this.hopTime !== null) {
			this.hopTime += dt / .9;
			const t = Math.min(this.hopTime, 1);
			if (!calm) {
				lift = Math.sin(Math.PI * Math.min(t / .6, 1)) * hop;
				this.orbit.rotation.y = -Math.PI * 2 * t * t * (3 - 2 * t);
			}
			if (t === 1) this.hopTime = null;
		}
		if (this.busy && !calm) {
			this.lookTarget.set(-.2 + Math.sin(this.time * 1.7) * .3, .5 + Math.sin(this.time * 2.9) * .2);
			if (this.hopTime === null) {
				this.orbit.rotation.y = -this.time * 2.6;
				lift = Math.abs(Math.sin(this.time * 3.4)) * .035;
			}
		}
		const follow = calm ? 0 : 1;
		this.look.x = THREE.MathUtils.damp(this.look.x, this.lookTarget.x * follow, 5, dt);
		this.look.y = THREE.MathUtils.damp(this.look.y, this.lookTarget.y * follow, 5, dt);
		const beat = this.time * tempo;
		this.rig.position.y = lift;
		this.rig.rotation.set(this.look.y * .08, this.look.x * .32, (calm ? 0 : Math.sin(beat) * sway) - this.look.x * .04 + this.lean);
	}
	beforeRender() {
		this.rig.updateMatrixWorld(true);
		this.uniforms.uToRing.value.copy(this.ring.matrixWorld).invert().multiply(this.body.matrixWorld);
	}
	/** Matte white, tinted near the ring as if the neon tube lit it. */
	#bodyMaterial() {
		const material = new THREE.MeshStandardMaterial({
			color: "#F5F5F7",
			roughness: .55
		});
		material.onBeforeCompile = (shader) => {
			Object.assign(shader.uniforms, this.uniforms);
			shader.vertexShader = shader.vertexShader.replace("#include <common>", `#include <common>
          uniform mat4 uToRing;
          varying vec3 vRingPos; varying vec3 vRingNormal;`).replace("#include <begin_vertex>", `#include <begin_vertex>
          vRingPos = (uToRing * vec4(position, 1.0)).xyz;
          vRingNormal = mat3(uToRing) * normal;`);
			shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>
          uniform vec3 uNeon; uniform float uPower;
          varying vec3 vRingPos; varying vec3 vRingNormal;`).replace("#include <opaque_fragment>", `
          vec2 flatDir = vRingPos.xz / max(length(vRingPos.xz), 1e-4);
          vec3 toRing = vec3(flatDir.x, 0.0, flatDir.y) * ${RING_R} - vRingPos;
          float d2 = dot(toRing, toRing);
          float facing = max(dot(normalize(vRingNormal), toRing / sqrt(d2)), 0.0);
          float spill = min(facing * (0.02 + 0.016 * uPower) / (d2 + 0.012), 0.65);
          outgoingLight = mix(outgoingLight, uNeon, spill);
          #include <opaque_fragment>`);
		};
		return material;
	}
	/** Dark glass with the page mirrored in it, kept dimmer behind the face. */
	#visorMaterial() {
		const material = new THREE.MeshPhysicalMaterial({
			color: "#0A0A0C",
			roughness: .1,
			clearcoat: 1,
			clearcoatRoughness: .05
		});
		material.onBeforeCompile = (shader) => {
			Object.assign(shader.uniforms, this.uniforms);
			shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vObj;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvObj = position;");
			shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>
          uniform sampler2D uPage; uniform float uPageOn; uniform float uPageDark;
          varying vec3 vObj;
          vec3 pageInGlass(vec3 n) {
            float y = (vObj.y - ${VISOR_Y}) / ${VISOR_H};
            // Mirrored, and bent round the glass: turning the head slides the picture.
            vec2 at = vec2(0.5 - n.x * 0.62, 0.5 + y * 0.96 + n.y * 0.12);
            vec3 page = texture2D(uPage, at, 0.6).rgb;
            // Spread out the near-white or near-black tones so that cards stand apart.
            page = mix(page * page * page * 0.045, sqrt(page) * 0.21, uPageDark);
            vec2 inside = smoothstep(vec2(0.0), vec2(0.05), at)
                        * smoothstep(vec2(0.0), vec2(0.05), 1.0 - at);
            vec2 f = vec2(vObj.x / 0.3, (vObj.y - ${VISOR_Y}) / 0.13);
            float behindFace = exp(-dot(f, f) * dot(f, f));
            float fresnel = 0.75 + 0.9 * pow(1.0 - max(n.z, 0.0), 2.0);
            return page * inside.x * inside.y * fresnel * (1.0 - 0.6 * behindFace) * uPageOn;
          }`).replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
          totalEmissiveRadiance += pageInGlass(normalize(vNormal));`);
		};
		return material;
	}
	#haloMaterial() {
		return new THREE.ShaderMaterial({
			uniforms: this.uniforms,
			vertexShader: `
        varying vec3 vN; varying vec3 vV;
        void main() {
          vec4 p = modelViewMatrix * vec4(position, 1.0);
          vN = normalMatrix * normal; vV = -p.xyz;
          gl_Position = projectionMatrix * p;
        }`,
			fragmentShader: `
        uniform vec3 uNeon; uniform float uPower; varying vec3 vN; varying vec3 vV;
        void main() {
          float f = max(dot(normalize(vN), normalize(vV)), 0.0);
          gl_FragColor = vec4(uNeon, pow(f, 4.0) * (0.3 + 0.3 * uPower));
          #include <colorspace_fragment>
        }`,
			transparent: true,
			depthWrite: false
		});
	}
};
var Satellites = class {
	constructor(slots) {
		this.calm = window.matchMedia("(prefers-reduced-motion: reduce)");
		this.renderer = new THREE.WebGLRenderer({
			antialias: true,
			alpha: true,
			powerPreference: "low-power"
		});
		this.renderer.toneMapping = THREE.NoToneMapping;
		this.environment = studioEnvironment(this.renderer, "#6f707c");
		this.scene = new THREE.Scene();
		this.scene.environment = this.environment.texture;
		this.scene.environmentIntensity = 1.15;
		const key = new THREE.DirectionalLight("#ffffff", 2.3);
		key.position.set(-3, 4, 5);
		this.scene.add(key);
		this.camera = new THREE.PerspectiveCamera(18, 1, .1, 30);
		this.texture = new THREE.CanvasTexture(document.createElement("canvas"));
		this.texture.colorSpace = THREE.SRGBColorSpace;
		const shared = {
			body: bodyGeometry(),
			visor: visorGeometry(),
			ring: new THREE.TorusGeometry(RING_R, RING_TUBE, 14, 140).rotateX(Math.PI / 2),
			halo: new THREE.TorusGeometry(RING_R, .07, 14, 96).rotateX(Math.PI / 2),
			page: { value: this.texture },
			pageOn: { value: 0 },
			pageDark: { value: 0 }
		};
		this.mirror = new PageMirror((canvas, dark) => {
			if (this.texture.image !== canvas || this.pageHeight !== canvas.height) {
				this.texture.dispose();
				this.texture.image = canvas;
				this.pageHeight = canvas.height;
			}
			this.texture.needsUpdate = true;
			shared.pageOn.value = 1;
			shared.pageDark.value = dark ? 1 : 0;
		});
		this.cast = Object.entries(slots).map(([name, slot]) => {
			const canvas = document.createElement("canvas");
			canvas.dataset.omoCanvas = "";
			canvas.setAttribute("aria-hidden", "true");
			canvas.style.cssText = "display:block;width:100%;height:100%";
			slot.replaceChildren(canvas);
			const satellite = new Satellite(name, shared);
			this.scene.add(satellite.rig);
			return {
				name,
				slot,
				canvas,
				satellite,
				ctx: canvas.getContext("2d"),
				seen: false
			};
		});
		this.#listen();
	}
	setActive(name) {
		for (const member of this.cast) {
			const active = member.name === name;
			if (active && !member.satellite.active) member.satellite.hop();
			member.satellite.active = active;
		}
	}
	hop(name) {
		this.cast.find((member) => member.name === name)?.satellite.hop();
	}
	dispose() {
		cancelAnimationFrame(this.frame);
		this.frame = void 0;
		this.abort.abort();
		this.visibility.disconnect();
		this.mirror.dispose();
		disposeTree(this.scene);
		this.texture.dispose();
		this.environment.dispose();
		this.renderer.dispose();
		this.cast.forEach(({ canvas }) => canvas.remove());
		this.cast = [];
	}
	#listen() {
		this.abort = new AbortController();
		window.addEventListener("pointermove", (e) => {
			for (const { canvas, satellite, seen } of this.cast) {
				if (!seen || satellite.busy) continue;
				const box = canvas.getBoundingClientRect();
				satellite.lookTarget.set(THREE.MathUtils.clamp((e.clientX - box.left - box.width / 2) / 420, -1, 1), THREE.MathUtils.clamp((e.clientY - box.top - box.height / 2) / 420, -1, 1));
			}
		}, {
			signal: this.abort.signal,
			passive: true
		});
		this.visibility = new IntersectionObserver((entries) => {
			for (const entry of entries) this.cast.find((m) => m.canvas === entry.target).seen = entry.isIntersecting;
			const any = this.cast.some((m) => m.seen);
			if (any && this.frame === void 0) {
				this.last = void 0;
				this.frame = requestAnimationFrame((now) => this.#tick(now));
			} else if (!any && this.frame !== void 0) {
				cancelAnimationFrame(this.frame);
				this.frame = void 0;
			}
		});
		this.cast.forEach(({ canvas }) => this.visibility.observe(canvas));
	}
	#tick(now) {
		this.frame = requestAnimationFrame((next) => this.#tick(next));
		if (this.last !== void 0 && now - this.last < 31.333333333333336) return;
		const dt = this.last === void 0 ? 0 : Math.min((now - this.last) / 1e3, .08);
		this.last = now;
		const working = this.cast.some(({ satellite }) => (satellite.zoom ?? 1) > 1);
		this.count = (this.count ?? 0) + 1;
		for (const [index, member] of this.cast.entries()) {
			member.satellite.update(dt, this.calm.matches);
			const waits = working && !((member.satellite.zoom ?? 1) > 1);
			if (member.seen && !(waits && (this.count + index) % 3)) this.#draw(member);
		}
	}
	#draw({ canvas, ctx, satellite }) {
		const ratio = Math.min(window.devicePixelRatio, 2) * 1.25 * Math.max(satellite.zoom ?? 1, 1);
		const w = Math.round(canvas.clientWidth * ratio);
		const h = Math.round(canvas.clientHeight * ratio);
		if (!w || !h) return;
		if (canvas.width !== w || canvas.height !== h) {
			canvas.width = w;
			canvas.height = h;
		}
		const size = this.renderer.getSize(new THREE.Vector2());
		if (size.x < w || size.y < h) {
			const room = (satellite.zoom ?? 1) > 1 ? 1 : 2.3;
			this.renderer.setSize(Math.max(size.x, Math.ceil(w * room)), Math.max(size.y, Math.ceil(h * room)), false);
		}
		this.renderer.setViewport(0, 0, w, h);
		this.renderer.setScissor(0, 0, w, h);
		this.renderer.setScissorTest(true);
		const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
		const half = Math.max(.97, .86 / (w / h));
		const distance = half / tan + .35;
		const top = 1.84;
		this.camera.aspect = w / h;
		this.camera.position.set(0, top - half + distance * .07, distance);
		this.camera.lookAt(0, top - half, 0);
		this.camera.updateProjectionMatrix();
		for (const other of this.cast) other.satellite.rig.visible = other.satellite === satellite;
		satellite.beforeRender();
		this.renderer.render(this.scene, this.camera);
		ctx.clearRect(0, 0, w, h);
		const surface = this.renderer.domElement;
		ctx.drawImage(surface, 0, surface.height - h, w, h, 0, 0, w, h);
	}
};
// src/orbit-flight.js
/**
* Oppo, Obsio and Outo drift around ORBIT. Whoever is given work takes the middle, and ORBIT
* waits on the orbit in that character's place until the work is done.
*
* On the pages for notices, ideas and drafts only the character in charge is there, standing still.
*
* Only transforms change, so the page is never laid out again because of the movement.
*/
var TURN = Math.PI * 2 / 48;
var TILT = -.1;
var SIZE = .48;
var DROP = .1;
var MIDDLE = 1.7;
var ASIDE = .56;
var clamp = (value, low, high) => Math.min(Math.max(value, low), high);
function startFlight({ trio, host, core, path, workerOf, roomOf }) {
	const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
	const names = trio.cast.map(({ name }) => name);
	const cast = trio.cast.map(({ name, slot, satellite }) => ({
		name,
		satellite,
		element: slot.closest(".orbit-step")
	}));
	const orbit = {
		name: "orbit",
		element: core
	};
	const actors = [...cast, orbit];
	let width = 0;
	let height = 0;
	let angle = Math.PI * .5;
	let worker = null;
	let room = null;
	let resting = false;
	let seen = false;
	let frame;
	let last;
	function measure() {
		width = host.clientWidth;
		height = host.clientHeight;
		const size = Math.round(height * (room ? 1 : SIZE));
		host.style.setProperty("--s", `${size}px`);
		host.style.setProperty("--c", `${Math.round(height)}px`);
		const [rx, ry] = radii();
		Object.assign(path.style, {
			width: `${rx * 2}px`,
			height: `${ry * 2}px`,
			transform: `translate(-50%, -50%) translateY(${height * DROP}px) rotate(${TILT}rad)`
		});
	}
	function radii() {
		const size = height * SIZE;
		return [Math.max(Math.min(width / 2 - size * .55, height * 1.45), 0), height * .26];
	}
	/** Where a seat on the orbit is now; `near` runs from 0 behind ORBIT to 1 in front. */
	function seat(index) {
		const [rx, ry] = radii();
		const at = angle + index * Math.PI * 2 / names.length;
		const [x, y] = [Math.cos(at) * rx, Math.sin(at) * ry];
		const near = (Math.sin(at) + 1) / 2;
		return {
			x: x * Math.cos(TILT) - y * Math.sin(TILT),
			y: x * Math.sin(TILT) + y * Math.cos(TILT) + height * DROP,
			near
		};
	}
	function step(actor, dt, now) {
		if (room) {
			if (actor.name !== room) return;
			Object.assign(actor, {
				x: 0,
				y: 0,
				vx: 0,
				vy: 0,
				size: 1
			});
			Object.assign(actor.satellite, {
				lean: 0,
				zoom: 1,
				busy: worker === room
			});
			actor.element.style.transform = "translate(-50%, -50%)";
			return;
		}
		const index = names.indexOf(actor.name);
		const inMiddle = worker ? actor.name === worker : actor === orbit;
		const place = inMiddle ? {
			x: 0,
			y: 0,
			near: 1
		} : seat(actor === orbit ? names.indexOf(worker) : index);
		const depth = .74 + place.near * .26;
		const size = inMiddle ? actor === orbit ? 1 : MIDDLE : actor === orbit ? ASIDE * depth : depth;
		const bob = inMiddle || calm.matches ? 0 : Math.sin(now / 1100 + index * 2.1) * height * .018;
		if (actor.x === void 0 || calm.matches) Object.assign(actor, {
			x: place.x,
			y: place.y,
			vx: 0,
			vy: 0,
			size
		});
		else {
			const steps = Math.ceil(dt / .016);
			const h = dt / steps;
			for (let i = 0; i < steps; i++) {
				actor.vx += (25 * (place.x - actor.x) - 10 * actor.vx) * h;
				actor.vy += (25 * (place.y - actor.y) - 10 * actor.vy) * h;
				actor.x += actor.vx * h;
				actor.y += actor.vy * h;
			}
			actor.size += (size - actor.size) * Math.min(dt * 5, 1);
		}
		const { satellite, element } = actor;
		if (satellite) {
			satellite.lean = calm.matches ? 0 : -clamp(actor.vx / 900, -1, 1) * .22;
			satellite.busy = inMiddle;
			satellite.zoom = inMiddle || actor.size > 1.03 ? MIDDLE : 1;
		}
		const layer = inMiddle ? 5 : place.near > .5 ? 7 : 2;
		if (actor.layer !== layer) element.style.zIndex = actor.layer = layer;
		const far = !inMiddle && place.near < .3;
		if (actor.far !== far) element.classList.toggle("is-far", actor.far = far);
		element.style.transform = `translate(-50%, -50%) translate(${actor.x.toFixed(2)}px, ${(actor.y + bob).toFixed(2)}px) scale(${actor.size.toFixed(4)})`;
	}
	function tick(now) {
		frame = requestAnimationFrame(tick);
		const dt = last === void 0 ? .016 : Math.min((now - last) / 1e3, .25);
		last = now;
		if (!resting && !calm.matches) angle += dt * TURN;
		for (const actor of actors) step(actor, dt, now);
	}
	function wake() {
		if (seen && frame === void 0) {
			last = void 0;
			frame = requestAnimationFrame(tick);
		} else if (!seen && frame !== void 0) {
			cancelAnimationFrame(frame);
			frame = void 0;
		}
	}
	function assign() {
		const owner = roomOf();
		if (owner !== room) {
			room = owner;
			host.dataset.room = room ?? "";
			resting = false;
			for (const actor of actors) actor.x = void 0;
			for (const { name, element } of cast) element.tabIndex = name === room ? -1 : 0;
			measure();
			if (room) trio.hop(room);
		}
		const next = workerOf();
		if (next === worker) return;
		worker = next;
		trio.setActive(worker);
		host.dataset.worker = worker ?? "";
		for (const { name, element } of cast) element.classList.toggle("is-middle", name === worker);
	}
	for (const { element } of cast) {
		for (const type of ["pointerenter", "focus"]) element.addEventListener(type, () => {
			resting = true;
		});
		for (const type of ["pointerleave", "blur"]) element.addEventListener(type, () => {
			resting = false;
		});
	}
	measure();
	assign();
	new ResizeObserver(measure).observe(host);
	new IntersectionObserver(([entry]) => {
		seen = entry.isIntersecting;
		wake();
	}).observe(host);
	return assign;
}
// src/orbit-scene.css?inline
var orbit_scene_default = "/* ORBIT, at the top of the home screen */\n.intro .orbit-visual { display: none; }\n.intro[data-view=\"home\"] .orbit-visual {\n  display: block; position: relative; flex: 0 0 clamp(250px, 32vw, 400px); height: 236px;\n  margin: 0 -14px 0 0; pointer-events: auto;\n}\n.intro .orbit-visual #orbit-canvas { position: absolute; inset: 0; width: 100%; height: 100%; }\n.orbit-core { position: absolute; left: 50%; top: 50%; width: var(--c, 100%); height: 100%; transform: translate(-50%, -50%); will-change: transform; }\n.intro .orbit-visual[data-renderer=\"webgl\"] .orbit-fallback { display: none; }\n/* The drawn rings and dots would cross the real ring and the text. */\n.intro[data-view=\"home\"]::before, .intro[data-view=\"home\"]::after,\n.intro[data-view=\"home\"] #agent-live::after { content: none; }\n\n#orbit-briefing { margin-top: 20px; max-width: 34em; word-break: keep-all; overflow-wrap: anywhere; }\n#orbit-briefing span { font-size: 12px; font-weight: 700; color: var(--accent, #5a3fc0); }\n#orbit-briefing p { margin: 4px 0 0; font-size: 14px; color: var(--muted, #62626e); }\n#orbit-briefing p:first-of-type { font-size: 17px; font-weight: 700; line-height: 1.5; color: var(--text, #17171c); }\n.intro:not([data-view=\"home\"]) #orbit-briefing { display: none; }\n/* The briefing says the same thing; keep the status for screen readers. */\n.intro[data-view=\"home\"] #orbit-briefing:not([hidden]) ~ #agent-live {\n  position: absolute; width: 1px; height: 1px; padding: 0; border: 0; overflow: hidden;\n  clip-path: inset(50%);\n}\n\n/* Oppo, Obsio and Outo drift around ORBIT; orbit-flight.js moves them. */\n.orbit-route[data-renderer=\"webgl\"] .orbit-face {\n  display: block; width: 100%; height: 100%; min-height: 0; padding: 0;\n  border: 0; border-radius: 0; background: none;\n}\n.orbit-route[data-renderer=\"webgl\"] .orbit-face::before { content: none; }\n\n@media (max-width: 535px) {\n  .intro[data-view=\"home\"] .orbit-visual {\n    order: -1; flex: 0 0 240px; width: 100%; height: 240px; margin: -8px 0 -10px;\n  }\n}\n";
// src/orbit-scene.js
/**
* One More Orbit - characters for the home screen. Built from omo-web/src.
*
* Drop-in for public/orbit-scene.js. It only reads what app.js already puts on
* the page (#intro[data-orbit], #agent-live, #recommendation-count,
* #official-sources) and makes no requests of its own:
*   - ORBIT, the core, floats in #orbit-visual and briefs on the whole system
*   - Oppo, Obsio and Outo take the .orbit-face slots and drift around it; their visors mirror the page
*   - the one that is working takes ORBIT's place in the middle
*/
var $ = (selector) => document.querySelector(selector);
var intro = $("#intro");
var host = $("#orbit-visual");
var textOf = (selector) => $(selector)?.textContent.trim() ?? "";
/** What ORBIT says: a headline about now, then the overall picture. */
function compose() {
	const headline = textOf("#agent-live p");
	if (!headline) return null;
	const detail = textOf("#agent-live small");
	const now = {
		oppo: () => `오포가 공고를 확인하고 있어요.${detail ? ` (${detail})` : ""}`,
		obsio: () => `옵시오가 경험을 엮고 있어요.${detail ? ` (${detail})` : ""}`,
		outo: () => `오토가 초안을 만들고 있어요.${detail ? ` (${detail})` : ""}`,
		idle: () => {
			const next = detail.match(/\d{1,2}:\d{2}/)?.[0];
			if (next) return `궤도는 안정적이에요. ${next}에 오포가 새 공고를 다시 확인할게요. 🪐`;
			return "궤도는 안정적이에요. 오늘은 어디부터 살펴볼까요? 🪐";
		}
	}[intro.dataset.orbit] ?? (() => headline);
	const rest = [];
	const picks = parseInt(textOf("#recommendation-count"), 10);
	if (picks > 0) rest.push(`살펴볼 추천 공고가 ${picks}건 있어요. ✨`);
	else if (picks === 0) rest.push("조건에 맞는 새 추천은 아직 없어요.");
	const pills = [...document.querySelectorAll("#official-sources .source-pill")];
	const count = (name) => pills.filter((pill) => pill.classList.contains(name)).length;
	if (pills.length) {
		rest.push(`공식 출처 ${pills.length}곳 중 ${count("ok")}곳 확인을 마쳤어요.`);
		const trouble = count("error") + count("partial");
		if (trouble) rest.push(`${trouble}곳은 다시 확인이 필요해요.`);
	}
	return {
		now: now(),
		rest: rest.join(" ")
	};
}
function addBriefing() {
	const box = document.createElement("div");
	box.id = "orbit-briefing";
	box.innerHTML = "<span>ORBIT 브리핑</span><p></p><p></p>";
	const [first, second] = box.querySelectorAll("p");
	$("#agent-live").before(box);
	const refresh = () => {
		const brief = compose();
		box.hidden = !brief;
		if (!brief) return;
		if (first.textContent !== brief.now) first.textContent = brief.now;
		if (second.textContent !== brief.rest) second.textContent = brief.rest;
	};
	const observer = new MutationObserver(refresh);
	for (const selector of [
		"#agent-live",
		"#recommendation-count",
		"#official-sources"
	]) {
		const target = $(selector);
		if (target) observer.observe(target, {
			childList: true,
			characterData: true,
			subtree: true
		});
	}
	observer.observe(intro, {
		attributes: true,
		attributeFilter: ["data-orbit"]
	});
	refresh();
}
function startCore() {
	const core = new OrbitCore($(".orbit-core"), { canvas: $("#orbit-canvas") });
	host.dataset.renderer = "webgl";
	let orbit = intro.dataset.orbit;
	new MutationObserver(() => {
		if (intro.dataset.orbit === orbit) return;
		orbit = intro.dataset.orbit;
		core.pulse();
	}).observe(intro, {
		attributes: true,
		attributeFilter: ["data-orbit"]
	});
}
function startSatellites() {
	const steps = Object.fromEntries([
		"oppo",
		"obsio",
		"outo"
	].map((name) => [name, $(`.orbit-route .orbit-step.${name}`)]).filter(([, step]) => step));
	const trio = new Satellites(Object.fromEntries(Object.entries(steps).map(([name, step]) => [name, step.querySelector(".orbit-face")])));
	$(".orbit-route").dataset.renderer = "webgl";
	const workerOf = () => {
		return [[...document.querySelectorAll("#chat-log .work-stage")].at(-1)?.dataset.worker, intro.dataset.orbit].find((name) => steps[name]) ?? null;
	};
	const roomOf = () => ({
		notices: "oppo",
		studio: "obsio",
		outo: "outo"
	})[intro.dataset.view] ?? null;
	const follow = startFlight({
		trio,
		host,
		core: $(".orbit-core"),
		path: $(".orbit-path"),
		workerOf,
		roomOf
	});
	new MutationObserver(follow).observe(intro, {
		attributes: true,
		attributeFilter: ["data-orbit", "data-view"]
	});
	for (const [name, step] of Object.entries(steps)) {
		step.addEventListener("pointerenter", () => trio.hop(name));
		step.addEventListener("focus", () => trio.hop(name));
		new MutationObserver(follow).observe(step, {
			attributes: true,
			attributeFilter: ["class"]
		});
	}
}
if (intro && host) {
	const style = document.createElement("style");
	style.textContent = orbit_scene_default;
	document.head.append(style);
	addBriefing();
	await Promise.race([document.fonts.load("600 200px \"Pretendard Variable\"", "ORBIT").catch(() => {}), new Promise((resolve) => setTimeout(resolve, 1500))]);
	for (const start of [startCore, startSatellites]) try {
		start();
	} catch (error) {
		host.dataset.renderer = "none";
		console.warn("OMO character could not start:", error);
	}
}
