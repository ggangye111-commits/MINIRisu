// AssetGod r017 Central-Directory + ZIP64 streaming ZIP reader & manifest-compatible writer.
// Reads the ZIP End-of-Central-Directory (EOCD / EOCD64) and extracts one file at a time so
// embedded PK\x03\x04 byte sequences inside images never break extraction and 200MB+ backups
// never spike memory.

import { inflateSync, strFromU8, strToU8, Zip, ZipPassThrough } from 'fflate'

export const ZIP_MANIFEST_NAME = '_assetgod_manifest.json'
export const ZIP_META_FILE_NAMES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini'])

const ZIP_SIG_EOCD = 0x06054b50
const ZIP_SIG_EOCD64 = 0x06064b50
const ZIP_SIG_EOCD64_LOCATOR = 0x07064b50
const ZIP_SIG_CENTRAL = 0x02014b50
const ZIP_SIG_LOCAL = 0x04034b50
const ZIP_EOCD_MIN_BYTES = 22
const ZIP_EOCD_MAX_COMMENT = 0xffff
const ZIP_U16_MAX = 0xffff
const ZIP_U32_MAX = 0xffffffff

export interface ZipDirectoryEntry {
    name: string
    flags: number
    method: number
    compressedSize: number
    size: number
    localOffset: number
}

export interface ZipManifestEntry {
    path: string
    name: string
    folder?: string
}

export interface ParsedZipManifest {
    byPath: Map<string, ZipManifestEntry>
    folders: string[]
}

async function readBlobBytes(blob: Blob, start: number, end: number): Promise<Uint8Array> {
    const slice = blob.slice(start, end)
    if (typeof slice.arrayBuffer === 'function') {
        return new Uint8Array(await slice.arrayBuffer())
    }
    return new Promise<Uint8Array>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
        reader.onerror = () => reject(reader.error ?? new Error('Blob read failed'))
        reader.readAsArrayBuffer(slice)
    })
}

function readU64(view: DataView, offset: number): number {
    const value = view.getBigUint64(offset, true)
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new Error('ZIP 크기가 너무 커서 읽을 수 없어요')
    }
    return Number(value)
}

export function parseZipManifest(bytes: Uint8Array | null): ParsedZipManifest | null {
    if (!bytes) return null
    try {
        const parsed = JSON.parse(new TextDecoder().decode(bytes))
        if (!parsed || !Array.isArray(parsed.entries)) return null
        const byPath = new Map<string, ZipManifestEntry>()
        for (const entry of parsed.entries) {
            if (entry && typeof entry.path === 'string' && typeof entry.name === 'string') {
                byPath.set(entry.path, {
                    path: entry.path,
                    name: entry.name,
                    folder: typeof entry.folder === 'string' ? entry.folder : '',
                })
            }
        }
        const folders = Array.isArray(parsed.folders)
            ? parsed.folders.filter((f: unknown): f is string => typeof f === 'string' && f.trim().length > 0)
            : []
        return { byPath, folders }
    } catch {
        return null
    }
}

export async function readZipDirectory(blob: Blob): Promise<ZipDirectoryEntry[]> {
    const total = blob.size || 0
    const tailStart = Math.max(0, total - (ZIP_EOCD_MIN_BYTES + ZIP_EOCD_MAX_COMMENT))
    const tail = await readBlobBytes(blob, tailStart, total)
    const tailView = new DataView(tail.buffer, tail.byteOffset, tail.byteLength)

    let eocd = -1
    for (let i = tail.length - ZIP_EOCD_MIN_BYTES; i >= 0; i--) {
        if (tailView.getUint32(i, true) === ZIP_SIG_EOCD) {
            eocd = i
            break
        }
    }
    if (eocd < 0) {
        throw new Error('ZIP 목차를 찾지 못했어요 (파일이 덜 받아졌거나 깨졌을 수 있어요)')
    }

    let count = tailView.getUint16(eocd + 10, true)
    let cdSize = tailView.getUint32(eocd + 12, true)
    let cdOffset = tailView.getUint32(eocd + 16, true)

    if (count === ZIP_U16_MAX || cdSize === ZIP_U32_MAX || cdOffset === ZIP_U32_MAX) {
        const loc = eocd - 20
        if (loc < 0 || tailView.getUint32(loc, true) !== ZIP_SIG_EOCD64_LOCATOR) {
            throw new Error('ZIP64 목차 위치를 찾지 못했어요')
        }
        const eocd64Offset = readU64(tailView, loc + 8)
        const rec = await readBlobBytes(blob, eocd64Offset, eocd64Offset + 56)
        const recView = new DataView(rec.buffer, rec.byteOffset, rec.byteLength)
        if (rec.length < 56 || recView.getUint32(0, true) !== ZIP_SIG_EOCD64) {
            throw new Error('ZIP64 목차가 깨졌어요')
        }
        count = readU64(recView, 32)
        cdSize = readU64(recView, 40)
        cdOffset = readU64(recView, 48)
    }

    const cd = await readBlobBytes(blob, cdOffset, cdOffset + cdSize)
    const view = new DataView(cd.buffer, cd.byteOffset, cd.byteLength)
    const entries: ZipDirectoryEntry[] = []
    let p = 0
    for (let n = 0; n < count; n++) {
        if (p + 46 > cd.length || view.getUint32(p, true) !== ZIP_SIG_CENTRAL) {
            throw new Error('ZIP 목차가 깨졌어요')
        }
        const flags = view.getUint16(p + 8, true)
        const method = view.getUint16(p + 10, true)
        let compressedSize = view.getUint32(p + 20, true)
        let size = view.getUint32(p + 24, true)
        const nameLen = view.getUint16(p + 28, true)
        const extraLen = view.getUint16(p + 30, true)
        const commentLen = view.getUint16(p + 32, true)
        let localOffset = view.getUint32(p + 42, true)
        const nameStart = p + 46
        const name = strFromU8(cd.subarray(nameStart, nameStart + nameLen), !(flags & 0x800))

        let e = nameStart + nameLen
        const extraEnd = e + extraLen
        while (e + 4 <= extraEnd) {
            const id = view.getUint16(e, true)
            const len = view.getUint16(e + 2, true)
            if (id === 0x0001) {
                let q = e + 4
                if (size === ZIP_U32_MAX) { size = readU64(view, q); q += 8 }
                if (compressedSize === ZIP_U32_MAX) { compressedSize = readU64(view, q); q += 8 }
                if (localOffset === ZIP_U32_MAX) { localOffset = readU64(view, q); q += 8 }
            }
            e += 4 + len
        }
        entries.push({ name, flags, method, compressedSize, size, localOffset })
        p = extraEnd + commentLen
    }
    return entries
}

/**
 * Streams through a ZIP Blob one entry at a time using its Central Directory.
 * Encrypted or unknown compression entries are skipped and returned in `skipped`.
 */
export async function forEachZipEntry(
    blob: Blob,
    onEntry: (path: string, bytes: Uint8Array) => Promise<void> | void,
    onProgress?: (doneBytes: number, totalBytes: number, currentName: string) => void
): Promise<{ skipped: string[] }> {
    const entries = await readZipDirectory(blob)
    const total = entries.reduce((sum, entry) => sum + entry.compressedSize, 0)
    const skipped: string[] = []
    let done = 0

    for (const entry of entries) {
        const header = await readBlobBytes(blob, entry.localOffset, entry.localOffset + 30)
        const headerView = new DataView(header.buffer, header.byteOffset, header.byteLength)
        if (header.length < 30 || headerView.getUint32(0, true) !== ZIP_SIG_LOCAL) {
            throw new Error(`ZIP 안 파일 위치가 맞지 않아요: ${entry.name}`)
        }
        const dataStart = entry.localOffset + 30 + headerView.getUint16(26, true) + headerView.getUint16(28, true)
        const isEncrypted = (entry.flags & 0x1) !== 0
        const isKnownMethod = entry.method === 0 || entry.method === 8

        if (!isEncrypted && isKnownMethod && !entry.name.endsWith('/')) {
            const raw = await readBlobBytes(blob, dataStart, dataStart + entry.compressedSize)
            const bytes = entry.method === 0
                ? new Uint8Array(raw) // detached-buffer-safe copy
                : inflateSync(raw, { out: new Uint8Array(entry.size) })
            await onEntry(entry.name, bytes)
        } else if (!entry.name.endsWith('/')) {
            skipped.push(entry.name.split('/').pop() || entry.name)
        }
        done += entry.compressedSize
        onProgress?.(done, total, entry.name)
    }

    return { skipped }
}

export interface StreamZipExportInput {
    items: Array<{
        name: string
        ext: string
        folder?: string
        readBytes: () => Promise<Uint8Array | null>
    }>
    folders: string[]
    sourceLabel?: string
    onProgress?: (done: number, total: number, currentName: string) => void
}

function sanitizeZipSegment(name: string): string {
    return name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim() || 'asset'
}

/**
 * Builds a streaming store-mode ZIP Blob with `_assetgod_manifest.json` so only one asset's
 * raw bytes stay in RAM at a time and original names/folders are preserved 100%.
 */
export async function buildAssetZipBlob(input: StreamZipExportInput): Promise<{ blob: Blob; count: number; failed: string[] }> {
    const parts: BlobPart[] = []
    const zip = new Zip((err, chunk) => {
        if (err) throw err
        if (chunk && chunk.length > 0) {
            parts.push(new Uint8Array(chunk))
        }
    })

    const usedPaths = new Set<string>()
    const manifestEntries: ZipManifestEntry[] = []
    const failed: string[] = []
    let count = 0

    for (let i = 0; i < input.items.length; i++) {
        const item = input.items[i]
        input.onProgress?.(i, input.items.length, item.name)
        try {
            const bytes = await item.readBytes()
            if (!bytes || bytes.length === 0) {
                failed.push(item.name)
                continue
            }
            const safeBase = sanitizeZipSegment(item.name)
            const ext = (item.ext || 'png').replace(/^\./, '').toLowerCase()
            const folderPrefix = item.folder ? `${sanitizeZipSegment(item.folder)}/` : ''
            let fileName = safeBase.toLowerCase().endsWith(`.${ext}`) ? safeBase : `${safeBase}.${ext}`
            let zipPath = `${folderPrefix}${fileName}`
            let seq = 2
            while (usedPaths.has(zipPath)) {
                const stem = fileName.replace(/\.[^.]+$/, '')
                zipPath = `${folderPrefix}${stem}_${seq++}.${ext}`
            }
            usedPaths.add(zipPath)

            const stream = new ZipPassThrough(zipPath)
            zip.add(stream)
            stream.push(bytes, true)

            manifestEntries.push({
                path: zipPath,
                name: item.name,
                folder: item.folder || '',
            })
            count++
        } catch {
            failed.push(item.name)
        }
    }

    const manifestPayload = {
        version: 2,
        source: input.sourceLabel || '',
        createdAt: new Date().toISOString(),
        folders: input.folders,
        entries: manifestEntries,
    }
    const manifestStream = new ZipPassThrough(ZIP_MANIFEST_NAME)
    zip.add(manifestStream)
    manifestStream.push(strToU8(JSON.stringify(manifestPayload, null, 2)), true)
    zip.end()

    input.onProgress?.(input.items.length, input.items.length, '')
    return {
        blob: new Blob(parts, { type: 'application/zip' }),
        count,
        failed,
    }
}
