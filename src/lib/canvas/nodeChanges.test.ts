import { describe, expect, it } from 'vitest';
import type { Node, NodeChange } from '@xyflow/react';
import { applyNodePositionChanges } from './nodeChanges';

interface DomainNode {
  id: string;
  label: string;
  position: { x: number; y: number };
}

function makeNodes(count: number): { domain: DomainNode[]; rf: Node[] } {
  const domain: DomainNode[] = [];
  const rf: Node[] = [];
  for (let i = 0; i < count; i += 1) {
    const pos = { x: i * 10, y: i * 5 };
    domain.push({ id: `n-${i}`, label: `Node ${i}`, position: pos });
    rf.push({ id: `n-${i}`, type: 'default', position: pos, data: {} });
  }
  return { domain, rf };
}

describe('applyNodePositionChanges', () => {
  it('updates positions for moved nodes while preserving unchanged object references', () => {
    const { domain, rf } = makeNodes(200);
    const changes: NodeChange[] = [
      { id: 'n-150', type: 'position', position: { x: 999, y: 888 }, dragging: true },
    ];

    const updated = applyNodePositionChanges(changes, rf, domain);
    expect(updated).not.toBeNull();
    expect(updated).toHaveLength(200);
    expect(updated![150]).toEqual({ id: 'n-150', label: 'Node 150', position: { x: 999, y: 888 } });
    // Unchanged entries keep referential identity.
    expect(updated![0]).toBe(domain[0]);
    expect(updated![199]).toBe(domain[199]);
  });

  it('returns null on selection or dimensions no-op changes that do not alter domain nodes', () => {
    const { domain, rf } = makeNodes(50);
    const changes: NodeChange[] = [
      { id: 'n-5', type: 'select', selected: true },
      { id: 'n-5', type: 'dimensions', dimensions: { width: 200, height: 80 } },
    ];

    const updated = applyNodePositionChanges(changes, rf, domain);
    expect(updated).toBeNull();
  });

  it('detects node removals and preserves remaining domain nodes', () => {
    const { domain, rf } = makeNodes(5);
    const changes: NodeChange[] = [{ id: 'n-2', type: 'remove' }];

    const updated = applyNodePositionChanges(changes, rf, domain);
    expect(updated).not.toBeNull();
    expect(updated!.map((n) => n.id)).toEqual(['n-0', 'n-1', 'n-3', 'n-4']);
  });
});
