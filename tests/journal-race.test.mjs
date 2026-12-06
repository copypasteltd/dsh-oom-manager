import test from 'node:test';
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile, open, link, symlink, lstat, rename, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { JsonJournal, HISTORY_BYTE_CAP, OPERATION_BYTE_CAP } from '../src/supervisor/journal.mjs';

async function fixture(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'oom-journal-race-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return new JsonJournal(directory);
}

test('concurrent atomic publications yield complete anchored journal snapshots', async t => {
  const journal = await fixture(t);
  await journal.transaction(data => { data.sequence = 0; data.marker = '0'.repeat(2048); });
  const tasks = [
    (async () => { for (let i = 1; i <= 40; i++) await journal.transaction(data => { data.sequence = i; data.marker = String(i).repeat(2048); }); })(),
    ...Array.from({ length: 4 }, async () => {
      let last = 0;
      for (let i = 0; i < 80; i++) {
        const data = await journal.read();
        assert(data.sequence >= last); last = data.sequence;
        assert.equal(data.marker, String(data.sequence).repeat(2048));
      }
    }),
  ];
  const results = await Promise.allSettled(tasks);
  for (const result of results) if (result.status === 'rejected') throw result.reason;
  assert.equal((await journal.read()).sequence, 40);
});

test('Linux rename between fstat and lstat retries only the read snapshot', { skip: process.platform !== 'linux' }, async t => {
  const journal = await fixture(t);
  await journal.transaction(data => { data.marker = 'old'; });
  const held = await open(journal.file, 'r');
  const prototype = Object.getPrototypeOf(held); const original = prototype.stat;
  const old = await held.stat({ bigint: true }); await held.close();
  let replaced = 0;
  const replacement = { ...(await journal.read()), revision: 2, marker: 'new' };
  const mock = t.mock.method(prototype, 'stat', async function (...args) {
    const result = await original.apply(this, args);
    if (result.ino === old.ino && replaced++ === 0) {
      const temporary = path.join(journal.directory, 'replacement.tmp');
      await writeFile(temporary, JSON.stringify(replacement)); await rename(temporary, journal.file);
    }
    return result;
  });
  try { assert.equal((await journal.read()).marker, 'new'); } finally { mock.mock.restore(); }
  assert(replaced >= 1);
});

test('hard links remain rejected and their bytes are not changed', async t => {
  const journal = await fixture(t); await journal.transaction(() => {});
  const alias = path.join(journal.directory, 'hard-link');
  await link(journal.file, alias); const before = await readFile(alias, 'utf8');
  assert.equal((await lstat(journal.file)).nlink, 2);
  await assert.rejects(journal.read(), { code: 'E_JOURNAL_IO' });
  await assert.rejects(journal.transaction(() => {}), { code: 'E_JOURNAL_IO' });
  assert.equal(await readFile(alias, 'utf8'), before);
});

test('symlink journals are rejected without accepting the target', async t => {
  const journal = await fixture(t); const target = path.join(journal.directory, 'target');
  await writeFile(target, JSON.stringify({ schemaVersion: 1, revision: 1, plans: {}, operations: {}, requests: {}, activeOperationId: null }));
  try { await symlink(target, journal.file, 'file'); }
  catch (error) { if (error.code === 'EPERM') { t.skip('File symlink privilege unavailable'); return; } throw error; }
  await assert.rejects(journal.read(), { code: 'E_JOURNAL_IO' });
});

test('directories, oversized journals and malformed JSON fail closed', async t => {
  const journal = await fixture(t);
  await mkdir(journal.file); await assert.rejects(journal.read(), { code: 'E_JOURNAL_IO' });
  await rm(journal.file, { recursive: true });
  const handle = await open(journal.file, 'wx');
  try { await handle.truncate(HISTORY_BYTE_CAP + OPERATION_BYTE_CAP + 1); } finally { await handle.close(); }
  await assert.rejects(journal.read(), { code: 'E_JOURNAL_IO' });
  await writeFile(journal.file, '{'); await assert.rejects(journal.read(), { code: 'E_JOURNAL_IO' });
});

test('Windows publication retries the same atomic rename beyond a brief filter hold', {skip: process.platform !== 'win32'}, async t => {
  const journal = await fixture(t); await journal.transaction(data => { data.marker = 'before'; });
  const original = fsPromises.rename; let attempts = 0; const seen = [];
  const mock = t.mock.method(fsPromises, 'rename', async (from, to) => {
    attempts++; seen.push({from, to});
    if (attempts <= 9) throw Object.assign(new Error('simulated transient sharing violation'), {code: 'EPERM'});
    return original(from, to);
  });
  syncBuiltinESMExports();
  try { await journal.transaction(data => { data.marker = 'after'; }); }
  finally { mock.mock.restore(); syncBuiltinESMExports(); }
  assert.equal(attempts, 10);
  assert(seen.every(item => item.from === seen[0].from && item.to === journal.file));
  assert.equal((await journal.read()).marker, 'after');
});

test('Windows publication has a finite retry budget and preserves the previous journal', {skip: process.platform !== 'win32'}, async t => {
  const journal = await fixture(t); await journal.transaction(data => { data.marker = 'before'; });
  let attempts = 0;
  const mock = t.mock.method(fsPromises, 'rename', async () => { attempts++; throw Object.assign(new Error('persistent sharing violation'), {code: 'EPERM'}); });
  syncBuiltinESMExports();
  try { await assert.rejects(journal.transaction(data => { data.marker = 'not-published'; }), error => error.code === 'E_JOURNAL_IO' && error.effectState === 'none' && error.details.systemCode === 'EPERM'); }
  finally { mock.mock.restore(); syncBuiltinESMExports(); }
  assert.equal(attempts, 13);
  assert.equal((await journal.read()).marker, 'before');
});
