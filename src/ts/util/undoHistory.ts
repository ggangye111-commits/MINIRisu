// Shared bounded undo history stack for MINIRisu built-in editors (AssetGod, OrganizeGod, etc.).

export interface UndoEntry<T> {
    label: string
    snapshot: T
    createdAt: number
}

export class UndoStack<T> {
    private entries: UndoEntry<T>[] = []
    private readonly maxSize: number

    constructor(maxSize = 5) {
        this.maxSize = Math.max(1, maxSize)
    }

    push(label: string, snapshot: T): void {
        this.entries.push({
            label,
            snapshot: structuredClone(snapshot),
            createdAt: Date.now(),
        })
        if (this.entries.length > this.maxSize) {
            this.entries.splice(0, this.entries.length - this.maxSize)
        }
    }

    pop(): UndoEntry<T> | null {
        return this.entries.pop() ?? null
    }

    peek(): UndoEntry<T> | null {
        return this.entries.length > 0 ? this.entries[this.entries.length - 1] : null
    }

    get size(): number {
        return this.entries.length
    }

    clear(): void {
        this.entries = []
    }
}
