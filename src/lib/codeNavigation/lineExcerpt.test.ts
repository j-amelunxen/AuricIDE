import { describe, expect, it } from 'vitest';
import { lineExcerpt } from './lineExcerpt';

describe('lineExcerpt', () => {
  it('splits the line around the hit and drops the indentation', () => {
    expect(lineExcerpt('  return total + 1;', 10, 5)).toEqual({
      before: 'return ',
      hit: 'total',
      after: ' + 1;',
    });
  });

  it('counts the column in UTF-16 units', () => {
    expect(lineExcerpt('// 🙂 total', 7, 5)).toMatchObject({ before: '// 🙂 ', hit: 'total' });
  });

  it('shortens a long run-up so the hit stays in sight', () => {
    const { before, hit } = lineExcerpt(`${'x'.repeat(200)} total`, 202, 5);
    expect(hit).toBe('total');
    expect(before).toBe(`…${'x'.repeat(39)} `);
  });

  it('shows the plain line when there is no hit to point at', () => {
    const plain = { before: 'const total = 1;', hit: '', after: '' };
    expect(lineExcerpt('  const total = 1;')).toEqual(plain);
    expect(lineExcerpt('  const total = 1;', 9, 0)).toEqual(plain);
    // A line text that was cut short before the hit.
    expect(lineExcerpt('  const total = 1;', 400, 5)).toEqual(plain);
  });
});
