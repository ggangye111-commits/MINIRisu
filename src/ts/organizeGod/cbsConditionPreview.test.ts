import { describe, expect, it, vi } from 'vitest'

vi.mock('../stores.svelte', () => ({
    DBState: { db: { globalChatVariables: {}, characters: [] } },
    selectedCharID: { subscribe: (fn: (v: number) => void) => { fn(0); return () => {} } },
}))

vi.mock('../parser/parser.svelte', () => ({
    risuChatParser: vi.fn((s: string) => s),
}))

import { evaluateCbsConditionPreview, hasCbsConditional } from './cbsConditionPreview'

describe('cbsConditionPreview', () => {
    it('detects CBS conditionals and skips plain lorebooks', () => {
        expect(hasCbsConditional('그냥 일반 로어북 내용')).toBe(false)
        expect(hasCbsConditional('{{#when::{{firstmsgindex}}::<::2}}\n내용\n{{/when}}')).toBe(true)
        expect(hasCbsConditional('{{#if {{equal::{{getglobalvar::toggle_mode}}::1}}}}\n내용\n{{/if}}')).toBe(true)
    })

    it('splits #when / :else and nested branches accurately and resolves live value hints', () => {
        const prompt = [
            '{{#when::{{firstmsgindex}}::<::2}}',
            '### Timeline (rookie era)',
            '{{#when::{{getglobalvar::toggle_dark}}::is::1}}',
            '어두운 분기',
            '{{/when}}',
            '{{:else}}',
            '### Timeline (veteran era)',
            '{{/when}}',
        ].join('\n')

        const mockEval = (cbs: string): string => {
            if (cbs === '{{firstmsgindex}}') return '1'
            if (cbs === '{{getglobalvar::toggle_dark}}') return '0'
            if (cbs.startsWith('{{#when::{{firstmsgindex}}::<::2}}')) return '__MINIRISU_CBS_PREVIEW_TRUE__'
            if (cbs.startsWith('{{#when::{{getglobalvar::toggle_dark}}::is::1}}')) return '__MINIRISU_CBS_PREVIEW_FALSE__'
            return ''
        }

        const res = evaluateCbsConditionPreview(prompt, { evaluator: mockEval })
        expect(res.hasConditionals).toBe(true)
        expect(res.activeBranchCount).toBe(1) // outer #when ON
        expect(res.inactiveBranchCount).toBe(2) // nested #when OFF + :else OFF
        expect(res.hasAnyActiveContent).toBe(true)

        const [outerWhen, outerElse] = res.nodes
        expect(outerWhen.kind).toBe('branch')
        expect(outerElse.kind).toBe('branch')
        if (outerWhen.kind === 'branch' && outerElse.kind === 'branch') {
            expect(outerWhen.active).toBe(true)
            expect(outerWhen.resolvedHints).toEqual([{ expr: 'firstmsgindex', value: '1' }])
            expect(outerElse.active).toBe(false)

            const nested = outerWhen.children.find((c) => c.kind === 'branch')
            expect(nested?.kind).toBe('branch')
            if (nested?.kind === 'branch') {
                expect(nested.active).toBe(false)
                expect(nested.resolvedHints).toEqual([{ expr: 'toggle_dark', value: '0' }])
            }
        }
    })

    it('forces nested branches OFF when their parent branch is OFF', () => {
        const prompt = [
            '{{#when::{{firstmsgindex}}::<::2}}',
            '{{#if {{equal::{{getglobalvar::toggle_a}}::1}}}}',
            '내부 켜짐 조건이어도 부모가 꺼지면 꺼짐',
            '{{/if}}',
            '{{/when}}',
        ].join('\n')

        const mockEval = (cbs: string): string => {
            if (cbs.startsWith('{{#when::')) return '__MINIRISU_CBS_PREVIEW_FALSE__'
            if (cbs.startsWith('{{#if ')) return '__MINIRISU_CBS_PREVIEW_TRUE__'
            return '3'
        }

        const res = evaluateCbsConditionPreview(prompt, { evaluator: mockEval })
        expect(res.activeBranchCount).toBe(0)
        expect(res.inactiveBranchCount).toBe(2)
        expect(res.hasAnyActiveContent).toBe(false)
    })
})
