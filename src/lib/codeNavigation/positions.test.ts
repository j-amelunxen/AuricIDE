import { describe, expect, it } from 'vitest';
import { utf16Column } from './positions';

describe('utf16Column', () => {
  it('keeps the column on a line of plain characters', () => {
    expect(utf16Column('const total = 1;', 7)).toBe(7);
  });

  it('counts a character outside the basic plane as two units', () => {
    // The search reports `total` as character 6; the editor has it at unit 7.
    expect(utf16Column('// 🙂 total', 7)).toBe(8);
    expect(utf16Column('🙂🙂x', 3)).toBe(5);
  });

  it('counts on past the end of a line text that was cut short', () => {
    expect(utf16Column('🙂ab', 10)).toBe(11);
  });

  it('never answers a column before the first', () => {
    expect(utf16Column('abc', 0)).toBe(1);
  });
});
