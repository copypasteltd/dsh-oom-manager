import fs from 'node:fs';
import path from 'node:path';
import { discoverRuntime, discoverNode, startIsolatedHost, request, rpc } from '../../scripts/integration-host.mjs';

const runtime = discoverRuntime();
if (!runtime) throw new Error('Settings integration requires unpacked DSH runtime; set DSH_RUNTIME_ROOT');
const node = discoverNode(runtime);
const host = await startIsolatedHost(runtime, node, { settingsUi: true });
let timer;
let watcher;
let stopping;
async function stop() {
  return stopping ??= (async () => {
    clearTimeout(timer);
    watcher?.close();
    const shutdown = await host.stop();
    console.log(JSON.stringify({ event: 'settings-ui-stopped', code: shutdown.code, forced: shutdown.forced, shutdownComplete: shutdown.shutdownComplete, events: shutdown.events, network: shutdown.network, stderr: shutdown.stderr }));
    fs.rmSync(host.scratch, { recursive: true, force: true });
    if (shutdown.code !== 0 || shutdown.forced || !shutdown.shutdownComplete) process.exitCode = 1;
  })();
}
try {
  const accepted = await request(host.ready.url);
  if (accepted.status !== 303) throw new Error('Settings fixture token exchange failed: ' + accepted.status);
  const cookie = accepted.headers['set-cookie']?.[0]?.split(';')[0];
  host.rememberSecret(cookie);
  const authenticated = await request(new URL('/', host.ready.url), { headers: { cookie } });
  if (authenticated.status !== 200 || !authenticated.text.includes('__DSH_BOOT__')) throw new Error('Real DSH boot manifest not injected');
  const inspection = await rpc(host, cookie, 'inspect');
  if (inspection.envelope?.result?.ok !== true) throw new Error('Real plugin RPC unavailable in settings fixture: ' + inspection.status + ' ' + JSON.stringify(inspection.envelope));
  const info = path.join(host.scratch, 'settings-ui-private.json');
  const stopFile = path.join(host.scratch, 'stop-settings-ui');
  fs.writeFileSync(info, JSON.stringify({ url: host.ready.url, cleanUrl: new URL('/', host.ready.url).href, hostPid: host.child.pid, scratch: host.scratch, profile: host.profile, stopFile }, null, 2), { mode: 0o600 });
  watcher = fs.watch(host.scratch, (event, filename) => { if (filename?.toString() === path.basename(stopFile) && fs.existsSync(stopFile)) void stop(); });
  console.log(JSON.stringify({ event: 'settings-ui-ready', privateInfoPath: info, hostPid: host.child.pid, heapLimitBytes: host.probe.heapLimitBytes, scope: 'real DSH settings modules, synthetic root chrome, real plugin RPC' }));
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  process.stdin.resume();
  process.stdin.once('data', stop);
  // Bounded test fixture, never a replacement for the running product GUI.
  timer = setTimeout(stop, 10 * 60 * 1000);
  await new Promise(resolve => host.child.once('close', resolve));
} finally {
  await stop();
  process.stdin.pause();
}
