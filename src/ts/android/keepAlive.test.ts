import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../process/chatTarget', () => ({
    hasAnyGenerating: () => false,
    onGeneratingChange: () => () => {},
}))
vi.mock('../process/replyProgress', () => ({
    activeReplies: () => [],
    onReplyProgress: () => () => {},
}))

import {
    holdKeepAliveForPlugin,
    PLUGIN_HOLD_MAX_MS,
    releaseAllPluginKeepAlives,
    releasePluginKeepAlive,
    updatePluginKeepAlive,
} from './keepAlive'

describe('plugin keep-alive holds', () => {
    const calls: string[] = []
    beforeEach(() => {
        calls.length = 0
        vi.useFakeTimers()
        ;(globalThis as any).window ??= globalThis
        ;(window as any).MINIRisuKeepAlive = {
            acquire: (reason: string, label: string) => calls.push(`acquire ${reason} ${label}`),
            release: (reason: string) => calls.push(`release ${reason}`),
            update: (reason: string, title: string, text: string) => calls.push(`update ${reason} ${title} ${text}`),
        }
    })
    afterEach(() => {
        vi.useRealTimers()
        delete (window as any).MINIRisuKeepAlive
    })

    it('holds, relabels and releases only for the plugin that owns the hold', () => {
        const id = holdKeepAliveForPlugin('AssetMaid', '삽화 그리는 중')
        expect(calls[0]).toBe(`acquire plugin:${id} 삽화 그리는 중`)
        expect(updatePluginKeepAlive('OtherPlugin', id, 'x')).toBe(false)
        expect(updatePluginKeepAlive('AssetMaid', id, '삽화 2/3')).toBe(true)
        expect(releasePluginKeepAlive('OtherPlugin', id)).toBe(false)
        expect(releasePluginKeepAlive('AssetMaid', id)).toBe(true)
        expect(calls.at(-1)).toBe(`release plugin:${id}`)
    })

    it('ends a forgotten hold at the time limit and on plugin unload', () => {
        const forgotten = holdKeepAliveForPlugin('TTS', undefined, 10 * PLUGIN_HOLD_MAX_MS)
        vi.advanceTimersByTime(PLUGIN_HOLD_MAX_MS)
        expect(calls.at(-1)).toBe(`release plugin:${forgotten}`)

        const a = holdKeepAliveForPlugin('MemoryNote')
        const b = holdKeepAliveForPlugin('MemoryNote')
        releaseAllPluginKeepAlives('MemoryNote')
        expect(calls.slice(-2)).toEqual([`release plugin:${a}`, `release plugin:${b}`])
    })
})
