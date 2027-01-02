/**
 * The sheets that ship, in cascade order, each with the one layer class its selectors must lead
 * with. One list for every reader of the panel's styles: `build-client.mjs` joins it into the
 * artifact (the `standalone` ones excepted — those ship under their own module and go nowhere else),
 * `css-check.mjs` asks its questions over exactly these files in exactly this order — a sheet not on
 * this list does not ship, and a check run over any other set would answer questions about a page
 * that is never built.
 *
 * Order is load-bearing. The embedded sheet is a standalone document where it was drawn, and inside
 * the panel it competes with the main panel's sheets for the same element names (`.superworker-row` in the
 * detail pane, the main panel's own `.superworker-head`); it wins those by "same specificity, later in
 * order", so it follows the main panel's sheets here. The main panel's sheet order follows the layer
 * order a reader sees.
 */
export const SHEETS = [
  { sheet: 'tokens.css', root: '.superworker-page' },
  { sheet: 'main.css', root: '.superworker-page' },
  /* The overview's sheets, split by artifact and sharing one cascade slot: the stage and its
   * furniture, then the windows themselves, the cockpit, the drawer and the celebration — the
   * order below is the order the parts stood in when they were one sheet. */
  { sheet: 'overview/stage.css', root: '.superworker-page' },
  { sheet: 'overview/windows.css', root: '.superworker-page' },
  { sheet: 'overview/cockpit.css', root: '.superworker-page' },
  { sheet: 'overview/drawer.css', root: '.superworker-page' },
  { sheet: 'overview/celebration.css', root: '.superworker-page' },
  /* The map's sheets, split by artifact and sharing one cascade slot: the drawing itself (field,
   * wires, cards, the hold ring, the LOD tiers, the delivered end state), then the field's own
   * controls, the node inspector, and the flow skin — the order below is the order the parts stood
   * in when they were one sheet. */
  { sheet: 'map/drawing.css', root: '.superworker-page' },
  { sheet: 'map/controls.css', root: '.superworker-page' },
  { sheet: 'map/inspector.css', root: '.superworker-page' },
  { sheet: 'map/flow.css', root: '.superworker-page' },
  { sheet: 'board.css', root: '.superworker-page' },
  { sheet: 'detail.css', root: '.superworker-page' },
  { sheet: 'notes.css', root: '.superworker-page' },
  { sheet: 'spark.css', root: '.superworker-page' },
  { sheet: 'milestones.css', root: '.superworker-page' },
  { sheet: 'register.css', root: '.superworker-issue' },
  /* The config page's sheets, split by artifact and sharing one cascade slot: the page frame and
   * rows, the plugin modules, the mode picker, usage and adjustments, the settings catalog, the
   * node and line locators, then the narrow-container overrides — the order below is the order the
   * parts stood in when they were one sheet. */
  { sheet: 'config/shell.css', root: '.superworker-page' },
  { sheet: 'config/modules.css', root: '.superworker-page' },
  { sheet: 'config/mode.css', root: '.superworker-page' },
  { sheet: 'config/usage.css', root: '.superworker-page' },
  { sheet: 'config/catalog.css', root: '.superworker-page' },
  { sheet: 'config/locator.css', root: '.superworker-page' },
  { sheet: 'config/responsive.css', root: '.superworker-page' },
  /* The first-run tour is drawn last of the panel's own sheets: it is a card standing over the
   * page, not a part of it, and its classes are its own, so nothing below it competes. */
  { sheet: 'tour.css', root: '.superworker-page' },
  /* The panel's section inside DSH's settings is a page root of its own: it is drawn outside the
   * panel tree, so its rules lead with its own class. `standalone` marks a sheet whose module a slot
   * mounts by itself: it ships under that module and is **not** joined into the panel's product, so
   * the two can never put the same rules on one document. */
  { sheet: 'settings-section.css', root: '.superworker-settings-page', standalone: true },
]

/**
 * The layer classes those sheets lead their selectors with — the `root` column above, deduped, in
 * the same order. Both readers of this table take the set from here: `build-client.mjs` hands it to
 * its scoping check, `css-check.mjs` folds shipped selectors back to the page shape with it. A class
 * no sheet leads with is not a layer, so it is not a layer class; adding a sheet is the one move that
 * widens it.
 */
export const LAYER_CLASSES = [...new Set(SHEETS.map(({ root }) => root))]
