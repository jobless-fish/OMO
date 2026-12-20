import assert from 'node:assert/strict';
import {test} from 'node:test';
import {collectOfficial, listOfficial, officialSources, readOfficial} from './official.mjs';

test('AIFactory에서 대회 기간과 참가 접수 기간을 구분하고 누락된 자격을 보류한다', () => {
  const source = officialSources.find(item => item.id === 'aifactory');
  const entries = listOfficial(source,'<a href="/ko/competitions/123">참가 접수중</a><a href="/ko/competitions/124">종료</a>');
  assert.equal(entries.length,1);
  const notice = readOfficial(source,entries[0],'<h1>샘플 대회</h1><section><div>참가 접수</div><div>2026.12.11 13:00 ~ 2027.01.07 18:00</div><div>대회 기간</div><div>2026.12.11 ~ 2027.02.22</div></section>');
  assert.equal(notice.closes,'2027-01-07');
  assert.match(notice.eligibilityCheck,/지원 자격/);
});

import {evaluate} from './agent.mjs';

test('외부 공고는 활동 근거와 확인 가능한 자격을 요구한다', () => {
  const notice = {
    officialSource:'culture', skills:['창작'], opens:'2026-12-01', closes:'2027-01-31',
    officialTask:'지역 프로그램을 기획하고 참가자 경험을 설계합니다.',
    eligibility:'모집대상 : 대한민국 국민 누구나 (개인 또는 팀 참가 가능) ※ 팀 참여 시 인원 제한 없이 구성 가능 (대표자 명의로 접수)',
  };
  const profile = {goal:'기획',role:'기타',hours:4};
  assert.equal(evaluate(notice,profile,'2026-12-20').status,'hold');
  assert.equal(evaluate(notice,{...profile,nationality:'KR'},'2026-12-20').status,'recommended');
  assert.equal(evaluate({...notice,officialTask:'산책 · 청소'},profile,'2026-12-20').status,'silent');
  const attendance = {...notice,eligibility:'모집대상 : 19세~34세 청년 (15명)'};
  assert.equal(evaluate(attendance,profile,'2026-12-20').status,'hold');
  assert.equal(evaluate(attendance,{...profile,birthYear:2002},'2026-12-20').status,'recommended');
  assert.equal(evaluate({...notice,eligibility:notice.eligibility + ' ※ 참가 지역 제한'}, {...profile,nationality:'KR'},'2026-12-20').status,'hold');
});

test('공식 목록을 다음 페이지로 이동해 접수 중인 공고를 모으고 다음 위치를 넘긴다', async () => {
  const source = officialSources.find(item => item.id === 'storyum');
  const row = (id,closes) => '<tr><td>1</td><td class="tit"><a href="/story/progrm/master/view.do?prgSn=' + id + '">글쓰기 공모</a></td><td>2026-11-01 00:00<br>' + closes + '</td><td>진행중</td></tr>';
  const list = n => '<p>' + n + ' / 4 Page</p><table>' + row(n,'2027-01-01 23:59') + (n === 2 ? row(5,'2026-12-20 09:00') : '') + '</table>';
  const detail = '<h2 class="viewTit">글쓰기 공모</h2><dl><dt>신청기간</dt><dd>2026-11-01 00:00 ~ 2027-01-01 23:59</dd><dt>상세정보</dt><dd class="dbData"><p>응모 대상 : 누구나</p><p>생활 수필 작성</p></dd></dl>';
  const received = [];
  const options = {
    now:new Date('2026-12-20T10:00:00+09:00'),
    getHtml:async address => {
      const url = new URL(address);
      if (url.pathname.endsWith('/view.do')) {
        assert.notEqual(url.searchParams.get('prgSn'),'5');
        return detail;
      }
      return list(Number(url.searchParams.get('pageIndex') || 1));
    },
    onNotice:(notice,page) => received.push({notice,page}),
  };
  const first = await collectOfficial(source,options);
  assert.deepEqual(first.pages,[1,2,3]);
  assert.equal(first.nextPage,4);
  assert.deepEqual(received.map(item => item.page),[1,2,3]);
  assert.equal(received[1].notice.closesTime,'23:59');
  assert.match(received[1].notice.eligibility,/누구나/);
  const second = await collectOfficial(source,{...options,resumePage:first.nextPage});
  assert.deepEqual(second.pages,[1,4]);
  assert.equal(second.nextPage,2);
});

test('봉사일 대신 상세 페이지의 신청 마감일을 읽는다', () => {
  const source = officialSources.find(item => item.id === 'incheon');
  const list = '<li class="ovw6_item"><div class="box_title"><a href="view.do?vltr_sn=456&search=random">교육 봉사</a></div></li>';
  const [entry] = listOfficial(source,list);
  assert.equal(entry.url,'https://www.incheon.go.kr/jobs/main/support/volunteer/view.do?vltr_sn=456');
  const markup = '<dl><dt>봉사기간</dt><dd>2027-01-05 ~ 2027-01-10</dd><dt>모집기간</dt><dd>2026-12-11 ~ 2026-12-30</dd></dl><div id="section_02"><div class="cm_box1">모집대상 : 누구나<br>학습 지도 봉사</div></div>';
  const notice = readOfficial(source,entry,markup);
  assert.equal(notice.closes,'2026-12-30');
  assert.match(notice.eligibility,/누구나/);
});

test('문화포털의 다음 페이지 묶음 링크를 따라 11쪽을 읽는다', async () => {
  const source = officialSources.find(item => item.id === 'culture');
  const requests = [];
  const result = await collectOfficial(source,{
    resumePage:10,
    getHtml:async address => {
      const page = Number(new URL(address).searchParams.get('pageIndex') || 1);
      requests.push(page);
      if (page === 11) return '<a href="javascript:fnSearch(11)">11</a>';
      return '<a href="javascript:fnSearch(10)">10</a><a title="다음 목록" href="javascript:fnSearch(11)">다음 목록</a>';
    },
    onNotice:()=>assert.fail('fixture contains no notices'),
  });
  assert.deepEqual(requests,[1,10,11]);
  assert.equal(result.nextPage,2);
});

test('공식 축제 기획 공고의 연령 조건은 출생 연도가 있는 프로필에서만 통과한다', () => {
  const notice = {
    title:'축제 기획단 모집', officialSource:'culture', skills:['창작'],
    officialTask:'대형 축제 기획 및 현장 운영', eligibility:'모집대상 : 20세~24세 청년',
    opens:'2026-12-16', closes:'2026-12-31',
  };
  const profile = {goal:'기획',role:'기타',hours:4};
  assert.equal(evaluate(notice,profile,'2026-12-20').status,'hold');
  assert.equal(evaluate(notice,{...profile,birthYear:2004,role:'대학생'},'2026-12-20').status,'recommended');
  assert.equal(evaluate(notice,{...profile,birthYear:2007},'2026-12-20').status,'hold');
});

test('연도가 생략된 접수일을 읽고 활동 일정을 추정하지 않는다', () => {
  const source = officialSources.find(item => item.id === 'incheon');
  const entry = {url:source.url,title:'축제 기획단 모집'};
  const body = '<dl><dt>모집기간</dt><dd>2026. 12. 8.~ 12. 31.</dd></dl><div id="section_02"><div class="cm_box1"><p>모집대상 : 20세~24세 청년</p><p>활동내용 : 대형 축제 기획 및 현장 운영</p><p>1박 2일 축제 탐방 및 기획 캠프</p></div></div>';
  const unspecified = readOfficial(source,entry,body);
  assert.equal(unspecified.opens,'2026-12-08');
  assert.equal(unspecified.closes,'2026-12-31');
  assert.equal(unspecified.activitySchedule,null);
  const stated = readOfficial(source,entry,body.replace('<p>활동내용','<p>활동기간 : 2027년 2월 ~ 2027년 11월</p><p>활동내용'));
  assert.equal(stated.activitySchedule,'2027년 2월 ~ 2027년 11월');
  assert.equal(stated.closes,'2026-12-31');
});

test('누구나 참여할 수 있는 대회도 팀 대표 조건을 확인한 뒤 추천한다', () => {
  const leader = '트랙 구분 없이, 본 대회에 관심 있는 국내·외 누구나 참여 가능하며, 개인 또는 팀으로 참가 ※ 참여 제한이 종료되지 않은 자는 신청이 불가함 대표 요건: 국내 기관 소속 한국 국적자 ';
  const notice = {
    title:'AI 연구동료 경진대회', officialSource:'aifactory', skills:['개발'], opens:'2026-12-11', closes:'2027-01-07',
    officialTask:'AI를 활용한 과학기술 문제해결과 AI Agent 개발',
    eligibility:leader + '트랙1 팀 대표는 신진연구자 또는 이공계 학·석·박사 여야 함 - 졸업생, 재학생 포함 - 재학증명서 제출',
  };
  const basic = {goal:'개발',role:'기타',hours:4};
  const student = {...basic,role:'대학생',nationality:'KR',major:'STEM'};
  const date = '2026-12-20';
  const held = evaluate(notice,basic,date);
  assert.equal(held.status,'hold');
  assert.match(held.reason,/한국 국적, 이공계 전공, 대학·대학원 재학/);
  const passed = evaluate(notice,student,date);
  assert.equal(passed.status,'recommended');
  assert.equal(passed.confirm.length,3);
  assert.equal(evaluate(notice,{...student,major:'OTHER'},date).status,'hold');
  assert.equal(evaluate(notice,{...student,goal:'글쓰기'},date).status,'silent');
  const research = {...notice,eligibility:leader + '트랙2 팀빌딩: 도메인 연구자-AI 전문가 간 팀을 구성하여 지원하는 것이 원칙'};
  assert.match(evaluate(research,student,date).reason,/도메인 연구 경력/);
});

test('본문에 자격이 없으면 참가 신청서의 참가 대상과 바뀐 마감을 읽는다', () => {
  const source = officialSources.find(item => item.id === 'aifactory');
  const page = (target,end) => '<h1>에이전트 해커톤</h1><div><div>참가 접수</div><div>2026.12.01 23:17 ~ 2026.12.22 20:00</div></div>' +
    '<div><h2>소개</h2></div><div class="rich-text-root"><p>대회 개요</p><p>AI 에이전트를 개발합니다.</p><p>일시: 2026.12.07(월) 20:00 ~ ' + end + '(화) 20:00 제출 마감</p></div>' +
    '<script>push("\\"form\\":{\\"description\\":\\"\\u003cp\\u003e참가 대상: ' + target + '\\u003c/p\\u003e\\u003cp\\u003e주최: 기관\\u003c/p\\u003e\\",\\"topImage\\":null")</script>';
  const open = readOfficial(source,{url:'https://aifactory.space/ko/competitions/1'},page('AI 에이전트 개발에 관심 있는 누구나 (개인 또는 팀)','12.22'));
  assert.equal(open.eligibility,'참가 대상: AI 에이전트 개발에 관심 있는 누구나 (개인 또는 팀)');
  assert.ok(!open.scheduleConflict);
  const trainee = {goal:'개발',role:'교육생',hours:4};
  assert.equal(evaluate(open,trainee,'2026-12-20').status,'recommended');
  const limited = readOfficial(source,{url:'https://aifactory.space/ko/competitions/2'},page('개발에 관심 있는 대학생 누구나','12.22'));
  assert.equal(evaluate(limited,trainee,'2026-12-20').status,'hold');
  const group = readOfficial(source,{url:'https://aifactory.space/ko/competitions/3'},page('서울 거주 청년 중 개발에 관심 있는 누구나','12.22'));
  assert.equal(evaluate(group,trainee,'2026-12-20').status,'hold');
  const conflict = readOfficial(source,{url:'https://aifactory.space/ko/competitions/4'},page('개발에 관심 있는 누구나','12.21'));
  assert.equal(conflict.scheduleConflict,true);
});
