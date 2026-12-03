import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { hostEnvironment, packagedCatalog, probePackagedVersion, selectLaunch } from '../integration/desktop/launch.mjs';
const config = { runtimeId: 'packaged-node', oldSpace: { mode: 'explicit', limitMiB: 16384 } };
const catalog = { runtimeDir: '/physical/runtime/dsh', entry: '/physical/runtime/dsh/host.js', runtimes: [
  { runtimeId: 'packaged-node', executable: '/physical/runtime/node/node.exe', runtimeDigest: 'a'.repeat(64) },
  { runtimeId: 'packaged-electron', executable: '/physical/DeepSeek Harness.exe', runtimeDigest: 'b'.repeat(64) },
] };
const input = { config, catalog, runtimeDir: catalog.runtimeDir, entry: catalog.entry, projectDir: '/profile', primaryRuntime: '/physical/runtime/primary-runtime',
  packageManager: { pnpm: '/physical/pnpm.mjs', nodeBin: '/physical/host-bin' }, environment: { NODE_OPTIONS: '', Node_Path: '/external-modules', ELECTRON_RUN_AS_NODE: '1', PATH: '/original', SAFE: 'kept' } };
test('packaged Node launch receives one explicit 16 GiB flag and only physical runtime args', () => {
  const launch = selectLaunch(input);
  assert.equal(launch.executable, catalog.runtimes[0].executable);
  assert.deepEqual(launch.args, ['--expose-internals', '--max-old-space-size=16384', catalog.entry, catalog.runtimeDir, '/profile', '/physical/runtime/primary-runtime', '/physical/pnpm.mjs', '/physical/host-bin']);
  assert.deepEqual(launch.environment, { PATH: '/original', SAFE: 'kept', DSH_OOM_BRIDGE_PROTOCOL: '1' });
  assert.equal(input.environment.NODE_OPTIONS, '');
});
test('packaged Electron uses regular physical runtime and ELECTRON_RUN_AS_NODE', () => {
  const launch = selectLaunch({ ...input, config: { ...config, runtimeId: 'packaged-electron', oldSpace: { mode: 'explicit', limitMiB: 8192 } } });
  assert.equal(launch.executable, catalog.runtimes[1].executable);
  assert.equal(launch.environment.ELECTRON_RUN_AS_NODE, '1');
  assert.equal(launch.args[1], '--max-old-space-size=8192'); assert.equal(launch.args[3], catalog.runtimeDir);
  assert.equal(launch.environment.NODE_OPTIONS, undefined);
});
test('runtime-default omits only the owned heap flag', () => {
  const launch = selectLaunch({ ...input, config: { runtimeId: 'packaged-electron', oldSpace: { mode: 'runtime-default' } } });
  assert.equal(launch.args[0], '--expose-internals'); assert.equal(launch.args[1], catalog.entry);
  assert.equal(launch.args.some(arg => arg.startsWith('--max-old-space-size')), false);
  assert.equal(launch.environment.ELECTRON_RUN_AS_NODE, '1');
});
test('catalog refuses arbitrary executable IDs, entry paths and inspector arguments', () => {
  for (const runtimeId of ['node', 'https://evil.test', 'C:/custom/node.exe']) assert.throws(() => selectLaunch({ ...input, config: { ...config, runtimeId } }), { code: 'E_RUNTIME' });
  assert.throws(() => selectLaunch({ ...input, runtimeDir: '/app.asar/runtime' }), { code: 'E_RUNTIME' });
  assert.throws(() => selectLaunch({ ...input, entry: '/custom.js' }), { code: 'E_RUNTIME' });
  assert.throws(() => selectLaunch({ ...input, inspectPort: 9229 }), { code: 'E_RUNTIME' });
});
test('environment copies never overwrite process/global NODE_OPTIONS', () => {
  const before = process.env.NODE_OPTIONS;
  assert.throws(() => hostEnvironment({ node_options: '--use-system-ca', ELECTRON_RUN_AS_NODE: '1' }, 'packaged-node'), { code: 'E_ENV_CONFLICT' });
  assert.throws(() => hostEnvironment({ NODE_OPTIONS: '--max-old-space-size=8192' }, 'packaged-electron'), { code: 'E_ENV_CONFLICT' });
  assert.equal(hostEnvironment({ node_options: '', ELECTRON_RUN_AS_NODE: '1' }, 'packaged-node').NODE_OPTIONS, undefined);
  assert.equal(process.env.NODE_OPTIONS, before);
});
test('version probe reports the actual selected Node engine, including Electron Node mode', async () => {
  const plain = await probePackagedVersion({ runtimeId: 'packaged-node', executable: process.execPath });
  assert.equal(plain, process.versions.node);
  if (process.platform === 'win32') {
    const electron = process.env.DSH_RC5_ELECTRON || path.join(process.env.LOCALAPPDATA ?? os.tmpdir(), 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe');
    try { await fs.access(electron); } catch { return; }
    const electronNode = await probePackagedVersion({ runtimeId: 'packaged-electron', executable: electron });
    assert.match(electronNode, /^[0-9]+\.[0-9]+\.[0-9]+$/);
    assert.notEqual(electronNode, '');
  }
});
test('physical catalog validates host entry and refuses linked runtime', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-desktop-catalog-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const resourcesPath = path.join(directory, 'resources'), runtimeDir = path.join(resourcesPath, 'runtime', 'dsh');
  const entry = path.join(runtimeDir, 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'index.js');
  await fs.mkdir(path.dirname(entry), { recursive: true }); await fs.writeFile(entry, '// fixed host');
  for (const relative of ['runtime/node/node.exe', 'runtime/dsh/package.json', 'runtime/primary-runtime/dependencies/pnpm/bin/pnpm.mjs', 'runtime/host-bin/node', 'runtime/host-bin/node.cmd']) {
    const target = path.join(resourcesPath, relative); await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, 'fixture');
  }
  const executable = path.join(directory, 'DeepSeek Harness.exe'); await fs.writeFile(executable, 'fixture');
  const result = await packagedCatalog({ resourcesPath, electronExecutable: executable });
  assert.equal(result.runtimeDir, runtimeDir); assert.equal(result.runtimes.length, 2);
  const realRuntime = path.join(resourcesPath, 'runtime', 'dsh-real');
  await fs.rename(runtimeDir, realRuntime);
  await fs.symlink(realRuntime, runtimeDir, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(packagedCatalog({ resourcesPath, electronExecutable: executable }), { code: 'E_PATH' });
});
