/**
 * Entry point of the host half's plugin: installs the `superworker` service on the
 * host, arms the wake that offers the agent-facing `superworker` tool to exactly the agents with a
 * reason to see it — a workspace holding a record directory the pipeline recognizes, a pipeline
 * skill load, or a `/sw-*` invocation — and carries the constraints in force in a session's
 * workspace into that session's runtime context, one step at a time (`instruction-context.ts`; an
 * optional contribution, off when no prompt service is mounted or the switch says so).
 *
 * It holds no data and caches nothing: every call resolves the workspace root
 * from the session identity on the spot. A process gateway is not in `inject`
 * and is never consulted: writes are answered in-process by the engine's words
 * layer, so the plugin never gets stuck pending installation.
 *
 * The export surface is only the things the plugin protocol requires
 * (`name` / `inject` / `apply` / `Config`) plus the gateway class itself: the
 * line is installed by DSH's plugin loader (mount point in
 * `cordis.patch.yml`), which reads only those; the other in-repo consumers
 * are `tests/host-plugin` and `tests/client-render`, which build a gateway over
 * a fake host context to drive the panel. Everything else is internal, each piece in its
 * own module; the browser half and tests import via deep paths, not through
 * the entry — names unused on the entry surface are not exported.
 */
import type { Context } from '@deepseek-ai/cordis'
/* The declaration merges for the services live on the package entries: they must stand on the Context type before `apply` installs the service. All type-only imports — nothing enters the runtime or the build output. */
import type {} from '@deepseek-ai/dsh-api-workspace-files'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-session'
import { Config } from './config.ts'
import { SuperworkerRecordsGateway } from './gateway.ts'
import { installInstructionContext } from './instruction-context.ts'
import { installInboundDoor } from './inbound-door.ts'
import { hostPreflightProbeOf } from './preflight.ts'
import { installSkillsProvider } from './skills/provider.ts'
import { installRelay, trackedExecutorOf } from './relay.ts'
import { effectOf } from './seams.ts'
import { disabledPluginsOf } from './settings-readers.ts'
import { installToolWake } from './wake.ts'
import type { SuperworkerRecords } from './contract.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The host half's record-reading service; the interface the browser half's cell needs. */
    superworker: SuperworkerRecords
  }
}

/** The plugin line's own name; DSH's plugin protocol identifies the line by it. */
export const name = 'superworker-records'

/** `apply` runs only once these are present; DSH's plugin protocol reads it before assembly. */
export const inject = ['workspaceFiles', 'sessions', 'sandboxPolicy', 'tools']

/**
 * This line's settings schema; DSH's plugin protocol uses it to build the
 * settings namespace. When the host lacks schemastery this is `undefined` —
 * DSH reads that as "no form" and the line takes no place in settings.
 */
export { Config }

/** The gateway class itself; `tests/host-plugin` and `tests/client-render` each build one over a fake host context to drive the panel. */
export { SuperworkerRecordsGateway }

/**
 * Installs `ctx.superworker`. The service unloads with the fiber this plugin lives on.
 *
 * The skills the shipped plugins carry are served to DSH's skill registry by a native provider
 * (`installSkillsProvider`), registered once when the line loads — per workspace: a lookup's `cwd`
 * decides which plugins' skills are in force there, and the session's `/` menu follows the
 * workspace's `code` standing and this line's `disabledPlugins` without a restart. No files are
 * written anywhere; the one disk action the switch takes is taking the old placement's recorded
 * files back out of `<dshHome>/skills` (`skills/legacy.ts`). The registration and its
 * invalidation triggers hang on this line's own fiber, so an unload takes them back.
 *
 * The tool wake's listeners live here too: `installToolWake` includes the agent-facing tool once,
 * into this line's own context, and adds it to the individual agents that have a reason to see it —
 * what that question reads, and why the set is per agent rather than per step, are `wake.ts`'s and
 * `agent-tools.ts`'s to say.
 *
 * @returns the skills install's own settled promise, so a caller (or a test) can wait for the
 * attempt to settle.
 */
export function apply(ctx: Context, config?: unknown): unknown {
  /* The provider registers synchronously during apply, before anything else: a session composed
   * the moment this line lands already reads a catalog that carries its skills. */
  const skills = installSkillsProvider(ctx, config)
  ctx.provide('superworker', new SuperworkerRecordsGateway(ctx, 'superworker', config, skills.afterConfigWrite))
  /* The dispatch relay's listeners live as long as this line does: the
   * disposer goes into a fiber effect, so an unload (or a reload) takes them
   * back instead of leaving a second trigger behind. A stand-in context
   * without `effect` keeps the listeners unowned — they die with it. */
  const relayOff = installRelay(ctx, config)
  /* The inbound door arms itself behind its own switch (open by factory — the settings field's
   * default; the door binds loopback only, mints its own token, and its requireExplicitModel rule
   * keeps an unnamed external open from spending this host's quota) and follows the same
   * lifecycle rule the relay does: the disposer rides a fiber effect, so an unload —
   * or a live switch flip — takes the listener and its discovery file back. */
  const inboundDoor = installInboundDoor(ctx, config)
  /* The tool's wake is armed with the opener seam this line tracks its own
   * sessions with, so a session opened from a tool call is as real to the
   * trigger as one the panel's button opened. */
  const wakeOff = installToolWake({
    ctx,
    executorOf: (sessionId, root, feedback) => trackedExecutorOf(ctx, sessionId, root, feedback),
    disabledPluginsOf: () => disabledPluginsOf(config),
    onConfigWrite: skills.afterConfigWrite,
    preflightHost: hostPreflightProbeOf(ctx, config),
  })
  const own = effectOf(ctx)
  own?.(() => relayOff, 'dsh-superworker: dispatch relay')
  own?.(() => inboundDoor.dispose, 'dsh-superworker: inbound door')
  own?.(() => wakeOff, 'dsh-superworker: tool wake')
  /* The injection: the standing constraints in force in a session's workspace, carried into every
   * step as runtime context. An optional contribution to the host's prompt service — a host without
   * it registers nothing, and the switch in this line's settings can silence it entirely. */
  const contextOff = installInstructionContext(ctx, config)
  own?.(() => contextOff, 'dsh-superworker: instruction context')
  own?.(() => skills.dispose, 'dsh-superworker: skills provider')
  return skills.settled
}
