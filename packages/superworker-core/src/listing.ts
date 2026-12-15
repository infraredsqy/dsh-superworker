/**
 * The one shape a listing of records takes: a status group's header with its count, and the rows
 * under it, each row a few cells joined by two spaces. The rule lives here rather than in each word
 * because two records (`dag list`, `issue list`) answer the same question — "what is in here" — and
 * a reader should not have to learn two shapes; what a row's cells are stays the record's own.
 */
import { EOL } from './jsonio.ts';

/** One group of a listing: the word the group's rows share, and the cells of each row. */
export interface ListingGroup {
  /**
   * The heading the group's rows share (a status word): it is printed once, followed by the row
   * count. Empty leaves the heading out — a ranked shortlist has no one word its rows share, and a
   * heading invented for it would only push the ranking down a line.
   */
  readonly header: string;
  /** One cell list per row: empty cells drop, the rest are joined by two spaces under the header. */
  readonly rows: readonly (readonly string[])[];
}

/** The two-space gap between one row's cells, and the indent that puts a row under its header. */
const CELL_GAP = '  ';
const ROW_INDENT = '  ';

/**
 * One listing as text: each non-empty group's header with its count, then its rows. A group with no
 * rows leaves nothing at all — an empty heading would say a status exists here when nothing carries
 * it. Nothing to print answers the empty string, so the word that called this decides what a caller
 * reads instead of being handed a heading it did not ask for.
 */
export function renderListing(groups: readonly ListingGroup[]): string {
  const lines: string[] = [];
  for (const group of groups) {
    if (group.rows.length === 0) continue;
    if (group.header !== '') lines.push(`${group.header} (${group.rows.length})`);
    for (const row of group.rows) {
      const cells = row.filter((cell) => cell !== '');
      if (cells.length === 0) continue;
      lines.push(`${ROW_INDENT}${cells.join(CELL_GAP)}`);
    }
  }
  return lines.length === 0 ? '' : `${lines.join(EOL)}${EOL}`;
}
