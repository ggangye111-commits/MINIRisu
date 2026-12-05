import { describe, expect, it } from 'vitest'
import { moveListItem, moveListItemByDelta } from './executionOrder'

describe('executionOrder', () => {
    it('moves items up, down, and to edges safely without mutating the source array', () => {
        const src = ['a', 'b', 'c', 'd']
        expect(moveListItemByDelta(src, 2, -1)).toEqual(['a', 'c', 'b', 'd'])
        expect(moveListItemByDelta(src, 1, 1)).toEqual(['a', 'c', 'b', 'd'])
        expect(moveListItem(src, 3, 0)).toEqual(['d', 'a', 'b', 'c'])
        expect(moveListItemByDelta(src, 0, -1)).toEqual(['a', 'b', 'c', 'd'])
        expect(moveListItemByDelta(src, 3, 1)).toEqual(['a', 'b', 'c', 'd'])
        expect(src).toEqual(['a', 'b', 'c', 'd'])
    })
})
