/**
 * The gateway's settings doors: the project, line, node and machine config
 * reads and writes, and the three preset gates.
 *
 * What gets read is the lines the words layer prints: values live on layers
 * the workspace file gateway cannot see whole, and only the words layer can
 * tell the effective value and which layer it came from — so every door asks
 * it instead of reading a file. Writes are ordinary `config set|unset` lines
 * through the shared landing pipeline; the key and value pass through
 * unfiltered for the engine to judge, and no allow-list is kept here. The
 * three preset gates share one policy: every line is attempted, and the preset
 * cell is the stretch's last word, not a step mid-way — a refusal names the
 * keys that already landed beside the ones the words layer refused, so a half
 * state is never silent.
 */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { effectiveGlobalStarterFields, STARTER_PRESETS, starterPresetStanding } from 'superworker-core'
import type { SuperworkerConfigReading } from '../project-config.ts'
import { declaredKnobs, parseConfigList, withDeclaredKnobs } from '../project-config.ts'
import { modelRoutesOf, type ModelRoute } from '../model-catalog.ts'
import { disabledPluginsOf } from '../settings-readers.ts'
import { recordRootOf } from '../seams.ts'
import { backfillProjectFieldsLines, backfillProjectPresetLines, runWords, starterPresetNamed } from '../write.ts'
import { landAll, landOne, landingRefused, writeLine } from './landing.ts'
import { rootArgumentGate, rootAt, resolvedGlobalRootOf, resolvedRootOf } from './roots.ts'
import type { GatewayCore } from './core.ts'
import type { RecordOutcome } from '../failure.ts'

/**
 * The `--host` argument guard, spelled once for the four unset doors: a value that is not there,
 * is null, or is the empty string names no host, and the line carries no flag; anything else rides
 * verbatim as `--host <value>` — the words layer judges it, as it judges every other word on the line.
 */
function hostFlagOf(host: string | undefined | null): readonly string[] {
  return host === undefined || host === null || host === '' ? [] : ['--host', host]
}

/**
 * The `--effort` argument guard, spelled once for the four set doors: an effort is bound to the
 * model route the value names, and only a non-empty word carries the flag — an absent or empty one
 * writes the bare route, which reads as the model at its own default effort. The words layer owns
 * every judgment about the flag (which knobs take it, what a lone effort is worth); this side only
 * spells it on the line.
 */
function effortFlagOf(effort: string | undefined): readonly string[] {
  return typeof effort === 'string' && effort.trim().length > 0 ? ['--effort', effort.trim()] : []
}

/**
 * The settings doors of one gateway instance, as one object of methods: the
 * shell class delegates each endpoint here, so a settings change lands in this
 * file and not in the assembly.
 */
export function settingsDoors(core: GatewayCore): {
  readConfig(sessionId: SessionId, workspaceRoot: string): Promise<SuperworkerConfigReading>
  setConfig(sessionId: SessionId, workspaceRoot: string, key: string, value: string, effort?: string): Promise<RecordOutcome>
  unsetConfig(sessionId: SessionId, workspaceRoot: string, key: string, host: string): Promise<RecordOutcome>
  readLineConfig(sessionId: SessionId, workspaceRoot: string, cycle: string): Promise<SuperworkerConfigReading>
  setLineConfig(sessionId: SessionId, workspaceRoot: string, cycle: string, key: string, value: string, effort?: string): Promise<RecordOutcome>
  unsetLineConfig(sessionId: SessionId, workspaceRoot: string, cycle: string, key: string, host: string): Promise<RecordOutcome>
  readNodeConfig(sessionId: SessionId, workspaceRoot: string, node: string): Promise<SuperworkerConfigReading>
  setNodeConfig(sessionId: SessionId, workspaceRoot: string, node: string, key: string, value: string, effort?: string): Promise<RecordOutcome>
  unsetNodeConfig(sessionId: SessionId, workspaceRoot: string, node: string, key: string, host: string): Promise<RecordOutcome>
  readGlobalConfig(sessionId: SessionId, workspaceRoot: string): Promise<SuperworkerConfigReading>
  setGlobalConfig(sessionId: SessionId, workspaceRoot: string, key: string, value: string, effort?: string): Promise<RecordOutcome>
  unsetGlobalConfig(sessionId: SessionId, workspaceRoot: string, key: string, host?: string): Promise<RecordOutcome>
  applyGlobalPreset(sessionId: SessionId, workspaceRoot: string, preset: string): Promise<RecordOutcome>
  resetGlobalConfig(sessionId: SessionId, workspaceRoot: string): Promise<RecordOutcome>
  backfillProjectPreset(sessionId: SessionId, workspaceRoot: string, preset: string): Promise<RecordOutcome>
} {
  return {
    /**
     * Read the project settings of the named workspace: the four lines the words layer prints —
     * values on three layers (factory defaults / global / project) — each entry carrying the
     * candidate words its key's declaration states, read off the engine here and handed along with
     * the reading. The reading also carries the project's starter-preset standing, read off the
     * engine's own judgment at the record-bearing tree — the same tree the printed lines answer
     * from, so the rows and the facts describe one config. The line door and the machine door carry
     * no such facts: neither names a project.
     *
     * The root is narrowed once at the boundary ({@link rootArgumentOf}): a non-string, non-absent
     * argument is refused before the words layer is asked — a refusal of the reading side itself,
     * which this reading answers by throwing, the way every read here answers an unusable read.
     */
    async readConfig(sessionId, workspaceRoot) {
      const root = await rootAt(core.ctx, sessionId, workspaceRoot, 'throw', resolvedRootOf)
      /* The two reads are independent: the rows come off the words layer, the facts off the engine's
       * own preset judgment — both at the tree this door answers from. */
      const routes = modelRoutesOf(core.ctx)
      const [reading, globalReading, preset] = await Promise.all([
        configReadingOf(core, root, ['config', 'list'], routes),
        configReadingOf(core, root, ['config', 'list', '--global'], routes),
        starterPresetStanding(recordRootOf(root)),
      ])
      return {
        ...reading,
        ...(globalReading.ok ? { globalEntries: globalReading.entries } : {}),
        preset,
      }
    },

    /**
     * Write one project setting. Always changes the project layer: no `--global`, since that layer
     * follows the user, while this panel cell edits what belongs to this workspace.
     *
     * There is no `--project <root>`: the words answer at the workspace root handed in, and
     * `config set`'s `--project` defaults to that root, so the landing spot is exact; besides, this
     * path builds its own argv and takes no raw line from a browser, so a Windows path needs neither
     * a gate nor quoting — it is one cell the engine reads, not a command line.
     *
     * The root is narrowed once at the boundary ({@link rootArgumentOf}), but this door does not
     * move to the record-bearing tree: the settings column is the one panel door that reads its own
     * boundary, kept as it is by this node's own terms.
     */
    async setConfig(sessionId, workspaceRoot, key, value, effort) {
      return writeLine(core, sessionId, workspaceRoot, ['config', 'set', key, value, ...effortFlagOf(effort)], (root) => root)
    },

    /**
     * Take one setting off this project's layer (`config unset`, no layer named): the entry is
     * dropped, the next layer of the chain shows through. The one way off for a number / integer /
     * word, and what a knob whose absence is a real reading needs — the model route is the one such
     * row on this page, and a route that cannot be dropped back to "the host's own default" would be
     * a one-way door.
     */
    async unsetConfig(sessionId, workspaceRoot, key, host) {
      return writeLine(core, sessionId, workspaceRoot, ['config', 'unset', key, ...hostFlagOf(host)], (root) => root)
    },

    /**
     * Read what one line can see: the chain named at that line (`config list --cycle`), so the
     * reading carries the line's own policies and every plugin knob that line may override, each
     * with the layer its value in force came from. Which keys those are is the declaration's call
     * and rides on the entries (`layers`); this side spells none of them. The line itself is the
     * engine's to judge: an id that is not on the record comes back as the tool's refusal, on the
     * same reading shape as a failed read here.
     */
    async readLineConfig(sessionId, workspaceRoot, cycle) {
      return configReadingOf(core, await rootAt(core.ctx, sessionId, workspaceRoot, 'throw', resolvedRootOf), ['config', 'list', '--cycle', cycle])
    },

    /** Write one setting onto one line's layer (`config set --cycle`): the line's own policies and the plugin knobs a line may override share this one door. */
    async setLineConfig(sessionId, workspaceRoot, cycle, key, value, effort) {
      return writeLine(core, sessionId, workspaceRoot, ['config', 'set', key, value, '--cycle', cycle, ...effortFlagOf(effort)], (root) => root)
    },

    /**
     * Take one setting off one line's layer (`config unset --cycle`): the entry is dropped, the
     * next layer of the chain shows through. The one way off for a number / integer / word, and the
     * way to clear a switch's line statement.
     */
    async unsetLineConfig(sessionId, workspaceRoot, cycle, key, host) {
      return writeLine(core, sessionId, workspaceRoot, ['config', 'unset', key, '--cycle', cycle, ...hostFlagOf(host)], (root) => root)
    },

    /**
     * Read what one node can see: the chain named at that node (`config list --node`), so the
     * reading carries the node's own overrides and every plugin knob a node may set, each with the
     * layer its value in force came from. The node itself is the engine's to judge: an id that is
     * not on the record's graph comes back as the tool's refusal, on the same reading shape as a
     * failed read here.
     */
    async readNodeConfig(sessionId, workspaceRoot, node) {
      return configReadingOf(core, await rootAt(core.ctx, sessionId, workspaceRoot, 'throw', resolvedRootOf), ['config', 'list', '--node', node])
    },

    /** Write one setting onto one node's layer (`config set --node`): the node's own overrides and the plugin knobs a node may set share this one door. */
    async setNodeConfig(sessionId, workspaceRoot, node, key, value, effort) {
      return writeLine(core, sessionId, workspaceRoot, ['config', 'set', key, value, '--node', node, ...effortFlagOf(effort)], (root) => root)
    },

    /**
     * Take one setting off one node's layer (`config unset --node`): the entry is dropped, the next
     * layer of the chain shows through. The one way off for a number / integer / word, and the way
     * to clear a node's own statement — the same reading the line door takes.
     */
    async unsetNodeConfig(sessionId, workspaceRoot, node, key, host) {
      return writeLine(core, sessionId, workspaceRoot, ['config', 'unset', key, '--node', node, ...hostFlagOf(host)], (root) => root)
    },

    /**
     * Read the machine layer alone (`config list --global`): the person's own defaults, before any
     * project states anything. The reading also carries the machine layer's own preset standing,
     * read off the engine's judgment the way the project door carries a project's. The read still
     * lands in a workspace: the words layer answers settings verbs only where a record directory
     * holds the plugins and the lock, so the caller's session resolves the root, exactly as the
     * project door does.
     *
     * The machine-layer listing is filtered by the panel's `disabledPlugins` switch, the same way a
     * project listing is: a key declared by a plugin switched off for this panel stays out of the
     * rows here. The reset (`resetGlobalConfig`) does not filter that way — it clears the whole
     * machine layer from an unfiltered `config list --global`, so a disabled plugin's historical
     * global keys are not shown here but are still cleared by the reset.
     */
    async readGlobalConfig(sessionId, workspaceRoot) {
      const root = await rootAt(core.ctx, sessionId, workspaceRoot, 'throw', resolvedGlobalRootOf)
      /* The two reads are independent: the rows come off the words layer, the machine's own preset
       * answer off the engine's judgment — one cell laid onto the reading, not a second door. */
      const [reading, standing] = await Promise.all([
        configReadingOf(core, root, ['config', 'list', '--global']),
        starterPresetStanding(root),
      ])
      return { ...reading, presetMode: standing.globalPreset }
    },

    /**
     * Write one setting onto the machine layer (`config set --global`): the layer that travels with
     * the person and the machine. The landing spot is the home directory's own file, judged by the
     * words layer; no project directory is required.
     */
    async setGlobalConfig(sessionId, workspaceRoot, key, value, effort) {
      const root = await rootAt(core.ctx, sessionId, workspaceRoot, 'code', resolvedGlobalRootOf)
      if (typeof root !== 'string') return root
      const argv = ['config', 'set', key, value, '--global', ...effortFlagOf(effort)]
      return landOne(core, root, argv)
    },

    /**
     * Take one setting off the machine layer (`config unset --global`). A host-keyed knob carries the
     * host, so the words layer's per-host take-off drops that entry alone — the machine layer's cell
     * is a table every harness writes its own row of, and a whole-cell clear would erase the others'.
     */
    async unsetGlobalConfig(sessionId, workspaceRoot, key, host) {
      const root = await rootAt(core.ctx, sessionId, workspaceRoot, 'code', resolvedGlobalRootOf)
      if (typeof root !== 'string') return root
      const argv = ['config', 'unset', key, '--global', ...hostFlagOf(host)]
      return landOne(core, root, argv)
    },

    /**
     * Apply a starter preset (`code` or `general`) onto the machine's global layer, writing all
     * preset fields (`code`, `node_review_rounds`, and `worktree_mode` for `general`) and unsetting
     * global `worktree_mode` when switching to `code`.
     *
     * The three preset gates share one policy: every field line is attempted, and the preset cell is
     * the stretch's last word, not a step mid-way — it lands only when every field did. A refusal
     * names the keys that already landed next to the ones the words layer refused, so a half state is
     * never silent.
     */
    async applyGlobalPreset(sessionId, workspaceRoot, preset) {
      const root = await rootAt(core.ctx, sessionId, workspaceRoot, 'code', resolvedGlobalRootOf)
      if (typeof root !== 'string') return root
      if (!starterPresetNamed(preset)) return { ok: false, code: 'arg-not-allowed', detail: 'preset' }
      /* The preset's fields are the engine's built-ins, so the panel's disabled plugins cannot take
         any of them out of the words layer's table — the set rides along the same way the reads ask
         for it, and changes nothing here. */
      const fields = Object.entries(STARTER_PRESETS[preset]).map(([key, value]) => ['config', 'set', key, String(value), '--global'] as const)
      const fieldsLanding = await landAll(core, root, fields, disabledPluginsOf(core.config))
      if (fieldsLanding.refused.length > 0) return landingRefused(core, root, fieldsLanding.landed, fieldsLanding.refused)
      const tail = [
        ['config', 'set', 'starter_preset', preset, '--global'] as const,
        ...(preset === 'code' ? [['config', 'unset', 'worktree_mode', '--global'] as const] : []),
      ]
      const tailLanding = await landAll(core, root, tail, disabledPluginsOf(core.config))
      if (tailLanding.refused.length > 0) {
        return landingRefused(core, root, [...fieldsLanding.landed, ...tailLanding.landed], tailLanding.refused)
      }
      core.pump.stir(root)
      const said = [fieldsLanding.said, tailLanding.said].filter((text) => text.length > 0)
      return { ok: true, text: said.join('\n') }
    },

    /**
     * Reset all machine-layer overrides back to factory defaults (`config unset <key> --global`
     * against the full declaration). The three preset gates share one policy: every key is attempted
     * and the per-key results collected, so a refusal names the keys whose unset landed beside the
     * ones the words layer refused — a half reset is never silent.
     *
     * The reset clears the whole machine layer by design, and **unfiltered** at both ends: its key
     * set is the unfiltered `config list --global` plus `starter_preset` (the panel's
     * `disabledPlugins` switch does not shrink it), and the unset lines run unfiltered too — a
     * disabled plugin's historical global configuration is still known to the words layer that way,
     * and is cleared with the rest. A filtered reset would refuse those keys as unknown and strand
     * the half it could not name.
     *
     * The reset is only as wide as its enumeration: a `config list --global` that fails names no key
     * set, so the reset refuses whole — clearing `starter_preset` alone and answering ok would be a
     * partial reset disguised as success.
     */
    async resetGlobalConfig(sessionId, workspaceRoot) {
      const root = await rootAt(core.ctx, sessionId, workspaceRoot, 'code', resolvedGlobalRootOf)
      if (typeof root !== 'string') return root
      const listed = await runWords(root, ['config', 'list', '--global'])
      if (!listed.ok) {
        return {
          ok: false,
          code: 'tool-refused',
          detail: `the machine layer could not be enumerated (${listed.detail ?? 'the words layer refused'}) — nothing was cleared`,
        }
      }
      const parsed = parseConfigList(listed.text)
      const keys = new Set<string>(['starter_preset'])
      for (const [key, entry] of Object.entries(parsed)) {
        if (entry.layer === 'global' || (entry.sources !== undefined && Object.values(entry.sources).includes('global'))) {
          keys.add(key)
        }
      }
      /* The sweep is unfiltered by design — see this door's own note above for why `undefined` is
         the honest argument here, and not a forgotten one. */
      const lines = [...keys].map((key) => ['config', 'unset', key, '--global'] as const)
      const landing = await landAll(core, root, lines, undefined)
      if (landing.refused.length > 0) return landingRefused(core, root, landing.landed, landing.refused)
      core.pump.stir(root)
      return { ok: true, text: landing.said }
    },

    /**
     * Land a starter preset's fields onto the project layer — the one-click backfill for a
     * workspace whose config predates the presets and states no explicit `code` setting. Each field
     * the preset names is written as an ordinary `config set` on the project layer, through the
     * engine's own words, at the record-bearing tree: the same tree the preset standing of the
     * project read reads, so the facts and the write describe one config.
     *
     * The three preset gates share one policy here too: every field line is attempted, and a refusal
     * names the fields that already landed beside the ones the words layer refused — a half backfill
     * is never silent.
     */
    async backfillProjectPreset(sessionId, workspaceRoot, preset) {
      /* The preset's own judgment keeps its place between the narrowing and the resolve, so an invalid
         preset still answers before anything is read of the session's side. */
      const gated = rootArgumentGate(workspaceRoot, 'code')
      if ('ok' in gated) return gated
      if (preset !== 'custom' && !starterPresetNamed(preset)) return { ok: false, code: 'arg-not-allowed', detail: 'preset' }
      const root = recordRootOf(await resolvedRootOf(core.ctx, sessionId, gated))
      const lines = preset === 'custom'
        ? backfillProjectFieldsLines(await effectiveGlobalStarterFields())
        : backfillProjectPresetLines(preset)
      const landing = await landAll(core, root, lines, disabledPluginsOf(core.config))
      if (landing.refused.length > 0) return landingRefused(core, root, landing.landed, landing.refused)
      core.pump.stir(root)
      return { ok: true, text: landing.said }
    },
  }
}

/**
 * One `config list` reading, off one root and one argv: the words layer is asked, and its answer is
 * either the reading or the refusal — the same two shapes, spelled once, for the doors that
 * read settings (this workspace's, one line's chain, one node's chain, the machine layer alone).
 *
 * Only the argv differs between them, and each door names its own; a fifth reader adds an argv, not
 * a fourth copy of this assembly.
 */
async function configReadingOf(
  core: GatewayCore,
  root: string,
  argv: readonly string[],
  prefetchedRoutes?: Promise<readonly ModelRoute[]>,
): Promise<SuperworkerConfigReading> {
  const disabled = disabledPluginsOf(core.config)
  const outcome = await runWords(root, argv, disabled)
  if (!outcome.ok) {
    return {
      workspaceRoot: root,
      ok: false,
      text: '',
      refusal: { code: outcome.code, ...(outcome.detail !== undefined ? { detail: outcome.detail } : {}) },
      entries: {},
    }
  }
  return {
    workspaceRoot: root,
    ok: true,
    text: outcome.text,
    refusal: null,
    entries: withDeclaredKnobs(parseConfigList(outcome.text), await declaredKnobs(disabled)),
    /* The live registry, not a declaration: the one knob that names a route offers what this host can
     * really open. Read here so every settings door carries it, the way they all carry `entries`. */
    routes: await (prefetchedRoutes ?? modelRoutesOf(core.ctx)),
  }
}
