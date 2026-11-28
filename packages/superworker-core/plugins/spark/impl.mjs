/**
 * The spark plugin's implementation: the one entry point its declaration names.
 *
 * This folder owns one record — `.superworker/sparks.json` — and one word of the command surface,
 * `spark`, with the four verbs the pool has. The declaration states the word and the files, and
 * states neither timing nor action: a plugin with only commands occupies no cell (the spared branch
 * of `declarationProblems` in `src/plugins/declare.ts`), so there is no close-time door here to ask.
 * A spark never enters the graph, and nothing in this folder writes `ideas.json`.
 *
 * The verb surface lives in `tools/commands.mjs` and the record layer in `tools/storage.mjs`, both
 * beside this file and both loaded by the host by path.
 */
import { main as runCommand } from './tools/commands.mjs';

/**
 * `spark …`: this folder's own command surface. The host hands the rest of the line over
 * (`keep_name: false` takes the word off), with the project root in `ctx.root` and the engine's
 * record base in `ctx.base`.
 */
export async function main(argv, ctx) {
  return runCommand(argv, ctx);
}
