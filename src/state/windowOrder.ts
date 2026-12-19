export function reconcileWindowOrder(
  existingIds: readonly string[],
  visibleIds: readonly string[],
): string[] {
  const visible = new Set(visibleIds);
  const result: string[] = [];
  const seen = new Set<string>();

  for (const id of existingIds) {
    if (visible.has(id) && !seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  for (const id of visibleIds) {
    if (!seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

export function wrapIndex(index: number, length: number): number {
  if (length <= 0) return -1;
  return ((index % length) + length) % length;
}

export function nextIdInOrder(
  ids: readonly string[],
  currentId: string | undefined,
  delta: -1 | 1,
): string | undefined {
  if (ids.length === 0) return undefined;
  const index = currentId === undefined ? -1 : ids.indexOf(currentId);
  if (index === -1) return delta > 0 ? ids[0] : ids[ids.length - 1];
  return ids[wrapIndex(index + delta, ids.length)];
}

export function swapInOrder(ids: readonly string[], currentId: string, delta: -1 | 1): string[] {
  const currentIndex = ids.indexOf(currentId);
  if (currentIndex === -1 || ids.length < 2) return [...ids];

  const otherIndex = wrapIndex(currentIndex + delta, ids.length);
  const current = ids[currentIndex];
  const other = ids[otherIndex];
  if (current === undefined || other === undefined) return [...ids];

  const next = [...ids];
  next[currentIndex] = other;
  next[otherIndex] = current;
  return next;
}

export function swapWithMain(ids: readonly string[], currentId: string): string[] {
  const currentIndex = ids.indexOf(currentId);
  const first = ids[0];
  if (currentIndex <= 0 || first === undefined) return [...ids];

  const next = [...ids];
  next[currentIndex] = first;
  next[0] = currentId;
  return next;
}
