import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {createServer as createHttpServer} from 'node:http';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {notTyped} from './chat.mjs';

const ready = {profile:{goal:'글쓰기',role:'기타',hours:4},profileReady:true,cards:{},runs:[],drafts:{}};

async function withServer({saved,env},use) {
  const directory = await mkdtemp(join(tmpdir(),'next-experience-chat-'));
  if (saved) await writeFile(join(directory,'state.json'),JSON.stringify(saved));
  const reservation = createServer().listen(0,'127.0.0.1');
  await once(reservation,'listening');
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  const server = spawn(process.execPath,['server.mjs'],{
    env:{...process.env,OPENAI_API_KEY:'',EXPERIENCE_OFFICIAL_SYNC:'0',...env,PORT:String(port),EXPERIENCE_DATA_DIR:directory},stdio:['ignore','pipe','inherit']});
  const exited = once(server,'exit');
  const post = (path,input,options) => fetch(origin + '/api/' + path,{method:'POST',body:JSON.stringify(input),...options});
  try {
    await Promise.race([once(server.stdout,'data'),exited.then(() => {throw new Error('서버 시작 실패');})]);
    await use({
      post,
      page:path => fetch(origin + path),
      state:async () => (await fetch(origin + '/api/state')).json(),
      talk:async text => {
        const response = await post('chat',{text});
        assert.equal(response.status,200);
        const events = (await response.text()).trim().split('\n').map(line => JSON.parse(line));
        assert.equal(events.at(-1).type,'done');
        return {events,state:events.at(-1).state,reply:events.at(-1).state.chat.at(-1)};
      },
    });
  } finally {
    server.kill();
    await exited;
    await rm(directory,{recursive:true,force:true});
  }
}

// Streams scripted replies in the OpenAI format. Each entry is text or {name,arguments} for a tool call.
async function withModel(script,use) {
  const requests = [];
  const model = createHttpServer(async (request,response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    requests.push(body);
    const next = script.shift();
    if (next === 'hang') return;
    assert.equal(body.stream,true);
    response.writeHead(200,{'Content-Type':'text/event-stream'});
    const send = (choices,extra) => response.write('data: ' + JSON.stringify({id:'fixture-' + requests.length,object:'chat.completion.chunk',created:1,model:body.model,choices,...extra}) + '\n\n');
    if (typeof next === 'string') for (const piece of next.match(/.{1,4}/gs)) send([{index:0,delta:{role:'assistant',content:piece},finish_reason:null}]);
    else send([{index:0,delta:{role:'assistant',content:null,tool_calls:[{index:0,id:'call_' + requests.length,type:'function',function:{name:next.name,arguments:JSON.stringify(next.arguments)}}]},finish_reason:null}]);
    send([{index:0,delta:{},finish_reason:typeof next === 'string' ? 'stop' : 'tool_calls'}]);
    send([],{usage:{prompt_tokens:40,completion_tokens:10,total_tokens:50}});
    response.end('data: [DONE]\n\n');
  });
  model.listen(0,'127.0.0.1');
  await once(model,'listening');
  try { await use({env:{OPENAI_API_KEY:'fixture-key',OPENAI_API_BASE:'http://127.0.0.1:' + model.address().port + '/v1'},requests}); }
  finally {
    model.closeAllConnections();
    await new Promise(resolve => model.close(resolve));
  }
}
const installed = await import('langchain').then(() => true,() => false);
const skip = installed ? false : '선택 의존성을 설치하면 실행됩니다.';

test('활동 기록은 사용자가 쓴 말만 받는다', () => {
  const typed = ['교내 해커톤에서 팀장을 했고, 기획을 맡았어.','본선 진출! 자료는 수료증'];
  assert.deepEqual(notTyped({title:'교내 해커톤',role:'팀장',work:'기획',result:'본선 진출',evidence:'수료증'},typed),[]);
  assert.deepEqual(notTyped({title:'교내 해커톤',role:'팀장',work:'기획',result:'대상 수상',evidence:''},typed),['result','evidence']);
});

test('키가 없으면 대화에서 공고 찾기만 하고 기록을 남긴다', () => withServer({saved:ready},async ({talk,post}) => {
  const {reply,state} = await talk('공고 찾아줘');
  assert.equal(state.chat.length,2);
  assert.equal(reply.parts[0].status,'done');
  assert.ok(reply.parts.some(part => part.type === 'text' && /로컬 데모/.test(part.text)));
  assert.equal(state.runs.at(-1).kind,'chat');
  assert.equal((await post('chat',{text:'  '})).status,400);
  assert.deepEqual((await (await post('chat-reset',{})).json()).chat,[]);
}));

test('ORBIT이 도구를 골라 공고를 찾고, 내 정보는 승인해야 바뀐다',{skip},() => withModel([
  {name:'find_opportunities',arguments:{}},'맞는 공고를 찾았어요.',
  {name:'propose_profile',arguments:{hours:6}},'6시간으로 바꿀까요?',
  {name:'propose_profile',arguments:{hours:2}},'2시간으로 바꿀까요?',
],({env,requests}) => withServer({saved:ready,env},async ({talk,post}) => {
  const found = await talk('맞는 공고 찾아줘');
  const step = found.reply.parts.find(part => part.type === 'step');
  assert.equal(step.status,'done');
  assert.match(step.detail,/공고 14건 확인/);
  assert.ok(found.events.filter(event => event.type === 'token').length > 1);
  assert.equal(found.reply.parts.at(-1).text,'맞는 공고를 찾았어요.');
  assert.deepEqual(found.state.runs.at(-1).calls,['find_opportunities']);
  assert.deepEqual(found.state.runs.at(-1).usage,{requests:2,input:80,cached:0,output:20});
  assert.ok(requests[1].messages.some(message => message.role === 'tool'));

  const asked = await talk('이제 주당 6시간 쓸 수 있어');
  assert.ok(requests[2].messages.some(message => message.role === 'assistant' && message.content === '맞는 공고를 찾았어요.'));
  const card = asked.reply.parts.find(part => part.type === 'profile');
  assert.equal(card.status,'pending');
  assert.equal(asked.state.profile.hours,4);
  const approved = await (await post('chat-decision',{cardId:card.id,decision:'approve'})).json();
  assert.equal(approved.profile.hours,6);
  assert.equal(approved.profile.goal,'글쓰기');
  assert.equal((await post('chat-decision',{cardId:card.id,decision:'approve'})).status,400);

  const again = (await talk('2시간은 어때')).reply.parts.find(part => part.type === 'profile');
  const rejected = await (await post('chat-decision',{cardId:again.id,decision:'reject'})).json();
  assert.equal(rejected.profile.hours,6);
})));

test('답변 중에 멈추면 그 사실을 남기고 다음 요청을 받는다',{skip},() => withModel(['hang','다시 답할게요.'],({env,requests}) =>
  withServer({saved:ready,env},async ({talk,post,state}) => {
    const controller = new AbortController();
    const response = await post('chat',{text:'오래 걸리는 일'},{signal:controller.signal});
    const reading = response.text().catch(() => {});
    while (!requests.length) await new Promise(resolve => setTimeout(resolve,20));
    assert.equal((await post('chat',{text:'또 다른 일'})).status,409);
    controller.abort();
    await reading;
    let current;
    do { await new Promise(resolve => setTimeout(resolve,20)); current = await state(); } while (current.answering);
    assert.match(current.chat.at(-1).parts.at(-1).text,/멈췄어요/);
    assert.equal((await talk('다시 해줘')).reply.parts.at(-1).text,'다시 답할게요.');
  })));

test('포트폴리오는 승인한 기록만 옮기고, 저장해야 자료실에 남는다',{skip},() => withModel([
  {name:'make_portfolio',arguments:{headline:'30명과 함께한 기획자입니다',intro:'팀을 모읍니다.',projects:[{experienceId:'r1',summary:'기획을 맡았습니다.'}]}},
  {name:'make_portfolio',arguments:{headline:'팀을 모으는 기획자입니다',intro:'기획을 합니다.',projects:[{experienceId:'r1',summary:'기획을 맡았습니다.'}]}},'만들었어요.',
  {name:'make_portfolio',arguments:{name:'홍길동',style:'list'}},'넣었어요.',
  {name:'make_portfolio',arguments:{name:'김철수'}},'이름을 알려 주세요.',
],({env,requests}) => withServer({saved:{...ready,archive:{
  r1:{id:'r1',notice:'own-1',title:'교내 <해커톤>',kind:'portfolio',text:'# 교내 해커톤\n\n## 맡은 역할\n- 팀장\n\n## 확인된 결과\n- 본선 진출',demo:false,at:'2026-12-01T00:00:00.000Z'},
  r2:{id:'r2',notice:'festival',title:'데모',kind:'portfolio',text:'## 맡은 역할\n- 데모',demo:true,at:'2026-12-02T00:00:00.000Z'}}},env},async ({talk,post,page}) => {
  const first = await talk('포트폴리오 만들어줘');
  assert.match(requests[1].messages.at(-1).content,/기록에 없는 숫자/);
  const made = first.reply.parts.filter(part => part.type === 'folio');
  assert.equal(made.length,1);
  assert.deepEqual(made[0].folio.projects[0].sections,[{name:'맡은 역할',lines:['팀장']},{name:'확인된 결과',lines:['본선 진출']}]);

  const card = (await talk('이름은 홍길동이고 목록형으로')).reply.parts.find(part => part.type === 'folio');
  assert.deepEqual([card.folio.name,card.folio.style,card.folio.headline],['홍길동','list','팀을 모으는 기획자입니다']);
  assert.equal((await talk('더 좋게')).reply.parts.some(part => part.type === 'folio'),false);

  const saved = await (await post('chat-decision',{cardId:card.id,decision:'approve'})).json();
  const item = saved.archive.find(entry => entry.kind === 'folio');
  assert.equal(item.title,'홍길동 포트폴리오');
  assert.match(item.text,/본선 진출/);
  assert.equal(saved.profile.hours,4);
  assert.equal((await post('folio-style',{id:item.id,style:'nope'})).status,400);
  assert.equal((await (await post('folio-style',{id:item.id,style:'case'})).json()).archive.find(entry => entry.id === item.id).folio.style,'case');
  const html = await (await page('/folio/' + item.id)).text();
  assert.match(html,/<body class="case">/);
  assert.match(html,/교내 &lt;해커톤&gt;/);
  assert.equal((await page('/folio/none')).status,404);
})));
