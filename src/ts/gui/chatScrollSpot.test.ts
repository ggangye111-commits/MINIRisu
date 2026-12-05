import { describe, expect, it, vi } from 'vitest'
import {
    cancelActiveScrollRestore,
    getReadingAnchorOffset,
    registerActiveScrollRestore,
} from './chatScrollSpot'

describe('chatScrollSpot', () => {
    it('cancels the previous active scroll restore when a new one starts or manual cancel is called', () => {
        const stop1 = vi.fn()
        const stop2 = vi.fn()

        registerActiveScrollRestore(stop1)
        expect(stop1).not.toHaveBeenCalled()

        const release2 = registerActiveScrollRestore(stop2)
        expect(stop1).toHaveBeenCalledTimes(1)
        expect(stop2).not.toHaveBeenCalled()

        cancelActiveScrollRestore()
        expect(stop2).toHaveBeenCalledTimes(1)

        // Calling release after cancellation does not break
        release2()
        expect(stop2).toHaveBeenCalledTimes(2)
    })

    it('clamps reading anchor offset cleanly between 8px and 48px', () => {
        expect(getReadingAnchorOffset(0)).toBe(8)
        expect(getReadingAnchorOffset(100)).toBe(8)
        expect(getReadingAnchorOffset(400)).toBe(32)
        expect(getReadingAnchorOffset(1200)).toBe(48)
    })
})
