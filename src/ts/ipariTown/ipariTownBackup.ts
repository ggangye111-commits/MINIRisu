import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { downloadFile, readImage } from '../globalApi.svelte'
import { saveIpariChibiAsset } from './ipariChibiGenerator'
import {
    distributeResidentsAcrossRooms,
    ipariTownStore,
    resolveIpariAssetUrl,
    respawnRoomActors,
    scheduleIpariTownSave,
} from './ipariTownStore.svelte'
import {
    IPARI_CHIBI_POSES,
    type IpariChibiPose,
    type IpariResidentProfile,
    type IpariTownPersistedState,
} from './ipariTownTypes'

const BACKUP_FORMAT = 'minirisu-ipari-town-backup-v1'

interface IpariTownBackupManifest {
    format: typeof BACKUP_FORMAT
    exportedAt: string
    data: Omit<IpariTownPersistedState, 'nai'> & {
        nai: Omit<IpariTownPersistedState['nai'], 'apiKey'>
    }
    /** Maps original asset path -> zip entry path (e.g. `sprites/s_0.png`) */
    spriteFileMap: Record<string, string>
}

export async function buildIpariTownBackupZipBytes(): Promise<{
    bytes: Uint8Array
    spriteCount: number
    profileCount: number
}> {
    const dataSnapshot: IpariTownPersistedState = JSON.parse(
        JSON.stringify(ipariTownStore.data)
    )
    // Strip manual API key before exporting backup file for credential safety
    const { apiKey: _omittedApiKey, ...safeNai } = dataSnapshot.nai

    const zipEntries: Record<string, Uint8Array> = {}
    const spriteFileMap: Record<string, string> = {}
    let spriteIdx = 0

    const assetPaths = new Set<string>()
    for (const prof of Object.values(dataSnapshot.profiles)) {
        if (!prof) continue
        for (const p of Object.values(prof.sprites || {})) {
            if (p) assetPaths.add(p)
        }
        for (const p of Object.values(prof.previousSprites || {})) {
            if (p) assetPaths.add(p)
        }
    }

    for (const assetPath of assetPaths) {
        try {
            const raw = await readImage(assetPath)
            if (raw && raw.byteLength > 0) {
                const entryPath = `sprites/chibi_${spriteIdx++}.png`
                zipEntries[entryPath] = raw
                spriteFileMap[assetPath] = entryPath
            }
        } catch {
            // Skip unreadable missing asset gracefully
        }
    }

    const manifest: IpariTownBackupManifest = {
        format: BACKUP_FORMAT,
        exportedAt: new Date().toISOString(),
        data: {
            ...dataSnapshot,
            nai: safeNai,
        },
        spriteFileMap,
    }

    zipEntries['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2))
    const bytes = zipSync(zipEntries, { level: 0 }) // PNGs are already compressed; level 0 is instant on mobile!
    return {
        bytes,
        spriteCount: spriteIdx,
        profileCount: Object.keys(dataSnapshot.profiles).length,
    }
}

export async function exportIpariTownBackupZip(): Promise<{
    fileName: string
    spriteCount: number
    profileCount: number
}> {
    const { bytes, spriteCount, profileCount } = await buildIpariTownBackupZipBytes()
    const dateStr = new Date().toLocaleDateString('sv')
    const fileName = `IpariTown_backup_${dateStr}.zip`
    await downloadFile(fileName, bytes)
    return { fileName, spriteCount, profileCount }
}

export async function importIpariTownBackupZipBytes(
    zipBytes: Uint8Array
): Promise<{ restoredProfiles: number; restoredSprites: number }> {
    const files = unzipSync(zipBytes)
    const manifestBytes = files['manifest.json']
    if (!manifestBytes) {
        throw new Error('이파리 타운 백업 파일이 아닙니다 (manifest.json 없음).')
    }
    const manifest = JSON.parse(strFromU8(manifestBytes)) as IpariTownBackupManifest
    if (manifest?.format !== BACKUP_FORMAT || !manifest.data?.profiles) {
        throw new Error('지원하지 않는 이파리 타운 백업 형식입니다.')
    }

    // 1. Restore all bundled PNG sprites into Risu asset storage
    const restoredPathMap = new Map<string, string>()
    let restoredSprites = 0
    for (const [oldAssetPath, zipEntryPath] of Object.entries(manifest.spriteFileMap || {})) {
        const pngBytes = files[zipEntryPath]
        if (!pngBytes || pngBytes.byteLength === 0) continue
        const newAssetId = await saveIpariChibiAsset(pngBytes, 'restored')
        restoredPathMap.set(oldAssetPath, newAssetId)
        resolveIpariAssetUrl(newAssetId)
        restoredSprites++
    }

    const remapPoseMap = (
        map?: Partial<Record<IpariChibiPose, string>>
    ): Partial<Record<IpariChibiPose, string>> => {
        if (!map) return {}
        const out: Partial<Record<IpariChibiPose, string>> = {}
        for (const [pose, oldPath] of Object.entries(map)) {
            if (!oldPath) continue
            out[pose as IpariChibiPose] = restoredPathMap.get(oldPath) ?? oldPath
        }
        return out
    }

    // 2. Merge restored resident profiles cleanly without wiping existing unrelated bots or manual API key
    let restoredProfiles = 0
    for (const [id, rawProf] of Object.entries<IpariResidentProfile>(manifest.data.profiles)) {
        if (!rawProf || typeof rawProf !== 'object') continue
        const existing = ipariTownStore.data.profiles[id]
        const remappedSprites = remapPoseMap(rawProf.sprites)
        const remappedPrev = remapPoseMap(rawProf.previousSprites)

        ipariTownStore.data.profiles[id] = {
            ...(existing || {}),
            ...rawProf,
            sprites: {
                ...(existing?.sprites || {}),
                ...remappedSprites,
            },
            previousSprites: {
                ...(existing?.previousSprites || {}),
                ...remappedPrev,
            },
            posePromptOverrides: {
                ...(existing?.posePromptOverrides || {}),
                ...(rawProf.posePromptOverrides || {}),
            },
            lastUpdated: Math.max(existing?.lastUpdated || 0, rawProf.lastUpdated || Date.now()),
        }
        restoredProfiles++
    }

    // 3. Restore non-credential town settings (base positive/negative prompts, pinnedOnlyMode, etc.)
    const currentApiKey = ipariTownStore.data.nai.apiKey
    ipariTownStore.data.pinnedOnlyMode =
        manifest.data.pinnedOnlyMode ?? ipariTownStore.data.pinnedOnlyMode
    ipariTownStore.data.showPersonaChibi =
        manifest.data.showPersonaChibi ?? ipariTownStore.data.showPersonaChibi
    ipariTownStore.data.autoBanterOnEnter =
        manifest.data.autoBanterOnEnter ?? ipariTownStore.data.autoBanterOnEnter
    if (manifest.data.nai) {
        ipariTownStore.data.nai = {
            ...ipariTownStore.data.nai,
            ...manifest.data.nai,
            apiKey: currentApiKey,
        }
    }

    scheduleIpariTownSave()
    distributeResidentsAcrossRooms(true)
    respawnRoomActors(ipariTownStore.data.activeRoomId)

    return { restoredProfiles, restoredSprites }
}

function sanitizeFileSegment(name: string): string {
    const cleaned = (name || 'chibi')
        .replace(/[\\/:*?"<>|\s]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 40)
    return cleaned || 'chibi'
}

/**
 * Save a single transparent PNG chibi pose directly to the device Downloads folder.
 */
export async function exportChibiPosePng(
    residentName: string,
    pose: IpariChibiPose,
    assetPath: string
): Promise<string> {
    const raw = await readImage(assetPath)
    if (!raw || raw.byteLength === 0) {
        throw new Error('저장할 치비 투명 PNG 데이터를 찾을 수 없어요.')
    }
    const fileName = `${sanitizeFileSegment(residentName)}_${pose}.png`
    await downloadFile(fileName, raw)
    return fileName
}

/**
 * Save all available transparent PNG poses of a resident to the device Downloads folder.
 */
export async function exportAllResidentPosesPng(
    profile: IpariResidentProfile
): Promise<string[]> {
    const saved: string[] = []
    for (const poseSpec of IPARI_CHIBI_POSES) {
        const assetPath = profile.sprites?.[poseSpec.id]
        if (!assetPath) continue
        const fileName = await exportChibiPosePng(profile.name, poseSpec.id, assetPath)
        saved.push(fileName)
    }
    if (saved.length === 0) {
        throw new Error('저장할 치비 도트가 아직 없어요.')
    }
    return saved
}
