/**
 * Where the Antigravity app keeps its machine-local state under the home — the hub discovery
 * files, one project config per opened folder, and the `agentapi` CLI — and the path helpers
 * that spell those places for the adapter's roads.
 */
import { sep } from 'node:path'
/** Where the app drops its hub discovery files, under the machine's home. */
export const HUB_DIR_SEGMENTS = ['.gemini', 'antigravity', 'daemon'] as const

/** Where the app keeps one config file per project ever opened in it, under the machine's home. */
export const PROJECT_DIR_SEGMENTS = ['.gemini', 'config', 'projects'] as const

/** Where the app installs its `agentapi` CLI, under the machine's home. */
const CLI_DIR_SEGMENTS = ['.gemini', 'antigravity', 'bin'] as const

/** The app's own `agentapi` CLI, the road the preflight reads conversation metadata through. */
export function agentCliPath(home: string): string {
  return joinUnder(home, [...CLI_DIR_SEGMENTS, process.platform === 'win32' ? 'agentapi.bat' : 'agentapi'])
}

/** Join segments under a base the way the platform spells paths. */
export function joinUnder(base: string, segments: readonly string[]): string {
  let path = base
  for (const segment of segments) path = `${path}${sep}${segment}`
  return path
}
