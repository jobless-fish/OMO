import assert from 'node:assert/strict';
import {test} from 'node:test';
import {collectOfficial, listOfficial, officialSources, readOfficial} from './official.mjs';

test('경기청년포털에서 모집 공고와 접수 날짜를 읽고 상세 날짜를 우선한다', async () => {
  const source = officialSources[0];
  const row = (id,title,status) => '<a class="img" href="?mode=view&arcNo=' + id + '&pager.offset=8"><span class="badge status">' + status + '</span><div class="txt-area"><span class="period">2026.12.18 ~ 2027.01.20</span><p>' + title + '</p></div></a>';
  const list = row(123,'청년 기자단 모집','진행') + row(124,'면접 컨설팅','진행') + row(125,'종료 공모전','종료');
  const body = '<div class="sub_top_visual"><h2 class="txt_a">청년 기자단 모집</h2><p class="txt_b">지역 기사 작성</p></div><div class="archive-policy-info"><div class="fr-view"><ul><li>신청기간 : 2026. 12. 17. ~ 2027. 1. 20.</li><li>모집대상 : 누구나</li><li>활동내용 : 지역 기사 취재와 작성</li></ul></div></div>';
  const results = [];
  const requests = [];
  const collected = await collectOfficial(source,{
    getHtml:async url => {requests.push(url); return url === source.url ? list : body;},
    onNotice:notice => results.push(notice),
  });
  assert.equal(collected.collected,1);
  assert.equal(requests[1],source.url + '?mode=view&arcNo=123');
  assert.equal(results[0].opens,'2026-12-17');
  assert.equal(results[0].closes,'2027-01-20');
  assert.match(results[0].evidence,/지역 기사 취재와 작성/);
  assert.match(results[0].eligibility,/누구나/);
});

test('AIFactory에서 대회 기간과 참가 접수 기간을 구분하고 누락된 자격을 보류한다', () => {
  const source = officialSources[1];
  const entries = listOfficial(source,'<a href="/ko/competitions/123">참가 접수중</a><a href="/ko/competitions/124">종료</a>');
  assert.equal(entries.length,1);
  const notice = readOfficial(source,entries[0],'<h1>샘플 대회</h1><section><div>참가 접수</div><div>2026.12.11 13:00 ~ 2027.01.07 18:00</div><div>대회 기간</div><div>2026.12.11 ~ 2027.02.22</div></section>');
  assert.equal(notice.closes,'2027-01-07');
  assert.match(notice.eligibilityCheck,/지원 자격/);
});

import {evaluate} from './agent.mjs';

test('외부 공고는 활동 근거와 확인 가능한 자격을 요구한다', () => {
  const notice = {
    officialSource:'gg-youth', skills:['자기개발'], opens:'2026-12-01', closes:'2027-01-31',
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
    title:'축제 기획단 모집', officialSource:'gg-youth', skills:['자기개발'],
    officialTask:'대형 축제 기획 및 현장 운영', eligibility:'모집대상 : 축제 기획에 관심 있는 20~24세',
    opens:'2026-12-16', closes:'2026-12-31',
  };
  const profile = {goal:'기획',role:'기타',hours:4};
  assert.equal(evaluate(notice,profile,'2026-12-20').status,'hold');
  assert.equal(evaluate(notice,{...profile,birthYear:2004,role:'대학생'},'2026-12-20').status,'recommended');
  assert.equal(evaluate(notice,{...profile,birthYear:2007},'2026-12-20').status,'hold');
});

test('같은 공고에서 연도가 생략된 접수일을 읽고 활동 일정을 추정하지 않는다', () => {
  const source = officialSources[0];
  const entry = {url:source.url + '?mode=view&arcNo=12760',period:'2026.12.16 ~ 2026.12.31'};
  const body = '<div class="sub_top_visual"><h2 class="txt_a">축제 기획단 모집</h2></div><div class="archive-policy-info"><div class="fr-view"><ul><li>신청기간 : 2026. 12. 8.~ 12. 31.</li><li>모집대상 : 축제 기획에 관심 있는 20~24세</li><li>활동내용 : 대형 축제 기획 및 현장 운영<br>1박 2일 축제 탐방 및 기획 캠프</li></ul></div></div>';
  const unspecified = readOfficial(source,entry,body);
  assert.equal(unspecified.opens,'2026-12-08');
  assert.equal(unspecified.closes,'2026-12-31');
  assert.equal(unspecified.activitySchedule,null);
  const stated = readOfficial(source,entry,body.replace('활동내용 :','활동기간 : 2027년 2월 ~ 2027년 11월<br>활동내용 :'));
  assert.equal(stated.activitySchedule,'2027년 2월 ~ 2027년 11월');
  assert.equal(stated.closes,'2026-12-31');
});
