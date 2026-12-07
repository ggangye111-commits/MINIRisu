import { describe, expect, it } from 'vitest'
import { shouldSaveBookmarkBeforeJump } from './replyAutoJump'
import type { ReadingBookmark } from './readingBookmark'

describe('replyAutoJump (shouldSaveBookmarkBeforeJump)', () => {
    it('returns false when currentSpot is null', () => {
        expect(shouldSaveBookmarkBeforeJump(null, 5, 'msg-5')).toBe(false)
    })

    it('saves bookmark when reader is reading an earlier message', () => {
        const spot: ReadingBookmark = { messageIndex: 3, chatId: 'msg-3', offsetRatio: 0.42 }
        expect(shouldSaveBookmarkBeforeJump(spot, 5, 'msg-5')).toBe(true)
    })

    it('saves bookmark when reader is already scrolled down inside the target message', () => {
        const spot: ReadingBookmark = { messageIndex: 5, chatId: 'msg-5', offsetRatio: 0.35 }
        expect(shouldSaveBookmarkBeforeJump(spot, 5, 'msg-5')).toBe(true)
    })

    it('preserves existing bookmark when reader is already at the very top (< 0.08) of the target message', () => {
        const spot: ReadingBookmark = { messageIndex: 5, chatId: 'msg-5', offsetRatio: 0.02 }
        expect(shouldSaveBookmarkBeforeJump(spot, 5, 'msg-5')).toBe(false)
    })

    it('matches by messageIndex when chatId is absent', () => {
        const spot: ReadingBookmark = { messageIndex: 5, offsetRatio: 0.03 }
        expect(shouldSaveBookmarkBeforeJump(spot, 5)).toBe(false)
        expect(shouldSaveBookmarkBeforeJump({ messageIndex: 4, offsetRatio: 0.01 }, 5)).toBe(true)
    })
})
