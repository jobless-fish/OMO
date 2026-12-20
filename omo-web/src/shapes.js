/** Geometry, LED and lighting helpers shared by ORBIT and the satellites. */
import * as THREE from 'three';

/** 5 x 7 dot matrix. */
export const GLYPHS = {
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  '^': ['.....', '..#..', '.#.#.', '#...#', '.....', '.....', '.....'],
  M: ['.....', '.....', '#...#', '##.##', '#.#.#', '#...#', '#...#'],
  _: ['.....', '.....', '.....', '.....', '.....', '.....', '#####'],
};

/** Closed rounded-rectangle outline around (0, 0), grown by `grow`. */
export function roundedOutline(width, height, corner, grow = 0, cornerSteps = 24, edgeSteps = 12) {
  const hw = width / 2 + grow;
  const hh = height / 2 + grow;
  const c = corner + grow;
  const arcs = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([sx, sy], q) =>
    Array.from({ length: cornerSteps + 1 }, (_, i) => {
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
export function loft(loops) {
  const n = loops[0].length;
  const positions = loops.flat().flatMap((v) => v.toArray());
  const index = [];
  for (let r = 0; r < loops.length - 1; r++) {
    for (let k = 0; k < n; k++) {
      const a = r * n + k;
      const b = r * n + ((k + 1) % n);
      index.push(a, b, a + n, b, b + n, a + n);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Pixel-LED face; each instance draws its own dot and soft bloom.
 * `place(x, y)` puts a front-view point on the screen surface and returns
 * { position, normal }. `uniforms.uLid` (1 open, 0 shut) makes it blink.
 */
export function pixelFace({ symbols, pitch, radius, centerY, place, color, uniforms }) {
  const dots = [];
  const columns = symbols.length * 7 - 2;
  symbols.forEach((symbol, g) => GLYPHS[symbol].forEach((line, row) => {
    [...line].forEach((cell, col) => {
      if (cell !== '#') return;
      dots.push({
        x: (g * 7 + col - (columns - 1) / 2) * pitch,
        y: centerY + (3 - row) * pitch,
        row: Math.abs(row - 3) / 3,
      });
    });
  }));
  const spread = 3.2;
  const geometry = new THREE.PlaneGeometry(2, 2).scale(radius * spread, radius * spread, 1);
  geometry.setAttribute('aRow',
    new THREE.InstancedBufferAttribute(new Float32Array(dots.map((d) => d.row)), 1));
  const material = new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uLed: { value: new THREE.Color(color) } },
    vertexShader: /* glsl */ `
      attribute float aRow;
      uniform float uLid;
      varying vec2 vP; varying float vOn;
      void main() {
        vP = (uv * 2.0 - 1.0) * ${spread.toFixed(1)};
        vOn = smoothstep(-0.2, 0.0, uLid - aRow);      // rows switch off towards the middle
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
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
    depthWrite: false,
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
export function studioEnvironment(renderer, background = '#25262c') {
  const room = new THREE.Scene();
  const box = (w, h, position, power) => {
    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color().setScalar(power), side: THREE.DoubleSide,
      }));
    panel.position.set(...position);
    panel.lookAt(0, 0, 0);
    room.add(panel);
  };
  room.add(new THREE.Mesh(
    new THREE.SphereGeometry(20, 32, 16),
    new THREE.MeshBasicMaterial({ color: background, side: THREE.BackSide })));
  box(5, 3.4, [-3.6, 9, -0.6], 7);   // lands above ORBIT's visor, clear of the face
  box(1.4, 6, [8, 1.5, -1.5], 4);
  box(1.2, 5, [-8, -1, -2], 1.6);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(room, 0.008, 0.1, 50);
  pmrem.dispose();
  room.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
  return target;
}

/** Blink timer: call with dt, returns how open the eyes are (1 open, 0 shut). */
export function blinker(firstIn = 3) {
  let wait = firstIn;
  let time = null;
  return {
    now() { time ??= 0; },
    step(dt, auto) {
      if (auto) wait -= dt;
      if (wait <= 0) time ??= 0;
      if (time === null) return 1;
      time += dt;
      const phase = time / 0.24;
      if (phase >= 1) {
        time = null;
        wait = 3 + Math.random() * 4;
        return 1;
      }
      return Math.abs(1 - 2 * phase);
    },
  };
}

export function disposeTree(root) {
  root.traverse((o) => {
    o.geometry?.dispose();
    o.material?.map?.dispose();
    o.material?.dispose();
  });
}
