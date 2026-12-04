// MINIRisu: chatting with several bots at once.
//
// Risu's generation code finds "its" bot and chat by asking for the *current* one (selectedCharID +
// chatPage) in about 140 places: triggers, Lua, chat variables, lorebook, regex scripts, the request
// builder... That only works while the screen stays on that chat, so Risu blocked switching bots during a
// reply. To let a reply run while Jeongmin is in another chat, a generation now *claims* its chat:
//
// - `runForChat(target, owner, fn)` runs `fn` with the chat lock held. While it is held, "the current
//   character/chat" (getCurrentCharacter, getCurrentChat, chat variables...) means the generation's chat,
//   not the one on screen.
// - Waiting for the network does not need the chat, so a generation lets go of the lock around those
//   waits with `outsideChat(owner, promise)`. That is when another chat's reply can run.
// - Code that is not a generation (the screen, buttons) sees the chat on screen whenever no generation
//   holds the lock. User actions that run chat logic (sending, input triggers) take the lock for the chat
//   on screen first, so they never act on another chat by accident.
//
// One generation keeps its chat for its whole run, including nested calls (continue, resend, streaming
// flushes) - the lock is re-entrant for the same owner.

import { get } from 'svelte/store'
import { DBState, selectedCharID } from '../stores.svelte'

export interface ChatTarget {
    charIndex: number
    chatIndex: number
}

interface Holder {
    owner: symbol
    target: ChatTarget
    depth: number
}

let holder: Holder | null = null
const waiting: Array<() => void> = []

/** The chat shown on screen. */
export function viewedTarget(): ChatTarget {
    const charIndex = get(selectedCharID)
    return { charIndex, chatIndex: DBState.db.characters?.[charIndex]?.chatPage ?? 0 }
}

/** Set while synchronous screen code runs (withViewedChat): it always means the chat on screen. */
let viewingNow = 0

/** The chat that chat logic should act on right now: the claiming generation's, else the one on screen. */
export function workingTarget(): ChatTarget {
    return holder && viewingNow === 0 ? holder.target : viewedTarget()
}

/** Index of the character chat logic should act on (replaces `get(selectedCharID)` in chat logic). */
export function workingCharIndex(): number {
    return holder && viewingNow === 0 ? holder.target.charIndex : get(selectedCharID)
}

/**
 * Run synchronous screen code (parsing a message for display) as the chat on screen, even while a reply
 * in another chat holds the lock. Synchronous, so nothing else can run in between.
 */
export function withViewedChat<T>(fn: () => T): T {
    viewingNow++
    try {
        return fn()
    } finally {
        viewingNow--
    }
}

/** Async screen code (rendering a message, a button's Lua): wait until no reply holds the lock, then run as the chat on screen. */
export function runForViewedChat<T>(fn: () => Promise<T> | T): Promise<T> {
    return runForChat(viewedTarget(), Symbol('screen'), fn)
}

/** Index of the chat room chat logic should act on inside its character (replaces `char.chatPage`). */
export function workingChatIndex(): number {
    return workingTarget().chatIndex
}

async function acquire(owner: symbol, target: ChatTarget) {
    while (holder && holder.owner !== owner) {
        await new Promise<void>(resolve => waiting.push(resolve))
    }
    if (holder) holder.depth++
    else holder = { owner, target, depth: 1 }
}

function release(owner: symbol) {
    if (!holder || holder.owner !== owner) return
    holder.depth--
    if (holder.depth > 0) return
    holder = null
    // Wake everyone; whoever runs first takes the lock, the others wait again.
    waiting.splice(0).forEach(resolve => resolve())
}

/** Run chat logic for `target` while holding the chat lock (re-entrant for the same owner). */
export async function runForChat<T>(target: ChatTarget, owner: symbol, fn: () => Promise<T> | T): Promise<T> {
    await acquire(owner, target)
    try {
        return await fn()
    } finally {
        release(owner)
    }
}

/**
 * Wait for something that does not touch the chat (the network) without holding the lock, so other
 * chats' replies can go on meanwhile. Takes the lock back, at the same depth, before returning.
 */
export async function outsideChat<T>(owner: symbol, work: Promise<T> | (() => Promise<T>)): Promise<T> {
    if (!holder || holder.owner !== owner) return typeof work === 'function' ? work() : work
    const { target, depth } = holder
    holder = null
    waiting.splice(0).forEach(resolve => resolve())
    try {
        return await (typeof work === 'function' ? work() : work)
    } finally {
        // Other work of the same generation (a streaming flush) may have taken the lock meanwhile;
        // add this call's depth on top of whatever is held now.
        await acquire(owner, target)
        holder!.depth += depth - 1
    }
}

// ------------------------------------------------------------------ which chats are generating

/** Key of a chat room that survives bots being added, removed or reordered. */
export function chatKey(target: ChatTarget): string {
    const char = DBState.db.characters?.[target.charIndex]
    const chat = char?.chats?.[target.chatIndex]
    return `${char?.chaId ?? target.charIndex}::${chat?.id ?? target.chatIndex}`
}

/** Chat rooms with a reply being written, by chatKey(). */
const generating = new Set<string>()
const generatingListeners = new Set<() => void>()

export function isGenerating(target: ChatTarget): boolean {
    return generating.has(chatKey(target))
}

/** Whether any chat room is currently writing a reply. */
export function hasAnyGenerating(): boolean {
    return generating.size > 0
}

/** Number of chat rooms currently writing a reply. */
export function activeGeneratingCount(): number {
    return generating.size
}

/** Is any chat room of this character writing a reply? (Its chat room must not change meanwhile.) */
export function isCharacterGenerating(charIndex: number): boolean {
    const chaId = DBState.db.characters?.[charIndex]?.chaId ?? charIndex
    for (const key of generating) if (key.startsWith(`${chaId}::`)) return true
    return false
}

export function setGenerating(target: ChatTarget, on: boolean) {
    const key = chatKey(target)
    if (on === generating.has(key)) return
    if (on) generating.add(key)
    else generating.delete(key)
    generatingListeners.forEach(listener => listener())
}

export function onGeneratingChange(listener: () => void): () => void {
    generatingListeners.add(listener)
    return () => generatingListeners.delete(listener)
}

// ------------------------------------------------------------------ network waits

/** Which generation an AbortSignal belongs to, so the fetch helpers can let go of its chat while waiting. */
const signalOwners = new WeakMap<AbortSignal, symbol>()

export function registerSignalOwner(signal: AbortSignal, owner: symbol) {
    signalOwners.set(signal, owner)
}

/**
 * Used by globalFetch / fetchNative: if the request belongs to the generation holding the chat lock,
 * wait for the network without the lock. Any other request runs as before.
 */
export function outsideChatForSignal<T>(signal: AbortSignal | undefined, work: () => Promise<T>): Promise<T> {
    const owner = signal ? signalOwners.get(signal) : undefined
    return owner ? outsideChat(owner, work) : work()
}

/** The chat room on screen changed (same bot, other room): busy indicators must look again. */
export function notifyViewedChatChanged() {
    generatingListeners.forEach(listener => listener())
}
