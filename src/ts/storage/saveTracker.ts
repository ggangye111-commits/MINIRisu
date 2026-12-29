// MINIRisu: explicit dirty-tracking & immediate-flush coordination for saveDb().
//
// Risu's original saveDb() $effect only watches DBState.db.characters[selIdState] (the bot
// currently open on screen). When a background reply finishes or a plugin (Asset Maid, Memory Notes,
// Provider Manager) mutates another bot while Jeongmin is viewing a different screen, that bot's
// chaId was never added to changeTracker.character and its remotes/<chaId>.local.bin could be skipped.
//
// Recording dirty characters explicitly here guarantees every mutation is persisted regardless of
// which character is selected, and lets onPause / visibilitychange flush pending writes immediately.

export interface DirtySaveTarget {
    character: string[]
    chat: [string, string][]
    botPreset?: boolean
    modules?: boolean
}

export interface SaveStats {
    lastSavedAt: number
    lastDurationMs: number
    lastSizeBytes: number
    pendingDirtyCount: number
}

const dirtyCharacters = new Set<string>()
const dirtyChats = new Map<string, [string, string]>()
let dirtyBotPresets = false
let dirtyModules = false

let onDirtySignal: (() => void) | null = null
let immediateFlushRunner: (() => Promise<void>) | null = null

let lastSavedAt = 0
let lastDurationMs = 0
let lastSizeBytes = 0

export function setSaveDirtySignalHandler(handler: (() => void) | null) {
    onDirtySignal = handler
}

export function setImmediateFlushRunner(runner: (() => Promise<void>) | null) {
    immediateFlushRunner = runner
}

export function markCharacterDirty(chaId: string | undefined | null): boolean {
    if (typeof chaId !== 'string' || !chaId) return false
    dirtyCharacters.add(chaId)
    onDirtySignal?.()
    return true
}

export function markChatDirty(chaId: string | undefined | null, chatId?: string | undefined | null): boolean {
    if (typeof chaId !== 'string' || !chaId) return false
    dirtyCharacters.add(chaId)
    if (typeof chatId === 'string' && chatId) {
        dirtyChats.set(`${chaId}\0${chatId}`, [chaId, chatId])
    }
    onDirtySignal?.()
    return true
}

export function markCharacterDirtyByIndex(
    characters: Array<{ chaId?: string; chats?: Array<{ id?: string }> }> | undefined | null,
    charIndex: number,
    chatIndex?: number
): boolean {
    if (!Array.isArray(characters) || !Number.isInteger(charIndex)) return false
    const char = characters[charIndex]
    if (!char?.chaId) return false
    const chatId = Number.isInteger(chatIndex) ? char.chats?.[chatIndex!]?.id : undefined
    return markChatDirty(char.chaId, chatId)
}

export function markBotPresetsDirty(): void {
    dirtyBotPresets = true
    onDirtySignal?.()
}

export function markModulesDirty(): void {
    dirtyModules = true
    onDirtySignal?.()
}

export function hasExplicitDirty(): boolean {
    return dirtyCharacters.size > 0 || dirtyChats.size > 0 || dirtyBotPresets || dirtyModules
}

export function drainExplicitDirty(target: DirtySaveTarget): number {
    let added = 0
    for (const chaId of dirtyCharacters) {
        if (!target.character.includes(chaId)) {
            target.character.unshift(chaId)
        }
        added++
    }
    dirtyCharacters.clear()

    for (const pair of dirtyChats.values()) {
        const exists = target.chat.some(([c, ch]) => c === pair[0] && ch === pair[1])
        if (!exists) {
            target.chat.unshift(pair)
        }
    }
    dirtyChats.clear()

    if (dirtyBotPresets) {
        target.botPreset = true
        dirtyBotPresets = false
        added++
    }
    if (dirtyModules) {
        target.modules = true
        dirtyModules = false
        added++
    }
    return added
}

export function recordSaveCompleted(durationMs: number, sizeBytes: number, at = Date.now()) {
    lastSavedAt = at
    lastDurationMs = Math.max(0, Math.round(durationMs))
    lastSizeBytes = Math.max(0, sizeBytes)
}

export function getSaveStats(): SaveStats {
    return {
        lastSavedAt,
        lastDurationMs,
        lastSizeBytes,
        pendingDirtyCount: dirtyCharacters.size,
    }
}

export async function flushPendingSaveNow(): Promise<void> {
    if (!immediateFlushRunner) return
    await immediateFlushRunner()
}

export function resetSaveTrackerForTest() {
    dirtyCharacters.clear()
    dirtyChats.clear()
    dirtyBotPresets = false
    dirtyModules = false
    onDirtySignal = null
    immediateFlushRunner = null
    lastSavedAt = 0
    lastDurationMs = 0
    lastSizeBytes = 0
}
