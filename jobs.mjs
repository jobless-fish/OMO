// Job postings come with structured fields (duties, education, employment type), so fixed rules judge them without a model.
const goalDuties = {
  개발:['정보통신'],
  기획:['사업관리','경영·회계·사무','문화·예술·디자인·방송'],
  협업:['사업관리','경영·회계·사무'],
  글쓰기:['문화·예술·디자인·방송'], 편집:['문화·예술·디자인·방송','인쇄·목재·가구·공예'],
  디자인:['문화·예술·디자인·방송'], 영상:['문화·예술·디자인·방송'], 사진:['문화·예술·디자인·방송'], 미술:['문화·예술·디자인·방송'],
  교육:['교육·자연·사회과학'],
  소통:['사회복지·종교','영업판매','경영·회계·사무'],
  환경:['환경·에너지·안전'],
};
export const goalsForDuties = duties => Object.keys(goalDuties).filter(goal => goalDuties[goal].some(duty => duties.includes(duty)));
export const isIntern = job => /인턴/.test(job.type);
const isRegular = job => /(?<!비)정규직/.test(job.type);
export const hasEmployment = (job,employment) => employment === 'intern' ? isIntern(job) : employment === 'regular' ? isRegular(job) : true;

export function shortRegion(region) {
  const places = region.split(',');
  return places.length > 2 ? places[0] + ' 외 ' + (places.length - 1) + '곳' : region;
}

// The user's own words decide between jobs and contests. The chat model only fills in what the words leave open.
export function askedFor(message) {
  const text = message.replace(/[가-힣]+\s*(?:말고|빼고|제외하고)/g,' ');
  const intern = /인턴/.test(text), regular = /(?<!비)정규직/.test(text), job = /채용|취업|취직|일자리|입사|신입/.test(text);
  if (intern || regular || job) return {kind:'job',employment:intern && !regular && !job ? 'intern' : regular && !intern ? 'regular' : undefined};
  return /공고|공모|대회|해커톤|대외\s*활동|서포터즈|봉사/.test(text) ? {kind:'activity'} : undefined;
}

// Names of hospitals and disability agencies would otherwise look like a restriction on who may apply.
const withoutAgency = title => title.replace(/^\s*\[[^\]]*(?:병원|공단|요양원|개발원|공사)[^\]]*\]/,'').replace(/한국장애인\S*|\S*발달장애인\S*|보훈(?:병원|요양원|복지의료공단)/g,'');
const restrictedTitle = /장애|보훈|취업지원\s*대상|고령|제한\s*경쟁|제한\s*채용|경력\s*경쟁/;
const restrictedText = /장애인\s*(?:만|제한|에 한|으로 등록|등록증|고용촉진)|(?:취업지원대상자|보훈대상자)[^\n]{0,20}(?:만|제한|에 한)/;
const labour = /일용|단기\s*노무|작업원|업무보조원|현장\s*근로자|조공|운전직|미화|경비직/;

export function evaluateJob({title,eligibility,job},profile,date) {
  const hold = reason => ({status:'hold',reason});
  const silent = reason => ({status:'silent',reason});
  if (labour.test(title)) return silent('단기 노무·현장 보조 채용이라 추천에서 뺐습니다.');
  const duty = (goalDuties[profile.goal] || []).find(item => job.duties.includes(item));
  if (!duty) return silent('채용 직무에서 현재 목표와 연결되는 분야를 찾지 못했습니다.');
  const text = eligibility || '';
  if (restrictedTitle.test(withoutAgency(title))) return hold('지원 대상이 따로 정해진 제한 채용입니다.');
  if (restrictedText.test(text)) return hold('지원 대상이 정해진 전형이 있어 원문 확인이 필요합니다.');
  // A posting that fills many kinds of posts at once lists them all, which says little about any one of them.
  if (job.duties.length > 3) return hold('여러 직무를 한꺼번에 뽑는 공고라 ' + duty + ' 자리가 있는지 원문 확인이 필요합니다.');
  if (!/신입/.test(job.career)) return hold('경력직 채용입니다.');
  if (!text) return hold('응시자격을 확인하지 못했습니다.');

  const student = ['대학생','대학원생'].includes(profile.role);
  const accepted = job.education.some(level => /무관|중졸/.test(level) || (level === '고졸' && student) || (/^대졸/.test(level) && profile.role === '대학원생'));
  if (!accepted) return hold('학력 조건(' + job.education.join(', ') + ')을 프로필로 확인할 수 없습니다.');
  if (/국적/.test(text) && profile.nationality !== 'KR') return hold('국적 조건을 프로필에서 확인할 수 없습니다.');
  if (/자격증|면허|기능사|산업기사|전문의/.test(text)) return hold('자격증이나 면허 조건이 있어 원문 확인이 필요합니다.');
  if (/경력(?:이|을)?\s*(?:있는|보유|\d+년|자\b)|경력자/.test(text)) return hold('경력 조건이 있어 원문 확인이 필요합니다.');
  if (/거주자|거주하는|주민등록상/.test(text)) return hold('거주 지역 조건이 있어 원문 확인이 필요합니다.');
  if (student && /재학\s*(?:생|중)[^\n]{0,12}(?:제외|불가)|수강\s*불가/.test(text)) return hold('재학 중에는 지원하기 어려운 조건이 있습니다.');
  if (profile.role === '직장인' && /미취업|취업자/.test(text)) return hold('취업 중이면 지원하기 어려운 조건이 있습니다.');

  const range = text.match(/(\d{2})\s*세\s*이상\s*[~,]?\s*(?:만\s*)?(\d{2})\s*세\s*이하/);
  const limit = text.match(/(\d{2})\s*세\s*이하/);
  const [from,to] = range ? [+range[1],+range[2]] : limit ? [0,+limit[1]] : isIntern(job) ? [15,34] : [];
  if (to) {
    if (!profile.birthYear) return hold('나이 조건(만 ' + (from ? from + '~' : '') + to + '세' + (from ? '' : ' 이하') + ')이 있어요. 내 정보에 출생 연도를 넣으면 확인할 수 있어요.');
    const age = Number(date.slice(0,4)) - profile.birthYear;
    if (age < from || age - 1 > to) return hold('나이 조건(만 ' + (from ? from + '~' : '') + to + '세)에 맞지 않습니다.');
    if (age - 1 < from || age > to) return hold('나이 조건의 경계라 생일까지 확인해야 합니다.');
  }
  if (/(?:지원|응시)\s*자격은?[^\n]{0,30}(?:공고문|첨부)|(?:공고문|첨부\s*파일)[^\n]{0,20}(?:참고|참조|제시한|확인)/.test(text)) return hold('자세한 응시자격이 첨부 공고문에만 있어 원문 확인이 필요합니다.');

  const confirm = ['마감일 접수 종료 시각','근무지(' + shortRegion(job.region) + ')로 출근할 수 있는지',
    /병역/.test(text) && '병역 조건', /결격/.test(text) && '임용 결격사유가 없는지',
    (job.education.length > 1 || /졸업|학위/.test(text)) && '지원할 분야의 학력 조건', /미취업|취업자/.test(text) && '미취업 조건',
    !to && /\d{2}\s*세/.test(text) && '나이 조건', /전일|풀타임|09:00/.test(text) && '전일 근무가 가능한지'].filter(Boolean);
  return {status:'recommended',reason:'채용 직무(' + duty + ')가 목표와 맞고, 프로필로 확인할 수 있는 조건도 맞아요.',action:'공고 원문에서 직무 설명과 지원서 양식 확인하기',confirm};
}
