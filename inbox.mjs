import {createHash} from 'node:crypto';
import {open, readdir} from 'node:fs/promises';
import {join} from 'node:path';

const maxBytes = 64 * 1024;
const roles = ['대학생','대학원생','직장인','기타'];
export const digest = value => createHash('sha256').update(value).digest('hex');

export function sourceKey(value) {
  const url = new URL(value);
  if (!['http:','https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('공식 공고의 HTTP(S) 주소를 입력하세요.');
  }
  url.hash = '';
  for (const name of [...url.searchParams.keys()]) {
    if (/^(utm_.+|fbclid|gclid)$/i.test(name)) url.searchParams.delete(name);
  }
  url.searchParams.sort();
  return url.href;
}

function readJob(job) {
  const text = (value,limit) => typeof value === 'string' ? value.trim().slice(0,limit) : '';
  const list = value => Array.isArray(value) ? value.map(item => text(item,40)).filter(Boolean).slice(0,25) : [];
  const result = {type:text(job.type,80),career:text(job.career,40),education:list(job.education),duties:list(job.duties),region:text(job.region,120),headcount:text(job.headcount,40)};
  if (!result.type || !result.career || !result.education.length || !result.duties.length) throw new Error('채용 조건을 확인해 주세요.');
  return result;
}

export function parseNotice(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('파일에는 공고 객체 하나를 넣어 주세요.');
  function read(name, limit, required = true) {
    const input = value[name];
    if (input == null && !required) return undefined;
    if (typeof input !== 'string' || !input.trim() || input.trim().length > limit) {
      throw new Error(name + ' 항목을 확인해 주세요.');
    }
    return input.trim();
  }
  function readList(name, required) {
    const input = value[name];
    if (input == null && !required) return undefined;
    if (!Array.isArray(input) || input.length === 0 || input.length > 12 ||
      input.some(item => typeof item !== 'string' || !item.trim() || item.trim().length > 32)) {
      throw new Error(name + ' 항목을 확인해 주세요.');
    }
    return [...new Set(input.map(item => item.trim()))].sort();
  }
  function date(name) {
    const input = read(name,10,false);
    if (input === undefined) return;
    const parsed = new Date(input + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input) || Number.isNaN(+parsed) || parsed.toISOString().slice(0,10) !== input) {
      throw new Error(name + ' 날짜는 YYYY-MM-DD 형식으로 입력하세요.');
    }
    return input;
  }
  const source = read('source',1800);
  sourceKey(source);
  const opens = date('opens');
  const closes = date('closes');
  const closesTime = read('closesTime',5,false);
  if (closesTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(closesTime)) throw new Error('closesTime은 HH:MM 형식으로 입력하세요.');
  if (opens && closes && opens > closes) throw new Error('접수 시작일과 종료일의 순서를 확인해 주세요.');
  const requires = readList('requires',false);
  if (requires?.some(role => !roles.includes(role))) throw new Error('requires에 지원하는 프로필 상태를 입력하세요.');
  return {
    title:read('title',150), organization:read('organization',150), field:read('field',60),
    skills:value.job && !value.skills?.length ? [] : readList('skills',true), source, evidence:read('evidence',1500),
    summary:read('summary',2000), action:read('action',250), opens, closes, closesTime, requires,
    eligibilityCheck:read('eligibilityCheck',400,false),
    officialSource:read('officialSource',60,false), eligibility:read('eligibility',value.job ? 3000 : 900,false), officialTask:read('officialTask',900,false),
    activitySchedule:read('activitySchedule',300,false) ?? (value.officialSource ? null : undefined),
    ...(value.files?.length && {files:readFileList(value.files)}),
    ...(value.readFrom && {readFrom:{name:String(value.readFrom.name).slice(0,80),url:value.readFrom.url,...(value.readFrom.page && {page:value.readFrom.page})}}),
    ...(value.scheduleConflict === true && {scheduleConflict:true}),
    ...(value.status === 'closed' && {status:'closed'}),
    ...(value.job && {job:readJob(value.job)}),
  };
}

// Files are read only from the official site itself, so their addresses never come from a file the user was sent.
function readFileList(files) {
  if (!Array.isArray(files) || !files.length) return;
  return files.slice(0,4).map(({url,name}) => { sourceKey(url); return {url,name:String(name || '첨부 공고문').trim().slice(0,80)}; });
}
export const revisionKey = notice => digest(JSON.stringify({...parseNotice(notice),source:sourceKey(notice.source)}));

// What a reader of the notice would want to know has changed. A value that merely went missing is left to the review.
export function noticeChanges(before,after) {
  const deadline = notice => [notice.closes,notice.closesTime].filter(Boolean).join(' ');
  const plain = text => (text || '').replace(/\s+/g,' ').trim();
  return [['마감',deadline(before),deadline(after)],['접수 시작',before.opens,after.opens],['지원 자격',before.eligibility,after.eligibility],['활동 일정',before.activitySchedule,after.activitySchedule]]
    .map(([field,from,to]) => ({field,from:plain(from),to:plain(to)})).filter(({from,to}) => from && to && from !== to);
}

export async function scanInbox(directory, receive) {
  const entries = await readdir(directory,{withFileTypes:true});
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.json')) continue;
    let handle;
    let content;
    try {
      handle = await open(join(directory,entry.name),'r');
      const buffer = Buffer.alloc(maxBytes + 1);
      const {bytesRead} = await handle.read(buffer,0,buffer.length,0);
      content = buffer.subarray(0,bytesRead);
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'EBUSY') continue;
      throw error;
    } finally {
      await handle?.close();
    }
    await receive(entry.name, digest(content), () => {
      if (content.length > maxBytes) throw new Error('공고 파일은 64KB 이하여야 합니다.');
      const notice = parseNotice(JSON.parse(content.toString('utf8').replace(/^\uFEFF/,'')));
      delete notice.officialSource;
      delete notice.eligibility;
      delete notice.officialTask;
      delete notice.activitySchedule;
      delete notice.job;
      delete notice.files;
      delete notice.readFrom;
      return notice;
    });
  }
}
