// MINIRisu: official helper to insert or replace an assistant reply in a chat
// through RisuAI's real output post-processing pipeline (editoutput regexes,
// output triggers, reroll backup, dirty save tracking, and plugin events).
//
// Used by Provider Manager's "채팅에 넣기" button so truncated/logged replies
// enter the chat in one click with full regex/trigger/Asset Maid processing.

import { get } from 'svelte/store'
import { v4 } from 'uuid'
import { DBState, selectedCharID } from '../stores.svelte'
import { hydrateChat } from '../storage/lazyChats.svelte'
import { markCharacterDirtyByIndex } from '../storage/saveTracker'
import { processScriptFull } from './scripts'
import { runTrigger } from './triggers'
import { beginRerollTurn, completeRerollTurn } from './rerollHistory'
import { emitMinirisuPluginEvent } from '../plugins/apiV3/minirisuPluginBridge.svelte'
import { pluginV2 } from '../plugins/plugins.svelte'
import { emitCharReplyInserted } from '../gui/replyAutoJump'
import { devLog } from '../devlog.svelte'
import type { Message } from '../storage/database.svelte'

export interface InsertCharReplyOptions {
    characterIndex?: number
    chatIndex?: number
    /** 'append' adds a new assistant message; 'replaceLast' replaces the last char message if present (else appends). */
    mode?: 'append' | 'replaceLast'
    /** Apply RisuAI output-edit regex scripts (`editoutput`). Default: true. */
    runOutputRegex?: boolean
    /** Run RisuAI output triggers after inserting. Default: true. */
    runOutputTrigger?: boolean
    /** Optional model identifier stored in generationInfo. */
    model?: string
}

export interface InsertCharReplyResult {
    ok: boolean
    error?: string
    characterIndex?: number
    chatIndex?: number
    messageIndex?: number
    chatId?: string
    replaced?: boolean
}

export async function insertCharReply(
    rawText: string,
    options: InsertCharReplyOptions = {}
): Promise<InsertCharReplyResult> {
    if (typeof rawText !== 'string' || rawText.length === 0) {
        return { ok: false, error: '넣을 응답 내용이 비어 있습니다.' }
    }

    const characters = DBState.db?.characters
    if (!Array.isArray(characters)) {
        return { ok: false, error: '캐릭터 목록을 불러올 수 없습니다.' }
    }

    const charIndex = Number.isInteger(options.characterIndex)
        ? (options.characterIndex as number)
        : get(selectedCharID)
    const char = characters[charIndex]
    if (!char || !Array.isArray(char.chats)) {
        return { ok: false, error: '현재 열린 캐릭터를 찾을 수 없습니다.' }
    }

    const chatIndex = Number.isInteger(options.chatIndex)
        ? (options.chatIndex as number)
        : (char.chatPage ?? 0)
    const chat = char.chats[chatIndex]
    if (!chat) {
        return { ok: false, error: '현재 열린 채팅방을 찾을 수 없습니다.' }
    }

    await hydrateChat(chat)
    chat.message ??= []

    const mode = options.mode === 'replaceLast' ? 'replaceLast' : 'append'
    const lastIdx = chat.message.length - 1
    const canReplace = mode === 'replaceLast' && lastIdx >= 0 && chat.message[lastIdx]?.role === 'char'
    const roomKey = `${char.chaId ?? charIndex}:${chat.id ?? chatIndex}`

    let targetIndex: number
    let replaced = false
    const chatId = v4()

    if (canReplace) {
        targetIndex = lastIdx
        replaced = true
        beginRerollTurn(roomKey, lastIdx, [chat.message[lastIdx]])
    } else {
        targetIndex = chat.message.length
    }

    let processedText = rawText
    if (options.runOutputRegex !== false) {
        try {
            const scripted = await processScriptFull(char, processedText, 'editoutput', targetIndex)
            if (scripted && typeof scripted.data === 'string') {
                processedText = scripted.data
            }
        } catch (err) {
            devLog('warn', 'pipeline', 'insertCharReply 출력 정규식 처리 중 경고:', err)
        }
    }

    const newMessage: Message = {
        role: 'char',
        data: processedText,
        saying: char.chaId,
        time: Date.now(),
        chatId,
        generationInfo: {
            model: options.model || 'MINIRisu:insertCharReply',
            generationId: v4(),
        },
    }

    if (replaced) {
        chat.message[targetIndex] = newMessage
        completeRerollTurn(roomKey, targetIndex, [newMessage])
    } else {
        chat.message.push(newMessage)
    }
    chat.message = [...chat.message]
    char.reloadKeys = (char.reloadKeys ?? 0) + 1

    if (options.runOutputTrigger !== false) {
        try {
            const triggerResult = char.type === 'character' ? await runTrigger(char, 'output', { chat }) : null
            if (triggerResult && triggerResult.chat) {
                char.chats[chatIndex] = triggerResult.chat
            }
        } catch (err) {
            devLog('warn', 'pipeline', 'insertCharReply 출력 트리거 처리 중 경고:', err)
        }
    }

    markCharacterDirtyByIndex(characters, charIndex, chatIndex)
    const latestChat = char.chats[chatIndex]
    const listenerMessageIndex = Array.isArray(latestChat?.message)
        ? latestChat.message.findIndex((m) => m?.chatId === chatId)
        : -1
    if (pluginV2.chatOutput.size > 0 && latestChat) {
        const charSnapshot = $state.snapshot(char)
        const chatSnapshot = $state.snapshot(latestChat)
        for (const listener of pluginV2.chatOutput) {
            try {
                await listener({
                    char: charSnapshot,
                    chat: chatSnapshot,
                    characterIndex: charIndex,
                    chatIndex,
                    messageIndex: listenerMessageIndex,
                })
            } catch (err) {
                devLog('warn', 'pipeline', 'insertCharReply chatOutput 리스너 오류:', err)
            }
        }
    }
    emitMinirisuPluginEvent('messageUpdated', {
        characterIndex: charIndex,
        chatIndex,
        messageIndex: targetIndex,
        source: 'reply',
    })
    emitMinirisuPluginEvent('replyEnded', {
        characterIndex: charIndex,
        chatIndex,
        messageIndex: targetIndex,
        outcome: 'done',
    })
    emitCharReplyInserted({
        characterIndex: charIndex,
        chatIndex,
        messageIndex: targetIndex,
        messageId: chatId,
    })
    devLog('info', 'pipeline', `insertCharReply 완료 (${replaced ? '교체' : '추가'}, ${processedText.length}자): ${char.name}`)

    return {
        ok: true,
        characterIndex: charIndex,
        chatIndex,
        messageIndex: targetIndex,
        chatId,
        replaced,
    }
}
