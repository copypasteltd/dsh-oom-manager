// Diagnostic text is untrusted. These are output bounds, not secret-detection guarantees.
export const DIAGNOSTIC_LIMITS = Object.freeze({
  reports: 10, evidence: 8, evidenceBytes: 512, outputBytes: 128 * 1024,
  textChars: 65536, depth: 8, nodes: 512, keys: 64,
});
const MASK = '[REDACTED]';
const encoder = new TextEncoder();
const KINDS = new Set(['heap-oom', 'stack-overflow', 'renderer-crash', 'abnormal-exit', 'unknown']);
const sensitiveKey = key => /token|secret|password|passwd|cookie|authorization|authentication|credential|privatekey|apikey|accesskey|devicecode|usercode|verificationcode|codeverifier|sessionid|sessionkey|^code$|^auth$|^env$|environment|execargv|rawlogs?/i.test(key.replace(/[^a-z0-9]/gi, ''));

// Never call getters or user-provided toJSON methods while making an export.
function own(value, key) {
  if (!value || typeof value !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor && 'value' in descriptor ? descriptor.value : undefined;
}
function mask(value) {
  // Preserve original line numbers when redacting multiline log values.
  return MASK + (value.match(/\r\n|\r|\n/g) || []).join('');
}
function decoded(code) {
  // Encoded control characters must not invent evidence lines.
  return code < 32 || code === 127 ? ' ' : String.fromCodePoint(code);
}
function scrubUrls(text) {
  return text.replace(/\b(?:https?|wss?|ftp|file):\/\/[^\s<>"'\x60]+/gi, value => value
    .replace(/(\/\/)[^/?#]*@/, '$1[REDACTED]@')
    .replace(/[?#][\s\S]*$/, '?[REDACTED]'))
    .replace(/\?[^\s<>"'\x60]+/g, '?[REDACTED]');
}
function valueEnd(text, start) {
  const first = text[start];
  if (first === '"' || first === "'") {
    for (let index = start + 1; index < text.length; index++) {
      if (text[index] === '\\') index++;
      else if (text[index] === first) return index + 1;
    }
    return text.length;
  }
  if (first === '{' || first === '[') {
    let depth = 0;
    for (let index = start; index < text.length; index++) {
      if (text[index] === '"' || text[index] === "'") { index = valueEnd(text, index) - 1; continue; }
      if (text[index] === '{' || text[index] === '[') depth++;
      else if ((text[index] === '}' || text[index] === ']') && --depth === 0) return index + 1;
    }
    return text.length;
  }
  let end = start;
  while (end < text.length && !/[\r\n,;}\]]/.test(text[end])) end++;
  return end;
}
function scrubAssignments(text) {
  const keys = /(["']?)([a-z][a-z0-9_.-]{0,80})\1\s*[:=]\s*/gi;
  let result = '', cursor = 0, match;
  while ((match = keys.exec(text))) {
    if (!sensitiveKey(match[2])) continue;
    const end = valueEnd(text, keys.lastIndex);
    result += text.slice(cursor, match.index) + match[0] + mask(text.slice(keys.lastIndex, end));
    cursor = end;
    keys.lastIndex = end;
  }
  return result + text.slice(cursor);
}

/** Best-effort redaction of recognizable secrets and common encoded forms; bounded at 64 KiB of text.
 * Arbitrary encodings, unlabeled opaque secrets and every possible OS home layout cannot be detected.
 */
export function redactText(value) {
  if (typeof value !== 'string') return '';
  if (value.length > DIAGNOSTIC_LIMITS.textChars) return '[REDACTED: oversized text]';
  let text = scrubAssignments(scrubUrls(value));
  // Normalize two encoding layers before looking for labels or home paths.
  for (let round = 0; round < 2; round++) {
    text = text.replace(/\\u([a-f0-9]{4})|\\x([a-f0-9]{2})/gi, (_, unicode, hex) => decoded(parseInt(unicode || hex, 16)))
      .replace(/\\\//g, '/')
      .replace(/\\(["'])/g, '$1')
      .replace(/%(?:[a-f0-9]{2})/gi, encoded => decoded(parseInt(encoded.slice(1), 16)))
      .replace(/&(?:quot|apos|amp|lt|gt);|&#(?:x[a-f0-9]{1,6}|[0-9]{1,7});/gi, entity => {
        const named = { '&quot;': '"', '&apos;': "'", '&amp;': '&', '&lt;': '<', '&gt;': '>' };
        if (named[entity.toLowerCase()]) return named[entity.toLowerCase()];
        const hex = /^&#x/i.test(entity);
        const code = parseInt(entity.slice(hex ? 3 : 2, -1), hex ? 16 : 10);
        return code <= 0x10ffff ? decoded(code) : MASK;
      });
  }
  // Parse quoted and nested sensitive values before header masking can remove their delimiters.
  text = scrubAssignments(text);
  text = text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/-----BEGIN [^-\r\n]{0,60}PRIVATE KEY-----[\s\S]*?(?:-----END [^-\r\n]{0,60}PRIVATE KEY-----|$)/gi, mask)
    .replace(/(["']?(?:proxy[-_ ]?authorization|authorization|authentication|(?:set[-_ ]?)?cookie)["']?\s*[:=])[^\r\n]*(?:\r?\n[ \t]+[^\r\n]*)*/gi, (value, label) => label + ' ' + mask(value.slice(label.length)))
    .replace(/\b(?:Bearer|Basic)\s+[^\s,"';}\]]+/gi, MASK)
    .replace(/((?:device|user|verification)[ _-]+code\s*(?:[:=]|\bis\b)\s*)[^\r\n,;}\]]+/gi, (_, label) => label + MASK);
  text = scrubAssignments(text);
  text = scrubUrls(text)
    .replace(/\b(?:sk-(?:proj-|ant-)?[a-z0-9_-]{12,}|gh[pousr]_[a-z0-9_]{16,}|github_pat_[a-z0-9_]{16,}|xox[baprs]-[a-z0-9-]{12,}|eyJ[a-z0-9_-]{8,}\.[a-z0-9_-]+\.[a-z0-9_-]+)/gi, MASK)
    .replace(/(?:[a-z]:[\\/]+(?:Users|Documents and Settings)[\\/]+|\/(?:home|Users)\/)[^\\/\r\n"<>|]+/gi, '[HOME]')
    .replace(/\/root(?=\/|[\s"']|$)/g, '[HOME]')
    .replace(/[^\S\r\n]+/g, ' ')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ');
  return text.length <= DIAGNOSTIC_LIMITS.textChars ? text : text.slice(0, DIAGNOSTIC_LIMITS.textChars - 11) + '[TRUNCATED]';
}

/** Bounded nested redaction for diagnostic-only values. Unknown object types and cycles fail closed. */
export function redact(value) {
  const seen = new WeakSet();
  let nodes = 0, textBytesLeft = 32768;
  function boundedText(input) {
    const result = smallText(input, Math.min(4096, textBytesLeft));
    textBytesLeft -= encoder.encode(result).length;
    return result;
  }
  function visit(input, depth) {
    if (++nodes > DIAGNOSTIC_LIMITS.nodes || depth > DIAGNOSTIC_LIMITS.depth) return '[TRUNCATED]';
    if (typeof input === 'string') return textBytesLeft ? boundedText(input) : '[TRUNCATED]';
    if (input === null || typeof input === 'boolean') return input;
    if (typeof input === 'number') return Number.isFinite(input) ? input : null;
    if (!input || typeof input !== 'object') return null;
    if (seen.has(input)) return '[REDACTED: circular]';
    seen.add(input);
    if (Array.isArray(input)) {
      const values = [];
      const length = Math.min(input.length, DIAGNOSTIC_LIMITS.keys);
      for (let index = 0; index < length && nodes < DIAGNOSTIC_LIMITS.nodes; index++) values.push(visit(own(input, String(index)), depth + 1));
      if (input.length > length) values.push('[TRUNCATED]');
      return values;
    }
    if (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null) return MASK;
    const result = {};
    // Stop enumeration early instead of constructing an unbounded Object.keys array.
    let count = 0;
    for (const key in input) {
      if (!Object.hasOwn(input, key)) continue;
      if (count++ === DIAGNOSTIC_LIMITS.keys || nodes >= DIAGNOSTIC_LIMITS.nodes) break;
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      const publicKey = smallText(key, 128);
      Object.defineProperty(result, publicKey, { enumerable: true, configurable: true, writable: true,
        value: sensitiveKey(key) ? MASK : visit(own(input, key), depth + 1) });
    }
    return result;
  }
  const result = visit(value, 0);
  return encoder.encode(JSON.stringify(result)).length <= DIAGNOSTIC_LIMITS.outputBytes ? result : '[TRUNCATED]';
}

function safeInteger(value, min, max, fallback = null) {
  return Number.isSafeInteger(value) && value >= min && value <= max ? value : fallback;
}
function smallText(value, maxBytes) {
  const text = redactText(value);
  let bytes = 0, result = '';
  for (const char of text) {
    const size = encoder.encode(char).length;
    if (bytes + size > maxBytes) break;
    bytes += size; result += char;
  }
  return result;
}
function coverage(value, aggregate = false) {
  const result = {
    truncated: own(value, 'truncated') === true,
    bytesRead: safeInteger(own(value, 'bytesRead'), 0, 1048576, 0),
  };
  if (aggregate) {
    result.filesRead = safeInteger(own(value, 'filesRead'), 0, 256, 0);
    result.unavailableFiles = safeInteger(own(value, 'unavailableFiles'), 0, 8192, 0);
    result.complete = own(value, 'complete') === true && !result.truncated && result.unavailableFiles === 0;
  }
  return result;
}
function sanitizeReport(report) {
  const timestamp = own(report, 'time');
  const time = typeof timestamp === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(timestamp) && Number.isFinite(Date.parse(timestamp))
    ? new Date(timestamp).toISOString() : null;
  const evidence = [], source = own(report, 'evidence');
  let truncated = false;
  if (Array.isArray(source)) {
    const length = Math.min(source.length, DIAGNOSTIC_LIMITS.evidence);
    truncated = source.length > length;
    for (let index = 0; index < length; index++) {
      const item = own(source, String(index));
      const line = safeInteger(own(item, 'line'), 1, 1000000);
      const raw = own(item, 'text');
      if (line === null || typeof raw !== 'string') continue;
      const redacted = redactText(raw);
      const text = smallText(redacted, DIAGNOSTIC_LIMITS.evidenceBytes);
      if (text.length < redacted.length || raw.length > DIAGNOSTIC_LIMITS.textChars) truncated = true;
      evidence.push({ line, text });
    }
  }
  const sourceMetadata = own(report, 'metadata');
  const metadata = {};
  for (const field of ['app', 'node', 'electron']) {
    const value = own(sourceMetadata, field);
    metadata[field] = typeof value === 'string' ? smallText(value, 128) : null;
  }
  const result = {
    id: smallText(own(report, 'id'), 96) || 'unknown', time,
    kind: KINDS.has(own(report, 'kind')) ? own(report, 'kind') : 'unknown',
    exitCode: safeInteger(own(report, 'exitCode'), -2147483648, 4294967295),
    processId: safeInteger(own(report, 'processId'), 1, 4294967295),
    evidence, coverage: coverage(own(report, 'coverage')), metadata,
  };
  result.coverage.truncated ||= truncated;
  return result;
}

/** Export only the documented crash schema, never env, execArgv, paths or raw logs.
 * Accepts one report or the complete readCrashes result. It does not mutate its input.
 */
export function sanitizeDiagnostic(report) {
  const reports = own(report, 'reports');
  if (!Array.isArray(reports)) return sanitizeReport(report);
  const result = { reports: [], coverage: coverage(own(report, 'coverage'), true) };
  for (let index = 0; index < Math.min(reports.length, DIAGNOSTIC_LIMITS.reports); index++) {
    result.reports.push(sanitizeReport(own(reports, String(index))));
  }
  if (reports.length > DIAGNOSTIC_LIMITS.reports || result.reports.some(item => item.coverage.truncated)) {
    result.coverage.truncated = true; result.coverage.complete = false;
  }
  while (encoder.encode(JSON.stringify(result)).length > DIAGNOSTIC_LIMITS.outputBytes) {
    result.reports.pop(); result.coverage.truncated = true; result.coverage.complete = false;
  }
  return result;
}
