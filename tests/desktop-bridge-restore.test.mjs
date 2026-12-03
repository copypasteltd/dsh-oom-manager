import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPatchBundle } from '../integration/desktop/patch-rc5.mjs';
import { restorationPlan } from '../integration/desktop/restore-rc5.mjs';
import { hashFile } from '../integration/desktop/launch.mjs';
import { SHELL_MODULES, SUPPORTED_BUILD } from '../integration/desktop/supported-build.mjs';
const baselinePath = process.env.DSH_RC5_BASELINE_ASAR || path.join(process.env.LOCALAPPDATA ?? os.tmpdir(), 'Programs', 'DeepSeek Harness', 'resources', 'app.asar');
test('restore plan binds exact original/candidate bytes, retains runtimes and rejects updates', async t => {
  try { await fs.access(baselinePath); } catch { t.skip('Pinned local baseline not present'); return; }
  if (await hashFile(baselinePath) !== SUPPORTED_BUILD.archiveSha256) { t.skip('Pinned local baseline changed'); return; }
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-desktop-restore-test-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const bundle = path.join(folder, 'bundle'), resources = path.join(folder, 'installation', 'resources');
  const result = await createPatchBundle({ archivePath: baselinePath, outputDirectory: bundle });
  const backup = path.join(resources, 'oom-manager-backup-' + 'a'.repeat(24));
  await fs.mkdir(backup, { recursive: true }); await fs.mkdir(path.join(resources, 'oom-manager-bridge'));
  await fs.copyFile(baselinePath, path.join(backup, 'app.asar'));
  await fs.copyFile(path.join(bundle, 'app.asar'), path.join(resources, 'app.asar'));
  for (const name of [...SHELL_MODULES, 'installed-manifest.json']) await fs.copyFile(path.join(bundle, 'oom-manager-bridge', name), path.join(resources, 'oom-manager-bridge', name));
  const metadata = { adapterId: SUPPORTED_BUILD.adapterId, originalArchiveSha256: SUPPORTED_BUILD.archiveSha256,
    candidateArchiveSha256: result.metadata.patchedArchiveSha256, manifest: result.metadata };
  await fs.writeFile(path.join(backup, 'original-metadata.json'), JSON.stringify(metadata));
  const before = await hashFile(path.join(resources, 'app.asar'));
  const plan = await restorationPlan({ backupDirectory: backup, resourcesDirectory: resources });
  assert.equal(plan.restoreArchiveSha256, SUPPORTED_BUILD.archiveSha256); assert.equal(plan.expectedArchiveSha256, before);
  assert.equal(plan.profileWrites, false); assert.equal(plan.restartRequested, false); assert.equal(plan.originalBackupRetained, true);
  assert.deepEqual(plan.retainRuntimeDirectories, ['runtime/dsh', 'runtime/node', 'runtime/host-bin']);
  assert.equal(await hashFile(path.join(resources, 'app.asar')), before, 'restore plan is read-only');
  await fs.appendFile(path.join(resources, 'app.asar'), 'changed by update');
  await assert.rejects(restorationPlan({ backupDirectory: backup, resourcesDirectory: resources }), { code: 'E_RESTORE_CONFLICT' });
  assert.equal(await hashFile(baselinePath), SUPPORTED_BUILD.archiveSha256, 'production unchanged');
});
