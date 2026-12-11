import { describe, expect, it } from 'vitest'
import { nextPartName, parseChatName, planChatNameTidy } from './chatNames'

describe('chat names', () => {
    it('peels every old tail and reads the part', () => {
        expect(parseChatName('도쿄 (이어서) (이어서)')).toEqual({ base: '도쿄', part: 1, hadOldTail: true })
        expect(parseChatName('도쿄 ▸ 3')).toEqual({ base: '도쿄', part: 3, hadOldTail: false })
        expect(parseChatName('New Chat 3 (Copy 2) 📋').base).toBe('New Chat 3')
        expect(parseChatName('갈래 (Branch)').hadOldTail).toBe(false)
    })

    it('names the next part after the highest taken one', () => {
        expect(nextPartName('도쿄', ['도쿄'])).toBe('도쿄 ▸ 2')
        expect(nextPartName('도쿄 ▸ 2', ['도쿄', '도쿄 ▸ 2'])).toBe('도쿄 ▸ 3')
        expect(nextPartName('도쿄 (이어서)', ['도쿄', '도쿄 (이어서)', '도쿄 ▸ 2'])).toBe('도쿄 ▸ 4')
        expect(nextPartName('New Chat 3 (이어서)', ['New Chat 3', 'New Chat 3 (이어서)'])).toBe('New Chat 3 ▸ 3')
        expect(nextPartName('', [])).toBe('Chat ▸ 2')
    })

    it('tidies only tailed names, keeping existing parts', () => {
        const plan = planChatNameTidy(['New Chat 3 (이어서)', 'New Chat 3', 'New Chat 2', 'Chat 1 비요약', 'New Chat 3 ▸ 2', 'X (Copy)'])
        expect(plan).toEqual([
            { index: 0, from: 'New Chat 3 (이어서)', to: 'New Chat 3 ▸ 3' },
            { index: 5, from: 'X (Copy)', to: 'X' },
        ])
    })
})
