import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { assertPlainPath } from './config-store.mjs';
import { assertDesktopOffline } from './install-rc5.mjs';
import { hashFile } from './launch.mjs';
import { inspectSupportedArchive, patchMain } from './patch-rc5.mjs';
import { hashPatchedArchive } from './asar.mjs';
import { canonical, fail } from './protocol.mjs';
import { SHELL_MODULES, findBuild } from './supported-build.mjs';

export async function restorationPlan({ backupDirectory, resourcesDirectory }) {
  const backup = path.resolve(backupDirectory), resources = path.resolve(resourcesDirectory);
  await assertPlainPath(backup); await assertPlainPath(resources);
  if (path.dirname(backup) !== resources || !/^oom-manager-backup-[a-f0-9]{24}$/.test(path.basename(backup))) fail('E_RESTORE_PATH', 'Select the owned backup within the target resources directory');
  const record = JSON.parse(await fs.readFile(path.join(backup, 'original-metadata.json'), 'utf8'));
  const build = findBuild(record.originalArchiveSha256), manifest = record.manifest;
  if (!build || record.adapterId !== build.adapterId || manifest?.adapterId !== build.adapterId
    || manifest.baseline?.archiveSha256 !== build.archiveSha256 || record.candidateArchiveSha256 !== manifest.patchedArchiveSha256) fail('E_RESTORE_BACKUP', 'Backup metadata does not match a supported exact installation');
  const original = path.join(backup, 'app.asar'), current = path.join(resources, 'app.asar');
  await assertPlainPath(original); await assertPlainPath(current);
  if (await hashFile(original) !== build.archiveSha256) fail('E_RESTORE_BACKUP', 'Original archive backup changed');
  const baseline = await inspectSupportedArchive(original);
  const exactCandidate = await hashPatchedArchive(baseline.archive, 'lib/main.js', Buffer.from(patchMain(baseline.main.toString('utf8'), build)));
  if (exactCandidate !== manifest.patchedArchiveSha256) fail('E_RESTORE_BACKUP', 'Backup candidate digest is not the exact supported shell patch');
  if (await hashFile(current) !== manifest.patchedArchiveSha256) fail('E_RESTORE_CONFLICT', 'Current Desktop archive changed after this patch; preserve it for manual review');
  const installed = JSON.parse(await fs.readFile(path.join(resources, 'oom-manager-bridge', 'installed-manifest.json'), 'utf8'));
  if (canonical(installed) !== canonical(manifest)) fail('E_RESTORE_CONFLICT', 'Installed bridge metadata changed');
  for (const name of SHELL_MODULES) {
    const filename = path.join(resources, 'oom-manager-bridge', name); await assertPlainPath(filename);
    if (await hashFile(filename) !== manifest.moduleDigests[name]) fail('E_RESTORE_CONFLICT', 'Installed bridge module changed');
  }
  return { schemaVersion: 1, adapterId: build.adapterId, resourcesDirectory: resources, backupDirectory: backup,
    expectedArchiveSha256: manifest.patchedArchiveSha256, restoreArchiveSha256: build.archiveSha256,
    retainRuntimeDirectories: ['runtime/dsh', 'runtime/node', 'runtime/host-bin'],
    profileWrites: false, restartRequested: false, originalBackupRetained: true };
}
export async function restoreInstallation({ backupDirectory, resourcesDirectory }) {
  const plan = await restorationPlan({ backupDirectory, resourcesDirectory });
  await assertDesktopOffline();
  const resources = plan.resourcesDirectory, backup = plan.backupDirectory;
  const lockPath = path.join(resources, 'oom-manager-install.lock'), lock = await fs.open(lockPath, 'wx', 0o600);
  const temporary = path.join(resources, 'oom-manager-restore-' + randomBytes(12).toString('hex') + '.asar');
  let restored = false;
  try {
    await assertDesktopOffline(); await restorationPlan({ backupDirectory, resourcesDirectory });
    await fs.copyFile(path.join(backup, 'app.asar'), temporary, fs.constants.COPYFILE_EXCL);
    if (await hashFile(temporary) !== plan.restoreArchiveSha256) fail('E_RESTORE_BACKUP', 'Staged original archive changed');
    await assertDesktopOffline(); await restorationPlan({ backupDirectory, resourcesDirectory });
    await fs.rename(temporary, path.join(resources, 'app.asar')); restored = true;
    if (await hashFile(path.join(resources, 'app.asar')) !== plan.restoreArchiveSha256) fail('E_RECOVERY_REQUIRED', 'Restored archive failed readback');
    // Archive restoration disables the bridge. Retain all added files for safe,
    // reviewable cleanup rather than deleting possible external references.
    await fs.writeFile(path.join(backup, 'restoration-result.json'), JSON.stringify({ ...plan, restored: true, restoredAt: new Date().toISOString() }, null, 2), { flag: 'wx', mode: 0o600 });
    return { ...plan, restored: true, bridgeFilesRetained: true };
  } catch (error) { if (restored) error.effectState = 'applied'; throw error; }
  finally { await fs.unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); await lock.close(); await fs.unlink(lockPath); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [backupDirectory, resourcesDirectory, action, ...extra] = process.argv.slice(2);
  if (!backupDirectory || !resourcesDirectory || extra.length || action && action !== '--restore') {
    console.error('Usage: node integration/desktop/restore-rc5.mjs <owned-backup-directory> <resources-directory> [--restore]'); process.exitCode = 2;
  } else (action === '--restore' ? restoreInstallation : restorationPlan)({ backupDirectory, resourcesDirectory }).then(
    result => console.log(JSON.stringify(result, null, 2)), error => { console.error(error.code ?? 'E_RESTORE', error.message); process.exitCode = 1; });
}
