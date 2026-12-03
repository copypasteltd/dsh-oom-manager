import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { prepareStockRc5, stockRuntimeDescription, verifyRuntimeTree, safeRelative, patchStockHost, verifyPrimaryRuntime, HOST_ENTRY } from '../integration/desktop/prepare-stock-rc5.mjs';
import { inspectSupportedArchive, normalizeStockMain, patchMain, createPatchBundle } from '../integration/desktop/patch-rc5.mjs';
import { installationPlan } from '../integration/desktop/install-rc5.mjs';
import { hashFile } from '../integration/desktop/launch.mjs';
import { readMember } from '../integration/desktop/asar.mjs';
import { sha256 } from '../integration/desktop/protocol.mjs';
import { STOCK_BUILD, SUPPORTED_BUILD } from '../integration/desktop/supported-build.mjs';
const stock = process.env.DSH_STOCK_RC5_ARCHIVE;
const resources = process.env.DSH_RC5_RESOURCES || path.join(process.env.LOCALAPPDATA ?? os.tmpdir(), 'Programs', 'DeepSeek Harness', 'resources');
async function present(t) {
  if (!stock) { t.skip('DSH_STOCK_RC5_ARCHIVE must explicitly select the stock rc.5 archive fixture'); return false; }
  try { await fs.access(stock); await fs.access(path.join(resources, 'runtime', 'primary-runtime', 'runtime.json')); }
  catch { t.skip('Exact stock archive/primary runtime fixture not present'); return false; }
  if (await hashFile(stock) !== STOCK_BUILD.archiveSha256) { t.skip('Stock archive differs from supported exact build'); return false; }
  return true;
}
async function temporary(t) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-stock-bridge-test-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true })); return folder;
}
test('stock runtime relative paths reject escapes and Windows alternate streams', () => {
  for (const value of ['../outside', '/absolute', 'C:/file', 'node.exe:stream', 'a\\b', 'a//b', 'a/./b', 'a/../b', 'a\0b']) assert.throws(() => safeRelative(value), { code: 'E_RUNTIME_PATH' });
  assert.equal(safeRelative('node_modules/@deepseek-ai/dsh/package.json'), 'node_modules/@deepseek-ai/dsh/package.json');
});
test('physical tree verifier rejects altered, missing, extra and redirected files', async t => {
  const folder = await temporary(t), runtime = path.join(folder, 'dsh'); await fs.mkdir(runtime);
  const rows = [{ path: 'a.txt', bytes: 4, sha256: sha256('safe'), executable: false }];
  await fs.writeFile(path.join(runtime, 'a.txt'), 'safe'); assert.equal((await verifyRuntimeTree(runtime, rows)).files, 1);
  await fs.writeFile(path.join(runtime, 'a.txt'), 'evil'); await assert.rejects(verifyRuntimeTree(runtime, rows), { code: 'E_RUNTIME_INTEGRITY' });
  await fs.unlink(path.join(runtime, 'a.txt')); await assert.rejects(verifyRuntimeTree(runtime, rows), { code: 'E_RUNTIME_MISSING' });
  await fs.writeFile(path.join(runtime, 'unexpected'), 'x'); await assert.rejects(verifyRuntimeTree(runtime, rows), { code: 'E_RUNTIME_EXTRA' });
});
test('official stock main normalizes exactly and Host packageManager selects engine environment', async t => {
  if (!await present(t)) return;
  const baseline = await inspectSupportedArchive(stock); assert.equal(baseline.build, STOCK_BUILD);
  assert.equal(sha256(normalizeStockMain(baseline.main.toString('utf8'))), SUPPORTED_BUILD.mainSha256);
  assert.match(patchMain(baseline.main.toString('utf8'), baseline.build), /oomDesktopBridge/);
  const source = await readMember(baseline.archive, 'dsh/' + HOST_ENTRY), patched = patchStockHost(source.toString('utf8'));
  assert.throws(() => patchStockHost(patched), { code: 'E_UNSUPPORTED_BUILD' });
  const begin = patched.indexOf('...process.argv[5] === void 0'), end = patched.indexOf('\n\t});', begin);
  const expression = '({' + patched.slice(begin, end) + '})';
  for (const electron of [undefined, '44.7.0']) {
    const context = { process: { argv: ['node', 'host', 'runtime', 'profile', 'primary', 'pnpm', 'host-bin'], execPath: 'selected-engine', env: { PATH: 'safe-path' }, versions: { electron } }, delimiter: ';' };
    const result = vm.runInNewContext(expression, context);
    assert.equal(result.packageManager.command, 'selected-engine'); assert.equal(result.packageManager.env.DSH_DESKTOP_NODE_EXECUTABLE, 'selected-engine');
    assert.equal(result.packageManager.env.ELECTRON_RUN_AS_NODE, electron ? '1' : undefined);
    assert.equal(result.packageManager.env.PATH, 'host-bin;safe-path');
  }
  const description = await stockRuntimeDescription(baseline.archive);
  assert.equal(description.original.files.length, 20563); assert.equal(description.rows.length, 20564);
  assert.equal(description.descriptor.files.find(row => row.path === HOST_ENTRY).sha256, sha256(patched));
});
test('stock requires complete preparation and rejects untrusted primary runtime', async t => {
  if (!await present(t)) return;
  const folder = await temporary(t), output = path.join(folder, 'bundle');
  await assert.rejects(createPatchBundle({ archivePath: stock, outputDirectory: output }), { code: 'E_STOCK_PREPARATION' });
  await assert.rejects(verifyPrimaryRuntime(folder));
  await assert.rejects(fs.access(output), { code: 'ENOENT' });
});
test('failed stock extraction cleans only its newly created output', async t => {
  if (!await present(t)) return;
  const folder = await temporary(t), fakeResources = path.join(folder, 'installation', 'resources'), output = path.join(folder, 'partial');
  for (const name of ['runtime.json', 'dependencies/node/bin/node.exe', 'dependencies/pnpm/bin/pnpm.mjs', 'dependencies/pnpm/package.json']) {
    const target = path.join(fakeResources, 'runtime', 'primary-runtime', name); await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(path.join(resources, 'runtime', 'primary-runtime', name), target);
  }
  await assert.rejects(prepareStockRc5({ archivePath: stock, resourcesDirectory: fakeResources, outputDirectory: output }));
  await assert.rejects(fs.access(output), { code: 'ENOENT' });
  await fs.mkdir(output); await fs.writeFile(path.join(output, 'keep'), 'existing directory');
  await assert.rejects(prepareStockRc5({ archivePath: stock, resourcesDirectory: fakeResources, outputDirectory: output }), { code: 'E_OUTPUT_EXISTS' });
  assert.equal(await fs.readFile(path.join(output, 'keep'), 'utf8'), 'existing directory');
});
test('official stock preparation emits complete installable physical tree and read-only stock plan', async t => {
  if (!await present(t)) return;
  const folder = await temporary(t), output = path.join(folder, 'bundle');
  const productionBefore = await hashFile(path.join(resources, 'app.asar'));
  const prepared = await prepareStockRc5({ archivePath: stock, resourcesDirectory: resources, outputDirectory: output });
  assert.equal(prepared.runtimeFiles, 20564); assert.equal(prepared.metadata.baseline.archiveSha256, STOCK_BUILD.archiveSha256);
  assert.equal(await hashFile(path.join(output, 'runtime', 'node', 'node.exe')), STOCK_BUILD.nodeSha256);
  await promisify(execFile)(process.execPath, ['--check', path.join(output, 'review-main.js')]);
  await promisify(execFile)(process.execPath, ['--check', path.join(output, 'runtime', 'dsh', HOST_ENTRY)]);
  const fakeResources = path.join(folder, 'installation', 'resources'); await fs.mkdir(fakeResources, { recursive: true });
  await fs.copyFile(stock, path.join(fakeResources, 'app.asar'));
  for (const name of ['runtime.json', 'dependencies/node/bin/node.exe', 'dependencies/pnpm/bin/pnpm.mjs', 'dependencies/pnpm/package.json']) {
    const target = path.join(fakeResources, 'runtime', 'primary-runtime', name); await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(path.join(resources, 'runtime', 'primary-runtime', name), target);
  }
  const plan = await installationPlan({ bundleDirectory: output, resourcesDirectory: fakeResources });
  assert.equal(plan.stockPreparation, true); assert.equal(plan.profileWrites, false); assert.equal(plan.restartRequested, false);
  assert.equal(plan.originalArchiveSha256, STOCK_BUILD.archiveSha256);
  await fs.appendFile(path.join(output, 'runtime', 'dsh', 'package.json'), ' ');
  await assert.rejects(installationPlan({ bundleDirectory: output, resourcesDirectory: fakeResources }), { code: 'E_RUNTIME_INTEGRITY' });
  assert.equal(await hashFile(path.join(resources, 'app.asar')), productionBefore);
});
