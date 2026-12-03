import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { canonical, digest, expected, fail, oldSpace, record, runtimeId, sha256 } from './protocol.mjs';

const MAX_BYTES = 8192;
export const CONFIG_BASENAME = 'oom-launch.v1.json';
export function defaultConfig(generation, defaultLaunch = { runtimeId: 'packaged-node', oldSpace: { mode: 'explicit', limitMiB: 16384 } }) {
  return { schemaVersion: 1, generation, revision: 0, runtimeId: runtimeId(defaultLaunch.runtimeId),
    oldSpace: oldSpace(defaultLaunch.oldSpace, { preserve: false }) };
}
export function validateConfig(value, generation) {
  record(value, ['schemaVersion', 'generation', 'revision', 'runtimeId', 'oldSpace'], 'launch config');
  if (value.schemaVersion !== 1) fail('E_CONFIG_VERSION', 'Unsupported launch config version');
  if (value.generation !== generation) fail('E_GENERATION', 'Launch config belongs to a different installation generation');
  if (!Number.isSafeInteger(value.revision) || value.revision < 0) fail('E_CONFIG', 'Invalid launch config revision');
  return { schemaVersion: 1, generation, revision: value.revision, runtimeId: runtimeId(value.runtimeId),
    oldSpace: oldSpace(value.oldSpace, { preserve: false }) };
}
// Reject links/junctions for the fixed parent-owned configuration path. Same-user OS
// access remains outside this boundary; this is not a sandbox for a hostile account.
export async function assertPlainPath(target, { allowMissing = false } = {}) {
  const absolute = path.resolve(target), parsed = path.parse(absolute);
  let current = parsed.root;
  const pieces = absolute.slice(parsed.root.length).split(path.sep).filter(Boolean);
  for (let i = 0; i < pieces.length; i++) {
    current = path.join(current, pieces[i]);
    let stat;
    try { stat = await fs.lstat(current); }
    catch (error) { if (allowMissing && error.code === 'ENOENT') return; throw error; }
    if (stat.isSymbolicLink() || i < pieces.length - 1 && !stat.isDirectory()) fail('E_PATH', 'Bridge paths must not traverse links');
  }
}
export class LaunchConfigStore {
  constructor({ configPath, resolveGeneration, defaultLaunch }) {
    if (!path.isAbsolute(configPath) || typeof resolveGeneration !== 'function') fail('E_INPUT', 'A parent-owned absolute config path is required');
    this.configPath = configPath; this.resolveGeneration = resolveGeneration; this.defaultLaunch = defaultLaunch;
  }
  async generation() {
    const generation = await this.resolveGeneration();
    if (typeof generation !== 'string' || !/^[a-f0-9]{64}$/.test(generation)) fail('E_GENERATION', 'Invalid installation generation');
    return generation;
  }
  async read() {
    const generation = await this.generation();
    await assertPlainPath(this.configPath, { allowMissing: true });
    let bytes;
    try {
      const handle = await fs.open(this.configPath, 'r');
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > MAX_BYTES) fail('E_CONFIG', 'Launch config must be a bounded regular file');
        bytes = await handle.readFile();
        if (bytes.length > MAX_BYTES) fail('E_CONFIG', 'Launch config exceeds its size limit');
      } finally { await handle.close(); }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const config = defaultConfig(generation, this.defaultLaunch);
      return { config, expected: { generation, revision: 0, digest: digest(config) }, source: 'default' };
    }
    let decoded;
    try { decoded = JSON.parse(bytes.toString('utf8')); }
    catch { fail('E_CONFIG', 'Launch config is not valid JSON'); }
    const config = validateConfig(decoded, generation);
    return { config, expected: { generation, revision: config.revision, digest: sha256(bytes) }, source: 'file' };
  }
  async check(value) {
    const wanted = expected(value), current = await this.read();
    if (wanted.generation !== current.expected.generation) fail('E_GENERATION', 'Installation changed; inspect and confirm again');
    if (wanted.revision !== current.expected.revision || wanted.digest !== current.expected.digest) fail('E_CONFIG_CONFLICT', 'Launch config changed; inspect and confirm again');
    return current;
  }
  async compareAndSwap(wanted, target, { guard = () => {} } = {}) {
    guard();
    expected(wanted); record(target, ['runtimeId', 'oldSpace']);
    const selected = runtimeId(target.runtimeId), heap = oldSpace(target.oldSpace);
    await assertPlainPath(path.dirname(this.configPath), { allowMissing: true });
    await fs.mkdir(path.dirname(this.configPath), { recursive: true, mode: 0o700 });
    await assertPlainPath(path.dirname(this.configPath));
    const lockPath = this.configPath + '.lock';
    let lock;
    try { lock = await fs.open(lockPath, 'wx', 0o600); }
    catch (error) { if (error.code === 'EEXIST') fail('E_CONFIG_BUSY', 'Another launch config writer holds the lock'); throw error; }
    let temporary;
    try {
      const current = await this.check(wanted);
      if (current.config.revision === Number.MAX_SAFE_INTEGER) fail('E_CONFIG', 'Launch revision exhausted');
      const config = { ...current.config, revision: current.config.revision + 1, runtimeId: selected,
        oldSpace: heap.mode === 'preserve' ? current.config.oldSpace : heap };
      temporary = this.configPath + '.' + randomBytes(16).toString('hex') + '.tmp';
      const handle = await fs.open(temporary, 'wx', 0o600);
      try { await handle.writeFile(canonical(config) + String.fromCharCode(10)); await handle.sync(); }
      finally { await handle.close(); }
      // Recheck both disk bytes and build generation at the last mutation boundary.
      await this.check(wanted);
      guard();
      await fs.rename(temporary, this.configPath); temporary = undefined;
      const result = await this.read();
      if (canonical(result.config) !== canonical(config)) fail('E_CONFIG_CONFLICT', 'Launch config readback changed');
      return result;
    } finally {
      if (temporary) await fs.unlink(temporary).catch(() => {});
      await lock.close(); await fs.unlink(lockPath);
    }
  }
}
