import { createHash } from 'node:crypto';

// Static, escaped panels keep all report data out of executable JavaScript.
// The small client behavior only changes tabs. There are no remote assets.
function html(value) {
  return String(value).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[c]);
}

const number = n => n.toLocaleString('en-US');
const signed = n => (n > 0 ? '+' : '') + number(n);
const pad = n => String(n).padStart(2, '0');
const selected = active => `aria-selected="${active}" tabindex="${active ? 0 : -1}"`;
const shown = active => active ? '' : ' hidden';
const tone = delta => delta === 0 ? 'ok' : 'warn';

function summary(boundaries) {
  const first = boundaries[0], last = boundaries.at(-1);
  const cuts = boundaries.slice(1, -1).filter(b => b.delta !== 0);
  const errors = boundaries.filter(b => b.delta !== 0);
  const duration = last.observed - first.observed;
  const durationDelta = last.delta - first.delta;
  let headline = 'Every boundary aligns.';
  if (errors.length === 1 && cuts.length === 1) {
    headline = `Check the cut at frame ${cuts[0].frame}.`;
  } else if (errors.length) {
    headline = errors.length === 1 ? 'One boundary needs review.' :
      `${errors.length} boundaries need review.`;
  }

  const metrics = [
    ['Start', first.observed, first.delta],
    ['End', last.observed, last.delta],
    ['Duration', duration, durationDelta]
  ];
  return { headline, metrics: metrics.map(([name, count, diff]) => `
    <div><dt>${name}</dt><dd>${number(count)}</dd>
    <dd class="${tone(diff)}">${diff ? 'Δ ' + signed(diff) : 'Match'}</dd></div>`).join('') };
}

function boundaryName(b) {
  if (b.after == null) return 'Start';
  if (b.before == null) return 'End';
  return `${html(b.after)} → ${html(b.before)}`;
}

function scope(b, id, active) {
  const { frame, label, delta, expected, observed } = b;
  // Eight ruler divisions. Keep a full division free beyond either mark.
  const step = Math.max(1, Math.ceil(Math.abs(delta) / 3));
  const mark = 50 + 12.5 * delta / step;
  const offset = delta === 0 ? 'Aligned' :
    `${signed(delta)} sample${Math.abs(delta) === 1 ? '' : 's'}`;
  const micros = (Math.abs(delta) * 1000 / 48).toFixed(2);
  const timing = delta === 0 ? 'Same sample index' :
    `≈ ${micros} µs ${delta > 0 ? 'late' : 'early'}`;
  return `
  <section class="scope" role="tabpanel" id="${id}" aria-labelledby="tab-${id}"${shown(active)}>
    <div class="row"><span class="micro">${boundaryName(b)}</span><span>Frame ${frame}</span></div>
    <strong class="time">${html(label)}</strong>
    <div class="scope-plot ${tone(delta)}" style="--mark:${mark}%">
      <div class="row"><span>Expected</span><b>${number(expected)}</b></div>
      <div class="raster" aria-hidden="true"><i></i><i></i></div>
      <div class="row"><span>Delivered</span><b>${number(observed)}</b></div>
    </div>
    <div class="scale">${step} sample${step === 1 ? '' : 's'} per division</div>
    <div class="offset ${tone(delta)}"><b>${offset}</b><span>${timing}</span></div>
  </section>`;
}

function timeline(report, key) {
  const { boundaries: list, frames, mode } = report;
  const selectedIndex = Math.max(0, list.findIndex(b => b.delta !== 0));
  const amplitude = Math.max(1, ...list.map(b => Math.abs(b.delta)));
  const tracks = list.slice(0, -1).map((b, i) =>
    `<span style="flex:${list[i + 1].frame - b.frame}">${html(b.before)}</span>`
  ).join('');
  const tabs = list.map((b, i) => {
    const id = `${key}-cut-${i}`;
    const unit = Math.abs(b.delta) === 1 ? 'sample' : 'samples';
    const description = `${boundaryName(b)}, frame ${b.frame}, ${html(b.label)}, offset ${signed(b.delta)} ${unit}`;
    const position = `left:${100 * b.frame / frames}%;--shift:${-30 * b.delta / amplitude}px`;
    return `<button type="button" role="tab" class="marker ${tone(b.delta)}"
      id="tab-${id}" aria-controls="${id}" ${selected(i === selectedIndex)}
      aria-label="${description}" title="${description}" style="${position}">
      <span class="frame">${b.frame}</span><span class="flag">${signed(b.delta)}</span>
    </button>`;
  }).join('');
  const scopes = list.map((b, i) => scope(b, `${key}-cut-${i}`, i === selectedIndex)).join('');

  return `<div class="console">
    <div class="editor">
      <div class="row">
        <h2>Timeline</h2>
        <span class="spec">${frames} frames · 29.97 ${html(mode)} · 48 kHz</span>
      </div>
      <div class="tracks">
        <div class="axis" aria-hidden="true"><span>Frame</span><span>EDL</span><span>Δ smp</span></div>
        <div class="strip" style="--frames:${frames}">
          <div class="clips" aria-hidden="true">${tracks}</div>
          <div class="markers" role="tablist" aria-label="Inspect edit boundaries">${tabs}</div>
        </div>
      </div>
      <div class="legend"><span class="ok">On grid</span><span class="warn">Offset</span>
        <span>Δ in samples</span></div>
      <p class="hint">Select a marker or use <kbd>←</kbd> <kbd>→</kbd> to inspect a cut.</p>
    </div>
    <div class="scopes">${scopes}</div>
  </div>`;
}

function example({ note, report }, index) {
  const key = `case-${index}`;
  const { headline, metrics } = summary(report.boundaries);
  const aligned = report.decision === 'ALIGNED';
  return `<section id="${key}" role="tabpanel" aria-labelledby="tab-${key}"${shown(index === 0)}>
    <div class="lead">
      <div><div class="status micro ${aligned ? 'ok' : 'warn'}">${html(report.decision.replaceAll('_', ' '))}</div>
      <h1>${headline}</h1><p>${html(note)}</p></div>
      <div class="summary"><div class="micro">Delivered samples</div>
      <dl>${metrics}</dl></div>
    </div>
    ${timeline(report, key)}
  </section>`;
}

function receipts(evidence, pin, rules) {
  const fields = (name, value) => `<div class="field"><dt>${name}</dt><dd>${html(value)}</dd></div>`;
  const cards = rules.map((key, i) => {
    const item = evidence[key];
    return `<details>
      <summary><span>${pad(i + 1)}</span>${html(item.title)}</summary>
      <div class="text"><div class="micro">Search query</div><p>${html(item.query)}</p>
      <blockquote>${html(item.excerpt)}</blockquote>
      <dl>${fields('Receipt ID', item.receiptId)}${fields('Bundle SHA-256', item.bundleSha256)}</dl></div>
    </details>`;
  }).join('');
  return `<section class="proof">
    <h2>Knolo rule receipts</h2>
    <p>A receipt checks the rule lookup. The audit calculates each boundary separately.</p>
    ${cards}
    <details><summary><span>V5</span>Knowledge image pin</summary>
      <dl class="text">${fields('Image SHA-256', pin.sha256)}${fields('State root', pin.stateRoot)}</dl>
    </details>
  </section>`;
}

// Navigate each tab list independently. Revisiting a case preserves its cut.
function bindTabs() {
  for (const group of document.querySelectorAll('[role="tablist"]')) {
    const tabs = Array.from(group.querySelectorAll('[role="tab"]'));
    function activate(index) {
      for (const [i, tab] of tabs.entries()) {
        const active = i === index;
        tab.setAttribute('aria-selected', String(active));
        tab.tabIndex = active ? 0 : -1;
        document.getElementById(tab.getAttribute('aria-controls')).hidden = !active;
      }
      tabs[index].focus({ preventScroll: true });
    }
    tabs.forEach((tab, i) => {
      tab.addEventListener('click', () => activate(i));
      tab.addEventListener('keydown', event => {
        if (event.ctrlKey || event.altKey || event.metaKey) return;
        const n = tabs.length;
        const next = new Map([['ArrowLeft', (i + n - 1) % n], ['ArrowRight', (i + 1) % n],
          ['Home', 0], ['End', n - 1]]);
        if (!next.has(event.key)) return;
        event.preventDefault();
        activate(next.get(event.key));
      });
    });
  }
}

const style = `
:root {
  color-scheme: dark;
  --bg:#0d1115; --panel:#151c22; --edge:#2d3942; --muted:#a1b1bc;
  --fg:#f2f6f7; --ok:#61e0c3; --warn:#ffad70;
  --mono:ui-monospace,'SFMono-Regular',Consolas,'Liberation Mono',monospace;
}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,sans-serif;margin:0}
main,header{width:min(1096px,92%);margin:auto}
header,.row,.legend,.offset,.lead,.switch,.brand,.clips,.field,summary{display:flex;align-items:center}
header,.row,.offset,.lead{justify-content:space-between}
header{height:78px;border-bottom:1px solid var(--edge)}
.brand{font-size:21px;font-weight:700;letter-spacing:-.8px;gap:11px}
svg{color:var(--ok)}
.micro,.spec,.markers,.tracks,.scopes,.summary,.hint kbd,summary span,.field dd,.switch span{
  font-family:var(--mono);font-variant-numeric:tabular-nums
}
.micro{font-size:12px;line-height:1.3;letter-spacing:1.2px;text-transform:uppercase}
header .micro,.spec,.summary,p,.axis,.legend,.scope>.row,.scale,summary span,.field dt{color:var(--muted)}
.ok{color:var(--ok)}
.warn{color:var(--warn)}
h1,h2,p,dl,dd,blockquote{margin:0}
h1{font-size:clamp(29px,3.55vw,48px);line-height:1.13;letter-spacing:-.045em;margin:10px 0 12px}
h2{font-size:18px;font-weight:620;letter-spacing:-.4px}
button{background:none;color:inherit;font:inherit;cursor:pointer;border:none;padding:0}
:focus-visible{outline:2px solid white;outline-offset:3px}
.switch{gap:8px;margin-top:28px}
.switch button{
  flex:1 1 0;display:flex;align-items:center;gap:12px;padding:13px 16px;min-height:50px;
  text-align:left;color:var(--muted);line-height:1.3;font-size:14px;font-weight:550;
  border:1px solid var(--edge);border-radius:7px;overflow-wrap:anywhere
}
.switch span{font-size:12px;color:var(--muted)}
.switch button:hover,summary:hover{background:#1d272e;color:white}
.switch button[aria-selected=true]{border-color:#639d95;background:#182c2c;color:var(--fg)}
.switch button[aria-selected=true] span{color:var(--ok)}
.lead{gap:24px;margin:40px 0 32px}
.lead p{max-width:64ch;overflow-wrap:anywhere}
.status,.legend span{display:inline-flex;align-items:center;gap:8px}
.status:before,.legend span:is(.ok,.warn):before{content:"";width:7px;height:7px;background:currentColor}
.status.ok:before,.legend .ok:before{border-radius:50%}
.status.warn:before,.legend .warn:before{transform:rotate(45deg)}
.summary{flex:none;border-left:1px solid var(--edge);padding:4px 0 4px 28px;font-size:13px}
.summary .micro{margin-bottom:12px}
.summary dl{display:grid;grid-template-columns:repeat(3,1fr);gap:19px}
.summary dd:first-of-type{color:var(--fg);font-size:18px;letter-spacing:-.5px;margin:2px 0}
.console{
  display:grid;grid-template-columns:minmax(0,1fr) 33%;border:1px solid #34434d;
  border-radius:12px;background:var(--panel);overflow:hidden
}
.editor,.scopes{padding:24px 28px}
.spec{font-size:13px}
.tracks{position:relative;margin:24px 20px 0 70px;height:182px;font-size:12px}
.axis{position:absolute;left:-70px;top:0;height:100%}
.axis span{position:absolute;white-space:nowrap;line-height:20px}
.axis span:nth-child(2){top:47px}
.axis span:nth-child(3){top:119px}
.strip{position:relative;height:100%}
.strip:before,.strip:after,.marker:after{content:"";position:absolute;left:0;right:0}
.strip:before{top:23px;height:6px;background:linear-gradient(90deg,#788994 1px,transparent 1px) 0 0 / calc(100% / var(--frames)) 100%}
.strip:after{height:1px;top:129px;background:#50606a;box-shadow:0 -30px #27343e,0 30px #27343e}
.clips{height:40px;position:absolute;top:37px;width:100%;gap:0}
.clips span{
  color:#b8f7eb;display:grid;place-items:center;min-width:0;height:100%;overflow:hidden;
  background:#1e4945;border:1px solid #347468;border-radius:4px;letter-spacing:.5px
}
.clips span:nth-child(even){background:#203e44;border-color:#335962}
.markers{position:absolute;inset:0;z-index:1}
.marker{position:absolute;top:0;width:min(18%,46px);height:100%;transform:translateX(-50%);border-radius:6px}
.marker:after{width:1px;left:50%;top:21px;bottom:7px;background:#667782;opacity:.55}
.marker:hover:after,.marker[aria-selected=true]:after{opacity:1;background:currentColor}
.marker[aria-selected=true]:after{width:2px;transform:translateX(-1px)}
.frame,.flag{position:absolute;left:50%;transform:translateX(-50%);border-radius:4px}
.frame{top:0;color:var(--muted);font-weight:bold;padding:0 5px;line-height:20px}
.flag{top:calc(129px + var(--shift));transform:translate(-50%,-50%);background:#10171d;border:1px solid;
  min-width:27px;font-size:13px;font-weight:bold;line-height:23px;padding:0 5px;z-index:2}
.marker:is(:hover,[aria-selected=true]) :is(.frame,.flag){background:var(--ok);color:var(--bg);border-color:var(--ok)}
.marker.warn:is(:hover,[aria-selected=true]) :is(.frame,.flag){background:var(--warn);border-color:var(--warn)}
.legend{font-size:12px;gap:20px}
.legend span:last-child{margin-left:auto}
.hint{border-top:1px solid var(--edge);margin-top:17px;padding-top:14px;font-size:13px}
kbd{display:inline-block;background:#1e282e;border:1px solid #45565f;border-radius:4px;padding:0 5px;color:white}
.scopes{background:#11181e;border-left:1px solid var(--edge);display:flex;align-items:center}
.scope{width:100%;font-size:13px}
.time{display:block;font-size:clamp(29px,3vw,39px);line-height:1.3;letter-spacing:-1.5px;margin-top:6px;color:#fff}
.scope-plot{margin:22px 0 10px}
.scope-plot .row{font-size:14px}
.scope-plot .row:first-child{color:var(--fg)}
.scope-plot b{font-size:17px}
.raster{position:relative;height:66px;margin:8px 0;box-shadow:1px 0 #40505b;
  background:linear-gradient(#25333c,#25333c) center/100% 1px no-repeat,
  linear-gradient(90deg,#40505b 1px,transparent 1px) left/12.5% 100%}
.raster i{position:absolute;height:44%;width:3px;margin-left:-1px;background:currentColor}
.raster i:before{position:absolute;left:-4px;width:11px;height:5px;content:"";background:currentColor}
.raster i:first-child{left:50%;top:0;color:var(--fg)}
.raster i:last-child{left:var(--mark);bottom:0}
.raster i:last-child:before{bottom:0}
.scale{font-size:12px;text-align:center}
.offset{gap:8px;padding-top:16px;margin-top:20px;border-top:1px solid var(--edge);flex-wrap:wrap}
.offset b{font-size:17px}
.proof{margin:36px 0 56px}
.proof>p{font-size:14px;margin:6px 0 18px}
details{border-top:1px solid var(--edge)}
details:last-child{border-bottom:1px solid var(--edge)}
summary{gap:16px;cursor:pointer;padding:15px 4px;font-size:15px;font-weight:510;list-style:none;overflow-wrap:anywhere}
summary::-webkit-details-marker{display:none}
summary span{font-size:12px}
summary:after{content:"+";font:20px var(--mono);margin-left:auto;color:var(--ok)}
details[open] summary:after{content:"−"}
.text{padding:8px 34px 24px;overflow-wrap:anywhere;font-size:14px}
.text .micro{color:var(--ok)}
.text p{color:var(--fg);font-size:17px;margin:4px 0 12px}
blockquote{color:#bfccd3;padding:0 14px;border-left:2px solid #58766f;margin-bottom:20px;white-space:pre-line}
.field{align-items:baseline;gap:12px;margin:5px 0}
.field dt{flex:none;width:132px}
.field dd{font-size:13px;user-select:all;min-width:0}
@media(max-width:940px){
  .editor,.scopes{padding:20px}
  .console{grid-template-columns:minmax(0,1fr) 300px}
  .summary{padding-left:20px}
  .summary dl{gap:10px}
  .summary dd:first-of-type{font-size:16px}
}
@media(max-width:790px){
  .lead{align-items:stretch;flex-direction:column;gap:20px;margin:26px 0 18px}
  .console{grid-template-columns:1fr}
  .scopes{border-left:0;border-top:1px solid var(--edge)}
  .summary{border:0;padding:0}
  .summary .micro{font-size:11px;margin:0 0 6px}
  .summary dl div{border-left:1px solid var(--edge);padding-left:12px}
  .summary dl div:first-child{border:0;padding:0}
  .switch{align-items:stretch;gap:5px;margin-top:18px}
  .switch button{flex-direction:column;align-items:flex-start;gap:4px;padding:10px;line-height:1.2;font-size:13px}
  .field{display:block;margin-top:12px}
  .text{padding:6px 4px 20px}
  .time{font-size:32px}
  .hint{margin-top:12px;padding-top:10px}
}
@media(max-width:520px){
  header{height:60px}
  .brand{font-size:18px;gap:8px}
  header .micro{font-size:10px;letter-spacing:.4px}
  .editor,.scopes{padding:16px}
  .editor .row{align-items:flex-start;flex-direction:column;gap:3px}
  .tracks{margin:14px 18px 0 49px;font-size:11px}
  .axis{left:-49px}
  .legend{gap:12px}
  .legend span{gap:5px}
  .hint{font-size:12px}
  .lead p,.summary{font-size:13px}
  .scope-plot{margin-top:14px}
  .proof{margin-top:22px}
}
`;

export function renderPage({ cases, evidence, pin }) {
  if (!cases.length) throw new TypeError('Provide at least one synthetic edit.');
  for (const { report: r } of cases) {
    const list = r.boundaries;
    if (!['ALIGNED', 'REVIEW_AUDIO'].includes(r.decision) ||
        !Number.isSafeInteger(r.frames) || r.frames < 1 ||
        list.length !== 6 || list[0].frame !== 0 || list.at(-1).frame !== r.frames ||
        list.some((b, i) => ![b.frame, b.delta, b.observed, b.expected].every(Number.isSafeInteger) ||
          b.observed - b.expected !== b.delta || i > 0 && b.frame <= list[i - 1].frame) ||
        (r.decision === 'ALIGNED') !== list.every(b => b.delta === 0)) {
      throw new TypeError('The demo expects six ordered, comparable boundaries per edit.');
    }
  }
  const selectors = cases.map(({ name }, i) => `
    <button type="button" role="tab" id="tab-case-${i}" aria-controls="case-${i}" ${selected(i === 0)}>
      <span>${pad(i + 1)}</span>${html(name)}
    </button>`).join('');
  const rules = [...new Set(cases.flatMap(c => c.report.rules))];
  const script = `(${bindTabs.toString()})();`.replace(/\r\n?/g, '\n');
  const digest = createHash('sha256').update(script).digest('base64');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${digest}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Cut Witness · Edit alignment</title>
<style>${style}</style>
</head>
<body>
<header>
  <div class="brand">
    <svg width="32" height="28" viewBox="0 0 32 28" fill="none" aria-hidden="true">
      <path stroke="currentColor" stroke-width="2.6" d="M2 10v8m5-13v18m5-15v12m8-8v11m5-18v16m5-11v7"/>
      <path fill="#f3f7fa" d="M12 0h8l-3 5v22h-2V5Z"/>
    </svg>Cut Witness
  </div>
  <span class="micro">Synthetic edit · Offline</span>
</header>
<main>
  <div class="switch" role="tablist" aria-label="Synthetic edits">${selectors}</div>
  ${cases.map(example).join('')}
  ${receipts(evidence, pin, rules)}
</main>
<script>${script}</script>
</body>
</html>
`;
}
