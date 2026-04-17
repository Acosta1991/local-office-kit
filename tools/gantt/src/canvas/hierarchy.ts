import type { Task } from '../schema';

export interface FlatTask extends Task {
  /** 0 = top-level, 1 = child of a top-level, etc. */
  depth: number;
  /** True if this task should render as a "summary" / cluster bracket
   *  (either explicit `kind === 'group'` or it has at least one child). */
  isParent: boolean;
}

/**
 * Walk the parentId forest and produce a flat ordered list where each parent
 * is immediately followed by its children (DFS). Each entry is annotated
 * with its depth and whether it should be rendered as a cluster bracket.
 *
 * A task is "isParent" when:
 *   • another task references it via `parentId` (has children), OR
 *   • its `kind === 'group'` (declared as a cluster even with no children)
 *
 * Defensive against:
 *   • cycles (already-visited tasks are skipped)
 *   • orphans (tasks with a parentId that points at no real task end up at
 *     top level after the main traversal)
 */
export function flattenHierarchy(tasks: Task[]): FlatTask[] {
  const childrenOf = new Map<string, Task[]>();
  const parentIds = new Set<string>();
  const tops: Task[] = [];

  for (const t of tasks) {
    if (t.parentId) {
      parentIds.add(t.parentId);
      const arr = childrenOf.get(t.parentId) ?? [];
      arr.push(t);
      childrenOf.set(t.parentId, arr);
    } else {
      tops.push(t);
    }
  }

  const isParentOf = (t: Task) =>
    t.kind === 'group' || parentIds.has(t.id);

  const result: FlatTask[] = [];
  const visited = new Set<string>();

  function visit(task: Task, depth: number) {
    if (visited.has(task.id)) return;
    visited.add(task.id);
    result.push({
      ...task,
      depth,
      isParent: isParentOf(task),
    });
    const children = childrenOf.get(task.id) ?? [];
    for (const c of children) visit(c, depth + 1);
  }

  for (const t of tops) visit(t, 0);

  for (const t of tasks) {
    if (!visited.has(t.id)) {
      result.push({
        ...t,
        depth: 0,
        isParent: isParentOf(t),
      });
    }
  }

  return result;
}
