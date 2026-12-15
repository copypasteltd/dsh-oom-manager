import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createPanel, TRANSLATIONS, panelCss, formatBytes, boundHistory, sparklineData, normalizeTarget, validateTarget, validateMonitoring } from '../src/client/panel.mjs';
import { buildClientArtifact } from '../scripts/build.mjs';

const GiB = 1024 ** 3;
const defaults = { revision: 3, enabled: true, sampleIntervalMs: 10000, historyMaxSamples: 720, warningPercent: 75, criticalPercent: 85 };
const preserve = { runtime: { mode: 'preserve' }, oldSpace: { mode: 'preserve' } };
const clone = value => structuredClone(value);
const sample = (sequence = 1, overrides = {}) => ({ sequence, sampledAt: new Date(Date.now() - (30 - sequence) * 10000).toISOString(), validity: 'valid', heapUsedBytes: 2 * GiB, heapTotalBytes: 2.5 * GiB, heapSizeLimitBytes: 4 * GiB, rssBytes: 3 * GiB, externalBytes: 200 * 1024 ** 2, arrayBuffersBytes: 100 * 1024 ** 2, systemAvailableBytes: 16 * GiB, systemTotalBytes: 32 * GiB, ...overrides });
function fixture(options = {}) {
  const data = {
    report: {
      host: { engine: 'electron-node', nodeVersion: '24.0.0', v8Version: '13.0.0', electronVersion: '40.0.0', pid: 4242, processStartTime: new Date(Date.now() - 3600000).toISOString(), uptimeSeconds: 3600, isMainThread: true, threadId: 0, executableLabel: 'dsh-host.exe' },
      pressure: { level: 'normal', systemPressure: false },
      sample: sample(30), buildFlags: { pointerCompression: true, sharedCage: null, v8Sandbox: true },
      launch: { requestedOldSpaceMiB: 16384, observedHeapLimitBytes: 4 * GiB, verification: 'mismatch' },
      capabilities: { canPlan: true, canApplyLaunchConfig: true, canSwitchRuntime: true, canRestartSafely: true, reasons: [], runtimes: [{ id: 'node24', label: 'Node 24', engine: 'node' }] },
      historyScopeKey: 'scope-a', observationFingerprint: 'fingerprint-a'
    },
    config: clone(defaults), draft: { revision: 7, target: clone(preserve) },
    operation: { operationId: 'operation-1', state: 'preparing', stateRevision: 2, canCancel: true, effectState: 'none', verification: 'unverified' },
    crashes: { reports: [{ id: 'crash-1', time: new Date().toISOString(), kind: 'stack-overflow', exitCode: 134, evidence: [{ line: 23, text: 'Maximum call stack size exceeded <script>unsafe()</script>' }] }], coverage: { complete: false, truncated: true, filesRead: 2 } },
    ...options
  };
  const calls = [];
  const service = { async call(method, payload = {}) {
    calls.push({ method, payload: clone(payload) });
    if (data.handlers?.[method]) return data.handlers[method](payload);
    switch (method) {
      case 'inspect': return clone(data.report);
      case 'history': return { scopeKey: data.report.historyScopeKey, samples: [sample(28), sample(29), data.report.sample], truncated: false };
      case 'crashes': return clone(data.crashes);
      case 'getMonitoringConfig': return clone(data.config);
      case 'getDraft': return clone(data.draft);
      case 'saveDraft': assert.equal(payload.expectedRevision, data.draft.revision); data.draft = { revision: data.draft.revision + 1, target: clone(payload.target) }; return clone(data.draft);
      case 'updateMonitoringConfig': assert.equal(payload.expectedRevision, data.config.revision); data.config = { revision: data.config.revision + 1, ...clone(payload.config) }; return clone(data.config);
      case 'plan': return { planId: 'plan-1', planDigest: 'digest-1', expiresAt: new Date(Date.now() + 300000).toISOString(), target: clone(data.draft.target), effects: { launchConfigDiff: { oldSpaceMiB: { before: null, after: 8192 } }, affectedProcessRoles: ['host'], restartRequired: true }, warnings: [{ code: 'W_PAUSE', detail: 'A larger heap may increase GC pauses.' }], executionReadiness: data.readiness || 'ready' };
      case 'apply': return clone(data.operation);
      case 'status': return clone(data.operation);
      case 'cancel': data.operation = { ...data.operation, state: 'cancelled', canCancel: false, stateRevision: 3 }; return clone(data.operation);
      case 'exportPreview': return { text: '{"sanitized":true,"host":"dsh-host.exe"}', filename: 'dsh-diagnostics.json' };
      default: throw { code: 'E_TEST_METHOD', message: method };
    }
  } };
  return { service, data, calls, called: method => calls.filter(item => item.method === method) };
}

// A small hook renderer exercises the actual component and event handlers without
// requiring React, a DOM package, or a package.json change. It deliberately does
// not claim layout/browser coverage; the integration owner can mount real React.
function mount(props) {
  let cells = [], cursor = 0, pending = [], tree, dirty = true, disposed = false;
  const changed = (a, b) => !a || a.length !== b.length || a.some((value, index) => !Object.is(value, b[index]));
  const React = {
    Fragment: Symbol('Fragment'),
    createElement(type, properties, ...children) { return { type, props: properties || {}, children: children.flat(Infinity).filter(value => value !== null && value !== undefined && value !== false) }; },
    useState(initial) { const i = cursor++; if (!cells[i]) cells[i] = { value: typeof initial === 'function' ? initial() : initial }; return [cells[i].value, value => { const next = typeof value === 'function' ? value(cells[i].value) : value; if (!Object.is(next, cells[i].value)) { cells[i].value = next; dirty = true; } }]; },
    useRef(initial) { const i = cursor++; if (!cells[i]) cells[i] = { current: initial }; return cells[i]; },
    useCallback(callback, dependencies) { const i = cursor++; if (!cells[i] || changed(cells[i].dependencies, dependencies)) cells[i] = { value: callback, dependencies }; return cells[i].value; },
    useEffect(effect, dependencies) { const i = cursor++; if (!cells[i] || changed(cells[i].dependencies, dependencies)) { const prior = cells[i]; cells[i] = { dependencies, cleanup: prior?.cleanup }; pending.push(() => { cells[i].cleanup?.(); cells[i].cleanup = effect(); }); } }
  };
  const Component = createPanel(React);
  const render = () => { if (disposed) return; cursor = 0; dirty = false; tree = Component(props); const effects = pending; pending = []; effects.forEach(run => run()); };
  async function settle() { for (let i = 0; i < 48; i++) { if (dirty) render(); await Promise.resolve(); } if (dirty) render(); return tree; }
  function all(predicate, node = tree, result = []) { if (node && typeof node === 'object') { if (predicate(node)) result.push(node); for (const child of node.children || []) all(predicate, child, result); } return result; }
  const content = node => typeof node === 'string' || typeof node === 'number' ? String(node) : (node?.children || []).map(content).join(' ');
  const button = label => { const matches = all(node => node.type === 'button' && content(node) === label); assert.ok(matches.length, 'button missing: ' + label); return matches[0]; };
  const input = suffix => { const found = all(node => ['input', 'select'].includes(node.type) && node.props.id?.endsWith('-' + suffix)); assert.equal(found.length, 1, 'control missing/ambiguous: ' + suffix); return found[0]; };
  render();
  return { settle, all, content, button, input, tree: () => tree, text: () => content(tree), async click(label) { const node = button(label); assert.equal(!!node.props.disabled, false, label + ' disabled'); node.props.onClick(); await settle(); }, async change(suffix, value) { const node = input(suffix); assert.equal(!!node.props.disabled, false, suffix + ' disabled'); node.props.onChange({ target: { value: String(value), checked: value === true } }); await settle(); }, setProps(next) { props = { ...props, ...next }; dirty = true; }, dispose() { disposed = true; for (const cell of cells) cell?.cleanup?.(); } };
}
async function withTimers(task) {
  const set = globalThis.setTimeout, clear = globalThis.clearTimeout;
  const timers = new Map(); let next = 0;
  globalThis.setTimeout = (callback, delay) => { const id = ++next; timers.set(id, { callback, delay }); return id; };
  globalThis.clearTimeout = id => timers.delete(id);
  try { return await task({ timers, async tick(delay) { const chosen = [...timers].find(([, timer]) => timer.delay === delay); assert.ok(chosen, 'timer missing: ' + delay); timers.delete(chosen[0]); await chosen[1].callback(); } }); }
  finally { globalThis.setTimeout = set; globalThis.clearTimeout = clear; }
}

// Import-free and wrapper-safe are deployment contracts, not implementation detail.
test('panel exports an import-free factory and a scoped CSS string for DSH wrapping', async () => {
  const source = await readFile(new URL('../src/client/panel.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /^\s*import\b/m);
  const wrapped = source.replace(/^export\s+/gm, '') + '\n;({createPanel,panelCss})';
  const exported = vm.runInNewContext(wrapped, { Intl });
  assert.equal(typeof exported.createPanel, 'function');
  assert.equal(exported.panelCss, panelCss);
  assert.match(panelCss, /\.dsh-oom-panel/);
  assert.doesNotMatch(panelCss, /prefers-color-scheme|color-scheme\s*:|data-theme|data-color-mode/);
  assert.match(panelCss, /--dsw-alias-label-primary/);
  assert.match(panelCss, /@container dsh-oom-panel/);
  assert.match(panelCss, /prefers-reduced-motion:\s*reduce/);
  assert.match(panelCss, /:focus-visible/);
  assert.doesNotMatch(panelCss, /@import|url\(/);
});

test('native styles stay scoped and consume the Host design system rather than choose a theme', () => {
  assert.doesNotMatch(panelCss, /#[0-9a-f]{3,8}\b|prefers-color-scheme|color-scheme\s*:|--oom-purple/i);
  for (const token of ['--dsw-font-family','--ds-font-family-code','--dsw-alias-bg-module-platform','--dsw-alias-bg-layer-3','--dsw-alias-label-primary','--dsw-alias-label-tertiary','--dsw-alias-state-business-primary','--dsw-radius-md','--dsw-alias-button-primary-fill','--dsw-alias-label-primary-foreground']) assert.ok(panelCss.includes(token), token);
  assert.match(panelCss, /container:\s*dsh-oom-panel\s*\/\s*inline-size/);
  assert.match(panelCss, /background:\s*transparent/);
  assert.match(panelCss, /height:\s*34px/);
  assert.doesNotMatch(panelCss, /forced-color-adjust:\s*none/);
  assert.match(panelCss, /data-input-modality="pointer"/);
  assert.match(panelCss, /--dsh-content-font-size-secondary/);
  assert.match(panelCss, /--dsh-content-font-size,/);
  assert.equal(panelCss.includes("font-size: 13px;"), false);
});

test('client factory registers the 0.3 settings section and owned native locale dictionary lazily', async () => {
  const source = await readFile(new URL('../src/client/panel.mjs', import.meta.url), 'utf8');
  const artifact = buildClientArtifact(source);
  let module, dictionary, removed = false, section, slotName;
  const effects = [], required = [];
  const locale = {
    active: 'en',
    register(namespace, entries) {
      assert.equal(namespace, 'dsh-oom-manager'); dictionary = entries; return () => { removed = true; };
    },
    bind(namespace) { assert.equal(namespace, 'dsh-oom-manager'); return key => dictionary[this.active][key]; }
  };
  vm.runInNewContext(artifact, { window: { __ModuleLoader__: { load(value) { module = value; } } } });
  assert.equal(module.id, 'dsh-oom-manager'); assert.equal(dictionary, undefined);
  const plugin = module.factory(id => { required.push(id); assert.equal(id, 'react'); return {}; });
  assert.deepEqual(required, ['react']); assert.equal(dictionary, undefined);
  plugin.apply({ locale, connection: {}, effect(create) { effects.push(create()); }, slots: {
    inject(name, register) { slotName = name; return register(); },
    register(options, Component) { section = { ...options, Component }; return () => {}; }
  } });
  assert.equal(slotName, 'settings.section'); assert.equal(section.name, 'settings.section');
  assert.equal(section.id, 'dsh-oom-manager'); assert.equal(typeof section.Component, 'function');
  assert.equal(JSON.stringify(dictionary), JSON.stringify(TRANSLATIONS));
  assert.equal(section.label(), TRANSLATIONS.en.title); locale.active = 'zh';
  assert.equal(section.label(), TRANSLATIONS.zh.title);
  assert.equal(section.inject().hostLocale, locale);
  assert.equal(section.inject().translate('title'), TRANSLATIONS.zh.title);
  assert.equal(effects.length, 1); effects.forEach(dispose => dispose()); assert.equal(removed, true);
  assert.equal(artifact.includes("settings.plugins.tab"), false);
});

function localeFixture(active = 'en') {
  let snapshot = { active, revision: 0 }; const listeners = new Set();
  return {
    getSnapshot() { return snapshot; },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    publish(next = snapshot.active) { snapshot = { active: next, revision: snapshot.revision + 1 }; for (const listener of listeners) listener(); },
    listenerCount: () => listeners.size,
    setLocale() { assert.fail('panel must not write global locale preferences'); }
  };
}

test('panel follows Host snapshots and native translation without persisting temporary language overrides', async () => withTimers(async () => {
  const f = fixture(), hostLocale = localeFixture();
  const translate = key => TRANSLATIONS[hostLocale.getSnapshot().active === 'zh' ? 'zh' : 'en'][key];
  const ui = mount({ service: f.service, hostLocale, translate });
  try {
    await ui.settle(); assert.equal(ui.tree().props.lang, 'en'); assert.match(ui.text(), /Runtime & memory/);
    assert.equal(hostLocale.listenerCount(), 1);
    await ui.click('中文'); assert.equal(ui.tree().props.lang, 'zh-CN');
    assert.equal(hostLocale.getSnapshot().active, 'en');
    hostLocale.publish(); await ui.settle(); assert.equal(ui.tree().props.lang, 'zh-CN');
    hostLocale.publish('zh'); await ui.settle(); assert.match(ui.text(), /运行时与内存/);
    await ui.click('EN'); assert.equal(ui.tree().props.lang, 'en');
    hostLocale.publish('ja'); await ui.settle(); assert.equal(ui.tree().props.lang, 'en');
    hostLocale.publish('zh'); await ui.settle(); assert.equal(ui.tree().props.lang, 'zh-CN');
    hostLocale.publish('en'); await ui.settle(); assert.match(ui.text(), /Runtime & memory/);
  } finally { ui.dispose(); }
  assert.equal(hostLocale.listenerCount(), 0);
}));

test('locale subscriptions are replaced and released when the injected Host changes', async () => withTimers(async () => {
  const f = fixture(), first = localeFixture('en'), second = localeFixture('zh');
  const ui = mount({ service: f.service, hostLocale: first });
  try {
    await ui.settle(); await ui.click('中文'); ui.setProps({ hostLocale: second }); await ui.settle();
    assert.equal(first.listenerCount(), 0); assert.equal(second.listenerCount(), 1);
    assert.equal(ui.tree().props.lang, 'zh-CN'); first.publish('en'); await ui.settle();
    assert.equal(ui.tree().props.lang, 'zh-CN');
  } finally { ui.dispose(); }
  assert.equal(second.listenerCount(), 0);
}));

test('history stays bounded, units are binary, and missing/invalid values are not zero', () => {
  assert.equal(formatBytes(null), '—'); assert.equal(formatBytes(NaN), '—'); assert.equal(formatBytes(-1), '—');
  assert.equal(formatBytes(0), '0 B'); assert.equal(formatBytes(4 * GiB), '4 GiB');
  const rows = Array.from({ length: 2000 }, (_, i) => sample(i, { sampledAt: new Date(1700000000000 + i * 10000).toISOString() }));
  const bounded = boundHistory(rows); assert.equal(bounded.length, 720); assert.equal(bounded[0].sequence, 1280);
  assert.ok(sparklineData(rows).points <= 120);
  assert.equal(sparklineData([sample(1, { heapUsedBytes: null })]).points, 0);
  assert.equal(sparklineData([sample(1, { validity: 'invalid' })]).points, 0);
  const gap = sparklineData([sample(1), sample(2, { heapUsedBytes: null }), sample(3)]);
  assert.equal(gap.paths.length, 2);
});

test('target and monitoring validation reject unsafe ranges and unsupported runtime IDs', () => {
  assert.deepEqual(normalizeTarget(null), preserve);
  assert.equal(validateTarget({ runtime: { mode: 'select', runtimeId: 'other' }, oldSpace: { mode: 'preserve' } }, [{ id: 'node24' }]), 'runtimeError');
  for (const limitMiB of [0, 255, 257, 32769, 4096.5, NaN, null]) assert.equal(validateTarget({ ...preserve, oldSpace: { mode: 'explicit', limitMiB } }), 'customError');
  assert.equal(validateTarget({ ...preserve, oldSpace: { mode: 'explicit', limitMiB: 8192 } }), null);
  assert.equal(validateMonitoring(defaults), true);
  for (const patch of [{ sampleIntervalMs: 4999 }, { sampleIntervalMs: 60001 }, { historyMaxSamples: 1441 }, { warningPercent: 95 }, { criticalPercent: 75 }, { enabled: 'true' }]) assert.equal(validateMonitoring({ ...defaults, ...patch }), false);
});

test('default Chinese and English toggle render host readings and separated memory scopes', async () => withTimers(async () => {
  const f = fixture(); const ui = mount({ service: f.service });
  try {
    await ui.settle(); assert.match(ui.text(), /运行时与内存/); assert.equal(ui.tree().props.lang, 'zh-CN');
    assert.deepEqual(f.called('history')[0].payload, { historyScopeKey: 'scope-a', afterSequence: 0, limit: 720 });
    assert.deepEqual(f.called('crashes')[0].payload, { limit: 10 });
    await ui.click('EN'); assert.equal(ui.tree().props.lang, 'en');
    for (const label of ['Runtime & memory', 'JavaScript heap capacity', 'Process & native memory', 'System memory', 'Committed old-space request', 'Currently observed heap limit', 'Target not reached', 'ArrayBuffers are included']) assert.ok(ui.text().includes(label), label);
    const meter = ui.all(node => node.props.role === 'meter')[0]; assert.equal(meter.props['aria-valuenow'], 50);
    assert.match(ui.text(), /16384 MiB/); assert.match(ui.text(), /4 GiB/);
    assert.equal(ui.all(node => node.type === 'script').length, 0);
    assert.match(ui.text(), /Maximum call stack size exceeded <script>/);
    assert.equal(ui.button('EN').props['aria-pressed'], true);
    for (const control of ui.all(node => ['input', 'select'].includes(node.type))) assert.ok(ui.all(node => node.type === 'label' && node.props.htmlFor === control.props.id).length, control.props.id);
  } finally { ui.dispose(); }
}));

test('draft saves use revision and preview uses fingerprint; native apply has no Web confirmation boolean', async () => withTimers(async () => {
  const f = fixture(); const ui = mount({ service: f.service, initialLocale: 'en-US' });
  try {
    await ui.settle(); await ui.change('old-space', '8192');
    assert.equal(ui.button('Preview launch plan').props.disabled, true);
    await ui.click('Save draft');
    assert.deepEqual(f.called('saveDraft')[0].payload, { expectedRevision: 7, target: { runtime: { mode: 'preserve' }, oldSpace: { mode: 'explicit', limitMiB: 8192 } } });
    await ui.click('Preview launch plan');
    assert.deepEqual(f.called('plan')[0].payload, { draftRevision: 8, observationFingerprint: 'fingerprint-a' });
    assert.ok(ui.text().includes('Launch configuration changes'));
    const apply = ui.button('Apply with native confirmation'); apply.props.onClick(); apply.props.onClick(); await ui.settle();
    assert.equal(f.called('apply').length, 1);
    assert.deepEqual(Object.keys(f.called('apply')[0].payload).sort(), ['planDigest', 'planId', 'requestId']);
    assert.ok(f.called('apply')[0].payload.requestId);
    assert.match(ui.text(), /Preparing/); assert.equal(ui.button('Cancel operation').props.disabled, false);
    await ui.click('Cancel operation');
    assert.deepEqual(f.called('cancel')[0].payload, { operationId: 'operation-1', expectedStateRevision: 2 });
    assert.equal(ui.button('Cancel operation').props.disabled, true);
    assert.match(ui.text(), /Cancelled/);
  } finally { ui.dispose(); }
}));

test('compatibility and execution readiness never expose a fake enabled apply action', async () => withTimers(async () => {
  for (const kind of ['readonly', 'restart', 'acquisition', 'expired']) {
    const f = fixture();
    if (kind === 'readonly') { Object.assign(f.data.report.capabilities, { canPlan: false, canApplyLaunchConfig: false, canSwitchRuntime: false, canRestartSafely: false }); f.data.report.observationFingerprint = null; }
    if (kind === 'restart') f.data.report.capabilities.canRestartSafely = false;
    if (kind === 'acquisition') f.data.readiness = 'needs-acquisition';
    if (kind === 'expired') f.data.handlers = { plan: async () => ({ planId: 'expired', planDigest: 'digest', expiresAt: new Date(Date.now() - 1).toISOString(), target: preserve, effects: { restartRequired: true }, executionReadiness: 'ready' }) };
    const ui = mount({ service: f.service, initialLocale: 'en' });
    try {
      await ui.settle();
      if (kind === 'readonly') { assert.equal(ui.button('Preview launch plan').props.disabled, true); assert.equal(ui.input('runtime-mode').children.find(node => node.props.value === 'select').props.disabled, true); }
      else { await ui.click('Preview launch plan'); assert.equal(ui.button('Apply with native confirmation').props.disabled, true, kind); }
      assert.equal(f.called('apply').length, 0);
    } finally { ui.dispose(); }
  }
}));

test('saved runtime drafts remain editable without a bridge while preview stays catalogue-strict', async () => withTimers(async () => {
  const f = fixture();
  f.data.draft = { revision: 7, target: { runtime: { mode: 'select', runtimeId: 'node24' }, oldSpace: { mode: 'preserve' } } };
  Object.assign(f.data.report.capabilities, { canPlan: false, canApplyLaunchConfig: false, canSwitchRuntime: false, canRestartSafely: false, canSelectRuntimeNextLaunch: false, canConfigureNextLaunch: false, runtimes: [] });
  f.data.report.observationFingerprint = null;
  const ui = mount({ service: f.service, initialLocale: 'en' });
  try {
    await ui.settle(); await ui.change('old-space', '8192');
    await ui.click('Save draft');
    assert.deepEqual(f.called('saveDraft')[0].payload, { expectedRevision: 7, target: { runtime: { mode: 'select', runtimeId: 'node24' }, oldSpace: { mode: 'explicit', limitMiB: 8192 } } });
    assert.match(ui.text(), /Launch configuration is unchanged/);
    assert.match(ui.text(), /can still be saved as a draft/);
    assert.equal(ui.button('Preview launch plan').props.disabled, true);
    Object.assign(f.data.report.capabilities, { canPlan: true, canApplyLaunchConfig: true, canSwitchRuntime: true, canRestartSafely: true });
    f.data.report.observationFingerprint = 'fingerprint-a';
    await ui.click('Refresh readings');
    assert.equal(ui.button('Preview launch plan').props.disabled, true, 'execution capabilities cannot replace catalogue membership');
    assert.equal(f.called('plan').length, 0); assert.equal(f.called('apply').length, 0);
  } finally { ui.dispose(); }
}));

test('custom input validation and monitoring saves remain separate from launch configuration', async () => withTimers(async () => {
  const f = fixture(); const ui = mount({ service: f.service, initialLocale: 'en' });
  try {
    await ui.settle(); await ui.change('old-space', 'custom'); await ui.change('custom-limit', 257);
    assert.equal(ui.input('custom-limit').props['aria-invalid'], true); assert.equal(ui.button('Save draft').props.disabled, true);
    await ui.change('custom-limit', 5120); await ui.click('Save draft');
    assert.equal(f.data.draft.target.oldSpace.limitMiB, 5120);
    await ui.change('warningPercent', 90); assert.equal(ui.button('Save monitoring').props.disabled, true);
    await ui.change('criticalPercent', 95); await ui.change('sampleIntervalMs', 20); await ui.click('Save monitoring');
    assert.deepEqual(f.called('updateMonitoringConfig')[0].payload, { expectedRevision: 3, config: { enabled: true, sampleIntervalMs: 20000, historyMaxSamples: 720, warningPercent: 90, criticalPercent: 95 } });
    assert.equal(f.called('apply').length, 0); assert.equal(f.called('plan').length, 0);
    assert.match(ui.text(), /Saved monitoring configuration/);
  } finally { ui.dispose(); }
}));

test('polling defaults to ten seconds, avoids overlap, skips hidden UI and never rescans crashes', async () => withTimers(async ({ timers, tick }) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { visibilityState: 'visible' } });
  const f = fixture(); const ui = mount({ service: f.service, initialLocale: 'en' });
  try {
    await ui.settle(); assert.equal(f.called('inspect').length, 1); assert.equal([...timers.values()].filter(timer => timer.delay === 10000).length, 1);
    await tick(10000); await ui.settle(); assert.equal(f.called('inspect').length, 2); assert.equal(f.called('crashes').length, 1);
    document.visibilityState = 'hidden'; await tick(10000); await ui.settle(); assert.equal(f.called('inspect').length, 2);
    document.visibilityState = 'visible'; let release;
    f.data.handlers = { inspect: () => new Promise(resolve => { release = resolve; }) };
    const first = ui.button('Refresh readings').props.onClick(); ui.button('Refresh readings').props.onClick(); await ui.settle();
    assert.equal(f.called('inspect').length, 3); release(clone(f.data.report)); await first; await ui.settle();
    ui.dispose(); assert.equal(timers.size, 0);
  } finally { ui.dispose(); if (original) Object.defineProperty(globalThis, 'document', original); else delete globalThis.document; }
}));

test('scope changes reset history and control fingerprint changes invalidate plans', async () => withTimers(async () => {
  const f = fixture(); const ui = mount({ service: f.service, initialLocale: 'en' });
  try {
    await ui.settle(); await ui.click('Preview launch plan');
    f.data.report = { ...f.data.report, historyScopeKey: 'scope-b', observationFingerprint: 'fingerprint-b', sample: sample(1) };
    f.data.handlers = { history: async () => ({ scopeKey: 'wrong-scope', samples: [sample(999)], truncated: true }) };
    await ui.click('Refresh readings');
    assert.equal(ui.all(node => node.type === 'h4' && ui.content(node) === 'Launch plan preview').length, 0);
    assert.match(ui.text(), /E_HISTORY_SCOPE/); assert.match(ui.text(), /scope-b/);
    await ui.click('Show recent samples'); assert.equal(ui.all(node => node.type === 'tbody')[0].children.length, 1);
  } finally { ui.dispose(); }
}));

test('export displays host-sanitized text only and errors retain service codes', async () => withTimers(async () => {
  const f = fixture(); const ui = mount({ service: f.service, initialLocale: 'en' });
  try {
    await ui.settle(); await ui.click('Export diagnostics'); assert.match(ui.text(), /"sanitized":true/);
    assert.deepEqual(f.called('exportPreview')[0].payload, {}); assert.match(ui.text(), /Review this text before saving/);
    await ui.click('Close preview');
    f.data.handlers = { plan: async () => { throw { code: 'E_CONFIG_CONFLICT', message: 'Draft changed; reload.' }; } };
    await ui.click('Preview launch plan'); assert.match(ui.text(), /E_CONFIG_CONFLICT/); assert.match(ui.text(), /Draft changed; reload/);
    assert.ok(ui.all(node => node.props.role === 'alert').length);
  } finally { ui.dispose(); }
}));

test('lost apply response blocks replay and preserves request ID for recovery', async () => withTimers(async () => {
  const f = fixture({ handlers: { apply: async () => { throw { code: 'E_DISCONNECTED', message: 'Native handoff may have started.' }; } } });
  const ui = mount({ service: f.service, initialLocale: 'en' });
  try {
    await ui.settle(); await ui.click('Preview launch plan'); await ui.click('Apply with native confirmation');
    assert.match(ui.text(), /E_DISCONNECTED/); assert.match(ui.text(), /Keep this request ID/);
    assert.equal(ui.button('Preview launch plan').props.disabled, true); assert.equal(ui.button('Apply with native confirmation').props.disabled, true);
    await ui.change('operation-id', 'operation-1'); await ui.click('Read status'); assert.equal(f.called('apply').length, 1);
    assert.match(ui.text(), /Preparing/);
  } finally { ui.dispose(); }
}));

test('replacing a service ignores late results and releases old polling work', async () => withTimers(async ({ timers }) => {
  let release;
  const old = fixture({ handlers: { inspect: () => new Promise(resolve => { release = resolve; }) } });
  const next = fixture(); next.data.report.host.pid = 9001;
  const ui = mount({ service: old.service, initialLocale: 'en' });
  try {
    await ui.settle(); ui.setProps({ service: next.service }); await ui.settle();
    assert.match(ui.text(), /9001/); assert.equal(next.called('inspect').length, 1);
    release(old.data.report); await ui.settle();
    assert.match(ui.text(), /9001/); assert.doesNotMatch(ui.text(), /4242/);
    assert.equal([...timers.values()].filter(timer => timer.delay === 10000).length, 1);
  } finally { ui.dispose(); }
}));

test('an in-flight preview is refused when its host observation changes', async () => withTimers(async () => {
  let release;
  const f = fixture({ handlers: { plan: () => new Promise(resolve => { release = resolve; }) } });
  const ui = mount({ service: f.service, initialLocale: 'en' });
  try {
    await ui.settle(); await ui.click('Preview launch plan');
    f.data.report.observationFingerprint = 'fingerprint-changed'; await ui.click('Refresh readings');
    release({ planId: 'old-plan', planDigest: 'old-digest', expiresAt: new Date(Date.now() + 300000).toISOString(), target: preserve, effects: { restartRequired: true }, executionReadiness: 'ready' });
    await ui.settle(); assert.match(ui.text(), /E_PLAN_STALE/);
    assert.equal(ui.all(node => node.type === 'button' && ui.content(node) === 'Apply with native confirmation').length, 0);
    assert.equal(f.called('apply').length, 0);
  } finally { ui.dispose(); }
}));

test('revision conflicts can reload saved configuration without restarting the panel', async () => withTimers(async () => {
  const f = fixture({ handlers: { saveDraft: async () => { throw { code: 'E_CONFIG_CONFLICT', message: 'Draft changed.' }; } } });
  const ui = mount({ service: f.service, initialLocale: 'en' });
  try {
    await ui.settle(); await ui.change('old-space', 8192); await ui.click('Save draft');
    assert.match(ui.text(), /E_CONFIG_CONFLICT/);
    f.data.draft = { revision: 99, target: { ...preserve, oldSpace: { mode: 'runtime-default' } } };
    await ui.click('Reload saved draft'); assert.equal(ui.input('old-space').props.value, 'runtime-default');
    assert.doesNotMatch(ui.text(), /E_CONFIG_CONFLICT/); assert.equal(ui.button('Preview launch plan').props.disabled, false);
    f.data.config = { ...defaults, revision: 100, enabled: false };
    await ui.click('Reload saved monitoring'); assert.equal(ui.input('monitor-enabled').props.checked, false);
    assert.match(ui.text(), /Automatic readings are paused/);
  } finally { ui.dispose(); }
}));

test('stale and missing metric samples never display a healthy heap pressure state', async () => withTimers(async () => {
  for (const patch of [{ validity: 'stale' }, { heapSizeLimitBytes: null }, { heapUsedBytes: null }]) {
    const f = fixture(); f.data.report.sample = sample(30, patch);
    const ui = mount({ service: f.service, initialLocale: 'en' });
    try {
      await ui.settle(); assert.match(ui.text(), /Heap pressure unavailable/);
      assert.doesNotMatch(ui.text(), /Below configured heap warning threshold/);
      assert.equal(ui.all(node => node.props.role === 'meter')[0].props['aria-valuenow'], undefined);
    } finally { ui.dispose(); }
  }
}));

test('blocked recovery and terminal native stages never enable cancellation', async () => withTimers(async () => {
  const f = fixture(); const ui = mount({ service: f.service, initialLocale: 'en' });
  try {
    await ui.settle(); await ui.change('operation-id', 'operation-1');
    for (const state of ['ABORTED', 'COMMITTED', 'ROLLED_BACK', 'RECOVERY_REQUIRED']) {
      f.data.operation.state = state; f.data.operation.canCancel = true;
      await ui.click('Read status'); assert.equal(ui.button('Cancel operation').props.disabled, true, state);
    }
    assert.match(ui.text(), /Recovery required/);
    assert.equal(ui.button('Preview launch plan').props.disabled, true);
  } finally { ui.dispose(); }
}));


test('local next-launch configuration uses desktop save wording and waits for normal quit', async () => withTimers(async () => {
  const f = fixture();
  Object.assign(f.data.report.capabilities, { canPlan: true, canApplyLaunchConfig: true, canSwitchRuntime: false, canSelectRuntimeNextLaunch: true, canRestartSafely: false, canConfigureNextLaunch: true });
  f.data.report.launch.verification = 'unverified';
  const ui = mount({ service: f.service, initialLocale: 'en' });
  try {
    await ui.settle(); await ui.change('runtime-mode', 'select'); await ui.change('old-space', 8192); await ui.click('Save draft');
    await ui.click('Preview launch plan');
    const save = ui.button('Save with desktop confirmation'); assert.equal(save.props.disabled, false);
    assert.equal(ui.all(node => node.type === 'button' && ui.content(node) === 'Apply with native confirmation').length, 0);
    assert.match(ui.text(), /Quit DSH normally and reopen it/);
    f.data.operation = { operationId: 'native-config-1', state: 'AWAITING_NORMAL_QUIT', stateRevision: 1, canCancel: false, effectState: 'applied', verification: 'pending-restart', target: clone(f.data.draft.target) };
    await ui.click('Save with desktop confirmation');
    assert.deepEqual(Object.keys(f.called('apply')[0].payload).sort(), ['planDigest', 'planId', 'requestId']);
    assert.match(ui.text(), /Saved · awaiting normal quit/);
    assert.match(ui.text(), /Next-launch configuration saved/);
    assert.match(ui.text(), /current host has not been verified/);
    assert.match(ui.text(), /Saved next-launch configuration/);
    assert.match(ui.text(), /Currently observed heap limit/);
    const facts = ui.all(node => node.props.className === 'oom-fact');
    const observed = facts.find(node => ui.content(node.children[0]) === 'Currently observed heap limit');
    assert.equal(ui.content(observed.children[1]), '4 GiB');
    const hostVersion = facts.find(node => ui.content(node.children[0]) === 'Launch verification');
    assert.equal(ui.content(hostVersion.children[1]), 'Unverified');
    assert.equal(ui.button('Cancel operation').props.disabled, true);
    await ui.click('中文'); assert.equal(ui.button('经桌面确认后保存').props.disabled, true);
    assert.match(ui.text(), /已保存 · 等待正常退出/); assert.match(ui.text(), /正常退出 DSH 后重新打开/);
    assert.match(ui.text(), /当前宿主尚未按此已保存配置完成验证/);
  } finally { ui.dispose(); }
}));

test('transactional restart retains native apply wording even when next-launch configuration is supported', async () => withTimers(async () => {
  const f = fixture(); f.data.report.capabilities.canConfigureNextLaunch = true;
  const ui = mount({ service: f.service, initialLocale: 'en' });
  try {
    await ui.settle(); await ui.click('Preview launch plan');
    assert.equal(ui.button('Apply with native confirmation').props.disabled, false);
    assert.equal(ui.all(node => node.type === 'button' && ui.content(node) === 'Save with desktop confirmation').length, 0);
    await ui.click('Apply with native confirmation'); assert.match(ui.text(), /Preparing/);
    assert.doesNotMatch(ui.text(), /Next-launch configuration saved/);
  } finally { ui.dispose(); }
}));

test('saving next-launch configuration requires explicit apply and planning capabilities', async () => withTimers(async () => {
  for (const patch of [{ canApplyLaunchConfig: false }, { canPlan: false }, { canConfigureNextLaunch: false }]) {
    const f = fixture(); Object.assign(f.data.report.capabilities, { canRestartSafely: false, canConfigureNextLaunch: true }, patch);
    const ui = mount({ service: f.service, initialLocale: 'en' });
    try {
      await ui.settle();
      if (patch.canPlan === false) assert.equal(ui.button('Preview launch plan').props.disabled, true);
      else {
        await ui.click('Preview launch plan');
        const label = patch.canConfigureNextLaunch === false ? 'Apply with native confirmation' : 'Save with desktop confirmation';
        assert.equal(ui.button(label).props.disabled, true);
      }
      assert.equal(f.called('apply').length, 0);
    } finally { ui.dispose(); }
  }
}));


test('next-launch selection capability never enables a transactional runtime switch', async () => withTimers(async () => {
  for (const canConfigureNextLaunch of [true, false]) {
    const f = fixture(); Object.assign(f.data.report.capabilities, { canSwitchRuntime: false, canSelectRuntimeNextLaunch: true, canRestartSafely: true, canConfigureNextLaunch });
    const ui = mount({ service: f.service, initialLocale: 'en' });
    try {
      await ui.settle();
      assert.equal(ui.input('runtime-mode').children.find(node => node.props.value === 'select').props.disabled, true);
      f.data.draft = { revision: 10, target: { runtime: { mode: 'select', runtimeId: 'node24' }, oldSpace: { mode: 'preserve' } } };
      await ui.click('Reload saved draft');
      assert.equal(ui.input('runtime-id').props.disabled, true);
      assert.equal(ui.button('Preview launch plan').props.disabled, true);
      assert.equal(f.called('apply').length, 0);
    } finally { ui.dispose(); }
  }
}));


test('heap pressure follows host persistence and hysteresis instead of the current ratio or edited thresholds', async () => withTimers(async () => {
  const f = fixture(); f.data.report.pressure = { level: 'warning', systemPressure: false };
  const ui = mount({ service: f.service, initialLocale: 'en' });
  try {
    await ui.settle(); assert.match(ui.text(), /Host reports a heap warning/);
    assert.doesNotMatch(ui.text(), /Host reports normal heap pressure/);
    await ui.change('warningPercent', 90); await ui.change('criticalPercent', 95); await ui.click('Save monitoring');
    assert.match(ui.text(), /Host reports a heap warning/);
    f.data.report.pressure.level = 'critical'; f.data.report.sample.heapUsedBytes = GiB;
    await ui.click('Refresh readings'); assert.match(ui.text(), /Host reports critical heap pressure/);
    f.data.report.pressure.level = 'normal'; f.data.report.sample.heapUsedBytes = 3.9 * GiB;
    await ui.click('Refresh readings'); assert.match(ui.text(), /Host reports normal heap pressure/);
    f.data.report.pressure = undefined; await ui.click('Refresh readings');
    assert.match(ui.text(), /Heap pressure unavailable/); assert.doesNotMatch(ui.text(), /Host reports normal heap pressure/);
  } finally { ui.dispose(); }
}));

test('forward history pages retain configured 1440 samples then request only newer sequences', async () => withTimers(async () => {
  const rows = Array.from({ length: 1440 }, (_, index) => sample(index + 1, { sampledAt: new Date(Date.now() - (1439 - index) * 10000).toISOString() }));
  const f = fixture({ config: { ...defaults, historyMaxSamples: 1440 } });
  f.data.report.sample = rows.at(-1);
  f.data.handlers = { history: async payload => {
    const pending = rows.filter(row => row.sequence > payload.afterSequence);
    return { scopeKey: f.data.report.historyScopeKey, samples: pending.slice(0, 100), truncated: pending.length > 100 };
  } };
  const ui = mount({ service: f.service, initialLocale: 'en' });
  try {
    await ui.settle(); assert.match(ui.text(), /1440\s+samples retained in this view/);
    assert.deepEqual(f.called('history').map(call => call.payload.afterSequence), Array.from({ length: 15 }, (_, index) => index * 100));
    assert.ok(f.called('history').every(call => call.payload.limit === 720));
    const chart = ui.all(node => node.type === 'svg' && node.props.role === 'img')[0];
    assert.match(chart.props['aria-label'], /120 points plotted/);
    rows.push(sample(1441, { sampledAt: new Date().toISOString() })); f.data.report.sample = rows.at(-1);
    await ui.click('Refresh readings'); assert.equal(f.called('history').at(-1).payload.afterSequence, 1440);
    assert.match(ui.text(), /1440\s+samples retained in this view/);
    f.data.report.historyScopeKey = 'scope-new'; rows.splice(0, rows.length, sample(1)); f.data.report.sample = rows[0];
    await ui.click('Refresh readings'); assert.equal(f.called('history').at(-1).payload.afterSequence, 0);
    assert.match(ui.text(), /1\s+samples retained in this view/);
  } finally { ui.dispose(); }
}));

test('history pagination has bounded request and byte budgets and never loops on a nonadvancing page', async () => withTimers(async () => {
  for (const mode of ['page-limit', 'byte-limit', 'no-progress']) {
    const f = fixture({ config: { ...defaults, historyMaxSamples: 1440 } });
    f.data.handlers = { history: async payload => ({ scopeKey: 'scope-a', samples: mode === 'no-progress' ? [] : [sample(payload.afterSequence + 1, mode === 'byte-limit' ? { note: 'x'.repeat(120000) } : {})], truncated: true }) };
    const ui = mount({ service: f.service, initialLocale: 'en' });
    try {
      await ui.settle(); const count = f.called('history').length;
      assert.ok(count >= 1 && count <= 16, mode);
      if (mode === 'no-progress') assert.equal(count, 1);
      if (mode === 'byte-limit') assert.ok(count < 16);
      assert.match(ui.text(), /Source history was truncated/);
    } finally { ui.dispose(); }
  }
}));

test('unsupported runtime-default is disabled with a reason before draft save and preview', async () => withTimers(async () => {
  const f = fixture(); f.data.report.capabilities.supportsRuntimeDefault = false;
  const ui = mount({ service: f.service, initialLocale: 'en' });
  try {
    await ui.settle();
    assert.equal(ui.input('old-space').children.find(node => node.props.value === 'runtime-default').props.disabled, true);
    assert.match(ui.text(), /cannot safely restore the runtime default/);
    await ui.change('old-space', 'runtime-default'); assert.equal(ui.input('old-space').props.value, 'preserve');
    assert.equal(ui.button('Save draft').props.disabled, true);
    f.data.draft = { revision: 11, target: { ...preserve, oldSpace: { mode: 'runtime-default' } } };
    await ui.click('Reload saved draft'); assert.equal(ui.button('Preview launch plan').props.disabled, true);
    assert.equal(ui.button('Save draft').props.disabled, true);
    await ui.click('中文'); assert.match(ui.text(), /无法安全恢复运行时默认值/);
    assert.equal(f.called('saveDraft').length, 0); assert.equal(f.called('apply').length, 0);
  } finally { ui.dispose(); }
}));


test('normal restart preparation requires a second native call and never changes the observed host', async () => withTimers(async () => {
  const f = fixture(); Object.assign(f.data.report.capabilities, { canConfigureNextLaunch: true, canRestartSafely: false, canPrepareNormalRestart: true, supportsRuntimeDefault: true });
  f.data.report.launch.verification = 'unverified';
  f.data.operation = { ...f.data.operation, state: 'AWAITING_NORMAL_QUIT', stateRevision: 5, canCancel: false, target: preserve };
  f.data.handlers = { prepareRestart: async () => { f.data.operation = { ...f.data.operation, state: 'HELPER_PREPARED_WAITING_NORMAL_QUIT', stateRevision: 6 }; return clone(f.data.operation); } };
  const ui = mount({ service: f.service, initialLocale: 'en' });
  try {
    await ui.settle(); await ui.change('operation-id', 'operation-1'); await ui.click('Read status');
    assert.match(ui.text(), /A second desktop confirmation/); assert.match(ui.text(), /does not quit DSH/);
    const action = ui.button('Prepare restart after normal quit'); action.props.onClick(); action.props.onClick(); await ui.settle();
    assert.equal(f.called('prepareRestart').length, 1);
    const payload = f.called('prepareRestart')[0].payload;
    assert.deepEqual(Object.keys(payload).sort(), ['expectedStateRevision', 'operationId', 'requestId']);
    assert.equal(payload.operationId, 'operation-1'); assert.equal(payload.expectedStateRevision, 5); assert.ok(payload.requestId);
    assert.match(ui.text(), /Helper prepared · awaiting normal quit/); assert.match(ui.text(), /Restart helper prepared/);
    const observed = ui.all(node => node.props.className === 'oom-fact').find(node => ui.content(node.children[0]) === 'Currently observed heap limit');
    assert.equal(ui.content(observed.children[1]), '4 GiB');
    assert.equal(f.called('apply').length, 0);
    await ui.click('中文'); assert.match(ui.text(), /等待您手动从菜单正常退出/); assert.match(ui.text(), /当前宿主堆尚未按已保存目标完成验证/);
  } finally { ui.dispose(); }
}));

test('unknown restart preparation responses do not replay even after status still reports awaiting quit', async () => withTimers(async () => {
  const f = fixture(); f.data.report.capabilities.canPrepareNormalRestart = true;
  f.data.operation = { ...f.data.operation, state: 'AWAITING_NORMAL_QUIT', canCancel: false };
  f.data.handlers = { prepareRestart: async () => { throw { code: 'E_DISCONNECTED', message: 'Receipt unavailable.' }; } };
  const ui = mount({ service: f.service, initialLocale: 'en' });
  try {
    await ui.settle(); await ui.change('operation-id', 'operation-1'); await ui.click('Read status');
    const action = ui.button('Prepare restart after normal quit'); await ui.click('Prepare restart after normal quit');
    assert.match(ui.text(), /E_DISCONNECTED/); assert.match(ui.text(), /this request will not be replayed/);
    assert.equal(ui.button('Prepare restart after normal quit').props.disabled, true);
    action.props.onClick(); await ui.settle(); await ui.click('Read status');
    assert.equal(ui.button('Prepare restart after normal quit').props.disabled, true); assert.equal(f.called('prepareRestart').length, 1);
  } finally { ui.dispose(); }
}));

test('restart preparation is absent unless saved operation and explicit capability both apply', async () => withTimers(async () => {
  for (const [state, canPrepareNormalRestart] of [['AWAITING_NORMAL_QUIT', false], ['PREPARING', true], ['COMMITTED', true], ['RECOVERY_REQUIRED', true], ['HELPER_PREPARED_WAITING_NORMAL_QUIT', true]]) {
    const f = fixture(); f.data.report.capabilities.canPrepareNormalRestart = canPrepareNormalRestart; f.data.operation.state = state;
    const ui = mount({ service: f.service, initialLocale: 'en' });
    try {
      await ui.settle(); await ui.change('operation-id', 'operation-1'); await ui.click('Read status');
      assert.equal(ui.all(node => node.type === 'button' && ui.content(node) === 'Prepare restart after normal quit').length, 0, state);
      assert.equal(f.called('prepareRestart').length, 0);
    } finally { ui.dispose(); }
  }
}));

test('runtime-default remains selectable when the adapter explicitly supports it', async () => withTimers(async () => {
  const f = fixture(); f.data.report.capabilities.supportsRuntimeDefault = true;
  const ui = mount({ service: f.service, initialLocale: 'en' });
  try {
    await ui.settle(); assert.equal(ui.input('old-space').children.find(node => node.props.value === 'runtime-default').props.disabled, false);
    await ui.change('old-space', 'runtime-default'); await ui.click('Save draft');
    assert.deepEqual(f.called('saveDraft')[0].payload.target.oldSpace, { mode: 'runtime-default' });
    await ui.click('Preview launch plan'); assert.equal(ui.button('Apply with native confirmation').props.disabled, false);
  } finally { ui.dispose(); }
}));
