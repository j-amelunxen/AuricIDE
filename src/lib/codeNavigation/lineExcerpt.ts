/** How much of the line before the hit is shown at most. */
const LEAD_UNITS = 40;

/**
 * A result line cut for a list row: without its indentation, split around the
 * hit so the row can set it apart, and with a long run-up shortened so the hit
 * is not pushed out of a narrow row. `column` is one-based, in UTF-16 units.
 */
export function lineExcerpt(lineText: string, column?: number, length = 0) {
  const start = (column ?? 1) - 1;
  const end = start + length;
  if (column === undefined || length <= 0 || start < 0 || end > lineText.length) {
    return { before: lineText.trimStart(), hit: '', after: '' };
  }
  const lead = lineText.slice(0, start).trimStart();
  return {
    before: lead.length > LEAD_UNITS ? `…${lead.slice(-LEAD_UNITS)}` : lead,
    hit: lineText.slice(start, end),
    after: lineText.slice(end),
  };
}
