/**
 * The reading face of the settings view: how known keys are described (display name, caption,
 * control kind, the smallest number they take); the pages themselves grow out of the `config list`
 * reading, dropdown candidates included — those are the engine's own declaration, handed in with
 * the reading, and this side spells none of them.
 *
 * No JSX and no DOM here, so it can be measured standalone where no browser is installed. The tool
 * is the single source of settings keys, so this file does not declare "which keys the tool has":
 * every key in the reading gets a row — registered keys are described per this table, unregistered
 * ones show the key name directly with a text box; keys absent from the reading get no row here —
 * nothing is drawn for what does not exist.
 *
 * A page is read in one of two scopes, and the scope decides what the rows are: the project's own
 * defaults (`config list`) or the chain one line can see (`config list --cycle`). The frequent rows
 * stand first; the code kit stands together — its own knobs and the plugins that declare it their
 * parent, each grayed with its dependency word while the parent is off; the per-node review rounds
 * stand in a group of their own, apart from the drained-line acceptance the inspection block holds;
 * and everything a reader sets once at project birth — plus the enabled plugins' limits — folds into
 * an advanced block that starts closed. A plugin whose switch is off hides its limit row: nothing is
 * asked of a plugin that is not on.
 *
 * The names a row carries are dictionary KEYS, never the words themselves: which language they read
 * in is decided where the row is drawn, by the translator handed to {@link rowWords}.
 *
 * The parts stand under `config-rows/`, split by responsibility — scope (the shared vocabulary and
 * the dependency gates), plugin (the plugins a project can turn on), rows (the row shapes and the
 * known-key tables), readings (how one reading is read), pages (the page assembly), row-words (the
 * row words and the local host), routes (the route cells and their bound selections), picker (the
 * model catalogue and the effort levels) — and this file re-exports them whole, so the import path
 * stays true and the no-JSX no-DOM discipline holds for every part.
 */
export * from './config-rows/scope.ts'
export * from './config-rows/plugin.ts'
export * from './config-rows/rows.ts'
export * from './config-rows/readings.ts'
export * from './config-rows/pages.ts'
export * from './config-rows/row-words.ts'
export * from './config-rows/routes.ts'
export * from './config-rows/picker.ts'
export * from './config-rows/groups.ts'
