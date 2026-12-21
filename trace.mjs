import {inventsPast} from './agent.mjs';
import {recordSections} from './folio.mjs';

const squash = text => text.replace(/[\s.,!?'"“”‘’·:;()\[\]\-*>#]+/g,'').toLowerCase();
const clean = line => line.replace(/^[\s>*-]+/,'').replace(/\*\*/g,'').trim();

// Points every sentence about the user's past at the approved record it came from. Sentences are found by where they
// stand (an experience section) or by what they say, so one the user or the model added later is noticed as well.
export function traceExperience(text,records) {
  const lines = records.flatMap(record => recordSections(record.text).flatMap(section => section.lines.map(line => ({key:squash(line),labelled:squash(section.name + line),record:{id:record.id,title:record.title},part:section.name}))));
  const titles = records.map(record => ({key:squash(record.title),record:{id:record.id,title:record.title}}));
  const found = [];
  let inside = false;
  for (const raw of (text || '').split('\n')) {
    const heading = raw.match(/^(#{1,4})\s+(.*)/);
    if (heading) { if (heading[1].length < 3) inside = /경험|이력|활동 기록/.test(heading[2]); continue; }
    const line = clean(raw);
    const key = squash(line);
    if (!key || /^활용 계획\s*:/.test(line) || !(inside || inventsPast(line))) continue;
    const exact = lines.find(item => item.key === key || item.labelled === key) || titles.find(item => item.key === key) ||
      // A shortened copy still counts when it is a real part of the record's own sentence.
      (key.length >= 8 ? lines.find(item => item.key.includes(key)) : undefined);
    found.push({text:line.slice(0,200),...(exact && {record:exact.record,part:exact.part || '활동 이름'})});
  }
  return found;
}

// How long finished work really took against its plan. Only slower than planned changes the next plan:
// a plan must never ask for more hours than the user has.
export function paceOf(timings = {}) {
  const ratios = Object.values(timings).filter(item => item.planned > 0 && item.minutes > 0)
    .sort((a,b) => b.at.localeCompare(a.at)).slice(0,5).map(item => item.minutes / item.planned).sort((a,b) => a - b);
  if (!ratios.length) return {count:0,ratio:1,factor:1};
  const middle = ratios.length >> 1;
  const ratio = ratios.length % 2 ? ratios[middle] : (ratios[middle - 1] + ratios[middle]) / 2;
  return {count:ratios.length,ratio:Math.round(ratio * 100) / 100,factor:Math.min(3,Math.max(1,Math.round(ratio * 100) / 100))};
}
// The hours a plan may fill so that, at the user's own pace, it still ends in time.
export const pacedHours = (hours,factor = 1) => factor > 1 ? Math.max(.5,Math.floor(hours / factor * 2) / 2) : hours;

// What the user did with what was recommended. Few answers say little, so a share is given only from ten on.
export const answersNeeded = 10;
export function recommendationStats(snapshot,saved,shown = []) {
  const recommended = new Set([...shown,...Object.keys(snapshot.feedback || {}),...snapshot.runs.filter(run => run.kind === 'review' && run.status === 'recommended' && !run.context?.historical && (run.trigger || run.context?.automatic)).map(run => run.notice)]);
  const feedback = snapshot.feedback || {};
  const count = {recommended:recommended.size,saved:0,dismissed:0,open:0};
  for (const id of recommended) {
    if (saved.has(id)) count.saved++;
    else if (feedback[id]?.value === 'no') count.dismissed++;
    else count.open++;
  }
  const answered = count.saved + count.dismissed;
  return {...count,answered,needed:answersNeeded,...(answered >= answersNeeded && {share:Math.round(count.saved / answered * 100)})};
}
