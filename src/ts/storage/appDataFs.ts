// Reading and writing files in Risu's AppData folder (save file, chats, assets, plugin storage).
//
// On desktop Tauri sends file bytes to Rust as binary, which is fast. On Android it cannot:
// the WebView does not hand request bodies to the app, so Tauri falls back to postMessage and
// turns every Uint8Array into a JSON list of numbers ("12,255,3,..."). A 30MB save became a
// 100MB+ string built on the page's main thread, twice per save (save + backup copy). That is
// what froze MINIRisu on every chat send and used so much memory.
//
// So on the MINIRisu APK:
// - writes go through MainActivity.AppFiles (window.MINIRisuAppFiles) in base64 pieces,
//   written to a temporary file and renamed when complete;
// - reads use the asset protocol URL (convertFileSrc), a plain GET that returns binary.
// Everywhere else the normal Tauri fs plugin is used.

import { writeFile as tauriWriteFile, readFile as tauriReadFile, BaseDirectory } from '@tauri-apps/plugin-fs'
import { convertFileSrc } from '@tauri-apps/api/core'
import { appDataDir, join } from '@tauri-apps/api/path'
import { toBase64 } from '../android/nativeFiles'

interface AppFilesBridge {
    begin(path: string): string
    append(id: string, base64: string): boolean
    commit(id: string, copyTo: string): string
    abort(id: string): void
}

declare global {
    interface Window {
        MINIRisuAppFiles?: AppFilesBridge
    }
}

// Same piece size as downloads: each bridge call stays around 1MB of string.
const PIECE_BYTES = 768 * 1024

function bridge(): AppFilesBridge | null {
    const b = typeof window !== 'undefined' ? window.MINIRisuAppFiles : undefined
    return typeof b?.begin === 'function' ? b : null
}

let appDataPath: Promise<string> | null = null
async function absolute(relPath: string): Promise<string> {
    appDataPath ??= appDataDir()
    return join(await appDataPath, relPath.replace(/^(\.\/)+/, ''))
}

export interface AppDataWriteOptions {
    /** Also keep a copy at this AppData path. On Android the phone makes the copy in the background. */
    copyTo?: string
}

/** Writes `data` to `relPath` inside AppData, replacing any existing file. */
export async function writeAppData(relPath: string, data: Uint8Array, options: AppDataWriteOptions = {}): Promise<void> {
    const native = bridge()
    if (!native) {
        await tauriWriteFile(relPath, data, { baseDir: BaseDirectory.AppData })
        if (options.copyTo) await tauriWriteFile(options.copyTo, data, { baseDir: BaseDirectory.AppData })
        return
    }
    const target = await absolute(relPath)
    const copyTo = options.copyTo ? await absolute(options.copyTo) : ''
    const id = native.begin(target)
    if (!id) throw new Error(`Could not open ${relPath} for writing`)
    try {
        for (let offset = 0; offset < data.length; offset += PIECE_BYTES) {
            if (!native.append(id, toBase64(data.subarray(offset, offset + PIECE_BYTES)))) {
                throw new Error(`Writing ${relPath} failed`)
            }
        }
    } catch (error) {
        native.abort(id)
        throw error
    }
    const problem = native.commit(id, copyTo)
    if (problem) throw new Error(`Saving ${relPath} failed: ${problem}`)
}

/** Reads a file from AppData (`relPath`), or from an absolute path when `absolutePath` is set. */
export async function readAppData(path: string, absolutePath = false): Promise<Uint8Array> {
    if (!bridge()) {
        return absolutePath
            ? tauriReadFile(path)
            : tauriReadFile(path, { baseDir: BaseDirectory.AppData })
    }
    const full = absolutePath ? path : await absolute(path)
    let problem: string
    try {
        const response = await fetch(convertFileSrc(full), { cache: 'no-store' })
        if (response.ok) return new Uint8Array(await response.arrayBuffer())
        problem = `HTTP ${response.status}`
    } catch (error) {
        problem = String(error)
    }
    // Record why the fast read failed (developer window), then read through Tauri, which reports a
    // missing file as an error like before.
    console.warn(`[appDataFs] fast read failed for ${full}: ${problem}; reading through Tauri`)
    return absolutePath ? tauriReadFile(path) : tauriReadFile(path, { baseDir: BaseDirectory.AppData })
}
