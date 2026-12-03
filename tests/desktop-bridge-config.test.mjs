import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { LaunchConfigStore, CONFIG_BASENAME } from '../integration/desktop/config-store.mjs';
import { oldSpace } from '../integration/desktop/protocol.mjs';

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-desktop-config-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  let generation = 'a'.repeat(64);
  const store = new LaunchConfigStore({ configPath: path.join(directory, CONFIG_BASENAME), resolveGeneration: async () => generation });
  return { directory, store, updateGeneration: () => { generation = 'b'.repeat(64); } };
}
test('missing config defaults to explicit 16384 without creating a profile file', async t => {
  const { directory, store } = await fixture(t), value = await store.read();
  assert.equal(value.config.schemaVersion, 1); assert.equal(value.config.oldSpace.limitMiB, 16384);
  assert.equal(value.config.runtimeId, 'packaged-node'); assert.equal(value.config.revision, 0);
  assert.deepEqual(await fs.readdir(directory), []);
});
test('stock defaults preserve Electron and omit an owned heap override', async t => {
  const { directory } = await fixture(t);
  const store = new LaunchConfigStore({ configPath: path.join(directory, 'stock.json'), resolveGeneration: async () => 'a'.repeat(64),
    defaultLaunch: { runtimeId: 'packaged-electron', oldSpace: { mode: 'runtime-default' } } });
  const current = await store.read(); assert.equal(current.config.runtimeId, 'packaged-electron');
  assert.deepEqual(current.config.oldSpace, { mode: 'runtime-default' });
  const saved = await store.compareAndSwap(current.expected, { runtimeId: 'packaged-node', oldSpace: { mode: 'preserve' } });
  assert.deepEqual(saved.config.oldSpace, { mode: 'runtime-default' });
});
test('CAS persists runtime and heap, preserve retains last explicit heap, stale writer loses', async t => {
  const { store } = await fixture(t), initial = await store.read();
  const first = await store.compareAndSwap(initial.expected, { runtimeId: 'packaged-node', oldSpace: { mode: 'explicit', limitMiB: 8192 } });
  assert.equal(first.config.revision, 1); assert.equal(first.config.oldSpace.limitMiB, 8192);
  const second = await store.compareAndSwap(first.expected, { runtimeId: 'packaged-electron', oldSpace: { mode: 'preserve' } });
  assert.equal(second.config.revision, 2); assert.equal(second.config.oldSpace.limitMiB, 8192);
  await assert.rejects(store.compareAndSwap(first.expected, { runtimeId: 'packaged-node', oldSpace: { mode: 'preserve' } }), { code: 'E_CONFIG_CONFLICT' });
});
test('digest catches same-revision edits and generation rejects updates', async t => {
  const { store, updateGeneration } = await fixture(t), initial = await store.read();
  const first = await store.compareAndSwap(initial.expected, { runtimeId: 'packaged-node', oldSpace: { mode: 'preserve' } });
  await fs.appendFile(store.configPath, ' ');
  await assert.rejects(store.check(first.expected), { code: 'E_CONFIG_CONFLICT' });
  updateGeneration(); await assert.rejects(store.read(), { code: 'E_GENERATION' });
});
test('all valid 256 MiB targets accepted and adjacent/noninteger targets rejected', () => {
  for (let n = 256; n <= 32768; n += 256) {
    assert.deepEqual(oldSpace({ mode: 'explicit', limitMiB: n }), { mode: 'explicit', limitMiB: n });
    assert.throws(() => oldSpace({ mode: 'explicit', limitMiB: n - 1 }), { code: 'E_HEAP' });
    assert.throws(() => oldSpace({ mode: 'explicit', limitMiB: n + 1 }), { code: 'E_HEAP' });
  }
  for (const limitMiB of [0, -256, 33024, 1024.5, '16384', NaN, Infinity]) assert.throws(() => oldSpace({ mode: 'explicit', limitMiB }), { code: 'E_HEAP' });
  assert.throws(() => oldSpace({ mode: 'preserve', limitMiB: 16384 }), { code: 'E_HEAP' });
});
test('strict schema rejects executable/URL/argv/env and future version', async t => {
  const { store } = await fixture(t), current = await store.read();
  for (const key of ['executable', 'url', 'argv', 'env', 'confirmed']) {
    await fs.writeFile(store.configPath, JSON.stringify({ ...current.config, [key]: 'forbidden' }));
    await assert.rejects(store.read(), { code: 'E_INPUT' });
  }
  await fs.writeFile(store.configPath, JSON.stringify({ ...current.config, schemaVersion: 2 }));
  await assert.rejects(store.read(), { code: 'E_CONFIG_VERSION' });
  await fs.writeFile(store.configPath, 'x'.repeat(8193));
  await assert.rejects(store.read(), { code: 'E_CONFIG' });
});
test('config path refuses links rather than following a redirected user file', async t => {
  const { store, directory } = await fixture(t);
  const real = path.join(directory, 'real.json');
  await fs.writeFile(real, JSON.stringify((await store.read()).config));
  try { await fs.symlink(real, store.configPath, 'file'); }
  catch (error) { if (error.code === 'EPERM') { t.skip('Windows file symlink privilege unavailable'); return; } throw error; }
  await assert.rejects(store.read(), { code: 'E_PATH' });
});
test('expired authority at final CAS publication preserves config and removes staging', async t => {
  const { store, directory } = await fixture(t), initial = await store.read(); let checks = 0;
  await assert.rejects(store.compareAndSwap(initial.expected, { runtimeId: 'packaged-node', oldSpace: { mode: 'explicit', limitMiB: 8192 } },
    { guard: () => { if (++checks === 2) throw Object.assign(new Error('expired'), { code: 'E_REQUEST_EXPIRED' }); } }), { code: 'E_REQUEST_EXPIRED' });
  assert.equal(checks, 2); assert.equal((await store.read()).source, 'default');
  assert.deepEqual(await fs.readdir(directory), []);
});
test('concurrent expected revision permits exactly one writer and never steals a lock', async t => {
  const { store } = await fixture(t), current = await store.read();
  const results = await Promise.allSettled([8192, 12288].map(limitMiB => store.compareAndSwap(current.expected, { runtimeId: 'packaged-node', oldSpace: { mode: 'explicit', limitMiB } })));
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal((await store.read()).config.revision, 1);
  await fs.writeFile(store.configPath + '.lock', 'owned elsewhere');
  await assert.rejects(store.compareAndSwap((await store.read()).expected, { runtimeId: 'packaged-node', oldSpace: { mode: 'preserve' } }), { code: 'E_CONFIG_BUSY' });
  assert.equal(await fs.readFile(store.configPath + '.lock', 'utf8'), 'owned elsewhere');
});
