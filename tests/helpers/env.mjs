/* The one way the host-side tests pin the machine's two home switches, their values put back when
 * the case (or the file) is done. A test may not read the developer's own home: the engine's global
 * settings layer, the DSH skill root and the unified host-door directory all live under it.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Both names the host half and the engine read a home from. */
export const HOME_SWITCHES = ['SUPERWORKER_HOME_DIR', 'DSH_HOME']

/**
 * The dedicated overrides that move a door or a discovery file somewhere else. They are cleared for
 * the pinned stretch so a value exported in the developer's shell can never point a test at real
 * door files — the pinned homes are the only places a case reads or writes.
 */
const DOOR_OVERRIDES = ['SW_DOORS_DIR', 'SW_DSH_DOORS_DIR', 'SW_DSH_DOOR_FILE', 'SW_SIDECAR_DISCOVERY_FILE']

/**
 * The save/clear/restore stretch every env pin is: every name in `names` — and every door override,
 * so a value exported in the developer's shell can never point a test at real door files — is
 * saved, cleared, then `apply` lays the values the case wants, and `restore` puts the machine's own
 * values back whole. `pinTo` is the home-shaped half of it; a case pinning other switches (the
 * proxy words, extra home spellings such as `HOME`/`USERPROFILE`) calls this one directly.
 */
export function pinEnv(names, apply) {
  const held = [...names, ...DOOR_OVERRIDES]
  const previous = new Map(held.map((name) => [name, process.env[name]]))
  for (const name of held) delete process.env[name]
  apply?.()
  return () => {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}

/**
 * Point the home switches at `home` for the caller's stretch; `restore` puts every value the
 * machine had back. This is the half a case uses when it already made the directory itself (a case
 * that reads the same path from its own reading), `pinHome` is the half that makes one.
 */
export function pinTo(home, names = HOME_SWITCHES) {
  return pinEnv(names, () => {
    for (const name of names) process.env[name] = home
  })
}

/**
 * Point the home switches at a fresh temporary directory for the caller's stretch.
 *
 * `names` is which switches to pin — the machine layer's (`SUPERWORKER_HOME_DIR`), the DSH skill root's
 * (`DSH_HOME`), or both. Every value the machine had is handed back by `restore`, which also takes
 * the temporary home away: a file registers it with `test.after`, a case calls it in `finally`.
 */
export function pinHome(names = HOME_SWITCHES, prefix = 'superworker-home-') {
  const home = mkdtempSync(join(tmpdir(), prefix))
  /* `SUPERWORKER_HOME_DIR` is always pinned: the unified door directory hangs under it, so a case
   * that names only `DSH_HOME` would otherwise write its door file into the developer's own home. */
  const unpin = pinTo(home, [...new Set([...names, 'SUPERWORKER_HOME_DIR'])])
  const restore = () => {
    unpin()
    rmSync(home, { recursive: true, force: true })
  }
  return { home, restore }
}
