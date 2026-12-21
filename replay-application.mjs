// 이미지·PDF 공고 읽기 → 활동 승인 → 채용 지원서 초안 → 수정 → 저장 → 걸린 시간 기록 → 관심 없음 집계를 실제 사이트와 모델로 실행합니다.
// 활동은 submissions/personal-case/input.json에서 읽고, 프로필은 검증용입니다. 앱의 개인 데이터 폴더는 건드리지 않습니다.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {cp, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

if (!process.env.OPENAI_API_KEY?.trim()) {
  console.error('OPENAI_API_KEY가 로컬 환경에 설정되어야 실제 모델로 실행할 수 있습니다.');
  process.exit(1);
}
const {activity} = JSON.parse(await readFile(resolve('submissions','personal-case','input.json'),'utf8'));
const source = process.env.CASE_SOURCE;
const listener = createServer().listen(0,'127.0.0.1');
await once(listener,'listening');
const port = listener.address().port;
await new Promise(done => listener.close(done));
const directory = await mkdtemp(join(tmpdir(),'omo-application-'));
const origin = 'http://127.0.0.1:' + port;
const server = spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:String(port),EXPERIENCE_DATA_DIR:directory,EXPERIENCE_OFFICIAL_SYNC:'1'},stdio:['ignore','pipe','inherit']});
const exited = once(server,'exit');
async function send(action,input) {
  const response = await fetch(origin + '/api/' + action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),signal:AbortSignal.timeout(180000)});
  const state = await response.json();
  assert.equal(response.status,200,state.error);
  return state;
}
async function until(label,find,seconds = 300) {
  for (const limit = Date.now() + seconds * 1000; Date.now() < limit; await new Promise(done => setTimeout(done,500))) {
    const state = await (await fetch(origin + '/api/state')).json();
    const found = find(state);
    if (found) return {state,found};
  }
  throw new Error(label + ' 단계가 제한 시간 안에 끝나지 않았습니다.');
}
try {
  await Promise.race([once(server.stdout,'data'),exited.then(([code]) => {throw new Error('서버 시작 실패 ' + code);})]);
  await send('profile',{goal:'기획',role:'교육생',hours:4,nationality:'KR',birthYear:2001,prepareAhead:false});
  let state = await send('draft',{id:'own',...activity,demo:false});
  const own = state.activities.at(-1).id;
  state = await send('decision',{id:own,draftId:state.drafts[own].id,decision:'approve',text:state.drafts[own].text});

  const fits = current => current.notices.filter(item => item.job && current.cards[item.id]?.status === 'recommended' && (!source || item.source === source)).sort((a,b) => b.closes.localeCompare(a.closes))[0];
  const {found:job} = await until('채용 추천',current => current.officialSources.every(item => ['ok','partial','error'].includes(item.status)) && fits(current));
  console.log('채용 추천 ·',job.organization,'·',job.title);
  state = await send('application',{id:job.id});
  assert.ok(state.projects[job.id].draft.trace.length && state.projects[job.id].draft.trace.every(item => item.record?.title === activity.title));
  const first = state.projects[job.id].draft.text;
  state = await send('application',{id:job.id,request:'지원 동기와 입사 후 하고 싶은 일을 더 짧게 줄여줘'});
  const draft = state.projects[job.id].draft;
  assert.notEqual(draft.text,first);
  state = await send('save-production',{id:job.id,draftId:draft.id,text:draft.text});
  assert.equal(state.archive.find(item => item.id === draft.id).application,true);

  const {state:read} = await until('첨부 읽기',current => current.runs.some(run => run.kind === 'attachment'));
  const attachments = read.runs.filter(run => run.kind === 'attachment');
  for (const run of attachments) console.log('첨부 ·',run.title.slice(0,40),'·',run.reason);

  // A plan with hours in it, then how long the work really took: the next plan has to be smaller.
  const notice = read.notices.find(item => !item.job && !item.officialSource && item.skills.includes('기획') && read.date <= item.closes && read.date >= item.opens);
  state = await send('ideas',{id:notice.id});
  state = await send('production',{id:notice.id,ideaId:state.projects[notice.id].ideas[0].id});
  const plan = state.projects[notice.id].draft;
  state = await send('save-production',{id:notice.id,draftId:plan.id,text:plan.text});
  const {planned} = state.archive.find(item => item.id === plan.id);
  state = await send('time',{id:plan.id,minutes:planned * 2});
  assert.equal(state.pace.factor,2);
  state = await send('production',{id:notice.id,ideaId:state.projects[notice.id].ideas[0].id});
  state = await send('save-production',{id:notice.id,draftId:state.projects[notice.id].draft.id,text:state.projects[notice.id].draft.text});
  const again = state.archive.find(item => item.id === state.projects[notice.id].draft.id).planned;
  console.log('시간 계획 ·',planned + '분 → 실제',planned * 2 + '분 기록 → 다음 계획',again + '분');
  assert.ok(again <= 120);
  const other = state.notices.find(item => item.id !== job.id && state.cards[item.id]?.status === 'recommended' && state.cards[item.id].automatic);
  if (other) state = await send('feedback',{id:other.id,value:'no'});
  console.log('추천 집계 ·',JSON.stringify(state.stats));

  const output = resolve('submissions','application-case');
  await mkdir(output,{recursive:true});
  const ids = new Set([job.id,notice.id,own,other?.id]);
  const records = state.runs.filter(run => run.kind === 'attachment' || (ids.has(run.notice) && !(run.kind === 'review' && run.notice === notice.id && run.mode === 'duplicate-check')));
  await writeFile(join(output,'records.json'),JSON.stringify({dataset:'실제 채용 공고와 본인이 승인한 활동 기록, 검증용 프로필',pace:state.pace,stats:state.stats,records},null,2) + '\n');
  await writeFile(join(output,'application-draft.md'),draft.text + '\n');
  if (process.env.CASE_STATE) await cp(join(directory,'state.json'),process.env.CASE_STATE);
  for (const run of records) console.log(run.id.slice(0,8),run.kind,run.status,JSON.stringify(run.usage || ''),(run.reason || '').slice(0,80));
} finally {
  if (server.exitCode === null) { server.kill(); await exited; }
  await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
