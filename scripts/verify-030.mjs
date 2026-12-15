import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { supportsRuntimeNodeVersion } from '../src/shared/runtime-support.mjs';

export const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const compatibleVersion = '0.3.0-rc.2';
const versions = {
  '@deepseek-ai/dsh-host-webserver': compatibleVersion,
  '@deepseek-ai/dsh-client-connection': compatibleVersion,
  '@deepseek-ai/dsh-scope': compatibleVersion,
  '@deepseek-ai/cordis': '4.2.0',
};

// No runtime discovery: another installed release must never stand in for rc.2.
export async function loadCompatRuntime(directory = process.env.DSH_COMPAT_RUNTIME) {
  if (!directory) throw new Error('Set DSH_COMPAT_RUNTIME to an isolated, pinned rc.2 package installation.');
  if (!path.isAbsolute(directory)) throw new Error('DSH_COMPAT_RUNTIME must be absolute.');
  const root = fs.realpathSync(directory);
  if (!fs.statSync(root).isDirectory()) throw new Error('DSH_COMPAT_RUNTIME must be a directory.');
  const require = createRequire(path.join(root, 'package.json'));
  const modules = {}, evidence = {};
  for (const [name, expected] of Object.entries(versions)) {
    const manifest = JSON.parse(fs.readFileSync(require.resolve(name + '/package.json'), 'utf8'));
    if (manifest.name !== name || manifest.version !== expected) throw new Error(name + ' must be exactly ' + expected + '; received ' + manifest.version);
    const entry = fs.realpathSync(require.resolve(name));
    const relative = path.relative(root, entry);
    if (relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw new Error(name + ' escaped the explicit runtime installation.');
    modules[name] = await import(pathToFileURL(entry).href);
    evidence[name] = manifest.version;
  }
  return { modules, evidence };
}

export async function verify030() {
  if (!supportsRuntimeNodeVersion(process.versions.node)) throw new Error('DSH 0.3 requires Node ^24.22.3 || >=26.13.1.');
  const runtime = process.env.DSH_COMPAT_RUNTIME;
  if (!runtime || !path.isAbsolute(runtime)) throw new Error('Set an absolute DSH_COMPAT_RUNTIME; rc.2 verification never inherits another runtime.');
  await loadCompatRuntime(runtime);
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'dsh-oom-rc030-')));
  let child, watchdog;
  try {
    const env = Object.fromEntries(['SystemRoot', 'WINDIR', 'windir', 'COMSPEC'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
    for (const [key, leaf] of Object.entries({ HOME: 'home', USERPROFILE: 'home', APPDATA: 'appdata', LOCALAPPDATA: 'localappdata', DSH_HOME: 'dsh-home', TEMP: 'temp', TMP: 'temp' })) {
      env[key] = path.join(scratch, leaf); fs.mkdirSync(env[key], { recursive: true });
    }
    Object.assign(env, { DSH_COMPAT_RUNTIME: fs.realpathSync(runtime), DSH_COMPAT_SCRATCH: scratch, DSH_OOM_BRIDGE_PROTOCOL: '1', NO_COLOR: '1' });
    if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1';
    let expired = false;
    const result = await new Promise((resolve, reject) => {
      child = spawn(process.execPath, ['--test', '--test-concurrency=1', '--test-timeout=45000', path.join(pluginRoot, 'tests', 'integration', 'rc030.test.mjs')], { cwd: scratch, env, stdio: 'inherit', windowsHide: true });
      child.once('error', reject);
      child.once('close', (code, signal) => resolve({ code, signal }));
      watchdog = setTimeout(() => { expired = true; child.kill(); }, 60000);
    });
    if (expired) throw new Error('rc.2 verification exceeded its 60 second process budget.');
    if (result.code !== 0 || result.signal) throw new Error('rc.2 verification failed (exit ' + result.code + ', signal ' + result.signal + ').');
  } finally {
    clearTimeout(watchdog);
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try { await verify030(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
