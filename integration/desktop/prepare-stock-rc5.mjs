import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readArchive, readMember } from './asar.mjs';
import { assertPlainPath } from './config-store.mjs';
import { createPatchBundle, inspectSupportedArchive, replaceOnce } from './patch-rc5.mjs';
import { hashFile, probePackagedVersion } from './launch.mjs';
import { canonical, digest, fail, sha256 } from './protocol.mjs';
import { STOCK_BUILD } from './supported-build.mjs';

export const HOST_ENTRY = 'node_modules/@deepseek-ai/dsh-desktop-host/lib/index.js';
export const HOST_BIN = Object.freeze({
  'node.cmd': '@echo off\r\n"%DSH_DESKTOP_NODE_EXECUTABLE%" --expose-internals %*\r\n',
  node: '#!/bin/sh\nexec "$DSH_DESKTOP_NODE_EXECUTABLE" --expose-internals "$@"\n',
});
export function safeRelative(name) {
  if (typeof name !== 'string' || !name || name.includes('\\') || name.includes(':') || name.includes('\0')
    || name.startsWith('/') || name.split('/').some(segment => !segment || segment === '.' || segment === '..')) fail('E_RUNTIME_PATH', 'Invalid packaged runtime member path');
  return name;
}
export function patchStockHost(source) {
  if (sha256(source) !== STOCK_BUILD.hostSha256) fail('E_UNSUPPORTED_BUILD', 'Host differs from the exact official rc.5 baseline');
  return replaceOnce(source, '\t\t\t\tELECTRON_RUN_AS_NODE: "1",', '\t\t\t\t...process.versions.electron === void 0 ? {} : { ELECTRON_RUN_AS_NODE: "1" },');
}
export async function stockRuntimeDescription(archive) {
  const bytes = await readMember(archive, 'dsh/desktop-runtime.json', 8 * 1024 * 1024);
  if (sha256(bytes) !== STOCK_BUILD.descriptorSha256) fail('E_UNSUPPORTED_BUILD', 'Stock runtime descriptor changed');
  const original = JSON.parse(bytes.toString('utf8'));
  if (original.schemaVersion !== 1 || original.platform !== 'win32' || original.arch !== 'x64'
    || original.release?.version !== STOCK_BUILD.desktopVersion || original.release.nodeVersion !== STOCK_BUILD.nodeVersion
    || original.files?.length !== STOCK_BUILD.runtimeFileCount) fail('E_RUNTIME_DESCRIPTOR', 'Stock runtime descriptor is unsupported');
  const seen = new Set();
  for (const row of original.files) {
    safeRelative(row.path);
    if (seen.has(row.path.toLowerCase()) || !Number.isSafeInteger(row.bytes) || row.bytes < 0
      || !/^[a-f0-9]{64}$/.test(row.sha256) || typeof row.executable !== 'boolean') fail('E_RUNTIME_DESCRIPTOR', 'Invalid runtime file manifest');
    seen.add(row.path.toLowerCase());
  }
  const host = await readMember(archive, 'dsh/' + HOST_ENTRY);
  const patchedHost = Buffer.from(patchStockHost(host.toString('utf8')));
  const descriptor = structuredClone(original);
  const hostRow = descriptor.files.find(row => row.path === HOST_ENTRY);
  if (!hostRow || hostRow.sha256 !== STOCK_BUILD.hostSha256) fail('E_RUNTIME_DESCRIPTOR', 'Host is outside the pinned descriptor');
  hostRow.bytes = patchedHost.length; hostRow.sha256 = sha256(patchedHost);
  const descriptorBytes = Buffer.from(JSON.stringify(descriptor, null, 2) + '\n');
  const rows = [...descriptor.files, { path: 'desktop-runtime.json', bytes: descriptorBytes.length, sha256: sha256(descriptorBytes), executable: false }];
  return { original, originalBytes: bytes, descriptor, descriptorBytes, patchedHost, rows, manifestDigest: digest(rows) };
}
export async function verifyPrimaryRuntime(resourcesDirectory, { probe = false } = {}) {
  const primary = path.join(path.resolve(resourcesDirectory), 'runtime', 'primary-runtime');
  const expectedFiles = {
    'runtime.json': STOCK_BUILD.primaryManifestSha256,
    'dependencies/node/bin/node.exe': STOCK_BUILD.nodeSha256,
    'dependencies/pnpm/bin/pnpm.mjs': STOCK_BUILD.pnpmEntrySha256,
    'dependencies/pnpm/package.json': STOCK_BUILD.pnpmPackageSha256,
  };
  for (const [relative, expected] of Object.entries(expectedFiles)) {
    const filename = path.join(primary, relative); await assertPlainPath(filename);
    if (!(await fs.lstat(filename)).isFile() || await hashFile(filename) !== expected) fail('E_PRIMARY_RUNTIME', 'Bundled primary runtime differs from the pinned official rc.5 payload');
  }
  const manifest = JSON.parse(await fs.readFile(path.join(primary, 'runtime.json'), 'utf8'));
  if (manifest.desktopVersion !== STOCK_BUILD.desktopVersion || manifest.node !== STOCK_BUILD.nodeVersion
    || manifest.pnpm !== STOCK_BUILD.pnpmVersion || manifest.platform !== 'win32' || manifest.arch !== 'x64') fail('E_PRIMARY_RUNTIME', 'Bundled primary runtime version is incompatible');
  const nodePath = path.join(primary, 'dependencies', 'node', 'bin', 'node.exe');
  if (probe && await probePackagedVersion({ runtimeId: 'packaged-node', executable: nodePath }) !== STOCK_BUILD.nodeVersion) fail('E_PRIMARY_RUNTIME', 'Bundled Node reported an unexpected version');
  return { primary, nodePath, manifestSha256: STOCK_BUILD.primaryManifestSha256, nodeSha256: STOCK_BUILD.nodeSha256 };
}
function archiveDshEntries(archive) {
  const rows = new Map();
  function visit(node, prefix = '') {
    for (const [name, entry] of Object.entries(node.files ?? {})) {
      const logical = safeRelative(prefix ? prefix + '/' + name : name);
      if (entry.files) visit(entry, logical);
      else {
        if (entry.link || !Number.isSafeInteger(entry.size) || entry.size < 0) fail('E_RUNTIME_ARCHIVE', 'Linked or invalid stock runtime member');
        rows.set(logical, entry);
      }
    }
  }
  const root = archive.header.files?.dsh;
  if (!root?.files) fail('E_RUNTIME_ARCHIVE', 'Stock archive has no dsh runtime');
  visit(root); return rows;
}
async function pooled(rows, operation) {
  let next = 0; const failures = [];
  await Promise.all(Array.from({ length: Math.min(8, rows.length) }, async () => {
    for (;;) { const at = next++; if (at >= rows.length || failures.length) return; try { await operation(rows[at]); } catch (error) { failures.push(error); } }
  }));
  if (failures.length) throw failures[0];
}
export async function verifyRuntimeTree(directory, rows) {
  await assertPlainPath(directory);
  const expected = new Map(rows.map(row => [safeRelative(row.path), row]));
  let count = 0;
  async function inventory(current, prefix = '') {
    for (const item of await fs.readdir(current, { withFileTypes: true })) {
      const relative = safeRelative(prefix ? prefix + '/' + item.name : item.name);
      if (item.isSymbolicLink()) fail('E_RUNTIME_PATH', 'Runtime must not contain links or junctions');
      if (item.isDirectory()) await inventory(path.join(current, item.name), relative);
      else if (item.isFile() && expected.has(relative)) count++;
      else fail('E_RUNTIME_EXTRA', 'Physical runtime contains an unexpected file');
    }
  }
  await inventory(directory);
  if (count !== expected.size) fail('E_RUNTIME_MISSING', 'Physical runtime file inventory is incomplete');
  await pooled(rows, async row => {
    const filename = path.join(directory, row.path), stat = await fs.lstat(filename);
    if (!stat.isFile() || stat.size !== row.bytes || await hashFile(filename) !== row.sha256) fail('E_RUNTIME_INTEGRITY', 'Physical runtime file differs from the approved manifest');
  });
  return { files: count, manifestDigest: digest(rows) };
}
export async function copyRuntimeTree(source, destination, rows) {
  await fs.mkdir(destination, { recursive: false, mode: 0o700 });
  await pooled(rows, async row => {
    const from = path.join(source, safeRelative(row.path)), to = path.join(destination, row.path);
    await assertPlainPath(from); await fs.mkdir(path.dirname(to), { recursive: true, mode: 0o700 });
    await fs.copyFile(from, to, fs.constants.COPYFILE_EXCL);
  });
  return verifyRuntimeTree(destination, rows);
}
export async function extractStockRuntime({ archive, resourcesDirectory, outputDirectory, description }) {
  const entries = archiveDshEntries(archive), originalRows = description.original.files;
  if (entries.size !== originalRows.length + 1 || !entries.has('desktop-runtime.json')) fail('E_RUNTIME_ARCHIVE', 'Archive runtime inventory differs from its manifest');
  for (const row of originalRows) if (!entries.has(row.path) || entries.get(row.path).size !== row.bytes) fail('E_RUNTIME_ARCHIVE', 'Archive file is absent from its manifest');
  await fs.mkdir(outputDirectory, { recursive: false, mode: 0o700 });
  await pooled(originalRows, async row => {
    const entry = entries.get(row.path), target = path.join(outputDirectory, row.path);
    await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    if (row.path === HOST_ENTRY) { await fs.writeFile(target, description.patchedHost, { flag: 'wx' }); return; }
    if (entry.unpacked) {
      const source = path.join(resourcesDirectory, 'app.asar.unpacked', 'dsh', row.path);
      await assertPlainPath(source);
      if (!(await fs.lstat(source)).isFile() || await hashFile(source) !== row.sha256) fail('E_UNPACKED_INTEGRITY', 'Required unpacked stock member is missing or changed');
      await fs.copyFile(source, target, fs.constants.COPYFILE_EXCL);
    } else {
      const offset = Number(entry.offset);
      if (!Number.isSafeInteger(offset) || offset < 0 || archive.dataStart + offset + row.bytes > archive.size) fail('E_RUNTIME_ARCHIVE', 'Packed stock member is out of range');
      const handle = await fs.open(target, 'wx', row.executable ? 0o700 : 0o600);
      try { if (row.bytes) for await (const chunk of createReadStream(archive.filename, { start: archive.dataStart + offset, end: archive.dataStart + offset + row.bytes - 1 })) await handle.writeFile(chunk); }
      finally { await handle.close(); }
    }
  });
  await fs.writeFile(path.join(outputDirectory, 'desktop-runtime.json'), description.descriptorBytes, { flag: 'wx' });
  return verifyRuntimeTree(outputDirectory, description.rows);
}
export async function verifyStockBundleRuntime({ bundleDirectory, resourcesDirectory, baseline }) {
  if (baseline.build !== STOCK_BUILD) fail('E_UNSUPPORTED_BUILD', 'A stock baseline is required');
  const description = await stockRuntimeDescription(baseline.archive);
  await verifyPrimaryRuntime(resourcesDirectory);
  const runtimeRoot = path.join(bundleDirectory, 'runtime');
  await verifyRuntimeTree(path.join(runtimeRoot, 'dsh'), description.rows);
  const nodePath = path.join(runtimeRoot, 'node', 'node.exe'); await assertPlainPath(nodePath);
  if (await hashFile(nodePath) !== STOCK_BUILD.nodeSha256) fail('E_NODE_INTEGRITY', 'Prepared Node differs from bundled primary Node');
  for (const [name, bytes] of Object.entries(HOST_BIN)) {
    const filename = path.join(runtimeRoot, 'host-bin', name); await assertPlainPath(filename);
    if (await hashFile(filename) !== sha256(bytes)) fail('E_SHIM_INTEGRITY', 'Prepared Host launcher changed');
  }
  return description;
}
export async function prepareStockRc5({ archivePath, resourcesDirectory, outputDirectory }) {
  const input = path.resolve(archivePath), resources = path.resolve(resourcesDirectory), output = path.resolve(outputDirectory);
  const baseline = await inspectSupportedArchive(input);
  if (baseline.build !== STOCK_BUILD) fail('E_UNSUPPORTED_BUILD', 'prepare-stock-rc5 requires the exact official stock archive');
  await assertPlainPath(resources); await assertPlainPath(path.dirname(output));
  const relative = path.relative(path.dirname(resources), output);
  if (!relative || !relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative)) fail('E_OUTPUT_PATH', 'Stock preparation must be outside the installation tree');
  const primary = await verifyPrimaryRuntime(resources, { probe: true });
  const description = await stockRuntimeDescription(baseline.archive);
  let created = false;
  try {
    const result = await createPatchBundle({ archivePath: input, outputDirectory: output, preparedStock: true }); created = true;
    const runtime = path.join(output, 'runtime'); await fs.mkdir(runtime, { mode: 0o700 });
    const extracted = await extractStockRuntime({ archive: baseline.archive, resourcesDirectory: resources, outputDirectory: path.join(runtime, 'dsh'), description });
    await fs.mkdir(path.join(runtime, 'node'), { mode: 0o700 });
    await fs.copyFile(primary.nodePath, path.join(runtime, 'node', 'node.exe'), fs.constants.COPYFILE_EXCL);
    await fs.mkdir(path.join(runtime, 'host-bin'), { mode: 0o700 });
    for (const [name, bytes] of Object.entries(HOST_BIN)) await fs.writeFile(path.join(runtime, 'host-bin', name), bytes, { flag: 'wx', mode: 0o700 });
    await verifyStockBundleRuntime({ bundleDirectory: output, resourcesDirectory: resources, baseline });
    result.metadata.stockRuntime = { originalDescriptorSha256: STOCK_BUILD.descriptorSha256,
      originalFiles: STOCK_BUILD.runtimeFileCount, preparedFiles: extracted.files, preparedManifestDigest: extracted.manifestDigest,
      patchedHostSha256: sha256(description.patchedHost), preparedDescriptorSha256: sha256(description.descriptorBytes),
      primaryManifestSha256: primary.manifestSha256, nodeSha256: primary.nodeSha256 };
    for (const relative of ['oom-manager-bridge/installed-manifest.json', 'patch-metadata.json']) await fs.writeFile(path.join(output, relative), JSON.stringify(result.metadata, null, 2) + '\n');
    return { outputDirectory: output, metadata: result.metadata, runtimeFiles: extracted.files };
  } catch (error) { if (created) await fs.rm(output, { recursive: true, force: true }); throw error; }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [archivePath, resourcesDirectory, outputDirectory, ...extra] = process.argv.slice(2);
  if (!archivePath || !resourcesDirectory || !outputDirectory || extra.length) { console.error('Usage: node integration/desktop/prepare-stock-rc5.mjs <stock-app.asar> <resources-directory> <NEW-output-directory>'); process.exitCode = 2; }
  else prepareStockRc5({ archivePath, resourcesDirectory, outputDirectory }).then(result => console.log(JSON.stringify(result, null, 2)), error => { console.error(error.code ?? 'E_PREPARE', error.message); process.exitCode = 1; });
}
