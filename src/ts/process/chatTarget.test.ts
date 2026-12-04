import { describe, expect, it, vi } from 'vitest'

// chatTarget reads the chat on screen from the stores; give it two bots and a selection we control.
const state = vi.hoisted(() => ({ selected: 0 }))
vi.mock('../stores.svelte', () => ({
    DBState: { db: { characters: [
        { chaId: 'a', chatPage: 0, chats: [{ id: 'a0' }, { id: 'a1' }] },
        { chaId: 'b', chatPage: 0, chats: [{ id: 'b0' }] },
    ] } },
    selectedCharID: { subscribe: (run: (v: number) => void) => { run(state.selected); return () => {} } },
}))

import { outsideChat, runForChat, runForViewedChat, withViewedChat, workingCharIndex, isCharacterGenerating, setGenerating } from './chatTarget'

const A = { charIndex: 0, chatIndex: 1 }
const B = { charIndex: 1, chatIndex: 0 }
const tick = () => new Promise(r => setTimeout(r, 0))

describe('chat target lock', () => {
    it('a reply sees its own chat even when another one is on screen', async () => {
        state.selected = 1
        const owner = Symbol('a')
        const seen: number[] = []
        await runForChat(A, owner, async () => {
            seen.push(workingCharIndex())
            await tick()
            seen.push(workingCharIndex())
        })
        expect(seen).toEqual([0, 0])
        expect(workingCharIndex()).toBe(1)
    })

    it('two replies take turns, and each runs while the other waits for the network', async () => {
        const order: string[] = []
        let releaseNetwork!: () => void
        const network = new Promise<void>(r => { releaseNetwork = r })
        const a = Symbol('a'), b = Symbol('b')
        const replyA = runForChat(A, a, async () => {
            order.push(`A start ${workingCharIndex()}`)
            await outsideChat(a, network)
            order.push(`A after network ${workingCharIndex()}`)
        })
        await tick()
        const replyB = runForChat(B, b, async () => {
            order.push(`B ${workingCharIndex()}`)
        })
        await replyB
        releaseNetwork()
        await replyA
        expect(order).toEqual(['A start 0', 'B 1', 'A after network 0'])
    })

    it('is re-entrant for the same reply, including work done while it waits for the network', async () => {
        const a = Symbol('a')
        const log: string[] = []
        await runForChat(A, a, async () => {
            let releaseNetwork!: () => void
            const network = new Promise<void>(r => { releaseNetwork = r })
            const waiting = outsideChat(a, network)
            // a streaming flush of the same reply, started from a timer while it waits
            const flush = runForChat(A, a, async () => { log.push(`flush ${workingCharIndex()}`) })
            await flush
            releaseNetwork()
            await waiting
            await runForChat(A, a, async () => { log.push(`nested ${workingCharIndex()}`) })
            log.push(`end ${workingCharIndex()}`)
        })
        expect(log).toEqual(['flush 0', 'nested 0', 'end 0'])
        // fully released: screen code runs right away as the chat on screen
        state.selected = 1
        expect(await runForViewedChat(() => workingCharIndex())).toBe(1)
    })

    it('screen code always means the chat on screen, even while a reply holds the lock', async () => {
        state.selected = 1
        const a = Symbol('a')
        await runForChat(A, a, async () => {
            expect(workingCharIndex()).toBe(0)
            expect(withViewedChat(() => workingCharIndex())).toBe(1)
            expect(workingCharIndex()).toBe(0)
        })
    })

    it('knows when a bot is writing a reply', () => {
        expect(isCharacterGenerating(0)).toBe(false)
        setGenerating(A, true)
        expect(isCharacterGenerating(0)).toBe(true)
        expect(isCharacterGenerating(1)).toBe(false)
        setGenerating(A, false)
        expect(isCharacterGenerating(0)).toBe(false)
    })
})
