import { describe, expect, it } from 'vitest'
import {
    contextUsagePercent,
    describeStageTiming,
    formatSeconds,
    tokensPerSecond,
} from './messageInfo'

describe('describeStageTiming', () => {
    it('labels the four pipeline stages and finds the one that took the time', () => {
        // The real reply from the bug report: 0.1 + 0.1 + 113.1 + 0 = 113.3s
        const view = describeStageTiming({ stage1: 100, stage2: 100, stage3: 113100, stage4: 0 })!
        expect(view.stages.map((s) => s.label)).toEqual(['보낼 글 준비', '기억 요약', 'AI 답변 기다림', '마무리'])
        expect(view.stages.map((s) => s.seconds)).toEqual([0.1, 0.1, 113.1, 0])
        expect(view.totalSeconds).toBe(113.3)
        expect(view.slowest?.key).toBe('stage3')
        expect(view.advice).toContain('AI 서버')
        expect(view.advice).toContain('100%')
    })

    it('points at prompt building when that is the slow part', () => {
        const view = describeStageTiming({ stage1: 8000, stage2: 0, stage3: 2000, stage4: 0 })!
        expect(view.slowest?.key).toBe('stage1')
        expect(view.advice).toContain('로어북')
    })

    it('treats missing or broken numbers as zero instead of NaN', () => {
        const view = describeStageTiming({ stage1: undefined, stage2: Number.NaN, stage3: -5, stage4: 0 })!
        expect(view.totalSeconds).toBe(0)
        expect(view.slowest).toBeNull()
        expect(view.stages.every((s) => s.ratio === 0)).toBe(true)
    })

    it('returns null when the reply has no timing record', () => {
        expect(describeStageTiming(undefined)).toBeNull()
    })
})

describe('reply numbers', () => {
    it('computes writing speed only when it can be measured', () => {
        expect(tokensPerSecond(8611, 113.1)).toBe(76)
        expect(tokensPerSecond(0, 10)).toBeNull()
        expect(tokensPerSecond(100, 0)).toBeNull()
    })

    it('computes how much of the context window was sent', () => {
        expect(contextUsagePercent(50000, 200000)).toBe(25)
        expect(contextUsagePercent(300000, 200000)).toBe(100)
        expect(contextUsagePercent(undefined, 200000)).toBeNull()
    })

    it('formats seconds in Korean, switching to minutes past 60s', () => {
        expect(formatSeconds(14)).toBe('14초')
        expect(formatSeconds(113.3)).toBe('1분 53초')
        expect(formatSeconds(120)).toBe('2분')
    })
})
