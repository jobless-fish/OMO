const $ = selector => document.querySelector(selector);
const status = $('#status');
const profile = $('#profile');
const activity = $('#activity');
const labels = {recommended:'추천',hold:'보류',closed:'종료',silent:'알림 생략',approved:'승인',rejected:'거절',pending:'승인 대기',created:'작성',saved:'저장'};
let state;
let busy = false;
let startingBrief = '';
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
const option = (value,label = value) => '<option value="' + escape(value) + '">' + escape(label) + '</option>';
function show(tab) {
  $('#intro').dataset.view = tab;
  const page = {outo:'studio',welcome:'setup',profile:'setup'}[tab] || tab;
  for (const name of ['setup','home','notices','studio','portfolio','runs']) $('#' + name).hidden = name !== page;
  for (const button of document.querySelectorAll('[data-tab]')) {
    button.setAttribute('aria-current',button.dataset.tab === (tab === 'welcome' ? 'profile' : tab) ? 'page' : 'false');
  }
  $('#title').textContent = {welcome:'반가워요, ORBIT이에요',profile:'내 정보',home:'One More Orbit',notices:'OppO · 기회 탐색',studio:'ObsiO · 아이디어 추천',outo:'OutO · 제작 도우미',portfolio:'Orbit Log',runs:'에이전트 실행 기록'}[tab];
  $('#subtitle').textContent = {welcome:'몇 가지만 알려주시면 나에게 맞는 공고와 아이디어를 준비할게요. 언제든 고칠 수 있어요.',profile:'바꾼 내용은 다음 추천과 아이디어부터 반영돼요.',home:'OMO가 내 목표에 맞는 공고를 찾고, 아이디어를 제출용 초안으로 발전시키는 데 도움을 줘요.',notices:'공고를 분야와 접수 상태별로 찾아보세요.',studio:'공고를 고르고 아이디어를 받아보세요. 마음에 드는 제안은 오토에게 넘길 수 있어요.',outo:'선택한 아이디어의 초안을 수정하고 Orbit Log에 저장합니다.',portfolio:'본인이 맡은 역할과 결과를 기록하고 초안을 검토하세요.',runs:'공고 원문, 판단 이유, 도구 호출과 승인 결과를 확인합니다.'}[tab];
}
const needsProfile = () => state.profileReady === false;
function openProfile() {
  const first = needsProfile();
  status.textContent = '';
  profile.reset();
  if (!first) for (const [key,value] of Object.entries(state.profile)) profile.elements[key].value = value;
  profile.elements.birthYear.max = state.date.slice(0,4);
  profile.hidden = false;
  $('#setup-next').hidden = true;
  $('#profile-save').textContent = first ? '저장하고 시작하기' : '추천 조건 저장';
  $('#profile-cancel').textContent = first ? '나중에 입력할게요' : '취소';
  $('#privacy-note').textContent = '입력한 정보는 이 컴퓨터에 저장돼요.' + (state.live ? ' 추천과 아이디어를 만들 때 AI 모델(OpenAI)에도 전달돼요.' : '');
  show(first ? 'welcome' : 'profile');
  window.scrollTo(0,0);
  (profile.querySelector('[name=goal]:checked') || profile.querySelector('[name=goal]'))?.focus({preventScroll:true});
}
const fitsGoal = item => item.skills.includes(state.profile.goal) || currentDecision(item)?.status === 'recommended';
function drawNextSteps() {
  const count = state.notices.filter(item => visibleInCatalog(item) && fitsGoal(item) && ['open','upcoming'].includes(intakeStatus(item))).length;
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
  return (!item.officialSource && !saved?.automatic) || currentDecision(item)?.status === 'recommended';
}
function daysRemaining(item) {
  if (!item.closes || item.scheduleConflict || item.closes < state.date) return '';
  const days = Math.round((Date.parse(item.closes) - Date.parse(state.date)) / 86400000);
  return days ? 'D-' + days : '오늘 마감';
}

const confirmMarkup = decision => decision.confirm?.length ? '<p class="secondary">지원 전 직접 확인 · ' + escape(decision.confirm.join(', ')) + '</p>' : '';
function scheduleMarkup(item) {
  const apply = item.opens && item.closes ? item.opens + ' ~ ' + item.closes + (item.closesTime ? ' ' + item.closesTime + ' KST' : '') : '미확인';
  return '<dl class="notice-dates"><div><dt>접수 기간</dt><dd>' + escape(apply) +
    '</dd></div><div><dt>활동 일정</dt><dd>' + escape(item.activitySchedule || '미확인') + '</dd></div></dl>';
}
const clock = value => new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value));
const fullTime = value => new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value));

function drawAgent() {
  const work = state.activeWork;
  const watching = state.officialSources.filter(source => source.status === 'collecting');
  const orbit = work ? ({ideas:'obsio',production:'outo',portfolio:'outo'}[work.kind] || 'oppo') : watching.length ? 'oppo' : 'idle';
  const intro = $('#intro');
  if (intro.dataset.orbit !== orbit) intro.dataset.orbit = orbit;
  for (const step of $('.orbit-route').children) step.classList.toggle('is-active',step.classList.contains(orbit));
  const next = state.nextOfficialAt ? '다음 확인 ' + clock(state.nextOfficialAt) + ' KST' : '';
  const headline = work ? (({portfolio:'포트폴리오 작성 중',ideas:'옵시오가 경험 연결 중',production:'오토가 초안 제작 중'}[work.kind] || 'Deep Agents 판단 중'))
    : watching.length ? '오포가 공고 확인 중' : needsProfile() ? '내 정보를 기다리는 중' : state.officialEnabled ? '오포 자동 감시 중' : '로컬 데모';
  const detail = work?.title || (watching.length ? watching.map(source=>source.name).join(' · ') : next);
  $('#setup-reminder').hidden = !needsProfile();
  $('#hero-context').innerHTML = needsProfile() ? '' : '<span>목표 <strong>' + escape(state.profile.goal) + '</strong></span><span>주당 ' + escape(state.profile.hours) + '시간</span>';
  $('#profile-summary').innerHTML = needsProfile() ? '<dt>아직 입력하지 않았어요</dt>' : [
    ['키울 역량',state.profile.goal],['현재 상태',state.profile.role],['주당 시간',state.profile.hours + '시간'],
    ['출생 연도',state.profile.birthYear || '입력 안 함'],['국적',{KR:'대한민국',OTHER:'그 외'}[state.profile.nationality] || '입력 안 함'],
    ['전공 계열',{STEM:'이공계',OTHER:'그 외'}[state.profile.major] || '입력 안 함'],
  ].map(([name,value]) => '<div><dt>' + name + '</dt><dd>' + escape(value) + '</dd></div>').join('');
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
    const action = ({portfolio:'활동 기록으로 초안을 작성했어요',ideas:'공고에 맞는 아이디어를 준비했어요',production:'선택한 아이디어의 제작 초안을 작성했어요'}[lastModel.kind] || '공고와 프로필을 읽었어요');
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
    return decision?.automatic && decision.status === 'recommended';
  });
  $('#recommendation-count').textContent = recommendations.length + '건';
  $('#auto-recommendations').innerHTML = recommendations.map(item => {
    const decision = currentDecision(item);
    return '<article class="auto-card"><p class="tag"><span class="persona oppo">OMO ⚡</span>' + escape(item.organization) + (daysRemaining(item) ? ' · ' + escape(daysRemaining(item)) : '') + '</p><h3>' + escape(item.title) + '</h3><p class="agent-detail">' +
      escape(decision.detail || decision.reason) + '</p>' + scheduleMarkup(item) + '<p>첫 행동 · ' + escape(decision.action) +
      '</p>' + confirmMarkup(decision) + '<div class="actions"><a href="' + escape(item.source) + '" target="_blank" rel="noopener">공식 공고</a>' +
      '<button class="primary" data-studio="' + item.id + '">옵시오에게 넘기기</button><button data-activity="' + item.id + '">활동 기록</button></div></article>';
  }).join('') || '<div class="inbox-empty"><span class="empty-mark" aria-hidden="true">⌕</span><div><strong>지금은 추천할 새 공고가 없어요</strong><p>목표와 지원 조건이 맞는 공고를 찾으면 여기에 표시합니다.</p><button type="button" class="text-button" data-edit-profile>내 목표 확인</button></div></div>';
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
    .filter(item => visibleInCatalog(item) || state.drafts[item.id] || item.id === selectedActivity)
    .concat(state.activities || []).map(item => option(item.id,item.title)).join('') + option('own','목록에 없는 활동 직접 입력');
  if (selectedActivity) activityChoice.value = selectedActivity;
  const field = $('#filter');
  const selectedField = field.value;
  field.innerHTML = option('','전체') + [...new Set(state.notices.filter(visibleInCatalog).map(item => item.field))].map(value => option(value)).join('');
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
    .filter(item => visibleInCatalog(item) && inWindow(item) && (!field || item.field === field) && (!recommendedOnly || isRecommended(item)) && (!goalOnly || fitsGoal(item)))
    .sort((a,b) => Number(isRecommended(b)) - Number(isRecommended(a)) || Number(fitsGoal(b)) - Number(fitsGoal(a)));
  $('#notice-count').textContent = list.length + '개';
  $('#cards').innerHTML = list.map(item => {
    const decision = currentDecision(item);
    const intake = intakeStatus(item);
    const timing = {closed:'종료 공고', unverified:'일정 확인 필요', upcoming:'접수 예정 ' + item.opens, open:'접수 중 · ' + item.closes + ' 마감'}[intake];
    return `<article class="card"><p class="tag">${escape(item.field)} · ${escape(timing)}</p>
      <h3>${escape(item.title)}</h3><p class="secondary">${escape(item.organization)}</p><p>${escape(item.summary)}</p>
      ${item.officialSource ? scheduleMarkup(item) : ''}
      <p class="secondary">연결 역량 · ${escape(item.skills.join(', '))}</p>
      ${decision ? `<div class="result"><strong>${decision.historical ? '과거 공고 재생 · ' : ''}${labels[decision.status]}</strong>
      <p>${escape(decision.reason)}</p>${decision.action ? '<p>첫 행동 · ' + escape(decision.action) + '</p>' : ''}${confirmMarkup(decision)}
      ${decision.detail && decision.detail !== decision.reason ? '<p class="agent-detail">' + escape(decision.detail) + '</p>' : ''}
      <details class="evidence"><summary>공고 근거</summary><blockquote>${escape(item.evidence)}</blockquote></details></div>` : ''}
      <div class="actions"><a href="${escape(item.source)}" target="_blank" rel="noopener">공식 공고</a>
      <button data-review="${item.id}">판단 요청</button><button data-studio="${item.id}">옵시오에게 넘기기</button>
      ${item.id === 'festival' ? '<button data-review="festival" data-historical="true">과거 사례 재생</button>' : ''}
      ${decision?.status === 'recommended' ? '<button data-activity="' + item.id + '">활동 기록</button>' : ''}</div></article>`;
  }).join('') || '<p>현재 조건에 표시할 공고가 없습니다.</p>';
}
const studioChoice = $('#studio-notice');
function loadStudio(id = studioChoice.value) {
  studioChoice.innerHTML = state.notices.filter(item => visibleInCatalog(item) || state.projects[item.id] || item.id === id)
    .map(item => option(item.id,item.title)).join('');
  if (id) studioChoice.value = id;
  $('#studio-brief').value = startingBrief || state.projects[studioChoice.value]?.brief || '';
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
  $('#studio-source').innerHTML = notice ? '<a href="' + escape(notice.source) + '" target="_blank" rel="noopener">공식 공고 보기</a>' : '';
  $('#studio-ideas').innerHTML = (project?.ideas || []).slice(0,2).map(idea =>
    '<article class="idea-card"><h3>' + escape(idea.title) + '</h3><p>' + escape(idea.pitch) + '</p><dl><dt>공고와 연결</dt><dd>' + escape(idea.fit) +
    '</dd><dt>만들 결과물</dt><dd>' + escape(idea.deliverable) + '</dd>' + (idea.experience ? '<dt>활용한 경험</dt><dd>' + escape(idea.experience.title) + (idea.experience.use ? '<br>' + escape(idea.experience.use) : '') + '</dd>' : '') + '</dl><button type="button" data-idea="' + idea.id +
    '">오토에게 넘기기</button></article>').join('');
  const draft = project?.draft;
  $('#studio-draft').innerHTML = !draft ? '<div class="inbox-empty"><p>아이디어를 고르면 제출물에 활용할 초안과 제작 순서를 준비합니다.</p></div>' :
    '<h3>' + escape(draft.title) + '</h3><p class="secondary">' + (draft.saved ? '오토가 Orbit Log에 기록했어. 수정한 내용은 다시 저장할 수 있어.' : '오토가 초안을 준비했어. 검토하고 저장하면 Orbit Log에 기록할게.') + '</p>' +
    '<label>제작 초안<textarea id="studio-text" maxlength="12000">' + escape(draft.text) + '</textarea></label>' +
    '<div class="actions"><button type="button" class="primary" id="studio-save">초안 저장</button>' +
    (draft.saved ? '<a href="/production-export/' + id + '">Markdown 다운로드</a><button type="button" class="text-button" data-jump="portfolio">Orbit Log 보기</button>' : '') + '</div>';
}
function drawArchive() {
  const items = state.archive || [];
  $('#archive-count').textContent = items.length + '건';
  $('#archive-list').innerHTML = items.map(item=>'<details class="archive-item"><summary><span class="persona outo">' + (item.kind === 'production' ? '제작물' : '포트폴리오') +
    '</span> <strong>' + escape(item.title) + '</strong>' + (item.demo ? ' · 데모' : '') + '</summary><pre>' + escape(item.text) + '</pre></details>').join('') ||
    '<p class="secondary">오토에게 만든 결과물을 저장하거나 활동 기록을 승인하면 여기에 모입니다.</p>';
}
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
    if (['ideas','production','save-production'].includes(path)) { drawStudio(); drawArchive(); drawAgent(); }
    drawRuns();
    if (path === 'review-all') {
      const batchId = state.runs.at(-1).batchId;
      const batch = state.runs.filter(run => run.batchId === batchId);
      const count = value => batch.filter(run => run.status === value).length;
      status.textContent = batch.length + '건 검토 · 새 추천 ' + count('recommended') + '건 · 보류 '
        + count('hold') + '건 · 종료 ' + count('closed') + '건 · 알림 생략 ' + count('silent') + '건';
    } else {
      status.textContent = path === 'review' ? state.runs.at(-1).reason : ({ideas:'옵시오가 아이디어 두 가지를 준비했어요.',production:'오토가 편집할 제작 초안을 만들었어요.', 'save-production':'제작물을 Orbit Log에 기록했어요.',profile:'내 정보를 저장했어요. 다음 추천과 아이디어부터 반영할게요.'}[path] || '반영했습니다.');
    }
    return true;
  } catch (error) {
    status.textContent = error.message;
    return false;
  } finally {
    busy = false;
    buttons.forEach(button => button.disabled = false);
  }
}
document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  const {tab, review, historical, decision, activity:activityId, studio, idea, start} = button.dataset;
  const destination = tab || button.dataset.jump;
  if (destination === 'profile') {
    if (state) openProfile();
  } else if (destination) {
    show(destination);
    if (destination === 'studio' || destination === 'outo') loadStudio();
    if (destination === 'portfolio') drawArchive();
    window.scrollTo(0,0);
    if (destination === 'outo') $('#production-title').focus();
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
    if (start === 'idea') $('#start-brief').focus();
  }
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
$('#start-idea').addEventListener('submit', event => {
  event.preventDefault();
  const input = $('#start-brief');
  const brief = input.value.trim();
  if (!brief) {
    input.value = '';
    input.reportValidity();
    return;
  }
  if (!state) {
    status.textContent = '공고를 불러오는 중이에요. 잠시 후 다시 시도해 주세요.';
    return;
  }
  startingBrief = brief;
  show('studio');
  loadStudio();
  studioChoice.focus();
});
studioChoice.addEventListener('change', () => {
  if (startingBrief) startingBrief = $('#studio-brief').value;
  loadStudio();
});
$('#studio-generate').addEventListener('click', async () => {
  const saved = await send('ideas',{id:studioChoice.value,brief:$('#studio-brief').value,demo:$('#studio-demo').checked});
  if (saved) startingBrief = '';
});
$('#review-all').addEventListener('click',() => send('review-all',{}));
$('#recommended-only').addEventListener('change',drawCards);
$('#goal-only').addEventListener('change',drawCards);
profile.addEventListener('submit',async event => {
  event.preventDefault();
  const first = needsProfile();
  if (!await send('profile',Object.fromEntries(new FormData(profile)))) return;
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
$('#window-filter').addEventListener('change',drawCards);
try {
  const response = await fetch('/api/state');
  if (!response.ok) throw new Error('서버 상태를 읽지 못했습니다.');
  state = await response.json();
  $('#mode').textContent = state.live ? 'Deep Agents 실행' : '로컬 데모';
  refreshChoices();
  drawInbox();
  if (needsProfile()) openProfile(); else show('home');
  drawCards();
  loadActivity();
  drawRuns();
  window.setInterval(refreshInbox,2500);
} catch (error) {status.textContent = error.message;}




async function refreshInbox() {
  if (busy) return;
  const before = state;
  try {
    const response = await fetch('/api/state');
    if (!response.ok) return;
    const next = await response.json();
    if (busy || before !== state) return;
    if (next.runs.at(-1)?.id === state.runs.at(-1)?.id && next.date === state.date && JSON.stringify(next.officialSources) === JSON.stringify(state.officialSources) && JSON.stringify(next.activeWork) === JSON.stringify(state.activeWork) && next.nextOfficialAt === state.nextOfficialAt) return;
    state = next;
    refreshChoices();
    drawInbox();
    drawCards();
    drawRuns();
  } catch {
    // Keep the current view during a transient server restart.
  }
}
