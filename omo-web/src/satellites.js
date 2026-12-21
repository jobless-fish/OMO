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
import * as THREE from 'three';
import { PageMirror } from './page-mirror.js';
import {
  blinker, disposeTree, loft, pixelFace, roundedOutline, studioEnvironment,
} from './shapes.js';

// sway / tempo / hop: how each one carries itself.
export const SATELLITES = {
  oppo: { color: '#FFD600', face: ['O', 'M', 'O'], sway: 0.05, tempo: 2.6, hop: 0.11 },
  obsio: { color: '#7C4DFF', face: ['O', '_', 'O'], sway: 0.03, tempo: 0.9, hop: 0.05 },
  outo: { color: '#00E676', face: ['^', 'M', '^'], sway: 0.028, tempo: 1.5, hop: 0.08 },
};

// Same measurements as omo_build.py.
const R = 0.5;
const HEIGHT = 1.65;
const BASE_R = 0.175;
const LOW = Math.sqrt(R * R - BASE_R * BASE_R);
const HIGH = HEIGHT - R;
const VISOR_W = 0.78;
const VISOR_H = HEIGHT * 0.38;
const VISOR_CORNER = 0.22;
const VISOR_Y = HEIGHT * (1 - 0.15) - VISOR_H / 2;
const VISOR_RAISE = 0.012;
const RING_R = 0.6875;
const RING_TUBE = 0.0125;
const RING_Y = HEIGHT / 2;
const RING_TILT = THREE.MathUtils.degToRad(20);

const FRAME_MS = 1000 / 30;

/** A front-view point placed on the capsule and pushed out by `offset`. */
function onBody(x, y, offset = 0) {
  const axis = THREE.MathUtils.clamp(y, LOW, HIGH);
  const dy = y - axis;
  const normal = new THREE.Vector3(x, dy, Math.sqrt(Math.max(R * R - x * x - dy * dy, 0)))
    .divideScalar(R);
  const position = normal.clone().multiplyScalar(R + offset);
  position.y += axis;
  return { position, normal };
}

function bodyGeometry() {
  const points = [new THREE.Vector2(0, 0)];
  const start = -Math.acos(BASE_R / R);
  for (let i = 0; i <= 20; i++) {
    const a = start * (1 - i / 20);
    points.push(new THREE.Vector2(R * Math.cos(a), LOW + R * Math.sin(a)));
  }
  for (let i = 0; i <= 28; i++) {
    const a = (Math.PI / 2) * (i / 28);
    points.push(new THREE.Vector2(R * Math.cos(a), HIGH + R * Math.sin(a)));
  }
  return new THREE.LatheGeometry(points, 72);
}

function visorGeometry() {
  const outline = roundedOutline(VISOR_W, VISOR_H, VISOR_CORNER, 0, 14, 8);
  const rings = 28;
  const loops = Array.from({ length: rings }, (_, i) => {
    const s = 1 - (i / rings) ** 2.5;          // denser towards the rounded edge
    const offset = -0.004 + (VISOR_RAISE + 0.004) * Math.sqrt(Math.max(1 - s ** 24, 0));
    return outline.map(([x, y]) => onBody(x * s, y * s + VISOR_Y, offset).position);
  });
  loops.push(outline.map(() => onBody(0, VISOR_Y, VISOR_RAISE).position));
  return loft(loops);
}

class Satellite {
  constructor(key, shared) {
    this.mood = SATELLITES[key];
    this.active = false;
    this.busy = false;                        // at work in the conversation
    this.lean = 0;                            // tips into the direction of travel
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
      uPageDark: shared.pageDark,
    };

    this.body = new THREE.Mesh(shared.body, this.#bodyMaterial());
    const visor = new THREE.Mesh(shared.visor, this.#visorMaterial());
    const face = pixelFace({
      symbols: this.mood.face, pitch: 0.027, radius: 0.0112, centerY: VISOR_Y,
      color: this.mood.color, uniforms: this.uniforms,
      place: (x, y) => onBody(x, y, VISOR_RAISE + 0.002),
    });
    this.ring = new THREE.Mesh(shared.ring, new THREE.MeshBasicMaterial({ color: this.neon }));
    this.ring.rotation.z = RING_TILT;
    this.ring.add(new THREE.Mesh(shared.halo, this.#haloMaterial()));
    this.orbit = new THREE.Group();           // turning this swings the tilted ring around
    this.orbit.position.y = RING_Y;
    this.orbit.add(this.ring);
    this.rig = new THREE.Group();             // pivots on the floor, like a roly-poly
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
    this.uniforms.uPower.value = THREE.MathUtils.damp(
      this.uniforms.uPower.value, this.active ? 1 : 0, 5, dt);

    let lift = 0;
    this.orbit.rotation.y = 0;
    if (this.hopTime !== null) {
      this.hopTime += dt / 0.9;
      const t = Math.min(this.hopTime, 1);
      if (!calm) {
        lift = Math.sin(Math.PI * Math.min(t / 0.6, 1)) * hop;
        this.orbit.rotation.y = -Math.PI * 2 * t * t * (3 - 2 * t);
      }
      if (t === 1) this.hopTime = null;
    }
    if (this.busy && !calm) {
      // Eyes on the conversation below, ring turning, a small nod in time with the work.
      this.lookTarget.set(-0.2 + Math.sin(this.time * 1.7) * 0.3, 0.5 + Math.sin(this.time * 2.9) * 0.2);
      if (this.hopTime === null) {
        this.orbit.rotation.y = -this.time * 2.6;
        lift = Math.abs(Math.sin(this.time * 3.4)) * 0.035;
      }
    }
    const follow = calm ? 0 : 1;
    this.look.x = THREE.MathUtils.damp(this.look.x, this.lookTarget.x * follow, 5, dt);
    this.look.y = THREE.MathUtils.damp(this.look.y, this.lookTarget.y * follow, 5, dt);
    const beat = this.time * tempo;
    this.rig.position.y = lift;
    this.rig.rotation.set(this.look.y * 0.08, this.look.x * 0.32,
      (calm ? 0 : Math.sin(beat) * sway) - this.look.x * 0.04 + this.lean);
  }

  beforeRender() {
    this.rig.updateMatrixWorld(true);
    this.uniforms.uToRing.value
      .copy(this.ring.matrixWorld).invert().multiply(this.body.matrixWorld);
  }

  /** Matte white, tinted near the ring as if the neon tube lit it. */
  #bodyMaterial() {
    const material = new THREE.MeshStandardMaterial({ color: '#F5F5F7', roughness: 0.55 });
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          uniform mat4 uToRing;
          varying vec3 vRingPos; varying vec3 vRingNormal;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vRingPos = (uToRing * vec4(position, 1.0)).xyz;
          vRingNormal = mat3(uToRing) * normal;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform vec3 uNeon; uniform float uPower;
          varying vec3 vRingPos; varying vec3 vRingNormal;`)
        .replace('#include <opaque_fragment>', `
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
      color: '#0A0A0C', roughness: 0.1, clearcoat: 1, clearcoatRoughness: 0.05,
    });
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vObj;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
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
          }`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          totalEmissiveRadiance += pageInGlass(normalize(vNormal));`);
    };
    return material;
  }

  #haloMaterial() {
    return new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        varying vec3 vN; varying vec3 vV;
        void main() {
          vec4 p = modelViewMatrix * vec4(position, 1.0);
          vN = normalMatrix * normal; vV = -p.xyz;
          gl_Position = projectionMatrix * p;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uNeon; uniform float uPower; varying vec3 vN; varying vec3 vV;
        void main() {
          float f = max(dot(normalize(vN), normalize(vV)), 0.0);
          gl_FragColor = vec4(uNeon, pow(f, 4.0) * (0.3 + 0.3 * uPower));
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
    });
  }
}

export class Satellites {
  constructor(slots) {
    this.calm = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
    this.renderer.toneMapping = THREE.NoToneMapping;       // keeps the signature HEX colors
    this.environment = studioEnvironment(this.renderer, '#6f707c');
    this.scene = new THREE.Scene();
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = 1.15;
    const key = new THREE.DirectionalLight('#ffffff', 2.3);
    key.position.set(-3, 4, 5);
    this.scene.add(key);
    this.camera = new THREE.PerspectiveCamera(18, 1, 0.1, 30);

    this.texture = new THREE.CanvasTexture(document.createElement('canvas'));
    this.texture.colorSpace = THREE.SRGBColorSpace;
    const shared = {
      body: bodyGeometry(),
      visor: visorGeometry(),
      ring: new THREE.TorusGeometry(RING_R, RING_TUBE, 14, 140).rotateX(Math.PI / 2),
      halo: new THREE.TorusGeometry(RING_R, 0.07, 14, 96).rotateX(Math.PI / 2),
      page: { value: this.texture },
      pageOn: { value: 0 },
      pageDark: { value: 0 },
    };
    this.mirror = new PageMirror((canvas, dark) => {
      if (this.texture.image !== canvas || this.pageHeight !== canvas.height) {
        this.texture.dispose();                            // GPU storage has a fixed size
        this.texture.image = canvas;
        this.pageHeight = canvas.height;
      }
      this.texture.needsUpdate = true;
      shared.pageOn.value = 1;
      shared.pageDark.value = dark ? 1 : 0;
    });

    this.cast = Object.entries(slots).map(([name, slot]) => {
      const canvas = document.createElement('canvas');
      canvas.dataset.omoCanvas = '';
      canvas.setAttribute('aria-hidden', 'true');
      canvas.style.cssText = 'display:block;width:100%;height:100%';
      slot.replaceChildren(canvas);
      const satellite = new Satellite(name, shared);
      this.scene.add(satellite.rig);
      return { name, slot, canvas, satellite, ctx: canvas.getContext('2d'), seen: false };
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
    this.frame = undefined;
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
    window.addEventListener('pointermove', (e) => {
      for (const { canvas, satellite, seen } of this.cast) {
        if (!seen || satellite.busy) continue;
        const box = canvas.getBoundingClientRect();
        satellite.lookTarget.set(
          THREE.MathUtils.clamp((e.clientX - box.left - box.width / 2) / 420, -1, 1),
          THREE.MathUtils.clamp((e.clientY - box.top - box.height / 2) / 420, -1, 1));
      }
    }, { signal: this.abort.signal, passive: true });

    this.visibility = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        this.cast.find((m) => m.canvas === entry.target).seen = entry.isIntersecting;
      }
      const any = this.cast.some((m) => m.seen);
      if (any && this.frame === undefined) {
        this.last = undefined;
        this.frame = requestAnimationFrame((now) => this.#tick(now));
      } else if (!any && this.frame !== undefined) {
        cancelAnimationFrame(this.frame);
        this.frame = undefined;
      }
    });
    this.cast.forEach(({ canvas }) => this.visibility.observe(canvas));
  }

  #tick(now) {
    this.frame = requestAnimationFrame((next) => this.#tick(next));
    if (this.last !== undefined && now - this.last < FRAME_MS - 2) return;
    const dt = this.last === undefined ? 0 : Math.min((now - this.last) / 1000, 0.08);
    this.last = now;
    // While one is at work the two that wait need fewer pictures.
    const working = this.cast.some(({ satellite }) => (satellite.zoom ?? 1) > 1);
    this.count = (this.count ?? 0) + 1;
    for (const [index, member] of this.cast.entries()) {
      member.satellite.update(dt, this.calm.matches);
      const waits = working && !((member.satellite.zoom ?? 1) > 1);
      if (member.seen && !(waits && (this.count + index) % 3)) this.#draw(member);
    }
  }

  #draw({ canvas, ctx, satellite }) {
    // Sharp at the size it is shown: `zoom` is how much larger it stands at work.
    const ratio = Math.min(window.devicePixelRatio, 2) * 1.25 * Math.max(satellite.zoom ?? 1, 1);
    const w = Math.round(canvas.clientWidth * ratio);
    const h = Math.round(canvas.clientHeight * ratio);
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    // One drawing surface for all three, as large as the largest: resizing it every frame would stall the page.
    const size = this.renderer.getSize(new THREE.Vector2());
    if (size.x < w || size.y < h) {
      const room = (satellite.zoom ?? 1) > 1 ? 1 : 2.3;      // space for standing larger at work, taken before it is needed
      this.renderer.setSize(Math.max(size.x, Math.ceil(w * room)), Math.max(size.y, Math.ceil(h * room)), false);
    }
    this.renderer.setViewport(0, 0, w, h);
    this.renderer.setScissor(0, 0, w, h);
    this.renderer.setScissorTest(true);

    // Full figure: from just under the feet to the top of the highest hop, and the ring's width.
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const half = Math.max(0.97, 0.86 / (w / h));
    const distance = half / tan + 0.35;
    const top = 1.84;
    this.camera.aspect = w / h;
    this.camera.position.set(0, top - half + distance * 0.07, distance);
    this.camera.lookAt(0, top - half, 0);
    this.camera.updateProjectionMatrix();

    for (const other of this.cast) other.satellite.rig.visible = other.satellite === satellite;
    satellite.beforeRender();
    this.renderer.render(this.scene, this.camera);
    ctx.clearRect(0, 0, w, h);
    const surface = this.renderer.domElement;
    ctx.drawImage(surface, 0, surface.height - h, w, h, 0, 0, w, h);
  }
}
