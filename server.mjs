import {createServer} from 'node:http';
import {mkdir, readFile, writeFile, rename} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash, randomUUID, timingSafeEqual} from 'node:crypto';
import {AsyncLocalStorage} from 'node:async_hooks';
import {notices, goals, today, evaluate, portfolio, productionPreview, useDeepAgent, officialPolicyVersion, planFor, timeLeft, withMine, draftCore, experienceSection, applicationText, plannedHours} from './agent.mjs';
import {filesKey, readFiles, withReading} from './attachments.mjs';
import {notTyped, orbitTurn} from './chat.mjs';
import {folioMarkdown, folioPage, folioStyles, inventedNumbers, recordSections} from './folio.mjs';
import {digest, noticeChanges, revisionKey, scanInbox, sourceKey} from './inbox.mjs';
import {askedFor, hasEmployment, shortRegion} from './jobs.mjs';
import {collectOfficial, officialSources, refreshOfficialNotice, keepFullText} from './official.mjs';
import {paceOf, pacedHours, recommendationStats, traceExperience} from './trace.mjs';

const directory = resolve(process.env.EXPERIENCE_DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || '.next-experience');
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
// Set when the app is opened to other people. The user name can be anything; only the password is checked.
const password = process.env.EXPERIENCE_PASSWORD || '';
const host = process.env.HOST || (process.env.RAILWAY_PROJECT_ID ? '0.0.0.0' : '127.0.0.1');
// Everyone who opens a shared app works in the same space.
const shared = Boolean(password) || !['127.0.0.1','localhost','::1'].includes(host);
const hashed = value => createHash('sha256').update(value).digest();
function allowed(request) {
  const [scheme,value] = (request.headers.authorization || '').split(' ');
  if (scheme?.toLowerCase() !== 'basic' || !value) return false;
  const given = Buffer.from(value,'base64').toString('utf8');
  return timingSafeEqual(hashed(given.slice(given.indexOf(':') + 1)),hashed(password));
}
// Every request that changes something may call the model, so a shared app can cap them per day.
const dailyLimit = Number(process.env.EXPERIENCE_DAILY_LIMIT) || (shared ? 150 : Infinity);
const spent = {day:'',count:0};
function overLimit() {
  if (spent.day !== today()) Object.assign(spent,{day:today(),count:0});
  return ++spent.count > dailyLimit;
}
const javascript = 'text/javascript';
const assets = {
  '/':['index.html','text/html'],
  '/style.css':['style.css','text/css'],
  '/app.js':['app.js',javascript],
  '/orbit-scene.js':['orbit-scene.js',javascript],
  '/vendor/three.module.js':['../node_modules/three/build/three.module.js',javascript],
  '/vendor/three.core.js':['../node_modules/three/build/three.core.js',javascript],
};
const fontFolder = new URL('./public/fonts/',import.meta.url);
// A downloaded page has no server behind it, so it carries just the pieces of the typeface its text needs.
async function fontsFor(html) {
  const points = [...new Set(html)].map(character => character.codePointAt(0));
  const faces = (await readFile(new URL('pretendard.css',fontFolder),'utf8')).match(/@font-face\s*\{[^}]*\}/g) || [];
  const needed = faces.filter(face => (face.match(/unicode-range:([^;]+)/)?.[1] || '').split(',').some(range => {
    const [from,to = from] = range.trim().slice(2).split('-').map(value => parseInt(value,16));
    return points.some(point => point >= from && point <= to);
  }));
  return (await Promise.all(needed.map(async face => {
    const name = face.match(/PretendardVariable\.subset\.\d+\.woff2/)[0];
    return face.replace(/url\([^)]*\)/,'url(data:font/woff2;base64,' + (await readFile(new URL(name,fontFolder))).toString('base64') + ')');
  }))).join('\n');
}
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
  const work = activeWork = {kind,title:notice.title,startedAt:new Date().toISOString()};
  const step = chatTurn.getStore()?.step(kind,notice.title);
  try {
    const result = await useDeepAgent(kind,notice,context);
    step?.('done');
    return result;
  } catch (error) {
    step?.('error');
    throw error;
  } finally { if (activeWork === work) activeWork = null; }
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
  // An application is written for one employer, so it is not material for ideas about something else.
  const recent = orbitLog(snapshot).filter(item=>!item.demo && item.kind !== 'folio' && !item.application).slice(0,6);
  const pick = kind => recent.filter(item=>item.kind === kind).map(({id,title,text})=>({id,title,excerpt:text.slice(0,430)}));
  return {experiences:pick('portfolio'),unfinishedDrafts:pick('production')};
}

const savedDraft = (snapshot,id) => { const draft = snapshot.projects?.[id]?.draft; return draft?.saved && !draft.demo ? draft.text : ''; };
async function reviewNotice(next, notice, historicalRequested, date, batchId, file, trigger, sourcePage) {
  const historical = historicalRequested && notice.id === 'festival';
  const context = {profile:next.profile, ...orbitContext(next), date, historical, ...((file || notice.officialSource) && {automatic:true})};
  const judgment = evaluate(notice, next.profile, context.date, historical);
  if (!live && notice.officialSource && judgment.status === 'recommended') {
    Object.assign(judgment,{status:'hold',reason:'수집 공고의 맞춤 판단에는 Deep Agents 연결이 필요합니다.'});
    delete judgment.action;
  }
  const key = JSON.stringify([notice, context.profile, historical, judgment.status, judgment.reason, notice.officialSource && officialPolicyVersion, judgment.rushHours]);
  const previous = next.cards[notice.id];
  const duplicate = previous?.key === key && (!live || previous.delegation || (trigger === 'official' && judgment.status !== 'recommended'));
  let decision = duplicate ? {status:'silent', reason:'동일한 공고와 프로필로 이미 판단했습니다.'} : judgment;
  const useModel = live && !duplicate && (trigger !== 'official' || decision.status === 'recommended');
  const result = useModel
    ? await runModel('review', notice, {...context, previous, decision})
    : {calls:duplicate || trigger === 'official' ? [] : ['read_notice','read_context']};
  if (result.recommend === false) decision = {status:'silent', reason:result.text};
  if (result.reason && decision.status === 'recommended') decision.reason = result.reason;
  if (result.nextStep && decision.status === 'recommended') decision.action = result.nextStep;
  let usage = result.usage;
  if (decision.rushHours && !duplicate && decision.status === 'recommended') {
    if (live) {
      const outcome = await runModel('rush',notice,{profile:context.profile,date,rushHours:Math.max(1,pacedHours(decision.rushHours,paceOf(next.timings).factor)),experiences:context.experiences,...(savedDraft(next,notice.id) && {savedDraft:draftCore(savedDraft(next,notice.id)).slice(0,2500)})});
      const {feasible,reason,...rush} = outcome.plan;
      usage = Object.fromEntries(Object.entries(outcome.usage).map(([name,count]) => [name,count + (usage?.[name] || 0)]));
      if (feasible) {
        decision = {...decision,rush:{...rush,reason}};
        if (rush.aiRule !== 'allowed') decision.confirm = [...(decision.confirm || []),'공고가 AI 사용을 제한하는지'];
      } else {
        decision = {status:'hold',reason,rushHours:decision.rushHours};
        result.text = reason;
      }
    } else {
      decision = {status:'hold',reason:'마감이 가까워 AI로 끝낼 수 있는지 확인해야 합니다. 이 판단에는 Deep Agents 연결이 필요합니다.',rushHours:decision.rushHours};
      result.text = undefined;
    }
  }
  const run = log(next, {kind:'review', batchId, ...(file && {trigger,file,sourcePage}), notice:notice.id, context, ...decision, source:notice.source, evidence:notice.evidence, ...(notice.officialSource && {registrationPeriod:{opens:notice.opens,closes:notice.closes,closesTime:notice.closesTime}, activitySchedule:notice.activitySchedule ?? null, evidenceQuote:result.evidenceQuote}), calls:result.calls, delegation:result.delegation, usage, mode:duplicate ? 'duplicate-check' : useModel ? 'deepagents' : trigger === 'official' ? 'rule-check' : 'local', output:result.text, model:useModel ? (process.env.OPENAI_MODEL || 'gpt-4.1-mini') : undefined});
  if (!duplicate) next.cards[notice.id] = {key,...decision, historical, goal:context.profile.goal, profile:context.profile, detail:result.text, runId:run.id, delegation:result.delegation, automatic:Boolean(file || notice.officialSource || previous?.automatic), officialPolicy:notice.officialSource ? officialPolicyVersion : undefined};
  return run;
}

async function makeIdeas(next,notice,input) {
  next.projects ??= {};
  const saved = next.projects[notice.id];
  const currentCard = next.cards[notice.id];
  if (live && (!currentCard?.delegation || JSON.stringify(currentCard.profile) !== JSON.stringify(next.profile))) {
    await reviewNotice(next,notice,notice.id === 'festival',today());
  }
  const checked = next.cards[notice.id];
  const previousRun = next.runs.find(run=>run.id === checked?.runId);
  const context = {profile:next.profile,...orbitContext(next),brief:clean(input.brief,700),plan:planFor(notice,next.profile,today(),paceOf(next.timings).factor),
    opportunity:checked && {status:checked.status,reason:checked.reason,action:checked.action,evidence:previousRun?.evidenceQuote,runId:previousRun?.id}};
  const result = live ? await runModel('ideas',notice,context) : productionPreview('ideas',notice,context);
  const ideas = result.ideas.map(idea=>({id:randomUUID(),...idea}));
  const handoff = log(next,{kind:'ideas',notice:notice.id,status:'created',source:notice.source,parentRunId:previousRun?.id,experienceIds:[...context.experiences,...context.unfinishedDrafts].map(item=>item.id),calls:result.calls,delegation:result.delegation,mode:live?'deepagents':'local',output:ideas,usage:result.usage});
  next.projects[notice.id] = {ideas,brief:context.brief,ideaRunId:handoff.id,opportunityRunId:previousRun?.id,demo:input.demo === true,draft:saved?.draft};
}

async function makeDraft(next,notice,input) {
  const saved = next.projects?.[notice.id];
  const idea = saved?.ideas.find(item=>item.id === input.ideaId);
  if (!idea) throw new Error('최신 아이디어 중 하나를 선택해 주세요.');
  const past = orbitLog(next).find(item=>item.id === idea.experience?.id && item.kind === 'portfolio' && !item.demo);
  const request = clean(input.request,500);
  const current = request && saved.draft?.idea.id === idea.id ? saved.draft.text.replace(past ? experienceSection(past) : '','') : '';
  const context = {profile:next.profile,plan:planFor(notice,next.profile,today(),paceOf(next.timings).factor),idea,brief:saved.brief,ideaRunId:saved.ideaRunId,...(request && {request}),...(current && {currentDraft:current})};
  const result = live ? await runModel('production',notice,context) : productionPreview('production',notice,context);
  const text = clean((past ? experienceSection(past) : '') + result.text,12000);
  const handoff = log(next,{kind:'production',notice:notice.id,status:'created',source:notice.source,parentRunId:saved.ideaRunId,ideaId:idea.id,experienceId:past?.id,calls:result.calls,delegation:result.delegation,mode:live?'deepagents':'local',output:text,usage:result.usage});
  saved.draft = {id:randomUUID(),idea,title:idea.title,text,saved:false,demo:Boolean(saved.demo),runId:handoff.id,ideaRunId:saved.ideaRunId};
}

// Job applications use only what the user approved as done, and never the profile details an employer must not see.
async function makeApplication(next,notice,input) {
  const rule = evaluate(notice,next.profile,today());
  if (!['recommended','hold'].includes(rule.status) || !notice.job?.duties.length) throw new Error(rule.reason);
  const records = orbitLog(next).filter(item => item.kind === 'portfolio' && !item.demo).slice(0,6);
  if (!records.length) throw new Error('승인한 활동 기록이 없어 지원서를 쓸 수 없어요. 한 일을 먼저 기록하고 승인해 주세요.');
  if (!live) throw new Error('지원서 초안에는 Deep Agents 연결이 필요해요.');
  next.projects ??= {};
  const saved = next.projects[notice.id];
  const request = clean(input.request,500);
  const context = {profile:{goal:next.profile.goal,role:next.profile.role},experiences:records.map(({id,title,text}) => ({id,title,excerpt:text.slice(0,700)})),
    ...(request && {request}),...(request && saved?.draft && {currentDraft:saved.draft.text})};
  const {parts,...result} = await runModel('application',notice,context);
  const text = clean(applicationText(notice,parts,records,rule),12000);
  const run = log(next,{kind:'application',notice:notice.id,status:'created',source:notice.source,experienceIds:parts.uses.map(item => item.experienceId),calls:result.calls,delegation:result.delegation,mode:'deepagents',output:text,usage:result.usage});
  next.projects[notice.id] = {ideas:[],draft:{id:randomUUID(),idea:{id:'application'},application:true,title:notice.organization + ' 지원서 초안',text,saved:false,demo:false,runId:run.id}};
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
  if (item.job) {
    // Rules alone judge job postings, and view() applies them to the current profile each time.
    next.inboxNotices[item.id] = item;
    next.inboxRevisions[revision] = true;
    log(next,{kind:'review',trigger,file,sourcePage,notice:item.id,context:{profile:next.profile,date:today()},...evaluate(item,next.profile,today()),source:item.source,evidence:item.evidence,calls:[],mode:'rules'});
    return persist(next);
  }
  const earlier = next.inboxNotices[item.id];
  const changes = earlier ? noticeChanges(earlier,item) : [];
  const revised = Boolean(earlier) && revisionKey(earlier) !== revisionKey(item);
  const wasRecommended = next.cards[item.id]?.status === 'recommended' && sameProfile(next.cards[item.id].profile,next.profile);
  try { await reviewNotice(next,item,false,today(),undefined,file,trigger,sourcePage); }
  catch (error) {
    entry.attempts = (previous?.fingerprint === fingerprint ? previous.attempts || 0 : 0) + 1;
    if (entry.attempts < 3) {
      entry.retryAt = Date.now() + 30000;
      if (trigger === 'official') retrySoon = true;
    }
    log(next,{kind:'inbox',trigger,file,status:'hold',reason:entry.retryAt ? (trigger === 'official' ? '모델 호출에 실패해 잠시 뒤 다시 시도합니다.' : '모델 호출에 실패해 30초 뒤 다시 시도합니다.') : '모델 호출에 실패했습니다. 파일을 수정하면 다시 검토합니다.'});
    console.error('Inbox review failed:',error.code || error.name);
    return persist(next);
  }
  next.inboxNotices[item.id] = item;
  if (known) next.inboxRevisions[revisionKey(known)] = true;
  next.inboxRevisions[revision] = true;
  if (changes.length || (revised && wasRecommended && next.cards[item.id].status !== 'recommended')) tellChange(next,item,changes,wasRecommended);
  return persist(next);
}

// ---- Getting things ready before being asked ----
// ORBIT speaks first only in a conversation of its own, so whatever the user is in the middle of is left alone.
function speakFirst(next,entry,parts) {
  const at = new Date().toISOString();
  const id = randomUUID();
  next.conversations = {...next.conversations,[id]:[{id:randomUUID(),role:'orbit',at,title:(entry.kind === 'changed' ? '공고 변경 · ' : '먼저 준비한 초안 · ') + entry.title,parts:parts.map(part => ({id:randomUUID(),...part}))}]};
  next.ahead = [...(next.ahead || []),{id,at,status:'new',...entry}];
}
const noticeCard = (notice,{status,reason,action,confirm,rush}) => ({type:'notices',items:[{id:notice.id,title:notice.title,organization:notice.organization,opens:notice.opens,closes:notice.closes,closesTime:notice.closesTime,source:notice.source,time:notice.job ? undefined : timeLeft(notice,state.profile,today())?.text,status:status === 'recommended' ? status : 'hold',reason,action,confirm,rush}]});

// Only a notice the user already has something to do with is worth interrupting for.
function tellChange(next,notice,changes,wasRecommended) {
  const told = (next.ahead || []).filter(entry => entry.notice === notice.id);
  const project = next.projects?.[notice.id];
  if (told.some(entry => entry.status === 'dismissed') || !(project || told.length || wasRecommended)) return;
  const card = next.cards[notice.id];
  const still = card.status === 'recommended';
  const short = value => value.length > 160 ? value.slice(0,160) + '…' : value;
  const summary = changes.map(({field,from,to}) => field + (field === '지원 자격' ? ' 문구가 바뀌었어요' : ' ' + from + ' → ' + to)).join(' · ') || '내용이 바뀌어 이제 추천하지 않아요. ' + card.reason;
  log(next,{kind:'ahead',trigger:'ahead',notice:notice.id,status:'changed',reason:summary,changes,source:notice.source,parentRunId:card.runId});
  speakFirst(next,{kind:'changed',notice:notice.id,title:notice.title,summary,changes},[
    {type:'text',text:'「' + notice.title + '」 공고가 바뀌었어요.' + changes.map(({field,from,to}) => '\n· ' + field + ': ' + short(from) + ' → ' + short(to)).join('')},
    {type:'text',text:(still ? '다시 확인해 보니 지금 내 정보로는 여전히 맞는 공고예요.' : '다시 확인해 보니 이제 추천하기 어려워요. ' + card.reason) +
      (project?.draft ? ' 준비해 둔 초안은 그대로 있어요. 바뀐 내용과 맞는지 확인해 주세요.' : '')},
    noticeCard(notice,card)]);
}

const preparedPerDay = 2;
const prepareTries = new Map();
const koreanDay = at => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date(at));
const wantsPreparing = (snapshot,notice) => {
  const card = snapshot.cards[notice.id];
  return !notice.job && card?.automatic && !card.historical && card.status === 'recommended' && sameProfile(card.profile,snapshot.profile) &&
    (!notice.officialSource || card.officialPolicy === officialPolicyVersion) && !snapshot.projects?.[notice.id] &&
    !(snapshot.ahead || []).some(entry => entry.notice === notice.id) && snapshot.feedback?.[notice.id]?.value !== 'no' && currentCard(notice,card,snapshot.profile).status === 'recommended';
};
let preparing = false;
async function prepareNext() {
  if (preparing || answering || collecting || !state.profileReady || state.prepareAhead === false) return;
  if ((state.ahead || []).filter(entry => entry.kind === 'prepared' && koreanDay(entry.at) === today()).length >= preparedPerDay) return;
  const notice = catalog(state).filter(item => wantsPreparing(state,item) && (prepareTries.get(item.id) || 0) < 2)
    .sort((a,b) => a.closes.localeCompare(b.closes))[0];
  if (!notice) return;
  preparing = true;
  prepareTries.set(notice.id,(prepareTries.get(notice.id) || 0) + 1);
  try {
    // The model works on a copy outside the queue, so the user can keep using the app meanwhile.
    const work = structuredClone(state);
    const begun = work.runs.length;
    await makeIdeas(work,notice,{});
    const project = work.projects[notice.id];
    const idea = project.ideas.find(item => item.experience) || project.ideas[0];
    await makeDraft(work,notice,{ideaId:idea.id});
    await enqueue(async () => {
      const next = structuredClone(state);
      const current = catalog(next).find(item => item.id === notice.id);
      if (next.prepareAhead === false || !current || revisionKey(current) !== revisionKey(notice) || !wantsPreparing(next,current)) return;
      next.runs.push(...work.runs.slice(begun).map(run => ({...run,trigger:'ahead'})));
      (next.projects ??= {})[notice.id] = project;
      const {draft} = project;
      const card = next.cards[notice.id];
      log(next,{kind:'ahead',trigger:'ahead',notice:notice.id,status:'prepared',reason:'추천에서 초안까지 먼저 준비하고 승인을 기다립니다.',source:notice.source,parentRunId:draft.runId,draftId:draft.id});
      speakFirst(next,{kind:'prepared',notice:notice.id,title:notice.title,summary:draft.title,draftId:draft.id},[
        {type:'text',text:'지금 내 정보에 맞는 공고가 있어서 초안까지 먼저 준비해 뒀어요. 아직 저장하거나 제출한 것은 없어요.'},
        noticeCard(notice,card),
        {type:'step',kind:'ideas',title:notice.title,status:'done'},
        {type:'ideas',notice:notice.id,title:notice.title,ideas:project.ideas},
        {type:'step',kind:'production',title:notice.title,status:'done'},
        {type:'draft',status:'pending',notice:notice.id,draftId:draft.id,title:draft.title,text:draft.text},
        {type:'text',text:'두 아이디어 가운데 ' + (idea.experience ? '내 활동 기록과 이어지는 ' : '') + '「' + idea.title + '」로 썼어요. 마음에 들면 저장하고, 다른 아이디어나 고칠 점이 있으면 말해 주세요.'}]);
      await persist(next);
    });
  } catch (error) {
    console.error('Prepare ahead:',error.code || error.name);
  } finally { preparing = false; }
}
setInterval(prepareNext,1500).unref();

async function dismissAhead(id) {
  const next = structuredClone(state);
  const entry = next.ahead?.find(item => item.id === id && item.status !== 'dismissed');
  if (!entry) throw new Error('이미 처리한 알림이에요.');
  entry.status = 'dismissed';
  if (entry.kind === 'prepared') next.feedback = {...next.feedback,[entry.notice]:{value:'no',at:new Date().toISOString()}};
  const messages = next.conversations?.[id];
  // Once the user has answered in it, it is their conversation and stays.
  if (messages?.length === 1) delete next.conversations[id];
  const draft = next.projects?.[entry.notice]?.draft;
  if (entry.kind === 'prepared' && draft?.id === entry.draftId && !draft.saved) delete next.projects[entry.notice];
  log(next,{kind:'ahead',notice:entry.notice,status:'rejected',reason:'사용자가 관심 없다고 했습니다. 이 공고는 다시 준비하거나 알리지 않습니다.',draftId:entry.draftId});
  await persist(next);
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
// A job posting rarely changes once it is up, so its page is read again only after six hours.
const postingsRead = new Map();
let syncRequested = false;
// A notice the model could not judge is tried again after its 30 seconds, not only at the next round.
let retrySoon = false;
async function reviewOfficialNotice(received,page) {
  const source = sourceKey(received.source);
  const known = Object.values(state.inboxNotices || {}).find(item => sourceKey(item.source) === source);
  const notice = withReading(keepFullText(known,received),state.readings?.[source]);
  const file = 'official-' + notice.officialSource + '-' + digest(sourceKey(notice.source)).slice(0,24);
  const {status,rushHours} = evaluate(notice,state.profile,today());
  const phase = status + (rushHours || '');
  const key = notice.job ? revisionKey(notice) : digest(JSON.stringify([revisionKey(notice),state.profile,phase,officialPolicyVersion]));
  await reviewFile(file,key,() => notice,'official',page);
  if (notice.job) postingsRead.set(notice.source,Date.now());
}

// Posters and PDFs are read only for notices still open and still undecided, a few at a time, because each one costs a model call.
const filesPerRound = 4, filesPerDay = 16;
const fileTries = new Map();
async function readAttachments() {
  const used = Object.values(state.readings || {}).filter(item => koreanDay(item.at) === today()).length;
  const waiting = Object.values(state.inboxNotices || {}).filter(notice => {
    if (notice.job || !notice.files?.length || !notice.eligibilityCheck || !sourceIds.has(notice.officialSource)) return false;
    const rule = evaluate(notice,state.profile,today());
    return rule.status === 'hold' && rule.reason === notice.eligibilityCheck && state.readings?.[sourceKey(notice.source)]?.key !== filesKey(notice.files) && (fileTries.get(notice.id) || 0) < 2;
  });
  const near = notice => notice.title.includes(state.profile.goal) || notice.officialTask ? 0 : 1;
  waiting.sort((a,b) => near(a) - near(b) || (a.closes || '9').localeCompare(b.closes || '9'));
  await Promise.all(waiting.slice(0,Math.max(0,Math.min(filesPerRound,filesPerDay - used))).map(async notice => {
    fileTries.set(notice.id,(fileTries.get(notice.id) || 0) + 1);
    let outcome;
    try { outcome = await readFiles(notice.files); }
    catch (error) { console.error('Notice file:',notice.officialSource,error.code || error.name); return; }
    const {usage,from,...reading} = outcome;
    const source = sourceKey(notice.source);
    await enqueue(async () => {
      const next = structuredClone(state);
      next.readings = {...next.readings,[source]:{key:filesKey(notice.files),at:new Date().toISOString(),...reading,...(from && {from})}};
      log(next,{kind:'attachment',trigger:'official',notice:notice.id,title:notice.title,status:reading.eligibility ? 'created' : 'hold',reason:reading.eligibility ? from.name + (from.page ? ' ' + from.page + '쪽' : '') + '에서 지원 자격을 읽었습니다.' : reading.reason,
        source:notice.source,files:notice.files.map(file => file.url),output:reading.eligibility,calls:[],mode:'vision',usage});
      await persist(next);
    });
    const current = state.inboxNotices[notice.id];
    if (reading.eligibility && current) await enqueue(() => reviewOfficialNotice(current,state.runs.findLast(run => run.notice === notice.id && run.sourcePage)?.sourcePage));
  }));
}

async function reviewSavedCandidates(profile) {
  if (!officialEnabled) return;
  const latestPages = new Map();
  for (const run of state.runs) {
    if (run.trigger === 'official' && run.sourcePage) latestPages.set(run.notice,run.sourcePage);
  }
  const date = today();
  const candidates = Object.values(state.inboxNotices || {}).filter(notice =>
    !notice.job && sourceIds.has(notice.officialSource) && latestPages.has(notice.id) && evaluate(notice,profile,date).status === 'recommended');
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
  retrySoon = false;
  try {
    await Promise.all(officialSources.map(async source => {
      const info = officialState[source.id];
      info.status = 'collecting';
      let errors = 0;
      try {
        const totals = await collectOfficial(source,{
          resumePage:state.officialPages?.[source.id], now:new Date(),
          ...(source.kind === 'job' && {isFresh:url => Date.now() - (postingsRead.get(url) || 0) < 6 * 3600000}),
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
    // Saved recommendations whose page did not come round: the rules or the time left may have changed since.
    await reviewSavedCandidates(state.profile).catch(error => console.error('Saved candidate review:',error.code || error.name));
    await readAttachments().catch(error => console.error('Notice files:',error.code || error.name));
  } finally {
    collecting = false;
    if (syncRequested) {
      syncRequested = false;
      void syncOfficial();
    } else if (retrySoon) setTimeout(() => void syncOfficial(),31000).unref();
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
  if (notice?.job && !['/api/application','/api/save-production','/api/feedback'].includes(path)) throw new Error('채용 공고는 아이디어 대신 지원서 초안을 준비할 수 있어요.');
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
    if (input.prepareAhead !== undefined) next.prepareAhead = input.prepareAhead === true;
  } else if (path === '/api/review' && notice) {
    await reviewNotice(next, notice, input.historical === true, today());
  } else if (path === '/api/application' && notice?.job) {
    await makeApplication(next,notice,input);
  } else if (path === '/api/feedback' && notice && ['no','clear'].includes(input.value)) {
    next.feedback = {...next.feedback};
    if (input.value === 'no') next.feedback[notice.id] = {value:'no',at:new Date().toISOString()};
    else delete next.feedback[notice.id];
    log(next,{kind:'feedback',notice:notice.id,status:input.value === 'no' ? 'rejected' : 'created',reason:input.value === 'no' ? '사용자가 추천에 관심 없다고 했습니다.' : '사용자가 관심 없음을 되돌렸습니다.'});
  } else if (path === '/api/time') {
    // Planned minutes come from what the app itself planned, so only the time spent is asked for.
    const item = next.archive?.[input.id];
    const rush = notice && currentCard(notice,next.cards[notice.id])?.rush;
    const planned = item?.kind === 'production' ? Math.round(plannedHours(item.text) * 60) : rush?.minutes;
    const minutes = Math.round(Number(input.minutes));
    if (!planned) throw new Error('시간 계획이 있는 초안에만 기록할 수 있어요.');
    if (!(minutes >= 5 && minutes <= 6000)) throw new Error('걸린 시간을 5분에서 100시간 사이로 적어 주세요.');
    next.timings = {...next.timings,[input.id]:{planned,minutes,at:new Date().toISOString()}};
    const pace = paceOf(next.timings);
    log(next,{kind:'time',notice:item?.notice || notice?.id,title:item?.title || notice?.title,status:'created',reason:'계획 ' + planned + '분, 실제 ' + minutes + '분을 기록했습니다.',planned,minutes,pace});
  } else if (path === '/api/review-all') {
    const batchId = randomUUID();
    const date = today();
    for (const item of catalog(next).filter(item => !item.job)) await reviewNotice(next, item, false, date, batchId);
  } else if (notice && ['/api/ideas','/api/production','/api/save-production'].includes(path)) {
    next.projects ??= {};
    const saved = next.projects[notice.id];
    if (path === '/api/ideas') {
      await makeIdeas(next,notice,input);
    } else if (path === '/api/production') {
      await makeDraft(next,notice,input);
    } else {
      const content = clean(input.text,12000);
      if (!content || !saved?.draft || input.draftId !== saved.draft.id) throw new Error('현재 제작 초안을 다시 열어 주세요.');
      const at = new Date().toISOString();
      Object.assign(saved.draft,{text:content,saved:true,savedAt:at});
      next.archive ??= {};
      next.archive[saved.draft.id] = {id:saved.draft.id,notice:notice.id,title:saved.draft.title,kind:'production',text:content,demo:Boolean(saved.draft.demo),at,productionRunId:saved.draft.runId,...(saved.draft.application && {application:true})};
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

const jobFacts = ({type,region,education,duties}) => ({type,region:shortRegion(region),education:education.join(', '),duties:duties.join(', ')});

// A saved recommendation gets old: the time left is worked out again whenever it is shown.
function currentCard(item,card,profile = state.profile) {
  if (!card || card.historical || item.job || card.status !== 'recommended') return card;
  const rule = evaluate(item,profile,today());
  const time = timeLeft(item,profile,today())?.text;
  // Close to the deadline a recommendation stands only with a work plan made for the hours that are left.
  const waiting = rule.rushHours && (!card.rush || card.rush.minutes > rule.rushHours * 60);
  return waiting || rule.status === 'hold' ? {...card,status:'hold',reason:waiting ? '마감이 가까워져 남은 시간 안에 끝낼 수 있는지 다시 확인하고 있어요.' : rule.reason,action:undefined,confirm:undefined,detail:undefined,rush:undefined,time} : {...card,time,...(card.rush && {rush:withMine(card.rush,savedDraft(state,item.id),orbitLog(state).filter(entry => entry.kind === 'portfolio' && !entry.demo).slice(0,2))})};
}
function findOpportunities({goal,keyword,kind = 'activity',employment}) {
  const wanted = {...state.profile,...(goal && {goal})};
  const date = today();
  const word = clean(keyword,40).toLowerCase();
  const all = catalog(state).filter(item => kind === 'job' ? item.job && hasEmployment(item.job,employment) : !item.job);
  const found = [];
  const others = {};
  let closed = 0;
  for (const item of all) {
    const rule = evaluate(item,wanted,date);
    if (rule.status === 'closed') { closed++; continue; }
    if (!word && state.feedback?.[item.id]?.value === 'no') continue;
    if (word && ![item.title,item.organization,item.summary,item.field,item.job?.region].join(' ').toLowerCase().includes(word)) continue;
    const card = state.cards[item.id];
    const checked = card && !card.historical && sameProfile(card.profile,wanted) && (!item.officialSource || card.officialPolicy === officialPolicyVersion) ? card : undefined;
    let {status,reason,action,confirm,rush} = currentCard(item,checked,wanted) || rule;
    if (status === 'recommended' && rule.rushHours && !checked) [status,reason,action] = ['candidate','마감이 가까워 AI로 끝낼 수 있는지 오포가 아직 확인하지 않았어요.'];
    if (status === 'silent') {
      for (const duty of item.job?.duties || []) others[duty] = (others[duty] || 0) + 1;
      if (!word) continue;
      status = 'hold';
    }
    if (status === 'recommended' && item.officialSource && !item.job && !checked) [status,reason,action] = ['candidate','기본 조건은 맞지만 오포가 원문을 아직 검토하지 않았어요.'];
    found.push({id:item.id,title:item.title,organization:item.organization,opens:item.opens,closes:item.closes,closesTime:item.closesTime,source:item.source,status,reason,action,confirm,rush,...(!item.job && {time:timeLeft(item,wanted,date)?.text}),...(item.job && {job:jobFacts(item.job)})});
  }
  // Among held postings, one the user can settle by adding a birth year comes first and a restricted one last.
  const order = {recommended:0,candidate:1,hold:2};
  const settle = item => !item.job || item.status !== 'hold' ? 0 : /출생 연도/.test(item.reason) ? -1 : /제한 채용/.test(item.reason) ? 1 : 0;
  found.sort((a,b) => order[a.status] - order[b.status] || settle(a) - settle(b) || /인턴/.test(b.job?.type) - /인턴/.test(a.job?.type) || (a.closes || '9').localeCompare(b.closes || '9'));
  const fitting = found.filter(item => item.status !== 'hold');
  // Held notices are shown only when nothing better was found or the user asked for one by name.
  const items = (fitting.length && !word ? fitting : found).slice(0,4);
  return {goal:wanted.goal,total:all.length,fitting:fitting.length,held:found.length - fitting.length,closed,items,
    ...(kind === 'job' && !fitting.length && {otherDuties:Object.fromEntries(Object.entries(others).sort((a,b) => b[1] - a[1]).slice(0,4))})};
}

function chatTools(turn) {
  const openNotice = (id,job = false) => {
    const notice = catalog(state).find(item => item.id === id);
    if (!notice) throw new Error('그 공고를 찾을 수 없습니다. find_opportunities 결과의 id를 쓰세요.');
    const rule = evaluate(notice,state.profile,today());
    if (rule.status === 'closed') throw new Error('접수가 끝난 공고입니다.');
    if (Boolean(notice.job) !== job) throw new Error(job ? '채용 공고가 아닙니다. suggest_ideas와 write_draft를 쓰세요.' : '채용 공고에는 write_application을 쓰세요.');
    return notice;
  };
  const change = (path,input) => enqueue(() => {
    turn.signal.throwIfAborted();
    return mutate(path,input);
  });
  return {
    async find(requested) {
      const input = {...requested,...turn.asked};
      if (!state.profileReady) throw new Error('아직 내 정보가 없습니다. 키우고 싶은 역량, 현재 상태, 일주일에 쓸 수 있는 시간을 먼저 물어보세요.');
      const job = input.kind === 'job';
      const step = turn.step(job ? 'jobs' : 'find',input.keyword || input.goal || state.profile.goal);
      const result = findOpportunities(input);
      step('done',(job ? '채용 ' : '공고 ') + result.total + (job ? '건 확인 · 맞는 채용 ' : '건 확인 · 맞는 공고 ') + result.fitting + '건 · 보류 ' + result.held + '건 · 마감 ' + result.closed + '건');
      if (result.items.length) turn.card({type:'notices',items:result.items});
      // The prompts are for the user to copy from the card, so the chat model gets only the outline.
      return {...result,items:result.items.map(({rush,...item}) => ({...item,...(rush && {aiPlan:{minutes:rush.minutes,steps:rush.steps.map(step => step.title)}})}))};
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
    async application({noticeId,request}) {
      const notice = openNotice(noticeId,true);
      await change('/api/application',{id:noticeId,request});
      const {draft} = state.projects[noticeId];
      turn.card({type:'draft',status:'pending',notice:noticeId,draftId:draft.id,title:draft.title,text:draft.text});
      const {status,reason} = evaluate(notice,state.profile,today());
      return {title:draft.title,excerpt:draft.text.slice(0,900),saved:false,...(status === 'hold' && {holdReason:reason}),note:'화면의 저장 버튼을 눌러야 저장됩니다. 제출은 사용자가 기관 양식에 옮겨 직접 합니다.'};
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

// Every conversation is kept until the user deletes it. The open one is state.chat; the others wait in state.conversations.
const titleOf = messages => (messages[0]?.title || messages.find(message => message.role === 'user')?.text || '새 대화').replace(/\s+/g,' ').slice(0,60);
function putAway(next) {
  if (next.chat?.length) (next.conversations ??= {})[next.chatId || randomUUID()] = next.chat;
  next.chat = [];
  delete next.chatId;
}
const conversations = snapshot => [...(snapshot.chat?.length ? [[snapshot.chatId || 'current',snapshot.chat]] : []),...Object.entries(snapshot.conversations || {})]
  .map(([id,messages],index) => ({id,title:titleOf(messages),at:messages.at(-1).at,open:index === 0 && messages === snapshot.chat,fresh:Boolean(snapshot.ahead?.some(entry => entry.id === id && entry.status === 'new'))}))
  .sort((a,b) => (b.at || '').localeCompare(a.at || ''));

async function saveMessage(message,run) {
  const next = structuredClone(state);
  next.chatId ??= randomUUID();
  next.chat = [...(next.chat || []),message];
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
    asked:askedFor(text),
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
      const already = findOpportunities({}).items.filter(item => item.status === 'recommended').map(({id,title,closes,closesTime,reason,time}) => ({id,title,closes,closesTime,reason,time}));
      const situation = {
        recommendedNow:already,
        profileReady:state.profileReady,...(state.profileReady && {profile:state.profile}),
        shownNotices:(cardsOf('notices').at(-1)?.items || []).map(({id,title,closes,status,reason,job},index) => ({number:index + 1,id,title,closes,status,reason,...(job && {job:true})})),
        ...(project && {shownIdeas:{noticeId:ideas.notice,notice:ideas.title,ideas:project.ideas.map(({title,pitch},index) => ({number:index + 1,title,pitch}))}}),
        ...(current && {currentDraft:{noticeId:draft.notice,...(current.application && {application:true}),ideaNumber:project && ideas.notice === draft.notice ? project.ideas.findIndex(idea => idea.id === current.idea.id) + 1 || undefined : undefined,title:current.title,saved:current.saved,excerpt:current.text.slice(0,900)}}),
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
    if (!draft) throw new Error('이 초안은 관심 없음으로 정리했어요.');
    await mutate('/api/save-production',{id:card.notice,draftId:card.draftId,text:draft?.id === card.draftId ? draft.text : ''});
  } else if (approved && card.type === 'profile') await mutate('/api/profile',card.profile);
  const next = structuredClone(state);
  if (approved && card.type === 'folio') {
    const {folio} = card;
    next.archive ??= {};
    next.archive[folio.id] = {id:folio.id,title:(folio.name ? folio.name + ' ' : '') + '포트폴리오',kind:'folio',text:folioMarkdown(folio),demo:false,at:new Date().toISOString(),folio};
    log(next,{kind:'folio-save',title:next.archive[folio.id].title,status:'saved',archiveId:folio.id,experienceIds:folio.projects.map(project => project.id)});
  }
  if (!approved && card.type === 'draft') log(next,{kind:'production-save',notice:card.notice,status:'rejected',draftId:card.draftId,reason:'사용자가 초안을 저장하지 않기로 했습니다.'});
  next.chat.flatMap(message => message.parts || []).find(part => part.id === cardId).status = approved ? 'approved' : 'rejected';
  await persist(next);
}

const availableGoals = snapshot => [...new Set([...goals,...catalog(snapshot).flatMap(item=>item.skills)])];
const postingCards = () => Object.fromEntries(catalog(state).filter(item => item.job).map(item =>
  [item.id,{...evaluate(item,state.profile,today()),goal:state.profile.goal,profile:state.profile,automatic:true}]));
// Drafts go out with the record behind each sentence about the past, worked out from the text as it stands now.
function traced() {
  const archive = orbitLog(state);
  const records = archive.filter(item => item.kind === 'portfolio' && !item.demo);
  const withTrace = item => ({...item,trace:traceExperience(item.text,records)});
  return {archive:archive.map(item => item.kind === 'production' ? {...withTrace(item),planned:Math.round(plannedHours(item.text) * 60)} : item),
    projects:Object.fromEntries(Object.entries(state.projects || {}).map(([id,project]) => [id,project.draft ? {...project,draft:withTrace(project.draft)} : project]))};
}
const view = () => ({prepareAhead:state.prepareAhead !== false,ahead:(state.ahead || []).filter(entry => entry.status === 'new'),profile:state.profile,profileReady:state.profileReady,cards:Object.fromEntries(Object.entries(state.cards).filter(([id,card]) => !state.inboxNotices?.[id]?.officialSource || card.officialPolicy === officialPolicyVersion).map(([id,card]) => {
  const item = catalog(state).find(notice => notice.id === id);
  return [id,item ? currentCard(item,card) : card];
}).concat(Object.entries(postingCards()))),runs:state.runs,drafts:state.drafts,...traced(),pace:paceOf(state.timings),timings:state.timings || {},feedback:state.feedback || {},stats:recommendationStats(state,new Set(orbitLog(state).filter(item => item.kind === 'production' && !item.demo).map(item => item.notice)),Object.entries(postingCards()).filter(([,card]) => card.status === 'recommended').map(([id]) => id)),activities:Object.values(state.activities || {}),notices:catalog(state),goals:availableGoals(state),inboxDirectory:shared ? '' : inboxDirectory,officialEnabled,officialSources:Object.values(officialState),activeWork,chat:state.chat || [],conversations:conversations(state),answering,shared,nextOfficialAt:state.profileReady ? nextOfficialAt : null,live,date:today()});
const json = (response,status,value) => {
  response.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  response.end(JSON.stringify(value));
};
createServer(async (request,response) => {
  try {
    if (request.url === '/healthz') return response.writeHead(200,{'Content-Type':'text/plain'}).end('ok');
    if (password && !allowed(request)) {
      response.writeHead(401,{'WWW-Authenticate':'Basic realm="One More Orbit", charset="UTF-8"','Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'});
      return response.end('비밀번호가 필요합니다.');
    }
    const path = new URL(request.url,origin).pathname;
    if (request.method === 'GET' && assets[path]) {
      const [name,type] = assets[path];
      const content = await readFile(new URL('./public/' + name, import.meta.url));
      response.writeHead(200,{'Content-Type':type + '; charset=utf-8','X-Content-Type-Options':'nosniff'});
      return response.end(content);
    }
    const font = request.method === 'GET' && path.match(/^\/fonts\/(pretendard\.css|PretendardVariable\.subset\.\d{1,2}\.woff2)$/)?.[1];
    if (font) {
      const content = await readFile(new URL(font,fontFolder));
      response.writeHead(200,{'Content-Type':font.endsWith('.css') ? 'text/css; charset=utf-8' : 'font/woff2','Cache-Control':'max-age=86400','X-Content-Type-Options':'nosniff'});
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
      response.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self'; frame-ancestors 'self'",
        ...(query.has('download') && {'Content-Disposition':'attachment; filename="portfolio.html"'})});
      const style = query.get('style') || undefined;
      return response.end(folioPage(folio,style,query.has('download') ? await fontsFor(folioPage(folio,style,'')) : undefined));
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
      if (overLimit()) return json(response,429,{error:'오늘 체험할 수 있는 횟수를 다 썼어요. 내일 다시 이용해 주세요.'});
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
        await enqueue(() => { const next = structuredClone(state); putAway(next); return persist(next); });
        return json(response,200,view());
      }
      if (path === '/api/chat-open' || path === '/api/chat-delete') {
        if (answering) return json(response,409,{error:'답변이 끝난 뒤 다시 눌러 주세요.'});
        await enqueue(() => {
          const next = structuredClone(state);
          const open = next.chat?.length && input.id === (next.chatId || 'current');
          if (!open && !Object.hasOwn(next.conversations || {},input.id)) throw new Error('대화를 찾을 수 없습니다.');
          if (path === '/api/chat-delete') {
            if (open) { next.chat = []; delete next.chatId; }
            else delete next.conversations[input.id];
          } else if (!open) {
            const messages = next.conversations[input.id];
            putAway(next);
            delete next.conversations[input.id];
            Object.assign(next,{chat:messages,chatId:input.id});
          }
          for (const entry of next.ahead || []) if (entry.id === input.id && entry.status === 'new') entry.status = 'seen';
          return persist(next);
        });
        return json(response,200,view());
      }
      if (path === '/api/ahead-dismiss') {
        await enqueue(() => dismissAhead(input.id));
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
}).listen(Number(process.env.PORT || 8808),host,()=> console.log(origin + ' | ' + (live ? 'Deep Agents' : '로컬 데모')));
