/**
 * Generated file — do not edit.
 *
 * The instruction account's scope vocabulary as a type face: the union of the words
 * `npm run types` found in the plugin's own table
 * (`packages/superworker-core/plugins/instruction/tools/storage.mjs`, `VALID_SCOPES`) and wrote down here through
 * `tools/gen-instruction-scope-types.mjs`. One home, two readers: the host half reads that constant
 * at run time (`instruction-scopes.ts`) and this file states the same words to the compiler, so a
 * misspelt scope is refused where it is written instead of when the panel's write lands.
 *
 * Changing the plugin's table is what moves this file — run `npm run types` (or
 * `node tools/gen-instruction-scope-types.mjs`) after it, and
 * `tests/host-instruction-scopes.test.mjs` says so when this file was left behind.
 */
export type InstructionScope =
  | 'global'
  | 'cycle'
