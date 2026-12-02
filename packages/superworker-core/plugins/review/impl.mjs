/**
 * The review plugin's own implementation: the judgement, plus the acceptance node's own body (the
 * round, the ceiling, the fork grounds, the body verbatim).
 *
 * The core loads this file **by path**, so it is a module of its own: it and the `plugin.json`
 * beside it (this plugin's declaration) are the two things in one folder, and beyond that it imports
 * nothing from this repository — everything it can touch is in the `ctx` handed to it
 * (`PluginContext`):
 *
 *     await ctx.knob(name)      the effective value of one knob down the whole chain
 *     ctx.nodesInsertedBy(id)   the ids of nodes still open (todo) that one dedupe identity inserted
 *     await ctx.base.declaration(import.meta.url)   this folder's own declaration, parsed by the engine
 *     await ctx.base.hostCapability(ctx.root)       the host's fork statement and where it lives
 *     await ctx.base.readRouteSession(ctx.root, id) this line's route-session anchor, through the seam
 *     ctx.root / ctx.cycle / ctx.dag / ctx.specPath
 *
 * The declaration this file works from is read through that one seam (`base.declaration`): the engine
 * owns "where a plugin's declaration is and what shape it must have", so this folder carries no reader
 * of its own — the same cell the sibling plugin folders take their own declarations from.
 *
 * **The timing is the drain.** The core asks `offer(ctx)` only when a line's subgraph is delivered,
 * nothing is held, and no close-time plugin inserted anything this round — the moment the line would
 * otherwise read as archived. The judgement, in order:
 *
 * 1. the line's kind: a `none` line is pure execution and stays silent unless the line itself states
 *    the switch on (its own `policies.review_auto === 'on'` — explicit, on the line record);
 * 2. the just-ended step (the last entry of the line's walked path): when it is one of this plugin's
 *    own review nodes, the work was judged and passed — the drain without a new insert **is** the
 *    archive, and the round ends here in silence;
 * 3. the ceiling (`max_review_rounds`): `unlimited` states no ceiling at all, `0` states that this
 *    line never runs a review round, and a chain that states no readable count is no line at all,
 *    so the drain stays silent — the same answer a `0` gives. A line that has already had its last
 *    allowed round archives the same way — the cap round itself was the last, and it was asked to
 *    pass or to shelve;
 * 4. the fork grounds: the acceptance rounds are dispatched by the host half from a live routing
 *    conversation (Fork, and from the second round a Compact first). Without a host that stated it
 *    can fork (its capability file) and without the line's route-session anchor, there is no ground
 *    to insert on: the plugin **lets the line archive** and raises — the raise is the one
 *    user-visible WARNING channel a plugin door has (`WARNING: plugin review failed: …`), so the skip
 *    is never silent. Both files are machine-local like the session files, both are read through the
 *    base (`hostCapability` / `readRouteSession`), and this folder spells neither `meta` nor a file
 *    name of its own: a landing that moves is one answer in the engine, not a silent loss here;
 * 5. otherwise one `mode: auto` review node is offered, deduped by this plugin's own name: while one
 *    review node is still open the subgraph cannot drain, so rounds run strictly one after another.
 *
 * `offer_preview` is the same function: the whole judgement reads, and never writes.
 */

// ── The declaration beside it ────────────────────────────────────────────────

/** The object shape of one declared entry; an entry that does not fit counts as an empty table (declaration problems are doctor's to report, this file only has to not throw). */
function objectOf(value) {
  return value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value)
    ? value
    : {};
}

// ── The one guard this judgement takes on its own line id ────────────────────
// The route-session anchor of a line is one file inside the record tree, so the id the seam is asked
// about has to be one file name. This is not a spelling of any landing (`base.readRouteSession` owns
// that): it is the plugin's own "does this id address anything at all".

/** A line id is one file name inside the record tree; anything else addresses nothing. */
function safeSegment(value) {
  return typeof value === 'string' && value.length > 0 && value !== '.' && value !== '..' &&
    !value.includes('/') && !value.includes('\\')
    ? value
    : null;
}

/**
 * The fork grounds of one line, or the reason there are none: the host must have stated it can fork
 * (`fork: true`), and the line must carry a route-session anchor with a session id in it. `null`
 * when both hold; the reason sentence names the piece that is missing (and where it was looked for,
 * as the base hands both locations back).
 */
async function forkGrounds(ctx, cycleId) {
  const host = await ctx.base.hostCapability(ctx.root);
  if (!host.fork) {
    return 'no host on this machine stated it can fork a review session from the routing ' +
      `conversation (${host.path} is absent or carries fork:false), so the review round has no ` +
      'ground to stand on';
  }
  const anchor = await ctx.base.readRouteSession(ctx.root, cycleId);
  if (anchor.session === null) {
    return `no route-session anchor is on record for this line (${anchor.path}), so ` +
      'the first review round has no routing conversation to fork from';
  }
  return null;
}

// ── The judgement ────────────────────────────────────────────────────────────

/** The insertion wanted right now, or `null`. */
export async function offer(ctx) {
  const decl = await ctx.base.declaration(import.meta.url);
  if (decl === null) return null;
  const identity = typeof decl.name === 'string' && decl.name !== '' ? decl.name : 'review';

  // The line's kind, as the record states it (absent and unknown read as the default `code`): a
  // `none` line is pure execution, unless the line itself states the switch on.
  const rawKind = ctx.cycle.kind;
  const kind = rawKind === 'art' || rawKind === 'doc' || rawKind === 'none' ? rawKind : 'code';
  const stated = objectOf(ctx.cycle.policies);
  if (kind === 'none' && stated.review_auto !== 'on') return null;

  // The just-ended step: the last entry of the line's own walked path. A line that never walked
  // anything has nothing to judge.
  const path = Array.isArray(ctx.cycle.path) ? ctx.cycle.path : [];
  const last = path.length > 0 ? path[path.length - 1] : null;
  const lastId = last !== null && last !== undefined && typeof last.node === 'string' ? last.node : '';
  if (lastId === '') return null;
  const lastNode = ctx.dag.nodes[lastId];
  if (lastNode === null || typeof lastNode !== 'object') return null;

  // A passed review round ends the job — the drain without a new insert is the archive.
  if (lastNode.inserted_by === identity) return null;

  // The rounds this line has already had: every review node colored into its subgraph, open ones
  // included (the open check below is the belt to the suspenders — a drain cannot fire while one
  // is open).
  const subgraph = Array.isArray(ctx.cycle.nodes) ? ctx.cycle.nodes : [];
  const rounds = subgraph.filter((id) => {
    const node = ctx.dag.nodes[id];
    return node !== null && typeof node === 'object' && node.inserted_by === identity;
  });
  if (ctx.nodesInsertedBy(identity).length > 0) return null;

  // The ceiling (`max_review_rounds`, a count): `unlimited` = none; `0` = the line never runs a
  // review round (the stated value "none of them", not an absence). A chain that states no readable
  // count is no line at all, and the answer is the `0` answer: the drain stays silent, exactly as
  // the other inspections stay silent when their line is unstated. Past the ceiling the line
  // archives — the cap round was the last. The count gate on the write side and the layer reading
  // stores exactly these spellings, so the three never alias one another.
  const cap = await ctx.knob('max_review_rounds');
  if (cap !== 'unlimited' && !(typeof cap === 'number' && Number.isInteger(cap) && cap >= 0)) return null;
  const ceiling = cap === 'unlimited' ? null : cap;
  if (ceiling !== null && rounds.length + 1 > ceiling) return null;

  // The fork grounds: without them the line archives, and the skip says so out loud (the raise is
  // the plugin door's one user-visible WARNING channel).
  const cycleId = safeSegment(ctx.cycle.id);
  if (cycleId === null) return null;
  const grounds = await forkGrounds(ctx, cycleId);
  if (grounds !== null) {
    throw new Error(
      `${grounds}; the line archives without an acceptance-review round ` +
        '(the `review_auto` switch off turns this skip silent)',
    );
  }

  const round = rounds.length + 1;
  const atCap = ceiling !== null && round >= ceiling;
  const previous = rounds[rounds.length - 1] ?? null;
  const hit = { round, atCap, capped: ceiling !== null, previous, cycleId };
  hit.title = title(hit, ctx.cycle);
  // What comes back is a function: the node's uuid decides where its body lands, and the uuid only
  // exists once the node does.
  hit.spec_of = (nodeId) => spec(hit, ctx.specPath(nodeId));
  return {
    title: hit.title,
    spec_of: hit.spec_of,
    why: `drained line ${cycleId}: acceptance review round ${round}` +
      (atCap ? ' (the last allowed round)' : ''),
    note:
      `Acceptance review round ${round} of cycle ${cycleId} ` +
      (atCap ? '(the last allowed round: it may add no node)' : '') +
      ' — the host dispatches it forked from the routing conversation' +
      (round >= 2 ? ' (from the previous round, compacted first)' : '') +
      '.',
  };
}

/**
 * The rehearsal of `offer`: this gate only reads (the records in the scene, the knob chain, the two
 * machine-local files), so the same question answers the same way on a rehearsal context. A
 * rehearsal's `ctx.run` refuses — this file never calls it.
 */
export const offer_preview = offer;

// ── The node's own body ──────────────────────────────────────────────────────

/** The node's title: which round, of which line — the trace a reader clicks back through. */
function title(hit, cycle) {
  const name = typeof cycle.title === 'string' && cycle.title !== '' ? cycle.title : hit.cycleId;
  return `Review round ${hit.round}: ${name}`;
}

/**
 * The generated spec: why this node exists, the scope of this one pass, which skill owns it, and how
 * done is counted — written by the tool, so the judgement stays mechanical and the node never hands
 * it back to the session that runs it.
 *
 * The fork itself is not this session's work: the host dispatches the round from the anchor (round 1
 * from the routing conversation, a later round from the previous round's session, compacted first);
 * the spec only tells the session which round it is walking and what its verdict may do to the line.
 */
function spec(hit, specPath) {
  const previous =
    hit.previous === null
      ? 'the routing conversation this line was born in (the host forks this round from its anchor)'
      : `the previous round's review session (node ${hit.previous}); its conclusions live in that ` +
        "node's report.md";
  const verdict =
    hit.atCap
      ? 'This is the **last allowed round**, and it may **not add any node** to the line — not a ' +
        'fix, not a follow-up, nothing. When the work passes: hand in `completed` and the line ' +
        'archives by itself. When a blocking defect remains: write the acceptance report into this ' +
        "node's own report.md (what blocks, where, what a person must decide) and hand in `failed` " +
        '— the node lands as not delivered, and the line stops here for a human to take over.'
      : 'When the work passes: hand in `completed` **without adding any node**, and the line ' +
        'archives by itself. When you find a defect: for a small, localized bug, dispatch a ' +
        'subagent to fix and verify it inside this round (do not edit code directly in this ' +
        'session); for larger defects, add follow-up node(s) to this line (`dag add <title> ' +
        '--cycle ' + hit.cycleId + '`, with `intention.md` / `spec.md` and dependencies — do ' +
        'not manually `hold` or `dispatch`), then hand this node in as `completed` so normal ' +
        'close-out (`advance`) dispatches them and the next drain inserts the next review round.';
  return (
    '# Acceptance review node (generated by the tool)\n' +
    "This node's spec is generated by a review plugin and copied verbatim; it says **why this " +
    'node was inserted**, **the scope of this one pass**, **how to do it**, and **the completion ' +
    'rule fixed from the start**.\n' +
    '\n' +
    '## Why this node was inserted\n' +
    '\n' +
    `- this is acceptance review round **${hit.round}** of line \`${hit.cycleId}\`: its whole ` +
    'subgraph just came back delivered, and before the line reads as archived the delivered work ' +
    'is judged against the routing intent — the goals and boundaries the planning conversation ' +
    'settled, not only each node\'s own spec.\n' +
    `- this round's session is **not opened fresh**: the host forks it from ${previous}` +
    (hit.round >= 2 ? ', compacting first so the round starts from the routing intent and the ' +
      'conclusions so far' : '') +
    '. That dispatch is the host half\'s job; nothing in this spec asks you to fork anything.\n' +
    (hit.capped === false
      ? '- no ceiling is in force (`max_review_rounds` is `unlimited`): review rounds repeat until ' +
        'the work passes, and every round may add follow-up nodes.\n'
      : hit.atCap
        ? `- the ceiling is in force: **${hit.round} of ${hit.round}** — this is the **last allowed round**.\n`
        : '- a ceiling may be in force (`max_review_rounds`); when this round is the last allowed ' +
          'one, the rule below forbids adding nodes.\n') +
    '\n' +
    '## Scope\n' +
    '\n' +
    '- **this pass does one thing only**: judge the line\'s delivered work as a whole — intent ' +
    'kept, boundaries respected, the pieces working together. No new features, no refactoring on ' +
    'the side, no cleanup the work did not ask for.\n' +
    '- this session carries long prior context from the routing conversation: delegate bulk ' +
    'investigation (reading code/diffs, checking node reports, running tests/probes) and any ' +
    'small localized fix to subagents; keep this session focused on judging against intent, ' +
    'writing the report, and deciding follow-up nodes.\n' +
    '- the line\'s own records are the evidence: each walked node\'s spec and report, and the ' +
    'delivered tree itself.\n' +
    '\n' +
    '## How to do it\n' +
    '\n' +
    `- \`method: sw-review\` (how to run it: \`<dshHome>/skills/sw-review/SKILL.md\`, the skill ` +
    'root this tree places into, `~/.dsh/skills` unless the deployment pins `DSH_HOME`)\n' +
    '\n' +
    '## Completion rule (mechanically judgeable)\n' +
    '\n' +
    `- ${verdict}\n` +
    '- a defect you cannot fix inside this round is exactly the case the rule names: it becomes a ' +
    'follow-up node (below the ceiling) or the acceptance report (at the ceiling) — never a ' +
    'silent pass.\n' +
    '\n' +
    '## Closing out\n' +
    '\n' +
    'Follow the "closing out" section of sw-conduct: get a freshly printed note form, then ' +
    'hand the ticket in -> `settle` the node -> commit and push. When you added follow-up nodes, ' +
    'the line carries on with them; when you did not, the line archives on this very close.\n' +
    `\n(this spec lands at: ${specPath})\n`
  );
}
