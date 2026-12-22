// 재현할 때만 node --import로 먼저 불러옵니다. 시계를 REPLAY_AT에서 시작하고, 공식 공고 사이트에는 접속하지 않습니다.
// 마감이 지난 공고도 저장해 둔 원문과 그때의 날짜로 다시 판단할 수 있게 하려는 것이며, 앱은 이 파일을 쓰지 않습니다.
const RealDate = Date;
const offset = RealDate.parse(process.env.REPLAY_AT) - RealDate.now();
if (Number.isNaN(offset)) throw new Error('REPLAY_AT에 재현할 시각을 적어 주세요.');
globalThis.Date = class extends RealDate {
  constructor(...input) { if (input.length) super(...input); else super(RealDate.now() + offset); }
  static now() { return RealDate.now() + offset; }
};
const {officialSources} = await import('./official.mjs');
const sites = new Set(officialSources.map(source => new URL(source.url).host));
const realFetch = globalThis.fetch;
globalThis.fetch = (input,init) => sites.has(new URL(input.url || input).host)
  ? Promise.reject(Object.assign(new Error('저장한 공고로 재현 중입니다.'),{code:'REPLAY_OFFLINE'})) : realFetch(input,init);
