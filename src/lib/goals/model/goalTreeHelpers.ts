import type { PmGoal } from '../types';

function compareGoals<G extends GoalTreeNode>(a: G, b: G): number {
  return a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt);
}

export function getRootGoals(goals: PmGoal[]): PmGoal[] {
  return goals.filter((g) => g.parentId === null || g.parentId === undefined).sort(compareGoals);
}

/** The fields the tree walk reads, so callers holding a thinner goal shape can use it too. */
export type GoalTreeNode = Pick<PmGoal, 'id' | 'parentId' | 'sortOrder' | 'createdAt'>;

export function getGoalChildren<G extends GoalTreeNode>(goals: G[], parentId: string): G[] {
  return goals.filter((g) => g.parentId === parentId).sort(compareGoals);
}

export function getGoalDescendants<G extends GoalTreeNode>(goals: G[], goalId: string): G[] {
  const childrenByParent = new Map<string, G[]>();
  for (const g of goals) {
    if (g.parentId === null || g.parentId === undefined) continue;
    let bucket = childrenByParent.get(g.parentId);
    if (!bucket) {
      bucket = [];
      childrenByParent.set(g.parentId, bucket);
    }
    bucket.push(g);
  }

  const result: G[] = [];
  const visited = new Set<string>([goalId]);
  let frontier = [goalId];
  while (frontier.length > 0) {
    const next: string[] = [];
    for (const id of frontier) {
      const children = childrenByParent.get(id);
      if (!children) continue;
      if (children.length > 1) children.sort(compareGoals);
      for (const child of children) {
        if (visited.has(child.id)) continue; // guards against corrupted cyclic data
        visited.add(child.id);
        result.push(child);
        next.push(child.id);
      }
    }
    frontier = next;
  }
  return result;
}

export type GoalDropPosition = 'before' | 'inside' | 'after';

export interface GoalMoveUpdate {
  id: string;
  parentId: string | null;
  sortOrder: number;
}

/** Plans a tree move while preserving dense sibling ordering and preventing cycles. */
export function planGoalMove(
  goals: PmGoal[],
  draggedId: string,
  targetId: string,
  position: GoalDropPosition
): GoalMoveUpdate[] {
  const dragged = goals.find((goal) => goal.id === draggedId);
  const target = goals.find((goal) => goal.id === targetId);
  if (!dragged || !target || draggedId === targetId) return [];

  const descendants = new Set(getGoalDescendants(goals, draggedId).map((goal) => goal.id));
  if (descendants.has(targetId)) return [];

  const oldParentId = dragged.parentId ?? null;
  const newParentId = position === 'inside' ? target.id : (target.parentId ?? null);
  const newSiblings = goals
    .filter((goal) => (goal.parentId ?? null) === newParentId && goal.id !== draggedId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt));

  const insertionIndex =
    position === 'inside'
      ? newSiblings.length
      : Math.max(
          0,
          newSiblings.findIndex((goal) => goal.id === targetId)
        ) + (position === 'after' ? 1 : 0);
  newSiblings.splice(insertionIndex, 0, dragged);

  const updates = new Map<string, GoalMoveUpdate>();
  newSiblings.forEach((goal, sortOrder) => {
    updates.set(goal.id, { id: goal.id, parentId: newParentId, sortOrder });
  });

  if (oldParentId !== newParentId) {
    goals
      .filter((goal) => (goal.parentId ?? null) === oldParentId && goal.id !== draggedId)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt))
      .forEach((goal, sortOrder) => {
        updates.set(goal.id, { id: goal.id, parentId: oldParentId, sortOrder });
      });
  }

  return [...updates.values()].filter((update) => {
    const original = goals.find((goal) => goal.id === update.id);
    return (
      original &&
      ((original.parentId ?? null) !== update.parentId || original.sortOrder !== update.sortOrder)
    );
  });
}
