/**
 * A cell's name and handle, and a line's name: the panel's cards and rows and the dependency cell's
 * marks and cards consume the same reading and print the same names.
 *
 * Cutting a name to fit is stated here and nowhere else: a second call site that decides its own
 * width and its own tail is a second answer to "what is this cell called".
 */
import type { NodeReading } from '../model/index.ts'

/** The width a cell's identity is cut to wherever only the handle is asked for. */
const ID_WIDTH = 8

/** The handle: a long identity keeps its first eight characters, and no ellipsis is added (the rest is not a word). */
export function shortId(id: string): string {
  return id.length > ID_WIDTH ? id.slice(0, ID_WIDTH) : id
}

/** A name cut to `width` characters, the ellipsis saying the rest was not printed. */
export function nameWithin(name: string, width: number): string {
  return name.length > width ? `${name.slice(0, width)}…` : name
}

/** A cell's title: the record's title; the short id only for cells whose record has no title. */
export function nodeName(node: NodeReading): string {
  return node.title ?? shortId(node.id)
}

/** A cell's hover text: full name followed by the 8-char handle; skipped when the name is that handle. */
export function nodeHover(node: NodeReading): string {
  const short = shortId(node.id)
  return node.title === undefined || node.title === short ? nodeName(node) : `${node.title} · ${short}`
}

/** A line's hover text: the name, with the record's handle beside it — the handle is what the tool's own commands take. */
export function lineHover(title: string | undefined, id: string): string {
  return title === undefined ? id : `${title} · ${id}`
}

/**
 * A line's name: the record's title, or the id when the record wrote none. One judgment for every
 * road a line is named on — the map's pill and list, the chronicle, the detail groups, the settings
 * page's picker, the board's gate, the instruction ledger — so a titled line never reads two ways.
 */
export function lineName(title: string | undefined, id: string): string {
  return title ?? id
}
