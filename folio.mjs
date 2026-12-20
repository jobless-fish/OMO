// The portfolio ORBIT puts together: three plain layouts over the same approved records.
export const folioStyles = ['statement','list','case'];
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));

// An approved record is Markdown with one heading per part. Its words are copied, never rewritten.
export function recordSections(text) {
  const sections = [];
  for (const line of text.split('\n')) {
    const heading = line.match(/^#{2,4}\s+(.*)/);
    if (heading) sections.push({name:heading[1].trim(),lines:[]});
    else if (line.trim() && !/^#\s/.test(line)) {
      if (!sections.length) sections.push({name:'내용',lines:[]});
      sections.at(-1).lines.push(line.replace(/^\s*[-*]\s+/,'').trim());
    }
  }
  return sections.filter(section => section.lines.length);
}

// Figures are the easiest thing to make up and the most harmful in a portfolio.
export function inventedNumbers(written,sources) {
  const known = new Set(sources.join('\n').match(/\d+/g) || []);
  return [...new Set((written.join('\n').match(/\d+/g) || []).filter(number => !known.has(number)))];
}

export function folioMarkdown(folio) {
  return [
    folio.name && '# ' + folio.name, folio.contact,
    (folio.name ? '## ' : '# ') + folio.headline, folio.intro,
    '## 활동',
    ...folio.projects.flatMap(project => ['### ' + project.title,project.summary,...project.sections.map(section => '**' + section.name + '**\n' + section.lines.map(line => '- ' + line).join('\n'))]),
    ...(folio.plans.length ? ['## 준비 중인 기획',folio.plans.map(plan => '- ' + plan.title + (plan.notice ? ' (' + plan.notice + ')' : '')).join('\n')] : []),
  ].filter(Boolean).join('\n\n');
}

const css = `
@page{size:A4;margin:18mm 16mm}
*{box-sizing:border-box}
body{margin:0;background:#fff;color:#17171c;letter-spacing:.012em;font:16px/1.7 "Pretendard Variable",Pretendard,"Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;word-break:keep-all;overflow-wrap:anywhere;-webkit-print-color-adjust:exact;print-color-adjust:exact}
main{max-width:920px;margin:0 auto;padding:clamp(28px,6vw,72px) clamp(20px,5vw,56px)}
p,h1,h2,h3,ul,dl,dd{margin:0;padding:0}
ul{list-style:none}
header{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 24px;margin-bottom:clamp(36px,7vw,76px);font-size:15px}
header strong{font-weight:700}
h1{max-width:17em;font-size:clamp(28px,5vw,46px);font-weight:700;line-height:1.32;letter-spacing:-.012em;text-wrap:balance}
.intro p{max-width:38em;margin-top:22px;color:#4b4b55}
h2{margin:clamp(44px,7vw,76px) 0 0;padding-bottom:12px;border-bottom:1px solid #17171c;font-size:15px;font-weight:700}
h3{font-size:22px;font-weight:700;line-height:1.4;letter-spacing:0}
article{padding:30px 0;border-bottom:1px solid #dcdce2;break-inside:avoid}
article .summary{margin-top:8px;color:#4b4b55}
dl{display:grid;gap:14px}
dt{font-size:13px;font-weight:700;color:#6a6a76}
.plans li{display:flex;flex-wrap:wrap;justify-content:space-between;gap:2px 24px;padding:14px 0;border-bottom:1px solid #dcdce2}
.plans span{color:#6a6a76;font-size:14px}
.statement article dl{grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:18px 24px;margin-top:22px}
.list main{max-width:980px}
.list h1{font-size:clamp(24px,3.6vw,34px)}
.list header{margin-bottom:34px}
.list article{padding:22px 0}
.list article dl{margin-top:16px;gap:8px}
.list h3{font-size:18px}
.case h1{font-size:clamp(26px,4.2vw,40px)}
@media(min-width:640px){
.list section:not(.intro){display:grid;grid-template-columns:150px minmax(0,1fr);gap:0 32px;margin-top:56px;border-top:1px solid #17171c}
.list section:not(.intro) h2{grid-row:1/99;margin:0;padding:22px 0 0;border:0}
.list article:last-child,.list .plans li:last-child{border-bottom:0}
.list dl div{display:grid;grid-template-columns:104px minmax(0,1fr);gap:16px}
.list dt{padding-top:3px}
.case .intro{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:40px;align-items:end}
.case .intro p{margin:0}
.case article{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.25fr);gap:40px;padding:40px 0}
}
@media(max-width:639px){.case article dl,.case .intro p{margin-top:18px}}
@media print{main{max-width:none;padding:0}h2{margin-top:34px;break-after:avoid}.list section:not(.intro){margin-top:34px}header{margin-bottom:34px}}
`;

// fonts: style rules for the typeface, or nothing to link the app's own copy.
export function folioPage(folio,style = folio.style,fonts) {
  const look = folioStyles.includes(style) ? style : 'statement';
  return '<!doctype html>\n<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + escape((folio.name ? folio.name + ' ' : '') + '포트폴리오') + '</title>' + (fonts === undefined ? '<link rel="stylesheet" href="/fonts/pretendard.css">' : '') + '<style>' + (fonts || '') + css + '</style></head><body class="' + look + '"><main>' +
    (folio.name || folio.contact ? '<header><strong>' + escape(folio.name) + '</strong><span>' + escape(folio.contact) + '</span></header>' : '') +
    '<section class="intro"><h1>' + escape(folio.headline) + '</h1><p>' + escape(folio.intro) + '</p></section>' +
    '<section><h2>활동</h2>' + folio.projects.map(project => '<article><div><h3>' + escape(project.title) + '</h3><p class="summary">' + escape(project.summary) + '</p></div><dl>' +
      project.sections.map(section => '<div><dt>' + escape(section.name) + '</dt><dd><ul>' + section.lines.map(line => '<li>' + escape(line) + '</li>').join('') + '</ul></dd></div>').join('') + '</dl></article>').join('') + '</section>' +
    (folio.plans.length ? '<section class="plans"><h2>준비 중인 기획</h2><ul>' + folio.plans.map(plan => '<li><strong>' + escape(plan.title) + '</strong><span>' + escape(plan.notice) + '</span></li>').join('') + '</ul></section>' : '') +
    '</main></body></html>\n';
}
