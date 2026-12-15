'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

test('investigation tab, controls and embedded scenario exist', () => {
  assert.match(html, /id="tab-investigation" role="tab"\s+aria-controls="investigation" aria-selected="false"/);
  assert.match(html, /id="investigation" class="tab-content" role="tabpanel" aria-labelledby="tab-investigation"/);
  assert.ok(html.indexOf('data-tab="investigation"') < html.indexOf('data-tab="ctf"'));
  for (const id of ['invest-files', 'invest-output', 'invest-answer', 'invest-check', 'invest-hint1', 'invest-hint2', 'invest-hint3']) {
    assert.ok(html.includes('id="' + id + '"'));
  }
  assert.match(html, /<script src="js\/scenario-data.js"><\/script>/);
});

test('real calculation controls preserve labels and safe examples', () => {
  for (const id of ['calc-text', 'calc-newline', 'calc-create', 'calc-input-hex', 'calc-expected', 'calc-read']) {
    assert.ok(html.includes('id="' + id + '"'));
  }
  assert.match(html, /id="calc-newline" checked/);
  const files = require('node:child_process').execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).trim().split('\n');
  const forbidden = new RegExp(['vulnerable', 'site'].join('-') + '|' + ['target', 'site'].join('-'));
  for (const file of files.filter(name => /\.(js|html|md|css|json|yml)$/.test(name))) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, file), 'utf8'), forbidden, file);
  }
});

test('strict CSP, referrer and scripting fallback', () => {
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.equal(csp, "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
    "object-src 'none'; base-uri 'none'; form-action 'none'");
  assert.doesNotMatch(csp, /unsafe-inline|frame-ancestors/);
  assert.match(html, /name="referrer" content="no-referrer"/);
  assert.match(html, /<noscript\b[^>]*>/);
});

test('markup has no inline execution or presentation', () => {
  assert.doesNotMatch(html, /\sstyle\s*=/i);
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
});

test('classic scripts use safe DOM APIs and embedded data', () => {
  for (const file of fs.readdirSync(path.join(root, 'js'))) {
    const source = fs.readFileSync(path.join(root, 'js', file), 'utf8');
    assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML|outerHTML\s*=|\.style\.|console\.log|fetch\(|onclick/, file);
  }
});

test('tabs, modal, labels, links and button types are accessible', () => {
  assert.match(html, /role="tablist"/);
  assert.equal((html.match(/role="tab"/g) || []).length, 6);
  assert.equal((html.match(/role="tabpanel"/g) || []).length, 6);
  assert.equal((html.match(/aria-selected="(?:true|false)"/g) || []).length, 6);
  assert.match(html, /role="dialog"[^>]*aria-labelledby="help-title"/);
  for (const match of html.matchAll(/<button\b[^>]*>/g)) assert.match(match[0], /type="button"/);
  for (const match of html.matchAll(/<label[^>]*for="([^"]+)"/g)) {
    assert.ok(html.includes(`id="${match[1]}"`), match[1]);
  }
  for (const match of html.matchAll(/<a\b[^>]*target="_blank"[^>]*>/g)) {
    assert.match(match[0], /rel="noopener noreferrer"/);
  }
});

function objectControls(overrides = {}) {
  const makeElement = () => ({
    value: '', children: [], dataset: {}, addEventListener(name, fn) { this[name] = fn; },
    append(...nodes) { this.children.push(...nodes); }, replaceChildren(...nodes) { this.children = nodes; },
    focus() {}, select() {}
  });
  const elements = new Map();
  const get = id => {
    if (!elements.has(id)) elements.set(id, makeElement());
    return elements.get(id);
  };
  const document = {
    getElementById: get, createElement: makeElement, addEventListener() {}, querySelector: get,
    querySelectorAll: selector => selector === '.sample-button' ? [get('sample')] : []
  };
  const GitCore = { ...require('../js/git-core.js'), webCryptoAvailable: () => true, ...overrides };
  require('node:vm').runInNewContext(fs.readFileSync(path.join(root, 'js/app.js'), 'utf8'), {
    document, GitCore, TextEncoder, TextDecoder, GIT_STRUCTURE: { name: 'demo' }, SAMPLE_OBJECTS: [],
    i18n: { t: key => key, onChange() {} }, SCENARIO: { files: {}, objects: {}, answer: {} }
  });
  return get;
}

test('changing a sample, hash or exercise answer clears its previous feedback', async () => {
  const get = objectControls();
  for (const edit of [() => get('sample').click(), () => get('object-hash').input()]) {
    await get('recover-object').click();
    assert.ok(get('object-output').children.length);
    edit();
    assert.equal(get('object-output').children.length, 0);
  }
  get('invest-check').click();
  assert.ok(get('invest-feedback').children.length);
  get('invest-answer').input();
  assert.equal(get('invest-feedback').children.length, 0);
});

test('editing while a hash is pending leaves only the independent decode result', async () => {
  let finish;
  const get = objectControls({ hashObject: () => new Promise(resolve => { finish = resolve; }) });
  get('calc-expected').value = 'invalid';
  for (const field of ['calc-text', 'calc-newline']) {
    await get('calc-read').click();
    const started = get('calc-create').click();
    assert.ok(get('calc-create').disabled);
    get(field).input();
    assert.equal(get('calc-create').disabled, false);
    finish('0'.repeat(40));
    await started;
    assert.equal(get('calc-created').children.length, 0);
    assert.ok(get('calc-decoded').children.length);
    get(field === 'calc-text' ? 'calc-input-hex' : 'calc-expected').input();
    assert.equal(get('calc-decoded').children.length, 0);
  }
});
