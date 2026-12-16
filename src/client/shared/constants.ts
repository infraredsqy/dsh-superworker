/**
 * Shared word keys used across the client.
 *
 * Each phrase is named once: the five node-following cells say the same thing, so they share one key
 * and look it up through the same translator.
 */
import type { WordKey } from '../locales/index.ts'

/** Shown in each of the five node-following cells when this workspace has no node record yet. */
export const NOT_ENABLED_WORD: WordKey = 'panel.not-enabled'

/**
 * The two standing skills, spelled exactly as a session is opened with them: the route door and the
 * conduct door each start one session whose first word is one of these, so every corner, tour screen
 * and capability row reads the invocation from here rather than spelling its own copy.
 */
export const ROUTE_SKILL = '/sw-route'
export const CONDUCT_SKILL = '/sw-conduct'

/**
 * How long a settings-backed write may keep its controls pending before the surface treats it as a
 * failure. The underlying write is not cancelled: a later confirmation still paints the new value.
 */
export const WRITE_SETTLE_TIMEOUT_MS = 5_000
