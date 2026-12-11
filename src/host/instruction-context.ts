/**
 * The injection point: the constraints in force in a session's workspace, carried into every step
 * through DSH's runtime-context channel.
 *
 * DSH's prompt service takes ordered dynamic contexts and materializes them as a durable user-role
 * snapshot; the agent loop appends a new snapshot only when the rendered text changes, and restores
 * it after compaction. That is exactly the shape this line needs: no prompt-section surgery (a
 * changed section would replace the first prompt node and void the prefix cache), no per-step
 * message of its own.
 *
 * **The words are the plugin's own.** The text is what the shipped `instruction` plugin answers to
 * `instruction list` — its default read, its own visibility and position rules, at that workspace
 * root and that session's own position. Nothing here re-spells the reader view: the host calls the
 * word through the same `answer()` seam the panel's writes and the agent-facing tool go through,
 * so a change to the plugin's answer is a change here, with no second copy to drift. Whether a
 * listing is held at all is judged by the plugin's own structured exit (`instruction list --json`,
 * the machine's view of the same read), never by matching the reader view's prose — a reworded or
 * localized listing still carries, and an empty-state answer still carries nothing.
 *
 * **Where "the record for this session" is, resolved by one function.** The word is asked with
 * `--project <root>`, which the words layer resolves through its own `projectRootOf`: a plain
 * directory answers itself, and a linked worktree's checkout leads back to the main tree that really
 * holds the account — the pipeline runs its work sessions in worktrees, and those are the sessions a
 * standing constraint has to reach. The record-presence gate below asks the shared record judgment
 * (`recordPresentAt` in `records.ts`) instead of keeping a second copy of the rule; asked of the raw
 * session root, it would silence exactly the worktree sessions this line exists for. In a plain
 * project root the flag changes nothing, so the text is byte for byte what `instruction list` prints
 * when run there.
 *
 * **The position the word is asked from is the session's own — or nobody's.** An instruction has two
 * levels — the project and one line — and a session's line is not written on the session anywhere:
 * what the record does say is which node the session works (its session notes, the `run` half the
 * opener writes at dispatch), and a node is held by one line. So the argv names the node (`--node`),
 * the plugin reads the line the node is in hand on, and the constraints bound to that line are what
 * the session gets. Two lines running side by side therefore hand their sessions two different
 * listings, not both lines' sentences to each. When no `run` note names the session — a consult, a
 * hand-opened session, a note this machine does not hold — no `--node` goes in, and the account
 * hands that session the globals alone: a working rule of one line is nobody else's business, and
 * the reader view that says so is the plugin's own judgment, stated here as the chosen fallback.
 * The globals reach an unattributed session only once it has actually run a verb of its own
 * ({@link markSuperworkerVerbRun}): a session that has never touched the pipeline carries not one
 * byte, however standing the constraints are — out of sight until the session walks in.
 *
 * **Four silences, and none of them is a box.** No record, a record whose entries cannot reach this
 * step, a record whose entries are all archived, and a host without the plugin each contribute
 * nothing at all — the reader view's own empty-state sentences are not injected, and no "暂无" is
 * written. With the switch off the contribution is the empty string too: not one byte.
 *
 * **The provider is synchronous, the read is not.** DSH asks a context provider for its text
 * synchronously, both at assembly and again at request admission (`refreshContext`), so this module
 * keeps the last text it computed per workspace root and hands that back. The fresh text is
 * computed at `system-prompt/assemble` — once per step, before the request — and written into that
 * assembly's own contribution, so the step that computes it is the step that carries it. A step
 * whose words did not change renders the same snapshot, which is what keeps the loop from appending
 * a duplicate.
 *
 * **The host's prompt service is optional.** Nothing here is a declared dependency: a deployment
 * without `systemPrompt` (a headless composition, an older host) registers nothing and the rest of
 * this half runs as it did. A failing word (no plugin installed, an unreadable record, a bad argv)
 * answers nothing rather than throwing into the assembly of somebody else's request.
 *
 * **A second contribution carries the workspace's preset standing.** When the project's explicit
 * starter-preset fields differ from the machine's current starter preset, the session is told so —
 * one fixed sentence, pure notice, no instruction of its own: the session already follows the
 * workspace's config, and the sentence only says which config rules it. The judgment is the
 * engine's own (`starterPresetStanding`, read at the record-bearing tree, the same tree the word
 * above is answered at); this half spells no comparison of its own and carries no preset table —
 * the facts come in structured, and the fixed sentence is the injection's whole vocabulary. The
 * sentence is agent-facing prose, not panel copy: it is never reworded, never localized here, and
 * never shown on the panel (the config page's difference notice is the client's own, spelled from
 * the structured facts the reading carries). When the facts say no difference, the contribution
 * renders to nothing — the snapshot joiner drops it, and no byte of it reaches the request.
 */
import { answer, open, starterPresetStanding } from 'superworker-core'
import type { StarterPresetStanding } from 'superworker-core'
import type { Context } from '@deepseek-ai/cordis'
import { BoundedMap, PER_ROOT_STATE_CAP } from './bounded-map.ts'
import { answerHandleOf } from './write.ts'
import { recordPresentAt } from './records.ts'
import { PANEL_PREF_FIELDS } from './settings-fields.ts'
import { agentIdOf, busOf, disabledPluginsOf, panelSwitchOn, promptContextPortOf, recordRootOf, workspaceRootOf } from './seams.ts'

/** The contribution's name: unique among the runtime contexts this host assembles. */
export const INSTRUCTION_CONTEXT_NAME = 'superworker:instructions'

/**
 * Where it sits among the contexts: after the working directory (`100`), the sandbox and approval
 * policies (`110`, `115`) and the delegation/team facts (`120`, `125`), and before the harness-source
 * and web-surface contexts (`200`, `210`). A fact about this workspace's standing constraints reads
 * with the workspace facts, not with the deployment's own.
 */
export const INSTRUCTION_CONTEXT_ORDER = 150

/**
 * The preset notice's name: unique among the runtime contexts this host assembles, and distinct from
 * the instruction listing's — two facts, two contributions, so one can change without re-rendering
 * the other's snapshot.
 */
export const PRESET_CONTEXT_NAME = 'superworker:preset-notice'

/**
 * Where the notice sits: just after the instruction listing, still among the workspace facts
 * (before the deployment surfaces at `200`). A fact about this workspace's config reads with the
 * workspace facts, and after the constraints it may qualify.
 */
export const PRESET_CONTEXT_ORDER = 155

/**
 * The one sentence the difference notice is, verbatim: this is the injection's whole text, never
 * reworded, never localized, never split. It is addressed to the session's agent, not to a panel
 * reader — panel wording is the client's business and stays out of this half.
 */
export const PRESET_DIFFERENCE_NOTICE =
  "Workspace preset fields differ from the global starter preset; this session follows the workspace's .superworker/config.json."

/**
 * The notice one preset standing is worth: the fixed sentence when the project's explicit preset
 * fields differ from the global starter preset, nothing when they do not. The judgment is the
 * engine's own structured fact — a field the project does not state differs too, which is exactly
 * the old-project shape the notice exists for — and this function only carries it.
 */
export function presetNoticeOf(standing: StarterPresetStanding): string {
  if (standing.configUnreadable) return ''
  return standing.differsFromGlobal ? PRESET_DIFFERENCE_NOTICE : ''
}

/**
 * The notice for one workspace root, read on the spot: the engine's standing judgment at the
 * record-bearing tree — a linked worktree's checkout led back to the main tree, the same record the
 * listing above reads. The read never throws (the engine's own tolerance: an absent, unreadable or
 * unparsable project config states nothing rather than refusing), and a caller that must not
 * disturb an assembly still brackets it in its own catch.
 */
export async function presetNoticeTextOf(root: string): Promise<string> {
  return presetNoticeOf(await starterPresetStanding(recordRootOf(root)))
}

/** The host's assembly waterfall: where a step's fresh text is computed and put in place. */
export const ASSEMBLE_EVENT = 'system-prompt/assemble'

/**
 * The listing decision rides the plugin's own machine mark, not its prose: the reader view carries
 * entries exactly when the same read through the structured exit (`--json`) answers a non-empty
 * array. Every empty answer of the same word is a sentence instead (`This project has no
 * instruction record at all.`, `No instruction is visible from this step.`, …), and those answer
 * `[]` — so the mark tells "there is a listing" from "there is nothing to carry" without this half
 * matching a word of the plugin's English. The plugin may reword or localize its listing; the
 * injection judges structure and stays.
 */
/** The word line the panel's instruction column and the tool answer with: the plugin's default read, with the cell in hand named so the line it belongs to is pinned. */
export function instructionListArgv(root: string, node?: string): readonly string[] {
  return node === undefined
    ? ['instruction', 'list', '--project', root]
    : ['instruction', 'list', '--project', root, '--node', node]
}

/** The same read through the machine's exit: the structured listing the mark is judged from. */
export function instructionListMarkArgv(root: string, node?: string): readonly string[] {
  return ['instruction', 'list', '--json', '--project', root, ...(node === undefined ? [] : ['--node', node])]
}

/** One word answer, as far as the text decision reads it. */
export interface WordAnswer {
  readonly code: number
  readonly stdout: string
}

/**
 * Whether one mark answer says a listing is held: the structured exit answered, and the array it
 * carried is not empty. This is the machine-judgeable fact — the plugin's own `--json` view of the
 * same read, not its prose. A refused word, and a stdout that is not a JSON array, mark nothing.
 */
export function instructionListingHeldBy(mark: WordAnswer): boolean {
  if (mark.code !== 0) return false
  try {
    const rows: unknown = JSON.parse(mark.stdout)
    return Array.isArray(rows) && rows.length > 0
  } catch {
    return false
  }
}

/**
 * The injected text of one word answer, admitted by the mark: the reader view itself, or nothing.
 *
 * `view` is the plain read; `mark` and `recheck` bracket it — the structured exit run before and
 * after, spelling the same read. A failed answer on any side is nothing: the word is not installed
 * here (the plugin was moved away), or it refused. A mark that does not say a listing is held is
 * nothing too — the empty states (`This project has no instruction record at all.`, `No instruction
 * is visible from this step.`, …) are sentences about the absence of a record, and a snapshot
 * saying "there is no record" every step is a box drawn around nothing. And when the account moved
 * under the bracket (the two marks disagree), the view in between is nobody's snapshot: this step
 * carries nothing, and the next assembly reads again — that is what keeps a mid-read archive from
 * injecting the empty-state sentences, judged by structure, never by matching prose. What is left
 * is the listing, byte for byte, less the trailing newlines the context joiner supplies itself.
 */
export function instructionTextViewOf(view: WordAnswer, mark: WordAnswer, recheck: WordAnswer): string {
  if (mark.code !== 0 || view.code !== 0 || recheck.code !== 0) return ''
  if (!instructionListingHeldBy(mark) || mark.stdout !== recheck.stdout) return ''
  return view.stdout.replace(/[\r\n]+$/u, '')
}

/** The last text computed per session and its workspace root: what the synchronous provider hands back. The table stays bounded ({@link BoundedMap}) — a long host keeps meeting new (root, session) pairs, and a pair nobody asked for gives its seat up; the provider's own reads and the assembly's writes both touch their entry, so an entry still being carried is never the one evicted. */
const carried = new BoundedMap<string, string>(PER_ROOT_STATE_CAP)

/** The preset notice's own carried text, keyed the same way: two facts, two tables, so one eviction can never strand the other's entry. */
const presetCarried = new BoundedMap<string, string>(PER_ROOT_STATE_CAP)

/** One carried entry's key: the workspace root and the session that asked — two sessions in one root work two nodes and carry two listings. */
const carriedKeyOf = (root: string, id: string): string => `${root}\u0000${id}`

/**
 * The sessions that have actually run a superworker verb through the agent-facing tool, in this
 * process. The globals of the account reach a session with no line of its own only from its first
 * real verb on — before that, not one byte: a session that has never touched the pipeline carries
 * no standing constraints at all. Help pages and the index are reading, not arriving; the tool side
 * decides which calls count and calls this for them. The table stays bounded ({@link BoundedMap}) —
 * a long host keeps meeting new sessions, and a session nobody injects for any more gives its seat
 * up; a seat given away simply returns the session to silence, which is the state it started in.
 */
const verbRunSessions = new BoundedMap<string, true>(PER_ROOT_STATE_CAP)

/**
 * Record that the named session has run a real verb. Called from the tool's execute path, where the
 * calling session's id is in hand; a call without an identity marks nothing (the tool refuses those
 * before any word runs).
 */
export function markSuperworkerVerbRun(sessionId: string): void {
  if (sessionId !== '') verbRunSessions.set(sessionId, true)
}

/** Whether the named session has run a verb here: the gate the unattributed read passes through. */
function verbRunBy(sessionId: string | undefined): boolean {
  return sessionId !== undefined && verbRunSessions.get(sessionId) === true
}

/**
 * Which node the named session is this line's worker on, read out of the record's own session
 * notes — the one attribution the record keeps, and the `run` half alone: the opener notes the
 * session it minted under its node, and that dispatch claim is the whole fact. A session the
 * engine noted as a node's birth conversation (`discussion`) claims nothing — creating or talking
 * about a node is not working it. A session claimed by exactly one node names a position; a
 * session two nodes claim, or no node claims, answers `undefined`.
 *
 * @param accountRoot - The resolved root the record sits in (a worktree checkout already led back
 *   to its main tree).
 */
async function nodeOfSession(accountRoot: string, sessionId: string): Promise<string | undefined> {
  let rows
  try {
    rows = await open(accountRoot).sessions.list()
  } catch {
    /* An unreadable record attributes nothing: the caller falls back explicitly. */
    return undefined
  }
  const claiming = rows
    .filter((row) => row.note.run.some((entry) => entry.session === sessionId))
    .map((row) => row.node)
  return claiming.length === 1 ? claiming[0] : undefined
}

/**
 * The text to carry for one workspace root, read on the spot.
 *
 * Throws only what the words layer throws; a caller that must not disturb an assembly catches it.
 * The listing decision is made by bracketing the view with the machine mark (see
 * {@link instructionTextViewOf}): three in-process reads, and the account standing still between
 * the marks is what admits the bytes in between.
 * @param root - The session's workspace root.
 * @param sessionId - The session asking; when named, the word is asked with the cell that session
 *   works (the record's `run` notes are the one attribution), so two lines running side by side
 *   hand their sessions two different listings. A session no `run` note names stands on no line:
 *   the word is asked with no position, the account answers the globals alone — and until that
 *   session has run a real verb here ({@link markSuperworkerVerbRun}), not one byte is carried at
 *   all. Naming nothing keeps the position rule in the plugin's one place instead of guessing it
 *   here; the gate keeps even the globals out of a session that has never walked in.
 */
export async function instructionContextTextOf(
  root: string,
  sessionId?: string,
  disabledPlugins?: readonly string[],
): Promise<string> {
  const node = sessionId === undefined ? undefined : await nodeOfSession(recordRootOf(root), sessionId)
  if (node === undefined && !verbRunBy(sessionId)) return ''
  const mark = await answer(instructionListMarkArgv(root, node), answerHandleOf(root, undefined, disabledPlugins))
  if (!instructionListingHeldBy(mark)) return ''
  const view = await answer(instructionListArgv(root, node), answerHandleOf(root, undefined, disabledPlugins))
  const recheck = await answer(instructionListMarkArgv(root, node), answerHandleOf(root, undefined, disabledPlugins))
  return instructionTextViewOf(view, mark, recheck)
}

/**
 * Whether the panel switch is on: absent surface or absent field both read as on — the factory
 * default is "carry them". The reading itself is the one spelling this half states (`panelSwitchOn`
 * in `seams.ts`). Both contributions answer to this one switch: one switch, the workspace facts it
 * governs.
 */
function panelOn(config: unknown): boolean {
  return panelSwitchOn(config, PANEL_PREF_FIELDS.injectInstructions)
}

/** Whether the instruction listing specifically is carried: the panel switch, and the `instruction` plugin itself not disabled — the listing is the plugin's own word, the preset notice is not. */
function switchedOn(config: unknown): boolean {
  return panelOn(config) && !disabledPluginsOf(config).includes('instruction')
}

/** The session a step is asked for, as both the provider and the assembly listener read it: the agent's id, and the workspace root it lives in. */
function holderOf(ctx: Context, context: unknown): { readonly id: string; readonly root: string } | undefined {
  const agent = (typeof context === 'object' && context !== null ? context : {}) as { agent?: unknown }
  const proposed = agent.agent
  if (typeof proposed !== 'object' || proposed === null) return undefined
  const id = agentIdOf(proposed)
  if (id === undefined) return undefined
  /* Both sides of the assembly ask synchronously, so this is the seam's synchronous form: the live
   * session store, then the sandbox policy. The persisted header is never read for this door — a
   * disk read inside a context provider would be a stall per step, and a live agent always has a
   * header of its own. */
  const root = workspaceRootOf(ctx, { sessionId: id, synchronous: true })
  if (root === undefined) return undefined
  return { id, root }
}

/**
 * Whether the resolved project root carries a record directory at all: the cheap fact that says the
 * word has something to read. The judgment is the shared one (`recordPresentAt` in `records.ts`);
 * the legacy layer is not asked here (the caller's call, spelled): an unmigrated workspace holds no
 * record the word itself would open, so its gate answers the layout the word acts on, and the wake
 * — which must reach such a workspace for `migrate` — is the side that counts it.
 */
function recordPresent(root: string): boolean {
  return recordPresentAt(root, false)
}

/** The assembled contribution this module owns, as the patch below reads it. */
interface AssembledContexts {
  readonly contexts?: readonly { readonly name?: unknown; readonly text?: unknown }[]
}

/**
 * Lay one text on the named contribution of an assembly.
 *
 * Patching by name only: when the contribution is not in the assembly (no registered provider — the
 * host has switched optional runtime context off, or the service arrived after this line did), it is
 * left out rather than inserted at an order guessed from the other entries. An empty `text` stays in
 * place and renders to nothing: the snapshot joiner drops empty contributions by itself.
 */
function withNamedContextText(assembly: unknown, name: string, text: string): unknown {
  const held = (typeof assembly === 'object' && assembly !== null ? assembly : {}) as AssembledContexts
  const contexts = held.contexts
  if (!Array.isArray(contexts)) return assembly
  const at = contexts.findIndex((entry) => entry.name === name)
  if (at < 0) return assembly
  const patched = contexts.map((entry, index) => (index === at ? { ...entry, text } : entry))
  return { ...(assembly as object), contexts: patched }
}

/** The same assembly with this module's instruction contribution carrying `text`. */
export function withInstructionText(assembly: unknown, text: string): unknown {
  return withNamedContextText(assembly, INSTRUCTION_CONTEXT_NAME, text)
}

/** The same assembly with this module's preset-notice contribution carrying `text`; the instruction listing's text is untouched. */
export function withPresetNotice(assembly: unknown, text: string): unknown {
  return withNamedContextText(assembly, PRESET_CONTEXT_NAME, text)
}

/** Both contributions at once: the one patch an assembly step lands, so the two texts arrive in one commit. */
function withCarriedTexts(assembly: unknown, instructions: string, notice: string): unknown {
  return withPresetNotice(withInstructionText(assembly, instructions), notice)
}

/**
 * Install the injection: one registered contribution, and one assembly listener that keeps it
 * current.
 *
 * The providers hand back the text the previous assembly computed (and, for the very first step of a
 * session, nothing), the listener recomputes both texts for the step at hand and writes them into
 * that step's assembly, and the request admission that follows re-reads the providers — which now
 * hold exactly what the listener just wrote. One listener for both contributions: the two texts land
 * in one commit, so a step never carries one half of a pair the other half contradicts.
 *
 * @param ctx - The host context this line is applied to.
 * @param config - The line's resolved settings: the injection switch is read from it, per assembly.
 * @returns the disposer taking everything off; a no-op when the host carries no prompt service.
 */
export function installInstructionContext(ctx: Context, config?: unknown): () => void {
  const prompt = promptContextPortOf(ctx)
  if (prompt === undefined) return () => undefined

  /** What one carried table answers for the context in hand: the session and root's own text. */
  const carriedTextOf = (context: unknown, table: BoundedMap<string, string>): string => {
    const holder = holderOf(ctx, context)
    return holder === undefined ? '' : (table.get(carriedKeyOf(holder.root, holder.id)) ?? '')
  }

  const disposers: (() => void)[] = []
  try {
    disposers.push(prompt.context({
      name: INSTRUCTION_CONTEXT_NAME,
      order: INSTRUCTION_CONTEXT_ORDER,
      text: (context: unknown) => (switchedOn(config) ? carriedTextOf(context, carried) : ''),
    }))
    /* The notice is the panel switch's to silence, not the instruction plugin's: it is this
     * workspace's own fact, and a session without the plugin's listing still stands on a config
     * worth naming. */
    disposers.push(prompt.context({
      name: PRESET_CONTEXT_NAME,
      order: PRESET_CONTEXT_ORDER,
      text: (context: unknown) => (panelOn(config) ? carriedTextOf(context, presetCarried) : ''),
    }))
  } catch {
    /* A host that refuses a registration (a duplicate name, an assembly already in flight) has no
     * room for the pair; the panel and the tool are unaffected. Whatever landed is taken back: a
     * half-installed pair would carry one fact under a host that said no to both. */
    for (const off of disposers.splice(0)) {
      try {
        off()
      } catch {
        // A take-back that refuses leaves the host's registry to its own rules.
      }
    }
  }

  const bus = busOf(ctx)
  const offAssembly = bus === undefined
    ? undefined
    : bus.on(ASSEMBLE_EVENT, (_assembly: unknown, context: unknown, next: () => Promise<unknown>) => {
        const settled = next()
        if (!panelOn(config)) return settled.then((result) => withCarriedTexts(result, '', ''))
        const holder = holderOf(ctx, context)
        if (holder === undefined) return settled.then((result) => withCarriedTexts(result, '', ''))
        /* The record is looked for where the word would look: a linked worktree's checkout resolves to
         * the main tree that holds it. A workspace whose resolved project root has no record directory
         * at all has nothing to ask about — the word is not run and the entries are emptied, which is
         * the same answer at a lower price. Keyed by the session and its root, so two worktrees of one
         * main tree each carry their own reading, and two sessions in one root working two nodes each
         * carry their own node's listing. */
        const accountRoot = recordRootOf(holder.root)
        if (!recordPresent(accountRoot)) {
          carried.delete(carriedKeyOf(holder.root, holder.id))
          presetCarried.delete(carriedKeyOf(holder.root, holder.id))
          return settled.then((result) => withCarriedTexts(result, '', ''))
        }
        return settled.then(async (result) => {
          let text = ''
          try {
            text = await instructionContextTextOf(holder.root, holder.id, disabledPluginsOf(config))
          } catch {
            /* The word threw (an unreadable account, a broken argv): carry nothing this step rather
             * than break somebody else's request. */
            text = ''
          }
          let notice = ''
          try {
            notice = await presetNoticeTextOf(holder.root)
          } catch {
            /* Same manners: a standing read that somehow throws is a step with no notice, never a
             * broken request. */
            notice = ''
          }
          carried.set(carriedKeyOf(holder.root, holder.id), text)
          presetCarried.set(carriedKeyOf(holder.root, holder.id), notice)
          return withCarriedTexts(result, text, notice)
        })
      })

  return () => {
    try {
      if (typeof offAssembly === 'function') offAssembly()
    } finally {
      for (const off of disposers) {
        try {
          off()
        } catch {
          // A take-back that refuses leaves the host's registry to its own rules.
        }
      }
    }
  }
}