export function toggleSelectedId(current: ReadonlySet<number>, id: number): Set<number> {
  const next = new Set(current);
  if (next.has(id)) next.delete(id); else next.add(id);
  return next;
}

export function toggleVisibleIds(current: ReadonlySet<number>, visibleIds: readonly number[]): Set<number> {
  if (visibleIds.length && visibleIds.every(id => current.has(id))) {
    const visible = new Set(visibleIds);
    return new Set([...current].filter(id => !visible.has(id)));
  }
  return new Set([...current, ...visibleIds]);
}

export function selectionActionIds(selected: ReadonlySet<number>): number[] {
  return [...selected].sort((a, b) => a - b);
}
