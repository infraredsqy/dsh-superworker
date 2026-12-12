/**
 * The markers of the injected stylesheets in the document, plus the "mount" and "unmount" actions,
 * kept apart from the sheet bodies so unmounting needs only the markers. Mounting goes by the
 * marker, so once is enough regardless of which call mounted; a failed mount or an already-unmounted
 * sheet makes unmounting a no-op, not a throw.
 */

export const PANEL_STYLE_ID = 'dsh-superworker-panel-style'

export const SETTINGS_STYLE_ID = 'dsh-superworker-settings-style'

export function ensureStyleTag(id: string, css: string): void {
  try {
    if (document.getElementById(id) !== null) return
    const style = document.createElement('style')
    style.id = id
    style.textContent = css
    document.head.appendChild(style)
  } catch (error) {
    /* A sheet that fails to mount is still better than no panel: draw without styles. */
  }
}

export function dropStyleTag(id: string): void {
  try {
    document.getElementById(id)?.remove()
  } catch (error) {
    /* Unmount failures must not break unloading: there is more to restore after this point. */
  }
}