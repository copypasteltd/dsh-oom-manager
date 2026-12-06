import { open, readFile, rename, unlink, mkdir, lstat, statfs } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { OomError } from '../shared/errors.mjs';
import { canonical, clone, fail, iso, hash, TERMINAL_STATES, STATES } from './schema.mjs';

export const OPERATION_BYTE_CAP = 2 * 1024 * 1024;
export const HISTORY_BYTE_CAP = 20 * 1024 * 1024;
const JOURNAL_BYTE_CAP = HISTORY_BYTE_CAP + OPERATION_BYTE_CAP;
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const EMPTY = () => ({ schemaVersion: 1, revision: 0, plans: {}, operations: {}, requests: {}, activeOperationId: null });
const missing = error => error?.code === 'ENOENT';
function ioError(error, effectState = 'none') {
  if (error instanceof OomError) return error;
  return new OomError('E_JOURNAL_IO', 'The durable operation journal could not be read or written', { effectState, recovery: 'status', details: { systemCode: typeof error?.code === 'string' ? error.code : null } });
}

/** Atomic replacement is protected by an exclusive writer lock and revision CAS.
 * Locks are never stolen on the strength of a PID or an age. A leftover lock
 * needs native executor reconciliation. This is a local-disk contract only.
 */
export class JsonJournal {
  constructor(directory, { clock = Date.now } = {}) {
    if (typeof directory !== 'string' || !directory || !path.isAbsolute(directory)) fail('E_INPUT', 'An absolute native state directory is required');
    this.directory = path.resolve(directory); this.clock = clock;
    this.file = path.join(this.directory, 'journal.json'); this.lockFile = path.join(this.directory, 'journal.lock');
    this.executorFile = path.join(this.directory, 'executor.lock'); this.leaseToken = null;
  }
  async ensure() {
    try { await mkdir(this.directory, { recursive: true, mode: 0o700 }); const info = await lstat(this.directory); if (!info.isDirectory() || info.isSymbolicLink()) fail('E_JOURNAL_IO', 'The state directory must be a private real directory'); }
    catch (error) { throw ioError(error); }
  }
  async safeFile(file, limit) {
    try { const info = await lstat(file); if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > limit) fail('E_JOURNAL_IO', 'Unsafe or oversized journal file'); return true; }
    catch (error) { if (missing(error)) return false; throw ioError(error); }
  }
  async readSnapshot() {
    const same = (a, b) => a.dev === b.dev && a.ino === b.ino;
    const safe = info => info.isFile() && !info.isSymbolicLink() && info.ino > 0n && info.nlink === 1n && info.size <= BigInt(JOURNAL_BYTE_CAP);
    const replaced = async (handle, old, current) => {
      if (!old.isFile() || old.ino <= 0n || ![0n, 1n].includes(old.nlink) || old.size > BigInt(JOURNAL_BYTE_CAP)) return false;
      // lstat itself can observe an inode just unlinked by a second rename.
      if (current.isFile() && current.nlink === 0n && current.size <= BigInt(JOURNAL_BYTE_CAP)) current = await lstat(this.file, { bigint: true });
      if (!safe(current) || same(old, current)) return false;
      const unlinked = await handle.stat({ bigint: true });
      return same(old, unlinked) && unlinked.isFile() && unlinked.nlink === 0n && unlinked.size <= BigInt(JOURNAL_BYTE_CAP);
    };
    for (let attempt = 0; attempt < 8; attempt++) {
      let handle;
      try {
        // Anchor bytes and metadata to one open file. O_NOFOLLOW protects the
        // final component on Linux; lstat/identity checks also reject links on
        // platforms without it. O_NONBLOCK avoids hanging on a substituted FIFO.
        try { handle = await open(this.file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)); }
        catch (error) { if (missing(error)) return null; throw error; }
        const before = await handle.stat({ bigint: true });
        const named = await lstat(this.file, { bigint: true });
        // A replaced Linux inode can reach nlink=0 between open/fstat. Only a
        // different, safe current inode AND the unlinked old handle justify a
        // bounded read-only retry. Never accept nlink=0 as a valid snapshot.
        if (!safe(before) || !safe(named) || !same(before, named)) {
          if (await replaced(handle, before, named)) continue;
          fail('E_JOURNAL_IO', 'Unsafe or oversized journal file');
        }
        const raw = await handle.readFile('utf8');
        if (Buffer.byteLength(raw) > JOURNAL_BYTE_CAP) fail('E_OUTPUT_LIMIT', 'The journal exceeds its storage budget');
        const after = await handle.stat({ bigint: true });
        const current = await lstat(this.file, { bigint: true });
        if (!safe(after) || !safe(current) || !same(after, current)) {
          if (await replaced(handle, after, current)) continue;
          fail('E_JOURNAL_IO', 'Unsafe or oversized journal file');
        }
        if (before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) fail('E_JOURNAL_IO', 'Unsafe or oversized journal file');
        return raw;
      } finally { await handle?.close(); }
    }
    fail('E_JOURNAL_IO', 'The journal changed during every bounded read attempt');
  }
  async read() {
    await this.ensure();
    try {
      const raw = await this.readSnapshot(); if (raw === null) return EMPTY();
      const data = JSON.parse(raw);
      if (!data || data.schemaVersion !== 1 || !Number.isSafeInteger(data.revision) || data.revision < 0 || !data.plans || !data.operations || !data.requests || ![Object.prototype, null].includes(Object.getPrototypeOf(data.operations))) fail('E_JOURNAL_IO', 'Unsupported journal schema');
      for (const [id, op] of Object.entries(data.operations)) if (!op || id !== op.operationId || !STATES.includes(op.state) || !Number.isSafeInteger(op.stateRevision) || op.stateRevision < 1 || !op.plan) fail('E_JOURNAL_IO', 'Invalid operation journal');
      for (const map of [data.plans, data.operations, data.requests]) if (Array.isArray(map) || ![Object.prototype, null].includes(Object.getPrototypeOf(map))) fail('E_JOURNAL_IO', 'Invalid journal map');
      for (const op of Object.values(data.operations)) { const { planDigest, ...plan } = op.plan; if (typeof planDigest !== 'string' || planDigest !== op.planDigest || hash(plan) !== planDigest) fail('E_JOURNAL_IO', 'The durable immutable plan digest is invalid'); }
      if (data.activeOperationId !== null && !Object.hasOwn(data.operations, data.activeOperationId)) fail('E_JOURNAL_IO', 'Missing active operation journal');
      return data;
    } catch (error) { throw ioError(error); }
  }
  async syncDirectory() {
    // Windows does not expose a portable directory fsync through Node. The file
    // itself is flushed before atomic rename. Never claim power-loss durability
    // beyond the native filesystem's guarantees; the adapter must attest its WAL.
    let handle;
    try { handle = await open(this.directory, 'r'); await handle.sync(); }
    catch (error) { if (process.platform !== 'win32' || !['EPERM', 'EISDIR', 'EINVAL', 'EACCES'].includes(error.code)) throw error; }
    finally { await handle?.close(); }
  }
  prune(data) {
    const now = this.clock();
    for (const [id, entry] of Object.entries(data.plans)) if (Date.parse(entry.plan.expiresAt) <= now && !entry.operationId) delete data.plans[id];
    const entries = Object.values(data.operations).filter(op => TERMINAL_STATES.has(op.state) && op.operationId !== data.activeOperationId).sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt));
    let bytes = entries.reduce((sum, op) => sum + Buffer.byteLength(canonical(op)), 0);
    for (const op of entries) {
      if (now - Date.parse(op.updatedAt) <= RETENTION_MS && bytes <= HISTORY_BYTE_CAP) break;
      bytes -= Buffer.byteLength(canonical(op)); delete data.operations[op.operationId];
      for (const [key, req] of Object.entries(data.requests)) if (req.operationId === op.operationId) delete data.requests[key];
      for (const [key, entry] of Object.entries(data.plans)) if (entry.operationId === op.operationId) delete data.plans[key];
    }
    for (const op of Object.values(data.operations)) if (Buffer.byteLength(canonical(op)) > OPERATION_BYTE_CAP) fail('E_OUTPUT_LIMIT', 'An operation exceeds its journal budget');
    if (Object.values(data.plans).filter(entry => !entry.operationId && !entry.revoked).length > 128) fail('E_RATE_LIMIT', 'Too many pending operation plans');
  }
  async publish(temporary) {
    // Windows file-indexers and concurrent readers may briefly refuse rename.
    // Retry only the same atomic replacement while we still own the writer lock;
    // never unlink the destination or replay a lifecycle adapter effect.
    // Twelve delays total at most 1710 ms, enough for short reader/filter holds.
    for (let attempt = 0; ; attempt++) {
      try { await rename(temporary, this.file); return; }
      catch (error) { if (process.platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt >= 12) throw error; await pause(Math.min(10 * 2 ** attempt, 200)); }
    }
  }
  async transaction(mutator, { expectedRevision } = {}) {
    await this.ensure(); let lock;
    try { lock = await open(this.lockFile, 'wx', 0o600); }
    catch (error) { if (error.code === 'EEXIST') fail('E_UPDATE_BUSY', 'Another journal writer holds the maintenance lock', { recovery: 'status' }); throw ioError(error); }
    let temporary = null, published = false;
    try {
      const current = await this.read();
      if (expectedRevision !== undefined && current.revision !== expectedRevision) fail('E_CONFIG_CONFLICT', 'The journal revision changed', { recovery: 'status' });
      const next = clone(current); const result = await mutator(next); this.prune(next); next.revision = current.revision + 1;
      const payload = canonical(next) + '\n'; if (Buffer.byteLength(payload) > JOURNAL_BYTE_CAP) fail('E_INSUFFICIENT_RESOURCES', 'The operation journal has no remaining capacity');
      temporary = path.join(this.directory, '.journal-' + randomUUID() + '.tmp'); const handle = await open(temporary, 'wx', 0o600);
      try { await handle.writeFile(payload, 'utf8'); await handle.sync(); } finally { await handle.close(); }
      await this.publish(temporary); published = true; temporary = null; await this.syncDirectory();
      return { result, revision: next.revision };
    } catch (error) { throw ioError(error, published ? 'unknown' : 'none'); }
    finally { if (temporary) await unlink(temporary).catch(() => {}); await lock.close().catch(() => {}); await unlink(this.lockFile).catch(() => {}); }
  }
  async acquireExecutor(operationId, planDigest) {
    await this.ensure(); const token = randomUUID(); let handle;
    try { handle = await open(this.executorFile, 'wx', 0o600); await handle.writeFile(canonical({ schemaVersion: 1, token, operationId, planDigest, createdAt: iso(this.clock()) }) + '\n'); await handle.sync(); this.leaseToken = token; }
    catch (error) { if (error.code === 'EEXIST') fail('E_UPDATE_BUSY', 'An executor already owns this state directory', { recovery: 'status' }); throw ioError(error); }
    finally { await handle?.close(); }
  }
  async executorHeld() { return this.safeFile(this.executorFile, 1024); }
  async executorLease() {
    if (!await this.executorHeld()) return null;
    try { const lease = JSON.parse(await readFile(this.executorFile, 'utf8')); if (lease.schemaVersion !== 1 || typeof lease.token !== 'string' || typeof lease.operationId !== 'string' || typeof lease.planDigest !== 'string') fail('E_JOURNAL_IO', 'Invalid executor lease'); return lease; } catch (error) { throw ioError(error, 'unknown'); }
  }
  async releaseReconciledExecutor(receipt) {
    const lease = await this.executorLease(); if (!lease) return;
    if (receipt.authenticatedProof !== true || receipt.executorQuiescent !== true || receipt.executorLeaseId !== lease.token || receipt.operationId !== lease.operationId || receipt.planDigest !== lease.planDigest) fail('E_EFFECT_UNKNOWN', 'The native executor has not proved this lease quiescent', { effectState: 'unknown' });
    await unlink(this.executorFile);
  }
  async releaseExecutor() {
    if (!this.leaseToken) return;
    try { if (!await this.safeFile(this.executorFile, 1024)) fail('E_EFFECT_UNKNOWN', 'Executor ownership cannot be proved', { effectState: 'unknown' }); const lease = JSON.parse(await readFile(this.executorFile, 'utf8')); if (lease.token !== this.leaseToken) fail('E_EFFECT_UNKNOWN', 'Executor lease changed', { effectState: 'unknown' }); await unlink(this.executorFile); this.leaseToken = null; }
    catch (error) { throw ioError(error, 'unknown'); }
  }
  async reserve(operationId) {
    await this.ensure();
    const space = await statfs(this.directory).catch(() => null);
    if (space && Number(space.bavail) * Number(space.bsize) < OPERATION_BYTE_CAP * 2) fail('E_INSUFFICIENT_RESOURCES', 'Insufficient free space for a durable recovery record');
    const file = path.join(this.directory, 'reserve-' + operationId); let handle;
    try { handle = await open(file, 'wx', 0o600); await handle.writeFile(Buffer.alloc(OPERATION_BYTE_CAP)); await handle.sync(); }
    catch (error) { throw ioError(error); }
    finally { await handle?.close(); }
  }
  async releaseReserve(operationId) { await unlink(path.join(this.directory, 'reserve-' + operationId)).catch(error => { if (!missing(error)) throw ioError(error); }); }
}
