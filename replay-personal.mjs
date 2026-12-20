// 사용자 본인의 프로필과 활동 기록으로 추천 → 활동 승인 → 아이디어 → 초안 → 저장을 실제 사이트와 모델로 실행합니다.
// 입력은 submissions/personal-case/input.json에서 읽습니다. 앱의 개인 데이터 폴더는 건드리지 않습니다.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {cp, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

if (!process.env.OPENAI_API_KEY?.trim()) {
  console.error('OPENAI_API_KEY가 로컬 환경에 설정되어야 실제 모델로 실행할 수 있습니다.');
  process.exit(1);
}
const output = resolve('submissions','personal-case');
const {profile,activity,source,brief = ''} = JSON.parse(await readFile(join(output,'input.json'),'utf8'));
const listener = createServer().listen(0,'127.0.0.1');
await once(listener,'listening');
const port = listener.address().port;
await new Promise(done => listener.close(done));

const directory = await mkdtemp(join(tmpdir(),'omo-personal-'));
const origin = 'http://127.0.0.1:' + port;
const server = spawn(process.execPath,['server.mjs'],{
  env:{...process.env,PORT:String(port),EXPERIENCE_DATA_DIR:directory,EXPERIENCE_OFFICIAL_SYNC:'1'},
  stdio:['ignore','pipe','inherit'],
});
const exited = once(server,'exit');
async function send(action,input) {
  const response = await fetch(origin + '/api/' + action,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(input),signal:AbortSignal.timeout(180000)});
  const state = await response.json();
  assert.equal(response.status,200,state.error);
  return state;
}
try {
  await Promise.race([once(server.stdout,'data'),exited.then(([code]) => {throw new Error('서버 시작 실패 ' + code);})]);
  let state = await send('profile',profile);
  for (const limit = Date.now() + 8 * 60000; ; ) {
    state = await (await fetch(origin + '/api/state')).json();
    if (state.officialSources.every(item => ['ok','partial','error'].includes(item.status))) break;
    assert.ok(Date.now() < limit,'공고 수집이 제한 시간 안에 끝나지 않았습니다.');
    await new Promise(done => setTimeout(done,500));
  }
  const recommended = state.runs.find(run => run.source === source && run.mode === 'deepagents');
  console.log('판단',recommended?.status,recommended?.reason || state.runs.find(run => run.source === source)?.reason);
  assert.equal(recommended?.status,'recommended');
  const id = recommended.notice;

  state = await send('draft',{id:'own',...activity,demo:false});
  const own = state.activities.at(-1).id;
  const record = state.drafts[own];
  state = await send('decision',{id:own,draftId:record.id,decision:'approve',text:record.text});
  state = await send('ideas',{id,brief});
  // The user picks one of two ideas. Here the first one that uses the recorded activity is picked.
  const idea = state.projects[id].ideas.find(item => item.experience) || state.projects[id].ideas[0];
  state = await send('production',{id,ideaId:idea.id});
  const draft = state.projects[id].draft;
  state = await send('save-production',{id,draftId:draft.id,text:draft.text});

  const records = state.runs.filter(run => run.source === source || [id,own].includes(run.notice));
  await writeFile(join(output,'records.json'),JSON.stringify({records},null,2) + '\n');
  await writeFile(join(output,'activity.md'),await (await fetch(origin + '/export/' + own)).text());
  await writeFile(join(output,'production-draft.md'),await (await fetch(origin + '/production-export/' + id)).text());
  if (process.env.CASE_STATE) await cp(join(directory,'state.json'),process.env.CASE_STATE);
  for (const run of records) console.log(run.id.slice(0,8),run.kind,run.status,run.usage ? JSON.stringify(run.usage) : '');
} finally {
  if (server.exitCode === null) { server.kill(); await exited; }
  await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
