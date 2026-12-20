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
import * as THREE from 'three';
import {
  blinker, disposeTree, loft, pixelFace, roundedOutline, studioEnvironment,
} from './shapes.js';

export const SPEC = {
  space: '#090A0F',
  purple: '#4A148C',
  blue: '#1A237E',
  visor: '#0A0A0C',
  led: '#FFFFFF',
  logo: '#D1D1D6',
  ring: ['#FFD600', '#7C4DFF', '#00E676'],

  visorWidth: 0.65,
  visorHeight: 0.38,
  visorCorner: 0.13,
  visorY: 0.15,             // raised so the ring passes below the face
  visorInset: 0.016,

  ledPitch: 0.022,
  ledRadius: 0.0088,
  logoY: -0.215,
  logoCapHeight: 0.046,
  logoTracking: 0.1,        // +100 = 0.1 em

  ringInnerDiameter: 1.45,
  ringThickness: 0.025,
  ringTilt: 20,             // degrees, lower left to upper right
  ringSeconds: 24,          // one full turn
};

const R = 0.5;
const TUBE = SPEC.ringThickness / 2;
const RING_R = SPEC.ringInnerDiameter / 2 + TUBE;
const FLOOR_Y = -0.8;
const TAU = Math.PI * 2;

/** A point given in front view (x, y), placed on the sphere at `radius`. */
function onSphere(x, y, radius = R) {
  return new THREE.Vector3(x, y, Math.sqrt(Math.max(R * R - x * x - y * y, 0)))
    .setLength(radius);
}

const visorOutline = (grow) =>
  roundedOutline(SPEC.visorWidth, SPEC.visorHeight, SPEC.visorCorner, grow);

// --------------------------------------------------------------- shaders

const RING_GLSL = /* glsl */ `
  uniform vec3 uRing[3];
  vec3 ringColor(vec2 p) {
    float h = fract(atan(p.y, p.x) / ${TAU}) * 3.0;
    float f = smoothstep(0.2, 0.8, fract(h));
    if (h < 1.0) return mix(uRing[0], uRing[1], f);
    if (h < 2.0) return mix(uRing[1], uRing[2], f);
    return mix(uRing[2], uRing[0], f);
  }`;

// Mirrors the ring in the glass: follow the reflected ray to the ring's plane.
const REFLECT_GLSL = /* glsl */ `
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
    float off = abs(length(hit) - ${RING_R});
    float aa = min(fwidth(off), 0.05);
    float line = 1.0 - smoothstep(${TUBE} - aa, ${TUBE} + aa, off);
    float soft = exp(-off * off / 0.006) * 0.22;
    float fresnel = 0.16 + 0.84 * pow(1.0 - max(dot(-v, n), 0.0), 4.0);
    return t > 0.0 ? ringColor(hit) * (line + soft) * fresnel : vec3(0.0);
  }`;

const GALAXY_GLSL = /* glsl */ `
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

// ------------------------------------------------------------- component

export class OrbitCore {
  constructor(container, { onTap, canvas } = {}) {
    this.container = container;
    this.onTap = onTap;
    this.calm = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.time = 0;
    this.pulseLeft = 0;             // 1 right after pulse(), fading to 0
    this.eyes = blinker();
    this.look = new THREE.Vector2();
    this.lookTarget = new THREE.Vector2();

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.NoToneMapping;   // ring and LEDs keep their exact HEX
    this.canvas = this.renderer.domElement;
    this.canvas.style.cssText = 'display:block;width:100%;height:100%';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.canvas.dataset.omoCanvas = '';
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
      uEye: { value: new THREE.Vector3() },
    };

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(24, 1, 0.1, 50);
    this.environment = studioEnvironment(this.renderer);
    this.scene.environment = this.environment.texture;

    this.ball = new THREE.Group();        // turns to look around
    this.ball.add(this.#body(), ...this.#visor(), this.#face(), this.#logo());
    this.ringTilt = new THREE.Group();    // fixed tilt; the ring spins inside it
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

  // ------------------------------------------------------------- parts

  #glass(options, { galaxy = false, cutVisor = false } = {}) {
    const material = new THREE.MeshPhysicalMaterial({
      roughness: 0.08, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.08, ...options,
    });
    material.customProgramCacheKey = () => `orbit-glass-${galaxy}-${cutVisor}`;
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vObj;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position;');
      const { visorWidth: w, visorHeight: h, visorCorner: c, visorY: y } = SPEC;
      const cut = cutVisor ? /* glsl */ `
        vec3 cutP = normalize(vObj) * ${R};
        vec2 cutQ = abs(cutP.xy - vec2(0.0, ${y})) - vec2(${w / 2 - c}, ${h / 2 - c});
        if (cutP.z > 0.0 && length(max(cutQ, 0.0)) + min(max(cutQ.x, cutQ.y), 0.0) < ${c}) discard;`
        : '';
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${REFLECT_GLSL}\n${galaxy ? GALAXY_GLSL : ''}`)
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${cut}`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          totalEmissiveRadiance += ringInGlass()${galaxy ? ' + galaxy()' : ''};`);
    };
    return material;
  }

  #body() {
    this.body = new THREE.Mesh(
      new THREE.SphereGeometry(R, 128, 96),
      this.#glass({ color: SPEC.space }, { galaxy: true, cutVisor: true }));
    return this.body;
  }

  #visor() {
    const loop = (grow, radius) => visorOutline(grow)
      .map(([x, y]) => onSphere(x, y + SPEC.visorY, radius));

    // Thin metal lip: hides the cut in the body and steps down to the screen.
    const deep = R - SPEC.visorInset;
    const lip = new THREE.Mesh(
      loft([
        loop(0.006, R - 0.0005), loop(0.004, R + 0.0015), loop(0.001, R + 0.0012),
        loop(-0.002, R - 0.003), loop(-0.005, deep - 0.001),
      ]),
      new THREE.MeshStandardMaterial({ color: '#4a4b54', metalness: 1, roughness: 0.28 }));

    const outline = visorOutline(-0.002);
    const steps = 24;
    const loops = Array.from({ length: steps }, (_, i) => {
      const s = 1 - i / steps;
      return outline.map(([x, y]) => onSphere(x * s, y * s + SPEC.visorY, deep));
    });
    loops.push(outline.map(() => onSphere(0, SPEC.visorY, deep)));
    const geometry = loft(loops);
    // It is a piece of a sphere, so use exact normals instead of averaged ones.
    geometry.setAttribute('normal', geometry.getAttribute('position').clone());
    geometry.normalizeNormals();
    const screen = new THREE.Mesh(geometry, this.#glass({ color: SPEC.visor }));
    return [lip, screen];
  }

  #face() {
    return pixelFace({
      symbols: ['O', 'M', 'O'],
      pitch: SPEC.ledPitch,
      radius: SPEC.ledRadius,
      centerY: SPEC.visorY,
      color: SPEC.led,
      uniforms: this.uniforms,
      place: (x, y) => {
        const position = onSphere(x, y, R - SPEC.visorInset + 0.0012);
        return { position, normal: position.clone().normalize() };
      },
    });
  }

  #logo() {
    const size = 200;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const font = `600 ${size}px "Pretendard Variable", Pretendard, sans-serif`;
    ctx.font = font;
    const letters = [...'ORBIT'];
    const widths = letters.map((l) => ctx.measureText(l).width);
    const gap = size * SPEC.logoTracking;
    const textWidth = widths.reduce((a, b) => a + b, 0) + gap * (letters.length - 1);
    const cap = ctx.measureText('I').actualBoundingBoxAscent;
    canvas.width = Math.ceil(textWidth + 40);
    canvas.height = Math.ceil(cap + 40);
    ctx.font = font;                       // resizing resets the context
    ctx.fillStyle = '#fff';
    letters.reduce((x, letter, i) => {
      ctx.fillText(letter, x, 20 + cap);
      return x + widths[i] + gap;
    }, 20);

    const unit = SPEC.logoCapHeight / cap;
    const w = canvas.width * unit;
    const h = canvas.height * unit;
    const geometry = new THREE.PlaneGeometry(w, h, 48, 8);
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    for (let i = 0; i < position.count; i++) {
      const p = onSphere(position.getX(i), position.getY(i) + SPEC.logoY, R + 0.0008);
      position.setXYZ(i, p.x, p.y, p.z);
      p.normalize();
      normal.setXYZ(i, p.x, p.y, p.z);
    }
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
      map, color: SPEC.logo, transparent: true, depthWrite: false,
    }));
    mesh.renderOrder = 1;
    return mesh;
  }

  #ring() {
    const make = (tube, sides, body, extra) => new THREE.Mesh(
      new THREE.TorusGeometry(RING_R, tube, sides, 220).rotateX(Math.PI / 2),
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: /* glsl */ `
          varying vec2 vP; varying vec3 vN; varying vec3 vV;
          void main() {
            vec4 p = modelViewMatrix * vec4(position, 1.0);
            vP = position.xz; vN = normalMatrix * normal; vV = -p.xyz;
            gl_Position = projectionMatrix * p;
          }`,
        fragmentShader: /* glsl */ `
          ${RING_GLSL}
          uniform float uPulse;
          varying vec2 vP; varying vec3 vN; varying vec3 vV;
          void main() {
            float f = max(dot(normalize(vN), normalize(vV)), 0.0);
            ${body}
            #include <colorspace_fragment>
          }`,
        ...extra,
      }));
    const ring = make(TUBE, 20, 'gl_FragColor = vec4(ringColor(vP), 1.0);');
    const halo = make(0.07, 20,
      'gl_FragColor = vec4(ringColor(vP), pow(f, 4.0) * (0.3 + 0.25 * uPulse));',
      { transparent: true, depthWrite: false });
    halo.renderOrder = 2;
    ring.add(halo);
    return ring;
  }

  #floorShadow() {
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(4, 4).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: /* glsl */ `
          varying vec2 vP;
          void main() {
            vP = position.xz;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform float uLift; varying vec2 vP;
          void main() {
            float r = length(vP) / (0.32 + uLift);
            gl_FragColor = vec4(0.0, 0.0, 0.0, exp(-r * r) * (0.42 - uLift));
          }`,
        transparent: true,
        depthWrite: false,
      }));
    floor.position.y = FLOOR_Y;
    return floor;
  }

  // ------------------------------------------------------- interaction

  #listen() {
    this.abort = new AbortController();
    const { signal } = this.abort;
    const ray = new THREE.Raycaster();
    const point = new THREE.Vector2();
    const hits = (e) => {
      const box = this.canvas.getBoundingClientRect();
      point.set(((e.clientX - box.left) / box.width) * 2 - 1,
                1 - ((e.clientY - box.top) / box.height) * 2);
      ray.setFromCamera(point, this.camera);
      return ray.intersectObject(this.body, false).length > 0;
    };
    window.addEventListener('pointermove', (e) => {
      const box = this.canvas.getBoundingClientRect();
      const x = (e.clientX - box.left - box.width / 2) / (window.innerWidth / 2);
      const y = (e.clientY - box.top - box.height / 2) / (window.innerHeight / 2);
      this.lookTarget.set(THREE.MathUtils.clamp(x, -1, 1), THREE.MathUtils.clamp(y, -1, 1));
    }, { signal, passive: true });
    document.documentElement.addEventListener('pointerleave',
      () => this.lookTarget.set(0, 0), { signal });
    this.canvas.addEventListener('pointermove', (e) => {
      this.canvas.style.cursor = hits(e) ? 'pointer' : '';
    }, { signal, passive: true });
    this.canvas.addEventListener('click', (e) => {
      if (!hits(e)) return;
      this.pulse();
      this.onTap?.();
    }, { signal });

    this.resizer = new ResizeObserver(() => this.#resize());
    this.resizer.observe(this.container);
    this.visibility = new IntersectionObserver(([entry]) => {
      let last;
      this.renderer.setAnimationLoop(entry.isIntersecting ? (now) => {
        if (last !== undefined && now - last < 15) return;      // a fast monitor gains nothing from more than 60 a second
        const dt = last === undefined ? 0 : Math.min((now - last) / 1000, 0.05);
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
    // Back off until the height and the ring's width both fit.
    const half = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const distance = Math.max(0.88 / half, 0.86 / (half * this.camera.aspect)) + 0.3;
    const lift = THREE.MathUtils.degToRad(10);
    this.camera.position.set(0, Math.sin(lift) * distance - 0.14, Math.cos(lift) * distance);
    this.camera.lookAt(0, -0.14, 0);
    this.camera.updateProjectionMatrix();
    this.#render();
  }

  // --------------------------------------------------------- animation

  #update(dt) {
    const still = this.calm.matches;
    const u = this.uniforms;
    if (!still) this.time += dt;
    const t = this.time;

    this.pulseLeft = Math.max(this.pulseLeft - dt / 1.6, 0);
    u.uPulse.value = this.pulseLeft ** 2;
    u.uTime.value = t;

    u.uLid.value = this.eyes.step(dt, !still);

    const bob = Math.sin(t * 1.1) * 0.032;
    this.float.position.y = bob;
    this.float.scale.setScalar(1 + Math.sin(t * 1.6) * 0.006 + u.uPulse.value * 0.02);
    u.uLift.value = bob;
    if (!still) {
      // Negative: the near side travels from right to left, like a planet's ring seen from above.
      this.ring.rotation.y -= dt * (TAU / SPEC.ringSeconds) * (1 + u.uPulse.value * 7);
    }

    const follow = still ? 0 : 1;
    this.look.x = THREE.MathUtils.damp(this.look.x, this.lookTarget.x * follow, 3.5, dt);
    this.look.y = THREE.MathUtils.damp(this.look.y, this.lookTarget.y * follow, 3.5, dt);
    this.ball.rotation.set(this.look.y * 0.12 + Math.sin(t * 0.7) * 0.012 * follow,
                           this.look.x * 0.2, 0);
  }

  #render() {
    this.scene.updateMatrixWorld();
    const u = this.uniforms;
    const { matrixWorld } = this.body;
    u.uToRing.value.copy(this.ring.matrixWorld).invert().multiply(matrixWorld);
    this.body.worldToLocal(u.uEye.value.copy(this.camera.position));
    this.renderer.render(this.scene, this.camera);
  }
}
