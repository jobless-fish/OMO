import {load} from 'cheerio';
import {parseNotice} from './inbox.mjs';

export const officialSources = [
  {id:'gg-youth',name:'경기청년포털',url:'https://youth.gg.go.kr/gg/info/education-and-self-development.do'},
  {id:'aifactory',name:'AIFactory',url:'https://aifactory.space/ko/competition'},
  {id:'culture',name:'문화포털 문화지원사업',url:'https://www.culture.go.kr/portal/cltBnf/cltSup/list.do?menuNo=200104'},
  {id:'storyum',name:'스토리움 공모 소식',url:'https://www.storyum.kr/story/progrm/master/listStart.do?menuNo=500004'},
  {id:'incheon',name:'인천시 교육·봉사',url:'https://www.incheon.go.kr/jobs/main/support/volunteer/list.do?vltrFldCdList=%EA%B5%90%EC%9C%A1'},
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

function canonical(source,path,params) {
  const url = new URL(path,source.url);
  for (const [key,value] of Object.entries(params)) url.searchParams.set(key,value);
  return url.href;
}

function listPageUrl(source,page) {
  if (page === 1) return source.url;
  switch (source.id) {
    case 'gg-youth': return canonical(source,source.url,{mode:'list',pagerLimit:8,'pager.offset':(page - 1) * 8});
    case 'culture':
    case 'storyum': return canonical(source,source.url,{pageIndex:page});
    case 'incheon': return canonical(source,source.url,{page});
    default: return source.url;
  }
}

function lastVisiblePage(source,$) {
  const matches = [1];
  for (const element of $('a,button').toArray()) {
    const elementRef = $(element);
    const number = compact(elementRef.text());
    const ref = [elementRef.attr('href'),elementRef.attr('onclick')].filter(Boolean).join(' ');
    if (!/^\d+$/.test(number)) {
      const label = [number,elementRef.attr('title'),elementRef.attr('aria-label')].filter(Boolean).join(' ');
      if (!/다음|\bnext\b/i.test(label)) continue;
      const offset = source.id === 'gg-youth' && ref.match(/pager\.offset=(\d+)/)?.[1];
      const page = source.id === 'culture' ? ref.match(/fnSearch\((\d+)\)/)?.[1]
        : source.id === 'storyum' ? ref.match(/(?:pageIndex=|(?:fn_?LinkPage|fnSearch|goPage)\()(\d+)/i)?.[1]
        : source.id === 'incheon' ? ref.match(/['"]page['"]\s*:\s*['"](\d+)['"]/)?.[1] : undefined;
      if (offset !== false && offset !== undefined) matches.push(Number(offset) / 8 + 1);
      if (page) matches.push(Number(page));
      continue;
    }
    const paging = source.id === 'gg-youth' ? /pager\.offset=/
      : source.id === 'culture' ? /fnSearch\(|[?&]pageIndex=/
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
  if (source.id === 'gg-youth') {
    for (const link of $('a.img[href*="arcNo="]')) {
      const row = $(link);
      const title = compact(row.find('.txt-area p').first().text());
      const id = new URL(row.attr('href'),source.url).searchParams.get('arcNo');
      if (!/^\d+$/.test(id || '') || !taskTitle.test(title) || compact(row.find('.badge.status').text()) !== '진행') continue;
      record(canonical(source,source.url,{mode:'view',arcNo:id}),{title,region:compact(row.find('.badge.city').text()),period:compact(row.find('.period').text())});
    }
  } else if (source.id === 'aifactory') {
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
  const pattern = /(?:지원|신청|모집|참가|참여|응모|공모|교육)\s*(?:자격|대상)|자격\s*[:：]|대상\s*[:：]|신청 불가|신청 가능/;
  const relevant = [];
  for (let i = 0; i < lines.length; i++) {
    if (!pattern.test(lines[i])) continue;
    relevant.push(lines[i]);
    if (/[:：]\s*$/.test(lines[i]) && lines[i + 1]) relevant.push(lines[i + 1]);
  }
  return [...new Set(relevant)].join(' ').slice(0,900);
}

export function readOfficial(source,entry,html) {
  const $ = readHtml(html);
  let title, organization, summary, eligibility, range, activity, field, conflict, activityText = '';
  if (source.id === 'gg-youth') {
    title = compact($('.sub_top_visual .txt_a').first().text());
    const body = $('.archive-policy-info .fr-view');
    activityText = body.text();
    const pick = prefix => compact(body.find('li').filter((_,el) => prefix.test(compact($(el).text()))).first().text());
    range = pick(/^(신청|접수|모집)\s*기간/);
    eligibility = pick(/^(지원|신청|모집|참가|참여)\s*(자격|대상)/);
    activity = pick(/^(활동|주요|지원|공모|사업|모집)\s*(내용|주제)/);
    summary = compact($('.sub_top_visual .txt_b').first().text()) || activity.slice(0,300);
    organization = compact($('.archive-policy-info li.no-bg strong').first().text()) || entry.region;
    field = '교육·자기개발';
  } else if (source.id === 'aifactory') {
    title = compact($('h1').first().text());
    const heading = $('h2,h3').filter((_,el) => compact($(el).text()) === '참가 자격').first();
    eligibility = compact(heading.parent().next('.rich-text-root').text());
    const periodLabel = $('div').filter((_,el) => !$(el).children().length && compact($(el).text()) === '참가 접수').first();
    range = compact(periodLabel.next().text());
    const introduction = $('h2,h3').filter((_,el) => compact($(el).text()) === '소개').last();
    activityText = introduction.parent().next('.rich-text-root').text();
    summary = compact(activityText).slice(0,900);
    activity = summary;
    field = 'IT·해커톤';
    conflict = /LangChain Personal Agent Hackathon/.test(title) && dates(summary).at(-1)?.day !== dates(range).at(-1)?.day;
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
  const facts = [activity || summary, eligibility, verifiedRange].filter(Boolean)
    .map((part,index) => part.slice(0,index === 0 ? 750 : 310)).join('\n');
  return parseNotice({
    title,organization:(organization || source.name).slice(0,150), field,
    skills:[{culture:'창작',storyum:'글쓰기',incheon:'교육',aifactory:'개발','gg-youth':'자기개발'}[source.id]],
    source:entry.url, officialSource:source.id, officialTask:(activity || summary)?.trim().slice(0,900) || undefined,
    eligibility:eligibility ? eligibility.slice(0,900) : undefined,
    summary:summary || '공식 상세 공고에서 참여 내용을 확인할 수 있습니다.',
    evidence:facts || title, opens:start?.day, closes:end?.day, closesTime:end?.time, activitySchedule:activitySchedule(activityText),
    eligibilityCheck:eligibility ? undefined : '공식 본문에서 지원 자격을 확인하지 못했습니다.',
    scheduleConflict:Boolean(conflict),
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

export async function collectOfficial(source, {getHtml=fetchHtml,onNotice,onError,resumePage=2,now,pageBudget=3}) {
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
