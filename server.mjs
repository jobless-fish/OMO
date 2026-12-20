import {createServer} from 'node:http';
import {mkdir, readFile, writeFile, rename} from 'node:fs/promises';
import {resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {AsyncLocalStorage} from 'node:async_hooks';
import {notices, goals, today, evaluate, portfolio, productionPreview, useDeepAgent, officialPolicyVersion, experienceSection} from './agent.mjs';
import {notTyped, orbitTurn} from './chat.mjs';
import {folioMarkdown, folioPage, folioStyles, inventedNumbers, recordSections} from './folio.mjs';
import {digest, revisionKey, scanInbox, sourceKey} from './inbox.mjs';
import {collectOfficial, officialSources, refreshOfficialNotice} from './official.mjs';

const directory = resolve(process.env.EXPERIENCE_DATA_DIR || '.next-experience');
await mkdir(directory, {recursive:true});
const filename = resolve(directory, 'state.json');
const initial = () => ({profile:{goal:'기획',role:'기타',hours:4}, profileReady:false, cards:{}, runs:[], drafts:{}});
let state;
try {state = JSON.parse(await readFile(filename, 'utf8'));}
catch (error) {if (error.code !== 'ENOENT') throw error; state = initial();}
// State saved before the first-run screen existed belongs to someone already using the app.
state.profileReady ??= true;
const inboxDirectory = resolve(process.env.EXPERIENCE_INBOX_DIR || resolve(directory,'inbox'));
await mkdir(inboxDirectory,{recursive:true});
const live = Boolean(process.env.OPENAI_API_KEY);
const sourceIds = new Set(officialSources.map(source => source.id));
// Notices from a site we no longer collect stay only where the user already has work on them.
const kept = (snapshot,item) => !item.officialSource || sourceIds.has(item.officialSource) || snapshot.projects?.[item.id] || snapshot.drafts[item.id];
const catalog = snapshot => [...new Map([...notices,...Object.values(snapshot.inboxNotices || {}).filter(item => kept(snapshot,item))].map(item => [item.id,item])).values()];
// Activities the user typed in themselves have no public notice. They can be recorded but never recommended.
const activities = snapshot => [...catalog(snapshot),...Object.values(snapshot.activities || {})];
const origin = 'http://127.0.0.1:' + (process.env.PORT || 8808);
const javascript = 'text/javascript';
const assets = {
  '/':['index.html','text/html'],
  '/style.css':['style.css','text/css'],
  '/app.js':['app.js',javascript],
  '/orbit-scene.js':['orbit-scene.js',javascript],
  '/vendor/three.module.js':['../node_modules/three/build/three.module.js',javascript],
  '/vendor/three.core.js':['../node_modules/three/build/three.core.js',javascript],
};
let queue = Promise.resolve();

async function body(request) {
  let input = '';
  for await (const chunk of request) {
    input += chunk;
    if (input.length > 48000) throw new Error('입력이 너무 깁니다.');
  }
  return JSON.parse(input || '{}');
}
let activeWork = null;
// Set while a chat message is being answered, so model work started by it shows up in the conversation.
const chatTurn = new AsyncLocalStorage();
async function runModel(kind,notice,context) {
  activeWork = {kind,title:notice.title,startedAt:new Date().toISOString()};
  const step = chatTurn.getStore()?.step(kind,notice.title);
  try {
    const result = await useDeepAgent(kind,notice,context);
    step?.('done');
    return result;
  } catch (error) {
    step?.('error');
    throw error;
  } finally { activeWork = null; }
}

const log = (next, entry) => {
  const run = {id:randomUUID(),at:new Date().toISOString(),...entry};
  next.runs.push(run);
  return run;
};
const clean = (value, max) => typeof value === 'string' ? value.trim().slice(0,max) : '';
function orbitLog(snapshot) {
  const items = new Map(Object.entries(snapshot.archive || {}));
  for (const [notice,draft] of Object.entries(snapshot.drafts)) {
    if (draft.status === 'approved' && !items.has(draft.id)) items.set(draft.id,{id:draft.id,notice,title:activities(snapshot).find(item=>item.id===notice)?.title || '승인된 활동 기록',kind:'portfolio',text:draft.text,demo:Boolean(draft.demo),at:draft.approvedAt});
  }
  for (const [notice,project] of Object.entries(snapshot.projects || {})) {
    const draft = project.draft;
    if (draft?.saved && !items.has(draft.id)) items.set(draft.id,{id:draft.id,notice,title:draft.title,kind:'production',text:draft.text,demo:Boolean(draft.demo),at:draft.savedAt});
  }
  return [...items.values()].sort((a,b)=>(b.at || '').localeCompare(a.at || ''));
}

// Approved activity records are things the user did; saved drafts are only plans. Keep them apart for the model.
function orbitContext(snapshot) {
  const recent = orbitLog(snapshot).filter(item=>!item.demo && item.kind !== 'folio').slice(0,6);
  const pick = kind => recent.filter(item=>item.kind === kind).map(({id,title,text})=>({id,title,excerpt:text.slice(0,430)}));
  return {experiences:pick('portfolio'),unfinishedDrafts:pick('production')};
}

async function reviewNotice(next, notice, historicalRequested, date, batchId, file, trigger, sourcePage) {
  const historical = historicalRequested && notice.id === 'festival';
  const context = {profile:next.profile, ...orbitContext(next), date, historical, ...((file || notice.officialSource) && {automatic:true})};
  const judgment = evaluate(notice, next.profile, context.date, historical);
  if (!live && notice.officialSource && judgment.status === 'recommended') {
    Object.assign(judgment,{status:'hold',reason:'수집 공고의 맞춤 판단에는 Deep Agents 연결이 필요합니다.'});
    delete judgment.action;
  }
  const key = JSON.stringify([notice, context.profile, historical, judgment.status, judgment.reason, notice.officialSource && officialPolicyVersion]);
  const previous = next.cards[notice.id];
  const duplicate = previous?.key === key && (!live || previous.delegation || (trigger === 'official' && judgment.status !== 'recommended'));
  let decision = duplicate ? {status:'silent', reason:'동일한 공고와 프로필로 이미 판단했습니다.'} : judgment;
  const useModel = live && !duplicate && (trigger !== 'official' || decision.status === 'recommended');
  const result = useModel
    ? await runModel('review', notice, {...context, previous, decision})
    : {calls:duplicate || trigger === 'official' ? [] : ['read_notice','read_context']};
  if (result.recommend === false) decision = {status:'silent', reason:result.text};
  if (result.nextStep && decision.status === 'recommended') decision.action = result.nextStep;
  const run = log(next, {kind:'review', batchId, ...(file && {trigger,file,sourcePage}), notice:notice.id, context, ...decision, source:notice.source, evidence:notice.evidence, ...(notice.officialSource && {registrationPeriod:{opens:notice.opens,closes:notice.closes,closesTime:notice.closesTime}, activitySchedule:notice.activitySchedule ?? null, evidenceQuote:result.evidenceQuote}), calls:result.calls, delegation:result.delegation, usage:result.usage, mode:duplicate ? 'duplicate-check' : useModel ? 'deepagents' : trigger === 'official' ? 'rule-check' : 'local', output:result.text, model:useModel ? (process.env.OPENAI_MODEL || 'gpt-4.1-mini') : undefined});
  if (!duplicate) next.cards[notice.id] = {key,...decision, historical, goal:context.profile.goal, profile:context.profile, detail:result.text, runId:run.id, delegation:result.delegation, automatic:Boolean(file || notice.officialSource || previous?.automatic), officialPolicy:notice.officialSource ? officialPolicyVersion : undefined};
  return run;
}

async function persist(next) {
  await writeFile(filename + '.tmp', JSON.stringify(next,null,2));
  // On Windows another program, such as a virus scanner, can hold the file for a moment.
  for (let attempt = 1; ; attempt++) {
    try { await rename(filename + '.tmp', filename); break; }
    catch (error) {
      if (!['EPERM','EBUSY','EACCES'].includes(error.code) || attempt === 6) throw error;
      await new Promise(done => setTimeout(done,attempt * 50));
    }
  }
  state = next;
}

const identityTitle = title => title.normalize('NFKC').replace(/^\[[^\]]+\]\s*/,'')
  .replace(/\s*(공모전|공모|모집)\s*$/,'').replace(/\s+/g,'').toLowerCase();

async function reviewFile(file, fingerprint, readNotice, trigger = 'inbox', sourcePage) {
  const previous = state.inboxFiles?.[file];
  if (previous?.fingerprint === fingerprint && (!previous.retryAt || Date.now() < previous.retryAt)) return;
  const next = structuredClone(state);
  next.inboxFiles ??= {};
  next.inboxNotices ??= {};
  next.inboxRevisions ??= {};
  const entry = {fingerprint};
  Object.defineProperty(next.inboxFiles,file,{value:entry,enumerable:true,writable:true,configurable:true});
  let incoming;
  try { incoming = readNotice(); }
  catch (error) {
    log(next,{kind:'inbox',trigger,file,status:'hold',reason:error instanceof SyntaxError ? '공고 JSON 형식을 읽을 수 없습니다.' : error.message});
    return persist(next);
  }
  const source = sourceKey(incoming.source);
  const revision = revisionKey(incoming);
  const existing = catalog(next);
  const known = existing.find(item => sourceKey(item.source) === source);
  const duplicateSource = trigger === 'official' && !known && incoming.opens && incoming.closes && existing.find(item => item.officialSource !== incoming.officialSource && item.opens === incoming.opens && item.closes === incoming.closes && identityTitle(item.title) === identityTitle(incoming.title));
  if (duplicateSource) {
    log(next,{kind:'review',trigger,file,sourcePage,notice:duplicateSource.id,status:'silent',reason:'제목과 접수 기간이 같은 공고를 다른 공식 출처에서 이미 확인했습니다.',source:incoming.source,calls:[],mode:'duplicate-check'});
    return persist(next);
  }
  if (trigger === 'inbox' && (next.inboxRevisions[revision] || (known && revisionKey(known) === revision))) {
    log(next,{kind:'review',trigger,file,notice:known?.id,status:'silent',reason:'이미 받은 공고 버전입니다.',source:incoming.source,calls:[],mode:'duplicate-check'});
    return persist(next);
  }
  const item = {id:known?.id || 'inbox-' + digest(source).slice(0,24),...incoming};
  try { await reviewNotice(next,item,false,today(),undefined,file,trigger,sourcePage); }
  catch (error) {
    entry.attempts = (previous?.fingerprint === fingerprint ? previous.attempts || 0 : 0) + 1;
    if (entry.attempts < 3) entry.retryAt = Date.now() + 30000;
    log(next,{kind:'inbox',trigger,file,status:'hold',reason:entry.retryAt ? (trigger === 'official' ? '모델 호출에 실패해 다음 수집 때 다시 시도합니다.' : '모델 호출에 실패해 30초 뒤 다시 시도합니다.') : '모델 호출에 실패했습니다. 파일을 수정하면 다시 검토합니다.'});
    console.error('Inbox review failed:',error.code || error.name);
    return persist(next);
  }
  next.inboxNotices[item.id] = item;
  if (known) next.inboxRevisions[revisionKey(known)] = true;
  next.inboxRevisions[revision] = true;
  return persist(next);
}

function enqueue(operation) {
  const task = queue.then(operation);
  queue = task.catch(() => {});
  return task;
}

let scanning = false;
async function inspectInbox() {
  if (scanning) return;
  scanning = true;
  try { await scanInbox(inboxDirectory,(...args) => enqueue(() => reviewFile(...args))); }
  catch (error) { console.error('Inbox scan failed:',error.code || error.name); }
  finally { scanning = false; }
}
const inboxTimer = setInterval(inspectInbox,1200);
inboxTimer.unref();
void inspectInbox();

const officialEnabled = live && process.env.EXPERIENCE_OFFICIAL_SYNC !== '0';
const officialState = Object.fromEntries(officialSources.map(({id,name,url}) => [id,{name,url,status:'waiting'}]));
let collecting = false;
let syncRequested = false;
async function reviewOfficialNotice(notice,page) {
  const file = 'official-' + notice.officialSource + '-' + digest(sourceKey(notice.source)).slice(0,24);
  const phase = evaluate(notice,state.profile,today()).status;
  const key = digest(JSON.stringify([revisionKey(notice),state.profile,phase,officialPolicyVersion]));
  await reviewFile(file,key,() => notice,'official',page);
}

async function reviewSavedCandidates(profile) {
  if (!officialEnabled) return;
  const latestPages = new Map();
  for (const run of state.runs) {
    if (run.trigger === 'official' && run.sourcePage) latestPages.set(run.notice,run.sourcePage);
  }
  const date = today();
  const candidates = Object.values(state.inboxNotices || {}).filter(notice =>
    sourceIds.has(notice.officialSource) && latestPages.has(notice.id) && evaluate(notice,profile,date).status === 'recommended');
  for (const notice of candidates) {
    await enqueue(async () => {
      if (JSON.stringify(state.profile) !== JSON.stringify(profile)) return;
      const current = state.inboxNotices[notice.id];
      if (!current) return;
      const verified = Object.hasOwn(current,'activitySchedule') ? current : await refreshOfficialNotice(current);
      await reviewOfficialNotice(verified,latestPages.get(notice.id));
    });
  }
}

async function syncOfficial() {
  // Until the user has entered their own profile there is nothing to match notices against.
  if (!officialEnabled || !state.profileReady) return;
  if (collecting) {
    syncRequested = true;
    return;
  }
  collecting = true;
  try {
    await Promise.all(officialSources.map(async source => {
      const info = officialState[source.id];
      info.status = 'collecting';
      let errors = 0;
      try {
        const totals = await collectOfficial(source,{
          resumePage:state.officialPages?.[source.id], now:new Date(),
          onNotice:(notice,page) => enqueue(() => reviewOfficialNotice(notice,page)),
          onError:(_url,error) => {errors++; console.error('Official notice:',source.id,error.code || error.name);},
        });
        await enqueue(async () => {
          const next = structuredClone(state);
          next.officialPages = {...next.officialPages,[source.id]:totals.nextPage};
          await persist(next);
        });
        Object.assign(info,totals,{status:errors ? 'partial' : 'ok',errors,checkedAt:new Date().toISOString()});
      } catch (error) {
        Object.assign(info,{status:'error',checkedAt:new Date().toISOString()});
        console.error('Official source:',source.id,error.code || error.name);
      }
    }));
  } finally {
    collecting = false;
    if (syncRequested) {
      syncRequested = false;
      void syncOfficial();
    }
  }
}
const officialInterval = 15 * 60 * 1000;
let nextOfficialAt = null;
if (officialEnabled) {
  nextOfficialAt = Date.now() + officialInterval;
  const syncTimer = setInterval(() => {
    nextOfficialAt = Date.now() + officialInterval;
    void syncOfficial();
  },officialInterval);
  syncTimer.unref();
  void syncOfficial();
}

async function mutate(path, input) {
  const next = structuredClone(state);
  const notice = catalog(next).find(item => item.id === input.id);
  const recorded = activities(next).find(item => item.id === input.id);
  if (path === '/api/profile') {
    const hours = Number(input.hours);
    if (!availableGoals(next).includes(input.goal) || !['대학생','대학원생','교육생','직장인','기타'].includes(input.role) || !Number.isFinite(hours) || hours < 1 || hours > 168) throw new Error('프로필을 확인해 주세요.');
    const birthYear = input.birthYear == null || input.birthYear === '' ? undefined : Number(input.birthYear);
    if (birthYear !== undefined && (!Number.isInteger(birthYear) || birthYear < 1900 || birthYear > Number(today().slice(0,4)))) throw new Error('출생 연도를 확인해 주세요.');
    const nationality = input.nationality || undefined;
    if (nationality !== undefined && !['KR','OTHER'].includes(nationality)) throw new Error('국적 선택을 확인해 주세요.');
    const major = input.major || undefined;
    if (major !== undefined && !['STEM','OTHER'].includes(major)) throw new Error('전공 계열 선택을 확인해 주세요.');
    next.profile = {goal:input.goal, role:input.role, hours, ...(birthYear && {birthYear}), ...(nationality && {nationality}), ...(major && {major})};
    next.profileReady = true;
  } else if (path === '/api/review' && notice) {
    await reviewNotice(next, notice, input.historical === true, today());
  } else if (path === '/api/review-all') {
    const batchId = randomUUID();
    const date = today();
    for (const item of catalog(next)) await reviewNotice(next, item, false, date, batchId);
  } else if (notice && ['/api/ideas','/api/production','/api/save-production'].includes(path)) {
    next.projects ??= {};
    const saved = next.projects[notice.id];
    if (path === '/api/ideas') {
      const currentCard = next.cards[notice.id];
      if (live && (!currentCard?.delegation || JSON.stringify(currentCard.profile) !== JSON.stringify(next.profile))) {
        await reviewNotice(next,notice,notice.id === 'festival',today());
      }
      const checked = next.cards[notice.id];
      const previousRun = next.runs.find(run=>run.id === checked?.runId);
      const context = {profile:next.profile,...orbitContext(next),brief:clean(input.brief,700),
        opportunity:checked && {status:checked.status,reason:checked.reason,action:checked.action,evidence:previousRun?.evidenceQuote,runId:previousRun?.id}};
      const result = live ? await runModel('ideas',notice,context) : productionPreview('ideas',notice,context);
      const ideas = result.ideas.map(idea=>({id:randomUUID(),...idea}));
      const handoff = log(next,{kind:'ideas',notice:notice.id,status:'created',source:notice.source,parentRunId:previousRun?.id,experienceIds:[...context.experiences,...context.unfinishedDrafts].map(item=>item.id),calls:result.calls,delegation:result.delegation,mode:live?'deepagents':'local',output:ideas,usage:result.usage});
      next.projects[notice.id] = {ideas,brief:context.brief,ideaRunId:handoff.id,opportunityRunId:previousRun?.id,demo:input.demo === true,draft:saved?.draft};
    } else if (path === '/api/production') {
      const idea = saved?.ideas.find(item=>item.id === input.ideaId);
      if (!idea) throw new Error('최신 아이디어 중 하나를 선택해 주세요.');
      const past = orbitLog(next).find(item=>item.id === idea.experience?.id && item.kind === 'portfolio' && !item.demo);
      const request = clean(input.request,500);
      const current = request && saved.draft?.idea.id === idea.id ? saved.draft.text.replace(past ? experienceSection(past) : '','') : '';
      const context = {profile:next.profile,idea,brief:saved.brief,ideaRunId:saved.ideaRunId,...(request && {request}),...(current && {currentDraft:current})};
      const result = live ? await runModel('production',notice,context) : productionPreview('production',notice,context);
      const text = clean((past ? experienceSection(past) : '') + result.text,12000);
      const handoff = log(next,{kind:'production',notice:notice.id,status:'created',source:notice.source,parentRunId:saved.ideaRunId,ideaId:idea.id,experienceId:past?.id,calls:result.calls,delegation:result.delegation,mode:live?'deepagents':'local',output:text,usage:result.usage});
      saved.draft = {id:randomUUID(),idea,title:idea.title,text,saved:false,demo:Boolean(saved.demo),runId:handoff.id,ideaRunId:saved.ideaRunId};
    } else {
      const content = clean(input.text,12000);
      if (!content || !saved?.draft || input.draftId !== saved.draft.id) throw new Error('현재 제작 초안을 다시 열어 주세요.');
      const at = new Date().toISOString();
      Object.assign(saved.draft,{text:content,saved:true,savedAt:at});
      next.archive ??= {};
      next.archive[saved.draft.id] = {id:saved.draft.id,notice:notice.id,title:saved.draft.title,kind:'production',text:content,demo:Boolean(saved.draft.demo),at,productionRunId:saved.draft.runId};
      log(next,{kind:'production-save',notice:notice.id,status:'saved',draftId:saved.draft.id,archiveId:saved.draft.id,parentRunId:saved.draft.runId});
    }
  } else if (path === '/api/draft' && (recorded || input.id === 'own')) {
    const record = Object.fromEntries(['role','work','result','evidence'].map(key => [key,clean(input[key],1000)]));
    if (Object.values(record).some(value => !value)) throw new Error('역할, 작업, 결과, 근거를 모두 적어 주세요.');
    let target = recorded;
    if (!target) {
      const title = clean(input.title,150);
      if (!title) throw new Error('활동 이름을 적어 주세요.');
      target = {id:'own-' + randomUUID(),title,own:true};
      next.activities = {...next.activities,[target.id]:target};
    }
    const result = live ? await runModel('portfolio', target, record) : {text:portfolio(target,record), calls:['read_notice','read_context']};
    next.drafts[target.id] = {id:randomUUID(), status:'pending', text:result.text, record, demo:input.demo === true};
    log(next,{kind:'portfolio', notice:target.id, title:target.title, status:'pending', source:target.source, record, demo:input.demo === true, calls:result.calls, delegation:result.delegation, mode:live ? 'deepagents' : 'local', output:result.text, usage:result.usage, model:live ? (process.env.OPENAI_MODEL || 'gpt-4.1-mini') : undefined});
  } else if (path === '/api/decision' && recorded && ['approve','reject'].includes(input.decision)) {
    const draft = next.drafts[recorded.id];
    if (draft?.status !== 'pending' || draft.id !== input.draftId) throw new Error('현재 검토 중인 초안을 다시 열어 주세요.');
    const approved = input.decision === 'approve';
    const content = clean(input.text,8000);
    if (approved && !content) throw new Error('저장할 내용을 입력해 주세요.');
    draft.status = approved ? 'approved' : 'rejected';
    if (approved) {
      draft.text = content;
      draft.approvedAt = new Date().toISOString();
      next.archive ??= {};
      next.archive[draft.id] = {id:draft.id,notice:recorded.id,title:recorded.title,kind:'portfolio',text:content,demo:draft.demo,at:draft.approvedAt};
    }
    log(next,{kind:'decision', notice:recorded.id, title:recorded.title, status:draft.status, draftId:draft.id, demo:draft.demo, output:approved ? draft.text : undefined});
  } else throw new Error('요청을 확인해 주세요.');
  await persist(next);
  if (path === '/api/profile') {
    void reviewSavedCandidates(next.profile).catch(error => console.error('Saved candidate review:',error.code || error.name));
    void syncOfficial();
  }
}

// ---- Conversation with ORBIT ----
// A message from ORBIT is a list of parts in the order they happened: text, steps and cards.
let answering = false;
const cardsOf = type => (state.chat || []).flatMap(message => message.parts || []).filter(part => part.type === type);
const realRecords = snapshot => orbitLog(snapshot).filter(item => item.kind === 'portfolio' && !item.demo).slice(0,12);
const findFolio = id => state.archive?.[id]?.folio || cardsOf('folio').find(card => card.folio.id === id)?.folio;
const sameProfile = (a,b) => [...new Set([...Object.keys(a || {}),...Object.keys(b)])].every(key => a?.[key] === b[key]);

function findOpportunities({goal,keyword}) {
  const wanted = {...state.profile,...(goal && {goal})};
  const date = today();
  const word = clean(keyword,40).toLowerCase();
  const all = catalog(state);
  const found = [];
  let closed = 0;
  for (const item of all) {
    const rule = evaluate(item,wanted,date);
    if (rule.status === 'closed') { closed++; continue; }
    if (word && ![item.title,item.organization,item.summary,item.field].join(' ').toLowerCase().includes(word)) continue;
    const card = state.cards[item.id];
    const checked = card && !card.historical && sameProfile(card.profile,wanted) && (!item.officialSource || card.officialPolicy === officialPolicyVersion) ? card : undefined;
    let {status,reason,action,confirm} = checked || rule;
    if (status === 'silent') {
      if (!word) continue;
      status = 'hold';
    }
    if (status === 'recommended' && item.officialSource && !checked) [status,reason,action] = ['candidate','기본 조건은 맞지만 오포가 원문을 아직 검토하지 않았어요.'];
    found.push({id:item.id,title:item.title,organization:item.organization,opens:item.opens,closes:item.closes,closesTime:item.closesTime,source:item.source,status,reason,action,confirm});
  }
  const order = {recommended:0,candidate:1,hold:2};
  found.sort((a,b) => order[a.status] - order[b.status] || (a.closes || '9').localeCompare(b.closes || '9'));
  const fitting = found.filter(item => item.status !== 'hold');
  // Held notices are shown only when nothing better was found or the user asked for one by name.
  const items = (fitting.length && !word ? fitting : found).slice(0,4);
  return {goal:wanted.goal,total:all.length,fitting:fitting.length,held:found.length - fitting.length,closed,items};
}

function chatTools(turn) {
  const openNotice = id => {
    const notice = catalog(state).find(item => item.id === id);
    if (!notice) throw new Error('그 공고를 찾을 수 없습니다. find_opportunities 결과의 id를 쓰세요.');
    const rule = evaluate(notice,state.profile,today());
    if (rule.status === 'closed') throw new Error('접수가 끝난 공고입니다.');
    return notice;
  };
  const change = (path,input) => enqueue(() => {
    turn.signal.throwIfAborted();
    return mutate(path,input);
  });
  return {
    async find(input) {
      if (!state.profileReady) throw new Error('아직 내 정보가 없습니다. 키우고 싶은 역량, 현재 상태, 일주일에 쓸 수 있는 시간을 먼저 물어보세요.');
      const step = turn.step('find',input.keyword || input.goal || state.profile.goal);
      const result = findOpportunities(input);
      step('done','공고 ' + result.total + '건 확인 · 맞는 공고 ' + result.fitting + '건 · 보류 ' + result.held + '건 · 마감 ' + result.closed + '건');
      if (result.items.length) turn.card({type:'notices',items:result.items});
      return result;
    },
    async ideas({noticeId,brief}) {
      const notice = openNotice(noticeId);
      await change('/api/ideas',{id:noticeId,brief});
      const ideas = state.projects[noticeId].ideas;
      turn.card({type:'ideas',notice:noticeId,title:notice.title,ideas});
      const {status,reason} = state.cards[noticeId] || evaluate(notice,state.profile,today());
      return {noticeId,notice:{title:notice.title,status,reason},ideas:ideas.map((idea,index) => ({number:index + 1,title:idea.title,pitch:idea.pitch,experience:idea.experience?.title}))};
    },
    async draft({noticeId,ideaNumber,request}) {
      openNotice(noticeId);
      const idea = state.projects?.[noticeId]?.ideas?.[ideaNumber - 1];
      if (!idea) throw new Error('이 공고에는 아직 아이디어가 없습니다. suggest_ideas를 먼저 호출하세요.');
      await change('/api/production',{id:noticeId,ideaId:idea.id,request});
      const draft = state.projects[noticeId].draft;
      turn.card({type:'draft',status:'pending',notice:noticeId,draftId:draft.id,title:draft.title,text:draft.text});
      return {title:draft.title,length:draft.text.length,excerpt:draft.text.slice(0,700),saved:false,note:'화면의 저장 버튼을 눌러야 Orbit Log에 저장됩니다.'};
    },
    async profile(input) {
      const base = state.profileReady ? state.profile : {};
      const proposed = {...base,...Object.fromEntries(Object.entries(input).filter(([,value]) => value != null))};
      const missing = [!proposed.goal && '키우고 싶은 역량',!proposed.role && '현재 상태',!proposed.hours && '일주일에 쓸 수 있는 시간'].filter(Boolean);
      if (missing.length) throw new Error('아직 모르는 정보: ' + missing.join(', ') + '. 사용자에게 물어보세요.');
      if (state.profileReady && sameProfile(state.profile,proposed)) return {note:'이미 같은 내용으로 저장돼 있습니다.'};
      turn.card({type:'profile',status:'pending',profile:proposed});
      return {proposed,note:'화면의 승인 버튼을 눌러야 바뀝니다.'};
    },
    async activity(input) {
      await change('/api/draft',{id:'own',...input});
      const target = Object.values(state.activities).at(-1);
      const draft = state.drafts[target.id];
      turn.card({type:'activity',status:'pending',activity:target.id,draftId:draft.id,title:target.title,text:draft.text});
      return {title:target.title,note:'화면의 승인 버튼을 눌러야 Orbit Log에 기록됩니다.'};
    },
    // ORBIT writes only the sentences that tie the records together. The facts are copied from what the user approved.
    async portfolio(input,userTexts) {
      const records = realRecords(state);
      if (!records.length) throw new Error('승인된 활동 기록이 없어 포트폴리오를 만들 수 없습니다. 어떤 활동을 했는지 먼저 물어보고 record_activity로 기록하세요.');
      const before = cardsOf('folio').at(-1)?.folio;
      const name = clean(input.name,60), contact = clean(input.contact,120);
      if (notTyped({...(name && {name}),...(contact && {contact})},userTexts).length) throw new Error('이름과 연락처는 사용자가 직접 쓴 것만 넣을 수 있습니다. 모르면 빼고 만드세요.');
      const headline = clean(input.headline,90) || before?.headline, intro = clean(input.intro,400) || before?.intro;
      const chosen = input.projects?.length ? input.projects.map(({experienceId,summary}) => {
        const record = records.find(item => item.id === experienceId);
        if (!record) throw new Error('approvedExperiences에 있는 id만 쓸 수 있습니다.');
        return {id:record.id,title:record.title,summary:clean(summary,200),sections:recordSections(record.text)};
      }) : before?.projects;
      if (!headline || !intro || !chosen?.length) throw new Error('처음 만들 때는 headline, intro, projects가 모두 필요합니다. 사용자에게 묻지 말고 승인된 기록을 바탕으로 직접 써서 다시 호출하세요.');
      const projects = [...new Map(chosen.map(project => [project.id,project])).values()];
      const invented = inventedNumbers([headline,intro,...projects.map(project => project.summary)],[...records.map(item => item.title + item.text),JSON.stringify(state.profile),...userTexts]);
      if (invented.length) throw new Error('기록에 없는 숫자가 들어 있습니다: ' + invented.join(', ') + '. 빼고 다시 호출하세요.');
      const plans = (input.includePlans ?? Boolean(before?.plans.length)) ? orbitLog(state).filter(item => item.kind === 'production' && !item.demo).slice(0,5)
        .map(item => ({title:item.title,notice:catalog(state).find(notice => notice.id === item.notice)?.title || ''})) : [];
      const folio = {id:randomUUID(),style:input.style || before?.style || 'statement',name:name || before?.name || '',contact:contact || before?.contact || '',headline,intro,projects,plans};
      turn.signal.throwIfAborted();
      turn.card({type:'folio',status:'pending',folio});
      return {style:folio.style,name:folio.name || '아직 없음',contact:folio.contact || '아직 없음',projects:projects.map(project => project.title),plans:plans.length,note:'화면의 저장 버튼을 눌러야 자료실에 저장됩니다.'};
    },
  };
}

async function saveMessage(message,run) {
  const next = structuredClone(state);
  next.chat = [...(next.chat || []),message].slice(-60);
  if (run) log(next,run);
  await persist(next);
}

async function answer(text,write,signal) {
  const asked = {id:randomUUID(),role:'user',at:new Date().toISOString(),text};
  await enqueue(() => saveMessage(asked));
  write({type:'user',message:asked});
  const message = {id:randomUUID(),role:'orbit',at:new Date().toISOString(),parts:[]};
  const {parts} = message;
  const put = part => {
    const index = parts.push({id:randomUUID(),...part}) - 1;
    write({type:'part',index,part:parts[index]});
    return index;
  };
  let open = -1;
  const say = token => {
    if (open < 0) open = put({type:'text',text:''});
    parts[open].text += token;
    write({type:'token',index:open,text:token});
  };
  const turn = {
    signal,
    step(kind,title) {
      const index = put({type:'step',kind,title,status:'running'});
      return (status,detail) => {
        Object.assign(parts[index],{status:status === 'error' && signal.aborted ? 'stopped' : status,...(detail && {detail})});
        write({type:'part',index,part:parts[index]});
      };
    },
    card:part => { put(part); },
  };
  const actions = chatTools(turn);
  let result = {};
  try {
    await chatTurn.run(turn,async () => {
      if (!live) {
        const found = state.profileReady ? await actions.find({}) : undefined;
        say(found ? (found.fitting ? '지금 조건에 맞는 공고를 골랐어요. ' : '지금은 조건에 맞는 공고가 없어요. ') + '로컬 데모라서 대화 모델은 연결되지 않았어요. 아이디어와 초안은 왼쪽 메뉴에서 만들 수 있어요.'
          : '아직 내 정보가 없어요. 내 정보를 먼저 입력해 주세요.');
        return;
      }
      const ideas = cardsOf('ideas').at(-1);
      const project = ideas && state.projects?.[ideas.notice];
      const draft = cardsOf('draft').at(-1);
      const current = draft && state.projects?.[draft.notice]?.draft;
      const folio = cardsOf('folio').at(-1)?.folio;
      const situation = {
        profileReady:state.profileReady,...(state.profileReady && {profile:state.profile}),
        shownNotices:(cardsOf('notices').at(-1)?.items || []).map(({id,title,closes,status,reason},index) => ({number:index + 1,id,title,closes,status,reason})),
        ...(project && {shownIdeas:{noticeId:ideas.notice,notice:ideas.title,ideas:project.ideas.map(({title,pitch},index) => ({number:index + 1,title,pitch}))}}),
        ...(current && {currentDraft:{noticeId:draft.notice,ideaNumber:project && ideas.notice === draft.notice ? project.ideas.findIndex(idea => idea.id === current.idea.id) + 1 || undefined : undefined,title:current.title,saved:current.saved,excerpt:current.text.slice(0,900)}}),
        approvedExperiences:realRecords(state).map(({id,title,text}) => ({id,title,excerpt:text.slice(0,430)})),
        savedDrafts:orbitLog(state).filter(item => item.kind === 'production' && !item.demo).length,
        ...(folio && {currentPortfolio:{style:folio.style,name:folio.name,contact:folio.contact,headline:folio.headline,intro:folio.intro,projects:folio.projects.map(({id,title,summary}) => ({experienceId:id,title,summary})),includePlans:folio.plans.length > 0}}),
      };
      const messages = state.chat.slice(-14).map(item => ({role:item.role === 'user' ? 'user' : 'assistant',
        content:item.role === 'user' ? item.text : item.parts.filter(part => part.type === 'text').map(part => part.text).join('\n').trim()})).filter(item => item.content);
      result = await orbitTurn({messages,situation,goals:availableGoals(state),actions,signal,onToken:say,onText:() => { open = -1; }});
    });
  } catch (error) {
    if (!signal.aborted) console.error('Orbit chat:',error.code || error.name);
    for (const [index,part] of parts.entries()) if (part.status === 'running') { part.status = signal.aborted ? 'stopped' : 'error'; write({type:'part',index,part}); }
    open = -1;
    say(signal.aborted ? '여기서 멈췄어요.' : '답을 만들다가 문제가 생겼어요. 잠시 뒤 다시 말씀해 주세요.');
  }
  await enqueue(() => saveMessage(message,{kind:'chat',title:text.slice(0,80),status:'created',reason:signal.aborted ? '사용자가 멈춘 대화' : 'ORBIT 대화',calls:result.calls || [],mode:live ? 'langchain-agent' : 'local',usage:result.usage,
    output:parts.filter(part => part.type === 'text').map(part => part.text).join('\n')}));
}

// The only way a proposal made in the conversation takes effect is this request, sent by the user's click.
async function decideCard({cardId,decision}) {
  const card = (state.chat || []).flatMap(message => message.parts || []).find(part => part.id === cardId);
  if (card?.status !== 'pending' || !['approve','reject'].includes(decision)) throw new Error('이미 처리했거나 찾을 수 없는 제안이에요.');
  const approved = decision === 'approve';
  if (card.type === 'activity') await mutate('/api/decision',{id:card.activity,decision,draftId:card.draftId,text:card.text});
  else if (approved && card.type === 'draft') {
    const draft = state.projects?.[card.notice]?.draft;
    await mutate('/api/save-production',{id:card.notice,draftId:card.draftId,text:draft?.id === card.draftId ? draft.text : ''});
  } else if (approved && card.type === 'profile') await mutate('/api/profile',card.profile);
  const next = structuredClone(state);
  if (approved && card.type === 'folio') {
    const {folio} = card;
    next.archive ??= {};
    next.archive[folio.id] = {id:folio.id,title:(folio.name ? folio.name + ' ' : '') + '포트폴리오',kind:'folio',text:folioMarkdown(folio),demo:false,at:new Date().toISOString(),folio};
    log(next,{kind:'folio-save',title:next.archive[folio.id].title,status:'saved',archiveId:folio.id,experienceIds:folio.projects.map(project => project.id)});
  }
  next.chat.flatMap(message => message.parts || []).find(part => part.id === cardId).status = approved ? 'approved' : 'rejected';
  await persist(next);
}

const availableGoals = snapshot => [...new Set([...goals,...catalog(snapshot).flatMap(item=>item.skills)])];
const view = () => ({profile:state.profile,profileReady:state.profileReady,cards:Object.fromEntries(Object.entries(state.cards).filter(([id,card]) => !state.inboxNotices?.[id]?.officialSource || card.officialPolicy === officialPolicyVersion)),runs:state.runs,drafts:state.drafts,projects:state.projects || {},archive:orbitLog(state),activities:Object.values(state.activities || {}),notices:catalog(state),goals:availableGoals(state),inboxDirectory,officialEnabled,officialSources:Object.values(officialState),activeWork,chat:state.chat || [],answering,nextOfficialAt:state.profileReady ? nextOfficialAt : null,live,date:today()});
const json = (response,status,value) => {
  response.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  response.end(JSON.stringify(value));
};
createServer(async (request,response) => {
  try {
    const path = new URL(request.url,origin).pathname;
    if (request.method === 'GET' && assets[path]) {
      const [name,type] = assets[path];
      const content = await readFile(new URL('./public/' + name, import.meta.url));
      response.writeHead(200,{'Content-Type':type + '; charset=utf-8','X-Content-Type-Options':'nosniff'});
      return response.end(content);
    }
    if (request.method === 'GET' && path === '/api/state') return json(response,200,view());
    if (request.method === 'GET' && path === '/api/records') return json(response,200,state.runs);
    if (request.method === 'GET' && path.startsWith('/production-export/')) {
      const notice = catalog(state).find(item => path === '/production-export/' + item.id);
      const draft = notice && state.projects?.[notice.id]?.draft;
      if (!draft?.saved) return json(response,404,{error:'저장한 제작 초안이 없습니다.'});
      response.writeHead(200,{'Content-Type':'text/markdown; charset=utf-8','Content-Disposition':'attachment; filename="' + notice.id + '-production.md"'});
      return response.end(draft.text + '\n');
    }
    if (request.method === 'GET' && path.startsWith('/folio/')) {
      const folio = findFolio(path.slice(7));
      if (!folio) return json(response,404,{error:'포트폴리오를 찾을 수 없습니다.'});
      const query = new URL(request.url,origin).searchParams;
      response.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'",
        ...(query.has('download') && {'Content-Disposition':'attachment; filename="portfolio.html"'})});
      return response.end(folioPage(folio,query.get('style') || undefined));
    }
    if (request.method === 'GET' && path.startsWith('/export/')) {
      const notice = activities(state).find(item => path === '/export/' + item.id);
      const draft = notice && state.drafts[notice.id];
      if (draft?.status !== 'approved') return json(response,404,{error:'승인된 포트폴리오가 없습니다.'});
      response.writeHead(200,{'Content-Type':'text/markdown; charset=utf-8','Content-Disposition':'attachment; filename="' + notice.id + '-portfolio.md"'});
      return response.end((draft.demo ? '> 데모용 활동 기록\n\n' : '') + draft.text + '\n');
    }
    if (request.method === 'POST' && path.startsWith('/api/')) {
      if (request.headers.origin && new URL(request.headers.origin).host !== request.headers.host) return json(response,403,{error:'요청 출처를 확인해 주세요.'});
      const input = await body(request);
      if (path === '/api/chat') {
        const text = clean(input.text,2000);
        if (!text) throw new Error('메시지를 입력해 주세요.');
        if (answering) return json(response,409,{error:'앞의 요청에 답하는 중이에요.'});
        answering = true;
        const controller = new AbortController();
        response.on('close',() => { if (!response.writableEnded) controller.abort(); });
        response.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store'});
        const write = event => { if (!response.destroyed) response.write(JSON.stringify(event) + '\n'); };
        try { await answer(text,write,controller.signal); }
        catch (error) {
          console.error('Orbit chat:',error.code || error.name);
          write({type:'error',error:'대화를 저장하지 못했어요. 다시 시도해 주세요.'});
        } finally { answering = false; }
        write({type:'done',state:view()});
        return response.end();
      }
      if (path === '/api/chat-decision') {
        await enqueue(() => decideCard(input));
        return json(response,200,view());
      }
      if (path === '/api/chat-reset') {
        if (answering) return json(response,409,{error:'답변이 끝난 뒤 새 대화를 시작해 주세요.'});
        await enqueue(() => persist({...structuredClone(state),chat:[]}));
        return json(response,200,view());
      }
      if (path === '/api/folio-style') {
        if (answering) return json(response,409,{error:'답변이 끝난 뒤 바꿔 주세요.'});
        await enqueue(async () => {
          if (!folioStyles.includes(input.style) || !findFolio(input.id)) throw new Error('포트폴리오를 다시 열어 주세요.');
          const next = structuredClone(state);
          const saved = next.archive?.[input.id]?.folio;
          if (saved) saved.style = input.style;
          for (const part of (next.chat || []).flatMap(message => message.parts || [])) if (part.folio?.id === input.id) part.folio.style = input.style;
          await persist(next);
        });
        return json(response,200,view());
      }
      await enqueue(() => mutate(path,input));
      return json(response,200,view());
    }
    return json(response,404,{error:'페이지를 찾을 수 없습니다.'});
  } catch (error) {
    console.error(error.name, error.code || '', error.code === 'invalid_function_parameters' ? error.message : '');
    const message = error.code || error.status ? '실행에 실패했습니다. 서버 설정을 확인해 주세요.' : error.message;
    return json(response,400,{error:message});
  }
}).listen(Number(process.env.PORT || 8808),'127.0.0.1',()=> console.log(origin + ' | ' + (live ? 'Deep Agents' : '로컬 데모')));
