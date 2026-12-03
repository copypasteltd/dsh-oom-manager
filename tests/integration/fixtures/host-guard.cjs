'use strict';
// Loaded only in the disposable integration Host, before DSH imports.
const fs = require('node:fs');
const net = require('node:net');
const dns = require('node:dns');
const dgram = require('node:dgram');
const v8 = require('node:v8');
const { syncBuiltinESMExports } = require('node:module');
const local = host => host === '127.0.0.1' || host === '::1' || host === 'localhost';
const network = [];
let selfTest = false;
function record(action, host, allowed) {
  network.push({ action, host: String(host ?? ''), allowed, selfTest });
}
function deny(action, host) {
  record(action, host, false);
  throw new Error('Integration guard denied ' + action);
}
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const options = net._normalizeArgs(args)[0];
  const host = options.host ?? 'localhost';
  if (options.path !== undefined || !local(host)) return deny('non-loopback connection', host);
  record('connection', host, true);
  return connect.apply(this, args);
};
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  const options = net._normalizeArgs(args)[0];
  if (options.path !== undefined || !local(options.host)) return deny('non-loopback listener', options.host);
  record('listener', options.host, true);
  return listen.apply(this, args);
};
const lookup = dns.lookup;
dns.lookup = function (host, ...args) {
  if (!local(host)) return deny('external DNS', host);
  return lookup.call(this, host, ...args);
};
const promiseLookup = dns.promises.lookup;
dns.promises.lookup = function (host, ...args) {
  if (!local(host)) return deny('external DNS', host);
  return promiseLookup.call(this, host, ...args);
};
for (const method of Object.keys(dns).filter(key => key.startsWith('resolve') || key === 'reverse')) {
  if (typeof dns[method] === 'function') dns[method] = host => deny('DNS resolver', host);
  if (typeof dns.promises[method] === 'function') dns.promises[method] = host => deny('DNS resolver', host);
}
for (const method of ['bind', 'send', 'connect']) {
  dgram.Socket.prototype[method] = () => deny('UDP', '');
}
// Node's resolver probes ancestors with existsSync. Hide out-of-permission
// package manifests rather than letting ancestor discovery observe a real profile.
const exists = fs.existsSync;
fs.existsSync = function (filename) {
  if (String(filename).endsWith('package.json') && !process.permission.has('fs.read', filename)) return false;
  return exists.call(this, filename);
};
syncBuiltinESMExports();
selfTest = true;
const selfTests = {};
for (const [name, action] of [
  ['externalSocketDenied', () => { const socket = new net.Socket(); try { socket.connect({ host: '203.0.113.1', port: 443 }); } finally { socket.destroy(); } }],
  ['externalDnsDenied', () => dns.lookup('integration-denied.invalid', () => {})],
  ['publicListenerDenied', () => net.createServer().listen({ host: '0.0.0.0', port: 0 })],
]) {
  try { action(); selfTests[name] = false; } catch (error) { selfTests[name] = error.message.startsWith('Integration guard denied '); }
}
selfTest = false;
function send(message) { if (process.connected) process.send?.(message); }
send({
  type: 'oom-integration-probe',
  pid: process.pid,
  nodeVersion: process.versions.node,
  execPath: process.execPath,
  execArgv: process.execArgv,
  heapLimitBytes: v8.getHeapStatistics().heap_size_limit,
  permission: {
    enabled: process.permission !== undefined,
    canWritePlugin: process.permission.has('fs.write', process.env.DSH_INTEGRATION_PLUGIN_ROOT),
    canWriteScratch: process.permission.has('fs.write', process.env.DSH_INTEGRATION_SCRATCH),
    canSpawn: process.permission.has('child'),
    canStartWorker: process.permission.has('worker'),
  },
  selfTests,
});
process.on('message', message => {
  if (message?.type === 'shutdown') send({ type: 'oom-integration-network', network });
});
