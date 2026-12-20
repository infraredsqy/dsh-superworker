/**
 * DSH-only plugin update check and navigation seam.
 *
 * Queries DSH's own `pluginManager` remote service (`listBundles` + `listVersions`) and opens the
 * native Plugins detail page via `pluginNavigation.openBundle`. Non-DSH hosts (such as the
 * standalone Antigravity build) never pass this source to `SuperworkerPanel`, so they carry no
 * dependency on DSH's plugin manager and render no update controls.
 */
import type { UpdateChannel } from '../../host/settings-fields.ts'
import { injectAt, report } from './context.ts'
import { serviceAt } from './data.ts'
import { createStore } from '../shared/store.ts'

export const PLUGIN_PACKAGE_NAME = 'dsh-superworker'
const CHECK_CACHE_TTL_MS = 5 * 60 * 1000

export interface PluginVersionEntry {
  readonly version: string
  readonly prerelease: boolean
  readonly bundle?: boolean | undefined
  readonly deprecated?: string | undefined
  readonly incompatible?: {
    readonly runtimeVersion?: string | undefined
    readonly requirements?: Readonly<Record<string, string>> | undefined
  } | undefined
}

export type PluginUpdateNotice =
  | { readonly kind: 'none' }
  | {
    readonly kind: 'available'
    readonly installed: string
    readonly target: string
    readonly prerelease: boolean
  }
  | {
    readonly kind: 'incompatible'
    readonly installed: string
    readonly target: string
    readonly prerelease: boolean
    readonly runtimeVersion?: string | undefined
    readonly requirements?: Readonly<Record<string, string>> | undefined
  }

export interface PluginUpdateSource {
  getSnapshot(): PluginUpdateSnapshot
  subscribe(listener: () => void): () => void
  ensureChecked(): void
  openPlugins(): void
}

export interface PluginUpdateSnapshot {
  readonly installed: string | null
  readonly versions: readonly PluginVersionEntry[]
}

const EMPTY_SNAPSHOT: PluginUpdateSnapshot = Object.freeze({ installed: null, versions: [] })

type StabilityTier = 'stable' | 'rc' | 'alpha'

/** The words the rc tier covers: the installed read and the candidate filter draw on one list so the two sides stay aligned. */
const RC_TIER_WORDS = ['rc', 'beta'] as const

/**
 * Whether a version carries one prerelease tier word: the word may carry its build count straight
 * on (`-rc1`, `-beta2`, `-alpha2`) or hand the rest to a dot (`-rc.1`), but it may not continue
 * into another word (`-rcnext`, `-alpha-test`) — that is a different identifier, not this tier.
 */
function hasTierWord(version: string, word: 'alpha' | 'beta' | 'rc'): boolean {
  return new RegExp(`-${word}(?![a-z-])`, 'i').test(version)
}

function tierOfChannel(channel: UpdateChannel, installed: string): StabilityTier {
  if (channel !== 'follow') return channel
  if (hasTierWord(installed, 'alpha')) return 'alpha'
  if (RC_TIER_WORDS.some((word) => hasTierWord(installed, word))) return 'rc'
  return 'stable'
}

function matchesTier(entry: PluginVersionEntry, tier: StabilityTier): boolean {
  if (!entry.prerelease) return true
  if (tier === 'stable') return false
  if (tier === 'rc') return RC_TIER_WORDS.some((word) => hasTierWord(entry.version, word))
  return true
}

/**
 * Pick the newest update candidate from `listVersions` for `channel`, preferring a version
 * compatible with the running DSH host and falling back to an incompatible notice only when no
 * compatible update exists on that channel.
 */
export function selectUpdateCandidate(
  installed: string | null,
  versions: readonly PluginVersionEntry[],
  channel: UpdateChannel,
): PluginUpdateNotice {
  if (installed === null || versions.length === 0) return { kind: 'none' }
  const tier = tierOfChannel(channel, installed)
  const eligible = versions.filter(
    (entry) => entry.bundle !== false && entry.deprecated === undefined && matchesTier(entry, tier),
  )
  const compatible = eligible.find((entry) => entry.incompatible === undefined)
  if (compatible !== undefined) {
    return {
      kind: 'available',
      installed,
      target: compatible.version,
      prerelease: compatible.prerelease,
    }
  }
  const incompatible = eligible.find((entry) => entry.incompatible !== undefined)
  if (incompatible !== undefined) {
    return {
      kind: 'incompatible',
      installed,
      target: incompatible.version,
      prerelease: incompatible.prerelease,
      ...(incompatible.incompatible?.runtimeVersion === undefined
        ? {}
        : { runtimeVersion: incompatible.incompatible.runtimeVersion }),
      ...(incompatible.incompatible?.requirements === undefined
        ? {}
        : { requirements: incompatible.incompatible.requirements }),
    }
  }
  return { kind: 'none' }
}

/** Format a compact requirement summary from `engines.dsh` / peer requirements for UI copy. */
export function formatRequirementSummary(requirements: Readonly<Record<string, string>> | undefined): string {
  if (requirements === undefined) return ''
  const dshReq = requirements['engines.dsh'] ?? requirements.dsh
  if (typeof dshReq === 'string' && dshReq.length > 0) return `DSH ${dshReq}`
  const entries = Object.entries(requirements)
  if (entries.length === 0) return ''
  return entries.map(([name, range]) => `${name} ${range}`).join(', ')
}

interface RemotePluginManager {
  listBundles?(args: { readonly names?: readonly string[] }): Promise<unknown>
  listVersions?(name: string, options?: Readonly<Record<string, unknown>>): Promise<unknown>
}

interface PluginNavigationFace {
  openBundle?(packageName: string): void
}

function unwrapRemote<T>(raw: unknown): T | null {
  if (typeof raw !== 'object' || raw === null) return null
  if ('ok' in raw) {
    const envelope = raw as { readonly ok: boolean; readonly value?: T }
    return envelope.ok && envelope.value !== undefined ? envelope.value : null
  }
  return raw as T
}

function pluginManagerOf(ctx: unknown): RemotePluginManager | undefined {
  /* Read the namespace as its own service: property access on `ctx.remote` is guarded by
   * Cordis and throws unless `remote.pluginManager` is injected, while `get` reads it
   * without requiring the declaration. */
  const pm = serviceAt(ctx, 'remote.pluginManager') as RemotePluginManager | undefined
  if (pm === undefined || typeof pm.listBundles !== 'function' || typeof pm.listVersions !== 'function') {
    return undefined
  }
  return pm
}

function pluginNavigationOf(ctx: unknown): PluginNavigationFace | undefined {
  const nav = serviceAt(ctx, 'pluginNavigation') as PluginNavigationFace | undefined
  if (nav === undefined || typeof nav.openBundle !== 'function') return undefined
  return nav
}

/**
 * Create a lazy, cached update source backed by DSH's `remote.pluginManager` and
 * `pluginNavigation`. Local `.tgz` (`file:`) and `link:` installations report `update !== 'registry'`
 * from `listBundles` and never trigger `listVersions` network lookups.
 */
export function createDshPluginUpdate(ctx: unknown): PluginUpdateSource {
  const store = createStore<PluginUpdateSnapshot>(EMPTY_SNAPSHOT)
  let pm = pluginManagerOf(ctx)
  let nav = pluginNavigationOf(ctx)
  let lastCheckedAt = 0
  let inFlight: Promise<void> | null = null

  const runCheck = async (): Promise<void> => {
    if (pm === undefined || typeof pm.listBundles !== 'function' || typeof pm.listVersions !== 'function') {
      return
    }
    try {
      const bundlesRaw = await pm.listBundles({ names: [PLUGIN_PACKAGE_NAME] })
      const bundles = unwrapRemote<readonly {
        readonly name?: string
        readonly version?: string
        readonly update?: string
      }[]>(bundlesRaw)
      const self = Array.isArray(bundles)
        ? bundles.find((item) => item?.name === PLUGIN_PACKAGE_NAME)
        : undefined
      /* Local tarballs (`file:*.tgz`), `link:` dev dependencies, and Git installs are not
       * registry-updatable; stop here so local development never incurs registry requests. */
      if (self === undefined || self.update !== 'registry' || typeof self.version !== 'string') {
        lastCheckedAt = Date.now()
        store.put(EMPTY_SNAPSHOT)
        return
      }
      const versionsRaw = await pm.listVersions(PLUGIN_PACKAGE_NAME, {})
      const listed = unwrapRemote<{
        readonly status?: string
        readonly installed?: string
        readonly versions?: readonly PluginVersionEntry[]
      }>(versionsRaw)
      lastCheckedAt = Date.now()
      if (listed === null || listed.status !== 'listed' || !Array.isArray(listed.versions)) {
        store.put(EMPTY_SNAPSHOT)
        return
      }
      store.put({
        installed: typeof listed.installed === 'string' ? listed.installed : self.version,
        versions: listed.versions,
      })
    } catch {
      /* Non-owner peers (such as LiveShare guests) or older DSH builds may refuse pluginManager
       * calls; degrade silently rather than surfacing noise in the work panel. */
      lastCheckedAt = Date.now()
    }
  }

  const ensureChecked = (): void => {
    if (pm === undefined || inFlight !== null) return
    if (lastCheckedAt > 0 && Date.now() - lastCheckedAt < CHECK_CACHE_TTL_MS) return
    inFlight = runCheck().finally(() => {
      inFlight = null
    })
  }

  if (pm === undefined) {
    injectAt(ctx, ['remote.pluginManager'], 'plugin update check did not attach to remote.pluginManager', (owner) => {
      const found = pluginManagerOf(owner)
      if (found === undefined) return
      pm = found
      if (store.watching > 0) ensureChecked()
    })
  }
  if (nav === undefined) {
    injectAt(ctx, ['pluginNavigation'], 'plugin update navigation did not attach', (owner) => {
      const found = pluginNavigationOf(owner)
      if (found !== undefined) nav = found
    })
  }

  return {
    getSnapshot: store.getSnapshot,
    subscribe: store.subscribe,
    ensureChecked,
    openPlugins() {
      if (nav === undefined) return
      try {
        nav.openBundle?.(PLUGIN_PACKAGE_NAME)
      } catch (error) {
        report('opening the plugin detail page did not go through', error)
      }
    },
  }
}
