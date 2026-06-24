/**
 * Compute the neighbours for a drag-reorder drop: inserting `draggedId`
 * immediately before `targetId` in the given ordered id list. Returns the
 * `prevId`/`nextId` the store needs to pick a fractional order, or null if the
 * move is a no-op.
 */
export function reorderNeighbors(
  orderedIds: string[],
  draggedId: string,
  targetId: string,
): { prevId: string | null; nextId: string } | null {
  if (draggedId === targetId) return null
  const without = orderedIds.filter((id) => id !== draggedId)
  const targetIndex = without.indexOf(targetId)
  if (targetIndex === -1) return null
  const prevId = targetIndex > 0 ? without[targetIndex - 1] : null
  return { prevId, nextId: targetId }
}
