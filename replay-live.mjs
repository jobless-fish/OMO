import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir, mkdtemp, writeFile, rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

if (!process.env.OPENAI_API_KEY?.trim()) {
  console.error('OPENAI_API_KEY가 로컬 환경에 설정되어야 실제 모델로 실행할 수 있습니다.');
  process.exit(1);
}

const listener = createServer().listen(0, '127.0.0.1');
await once(listener, 'listening');
const port = listener.address().port;
await new Promise(done => listener.close(done));

const directory = await mkdtemp(join(tmpdir(), 'next-experience-live-'));
const origin = 'http://127.0.0.1:' + port;
const server = spawn(process.execPath, ['server.mjs'], {
  env:{...process.env, PORT:String(port), EXPERIENCE_DATA_DIR:directory, EXPERIENCE_OFFICIAL_SYNC:'0'},
  stdio:['ignore', 'pipe', 'inherit'],
});
const exited = once(server, 'exit');
async function send(action, input) {
  const response = await fetch(origin + '/api/' + action, {
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify(input),
    signal:AbortSignal.timeout(120000),
  });
  const state = await response.json();
  assert.equal(response.status, 200, state.error);
  return state;
}

try {
  await Promise.race([
    once(server.stdout, 'data'),
    exited.then(([code]) => {throw new Error('서버 시작 실패 ' + code);}),
  ]);
  const state = await (await fetch(origin + '/api/state')).json();
  assert.equal(state.live, true);
  const festival = {id:'festival', historical:true};
  const review = await send('review', festival);
  assert.equal(review.cards.festival.status, 'recommended');
  const duplicate = await send('review', festival);
  assert.equal(duplicate.runs.at(-1).status, 'silent');

  await send('profile', {goal:'교육', role:'기타', hours:4});
  const hold = await send('review', {id:'mentor'});
  assert.equal(hold.cards.mentor.status, 'hold');
  await send('profile', {goal:'글쓰기', role:'기타', hours:4});
  const mismatch = await send('review', festival);
  assert.equal(mismatch.cards.festival.status, 'silent');

  const activity = {
    id:'festival', demo:true, role:'체험 프로그램 기획 참여',
    work:'참가자 동선 초안을 작성해 기획 회의에 제안했습니다.',
    result:'팀에 공유할 동선 초안 한 장을 완성했습니다.',
    evidence:'데모용 기획 회의 메모와 동선 초안',
  };
  const first = await send('draft', activity);
  await send('decision', {id:'festival', decision:'reject', draftId:first.drafts.festival.id});
  assert.equal((await fetch(origin + '/export/festival')).status, 404);

  const second = await send('draft', activity);
  await send('decision', {
    id:'festival', decision:'approve',
    draftId:second.drafts.festival.id, text:second.drafts.festival.text,
  });
  const download = await fetch(origin + '/export/festival');
  assert.equal(download.status, 200);
  const records = await (await fetch(origin + '/api/records')).json();
  const modelRuns = records.filter(record => record.mode === 'deepagents');
  assert.equal(modelRuns.length, 5);
  assert.ok(modelRuns.every(record => record.calls.includes('read_notice')
    && record.calls.includes('read_context') && record.output));

  const output = resolve('submissions', 'live-runs', new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, {recursive:true});
  await writeFile(join(output, 'records.json'), JSON.stringify({
    model:modelRuns[0].model,
    dataset:'실제 공고 스냅샷과 데모 활동 기록',
    modelRuns:modelRuns.length,
    records,
  }, null, 2) + '\n');
  await writeFile(join(output, 'festival-portfolio.md'), await download.text());
  console.log(output);
} finally {
  if (server.exitCode === null) {
    server.kill();
    await exited;
  }
  await rm(directory, {recursive:true, force:true});
}
