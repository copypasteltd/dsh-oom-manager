import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { readCrashes, CRASH_LIMITS } from '../src/host/diagnostics.mjs';
import { redact, redactText, sanitizeDiagnostic, DIAGNOSTIC_LIMITS } from '../src/shared/redact.mjs';

async function fixture(t) {
  // Real temporary files only. Never read the host's production logs.
  const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'oom-diagnostics-'));
  const logs = path.join(root, 'logs');
  await fs.mkdir(logs);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return { root, logs };
}
async function log(logs, name, text, time = '2026-01-01T00:00:00.000Z') {
  const target = path.join(logs, 'crash-' + name + '.log');
  await fs.writeFile(target, text);
  const date = new Date(time);
  await fs.utimes(target, date, date);
  return target;
}
function hasNoSecrets(value, secrets) {
  const text = JSON.stringify(value);
  // Boolean assertions keep fixture payloads out of failure output.
  for (const secret of secrets) assert.ok(!text.includes(secret), 'synthetic secret leaked');
}
function envelope(report) {
  return { reports: [report], coverage: { filesRead: 1, bytesRead: 100, truncated: false, unavailableFiles: 0, complete: true } };
}

// This file runs sequentially: the reader admits one scan at a time.
test('classifies direct failures, keeps exit134 distinct, and preserves evidence/metadata', async t => {
  const { logs } = await fixture(t);
  await log(logs, 'heap', 'time: 2026-01-02T03:04:05.000Z\napp: 0.1.0\nnode: 24.21.0\nelectron: 35.0.0\npid: 1234\nFATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory\nexitCode: 134\n', '2026-01-06T00:00:00Z');
  await log(logs, 'stack', 'RangeError: Maximum call stack size exceeded\nexitCode: 134\n', '2026-01-05T00:00:00Z');
  await log(logs, 'renderer', 'renderer process crashed\nexitCode: 134\n', '2026-01-04T00:00:00Z');
  await log(logs, 'abort', 'process exited with code 134\n', '2026-01-03T00:00:00Z');
  await log(logs, 'unknown', 'process exited with code 1\n', '2026-01-02T00:00:00Z');
  await log(logs, 'mention', 'A guide discusses out of memory; heap limit may be low.\nrenderer started normally\n', '2026-01-01T00:00:00Z');
  const result = await readCrashes({ logDirectory: logs });
  assert.deepEqual(result.reports.map(report => report.kind), ['heap-oom', 'stack-overflow', 'renderer-crash', 'abnormal-exit', 'unknown', 'unknown']);
  const report = result.reports[0];
  assert.equal(report.exitCode, 134);
  assert.equal(report.processId, 1234);
  assert.equal(report.time, '2026-01-02T03:04:05.000Z');
  assert.deepEqual(report.metadata, { app: '0.1.0', node: '24.21.0', electron: '35.0.0' });
  assert.equal(report.evidence[0].line, 6);
  assert.match(report.evidence[0].text, /FATAL ERROR/);
  assert.match(report.id, /^crash-[a-f0-9]{24}$/);
  assert.equal(result.coverage.filesRead, 6);
  assert.equal(result.coverage.bytesRead, result.reports.reduce((sum, entry) => sum + entry.coverage.bytesRead, 0));
  assert.equal(result.coverage.complete, true);
  assert.equal(result.coverage.truncated, false);
  assert.deepEqual(result, await readCrashes({ logDirectory: logs }));
});

test('explicit worker OOM and Electron renderer loss remain evidence based', async t => {
  const { logs } = await fixture(t);
  await log(logs, 'worker', 'Error [ERR_WORKER_OUT_OF_MEMORY]: Worker terminated due to reaching memory limit\n');
  await log(logs, 'electron', 'render-process-gone: reason=crashed\n');
  const result = await readCrashes({ logDirectory: logs });
  assert.deepEqual(new Set(result.reports.map(report => report.kind)), new Set(['heap-oom', 'renderer-crash']));
});

test('bounds prefix reads on oversized files and marks withheld tail evidence unknown', async t => {
  const { logs } = await fixture(t);
  const original = 'ordinary startup line\n' + 'x'.repeat(100000) + '\nFATAL ERROR: JavaScript heap out of memory\n';
  const target = await log(logs, 'oversized', original);
  const result = await readCrashes({ logDirectory: logs, byteLimit: 128 });
  assert.equal(result.coverage.bytesRead, 128);
  assert.equal(result.reports[0].coverage.bytesRead, 128);
  assert.equal(result.reports[0].coverage.truncated, true);
  assert.equal(result.reports[0].kind, 'unknown');
  assert.equal(result.coverage.complete, false);
  assert.ok(JSON.stringify(result).length < 4096);
  assert.equal((await fs.stat(target)).size, Buffer.byteLength(original));
});

test('truncated final fragments cannot become evidence or expose partial credentials', async t => {
  const { logs } = await fixture(t);
  const secret = 'synthetic-partial-fragment';
  await log(logs, 'fragment', 'FATAL ERROR: JavaScript heap out of memory\ntoken=' + secret);
  const result = await readCrashes({ logDirectory: logs });
  assert.equal(result.reports[0].kind, 'heap-oom');
  assert.equal(result.reports[0].coverage.truncated, true);
  hasNoSecrets(result, [secret]);
  await log(logs, 'entire-fragment', 'FATAL ERROR: JavaScript heap out of memory');
  const next = await readCrashes({ logDirectory: logs });
  const fragment = next.reports.find(report => report.evidence.length === 0);
  assert.ok(fragment);
  assert.equal(fragment.kind, 'unknown');
  assert.equal(fragment.coverage.truncated, true);
});

test('enforces file and total-byte budgets and sorts newest observed files', async t => {
  const { logs } = await fixture(t);
  for (let index = 0; index < 12; index++) {
    await log(logs, String(index), 'exitCode: 1\n' + 'padding\n'.repeat(20), new Date(Date.UTC(2026, 0, index + 1)).toISOString());
  }
  const limited = await readCrashes({ logDirectory: logs, limit: 2 });
  assert.equal(limited.reports.length, 2);
  assert.equal(limited.reports[0].time, '2026-01-12T00:00:00.000Z');
  assert.equal(limited.coverage.truncated, true);
  assert.equal(limited.coverage.complete, false);
  const bytes = await readCrashes({ logDirectory: logs, totalByteLimit: 25, byteLimit: 20 });
  assert.equal(bytes.coverage.bytesRead, 25);
  assert.ok(bytes.reports.length <= 2);
  assert.equal(bytes.coverage.truncated, true);
  assert.ok(bytes.reports.every(report => report.coverage.bytesRead <= 20));
});

test('bounds lines, individual evidence, evidence count and exported bytes', async t => {
  const { logs } = await fixture(t);
  await log(logs, 'many-lines', 'ordinary\n'.repeat(CRASH_LIMITS.lines + 1) + 'FATAL ERROR: JavaScript heap out of memory\n');
  await log(logs, 'many-errors', ('Error: ' + '字'.repeat(2000) + '\n').repeat(10));
  const result = await readCrashes({ logDirectory: logs });
  assert.equal(result.coverage.truncated, true);
  const missed = result.reports.find(report => report.kind === 'unknown' && report.evidence.length === 2);
  assert.ok(missed);
  for (const report of result.reports) {
    assert.ok(report.evidence.length <= DIAGNOSTIC_LIMITS.evidence);
    for (const item of report.evidence) {
      assert.ok(item.line <= CRASH_LIMITS.lines);
      assert.ok(Buffer.byteLength(item.text) <= DIAGNOSTIC_LIMITS.evidenceBytes);
    }
  }
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= DIAGNOSTIC_LIMITS.outputBytes);
});

test('only immediate regular crash-*.log files are read', async t => {
  const { logs } = await fixture(t);
  await log(logs, 'valid', 'exitCode: 1\n');
  await fs.writeFile(path.join(logs, 'ordinary.log'), 'FATAL ERROR: JavaScript heap out of memory\n');
  await fs.writeFile(path.join(logs, 'crash-bad.log.bak'), 'FATAL ERROR: JavaScript heap out of memory\n');
  await fs.mkdir(path.join(logs, 'crash-directory.log'));
  await fs.mkdir(path.join(logs, 'nested'));
  await log(path.join(logs, 'nested'), 'nested', 'FATAL ERROR: JavaScript heap out of memory\n');
  const result = await readCrashes({ logDirectory: logs });
  assert.equal(result.reports.length, 1);
  assert.equal(result.reports[0].kind, 'unknown');
  assert.equal(result.coverage.filesRead, 1);
  assert.equal(result.coverage.complete, true);
});

test('rejects crash file hard links and symlinks without reading their targets', async t => {
  const { root, logs } = await fixture(t);
  const outside = path.join(root, 'outside.log');
  await fs.writeFile(outside, 'FATAL ERROR: JavaScript heap out of memory\n');
  await fs.link(outside, path.join(logs, 'crash-hard.log'));
  let hasSymlink = true;
  try { await fs.symlink(outside, path.join(logs, 'crash-link.log'), 'file'); }
  catch (error) {
    if (process.platform !== 'win32' || !['EPERM', 'EACCES', 'ENOSYS'].includes(error.code)) throw error;
    hasSymlink = false; t.diagnostic('File symlink creation unavailable; hard-link and directory-junction refusal still tested.');
  }
  const result = await readCrashes({ logDirectory: logs });
  assert.equal(result.reports.length, 0);
  assert.equal(result.coverage.filesRead, 0);
  assert.equal(result.coverage.bytesRead, 0);
  assert.equal(result.coverage.unavailableFiles, hasSymlink ? 2 : 1);
  assert.equal(result.coverage.complete, false);
});

test('rejects configured symlink/junction roots and linked ancestors', async t => {
  const { root, logs } = await fixture(t);
  await log(logs, 'outside', 'FATAL ERROR: JavaScript heap out of memory\n');
  const alias = path.join(root, 'alias');
  await fs.symlink(logs, alias, process.platform === 'win32' ? 'junction' : 'dir');
  for (const logDirectory of [alias, path.join(alias, 'child')]) {
    const result = await readCrashes({ logDirectory });
    assert.equal(result.coverage.bytesRead, 0);
    assert.equal(result.reports.length, 0);
    assert.equal(result.coverage.unavailableFiles, 1);
    assert.equal(result.coverage.complete, false);
  }
});

test('missing and non-directory configured roots return truthful unavailable coverage', async t => {
  const { root } = await fixture(t);
  const file = path.join(root, 'not-a-directory');
  await fs.writeFile(file, 'private fixture\n');
  for (const logDirectory of [path.join(root, 'missing'), file]) {
    const result = await readCrashes({ logDirectory });
    assert.deepEqual(result, { reports: [], coverage: { truncated: false, bytesRead: 0, filesRead: 0, unavailableFiles: 1, complete: false } });
    assert.ok(!JSON.stringify(result).includes(root));
  }
});

test('zero budgets and an already-aborted signal do no reads and cannot claim completeness', async t => {
  const { logs } = await fixture(t);
  await log(logs, 'valid', 'FATAL ERROR: JavaScript heap out of memory\n');
  const signal = AbortSignal.abort();
  for (const options of [{ limit: 0 }, { byteLimit: 0 }, { totalByteLimit: 0 }, { timeBudgetMs: 0 }, { signal }]) {
    const result = await readCrashes({ logDirectory: logs, ...options });
    assert.equal(result.coverage.filesRead, 0);
    assert.equal(result.coverage.bytesRead, 0);
    assert.equal(result.coverage.truncated, true);
    assert.equal(result.coverage.complete, false);
  }
});

test('rejects traversal, invalid options and concurrent scans using shared public error codes', async t => {
  const { logs } = await fixture(t);
  const invalid = [
    {}, { logDirectory: '.' }, { logDirectory: path.parse(logs).root },
    { logDirectory: logs + path.sep + '..' + path.sep + 'logs' },
    { logDirectory: logs, limit: 11 }, { logDirectory: logs, byteLimit: 65537 },
    { logDirectory: logs, totalByteLimit: 1048577 }, { logDirectory: logs, timeBudgetMs: 2001 },
    { logDirectory: logs, signal: {} }, { logDirectory: logs, recursive: true },
  ];
  for (const options of invalid) await assert.rejects(readCrashes(options), { code: 'E_INPUT' });
  const first = readCrashes({ logDirectory: logs });
  await assert.rejects(readCrashes({ logDirectory: logs }), { code: 'E_RATE_LIMIT' });
  await first;
});

test('time budget and mid-scan cancellation stop large real directory scans', async t => {
  const { logs } = await fixture(t);
  for (let index = 0; index < 180; index++) await log(logs, String(index), 'ordinary\n');
  const controller = new AbortController();
  const start = performance.now();
  const first = readCrashes({ logDirectory: logs, signal: controller.signal });
  controller.abort();
  const result = await first;
  assert.equal(result.coverage.truncated, true);
  assert.equal(result.coverage.complete, false);
  assert.ok(performance.now() - start < 1000);
  // One in-flight fs request may still settle after cancellation. Await its callback turn.
  await new Promise(resolve => setTimeout(resolve, 20));
  const timeout = await readCrashes({ logDirectory: logs, timeBudgetMs: 1 });
  assert.equal(timeout.coverage.truncated, true);
  assert.equal(timeout.coverage.complete, false);
  await new Promise(resolve => setTimeout(resolve, 20));
});

test('slow directory opening is cancelled promptly and its late handle closes before another scan', async t => {
  const { logs } = await fixture(t);
  const original = fs.opendir;
  let enteredResolve, releaseResolve, closedResolve;
  const entered = new Promise(resolve => { enteredResolve = resolve; });
  const release = new Promise(resolve => { releaseResolve = resolve; });
  const closed = new Promise(resolve => { closedResolve = resolve; });
  const mock = t.mock.method(fs, 'opendir', async (...args) => {
    const handle = await original(...args);
    const close = handle.close.bind(handle);
    handle.close = async () => { await close(); closedResolve(); };
    enteredResolve();
    await release;
    return handle;
  });
  const controller = new AbortController();
  const scanning = readCrashes({ logDirectory: logs, signal: controller.signal });
  await entered;
  const start = performance.now();
  controller.abort();
  const result = await scanning;
  assert.ok(performance.now() - start < 500);
  assert.equal(result.coverage.truncated, true);
  assert.equal(result.coverage.complete, false);
  assert.equal(result.coverage.filesRead, 0);
  await assert.rejects(readCrashes({ logDirectory: logs }), { code: 'E_RATE_LIMIT' });
  releaseResolve();
  await closed;
  mock.mock.restore();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await readCrashes({ logDirectory: logs })).coverage.complete, true);
});

test('candidate discovery is capped and never claims the unobserved directory tail complete', async t => {
  const { logs } = await fixture(t);
  for (let index = 0; index <= CRASH_LIMITS.candidates; index++) await log(logs, String(index), 'ordinary\n');
  const result = await readCrashes({ logDirectory: logs });
  assert.equal(result.reports.length, 10);
  assert.equal(result.coverage.truncated, true);
  assert.equal(result.coverage.complete, false);
  assert.ok(result.coverage.bytesRead <= CRASH_LIMITS.totalBytes);
});

test('redacts nested keys, multiline auth, URL queries, common encodings and home paths', () => {
  const secrets = ['fixture-token-937', 'fixture-cookie-492', 'fixture-auth-836', 'ABCD-EFGH', 'query-private-205', 'path-account-742', 'fixture-key-body-526', 'nested-private-829'];
  const input = {
    nested: [{ access_token: secrets[0], deep: { deviceCode: secrets[3], cookie: secrets[1], auth: { bearer: secrets[2] } } }],
    text: 'Authorization: Bearer ' + secrets[2] + '\nCookie: sid=' + secrets[1] + '\nurl=https://user:pass@example.test/path?anything=' + secrets[4] + '#secret\n' +
      'device code is ' + secrets[3] + '\n' + 'C:\\Users\\path-account-742\\logs' + '\n/home/' + secrets[5] + '/logs\n' +
      '-----BEGIN PRIVATE KEY-----\n' + secrets[6] + '\n-----END PRIVATE KEY-----\n',
    encoded: encodeURIComponent(JSON.stringify({ refresh_token: secrets[0] })),
    doublyEncoded: encodeURIComponent(encodeURIComponent('token=' + secrets[0])),
    escaped: JSON.stringify({ inside: JSON.stringify({ token: secrets[7] }) }),
    unicode: '\\u0074\\u006f\\u006b\\u0065\\u006e=' + secrets[0],
  };
  const result = redact(input);
  hasNoSecrets(result, [...secrets, 'user:pass']);
  assert.equal(result.nested[0].access_token, '[REDACTED]');
  assert.equal(result.nested[0].deep.auth, '[REDACTED]');
  assert.ok(JSON.stringify(result).includes('[HOME]'));
  assert.ok(JSON.stringify(result).includes('example.test/path'));
  assert.equal(input.nested[0].access_token, secrets[0]);
});

test('quoted multiline secrets, folded headers and encoded line breaks stay private with true line numbers', async t => {
  const { logs } = await fixture(t);
  const secret = 'quoted-private-645';
  for (const text of [
    'token="prefix\\"' + secret + '"',
    'cookie="first\n' + secret + '"',
    'Authorization: Bearer first\n ' + secret + '\nordinary',
    '{"token":{"nested":"' + secret + '"}}',
  ]) hasNoSecrets(redactText(text), [secret]);
  await log(logs, 'encoded-lines', 'ordinary%0Aencoded\nFATAL ERROR: JavaScript heap out of memory\n');
  const result = await readCrashes({ logDirectory: logs });
  assert.equal(result.reports[0].evidence[0].line, 2);
});

test('synthetic secret fixture cannot escape through crash evidence or metadata', async t => {
  const { logs } = await fixture(t);
  const secrets = ['metadata-private-931', 'fixture-940-secret', 'ZZZZ-YYYY', 'unknown-query-524', 'home-fixture-736'];
  const text = 'app: token=' + secrets[0] + '\n' +
    'Error: ' + JSON.stringify({ nested: { token: secrets[1], device_code: secrets[2] } }) + '\n' +
    'Error: Authorization: Bearer ' + secrets[1] + '\n' +
    'Error: https://example.test/report?unlabeled=' + secrets[3] + '\n' +
    'Error: /home/' + secrets[4] + '/crash.log\n' +
    'FATAL ERROR: JavaScript heap out of memory\n';
  await log(logs, 'token-filename-' + secrets[1], text);
  const result = await readCrashes({ logDirectory: logs });
  assert.equal(result.reports[0].kind, 'heap-oom');
  hasNoSecrets(result, secrets);
  assert.equal(result.reports[0].evidence.at(-1).line, 6);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= DIAGNOSTIC_LIMITS.outputBytes);
});

test('sanitizeDiagnostic rebuilds the documented schema and omits raw/env/execArgv fields', () => {
  const secret = 'export-private-726';
  const report = {
    id: 'opaque-id', time: '2026-01-01T00:00:00Z', kind: 'heap-oom', exitCode: 134, processId: 42,
    evidence: [{ line: 7, text: 'FATAL ERROR: JavaScript heap out of memory token=' + secret, raw: secret }],
    metadata: { app: '0.1.0', node: '24.21.0', electron: null, env: { TOKEN: secret }, execArgv: [secret] },
    coverage: { bytesRead: 100, truncated: false, path: secret },
    env: { TOKEN: secret }, execArgv: [secret], raw: secret, rawLogs: secret, logDirectory: secret,
  };
  const source = { ...envelope(report), env: secret, raw: secret };
  const result = sanitizeDiagnostic(source);
  assert.deepEqual(Object.keys(result).sort(), ['coverage', 'reports']);
  assert.deepEqual(Object.keys(result.reports[0]).sort(), ['coverage', 'evidence', 'exitCode', 'id', 'kind', 'metadata', 'processId', 'time']);
  assert.deepEqual(Object.keys(result.reports[0].metadata).sort(), ['app', 'electron', 'node']);
  assert.deepEqual(Object.keys(result.reports[0].evidence[0]).sort(), ['line', 'text']);
  hasNoSecrets(result, [secret]);
  assert.equal(report.raw, secret);
  assert.deepEqual(sanitizeDiagnostic(result), result);
});

test('nested redaction and allowlisted exports are bounded and do not invoke accessors', () => {
  let accessed = false;
  const malicious = { get text() { accessed = true; throw new Error('getter should not run'); }, line: 1 };
  const input = { reports: Array.from({ length: 50 }, () => ({ evidence: [malicious, ...Array.from({ length: 20 }, () => ({ line: 2, text: '字'.repeat(2000) }))], kind: 'not-a-kind', metadata: {}, coverage: {} })), coverage: { complete: true } };
  const result = sanitizeDiagnostic(input);
  assert.equal(accessed, false);
  assert.equal(result.reports.length, 10);
  assert.equal(result.reports[0].kind, 'unknown');
  assert.equal(result.coverage.truncated, true);
  assert.equal(result.coverage.complete, false);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= DIAGNOSTIC_LIMITS.outputBytes);
  const cycle = { safe: 'ordinary', get hidden() { accessed = true; throw new Error('getter should not run'); } }; cycle.self = cycle;
  const redacted = redact(cycle);
  assert.equal(accessed, false);
  assert.equal(redacted.self, '[REDACTED: circular]');
  assert.equal(redactText('x'.repeat(100000)), '[REDACTED: oversized text]');
});
