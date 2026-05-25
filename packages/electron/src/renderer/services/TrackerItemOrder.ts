export type ItemOrderMap = Record<string, string[]>;

export async function loadItemOrders(workspacePath: string): Promise<ItemOrderMap> {
  try {
    const state = await (window as any).electronAPI.invoke('workspace:get-state', workspacePath);
    return state?.trackerItemOrders ?? {};
  } catch {
    return {};
  }
}

export async function saveItemOrder(
  workspacePath: string,
  typeId: string,
  order: string[]
): Promise<void> {
  const all = await loadItemOrders(workspacePath);
  const next: ItemOrderMap = { ...all, [typeId]: order };
  await (window as any).electronAPI.invoke('workspace:update-state', workspacePath, {
    trackerItemOrders: next,
  });
}

/**
 * Returns items sorted by `order`. Items not in `order` are appended at the end
 * in their original input order (which is typically the DB default — newest first
 * or by created/updated, depending on the caller).
 */
export function applyOrder<T extends { id: string }>(items: T[], order: string[]): T[] {
  if (order.length === 0) return items;
  const indexById = new Map<string, number>();
  for (let i = 0; i < order.length; i++) indexById.set(order[i], i);
  const ordered: T[] = [];
  const unordered: T[] = [];
  for (const item of items) {
    if (indexById.has(item.id)) ordered.push(item);
    else unordered.push(item);
  }
  ordered.sort((a, b) => indexById.get(a.id)! - indexById.get(b.id)!);
  return [...ordered, ...unordered];
}

/**
 * Build the next-order array given the currently-rendered list (which must already
 * be in display order) and a move from index `fromIndex` to index `toIndex`.
 *
 * `displayedItems` is the items array as currently rendered (after any prior applyOrder).
 * `fromIndex` and `toIndex` are 0-based positions within that displayed array.
 * The result is a complete order array that will reproduce the new layout when
 * re-applied.
 */
export function moveItem<T extends { id: string }>(
  displayedItems: T[],
  fromIndex: number,
  toIndex: number
): string[] {
  if (fromIndex === toIndex) return displayedItems.map((i) => i.id);
  const next = [...displayedItems];
  const [moved] = next.splice(fromIndex, 1);
  const insertAt = toIndex > fromIndex ? toIndex - 1 : toIndex;
  next.splice(insertAt, 0, moved);
  return next.map((i) => i.id);
}

/**
 * Filter stale ids (no longer in items) from the order array. Returns the cleaned
 * order. Does NOT add new ids — they get appended naturally via applyOrder.
 */
export function reconcileOrder<T extends { id: string }>(items: T[], order: string[]): string[] {
  const live = new Set(items.map((i) => i.id));
  return order.filter((id) => live.has(id));
}
