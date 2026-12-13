import { describe, expect, it } from 'vitest'
import { clockEggLines, matchAlphaSecretWord, PET_ENOUGH_AT, petLine, rareLines } from './alphaEasterEggs'
import { buildAlphaLinePool, pickAlphaOpeningLine } from './alphaLines'

describe('alpha easter eggs', () => {
    it('secret words match with trailing marks and any case', () => {
        expect(matchAlphaSecretWord('야옹~!', '정민', () => 0)).toBeTruthy()
        expect(matchAlphaSecretWord('  Hello World ', '정민', () => 0)).toContain('정민')
        expect(matchAlphaSecretWord('PING', '정민', () => 0)).toContain('pong')
    })

    it('real questions are not swallowed', () => {
        expect(matchAlphaSecretWord('야옹 소리 나는 정규식 어디 있어?', '정민')).toBeNull()
        expect(matchAlphaSecretWord('스파크 테마 켜 줘', '정민')).toBeNull()
        expect(matchAlphaSecretWord('', '정민')).toBeNull()
    })

    it('clock lines only at their minute', () => {
        expect(clockEggLines(new Date(2026, 0, 5, 4, 4))).not.toHaveLength(0)
        expect(clockEggLines(new Date(2026, 0, 5, 4, 5))).toHaveLength(0)
        expect(clockEggLines(new Date(2026, 0, 5, 0, 2))).not.toHaveLength(0)
        expect(clockEggLines(new Date(2026, 0, 5, 0, 3))).toHaveLength(0)
    })

    it('a special clock time speaks first and joins the pool', () => {
        const ctx = { now: new Date(2026, 0, 5, 12, 34), who: '정민', awayMs: 0, replyingNames: [] }
        expect(clockEggLines(ctx.now)).toContain(pickAlphaOpeningLine(ctx, () => 0))
        expect(buildAlphaLinePool(ctx)).toEqual(expect.arrayContaining(clockEggLines(ctx.now)))
    })

    it('petting too much changes her answer', () => {
        expect(petLine(1, () => 0)).not.toBe(petLine(PET_ENOUGH_AT, () => 0))
        expect(rareLines('정민').some((l) => l.includes('정민'))).toBe(true)
    })
})
