// 파일로 도착한 공고 → 초안까지 먼저 준비 → 중복은 침묵 → 마감 정정 알림 → 관심 없음 이후 침묵을 차례로 재현합니다.
// OPENAI_API_KEY가 있으면 실제 Deep Agents로, 없으면 로컬 데모로 실행합니다. 임시 폴더를 쓰므로 앱의 개인 데이터는 바뀌지 않습니다.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

const listener = createServer().listen(0,'127.0.0.1');
await once(listener,'listening');
const port = listener.address().port;
await new Promise(done => listener.close(done));
const directory = await mkdtemp(join(tmpdir(),'omo-ahead-'));
const origin = 'http://127.0.0.1:' + port;
const server = spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:String(port),EXPERIENCE_DATA_DIR:directory,EXPERIENCE_OFFICIAL_SYNC:'0'},stdio:['ignore','pipe','inherit']});
const exited = once(server,'exit');
const read = async () => (await fetch(origin + '/api/state')).json();
async function send(action,input) {
  const response = await fetch(origin + '/api/' + action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
  const state = await response.json();
  assert.equal(response.status,200,state.error);
  return state;
}
async function until(done,seconds = 240) {
  for (const limit = Date.now() + seconds * 1000; Date.now() < limit; await new Promise(next => setTimeout(next,400))) {
    const state = await read();
    if (done(state)) return state;
  }
  throw new Error('기다린 결과가 나오지 않았습니다.');
}
try {
  await Promise.race([once(server.stdout,'data'),exited.then(([code]) => {throw new Error('서버 시작 실패 ' + code);})]);
  await send('profile',{goal:'글쓰기',role:'대학생',hours:4});
  const notice = JSON.parse(await readFile(new URL('./data/inbox-example.json',import.meta.url),'utf8'));
  const drop = (name,value) => writeFile(join(directory,'inbox',name),JSON.stringify(value));
  const reviewed = file => state => state.runs.some(run => run.file === file);

  await drop('1-arrived.json',notice);
  let state = await until(current => current.ahead.length);
  const prepared = state.ahead[0];
  assert.equal(prepared.kind,'prepared');
  assert.equal(state.projects[prepared.notice].draft.saved,false);
  const draft = state.projects[prepared.notice].draft.text;
  console.log('1. 먼저 준비 ·',prepared.title,'→',prepared.summary);

  await drop('2-duplicate.json',{...notice,source:notice.source + '?utm_source=mail'});
  state = await until(reviewed('2-duplicate.json'));
  assert.equal(state.runs.find(run => run.file === '2-duplicate.json').status,'silent');
  assert.equal(state.ahead.length,1);
  console.log('2. 중복 · 알리지 않음');

  await drop('3-corrected.json',{...notice,closes:'2027-02-14'});
  state = await until(current => current.ahead.some(entry => entry.kind === 'changed'));
  const changed = state.ahead.find(entry => entry.kind === 'changed');
  console.log('3. 정정 ·',changed.summary);

  state = await send('ahead-dismiss',{id:prepared.id});
  assert.equal(state.projects[prepared.notice],undefined);
  const count = state.ahead.length;
  await drop('4-corrected-again.json',{...notice,closes:'2027-02-07'});
  state = await until(reviewed('4-corrected-again.json'));
  assert.equal(state.ahead.length,count);
  assert.equal(state.archive.length,0);
  console.log('4. 관심 없음 · 다시 알리지 않고, 승인하지 않은 초안은 저장하지 않음');

  const output = resolve('submissions','ahead-case');
  await mkdir(output,{recursive:true});
  await writeFile(join(output,'records.json'),JSON.stringify(state.runs,null,2) + '\n');
  await writeFile(join(output,'prepared-draft.md'),draft + '\n');
  console.log((state.live ? 'Deep Agents' : '로컬 데모') + ' 기록 ' + state.runs.length + '건 → submissions/ahead-case');
} finally {
  server.kill();
  await exited;
  await rm(directory,{recursive:true,force:true});
}
