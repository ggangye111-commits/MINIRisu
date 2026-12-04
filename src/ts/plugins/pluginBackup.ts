// Download one plugin, back up every plugin, and restore that backup — built into MINIRisu,
// so no plugin manager is needed. Downloads go through downloadFile, which saves into the
// phone's Download folder on Android (see src/ts/android/nativeFiles.ts).
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate"
import { language } from "src/lang"
import { alertError, alertNormal } from "../alert"
import { downloadFile } from "../globalApi.svelte"
import { getDatabase } from "../storage/database.svelte"
import { selectSingleFile } from "../util"
import { importPlugin, loadPlugins, type RisuPlugin } from "./plugins.svelte"

const BACKUP_FORMAT = 'minirisu-plugins'
const MANIFEST_NAME = 'minirisu-plugins.json'

interface BackupEntry {
    file: string
    name: string
    displayName?: string
    enabled: boolean
    realArg: RisuPlugin['realArg']
}

function safeFileName(value: string) {
    return value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim() || 'plugin'
}

function dateStamp() {
    const d = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`
}

export async function exportPlugin(plugin: RisuPlugin) {
    await downloadFile(`${safeFileName(plugin.name)}.js`, plugin.script)
}

export async function backupAllPlugins() {
    const plugins = getDatabase().plugins ?? []
    const files: Record<string, Uint8Array> = {}
    const entries: BackupEntry[] = []
    for (const plugin of plugins) {
        let file = `${safeFileName(plugin.name)}.js`
        for (let n = 2; files[file]; n++) file = `${safeFileName(plugin.name)}_${n}.js`
        files[file] = strToU8(plugin.script)
        entries.push({
            file,
            name: plugin.name,
            displayName: plugin.displayName,
            enabled: plugin.enabled !== false,
            realArg: plugin.realArg ?? {}
        })
    }
    files[MANIFEST_NAME] = strToU8(JSON.stringify({ format: BACKUP_FORMAT, version: 1, date: new Date().toISOString(), plugins: entries }, null, 2))
    await downloadFile(`MINIRisu_plugins_${dateStamp()}.zip`, zipSync(files, { level: 6 }))
}

/**
 * Installs each plugin from a backup through the normal importPlugin checks
 * (it asks before overwriting one that is already installed), then puts back its
 * on/off state and the settings whose names the installed plugin still has.
 */
export async function restorePluginBackup() {
    const picked = await selectSingleFile(['zip'])
    if (!picked) return
    let entries: BackupEntry[]
    let files: Record<string, Uint8Array>
    try {
        files = unzipSync(picked.data)
        const manifest = JSON.parse(strFromU8(files[MANIFEST_NAME]))
        if (manifest?.format !== BACKUP_FORMAT || !Array.isArray(manifest.plugins)) throw new Error('bad manifest')
        entries = manifest.plugins
    } catch (error) {
        console.error(error)
        alertError(language.pluginBackupInvalid)
        return
    }

    let ok = 0
    const failed: string[] = []
    for (const entry of entries) {
        const label = entry.displayName || entry.name
        const code = files[entry.file]
        if (!code) { failed.push(label); continue }
        await importPlugin(strFromU8(code))
        const installed = (getDatabase().plugins ?? []).find(p => p.name === entry.name)
        if (!installed || installed.script !== strFromU8(code)) { failed.push(label); continue }
        for (const [key, value] of Object.entries(entry.realArg ?? {})) {
            if (key in installed.arguments) installed.realArg[key] = value
        }
        installed.enabled = entry.enabled
        ok++
    }
    await loadPlugins()
    const message = language.pluginRestoreResult.replace('{{ok}}', String(ok))
    if (failed.length) alertError(message + '\n' + language.pluginRestoreFailed.replace('{{names}}', failed.join(', ')))
    else alertNormal(message)
}
