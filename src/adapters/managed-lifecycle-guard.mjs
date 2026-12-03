import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import v8 from 'node:v8';
import { isMainThread, threadId } from 'node:worker_threads';
import { setTimeout as pause } from 'node:timers/promises';

export const name = 'dsh-oom-managed-lifecycle-guard';
export const inject = ['webServer', 'connection'];
const hash = value => 'sha256:' + createHash('sha256').update(value).digest('hex');
const ALLOWED = new Set(['@deepseek-ai/dsh-credentials-local', '@deepseek-ai/dsh-host-webserver', '@deepseek-ai/dsh-client-connection', '@deepseek-ai/dsh-host-frontend-static', 'dsh-oom-managed-guard', 'dsh-oom-manager']);

/** Deliberately restricted real Cordis lifecycle guard. It supports only the
 * generated isolated profile. Real task/scheduler/session profiles must provide
 * their own trusted guard which proves core admission and task safe-points.
 */
export function apply(ctx, config = {}) {
  if (config.mode !== 'isolated-no-tasks' || process.env.DSH_MANAGED_HOST_PROTOCOL !== '1' || !process.connected || !isMainThread) throw new Error('Managed lifecycle guard requires an owned isolated Host');
  let nonce = null, closed = false, active = 0, server = null, originalEmit = null, disposed = false;
  const startTime = new Date(Date.now() - Math.round(process.uptime() * 1000)).toISOString();
  const profileDirectory = process.argv[3];
  async function profile() {
    const manifestText = await readFile(path.join(profileDirectory, 'package.json'), 'utf8');
    const patchText = await readFile(path.join(profileDirectory, 'cordis.patch.yml'), 'utf8');
    const manifest = JSON.parse(manifestText);
    const names = [...patchText.matchAll(/^\s+name:\s+(.+)$/gm)].map(match => JSON.parse(match[1]));
    if (manifest.dsh?.profile?.bundles?.length !== 0 || manifest.dshManaged?.mode !== 'isolated-no-tasks' || names.length < 5 || names.some(item => !ALLOWED.has(item)) || !names.includes('dsh-oom-managed-guard') || new Set(names).size !== names.length) throw new Error('The isolated guard cannot attest task safety for this profile');
    const profileDigest = hash(manifestText + '\0' + patchText);
    if (profileDigest !== process.env.DSH_MANAGED_PROFILE_DIGEST) throw new Error('Managed profile changed after launch');
    return profileDigest;
  }
  function installAdmission() {
    if (server) return;
    server = ctx.webServer.server;
    if (!server || typeof server.emit !== 'function') throw new Error('Core webserver admission is unavailable');
    originalEmit = server.emit;
    server.emit = function (event, ...args) {
      if (event === 'upgrade') { args[1]?.destroy(); return false; }
      if (event === 'request') {
        const [request, response] = args;
        if (closed) { response.writeHead(503, { connection: 'close', 'content-type': 'text/plain' }); response.end('Managed Host maintenance'); return true; }
        active++; let finished = false;
        const done = () => { if (!finished) { finished = true; active--; } };
        response.once('finish', done); response.once('close', done);
      }
      return originalEmit.call(this, event, ...args);
    };
  }
  async function request(message) {
    if (!message || message.type !== 'dsh-oom-managed-request' || message.protocolVersion !== 1 || typeof message.requestId !== 'string' || typeof message.bootNonce !== 'string' || message.bootNonce.length !== 64 || disposed) return;
    if (message.action === 'initialize' && nonce === null) nonce = message.bootNonce;
    if (message.bootNonce !== nonce) return;
    let data;
    try {
      const profileDigest = await profile(); installAdmission();
      if (message.action === 'initialize' || message.action === 'probe') {
        const flag = process.execArgv.filter(value => value.startsWith('--max-old-space-size='));
        data = { guardId: 'isolated-no-tasks-v1', lifecycleGuardVerified: true, readinessKind: 'managed-headless', profileDigest, pid: process.pid, startTime, isMainThread, threadId, actualOldSpaceArgMiB: flag.length === 0 ? null : Number(flag[0].split('=')[1]), observedHeapLimitBytes: v8.getHeapStatistics().heap_size_limit, nodeVersion: process.versions.node, v8Version: process.versions.v8, electronVersion: process.versions.electron ?? null, activeRequests: active, admissionClosed: closed };
      } else if (message.action === 'quiesce') {
        closed = true; const deadline = Math.min(Date.parse(message.deadlineAt), Date.now() + 120_000);
        while (active > 0 && Date.now() < deadline) await pause(10);
        if (active !== 0) throw new Error('The Host request drain did not settle');
        data = { safe: true, admissionClosed: true, unsavedStateSafe: true, tasksDrained: true, lifecycleGuardVerified: true, profileDigest };
      } else if (message.action === 'resume') { closed = false; data = { released: true, admissionClosed: false, profileDigest }; }
      else throw new Error('Unsupported managed lifecycle operation');
      if (process.connected) process.send({ type: 'dsh-oom-managed-response', protocolVersion: 1, requestId: message.requestId, bootNonce: nonce, ok: true, data });
    } catch { if (process.connected) process.send({ type: 'dsh-oom-managed-response', protocolVersion: 1, requestId: message.requestId, bootNonce: nonce, ok: false, error: { code: 'E_DRAIN_UNAVAILABLE', message: 'The trusted managed lifecycle guard refused this operation' } }); }
  }
  const listener = message => { void request(message); };
  ctx.effect(() => { process.on('message', listener); return () => { disposed = true; process.off('message', listener); if (server && originalEmit) server.emit = originalEmit; }; }, 'managed Host trusted lifecycle IPC');
}
