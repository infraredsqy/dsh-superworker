/** The sheets injected at build time are assembled by `tools/build-client.mjs`; this only names
 * them. The product's whole joined sheet is the default of the first module; a sheet the manifest
 * marks `standalone` (the settings section, mounted outside the panel's page root) also ships as a
 * default of its own, under the module named after the sheet. */
declare module 'virtual:superworker-styles' {
  const css: string
  export default css
}

declare module 'virtual:superworker-settings-section' {
  const css: string
  export default css
}
