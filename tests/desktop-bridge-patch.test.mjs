import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readArchive, readMember, hashPatchedArchive, writePatchedArchive } from '../integration/desktop/asar.mjs';
import { patchMain, replaceOnce, inspectSupportedArchive, createPatchBundle } from '../integration/desktop/patch-rc5.mjs';
import { installationPlan } from '../integration/desktop/install-rc5.mjs';
import { hashFile } from '../integration/desktop/launch.mjs';
import { sha256 } from '../integration/desktop/protocol.mjs';
import { SUPPORTED_BUILD } from '../integration/desktop/supported-build.mjs';

const baselinePath = process.env.DSH_RC5_BASELINE_ASAR || path.join(process.env.LOCALAPPDATA ?? os.tmpdir(), 'Programs', 'DeepSeek Harness', 'resources', 'app.asar');
async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-desktop-patch-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true })); return directory;
}
test('anchor replacement refuses missing and ambiguous source instead of generic patching', () => {
  assert.throws(() => replaceOnce('aa aa', 'aa', 'x'), { code: 'E_PATCH_ANCHOR' });
  assert.throws(() => patchMain('unrelated Electron shell'), { code: 'E_PATCH_ANCHOR' });
});
test('ASAR replacement preserves unrelated members and recomputes target integrity', async t => {
  const directory = await fixture(t), main = Buffer.from('old-main'), sibling = Buffer.from('unchanged sibling');
  const header = { files: { 'main.js': { size: main.length, offset: '0', integrity: { algorithm: 'SHA256', hash: sha256(main), blockSize: 4, blocks: [] } },
    'other.txt': { size: sibling.length, offset: String(main.length) } } };
  const json = Buffer.from(JSON.stringify(header)), headerSize = Math.ceil((json.length + 8) / 4) * 4;
  const prefix = Buffer.alloc(headerSize + 8); prefix.writeUInt32LE(4, 0); prefix.writeUInt32LE(headerSize, 4); prefix.writeUInt32LE(headerSize - 4, 8); prefix.writeUInt32LE(json.length, 12); json.copy(prefix, 16);
  const archivePath = path.join(directory, 'original.asar'); await fs.writeFile(archivePath, Buffer.concat([prefix, main, sibling]));
  const archive = await readArchive(archivePath), patched = Buffer.from('a longer replacement main'), target = path.join(directory, 'patched.asar');
  await writePatchedArchive(archive, 'main.js', patched, target);
  const result = await readArchive(target);
  assert.deepEqual(await readMember(result, 'main.js'), patched); assert.deepEqual(await readMember(result, 'other.txt'), sibling);
  assert.equal(result.header.files['main.js'].integrity.hash, sha256(patched));
  assert.equal(await hashFile(target), await hashPatchedArchive(archive, 'main.js', patched));
});
test('unsupported archive is refused before creating bundle output', async t => {
  const directory = await fixture(t), input = path.join(directory, 'other.asar'), output = path.join(directory, 'out');
  await fs.writeFile(input, 'not the supported rc.5 shell');
  await assert.rejects(createPatchBundle({ archivePath: input, outputDirectory: output }), { code: 'E_UNSUPPORTED_BUILD' });
  await assert.rejects(fs.access(output), { code: 'ENOENT' });
});
test('pinned installed rc.5 creates reviewable bundle with exact shell hooks and read-only install plan', async t => {
  try { await fs.access(baselinePath); } catch { t.skip('Pinned local rc.5 archive not present'); return; }
  if (await hashFile(baselinePath) !== SUPPORTED_BUILD.archiveSha256) { t.skip('Local rc.5 baseline has changed'); return; }
  const directory = await fixture(t), outputDirectory = path.join(directory, 'review-bundle');
  const before = await hashFile(baselinePath), supported = await inspectSupportedArchive(baselinePath);
  const patchedMain = patchMain(supported.main.toString('utf8'));
  assert.match(patchedMain, /oomDesktopBridge[?]\.handleChildMessage\(child, message\)/);
  assert.match(patchedMain, /!sessionEnding && !skipQuitConfirmation && !shellInstallerOwnsQuit/);
  assert.match(patchedMain, /attachChild\(child, \(\) => this.stopping && this.shutdownCompleted && this.oomGracefulExit === true && !this.failureReported\)/);
  assert.match(patchedMain, /url.pathToFileURL/);
  await assert.rejects(createPatchBundle({ archivePath: baselinePath, outputDirectory: path.join(path.dirname(baselinePath), 'should-not-create-oom-patch') }), { code: 'E_OUTPUT_PATH' });
  const result = await createPatchBundle({ archivePath: baselinePath, outputDirectory });
  const original = path.join(directory, 'resources'); await fs.mkdir(original);
  await fs.copyFile(baselinePath, path.join(original, 'app.asar'));
  const plan = await installationPlan({ bundleDirectory: outputDirectory, resourcesDirectory: original });
  assert.equal(plan.quitRequested, false); assert.equal(plan.restartRequested, false); assert.equal(plan.profileWrites, false);
  assert.equal(result.metadata.baseline.archiveSha256, before); assert.equal(result.metadata.transactionalRestart, false);
  await promisify(execFile)(process.execPath, ['--check', path.join(outputDirectory, 'review-main.js')]);
  assert.equal(await hashFile(baselinePath), before, 'production archive remained read-only');
  const module = path.join(outputDirectory, 'oom-manager-bridge', 'protocol.mjs'); await fs.appendFile(module, '\n// tampered');
  await assert.rejects(installationPlan({ bundleDirectory: outputDirectory, resourcesDirectory: original }), { code: 'E_INSTALL_BUNDLE' });
});
