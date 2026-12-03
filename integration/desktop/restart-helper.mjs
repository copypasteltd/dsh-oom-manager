import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { CONFIG_BASENAME, LaunchConfigStore } from './config-store.mjs';
import { canonical, digest, expected, fail, record } from './protocol.mjs';
import { hashFile } from './launch.mjs';
import { SHELL_MODULES, SUPPORTED_BUILD, STOCK_BUILD, findBuild } from './supported-build.mjs';

export function validateQuitProof(prepared, proof) {
  record(proof, ['type', 'protocol', 'operationId', 'expected', 'shutdownAcknowledged', 'exitCode'], 'normal quit proof');
  if (proof.type !== 'normal-quit-complete' || proof.protocol !== 1 || proof.operationId !== prepared.operationId
    || canonical(expected(proof.expected)) !== canonical(expected(prepared.expected))
    || proof.shutdownAcknowledged !== true || proof.exitCode !== 0) fail('E_QUIT_PROOF', 'Normal quit proof is missing or stale');
  return true;
}
export async function waitForParentExit(pid, { timeoutMs = 60000, exists = processExists, wait = delay } = {}) {
  const end = Date.now() + timeoutMs;
  while (await exists(pid)) {
    if (Date.now() >= end) fail('E_PARENT_ALIVE', 'Desktop parent has not exited');
    await wait(200);
  }
}
function processExists(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error.code === 'ESRCH') return false; throw error; }
}
export async function runRestartHelper({ processObject = process } = {}) {
  if (!processObject.connected || typeof processObject.send !== 'function' || processObject.platform !== 'win32') fail('E_OWNER_REQUIRED', 'The Desktop shell must prepare this external CLI over inherited IPC');
  // No stdin/JSON/file/socket request can authorize this helper. Only its private
  // parent channel can deliver preparation and the post-task-teardown proof.
  const prepared = await receive('prepare');
  record(prepared, ['type', 'protocol', 'operationId', 'parentPid', 'hostPid', 'resourcesPath', 'electronExecutable', 'moduleDirectory', 'configPath', 'expected', 'resourceDigests', 'metadataDigest'], 'helper preparation');
  if (prepared.protocol !== 1 || prepared.parentPid !== processObject.ppid || !Number.isSafeInteger(prepared.hostPid) || prepared.hostPid < 1
    || !/^[a-f0-9]{32}$/.test(prepared.operationId)) fail('E_OWNER_REQUIRED', 'Helper preparation does not match its actual parent');
  expected(prepared.expected);
  const ownDirectory = path.dirname(fileURLToPath(import.meta.url));
  if (path.resolve(prepared.moduleDirectory) !== ownDirectory
    || path.resolve(prepared.resourcesPath, 'oom-manager-bridge') !== ownDirectory
    || path.dirname(path.resolve(prepared.electronExecutable)) !== path.dirname(path.resolve(prepared.resourcesPath))
    || path.basename(prepared.configPath) !== CONFIG_BASENAME) fail('E_PATH', 'Helper paths differ from the installed bridge');
  const metadata = JSON.parse(await fs.readFile(path.join(ownDirectory, 'installed-manifest.json'), 'utf8'));
  const build = findBuild(metadata.baseline?.archiveSha256);
  if (!build || build.mainSha256 !== metadata.baseline?.mainSha256 || metadata.adapterId !== build.adapterId
    || digest(metadata) !== prepared.metadataDigest) fail('E_GENERATION', 'Helper bridge metadata changed');
  async function generation() {
    if (await hashFile(path.join(prepared.resourcesPath, 'app.asar')) !== metadata.patchedArchiveSha256) fail('E_GENERATION', 'Desktop archive changed while waiting');
    const moduleDigests = {};
    for (const name of SHELL_MODULES) {
      const hash = await hashFile(path.join(ownDirectory, name));
      if (hash !== metadata.moduleDigests?.[name]) fail('E_GENERATION', 'Desktop helper module changed');
      moduleDigests[name] = hash;
    }
    const runtimeDigests = {
      'packaged-node': await hashFile(path.join(prepared.resourcesPath, 'runtime', 'node', 'node.exe')),
      'packaged-electron': await hashFile(prepared.electronExecutable),
    };
    const expectedPaths = [path.join(prepared.resourcesPath, 'runtime', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'index.js'),
      path.join(prepared.resourcesPath, 'runtime', 'dsh', 'package.json'),
      path.join(prepared.resourcesPath, 'runtime', 'primary-runtime', 'dependencies', 'pnpm', 'bin', 'pnpm.mjs'),
      path.join(prepared.resourcesPath, 'runtime', 'host-bin', 'node'), path.join(prepared.resourcesPath, 'runtime', 'host-bin', 'node.cmd'),
      ...build === STOCK_BUILD ? [path.join(prepared.resourcesPath, 'runtime', 'dsh', 'desktop-runtime.json'), path.join(prepared.resourcesPath, 'runtime', 'primary-runtime', 'runtime.json')] : []];
    record(prepared.resourceDigests, expectedPaths, 'physical resource fingerprints');
    for (const filename of expectedPaths) if (await hashFile(filename) !== prepared.resourceDigests[filename]) fail('E_GENERATION', 'Physical Host resources changed while waiting');
    return digest({ adapterId: build.adapterId, archive: metadata.patchedArchiveSha256,
      runtimeDigests, resourceDigests: prepared.resourceDigests, modules: moduleDigests, profile: path.dirname(prepared.configPath) });
  }
  const store = new LaunchConfigStore({ configPath: prepared.configPath, resolveGeneration: generation,
    defaultLaunch: build === STOCK_BUILD ? { runtimeId: 'packaged-electron', oldSpace: { mode: 'runtime-default' } } : undefined });
  await store.check(prepared.expected);
  const proofPromise = receive('normal-quit-complete');
  // Arm the proof listener before announcing readiness; a quick ordinary quit
  // must not lose its one-use private IPC proof.
  const readyPromise = new Promise((resolve, reject) => processObject.send({ type: 'helper-ready', protocol: 1, operationId: prepared.operationId }, error => error ? reject(error) : resolve()));
  const [proof] = await Promise.all([proofPromise, readyPromise]);
  validateQuitProof(prepared, proof);
  await waitForParentExit(prepared.parentPid);
  // A reused PID is conservative: if occupied we refuse rather than signal it.
  if (await processExists(prepared.hostPid)) fail('E_HOST_ALIVE', 'The previous Desktop Host process has not exited');
  await store.check(prepared.expected);
  const environment = { ...processObject.env };
  for (const name of Object.keys(environment)) if (['NODE_OPTIONS', 'NODE_PATH', 'ELECTRON_RUN_AS_NODE'].includes(name.toUpperCase())) delete environment[name];
  const child = spawn(prepared.electronExecutable, [], { cwd: path.dirname(prepared.electronExecutable), env: environment,
    detached: true, stdio: 'ignore', windowsHide: false });
  await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  child.unref();
  return { launched: true, transactionalVerification: false };

  function receive(type) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error('Desktop helper preparation expired')), 24 * 60 * 60 * 1000);
      const onMessage = message => {
        if (message?.type === type) finish(null, message);
        else finish(new Error('Unexpected Desktop helper message'));
      };
      const onDisconnect = () => finish(new Error('Desktop owner disconnected without normal quit proof'));
      function finish(error, value) {
        clearTimeout(timer); processObject.removeListener('message', onMessage); processObject.removeListener('disconnect', onDisconnect);
        if (error) reject(error); else resolve(value);
      }
      processObject.on('message', onMessage); processObject.once('disconnect', onDisconnect);
    });
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runRestartHelper().catch(() => { process.exitCode = 1; if (process.connected) process.disconnect(); });
}
