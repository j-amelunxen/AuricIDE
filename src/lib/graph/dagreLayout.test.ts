import { describe, expect, it } from 'vitest';
import { dagrePositions } from './dagreLayout';

const box = (id: string, height = 40) => ({ id, width: 100, height });

describe('dagrePositions', () => {
  it('places every box by its top-left corner, in ranks along the direction', () => {
    const positions = dagrePositions(
      [box('a'), box('b'), box('c')],
      [
        { source: 'a', target: 'c' },
        { source: 'b', target: 'c' },
      ],
      { rankdir: 'LR', nodesep: 10, ranksep: 50 }
    );

    const [a, b, c] = ['a', 'b', 'c'].map((id) => positions.get(id)!);
    // Sources share a column and stack without touching. Which one is on top is dagre's choice.
    expect(a.x).toBe(b.x);
    expect(Math.abs(a.y - b.y)).toBe(40 + 10);
    // The target sits one rank further and is centred on its sources.
    expect(c.x).toBe(a.x + 100 + 50);
    expect(c.y).toBe((a.y + b.y) / 2);
  });

  it('accounts for the height of each box', () => {
    const positions = dagrePositions([box('tall', 120), box('short', 40)], [], {
      rankdir: 'LR',
      nodesep: 10,
    });

    const tall = positions.get('tall')!.y;
    const short = positions.get('short')!.y;
    const gap = short > tall ? short - (tall + 120) : tall - (short + 40);
    expect(gap).toBe(10);
  });

  it('answers nothing for no boxes', () => {
    expect(dagrePositions([], [], { rankdir: 'TB' }).size).toBe(0);
  });
});
