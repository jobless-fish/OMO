/**
 * Lets Oppo, Obsio and Outo leave their waiting place and work inside the conversation.
 *
 * app.js draws an empty `.work-spot[data-worker="oppo"]` while a step is running. The matching
 * character hops over to it, works there, and hops back once the spot is gone. Only the canvas
 * moves; its slot stays in the dock, so the page never reflows because of it.
 */
const clamp = (value, low, high) => Math.min(Math.max(value, low), high);
const centre = (box) => [box.left + box.width / 2, box.bottom];

export function startWorkStage(trio, log) {
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  const actors = trio.cast.map(({ name, slot, canvas, satellite }) =>
    ({ name, slot, canvas, satellite, x: 0, y: 0, vx: 0, vy: 0, size: 1, walked: 0 }));
  let frame;
  let last;

  /** The spot this character should be at, unless it has scrolled out of the conversation. */
  function spotOf(name) {
    const spot = log.querySelector(`.work-spot[data-worker="${name}"]`);
    const box = spot?.getBoundingClientRect();
    if (!box?.height) return null;
    const view = log.getBoundingClientRect();
    const middle = box.top + box.height / 2;
    return middle > view.top && middle < view.bottom ? box : null;
  }

  function move(actor, dt, spot, home) {
    const { canvas, satellite } = actor;
    let [tx, ty, size] = [0, 0, 1];
    if (spot && home.height) {
      const [sx, sy] = centre(spot);
      const [hx, hy] = centre(home);
      [tx, ty, size] = [sx - hx, sy - hy, spot.height / home.height];
    }
    const away = Boolean(spot);
    satellite.zoom = away || actor.size > 1.02 ? Math.max(size, actor.zoom ?? 1) : 1;
    actor.zoom = satellite.zoom;
    if (actor.away !== away) {
      actor.away = away;
      actor.slot.parentElement.classList.toggle('is-away', away);
      satellite.hop();
    }
    if (calm.matches) {
      Object.assign(actor, { x: tx, y: ty, vx: 0, vy: 0, size });
    } else {
      // Critically damped spring: quick to leave, no overshoot on arrival.
      // Small fixed steps keep it stable, and on time, when the page draws slowly.
      const pull = 7;
      const steps = Math.ceil(dt / 0.016);
      const h = dt / steps;
      for (let i = 0; i < steps; i++) {
        actor.vx += (pull * pull * (tx - actor.x) - 2 * pull * actor.vx) * h;
        actor.vy += (pull * pull * (ty - actor.y) - 2 * pull * actor.vy) * h;
        actor.x += actor.vx * h;
        actor.y += actor.vy * h;
      }
      actor.size += (size - actor.size) * Math.min(dt * 7, 1);
    }
    const speed = Math.hypot(actor.vx, actor.vy);
    const left = Math.hypot(tx - actor.x, ty - actor.y);
    const settled = left < 1 && speed < 8;
    actor.walked += speed * dt;
    const hop = settled ? 0 : Math.abs(Math.sin(actor.walked / 42)) * clamp(speed / 500, 0, 1) * 24;
    satellite.lean = settled ? 0 : -clamp(actor.vx / 900, -1, 1) * 0.22;
    satellite.busy = away && left < 14;
    if (settled && !away) {
      Object.assign(actor, { x: 0, y: 0, vx: 0, vy: 0, size: 1 });
      canvas.style.transform = '';
      return false;
    }
    canvas.style.transform = `translate(${actor.x.toFixed(1)}px, ${(actor.y - hop).toFixed(1)}px) scale(${actor.size.toFixed(3)})`;
    return true;
  }

  function tick(now) {
    const dt = last === undefined ? 0.016 : Math.min((now - last) / 1000, 0.5);
    last = now;
    // Measure everything first, then move: mixing the two makes the browser lay the page out again each time.
    const places = actors.map(({ name, slot }) => [spotOf(name), slot.getBoundingClientRect()]);
    const moving = actors.map((actor, i) => move(actor, dt, ...places[i])).some(Boolean);
    frame = moving ? requestAnimationFrame(tick) : undefined;
  }
  function wake() {
    if (frame !== undefined) return;
    last = undefined;
    frame = requestAnimationFrame(tick);
  }
  for (const { canvas } of actors) canvas.style.transformOrigin = '50% 100%';
  new MutationObserver(() => { if (log.querySelector('.work-spot')) wake(); })
    .observe(log, { childList: true, subtree: true });
  log.addEventListener('scroll', () => { if (log.querySelector('.work-spot')) wake(); }, { passive: true });
}
