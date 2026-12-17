import { applyNodeChanges, type Node, type NodeChange } from '@xyflow/react';

/**
 * Applies React Flow node changes to domain nodes in O(N) without serializing
 * whole graphs for equality checks. Returns `null` when domain positions/membership
 * did not change so callers can skip redundant store/disk updates.
 */
export function applyNodePositionChanges<
  T extends { id: string; position: { x: number; y: number } },
  R extends Node,
>(changes: NodeChange[], rfNodes: R[], domainNodes: T[]): T[] | null {
  const updatedRfNodes = applyNodeChanges(changes, rfNodes);
  const byId = new Map<string, T>();
  for (const node of domainNodes) {
    byId.set(node.id, node);
  }

  let changed = updatedRfNodes.length !== domainNodes.length;
  const updated: T[] = new Array(updatedRfNodes.length);

  for (let i = 0; i < updatedRfNodes.length; i += 1) {
    const rn = updatedRfNodes[i];
    const original = byId.get(rn.id);
    if (!original) {
      changed = true;
      continue;
    }
    if (domainNodes[i]?.id !== rn.id) {
      changed = true;
    }
    if (original.position.x !== rn.position.x || original.position.y !== rn.position.y) {
      changed = true;
      updated[i] = { ...original, position: rn.position };
    } else {
      updated[i] = original;
    }
  }

  return changed ? updated.filter((n): n is T => n !== undefined) : null;
}
