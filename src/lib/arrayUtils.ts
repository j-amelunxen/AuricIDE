/** Append all items from `source` to `target` without spread-argument stack overflow. */
export function appendAll<T>(target: T[], source: readonly T[]): void {
  for (let i = 0; i < source.length; i++) {
    target.push(source[i]);
  }
}

/** Return `[min, max]` of a non-empty numeric array without spread-argument stack overflow. */
export function minMax(values: readonly number[]): [number, number] {
  let min = values[0];
  let max = values[0];
  for (let i = 1; i < values.length; i++) {
    const v = values[i];
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return [min, max];
}
