/**
 * The workspace-to-project mapping: a dispatch opens a session bound to an Antigravity project, and
 * the project is the deepest folder under the app's project configs that holds the workspace root —
 * a root no project claims is a refusal that names the one fix.
 */
import { resolve as nodeResolve, sep } from 'node:path'
import type { AntigravityDeps } from './machine.ts'
import { PROJECT_DIR_SEGMENTS, joinUnder } from './paths.ts'
import { asText, messageOf } from './reading.ts'
/** One project config's mapping candidate: the project id, its name when the config says one, and its folder. */
interface ProjectFolder {
  readonly projectId: string
  readonly folder: string
}

export type ProjectMapping =
  | { readonly ok: true; readonly projectId: string }
  | { readonly ok: false; readonly code: 'project-not-mapped'; readonly detail: string }

/**
 * Map the workspace root to an Antigravity project id by containment: a project config counts only
 * through `gitFolder.folderUri`, and the deepest folder holding the root wins — the worktree a
 * dispatch opens sits inside its main checkout, so the checkout's own project is the answer. A
 * folder the app has never had open has no config, no id, and no guess to fall back on: the
 * refusal says so and names the one fix.
 */
export async function projectIdForRoot(deps: AntigravityDeps, workspaceRoot: string): Promise<ProjectMapping> {
  const dir = joinUnder(deps.homedir(), [...PROJECT_DIR_SEGMENTS])
  const rootKey = folderKey(workspaceRoot)
  const claimed: ProjectFolder[] = []
  let configs = 0
  let gitFolders = 0
  let names: string[]
  try {
    names = await deps.readdir(dir)
  } catch (error) {
    return {
      ok: false,
      code: 'project-not-mapped',
      detail: `no Antigravity project maps ${workspaceRoot}: the project config directory ${dir} does not exist (${messageOf(error)}) — open the folder in the Antigravity app once, then dispatch again`,
    }
  }
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(await deps.readText(joinUnder(dir, [name]))) as Record<string, unknown>
    } catch {
      continue
    }
    configs += 1
    const id = asText(parsed['id']) ?? name.slice(0, -'.json'.length)
    const resources = parsed['projectResources'] as { resources?: unknown } | undefined
    if (!Array.isArray(resources?.resources)) continue
    for (const resource of resources.resources) {
      const gitFolder = resource as { gitFolder?: { folderUri?: unknown } } | null | undefined
      const folderUri = asText(gitFolder?.gitFolder?.folderUri)
      if (folderUri === undefined) continue
      gitFolders += 1
      const folder = folderKey(folderUri)
      if (folder.length > 0 && folderHolds(folder, rootKey)) claimed.push({ projectId: id, folder })
    }
  }
  /* Deepest folder wins: sorting by key length puts the most specific claim first, and equal keys
   * stay deterministic through the project id. */
  claimed.sort((first, second) => second.folder.length - first.folder.length || first.projectId.localeCompare(second.projectId))
  const winner = claimed[0]
  if (winner !== undefined) return { ok: true, projectId: winner.projectId }
  return {
    ok: false,
    code: 'project-not-mapped',
    detail:
      `no Antigravity project maps ${workspaceRoot}: ${configs} project config(s) under ${dir}, ${gitFolders} carrying a gitFolder.folderUri, none containing it` +
      ' — open the folder in the Antigravity app once, then dispatch again',
  }
}

/** One folder's comparison key: file URIs decoded, drive-colon spellings flattened, separators native, case folded where the platform folds case. */
function folderKey(value: string): string {
  let text = value.trim()
  if (text.toLowerCase().startsWith('file://')) text = text.slice('file://'.length)
  try {
    text = decodeURIComponent(text)
  } catch {
    /* A malformed percent escape stays as written: still a usable plain path below. */
  }
  /* `file:///c%3A/...` decodes to `/c:/...` — the slash before a drive letter is URI furniture, not path. */
  const driveForm = /^\/([A-Za-z]:\/)/.exec(text)
  if (driveForm !== null) text = text.slice(1)
  const resolved = nodeResolve(text)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** Whether `folder` is the root itself or an ancestor of it. */
function folderHolds(folder: string, root: string): boolean {
  return root === folder || root.startsWith(folder + sep)
}
