import { describe, expect, it, vi } from 'vitest'

vi.mock('../stores.svelte', () => ({
    DBState: { db: { globalChatVariables: {}, characters: [] } },
    selectedCharID: { subscribe: (fn: (v: number) => void) => { fn(0); return () => {} } },
}))

vi.mock('../parser/parser.svelte', () => ({
    risuChatParser: vi.fn((s: string) => {
        const m = s.match(/^\{\{#when::(\d+)::<::2\}\}(.*?)\{\{:else\}\}(.*?)\{\{\/when\}\}$/s)
        if (m) {
            return Number(m[1]) < 2 ? m[2] : m[3]
        }
        const mVar = s.match(/^\{\{#when::([^:]+)::is::rookie\}\}(.*?)\{\{:else\}\}(.*?)\{\{\/when\}\}$/s)
        if (mVar) {
            return mVar[1] === 'rookie' ? mVar[2] : mVar[3]
        }
        return s
    }),
}))

import { clearCbsPreviewMemo, evaluateCbsConditionPreview, hasCbsConditional } from './cbsConditionPreview'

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

    it('evaluates against options.chatIndex (or Proxy-overridden chatPage) for past chatLore rooms without mutating chara.chatPage (#31-6)', () => {
        clearCbsPreviewMemo()
        const chara: any = {
            chaId: 'bot-1',
            chatPage: 1, // Active open chat is index 1 (fmIndex 5, era = veteran)
            chats: [
                { id: 'c0', fmIndex: 0, scriptstate: { $era: 'rookie' }, message: [] },
                { id: 'c1', fmIndex: 5, scriptstate: { $era: 'veteran' }, message: [] },
            ],
        }
        const prompt = '{{#when::{{firstmsgindex}}::<::2}}초기{{:else}}후기{{/when}}\n{{#when::{{getvar::era}}::is::rookie}}루키{{:else}}베테랑{{/when}}'

        // 1) Past chat index 0 via explicit `chatIndex: 0`
        const pastRes = evaluateCbsConditionPreview(prompt, { chara, chatIndex: 0 })
        expect(pastRes.activeBranchCount).toBe(2)
        expect(chara.chatPage).toBe(1) // never mutated!
        if (pastRes.nodes[0]?.kind === 'branch') {
            expect(pastRes.nodes[0].active).toBe(true)
            expect(pastRes.nodes[0].resolvedHints).toEqual([{ expr: 'firstmsgindex', value: '0' }])
        }

        // 2) Active chat index 1
        const currentRes = evaluateCbsConditionPreview(prompt, { chara, chatIndex: 1 })
        if (currentRes.nodes[0]?.kind === 'branch' && currentRes.nodes[1]?.kind === 'branch') {
            expect(currentRes.nodes[0].active).toBe(false) // fmIndex 5 < 2 is false
            expect(currentRes.nodes[1].active).toBe(true)  // :else is true
        }

        // 3) Read-only Proxy overriding chatPage to 0 (as passed to <CbsConditionPreview chara={cbsPreviewChara} />)
        const proxyChara = new Proxy(chara, {
            get(target, prop, receiver) {
                if (prop === 'chatPage') return 0
                return Reflect.get(target, prop, receiver)
            },
        })
        const proxyRes = evaluateCbsConditionPreview(prompt, { chara: proxyChara })
        if (proxyRes.nodes[0]?.kind === 'branch') {
            expect(proxyRes.nodes[0].active).toBe(true)
            expect(proxyRes.nodes[0].resolvedHints).toEqual([{ expr: 'firstmsgindex', value: '0' }])
        }
    })
})
