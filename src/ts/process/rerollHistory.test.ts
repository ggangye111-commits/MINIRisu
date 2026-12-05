import { beforeEach, describe, expect, it } from 'vitest'
import {
    beginRerollTurn,
    clearRerollHistory,
    completeRerollTurn,
    resetRerollHistoryForTest,
    restorePendingRerollTurn,
    stepRerollTurn,
} from './rerollHistory'

const msg = (role: 'user' | 'char', data: string) => ({ role, data }) as any

describe('rerollHistory', () => {
    beforeEach(() => {
        resetRerollHistoryForTest()
    })

    it('automatically restores the original reply when an accidental reroll is aborted or fails', () => {
        const room = 'bot1:chat1'
        const original = [msg('char', '원래 답장')]
        beginRerollTurn(room, 1, original)

        // After popping the assistant reply, only the user message remains (length === 1)
        const restored = restorePendingRerollTurn(room, [msg('user', '안녕')])
        expect(restored?.map((m) => m.data)).toEqual(['안녕', '원래 답장'])

        // Pending restore is consumed once
        expect(restorePendingRerollTurn(room, [msg('user', '안녕')])).toBeNull()
    })

    it('lets the user step backward and forward between original and rerolled variants safely', () => {
        const room = 'bot1:chat2'
        beginRerollTurn(room, 1, [msg('char', '첫 번째 답장')])
        completeRerollTurn(room, 1, [msg('char', '두 번째 답장')])

        const current = [msg('user', '질문'), msg('char', '두 번째 답장')]
        const back = stepRerollTurn(room, -1, current)
        expect(back?.map((m) => m.data)).toEqual(['질문', '첫 번째 답장'])

        // Stepping further back returns null (never overwrites user message)
        expect(stepRerollTurn(room, -1, back!)).toBeNull()

        const forward = stepRerollTurn(room, 1, back!)
        expect(forward?.map((m) => m.data)).toEqual(['질문', '두 번째 답장'])

        clearRerollHistory(room)
        expect(stepRerollTurn(room, -1, forward!)).toBeNull()
    })
})
