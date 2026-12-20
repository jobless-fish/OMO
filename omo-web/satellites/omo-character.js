/**
 * OmoCharacter - one body, three personas. Framework-agnostic.
 *
 *   const omo = new OmoCharacter(element, { persona: 'oppo', onChange: (key) => {} });
 *   await omo.ready;
 *   omo.setPersona('obsio');
 *   omo.dispose();              // call on unmount
 *
 * The canvas is transparent and fills `element`, which needs a size of its own.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

// color: signature HEX. sway / tempo / hop: how the persona carries itself.
export const PERSONAS = {
  oppo:  { node: 'Oppo',  color: '#FFD600', sway: 0.05,  tempo: 3.0, hop: 0.2 },
  obsio: { node: 'Obsio', color: '#7C4DFF', sway: 0.028, tempo: 0.9, hop: 0.07 },
  outo:  { node: 'Outo',  color: '#00E676', sway: 0.022, tempo: 1.6, hop: 0.12 },
};
const KEYS = Object.keys(PERSONAS);

// Same numbers as omo_build.py.
const HEIGHT = 1.65;
const RING_RADIUS = 0.6875;
const RING_Y = HEIGHT / 2;
const FACE_Y = HEIGHT * (1 - 0.15 - 0.38 / 2);

const SWITCH_SECONDS = 1.1;
const BLINK_SECONDS = 0.16;

const clamp01 = (v) => Math.min(Math.max(v, 0), 1);
const easeInOut = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

export class OmoCharacter {
  constructor(container, { persona = 'oppo', modelPath = '/models/', onChange } = {}) {
    if (!PERSONAS[persona]) throw new Error(`Unknown persona: ${persona}`);
    this.container = container;
    this.persona = persona;
    this.onChange = onChange;
    this.disposed = false;

    this.calm = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.time = 0;
    this.switching = null;          // { t, from: Color, ringFrom, swapped }
    this.blink = null;              // seconds into the current blink
    this.nextBlink = 2.5;
    this.look = new THREE.Vector2();
    this.lookTarget = new THREE.Vector2();
    this.neon = new THREE.Color(PERSONAS[persona].color);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    // No tone mapping: the signature colors reach the screen as their exact HEX.
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.canvas = this.renderer.domElement;
    this.canvas.style.cssText = 'display:block;width:100%;height:100%';
    this.canvas.setAttribute('aria-hidden', 'true');
    container.append(this.canvas);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(24, 1, 0.1, 50);
    this.#addLights();

    this.ready = this.#load(modelPath);
    this.#listen();
  }

  setPersona(key) {
    if (!PERSONAS[key]) throw new Error(`Unknown persona: ${key}`);
    if (key === this.persona || this.disposed) return;
    this.persona = key;
    if (this.rig) {
      this.switching = {
        t: 0,
        swapped: false,
        from: this.neon.clone(),
        ringFrom: this.orbit.rotation.y % (Math.PI * 2),
      };
    } else {
      this.neon.set(PERSONAS[key].color);
    }
    this.onChange?.(key);
  }

  next() {
    this.setPersona(KEYS[(KEYS.indexOf(this.persona) + 1) % KEYS.length]);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    this.abort.abort();
    this.resizer.disconnect();
    this.visibility.disconnect();
    this.scene.traverse((o) => this.#free(o));
    this.scene.environment?.dispose();
    this.renderer.dispose();
    this.canvas.remove();
  }

  // ------------------------------------------------------------- setup

  #addLights() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.scene.environment = pmrem.fromScene(room, 0.02).texture;
    this.scene.environmentIntensity = 0.42;
    room.dispose();
    pmrem.dispose();

    const key = new THREE.DirectionalLight('#ffffff', 1.35);
    key.position.set(-3, 5, 4);
    const rim = new THREE.DirectionalLight('#dfe6ff', 0.9);
    rim.position.set(3, 3, -4);
    this.scene.add(key, rim);
  }

  async #load(path) {
    const loader = new GLTFLoader();
    const files = await Promise.all(KEYS.map((k) => loader.loadAsync(`${path}omo_${k}.glb`)));
    if (this.disposed) {
      files.forEach((f) => f.scene.traverse((o) => this.#free(o)));
      return;
    }
    const part = (i, name) => files[i].scene.getObjectByName(`${PERSONAS[KEYS[i]].node}_${name}`);

    // Body, visor and ring are identical in all three files: keep the first set.
    this.body = part(0, 'Body');
    const visor = part(0, 'Visor');
    this.ring = part(0, 'Ring');
    const spare = [1, 2].flatMap((i) => ['Body', 'Visor', 'Ring'].map((n) => part(i, n)));

    this.neonMaterial = new THREE.MeshBasicMaterial({ color: this.neon });
    this.ring.material = this.neonMaterial;
    this.#lightBodyFromRing(this.body.material);

    this.faces = {};
    this.logos = {};
    this.rig = new THREE.Group();          // pivots on the floor, so it rocks on its base
    this.faceGroup = new THREE.Group();    // pivots on the eye line, so it can blink
    this.faceGroup.position.y = FACE_Y;
    KEYS.forEach((key, i) => {
      const face = part(i, 'Face');
      face.material = this.neonMaterial;
      face.position.y -= FACE_Y;
      face.visible = key === this.persona;
      this.faces[key] = face;
      this.faceGroup.add(face);

      const logo = part(i, 'Logo');
      logo.material = logo.material.clone();
      logo.material.transparent = true;
      logo.material.opacity = key === this.persona ? 1 : 0;
      this.logos[key] = logo;
    });

    this.orbit = new THREE.Group();        // turning this swings the tilted ring around
    this.orbit.position.y = RING_Y;
    this.ring.position.set(0, 0, 0);
    this.halo = this.#makeHalo();
    this.ring.add(this.halo);
    this.orbit.add(this.ring);

    this.rig.add(this.body, visor, this.faceGroup, ...Object.values(this.logos), this.orbit);
    this.scene.add(this.rig, this.#makeFloor());
    spare.forEach((o) => this.#free(o));

    this.#resize();
    this.#run();
  }

  /** Tints the body near the ring, standing in for the light a real neon tube would cast. */
  #lightBodyFromRing(material) {
    this.ringMatrix = { value: new THREE.Matrix4() };
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uToRing = this.ringMatrix;
      shader.uniforms.uNeon = { value: this.neon };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          uniform mat4 uToRing;
          varying vec3 vRingPos;
          varying vec3 vRingNormal;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vRingPos = (uToRing * vec4(position, 1.0)).xyz;
          vRingNormal = mat3(uToRing) * normal;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform vec3 uNeon;
          varying vec3 vRingPos;
          varying vec3 vRingNormal;`)
        .replace('#include <opaque_fragment>', `
          vec2 flatDir = vRingPos.xz / max(length(vRingPos.xz), 1e-4);
          vec3 toRing = vec3(flatDir.x, 0.0, flatDir.y) * ${RING_RADIUS} - vRingPos;
          float d2 = dot(toRing, toRing);
          float facing = max(dot(normalize(vRingNormal), toRing / sqrt(d2)), 0.0);
          float spill = min(facing * 0.026 / (d2 + 0.012), 0.6);
          outgoingLight = mix(outgoingLight, uNeon, spill);
          #include <opaque_fragment>`);
    };
  }

  /** Soft glow around the ring. Cheaper than bloom, and works on a transparent canvas. */
  #makeHalo() {
    return new THREE.Mesh(
      new THREE.TorusGeometry(RING_RADIUS, 0.075, 20, 128).rotateX(Math.PI / 2),
      new THREE.ShaderMaterial({
        uniforms: { uNeon: { value: this.neon } },
        vertexShader: `
          varying vec3 vN; varying vec3 vV;
          void main() {
            vec4 p = modelViewMatrix * vec4(position, 1.0);
            vN = normalMatrix * normal; vV = -p.xyz;
            gl_Position = projectionMatrix * p;
          }`,
        fragmentShader: `
          uniform vec3 uNeon; varying vec3 vN; varying vec3 vV;
          void main() {
            float f = max(dot(normalize(vN), normalize(vV)), 0.0);
            gl_FragColor = vec4(uNeon, pow(f, 4.0) * 0.34);
            #include <colorspace_fragment>
          }`,
        transparent: true,
        depthWrite: false,
      }),
    );
  }

  #makeFloor() {
    this.floor = new THREE.Mesh(
      new THREE.PlaneGeometry(5, 5).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        uniforms: { uNeon: { value: this.neon }, uLift: { value: 0 } },
        vertexShader: `
          varying vec2 vP;
          void main() {
            vP = position.xz;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: `
          uniform vec3 uNeon; uniform float uLift; varying vec2 vP;
          void main() {
            float r = length(vP);
            float contact = exp(-pow(r / (0.27 + uLift * 0.5), 2.0)) * (0.75 - uLift * 1.8);
            float soft = exp(-pow(r / 0.62, 2.0)) * 0.3;
            float shade = clamp(contact + soft, 0.0, 1.0);
            float glow = exp(-pow((r - 0.72) / 0.42, 2.0)) * 0.13;
            float a = shade + glow * (1.0 - shade);
            gl_FragColor = vec4(uNeon * glow * (1.0 - shade) / max(a, 1e-4), a);
            #include <colorspace_fragment>
          }`,
        transparent: true,
        depthWrite: false,
      }),
    );
    return this.floor;
  }

  // ------------------------------------------------------- interaction

  #listen() {
    this.abort = new AbortController();
    const { signal } = this.abort;
    const ray = new THREE.Raycaster();
    const point = new THREE.Vector2();
    const hits = (e) => {
      if (!this.rig) return false;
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
    this.canvas.addEventListener('click', (e) => hits(e) && this.next(), { signal });

    this.resizer = new ResizeObserver(() => this.#resize());
    this.resizer.observe(this.container);
    this.onScreen = true;
    this.visibility = new IntersectionObserver(([entry]) => {
      this.onScreen = entry.isIntersecting;
      this.#run();
    });
    this.visibility.observe(this.container);
  }

  #resize() {
    const { clientWidth: w, clientHeight: h } = this.container;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Back off until both the height and the ring's width fit, with room to hop.
    const half = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const distance = Math.max(1.12 / half, 0.88 / (half * this.camera.aspect)) + 0.5;
    this.camera.position.set(0, 0.88 + distance * 0.09, distance);
    this.camera.lookAt(0, 0.88, 0);
    this.camera.updateProjectionMatrix();
    if (this.rig) this.#render();
  }

  // --------------------------------------------------------- animation

  #run() {
    if (!this.rig || this.disposed) return;
    this.last = undefined;
    this.renderer.setAnimationLoop(this.onScreen ? (now) => {
      const dt = this.last === undefined ? 0 : Math.min((now - this.last) / 1000, 0.05);
      this.last = now;
      this.#update(dt);
      this.#render();
    } : null);
  }

  #update(dt) {
    const calm = this.calm.matches;
    const mood = PERSONAS[this.persona];
    this.time += dt;

    let hop = 0;
    let lid = 1;
    if (this.switching) {
      const s = this.switching;
      s.t = Math.min(s.t + dt / SWITCH_SECONDS, 1);
      lid = s.t < 0.22 ? 1 - s.t / 0.22 : clamp01((s.t - 0.3) / 0.16);
      if (s.t >= 0.22 && !s.swapped) {
        s.swapped = true;
        for (const key of KEYS) this.faces[key].visible = key === this.persona;
      }
      this.neon.lerpColors(s.from, new THREE.Color(mood.color), clamp01((s.t - 0.1) / 0.4));
      if (!calm) {
        hop = Math.sin(Math.PI * clamp01((s.t - 0.2) / 0.5)) * mood.hop;
        this.orbit.rotation.y = THREE.MathUtils.lerp(s.ringFrom, Math.PI * 2, easeInOut(s.t));
      }
      if (s.t === 1) {
        this.orbit.rotation.y = 0;
        this.switching = null;
      }
    } else if (!calm) {
      this.nextBlink -= dt;
      if (this.nextBlink <= 0 && this.blink === null) this.blink = 0;
      if (this.blink !== null) {
        this.blink += dt;
        lid = Math.abs(1 - (2 * this.blink) / BLINK_SECONDS);
        if (this.blink >= BLINK_SECONDS) {
          lid = 1;
          this.blink = null;
          this.nextBlink = 2 + Math.random() * 3.5;
        }
      }
    }
    this.faceGroup.scale.y = Math.max(lid, 0.02);
    this.faceGroup.visible = lid > 0.03;
    this.neonMaterial.color.copy(this.neon);

    for (const key of KEYS) {
      const m = this.logos[key].material;
      m.opacity = THREE.MathUtils.damp(m.opacity, key === this.persona ? 1 : 0, 9, dt);
      this.logos[key].visible = m.opacity > 0.01;
    }

    const follow = calm ? 0 : 1;
    this.look.x = THREE.MathUtils.damp(this.look.x, this.lookTarget.x * follow, 5, dt);
    this.look.y = THREE.MathUtils.damp(this.look.y, this.lookTarget.y * follow, 5, dt);
    const beat = this.time * mood.tempo;
    const sway = calm ? 0 : mood.sway;
    this.rig.rotation.set(this.look.y * 0.1,
                          this.look.x * 0.5,
                          Math.sin(beat) * sway - this.look.x * 0.05);
    this.rig.position.y = hop;
    this.orbit.position.y = RING_Y + (calm ? 0 : Math.sin(beat * 0.7 + 1) * 0.012);
    this.floor.material.uniforms.uLift.value = hop;
  }

  #render() {
    this.scene.updateMatrixWorld();
    this.ringMatrix.value.copy(this.ring.matrixWorld).invert().multiply(this.body.matrixWorld);
    this.renderer.render(this.scene, this.camera);
  }

  #free(object) {
    object.geometry?.dispose();
    object.material?.dispose();
  }
}
