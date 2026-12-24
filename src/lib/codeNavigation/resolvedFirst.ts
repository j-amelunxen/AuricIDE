/**
 * What was resolved is certain and comes first; what was found by the spelling
 * of the name alone follows. Each part keeps its order. Every list of places
 * is put in this order once, where it is made, so the rows on screen and the
 * arrow keys walk the same way.
 */
export function resolvedFirst<T extends { candidate?: boolean }>(locations: T[]): T[] {
  return [
    ...locations.filter((location) => !location.candidate),
    ...locations.filter((location) => location.candidate),
  ];
}
