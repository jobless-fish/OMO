import assert from 'node:assert/strict';
import {test} from 'node:test';
import {applicationProblem, applicationText, evaluate, experienceSection, generalPublic, planFor, plainApplication, draftCore, lacksHours, plannedHours, salvagedApplication, withPlan, withinSteps, withoutPastSentences} from './agent.mjs';
import {agreeOn, filesKey, sameText, withReading} from './attachments.mjs';
import {officialSources, readOfficial} from './official.mjs';
import {pacedHours, paceOf, recommendationStats, traceExperience} from './trace.mjs';

const culture = officialSources.find(item => item.id === 'culture');
const page = (body,links = '') => '<div class="cs-view"><h3>글쓰기 공모</h3><dl><dt>신청기간</dt><dd>2026-12-01 ~ 2027-01-31</dd></dl><div class="dbdata">' + body + '</div></div>' + links;
const entry = {url:'https://www.culture.go.kr/portal/cltBnf/cltSup/view.do?rcrtSn=1',title:'글쓰기 공모',organization:'예시 재단',period:'2026-12-01 ~ 2027-01-31'};

test('실제 공고에서 모은 자격 문장 가운데 누구에게나 열린 것만 통과시킨다', () => {
  const base = {title:'글쓰기 공모',officialSource:'culture',skills:['글쓰기'],officialTask:'글쓰기 작품 모집',opens:'2026-12-01',closes:'2027-03-31'};
  const judge = (eligibility,profile) => evaluate({...base,eligibility},{goal:'글쓰기',role:'교육생',hours:4,...profile},'2026-12-21').status;
  assert.equal(judge('■ 응모자격 : 신인 및 기성작가 제한 없음'),'recommended');
  assert.equal(judge('■ 참가 대상 : 제한 없음'),'recommended');
  assert.equal(judge('#신청대상 : 대학생 및 일반인'),'hold');
  assert.equal(judge('#신청대상 : 대학생 및 일반인',{birthYear:2000}),'recommended');
  assert.equal(judge('★ 대상: 중학생 이상~ 성인',{role:'대학생'}),'recommended');
  assert.equal(judge('▶모집대상: 20세이상 대학생, 성인 봉사자 등 1일 2명',{birthYear:2004}),'recommended');
  assert.equal(judge('▶모집대상: 20세이상 대학생, 성인 봉사자 등 1일 2명',{birthYear:2008}),'hold');
  assert.equal(judge('○ 모집대상 : 대학생이상 성별무관 10명',{role:'대학생'}),'recommended');
  assert.equal(judge('○ 모집대상 : 대학생이상 성별무관 10명',{birthYear:2000}),'hold');
  // Who is helped, members only, another region and extra conditions all stay held.
  for (const closed of ['4. 봉사 대상: 초등학교 1-6학년','★ 부평구자원봉사센터 소속 회원만 신청 가능','□ 모집대상 : 인천 또는 부천 대학생','■ 응모자격 : 제한 없음 (단, 등단 작가 제외)','- 대상 : 초등 1학년~초등 6학년','모집대상 : 영월군 관내 청소년 (9세~24세)','2.모집대상 : 영유아를 사랑하는 마음과 책임감을 가진 분'])
    assert.equal(judge(closed,{role:'대학생',birthYear:2004}),'hold',closed);
  assert.equal(generalPublic('경북도민 누구나'),undefined);
});

test('제목만 있는 자격 항목은 아래 줄을 다음 제목 전까지 읽는다', () => {
  const notice = readOfficial(culture,entry,page('<p>■ 응모 자격</p><p>- 제한 없음</p><p>■ 응모 방법</p><p>이메일 접수</p>'));
  assert.equal(notice.eligibility,'■ 응모 자격 : - 제한 없음');
  const limited = readOfficial(culture,entry,page('<p>■ 응모 자격</p><p>- 누구나</p><p>- 단, 등단 작가 제외</p><p>■ 응모 방법</p>'));
  assert.match(limited.eligibility,/등단 작가 제외/);
  assert.equal(evaluate({...limited,skills:['글쓰기']},{goal:'글쓰기',role:'기타',hours:4},'2026-12-21').status,'hold');
});

test('본문에 자격이 없을 때만 같은 사이트의 공고문 PDF나 본문 이미지를 고른다', () => {
  const picture = '<img src="/cmmn/file/editorImage.do?filename=a.png"><img src="https://other.example/b.png">';
  const link = name => '<a href="/portal/cmmn/file/fileDown.do?atchFileId=1&fileSn=' + name.length + '">' + name + '</a>';
  assert.deepEqual(readOfficial(culture,entry,page(picture)).files,[{url:'https://www.culture.go.kr/cmmn/file/editorImage.do?filename=a.png',name:'본문 이미지 1'}]);
  assert.deepEqual(readOfficial(culture,entry,page(picture,link('참가신청서.pdf') + link('모집 공고문.pdf'))).files.map(file => file.name),['모집 공고문.pdf']);
  assert.equal(readOfficial(culture,entry,page('<p>응모 자격 : 누구나</p>' + picture)).files,undefined);
  const storyum = officialSources.find(item => item.id === 'storyum');
  assert.equal(readOfficial(storyum,{url:'https://www.storyum.kr/story/progrm/master/view.do?prgSn=1',title:'공모',period:'2026-12-01 ~ 2027-01-31'},'<h2 class="viewTit">공모</h2><dl><dd class="dbData">' + picture + '</dd></dl>').files,undefined);
});

test('두 번 읽은 자격이 같을 때만 쓰고 읽은 파일과 쪽을 남긴다', () => {
  const files = [{url:'https://www.culture.go.kr/a.pdf',name:'공고문.pdf',pdf:true}];
  const reading = (eligibility,page = 2) => ({eligibility,file:1,page,task:'수필을 씁니다.'});
  assert.ok(sameText('만 19세 이상 누구나','만19세 이상, 누구나'));
  assert.ok(!sameText('만 19세 이상 누구나','만 18세 이상 누구나'));
  assert.ok(!sameText('누구나','경상북도 도민이라면 누구나! 총 8명'));
  assert.deepEqual(agreeOn([reading('응모자격 : 누구나'),reading('응모자격: 누구나')],files).from,{name:'공고문.pdf',page:2,url:files[0].url});
  assert.equal(agreeOn([reading('응모자격 : 누구나',1),reading('응모자격 : 누구나',2)],files).from.page,undefined);
  assert.equal(agreeOn([reading('누구나'),reading('')],files).eligibility,undefined);
  assert.match(agreeOn([reading('19세 이상 누구나'),reading('9세 이상 누구나')],files).reason,/서로 달라/);
  // The longer reading is kept, so a condition only one of them caught is not lost.
  assert.match(agreeOn([reading('대한민국 국민 누구나 참가 가능'),reading('대한민국 국민 누구나 참가 가능 (등단 작가 제외)')],files).eligibility,/등단 작가 제외/);

  const notice = {...readOfficial(culture,entry,page('<img src="/a.png">')),skills:['글쓰기']};
  const outcome = {key:filesKey(notice.files),eligibility:'응모자격 : 누구나',task:'글쓰기 작품을 냅니다.',from:{name:'본문 이미지 1',url:notice.files[0].url}};
  const profile = {goal:'글쓰기',role:'기타',hours:4};
  assert.equal(evaluate(notice,profile,'2026-12-21').status,'hold');
  const judged = evaluate(withReading(notice,outcome),profile,'2026-12-21');
  assert.equal(judged.status,'recommended');
  assert.match(judged.confirm.at(-1),/본문 이미지 1에서 읽은 지원 자격/);
  // A replaced file has to be read again.
  assert.equal(withReading({...notice,files:[{url:'https://www.culture.go.kr/new.png',name:'본문 이미지 1'}]},outcome).eligibilityCheck,notice.eligibilityCheck);
});

const record = {id:'r1',title:'교내 해커톤',text:'# 교내 해커톤\n\n## 맡은 역할\n팀장으로 기획을 맡았습니다.\n\n## 확인한 결과\n본선에 진출했습니다.'};
test('초안의 경험 문장마다 승인한 기록을 잇고 기록에 없는 문장을 드러낸다', () => {
  const text = experienceSection(record) + '- 대상을 받았습니다.\n\n## 방법\n상인을 만납니다.\n이전 프로젝트에서 겪은 문제를 풉니다.';
  const trace = traceExperience(text,[record]);
  assert.deepEqual(trace.map(item => [item.text,item.record?.id,item.part]),[
    ['교내 해커톤','r1','활동 이름'],['팀장으로 기획을 맡았습니다.','r1','맡은 역할'],['본선에 진출했습니다.','r1','확인한 결과'],
    ['대상을 받았습니다.',undefined,undefined],['이전 프로젝트에서 겪은 문제를 풉니다.',undefined,undefined]]);
  assert.deepEqual(traceExperience('## 방법\n상인을 만납니다.',[record]),[]);
  // Wanting to gain experience is not a claim about the past, unless the sentence goes on to tell a deed.
  assert.deepEqual(traceExperience('## 지원 동기\n공공 부문에서 실무 경험을 쌓고 성장하고자 지원합니다.\n현장 경험을 쌓고 싶어 지원했습니다.',[record]),[]);
  assert.equal(traceExperience('## 지원 동기\n스타트업에서 경험을 쌓고 제품을 출시했습니다.\n현장에서 경험을 쌓았습니다.',[record]).length,2);
});

test('실제로 걸린 시간이 계획보다 길면 다음 계획의 시간을 줄인다', () => {
  const at = day => '2026-12-0' + day + 'T00:00:00.000Z';
  assert.deepEqual(paceOf({}),{count:0,ratio:1,factor:1});
  assert.equal(paceOf({a:{planned:120,minutes:60,at:at(1)}}).factor,1);
  const slow = paceOf({a:{planned:120,minutes:240,at:at(1)},b:{planned:60,minutes:90,at:at(2)},c:{planned:60,minutes:60,at:at(3)}});
  assert.deepEqual(slow,{count:3,ratio:1.5,factor:1.5});
  assert.equal(pacedHours(4,1.5),2.5);
  const notice = {opens:'2026-12-01',closes:'2027-03-31'};
  assert.equal(planFor(notice,{hours:4},'2026-12-21').hours,4);
  assert.equal(planFor(notice,{hours:4},'2026-12-21',2).hours,2);
});

test('지원서에서 과거를 주장하는 부분만 빼고 희망은 남긴다', () => {
  const plain = plainApplication({motive:'사업관리 직무가 사용자의 목표와 맞습니다. 지원자는 실무 경험을 쌓고 싶어 지원했습니다. 저는 이전에 매출을 두 배로 올렸습니다.',plan:'기획 업무를 경험하며 배우겠습니다. 다양한 프로젝트 경험을 살려 이끌겠습니다.',uses:[{experienceId:'r1',use:'해커톤에서 팀장으로 PM을 수행한 경험을 사업관리의 일정 조율에 적용하고자 합니다.'}]});
  assert.deepEqual(plain,{motive:'사업관리 직무가 저의 목표와 맞습니다. 저는 실무 경험을 쌓고 싶어 지원했습니다.',plan:'기획 업무를 경험하며 배우겠습니다.',uses:[{experienceId:'r1',use:'사업관리의 일정 조율에 적용하고자 합니다.'}]});
});

test('도구를 되풀이해 한도를 넘긴 시도만 실패한 시도로 넘긴다', async () => {
  const {GraphRecursionError} = await import('@langchain/langgraph').catch(() => ({GraphRecursionError:class extends Error { name = 'GraphRecursionError'; }}));
  assert.equal(await withinSteps(async () => { throw new GraphRecursionError('Recursion limit of 24 reached'); }),undefined);
  assert.equal(await withinSteps(async () => '결과'),'결과');
  await assert.rejects(withinSteps(async () => { throw new Error('연결 실패'); }),/연결 실패/);
});

test('할 일의 시간을 목록과 작은 제목에서 모두 읽고, 시간이 없는 초안을 걸러낸다', () => {
  const plan = {heading:'첫 주에 할 일',hours:4};
  assert.equal(plannedHours('## 첫 주에 할 일 (총 4시간)\n### 1시간: 조사\n### 1시간: 설문\n### 2시간: 구체화\n\n## 확인할 사항\n- 24시간 운영'),4);
  assert.equal(plannedHours('## 첫 주에 할 일\n### 1일차 (2시간)\n- 조사 1시간\n- 정리 1시간\n### 2일차 (2시간)\n- 설계'),4);
  assert.equal(plannedHours('# 첫 주에 할 일\n# 1시간: 조사\n# 확인할 사항 (30분)'),1);
  const summary = '# 제안\n첫 주 활동 시간: 4시간';
  assert.ok(lacksHours(summary,{plan}));
  assert.ok(!lacksHours(summary,{currentDraft:'## 첫 주에 할 일\n- 1시간: 조사',request:'할 일은 빼 줘'}));
  assert.ok(lacksHours(summary,{currentDraft:'## 첫 주에 할 일\n- 1시간: 조사',request:'더 짧게'}));
  const filled = withPlan('# 제안\n\n## 첫 주에 할 일\n- 조사\n\n## 확인할 사항\n- 규격',{plan,idea:{deliverable:'지도 시안'}});
  assert.equal(filled,'# 제안\n\n## 첫 주에 할 일\n- 4시간: 지도 시안 첫 버전 만들기\n\n## 확인할 사항\n- 규격');
  assert.equal(draftCore('# 제안\n내용\n## 첫 주에 할 일\n### 1시간: 조사\n## 방법\n지도\n## 확인할 사항\n- 규격'),'# 제안\n내용\n## 방법\n지도');
});

test('지어낸 과거 문장만 지우고 나머지 초안은 남긴다', () => {
  assert.equal(withoutPastSentences('## 방법\n상인을 만납니다. 이전 프로젝트에서 겪은 문제를 풉니다. 지도를 만듭니다.\n- 과거 활동에서 쌓은 경험을 바탕으로 합니다.\n- 2시간: 지도 그리기'),'## 방법\n상인을 만납니다. 지도를 만듭니다.\n- 2시간: 지도 그리기');
});

test('추천 결과는 건수로 세고 답이 열 건 모여야 비율을 낸다', () => {
  const runs = Array.from({length:12},(_,index) => ({kind:'review',status:'recommended',trigger:'official',notice:'n' + index}));
  const few = recommendationStats({runs:[...runs,runs[0]],feedback:{n1:{value:'no'}}},new Set(['n0']));
  assert.deepEqual(few,{recommended:12,saved:1,dismissed:1,open:10,answered:2,needed:10});
  const feedback = Object.fromEntries(['n4','n5','n6','n7','n8','n9'].map(id => [id,{value:'no'}]));
  assert.equal(recommendationStats({runs,feedback},new Set(['n0','n1','n2','n3'])).share,40);
  assert.deepEqual(recommendationStats({runs:[],feedback:{j1:{value:'no'}}},new Set(),['j1','j2']),{recommended:2,saved:0,dismissed:1,open:1,answered:1,needed:10});
});

test('지원서 초안은 승인한 기록만 옮기고 모델이 쓴 과거와 없는 숫자를 막는다', () => {
  const notice = {title:'청년인턴 채용',organization:'예시원',source:'https://job.alio.go.kr/recruitview.do?idx=1',job:{type:'청년인턴',career:'신입',education:['학력무관'],duties:['정보통신'],region:'서울'}};
  const context = {experiences:[{id:'r1',title:record.title,excerpt:record.text}]};
  const parts = {motive:'정보통신 직무에서 개발 역량을 키우고 싶어 지원합니다.',uses:[{experienceId:'r1',use:'일정을 나누고 맞추는 역할을 전산 업무 조율에 쓰겠습니다.'}],plan:'전산 업무를 익히고 반복되는 일을 줄이고 싶습니다.'};
  assert.equal(applicationProblem(parts,notice,context),undefined);
  assert.match(applicationProblem({...parts,motive:'이전 프로젝트에서 쌓은 개발 경험을 바탕으로 지원합니다.'},notice,context),/과거/);
  assert.match(applicationProblem({...parts,uses:[{experienceId:'r1',use:'팀장으로서 기획을 수행한 경험을 협업에 적용하고자 합니다.'}]},notice,context),/과거/);
  assert.match(applicationProblem({...parts,plan:'연구사업을 효과적으로 관리하는 시스템을 만들고 싶다.'},notice,context),/끝내/);
  assert.match(applicationProblem({...parts,plan:'전산 업무 시간을 30퍼센트 줄이는 일을 하고 싶습니다.'},notice,context),/30/);
  assert.match(applicationProblem({...parts,uses:[{experienceId:'none',use:parts.uses[0].use}]},notice,context),/id/);
  // Three incomplete tries still give a draft: the usable parts are kept and the gap is named.
  const tries = [{motive:'',plan:parts.plan,uses:[]},{motive:'좋습니다.',plan:'',uses:parts.uses},{motive:'업무를 30퍼센트 줄이고 싶어 지원합니다.',plan:'',uses:[{experienceId:'none',use:parts.uses[0].use}]}];
  assert.deepEqual(salvagedApplication(tries,notice,context),{motive:'[직접 써 주세요] 이 기관과 직무에 지원하는 이유',plan:parts.plan,uses:parts.uses});
  assert.equal(salvagedApplication([{motive:'',plan:'',uses:parts.uses}],notice,context),undefined);
  const text = applicationText(notice,parts,[record],{status:'hold',reason:'나이 조건 확인'});
  assert.match(text,/지원할 수 있는지 먼저 확인: 나이 조건 확인/);
  assert.match(text,/블라인드/);
  assert.match(applicationProblem(parts,notice,{...context,request:'지원 동기를 다르게 써 줘',currentDraft:text}),/고친 곳이 없습니다/);
  assert.match(applicationProblem({...parts,motive:parts.motive + ' 맡은 일을 꾸준히 배우겠습니다.'},notice,{...context,request:'더 짧게 줄여 줘',currentDraft:text}),/짧아지지/);
  assert.match(text,/- 맡은 역할: 팀장으로 기획을 맡았습니다\./);
  assert.ok(traceExperience(text,[record]).length === 2 && traceExperience(text,[record]).every(item => item.record.id === 'r1'));
});
