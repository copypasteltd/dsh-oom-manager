// Trusted import installed only in children owned by ManagedHostAdapter.
import fs from 'node:fs';
import net from 'node:net';
import dns from 'node:dns';
import dgram from 'node:dgram';
import { syncBuiltinESMExports } from 'node:module';
if (process.env.DSH_MANAGED_HOST_PROTOCOL === '1' && process.env.DSH_MANAGED_ISOLATED === '1') {
  const local = host => ['127.0.0.1', '::1', 'localhost'].includes(host);
  const connect = net.Socket.prototype.connect, listen = net.Server.prototype.listen;
  net.Socket.prototype.connect = function (...args) { const options = net._normalizeArgs(args)[0]; if (options.path !== undefined || !local(options.host ?? 'localhost')) throw new Error('Managed isolated Host forbids external connections'); return connect.apply(this, args); };
  net.Server.prototype.listen = function (...args) { const options = net._normalizeArgs(args)[0]; if (options.path !== undefined || !local(options.host)) throw new Error('Managed isolated Host requires loopback'); return listen.apply(this, args); };
  const lookup = dns.lookup, promiseLookup = dns.promises.lookup;
  dns.lookup = (host, ...args) => { if (!local(host)) throw new Error('Managed isolated Host forbids external DNS'); return lookup(host, ...args); };
  dns.promises.lookup = (host, ...args) => { if (!local(host)) throw new Error('Managed isolated Host forbids external DNS'); return promiseLookup(host, ...args); };
  for (const key of Object.keys(dns)) if (key.startsWith('resolve') || key === 'reverse') { if (typeof dns[key] === 'function') dns[key] = () => { throw new Error('External DNS is unavailable'); }; if (typeof dns.promises[key] === 'function') dns.promises[key] = () => { throw new Error('External DNS is unavailable'); }; }
  for (const key of ['bind', 'send', 'connect']) dgram.Socket.prototype[key] = () => { throw new Error('Managed isolated Host forbids UDP'); };
  const exists = fs.existsSync; fs.existsSync = filename => String(filename).endsWith('package.json') && !process.permission.has('fs.read', filename) ? false : exists(filename);
  syncBuiltinESMExports();
}
