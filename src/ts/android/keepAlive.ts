// MINIRisu Android keep-alive bridge.
// Holds a silent foreground service (KeepAliveService.kt) only while a chat reply or asset sync
// is running, so Android does not block DNS / sockets when Jeongmin briefly leaves the app.

import { hasAnyGenerating, onGeneratingChange } from '../process/chatTarget'

interface KeepAliveBridge {
    acquire(reason: string, label: string): void
    release(reason: string): void
}

declare global {
    interface Window {
        MINIRisuKeepAlive?: KeepAliveBridge
    }
}

function bridge(): KeepAliveBridge | null {
    const b = typeof window !== 'undefined' ? window.MINIRisuKeepAlive : undefined
    return typeof b?.acquire === 'function' ? b : null
}

export function acquireKeepAlive(reason: string, label: string) {
    try {
        bridge()?.acquire(reason, label)
    } catch {}
}

export function releaseKeepAlive(reason: string) {
    try {
        bridge()?.release(reason)
    } catch {}
}

let installed = false

export function installKeepAlive() {
    if (installed || !bridge()) return
    installed = true

    let chatHeld = false
    const syncChatKeepAlive = () => {
        const active = hasAnyGenerating()
        if (active === chatHeld) return
        chatHeld = active
        if (active) acquireKeepAlive('chat', '응답 받아오는 중…')
        else releaseKeepAlive('chat')
    }
    onGeneratingChange(syncChatKeepAlive)
    syncChatKeepAlive()
}
