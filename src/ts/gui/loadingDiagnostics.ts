/**
 * Loading diagnostics for the MINIRisu app.
 *
 * When the app gets stuck while loading there is no developer console on the phone,
 * so this records what the app asked the native side to do and how each request ended:
 *   - each native step of the loading sequence, marked with traced(): pending / done / failed, with timing
 *   - reads of local files through the asset protocol (fetch to asset.localhost)
 *   - errors and unhandled promise rejections
 *   - loading-step changes (LoadingStatusState)
 * The loading screen shows this when loading takes too long (LoadingDiagnostics.svelte).
 *
 * This file is imported first in main.ts so it also sees errors thrown while the app starts.
 */

export type DiagEntry = {
    id: number
    kind: 'invoke' | 'asset' | 'error' | 'step'
    label: string
    detail?: string
    start: number
    end?: number
    state: 'pending' | 'done' | 'failed' | 'info'
}

const MAX_ENTRIES = 300
const entries: DiagEntry[] = []
const startedAt = performance.now()
let nextId = 0

function add(entry: Omit<DiagEntry, 'id'>): DiagEntry {
    const full: DiagEntry = { id: nextId++, ...entry }
    entries.push(full)
    if (entries.length > MAX_ENTRIES) {
        // keep pending ones, they are what a hang is about
        const dropAt = entries.findIndex((e) => e.state !== 'pending')
        entries.splice(dropAt === -1 ? 0 : dropAt, 1)
    }
    return full
}

function describeArgs(args: unknown): string {
    if (args === undefined || args === null) {
        return ''
    }
    if (args instanceof Uint8Array || args instanceof ArrayBuffer) {
        return `<${(args as Uint8Array).byteLength} bytes>`
    }
    if (typeof args !== 'object') {
        return String(args).slice(0, 120)
    }
    try {
        return JSON.stringify(args, (_k, v) => {
            if (v instanceof Uint8Array || v instanceof ArrayBuffer) {
                return `<${v.byteLength} bytes>`
            }
            if (Array.isArray(v) && v.length > 20) {
                return `<array ${v.length}>`
            }
            return v
        }).slice(0, 200)
    } catch {
        return '<args>'
    }
}

function describeError(error: unknown): string {
    if (error instanceof Error) {
        return `${error.name}: ${error.message}`
    }
    try {
        return typeof error === 'string' ? error : JSON.stringify(error)
    } catch {
        return String(error)
    }
}

/**
 * Records one native step of the loading sequence (how long it took, or that it never answered).
 * Tauri locks window.__TAURI_INTERNALS__.invoke against changes (a security measure), so calls
 * cannot be watched from outside; the loading code marks its own native calls with this instead.
 */
export async function traced<T>(label: string, work: Promise<T>): Promise<T> {
    const entry = add({ kind: 'invoke', label, start: performance.now(), state: 'pending' })
    try {
        const result = await work
        entry.end = performance.now()
        entry.state = 'done'
        return result
    } catch (error) {
        entry.end = performance.now()
        entry.state = 'failed'
        entry.detail = describeError(error)
        throw error
    }
}

function tapAssetFetch() {
    const original = window.fetch.bind(window)
    window.fetch = (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        if (!/^(https?:\/\/asset\.localhost|asset:)/.test(url)) {
            return original(input, init)
        }
        const entry = add({ kind: 'asset', label: 'read file', detail: decodeURIComponent(url).slice(-120), start: performance.now(), state: 'pending' })
        return original(input, init).then(
            (res) => {
                entry.end = performance.now()
                entry.state = res.ok ? 'done' : 'failed'
                if (!res.ok) {
                    entry.detail += ` -> HTTP ${res.status}`
                }
                return res
            },
            (error) => {
                entry.end = performance.now()
                entry.state = 'failed'
                entry.detail += ` -> ${describeError(error)}`
                throw error
            },
        )
    }
}

function tapErrors() {
    window.addEventListener('error', (ev) => {
        add({ kind: 'error', label: 'error', detail: `${ev.message} @ ${ev.filename?.split('/').pop()}:${ev.lineno}`, start: performance.now(), state: 'info' })
    })
    window.addEventListener('unhandledrejection', (ev) => {
        add({ kind: 'error', label: 'unhandled rejection', detail: describeError(ev.reason), start: performance.now(), state: 'info' })
    })
}

/** Called by the loading screen whenever the loading step text changes. */
export function recordLoadingStep(text: string) {
    if (text) {
        add({ kind: 'step', label: 'step', detail: text, start: performance.now(), state: 'info' })
    }
}

export function getDiagEntries(): readonly DiagEntry[] {
    return entries
}

/** Plain-text report for copying. Times are seconds since the app started. */
export function formatDiagReport(now = performance.now()): string {
    const t = (ms: number) => ((ms - startedAt) / 1000).toFixed(1)
    const lines = [`MINIRisu loading report (${t(now)}s after start, ${navigator.userAgent})`]
    for (const e of entries) {
        const took = e.end !== undefined ? ` ${((e.end - e.start) / 1000).toFixed(2)}s` : e.state === 'pending' ? ` waiting ${((now - e.start) / 1000).toFixed(1)}s` : ''
        lines.push(`[${t(e.start)}] ${e.state.toUpperCase()} ${e.label}${took} ${e.detail ?? ''}`.trimEnd())
    }
    return lines.join('\n')
}

// Only the Tauri app has native calls to watch; the web version is left untouched.
// Diagnostics must never stop the app from starting, so a failing tap is only recorded.
if ((window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__) {
    for (const [name, tap] of [['asset fetch', tapAssetFetch], ['errors', tapErrors]] as const) {
        try {
            tap()
        } catch (error) {
            add({ kind: 'error', label: `diagnostics: ${name} tap failed`, detail: describeError(error), start: performance.now(), state: 'info' })
        }
    }
}
