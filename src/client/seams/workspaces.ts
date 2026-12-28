/**
 * The candidate list for the workspace selector at the top of the panel: DSH's own workspace list.
 *
 * Superworker does not care which session DSH currently shows in the center column — all
 * workspaces are openable to it. This layer only reads that list into a snapshot, works out which
 * workspace a session falls into, and hands back an empty list when there is no list. The list
 * itself belongs to DSH's `workspaces` service: no caching, no copying here.
 */
import { serviceAt } from './data.ts'

export interface WorkspaceChoice {
  readonly workspaceId: string
  /** The workspace's absolute path: the root used when reading records. */
  readonly path: string
  /** The name shown in the dropdown: DSH's own title. */
  readonly title: string
  readonly sessionIds: readonly string[]
}

export interface WorkspaceSnapshot {
  /** Workspaces in DSH's own order. */
  readonly items: readonly WorkspaceChoice[]
  /** Optional host default when the panel has no matching source session. */
  readonly defaultWorkspaceId?: string | undefined
}

/**
 * The gateway to DSH's workspace list.
 *
 * Creating, renaming, and deleting are the business of the host's own sidebar.
 */
export interface WorkspaceSource {
  getSnapshot(): WorkspaceSnapshot
  subscribe(listener: () => void): () => void
  onPick?(workspaceId: string): void
}

/**
 * An empty list, held to one object: once `getSnapshot` hands a snapshot to React, an unchanged
 * list must yield the same reference every time — a fresh one each read would make React think it
 * keeps changing. Deployments without a workspace list share this one.
 */
const EMPTY: WorkspaceSnapshot = { items: [] }

/** The gateway used when this deployment has no workspace list: the list stays empty and nobody subscribes. */
export const NO_WORKSPACES: WorkspaceSource = {
  getSnapshot: () => EMPTY,
  subscribe: () => () => undefined,
}

/**
 * Take DSH's workspace list from the context.
 *
 * If it cannot be fetched, it cannot be fetched: the panel simply shows no selector and keeps
 * reading the current session's own workspace. This layer does not throw.
 */
export function workspacesAt(owner: unknown): WorkspaceSource | undefined {
  const service = serviceAt(owner, 'workspaces')
  const list = service?.list
  if (typeof list !== 'object' || list === null) return undefined
  const held = list as { readonly getSnapshot?: unknown; readonly subscribe?: unknown }
  if (typeof held.getSnapshot !== 'function' || typeof held.subscribe !== 'function') return undefined
  return list as WorkspaceSource
}

/**
 * Which workspace a session falls into: a DSH sidebar group — the session's id in some workspace's
 * `sessionIds`, else ungrouped (DSH reads it the same way). The name says workspace, not the
 * model's "bucket" (a node's own state, `bucketOf`): one name for two readings is a collision.
 */
export function workspaceOf(
  items: readonly WorkspaceChoice[],
  sessionId: string | undefined,
): WorkspaceChoice | undefined {
  if (sessionId === undefined || sessionId.length === 0) return undefined
  return items.find((item) => item.sessionIds.includes(sessionId))
}
