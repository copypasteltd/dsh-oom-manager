import { mkdir, open, rename, unlink, lstat, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { OomError, integer } from '../shared/errors.mjs';

const MAX_BYTES = 65536;
const MAX_PENDING = 32;
// Instances in one Host share a queue. The exclusive lock covers other processes.
const directories = new Map();
const sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino && a.ino !== 0n;
const plainFile = s => s.isFile() && !s.isSymbolicLink() && s.nlink === 1n;
const storageError = () => new OomError('E_STORAGE', 'Configuration storage is unavailable or unsafe');

export class JsonStore {
  constructor(directory) {
    if (typeof directory !== 'string' || !path.isAbsolute(directory) || directory.length > 2048 || /[\x00-\x1f]/.test(directory) ||
        directory.split(/[\\/]/).includes('..') || /^[\\/]{2}/.test(directory) ||
        process.platform === 'win32' && (!/^[A-Za-z]:[\\/]/.test(directory) || directory.slice(2).includes(':'))) throw new OomError('E_INPUT', 'A local absolute state directory is required');
    this.directory = path.resolve(directory);
    if (this.directory === path.parse(this.directory).root) throw new OomError('E_INPUT', 'A dedicated state directory is required');
    this.key = process.platform === 'win32' ? this.directory.toLowerCase() : this.directory;
    this.pending = new Set(); this.closed = false;
  }
  async ready() {
    const parsed = path.parse(this.directory); let current = parsed.root;
    try {
      for (const part of this.directory.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
        current = path.join(current, part);
        let stat;
        try { stat = await lstat(current, { bigint: true }); }
        catch (error) {
          if (error?.code !== 'ENOENT') throw error;
          try { await mkdir(current, { mode: 0o700 }); } catch (createError) { if (createError?.code !== 'EEXIST') throw createError; }
          stat = await lstat(current, { bigint: true });
        }
        if (!stat.isDirectory() || stat.isSymbolicLink()) throw storageError();
      }
      const resolved = await realpath(this.directory);
      if ((process.platform === 'win32' ? resolved.toLowerCase() : resolved) !== this.key) throw storageError();
      return await lstat(this.directory, { bigint: true });
    } catch (error) { if (error instanceof OomError) throw error; throw storageError(); }
  }
  file(name) {
    if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{0,40}$/.test(name)) throw new OomError('E_INPUT', 'Invalid storage key');
    return path.join(this.directory, name + '.json');
  }
  async read(name, fallback) {
    if (this.closed) throw new OomError('E_DISPOSED', 'Configuration store is closed');
    return this.readRecord(name, fallback);
  }
  async readRecord(name, fallback) {
    const file = this.file(name); await this.ready(); let handle;
    try {
      const before = await lstat(file, { bigint: true });
      if (!plainFile(before) || before.size > MAX_BYTES) throw storageError();
      handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      const stat = await handle.stat({ bigint: true });
      if (!plainFile(stat) || !sameFile(before, stat) || stat.size > MAX_BYTES) throw storageError();
      // A fixed buffer also bounds a record that grows after stat.
      const buffer = Buffer.alloc(MAX_BYTES + 1); let length = 0;
      while (length < buffer.length) { const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length); if (!bytesRead) break; length += bytesRead; }
      const after = await handle.stat({ bigint: true });
      if (length > MAX_BYTES || !sameFile(stat, after) || after.size !== BigInt(length) || after.mtimeNs !== stat.mtimeNs || after.ctimeNs !== stat.ctimeNs) throw storageError();
      const value = JSON.parse(buffer.toString('utf8', 0, length));
      if (!value || typeof value !== 'object' || Array.isArray(value) || !Number.isSafeInteger(value.revision) || value.revision < 0) throw storageError();
      return value;
    } catch (error) {
      if (error?.code === 'ENOENT' && !handle) return structuredClone(fallback);
      if (error instanceof OomError) throw error;
      throw storageError();
    } finally { await handle?.close(); }
  }
  update(name, expectedRevision, transform, fallback) {
    if (this.closed) return Promise.reject(new OomError('E_DISPOSED', 'Configuration store is closed'));
    try { this.file(name); integer(expectedRevision, 0, Number.MAX_SAFE_INTEGER - 1, 'configuration revision'); if (typeof transform !== 'function') throw new OomError('E_INPUT', 'Invalid configuration transform'); } catch (error) { return Promise.reject(error); }
    let lane = directories.get(this.key);
    if (!lane) { lane = { tail: Promise.resolve(), pending: 0 }; directories.set(this.key, lane); }
    if (lane.pending >= MAX_PENDING) return Promise.reject(new OomError('E_RATE_LIMIT', 'Configuration write queue is full'));
    lane.pending++;
    const work = lane.tail.then(() => this.writeRecord(name, expectedRevision, transform, fallback));
    const settled = work.finally(() => { this.pending.delete(settled); if (--lane.pending === 0 && directories.get(this.key) === lane) directories.delete(this.key); });
    lane.tail = settled.catch(() => {}); this.pending.add(settled); return settled;
  }
  async writeRecord(name, expectedRevision, transform, fallback) {
    const root = await this.ready(), lockPath = path.join(this.directory, '.write.lock');
    let lock, temporary, temporaryHandle;
    try {
      try { lock = await open(lockPath, 'wx', 0o600); } catch (error) { if (error?.code === 'EEXIST') throw new OomError('E_CONFIG_BUSY', 'Another configuration writer holds the lock'); throw error; }
      const lockIdentity = await lock.stat({ bigint: true });
      const current = await this.readRecord(name, fallback);
      integer(current?.revision, 0, Number.MAX_SAFE_INTEGER - 1, 'stored revision');
      if (current.revision !== expectedRevision) throw new OomError('E_CONFIG_CONFLICT', 'Settings changed; reload before saving', { recovery: 'replan' });
      const next = structuredClone(await transform(structuredClone(current)));
      if (!next || typeof next !== 'object' || Array.isArray(next)) throw new OomError('E_INPUT', 'Invalid configuration record');
      next.revision = current.revision + 1;
      const text = JSON.stringify(next, null, 2);
      if (Buffer.byteLength(text) > MAX_BYTES) throw new OomError('E_OUTPUT_LIMIT', 'Configuration is too large');
      temporary = this.file(name) + '.' + randomUUID() + '.tmp';
      temporaryHandle = await open(temporary, 'wx', 0o600);
      await temporaryHandle.writeFile(text); await temporaryHandle.sync(); await temporaryHandle.close(); temporaryHandle = null;
      const latestRoot = await this.ready();
      if (!sameFile(root, latestRoot) || !sameFile(lockIdentity, await lstat(lockPath, { bigint: true }))) throw storageError();
      const latest = await this.readRecord(name, fallback);
      if (JSON.stringify(current) !== JSON.stringify(latest)) throw new OomError('E_CONFIG_CONFLICT', 'Settings changed while saving', { recovery: 'replan' });
      await rename(temporary, this.file(name)); temporary = null;
      return structuredClone(next);
    } catch (error) { if (error instanceof OomError) throw error; throw storageError(); }
    finally {
      await temporaryHandle?.close().catch(() => {});
      if (temporary) await unlink(temporary).catch(() => {});
      if (lock) { const original = await lock.stat({ bigint: true }).catch(() => null); await lock.close().catch(() => {}); const current = await lstat(lockPath, { bigint: true }).catch(() => null); if (original && current && sameFile(original, current)) await unlink(lockPath).catch(() => {}); }
    }
  }
  async close() { this.closed = true; await Promise.allSettled([...this.pending]); }
}
