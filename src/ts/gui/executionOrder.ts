// Pure list reordering helpers for the MINIRisu Plugin & Module Execution Order Manager.

export function moveListItem<T>(list: readonly T[], fromIndex: number, toIndex: number): T[] {
    if (!Array.isArray(list)) return []
    if (fromIndex < 0 || fromIndex >= list.length) return [...list]
    const clampedTo = Math.max(0, Math.min(list.length - 1, toIndex))
    if (fromIndex === clampedTo) return [...list]
    const next = [...list]
    const [item] = next.splice(fromIndex, 1)
    next.splice(clampedTo, 0, item)
    return next
}

export function moveListItemByDelta<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
    return moveListItem(list, index, index + delta)
}
