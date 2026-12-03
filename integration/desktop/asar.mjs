import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { fail, sha256 } from './protocol.mjs';

export async function readArchive(filename) {
  const handle = await fs.open(filename, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size < 16) fail('E_ASAR', 'ASAR is not a regular archive');
    const prefix = Buffer.alloc(16); await readExact(handle, prefix, 0);
    const headerSize = prefix.readUInt32LE(4), jsonSize = prefix.readUInt32LE(12);
    if (prefix.readUInt32LE(0) !== 4 || headerSize < 8 || headerSize > 16 * 1024 * 1024
      || jsonSize < 2 || jsonSize > headerSize - 8 || 8 + headerSize > stat.size) fail('E_ASAR', 'Unsupported ASAR header');
    const bytes = Buffer.alloc(jsonSize); await readExact(handle, bytes, 16);
    let header; try { header = JSON.parse(bytes.toString('utf8')); } catch { fail('E_ASAR', 'Invalid ASAR JSON header'); }
    return { filename, header, headerSize, dataStart: 8 + headerSize, size: stat.size };
  } finally { await handle.close(); }
}
async function readExact(handle, buffer, position) {
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, position + offset);
    if (!bytesRead) fail('E_ASAR', 'Truncated ASAR');
    offset += bytesRead;
  }
}
export function member(archive, name) {
  let entry = archive.header;
  for (const part of name.split('/')) entry = entry?.files?.[part];
  if (!entry || entry.files || entry.link || entry.unpacked || !Number.isSafeInteger(entry.size)
    || entry.size < 0 || !/^(?:0|[1-9][0-9]*)$/.test(entry.offset)) fail('E_ASAR', 'Unsupported archive member');
  const offset = Number(entry.offset);
  if (!Number.isSafeInteger(offset) || archive.dataStart + offset + entry.size > archive.size) fail('E_ASAR', 'Archive member is out of bounds');
  return entry;
}
export async function readMember(archive, name, maxBytes = 2 * 1024 * 1024) {
  const entry = member(archive, name);
  if (entry.size > maxBytes) fail('E_ASAR', 'Archive member exceeds the inspection limit');
  const handle = await fs.open(archive.filename, 'r');
  try { const bytes = Buffer.alloc(entry.size); await readExact(handle, bytes, archive.dataStart + Number(entry.offset)); return bytes; }
  finally { await handle.close(); }
}
// Called only after exact baseline validation by the supported-version generator.
export function patchedArchiveLayout(archive, name, bytes) {
  const header = structuredClone(archive.header), source = member(archive, name), oldOffset = Number(source.offset);
  const delta = bytes.length - source.size;
  function visit(node, prefix = '') {
    for (const [key, entry] of Object.entries(node.files ?? {})) {
      const logical = prefix ? prefix + '/' + key : key;
      if (entry.files) visit(entry, logical);
      else if (!entry.link && !entry.unpacked) {
        const offset = Number(entry.offset);
        if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(entry.size)) fail('E_ASAR', 'Invalid packed member');
        if (logical !== name && offset < oldOffset + source.size && offset + entry.size > oldOffset) fail('E_ASAR', 'Packed members overlap the patched main');
        if (logical === name) {
          entry.size = bytes.length;
          if (entry.integrity) {
            const blockSize = entry.integrity.blockSize;
            if (entry.integrity.algorithm !== 'SHA256' || !Number.isSafeInteger(blockSize) || blockSize < 1) fail('E_ASAR', 'Unsupported ASAR integrity');
            const blocks = [];
            for (let start = 0; start < bytes.length; start += blockSize) blocks.push(sha256(bytes.subarray(start, start + blockSize)));
            entry.integrity = { algorithm: 'SHA256', hash: sha256(bytes), blockSize, blocks };
          }
        } else if (offset >= oldOffset + source.size) entry.offset = String(offset + delta);
      }
    }
  }
  visit(header);
  const json = Buffer.from(JSON.stringify(header)), headerSize = Math.ceil((8 + json.length) / 4) * 4;
  const prefix = Buffer.alloc(8 + headerSize); prefix.writeUInt32LE(4, 0); prefix.writeUInt32LE(headerSize, 4);
  prefix.writeUInt32LE(headerSize - 4, 8); prefix.writeUInt32LE(json.length, 12); json.copy(prefix, 16);
  return { prefix, header, headerSize, oldOffset, sourceSize: source.size, size: 8 + headerSize + archive.size - archive.dataStart + delta };
}
export async function hashPatchedArchive(archive, name, bytes) {
  const { prefix, oldOffset, sourceSize } = patchedArchiveLayout(archive, name, bytes);
  const { createHash } = await import('node:crypto');
  const hash = createHash('sha256'); hash.update(prefix);
  async function append(start, end) {
    if (end >= start) for await (const chunk of createReadStream(archive.filename, { start, end })) hash.update(chunk);
  }
  await append(archive.dataStart, archive.dataStart + oldOffset - 1);
  hash.update(bytes);
  await append(archive.dataStart + oldOffset + sourceSize, archive.size - 1);
  return hash.digest('hex');
}
export async function writePatchedArchive(archive, name, bytes, output) {
  const { prefix, oldOffset, sourceSize, headerSize, size } = patchedArchiveLayout(archive, name, bytes);
  const handle = await fs.open(output, 'wx', 0o600);
  try {
    await handle.writeFile(prefix);
    async function copy(start, end) {
      if (end < start) return;
      for await (const chunk of createReadStream(archive.filename, { start, end })) await handle.writeFile(chunk);
    }
    await copy(archive.dataStart, archive.dataStart + oldOffset - 1);
    await handle.writeFile(bytes);
    await copy(archive.dataStart + oldOffset + sourceSize, archive.size - 1);
    await handle.sync();
  } finally { await handle.close(); }
  return { headerSize, size };
}
