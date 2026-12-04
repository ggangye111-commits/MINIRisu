// MINIRisu developer log: what went wrong, kept across restarts, so problems on the phone can
// be looked at later (Settings → MINIRisu → 개발자 창, src/lib/Others/DevConsole.svelte).
//
// Recorded:
// - errors and warnings (console.error / console.warn, uncaught errors, rejected promises)
// - the screen freezing: main-thread tasks longer than FREEZE_MS (PerformanceObserver 'longtask')
// - app going to the background and coming back, with how long it was away
// - anything else the app reports with devLog() (for example how long a save took)
// The newest MAX_ENTRIES are kept in localStorage. Errors are written at once, because the app
// may be killed right after one; quieter entries are written within a second.

export type DevLogLevel = 'error' | 'warn' | 'info'

export interface DevLogEntry {
    time: number
    level: DevLogLevel
    /** Where it came from: console, error, promise, freeze, lifecycle, save, ... */
    source: string
    message: string
}

const STORAGE_KEY = 'minirisu_devlog'
const MAX_ENTRIES = 600
const MAX_MESSAGE = 4000
const FREEZE_MS = 500

function loadSaved(): DevLogEntry[] {
    try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
        return Array.isArray(saved) ? saved : []
    } catch {
        return []
    }
}

export const devLogState = $state({ entries: loadSaved() as DevLogEntry[] })

let writeTimer: ReturnType<typeof setTimeout> | null = null
function persist() {
    if (writeTimer) { clearTimeout(writeTimer); writeTimer = null }
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify($state.snapshot(devLogState.entries)))
    } catch {
        // Storage full: drop the older half and try once more.
        devLogState.entries.splice(0, Math.floor(devLogState.entries.length / 2))
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify($state.snapshot(devLogState.entries))) } catch {}
    }
}

function describe(value: unknown): string {
    if (value instanceof Error) {
        const head = `${value.name}: ${value.message}`
        // V8 stacks already start with "Name: message"; don't print it twice
        if (!value.stack) return head
        return value.stack.startsWith(head) ? value.stack : `${head}\n${value.stack}`
    }
    if (typeof value === 'string') return value
    try { return JSON.stringify(value) } catch { return String(value) }
}

export function devLog(level: DevLogLevel, source: string, ...parts: unknown[]) {
    let message = parts.map(describe).join(' ')
    if (message.length > MAX_MESSAGE) message = message.slice(0, MAX_MESSAGE) + ' …'
    devLogState.entries.push({ time: Date.now(), level, source, message })
    if (devLogState.entries.length > MAX_ENTRIES) devLogState.entries.splice(0, devLogState.entries.length - MAX_ENTRIES)
    if (level === 'error') persist()
    else writeTimer ??= setTimeout(persist, 1000)
}

export function clearDevLog() {
    devLogState.entries = []
    persist()
}

let installed = false

export function installDevLog() {
    if (installed || typeof window === 'undefined') return
    installed = true

    // Console errors and warnings (the original output still happens).
    for (const level of ['error', 'warn'] as const) {
        const original = console[level].bind(console)
        console[level] = (...args: unknown[]) => {
            original(...args)
            try { devLog(level, 'console', ...args) } catch {}
        }
    }

    window.addEventListener('error', (e) => {
        devLog('error', 'error', e.error ?? `${e.message} (${e.filename}:${e.lineno}:${e.colno})`)
    })
    window.addEventListener('unhandledrejection', (e) => {
        devLog('error', 'promise', e.reason)
    })

    // Freezes: anything that blocked the screen for FREEZE_MS or more.
    try {
        new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
                if (entry.duration >= FREEZE_MS) {
                    devLog('warn', 'freeze', `화면이 ${Math.round(entry.duration)}ms 동안 멈춤`)
                }
            }
        }).observe({ type: 'longtask', buffered: true })
    } catch {
        // Not supported by this WebView.
    }

    // Background / foreground, to line freezes up with leaving and coming back.
    let hiddenAt = 0
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
            hiddenAt = Date.now()
            devLog('info', 'lifecycle', '앱이 뒤로 감')
            persist()
        } else {
            const away = hiddenAt ? Math.round((Date.now() - hiddenAt) / 1000) : 0
            devLog('info', 'lifecycle', `앱으로 돌아옴 (${away}초 만에)`)
        }
    })
    window.addEventListener('pagehide', persist)
    devLog('info', 'lifecycle', '앱 시작')
}

/** The whole log as plain text, for copying or saving to a file. */
export function devLogText(extra = ''): string {
    const lines = devLogState.entries.map(e => {
        const t = new Date(e.time)
        const stamp = `${t.toLocaleDateString('sv')} ${t.toLocaleTimeString('sv')}`
        return `[${stamp}] ${e.level.toUpperCase()} ${e.source}: ${e.message}`
    })
    return (extra ? extra + '\n\n' : '') + lines.join('\n')
}
