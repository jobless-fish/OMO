/**
 * Oppo, Obsio and Outo drift around ORBIT. Whoever is given work takes the middle, and ORBIT
 * waits on the orbit in that character's place until the work is done.
 *
 * On the pages for notices, ideas and drafts only the character in charge is there, standing still.
 *
 * Only transforms change, so the page is never laid out again because of the movement.
 */
const TURN = (Math.PI * 2) / 48;              // one round in 48 seconds
const TILT = -0.1;                            // the orbit leans like ORBIT's ring
const SIZE = 0.48;                            // a character's height, as a share of the scene's
const DROP = 0.1;                             // the orbit's middle lies lower, so those in front pass under the face
const MIDDLE = 1.7;                           // how much larger the one in the middle stands
const ASIDE = 0.56;                           // ORBIT's size while it waits
const clamp = (value, low, high) => Math.min(Math.max(value, low), high);

export function startFlight({ trio, host, core, path, workerOf, roomOf }) {
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  const names = trio.cast.map(({ name }) => name);
  const cast = trio.cast.map(({ name, slot, satellite }) =>
    ({ name, satellite, element: slot.closest('.orbit-step') }));
  const orbit = { name: 'orbit', element: core };
  const actors = [...cast, orbit];
  let width = 0;
  let height = 0;
  let angle = Math.PI * 0.5;
  let worker = null;
  let room = null;                            // whose page is open, if it has an owner
  let resting = false;                        // the pointer or keyboard is on one of them
  let seen = false;
  let frame;
  let last;

  function measure() {
    width = host.clientWidth;
    height = host.clientHeight;
    const size = Math.round(height * (room ? 1 : SIZE));
    host.style.setProperty('--s', `${size}px`);
    host.style.setProperty('--c', `${Math.round(height)}px`);
    const [rx, ry] = radii();
    Object.assign(path.style, { width: `${rx * 2}px`, height: `${ry * 2}px`,
      transform: `translate(-50%, -50%) translateY(${height * DROP}px) rotate(${TILT}rad)` });
  }
  function radii() {
    const size = height * SIZE;
    return [Math.max(Math.min(width / 2 - size * 0.55, height * 1.45), 0), height * 0.26];
  }

  /** Where a seat on the orbit is now; `near` runs from 0 behind ORBIT to 1 in front. */
  function seat(index) {
    const [rx, ry] = radii();
    const at = angle + (index * Math.PI * 2) / names.length;
    const [x, y] = [Math.cos(at) * rx, Math.sin(at) * ry];
    const near = (Math.sin(at) + 1) / 2;
    return { x: x * Math.cos(TILT) - y * Math.sin(TILT), y: x * Math.sin(TILT) + y * Math.cos(TILT) + height * DROP, near };
  }

  function step(actor, dt, now) {
    if (room) {
      if (actor.name !== room) return;
      Object.assign(actor, { x: 0, y: 0, vx: 0, vy: 0, size: 1 });
      Object.assign(actor.satellite, { lean: 0, zoom: 1, busy: worker === room });
      actor.element.style.transform = 'translate(-50%, -50%)';
      return;
    }
    const index = names.indexOf(actor.name);
    const inMiddle = worker ? actor.name === worker : actor === orbit;
    const place = inMiddle ? { x: 0, y: 0, near: 1 } : seat(actor === orbit ? names.indexOf(worker) : index);
    const depth = 0.74 + place.near * 0.26;
    const size = inMiddle ? (actor === orbit ? 1 : MIDDLE) : actor === orbit ? ASIDE * depth : depth;
    const bob = inMiddle || calm.matches ? 0 : Math.sin(now / 1100 + index * 2.1) * height * 0.018;
    if (actor.x === undefined || calm.matches) {
      Object.assign(actor, { x: place.x, y: place.y, vx: 0, vy: 0, size });
    } else {
      // Critically damped spring in small fixed steps: quick to leave, no overshoot, steady when frames are slow.
      const pull = 5;
      const steps = Math.ceil(dt / 0.016);
      const h = dt / steps;
      for (let i = 0; i < steps; i++) {
        actor.vx += (pull * pull * (place.x - actor.x) - 2 * pull * actor.vx) * h;
        actor.vy += (pull * pull * (place.y - actor.y) - 2 * pull * actor.vy) * h;
        actor.x += actor.vx * h;
        actor.y += actor.vy * h;
      }
      actor.size += (size - actor.size) * Math.min(dt * 5, 1);
    }
    const { satellite, element } = actor;
    if (satellite) {
      satellite.lean = calm.matches ? 0 : -clamp(actor.vx / 900, -1, 1) * 0.22;
      satellite.busy = inMiddle;
      // Sharp enough for the middle before it gets there; back to normal once it has shrunk again.
      satellite.zoom = inMiddle || actor.size > 1.03 ? MIDDLE : 1;
    }
    // The one in the middle passes in front of those behind it and behind those in front.
    const layer = inMiddle ? 5 : place.near > 0.5 ? 7 : 2;
    if (actor.layer !== layer) element.style.zIndex = actor.layer = layer;
    const far = !inMiddle && place.near < 0.3;
    if (actor.far !== far) element.classList.toggle('is-far', actor.far = far);
    element.style.transform = `translate(-50%, -50%) translate(${actor.x.toFixed(2)}px, ${(actor.y + bob).toFixed(2)}px) scale(${actor.size.toFixed(4)})`;
  }

  function tick(now) {
    frame = requestAnimationFrame(tick);
    const dt = last === undefined ? 0.016 : Math.min((now - last) / 1000, 0.25);
    last = now;
    if (!resting && !calm.matches) angle += dt * TURN;
    for (const actor of actors) step(actor, dt, now);
  }
  function wake() {
    if (seen && frame === undefined) {
      last = undefined;
      frame = requestAnimationFrame(tick);
    } else if (!seen && frame !== undefined) {
      cancelAnimationFrame(frame);
      frame = undefined;
    }
  }

  function assign() {
    const owner = roomOf();
    if (owner !== room) {
      room = owner;
      host.dataset.room = room ?? '';
      resting = false;
      for (const actor of actors) actor.x = undefined;       // start in place, without flying in from the other page
      for (const { name, element } of cast) element.tabIndex = name === room ? -1 : 0;
      measure();
      if (room) trio.hop(room);
    }
    const next = workerOf();
    if (next === worker) return;
    worker = next;
    trio.setActive(worker);
    host.dataset.worker = worker ?? '';
    for (const { name, element } of cast) element.classList.toggle('is-middle', name === worker);
  }

  for (const { element } of cast) {
    for (const type of ['pointerenter', 'focus']) element.addEventListener(type, () => { resting = true; });
    for (const type of ['pointerleave', 'blur']) element.addEventListener(type, () => { resting = false; });
  }
  measure();
  assign();
  new ResizeObserver(measure).observe(host);
  new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; wake(); }).observe(host);
  return assign;
}
