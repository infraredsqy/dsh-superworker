/**
 * The words a row and a scope's empty state read, per host flavor, and the one host this panel
 * itself serves (`LOCAL_HOST`).
 */
import type { PanelHost } from '../../views/notice.tsx'
import type { Translate } from '../../seams/locale.ts'
import type { WordKey } from '../../locales/index.ts'
import type { ConfigRow } from './rows.ts'
import type { ConfigScope } from './scope.ts'
/**
 * The two words one row prints, in the reader's language.
 *
 * The translator comes in as the first argument rather than being reached for, so a caller can hand
 * in whichever language is in force; see `words.ts` for the same discipline.
 *
 * An unregistered key has no name of its own to translate: its name is the key itself, which is a
 * word out of the records and reads the same in every language.
 * @param t - The translator for the language in force.
 * @param row - The row whose words are wanted.
 */
/** The project's model row is this machine's own: its sentence names the harness reading it. */
const PROJECT_MODEL_CAPTIONS: Readonly<Record<string, WordKey>> = {
  dsh: 'config.row.model.caption',
  antigravity: 'config.row.model.caption.antigravity',
  codex: 'config.row.model.caption.codex',
}

/** A line or node model row keeps "local" only while its target is the harness reading the panel. */
const LOCAL_LINE_MODEL_CAPTIONS: Readonly<Record<string, WordKey>> = {
  dsh: 'config.line.row.model.caption',
  antigravity: 'config.line.row.model.caption.antigravity',
  codex: 'config.line.row.model.caption.codex',
}

const LOCAL_NODE_MODEL_CAPTIONS: Readonly<Record<string, WordKey>> = {
  dsh: 'config.node.row.model.caption',
  antigravity: 'config.node.row.model.caption.antigravity',
  codex: 'config.node.row.model.caption.codex',
}

/** A row targeting another harness names that harness and never calls it local. */
const REMOTE_LINE_MODEL_CAPTIONS: Readonly<Record<string, WordKey>> = {
  dsh: 'config.line.row.model.caption.remote.dsh',
  antigravity: 'config.line.row.model.caption.remote.antigravity',
  codex: 'config.line.row.model.caption.remote.codex',
  other: 'config.line.row.model.caption.remote.other',
}

const REMOTE_NODE_MODEL_CAPTIONS: Readonly<Record<string, WordKey>> = {
  dsh: 'config.node.row.model.caption.remote.dsh',
  antigravity: 'config.node.row.model.caption.remote.antigravity',
  codex: 'config.node.row.model.caption.remote.codex',
  other: 'config.node.row.model.caption.remote.other',
}

/** A model row targeting another harness names that harness. */
const TARGET_MODEL_NAMES: Readonly<Record<string, WordKey>> = {
  dsh: 'config.model.target.dsh',
  antigravity: 'config.model.target.antigravity',
  codex: 'config.model.target.codex',
  other: 'config.model.target.other',
}

/** The empty word that carries the host's own name, per host: the panel's own default, never another harness's. */
const MODEL_ANTIGRAVITY_EMPTY_WORDS: Readonly<Partial<Record<WordKey, WordKey>>> = {
  'config.model.host-default': 'config.model.host-default.antigravity',
}

/**
 * The word a scope's empty state reads for one host: the chain below this layer, as that scope
 * spells it — and where the word carries a host's name, this panel's own. The host comes in as the
 * plain word it is on the wire (a paired `*_host` value may name any harness); only the known
 * harness gets a word of its own.
 */
export function emptyWordOf(scope: ConfigScope, host: string = LOCAL_HOST): WordKey {
  const base: WordKey = scope === 'node'
    ? 'config.node.model.inherit'
    : scope === 'line'
      ? 'config.model.inherit'
      : 'config.model.host-default'
  if (host === 'codex' && base === 'config.model.host-default') return 'config.model.host-default.codex'
  return host === 'antigravity' ? MODEL_ANTIGRAVITY_EMPTY_WORDS[base] ?? base : base
}

const ROW_ANTIGRAVITY_NOTICES: Readonly<Partial<Record<string, WordKey>>> = {
  review_auto: 'config.row.review_auto.host-notice.antigravity',
}

export function rowCapabilityNote(key: string, host: PanelHost = LOCAL_HOST): WordKey | undefined {
  return host === 'antigravity' ? ROW_ANTIGRAVITY_NOTICES[key] : undefined
}

/**
 * The words one row prints, in the reader's language. `host` is the harness reading the panel;
 * `targetHost` is the host whose entry a model row writes, which can be another harness. The
 * project's own model row stays this machine's; a line or node row speaks its target.
 */
export function rowWords(
  t: Translate,
  row: ConfigRow,
  host: PanelHost = LOCAL_HOST,
  targetHost: string = host,
): { readonly name: string; readonly caption: string } {
  let nameKey = row.name
  let captionKey = row.caption
  if (row.kind === 'model') {
    if (row.caption === 'config.row.model.caption') {
      captionKey = PROJECT_MODEL_CAPTIONS[host] ?? row.caption
    } else if (row.caption === 'config.line.row.model.caption') {
      if (targetHost === host) {
        captionKey = LOCAL_LINE_MODEL_CAPTIONS[targetHost] ?? captionKey
      } else {
        captionKey = REMOTE_LINE_MODEL_CAPTIONS[targetHost] ?? 'config.line.row.model.caption.remote.other'
        nameKey = TARGET_MODEL_NAMES[targetHost] ?? 'config.model.target.other'
      }
    } else if (row.caption === 'config.node.row.model.caption') {
      if (targetHost === host) {
        captionKey = LOCAL_NODE_MODEL_CAPTIONS[targetHost] ?? captionKey
      } else {
        captionKey = REMOTE_NODE_MODEL_CAPTIONS[targetHost] ?? 'config.node.row.model.caption.remote.other'
        nameKey = TARGET_MODEL_NAMES[targetHost] ?? 'config.model.target.other'
      }
    }
  }
  return { name: nameKey === null ? row.key : t(nameKey), caption: t(captionKey) }
}

/**
 * The harness this panel is running inside. A route is a word only the host that serves it can read,
 * and this panel serves exactly one host's vocabulary: its own. Another harness's routes are typed by
 * hand rather than offered, because listing them would mean this product guessing at another's catalog.
 */
export const LOCAL_HOST = 'dsh'
