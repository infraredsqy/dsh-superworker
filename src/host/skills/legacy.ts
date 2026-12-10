/**
 * Taking back the old file placement, once, at the switch to the native provider.
 *
 * The placement this line used to do (`place.ts`, removed by the same change) wrote the shipped
 * skills into `<dshHome>/skills` and recorded every file it wrote in
 * `<dshHome>/superworker/skills.json`. With the skills served from the shipped folders, those
 * copies are stale from the moment the provider registers: a filesystem provider that still scans
 * the root would show them beside (or over) the served entries. This module is the take-back, and
 * the record is the whole of its authority:
 *
 * - **only what the manifest records goes.** A skill outside the manifest, a file inside a recorded
 *   skill's directory that the manifest does not list, a directory another file still lives in —
 *   all of it stays, exactly as the unloading path always read the manifest;
 * - **an unreadable manifest takes nothing back.** Overwriting a root whose contents we cannot
 *   enumerate is how somebody else's skill gets deleted; the refusal is handed back to the caller
 *   (one logger line) and nothing on disk changes;
 * - **a manifest that is not there means there is nothing of ours to take back** — a host that
 *   never ran the old placement, or one whose cleanup already ran. The second boot after the switch
 *   reads an absent manifest and removes nothing.
 *
 * After a clean take-back the manifest and its backup go too: the placement is not coming back, and
 * a record that names files that are no longer there would make the next read claim a placement
 * that does not exist. The backup a half-finished write of the old version may have left is read
 * back by `placedSkills` itself (the same restore it always did), so a machine interrupted
 * mid-upgrade still has its record accounted for before the removal walks it.
 */
import { rmSync, rmdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { MANIFEST_DIR, dshHomeOf, manifestPathOf, skillRootOf } from '../skill-paths.ts'
import { absent, placedSkills, type PlacedSkill } from './manifest.ts'

/** What the take-back did: the files it removed, why it removed nothing, and what refused to move. */
export interface LegacyCleanupReading {
  /** Every file removed, relative to the skill root, in removal order. */
  readonly removed: readonly string[]
  /** Why nothing was taken back at all: an unreadable manifest refuses, and nothing on disk changes. */
  readonly refusal?: { readonly code: string; readonly detail: string }
  /** Files that were recorded and could not be removed; the caller says so in one line. */
  readonly problems: readonly string[]
}

/** Take back one directory when nothing else is in it: absent, already gone, and still holding somebody else's file are all "nothing to take back". */
function rmdirIfEmpty(dir: string, problems: string[]): void {
  try {
    rmdirSync(dir)
  } catch (error) {
    if (!absent(error) && !notEmpty(error)) problems.push(`${dir}: ${messageText(error)}`)
  }
}

/** A directory that could not be removed because something is still in it: nobody else's file is at fault, and nothing more can be taken back. */
function notEmpty(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOTEMPTY'
}

/** An error's own words, or its string form — the one spelling of "say what went wrong" in this half. */
function messageText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Remove one recorded file and the directories this line made for it, deepest first.
 *
 * The directories a skill folder holds are its own shape (`shared/sw/`), not something the manifest
 * records: they follow from the file's own path, so the walk up from the file to the skill's
 * directory is the whole of it. A directory another file still lives in answers ENOTEMPTY and
 * stays, with that file in it — which is why the attempt is the test, rather than a listing taken
 * beforehand.
 */
function removeRecordedFile(root: string, skillDir: string, file: string, problems: string[], removed: string[]): void {
  const full = join(root, file)
  try {
    rmSync(full, { force: true })
    removed.push(file)
  } catch (error) {
    problems.push(`${full}: ${messageText(error)}`)
  }
  const stop = join(root, skillDir)
  let dir = dirname(full)
  for (;;) {
    rmdirIfEmpty(dir, problems)
    if (dir === stop || dir === dirname(dir)) return
    dir = dirname(dir)
  }
}

/**
 * Remove every skill the manifest records: its files first, then the skill's own directory when the
 * removal left it empty. Only recorded files go — a directory that also holds somebody else's file
 * stays, with that file in it.
 */
function removeRecorded(root: string, skills: readonly PlacedSkill[], problems: string[]): string[] {
  const removed: string[] = []
  for (const skill of skills) {
    for (const file of skill.files) removeRecordedFile(root, skill.dir, file, problems, removed)
    rmdirIfEmpty(join(root, skill.dir), problems)
  }
  return removed
}

/**
 * Take the legacy placement back, once: every file the manifest records goes, the manifest and its
 * backup go with them, and what nobody recorded stays. The caller says what happened in its own
 * line — the reading carries everything a line needs.
 *
 * A missing manifest is an empty reading, not a fault: there is nothing of ours anywhere, and
 * nothing here does anything.
 */
export function cleanLegacyPlacement(dshHome: string = dshHomeOf()): LegacyCleanupReading {
  const root = skillRootOf(dshHome)
  const held = placedSkills(dshHome)
  if (!held.ok) {
    return { removed: [], refusal: { code: held.code, detail: held.detail }, problems: [] }
  }
  const recorded = held.manifest.skills
  const problems: string[] = []
  const removed = removeRecorded(root, recorded, problems)
  if (!held.recorded) return { removed, problems }
  /* The record itself goes last: until the files are gone it is the only proof of whose they are. */
  try {
    rmSync(manifestPathOf(dshHome), { force: true })
  } catch (error) {
    problems.push(`${manifestPathOf(dshHome)}: ${messageText(error)}`)
  }
  try {
    rmSync(`${manifestPathOf(dshHome)}.backup`, { force: true })
  } catch {
    /* The backup is best effort: absent on every completed write of the old version. */
  }
  rmdirIfEmpty(join(dshHome, MANIFEST_DIR), problems)
  return { removed, problems }
}
