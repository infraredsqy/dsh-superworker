/**
 * The session words: `session show` and `session list` — a node's own machine-local notes.
 */
import { pyIndented, run } from '../out';

// ═══ session: a node's own conversations, on this machine only ═══════════════

export const sessionShowVerb = run("session show", async (call) => {
  const { values, superworker } = call;
  const id = call.at(0)!;
  const shown = await superworker.sessions.show(id);
  if (values.json === true) {
    return { stdout: pyIndented({ node: shown.node, v: shown.v, discussion: shown.discussion, run: shown.run }) };
  }
  const lines: string[] = [`${shown.node}  ${shown.title}`.trimEnd()];
  const entries = [...shown.discussion.map((entry) => ['discussion', entry] as const), ...shown.run.map((entry) => ['run', entry] as const)];
  if (entries.length === 0) {
    lines.push('  no session note: this machine did not record a discussion or a run for it');
    return { stdout: lines.join('\n') };
  }
  for (const [role, entry] of entries) {
    lines.push(`  ${String(role).padEnd(10)} ${entry.session}  ${entry.host ?? '?'}  ${entry.at ?? 'time unknown'}`);
  }
  return { stdout: lines.join('\n') };
});

export const sessionListVerb = run("session list", async (call) => {
  const { values, superworker } = call;
  const notes = await superworker.sessions.list();
  if (values.json === true) {
    // Keyed by node id, so the table is an own-key table (`Object.create(null)`) like the reading's
    // own: assigning a node whose id spells `__proto__` on a plain `{}` sets a prototype instead of
    // minting a cell, and the machine view would come back without that node.
    const table: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const row of notes) table[row.node] = { v: 1, discussion: row.note.discussion, run: row.note.run };
    return { stdout: pyIndented(table) };
  }
  if (notes.length === 0) {
    return { stdout: `no session notes under ${superworker.locations.paths.sessionsDir}` };
  }
  const lines: string[] = [];
  for (const row of notes) {
    const stamps = [...row.note.discussion, ...row.note.run]
      .map((entry) => entry.at)
      .filter((at) => typeof at === 'string' && at !== '');
    const latest = stamps.length === 0 ? 'time unknown' : stamps.sort().at(-1);
    lines.push(
      `${row.node}  discussion ${row.note.discussion.length}  run ${row.note.run.length}  ` +
        `latest ${latest}  ${row.title ?? ''}`.trimEnd(),
    );
  }
  return { stdout: lines.join('\n') };
});
