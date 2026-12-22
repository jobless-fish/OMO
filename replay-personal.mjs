// 사용자 본인의 프로필과 활동 기록으로 활동 승인 → 추천 → 먼저 준비한 초안 → 대화로 수정 → 저장을 실제 사이트와 모델로 실행합니다.
// 공고가 마감된 뒤에는 submissions/personal-case/notice.json에 저장한 공고와 그때의 시각으로 재현합니다. --saved를 붙이면 마감 전에도 그렇게 합니다.
// 입력은 submissions/personal-case/input.json에서 읽습니다. 앱의 개인 데이터 폴더는 건드리지 않습니다.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {cp, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

if (!process.env.OPENAI_API_KEY?.trim()) {
  console.error('OPENAI_API_KEY가 로컬 환경에 설정되어야 실제 모델로 실행할 수 있습니다.');
  process.exit(1);
}
const output = resolve('submissions','personal-case');
const {profile,activity,source,request = '초안을 더 짧게 줄여줘. 첫 주에 할 일은 남겨 줘'} = JSON.parse(await readFile(join(output,'input.json'),'utf8'));
const saved = JSON.parse(await readFile(join(output,'notice.json'),'utf8').catch(error => { if (error.code !== 'ENOENT') throw error; return 'null'; }));
const usesSaved = saved?.notice.source === source && (process.argv.includes('--saved') || Date.now() >= Date.parse(saved.notice.closes + 'T' + (saved.notice.closesTime || '23:59') + ':00+09:00'));
const listener = createServer().listen(0,'127.0.0.1');
await once(listener,'listening');
const port = listener.address().port;
await new Promise(done => listener.close(done));

const directory = await mkdtemp(join(tmpdir(),'omo-personal-'));
const origin = 'http://127.0.0.1:' + port;
if (usesSaved) {
  console.log('저장한 공고로 재현 · ' + saved.at + ' 기준 · 공식 사이트에는 접속하지 않습니다.');
  await writeFile(join(directory,'state.json'),JSON.stringify({profile:{goal:'기획',role:'기타',hours:4},profileReady:false,cards:{},drafts:{},
    inboxNotices:{[saved.notice.id]:saved.notice},runs:[{id:'saved-notice',kind:'saved-notice',trigger:'official',sourcePage:1,notice:saved.notice.id,at:saved.at}]}));
}
const server = spawn(process.execPath,[...(usesSaved ? ['--import',pathToFileURL(resolve('replay-clock.mjs')).href] : []),'server.mjs'],{
  env:{...process.env,...(usesSaved && {REPLAY_AT:saved.at}),PORT:String(port),EXPERIENCE_DATA_DIR:directory,EXPERIENCE_OFFICIAL_SYNC:'1'},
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
  // Recorded while the notices are still being collected, so the drafts prepared afterwards can use it.
  state = await send('draft',{id:'own',...activity,demo:false});
  const own = state.activities.at(-1).id;
  const record = state.drafts[own];
  await send('decision',{id:own,draftId:record.id,decision:'approve',text:record.text});

  const entryOf = current => current.ahead.find(entry => entry.kind === 'prepared' && current.notices.find(item => item.id === entry.notice)?.source === source);
  for (const limit = Date.now() + 8 * 60000; ; ) {
    state = await (await fetch(origin + '/api/state')).json();
    if (entryOf(state)) break;
    const judged = state.runs.find(run => run.source === source && run.trigger === 'official');
    assert.ok(!judged || judged.status === 'recommended','추천되지 않은 공고입니다: ' + judged?.reason);
    assert.ok(Date.now() < limit,'초안 준비가 제한 시간 안에 끝나지 않았습니다.');
    await new Promise(done => setTimeout(done,500));
  }
  const {id:conversation,notice:id,summary} = entryOf(state);
  console.log('먼저 준비 ·',summary);
  assert.equal(state.projects[id].draft.saved,false);
  state = await send('chat-open',{id:conversation});

  // One change asked for in words, as the user would, then approval of the newest draft.
  const reply = await fetch(origin + '/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:request}),signal:AbortSignal.timeout(180000)});
  assert.equal(reply.status,200);
  state = JSON.parse((await reply.text()).trim().split('\n').at(-1)).state;
  const card = state.chat.flatMap(message => message.parts || []).filter(part => part.type === 'draft').at(-1);
  console.log('대화로 수정 ·',request,'·',state.chat.at(-1).parts.map(part => part.text || part.type).join(' | '));
  state = await send('chat-decision',{cardId:card.id,decision:'approve'});

  const records = state.runs.filter(run => run.kind !== 'saved-notice' && (run.source === source || run.kind === 'chat' || [id,own].includes(run.notice)));
  await writeFile(join(output,'records.json'),JSON.stringify({...(usesSaved && {replay:{savedNotice:true,clock:saved.at,ranAt:new Date().toISOString()}}),records},null,2) + '\n');
  await writeFile(join(output,'activity.md'),await (await fetch(origin + '/export/' + own)).text());
  await writeFile(join(output,'production-draft.md'),await (await fetch(origin + '/production-export/' + id)).text());
  if (process.env.CASE_STATE) await cp(join(directory,'state.json'),process.env.CASE_STATE);
  for (const run of records) console.log(run.id.slice(0,8),run.kind,run.status,run.usage ? JSON.stringify(run.usage) : '');
} finally {
  if (server.exitCode === null) { server.kill(); await exited; }
  await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
