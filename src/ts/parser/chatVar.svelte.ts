import { get } from 'svelte/store'
import { DBState, selectedCharID } from '../stores.svelte'
import { parseKeyValue } from '../util'
import { getCurrentCharacter, getCurrentChat } from '../storage/database.svelte'
import { workingCharIndex, workingChatIndex } from '../process/chatTarget'
import { markCharacterDirtyByIndex } from '../storage/saveTracker'

export type TogglePinScope = 'none' | 'bot' | 'chat'

export function getChatVar(key:string): string {
    const char = DBState.db.characters[workingCharIndex()]
    if(!char){
        return 'null'
    }
    const chat = char.chats[workingChatIndex()]
    chat.scriptstate ??= {}
    const state = (chat.scriptstate['$' + key])
    if(state === undefined || state === null){
        const defaultVariables = parseKeyValue(char.defaultVariables).concat(parseKeyValue(DBState.db.templateDefaultVariables))
        const findResult = defaultVariables.find((f) => {
            return f[0] === key
        })
        if(findResult){
            return findResult[1]
        }
        return 'null'
    }
    return state.toString()
}

export function setChatVar(key:string, value:string): boolean {
    const chat = DBState.db.characters[workingCharIndex()].chats[workingChatIndex()]
    chat.scriptstate ??= {}

    const stateKey = '$' + key
    if(chat.scriptstate[stateKey] === value){
        return false
    }

    chat.scriptstate[stateKey] = value
    return true
}

function getCurrentBotPinnedToggles(): Record<string, string> | undefined {
    const char = getCurrentCharacter() as any
    const map = char?.extentions?.minirisuPinnedToggles
    return map && typeof map === 'object' ? map : undefined
}

function markCurrentCharDirty(): void {
    const idx = workingCharIndex()
    if (typeof idx === 'number' && idx >= 0) {
        markCharacterDirtyByIndex(DBState.db.characters, idx, workingChatIndex())
    }
}

export function getGLChatVar(key:string): string {
    const chat = getCurrentChat()
    return chat?.GLGlobalVariables?.[key]
}

export function setGLChatVar(key:string, value:string) {
    const chat = getCurrentChat()
    if(chat){
        chat.GLGlobalVariables ??= {}
        chat.GLGlobalVariables[key] = value
        markCurrentCharDirty()
    }
}

export function setBotPinnedToggleVar(key: string, value: string): void {
    const char = getCurrentCharacter() as any
    if (!char) return
    char.extentions ??= {}
    char.extentions.minirisuPinnedToggles ??= {}
    char.extentions.minirisuPinnedToggles[key] = value
    markCurrentCharDirty()
}

export function getTogglePinState(key: string): TogglePinScope {
    const chatVal = getGLChatVar(key)
    if (chatVal !== undefined && chatVal !== 'null') {
        return 'chat'
    }
    const botMap = getCurrentBotPinnedToggles()
    if (botMap && botMap[key] !== undefined && botMap[key] !== 'null') {
        return 'bot'
    }
    return 'none'
}

export function getGlobalChatVar(key:string): string {
    const chatVal = getGLChatVar(key)
    if(chatVal !== undefined && chatVal !== 'null'){
        return chatVal
    }
    const botMap = getCurrentBotPinnedToggles()
    const botVal = botMap?.[key]
    if(botVal !== undefined && botVal !== 'null'){
        return botVal
    }
    return DBState.db.globalChatVariables[key] ?? 'null'
}

export function setGlobalChatVar(key:string, value:string) {
    const pinState = getTogglePinState(key)
    if (pinState === 'chat') {
        setGLChatVar(key, value)
        return
    }
    if (pinState === 'bot') {
        setBotPinnedToggleVar(key, value)
        return
    }
    if(getCurrentChat()?.useLocallySetGlobalVariables){
        setGLChatVar(key, value)
        return
    }
    else if(getGLChatVar(key) !== undefined){
        delete getCurrentChat().GLGlobalVariables[key]
    }
    DBState.db.globalChatVariables[key] = value
}

/**
 * Pins the toggle's CURRENT effective value to the bot or current chat immediately,
 * without needing to flip the toggle back and forth first.
 */
export function pinToggleCurrentValue(key: string, scope: 'bot' | 'chat'): void {
    const raw = getGlobalChatVar(key)
    const val = raw === 'null' ? '' : raw
    if (scope === 'chat') {
        setGLChatVar(key, val)
    } else {
        // Clear chat-level override if moving to bot-level pin
        const chat = getCurrentChat()
        if (chat?.GLGlobalVariables && key in chat.GLGlobalVariables) {
            delete chat.GLGlobalVariables[key]
        }
        setBotPinnedToggleVar(key, val)
    }
}

export function unpinToggle(key: string): boolean {
    let changed = false
    const chat = getCurrentChat()
    if (chat?.GLGlobalVariables && key in chat.GLGlobalVariables) {
        delete chat.GLGlobalVariables[key]
        changed = true
    }
    const botMap = getCurrentBotPinnedToggles()
    if (botMap && key in botMap) {
        delete botMap[key]
        changed = true
    }
    if (changed) markCurrentCharDirty()
    return changed
}

export function pinAllCurrentToggles(keys: string[], scope: 'bot' | 'chat'): void {
    for (const key of keys) {
        pinToggleCurrentValue(key, scope)
    }
}

export function unpinAllToggles(): void {
    let changed = false
    const chat = getCurrentChat()
    if (chat?.GLGlobalVariables && Object.keys(chat.GLGlobalVariables).length > 0) {
        chat.GLGlobalVariables = {}
        changed = true
    }
    const char = getCurrentCharacter() as any
    if (char?.extentions?.minirisuPinnedToggles && Object.keys(char.extentions.minirisuPinnedToggles).length > 0) {
        char.extentions.minirisuPinnedToggles = {}
        changed = true
    }
    if (changed) markCurrentCharDirty()
}

export function isLocallyHandledGlobalChatVar(key:string): boolean {
    return getTogglePinState(key) !== 'none'
}

export function removeLocallyHandledGlobalChatVar(key:string): boolean {
    return unpinToggle(key)
}
