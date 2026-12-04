// MINIRisu: Android onTrimMemory & background memory-trim bridge.
//
// When Android signals memory pressure (e.g. split-screen / multi-window with another app)
// or when the app goes to the background, release disposable caches and allow registered
// subsystems (such as lazy chat eviction) to shed memory before Android kills the process.

import { devLog } from '../devlog.svelte'
import { clearPathCache } from '../globalApi.svelte'
import { trimTokenizerCache } from '../tokenizer'

export type MemoryTrimHandler = (aggressive: boolean) => void | Promise<void>

declare global {
    interface Window {
        __minirisuTrimMemory?: (level: number) => void
    }
}

const handlers = new Set<MemoryTrimHandler>()

export function registerMemoryTrimHandler(handler: MemoryTrimHandler): () => void {
    handlers.add(handler)
    return () => handlers.delete(handler)
}

let lastTrimAt = 0
const MIN_TRIM_INTERVAL_MS = 2000

export async function runMemoryTrim(aggressive: boolean, reason: string) {
    const now = Date.now()
    if (!aggressive && now - lastTrimAt < MIN_TRIM_INTERVAL_MS) return
    lastTrimAt = now

    trimTokenizerCache()
    clearPathCache()

    for (const handler of handlers) {
        try {
            await handler(aggressive)
        } catch (err) {
            console.warn('[memoryTrim] handler failed:', err)
        }
    }

    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory
    const heapMb = mem ? Math.round(mem.usedJSHeapSize / 1048576) : null
    devLog(
        'info',
        'memory',
        `메모리 정리 (${reason}${heapMb !== null ? ` · JS ${heapMb}MB` : ''})`
    )
}

let installed = false

export function installMemoryTrim() {
    if (installed || typeof window === 'undefined') return
    installed = true

    // Android TRIM_MEMORY_RUNNING_LOW = 10, TRIM_MEMORY_UI_HIDDEN = 20, TRIM_MEMORY_BACKGROUND = 40
    window.__minirisuTrimMemory = (level: number) => {
        const aggressive = level >= 10
        void runMemoryTrim(aggressive, `Android level ${level}`)
    }

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
            void runMemoryTrim(false, '앱 숨김')
        }
    })
}
