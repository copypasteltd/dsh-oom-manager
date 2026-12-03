import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { CONFIG_BASENAME, LaunchConfigStore } from './config-store.mjs';
import { CAPABILITIES, MAX_REQUEST_MS, PROTOCOL, REQUEST_TYPE, RESPONSE_TYPE, canonical, digest, fail, parseRequest, publicError } from './protocol.mjs';
import { hashFile, hostEnvironment, packagedCatalog, probePackagedVersion, selectLaunch } from './launch.mjs';
import { SHELL_MODULES, SUPPORTED_BUILD, STOCK_BUILD, findBuild } from './supported-build.mjs';

export async function createParentController({ store, dialog, currentWindow, inspect = () => ({}), prepareRestart, isAvailable = () => true, clock = Date.now, monotonic = () => performance.now() }) {
  let pending = false, nativeDialogActive = false;
  return Object.freeze({
    async handle(value, { signal } = {}) {
      const request = parseRequest(value), started = monotonic(), budget = request.expiresAt - clock();
      if (budget > MAX_REQUEST_MS) fail('E_INPUT', 'Request deadline exceeds the 120-second bound');
      const guard = () => {
        if (signal?.aborted) fail('E_BRIDGE_UNAVAILABLE', 'Desktop owner IPC disconnected');
        if (clock() >= request.expiresAt || monotonic() - started >= budget) fail('E_REQUEST_EXPIRED', 'Native confirmation expired; inspect and request again');
        if (!isAvailable()) fail('E_BRIDGE_UNAVAILABLE', 'Desktop owner is shutting down or updating');
      };
      guard();
      if (!isAvailable()) fail('E_BRIDGE_UNAVAILABLE', 'Desktop owner is shutting down or updating');
      if (request.operation === 'inspect') return { capabilities: { ...CAPABILITIES }, launchConfig: await store.read(), ...await inspect() };
      if (pending || nativeDialogActive) fail('E_BRIDGE_BUSY', 'A native Desktop confirmation is already pending');
      pending = true;
      try {
        const current = await store.check(request.input.expected);
        guard();
        const target = request.operation === 'configure' ? {
          runtimeId: request.input.runtimeId,
          oldSpace: request.input.oldSpace.mode === 'preserve' ? current.config.oldSpace : request.input.oldSpace,
        } : { runtimeId: current.config.runtimeId, oldSpace: current.config.oldSpace };
        const parent = currentWindow();
        if (!parent || parent.isDestroyed()) fail('E_CONSENT_UNAVAILABLE', 'An owned Desktop window is required for native confirmation');
        const applying = request.operation === 'apply';
        const options = {
          type: 'warning', title: 'DSH local rc.5 runtime adapter',
          message: applying ? 'Prepare a restart after you quit DSH normally?' : 'Save the next Desktop Host launch configuration?',
          detail: 'Scope: this Desktop profile; configuration alias: oom-launch.v1.json'
            + '\nCurrent: ' + current.config.runtimeId + ' / ' + (current.config.oldSpace.mode === 'runtime-default' ? 'runtime default' : current.config.oldSpace.limitMiB + ' MiB')
            + '\nTarget: ' + target.runtimeId + ' / ' + (target.oldSpace.mode === 'runtime-default' ? 'runtime default (no owned heap flag)' : target.oldSpace.limitMiB + ' MiB') + '\nRevision: ' + current.config.revision
            + '\nThis is a local rc.5 adapter. ' + (applying ? 'The helper will wait for your normal quit and clean task teardown. DSH will not quit now. Existing task confirmation remains required.' : 'This affects the next Host start. No restart will be requested.')
            + '\nRecovery: save the previous policy through a new native confirmation, or restore the backed-up Desktop archive while offline. No automatic rollback or user-data changes.',
          buttons: ['Cancel', applying ? 'Prepare normal restart' : 'Save next launch'],
          defaultId: 0, cancelId: 0, noLink: true,
        };
        let answer, timer; const nativeAbort = new AbortController();
        const cancel = () => nativeAbort.abort();
        signal?.addEventListener('abort', cancel, { once: true });
        try {
          guard();
          const expiration = new Promise((resolve, reject) => {
            timer = setTimeout(() => { nativeAbort.abort(); reject(Object.assign(new Error('Native confirmation expired'), { code: 'E_REQUEST_EXPIRED' })); }, Math.max(1, request.expiresAt - clock()));
            nativeAbort.signal.addEventListener('abort', () => {
              if (signal?.aborted) reject(Object.assign(new Error('Desktop IPC disconnected'), { code: 'E_BRIDGE_UNAVAILABLE' }));
            }, { once: true });
          });
          nativeDialogActive = true;
          let native;
          try { native = Promise.resolve(dialog.showMessageBox(parent, { ...options, signal: nativeAbort.signal })); }
          catch (error) { nativeDialogActive = false; throw error; }
          native.then(() => { nativeDialogActive = false; }, () => { nativeDialogActive = false; });
          answer = await Promise.race([native, expiration]);
        } catch (error) {
          guard();
          if (error.code === 'E_REQUEST_EXPIRED') fail('E_REQUEST_EXPIRED', 'Native confirmation expired; inspect and request again');
          fail('E_CONSENT_UNAVAILABLE', 'Native confirmation is unavailable');
        } finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); nativeAbort.abort(); }
        guard();
        if (answer?.response !== 1) fail('E_CONSENT_DENIED', 'Native confirmation was declined');
        if (parent.isDestroyed() || !isAvailable()) fail('E_CONSENT_STALE', 'Desktop owner changed during native confirmation');
        await store.check(request.input.expected);
        guard();
        if (!applying) return { status: 'saved-for-next-start', restartRequested: false, launchConfig: await store.compareAndSwap(request.input.expected, target, { guard }) };
        const helper = prepareRestart ? await prepareRestart({ expected: current.expected, config: current.config, guard }) : null;
        return { status: helper ? 'awaiting-normal-user-quit' : 'deferred-external-cli', nativeConfirmed: true,
          restartRequested: false, externalExecutorRequired: true, transactionalRestart: false, expected: current.expected,
          helper: helper ? { prepared: true, operationId: helper.operationId } : { prepared: false } };
      } finally { pending = false; }
    },
  });
}

// Only the ChildProcess object created by DesktopHostProcess.start is accepted.
export function createOwnedIpcDispatcher({ controller, currentChild }) {
  let pending = 0; const seen = new Set();
  return function dispatch(child, message) {
    if (!message || message.type !== REQUEST_TYPE) return false;
    if (child !== currentChild() || !child?.connected) return true;
    const requestId = typeof message.requestId === 'string' && /^[a-f0-9]{32}$/.test(message.requestId) ? message.requestId : null;
    if (!requestId) return true;
    const reply = payload => {
      if (child !== currentChild() || !child.connected) return;
      try { child.send({ type: RESPONSE_TYPE, protocol: PROTOCOL, requestId, ...payload }, () => {}); }
      catch { /* Disconnect races revoke the one-use request; no retry or crash. */ }
    };
    if (seen.has(requestId)) { reply({ ok: false, error: { code: 'E_REPLAY', message: 'Bridge request was already consumed' } }); return true; }
    if (seen.size >= 4096 || pending) { reply({ ok: false, error: { code: 'E_BRIDGE_BUSY', message: 'Bridge session is busy or exhausted' } }); return true; }
    seen.add(requestId); pending++;
    const abort = new AbortController(), disconnect = () => abort.abort();
    child.once?.('disconnect', disconnect); child.once?.('close', disconnect);
    Promise.resolve().then(() => controller.handle(message, { signal: abort.signal })).then(
      result => reply({ ok: true, result }), error => reply({ ok: false, error: publicError(error) }),
    ).finally(() => { child.removeListener?.('disconnect', disconnect); child.removeListener?.('close', disconnect); pending--; }).catch(() => {});
    return true;
  };
}

export async function createRc5ShellBridge({ app, dialog, currentWindow, resourcesPath, electronExecutable, isAvailable }) {
  if (!app.isPackaged || process.platform !== 'win32' || process.arch !== 'x64' || app.getVersion() !== SUPPORTED_BUILD.desktopVersion) fail('E_UNSUPPORTED_BUILD', 'This adapter supports only the pinned packaged Windows x64 rc.5 build');
  const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
  const manifestPath = path.join(moduleDirectory, 'installed-manifest.json');
  const metadata = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  const build = findBuild(metadata.baseline?.archiveSha256);
  if (!build || metadata.baseline.mainSha256 !== build.mainSha256 || metadata.adapterId !== build.adapterId) fail('E_GENERATION', 'Unsupported installed bridge baseline');
  const archivePath = path.join(resourcesPath, 'app.asar');
  const mainPath = path.join(app.getAppPath(), 'lib', 'main.js');
  const catalog = await packagedCatalog({ resourcesPath, electronExecutable, additionalResourcePaths: build === STOCK_BUILD
    ? [path.join(resourcesPath, 'runtime', 'dsh', 'desktop-runtime.json'), path.join(resourcesPath, 'runtime', 'primary-runtime', 'runtime.json')] : [] });
  if (build === STOCK_BUILD && (metadata.stockRuntime?.nodeSha256 !== STOCK_BUILD.nodeSha256
    || catalog.resourceDigests[path.join(resourcesPath, 'runtime', 'dsh', 'desktop-runtime.json')] !== metadata.stockRuntime.preparedDescriptorSha256
    || catalog.resourceDigests[path.join(resourcesPath, 'runtime', 'primary-runtime', 'runtime.json')] !== STOCK_BUILD.primaryManifestSha256)) fail('E_GENERATION', 'Prepared stock runtime identity changed');
  // Fingerprint every controlled launch artifact again for each read/CAS/spawn.
  const resolveGeneration = async () => {
    if (await hashFile(mainPath) !== metadata.patchedMainSha256 || await hashFile(archivePath) !== metadata.patchedArchiveSha256) fail('E_GENERATION', 'Desktop archive changed; re-evaluate the exact-version patch');
    const moduleDigests = {};
    for (const name of SHELL_MODULES) {
      const actual = await hashFile(path.join(moduleDirectory, name));
      if (actual !== metadata.moduleDigests?.[name]) fail('E_GENERATION', 'Desktop bridge module changed');
      moduleDigests[name] = actual;
    }
    const runtimeDigests = {};
    for (const runtime of catalog.runtimes) {
      runtimeDigests[runtime.runtimeId] = await hashFile(runtime.executable);
      if (runtimeDigests[runtime.runtimeId] !== runtime.runtimeDigest) fail('E_GENERATION', 'Packaged runtime changed while Desktop was running');
    }
    for (const [filename, expectedHash] of Object.entries(catalog.resourceDigests)) if (await hashFile(filename) !== expectedHash) fail('E_GENERATION', 'Physical Host resources changed');
    return digest({ adapterId: build.adapterId, archive: metadata.patchedArchiveSha256,
      runtimeDigests, resourceDigests: catalog.resourceDigests, modules: moduleDigests, profile: app.getPath('userData') });
  };
  const store = new LaunchConfigStore({ configPath: path.join(app.getPath('userData'), CONFIG_BASENAME), resolveGeneration,
    defaultLaunch: build === STOCK_BUILD ? { runtimeId: 'packaged-electron', oldSpace: { mode: 'runtime-default' } } : undefined });
  const versions = new Map();
  for (const runtime of catalog.runtimes) versions.set(runtime.runtimeId, await probePackagedVersion(runtime));
  let currentChild, activeLaunch, exitState, cleanShutdown = () => false, helper;
  const controller = await createParentController({ store, dialog, currentWindow, isAvailable,
    inspect: async () => ({ generation: await store.generation(), activeLaunch: activeLaunch ?? null,
      runtimes: catalog.runtimes.map(runtime => ({ runtimeId: runtime.runtimeId, runtimeDigest: runtime.runtimeDigest,
        engine: runtime.engine, nodeVersion: versions.get(runtime.runtimeId), physicalRuntime: true })) }),
    prepareRestart: async ({ expected, guard }) => {
      guard();
      if (helper) fail('E_HELPER_BUSY', 'A normal restart helper is already prepared');
      if (!currentChild?.connected || !activeLaunch) fail('E_BRIDGE_UNAVAILABLE', 'No owned Host is running');
      const operationId = randomBytes(16).toString('hex');
      const node = catalog.runtimes.find(runtime => runtime.runtimeId === 'packaged-node');
      const helperPath = path.join(moduleDirectory, 'restart-helper.mjs');
      guard();
      const processObject = spawn(node.executable, [helperPath], { cwd: resourcesPath,
        env: hostEnvironment(process.env, 'packaged-node'), detached: true, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
      helper = { processObject, operationId, expected, hostPid: currentChild.pid, prepared: false };
      processObject.on('error', () => {});
      // The private inherited IPC channel carries no caller-selected exe/argv/env.
      const ready = new Promise((resolve, reject) => {
        const timer = setTimeout(() => finish(new Error('helper timeout')), 15000);
        const onMessage = message => {
          if (message?.type === 'helper-ready' && message.protocol === 1 && message.operationId === operationId) finish();
          else finish(new Error('invalid helper response'));
        };
        const onError = () => finish(new Error('helper unavailable'));
        function finish(error) {
          clearTimeout(timer); processObject.removeListener('message', onMessage); processObject.removeListener('error', onError); processObject.removeListener('exit', onError);
          if (error) reject(error); else resolve();
        }
        processObject.on('message', onMessage); processObject.once('error', onError); processObject.once('exit', onError);
      });
      processObject.send({ type: 'prepare', protocol: PROTOCOL, operationId, parentPid: process.pid, hostPid: currentChild.pid,
        resourcesPath, electronExecutable, moduleDirectory, configPath: store.configPath, expected, resourceDigests: catalog.resourceDigests, metadataDigest: digest(metadata) }, () => {});
      try { await ready; guard(); await store.check(expected); guard(); helper.prepared = true; }
      catch { if (processObject.connected) processObject.disconnect(); helper = undefined; fail('E_HELPER_UNAVAILABLE', 'External helper did not accept the prepared launch'); }
      processObject.unref(); processObject.channel?.unref();
      return { operationId };
    },
  });
  const dispatch = createOwnedIpcDispatcher({ controller, currentChild: () => currentChild });
  return Object.freeze({
    async prepareLaunch(input) {
      const launchConfig = await store.read();
      const launch = selectLaunch({ config: launchConfig.config, catalog, ...input });
      activeLaunch = { runtimeId: launch.runtimeId, runtimeDigest: await hashFile(launch.executable), oldSpace: launch.oldSpace,
        nodeVersion: versions.get(launch.runtimeId), generation: launchConfig.expected.generation, launchRevision: launchConfig.config.revision };
      return launch;
    },
    attachChild(child, shutdownVerified) {
      if (helper && helper.hostPid !== child.pid) {
        if (helper.processObject.connected) helper.processObject.disconnect(); helper = undefined;
      }
      currentChild = child; cleanShutdown = shutdownVerified; exitState = undefined;
      child.once('exit', (code, signal) => { if (currentChild === child) exitState = { code, signal }; });
      child.once('close', () => { if (currentChild === child) currentChild = undefined; });
    },
    handleChildMessage: dispatch,
    async normalQuitComplete() {
      if (!helper?.prepared) return;
      if (!cleanShutdown() || !exitState || exitState.code !== 0 || exitState.signal !== null) return;
      try {
        await store.check(helper.expected);
        const child = helper.processObject;
        if (child.connected) {
          let timer;
          try {
            await Promise.race([new Promise((resolve, reject) => child.send({ type: 'normal-quit-complete', protocol: PROTOCOL,
              operationId: helper.operationId, expected: helper.expected, shutdownAcknowledged: true, exitCode: 0 }, error => error ? reject(error) : resolve())),
              new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('helper receipt timeout')), 2000); })]);
          } finally { clearTimeout(timer); }
        }
      } catch { /* Missing proof makes the helper refuse restart. */ }
    },
  });
}
