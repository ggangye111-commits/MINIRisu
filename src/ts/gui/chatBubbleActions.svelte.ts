export type BubbleActionId =
    | 'translate'
    | 'edit'
    | 'copy'
    | 'tts'
    | 'remove'
    | 'bookmark'
    | 'branch'
    | 'disable'
    | 'disableAbove'

export type BubbleActionPlacement = 'bar' | 'menu' | 'hidden'

export interface BubbleActionMeta {
    id: BubbleActionId
    label: string
    defaultPlacement: BubbleActionPlacement
}

export const BUBBLE_ACTION_LIST: BubbleActionMeta[] = [
    { id: 'edit', label: '수정', defaultPlacement: 'bar' },
    { id: 'translate', label: '번역', defaultPlacement: 'menu' },
    { id: 'copy', label: '복사', defaultPlacement: 'menu' },
    { id: 'tts', label: 'TTS (읽기)', defaultPlacement: 'menu' },
    { id: 'remove', label: '삭제', defaultPlacement: 'menu' },
    { id: 'bookmark', label: '북마크', defaultPlacement: 'menu' },
    { id: 'branch', label: '분기', defaultPlacement: 'menu' },
    { id: 'disable', label: '메시지 끄기', defaultPlacement: 'menu' },
    { id: 'disableAbove', label: '위쪽 다 끄기', defaultPlacement: 'menu' },
]

export type BubbleActionConfig = Record<BubbleActionId, BubbleActionPlacement>

const STORAGE_KEY = 'minirisu:bubble-actions:v1'
const VALID_PLACEMENTS = new Set<BubbleActionPlacement>(['bar', 'menu', 'hidden'])

export function getDefaultBubbleActionConfig(): BubbleActionConfig {
    const config = {} as BubbleActionConfig
    for (const item of BUBBLE_ACTION_LIST) {
        config[item.id] = item.defaultPlacement
    }
    return config
}

export function normalizeBubbleActionConfig(raw: unknown): BubbleActionConfig {
    const base = getDefaultBubbleActionConfig()
    if (!raw || typeof raw !== 'object') return base
    const obj = raw as Record<string, unknown>
    for (const item of BUBBLE_ACTION_LIST) {
        const val = obj[item.id]
        if (typeof val === 'string' && VALID_PLACEMENTS.has(val as BubbleActionPlacement)) {
            base[item.id] = val as BubbleActionPlacement
        }
    }
    return base
}

function loadBubbleActionConfig(): BubbleActionConfig {
    try {
        const raw = localStorage.getItem(STORAGE_KEY)
        if (!raw) return getDefaultBubbleActionConfig()
        return normalizeBubbleActionConfig(JSON.parse(raw))
    } catch {
        return getDefaultBubbleActionConfig()
    }
}

export const bubbleActionConfig = $state<BubbleActionConfig>(loadBubbleActionConfig())

export function setBubbleActionPlacement(id: BubbleActionId, placement: BubbleActionPlacement): void {
    bubbleActionConfig[id] = placement
    saveBubbleActionConfig()
}

export function resetBubbleActionConfig(): void {
    const defaults = getDefaultBubbleActionConfig()
    for (const item of BUBBLE_ACTION_LIST) {
        bubbleActionConfig[item.id] = defaults[item.id]
    }
    saveBubbleActionConfig()
}

export function saveBubbleActionConfig(): void {
    try {
        const plain: Record<string, string> = {}
        for (const item of BUBBLE_ACTION_LIST) {
            plain[item.id] = bubbleActionConfig[item.id]
        }
        localStorage.setItem(STORAGE_KEY, JSON.stringify(plain))
    } catch {
        // Ignore storage errors
    }
}

export function hasAnyActionInPlacement(
    config: BubbleActionConfig,
    placement: BubbleActionPlacement,
    availableIds: BubbleActionId[]
): boolean {
    return availableIds.some((id) => config[id] === placement)
}
