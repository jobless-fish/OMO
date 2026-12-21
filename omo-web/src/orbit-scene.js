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
import { OrbitCore } from './orbit-core.js';
import { Satellites } from './satellites.js';
import { startFlight } from './orbit-flight.js';
import css from './orbit-scene.css?inline';

const $ = (selector) => document.querySelector(selector);
const intro = $('#intro');
const host = $('#orbit-visual');

const textOf = (selector) => $(selector)?.textContent.trim() ?? '';

/** What ORBIT says: a headline about now, then the overall picture. */
function compose() {
  const headline = textOf('#agent-live p');
  if (!headline) return null;               // app.js has not drawn its state yet
  const detail = textOf('#agent-live small');
  const now = {
    oppo: () => `오포가 공고를 확인하고 있어요.${detail ? ` (${detail})` : ''}`,
    obsio: () => `옵시오가 경험을 엮고 있어요.${detail ? ` (${detail})` : ''}`,
    outo: () => `오토가 초안을 만들고 있어요.${detail ? ` (${detail})` : ''}`,
    idle: () => {
      const next = detail.match(/\d{1,2}:\d{2}/)?.[0];
      if (next) return `궤도는 안정적이에요. ${next}에 오포가 새 공고를 다시 확인할게요. 🪐`;
      return '궤도는 안정적이에요. 오늘은 어디부터 살펴볼까요? 🪐';
    },
  }[intro.dataset.orbit] ?? (() => headline);

  const rest = [];
  const picks = parseInt(textOf('#recommendation-count'), 10);
  if (picks > 0) rest.push(`살펴볼 추천 공고가 ${picks}건 있어요. ✨`);
  else if (picks === 0) rest.push('조건에 맞는 새 추천은 아직 없어요.');

  const pills = [...document.querySelectorAll('#official-sources .source-pill')];
  const count = (name) => pills.filter((pill) => pill.classList.contains(name)).length;
  if (pills.length) {
    rest.push(`공식 출처 ${pills.length}곳 중 ${count('ok')}곳 확인을 마쳤어요.`);
    const trouble = count('error') + count('partial');
    if (trouble) rest.push(`${trouble}곳은 다시 확인이 필요해요.`);
  }
  return { now: now(), rest: rest.join(' ') };
}

function addBriefing() {
  const box = document.createElement('div');
  box.id = 'orbit-briefing';
  box.innerHTML = '<span>ORBIT 브리핑</span><p></p><p></p>';
  const [first, second] = box.querySelectorAll('p');
  $('#agent-live').before(box);

  const refresh = () => {
    const brief = compose();
    box.hidden = !brief;
    if (!brief) return;
    if (first.textContent !== brief.now) first.textContent = brief.now;
    if (second.textContent !== brief.rest) second.textContent = brief.rest;
  };
  const observer = new MutationObserver(refresh);
  for (const selector of ['#agent-live', '#recommendation-count', '#official-sources']) {
    const target = $(selector);
    if (target) observer.observe(target, { childList: true, characterData: true, subtree: true });
  }
  observer.observe(intro, { attributes: true, attributeFilter: ['data-orbit'] });
  refresh();
}

function startCore() {
  const core = new OrbitCore($('.orbit-core'), { canvas: $('#orbit-canvas') });
  host.dataset.renderer = 'webgl';
  let orbit = intro.dataset.orbit;
  new MutationObserver(() => {
    if (intro.dataset.orbit === orbit) return;
    orbit = intro.dataset.orbit;
    core.pulse();
  }).observe(intro, { attributes: true, attributeFilter: ['data-orbit'] });
}

function startSatellites() {
  const steps = Object.fromEntries(['oppo', 'obsio', 'outo'].map((name) =>
    [name, $(`.orbit-route .orbit-step.${name}`)]).filter(([, step]) => step));
  const slots = Object.fromEntries(Object.entries(steps).map(([name, step]) =>
    [name, step.querySelector('.orbit-face')]));
  const trio = new Satellites(slots);
  $('.orbit-route').dataset.renderer = 'webgl';

  // Work asked for in the conversation comes first, then whatever runs in the background.
  const workerOf = () => {
    const desk = [...document.querySelectorAll('#chat-log .work-stage')].at(-1)?.dataset.worker;
    return [desk, intro.dataset.orbit].find((name) => steps[name]) ?? null;
  };
  // These pages belong to one character each.
  const roomOf = () => ({ notices: 'oppo', studio: 'obsio', outo: 'outo' })[intro.dataset.view] ?? null;
  const follow = startFlight({ trio, host, core: $('.orbit-core'), path: $('.orbit-path'), workerOf, roomOf });
  new MutationObserver(follow).observe(intro, { attributes: true, attributeFilter: ['data-orbit', 'data-view'] });
  for (const [name, step] of Object.entries(steps)) {
    step.addEventListener('pointerenter', () => trio.hop(name));
    step.addEventListener('focus', () => trio.hop(name));
    new MutationObserver(follow).observe(step, { attributes: true, attributeFilter: ['class'] });
  }
}

if (intro && host) {
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
  addBriefing();
  // ORBIT's name is drawn once, so its typeface has to be there first; a slow one is not waited for.
  await Promise.race([
    document.fonts.load('600 200px "Pretendard Variable"', 'ORBIT').catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ]);
  // Without WebGL the page keeps its own text faces and the briefing still works.
  for (const start of [startCore, startSatellites]) {
    try {
      start();
    } catch (error) {
      host.dataset.renderer = 'none';         // the page shows its drawn rings and text faces instead
      console.warn('OMO character could not start:', error);
    }
  }
}
