// MINIRisu: knowing when the phone is on mobile data, and how much data the app used this month.
// Android side: NetUsage.kt (window.MINIRisuNetUsage). Off Android (web, desktop) there is no bridge:
// nothing counts as mobile data and no usage is shown.

interface NetUsageBridge {
    isMetered(): boolean
    monthUsage(): string
}

declare global {
    interface Window {
        MINIRisuNetUsage?: NetUsageBridge
    }
}

export interface MonthUsage {
    month: string
    mobile: number
    wifi: number
    /** When counting started (ms); 0 when unknown. */
    since: number
    metered: boolean
}

function bridge(): NetUsageBridge | null {
    return typeof window !== 'undefined' ? window.MINIRisuNetUsage ?? null : null
}

/** True on mobile data (or any network Android calls metered, like a phone hotspot). */
export function isOnMobileData(): boolean {
    try {
        return bridge()?.isMetered() ?? false
    } catch {
        return false
    }
}

export function readMonthUsage(): MonthUsage | null {
    const b = bridge()
    if (!b) return null
    try {
        return JSON.parse(b.monthUsage()) as MonthUsage
    } catch {
        return null
    }
}

export function formatBytes(bytes: number): string {
    if (bytes < 1024 * 1024) return `${Math.max(0, Math.round(bytes / 1024))}KB`
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(bytes < 100 * 1024 * 1024 ? 1 : 0)}MB`
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)}GB`
}

/**
 * Before a big download: on mobile data, ask first; on Wi-Fi, go ahead without asking.
 * `what` says what will be downloaded ("빠진 에셋 120장", "앱 업데이트 48.2MB").
 */
export async function confirmBigDownloadOnMobileData(what: string): Promise<boolean> {
    if (!isOnMobileData()) return true
    // Loaded only when a question is needed: alert pulls in most of the app, which background code
    // like the asset sync (and its tests) should not load just to check the network.
    const { alertConfirm } = await import('../alert')
    return await alertConfirm(`지금 모바일 데이터에 연결돼 있어요.\n${what}을(를) 받으면 데이터가 꽤 쓰일 수 있어요.\n와이파이가 아니어도 지금 받을까요?`)
}
