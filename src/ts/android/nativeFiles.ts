// Saving files on MINIRisu Android.
// The Android WebView ignores <a download> and cannot open blob: URLs, so downloads from Risu
// and from plugins went nowhere. MainActivity exposes window.MINIRisuFiles, which writes into
// the phone's Download folder. Bytes are sent in pieces so a big file never sits in memory twice.

interface MINIRisuFilesBridge {
    begin(fileName: string, mimeType: string): string
    append(id: string, base64: string): boolean
    finish(id: string): string
    abort(id: string): void
    copyAppFile?(sourcePath: string, fileName: string, mimeType: string): string
}

declare global {
    interface Window {
        MINIRisuFiles?: MINIRisuFilesBridge
    }
}

// base64 grows data by 4/3; 768KB pieces keep each bridge call well under a few MB of string.
const PIECE_BYTES = 768 * 1024

export function hasNativeDownloads(): boolean {
    return typeof window !== 'undefined' && typeof window.MINIRisuFiles?.begin === 'function'
}

export function toBase64(bytes: Uint8Array): string {
    let binary = ''
    const step = 0x8000
    for (let i = 0; i < bytes.length; i += step) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step) as unknown as number[])
    }
    return btoa(binary)
}

/**
 * Writes data into the phone's Download folder.
 * @returns the name the file was saved under (Android may add " (1)" when the name is taken)
 */
export async function saveToDownloads(fileName: string, data: Blob | Uint8Array | ArrayBuffer, mimeType = ''): Promise<string> {
    const bridge = window.MINIRisuFiles
    if (!bridge) throw new Error('Native downloads are not available')
    const blob = data instanceof Blob ? data : new Blob([data as BlobPart])
    const id = bridge.begin(fileName || 'download', mimeType || blob.type || '')
    if (!id) throw new Error(`Could not create ${fileName} in the Download folder`)
    try {
        for (let offset = 0; offset < blob.size; offset += PIECE_BYTES) {
            const piece = new Uint8Array(await blob.slice(offset, offset + PIECE_BYTES).arrayBuffer())
            if (!bridge.append(id, toBase64(piece))) throw new Error(`Writing ${fileName} failed`)
        }
    } catch (error) {
        bridge.abort(id)
        throw error
    }
    const saved = bridge.finish(id)
    if (!saved) throw new Error(`Finishing ${fileName} failed`)
    return saved
}

/**
 * A file in the Download folder that is written in parts (Risu's LocalWriter: bot exports, backups,
 * module exports). Small writes are gathered into PIECE_BYTES pieces so a backup made of thousands of
 * tiny length headers does not turn into thousands of bridge calls.
 */
export class NativeDownloadWriter {
    private id = ''
    private pending: Uint8Array[] = []
    private pendingBytes = 0
    savedName = ''

    constructor(private fileName: string, private mimeType = '') {}

    open(): boolean {
        const bridge = window.MINIRisuFiles
        if (!bridge) return false
        this.id = bridge.begin(this.fileName || 'download', this.mimeType)
        return !!this.id
    }

    async write(data: Uint8Array): Promise<void> {
        this.pending.push(data)
        this.pendingBytes += data.byteLength
        if (this.pendingBytes >= PIECE_BYTES) this.flush()
    }

    private flush() {
        if (this.pendingBytes === 0) return
        const merged = new Uint8Array(this.pendingBytes)
        let offset = 0
        for (const part of this.pending) {
            merged.set(part, offset)
            offset += part.byteLength
        }
        this.pending = []
        this.pendingBytes = 0
        for (let at = 0; at < merged.byteLength; at += PIECE_BYTES) {
            if (!window.MINIRisuFiles!.append(this.id, toBase64(merged.subarray(at, at + PIECE_BYTES)))) {
                window.MINIRisuFiles!.abort(this.id)
                throw new Error(`Writing ${this.fileName} failed`)
            }
        }
    }

    async close(): Promise<void> {
        this.flush()
        this.savedName = window.MINIRisuFiles!.finish(this.id)
        if (!this.savedName) throw new Error(`Finishing ${this.fileName} failed`)
    }

    abort() {
        if (this.id) window.MINIRisuFiles?.abort(this.id)
    }
}

/**
 * Catches <a download> in a window and hands the file to `deliver` instead.
 * Covers both a.click() from code (also on links never added to the page) and taps on links.
 * Blobs are remembered when their URL is made, because a sandboxed plugin frame may not fetch
 * blob: URLs (its CSP blocks connect-src).
 *
 * This function is also stringified into plugin frames (see apiV3/factory.ts), so it must not
 * use anything from outside its own body.
 */
export function installDownloadInterceptor(win: Window, deliver: (fileName: string, blob: Blob) => void) {
    const w = win as Window & typeof globalThis
    if ((w as any).__minirisuDownloadInterceptor) return
    ;(w as any).__minirisuDownloadInterceptor = true

    const blobsByUrl = new Map<string, Blob>()
    const originalCreate = w.URL.createObjectURL
    const originalRevoke = w.URL.revokeObjectURL
    w.URL.createObjectURL = function (obj: Blob | MediaSource) {
        const url = originalCreate.call(w.URL, obj)
        if (obj instanceof w.Blob) blobsByUrl.set(url, obj)
        return url
    }
    w.URL.revokeObjectURL = function (url: string) {
        blobsByUrl.delete(url)
        return originalRevoke.call(w.URL, url)
    }

    const fileNameOf = (a: HTMLAnchorElement) => {
        const given = a.getAttribute('download')
        if (given) return given
        try {
            const last = decodeURIComponent(new w.URL(a.href).pathname.split('/').pop() || '')
            if (last) return last
        } catch (_) {}
        return 'download'
    }

    const dataUrlToBlob = (url: string) => {
        const comma = url.indexOf(',')
        const header = url.slice(5, comma)
        const isBase64 = header.endsWith(';base64')
        const mime = (isBase64 ? header.slice(0, -7) : header) || 'application/octet-stream'
        const body = url.slice(comma + 1)
        if (!isBase64) return new w.Blob([decodeURIComponent(body)], { type: mime })
        const binary = w.atob(body)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
        return new w.Blob([bytes], { type: mime })
    }

    const handle = (a: HTMLAnchorElement) => {
        const href = a.href
        const name = fileNameOf(a)
        const known = blobsByUrl.get(href)
        if (known) { deliver(name, known); return }
        if (href.startsWith('data:')) { deliver(name, dataUrlToBlob(href)); return }
        // Normal web addresses (same site or allowed by CORS). Plugin frames cannot fetch at all.
        w.fetch(href).then(res => {
            if (!res.ok) throw new Error('HTTP ' + res.status)
            return res.blob()
        }).then(blob => deliver(name, blob)).catch(error => {
            console.error('[MINIRisu] download failed:', href, error)
        })
    }

    const originalClick = w.HTMLAnchorElement.prototype.click
    w.HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
        if (this.hasAttribute('download') && this.href) { handle(this); return }
        return originalClick.call(this)
    }
    w.document.addEventListener('click', (event: MouseEvent) => {
        const target = event.target as Element | null
        const a = target?.closest?.('a[download]') as HTMLAnchorElement | null
        if (!a || !a.href) return
        event.preventDefault()
        handle(a)
    }, true)
}

/** Main window: send <a download> files straight to the Download folder. */
export function installNativeDownloads() {
    if (!hasNativeDownloads()) return
    installDownloadInterceptor(window, (fileName, blob) => {
        saveToDownloads(fileName, blob).catch(error => console.error('[MINIRisu] saving download failed:', fileName, error))
    })
}

/**
 * Extracts the local Android filesystem path from a Tauri asset protocol URL
 * (e.g. `http://asset.localhost/%2Fdata%2Fuser%2F0%2F...` or `https://asset.localhost/local/...`).
 */
export function extractLocalAssetPath(src: string): string | null {
    if (!src) return null
    try {
        const url = new URL(src, window.location.href)
        if (url.hostname !== 'asset.localhost') return null
        let rawPath = decodeURIComponent(url.pathname)
        if (rawPath.startsWith('/local/')) {
            rawPath = rawPath.slice('/local'.length)
        }
        // Tauri encodes `/data/...` as `/%2Fdata%2F...` -> after decode it starts with `//data/...`
        while (rawPath.startsWith('//')) {
            rawPath = rawPath.slice(1)
        }
        return rawPath.startsWith('/') ? rawPath : null
    } catch {
        return null
    }
}

export function inferImageExtension(src: string, mimeType = ''): string {
    const mime = mimeType.toLowerCase()
    if (mime.includes('png')) return 'png'
    if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg'
    if (mime.includes('webp')) return 'webp'
    if (mime.includes('gif')) return 'gif'
    const match = /\.(png|jpe?g|webp|gif)(?:$|[?#])/i.exec(src)
    if (match) return match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase()
    return 'png'
}

export function buildImageFileName(suggestedName: string | undefined, src: string, mimeType = ''): string {
    const ext = inferImageExtension(src, mimeType)
    const cleanBase = (suggestedName || '')
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
        .replace(/\.(png|jpe?g|webp|gif)$/i, '')
        .trim()
    const base = cleanBase || `MINIRisu_${Date.now()}`
    return `${base}.${ext}`
}

/**
 * Saves a chat image byte-for-byte without touching <canvas> so NovelAI PNG metadata chunks
 * remain 100% intact. Uses native file copy for AppData assets on Android (0 WebView RAM).
 */
export async function saveChatImageLossless(src: string, suggestedName?: string): Promise<string> {
    if (!src) throw new Error('Empty image source')
    const bridge = window.MINIRisuFiles
    const localPath = extractLocalAssetPath(src)

    if (bridge?.copyAppFile && localPath) {
        const fileName = buildImageFileName(suggestedName, localPath)
        const saved = bridge.copyAppFile(localPath, fileName, '')
        if (saved) return saved
    }

    const res = await fetch(src)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const blob = await res.blob()
    const fileName = buildImageFileName(suggestedName, src, blob.type)

    if (bridge) {
        return await saveToDownloads(fileName, blob, blob.type)
    }

    const url = URL.createObjectURL(blob)
    try {
        const a = document.createElement('a')
        a.href = url
        a.download = fileName
        a.click()
    } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
    return fileName
}
