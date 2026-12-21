import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:net';
import {test} from 'node:test';
import {evaluate, experienceSection, ignoresRequest, inventsPast, notices, plannedHours, today, withoutPastOpening} from './agent.mjs';

test('공고 목록의 추천 조건과 모집 시점을 처리한다', () => {
  assert.equal(notices.length,14);
  assert.equal(new Set(notices.map(notice => notice.source)).size,notices.length);
  assert.ok(notices.every(notice => new URL(notice.source).protocol === 'https:'));
  const profile = {goal:'글쓰기',role:'기타',hours:4};
  const essay = notices.find(notice => notice.id === 'essay');
  assert.equal(evaluate(essay,profile,'2026-11-30').status,'hold');
  assert.equal(evaluate(essay,profile,'2026-12-20').status,'recommended');
  assert.equal(evaluate(essay,profile,'2027-02-16').status,'closed');
  const jindo = notices.find(notice => notice.id === 'jindo-song');
  assert.equal(evaluate(jindo,profile,'2026-12-20').status,'recommended');
  const photo = notices.find(notice => notice.id === 'water-photo');
  assert.match(evaluate(photo,{...profile,goal:'사진'},'2026-12-20').reason,/시작 전/);
  const design = notices.find(notice => notice.id === 'dbew-2027');
  assert.equal(evaluate(design,{...profile,goal:'디자인'},'2026-12-20').status,'hold');
  const mentor = notices.find(notice => notice.id === 'mentor');
  assert.match(evaluate(mentor,{...profile,goal:'교육'},'2026-12-20').reason,/대학생/);
});

test('모델이 쓴 과거 경험은 걸러내고 승인한 기록만 초안에 넣는다', () => {
  assert.ok(inventsPast('팀장으로서 의사소통에 어려움을 경험한 점에서 출발합니다.'));
  assert.ok(inventsPast('이전 대학 프로젝트에서 사용한 AI 모델 개발 경험을 바탕으로 만듭니다.'));
  assert.equal(withoutPastOpening('팀장 경험을 바탕으로, 상인을 돕는 도구를 만듭니다.'),'상인을 돕는 도구를 만듭니다.');
  assert.ok(!inventsPast('야간 상인은 행사 정보를 찾는 데 어려움을 겪고 있습니다.'));
  assert.ok(!inventsPast('공개 데이터로 모델을 만들고 기존 방법과 비교합니다.'));
  assert.equal(experienceSection({title:'교내 해커톤',text:'# 교내 해커톤\n\n## 맡은 역할\n팀장\n\n## 결과\n- 본선 진출'}),
    '## 활용할 경험\n교내 해커톤\n- 팀장\n- 본선 진출\n\n');
});

test('고쳐 달라는 요청을 무시한 초안을 걸러낸다', () => {
  const currentDraft = '가'.repeat(100);
  assert.ok(ignoresRequest(currentDraft,{currentDraft,request:'말투를 부드럽게'}));
  assert.ok(ignoresRequest('나'.repeat(95),{currentDraft,request:'더 짧게'}));
  assert.ok(!ignoresRequest('나'.repeat(50),{currentDraft,request:'더 짧게'}));
  assert.ok(!ignoresRequest('나'.repeat(120),{currentDraft,request:'일정을 자세히'}));
});

test('첫 주 계획의 시간을 더해 쓸 수 있는 시간과 비교한다', () => {
  assert.equal(plannedHours('## 첫 주에 할 일 (총 4시간)\n- 조사 (2시간)\n- 설계 1시간\n- 30분 정리\n\n## 확인할 사항\n- 24시간 운영'),3.5);
  assert.equal(plannedHours('## 방법\n- 8시간 학습'),0);
});

test('과거 공고, 중복, 목표 변경, 초안 거절과 승인, 재시작을 재현한다', async () => {
  const directory = await mkdtemp(join(tmpdir(),'next-experience-test-'));
  const reservation = createServer().listen(0,'127.0.0.1');
  await once(reservation,'listening');
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  const start = async () => {
    const server = spawn(process.execPath,['server.mjs'], {
      env:{...process.env,PORT:String(port),OPENAI_API_KEY:'',EXPERIENCE_DATA_DIR:directory},
      stdio:['ignore','pipe','inherit'],
    });
    await Promise.race([
      once(server.stdout,'data'),
      once(server,'exit').then(([code]) => {throw new Error('서버 시작 실패 ' + code);}),
    ]);
    return server;
  };
  const stop = async server => {
    const done = once(server,'exit');
    server.kill();
    await done;
  };
  let server;
  const get = path => fetch(origin + path);
  const send = async (path, input) => {
    const response = await fetch(origin + '/api/' + path,{method:'POST',body:JSON.stringify(input)});
    const result = await response.json();
    assert.equal(response.status,200,JSON.stringify(result));
    return result;
  };
  try {
    server = await start();
    assert.match(await (await get('/')).text(),/One More Orbit/);
    assert.equal((await get('/app.js')).status,200);
    assert.equal((await get('/style.css')).status,200);
    assert.equal((await (await get('/api/state')).json()).profileReady,false);
    const event = {id:'festival',historical:true};
    let state = await send('review',{id:'festival'});
    assert.equal(state.cards.festival.status,'closed');
    state = await send('review',event);
    assert.equal(state.cards.festival.status,'recommended');
    state = await send('review',event);
    assert.equal(state.runs.at(-1).status,'silent');
    assert.equal(state.cards.festival.status,'recommended');
    assert.equal(state.profileReady,false);
    state = await send('profile',{goal:'글쓰기',role:'기타',hours:4});
    assert.equal(state.profileReady,true);
    state = await send('review',event);
    assert.equal(state.cards.festival.status,'silent');
    const record = {id:'festival',role:'기획',work:'동선 초안 작성',result:'회의 공유',evidence:'데모 회의록',demo:true};
    state = await send('draft',record);
    await send('decision',{id:'festival',draftId:state.drafts.festival.id,decision:'reject'});
    assert.equal((await get('/export/festival')).status,404);
    state = await send('draft',record);
    await send('decision',{id:'festival',draftId:state.drafts.festival.id,decision:'approve',text:'동선 초안 작성 및 팀 회의 공유'});
    await stop(server);
    server = undefined;
    server = await start();
    assert.equal((await (await get('/api/state')).json()).profileReady,true);
    const markdown = await get('/export/festival');
    assert.equal(markdown.status,200);
    assert.equal(await markdown.text(),'> 데모용 활동 기록\n\n동선 초안 작성 및 팀 회의 공유\n');
    const runs = await (await get('/api/records')).json();
    assert.ok(runs.length >= 5);
    assert.ok(runs.some(run => run.status === 'rejected'));
    state = await send('draft',{...record,id:'own',title:'교내 해커톤',demo:false});
    const own = state.activities.at(-1);
    assert.equal(own.title,'교내 해커톤');
    assert.ok(!state.notices.some(item => item.id === own.id));
    assert.equal((await get('/export/' + own.id)).status,404);
    state = await send('decision',{id:own.id,draftId:state.drafts[own.id].id,decision:'approve',text:'팀장으로 기획'});
    assert.equal((await get('/export/' + own.id)).status,200);
    assert.equal(state.archive.find(item => item.notice === own.id).title,'교내 해커톤');
    const untitled = await fetch(origin + '/api/draft',{method:'POST',body:JSON.stringify({...record,id:'own',title:' '})});
    assert.equal(untitled.status,400);
    state = await send('review-all',{});
    const batch = state.runs.slice(-notices.length);
    assert.equal(new Set(batch.map(run => run.notice)).size,notices.length);
    assert.ok(batch[0].batchId);
    assert.ok(batch.every(run => run.batchId === batch[0].batchId && run.evidence && run.source));
    assert.equal(state.cards.festival.historical,false);
    state = await send('review-all',{});
    assert.ok(state.runs.slice(-notices.length).every(run => run.mode === 'duplicate-check' && run.calls.length === 0));
    const incoming = {
      title:'글쓰기 검증용 공고', organization:'테스트 기관', field:'문학',
      skills:['글쓰기'], source:'https://example.org/notice?id=1', evidence:'자유 수필 작성',
      summary:'수필을 작성합니다.', action:'초안 쓰기', opens:today(), closes:'2099-12-31',
    };
    const writeInbox = (file, value) => writeFile(join(directory,'inbox',file), JSON.stringify(value));
    const waitForFile = async (file, status) => {
      for (let attempt = 0; attempt < 60; attempt++) {
        const current = await (await get('/api/state')).json();
        const run = current.runs.find(entry => entry.file === file);
        if (run) { assert.equal(run.status,status); return {current,run}; }
        await new Promise(resolve => setTimeout(resolve,100));
      }
      assert.fail('파일 검토 시간 초과: ' + file);
    };
    await writeInbox('new.json',incoming);
    const {current,run} = await waitForFile('new.json','recommended');
    assert.equal(run.trigger,'inbox');
    assert.ok(current.cards[run.notice].automatic);
    await writeInbox('copy.json',{...incoming,source:incoming.source + '&utm_source=test'});
    const copy = await waitForFile('copy.json','silent');
    assert.equal(copy.run.mode,'duplicate-check');
    assert.deepEqual(copy.run.calls,[]);
    assert.equal(copy.current.notices.length,notices.length + 1);
    await writeInbox('mismatch.json',{...incoming,title:'운영 활동',skills:['협업'],source:'https://example.org/notice?id=2'});
    const mismatch = await waitForFile('mismatch.json','silent');
    assert.equal(mismatch.current.cards[mismatch.run.notice].action,undefined);
    await writeInbox('revision.json',{...incoming,eligibilityCheck:'별도 참가 조건 확인 필요'});
    const revision = await waitForFile('revision.json','hold');
    assert.equal(revision.run.notice,run.notice);
    assert.equal(revision.current.cards[run.notice].status,'hold');
    await stop(server);
    server = undefined;
    server = await start();
    const after = await (await get('/api/state')).json();
    assert.equal(after.runs.filter(entry => entry.trigger === 'inbox').length,4);
    const proposed = await send('ideas',{id:'festival',brief:'가족 방문객을 돕는 축제를 기획합니다.'});
    const ideas = proposed.projects.festival.ideas;
    assert.equal(ideas.length,2);
    assert.equal(new Set(ideas.map(idea=>idea.id)).size,2);
    const prepared = await send('production',{id:'festival',ideaId:ideas[1].id});
    const draft = prepared.projects.festival.draft;
    assert.equal(draft.idea.id,ideas[1].id);
    assert.equal(prepared.runs.at(-1).parentRunId,proposed.projects.festival.ideaRunId);
    assert.match(draft.text,/제작 순서/);
    assert.equal((await get('/production-export/festival')).status,404);
    const savedProject = await send('save-production',{id:'festival',draftId:draft.id,text:'가족 참가자 현장 체크리스트'});
    assert.equal(savedProject.projects.festival.draft.saved,true);
    assert.ok(savedProject.archive.some(item=>item.id===draft.id && item.kind==='production' && item.productionRunId===draft.runId));
    assert.equal(savedProject.runs.at(-1).parentRunId,draft.runId);
    const nextIdeas=await send('ideas',{id:'festival',brief:'이전 체크리스트 활용'});
    assert.ok(nextIdeas.runs.at(-1).experienceIds.includes(draft.id));
    const exported = await get('/production-export/festival');
    assert.equal(exported.status,200);
    assert.equal(await exported.text(),'가족 참가자 현장 체크리스트\n');
  } finally {
    if (server && server.exitCode === null) await stop(server);
    await rm(directory,{recursive:true,force:true});
  }
});
test('정보를 입력하기 전에는 공식 수집을 미루고 기존 사용자는 그대로 이어 쓴다', async () => {
  const run = async saved => {
    const directory = await mkdtemp(join(tmpdir(),'next-experience-setup-'));
    if (saved) await writeFile(join(directory,'state.json'),JSON.stringify(saved));
    const reservation = createServer().listen(0,'127.0.0.1');
    await once(reservation,'listening');
    const port = reservation.address().port;
    await new Promise(resolve => reservation.close(resolve));
    // Only the new user runs with a key: collection must stay off, so nothing is requested.
    const server = spawn(process.execPath,['server.mjs'],{
      env:{...process.env,PORT:String(port),OPENAI_API_KEY:saved ? '' : 'test',EXPERIENCE_OFFICIAL_SYNC:'1',EXPERIENCE_DATA_DIR:directory},
      stdio:['ignore','pipe','inherit'],
    });
    const exited = once(server,'exit');
    try {
      await Promise.race([once(server.stdout,'data'),exited.then(() => {throw new Error('서버 시작 실패');})]);
      return await (await fetch('http://127.0.0.1:' + port + '/api/state')).json();
    } finally {
      server.kill();
      await exited;
      await rm(directory,{recursive:true,force:true});
    }
  };
  const fresh = await run();
  assert.equal(fresh.profileReady,false);
  assert.equal(fresh.officialEnabled,true);
  assert.equal(fresh.nextOfficialAt,null);
  assert.ok(fresh.officialSources.every(source => source.status === 'waiting'));
  const removedSite = id => ({id,title:id,organization:'경기청년포털',field:'교육·자기개발',skills:['자기개발'],source:'https://youth.gg.go.kr/' + id,officialSource:'gg-youth',summary:id,evidence:id});
  const returning = await run({profile:{goal:'교육',role:'대학생',hours:6},cards:{},runs:[],drafts:{},
    projects:{working:{ideas:[]}},inboxNotices:{unused:removedSite('unused'),working:removedSite('working')}});
  assert.deepEqual(returning.notices.filter(item => item.officialSource).map(item => item.id),['working']);
  assert.equal(returning.profileReady,true);
  assert.equal(returning.profile.goal,'교육');
});
import {createServer as createHttpServer} from 'node:http';
import {useDeepAgent} from './agent.mjs';

test('Deep Agents가 지정한 서브에이전트에 위임하고 도구 결과를 받는다', async context => {
  try { await import('deepagents'); }
  catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    return context.skip('선택 의존성을 설치하면 실행됩니다.');
  }
  const requests = [];
  const model = createHttpServer(async (request,response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    requests.push(body);
    const first = !body.messages.some(message => message.role === 'tool');
    const tools = body.tools || [];
    const call = (name,index) => ({id:'call_' + index,type:'function',function:{name,arguments:'{}'}});
    const structuredTool = tools.find(item => item.function?.parameters?.properties?.text)?.function?.name;
    const answer = JSON.stringify({text:'축제에서 맡을 역할 한 가지를 정하세요.'});
    const isCoordinator = !tools.some(tool => tool.function?.name === 'read_notice');
    const message = isCoordinator
      ? first
        ? {role:'assistant',content:null,tool_calls:[{...call('task',0),function:{name:'task',arguments:JSON.stringify({subagent_type:'oppo',description:'공고 검토'})}}]}
        : {role:'assistant',content:'완료'}
      : first
      ? {role:'assistant',content:null,tool_calls:[call('read_notice',1),call('read_context',2)]}
      : structuredTool
        ? {role:'assistant',content:null,tool_calls:[{...call(structuredTool,3),function:{name:structuredTool,arguments:answer}}]}
        : {role:'assistant',content:answer};
    response.writeHead(200,{'Content-Type':'application/json'});
    response.end(JSON.stringify({id:'fixture-' + requests.length,object:'chat.completion',created:1,model:'gpt-4.1-mini',choices:[{index:0,message,finish_reason:message.tool_calls ? 'tool_calls' : 'stop'}],usage:{prompt_tokens:50,completion_tokens:15,total_tokens:65}}));
  });
  model.listen(0,'127.0.0.1');
  await once(model,'listening');
  const original = Object.fromEntries(['OPENAI_API_KEY','OPENAI_API_BASE','OPENAI_MODEL'].map(key => [key,process.env[key]]));
  try {
    process.env.OPENAI_API_KEY = 'fixture-key';
    process.env.OPENAI_API_BASE = 'http://127.0.0.1:' + model.address().port + '/v1';
    process.env.OPENAI_MODEL = 'gpt-4.1-mini';
    const notice = notices.find(item => item.id === 'festival');
    const outcome = await useDeepAgent('review',notice,{profile:{goal:'기획'}});
    assert.equal(outcome.text,'축제에서 맡을 역할 한 가지를 정하세요.');
    assert.deepEqual([...outcome.calls].sort(),['read_context','read_notice']);
    assert.equal(outcome.delegation.subagent,'oppo');
    assert.equal(outcome.delegation.toolCallId,'call_0');
    assert.deepEqual(outcome.usage,{requests:requests.length,input:50 * requests.length,cached:0,output:15 * requests.length});
    assert.ok(requests.some(request=>request.messages.some(message => message.role === 'tool' && message.content.includes(notice.source))));
  } finally {
    for (const [key,value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await new Promise(resolve => model.close(resolve));
  }
});

import {timeLeft,planFor,readRushPlan,usableReason} from './agent.mjs';
test('마감까지 쓸 수 있는 시간을 따지고, 촉박하면 AI 작업 순서가 있어야 추천한다', () => {
  const profile = {goal:'글쓰기',role:'기타',hours:6};
  const notice = {title:'수필 공모',field:'문학',skills:['글쓰기'],summary:'수필을 씁니다.',evidence:'생성형 AI 사용을 금지합니다.',source:'https://example.org/1',action:'쓰기',opens:'2026-12-01',closes:'2026-12-22'};
  assert.equal(timeLeft(notice,profile,'2026-12-01').text,'마감까지 21일 · 주 6시간이면 약 18시간');
  assert.equal(timeLeft(notice,profile,'2026-12-21').rush,6);
  assert.equal(timeLeft(notice,{...profile,hours:40},'2026-12-21').rush,8);
  assert.equal(evaluate(notice,profile,'2026-12-10').rushHours,undefined);
  assert.equal(evaluate(notice,profile,'2026-12-21').rushHours,6);
  assert.equal(evaluate({...notice,title:'봉사자 모집',field:'교육'},profile,'2026-12-21').rushHours,undefined);
  assert.deepEqual([planFor(notice,profile,'2026-12-10').heading,planFor(notice,profile,'2026-12-21').heading],['첫 주에 할 일','마감 전까지 할 일']);
  assert.equal(plannedHours('## 마감 전까지 할 일\n- 쓰기 2시간\n## 확인할 사항'),2);

  assert.equal(plannedHours('## 첫 주에 할 일\n- 1시간: 조사 [6시간 중 1시간]\n- 2시간: 설계 [총 3시간]'),3);

  const step = {title:'초안 쓰기',minutes:60,request:'주제에 맞는 수필 초안을 1,500자로 써 줘. '.repeat(3),format:'본문 1,500자',check:'사실과 분량을 확인합니다.'};
  const answer = {needs:[],feasible:true,reason:'수필 한 편이라 초안과 퇴고를 남은 시간에 마칠 수 있습니다.',aiRule:'unstated',aiRuleQuote:'',steps:[step,step]};
  const plan = readRushPlan(answer,notice,profile,6);
  assert.deepEqual([plan.minutes,plan.steps.length],[170,4]);
  assert.ok(plan.steps.every(item => item.prompt.includes(notice.source) && item.prompt.includes('[확인 필요]')));
  // A step that would have the AI invent test results is left out.
  assert.equal(readRushPlan({...answer,steps:[step,step,{...step,title:'사용자 테스트',format:'테스트 계획 및 결과 보고서'}]},notice,profile,6).steps.length,4);
  // With a saved draft, the steps have to finish parts that are really in it.
  assert.match(readRushPlan(answer,notice,profile,6,'첫 장면과 마지막 문단'),/글자 그대로/);
  assert.equal(readRushPlan(answer,notice,profile,6,'첫 장면과 마지막 문단',false).feasible,true);
  const parts = {...answer,steps:[{...step,part:'첫 장면과'},{...step,part:'마지막 문단'}]};
  assert.match(readRushPlan(parts,notice,profile,6,'첫 장면과 마지막 문단').steps[1].prompt,/^아래 초안의 “첫 장면과” 부분/);
  // A plan that is too long is cut down to the hours that are left.
  assert.equal(readRushPlan(answer,notice,profile,2).minutes,120);
  assert.equal(readRushPlan({...answer,aiRule:'banned',aiRuleQuote:'생성형 AI 사용을 금지합니다.'},notice,profile,6).feasible,false);
  assert.match(readRushPlan({...answer,needs:[{work:'현장 조사나 촬영',quote:'직접 촬영한 사진'}]},{...notice,officialTask:'직접 촬영한 사진과 수필을 냅니다.'},profile,6).reason,/현장 조사/);
  assert.match(readRushPlan({...answer,needs:[{work:'모델 학습',quote:'모델을 학습합니다.'}]},notice,profile,6),/원문에 없습니다/);
  // '학습' here means studying, not training a model.
  assert.equal(readRushPlan({...answer,needs:[{work:'모델 학습',quote:'업무·학습·생활'}]},{...notice,officialTask:'업무·학습·생활을 돕습니다.'},profile,6).feasible,true);
  assert.match(readRushPlan({...answer,feasible:false,needs:[{work:'여러 사람의 참여',quote:'수필을 씁니다.'}]},notice,profile,6),/근거가 없습니다/);
  // A rule the notice does not contain is not reported as one.
  assert.equal(readRushPlan({...answer,aiRule:'allowed',aiRuleQuote:'AI 도구를 써도 됩니다.'},notice,profile,6).aiRule,'unstated');
  assert.equal(readRushPlan({...answer,feasible:false,steps:[]},notice,profile,6).feasible,false);
});

test('추천 이유는 목표를 담고 확인하지 않은 조건을 말하지 않는다', () => {
  assert.ok(usableReason('반도체 분과 문제를 푸는 모델을 만들며 개발 역량을 연습할 수 있습니다.','개발'));
  assert.ok(!usableReason('반도체 분과 문제를 푸는 모델을 만드는 대회입니다.','개발'));
  assert.ok(!usableReason('개발 역량이 있으면 수상에 유리한 대회입니다.','개발'));
});

import {withMine} from './agent.mjs';
test('AI 작업 프롬프트에는 저장한 초안과 승인한 활동만 만드는 단계에 들어간다', () => {
  const rush = {steps:[{prompt:'요건 정리'},{prompt:'만들기\n\n[앞 단계 결과 붙여넣기]'}]};
  assert.equal(withMine(rush,'',[]),rush);
  const mine = withMine(rush,'초안 $& 본문',[{title:'야간경제 해커톤',text:'## 맡은 역할\n팀장'}]);
  assert.equal(mine.steps[0].prompt,'요건 정리');
  assert.match(mine.steps[1].prompt,/초안 \$& 본문[\s\S]*야간경제 해커톤: 맡은 역할 팀장[\s\S]*\[앞 단계 결과 붙여넣기\]$/);
  assert.equal(mine.mine,'저장한 초안과 활동 기록');
});

import {draftCore} from './agent.mjs';
test('AI 작업 순서에 넘기는 초안에서 예전 일정은 뺀다', () => {
  assert.equal(draftCore('# 제목\n## 방법\n요약한다\n## 첫 주에 할 일 (총 6시간)\n- 조사 1시간\n## 결과\n목록'),'# 제목\n## 방법\n요약한다\n## 결과\n목록');
});
