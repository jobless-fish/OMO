const $ = selector => document.querySelector(selector);
const status = $('#status');
const profile = $('#profile');
const activity = $('#activity');
const labels = {recommended:'추천',hold:'보류',closed:'종료',silent:'알림 생략',prepared:'먼저 준비',changed:'공고 변경',approved:'승인',rejected:'거절',pending:'승인 대기',created:'작성',saved:'저장'};
let state;
const sharedNote = ' 여러 사람이 함께 쓰는 체험 앱이라 다른 분도 내용을 볼 수 있어요. 이름이나 연락처는 적지 마세요.';
let busy = false;
let chatting = null;
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
const option = (value,label = value) => '<option value="' + escape(value) + '">' + escape(label) + '</option>';
function show(tab) {
  $('#intro').dataset.view = tab;
  const page = {outo:'studio',welcome:'setup',profile:'setup'}[tab] || tab;
  for (const name of ['setup','home','notices','studio','portfolio','runs']) $('#' + name).hidden = name !== page;
  if (page === 'runs' && state) drawRuns();
  drawRoom();
  for (const button of document.querySelectorAll('[data-tab]')) {
    button.setAttribute('aria-current',button.dataset.tab === (tab === 'welcome' ? 'profile' : tab) ? 'page' : 'false');
  }
  $('#title').textContent = {welcome:'반가워요, ORBIT이에요',profile:'내 정보',home:'One More Orbit',notices:'OppO · 기회 탐색',studio:'ObsiO · 아이디어 추천',outo:'OutO · 제작 도우미',portfolio:'자료실',runs:'에이전트 실행 기록'}[tab];
  $('#subtitle').textContent = {welcome:'몇 가지만 알려주시면 나에게 맞는 공고와 아이디어를 준비할게요. 언제든 고칠 수 있어요.',profile:'바꾼 내용은 다음 추천과 아이디어부터 반영돼요.',home:'OMO가 내 목표에 맞는 공고를 찾고, 아이디어를 제출용 초안으로 발전시키는 데 도움을 줘요.',notices:'공고를 분야와 접수 상태별로 찾아보세요.',studio:'공고를 고르고 아이디어를 받아보세요. 마음에 드는 제안은 오토에게 넘길 수 있어요.',outo:'선택한 아이디어의 초안을 수정하고 Orbit Log에 저장합니다.',portfolio:'저장한 초안과 활동 기록, 포트폴리오가 모이는 곳이에요.',runs:'공고 원문, 판단 이유, 도구 호출과 승인 결과를 확인합니다.'}[tab] + (tab === 'welcome' && state?.shared ? sharedNote : '');
}
const needsProfile = () => state.profileReady === false;
// 공고 찾기, 아이디어 내기, 초안 만들기 화면에서 담당 O가 지금 상황을 한마디로 알려 줍니다.
const roomLines = {
  notices:() => {
    if ($('#intro').dataset.orbit === 'oppo') return '공고를 확인하고 있어요. 잠시만요.';
    const count = parseInt($('#recommendation-count').textContent,10) || 0;
    if (count) return '맞는 ' + (jobsShown ? '채용 공고' : '공고') + '를 ' + count + '건 골라 뒀어요.';
    return '아직 딱 맞는 ' + (jobsShown ? '채용 공고' : '공고') + '는 없어요.' + (state.nextOfficialAt ? ' ' + clock(state.nextOfficialAt) + '에 다시 볼게요.' : '');
  },
  studio:() => {
    if ($('#intro').dataset.orbit === 'obsio') return '공고와 경험을 엮고 있어요. 잠시만요.';
    const count = state.projects[studioChoice.value]?.ideas?.length;
    return count ? '아이디어를 ' + Math.min(count,2) + '개 꺼내 뒀어요. 마음에 드는 걸 골라 주세요.' : '공고를 고르면 아이디어를 2개 낼게요.';
  },
  outo:() => {
    if ($('#intro').dataset.orbit === 'outo') return '초안을 쓰고 있어요. 잠시만요.';
    const project = state.projects[studioChoice.value];
    if (project?.draft) return project.draft.saved ? '저장해 둔 초안이에요. 언제든 고칠 수 있어요.' : '초안을 써 뒀어요. 읽어 보고 저장해 주세요.';
    return project?.ideas?.length ? '아이디어를 하나 골라 주시면 초안을 쓸게요.' : '옵시오가 아이디어를 내면 제가 초안을 쓸게요.';
  },
};
function drawRoom() {
  const line = state && roomLines[$('#intro').dataset.view]?.();
  const bubble = $('#room-line');
  bubble.hidden = !line;
  if (line && bubble.textContent !== line) bubble.textContent = line;
}
function openProfile() {
  const first = needsProfile();
  status.textContent = '';
  profile.reset();
  if (!first) for (const [key,value] of Object.entries(state.profile)) profile.elements[key].value = value;
  profile.elements.prepareAhead.checked = state.prepareAhead;
  profile.elements.birthYear.max = state.date.slice(0,4);
  profile.hidden = false;
  $('#setup-next').hidden = true;
  $('#profile-save').textContent = first ? '저장하고 시작하기' : '추천 조건 저장';
  $('#profile-cancel').textContent = first ? '나중에 입력할게요' : '취소';
  $('#privacy-note').textContent = '입력한 정보는 이 컴퓨터에 저장돼요.' + (state.live ? ' 추천, 아이디어, 대화에 답할 때 AI 모델(OpenAI)에도 전달돼요.' : '');
  show(first ? 'welcome' : 'profile');
  window.scrollTo(0,0);
  (profile.querySelector('[name=goal]:checked') || profile.querySelector('[name=goal]'))?.focus({preventScroll:true});
}
const fitsGoal = item => item.skills.includes(state.profile.goal) || currentDecision(item)?.status === 'recommended';
function drawNextSteps() {
  const count = state.notices.filter(item => !item.job && visibleInCatalog(item) && fitsGoal(item) && ['open','upcoming'].includes(intakeStatus(item))).length;
  $('#setup-next-note').textContent = state.profile.goal + ' 역량을 일주일에 ' + state.profile.hours + '시간씩 키우는 데 맞출게요.' +
    (state.officialEnabled ? ' 오포는 지금 공식 사이트에서 공고를 찾기 시작했어요.' : '');
  $('#next-notices').textContent = count ? state.profile.goal + ' 목표와 연결된 공고가 ' + count + '건 있어요.' : '목표와 맞는 공고를 찾으면 홈에 알려 드려요.';
}
function deadlinePassed(item) {
  return item.closesTime && Date.now() >= Date.parse(item.closes + 'T' + item.closesTime + ':00+09:00');
}
function intakeStatus(item) {
  if (item.status === 'closed' || (item.closes && state.date > item.closes) || deadlinePassed(item)) return 'closed';
  if (item.scheduleConflict || !item.opens || !item.closes) return 'unverified';
  return state.date < item.opens ? 'upcoming' : 'open';
}
function currentDecision(item) {
  const saved = state.cards[item.id];
  if (!saved || saved.goal !== state.profile.goal) return undefined;
  if (saved.profile && [...new Set([...Object.keys(saved.profile),...Object.keys(state.profile)])].some(key => saved.profile[key] !== state.profile[key])) return undefined;
  const expired = item.status === 'closed' || (item.closes && item.closes < state.date) || deadlinePassed(item);
  return expired && !saved.historical && saved.status !== 'closed' ? undefined : saved;
}
function visibleInCatalog(item) {
  const saved = state.cards[item.id];
  if (item.job) return ['recommended','hold'].includes(saved?.status);
  return (!item.officialSource && !saved?.automatic) || currentDecision(item)?.status === 'recommended';
}
function daysRemaining(item) {
  if (!item.closes || item.scheduleConflict || item.closes < state.date) return '';
  const days = Math.round((Date.parse(item.closes) - Date.parse(state.date)) / 86400000);
  return days ? 'D-' + days : '오늘 마감';
}

const timeMarkup = decision => decision?.time ? '<p class="secondary">' + escape(decision.time) + '</p>' : '';
const spent = minutes => [Math.floor(minutes / 60) && Math.floor(minutes / 60) + '시간',minutes % 60 && minutes % 60 + '분'].filter(Boolean).join(' ');
// Lists are drawn afresh after each collection; what the user has unfolded stays unfolded.
function redraw(list,markup) {
  const open = new Set([...list.querySelectorAll('[data-fold]')].filter(item => item.open).map(item => item.dataset.fold));
  list.innerHTML = markup;
  for (const item of list.querySelectorAll('[data-fold]')) item.open = open.has(item.dataset.fold);
}
const rushMarkup = (decision,id) => !decision?.rush ? '' : '<details class="rush" data-fold="rush-' + escape(id) + '"><summary><strong>AI로 하면 가능</strong> · ' + decision.rush.steps.length + '단계 · 약 ' + escape(spent(decision.rush.minutes)) + '</summary><p>' + escape(decision.rush.reason) + '</p>' +
  '<p class="secondary">' + escape(decision.rush.aiRule === 'allowed' ? '공고에서 확인한 AI 규정 · “' + decision.rush.aiRuleQuote + '”' : '수집한 공고 글에서는 AI 사용 규정을 찾지 못했어요. 제출 전에 원문을 확인해 주세요.') + '</p>' + (decision.rush.mine ? '<p class="secondary">프롬프트에 내 ' + escape(decision.rush.mine) + '이 들어 있어요. 다른 AI에 붙여 넣기 전에 확인해 주세요.</p>' : '') + '<ol>' +
  decision.rush.steps.map(step => '<li><strong>' + escape(step.title) + '</strong> <span class="secondary">' + escape(spent(step.minutes)) + '</span><pre>' + escape(step.prompt) + '</pre><button type="button" data-copy-prompt>프롬프트 복사</button><p class="secondary">확인할 점 · ' + escape(step.check) + '</p></li>').join('') + '</ol>' + timeForm(id,decision.rush.minutes) + '</details>';
// Every sentence about the past in a draft, with the approved record it came from.
const traceMarkup = trace => !trace?.length ? '' : '<details class="trace" data-fold="trace"' + (trace.some(item => !item.record) ? ' open' : '') + '><summary>경험 문장 ' + trace.length + '개의 근거' + (trace.some(item => !item.record) ? ' · 확인 필요 ' + trace.filter(item => !item.record).length + '개' : '') + '</summary><ul>' +
  trace.map(({text,record,part}) => '<li' + (record ? '' : ' class="unknown"') + '><span>' + escape(text) + '</span>' + (record ? '<button type="button" class="text-button" data-open-item="' + escape(record.id) + '">' + escape(record.title + ' · ' + part) + '</button>' : '<small>승인한 활동 기록에 없는 문장이에요. 사실인지 확인해 주세요.</small>') + '</li>').join('') + '</ul></details>';
const timeForm = (id,planned) => {
  const done = state.timings?.[id];
  return !planned ? '' : '<form class="time-form" data-time="' + escape(id) + '"><label>실제로 걸린 시간<input name="hours" type="number" min="0" max="100" inputmode="numeric" value="' + (done ? Math.floor(done.minutes / 60) : '') + '" aria-label="시간"> 시간 <input name="minutes" type="number" min="0" max="59" inputmode="numeric" value="' + (done ? done.minutes % 60 : '') + '" aria-label="분"> 분</label><button type="submit">기록</button><small>계획 ' + escape(spent(planned)) +
    (done ? ' · 실제 ' + escape(spent(done.minutes)) : '') + (state.pace?.factor > 1 ? ' · 최근 ' + state.pace.count + '번은 계획의 ' + state.pace.ratio + '배가 걸려 다음 계획을 그만큼 줄여요.' : ' · 기록하면 다음 계획의 분량을 맞춰요.') + '</small></form>';
};
const applyButton = item => '<button type="button" data-apply="' + escape(item.id) + '">지원서 초안 쓰기</button>';
const noThanks = id => '<button type="button" class="text-button" data-no-thanks="' + escape(id) + '">관심 없음</button>';
const readFromMarkup = item => item.readFrom ? '<p class="secondary">지원 자격을 읽은 곳 · <a href="' + escape(item.readFrom.url) + '" target="_blank" rel="noopener">' + escape(item.readFrom.name + (item.readFrom.page ? ' ' + item.readFrom.page + '쪽' : '')) + '</a></p>' : '';
const confirmMarkup = decision => decision.confirm?.length ? '<p class="secondary">지원 전 직접 확인 · ' + escape(decision.confirm.join(', ')) + '</p>' : '';
function scheduleMarkup(item) {
  const apply = item.opens && item.closes ? item.opens + ' ~ ' + item.closes + (item.closesTime ? ' ' + item.closesTime + ' KST' : '') : '미확인';
  return '<dl class="notice-dates"><div><dt>접수 기간</dt><dd>' + escape(apply) +
    '</dd></div>' + (item.job ? [['고용형태',item.job.type],['근무지',item.job.region],['학력',item.job.education.join(', ')]].map(([name,value]) => '<div><dt>' + name + '</dt><dd>' + escape(value || '미확인') + '</dd></div>').join('') + '</dl>'
    : '<div><dt>활동 일정</dt><dd>' + escape(item.activitySchedule || '미확인') + '</dd></div></dl>');
}
const clock = value => new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value));
const fullTime = value => new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value));

function drawDock() {
  for (const [name,step] of ['oppo','obsio','outo'].map(name => [name,$('.orbit-step.' + name)])) {
    const active = $('#intro').dataset.orbit === name || Boolean($('#chat-log .work-stage[data-worker="' + name + '"]'));
    step.classList.toggle('is-active',active);
    const label = active ? '작업 중' : '대기 중';
    if (step.querySelector('em').textContent !== label) step.querySelector('em').textContent = label;
  }
}
function drawAgent() {
  const work = state.activeWork;
  const watching = state.officialSources.filter(source => source.status === 'collecting');
  const orbit = work ? ({ideas:'obsio',rush:'outo',production:'outo',application:'outo',portfolio:'outo'}[work.kind] || 'oppo') : watching.length ? 'oppo' : 'idle';
  const intro = $('#intro');
  if (intro.dataset.orbit !== orbit) intro.dataset.orbit = orbit;
  drawDock();
  drawRoom();
  const next = state.nextOfficialAt ? '다음 확인 ' + clock(state.nextOfficialAt) + ' KST' : '';
  const headline = work ? (({portfolio:'포트폴리오 작성 중',ideas:'옵시오가 경험 연결 중',rush:'오토가 AI 작업 순서 짜는 중',production:'오토가 초안 제작 중',application:'오토가 지원서 작성 중'}[work.kind] || 'Deep Agents 판단 중'))
    : chatting ? 'ORBIT이 요청을 처리하는 중' : watching.length ? '오포가 공고 확인 중' : needsProfile() ? '내 정보를 기다리는 중' : state.officialEnabled ? '오포 자동 감시 중' : '로컬 데모';
  const detail = work?.title || (watching.length ? watching.map(source=>source.name).join(' · ') : next);
  $('#setup-reminder').hidden = !needsProfile();
  $('#hero-context').innerHTML = needsProfile() ? '' : '<span>목표 <strong>' + escape(state.profile.goal) + '</strong></span><span>주당 ' + escape(state.profile.hours) + '시간</span>';
  const livePanel = $('#agent-live');
  const rendered = '<p><span class="status-dot" aria-hidden="true"></span>' + escape(headline) + '</p>' + (detail ? '<small>' + escape(detail) + '</small>' : '');
  if (livePanel.innerHTML !== rendered) livePanel.innerHTML = rendered;
  const automatic = state.runs.filter(run => run.trigger === 'official' || run.trigger === 'inbox');
  const lastDate = automatic.at(-1)?.context?.date || automatic.at(-1)?.at?.slice(0,10);
  const latest = automatic.filter(run => (run.context?.date || run.at?.slice(0,10)) === lastDate);
  const muted = latest.filter(run => ['hold','silent','closed'].includes(run.status)).length;
  const lastModel = [...state.runs].reverse().find(run => run.mode === 'deepagents');
  const summaries = [];
  const archive = state.archive || [];
  const lastOutput = archive.find(item=>item.kind === 'production');
  if (latest.length) summaries.push(['공고를 자동으로 확인했어요',latest.length + '건 검토 · ' + muted + '건은 알림 없이 기록',fullTime(latest.at(-1).at),'수집']);
  if (lastModel) {
    const subject = state.notices.find(item => item.id === lastModel.notice)?.title || lastModel.title || '공고';
    const action = ({portfolio:'활동 기록으로 초안을 작성했어요',ideas:'공고에 맞는 아이디어를 준비했어요',production:'선택한 아이디어의 제작 초안을 작성했어요',application:'활동 기록으로 지원서 초안을 작성했어요'}[lastModel.kind] || '공고와 프로필을 읽었어요');
    const previous = lastModel.context?.profile && JSON.stringify(lastModel.context.profile) !== JSON.stringify(state.profile);
    summaries.push([action, subject + ' · ' + (previous ? '이전 프로필 · ' : '') + (lastModel.calls || []).join(', '),fullTime(lastModel.at),'Deep Agents',lastModel]);
  }
  if (lastOutput) summaries.push(['오토가 Orbit Log에 기록했어요',lastOutput.title,lastOutput.at ? fullTime(lastOutput.at) : '','승인']);
  const approval = [...state.runs].reverse().find(run=>run.status === 'approved');
  if (approval) summaries.push(['승인된 포트폴리오가 있어요',(state.notices.find(item=>item.id === approval.notice)?.title || approval.title || '활동') + (approval.demo ? ' · 데모 기록' : ''),fullTime(approval.at),'승인']);
  const activityMarkup = summaries.map(([title,description,time,kind,run]) => {
    const evidence = run ? '<details class="trace-summary"><summary>판단 근거 보기</summary><p><strong>' + escape(labels[run.status]) + '</strong> · ' + escape(run.reason || '공식 공고와 작업 맥락을 조회했습니다.') + '</p>' +
      (run.evidenceQuote ? '<blockquote>' + escape(run.evidenceQuote) + '</blockquote>' : '') +
      (run.source ? '<a href="' + escape(run.source) + '" target="_blank" rel="noopener">공식 공고</a>' : '') + '</details>' : '';
    return '<div class="activity-row"><div class="activity-mark" aria-hidden="true">' + (kind === 'Deep Agents' ? '✦' : kind === '승인' ? '✓' : '↗') + '</div><div><strong>' + escape(title) + '</strong><p>' + escape(description) + '</p>' + evidence + '</div><time>' + escape(time) + '</time></div>';
  }).join('') || '<p class="secondary">첫 자동 검토가 끝나면 이곳에 기록이 표시됩니다.</p>';
  const historyPanel = $('#agent-activity');
  if (historyPanel.dataset.rendered !== activityMarkup) {
    historyPanel.innerHTML = activityMarkup;
    historyPanel.dataset.rendered = activityMarkup;
  }
}

// ---- Conversation with ORBIT ----
const chatLog = $('#chat-log');
const chatInput = $('#chat-input');
const starters = ['나한테 맞는 공고 찾아줘','나한테 맞는 인턴·채용 찾아줘','지금 지원할 만한 공고로 초안까지 잡아줘','내 활동으로 포트폴리오 만들어줘','내가 한 활동을 기록하고 싶어'];
const firstTalk = ['개발 역량을 키우고 싶어. 교육생이고 일주일에 4시간 쓸 수 있어','OMO는 뭘 해줘?'];
const personas = {find:['oppo','오포'],jobs:['oppo','오포'],review:['oppo','오포'],rush:['outo','오토'],ideas:['obsio','옵시오'],production:['outo','오토'],application:['outo','오토'],portfolio:['outo','오토']};
const stepText = {
  find:title => '‘' + title + '’에 맞는 공고 찾기', jobs:title => '‘' + title + '’에 맞는 채용 찾기', review:title => '「' + title + '」 자격과 활동 내용 확인',
  rush:title => '「' + title + '」 남은 시간 안에 끝낼 작업 순서 짜기', ideas:title => '「' + title + '」와 내 경험 연결', production:title => '「' + title + '」 초안 쓰기', application:title => '「' + title + '」 지원서 초안 쓰기', portfolio:title => '「' + title + '」 활동 기록 정리',
};
const say = (text,label) => '<button type="button" data-say="' + escape(text) + '">' + escape(label) + '</button>';
const prose = text => escape(text.trim()).replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>');
function approval(part,question,yes,done) {
  if (part.status === 'approved') return '<p class="chat-outcome">' + done + '</p>';
  if (part.status === 'rejected') return '<p class="chat-outcome">반영하지 않았어요.</p>';
  return '<p class="secondary">' + question + '</p><div class="actions"><button type="button" class="primary" data-card="' + part.id + '" data-choice="approve">' + yes +
    '</button><button type="button" data-card="' + part.id + '" data-choice="reject">하지 않기</button></div>';
}
const folioLooks = {statement:'한 문장형',list:'목록형',case:'사례형'};
const folioTools = folio => '<div class="folio-tools"><div class="library-filter" role="group" aria-label="포트폴리오 모양">' + Object.entries(folioLooks).map(([look,label]) =>
    '<button type="button" data-look="' + look + '" data-folio="' + escape(folio.id) + '" aria-pressed="' + (folio.style === look) + '">' + label + '</button>').join('') + '</div>' +
  '<div class="actions"><button type="button" class="primary" data-print>PDF로 저장</button><a href="/folio/' + escape(folio.id) + '?download=1">HTML 내려받기</a></div></div>';
const folioFrame = folio => '<iframe class="folio-frame" title="포트폴리오 미리보기" sandbox="allow-same-origin allow-modals" src="/folio/' + escape(folio.id) + '?style=' + folio.style + '"></iframe>';
const findFolio = id => (state.archive || []).find(item => item.id === id)?.folio || (state.chat || []).flatMap(message => message.parts || []).find(part => part.folio?.id === id)?.folio;
function openFolio(id) {
  const folio = findFolio(id);
  if (!folio) return;
  const view = $('#folio-view');
  $('#folio-body').innerHTML = folioTools(folio) + folioFrame(folio);
  if (!view.open) view.showModal();
}
const cardMarkup = {
  folio:part => {
    const {folio} = part;
    const newest = (state.chat || []).flatMap(message => message.parts || []).concat(chatting?.messages[1].parts || []).filter(item => item?.type === 'folio').at(-1);
    const stale = part.status === 'pending' && newest && newest.id !== part.id;
    return '<article class="chat-card wide"><p class="tag">' + (stale ? '이전 포트폴리오' : '포트폴리오 · ' + folioLooks[folio.style]) + '</p>' +
      (stale ? '' : '<div class="folio-paper ' + folio.style + '">' + (folio.name || folio.contact ? '<p class="folio-who"><strong>' + escape(folio.name) + '</strong><span>' + escape(folio.contact) + '</span></p>' : '') + '<h3>' + escape(folio.headline) + '</h3><p>' + escape(folio.intro) + '</p><ul>' +
        folio.projects.map(project => '<li><strong>' + escape(project.title) + '</strong><span>' + escape(project.summary) + '</span></li>').join('') +
        folio.plans.map(plan => '<li><strong>' + escape(plan.title) + '</strong><span>준비 중인 기획</span></li>').join('') + '</ul></div>') +
      (stale ? '<p class="chat-outcome">아래에 새로 만든 포트폴리오가 있어요.</p>' : approval(part,'이 포트폴리오를 자료실에 저장할까요?','저장하기','자료실에 저장했어요. <button type="button" class="text-button" data-open-item="' + escape(folio.id) + '">자료실에서 보기</button>')) +
      (stale ? '' : '<button type="button" class="text-button" data-view-folio="' + escape(folio.id) + '">전체 보기 · 모양 바꾸기</button>') + '</article>';
  },
  notices:part => part.items.map((item,index) => {
    const tone = {recommended:'추천',candidate:'검토 전 후보',hold:'보류'}[item.status];
    const close = item.closes ? item.closes + (item.closesTime ? ' ' + item.closesTime : '') + ' 마감' + (daysRemaining(item) ? ' · ' + daysRemaining(item) : '') : '마감일 미확인';
    return '<article class="chat-card"><p class="tag">' + (index + 1) + ' · ' + tone + ' · ' + escape(close) + '</p><h3>' + escape(item.title) + '</h3>' + (item.job ? '<p class="secondary">' + escape([item.organization,item.job.type,item.job.region].filter(Boolean).join(' · ')) + '</p>' : '') + '<p>' + escape(item.reason) + '</p>' + timeMarkup(item) +
      confirmMarkup(item) + rushMarkup(item,item.id) + '<div class="actions">' + (item.job && /출생 연도/.test(item.reason) ? '<button type="button" data-edit-profile>출생 연도 넣기</button>' : '') + (item.job ? (item.status === 'recommended' ? say('「' + item.title + '」 지원서 초안 써줘','지원서 초안 쓰기') : '') : item.status === 'hold' ? '' : say('「' + item.title + '」로 아이디어 내줘','아이디어 내기')) +
      '<a href="' + escape(item.source) + '" target="_blank" rel="noopener">공식 공고</a></div></article>';
  }).join(''),
  ideas:part => part.ideas.map((idea,index) => {
    const current = state.projects[part.notice]?.ideas?.some(item => item.id === idea.id);
    return '<article class="chat-card"><p class="tag">' + (index + 1) + '번째 아이디어</p><h3>' + escape(idea.title) + '</h3><p>' + escape(idea.pitch) + '</p>' +
      (idea.experience ? '<p class="secondary">활용한 경험 · ' + escape(idea.experience.title) + '</p>' : '') +
      (current ? '<div class="actions">' + say('「' + idea.title + '」 아이디어로 초안 써줘','이걸로 초안 쓰기') + '</div>' : '') + '</article>';
  }).join(''),
  draft:part => {
    const draft = state.projects[part.notice]?.draft;
    const stale = part.status === 'pending' && draft && draft.id !== part.draftId;
    return '<article class="chat-card wide"><p class="tag">' + (stale ? '이전 초안' : '초안') + '</p><h3>' + escape(part.title) + '</h3><details data-fold="' + part.id + (stale ? '-old"' : '" open') + '><summary>내용 보기</summary><pre>' + escape(part.text) + '</pre></details>' + (draft?.id === part.draftId ? traceMarkup(draft.trace) : '') +
      (stale ? '<p class="chat-outcome">아래에 새로 쓴 초안이 있어요.</p>' : approval(part,'이 초안을 자료실에 저장할까요?','저장하기','자료실에 저장했어요. <button type="button" class="text-button" data-open-item="' + escape(part.draftId) + '">자료실에서 보기</button>')) +
      (stale ? '' : '<button type="button" class="text-button" data-edit-draft="' + escape(part.notice) + '">직접 고치기</button>') + '</article>';
  },
  activity:part => '<article class="chat-card wide"><p class="tag">활동 기록</p><h3>' + escape(part.title) + '</h3><pre>' + escape(part.text) + '</pre>' +
    approval(part,'사실과 맞는지 확인해 주세요. 승인하면 다음 아이디어부터 이 경험을 써요.','승인하고 기록하기','자료실에 기록했어요.') + '</article>',
  profile:part => '<article class="chat-card wide"><p class="tag">내 정보 변경</p><dl class="chat-profile"><div><dt>키울 역량</dt><dd>' + escape(part.profile.goal) + '</dd></div><div><dt>현재 상태</dt><dd>' + escape(part.profile.role) +
    '</dd></div><div><dt>주당 시간</dt><dd>' + escape(part.profile.hours) + '시간</dd></div></dl>' + approval(part,'이렇게 저장할까요?','저장하기','내 정보에 반영했어요.') +
    (part.status === 'approved' ? '<div class="actions">' + say('나한테 맞는 공고 찾아줘','맞는 공고 찾기') + '</div>' : '') + '</article>',
};
// While a step runs, its character comes over and works at a desk showing the real material.
// Looking through the notices takes no time at all, so the character stays a moment longer than the work.
const STAY = 2200;
let lingering = false;
const arrived = new Map();
const deskLine = text => '<li>' + escape(text) + '</li>';
function deskMarkup(part) {
  if (['find','jobs'].includes(part.kind)) {
    const titles = state.notices.filter(item => intakeStatus(item) === 'open' && Boolean(item.job) === (part.kind === 'jobs')).slice(-9).map(item => item.title);
    return '<ul class="desk-list">' + [...titles,...titles].map(deskLine).join('') + '</ul><i class="desk-scan"></i>';
  }
  if (part.kind === 'review') {
    const item = state.notices.find(notice => notice.title === part.title);
    return '<p class="desk-paper">' + escape((item?.officialTask || item?.evidence || part.title).slice(0,260)) + '</p><i class="desk-scan"></i>';
  }
  if (part.kind === 'ideas') {
    const past = (state.archive || []).filter(item => item.kind === 'portfolio' && !item.demo).slice(0,2).map(item => item.title);
    return '<div class="desk-link"><ul>' + (past.length ? past : ['목표 · ' + state.profile.goal]).map(deskLine).join('') + '</ul><span><b></b><b></b><b></b></span><ul>' + deskLine(part.title) + '</ul></div>';
  }
  const parts = part.kind === 'application' ? ['지원 동기','연결되는 경험','하고 싶은 일'] : part.kind === 'portfolio' ? ['맡은 역할','내가 한 일','확인한 결과'] : ['풀 문제','방법','할 일'];
  return '<ol class="desk-draft">' + parts.map(name => '<li><strong>' + name + '</strong><i></i><i></i></li>').join('') + '</ol>';
}
function stageMarkup(part) {
  const [tone,name] = personas[part.kind];
  const done = part.status === 'done';
  return '<div class="work-stage ' + tone + (done ? ' done' : '') + '" data-worker="' + tone + '"><div class="work-desk"><p><span class="persona">' + name + '</span>' +
    escape(stepText[part.kind](part.title)) + '</p><div class="desk-screen" aria-hidden="true">' + deskMarkup(part) + '</div><small>' + escape(part.detail || (done ? '끝났어요' : ['find','jobs'].includes(part.kind) ? '찾는 중' : '작업 중 · 보통 10~30초 걸려요')) + '</small></div></div>';
}
function partMarkup(part) {
  if (part.type === 'step' && (arrived.get(part.id) === Infinity || arrived.get(part.id) > Date.now()) && ['running','done'].includes(part.status)) return stageMarkup(part);
  if (part.type === 'text') return part.text.trim() ? '<p class="chat-text">' + prose(part.text) + '</p>' : '';
  if (part.type === 'step') {
    const [tone,name] = personas[part.kind];
    return '<div class="chat-step ' + tone + ' ' + part.status + '"><span class="step-mark" aria-hidden="true">' + ({done:'✓',error:'!',stopped:'–'}[part.status] || '') + '</span><div><span class="persona">' + name + '</span>' + escape(stepText[part.kind](part.title)) +
      ({error:' · 실패',stopped:' · 멈춤'}[part.status] || '') + (part.detail ? '<small>' + escape(part.detail) + '</small>' : '') + '</div></div>';
  }
  return '<div class="chat-cards">' + cardMarkup[part.type](part) + '</div>';
}
const messageMarkup = message => message.role === 'user' ? '<div class="chat-message user"><p>' + escape(message.text) + '</p></div>'
  : '<div class="chat-message orbit"><span class="chat-name">ORBIT</span>' + message.parts.map(partMarkup).join('') + (message.live && !message.parts.some(part => part.status === 'running') && message.parts.at(-1)?.type !== 'text' ? '<p class="chat-thinking">생각하는 중</p>' : '') + '</div>';
// Changes only what differs, so that desks, their animations and the characters standing at them are left alone.
function patch(old,fresh) {
  const next = [...fresh.childNodes];
  next.forEach((node,index) => {
    const now = old.childNodes[index];
    if (!now) old.append(node);
    else if (now.isEqualNode(node)) return;
    else if (now.nodeType === Node.TEXT_NODE && node.nodeType === Node.TEXT_NODE) now.data = node.data;
    else if (now.nodeName !== node.nodeName || now.nodeType !== Node.ELEMENT_NODE || now.classList[0] !== node.classList[0]) now.replaceWith(node);
    else {
      for (const {name} of [...now.attributes]) if (!node.hasAttribute(name)) now.removeAttribute(name);
      for (const {name,value} of node.attributes) if (now.getAttribute(name) !== value) now.setAttribute(name,value);
      patch(now,node);
    }
  });
  while (old.childNodes.length > next.length) old.lastChild.remove();
}
function drawChat() {
  const messages = [...(state.chat || []),...(chatting?.messages || []).filter(message => !(state.chat || []).some(item => item.id === message.id))];
  const markup = messages.map(messageMarkup).join('') || '<div class="chat-message orbit"><span class="chat-name">ORBIT</span><p class="chat-text">' +
    (needsProfile() ? '반가워요, ORBIT이에요. 어떤 역량을 키우고 싶은지, 지금 어떤 상태인지, 일주일에 몇 시간 쓸 수 있는지 알려 주시면 맞는 공고부터 찾아볼게요.'
      : '안녕하세요, ORBIT이에요. 하고 싶은 일을 말해 주시면 오포, 옵시오, 오토와 함께 끝까지 해볼게요.') + '</p></div>';
  if (chatLog.dataset.rendered !== markup) {
    const atEnd = chatLog.scrollHeight - chatLog.scrollTop - chatLog.clientHeight < 90;
    // Keep drafts the user folded or unfolded as they left them.
    const folds = new Map([...chatLog.querySelectorAll('[data-fold]')].map(item => [item.dataset.fold,item.open]));
    const fresh = document.createElement('template');
    fresh.innerHTML = markup;
    patch(chatLog,fresh.content);
    chatLog.dataset.rendered = markup;
    for (const item of chatLog.querySelectorAll('[data-fold]')) item.open = folds.get(item.dataset.fold) ?? item.open;
    if (atEnd || lingering) {
      // Results appear under a desk that is still occupied: keep the desk in view until its owner leaves.
      const desks = [...chatLog.querySelectorAll('.work-stage')];
      const desk = desks.at(-1)?.classList.contains('done') ? desks.at(-1) : undefined;
      lingering = Boolean(desk);
      chatLog.scrollTop = desk ? desk.offsetTop - chatLog.offsetTop - 46 : chatLog.scrollHeight;
    }
    drawDock();
  }
  const working = Boolean(chatting) || state.answering;
  drawSide();
  const offers = messages.length || working ? '' : (needsProfile() ? firstTalk : starters).map(text => say(text,text)).join('');
  if ($('#chat-suggestions').dataset.rendered !== offers) { $('#chat-suggestions').innerHTML = offers; $('#chat-suggestions').dataset.rendered = offers; }
  $('#chat-reset').hidden = !messages.length || working;
  $('#chat-send').hidden = Boolean(chatting);
  $('#chat-stop').hidden = !chatting;
  for (const button of chatLog.querySelectorAll('[data-say],[data-card]')) button.disabled = working;
}
function drawEverything() {
  refreshChoices();
  drawInbox();
  drawCards();
  drawArchive();
  drawRuns();
  drawChat();
}
async function talk(text) {
  text = text.trim();
  if (!text || !state || chatting) return;
  if (state.answering) { status.textContent = '앞의 요청에 답하는 중이에요. 잠시 뒤 다시 보내 주세요.'; return; }
  const turn = chatting = {controller:new AbortController(),messages:[{id:'sending',role:'user',text},{id:'live',role:'orbit',parts:[],live:true}]};
  const reply = turn.messages[1];
  status.textContent = '';
  chatInput.value = '';
  fitInput();
  drawChat();
  drawAgent();
  chatLog.scrollTop = chatLog.scrollHeight;
  // On a narrow screen the menu and ORBIT fill the first view, so go to the conversation itself.
  const place = innerWidth > 810 ? 0 : $('.orbit-workspace').getBoundingClientRect().top + scrollY - 8;
  window.scrollTo({top:place,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'});
  let waiting = false;
  const redraw = () => {
    if (waiting) return;
    waiting = true;
    setTimeout(() => { waiting = false; if (chatting === turn) drawChat(); },60);
  };
  const handle = event => {
    if (event.type === 'user') turn.messages[0] = event.message;
    else if (event.type === 'part') {
      reply.parts[event.index] = event.part;
      if (event.part.type === 'step') {
        const {id,status:now} = event.part;
        if (now === 'running') {
          arrived.clear();
          arrived.set(id,Infinity);
          turn.started = Date.now();
        } else {
          arrived.set(id,turn.started + STAY);
          setTimeout(drawChat,Math.max(0,turn.started + STAY - Date.now()) + 20);
        }
      }
      if (event.part.type === 'step' && event.part.status === 'running') state.activeWork = {kind:event.part.kind,title:event.part.title};
      else if (event.part.type === 'step') state.activeWork = null;
      // The server has already stored these, so cards must not be compared with the older copy here.
      if (event.part.type === 'ideas') state.projects[event.part.notice] = {...state.projects[event.part.notice],ideas:event.part.ideas};
      if (event.part.type === 'draft') state.projects[event.part.notice].draft = {id:event.part.draftId,title:event.part.title,text:event.part.text,saved:false};
      drawAgent();
    } else if (event.type === 'token') reply.parts[event.index].text += event.text;
    else if (event.type === 'done') state = event.state;
    else if (event.type === 'error') throw new Error(event.error);
    redraw();
  };
  let finished = false;
  try {
    const response = await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text}),signal:turn.controller.signal});
    if (!response.ok) throw new Error((await response.json()).error);
    const decoder = new TextDecoder();
    const reader = response.body.getReader();
    let rest = '';
    for (;;) {
      const {value,done} = await reader.read();
      if (done) break;
      const lines = (rest + decoder.decode(value,{stream:true})).split('\n');
      rest = lines.pop();
      for (const line of lines) {
        const event = JSON.parse(line);
        finished ||= event.type === 'done';
        handle(event);
      }
    }
    if (!finished) throw new Error('연결이 끊겼어요. 잠시 뒤 다시 시도해 주세요.');
  } catch (error) {
    if (error.name !== 'AbortError') status.textContent = error.message;
    if (turn.messages[0].id === 'sending' && error.name !== 'AbortError') chatInput.value = text;
    state.activeWork = null;
  }
  chatting = null;
  // Nobody stays at a desk whose result will never come.
  for (const [id,until] of arrived) if (until === Infinity) arrived.delete(id);
  if (!finished) {
    // Stopped or cut off: the server still records what was done, so wait for its version.
    state.answering = true;
    drawChat();
    await refreshInbox(true);
  }
  drawEverything();
}
function fitInput() {
  chatInput.style.height = 'auto';
  chatInput.style.height = Math.min(chatInput.scrollHeight + 2,160) + 'px';
}
$('#chat-form').addEventListener('submit',event => { event.preventDefault(); void talk(chatInput.value); });
chatInput.addEventListener('input',fitInput);
chatInput.addEventListener('keydown',event => {
  // While Korean is being composed, Enter only finishes the syllable.
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); void talk(chatInput.value); }
});
$('#chat-stop').addEventListener('click',() => chatting?.controller.abort());
for (const id of ['#chat-reset','#side-new']) $(id).addEventListener('click',() => changeChat('chat-reset',{}));

let jobsShown = false;
function drawInbox() {
  drawAgent();
  $('#inbox-status').textContent = state.live ? '공식 사이트와 수신 폴더의 새 공고를 Deep Agents가 자동으로 검토합니다.' : '로컬 데모에서 새 파일을 자동으로 검토합니다.';
  $('#inbox-path').textContent = state.inboxDirectory;
  const sourceStatus = {waiting:'확인 대기',collecting:'수집 중',ok:'확인 완료',partial:'일부 공고 확인 실패',error:'연결 실패'};
  $('#official-sources').innerHTML = (state.officialSources || []).map(source => {
    const timing = source.checkedAt ? fullTime(source.checkedAt) + ' 확인' : '';
    const result = state.officialEnabled ? sourceStatus[source.status] : '공식 수집 대기';
    const count = state.officialEnabled && source.pages?.length ? source.pages.map(page => page + '쪽').join(', ') + ' · 공고 ' + source.collected + '건' : '';
    return '<li><div><a href="' + escape(source.url) + '" target="_blank" rel="noopener">' + escape(source.name) + '</a><span class="source-pill ' + escape(source.status) + '">' + escape(result) + '</span></div><small>' + escape([count,timing].filter(Boolean).join(' · ')) + '</small></li>';
  }).join('');
  const recommendations = state.notices.filter(item => {
    const decision = currentDecision(item);
    return decision?.automatic && decision.status === 'recommended' && Boolean(item.job) === jobsShown && state.feedback?.[item.id]?.value !== 'no';
  });
  $('#kind-switch').querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed',String((button.dataset.kind === 'job') === jobsShown)));
  $('#notices').classList.toggle('is-jobs',jobsShown);
  $('#notice-heading').textContent = jobsShown ? '공공기관 채용' : '공식 공고';
  $('#recommendation-count').textContent = recommendations.length + '건';
  drawRoom();
  drawFeedback();
  redraw($('#auto-recommendations'),recommendations.map(item => {
    const decision = currentDecision(item);
    return '<article class="auto-card"><p class="tag"><span class="persona oppo">OMO ⚡</span>' + escape(item.organization) + (daysRemaining(item) ? ' · ' + escape(daysRemaining(item)) : '') + '</p><h3>' + escape(item.title) + '</h3><p class="agent-detail">' +
      escape(decision.detail || decision.reason) + '</p>' + scheduleMarkup(item) + timeMarkup(decision) + '<p>첫 행동 · ' + escape(decision.action) +
      '</p>' + readFromMarkup(item) + confirmMarkup(decision) + rushMarkup(decision,item.id) + '<div class="actions"><a href="' + escape(item.source) + '" target="_blank" rel="noopener">공식 공고</a>' +
      (item.job ? applyButton(item) : '<button class="primary" data-studio="' + item.id + '">옵시오에게 넘기기</button><button data-activity="' + item.id + '">활동 기록</button>') + noThanks(item.id) + '</div></article>';
  }).join('') || '<div class="inbox-empty"><span class="empty-mark" aria-hidden="true">⌕</span><div><strong>지금은 추천할 ' + (jobsShown ? '채용이' : '새 공고가') + ' 없어요</strong><p>목표와 지원 조건이 맞는 공고를 찾으면 여기에 표시합니다.</p><button type="button" class="text-button" data-edit-profile>내 목표 확인</button></div></div>');
}
// What the user did with the recommendations. A share of a handful of answers would mislead, so it waits for enough of them.
function drawFeedback() {
  const {stats} = state;
  const hidden = state.notices.filter(item => state.feedback?.[item.id]?.value === 'no');
  $('#recommendation-stats').innerHTML = '<p>지금까지 추천 ' + stats.recommended + '건 · 초안 저장 ' + stats.saved + '건 · 관심 없음 ' + stats.dismissed + '건 · 아직 고르지 않음 ' + stats.open + '건</p><p class="secondary">' +
    (stats.share === undefined ? '저장하거나 관심 없다고 한 추천이 ' + stats.needed + '건 모이면 저장 비율을 보여 드려요. 지금은 ' + stats.answered + '건이에요.' : '고른 ' + stats.answered + '건 가운데 ' + stats.share + '%를 초안으로 저장했어요.') + '</p>' +
    (hidden.length ? '<details data-fold="hidden"><summary>관심 없음으로 숨긴 공고 ' + hidden.length + '건</summary><ul>' + hidden.map(item => '<li>' + escape(item.title) + ' <button type="button" class="text-button" data-no-thanks="' + escape(item.id) + '" data-undo="true">되돌리기</button></li>').join('') + '</ul></details>' : '');
}
function refreshChoices() {
  const goalChoices = $('#goal-choices');
  const goals = state.goals.join('\n');
  if (goalChoices.dataset.goals !== goals) {
    const selectedGoal = profile.querySelector('[name=goal]:checked')?.value;
    goalChoices.innerHTML = state.goals.map(value => '<label><input type="radio" name="goal" required value="' + escape(value) + '"' +
      (value === selectedGoal ? ' checked' : '') + '><span>' + escape(value) + '</span></label>').join('');
    goalChoices.dataset.goals = goals;
  }
  const activityChoice = activity.elements.id;
  const selectedActivity = activityChoice.value;
  activityChoice.innerHTML = state.notices
    .filter(item => !item.job && visibleInCatalog(item) || state.drafts[item.id] || item.id === selectedActivity)
    .concat(state.activities || []).map(item => option(item.id,item.title)).join('') + option('own','목록에 없는 활동 직접 입력');
  if (selectedActivity) activityChoice.value = selectedActivity;
  const field = $('#filter');
  const selectedField = field.value;
  field.innerHTML = option('','전체') + [...new Set(state.notices.filter(item => Boolean(item.job) === jobsShown && visibleInCatalog(item)).map(item => item.field))].map(value => option(value)).join('');
  if ([...field.options].some(item => item.value === selectedField)) field.value = selectedField;
}
function drawCards() {
  const field = $('#filter').value;
  const windowFilter = $('#window-filter').value;
  const inWindow = item => {
    const status = intakeStatus(item);
    if (windowFilter === 'all') return true;
    if (windowFilter === 'active') return status === 'open' || status === 'upcoming';
    return status === windowFilter;
  };
  const recommendedOnly = $('#recommended-only').checked;
  const goalOnly = $('#goal-only').checked;
  const isRecommended = item => currentDecision(item)?.status === 'recommended';
  const list = state.notices
    .filter(item => Boolean(item.job) === jobsShown && visibleInCatalog(item) && inWindow(item) && (!field || item.field === field) && (!recommendedOnly || isRecommended(item)) && (!goalOnly || fitsGoal(item)))
    .sort((a,b) => Number(isRecommended(b)) - Number(isRecommended(a)) || Number(fitsGoal(b)) - Number(fitsGoal(a)));
  $('#notice-count').textContent = list.length + '개';
  redraw($('#cards'),list.map(item => {
    const decision = currentDecision(item);
    const intake = intakeStatus(item);
    const timing = {closed:'종료 공고', unverified:'일정 확인 필요', upcoming:'접수 예정 ' + item.opens, open:'접수 중 · ' + item.closes + ' 마감'}[intake];
    return `<article class="card"><p class="tag">${escape(item.field)} · ${escape(timing)}</p>
      <h3>${escape(item.title)}</h3><p class="secondary">${escape(item.organization)}</p><p>${escape(item.summary)}</p>
      ${item.officialSource ? scheduleMarkup(item) : ''}
      ${item.skills.length ? '<p class="secondary">연결 역량 · ' + escape(item.skills.join(', ')) + '</p>' : ''}
      ${decision ? `<div class="result"><strong>${decision.historical ? '과거 공고 재생 · ' : ''}${labels[decision.status]}</strong>
      <p>${escape(decision.reason)}</p>${timeMarkup(decision)}${decision.action ? '<p>첫 행동 · ' + escape(decision.action) + '</p>' : ''}${readFromMarkup(item)}${confirmMarkup(decision)}${rushMarkup(decision,item.id)}
      ${decision.detail && decision.detail !== decision.reason ? '<p class="agent-detail">' + escape(decision.detail) + '</p>' : ''}
      <details class="evidence"><summary>공고 근거</summary><blockquote>${escape(item.evidence)}</blockquote></details></div>` : ''}
      <div class="actions"><a href="${escape(item.source)}" target="_blank" rel="noopener">공식 공고</a>
      ${item.job ? applyButton(item) : '<button data-review="' + item.id + '">판단 요청</button><button data-studio="' + item.id + '">옵시오에게 넘기기</button>'}
      ${item.id === 'festival' ? '<button data-review="festival" data-historical="true">과거 사례 재생</button>' : ''}
      ${decision?.status === 'recommended' && !item.job ? '<button data-activity="' + item.id + '">활동 기록</button>' : ''}</div></article>`;
  }).join('') || '<p>현재 조건에 표시할 공고가 없습니다.</p>');
}
const studioChoice = $('#studio-notice');
function loadStudio(id = studioChoice.value) {
  studioChoice.innerHTML = state.notices.filter(item => item.job ? state.projects[item.id] || item.id === id : visibleInCatalog(item) || state.projects[item.id] || item.id === id)
    .map(item => option(item.id,item.title)).join('');
  if (id) studioChoice.value = id;
  $('#studio-brief').value = state.projects[studioChoice.value]?.brief || '';
  $('#studio-demo').checked = state.projects[studioChoice.value]?.demo || false;
  drawStudio();
}
function drawHandoffs(notice,project) {
  const runs = new Map(state.runs.map(run=>[run.id,run]));
  const obsio = runs.get(project?.ideaRunId);
  const oppo = runs.get(obsio?.parentRunId || notice && state.cards[notice.id]?.runId);
  const outo = project?.draft?.ideaRunId === project?.ideaRunId ? runs.get(project?.draft?.runId) : undefined;
  const archive = (state.archive || []).find(item=>item.productionRunId && item.productionRunId === outo?.id);
  const intake = notice && [...state.runs].reverse().find(run=>run.notice===notice.id && run.trigger==='official' && run.sourcePage);
  const stages = [
    ['oppo','OppO',oppo,intake ? '공식 목록 ' + intake.sourcePage + '쪽 수집' : '공식 공고',oppo?.action || oppo?.reason],
    ['obsio','ObsiO',obsio,'아이디어 제안',obsio?.output?.map(item=>item.title).join(' / ')],
    ['outo','OutO',outo,'선택한 아이디어로 제작',outo && project.draft.title],
    ['outo','Orbit Log',archive,'사용자가 저장한 결과물',archive?.title],
  ];
  // Rules pick job postings and no idea step comes between, so only two steps are left.
  if (notice?.job) { stages[2][3] = '활동 기록으로 지원서 작성'; stages.splice(0,2); }
  $('#handoff-steps').innerHTML = stages.map(([tone,name,run,label,result]) => {
    const status = run?.delegation ? '서브에이전트 완료' : run ? (name === 'Orbit Log' ? '저장 완료' : '기록 있음') : '대기';
    const trace = run?.delegation ? '<details><summary>위임 기록</summary><p>task → ' + escape(run.delegation.subagent) + '</p><p>' +
      escape((run.calls || []).join(', ')) + '</p><code>' + escape(run.delegation.toolCallId) + '</code>' +
      (run.parentRunId ? '<p>이전 실행 ' + escape(run.parentRunId.slice(0,8)) + '</p>' : '') + '</details>' : '';
    return '<li class="handoff-step ' + tone + '"><div><span class="persona ' + tone + '">' + name + '</span><small>' +
      escape(status) + '</small></div><strong>' + escape(label) + '</strong>' + (result ? '<p>' + escape(result) + '</p>' : '') + trace + '</li>';
  }).join('');
}

function drawStudio() {
  const id = studioChoice.value;
  const notice = state.notices.find(item=>item.id === id);
  const project = state.projects[id];
  drawHandoffs(notice,project);
  drawRoom();
  $('#studio-source').innerHTML = notice ? '<a href="' + escape(notice.source) + '" target="_blank" rel="noopener">공식 공고 보기</a>' : '';
  $('#studio-generate').textContent = notice?.job ? (project?.draft ? '지원서 다시 쓰기' : '지원서 초안 쓰기') : '아이디어 2개 추천';
  $('#studio-demo').parentElement.hidden = Boolean(notice?.job);
  $('#studio-brief').placeholder = notice?.job ? '예: 지원 동기를 두 문장으로 줄여 주세요.' : '예: 지역 주민이 직접 참여하는 작은 프로그램을 만들고 싶어요.';
  $('#studio-ideas').innerHTML = notice?.job ? '<p class="secondary">채용 공고는 아이디어 대신 승인한 활동 기록으로 지원서 초안을 써요. 기관 양식에 옮겨 직접 제출해 주세요.</p>' : (project?.ideas || []).slice(0,2).map(idea =>
    '<article class="idea-card"><h3>' + escape(idea.title) + '</h3><p>' + escape(idea.pitch) + '</p><dl><dt>공고와 연결</dt><dd>' + escape(idea.fit) +
    '</dd><dt>만들 결과물</dt><dd>' + escape(idea.deliverable) + '</dd>' + (idea.experience ? '<dt>활용한 경험</dt><dd>' + escape(idea.experience.title) + (idea.experience.use ? '<br>' + escape(idea.experience.use) : '') + '</dd>' : '') + '</dl><button type="button" data-idea="' + idea.id +
    '">오토에게 넘기기</button></article>').join('');
  const draft = project?.draft;
  $('#studio-draft').innerHTML = !draft ? '<div class="inbox-empty"><p>아이디어를 고르면 제출물에 활용할 초안과 제작 순서를 준비합니다.</p></div>' :
    '<h3>' + escape(draft.title) + '</h3><p class="secondary">' + (draft.saved ? '오토가 Orbit Log에 기록했어. 수정한 내용은 다시 저장할 수 있어.' : '오토가 초안을 준비했어. 검토하고 저장하면 Orbit Log에 기록할게.') + '</p>' +
    '<label>제작 초안<textarea id="studio-text" maxlength="12000">' + escape(draft.text) + '</textarea></label>' +
    traceMarkup(draft.trace) + '<div class="actions"><button type="button" class="primary" id="studio-save">초안 저장</button>' +
    (draft.saved ? '<a href="/production-export/' + id + '">Markdown 다운로드</a><button type="button" class="text-button" data-open-item="' + escape(draft.id) + '">자료실에서 보기</button>' : '') + '</div>';
}
// ---- 자료실: everything the user saved, in the side menu and on its own page ----
let libraryKind = '';
let openedItem = null;
const kindName = item => ({production:'초안',folio:'포트폴리오'}[item.kind] || '활동 기록');
const documentMarkup = text => text.split('\n').map(line => {
  const heading = line.match(/^#{1,4}\s+(.*)/);
  const bullet = line.match(/^\s*[-*]\s+(.*)/);
  return heading ? '<h4>' + escape(heading[1]) + '</h4>' : bullet ? '<p class="doc-bullet">' + escape(bullet[1]) + '</p>' : line.trim() ? '<p>' + escape(line) + '</p>' : '';
}).join('');
function drawArchive() {
  const items = state.archive || [];
  const put = (element,markup) => { if (element.dataset.rendered !== markup) { element.innerHTML = markup; element.dataset.rendered = markup; } };
  const onPage = !$('#portfolio').hidden;
  const shown = items.filter(item => !libraryKind || item.kind === libraryKind);
  const opened = shown.find(item => item.id === openedItem) || shown[0];
  const row = (item,detail) => '<button type="button" data-open-item="' + escape(item.id) + '" aria-current="' + (onPage && item === opened) + '"><i class="kind ' + escape(item.kind) + '" aria-hidden="true"></i><span><strong>' + escape(item.title) + '</strong><small>' + escape(detail) + '</small></span></button>';
  put($('#side-library'),items.slice(0,5).map(item => row(item,kindName(item) + (item.at ? ' · ' + fullTime(item.at) : ''))).join('') || '<p>저장한 자료가 여기에 모여요.</p>');
  for (const button of document.querySelectorAll('#portfolio [data-kind]')) button.setAttribute('aria-pressed',button.dataset.kind === libraryKind);
  put($('#archive-list'),shown.map(item => '<li>' + row(item,[kindName(item),item.at && fullTime(item.at),item.demo && '데모'].filter(Boolean).join(' · ')) + '</li>').join(''));
  const notice = opened?.kind === 'production' && state.notices.find(item => item.id === opened.notice);
  put($('#archive-reader'),!opened ? '<div class="library-empty"><h3>' + (items.length ? '이 종류의 자료는 아직 없어요' : '아직 저장한 자료가 없어요') + '</h3><p>홈에서 ORBIT에게 초안을 부탁하고 저장하면 여기에 모여요.</p><button type="button" class="primary" data-jump="home">ORBIT에게 말하기</button></div>' :
    '<p class="tag">' + kindName(opened) + (opened.at ? ' · ' + fullTime(opened.at) : '') + (opened.demo ? ' · 데모' : '') + '</p><h3>' + escape(opened.title) + '</h3>' +
    (notice ? '<p class="secondary">' + escape(notice.title) + ' · <a href="' + escape(notice.source) + '" target="_blank" rel="noopener">공식 공고</a></p>' : '') +
    (opened.folio ? folioTools(opened.folio) + folioFrame(opened.folio) : '<div class="document">' + documentMarkup(opened.text) + '</div>' + traceMarkup(opened.trace) + (opened.kind === 'production' ? timeForm(opened.id,opened.planned) : '')) + '<div class="actions"><button type="button" data-download="' + escape(opened.id) + '">Markdown 다운로드</button></div>');
}
// What was prepared without being asked waits here until the user opens it or says no.
function drawAhead() {
  const list = [...(state.ahead || [])].reverse();
  const markup = list.slice(0,2).map(item => {
    const changed = item.kind === 'changed';
    return '<article class="ahead-row ' + (changed ? 'oppo' : 'outo') + '"><div><p class="tag">' + (changed ? '<span class="persona">오포</span> 공고가 바뀌었어요' : '<span class="persona">오토</span> 초안까지 먼저 준비했어요') + '</p><strong>' +
      escape(item.title) + '</strong><small>' + escape(item.summary) + '</small></div><div class="actions"><button type="button" class="primary" data-open-chat="' + escape(item.id) + '">열어 보기</button>' +
      '<button type="button" data-dismiss-ahead="' + escape(item.id) + '">관심 없음</button></div></article>';
  }).join('') + (list.length > 2 ? '<p class="secondary">왼쪽 최근 대화에 ' + (list.length - 2) + '건이 더 있어요.</p>' : '');
  const box = $('#ahead');
  if (box.dataset.rendered === markup) return;
  box.innerHTML = markup;
  box.dataset.rendered = markup;
  box.hidden = !markup;
}
function drawSide() {
  drawAhead();
  const saved = state.conversations || [];
  // A conversation that has just begun is not stored yet.
  const list = chatting && !state.chat.length ? [{id:'',title:chatting.messages[0].text,open:true},...saved] : saved;
  const here = !$('#home').hidden;
  const markup = list.map(item => '<div class="side-row"><button type="button" data-open-chat="' + escape(item.id) + '" title="' + escape(item.title) + '" aria-current="' + (here && item.open) + '">' + (item.fresh ? '<i class="fresh" role="img" aria-label="새 소식"></i>' : '') + escape(item.title) +
    '</button>' + (item.id ? '<button type="button" data-delete-chat="' + escape(item.id) + '" aria-label="「' + escape(item.title) + '」 대화 삭제" title="대화 삭제">×</button>' : '') + '</div>').join('') || '<p>ORBIT과 나눈 대화가 여기에 남아요.</p>';
  if ($('#side-chats').dataset.rendered !== markup) { $('#side-chats').innerHTML = markup; $('#side-chats').dataset.rendered = markup; }
  $('#side-goal').textContent = needsProfile() ? '입력 전 · ' : state.profile.goal + ' · ';
}
async function changeChat(path,input) {
  if (chatting || state.answering) { status.textContent = '답변이 끝난 뒤 다시 눌러 주세요.'; return; }
  const stay = ['chat-delete','ahead-dismiss'].includes(path);
  if (!stay) { show('home'); window.scrollTo(0,0); }
  if (!await send(path,input)) return;
  status.textContent = '';
  drawEverything();
  if (stay) return;
  if (path === 'chat-open' && state.chat[0]?.role === 'orbit' && state.chat.length === 1) { chatLog.scrollTop = 0; return; }
  chatLog.scrollTop = chatLog.scrollHeight;
  if (!state.chat.length) chatInput.focus();
}
function openItem(id) {
  openedItem = id;
  libraryKind = '';
  show('portfolio');
  drawArchive();
  window.scrollTo(0,0);
  $('#archive-reader').focus({preventScroll:true});
}
function downloadItem(id) {
  const item = state.archive.find(entry => entry.id === id);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([item.text],{type:'text/markdown;charset=utf-8'}));
  link.download = item.title.replace(/[\\/:*?"<>|]/g,' ').trim().slice(0,80) + '.md';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href),1000);
}
function openActivityForm() {
  $('#activity-box').open = true;
  $('#activity-box').scrollIntoView({block:'start'});
}
// The side menu: a strip of icons until it is opened; on narrow screens it opens from the top bar.
const narrow = matchMedia('(max-width:810px)');
function setMenu(open,remember = true) {
  document.body.classList.toggle('menu-open',open);
  const label = open ? '메뉴 접기' : '메뉴 펼치기';
  const toggle = $('#menu-toggle');
  toggle.setAttribute('aria-expanded',open);
  toggle.setAttribute('aria-label',label);
  toggle.title = label;
  if (remember && !narrow.matches) try { localStorage.setItem('omo-menu',open ? 'open' : 'closed'); } catch { /* storage may be blocked */ }
}
function restoreMenu() {
  let saved;
  try { saved = localStorage.getItem('omo-menu'); } catch { /* storage may be blocked */ }
  setMenu(!narrow.matches && saved === 'open',false);
}
function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const label = (theme === 'dark' ? '밝은' : '어두운') + ' 테마로 바꾸기';
  $('#theme-toggle').title = label;
  $('#theme-toggle').setAttribute('aria-label',label);
}
setTheme(document.documentElement.dataset.theme || 'light');
$('#theme-toggle').addEventListener('click',() => {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  setTheme(theme);
  try { localStorage.setItem('omo-theme',theme); } catch { /* storage may be blocked */ }
});
restoreMenu();
narrow.addEventListener('change',restoreMenu);
$('#menu-toggle').addEventListener('click',() => setMenu(!document.body.classList.contains('menu-open')));
document.addEventListener('keydown',event => {
  if (event.key === 'Escape' && narrow.matches && document.body.classList.contains('menu-open')) { setMenu(false); $('#menu-toggle').focus(); }
});
function drawDraft() {
  drawArchive();
  const id = activity.elements.id.value;
  const draft = state.drafts[id];
  $('#draft').innerHTML = '<h2>포트폴리오 초안</h2>' + (!draft ? '<p>활동 기록을 작성하면 초안이 여기에 표시됩니다.</p>' :
    `<p>${draft.demo ? '데모용 기록 · ' : ''}${labels[draft.status]}</p>
    <label>포트폴리오 문구<textarea id="draft-text" ${draft.status !== 'pending' ? 'readonly' : ''}>${escape(draft.text)}</textarea></label>
    ${draft.status === 'pending' ? '<div class="actions"><button data-decision="reject">거절</button><button class="primary" data-decision="approve">승인하고 저장</button></div>' : ''}
    ${draft.status === 'approved' ? '<a href="/export/' + id + '">Markdown 다운로드</a>' : ''}`);
}
const tokens = usage => '입력 ' + usage.input.toLocaleString() + ' · 출력 ' + usage.output.toLocaleString() + ' 토큰';
function drawRuns() {
  if ($('#runs').hidden) return;   // long; drawn when it is opened
  const measured = state.runs.filter(run => run.usage);
  const total = measured.reduce((sum,{usage}) => ({input:sum.input + usage.input,output:sum.output + usage.output}),{input:0,output:0});
  $('#usage').textContent = measured.length ? '사용량을 기록한 모델 작업 ' + measured.length + '건 · ' + tokens(total) : '';
  $('#history').innerHTML = [...state.runs].reverse().map(run => {
    const title = state.notices.find(item => item.id === run.notice)?.title || run.title || run.file;
    return `<details class="run"><summary>${labels[run.status]} · ${escape(title)} · ${escape(run.reason || (run.kind === 'decision' ? '사용자 결정' : '초안 작성'))}${run.usage ? ' · ' + tokens(run.usage) : ''}</summary><pre>${escape(JSON.stringify(run,null,2))}</pre></details>`;
  }).join('') || '<p>아직 실행 기록이 없습니다.</p>';
}
async function send(path,input) {
  if (busy) return false;
  busy = true;
  const buttons = [...document.querySelectorAll('button')];
  buttons.forEach(button => button.disabled = true);
  status.textContent = '처리 중입니다.';
  // The O in charge starts working at once, without waiting for the next refresh.
  if (['ideas','production','review','application'].includes(path)) {
    state.activeWork = {kind:path,title:state.notices.find(item => item.id === input.id)?.title || ''};
    drawAgent();
  }
  try {
    const response = await fetch('/api/' + path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    state = result;
    if (['review','review-all','profile'].includes(path)) {
      refreshChoices();
      drawInbox();
      drawCards();
    }
    if (path === 'draft' || path === 'decision') { drawDraft(); drawAgent(); }
    if (['feedback','time'].includes(path)) drawEverything();
    if (['ideas','production','application','save-production'].includes(path)) { drawStudio(); drawArchive(); drawAgent(); }
    drawRuns();
    if (path === 'review-all') {
      const batchId = state.runs.at(-1).batchId;
      const batch = state.runs.filter(run => run.batchId === batchId);
      const count = value => batch.filter(run => run.status === value).length;
      status.textContent = batch.length + '건 검토 · 새 추천 ' + count('recommended') + '건 · 보류 '
        + count('hold') + '건 · 종료 ' + count('closed') + '건 · 알림 생략 ' + count('silent') + '건';
    } else {
      status.textContent = path === 'review' ? state.runs.at(-1).reason : ({ideas:'옵시오가 아이디어 두 가지를 준비했어요.',production:'오토가 편집할 제작 초안을 만들었어요.',application:'오토가 지원서 초안을 만들었어요. 검토하고 저장해 주세요.',feedback:input.value === 'no' ? '이 공고는 다시 추천하지 않을게요.' : '다시 추천 목록에 넣었어요.',time:'걸린 시간을 기록했어요.', 'save-production':'제작물을 Orbit Log에 기록했어요.',profile:'내 정보를 저장했어요. 다음 추천과 아이디어부터 반영할게요.'}[path] || '반영했습니다.');
    }
    return true;
  } catch (error) {
    status.textContent = error.message;
    return false;
  } finally {
    busy = false;
    if (['ideas','production','review','application'].includes(path)) { state.activeWork = null; drawAgent(); }
    buttons.forEach(button => button.disabled = false);
  }
}
document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  if ('copyPrompt' in button.dataset) {
    const prompt = button.previousElementSibling;
    navigator.clipboard.writeText(prompt.textContent).then(() => {
      button.textContent = '복사했어요';
      setTimeout(() => { button.textContent = '프롬프트 복사'; },1600);
    },() => { getSelection().selectAllChildren(prompt); button.textContent = '선택했어요. Ctrl+C로 복사하세요'; });
    return;
  }
  if (button.dataset.ask) { show('home'); window.scrollTo(0,0); void talk(button.dataset.ask); return; }
  if (button.dataset.dismissAhead) { void changeChat('ahead-dismiss',{id:button.dataset.dismissAhead}); return; }
  if (button.dataset.viewFolio) { openFolio(button.dataset.viewFolio); return; }
  if (button.id === 'folio-close') { $('#folio-view').close(); return; }
  if (Object.hasOwn(button.dataset,'print')) { button.closest('#folio-body,#archive-reader').querySelector('iframe').contentWindow.print(); return; }
  if (button.dataset.look) {
    const {folio,look} = button.dataset;
    send('folio-style',{id:folio,style:look}).then(saved => {
      if (!saved) return;
      status.textContent = '';
      drawEverything();
      if ($('#folio-view').open) openFolio(folio);
    });
    return;
  }
  if (button.dataset.say) { void talk(button.dataset.say); return; }
  if (button.dataset.card) {
    send('chat-decision',{cardId:button.dataset.card,decision:button.dataset.choice}).then(saved => {
      if (!saved) return;
      status.textContent = '';
      loadActivity();
      drawEverything();
    });
    return;
  }
  if (button.dataset.editDraft) {
    loadStudio(button.dataset.editDraft);
    show('outo');
    window.scrollTo(0,0);
    $('#production-title').focus();
    return;
  }
  if (narrow.matches && button.closest('#side-menu') && !button.dataset.deleteChat && button.id !== 'theme-toggle') setMenu(false);
  if (button.dataset.openItem) { openItem(button.dataset.openItem); return; }
  if (Object.hasOwn(button.dataset,'openChat')) { if (button.dataset.openChat) void changeChat('chat-open',{id:button.dataset.openChat}); return; }
  if (button.dataset.deleteChat) {
    const {title} = state.conversations.find(item => item.id === button.dataset.deleteChat);
    if (confirm('「' + title + '」 대화를 삭제할까요? 되돌릴 수 없어요. 자료실에 저장한 자료는 남아요.')) void changeChat('chat-delete',{id:button.dataset.deleteChat});
    return;
  }
  if (button.dataset.download) { downloadItem(button.dataset.download); return; }
  if (Object.hasOwn(button.dataset,'kind') && button.closest('#portfolio')) { libraryKind = button.dataset.kind; drawArchive(); return; }
  if (state && button.dataset.tab) queueMicrotask(() => { drawSide(); drawArchive(); });
  const {tab, review, historical, decision, activity:activityId, studio, idea, start} = button.dataset;
  const destination = tab || button.dataset.jump;
  if (destination === 'profile') {
    if (state) openProfile();
  } else if (destination) {
    show(destination);
    if (destination === 'studio' || destination === 'outo') loadStudio();
    if (destination === 'portfolio') drawArchive();
    window.scrollTo(0,0);
    if (destination === 'outo') $('#production-title').focus({preventScroll:true});
  }
  if (Object.hasOwn(button.dataset,'editProfile')) {
    if (state) openProfile();
  }
  if (button.id === 'profile-cancel') { show('home'); window.scrollTo(0,0); }
  if (start) {
    if (start === 'notices') {
      $('#goal-only').checked = true;
      drawCards();
    }
    show(start === 'idea' ? 'home' : start);
    window.scrollTo(0,0);
    if (start === 'idea') $('#chat-input').focus();
    if (start === 'portfolio') { drawArchive(); openActivityForm(); }
  }
  if (button.dataset.apply) {
    loadStudio(button.dataset.apply);
    show('outo');
    window.scrollTo(0,0);
    $('#production-title').focus({preventScroll:true});
    void send('application',{id:button.dataset.apply});
  }
  if (button.dataset.noThanks) void send('feedback',{id:button.dataset.noThanks,value:button.dataset.undo ? 'clear' : 'no'});
  if (review) send('review',{id:review,historical:historical === 'true'});
  if (studio) { loadStudio(studio); show('studio'); window.scrollTo(0,0); }
  if (idea) {
    show('outo');
    $('#production-title').focus();
    send('production',{id:studioChoice.value,ideaId:idea});
  }
  if (button.id === 'studio-save') send('save-production',{id:studioChoice.value,draftId:state.projects[studioChoice.value].draft.id,text:$('#studio-text').value});
  if (activityId) {
    activity.elements.id.value = activityId;
    loadActivity();
    show('portfolio');
    drawArchive();
    openActivityForm();
  }
  if (decision) {
    const id = activity.elements.id.value;
    send('decision',{id,decision,draftId:state.drafts[id].id,text:$('#draft-text').value});
  }
});
function loadActivity() {
  const own = activity.elements.id.value === 'own';
  $('#own-title').hidden = !own;
  activity.elements.title.required = own;
  const draft = state.drafts[activity.elements.id.value];
  for (const key of ['role','work','result','evidence']) activity.elements[key].value = draft?.record[key] || '';
  activity.elements.demo.checked = draft?.demo || false;
  drawDraft();
}
$('#sample').addEventListener('click',() => {
  activity.elements.id.value = 'festival';
  loadActivity();
  activity.elements.role.value = '체험 프로그램 기획 참여';
  activity.elements.work.value = '참가자 동선 초안을 작성해 기획 회의에 제안했습니다.';
  activity.elements.result.value = '회의에서 공유한 동선 초안 한 장을 완성했습니다.';
  activity.elements.evidence.value = '데모 예시 · 기획 회의 메모 및 동선 초안';
  activity.elements.demo.checked = true;
  drawDraft();
});
studioChoice.addEventListener('change',() => loadStudio());
document.addEventListener('submit',event => {
  const form = event.target.closest('[data-time]');
  if (!form) return;
  event.preventDefault();
  void send('time',{id:form.dataset.time,minutes:Number(form.elements.hours.value || 0) * 60 + Number(form.elements.minutes.value || 0)});
});
$('#studio-generate').addEventListener('click',() => state.notices.find(item => item.id === studioChoice.value)?.job ? send('application',{id:studioChoice.value,request:$('#studio-brief').value}) : send('ideas',{id:studioChoice.value,brief:$('#studio-brief').value,demo:$('#studio-demo').checked}));
$('#review-all').addEventListener('click',() => send('review-all',{}));
$('#recommended-only').addEventListener('change',drawCards);
$('#goal-only').addEventListener('change',drawCards);
profile.addEventListener('submit',async event => {
  event.preventDefault();
  const first = needsProfile();
  if (!await send('profile',{...Object.fromEntries(new FormData(profile)),prepareAhead:profile.elements.prepareAhead.checked})) return;
  if (first) {
    drawNextSteps();
    profile.hidden = true;
    $('#setup-next').hidden = false;
    $('#setup-next-title').focus({preventScroll:true});
  } else show('home');
  window.scrollTo(0,0);
});
activity.addEventListener('submit',async event => {
  event.preventDefault();
  const own = activity.elements.id.value === 'own';
  if (!await send('draft',{...Object.fromEntries(new FormData(activity)),demo:activity.elements.demo.checked}) || !own) return;
  refreshChoices();
  activity.elements.id.value = state.activities.at(-1).id;
  activity.elements.title.value = '';
  loadActivity();
});
activity.elements.id.addEventListener('change',loadActivity);
$('#filter').addEventListener('change',drawCards);
$('#kind-switch').addEventListener('click',event => {
  const kind = event.target.closest('[data-kind]')?.dataset.kind;
  if (!kind) return;
  jobsShown = kind === 'job';
  drawInbox();
  refreshChoices();
  drawCards();
});
$('#window-filter').addEventListener('change',drawCards);
try {
  const response = await fetch('/api/state');
  if (!response.ok) throw new Error('서버 상태를 읽지 못했습니다.');
  state = await response.json();
  $('#mode').textContent = state.live ? 'Deep Agents 실행' : '로컬 데모';
  refreshChoices();
  drawInbox();
  $('#chat-model-note').textContent = state.live ? ' 대화 내용은 답을 만들기 위해 OpenAI로 전달돼요.' : ' 지금은 로컬 데모라 공고 찾기만 답해요.';
  if (state.shared) $('.chat-note').append(sharedNote);
  if (needsProfile()) openProfile(); else show('home');
  drawChat();
  chatLog.scrollTop = chatLog.scrollHeight;
  drawCards();
  loadActivity();
  drawRuns();
  window.setInterval(refreshInbox,2500);
} catch (error) {status.textContent = error.message;}
delete document.body.dataset.loading;




async function refreshInbox(force) {
  if (busy) return;
  const before = state;
  try {
    const response = await fetch('/api/state');
    if (!response.ok) return;
    const next = await response.json();
    if (busy || before !== state) return;
    if (force !== true && next.chat.at(-1)?.id === state.chat.at(-1)?.id && next.answering === state.answering && next.runs.at(-1)?.id === state.runs.at(-1)?.id && next.date === state.date && JSON.stringify(next.officialSources) === JSON.stringify(state.officialSources) && JSON.stringify(next.activeWork) === JSON.stringify(state.activeWork) && next.nextOfficialAt === state.nextOfficialAt) return;
    state = next;
    drawEverything();
  } catch {
    // Keep the current view during a transient server restart.
  }
}
