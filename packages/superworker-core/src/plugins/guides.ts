import { join } from 'node:path';
import { isFileThere } from '../fs-helpers';

/**
 * A declared guide's one resolution: the `{lang}` placeholder in a declaration's path cell, the two
 * shipped fallback languages underneath, and the first language whose file is really on disk. The
 * wanted language comes first when a caller states one (the host hands its own default), then the
 * fallbacks in their own order — so a guide declared `docs/{lang}/code.md` resolves to the wanted
 * language's copy when it exists, and to the fallbacks' otherwise; a path without the placeholder is
 * one file, there or not. Every reader of a declared guide asks here, so the missing-file sentence
 * (`folderProblems`, which doctor reports) and the words layer's resolved paths cannot disagree
 * about what `{lang}` means.
 */

/** The languages a `{lang}` path falls back through, in the order they are tried. */
export const GUIDE_LANGUAGES: readonly string[] = ['zh', 'en'];

/** The languages one resolution tries: the caller's wanted language first when it states one, then the fallbacks, without a repeat. */
export function guideLanguages(wanted?: string): readonly string[] {
  const order = [...(wanted === undefined || wanted === '' ? [] : [wanted]), ...GUIDE_LANGUAGES];
  return [...new Set(order)];
}

/** The relative paths one declaration path names, every fallback spelled: what the doctor's sentence lists when none is on disk. */
export function guideRelativeCandidates(path: string): readonly string[] {
  const segments = path.split(/[\\/]/);
  if (!segments.includes('{lang}')) return [segments.join('/')];
  return GUIDE_LANGUAGES.map((lang) => segments.map((segment) => (segment === '{lang}' ? lang : segment)).join('/'));
}

/** The absolute path of one declared guide, wanted language first; undefined when no language of it is on disk. */
export function resolveGuidePath(folder: string, path: string, wanted?: string): string | undefined {
  const segments = path.split(/[\\/]/);
  if (!segments.includes('{lang}')) {
    const candidate = join(folder, ...segments);
    return isFileThere(candidate) ? candidate : undefined;
  }
  for (const lang of guideLanguages(wanted)) {
    const candidate = join(folder, ...segments.map((segment) => (segment === '{lang}' ? lang : segment)));
    if (isFileThere(candidate)) return candidate;
  }
  return undefined;
}
