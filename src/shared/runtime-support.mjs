import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { SUPPORTED_BUILDS } from '../../integration/desktop/supported-build.mjs';

export const CURRENT_NODE_RANGE = '^24.22.3 || >=26.13.1';
export const LEGACY_DSH_VERSION = '0.2.2-rc.5';

export function supportsRuntimeNodeVersion(value) {
  if (typeof value !== 'string') return false;
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\+[0-9A-Za-z.-]+)?$/.exec(value);
  if (!match) return false;
  const [major, minor, patch] = match.slice(1).map(Number);
  if (![major, minor, patch].every(Number.isSafeInteger)) return false;
  return major === 24 ? minor > 22 || minor === 22 && patch >= 3 : major > 26 || major === 26 && (minor > 13 || minor === 13 && patch >= 1);
}

// Read identity from the selected installation; env version claims are not proof.
export function readInstalledDshVersion(installationDirectory) {
  try {
    const manifest = JSON.parse(readFileSync(path.join(installationDirectory, 'package.json'), 'utf8'));
    return manifest.name === '@deepseek-ai/dsh' && typeof manifest.version === 'string' ? manifest.version : null;
  } catch { return null; }
}

export function legacyDesktopSupported({ legacyOptIn = false, runtimeIdentity, processObject = process } = {}) {
  if (legacyOptIn !== true || !runtimeIdentity || runtimeIdentity.dshVersion !== LEGACY_DSH_VERSION || runtimeIdentity.desktopVersion !== LEGACY_DSH_VERSION) return false;
  if (!SUPPORTED_BUILDS.some(build => build.archiveSha256 === runtimeIdentity.archiveSha256)) return false;
  const directory = processObject.env?.DSH_INSTALL_DIR;
  if (processObject === process && !directory) return false;
  return directory === undefined || readInstalledDshVersion(directory) === LEGACY_DSH_VERSION;
}

export function readManagedRuntimeIdentity(runtimeRoot) {
  try {
    const manifests = ['dsh', 'dsh-desktop-host'].map(name => {
      const bytes = readFileSync(path.join(runtimeRoot, 'node_modules', '@deepseek-ai', name, 'package.json'));
      const manifest = JSON.parse(bytes.toString());
      if (manifest.name !== '@deepseek-ai/' + name || typeof manifest.version !== 'string') throw new Error('Unknown runtime identity');
      return { bytes, version: manifest.version };
    });
    return Object.freeze({ dshVersion: manifests[0].version, desktopVersion: manifests[1].version, manifestDigest: 'sha256:' + createHash('sha256').update(manifests[0].bytes).update('\0').update(manifests[1].bytes).digest('hex') });
  } catch { return null; }
}
