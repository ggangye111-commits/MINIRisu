// Saving files on MINIRisu Android.
// The Android WebView ignores <a download> and cannot open blob: URLs, so downloads from Risu
// and from plugins went nowhere. MainActivity exposes window.MINIRisuFiles, which writes into
// the phone's Download folder. Bytes are sent in pieces so a big file never sits in memory twice.

interface MINIRisuFilesBridge {
    begin(fileName: string, mimeType: string): string
    append(id: string, base64: string): boolean
    finish(id: string): string
    abort(id: string): void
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
