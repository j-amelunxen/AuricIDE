import { describe, expect, it } from 'vitest';
import { resolvedFirst } from './resolvedFirst';

const at = (line: number, candidate?: true) => ({ line, ...(candidate ? { candidate } : {}) });

describe('resolvedFirst', () => {
  it('puts what was resolved before what was found by name', () => {
    const mixed = [at(1, true), at(2), at(3, true), at(4)];
    expect(resolvedFirst(mixed).map(({ line }) => line)).toEqual([2, 4, 1, 3]);
  });

  it('keeps a list of one kind in its order', () => {
    expect(resolvedFirst([at(3), at(1), at(2)]).map(({ line }) => line)).toEqual([3, 1, 2]);
  });

  it('does not change the list it was given', () => {
    const mixed = [at(1, true), at(2)];
    resolvedFirst(mixed);
    expect(mixed.map(({ line }) => line)).toEqual([1, 2]);
  });
});
