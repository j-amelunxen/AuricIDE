/**
 * The search counts columns in Unicode characters, the editor in UTF-16 units.
 * `charColumn` is one-based; so is the answer. A line text that was cut short
 * before the column is counted on one unit per character.
 */
export function utf16Column(lineText: string, charColumn: number): number {
  let charsLeft = Math.max(0, charColumn - 1);
  let units = 0;
  for (const char of lineText) {
    if (charsLeft === 0) break;
    units += char.length;
    charsLeft -= 1;
  }
  return units + charsLeft + 1;
}
