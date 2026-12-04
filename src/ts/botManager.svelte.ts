// Bot manager, built into MINIRisu (replaces the "봇 관리의 신" plugin).
// Works on the live database directly, so trash / restore / delete use Risu's own fields and are
// saved by Risu's normal save. The plugin wrote the whole character list back through the plugin
// API, which could be undone by a later save or sync, so deleted bots came back.
//
// The plugin's memos, custom thumbnails, backup checkpoint and change history are kept in
// pluginStorage under the same keys, so they carry over.
import * as fflate from 'fflate'
import { v4 } from 'uuid'
import { alertConfirm, alertError, alertNormal, alertStore } from './alert'
import { exportCharacterCard } from './characterCards'
import { removeChar } from './characters'
import { downloadFile, readImage, saveAsset, VirtualWriter } from './globalApi.svelte'
import { safeStructuredClone } from './polyfill'
import { pluginStorage } from './process/coldstorage.svelte'
import type { character, groupChat } from './storage/database.svelte'
import { DBState } from './stores.svelte'

const KEY_MEMOS = 'cmv5_memos'
const KEY_THUMBS = 'cmv5_thumbs'
const KEY_BACKUP = 'cmv5_backup_state'
const KEY_HISTORY = 'cmv5_history_state'
const MAX_HISTORY = 200
/** Risu empties the trash on start for bots trashed longer ago than this (bootstrap.ts). */
export const TRASH_KEEP_DAYS = 3

export type Bot = character | groupChat

export interface BackupCheckpoint {
    timestamp: number
    totalChars: number
    characters: Record<string, { chatHash: number, lastChatTime?: number }>
}
export interface HistoryRecord { timestamp: number, charName: string, type: 'import' | 'update' | 'delete', details: string[], charKey?: string }
interface Snapshot { key: string, name: string, trashed: boolean, chatRooms: number, messages: number, image: string, hasImage: boolean, emotionImages: number, additionalAssets: number }

export const botManager = $state({
    memos: {} as Record<string, string>,
    thumbs: {} as Record<string, string>,
    checkpoint: null as BackupCheckpoint | null,
    history: [] as HistoryRecord[],
    lastSnapshot: {} as Record<string, Snapshot>,
    busy: '' as string,
    progress: null as number | null,
})

// ------------------------------------------------------------------ keys & counts

export const botKey = (bot: Bot, index: number) => bot.chaId || `idx:${index}:${bot.name ?? ''}`
export const botName = (bot: Bot, index: number) => (bot.name || (bot as character).nickname || `캐릭터 ${index}`).trim()

export function messageCount(bot: Bot) {
    return (bot.chats ?? []).reduce((n, chat) => n + (chat?.message?.length ?? 0), 0)
}
export function chatHash(bot: Bot) {
    return (bot.chats?.length ?? 0) + messageCount(bot)
}
export function lastChatTime(bot: Bot) {
    let latest = 0
    for (const chat of bot.chats ?? []) {
        const last = chat?.message?.[chat.message.length - 1] as { time?: number } | undefined
        latest = Math.max(latest, chat?.lastDate ?? 0, last?.time ?? 0)
    }
    return latest
}

/** Bots changed since the backup checkpoint: 'new' (not in it) or 'chat' (chats differ). */
export function changeType(bot: Bot, index: number): 'new' | 'chat' | null {
    const cp = botManager.checkpoint
    if (!cp || bot.trashTime) return null
    const saved = cp.characters?.[botKey(bot, index)] ?? cp.characters?.[String(index)]
    if (!saved) return 'new'
    return saved.chatHash !== chatHash(bot) ? 'chat' : null
}

// ------------------------------------------------------------------ storage

export async function loadBotManagerState() {
    const [memos, thumbs, checkpoint, history] = await Promise.all([
        pluginStorage.getItem(KEY_MEMOS), pluginStorage.getItem(KEY_THUMBS),
        pluginStorage.getItem(KEY_BACKUP), pluginStorage.getItem(KEY_HISTORY),
    ])
    botManager.memos = memos ?? {}
    botManager.thumbs = thumbs ?? {}
    botManager.checkpoint = checkpoint ?? null
    botManager.history = history?.history ?? []
    botManager.lastSnapshot = history?.lastState ?? {}
    trackChanges()
}

const saveHistory = () => pluginStorage.setItem(KEY_HISTORY, {
    history: $state.snapshot(botManager.history),
    lastState: $state.snapshot(botManager.lastSnapshot),
    intervalMinutes: 5,
    lastCheck: Date.now(),
})

export async function setMemo(bot: Bot, memo: string) {
    if (!bot.chaId) return
    if (memo.trim()) botManager.memos[bot.chaId] = memo.trim()
    else delete botManager.memos[bot.chaId]
    await pluginStorage.setItem(KEY_MEMOS, $state.snapshot(botManager.memos))
}

export async function setThumb(bot: Bot, dataUrl: string | null) {
    if (!bot.chaId) return
    if (dataUrl) botManager.thumbs[bot.chaId] = dataUrl
    else delete botManager.thumbs[bot.chaId]
    await pluginStorage.setItem(KEY_THUMBS, $state.snapshot(botManager.thumbs))
}

async function setCheckpoint(bots: { bot: Bot, index: number }[], merge: boolean) {
    const characters = merge ? { ...(botManager.checkpoint?.characters ?? {}) } : {}
    for (const { bot, index } of bots) characters[botKey(bot, index)] = { chatHash: chatHash(bot), lastChatTime: lastChatTime(bot) }
    botManager.checkpoint = {
        timestamp: Date.now(),
        totalChars: DBState.db.characters.filter(c => !c.trashTime).length,
        characters,
    }
    await pluginStorage.setItem(KEY_BACKUP, $state.snapshot(botManager.checkpoint))
}

export async function markCheckpointNow() {
    await setCheckpoint(activeBots(), false)
}

// ------------------------------------------------------------------ change history

function snapshot(bot: Bot, index: number): Snapshot {
    const image = typeof bot.image === 'string' ? bot.image : ''
    return {
        key: botKey(bot, index), name: botName(bot, index), trashed: !!bot.trashTime,
        chatRooms: bot.chats?.length ?? 0, messages: messageCount(bot),
        image: `${image.length}:${image.slice(0, 48)}`, hasImage: !!image,
        emotionImages: (bot as character).emotionImages?.length ?? 0,
        additionalAssets: ((bot as character).additionalAssets?.length ?? 0) + ((bot as character).ccAssets?.length ?? 0),
    }
}

/** Compares the bots with the last look and records what changed (done when the manager opens). */
export function trackChanges() {
    const before = botManager.lastSnapshot
    const hadBefore = Object.keys(before).length > 0
    const now: Record<string, Snapshot> = {}
    const records: HistoryRecord[] = []
    const time = Date.now()
    DBState.db.characters.forEach((bot, index) => {
        const snap = snapshot(bot, index)
        now[snap.key] = snap
        const last = before[snap.key]
        if (!last) {
            if (hadBefore) records.push({ timestamp: time, charName: snap.name, type: 'import', details: [snap.trashed ? '휴지통에 새 기록' : '새 봇 추가'], charKey: snap.key })
            return
        }
        const d: string[] = []
        if (!last.trashed && snap.trashed) d.push('휴지통으로 이동')
        if (last.trashed && !snap.trashed) d.push('휴지통에서 복구')
        const diff = (a: number, b: number, label: string) => { if (a !== b) d.push(`${label} ${b > a ? '+' : ''}${b - a}개`) }
        diff(last.chatRooms, snap.chatRooms, '채팅방')
        diff(last.messages, snap.messages, '메시지')
        if (last.hasImage !== snap.hasImage) d.push(snap.hasImage ? '메인 이미지 추가' : '메인 이미지 삭제')
        else if (last.image !== snap.image) d.push('메인 이미지 변경')
        diff(last.emotionImages, snap.emotionImages, '감정 이미지')
        diff(last.additionalAssets, snap.additionalAssets, '추가 에셋')
        if (d.length) records.push({ timestamp: time, charName: snap.name, type: 'update', details: d, charKey: snap.key })
    })
    if (hadBefore) {
        for (const key of Object.keys(before)) {
            if (!now[key]) records.push({ timestamp: time, charName: before[key].name, type: 'delete', details: ['영구 삭제'], charKey: key })
        }
    }
    botManager.lastSnapshot = now
    if (records.length) botManager.history = [...records, ...botManager.history].slice(0, MAX_HISTORY)
    saveHistory()
}

export function clearHistory() {
    botManager.history = []
    saveHistory()
}

// ------------------------------------------------------------------ helpers

export function activeBots() {
    return DBState.db.characters.map((bot, index) => ({ bot, index })).filter(({ bot }) => !bot.trashTime)
}

const safeName = (value: string) => value.replace(/[<>:"/\\|?*.,\u0000-\u001f]/g, '_').trim().slice(0, 80) || 'bot'
const today = () => new Date().toISOString().slice(0, 10)

function chatPayload(bot: Bot, index: number) {
    return {
        type: 'risuAllChats',
        ver: 3,
        meta: {
            charKey: botKey(bot, index), chaId: bot.chaId ?? '', name: bot.name ?? '', nickname: (bot as character).nickname ?? '',
            index, backedUpAt: Date.now(), chatCount: bot.chats?.length ?? 0, messageCount: messageCount(bot),
        },
        data: $state.snapshot(bot.chats ?? []),
        folders: $state.snapshot((bot as character).chatFolders ?? []),
    }
}

/** Streams files into one ZIP Blob, a file at a time (ZIP pieces leave JS memory as Blob parts). */
async function buildZip(files: AsyncIterable<[string, Uint8Array]>): Promise<Blob> {
    const parts: BlobPart[] = []
    let failure: Error | null = null
    let done!: () => void
    const finished = new Promise<void>(r => { done = r })
    const zip = new fflate.Zip((err, chunk, final) => {
        if (err) { failure = err; done(); return }
        if (chunk?.length) parts.push(new Blob([chunk]))
        if (final) done()
    })
    const used = new Set<string>()
    for await (const [name, data] of files) {
        let unique = name
        for (let n = 2; used.has(unique); n++) unique = name.replace(/(\.[^.]+)?$/, `_${n}$1`)
        used.add(unique)
        const entry = new fflate.ZipPassThrough(unique)
        zip.add(entry)
        entry.push(data, true)
        if (failure) throw failure
        await new Promise(r => setTimeout(r, 0))
    }
    zip.end()
    await finished
    if (failure) throw failure
    return new Blob(parts, { type: 'application/zip' })
}

async function blobBytes(blob: Blob) { return new Uint8Array(await blob.arrayBuffer()) }

async function busy<T>(label: string, job: () => Promise<T>): Promise<T | undefined> {
    if (botManager.busy) { alertError('이미 다른 작업을 하고 있어요'); return }
    botManager.busy = label
    botManager.progress = null
    try {
        return await job()
    } catch (e) {
        alertError(e)
    } finally {
        botManager.busy = ''
        botManager.progress = null
    }
}

// ------------------------------------------------------------------ chat backups

/** One bot: a .json file. Several: one ZIP. */
export function backupChats(targets: { bot: Bot, index: number }[], setAsCheckpoint: 'all' | 'merge' | false = false) {
    return busy('채팅 백업 중', async () => {
        if (targets.length === 0) return
        if (targets.length === 1) {
            const { bot, index } = targets[0]
            await downloadFile(`${safeName(botName(bot, index))}_chats_${today()}.json`, JSON.stringify(chatPayload(bot, index), null, 2))
        } else {
            let n = 0
            const blob = await buildZip((async function* () {
                for (const { bot, index } of targets) {
                    botManager.progress = (++n / targets.length) * 100
                    yield [`${safeName(botName(bot, index))}_chats.json`, new TextEncoder().encode(JSON.stringify(chatPayload(bot, index), null, 2))] as [string, Uint8Array]
                }
            })())
            await downloadFile(`chats_backup_${targets.length}_${today()}.zip`, await blobBytes(blob))
        }
        if (setAsCheckpoint) await setCheckpoint(targets, setAsCheckpoint === 'merge')
    })
}

interface ChatBackup { source: string, meta: Record<string, any>, chats: any[], folders: any[] }

function parseChatBackup(text: string, source: string, inherited: Record<string, any> = {}): ChatBackup | null {
    const payload = JSON.parse(text)
    if (!payload || !Array.isArray(payload.data)) return null
    if (payload.type && payload.type !== 'risuAllChats') return null
    return { source, meta: { ...inherited, ...(payload.meta ?? {}) }, chats: payload.data, folders: payload.folders ?? [] }
}

function readArchive(bytes: Uint8Array, source: string, depth = 0): ChatBackup[] {
    if (depth > 2) return []
    const entries = fflate.unzipSync(bytes)
    const cardNames: Record<string, Record<string, string>> = {}
    for (const [path, data] of Object.entries(entries)) {
        if (!/(^|\/)card\.json$/i.test(path)) continue
        try {
            const card = JSON.parse(new TextDecoder().decode(data))
            const d = card?.data ?? card ?? {}
            cardNames[path.replace(/[^/]*$/, '')] = { name: d.name ?? '', nickname: d.nickname ?? '' }
        } catch {}
    }
    const out: ChatBackup[] = []
    for (const [path, data] of Object.entries(entries)) {
        const lower = path.toLowerCase()
        if (lower.endsWith('/')) continue
        if (lower.endsWith('.json') && !/(^|\/)card\.json$/i.test(path)) {
            try {
                const parsed = parseChatBackup(new TextDecoder().decode(data), `${source}/${path}`, cardNames[path.replace(/[^/]*$/, '')] ?? {})
                if (parsed) out.push(parsed)
            } catch {}
        } else if (lower.endsWith('.zip') || lower.endsWith('.charx')) {
            try { out.push(...readArchive(data, `${source}/${path}`, depth + 1)) } catch {}
        }
    }
    return out
}

const normalize = (v: unknown) => String(v ?? '').normalize('NFKC').toLowerCase().replace(/[<>:"/\\|?*.,_\-\s]+/g, '')
const nameFromSource = (source: string) => (source.split(/[\\/]/).pop() ?? '').replace(/\.(json|zip|charx)$/i, '').replace(/_chats?(?:_\d{4}-\d{2}-\d{2})?$/i, '').replace(/^chats?_?/i, '')

function findTarget(backup: ChatBackup, used: Set<number>) {
    const meta = backup.meta
    const candidates = DBState.db.characters.map((bot, index) => ({ bot, index })).filter(({ bot, index }) => !bot.trashTime && !used.has(index))
    for (const field of ['chaId'] as const) {
        const hit = meta[field] && candidates.find(({ bot }) => bot[field] === meta[field])
        if (hit) return { ...hit, reason: 'ID' }
    }
    if (meta.charKey) {
        const hit = candidates.find(({ bot, index }) => botKey(bot, index) === meta.charKey)
        if (hit) return { ...hit, reason: 'ID' }
    }
    const names = new Set([meta.name, meta.nickname, nameFromSource(backup.source)].map(normalize).filter(Boolean))
    const byName = candidates.filter(({ bot }) => [bot.name, (bot as character).nickname].map(normalize).some(n => n && names.has(n)))
    if (byName.length === 1) return { ...byName[0], reason: '이름' }
    if (byName.length > 1 && Number.isInteger(meta.index)) {
        const hit = byName.find(({ index }) => index === meta.index)
        if (hit) return { ...hit, reason: '이름+위치' }
    }
    return null
}

/** Reads .json / .zip / .charx chat backups and puts each on the bot it belongs to. */
export function restoreChatBackups(files: { name: string, data: Uint8Array }[]) {
    return busy('채팅 복원 중', async () => {
        const backups: ChatBackup[] = []
        const errors: string[] = []
        for (const f of files) {
            try {
                if (/\.json$/i.test(f.name)) {
                    const parsed = parseChatBackup(new TextDecoder().decode(f.data), f.name)
                    if (parsed) backups.push(parsed); else errors.push(`${f.name}: 채팅 백업이 아니에요`)
                } else {
                    const found = readArchive(f.data, f.name)
                    if (found.length) backups.push(...found); else errors.push(`${f.name}: 채팅 백업을 찾지 못했어요`)
                }
            } catch (e) {
                errors.push(`${f.name}: ${(e as Error).message}`)
            }
        }
        const used = new Set<number>()
        const matches: { index: number, bot: Bot, backup: ChatBackup, reason: string }[] = []
        const unmatched: string[] = []
        for (const backup of backups) {
            const target = findTarget(backup, used)
            const label = backup.meta.name || backup.meta.nickname || nameFromSource(backup.source) || backup.source
            if (!target) { unmatched.push(label); continue }
            used.add(target.index)
            matches.push({ ...target, backup })
        }
        if (matches.length === 0) {
            alertError(`맞는 봇을 찾지 못했어요.${unmatched.length ? '\n' + unmatched.join(', ') : ''}${errors.length ? '\n' + errors.join('\n') : ''}`)
            return
        }
        const preview = matches.slice(0, 10).map(m => `- ${m.backup.meta.name || nameFromSource(m.backup.source)} → ${botName(m.bot, m.index)} (채팅방 ${m.backup.chats.length}개, ${m.reason})`).join('\n')
        const ok = await alertConfirm(`${matches.length}개 봇의 채팅을 백업 내용으로 바꿀게요.\n${preview}${matches.length > 10 ? `\n- 외 ${matches.length - 10}개` : ''}${unmatched.length ? `\n\n못 찾음 ${unmatched.length}개: ${unmatched.slice(0, 10).join(', ')}` : ''}\n\n계속할까요?`)
        if (!ok) return
        for (const m of matches) {
            const bot = DBState.db.characters[m.index]
            bot.chats = m.backup.chats
            ;(bot as character).chatFolders = m.backup.folders
            bot.chatPage = Math.min(bot.chatPage ?? 0, Math.max(0, bot.chats.length - 1))
            botManager.history.unshift({ timestamp: Date.now(), charName: botName(bot, m.index), type: 'update', details: [`채팅 백업 복원 (채팅방 ${m.backup.chats.length}개)`], charKey: botKey(bot, m.index) })
        }
        await setCheckpoint(matches.map(m => ({ bot: DBState.db.characters[m.index], index: m.index })), true)
        trackChanges()
        alertNormal(`${matches.length}개 봇의 채팅을 되살렸어요${unmatched.length ? ` (못 찾은 ${unmatched.length}개는 건너뜀)` : ''}`)
    })
}

// ------------------------------------------------------------------ character files

async function charxBytes(bot: character, index: number, withAssets: boolean): Promise<Uint8Array> {
    const copy = safeStructuredClone($state.snapshot(bot)) as character
    if (!withAssets) {
        copy.emotionImages = []
        copy.additionalAssets = []
        copy.ccAssets = []
    }
    const writer = new VirtualWriter()
    try {
        await exportCharacterCard(copy, 'charx', { spec: 'v3', writer, extraFiles: { 'chats.json': JSON.stringify(chatPayload(bot, index), null, 2) }, keepChatIllustrations: true })
    } finally {
        // With a writer given, the exporter leaves its progress window open for the caller.
        alertStore.set({ type: 'none', msg: '' })
    }
    return writer.buf.buffer
}

/** CHARX with the chats inside. One bot: a .charx file. Several: one ZIP of .charx files. */
export function backupCharx(targets: { bot: Bot, index: number }[], withAssets: boolean) {
    return busy('CHARX 만드는 중', async () => {
        const bots = targets.filter(t => t.bot.type !== 'group') as { bot: character, index: number }[]
        if (bots.length === 0) { alertError('그룹은 CHARX로 만들 수 없어요'); return }
        const suffix = withAssets ? '' : '_no_assets'
        if (bots.length === 1) {
            const { bot, index } = bots[0]
            await downloadFile(`${safeName(botName(bot, index))}${suffix}_${today()}.charx`, await charxBytes(bot, index, withAssets))
            return
        }
        let n = 0
        const blob = await buildZip((async function* () {
            for (const { bot, index } of bots) {
                botManager.progress = (n++ / bots.length) * 100
                yield [`${safeName(botName(bot, index))}${suffix}.charx`, await charxBytes(bot, index, withAssets)] as [string, Uint8Array]
            }
        })())
        await downloadFile(`charx${suffix}_${bots.length}_${today()}.zip`, await blobBytes(blob))
    })
}

/** Only the emotion images and additional assets, in folders per bot. */
export function backupAssetsOnly(targets: { bot: Bot, index: number }[]) {
    return busy('에셋 모으는 중', async () => {
        const tasks: [string, string][] = []
        for (const { bot, index } of targets) {
            if (bot.type === 'group') continue
            const dir = safeName(botName(bot, index))
            for (const [name, path] of (bot as character).additionalAssets ?? []) if (path) tasks.push([`${dir}/assets/${safeName(name)}`, path])
            for (const [name, path] of (bot as character).emotionImages ?? []) if (path) tasks.push([`${dir}/emotions/${safeName(name)}`, path])
        }
        if (tasks.length === 0) { alertError('담을 에셋이 없어요'); return }
        let n = 0
        let missing = 0
        const blob = await buildZip((async function* () {
            for (const [name, path] of tasks) {
                botManager.progress = (++n / tasks.length) * 100
                try {
                    const data = await readImage(path)
                    if (!data) { missing++; continue }
                    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data as ArrayBuffer)
                    yield [`${name}.${detectExt(bytes)}`, bytes] as [string, Uint8Array]
                } catch {
                    missing++
                }
            }
        })())
        await downloadFile(`assets_${targets.length}_${today()}.zip`, await blobBytes(blob))
        if (missing) alertNormal(`에셋 ${tasks.length - missing}개를 담았어요 (${missing}개는 파일이 없어서 건너뜀)`)
    })
}

function detectExt(b: Uint8Array) {
    if (b[0] === 0x89 && b[1] === 0x50) return 'png'
    if (b[0] === 0xff && b[1] === 0xd8) return 'jpg'
    if (b[0] === 0x47 && b[1] === 0x49) return 'gif'
    if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45) return 'webp'
    if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return 'mp3'
    if (b[0] === 0x4f && b[1] === 0x67) return 'ogg'
    return 'bin'
}

// ------------------------------------------------------------------ trash

export async function moveToTrash(targets: { bot: Bot, index: number }[]) {
    const now = Date.now()
    for (const { index } of targets) DBState.db.characters[index].trashTime = now
    trackChanges()
}

export async function restoreFromTrash(targets: { bot: Bot, index: number }[]) {
    for (const { index } of targets) delete DBState.db.characters[index].trashTime
    trackChanges()
}

/** Removes for good through Risu's own removeChar (it also fixes the list order and selection). */
export async function deleteForever(targets: { bot: Bot, index: number }[]) {
    const ok = await alertConfirm(`${targets.length}개 봇을 영구 삭제할게요. 되돌릴 수 없어요. 계속할까요?`)
    if (!ok) return
    const ids = targets.map(t => t.bot.chaId).filter(Boolean)
    for (const id of ids) await removeChar(id, '', 'permanentForce')
    trackChanges()
}

// ------------------------------------------------------------------ personas

export function backupPersonas() {
    return busy('페르소나 백업 중', async () => {
        const personas = DBState.db.personas ?? []
        if (personas.length === 0) { alertError('페르소나가 없어요'); return }
        const icons: [string, Uint8Array][] = []
        const list = personas.map((p, i) => {
            const copy = $state.snapshot(p) as Record<string, any>
            copy.icon = ''
            return { copy, icon: p.icon, i }
        })
        for (const item of list) {
            if (!item.icon) continue
            try {
                const data = await readImage(item.icon)
                if (!data) continue
                const bytes = data instanceof Uint8Array ? data : new Uint8Array(data as ArrayBuffer)
                const path = `persona_icons/${String(item.i + 1).padStart(3, '0')}_${safeName(item.copy.name ?? 'persona')}.${detectExt(bytes)}`
                icons.push([path, bytes])
                item.copy._cmBackupIcon = path
            } catch {
                item.copy._cmIconMissing = true
            }
        }
        const manifest = { type: 'risuPersonaBackup', ver: 1, exportedAt: Date.now(), selectedPersona: DBState.db.selectedPersona ?? 0, data: list.map(x => x.copy) }
        const blob = await buildZip((async function* () {
            for (const icon of icons) yield icon
            yield ['persona_manifest.json', new TextEncoder().encode(JSON.stringify(manifest, null, 2))] as [string, Uint8Array]
        })())
        await downloadFile(`personas_backup_${today()}.zip`, await blobBytes(blob))
    })
}

export function restorePersonas(file: { name: string, data: Uint8Array }) {
    return busy('페르소나 복원 중', async () => {
        const entries = fflate.unzipSync(file.data)
        const manifestPath = Object.keys(entries).find(p => /(^|\/)persona_manifest\.json$/i.test(p))
        if (!manifestPath) { alertError('persona_manifest.json이 없어요'); return }
        const manifest = JSON.parse(new TextDecoder().decode(entries[manifestPath]))
        if (manifest?.type !== 'risuPersonaBackup' || !Array.isArray(manifest.data)) { alertError('페르소나 백업 파일이 아니에요'); return }
        const same = (a: any, b: any) => (a.id && b.id && a.id === b.id) ||
            (normalize(a.name) === normalize(b.name) && String(a.personaPrompt ?? '').trim() === String(b.personaPrompt ?? '').trim())
        const existing = DBState.db.personas ?? []
        const fresh = manifest.data.filter((p: any) => !existing.some(e => same(e, p)))
        if (fresh.length === 0) { alertNormal('모든 페르소나가 이미 있어요'); return }
        if (!(await alertConfirm(`페르소나 ${fresh.length}개를 목록 뒤에 더할게요. 있던 페르소나는 그대로예요. 계속할까요?`))) return
        for (const p of fresh) {
            const iconPath = p._cmBackupIcon
            delete p._cmBackupIcon
            delete p._cmIconMissing
            p.icon = iconPath && entries[iconPath] ? await saveAsset(entries[iconPath]) : ''
            p.id ||= v4()
            DBState.db.personas.push(p)
        }
        alertNormal(`페르소나 ${fresh.length}개를 되살렸어요`)
    })
}

// ------------------------------------------------------------------ thumbnails

/** Crops an image file to 3:4 and returns a small JPEG data URL (as the plugin did). */
export function cropThumbnail(file: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file)
        const img = new Image()
        img.onload = () => {
            const ratio = 3 / 4
            let w = img.width, h = img.height, x = 0, y = 0
            if (w / h > ratio) { const nw = Math.round(h * ratio); x = Math.round((w - nw) / 2); w = nw }
            else { const nh = Math.round(w / ratio); y = Math.round((h - nh) / 2); h = nh }
            const outH = Math.min(h, 360), outW = Math.round(outH * ratio)
            const canvas = document.createElement('canvas')
            canvas.width = outW
            canvas.height = outH
            canvas.getContext('2d')!.drawImage(img, x, y, w, h, 0, 0, outW, outH)
            URL.revokeObjectURL(url)
            resolve(canvas.toDataURL('image/jpeg', 0.82))
        }
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('그림을 읽지 못했어요')) }
        img.src = url
    })
}
