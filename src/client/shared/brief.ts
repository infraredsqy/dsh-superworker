/**
 * The concise drawing's words: one line's sentence, off the facts `model/brief.ts` folded. The
 * model says what a step *was* and never what to call it — a word belongs to the reader's
 * language. This file quotes DSH's `message.stepProcess` words and DSH's `processTitle()` join,
 * so a step says the same thing here as it does in a collapsed step in the harness's conversation.
 *
 * The open step's word takes no debounce: DSH holds a live title 150ms because that title carries
 * streaming task detail which changes with every chunk; this word carries no detail, and reaching
 * a new kind of work is a change worth showing at once.
 */
import type { BriefCategory, BriefRow } from '../../model/index.ts'
import type { Translate } from '../seams/locale.ts'
import type { WordKey } from '../locales/index.ts'

const DONE_WORDS: Readonly<Record<BriefCategory, WordKey>> = {
  read: 'brief.done.read',
  readImage: 'brief.done.readImage',
  search: 'brief.done.search',
  write: 'brief.done.write',
  edit: 'brief.done.edit',
  commands: 'brief.done.commands',
  code: 'brief.done.code',
  webSearch: 'brief.done.webSearch',
  webFetch: 'brief.done.webFetch',
  subagents: 'brief.done.subagents',
  plan: 'brief.done.plan',
  questions: 'brief.done.questions',
  tools: 'brief.done.tools',
}

/** `thinking` is DSH's own word for a step with no call to name. */
const RUN_WORDS: Readonly<Record<BriefCategory | 'thinking', WordKey>> = {
  thinking: 'brief.run.thinking',
  read: 'brief.run.read',
  readImage: 'brief.run.readImage',
  search: 'brief.run.search',
  write: 'brief.run.write',
  edit: 'brief.run.edit',
  commands: 'brief.run.commands',
  code: 'brief.run.code',
  webSearch: 'brief.run.webSearch',
  webFetch: 'brief.run.webFetch',
  subagents: 'brief.run.subagents',
  plan: 'brief.run.plan',
  questions: 'brief.run.questions',
  tools: 'brief.run.tools',
}

export function briefLineOf(t: Translate, row: BriefRow): string {
  if (row.kind === 'reply') return row.text
  if (row.open) return t(RUN_WORDS[row.now ?? 'thinking'])
  return joinedTitle(t, row.categories)
}

/**
 * A closed step's title: DSH's `processTitle()` quoted, three categories at most. Two labels
 * sharing a prefix say it once — the zh labels at `brief.done.read` and `brief.done.search` join
 * as "has read files and searched code", not "has read files and has searched code" — and the
 * prefix (the zh copy of `brief.step.shared`) is a word of the language's own, so a language that
 * has none never elides. Every label but the first continues in lower case, which lets a
 * capital-initial language read the join as one sentence.
 */
function joinedTitle(t: Translate, categories: readonly BriefCategory[]): string {
  const labels = categories.slice(0, 3).map((kind) => t(DONE_WORDS[kind]))
  const first = labels[0]
  if (first === undefined) return t('brief.done.thinking')
  const continuation = (label: string): string => label.charAt(0).toLowerCase() + label.slice(1)
  const second = labels[1]
  if (second === undefined) return first
  if (labels.length === 2) {
    const prefix = t('brief.step.shared')
    const shared = prefix !== '' && first.startsWith(prefix) && second.startsWith(prefix)
    return t('brief.step.joinTwo', { first, second: continuation(shared ? second.slice(prefix.length) : second) })
  }
  const title = [first, ...labels.slice(1).map(continuation)].join(t('brief.step.comma'))
  /* Past three the title says three and stops: the number of categories is not a reading anyone acts
   * on, and a count beside a word this short would be read before the word. */
  return categories.length > 3 ? t('brief.step.more', { title }) : title
}
