import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { assertPlainPath } from './config-store.mjs';
import { fail, oldSpace, runtimeId } from './protocol.mjs';

export async function hashFile(filename) {
  const hash = createHash('sha256');
  // Electron virtualizes .asar paths. Hash the physical archive through its
  // original-fs implementation, while retaining normal fs for archive members.
  const physicalArchive = path.extname(filename).toLowerCase() === '.asar';
  const stream = physicalArchive && process.versions.electron
    ? createRequire(import.meta.url)('original-fs').createReadStream(filename)
    : createReadStream(filename);
  for await (const chunk of stream) hash.update(chunk);
  return hash.digest('hex');
}
export async function regularFile(filename) {
  await assertPlainPath(filename);
  if (!(await fs.lstat(filename)).isFile()) fail('E_PATH', 'Packaged runtime file is not regular');
  return filename;
}
export function hostEnvironment(environment, selected) {
  runtimeId(selected);
  const result = { ...environment };
  for (const [name, value] of Object.entries(result)) if (name.toUpperCase() === 'NODE_OPTIONS' && value !== undefined && String(value).trim() !== '') {
    fail('E_ENV_CONFLICT', 'Inherited NODE_OPTIONS is nonempty. Review it outside this adapter before changing launch configuration; certificate and other options are not silently removed.');
  }
  // Per-child only: leave process.env and the account/global NODE_OPTIONS alone.
  for (const name of Object.keys(result)) if (['NODE_OPTIONS', 'ELECTRON_RUN_AS_NODE', 'NODE_PATH', 'DSH_OOM_BRIDGE_PROTOCOL'].includes(name.toUpperCase())) delete result[name];
  if (selected === 'packaged-electron') result.ELECTRON_RUN_AS_NODE = '1';
  return result;
}
export async function packagedCatalog({ resourcesPath, electronExecutable, additionalResourcePaths = [] }) {
  if (!path.isAbsolute(resourcesPath) || !path.isAbsolute(electronExecutable)) fail('E_PATH', 'Parent-owned absolute package paths are required');
  const runtimeDir = path.join(resourcesPath, 'runtime', 'dsh');
  await assertPlainPath(runtimeDir);
  if (!(await fs.lstat(runtimeDir)).isDirectory() || runtimeDir.toLowerCase().includes('.asar' + path.sep)) fail('E_PATH', 'A regular physical runtime/dsh directory is required');
  const node = await regularFile(path.join(resourcesPath, 'runtime', 'node', 'node.exe'));
  const electron = await regularFile(electronExecutable);
  const entry = await regularFile(path.join(runtimeDir, 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'index.js'));
  const resources = [entry, path.join(runtimeDir, 'package.json'),
    path.join(resourcesPath, 'runtime', 'primary-runtime', 'dependencies', 'pnpm', 'bin', 'pnpm.mjs'),
    path.join(resourcesPath, 'runtime', 'host-bin', 'node'), path.join(resourcesPath, 'runtime', 'host-bin', 'node.cmd'), ...additionalResourcePaths];
  const resourceDigests = {};
  for (const filename of resources) { await regularFile(filename); resourceDigests[filename] = await hashFile(filename); }
  return Object.freeze({ runtimeDir, entry, resourceDigests: Object.freeze(resourceDigests), runtimes: Object.freeze([
    Object.freeze({ runtimeId: 'packaged-node', executable: node, runtimeDigest: await hashFile(node), engine: 'node' }),
    Object.freeze({ runtimeId: 'packaged-electron', executable: electron, runtimeDigest: await hashFile(electron), engine: 'electron-node' }),
  ]) });
}
export function selectLaunch({ config, catalog, environment, runtimeDir, entry, projectDir, primaryRuntime, packageManager, inspectPort }) {
  const selected = catalog.runtimes.find(item => item.runtimeId === runtimeId(config.runtimeId));
  if (!selected || runtimeDir !== catalog.runtimeDir || entry !== catalog.entry) fail('E_RUNTIME', 'Launch resources differ from the packaged catalogue');
  const heap = oldSpace(config.oldSpace, { preserve: false });
  if (inspectPort !== undefined) fail('E_RUNTIME', 'This packaged Windows bridge does not enable an inspector');
  const args = ['--expose-internals', ...heap.mode === 'explicit' ? ['--max-old-space-size=' + heap.limitMiB] : [], entry, runtimeDir, projectDir, primaryRuntime ?? ''];
  if (packageManager) args.push(packageManager.pnpm, packageManager.nodeBin);
  return { executable: selected.executable, args, environment: { ...hostEnvironment(environment, selected.runtimeId), DSH_OOM_BRIDGE_PROTOCOL: '1' },
    runtimeId: selected.runtimeId, runtimeDigest: selected.runtimeDigest, oldSpace: heap };
}
export async function probePackagedVersion(runtime, environment = process.env) {
  // Fixed executable from the private catalogue, fixed version flag, no shell.
  const { stdout } = await promisify(execFile)(runtime.executable, ['--version'], {
    env: hostEnvironment(environment, runtime.runtimeId), windowsHide: true, timeout: 10000, maxBuffer: 256,
  });
  const value = stdout.trim();
  if (!/^v[0-9]+\.[0-9]+\.[0-9]+(?:[-+][a-zA-Z0-9.-]+)?$/.test(value)) fail('E_RUNTIME_VERSION', 'Packaged runtime returned an invalid Node version');
  return value.slice(1);
}
