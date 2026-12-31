import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { examples } from '../lib/examples.mjs';
import { catalog, keys } from '../lib/rules.mjs';
import { renderPage } from '../lib/view.mjs';

function data() {
  const evidence = Object.fromEntries(keys.map(key => [key, {
    ...catalog[key], excerpt: 'demo text', receiptId: 'id-' + key, bundleSha256: 'bundle-' + key
  }]));
  return { cases: examples(), evidence, pin: { sha256: 'image-pin', stateRoot: 'state-root' } };
}

function scriptOf(page) {
  return page.match(/<script>([\s\S]*?)<\/script>/)[1];
}

test('the first visible cut explains the slip even with matching endpoints', () => {
  const page = renderPage(data());
  assert.match(page, /aria-controls="case-0-cut-2" aria-selected="true" tabindex="0"/);
  const panel = page.split('id="case-0-cut-2"')[1].split('</section>')[0];
  assert.match(panel, /00:01:00;18[\s\S]*51,251[\s\S]*51,252[\s\S]*20\.83 µs late/);
  assert.match(page, /Duration<\/dt><dd>128,128<\/dd>\s*<dd class="ok">Match/);
  assert.match(page, /Duration<\/dt><dd>128,130<\/dd>\s*<dd class="warn">Δ \+2/);
  assert.equal((page.match(/<button type="button" role="tab"/g) ?? []).length, 21);
  const ids = [...page.matchAll(/ id="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const [, ref] of page.matchAll(/aria-(?:controls|labelledby)="([^"]+)"/g)) {
    assert.ok(ids.includes(ref), ref);
  }
  for (const key of keys) {
    assert.ok(page.includes('id-' + key) && page.includes('bundle-' + key));
  }
  assert.ok(page.includes('state-root') && page.includes('image-pin'));
});

test('treats all public text as data, excludes unrelated fields and pins the offline script', () => {
  const input = data();
  input.cases[0].name = 'Preview & "mix"';
  input.cases[0].report.boundaries[2].before = '" onclick="<fake>';
  input.evidence.phase.excerpt = '</script><span>surprise</span>';
  input.evidence.phase.raw = 'unrelated metadata';
  const page = renderPage(input);
  assert.ok(page.includes('Preview &amp; &quot;mix&quot;'));
  assert.ok(page.includes('&quot; onclick=&quot;&lt;fake&gt;'));
  assert.ok(page.includes('&lt;/script&gt;&lt;span&gt;surprise&lt;/span&gt;'));
  assert.doesNotMatch(page, /unrelated metadata|<fake>|<span>surprise|\b(src|href)=|url\(/);
  assert.ok(page.includes("default-src 'none'"));
  const digest = createHash('sha256').update(scriptOf(page)).digest('base64');
  assert.ok(page.includes("script-src 'sha256-" + digest + "'"));
  assert.equal(scriptOf(page), scriptOf(renderPage(data())));
});

test('maps an early marker to the left and rejects an inconsistent display', () => {
  const input = data();
  const cut = input.cases[0].report.boundaries[2];
  cut.delta = -1;
  cut.observed = cut.expected - 1;
  assert.match(renderPage(input), /--mark:37\.5%[\s\S]*20\.83 µs early/);
  cut.observed++;
  assert.throws(() => renderPage(input), /comparable boundaries/);
  assert.throws(() => renderPage({ ...input, cases: [] }), /at least one/);
});

test('mouse and keyboard move one tab stop per group, preserving the previous cut', () => {
  const page = renderPage(data());
  const panels = new Map();
  let focused;
  // Minimal DOM surface used by the static tab controller. Every ID comes from the rendered page.
  const groups = [...page.matchAll(/role="tablist"[^>]*>([\s\S]*?)<\/div>/g)].map(([, list]) => {
    const buttons = [...list.matchAll(/aria-controls="([^"]+)" aria-selected="(true|false)"/g)]
      .map(([, id, state]) => {
        panels.set(id, { hidden: state !== 'true' });
        return {
          addEventListener(name, fn) { this[name] = fn; },
          getAttribute(name) { assert.equal(name, 'aria-controls'); return id; },
          setAttribute(name, value) { this[name] = value; },
          focus() { focused = id; }
        };
      });
    return { buttons, querySelectorAll: () => buttons };
  });
  const document = { querySelectorAll: () => groups, getElementById: id => panels.get(id) };
  runInNewContext(scriptOf(page), { document });
  const key = name => ({ key: name, preventDefault() {} });
  const cases = groups[0].buttons;
  const cuts = groups[1].buttons;
  cuts[2].keydown(key('ArrowRight'));
  assert.equal(focused, 'case-0-cut-3');
  cuts[3].keydown(key('End'));
  assert.equal(focused, 'case-0-cut-5');
  cuts[5].keydown(key('ArrowRight'));
  assert.equal(focused, 'case-0-cut-0');
  cuts[0].keydown(key('ArrowLeft'));
  assert.equal(focused, 'case-0-cut-5');
  cases[1].click();
  assert.ok(panels.get('case-0').hidden);
  cases[1].keydown(key('Home'));
  assert.equal(focused, 'case-0');
  assert.equal(panels.get('case-0-cut-5').hidden, false);
  assert.deepEqual(cuts.map(b => b.tabIndex), [-1, -1, -1, -1, -1, 0]);
  assert.deepEqual(cases.map(b => b['aria-selected']), ['true', 'false', 'false']);
});
