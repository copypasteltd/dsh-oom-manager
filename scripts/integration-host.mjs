import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const requiredPackages = ['dsh-desktop-host', 'dsh', 'dsh-credentials-local', 'dsh-host-webserver', 'dsh-client-connection', 'dsh-host-frontend-static'];
const packagePath = (root, name) => path.join(root, 'node_modules', '@deepseek-ai', name, 'package.json');
const realDirectory = value => fs.realpathSync(path.resolve(value));

function validateRuntime(candidate) {
  const root = realDirectory(candidate);
  const stat = fs.statSync(root);
  if (!stat.isDirectory()) throw new Error('DSH runtime root must be a directory');
  if (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(root)) throw new Error('DSH runtime must be on a local drive');
  for (const name of requiredPackages) {
    const manifest = JSON.parse(fs.readFileSync(packagePath(root, name), 'utf8'));
    if (manifest.name !== '@deepseek-ai/' + name) throw new Error('Invalid DSH package identity: ' + name);
  }
  const hostEntry = path.join(root, 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'index.js');
  if (!fs.statSync(hostEntry).isFile()) throw new Error('Unpacked DSH Host entry is missing');
  return { runtimeRoot: root, hostEntry };
}

export function discoverRuntime(env = process.env) {
  if (env.DSH_RUNTIME_ROOT) return validateRuntime(env.DSH_RUNTIME_ROOT);
  const candidates = [
    path.resolve(pluginRoot, '..', 'desktop-host-isolation', 'runtime'),
    ...(env.LOCALAPPDATA ? [path.join(env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness', 'resources', 'runtime', 'dsh')] : []),
    path.join(path.dirname(process.execPath), '..', 'dsh'),
  ];
  const seen = new Set();
  for (const candidate of candidates) {
    if (seen.has(candidate) || !fs.existsSync(candidate)) continue;
    seen.add(candidate);
    // An existing runtime with incomplete packages is a failure, never a skip.
    return validateRuntime(candidate);
  }
  return null;
}

export function discoverNode(runtime, env = process.env) {
  const executable = process.platform === 'win32' ? 'node.exe' : 'node';
  const candidates = env.DSH_NODE_EXECUTABLE ? [env.DSH_NODE_EXECUTABLE] : [
    path.join(runtime.runtimeRoot, '..', 'node', executable),
    path.join(runtime.runtimeRoot, '..', 'primary-runtime', 'dependencies', 'node', 'bin', executable),
    process.execPath,
  ];
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    const node = fs.realpathSync(candidate);
    if (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(node)) throw new Error('Node must be on a local drive');
    const result = spawnSync(node, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 5000, env: minimalEnvironment() });
    const version = result.stdout?.trim();
    if (result.error || result.status !== 0 || !/^v24\./.test(version)) {
      if (env.DSH_NODE_EXECUTABLE) throw new Error('DSH_NODE_EXECUTABLE must run Node 24: ' + (result.error?.message ?? version));
      continue;
    }
    return { nodeExecutable: node, nodeVersion: version.slice(1) };
  }
  throw new Error('DSH runtime is present but bundled Node 24 is unavailable; set DSH_NODE_EXECUTABLE');
}

function minimalEnvironment() {
  return Object.fromEntries(['SystemRoot', 'windir', 'WINDIR', 'COMSPEC'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
}

export function request(url, { method = 'GET', headers = {}, json, body } = {}) {
  const target = new URL(url);
  if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1') throw new Error('Integration HTTP must use IPv4 loopback');
  const payload = json === undefined ? body : JSON.stringify(json);
  return new Promise((resolve, reject) => {
    const req = http.request(target, { method, headers: { ...headers, ...(json === undefined ? {} : { 'content-type': 'application/json' }), ...(payload === undefined ? {} : { 'content-length': Buffer.byteLength(payload) }) }, timeout: 5000, agent: false }, res => {
      const chunks = [];
      let bytes = 0;
      res.on('data', chunk => { bytes += chunk.length; if (bytes > 2 * 1024 * 1024) req.destroy(new Error('Integration response exceeded two MiB')); else chunks.push(chunk); });
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy(new Error('Integration HTTP request timed out')));
    req.on('error', reject);
    req.end(payload);
  });
}

export async function startIsolatedHost(runtime, node, { oldSpaceMiB = 768, startupTimeoutMs = 30000, settingsUi = false } = {}) {
  if (!Number.isSafeInteger(oldSpaceMiB) || oldSpaceMiB < 256 || oldSpaceMiB > 2048) throw new Error('Integration old-space limit must be 256..2048 MiB');
  // The store validates every ancestor. On Windows a drive-root scratch keeps
  // those checks within the disposable permission root, without granting reads
  // or writes to the real user profile's ancestors. No existing root is changed.
  const scratchParent = process.platform === 'win32' ? path.parse(os.tmpdir()).root : os.tmpdir();
  const scratch = fs.mkdtempSync(path.join(scratchParent, 'dsh-oom-host-'));
  try {
  const profile = path.join(scratch, 'profile');
  const home = path.join(scratch, 'home');
  const appdata = path.join(scratch, 'appdata');
  const localappdata = path.join(scratch, 'localappdata');
  const temp = path.join(scratch, 'temp');
  const stateDirectory = path.join(scratch, 'state');
  const logDirectory = path.join(scratch, 'logs');
  const primary = path.join(scratch, 'primary-runtime');
  const dist = path.join(scratch, 'static');
  for (const dir of [profile, home, appdata, localappdata, temp, stateDirectory, logDirectory, primary, dist, path.join(profile, 'node_modules')]) fs.mkdirSync(dir, { recursive: true });
  const link = path.join(profile, 'node_modules', 'dsh-oom-manager');
  // Resolution uses the synthetic profile's node_modules, not the real runtime.
  fs.symlinkSync(pluginRoot, link, process.platform === 'win32' ? 'junction' : 'dir');
  const requireFromProfile = createRequire(path.join(profile, 'package.json'));
  const pluginEntry = requireFromProfile.resolve('dsh-oom-manager');
  const credentials = path.join(profile, 'test-credentials.yaml');
  fs.writeFileSync(credentials, 'version: 1\nrefs: {}\n', { mode: 0o600 });
  const profileManifest = { name: 'dsh-oom-isolated-integration', private: true, dsh: { profile: { bundles: [] } } };
  fs.writeFileSync(path.join(profile, 'package.json'), JSON.stringify(profileManifest, null, 2));
  const index = path.join(dist, 'index.html');
  fs.writeFileSync(index, '<!doctype html><html><head><meta charset="utf-8"><title>DSH isolated Host integration</title></head><body><main>Isolated static fixture. Real Host RPC is tested; this is not the DSH settings UI.</main></body></html>');
  const yaml = value => JSON.stringify(value);
  let settingsRows = [];
  if (settingsUi) {
    const frontend = path.join(runtime.runtimeRoot, 'node_modules', '@deepseek-ai', 'dsh-web-frontend', 'dist');
    fs.copyFileSync(path.join(frontend, 'index.html'), index);
    fs.symlinkSync(path.join(frontend, 'assets'), path.join(dist, 'assets'), process.platform === 'win32' ? 'junction' : 'dir');
    for (const name of ['manifest.webmanifest', 'favicon.svg', 'favicon-dark.svg']) if (fs.existsSync(path.join(frontend, name))) fs.copyFileSync(path.join(frontend, name), path.join(dist, name));
    const fixture = path.join(profile, 'node_modules', 'dsh-integration-settings');
    fs.mkdirSync(fixture);
    fs.writeFileSync(path.join(fixture, 'package.json'), JSON.stringify({ name: 'dsh-integration-settings', type: 'module', main: './index.mjs', exports: { '.': './index.mjs', './client': './client.js', './package.json': './package.json' }, dsh: { client: { platform: 'web', inject: ['@deepseek-ai/dsh-client-ui-renderer', '@deepseek-ai/dsh-client-ui-settings-plugins'] } } }));
    fs.writeFileSync(path.join(fixture, 'index.mjs'), 'export function apply() {}');
    fs.copyFileSync(path.join(pluginRoot, 'tests', 'integration', 'fixtures', 'settings-root.js'), path.join(fixture, 'client.js'));
    const explicitModules = ['dsh-typert-registry', 'dsh-typert-loader', 'dsh-api-remote-access', 'dsh-api-gateway', 'dsh-api-remotes', 'dsh-config-editor', 'dsh-settings', 'dsh-api-settings-controller', 'dsh-client-modules', 'dsh-client-ui-renderer', 'dsh-client-ui-settings', 'dsh-client-locale', 'dsh-client-ui-settings-plugins'];
    settingsRows = explicitModules.flatMap((name, index) => ['    - id: settings-' + index, '      name: ' + yaml('@deepseek-ai/' + name)]);
    settingsRows.push('    - id: integration-settings-root', '      name: dsh-integration-settings');
  }
  const patch = [
    '- insert:',
    '    - id: credentials', "      name: '@deepseek-ai/dsh-credentials-local'", '      config:', '        path: ' + yaml(credentials), '        watch: false',
    '    - id: webserver', "      name: '@deepseek-ai/dsh-host-webserver'", '      config:', "        host: '127.0.0.1'", '        port: 0', '        compression: none',
    '    - id: connection', "      name: '@deepseek-ai/dsh-client-connection'", '      config:', '        trustedHosts: []',
    '    - id: frontend-static', "      name: '@deepseek-ai/dsh-host-frontend-static'", '      config:', '        distIndex: ' + yaml(index),
    ...settingsRows,
    '    - id: dsh-oom-manager', '      name: dsh-oom-manager', '      config:', '        stateDirectory: ' + yaml(stateDirectory), '        logDirectory: ' + yaml(logDirectory), '',
  ].join('\n');
  fs.writeFileSync(path.join(profile, 'cordis.patch.yml'), patch);
  const guard = path.join(pluginRoot, 'tests', 'integration', 'fixtures', 'host-guard.cjs');
  const readRoots = [...new Set([runtime.runtimeRoot, pluginRoot, scratch])];
  const args = ['--permission', '--allow-addons', ...readRoots.map(root => '--allow-fs-read=' + root), '--allow-fs-write=' + scratch, '--max-old-space-size=' + oldSpaceMiB, '--expose-internals', '--require', guard, runtime.hostEntry, runtime.runtimeRoot, profile, primary];
  const env = { ...minimalEnvironment(), PATH: process.env.SystemRoot ? path.join(process.env.SystemRoot, 'System32') : '/usr/bin:/bin', HOME: home, USERPROFILE: home, APPDATA: appdata, LOCALAPPDATA: localappdata, TEMP: temp, TMP: temp, DSH_HOME: home, DSH_TELEMETRY_DISABLED: '1', DSH_INTEGRATION_PLUGIN_ROOT: pluginRoot, DSH_INTEGRATION_SCRATCH: scratch };
  const child = spawn(node.nodeExecutable, args, { cwd: profile, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true });
  let stdout = '', stderr = '', probe, network, forced = false;
  const events = [];
  const secrets = new Set();
  const redact = text => {
    let output = text.replace(/token=[^ &"'\s]+/g, 'token=[redacted]');
    for (const value of secrets) output = output.replaceAll(value, '[redacted]');
    return output;
  };
  const redactJson = value => JSON.parse(redact(JSON.stringify(value)));
  child.stdout.on('data', chunk => { stdout = (stdout + chunk.toString()).slice(-16000); });
  child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-30000); });
  let resolveClosed;
  const closed = new Promise(resolve => { resolveClosed = resolve; });
  child.once('close', (code, signal) => resolveClosed({ code, signal }));
  let resolveReady, rejectReady;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  child.once('error', rejectReady);
  child.once('exit', (code, signal) => rejectReady(new Error('Host exited before ready: ' + code + '/' + signal)));
  child.on('message', message => {
    if (typeof message?.type !== 'string') return;
    events.push(message.type);
    if (message.type === 'oom-integration-probe') probe = message;
    if (message.type === 'oom-integration-network') network = message.network;
    if (message.type === 'ready') {
      const url = new URL(message.url);
      if (url.hostname !== '127.0.0.1' || url.protocol !== 'http:') return rejectReady(new Error('Host did not bind IPv4 loopback'));
      const token = url.searchParams.get('token');
      if (token) secrets.add(token);
      resolveReady(message);
    }
    if (message.type === 'fatal') rejectReady(new Error(redact('Host startup failed: ' + message.message)));
  });
  const startupTimer = setTimeout(() => rejectReady(new Error('Host startup timed out')), startupTimeoutMs);
  async function stop() {
    clearTimeout(startupTimer);
    if (child.exitCode === null && child.signalCode === null && child.connected) await new Promise(resolve => child.send({ type: 'shutdown' }, () => resolve()));
    let killTimer;
    const timeout = new Promise(resolve => { killTimer = setTimeout(() => { forced = true; child.kill(); resolve(null); }, 10000); });
    const result = await Promise.race([closed, timeout]);
    clearTimeout(killTimer);
    const exit = result ?? await closed;
    return { ...exit, forced, shutdownComplete: events.includes('shutdown-complete'), events: [...events], network, stdout: redact(stdout), stderr: redact(stderr) };
  }
  try {
    const message = await ready;
    clearTimeout(startupTimer);
    return { child, scratch, profile, home, credentials, stateDirectory, logDirectory, primary, link, pluginEntry, oldSpaceMiB, args, env, ready: message, probe, events, stop, redactJson, rememberSecret: value => { if (value) secrets.add(value); } };
  } catch (error) {
    const shutdown = await stop();
    fs.rmSync(scratch, { recursive: true, force: true });
    throw new Error(redact(error.message + '\n' + shutdown.stderr), { cause: error });
  }
  } catch (error) {
    // Covers profile/symlink/manifest errors before a child was started, too.
    fs.rmSync(scratch, { recursive: true, force: true });
    throw error;
  }
}

export async function rpc(host, cookie, method, payload = {}, { headers = {}, bodyMethod = method, contentType = 'application/json' } = {}) {
  const rpcId = 'integration-' + method;
  const response = await request(new URL('/dsh-oom-manager/' + method, host.ready.url), { method: 'POST', headers: { ...(cookie ? { cookie } : {}), origin: new URL(host.ready.url).origin, 'content-type': contentType, ...headers }, body: JSON.stringify({ type: 'client-request', rpcId, method: bodyMethod, payload }) });
  let envelope;
  try { envelope = JSON.parse(response.text); } catch { /* HTTP auth refusal has a plain text body. */ }
  return { ...response, envelope, rpcId };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    const runtime = discoverRuntime();
    const node = runtime ? discoverNode(runtime) : { nodeExecutable: process.execPath };
    const env = { ...process.env, ...(runtime ? { DSH_RUNTIME_ROOT: runtime.runtimeRoot, DSH_NODE_EXECUTABLE: node.nodeExecutable } : {}) };
    const command = process.argv.includes('--settings-browser') ? [path.join(pluginRoot, 'tests', 'integration', 'settings-browser.mjs')] : process.argv.includes('--settings-ui') ? [path.join(pluginRoot, 'tests', 'integration', 'settings-ui.mjs')] : ['--test', path.join(pluginRoot, 'tests', 'integration', 'host.test.mjs')];
    const result = spawnSync(node.nodeExecutable, command, { cwd: pluginRoot, env, stdio: 'inherit', windowsHide: true });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
