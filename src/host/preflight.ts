/**
 * Explicit read-only host preflight for `cycle preflight`: checks host reachability, workspace
 * registration, and unattended execution policy only when invoked, never in the background.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { HostPreflightCheck, HostPreflightProbe } from 'superworker-core'
import { discoverHub, type HubDiscovery } from './antigravity-adapter/hub.ts'
import { defaultAntigravityDeps, type AntigravityDeps } from './antigravity-adapter/machine.ts'
import {
  conversationCommandPolicy,
  UNATTENDED_COMMAND_POLICIES,
  type CommandPolicyReading,
} from './antigravity-adapter/preflight.ts'
import { projectIdForRoot, type ProjectMapping } from './antigravity-adapter/project.ts'
import { discoverSidecar, type SidecarDiscovery } from './antigravity-adapter/sidecar.ts'
import { codexPreflight } from './codex-adapter.ts'
import { sessionSideOf } from './dsh-adapter.ts'
import { HOST_APPROVAL_REQUIRED, HOST_AUTH_FAILED, HOST_OFFLINE, HOST_WORKSPACE_UNREGISTERED } from './failure.ts'
import { messageOf } from './seams.ts'

export interface HostPreflightDeps {
  readonly sessionSide?: (ctx: Context) => ReturnType<typeof sessionSideOf>
  readonly antigravityDeps?: (ctx: Context) => AntigravityDeps
  readonly discoverSidecar?: (deps: AntigravityDeps) => Promise<SidecarDiscovery>
  readonly discoverHub?: (deps: AntigravityDeps) => Promise<HubDiscovery>
  readonly projectIdForRoot?: (deps: AntigravityDeps, workspaceRoot: string) => Promise<ProjectMapping>
  readonly conversationCommandPolicy?: (
    deps: AntigravityDeps,
    hub: { readonly httpPort: number; readonly csrfToken: string },
    conversationId: string,
  ) => Promise<CommandPolicyReading>
}

export function hostPreflightProbeOf(
  ctx: Context,
  _config?: unknown,
  overrides: HostPreflightDeps = {},
): HostPreflightProbe {
  const checkSessionSide = overrides.sessionSide ?? sessionSideOf
  const buildAgDeps = overrides.antigravityDeps ?? (() => defaultAntigravityDeps())
  const probeSidecar = overrides.discoverSidecar ?? discoverSidecar
  const probeHub = overrides.discoverHub ?? discoverHub
  const lookupProject = overrides.projectIdForRoot ?? projectIdForRoot
  const readPolicy = overrides.conversationCommandPolicy ?? conversationCommandPolicy

  return async (input) => {
    const { host, workspaceRoot, nodeIds } = input
    if (host === 'codex') return codexPreflight(input)
    if (host === 'dsh' || host === 'default') {
      const side = checkSessionSide(ctx)
      if ('code' in side) {
        return [
          {
            check: 'dsh-session-service',
            severity: 'block',
            summary: `DSH session service unavailable: ${side.detail ?? side.code}`,
            remediation: 'Ensure the DSH sessions and agents services are running in this host.',
          },
        ]
      }
      return [
        {
          check: 'dsh-ready',
          severity: 'ok',
          summary: `DSH session service ready (${nodeIds.length} unfinished node(s))`,
        },
      ]
    }

    if (host === 'antigravity') {
      const agDeps = buildAgDeps(ctx)
      const checks: HostPreflightCheck[] = []

      let sidecar: SidecarDiscovery | undefined
      try {
        sidecar = await probeSidecar(agDeps)
      } catch (error) {
        sidecar = { ok: false, code: 'no-sidecar', detail: messageOf(error) }
      }

      if (!sidecar.ok && sidecar.code === 'sidecar-unauthorized') {
        return [
          {
            check: HOST_AUTH_FAILED,
            severity: 'block',
            summary: `Antigravity sidecar rejected authentication: ${sidecar.detail}`,
            remediation: 'Restart Antigravity or refresh the antigravity-superworker sidecar discovery token.',
          },
        ]
      }

      let hub: HubDiscovery | undefined
      try {
        hub = await probeHub(agDeps)
      } catch (error) {
        hub = { ok: false, code: 'no-alive-hub', detail: messageOf(error) }
      }

      if (!sidecar.ok && !hub.ok) {
        return [
          {
            check: HOST_OFFLINE,
            severity: 'block',
            summary: `Antigravity is not reachable (${hub.detail})`,
            remediation: 'Launch Antigravity desktop app and open this workspace before starting the cycle.',
          },
        ]
      }

      if (!sidecar.ok && hub.ok) {
        const mapping = await lookupProject(agDeps, workspaceRoot)
        if (!mapping.ok) {
          checks.push({
            check: HOST_WORKSPACE_UNREGISTERED,
            severity: 'block',
            summary: `Antigravity has no registered project for ${workspaceRoot}: ${mapping.detail}`,
            remediation: 'Open this workspace folder once in Antigravity so its project mapping is created.',
          })
        }
      }

      if (hub.ok && hub.conversationIds.length > 0) {
        try {
          const policy = await readPolicy(agDeps, hub.hub, hub.conversationIds[0]!)
          if (policy.ok && policy.policy.trim().length > 0 && !policy.unattended) {
            checks.push({
              check: HOST_APPROVAL_REQUIRED,
              severity: 'warn',
              summary: `Antigravity commandExecutionPolicy is ${JSON.stringify(policy.policy)}, which may pause for manual command approval`,
              remediation: `Set Antigravity command execution policy to an unattended mode (${UNATTENDED_COMMAND_POLICIES.join(', ')}) for hands-free runs.`,
            })
          }
        } catch {
          // Policy reading is best-effort; unreadable metadata degrades silently here.
        }
      }

      if (!checks.some((check) => check.severity === 'block')) {
        const road = sidecar.ok ? 'sidecar' : 'hub'
        checks.unshift({
          check: 'antigravity-reachable',
          severity: 'ok',
          summary: `Antigravity reachable via ${road} (${nodeIds.length} unfinished node(s))`,
        })
      }

      return checks
    }

    return [
      {
        check: 'unknown-host',
        severity: 'block',
        summary: `DSH host has no adapter for "${host}"`,
        remediation: 'Choose "dsh", "antigravity" or "codex" for affected node(s).',
      },
    ]
  }
}
