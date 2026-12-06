import { describe, expect, it } from 'vitest'
import { UndoStack } from './undoHistory'

describe('UndoStack', () => {
    it('keeps snapshots isolated and bounded to maxSize', () => {
        const stack = new UndoStack<{ items: string[] }>(3)
        const src = { items: ['a'] }
        stack.push('step1', src)
        src.items.push('mutated')
        stack.push('step2', { items: ['a', 'b'] })
        stack.push('step3', { items: ['a', 'b', 'c'] })
        stack.push('step4', { items: ['a', 'b', 'c', 'd'] })

        expect(stack.size).toBe(3)
        expect(stack.peek()?.label).toBe('step4')
        expect(stack.pop()?.snapshot.items).toEqual(['a', 'b', 'c', 'd'])
        expect(stack.pop()?.snapshot.items).toEqual(['a', 'b', 'c'])
        const oldest = stack.pop()
        expect(oldest?.label).toBe('step2')
        expect(stack.pop()).toBeNull()
    })
})
