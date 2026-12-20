import { RecordError } from './errors.ts';
import { isJsonObject } from './fs-helpers.ts';
import { atomicWriteJson, readJsonFile } from './jsonio.ts';
import { withLedgerLock } from './ledgerlock.ts';
import { globalHomeDir, globalRosterPath, recordPaths } from './paths.ts';

/**
 * Global model routing roster (`<home>/.superworker/roster.json`).
 *
 * Stores the user's personal shortlist of `(host, model)` entries with one-line plain-language
 * notes plus an optional one-line overall policy, shared across hosts via `<home>/.superworker/`.
 * Ships completely empty (no built-in defaults or host stereotypes).
 *
 * Anti-bloat invariants are enforced on every write (shared by CLI/MCP words and UI):
 * - Single-line text only (newlines refused).
 * - Display width <= {@link ROSTER_MAX_WIDTH} (CJK/fullwidth/wide chars count as 2, others as 1).
 * - At most {@link ROSTER_MAX_ENTRIES} entries.
 * - Replace-only semantics per `(host, model)` (no append operation).
 */

export const ROSTER_FILE_NAME = 'roster.json';
export const ROSTER_MAX_ENTRIES = 20;
export const ROSTER_MAX_WIDTH = 200;

export interface RosterEntry {
  readonly host: string;
  readonly model: string;
  readonly note: string;
}

export interface RosterDocument {
  readonly policy: string;
  readonly entries: readonly RosterEntry[];
}

export const EMPTY_ROSTER: RosterDocument = Object.freeze({
  policy: '',
  entries: Object.freeze([]),
});

/**
 * East Asian / fullwidth / wide code point check for display-width accounting.
 * Counts fullwidth/CJK/Hangul/Kana/emoji-presentation symbols as 2, combining marks as 0,
 * and standard ASCII/Latin/other printable code points as 1.
 */
function isWideCodePoint(code: number): boolean {
  return (
    code >= 0x1100 && (
      code <= 0x115f || // Hangul Jamo init. consonants
      code === 0x2329 || code === 0x232a ||
      (code >= 0x2e80 && code <= 0xa4cf && code !== 0x303f) || // CJK radicals..Yi
      (code >= 0xac00 && code <= 0xd7a3) || // Hangul Syllables
      (code >= 0xf900 && code <= 0xfaff) || // CJK Compatibility Ideographs
      (code >= 0xfe10 && code <= 0xfe19) || // Vertical forms
      (code >= 0xfe30 && code <= 0xfe6f) || // CJK Compatibility Forms
      (code >= 0xff00 && code <= 0xff60) || // Fullwidth Forms
      (code >= 0xffe0 && code <= 0xffe6) || // Fullwidth Symbol variants
      (code >= 0x1f300 && code <= 0x1faff) || // Emoji & Pictographs
      (code >= 0x20000 && code <= 0x2fffd) || // CJK Ext B..F
      (code >= 0x30000 && code <= 0x3fffd) // CJK Ext G+
    )
  );
}

function isZeroWidthCodePoint(code: number): boolean {
  return (
    (code >= 0x0300 && code <= 0x036f) || // Combining Diacritical Marks
    (code >= 0x200b && code <= 0x200f) || // Zero-width space / joiners / marks
    (code >= 0xfe00 && code <= 0xfe0f) || // Variation selectors
    code === 0xfeff // BOM
  );
}

/** Compute CJK-fair display width: wide/fullwidth = 2, zero-width/combining = 0, others = 1. */
export function rosterDisplayWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code === undefined) continue;
    if (isZeroWidthCodePoint(code)) continue;
    width += isWideCodePoint(code) ? 2 : 1;
  }
  return width;
}

function normalizeSingleLine(raw: unknown, field: string, path: string, allowEmpty: boolean): string {
  if (typeof raw !== 'string') {
    throw new RecordError('invalid_value', path, `roster ${field} must be a string`);
  }
  if (/[\r\n\u2028\u2029]/.test(raw)) {
    throw new RecordError('invalid_value', path, `roster ${field} must be a single line (newlines are not allowed)`);
  }
  if ((field === 'host' || field === 'model') && raw.includes('\0')) {
    throw new RecordError('invalid_value', path, `roster ${field} must not contain NUL bytes`);
  }
  const trimmed = raw.trim();
  if (!allowEmpty && trimmed.length === 0) {
    throw new RecordError('invalid_value', path, `roster ${field} must not be empty`);
  }
  return trimmed;
}

function validateTextWidth(text: string, field: string, path: string): void {
  const width = rosterDisplayWidth(text);
  if (width > ROSTER_MAX_WIDTH) {
    throw new RecordError(
      'invalid_value',
      path,
      `roster ${field} exceeds display width limit (${width}/${ROSTER_MAX_WIDTH}; CJK/fullwidth=2, ASCII=1). Distill into one short sentence and replace instead of appending.`,
    );
  }
}

function entryKey(host: string, model: string): string {
  return `${host}\0${model}`;
}

function sanitizeStoredDoc(raw: unknown): RosterDocument {
  if (!isJsonObject(raw)) return EMPTY_ROSTER;
  const policy = typeof raw.policy === 'string' && !/[\r\n\u2028\u2029]/.test(raw.policy)
    ? raw.policy.trim()
    : '';
  const safePolicy = rosterDisplayWidth(policy) <= ROSTER_MAX_WIDTH ? policy : '';
  const seen = new Set<string>();
  const entries: RosterEntry[] = [];
  if (Array.isArray(raw.entries)) {
    for (const item of raw.entries) {
      if (!isJsonObject(item)) continue;
      if (typeof item.host !== 'string' || typeof item.model !== 'string' || typeof item.note !== 'string') continue;
      if (/[\r\n\u2028\u2029]/.test(item.host) || /[\r\n\u2028\u2029]/.test(item.model) || /[\r\n\u2028\u2029]/.test(item.note)) continue;
      if (item.host.includes('\0') || item.model.includes('\0')) continue;
      const host = item.host.trim();
      const model = item.model.trim();
      const note = item.note.trim();
      if (host.length === 0 || model.length === 0 || note.length === 0) continue;
      if (rosterDisplayWidth(note) > ROSTER_MAX_WIDTH) continue;
      const key = entryKey(host, model);
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({ host, model, note });
      if (entries.length >= ROSTER_MAX_ENTRIES) break;
    }
  }
  return { policy: safePolicy, entries };
}

async function readRosterUnlocked(path: string): Promise<RosterDocument> {
  const reading = await readJsonFile(path);
  return reading.kind === 'missing' ? EMPTY_ROSTER : sanitizeStoredDoc(reading.value);
}

/** Read the machine-layer model routing roster. Missing or corrupt files return an empty roster. */
export async function readRoster(homeDir?: string): Promise<RosterDocument> {
  const path = globalRosterPath(homeDir);
  try {
    return await readRosterUnlocked(path);
  } catch (error) {
    if (error instanceof RecordError && (error.code === 'parse_failure' || error.code === 'invalid_utf8')) {
      return EMPTY_ROSTER;
    }
    throw error;
  }
}

/** Add or replace (never append) one `(host, model)` entry in the machine-layer roster. */
export async function setRosterEntry(
  input: { readonly host: string; readonly model: string; readonly note: string },
  homeDir?: string,
): Promise<RosterDocument> {
  const path = globalRosterPath(homeDir);
  const host = normalizeSingleLine(input.host, 'host', path, false);
  const model = normalizeSingleLine(input.model, 'model', path, false);
  const note = normalizeSingleLine(input.note, 'note', path, false);
  validateTextWidth(note, 'note', path);

  const lockPaths = recordPaths(globalHomeDir(homeDir));
  return withLedgerLock(lockPaths, async () => {
    const current = await readRosterUnlocked(path);
    const key = entryKey(host, model);
    const idx = current.entries.findIndex((entry) => entryKey(entry.host, entry.model) === key);
    if (idx === -1 && current.entries.length >= ROSTER_MAX_ENTRIES) {
      throw new RecordError(
        'invalid_value',
        path,
        `roster entry limit reached (${ROSTER_MAX_ENTRIES}/${ROSTER_MAX_ENTRIES}). Remove or replace an existing entry first.`,
      );
    }
    const nextEntries = idx === -1
      ? [...current.entries, { host, model, note }]
      : current.entries.map((entry, i) => (i === idx ? { host, model, note } : entry));
    const next: RosterDocument = { policy: current.policy, entries: nextEntries };
    await atomicWriteJson(path, next);
    return next;
  });
}

/** Remove one `(host, model)` entry from the machine-layer roster. Idempotent if absent. */
export async function removeRosterEntry(
  input: { readonly host: string; readonly model: string },
  homeDir?: string,
): Promise<RosterDocument> {
  const path = globalRosterPath(homeDir);
  const host = normalizeSingleLine(input.host, 'host', path, false);
  const model = normalizeSingleLine(input.model, 'model', path, false);

  const lockPaths = recordPaths(globalHomeDir(homeDir));
  return withLedgerLock(lockPaths, async () => {
    const current = await readRosterUnlocked(path);
    const key = entryKey(host, model);
    const nextEntries = current.entries.filter((entry) => entryKey(entry.host, entry.model) !== key);
    const next: RosterDocument = { policy: current.policy, entries: nextEntries };
    if (nextEntries.length !== current.entries.length) {
      await atomicWriteJson(path, next);
    }
    return next;
  });
}

/** Set, replace, or clear (empty string) the machine-layer one-line routing policy. */
export async function setRosterPolicy(rawPolicy: string, homeDir?: string): Promise<RosterDocument> {
  const path = globalRosterPath(homeDir);
  const policy = normalizeSingleLine(rawPolicy, 'policy', path, true);
  validateTextWidth(policy, 'policy', path);

  const lockPaths = recordPaths(globalHomeDir(homeDir));
  return withLedgerLock(lockPaths, async () => {
    const current = await readRosterUnlocked(path);
    const next: RosterDocument = { policy, entries: current.entries };
    await atomicWriteJson(path, next);
    return next;
  });
}

/** Compact printable lines for `config describe` / `roster list`. Returns `[]` when empty. */
export function formatRosterLines(roster: RosterDocument): string[] {
  if (roster.policy.length === 0 && roster.entries.length === 0) return [];
  const lines: string[] = [];
  if (roster.policy.length > 0) {
    lines.push(`  policy: ${roster.policy}`);
  }
  for (const entry of roster.entries) {
    lines.push(`  ${entry.host} / ${entry.model} — ${entry.note}`);
  }
  return lines;
}
