import {load} from 'cheerio';
import {parseNotice} from './inbox.mjs';
import {goalsForDuties} from './jobs.mjs';

// Check a site's robots.txt and terms before adding it. 경기청년포털 was removed: its robots.txt disallows general bots.
export const officialSources = [
  {id:'aifactory',name:'AIFactory',url:'https://aifactory.space/ko/competition'},
  {id:'culture',name:'문화포털 문화지원사업',url:'https://www.culture.go.kr/portal/cltBnf/cltSup/list.do?menuNo=200104',files:'.cs-view .dbdata'},
  {id:'storyum',name:'스토리움 공모 소식',url:'https://www.storyum.kr/story/progrm/master/listStart.do?menuNo=500004'},
  {id:'incheon',name:'인천시 교육·봉사',url:'https://www.incheon.go.kr/jobs/main/support/volunteer/list.do?vltrFldCdList=%EA%B5%90%EC%9C%A1',files:'#section_02 .cm_box1'},
  // Both lists point to the same postings, so they share the notice source 'alio'. work_type: youth interns. career: entry level.
  {id:'alio',kind:'job',name:'잡알리오 청년인턴',url:'https://job.alio.go.kr/recruit.do?work_type=R1060&work_type=R1070&ing=2'},
  {id:'alio-entry',noticeSource:'alio',kind:'job',name:'잡알리오 신입',url:'https://job.alio.go.kr/recruit.do?career=R2010&career=R2030&ing=2&detail_code=R600020&detail_code=R600001&detail_code=R600004&detail_code=R600008'},
];

const compact = value => value.replace(/\s+/g,' ').trim();
const taskTitle = /공모|해커톤|경진|대회|멘토|봉사|기자단|기획단|서포터즈|프로젝트|활동가/;

function dates(text) {
  return [...text.matchAll(/(20\d{2})\s*[.-]\s*(\d{1,2})\s*[.-]\s*(\d{1,2})(?:\.?(?:\s*\([^)]{1,8}\))?\s*(\d{1,2}):(\d{2}))?/g)]
    .map(([,year,month,day,hour,minute]) => ({
      day:[year,month.padStart(2,'0'),day.padStart(2,'0')].join('-'),
      time:hour ? hour.padStart(2,'0') + ':' + minute : undefined,
    }));
}

function registrationDates(text) {
  const explicit = dates(text);
  if (explicit.length !== 1) return explicit;
  const end = text.match(/[~～∼]\s*(\d{1,2})\s*[.-]\s*(\d{1,2})(?:\.?(?:\s*\([^)]{1,8}\))?\s*(\d{1,2}):(\d{2}))?/);
  if (!end) return explicit;
  const [,month,day,hour,minute] = end;
  const [year,startMonth] = explicit[0].day.split('-').map(Number);
  const endYear = year + (Number(month) < startMonth ? 1 : 0);
  return [...explicit,{day:[endYear,month.padStart(2,'0'),day.padStart(2,'0')].join('-'),time:hour ? hour.padStart(2,'0') + ':' + minute : undefined}];
}

function activitySchedule(text) {
  for (const line of text.split(/\r?\n/)) {
    const value = line.match(/(?:^|\s)[\d.○●■□▶※*·-]*\s*활동\s*(?:기간|일정|일시)\s*[:：]\s*(.+)$/)?.[1];
    if (value && !/^(미정|추후 안내|별도 안내)[.。]?$/.test(compact(value))) return compact(value).slice(0,300);
  }
  return null;
}

function readHtml(html) {
  const $ = load(html);
  $('script,style,noscript').remove();
  $('br').replaceWith('\n');
  $('p,li,dd').append('\n');
  return $;
}

// 잡알리오 writes years with two digits: 26.12.18 ~ 27.01.04
const fullYears = text => text.replace(/(?<![\d.])(\d{2})\.(\d{1,2})\.(\d{1,2})(?![\d.])/g,'20$1.$2.$3');

function canonical(source,path,params) {
  const url = new URL(path,source.url);
  for (const [key,value] of Object.entries(params)) url.searchParams.set(key,value);
  return url.href;
}

function listPageUrl(source,page) {
  if (page === 1) return source.url;
  if (source.kind === 'job') return canonical(source,source.url,{pageNo:page});
  switch (source.id) {
    case 'culture':
    case 'storyum': return canonical(source,source.url,{pageIndex:page});
    case 'incheon': return canonical(source,source.url,{page});
    default: return source.url;
  }
}

function lastVisiblePage(source,$) {
  const matches = [1];
  if (source.kind === 'job') return Math.max(1,...[...$.html().matchAll(/goPage\((\d+)\)/g)].map(([,page]) => Number(page)));
  for (const element of $('a,button').toArray()) {
    const elementRef = $(element);
    const number = compact(elementRef.text());
    const ref = [elementRef.attr('href'),elementRef.attr('onclick')].filter(Boolean).join(' ');
    if (!/^\d+$/.test(number)) {
      const label = [number,elementRef.attr('title'),elementRef.attr('aria-label')].filter(Boolean).join(' ');
      if (!/다음|\bnext\b/i.test(label)) continue;
      const page = source.id === 'culture' ? ref.match(/fnSearch\((\d+)\)/)?.[1]
        : source.id === 'storyum' ? ref.match(/(?:pageIndex=|(?:fn_?LinkPage|fnSearch|goPage)\()(\d+)/i)?.[1]
        : source.id === 'incheon' ? ref.match(/['"]page['"]\s*:\s*['"](\d+)['"]/)?.[1] : undefined;
      if (page) matches.push(Number(page));
      continue;
    }
    const paging = source.id === 'culture' ? /fnSearch\(|[?&]pageIndex=/
      : source.id === 'storyum' ? /[?&]pageIndex=|(?:fn_?LinkPage|fnSearch|goPage)\(/i
      : source.id === 'incheon' ? /fnList\(/ : /^$/;
    if (paging.test(ref) && source.id !== 'aifactory') matches.push(Number(number));
  }
  if (source.id === 'storyum') {
    const total = compact($('body').text()).match(/\d+\s*\/\s*(\d+)\s*Page/i);
    if (total) matches.push(Number(total[1]));
  }
  return Math.max(...matches);
}

function collectList(source,html) {
  const $ = readHtml(html);
  const results = new Map();
  const record = (url,values) => results.set(url,{url,...values});
  if (source.id === 'aifactory') {
    for (const link of $('a[href^="/ko/competitions/"]')) {
      const row = $(link);
      const path = row.attr('href');
      if (!/^\/ko\/competitions\/\d+$/.test(path) || !compact(row.text()).includes('참가 접수중')) continue;
      record(new URL(path,source.url).href,{});
    }
  } else if (source.id === 'culture') {
    for (const link of $('a.tit[href*="rcrtSn="]')) {
      const row = $(link).closest('li');
      const id = new URL($(link).attr('href'),source.url).searchParams.get('rcrtSn');
      if (!/^\d+$/.test(id || '') || !/진행\s*중|접수\s*중/.test(compact(row.find('.round-box').text()))) continue;
      record(canonical(source,'/portal/cltBnf/cltSup/view.do',{menuNo:200104,rcrtSn:id}),{
        title:compact($(link).find('.tit__title').text()),
        organization:compact(row.find('a.logo').text()),
        listedClose:dates(row.find('.d-day .num').text())[0],
      });
    }
  } else if (source.id === 'storyum') {
    for (const link of $('td.tit a[href*="prgSn="]')) {
      const row = $(link).closest('tr').find('td');
      const id = new URL($(link).attr('href'),source.url).searchParams.get('prgSn');
      if (!/^\d+$/.test(id || '') || !/진행\s*중|접수\s*중/.test(row.last().text())) continue;
      record(canonical(source,'/story/progrm/master/view.do',{prgSn:id,listTp:'Start',menuNo:500004}),{
        title:compact($(link).text()),period:compact(row.eq(2).text()),
      });
    }
  } else if (source.id === 'incheon') {
    for (const link of $('.ovw6_item .box_title a[href*="vltr_sn="]')) {
      const id = new URL($(link).attr('href'),source.url).searchParams.get('vltr_sn');
      if (!/^\d+$/.test(id || '')) continue;
      record(canonical(source,'/jobs/main/support/volunteer/view.do',{vltr_sn:id}),{title:compact($(link).text())});
    }
  }
  if (source.kind === 'job') {
    for (const link of $('td a[href*="recruitview.do?idx="]')) {
      const id = new URL($(link).attr('href'),source.url).searchParams.get('idx');
      const row = $(link).closest('tr');
      if (!/^\d+$/.test(id || '') || !/진행\s*중/.test(compact(row.text()))) continue;
      const days = row.find('td').toArray().map(cell => dates(fullYears(compact($(cell).text())))).filter(found => found.length === 1);
      record('https://job.alio.go.kr/recruitview.do?idx=' + id,{title:compact($(link).text()),listedClose:days[1]?.[0]});
    }
  }
  return {entries:[...results.values()],lastPage:lastVisiblePage(source,$)};
}

export const listOfficial = (source,html) => collectList(source,html).entries;

function selectField($,selector,label) {
  const element = $(selector).filter((_,item) => label.test(compact($(item).text()))).first();
  if (element.is('dt')) return compact(element.next('dd').text());
  return compact(element.parent().text()).replace(label,'').trim();
}

function eligibilityExcerpt(body) {
  const lines = body.split(/\r?\n/).map(compact).filter(Boolean);
  const pattern = /(?:지원|신청|모집|참가|참여|응모|공모|교육)\s*(?:자격|대상)|자격\s*[:：]|대상\s*[:：]|봉사자\s*요건|신청\s*주체|대학생\s*(?:자원)?봉사(?:생|자)\s*모집|신청 불가|신청 가능/;
  // A heading on its own says nothing yet: the conditions are the lines under it, up to the next heading.
  const headingOnly = /^[^가-힣A-Za-z]*(?:지원|신청|모집|참가|참여|응모|공모|교육)?\s*(?:자격|대상)(?:\s*(?:및|과)\s*(?:자격|대상|조건))?[^가-힣A-Za-z0-9]*$/;
  const nextHeading = /^(?:[■□◆◇●○▶▷◎★☆❍#<【[]|\d{1,2}\s*[.)]|[가-하]\s*[.)]|[ⅠⅡⅢⅣⅤ])\s*[^:：]{0,30}(?:기간|일정|일시|방법|주제|내용|분야|혜택|지원금|시상|상금|발표|문의|접수|제출|장소|규모|인원|유의|심사|개요|규격|분량)/;
  const relevant = [];
  for (let i = 0; i < lines.length; i++) {
    if (!pattern.test(lines[i]) && !headingOnly.test(lines[i])) continue;
    if (headingOnly.test(lines[i])) {
      const under = [];
      for (let j = i + 1; j < lines.length && under.length < 8 && !nextHeading.test(lines[j]) && !headingOnly.test(lines[j]); j++) under.push(lines[j]);
      if (under.length) relevant.push(lines[i].replace(/[\s:：]*$/,'') + ' : ' + under[0],...under.slice(1));
      i += under.length;
      continue;
    }
    relevant.push(lines[i]);
    if (/[:：]\s*$/.test(lines[i]) && lines[i + 1]) relevant.push(lines[i + 1]);
  }
  return [...new Set(relevant)].join(' ').slice(0,900);
}

// The poster pictures in the text and the PDF of the notice, kept only when the text itself does not say who may apply.
// Only sites marked with files are read this way: 스토리움's robots.txt turns AI crawlers away, so its pictures are left alone.
function noticeFiles($,source,entry,body) {
  if (!body) return [];
  const here = new URL(source.url).origin;
  const found = [];
  const add = (address,name) => {
    try {
      const url = new URL(address.trim(),entry.url);
      if (url.origin === here && !found.some(file => file.url === url.href)) found.push({url:url.href,name});
    } catch { /* not an address */ }
  };
  const documents = $('a[href*="fileDown"],a[href$=".pdf"]').toArray().map(link => [$(link).attr('href'),compact($(link).text())])
    .filter(([,name]) => /\.pdf$/i.test(name) && !/신청서|지원서|서식|양식|동의|계획서|증빙|서약/.test(name));
  const main = documents.find(([,name]) => /공고|모집|요강|안내|공모/.test(name)) || documents[0];
  if (main) add(...main);
  else $(body).find('img[src]').slice(0,3).each((index,image) => add($(image).attr('src'),'본문 이미지 ' + (index + 1)));
  return found;
}

// Some AIFactory contests state who may enter only in the sign-up form that ships with the page.
function signupEligibility(html) {
  const form = html.match(/\\"form\\":\{\\"description\\":\\"([\s\S]*?)\\",\\"topImage/)?.[1];
  if (!form) return '';
  const $ = load(form.replace(/\\u003c/g,'<').replace(/\\u003e/g,'>').replace(/\\u0026/g,'&'));
  const lines = $('p').toArray().map(item => compact($(item).text()));
  return lines.find(line => /^참가\s*(?:대상|자격)\s*[:：]\s*\S/.test(line))?.slice(0,300) || '';
}

function readPosting(source,entry,$) {
  const value = label => compact($('.detailTxt th').filter((_,item) => compact($(item).text()) === label).first().next('td').text());
  const section = label => $('#tab-1 h4').filter((_,item) => compact($(item).text()) === label).first().next('p').text()
    .split('\n').map(compact).filter(Boolean).join('\n');
  const title = compact($('.titleH2').first().text()).slice(0,150);
  const list = text => text.split(',').map(item => item.trim()).filter(Boolean);
  const job = {type:value('고용형태'),career:value('채용구분'),education:list(value('학력정보')),duties:list(value('표준직무(NCS)').replace(/\./g,'·')),
    region:value('근무지'),headcount:value('채용인원')};
  if (!title || !job.duties.length) throw new Error('채용 공고를 읽지 못했습니다.');
  const eligibility = section('응시자격');
  const [start,end] = dates(fullYears(value('채용기간')));
  const work = '채용 직무 ' + job.duties.join(', ') + (value('근무분야') ? ' · 근무분야 ' + value('근무분야') : '');
  return parseNotice({
    title,organization:compact($('.topInfo h2').first().text()).slice(0,150) || source.name,field:job.duties[0].slice(0,60),skills:goalsForDuties(job.duties),job,
    source:entry.url,officialSource:source.noticeSource || source.id,officialTask:work.slice(0,900),eligibility:eligibility.slice(0,3000) || undefined,
    summary:[work,section('우대내용') && '우대 ' + compact(section('우대내용')).slice(0,200)].filter(Boolean).join('. '),
    evidence:[work,eligibility.slice(0,900) || '응시자격 미확인',value('채용기간')].join('\n'),
    opens:start?.day,closes:end?.day,eligibilityCheck:eligibility.length > 3000 ? '응시자격이 길어 원문에서 확인해야 합니다.' : undefined,
    action:'공고 원문에서 직무 설명과 지원서 양식 확인하기',
  });
}

// AIFactory sometimes sends a page with the end of its text missing. The saved, longer text still stands then;
// reading the cut one as a new version made the same notice come up again and again.
export function keepFullText(before,after) {
  const shorter = before?.officialTask && after.officialTask && before.officialTask.length > after.officialTask.length && before.officialTask.startsWith(after.officialTask);
  if (!shorter || before.readFrom || ['title','opens','closes','closesTime'].some(key => before[key] !== after[key]) || (after.eligibility && after.eligibility !== before.eligibility)) return after;
  const {id,...full} = before;
  return full;
}

export function readOfficial(source,entry,html) {
  const $ = readHtml(html);
  if (source.kind === 'job') return readPosting(source,entry,$);
  let title, organization, summary, eligibility, range, activity, field, conflict, activityText = '';
  if (source.id === 'aifactory') {
    title = compact($('h1').first().text());
    const heading = $('h2,h3').filter((_,el) => compact($(el).text()) === '참가 자격').first();
    eligibility = compact(heading.parent().next('.rich-text-root').text()) || signupEligibility(html);
    const periodLabel = $('div').filter((_,el) => !$(el).children().length && compact($(el).text()) === '참가 접수').first();
    range = compact(periodLabel.next().text());
    const introduction = $('h2,h3').filter((_,el) => compact($(el).text()) === '소개').last();
    activityText = introduction.parent().next('.rich-text-root').text();
    summary = compact(activityText).slice(0,900);
    // Pages open with sign-up and briefing announcements; the activity starts at the overview.
    activity = compact(activityText.slice(Math.max(0,activityText.search(/(?:경진)?대회\s*(?:개요|주제)(?!와|,)/)))).slice(0,900);
    field = 'IT·해커톤';
    const stated = activityText.match(/일시\s*[:：]([^\n]+)/)?.[1];
    const statedEnd = stated && registrationDates(stated)[1]?.day;
    conflict = statedEnd && statedEnd !== dates(range).at(-1)?.day;
  } else if (source.id === 'culture') {
    const body = $('.cs-view .dbdata').first().text();
    title = compact($('.cs-view h3').first().text());
    field = compact($('.cs-view h3').first().siblings('.box').first().text()) || '문화·예술';
    range = selectField($,'.cs-view .ttl',/^신청기간/);
    organization = selectField($,'.cs-view .ttl',/^기관명/) || entry.organization;
    activityText = body;
    eligibility = eligibilityExcerpt(body);
    activity = compact(body).slice(0,900);
    summary = activity.slice(0,250);
  } else if (source.id === 'storyum') {
    const body = $('dd.dbData').first().text();
    title = compact($('h2.viewTit').first().text());
    field = '문학·글쓰기';
    range = selectField($,'dt',/^신청기간/);
    organization = title.match(/^\[([^\]]+)\]/)?.[1];
    activityText = body;
    eligibility = eligibilityExcerpt(body);
    activity = compact(body).slice(0,900);
    summary = activity.slice(0,250);
  } else if (source.id === 'incheon') {
    const body = $('#section_02 .cm_box1').first().text();
    title = entry.title;
    field = '교육·봉사';
    range = selectField($,'dt',/^모집기간/);
    organization = selectField($,'dt',/^모집기관/);
    activityText = body;
    eligibility = eligibilityExcerpt(body);
    activity = compact(body).slice(0,900);
    summary = activity.slice(0,250);
  }
  if (!title) throw new Error('공고 제목을 읽지 못했습니다.');
  const verifiedRange = registrationDates(range || '').length >= 2 ? range : entry.period || range;
  const [start,end] = registrationDates(verifiedRange || '');
  const files = eligibility ? [] : noticeFiles($,source,entry,source.files);
  const facts = [activity || summary, eligibility, verifiedRange].filter(Boolean)
    .map((part,index) => part.slice(0,index === 0 ? 750 : 310)).join('\n');
  return parseNotice({
    title,organization:(organization || source.name).slice(0,150), field,
    skills:[{culture:'창작',storyum:'글쓰기',incheon:'교육',aifactory:'개발'}[source.id]],
    source:entry.url, officialSource:source.id, officialTask:(activity || summary)?.trim().slice(0,900) || undefined,
    eligibility:eligibility ? eligibility.slice(0,900) : undefined,
    summary:summary || '공식 상세 공고에서 참여 내용을 확인할 수 있습니다.',
    evidence:facts || title, opens:start?.day, closes:end?.day, closesTime:end?.time, activitySchedule:activitySchedule(activityText),
    eligibilityCheck:eligibility ? undefined : (activity || summary) ? '공식 본문에서 지원 자격을 확인하지 못했습니다.' : '본문을 글로 읽을 수 없어(이미지나 첨부파일) 지원 자격을 확인하지 못했습니다.',
    files, scheduleConflict:Boolean(conflict),
    action:'공식 공고의 참가 조건과 제출 방법 확인하기',
  });
}

async function fetchHtml(url) {
  const response = await fetch(url,{redirect:'error',signal:AbortSignal.timeout(12000)});
  if (!response.ok) throw new Error('공식 사이트 HTTP ' + response.status);
  const limit = 3 * 1024 * 1024;
  let size = 0;
  const decoder = new TextDecoder();
  let result = '';
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new Error('공고 페이지가 허용 크기를 초과했습니다.');
    result += decoder.decode(chunk,{stream:true});
  }
  return result + decoder.decode();
}

export async function refreshOfficialNotice(notice) {
  const source = officialSources.find(item => item.id === notice.officialSource);
  if (!source || new URL(notice.source).origin !== new URL(source.url).origin) throw new Error('등록된 공식 사이트가 아닙니다.');
  return readOfficial(source,{url:notice.source,title:notice.title,organization:notice.organization,
    period:notice.opens && notice.closes ? notice.opens + ' ~ ' + notice.closes + (notice.closesTime ? ' ' + notice.closesTime : '') : ''},
    await fetchHtml(notice.source));
}

const expired = (item,now) => {
  if (!now || !item?.day) return false;
  const day = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(now);
  return item.day < day || (item.time && now >= new Date(item.day + 'T' + item.time + ':00+09:00'));
};

export async function collectOfficial(source, {getHtml=fetchHtml,onNotice,onError,resumePage=2,now,pageBudget=3,isFresh}) {
  const pages = [];
  const seen = new Set();
  let found = 0;
  let collected = 0;
  let nextPage = 2;

  async function scan(page) {
    const {entries,lastPage} = collectList(source,await getHtml(listPageUrl(source,page)));
    pages.push(page);
    for (const entry of entries) {
      if (seen.has(entry.url)) continue;
      seen.add(entry.url);
      const closes = registrationDates(entry.period || '')[1] || entry.listedClose;
      if (expired(closes,now)) continue;
      found++;
      if (isFresh?.(entry.url)) { collected++; continue; }
      try {
        const notice = readOfficial(source,entry,await getHtml(entry.url));
        if (expired({day:notice.closes,time:notice.closesTime},now)) continue;
        await onNotice(notice,page);
        collected++;
      } catch (error) {
        onError?.(entry.url,error);
      }
    }
    return lastPage;
  }

  const last = await scan(1);
  if (last > 1) {
    let page = Math.min(Math.max(2,resumePage),last);
    if (resumePage > last) page = resumePage;
    for (let count = 1; count < pageBudget; count++) {
      try {
        const visibleLast = await scan(page);
        nextPage = page < visibleLast ? page + 1 : 2;
      } catch (error) {
        onError?.(listPageUrl(source,page),error);
        nextPage = page;
        break;
      }
      if (nextPage === 2) break;
      page = nextPage;
    }
  }
  return {found,collected,pages,nextPage};
}
