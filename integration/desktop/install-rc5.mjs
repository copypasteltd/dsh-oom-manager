import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomBytes } from 'node:crypto';
import { hashPatchedArchive, readArchive, readMember } from './asar.mjs';
import { assertPlainPath } from './config-store.mjs';
import { hashFile } from './launch.mjs';
import { inspectSupportedArchive, patchMain } from './patch-rc5.mjs';
import { canonical, digest, fail, sha256 } from './protocol.mjs';
import { SHELL_MODULES, SUPPORTED_BUILD, STOCK_BUILD } from './supported-build.mjs';
import { HOST_BIN, copyRuntimeTree, verifyRuntimeTree, verifyStockBundleRuntime, stockRuntimeDescription } from './prepare-stock-rc5.mjs';

export async function installationPlan({ bundleDirectory, resourcesDirectory }) {
  const bundle = path.resolve(bundleDirectory), resources = path.resolve(resourcesDirectory);
  await assertPlainPath(bundle); await assertPlainPath(resources);
  if (path.basename(resources).toLowerCase() !== 'resources') fail('E_INSTALL_PATH', 'Select the Desktop resources directory');
  const archive = path.join(resources, 'app.asar');
  const baseline = await inspectSupportedArchive(archive);
  const manifestPath = path.join(bundle, 'oom-manager-bridge', 'installed-manifest.json');
  await assertPlainPath(manifestPath);
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  const build = baseline.build;
  if (manifest.schemaVersion !== 1 || manifest.adapterId !== build.adapterId
    || manifest.baseline?.archiveSha256 !== build.archiveSha256 || manifest.baseline?.mainSha256 !== build.mainSha256) fail('E_INSTALL_BUNDLE', 'Patch manifest is not for the supported rc.5 baseline');
  const candidate = path.join(bundle, 'app.asar'); await assertPlainPath(candidate);
  if (await hashFile(candidate) !== manifest.patchedArchiveSha256) fail('E_INSTALL_BUNDLE', 'Prepared archive changed');
  const prepared = await readArchive(candidate);
  const expectedMain = Buffer.from(patchMain(baseline.main.toString('utf8'), build));
  if (sha256(expectedMain) !== manifest.patchedMainSha256
    || sha256(await readMember(prepared, 'lib/main.js')) !== manifest.patchedMainSha256
    || await hashPatchedArchive(baseline.archive, 'lib/main.js', expectedMain) !== manifest.patchedArchiveSha256) fail('E_INSTALL_BUNDLE', 'Prepared archive differs from the exact supported patch');
  for (const name of SHELL_MODULES) {
    const source = path.join(bundle, 'oom-manager-bridge', name); await assertPlainPath(source);
    if (await hashFile(source) !== manifest.moduleDigests?.[name]
      || await hashFile(path.join(path.dirname(fileURLToPath(import.meta.url)), name)) !== manifest.moduleDigests[name]) fail('E_INSTALL_BUNDLE', 'Prepared adapter module differs from this reviewed distribution');
  }
  const bridge = path.join(resources, 'oom-manager-bridge');
  try { await fs.lstat(bridge); fail('E_INSTALL_EXISTS', 'An installed bridge already exists; review its backup first'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (build === STOCK_BUILD) {
    const description = await verifyStockBundleRuntime({ bundleDirectory: bundle, resourcesDirectory: resources, baseline });
    if (manifest.stockRuntime?.originalFiles !== STOCK_BUILD.runtimeFileCount || manifest.stockRuntime.preparedFiles !== description.rows.length
      || manifest.stockRuntime.preparedManifestDigest !== digest(description.rows)
      || manifest.stockRuntime.preparedDescriptorSha256 !== sha256(description.descriptorBytes)
      || manifest.stockRuntime.patchedHostSha256 !== sha256(description.patchedHost)
      || manifest.stockRuntime.nodeSha256 !== STOCK_BUILD.nodeSha256
      || manifest.stockRuntime.primaryManifestSha256 !== STOCK_BUILD.primaryManifestSha256) fail('E_INSTALL_BUNDLE', 'Stock runtime metadata differs from the approved physical tree');
    for (const name of ['dsh', 'node', 'host-bin']) {
      try { await fs.lstat(path.join(resources, 'runtime', name)); fail('E_INSTALL_EXISTS', 'Stock physical runtime destination already exists; preserve it and review manually'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }
  return { schemaVersion: 1, adapterId: build.adapterId, resourcesDirectory: resources, stockPreparation: build === STOCK_BUILD,
    originalArchiveSha256: build.archiveSha256, candidateArchiveSha256: manifest.patchedArchiveSha256,
    writes: ['backup original archive and metadata', 'install physical oom-manager-bridge', 'replace app.asar'],
    profileWrites: false, quitRequested: false, restartRequested: false, manifest };
}
export async function assertDesktopOffline() {
  if (process.platform !== 'win32') fail('E_PLATFORM', 'Installation supports Windows only');
  const { stdout } = await promisify(execFile)('tasklist.exe', ['/FI', 'IMAGENAME eq DeepSeek Harness.exe', '/FO', 'CSV', '/NH'], {
    windowsHide: true, timeout: 10000, maxBuffer: 256 * 1024,
  });
  if (stdout.toLowerCase().includes('deepseek harness.exe')) fail('E_DESKTOP_RUNNING', 'Quit Desktop normally before installing the reviewed patch');
}
export async function installPreparedBundle({ bundleDirectory, resourcesDirectory }) {
  const plan = await installationPlan({ bundleDirectory, resourcesDirectory });
  await assertDesktopOffline();
  const resources = plan.resourcesDirectory, archive = path.join(resources, 'app.asar');
  const lockPath = path.join(resources, 'oom-manager-install.lock');
  const lock = await fs.open(lockPath, 'wx', 0o600);
  const id = randomBytes(12).toString('hex');
  const backup = path.join(resources, 'oom-manager-backup-' + id), stage = path.join(resources, 'oom-manager-stage-' + id);
  let archiveReplaced = false, bridgeInstalled = false; const installedRuntime = [];
  let description;
  try {
    await assertDesktopOffline(); await inspectSupportedArchive(archive);
    await fs.mkdir(backup, { mode: 0o700 });
    await fs.copyFile(archive, path.join(backup, 'app.asar'), fs.constants.COPYFILE_EXCL);
    if (await hashFile(path.join(backup, 'app.asar')) !== plan.originalArchiveSha256) fail('E_BACKUP', 'Original archive backup failed verification');
    await fs.writeFile(path.join(backup, 'original-metadata.json'), JSON.stringify({ ...plan, createdAt: new Date().toISOString() }, null, 2), { flag: 'wx', mode: 0o600 });
    await fs.mkdir(stage, { mode: 0o700 });
    const source = path.resolve(bundleDirectory);
    if (plan.stockPreparation) {
      const baseline = await inspectSupportedArchive(archive);
      description = await verifyStockBundleRuntime({ bundleDirectory: source, resourcesDirectory: resources, baseline });
      await fs.mkdir(path.join(stage, 'runtime'), { mode: 0o700 });
      await copyRuntimeTree(path.join(source, 'runtime', 'dsh'), path.join(stage, 'runtime', 'dsh'), description.rows);
      for (const name of ['node', 'host-bin']) {
        await fs.mkdir(path.join(stage, 'runtime', name), { mode: 0o700 });
        const names = name === 'node' ? ['node.exe'] : Object.keys(HOST_BIN);
        for (const file of names) await fs.copyFile(path.join(source, 'runtime', name, file), path.join(stage, 'runtime', name, file), fs.constants.COPYFILE_EXCL);
      }
      await verifyStockBundleRuntime({ bundleDirectory: stage, resourcesDirectory: resources, baseline });
    }
    await fs.copyFile(path.join(source, 'app.asar'), path.join(stage, 'app.asar'), fs.constants.COPYFILE_EXCL);
    await fs.mkdir(path.join(stage, 'oom-manager-bridge'), { mode: 0o700 });
    for (const name of [...SHELL_MODULES, 'installed-manifest.json']) await fs.copyFile(path.join(source, 'oom-manager-bridge', name), path.join(stage, 'oom-manager-bridge', name), fs.constants.COPYFILE_EXCL);
    if (await hashFile(path.join(stage, 'app.asar')) !== plan.candidateArchiveSha256) fail('E_INSTALL_BUNDLE', 'Staged archive changed');
    for (const name of SHELL_MODULES) if (await hashFile(path.join(stage, 'oom-manager-bridge', name)) !== plan.manifest.moduleDigests[name]) fail('E_INSTALL_BUNDLE', 'Staged module changed');
    if (canonical(JSON.parse(await fs.readFile(path.join(stage, 'oom-manager-bridge', 'installed-manifest.json'), 'utf8')))
      !== canonical(plan.manifest)) fail('E_INSTALL_BUNDLE', 'Staged metadata changed after preview');
    await assertDesktopOffline(); await inspectSupportedArchive(archive);
    if (plan.stockPreparation) {
      for (const name of ['dsh', 'node', 'host-bin']) {
        const target = path.join(resources, 'runtime', name);
        try { await fs.lstat(target); fail('E_INSTALL_EXISTS', 'Stock runtime destination appeared after preview'); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
        await fs.rename(path.join(stage, 'runtime', name), target); installedRuntime.push(name);
      }
    }
    await fs.rename(path.join(stage, 'oom-manager-bridge'), path.join(resources, 'oom-manager-bridge')); bridgeInstalled = true;
    await fs.rename(path.join(stage, 'app.asar'), archive); archiveReplaced = true;
    if (await hashFile(archive) !== plan.candidateArchiveSha256) fail('E_INSTALL_READBACK', 'Installed archive failed verification');
    return { installed: true, backupDirectory: backup, restartRequested: false, profileWrites: false };
  } catch (error) {
    // Restore only this operation's owned archive state; preserve concurrent updates.
    if (archiveReplaced && await hashFile(archive) === plan.candidateArchiveSha256) await fs.copyFile(path.join(backup, 'app.asar'), archive);
    if (await hashFile(archive) === plan.originalArchiveSha256) {
      if (bridgeInstalled && canonical(JSON.parse(await fs.readFile(path.join(resources, 'oom-manager-bridge', 'installed-manifest.json'), 'utf8'))) === canonical(plan.manifest)) await fs.rm(path.join(resources, 'oom-manager-bridge'), { recursive: true });
      for (const name of installedRuntime) {
        const target = path.join(resources, 'runtime', name);
        if (name === 'dsh') await verifyRuntimeTree(target, description.rows);
        else if (name === 'node') { if (await hashFile(path.join(target, 'node.exe')) !== STOCK_BUILD.nodeSha256) fail('E_RECOVERY_REQUIRED', 'Installed Node changed; preserve it for manual recovery'); }
        else for (const [file, bytes] of Object.entries(HOST_BIN)) if (await hashFile(path.join(target, file)) !== sha256(bytes)) fail('E_RECOVERY_REQUIRED', 'Installed launcher changed; preserve it for manual recovery');
        await fs.rm(target, { recursive: true });
      }
    }
    throw error;
  } finally {
    await fs.rm(stage, { recursive: true, force: true }); await lock.close(); await fs.unlink(lockPath);
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [bundleDirectory, resourcesDirectory, action, ...extra] = process.argv.slice(2);
  if (!bundleDirectory || !resourcesDirectory || extra.length || action && action !== '--install') {
    console.error('Usage: node integration/desktop/install-rc5.mjs <prepared-bundle> <resources-directory> [--install]'); process.exitCode = 2;
  } else (action === '--install' ? installPreparedBundle : installationPlan)({ bundleDirectory, resourcesDirectory }).then(
    result => console.log(JSON.stringify(result, null, 2)), error => { console.error(error.code ?? 'E_INSTALL', error.message); process.exitCode = 1; },
  );
}
