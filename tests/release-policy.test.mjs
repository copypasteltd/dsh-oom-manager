import test from 'node:test';
import assert from 'node:assert/strict';
import {releasePolicy} from '../scripts/release-policy.mjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

test('formal versions publish a stable, version-bound Release', () => {
  assert.deepEqual(releasePolicy('0.1.0'), {version: '0.1.0', tag: 'v0.1.0', channel: 'stable', prerelease: false, notes: 'releases/0.1.0.md'});
  for (const version of ['0.0.1', '1.0.0', '10.20.30']) assert.equal(releasePolicy(version).prerelease, false);
});

test('alpha, beta and rc versions remain prereleases with their own notes', () => {
  for (const version of ['0.1.0-alpha.6', '1.0.0-beta.2', '1.0.0-rc.1', '1.0.0-preview-build.0']) {
    const policy = releasePolicy(version);
    assert.equal(policy.prerelease, true);
    assert.equal(policy.channel, 'prerelease');
    assert.equal(policy.notes, 'releases/' + version + '.md');
  }
});

test('release metadata rejects malformed versions and path/command payloads', () => {
  for (const value of [null, 1, '', 'v0.1.0', '0.1', '01.0.0', '0.1.0-', '0.1.0-alpha.01', '0.1.0/../x', '../0.1.0', '0.1.0\nprerelease=false', '0.1.0;echo unsafe', '--latest', '0.1.0+unqualified-build']) assert.throws(() => releasePolicy(value));
});

test('workflow output records the stable channel and rejects a mismatched tag before writing', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'oom-release-policy-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const root = fileURLToPath(new URL('..', import.meta.url));
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const expected = releasePolicy(pkg.version);
  const output = path.join(directory, 'outputs');
  const run = ref => spawnSync(process.execPath, ['scripts/release-policy.mjs', '--github-output'], {cwd: root, encoding: 'utf8', windowsHide: true, timeout: 10000, env: {...process.env, GITHUB_REF_NAME: ref, GITHUB_OUTPUT: output}});
  const refused = run('v99.0.0');
  assert.equal(refused.status, 1);
  await assert.rejects(fs.access(output), {code: 'ENOENT'});
  const accepted = run(expected.tag);
  assert.equal(accepted.status, 0, accepted.stderr);
  const fields = Object.fromEntries((await fs.readFile(output, 'utf8')).trim().split('\n').map(line => line.split('=')));
  assert.deepEqual(fields, {version: pkg.version, tag: expected.tag, channel: expected.channel, prerelease: String(expected.prerelease), notes: expected.notes});
});
