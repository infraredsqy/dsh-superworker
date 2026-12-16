import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open, type Superworker } from '../../src/open';

/**
 * The pristine template rig, shared by the suites that stage one full project per case: `init` lays
 * the record tree once into a template root (plus whatever the template's own extra writes add), and
 * every case copies that tree in — byte for byte the tree a fresh build would land, without paying
 * the writes again per case. A case that writes cannot reach the next one.
 */

/** How the template is dressed after `init`, before it freezes. */
export interface PristineRigOptions {
  /** `init({ preset })` — the preset's plugin kit lands in the template. */
  readonly preset?: string;
  /** Wall the home into the template root (`<root>/_home`) and hand it to `init`. */
  readonly home?: boolean;
  /** Extra writes on the template before it freezes (a fixture graph, staged plugin folders). */
  readonly build?: (root: string, superworker: Superworker) => Promise<void> | void;
}

export interface PristineRig {
  /** The template project root. */
  readonly root: string;
  /** A fresh case root: a temp dir with the template's records copied in (`plugins/` too when asked). */
  fresh(prefix: string, options?: { readonly plugins?: boolean }): string;
  /** Copy the template's records into a root that already exists (a lab root; `plugins` brings the template's plugin kit too). */
  copyInto(root: string, options?: { readonly plugins?: boolean }): void;
  /** Take the template tree away (once, when the file's cases are done). */
  cleanup(): void;
}

/** Lay the pristine template down once (call it in `beforeAll`), hand out per-case copies from it. */
export async function makePristineRig(prefix: string, options: PristineRigOptions = {}): Promise<PristineRig> {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const home = options.home === true ? join(root, '_home') : undefined;
  if (home !== undefined) mkdirSync(home, { recursive: true });
  const superworker = open(root);
  await superworker.ledger.init({
    ...(home !== undefined ? { homeDir: home } : {}),
    ...(options.preset !== undefined ? { preset: options.preset } : {}),
  });
  if (options.build !== undefined) await options.build(root, superworker);
  const records = join(root, '.superworker');
  return {
    root,
    fresh(casePrefix, freshOptions = {}) {
      const caseRoot = mkdtempSync(join(tmpdir(), casePrefix));
      cpSync(records, join(caseRoot, '.superworker'), { recursive: true });
      if (freshOptions.plugins === true) cpSync(join(root, 'plugins'), join(caseRoot, 'plugins'), { recursive: true });
      return caseRoot;
    },
    copyInto(target, copyOptions = {}) {
      cpSync(records, join(target, '.superworker'), { recursive: true });
      if (copyOptions.plugins === true) cpSync(join(root, 'plugins'), join(target, 'plugins'), { recursive: true });
    },
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}
