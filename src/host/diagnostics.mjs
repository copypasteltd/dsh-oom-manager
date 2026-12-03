import { promises as fs, constants } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { OomError, integer, object } from '../shared/errors.mjs';
import { redactText, sanitizeDiagnostic, DIAGNOSTIC_LIMITS } from '../shared/redact.mjs';

export { sanitizeDiagnostic } from '../shared/redact.mjs';
export const CRASH_LIMITS = Object.freeze({
  files: 10, perFileBytes: 65536, totalBytes: 1048576, timeMs: 2000,
  directoryEntries: 4096, candidates: 256, lines: 2048, lineChars: 4096,
});
const STOP = Symbol('scan-stopped');
const UNSAFE = Symbol('unsafe-log-source');
let scanActive = false;

// Deadlines bound awaiting and subsequent work. Node cannot cancel an in-flight OS filesystem call.
// Track its settlement and any late handle close so repeated calls cannot accumulate pending scans.
function budget(timeBudgetMs, signal) {
  const end = performance.now() + timeBudgetMs;
  const pending = new Set();
  const stopped = () => signal?.aborted === true || performance.now() >= end;
  function check() { if (stopped()) throw STOP; }
  function track(work) {
    pending.add(work);
    work.then(() => pending.delete(work), () => pending.delete(work));
    return work;
  }
  async function run(operation, closeLate = false) {
    check();
    return new Promise((resolve, reject) => {
      let finished = false;
      const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', stop); };
      const stop = () => { if (!finished) { finished = true; cleanup(); reject(STOP); } };
      const timer = setTimeout(stop, Math.max(1, Math.ceil(end - performance.now())));
      signal?.addEventListener('abort', stop, { once: true });
      const work = Promise.resolve().then(operation).then(async value => {
        if (finished || stopped()) {
          stop();
          if (closeLate) await value?.close().catch(() => {});
          return;
        }
        finished = true; cleanup(); resolve(value);
      }, error => {
        if (!finished) { finished = true; cleanup(); reject(error); }
      });
      track(work);
      if (signal?.aborted) stop();
    });
  }
  async function close(handle) {
    if (!handle) return;
    const earlier = [...pending];
    // A timed-out directory read can still own the handle; close after that call settles.
    const work = track(Promise.allSettled(earlier).then(() => handle.close()).catch(() => {}));
    if (!stopped()) await run(() => work);
  }
  return { run, close, check, stopped, pending };
}
function samePath(left, right) {
  const normalize = value => {
    const resolved = path.resolve(value);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  return normalize(left) === normalize(right);
}
function sameFile(left, right) {
  return left.dev === right.dev && left.ino === right.ino && left.ino !== 0n;
}
function regular(stat) { return stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1n && stat.ino !== 0n; }
function configuredRoot(value) {
  if (typeof value !== 'string' || value.length > 2048 || !path.isAbsolute(value) ||
      /[\x00-\x1f]/.test(value) || value.split(/[\\/]/).includes('..') ||
      (process.platform === 'win32' && (/^[\\/]{2}/.test(value) || value.slice(2).includes(':')))) {
    throw new OomError('E_INPUT', 'Invalid configured crash log directory');
  }
  const root = path.resolve(value);
  if (root === path.parse(root).root) throw new OomError('E_INPUT', 'A dedicated crash log directory is required');
  return root;
}
async function checkedRoot(root, guard) {
  const ancestors = [];
  for (let current = root; ; current = path.dirname(current)) {
    ancestors.push(current);
    if (current === path.dirname(current)) break;
    if (ancestors.length > 128) throw UNSAFE;
  }
  let result;
  for (const current of ancestors.reverse()) {
    result = await guard.run(() => fs.lstat(current, { bigint: true }));
    if (!result.isDirectory() || result.isSymbolicLink()) throw UNSAFE;
  }
  if (!samePath(root, await guard.run(() => fs.realpath(root)))) throw UNSAFE;
  return result;
}
async function stillRoot(root, original, guard) {
  const current = await guard.run(() => fs.lstat(root, { bigint: true }));
  if (!current.isDirectory() || current.isSymbolicLink() || !sameFile(current, original) ||
      !samePath(root, await guard.run(() => fs.realpath(root)))) throw UNSAFE;
}
function crashName(name) {
  return name.length <= 255 && /^crash-.+\.log$/.test(name) && !/[\\/:\x00-\x1f]/.test(name);
}
function timestamp(stat) {
  const milliseconds = Number(stat.mtimeMs);
  return Number.isFinite(milliseconds) && Math.abs(milliseconds) <= 8.64e15 ? new Date(milliseconds).toISOString() : null;
}

const OOM = /\bFATAL(?: ERROR)?\s*:[^\r\n]*(?:JavaScript heap out of memory|Allocation failed[^\r\n]*out of memory)|\bERR_WORKER_OUT_OF_MEMORY\b/i;
const STACK = /\bMaximum call stack size exceeded\b|\b(?:RangeError|FATAL(?: ERROR)?)[^\r\n]*\bstack overflow\b/i;
const RENDERER = /\brenderer\b[^\r\n]{0,120}\b(?:crashed|crash|exited|gone|killed|terminated)\b|\brender-process-gone\b/i;
const EXIT = /\bexit(?:[ _-]?code|ed(?:\s+with)?(?:\s+(?:exit\s+)?code)?)?["']?\s*[:=]?\s*(-?\d{1,10})\b/i;
const PID = /\b(?:process[ _-]?id|pid)["']?\s*[:=]\s*(\d{1,10})\b/i;
const VERSION = /\b(app(?:lication)?(?:[ _-]?version)?|dsh(?:[ _-]?version)?|node(?:\.js)?(?:[ _-]?version)?|electron(?:[ _-]?version)?)["']?\s*[:=]\s*["']?([a-z0-9][a-z0-9 .+_()-]{0,100})/i;
function positiveNumber(text, min = 0, max = 4294967295) {
  const value = Number(text);
  return Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
}
function parseLog(raw, file, bytesRead, truncated, guard) {
  // Redact the complete bounded prefix before excerpting; this handles multiline credentials.
  const safe = redactText(raw);
  const metadata = { app: null, node: null, electron: null };
  const evidence = [], fallback = [];
  let kind = 'unknown', rank = 0, processId = null, exitCode = null, time = null;
  let index = 0, lineNumber = 0, evidenceCount = 0;
  const newline = /\r\n|\r|\n/g;
  while (index < safe.length && lineNumber < CRASH_LIMITS.lines) {
    guard.check();
    lineNumber++;
    newline.lastIndex = index;
    const ending = newline.exec(safe);
    const stop = ending ? ending.index : safe.length;
    let line = safe.slice(index, stop);
    index = ending ? newline.lastIndex : safe.length;
    if (line.length > CRASH_LIMITS.lineChars) { line = line.slice(0, CRASH_LIMITS.lineChars); truncated = true; }
    const exit = line.match(EXIT), pid = line.match(PID), version = line.match(VERSION);
    if (exit) exitCode = positiveNumber(exit[1], -2147483648);
    if (pid) processId = positiveNumber(pid[1], 1);
    if (!processId) {
      const v8Pid = line.match(/^\[(\d{1,10}):(?:0x)?[a-f0-9]+\]/i);
      if (v8Pid) processId = positiveNumber(v8Pid[1], 1);
    }
    if (version) {
      const name = /^(?:app|application|dsh)/i.test(version[1]) ? 'app' : /^node/i.test(version[1]) ? 'node' : 'electron';
      metadata[name] = version[2].trim();
    }
    if (!time) {
      const date = line.match(/\b\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z\b/);
      if (date && Number.isFinite(Date.parse(date[0]))) time = new Date(date[0]).toISOString();
    }
    let match = line.match(OOM), lineKind = 'heap-oom', lineRank = 40;
    if (!match) { match = line.match(STACK); lineKind = 'stack-overflow'; lineRank = 30; }
    if (!match) { match = line.match(RENDERER); lineKind = 'renderer-crash'; lineRank = 20; }
    if (!match && (exitCode === 134 && exit || /\bSIGABRT\b/.test(line))) { match = exit || line.match(/\bSIGABRT\b/); lineKind = 'abnormal-exit'; lineRank = 10; }
    if (match && lineRank > rank) { kind = lineKind; rank = lineRank; }
    if (!match && exit) { match = exit; lineRank = 0; }
    if (!match && /\b(?:Error|FATAL|Exception)\b/i.test(line)) { match = line.match(/\b(?:Error|FATAL|Exception)\b/i); lineRank = 0; }
    if (match) {
      evidenceCount++;
      const start = Math.max(0, (match.index || 0) - 96);
      const item = { line: lineNumber, text: (start ? '…' : '') + line.slice(start, start + 512), rank: lineRank };
      if (evidence.length < DIAGNOSTIC_LIMITS.evidence) evidence.push(item);
      else {
        const weakest = evidence.reduce((best, entry, cursor) => entry.rank < evidence[best].rank ? cursor : best, 0);
        if (lineRank > evidence[weakest].rank) evidence[weakest] = item;
      }
    } else if (line.trim() && fallback.length < 2) fallback.push({ line: lineNumber, text: line.slice(0, 512) });
  }
  if (index < safe.length || evidenceCount > DIAGNOSTIC_LIMITS.evidence) truncated = true;
  const selected = evidence.length ? evidence.sort((left, right) => left.line - right.line).map(({ line, text }) => ({ line, text })) : fallback;
  return sanitizeDiagnostic({
    // Filenames and absolute paths can contain account names or tokens; expose an opaque local ID.
    id: 'crash-' + createHash('sha256').update(file.name).update(String(file.stat.mtimeMs)).update(String(file.stat.size)).digest('hex').slice(0, 24),
    time: time || timestamp(file.stat), kind, exitCode, processId, evidence: selected,
    coverage: { truncated, bytesRead }, metadata,
  });
}

/** Read a trusted, host-configured local log root (never a client-supplied path).
 * Only its immediate regular crash-*.log files are considered, newest mtime first.
 * Limits are hard maxima; 0 disables a budget and returns explicitly incomplete coverage.
 * complete means this bounded scan covered the observed files, not a crash-free application.
 * bytesRead counts completed read calls; an interrupted in-flight call may finish after return.
 * Symlinks/junction ancestors, canonical-path changes, hard links, and changed file IDs are refused.
 * Pure Node cannot inspect every Windows reparse tag or eliminate hostile directory rename races;
 * use an owner-controlled local log directory. Prefix reads may miss a fatal message at the tail.
 * Older Windows Node/libuv builds can disagree on path/handle device IDs; these fail closed.
 * The supported runtime is Node >=24, as declared by this package.
 */
export async function readCrashes(options = {}) {
  object(options, ['logDirectory', 'limit', 'byteLimit', 'totalByteLimit', 'timeBudgetMs', 'signal'], 'crash read options');
  const { logDirectory, limit = 10, byteLimit = 65536, totalByteLimit = 1048576, timeBudgetMs = 2000, signal } = options;
  const root = configuredRoot(logDirectory);
  integer(limit, 0, CRASH_LIMITS.files, 'crash report limit');
  integer(byteLimit, 0, CRASH_LIMITS.perFileBytes, 'per-file crash byte limit');
  integer(totalByteLimit, 0, CRASH_LIMITS.totalBytes, 'total crash byte limit');
  integer(timeBudgetMs, 0, CRASH_LIMITS.timeMs, 'crash time budget');
  if (signal !== undefined && !(signal instanceof AbortSignal)) throw new OomError('E_INPUT', 'Invalid crash read cancellation signal');
  if (scanActive) throw new OomError('E_RATE_LIMIT', 'A crash scan is already in progress');
  const result = { reports: [], coverage: { filesRead: 0, bytesRead: 0, truncated: false, unavailableFiles: 0, complete: true } };
  const coverage = result.coverage, guard = budget(timeBudgetMs, signal);
  let directory;
  scanActive = true;
  try {
    guard.check();
    if (!limit || !byteLimit || !totalByteLimit) throw STOP;
    const rootStat = await checkedRoot(root, guard);
    directory = await guard.run(() => fs.opendir(root, { bufferSize: 16 }), true);
    const candidates = [];
    let entries = 0, reachedEnd = false;
    while (entries < CRASH_LIMITS.directoryEntries && candidates.length < CRASH_LIMITS.candidates) {
      const entry = await guard.run(() => directory.read());
      if (!entry) { reachedEnd = true; break; }
      entries++;
      if (!crashName(entry.name) || entry.isDirectory()) continue;
      if (entry.isSymbolicLink()) { coverage.unavailableFiles++; continue; }
      const filePath = path.join(root, entry.name);
      try {
        const stat = await guard.run(() => fs.lstat(filePath, { bigint: true }));
        if (!regular(stat)) { coverage.unavailableFiles++; continue; }
        candidates.push({ name: entry.name, filePath, stat });
      } catch (error) { if (error === STOP) throw error; coverage.unavailableFiles++; }
    }
    if (!reachedEnd) coverage.truncated = true;
    await guard.close(directory); directory = null;
    candidates.sort((left, right) => left.stat.mtimeMs === right.stat.mtimeMs ? left.name.localeCompare(right.name) : left.stat.mtimeMs > right.stat.mtimeMs ? -1 : 1);
    if (candidates.length > limit) coverage.truncated = true;
    for (const file of candidates) {
      if (result.reports.length >= limit) break;
      guard.check();
      const available = Math.min(byteLimit, totalByteLimit - coverage.bytesRead);
      if (available <= 0) { coverage.truncated = true; break; }
      let handle;
      try {
        await stillRoot(root, rootStat, guard);
        const before = await guard.run(() => fs.lstat(file.filePath, { bigint: true }));
        if (!regular(before) || !sameFile(file.stat, before) ||
            !samePath(file.filePath, await guard.run(() => fs.realpath(file.filePath)))) throw UNSAFE;
        handle = await guard.run(() => fs.open(file.filePath, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0)), true);
        const opened = await guard.run(() => handle.stat({ bigint: true }));
        if (!regular(opened) || !sameFile(before, opened)) throw UNSAFE;
        const afterOpen = await guard.run(() => fs.lstat(file.filePath, { bigint: true }));
        await stillRoot(root, rootStat, guard);
        if (!regular(afterOpen) || !sameFile(opened, afterOpen)) throw UNSAFE;
        coverage.filesRead++;
        const size = Math.min(available, Number(opened.size));
        const data = Buffer.alloc(size);
        let bytesRead = 0;
        while (bytesRead < size) {
          const read = await guard.run(() => handle.read(data, bytesRead, Math.min(4096, size - bytesRead), bytesRead));
          if (!read.bytesRead) break;
          bytesRead += read.bytesRead; coverage.bytesRead += read.bytesRead;
        }
        const after = await guard.run(() => handle.stat({ bigint: true }));
        let truncated = BigInt(bytesRead) < opened.size || opened.size !== after.size || opened.mtimeNs !== after.mtimeNs;
        let raw = data.subarray(0, bytesRead).toString('utf8');
        // A newline-less final fragment is not evidence: it may be a partially written credential.
        if (raw && !/[\r\n]$/.test(raw)) {
          const newline = Math.max(raw.lastIndexOf('\n'), raw.lastIndexOf('\r'));
          raw = newline >= 0 ? raw.slice(0, newline + 1) : '';
          truncated = true;
        }
        result.reports.push(parseLog(raw, file, bytesRead, truncated, guard));
      } catch (error) {
        if (error === STOP) throw error;
        coverage.unavailableFiles++;
      } finally { await guard.close(handle); }
    }
  } catch (error) {
    if (error === STOP) coverage.truncated = true;
    else coverage.unavailableFiles++;
  } finally {
    try { await guard.close(directory); } catch { coverage.truncated = true; }
    if (guard.stopped()) coverage.truncated = true;
    coverage.truncated ||= result.reports.some(report => report.coverage.truncated);
    coverage.complete = !coverage.truncated && coverage.unavailableFiles === 0;
    if (guard.pending.size) Promise.allSettled([...guard.pending]).then(() => { scanActive = false; });
    else scanActive = false;
  }
  return sanitizeDiagnostic(result);
}
