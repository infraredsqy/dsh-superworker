/**
 * The git facts the engine asks through the injected runner: whether this is a checkout, where the
 * repository root is, where `info/exclude` lives, what a local config key holds — one argv spelling
 * and one answer reading per fact.
 */
import { resolve } from 'node:path';
import type { GitResult, GitRunner } from '../git.ts';
import { messageOf } from '../fs-helpers.ts';

/**
 * The three questions the engine puts to git, as argv, and how each answer is read — one spelling per
 * fact, so the four callers of a fact cannot drift into two wordings (the checkout probe, the tracked
 * directory, one local config key).
 */
export const CHECKOUT_PROBE_ARGS: readonly string[] = ['rev-parse', '--git-common-dir'];

/** The argv of "does this project's git track that directory". */
export function trackedDirArgs(dirName: string): readonly string[] {
  return ['ls-files', '--', dirName];
}

/** The argv of "what does this local config key hold". */
export function configKeyArgs(key: string): readonly string[] {
  return ['config', '--local', '--get', key];
}

/** Whether one checkout-probe answer says "this directory is in a checkout". */
export function isCheckoutAnswer(result: GitResult): boolean {
  return result.code === 0;
}

/** Whether one tracked-directory answer says "the directory is tracked by this project's git". */
export function saysTracked(result: GitResult): boolean {
  return result.code === 0 && result.stdout.trim() !== '';
}

/**
 * The value one config-key answer names; null when git does not have the key. A key git does not have
 * is absent, not empty (git says so with its exit code and no text).
 */
export function configValueOf(result: GitResult): string | null {
  const value = result.stdout.trim();
  return result.code === 0 && value !== '' ? value : null;
}

/** The answer of "can git answer here at all?"; nothing below it runs when the answer is no. */
export type CheckoutProbe =
  | { readonly kind: 'checkout'; readonly git: GitRunner }
  | { readonly kind: 'not-a-checkout'; readonly note: string };

export async function probeCheckout(root: string, git: GitRunner | undefined): Promise<CheckoutProbe> {
  if (git === undefined) return { kind: 'not-a-checkout', note: 'no git was handed to the engine' };
  try {
    const result = await git.run(root, CHECKOUT_PROBE_ARGS);
    if (isCheckoutAnswer(result)) return { kind: 'checkout', git };
    return {
      kind: 'not-a-checkout',
      note: `git answered that this is not a checkout (rev-parse --git-common-dir exited ${result.code})`,
    };
  } catch (error) {
    return { kind: 'not-a-checkout', note: `git could not be run (${messageOf(error)})` };
  }
}

/** Ask git for a path it knows the location of; null when it will not say. Exported: the migration asks where the same file lives before it writes it. */
export async function gitPathOf(root: string, git: GitRunner, ...args: string[]): Promise<string | null> {
  try {
    const result = await git.run(root, ['rev-parse', ...args]);
    if (result.code !== 0) return null;
    const spelled = result.stdout.trim();
    return spelled === '' ? null : resolve(root, spelled);
  } catch {
    return null;
  }
}
