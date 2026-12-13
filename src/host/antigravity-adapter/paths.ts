/**
 * Where the Antigravity app keeps its machine-local state under the home — the hub discovery
 * files, one project config per opened folder, the brain log trees, the `agentapi` CLI — and the
 * path helpers that spell those places for every road above.
 */
import { sep } from 'node:path'
/** Where the app drops its hub discovery files, under the machine's home. */
export const HUB_DIR_SEGMENTS = ['.gemini', 'antigravity', 'daemon'] as const

/** Where the app keeps one config file per project ever opened in it, under the machine's home. */
export const PROJECT_DIR_SEGMENTS = ['.gemini', 'config', 'projects'] as const

/** Where the app keeps one log tree per conversation ever run, under the machine's home. */
const BRAIN_DIR_SEGMENTS = ['.gemini', 'antigravity', 'brain'] as const

/** Where the app installs its `agentapi` CLI, under the machine's home. */
const CLI_DIR_SEGMENTS = ['.gemini', 'antigravity', 'bin'] as const

/** One conversation's brain transcript: the file the app writes every model step's token counts into. */
export function brainTranscriptPath(home: string, conversationId: string): string {
  return joinUnder(home, [...BRAIN_DIR_SEGMENTS, conversationId, '.system_generated', 'logs', 'transcript_full.jsonl'])
}

/** The app's own `agentapi` CLI, the one road a plain (non-sidecar) message can ride. */
export function agentCliPath(home: string): string {
  return joinUnder(home, [...CLI_DIR_SEGMENTS, process.platform === 'win32' ? 'agentapi.bat' : 'agentapi'])
}

/** Join segments under a base the way the platform spells paths. */
export function joinUnder(base: string, segments: readonly string[]): string {
  let path = base
  for (const segment of segments) path = `${path}${sep}${segment}`
  return path
}
