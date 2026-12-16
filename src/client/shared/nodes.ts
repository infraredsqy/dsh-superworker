/**
 * A cell's name and handle, and a line's name: the panel's cards, rows and dependency cell consume
 * the same reading and print the same names. Cutting a name to fit is stated here and nowhere else
 * — a second call site deciding its own width and tail is a second answer to "what is this cell
 * called".
 */
import type { NodeReading } from '../../model/index.ts'

/** The width a cell's identity is cut to wherever only the handle is asked for. */
const ID_WIDTH = 8

/** The handle: a long identity keeps its first eight characters, and no ellipsis is added (the rest is not a word). */
export function shortId(id: string): string {
  return id.length > ID_WIDTH ? id.slice(0, ID_WIDTH) : id
}

export function nameWithin(name: string, width: number): string {
  return name.length > width ? `${name.slice(0, width)}…` : name
}

export function nodeName(node: NodeReading): string {
  return node.title ?? shortId(node.id)
}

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
