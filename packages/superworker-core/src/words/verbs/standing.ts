/**
 * The standing words: `version`, `doctor` and `merge-ledger` — answers about the process itself.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runMergeDriver, USAGE_SENTENCE } from '../../ledgermerge/driver';
import { EXIT, messageOf, refuse, run } from '../out';
import type { WordsIO } from '../types';

// ═══ the words about where this is standing ══════════════════════════════════

/**
 * The package root this module answers from, when the call handed in no seam of its own: the nearest
 * ancestor that carries a manifest. `WordsIO.packageRoot` is the seam; this is its documented default.
 */
function packageRoot(): string {
  const dir = dirname(fileURLToPath(import.meta.url));
  for (const candidate of [
    resolve(dir, '..'),
    resolve(dir, '..', '..'),
    resolve(dir, '..', '..', '..'),
  ]) {
    try {
      JSON.parse(readFileSync(join(candidate, 'package.json'), 'utf8'));
      return candidate;
    } catch {
      // Not this one: the bundle sits two levels above its module, the engine product three.
    }
  }
  return resolve(dir, '..', '..');
}

/** The one line `version` prints, and the first line `doctor` prints: the package root this call was handed, or this module's own. */
function standingLine(io: WordsIO): string {
  const root = io.packageRoot ?? packageRoot();
  try {
    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { name?: string; version?: string };
    return `${manifest.name ?? 'superworker-core'} ${manifest.version ?? '0.0.0'} at ${root}`;
  } catch {
    return `superworker-core 0.0.0 at ${root}`;
  }
}

export const versionVerb = run('version', async (call) => ({ stdout: standingLine(call.io) }));

/**
 * `doctor [--fix]`: the engine's check-up, printed cell by cell. With `--fix` it runs `init` once
 * afterwards — `init` recognizes what is already there, so the cell a missing layout file turned
 * red comes back green without a second setup act. An `init` that refuses (the one refusal is a
 * record directory the project's git tracks) leaves one line saying so and the check-up itself
 * printed: the repair of a history problem is a person's, and a `--fix` that swallowed the report
 * on its way to the refusal would be the least useful answer of all.
 */
export const doctorVerb = run("doctor", async (call) => {
  const { values, io, root, superworker } = call;
  const report = await superworker.conductor.doctor({ git: io.git });
  const lines: string[] = [standingLine(io), `project root: ${root}`];
  for (const check of report.checks) {
    const detail = (check.detail ?? '').split('\n');
    const one = detail.length === 1 && detail[0] !== '';
    lines.push(`  ${check.ok ? '✓' : '✗'} ${check.name}${one ? `: ${detail[0]}` : ''}`);
    if (!one) for (const line of detail) lines.push(`      ${line}`);
  }
  if (values.fix === true) {
    try {
      await superworker.ledger.init({ git: io.git });
      lines.push('  → `init` ran once to fill the layout files in (it recognizes what is already there)');
    } catch (error) {
      lines.push(`  → \`init\` did not run: ${messageOf(error)}`);
    }
  }
  lines.push(report.ok ? 'every health check passed.' : `${report.checks.filter((check) => !check.ok).length} check(s) still red.`);
  return { stdout: lines.join('\n'), ...(report.ok ? {} : { code: 1 }) };
});

/**
 * `merge-ledger`: the record merge driver git calls, answered in this process. The rule itself is
 * the driver's own (`ledgermerge/`); this word only hands the four paths over and carries the exit
 * code back out.
 */
export const mergeLedgerVerb = run("merge-ledger", async (call) => {
  const [base, ours, theirs, path] = (call.positionals ?? []).flatMap((words) => [...words]);
  if (base === undefined || ours === undefined || theirs === undefined) {
    return refuse(
      `the merge driver takes four paths ${USAGE_SENTENCE}`,
      EXIT.refused,
    );
  }
  const out: string[] = [];
  const err: string[] = [];
  const code = await runMergeDriver(
    { base, ours, theirs, path: path ?? ours },
    { stdout: (text) => out.push(text), stderr: (text) => err.push(text) },
  );
  return { code, stdout: out.join(''), stderr: err.join('') };
});
