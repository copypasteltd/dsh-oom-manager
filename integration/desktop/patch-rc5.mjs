import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readArchive, readMember, writePatchedArchive } from './asar.mjs';
import { hashFile } from './launch.mjs';
import { assertPlainPath } from './config-store.mjs';
import { fail, sha256 } from './protocol.mjs';
import { SHELL_MODULES, SUPPORTED_BUILD, STOCK_BUILD, findBuild } from './supported-build.mjs';

export function replaceOnce(source, oldText, newText) {
  const at = source.indexOf(oldText);
  if (at < 0 || source.indexOf(oldText, at + oldText.length) >= 0) fail('E_PATCH_ANCHOR', 'Supported shell anchor is missing or ambiguous');
  return source.slice(0, at) + newText + source.slice(at + oldText.length);
}
export function normalizeStockMain(source) {
  if (sha256(source) !== STOCK_BUILD.mainSha256) fail('E_UNSUPPORTED_BUILD', 'Stock main differs from the exact official rc.5 baseline');
  let text = replaceOnce(source, 'function desktopNodeEnvironment(executable, bin, environment) {',
    'function ordinaryNodeHostEnvironment(environment) {\n\tconst result = { ...environment };\n\tfor (const key of Object.keys(result)) if (["ELECTRON_RUN_AS_NODE", "NODE_OPTIONS"].includes(key.toUpperCase())) delete result[key];\n\treturn result;\n}\nfunction desktopNodeEnvironment(executable, bin, environment) {');
  text = replaceOnce(text, '\t\t\t"--expose-internals",\n\t\t\t...this.inspectPort', '\t\t\t"--expose-internals",\n\t\t\t...this.node === process.execPath ? [] : ["--max-old-space-size=16384"],\n\t\t\t...this.inspectPort');
  text = replaceOnce(text, '\t\t\tenv: desktopNodeEnvironment(this.node, void 0, this.environment),', '\t\t\tenv: this.node === process.execPath ? desktopNodeEnvironment(this.node, void 0, this.environment) : ordinaryNodeHostEnvironment(this.environment),');
  text = replaceOnce(text, '\t\tnode: process.execPath,', '\t\tnode: development ? process.execPath : join(process.resourcesPath, "runtime", "node", process.platform === "win32" ? "node.exe" : "node"),');
  text = replaceOnce(text, ': join(process.resourcesPath, "runtime", "bin"),', ': join(process.resourcesPath, "runtime", "host-bin"),');
  text = replaceOnce(text, ': join(app.getAppPath(), "dsh"))', ': join(process.resourcesPath, "runtime", "dsh"))');
  if (sha256(text) !== SUPPORTED_BUILD.mainSha256) fail('E_PATCH_VERIFY', 'Stock normalization does not match the reviewed ordinary Node baseline');
  return text;
}
export function patchMain(source, build = SUPPORTED_BUILD) {
  let text = build.archiveSha256 === STOCK_BUILD.archiveSha256 ? normalizeStockMain(source) : source;
  text = replaceOnce(text, 'function runtimeResources() {', 'let oomDesktopBridge;\nfunction runtimeResources() {');
  text = replaceOnce(text, '\tconst backend = new DesktopBackendController((onFailure) => {',
    '\tif (app.isPackaged && process.platform === "win32") {\n'
    + '\t\tconst { createRc5ShellBridge } = await import(url.pathToFileURL(join(process.resourcesPath, "oom-manager-bridge", "shell-bridge.mjs")).href);\n'
    + '\t\toomDesktopBridge = await createRc5ShellBridge({ app, dialog, currentWindow: currentMainWindow, resourcesPath: process.resourcesPath, electronExecutable: process.execPath, isAvailable: () => !quitting && !shuttingDown && !shellInstallerOwnsQuit && !sessionEnding && !isMandatory() && updateState.phase !== "installing" });\n'
    + '\t}\n\tconst backend = new DesktopBackendController((onFailure) => {');
  const oldSpawn = '\t\tconst child = spawn(this.node, [\n\t\t\t"--expose-internals",\n\t\t\t...this.node === process.execPath ? [] : ["--max-old-space-size=16384"],\n\t\t\t...this.inspectPort === void 0 ? [] : [';
  // Keep all original Host args and stdio for an unpackaged development launch.
  text = replaceOnce(text, oldSpawn,
    '\t\tconst oomLaunch = oomDesktopBridge ? await oomDesktopBridge.prepareLaunch({ runtimeDir: this.runtimeDir, entry, projectDir: this.projectDir, primaryRuntime: this.primaryRuntime, packageManager: this.packageManager, environment: this.environment, inspectPort: this.inspectPort }) : void 0;\n'
    + '\t\tconst child = spawn(oomLaunch?.executable ?? this.node, oomLaunch?.args ?? [\n\t\t\t"--expose-internals",\n\t\t\t...this.node === process.execPath ? [] : ["--max-old-space-size=16384"],\n\t\t\t...this.inspectPort === void 0 ? [] : [');
  text = replaceOnce(text, '\t\t\tenv: this.node === process.execPath ? desktopNodeEnvironment(this.node, void 0, this.environment) : ordinaryNodeHostEnvironment(this.environment),',
    '\t\t\tenv: oomLaunch?.environment ?? (this.node === process.execPath ? desktopNodeEnvironment(this.node, void 0, this.environment) : ordinaryNodeHostEnvironment(this.environment)),');
  text = replaceOnce(text, '\t\tthis.child = child;\n\t\tchild.stderr?.setEncoding("utf8");',
    '\t\tthis.child = child;\n\t\toomDesktopBridge?.attachChild(child, () => this.stopping && this.shutdownCompleted && this.oomGracefulExit === true && !this.failureReported);\n\t\tchild.stderr?.setEncoding("utf8");');
  text = replaceOnce(text, '\t\tchild.on("message", (message) => {\n\t\t\tif (typeof message',
    '\t\tchild.on("message", (message) => {\n\t\t\tif (oomDesktopBridge?.handleChildMessage(child, message)) return;\n\t\t\tif (typeof message');
  text = replaceOnce(text, '\t\tconst graceful = await exitsWithin(exited, 1e4);',
    '\t\tconst graceful = await exitsWithin(exited, 1e4);\n\t\tthis.oomGracefulExit = graceful;');
  // Only the ordinary, confirmed finishQuit cleanup branch can attest teardown.
  text = replaceOnce(text, '\t\t}))).then(() => {\n\t\t\tapp.quit();\n\t\t});\n\t};\n\tapp.on("before-quit", (event) => {',
    '\t\t}))).then(async () => {\n\t\t\tif (!sessionEnding && !skipQuitConfirmation && !shellInstallerOwnsQuit) await oomDesktopBridge?.normalQuitComplete();\n\t\t\tapp.quit();\n\t\t});\n\t};\n\tapp.on("before-quit", (event) => {');
  return text;
}
export async function inspectSupportedArchive(archivePath) {
  const build = findBuild(await hashFile(archivePath));
  if (!build) fail('E_UNSUPPORTED_BUILD', 'Archive digest is not a supported exact rc.5 baseline');
  const archive = await readArchive(archivePath);
  const main = await readMember(archive, 'lib/main.js'), packageBytes = await readMember(archive, 'package.json');
  if (sha256(main) !== build.mainSha256 || sha256(packageBytes) !== build.packageSha256) fail('E_UNSUPPORTED_BUILD', 'Shell members differ from the pinned baseline');
  const pkg = JSON.parse(packageBytes.toString('utf8'));
  if (pkg.version !== build.desktopVersion || pkg.dshBuildCommit !== build.buildCommit) fail('E_UNSUPPORTED_BUILD', 'Desktop version/build differs from the supported baseline');
  return { archive, main, packageBytes, build };
}
export async function createPatchBundle({ archivePath, outputDirectory, preparedStock = false }) {
  const input = path.resolve(archivePath), output = path.resolve(outputDirectory);
  await assertPlainPath(input); await assertPlainPath(path.dirname(output));
  const baseline = await inspectSupportedArchive(input);
  if (baseline.build === STOCK_BUILD && !preparedStock) fail('E_STOCK_PREPARATION', 'Stock rc.5 requires prepare-stock-rc5 to include its physical runtime');
  const inputParent = path.dirname(input);
  const installRoot = path.basename(inputParent).toLowerCase() === 'resources' ? path.dirname(inputParent) : inputParent;
  const relative = path.relative(installRoot, output);
  if (!relative || !relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative)) fail('E_OUTPUT_PATH', 'Patch output must be outside the installation tree');
  try { await fs.lstat(output); fail('E_OUTPUT_EXISTS', 'Patch output must be a new directory'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const patched = Buffer.from(patchMain(baseline.main.toString('utf8'), baseline.build));
  await fs.mkdir(output, { recursive: false, mode: 0o700 });
  try {
  await fs.mkdir(path.join(output, 'oom-manager-bridge'), { mode: 0o700 });
  const patchedArchive = path.join(output, 'app.asar');
  await writePatchedArchive(baseline.archive, 'lib/main.js', patched, patchedArchive);
  const result = await readArchive(patchedArchive);
  if (sha256(await readMember(result, 'lib/main.js')) !== sha256(patched)) fail('E_PATCH_VERIFY', 'Generated archive main failed readback');
  const directory = path.dirname(fileURLToPath(import.meta.url)), moduleDigests = {};
  for (const name of SHELL_MODULES) {
    const bytes = await fs.readFile(path.join(directory, name)); moduleDigests[name] = sha256(bytes);
    await fs.writeFile(path.join(output, 'oom-manager-bridge', name), bytes, { flag: 'wx', mode: 0o600 });
  }
  const metadata = { schemaVersion: 1, adapterId: baseline.build.adapterId,
    baseline: { ...baseline.build, archiveBytes: baseline.archive.size, headerBytes: baseline.archive.headerSize,
      mainBytes: baseline.main.length, packageBytes: baseline.packageBytes.length },
    patchedMainSha256: sha256(patched), patchedArchiveSha256: await hashFile(patchedArchive), moduleDigests,
    restartMode: 'native-consent-then-normal-user-quit', transactionalRestart: false };
  await fs.writeFile(path.join(output, 'oom-manager-bridge', 'installed-manifest.json'), JSON.stringify(metadata, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  await fs.writeFile(path.join(output, 'patch-metadata.json'), JSON.stringify(metadata, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  // Full official main is kept only in this caller-selected artifact, never source control.
  await fs.writeFile(path.join(output, 'review-main.js'), patched, { flag: 'wx', mode: 0o600 });
  return { outputDirectory: output, metadata };
  } catch (error) { await fs.rm(output, { recursive: true, force: true }); throw error; }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [archivePath, outputDirectory, ...extra] = process.argv.slice(2);
  if (!archivePath || !outputDirectory || extra.length) { console.error('Usage: node integration/desktop/patch-rc5.mjs <app.asar> <NEW-output-directory>'); process.exitCode = 2; }
  else createPatchBundle({ archivePath, outputDirectory }).then(result => console.log(JSON.stringify(result, null, 2)), error => { console.error(error.code ?? 'E_PATCH', error.message); process.exitCode = 1; });
}
