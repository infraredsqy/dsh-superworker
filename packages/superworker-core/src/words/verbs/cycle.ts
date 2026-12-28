/**
 * The cycle words: `hold` and the `cycle` group — the line of work, its claims and its path.
 */
import { realpathSync } from 'node:fs';
import { cycleWhenShelved } from '../../cycles';
import { readNodeTable } from '../../graph';
import { recordPaths } from '../../paths';
import { cycleDerivedState } from '../../planner';
import { readRouteSession, recordRouteSession } from '../../sessions';
import { EXIT, pyCompact, pyIndented, pyScalar, readCount, refuse, run, short, splitWords } from '../out';
import type { WordsIO } from '../types';

// ═══ cycle: one line of work ═════════════════════════════════════════════════

function createdLine(record: { id: unknown }): string {
  return `CREATED: cycle "${record.id}"`;
}

function policyLine(policy: object): string {
  return Object.entries(policy).map(([name, held]) => `${name}=${pyScalar(held)}`).join(', ');
}

/**
 * Note the caller's session as one line's route-session anchor: the words that create or first bind
 * a line ask here with the line's id. The anchor is machine-local corroboration for the
 * acceptance-review rounds — a caller that hands no session identity in (the CLI) records nothing,
 * and a failed note changes no answer (the anchor is never part of a word's own work).
 */
async function noteRouteSession(call: { readonly root: string; readonly io: WordsIO }, cycleId: string): Promise<void> {
  const source = call.io.callerSession;
  if (source === undefined || source === '') return;
  try {
    if (call.io.callerSessionHost !== undefined) {
      const left = realpathSync.native(call.root);
      const right = realpathSync.native(call.io.root);
      if (process.platform === 'win32' ? left.toLowerCase() !== right.toLowerCase() : left !== right) return;
    }
    if (typeof source === 'function' && await readRouteSession(call.root, cycleId) !== null) return;
    const session = typeof source === 'function' ? await source() : source;
    if (!session) return;
    await recordRouteSession(call.root, cycleId, session, call.io.callerSessionHost);
  } catch {
    /* The anchor is corroboration: a note that could not land is not this word's failure. */
  }
}

export const cycleCreateVerb = run("cycle create", async (call) => {
  const { values, superworker } = call;
  const id = call.at(0)!;
  const record = await superworker.ledger.cycles.create({
    id,
    ...(values.title === undefined ? {} : { title: values.title }),
  });
  await noteRouteSession(call, String(record.id));
  return { stdout: createdLine(record) };
});

export const cycleStartVerb = run("cycle start", async (call) => {
  const { values, superworker } = call;
  const id = call.at(0)!;
  // `--parallel off` says "leave the slot unset" (`readCount` answers nothing for it), so the chain
  // underneath answers the count: the project layer, the machine layer, then the factory.
  const parallel = values.parallel === undefined ? undefined : readCount(values.parallel);
  const record = await superworker.ledger.cycles.start({
    id,
    ...(values.title === undefined ? {} : { title: values.title }),
    nodes: values.nodes === undefined ? [] : splitWords(values.nodes),
    ...(parallel === undefined ? {} : { parallel: parallel as number }),
  });
  await noteRouteSession(call, String(record.id));
  const holding = Array.isArray(record.holding) ? record.holding : [];
  const pin = holding[0];
  const title = pin === undefined
    ? ''
    : String((await superworker.ledger.dag.get(pin.id))?.title ?? '');
  return {
    stdout:
      `${createdLine(record)}\n` +
      `STARTED: cycle "${record.id}" → ${title}` +
      (holding.length > 1 ? `  (${holding.length} node(s) pinned)` : ''),
  };
});

/** `cycle add`: color nodes into one line's subgraph — the way an `unassigned` node is taken in. */
export const cycleAddVerb = run("cycle add", async (call) => {
  const { positionals, superworker } = call;
  const [id, nodeWords] = positionals;
  const nodes = (nodeWords ?? []).filter((node) => node !== '');
  if (nodes.length === 0) {
    return refuse('cycle add names at least one node id. Nothing was changed.', EXIT.refused);
  }
  const record = await superworker.ledger.cycles.attach(String(id), nodes);
  await noteRouteSession(call, record.id);
  return {
    stdout:
      `COLORED: ${record.id} ← ${nodes.map(short).join(', ')}` +
      `  (its subgraph now holds ${Array.isArray(record.nodes) ? record.nodes.length : 0} node(s))`,
  };
});

export const cyclePauseVerb = run("cycle pause", async (call) => {
  const { superworker } = call;
  const id = call.at(0)!;
  await superworker.ledger.cycles.pause(id);
  return { stdout: `PAUSED: ${id} (it claims and opens nothing new; what it holds keeps settling)` };
});

export const cycleResumeVerb = run("cycle resume", async (call) => {
  const { superworker } = call;
  const id = call.at(0)!;
  await superworker.ledger.cycles.resume(id);
  return { stdout: `RESUMED: ${id}` };
});

export const cycleRenameVerb = run("cycle rename", async (call) => {
  const { values, superworker } = call;
  const id = call.at(0)!;
  const record = await superworker.ledger.cycles.rename(id, values.title);
  return { stdout: `RENAMED: "${record.id}" → "${record.title}"` };
});

export const cycleRmVerb = run("cycle rm", async (call) => {
  const { positionals, superworker } = call;
  const ids = (positionals[0] ?? []).filter((id) => id !== '');
  if (ids.length === 0) {
    return refuse('cycle rm names at least one cycle id. Nothing was changed.', EXIT.refused);
  }
  const removed = await superworker.ledger.cycles.remove(ids);
  return {
    stdout: removed.map((record) => `REMOVED: cycle "${record.id}"`).join('\n'),
  };
});

export const cycleListVerb = run("cycle list", async (call) => {
  const { superworker, root, io } = call;
  const cycles = await superworker.ledger.cycles.list();
  if (cycles.length === 0) return { stdout: 'No cycles found.' };
  const { nodes } = await readNodeTable(recordPaths(root));
  const lines: string[] = [
    `${'ID'.padEnd(22)} ${'Title'.padEnd(34)} ${'State'.padEnd(12)} ${'Steps'.padEnd(6)} ${'Node'.padEnd(10)}`,
    '-'.repeat(88),
  ];
  for (const cycle of cycles) {
    const holding = Array.isArray(cycle.holding) ? cycle.holding : [];
    let node = holding.length === 0 ? '-' : short(holding[0]!.id);
    if (holding.length > 1) node += `+${holding.length - 1}`;
    const steps = String((cycle.path ?? []).length);
    // The machine layer answers at the home this words IO carries: the same seam every other
    // chain read of this file goes through, so a listed line's derived state cannot read a
    // stranger's home.
    const whenShelved = await cycleWhenShelved(root, { homeDir: io.homeDir, cycle: String(cycle.id) });
    const state = cycleDerivedState(cycle, nodes, whenShelved);
    lines.push(
      `${String(cycle.id).padEnd(22)} ${String(cycle.title ?? '?').padEnd(34)} ` +
        `${state.padEnd(12)} ${steps.padEnd(6)} ${node.padEnd(10)}`,
    );
  }
  return { stdout: lines.join('\n') };
});

export const cycleCurrentVerb = run("cycle current", async (call) => {
  const { superworker, root, io } = call;
  const cycles = await superworker.ledger.cycles.list();
  const { nodes } = await readNodeTable(recordPaths(root));
  const entries: Array<{ cycle: (typeof cycles)[number]; state: ReturnType<typeof cycleDerivedState> }> = [];
  for (const cycle of cycles) {
    const whenShelved = await cycleWhenShelved(root, { homeDir: io.homeDir, cycle: String(cycle.id) });
    const state = cycleDerivedState(cycle, nodes, whenShelved);
    if (state !== 'idle' && state !== 'archived') entries.push({ cycle, state });
  }
  if (entries.length === 0) return { stdout: 'No running cycles.' };
  const out: string[] = [];
  for (const { cycle, state } of entries) {
    const mark = state === 'running' ? '●' : '○';
    const policy = await superworker.ledger.cycles.policies(String(cycle.id));
    out.push(`${mark} ${cycle.id} — ${cycle.title ?? ''}  [${state}]`);
    out.push(
      `  Policy: ${policyLine(policy)}  ` +
        `Steps walked: ${(cycle.path ?? []).length}`,
    );
    const holding = Array.isArray(cycle.holding) ? cycle.holding : [];
    if (holding.length === 0) out.push('  Node: (none in hand)');
    for (const item of holding) out.push(`  Node: ${item.id}  (since ${item.since ?? '?'})`);
  }
  return { stdout: out.join('\n') };
});

export const cycleShowVerb = run("cycle show", async (call) => {
  const { positionals, superworker } = call;
  const [id, node] = positionals.map((words) => words[0]);
  const standing = await superworker.ledger.cycles.standing(id, node);
  const lines: string[] = [];
  if (standing.standing === 'holding') {
    lines.push(`cycle ${standing.cycle}: holding ${standing.node} since ${standing.since ?? '?'}`);
  } else if (standing.standing === 'walked' && standing.step !== undefined) {
    lines.push(
      `cycle ${standing.cycle}: walked ${standing.node} → ${standing.step.result} ` +
        `(${standing.step.started_at} .. ${standing.step.ended_at})`,
    );
  } else {
    lines.push(`cycle ${standing.cycle}: nothing about ${standing.node} (not in hand, not in the path)`);
  }
  if (standing.signal === null) {
    lines.push('  signal: (none)');
  } else {
    lines.push(`  signal: ${standing.signal.status}  ${standing.signal.summary}`);
    if (standing.signal.outputs !== null && Object.keys(standing.signal.outputs).length > 0) {
      lines.push(`  outputs: ${pyCompact(standing.signal.outputs)}`);
    }
  }
  return { stdout: lines.join('\n') };
});

/**
 * `hold`: the claim step. The nodes are the operand and the line is where they are held — without
 * `--cycle` the single active line is taken. The words are written in one record, so a batch lands
 * whole or not at all, and the answer is the line's hand after the write: the head as `CURRENT_NODE`
 * (the cell a dispatch would send first) and the rest as `HOLDING`.
 */
export const holdVerb = run("hold", async (call) => {
  const { values, positionals, superworker } = call;
  const nodes = (positionals[0] ?? []).filter((node) => node !== '');
  if (nodes.length === 0) {
    return refuse('hold names at least one node. Nothing was changed.', EXIT.refused);
  }
  let cycleId: string | undefined = values.cycle;
  if (cycleId === undefined) {
    const line = await superworker.ledger.cycles.current();
    if (line === null) {
      return refuse(
        `hold needs the line to put ${nodes.map(short).join(', ')} in hand, and no cycle is currently running. ` +
          'Name one with `--cycle <id>`, or read them with `cycle list`.',
        EXIT.refused,
      );
    }
    cycleId = String(line.id);
  }
  const record = await superworker.ledger.cycles.hold(cycleId, nodes);
  await noteRouteSession(call, cycleId);
  const holding = Array.isArray(record.holding) ? record.holding : [];
  const lines = holding.map((item, index) =>
    `${index === 0 ? 'CURRENT_NODE' : 'HOLDING   '}: ${cycleId} → ${item.id}`,
  );
  return { stdout: lines.join('\n') };
});

export const cycleCloseVerb = run("cycle close", async (call) => {
  const { values, positionals, superworker } = call;
  const [id, node] = positionals.map((words) => words[0]);
  const record = await superworker.ledger.cycles.close(id, { node, result: values.result });
  return {
    stdout: `NODE_CLOSED: ${id} → ${node} ${values.result} (path is now ${(record.path ?? []).length} step(s))`,
  };
});

/** `cycle retry`: the old ticket is taken down; with `--drop`, the claim too. */
export const cycleRetryVerb = run("cycle retry", async (call) => {
  const { values, positionals, superworker } = call;
  const [id, node] = positionals.map((words) => words[0]);
  await superworker.ledger.cycles.retry(id, node, {
    ...(values.drop === true ? { drop: true } : {}),
    ...(values.summary === undefined ? {} : { summary: values.summary }),
  });
  const ticket = superworker.locations.signal(String(id), String(node));
  return {
    stdout:
      values.drop === true
        ? `Signal dropped (no ticket left): ${ticket}`
        : `Signal cleared and rewritten as pending: ${ticket}`,
  };
});

/** `cycle preflight [id] [--json]`: read-only check of unfinished nodes by effective host. */
export const cyclePreflightVerb = run("cycle preflight", async (call) => {
  const { values, superworker } = call;
  const id = call.at(0);
  const report = await superworker.conductor.preflight({
    ...(id === undefined || id === '' ? {} : { cycle: id }),
  });
  if (values.json === true) {
    return {
      ...(report.ok ? {} : { code: EXIT.refused }),
      stdout: pyIndented(report),
    };
  }
  const lines: string[] = [`PREFLIGHT: ${report.cycle} [${report.status}]`];
  if (report.hosts.length === 0) {
    lines.push('  (no unfinished nodes in this cycle)');
  }
  for (const host of report.hosts) {
    lines.push(`  host ${host.host} (${host.nodes.length} unfinished node(s)):`);
    for (const check of host.checks) {
      lines.push(`    [${check.severity}] ${check.check}: ${check.summary}`);
      if (check.remediation !== undefined && check.remediation !== '') {
        lines.push(`      -> ${check.remediation}`);
      }
    }
  }
  return {
    ...(report.ok ? {} : { code: EXIT.refused }),
    stdout: lines.join('\n'),
  };
});
