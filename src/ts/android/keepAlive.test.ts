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
    PLUGIN_AUTO_IO_GRACE_MS,
    PLUGIN_HOLD_MAX_MS,
    releaseAllPluginKeepAlives,
    releasePluginKeepAlive,
    updatePluginKeepAlive,
    withPluginAutoKeepAlive,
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

    it('keeps alive automatically across back-to-back plugin network calls and releases after grace period', async () => {
        const res1 = await withPluginAutoKeepAlive('DiaryLog', 'DiaryLog 작업 중…', async () => 'ok1')
        expect(res1).toBe('ok1')
        expect(calls).toEqual(['acquire plugin-auto:DiaryLog DiaryLog 작업 중…'])

        // Advance half the grace period and start a second call — must NOT release in between
        vi.advanceTimersByTime(PLUGIN_AUTO_IO_GRACE_MS / 2)
        expect(calls).toHaveLength(1)

        const res2 = await withPluginAutoKeepAlive('DiaryLog', 'DiaryLog 작업 중…', async () => 'ok2')
        expect(res2).toBe('ok2')
        expect(calls).toHaveLength(1)

        // After the full grace period following the last call, release cleanly
        vi.advanceTimersByTime(PLUGIN_AUTO_IO_GRACE_MS)
        expect(calls.at(-1)).toBe('release plugin-auto:DiaryLog')
    })
})
