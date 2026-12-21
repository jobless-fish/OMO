// 실제 공식 사이트와 실제 모델로 보류 → 추천 → 아이디어 → 초안 → Orbit Log → 침묵을 재현합니다.
// 사용자의 데이터가 아닌 임시 폴더에서 실행하고, 결과는 submissions/official-case에 저장합니다.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {cp, mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

if (!process.env.OPENAI_API_KEY?.trim()) {
  console.error('OPENAI_API_KEY가 로컬 환경에 설정되어야 실제 모델로 실행할 수 있습니다.');
  process.exit(1);
}
const source = process.env.CASE_SOURCE || 'https://aifactory.space/ko/competitions/9332';
const listener = createServer().listen(0,'127.0.0.1');
await once(listener,'listening');
const port = listener.address().port;
await new Promise(done => listener.close(done));

const directory = await mkdtemp(join(tmpdir(),'omo-official-'));
const origin = 'http://127.0.0.1:' + port;
const server = spawn(process.execPath,['server.mjs'],{
  env:{...process.env,PORT:String(port),EXPERIENCE_DATA_DIR:directory,EXPERIENCE_OFFICIAL_SYNC:'1'},
  stdio:['ignore','pipe','inherit'],
});
const exited = once(server,'exit');
const read = async () => (await fetch(origin + '/api/state')).json();
async function send(action,input) {
  const response = await fetch(origin + '/api/' + action,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(input),signal:AbortSignal.timeout(180000)});
  const state = await response.json();
  assert.equal(response.status,200,state.error);
  return state;
}
async function until(label,find,minutes = 8) {
  const limit = Date.now() + minutes * 60000;
  while (Date.now() < limit) {
    const state = await read();
    const found = find(state);
    if (found) return {state,found};
    await new Promise(done => setTimeout(done,500));
  }
  throw new Error(label + ' 단계가 제한 시간 안에 끝나지 않았습니다.');
}
const onCase = run => run.source === source && run.trigger === 'official' && run.mode !== 'duplicate-check';

try {
  await Promise.race([once(server.stdout,'data'),exited.then(([code]) => {throw new Error('서버 시작 실패 ' + code);})]);
  const startedAt = new Date().toISOString();
  await send('profile',{goal:'개발',role:'기타',hours:4,prepareAhead:false});
  const first = await until('첫 수집',state => state.officialSources.every(item => ['ok','partial','error'].includes(item.status)));
  console.log('수집 완료');
  const held = first.state.runs.find(onCase);
  assert.equal(held?.status,'hold');
  // The sibling track shares its title and period but is a separate notice, not a duplicate.
  const sibling = first.state.runs.find(run => run.source === source.replace(/9332$/,'9333'));
  if (sibling) assert.equal(sibling.status,'hold');
  const collection = {startedAt,finishedAt:new Date().toISOString(),sources:first.state.officialSources,
    notices:first.state.notices.filter(item => item.officialSource).length,
    decisions:first.state.runs.filter(run => run.trigger === 'official').reduce((count,run) => ({...count,[run.status]:(count[run.status] || 0) + 1}),{})};

  await send('profile',{goal:'개발',role:'대학생',hours:4,nationality:'KR',major:'STEM'});
  const {found:recommended} = await until('추천',state => state.runs.find(run => onCase(run) && run.mode === 'deepagents'));
  assert.equal(recommended.status,'recommended',recommended.reason);
  const id = recommended.notice;
  let state = await send('ideas',{id,brief:'공개 데이터로 소재 분야 문제를 풀어 보고 싶어요. 혼자 시작할 수 있는 작은 범위면 좋겠어요.'});
  state = await send('production',{id,ideaId:state.projects[id].ideas[0].id});
  const draft = state.projects[id].draft;
  state = await send('save-production',{id,draftId:draft.id,text:draft.text});
  const download = await (await fetch(origin + '/production-export/' + id)).text();
  // A second notice: does ObsiO pick up the draft that was just saved to Orbit Log?
  state = await send('ideas',{id:'hackathon',brief:'앞에서 만든 초안을 살릴 수 있는 에이전트를 만들고 싶어요.'});
  const output = resolve('submissions','official-case');
  await mkdir(output,{recursive:true});
  if (process.env.CASE_STATE) await cp(join(directory,'state.json'),process.env.CASE_STATE);

  await send('profile',{goal:'글쓰기',role:'대학생',hours:4,nationality:'KR',major:'STEM'});
  const {state:last} = await until('침묵',current => current.runs.find(run => onCase(run) && run.status === 'silent'));
  const records = last.runs.filter(run => run.source === source || run.notice === id || run.id === sibling?.id || run.notice === 'hackathon');
  await writeFile(join(output,'records.json'),JSON.stringify({dataset:'실제 공식 공고와 검증용 프로필',records},null,2) + '\n');
  await writeFile(join(output,'collection.json'),JSON.stringify(collection,null,2) + '\n');
  await writeFile(join(output,'production-draft.md'),download);
  for (const run of records) console.log(run.id.slice(0,8),run.kind,run.status,run.mode || '',JSON.stringify(run.usage || ''),run.reason || '');
} finally {
  if (server.exitCode === null) {
    server.kill();
    await exited;
  }
  await rm(directory,{recursive:true,force:true});
}
