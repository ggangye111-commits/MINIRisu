// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { NativeDownloadWriter } from './nativeFiles'

function fakeBridge() {
    const files: Record<string, { name: string; chunks: string[]; done: boolean; aborted: boolean }> = {}
    let n = 0
    const bridge = {
        begin: vi.fn((name: string) => { const id = `f${++n}`; files[id] = { name, chunks: [], done: false, aborted: false }; return id }),
        append: vi.fn((id: string, b64: string) => { files[id].chunks.push(b64); return true }),
        finish: vi.fn((id: string) => { files[id].done = true; return files[id].name }),
        abort: vi.fn((id: string) => { files[id].aborted = true }),
    }
    ;(window as any).MINIRisuFiles = bridge
    return { bridge, files }
}

describe('NativeDownloadWriter', () => {
    it('saves under the given name and gathers small writes', async () => {
        const { bridge, files } = fakeBridge()
        const w = new NativeDownloadWriter('RFA.charx')
        expect(w.open()).toBe(true)
        for (let i = 0; i < 100; i++) await w.write(new Uint8Array([i]))
        await w.close()
        expect(bridge.begin).toHaveBeenCalledWith('RFA.charx', '')
        expect(bridge.append).toHaveBeenCalledTimes(1)
        const bytes = Uint8Array.from(atob(files.f1.chunks[0]), (c) => c.charCodeAt(0))
        expect([...bytes]).toEqual([...Array(100).keys()])
        expect(w.savedName).toBe('RFA.charx')
    })

    it('can throw away a half-written file', () => {
        const { files } = fakeBridge()
        const w = new NativeDownloadWriter('x.bin')
        w.open()
        w.abort()
        expect(files.f1.aborted).toBe(true)
    })
})
