import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { pluginRoot } from '../../scripts/integration-host.mjs';
import { supportsRuntimeNodeVersion } from '../../src/shared/runtime-support.mjs';

function packageManagerCli(name, runtime, node) {
  const override = process.env[name === 'npm' ? 'DSH_NPM_CLI' : 'DSH_PNPM_CLI'];
  const basename = name === 'npm' ? 'npm-cli.js' : 'pnpm.cjs';
  const candidates = [override,
    path.join(path.dirname(node.nodeExecutable), 'node_modules', name, 'bin', basename),
    path.join(runtime.runtimeRoot, '..', 'primary-runtime', 'dependencies', name, 'bin', basename),
    ...(process.env.PATH ?? process.env.Path ?? '').split(path.delimiter).flatMap(directory => [path.join(directory, 'node_modules', name, 'bin', basename), path.join(directory, '..', 'lib', 'node_modules', name, 'bin', basename)]),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    const resolved = fs.realpathSync(candidate);
    const manifest = JSON.parse(fs.readFileSync(path.join(path.dirname(resolved), '..', 'package.json'), 'utf8'));
    assert.equal(manifest.name, name, 'package manager identity');
    return { cli: resolved, version: manifest.version };
  }
  throw new Error(name + ' CLI absent; set ' + (name === 'npm' ? 'DSH_NPM_CLI' : 'DSH_PNPM_CLI'));
}

test('actual npm tarball installs into an isolated profile with offline pnpm', { timeout: 90000 }, async t => {
  assert(supportsRuntimeNodeVersion(process.versions.node), 'Use the DSH 0.3-supported Node range');
  const node = {nodeExecutable:process.execPath,nodeVersion:process.versions.node};
  const runtime = {runtimeRoot:path.dirname(process.execPath)};
  const npm = packageManagerCli('npm', runtime, node);
  const pnpm = packageManagerCli('pnpm', runtime, node);
  const tarballParent = path.join(pluginRoot, '.local', 'tarball');
  fs.mkdirSync(tarballParent, { recursive: true });
  const scratch = fs.mkdtempSync(path.join(tarballParent, 'packed-install-'));
  const profile = path.join(scratch, 'profile');
  const home = path.join(scratch, 'home');
  const cache = path.join(scratch, 'cache');
  const store = path.join(scratch, 'store');
  const temp = path.join(scratch, 'temp');
  const guard = path.join(scratch, 'deny-network.cjs');
  const networkEvidence = path.join(scratch, 'denied-network.jsonl');
  for (const directory of [profile, home, cache, store, temp]) fs.mkdirSync(directory, { recursive: true });
  const config = path.join(scratch, 'empty-user.npmrc');
  const globalConfig = path.join(scratch, 'empty-global.npmrc');
  fs.writeFileSync(config, ''); fs.writeFileSync(globalConfig, '');
  fs.writeFileSync(guard, "const net=require('node:net'),dns=require('node:dns'),fs=require('node:fs');const deny=()=>{fs.appendFileSync(process.env.DSH_PACKAGE_NETWORK_EVIDENCE,JSON.stringify({denied:true})+'\\n');throw Error('package integration denied network')};net.Socket.prototype.connect=deny;dns.lookup=deny;dns.promises.lookup=deny;require('node:module').syncBuiltinESMExports();");
  const env = { ...Object.fromEntries(['SystemRoot', 'windir', 'WINDIR', 'COMSPEC'].filter(key => process.env[key]).map(key => [key, process.env[key]])), PATH: path.dirname(node.nodeExecutable), HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'appdata'), LOCALAPPDATA: path.join(home, 'localappdata'), DSH_HOME: home, TEMP: temp, TMP: temp, CI: '1', NO_UPDATE_NOTIFIER: '1', npm_config_cache: cache, npm_config_userconfig: config, npm_config_globalconfig: globalConfig, npm_config_audit: 'false', npm_config_fund: 'false', npm_config_update_notifier: 'false', COREPACK_ENABLE_NETWORK: '0', DSH_PACKAGE_NETWORK_EVIDENCE: networkEvidence };
  const run = (cli, args, cwd) => {
    const result = spawnSync(node.nodeExecutable, ['--require', guard, cli, ...args], { cwd, env, encoding: 'utf8', windowsHide: true, timeout: 35000, maxBuffer: 2 * 1024 * 1024 });
    const text = (result.stdout ?? '') + (result.stderr ?? '');
    const safeText = text.replaceAll(scratch, '<scratch>').replaceAll(pluginRoot, '<project>').replace(/(?:[A-Z]:)?[\\/]Users[\\/][^\\/\s"']+/gi, '<user>');
    assert(!result.error, 'package command error: ' + result.error?.message);
    assert.equal(result.status, 0, 'package command failed: ' + safeText.slice(-8000));
    return result.stdout;
  };
  const evidence = { schemaVersion: 1, package: null, node: node.nodeVersion, npm: npm.version, pnpm: pnpm.version, pack: null, install: null, verified: {}, noRegistryClaim: true, limits: ['Local tarball package-manager installation and exported artifact verification only', 'No npm publish or registry resolution, no production profile, no DSH plugin-manager add lifecycle', 'Host module is imported from installed tarball; real Host RPC boot is covered by the separate Host test'] };
  try {
    const source = JSON.parse(fs.readFileSync(path.join(pluginRoot, 'package.json'), 'utf8'));
    evidence.package = { name: source.name, version: source.version };
    const result = JSON.parse(run(npm.cli, ['pack', '--ignore-scripts', '--offline', '--json', '--pack-destination', scratch], pluginRoot));
    assert.equal(result.length, 1);
    const packed = result[0];
    assert.equal(packed.name, source.name); assert.equal(packed.version, source.version);
    assert.equal(path.basename(packed.filename), packed.filename);
    const tarball = path.join(scratch, packed.filename);
    assert(fs.statSync(tarball).isFile());
    evidence.pack = { command: 'npm pack --ignore-scripts --offline --json --pack-destination <scratch>', filename: packed.filename, bytes: fs.statSync(tarball).size, sha256: createHash('sha256').update(fs.readFileSync(tarball)).digest('hex'), files: packed.files.length };
    fs.writeFileSync(path.join(profile, 'package.json'), JSON.stringify({ name: 'isolated-packed-plugin-profile', private: true, type: 'module', dsh: { profile: { bundles: [] } } }, null, 2));
    run(pnpm.cli, ['--dir', profile, 'add', 'file:' + tarball.replaceAll('\\', '/'), '--offline', '--ignore-scripts', '--ignore-workspace', '--prod', '--store-dir', store, '--reporter', 'ndjson', '--config.manage-package-manager-versions=false', '--config.package-manager-strict=false'], profile);
    const profileRequire = createRequire(path.join(profile, 'package.json'));
    const manifestPath = profileRequire.resolve(source.name + '/package.json');
    const installedRoot = fs.realpathSync(path.dirname(manifestPath));
    assert(installedRoot.startsWith(profile + path.sep), 'installed bytes must belong to isolated profile node_modules');
    assert.notEqual(installedRoot, fs.realpathSync(pluginRoot), 'must not load workspace symlink');
    const installed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.equal(installed.name, source.name); assert.equal(installed.version, source.version);
    const hostPath = profileRequire.resolve(source.name);
    const clientPath = profileRequire.resolve(source.name + '/client');
    const patchPath = profileRequire.resolve(source.name + '/cordis.patch.yml');
    for (const file of [hostPath, clientPath, patchPath]) assert(fs.realpathSync(file).startsWith(installedRoot + path.sep));
    const host = await import(pathToFileURL(hostPath).href);
    assert.equal(host.name, source.name); assert.equal(host.CHANNEL, '/dsh-oom-manager'); assert.equal(typeof host.apply, 'function');
    assert.deepEqual(host.inject, ['connection', 'webServer']);
    const client = fs.readFileSync(clientPath, 'utf8');
    assert.match(client, /window[.]__ModuleLoader__[.]load/); assert(client.includes('dsh-oom-manager')); assert(client.includes('settings.section')); assert(!client.includes('settings.plugins.tab'));
    assert.equal(installed.dsh.bundle.patch, './cordis.patch.yml');
    assert.equal(fs.readFileSync(patchPath, 'utf8'), fs.readFileSync(path.join(pluginRoot, 'cordis.patch.yml'), 'utf8'));
    assert.match(fs.readFileSync(patchPath, 'utf8'), /name: dsh-oom-manager/);
    assert.equal(fs.readFileSync(hostPath, 'utf8'), fs.readFileSync(path.join(pluginRoot, source.exports['.']), 'utf8'));
    assert.equal(client, fs.readFileSync(path.join(pluginRoot, source.exports['./client']), 'utf8'));
    for (const item of packed.files) assert(!/(^|[\\/])(?:node_modules|[.]local|[.]env)(?:[\\/]|$)/.test(item.path), 'private scratch must not enter tarball');
    assert.equal(fs.existsSync(networkEvidence), false, 'offline commands must not attempt network');
    evidence.install = { command: 'pnpm --dir <isolated-profile> add file:<actual-tarball> --offline --ignore-scripts --ignore-workspace --prod --store-dir <isolated-store>', installedFromTarball: true, workspaceSymlink: false, lifecycleScripts: false, observedNetworkAttempts: 0 };
    evidence.verified = { name: true, version: true, hostImport: true, hostExportBytes: true, clientExportBytes: true, moduleLoaderRegistration: true, settingsSlot: true, bundleManifest: true, bundlePatchBytes: true, profileBundlesEmpty: true };
    evidence.outcome = 'passed';
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
    evidence.cleanedScratch = !fs.existsSync(scratch);
    t.diagnostic('DSH_PACKAGED_INSTALL_EVIDENCE ' + JSON.stringify(evidence));
  }
});
