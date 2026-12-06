import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

/** A stable tag publishes a normal Release; a SemVer suffix remains prerelease. */
export function releasePolicy(version) {
  if (typeof version !== 'string' || version.length > 100 || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.test(version)) throw new Error('A bounded SemVer release version is required');
  const suffix = version.split('-').slice(1).join('-');
  if (suffix && suffix.split('.').some(part => /^\d+$/.test(part) && part.length > 1 && part[0] === '0')) throw new Error('Numeric prerelease identifiers cannot have leading zeroes');
  const prerelease = !!suffix;
  return {version, tag: 'v' + version, channel: prerelease ? 'prerelease' : 'stable', prerelease, notes: 'releases/' + version + '.md'};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length > 1 || args.some(arg => !['--check-tag', '--github-output'].includes(arg))) throw new Error('Use --check-tag or --github-output');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const policy = releasePolicy(pkg.version);
  await fs.access(path.join(root, policy.notes));
  if (process.env.GITHUB_REF_NAME && process.env.GITHUB_REF_NAME !== policy.tag) throw new Error('Tag and package version must agree');
  if (args.includes('--check-tag') && !process.env.GITHUB_REF_NAME) throw new Error('A release tag is required');
  if (args.includes('--github-output')) {
    if (!process.env.GITHUB_OUTPUT) throw new Error('GITHUB_OUTPUT is required');
    await fs.appendFile(process.env.GITHUB_OUTPUT, ['version=' + policy.version, 'tag=' + policy.tag, 'channel=' + policy.channel, 'prerelease=' + policy.prerelease, 'notes=' + policy.notes, ''].join('\n'));
  }
  console.log(JSON.stringify(policy));
}
