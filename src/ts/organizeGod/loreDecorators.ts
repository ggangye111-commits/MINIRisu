// MINIRisu Built-in OrganizeGod — Lorebook @@ Decorator & Favorite Template Helpers
import { v4 } from 'uuid'
import { safeStructuredClone } from '../polyfill'
import type { loreBook } from '../storage/database.svelte'

export interface LoreDecoratorPreset {
    code: string
    label: string
    hint: string
}

/**
 * RisuAI LorebookV3 official `@@` decorators supported by `loadLoreBookV3Prompt` (`CCardLib.decorator`).
 */
export const LORE_DECORATOR_PRESETS: readonly LoreDecoratorPreset[] = [
    { code: '@@depth 0', label: '깊이 0', hint: '최신 메시지 바로 앞 삽입' },
    { code: '@@reverse_depth 0', label: '역깊이 0', hint: '맨 위부터 깊이 계산' },
    { code: '@@position after_desc', label: '설명 뒤', hint: '캐릭터 설명 직후 배치' },
    { code: '@@position before_desc', label: '설명 앞', hint: '캐릭터 설명 직전 배치' },
    { code: '@@role system', label: '역할 system', hint: 'system 역할로 주입' },
    { code: '@@role user', label: '역할 user', hint: 'user 역할로 주입' },
    { code: '@@role assistant', label: '역할 assistant', hint: 'assistant 역할로 주입' },
    { code: '@@scan_depth 5', label: '검색 깊이 5', hint: '최근 N개 메시지만 스캔' },
    { code: '@@probability 50', label: '확률 50%', hint: '발동 확률 지정' },
    { code: '@@priority 100', label: '우선순위', hint: '토큰 한도 시 우선 유지' },
    { code: '@@unrecursive', label: '재귀 끄기', hint: '다른 로어 재귀 발동 안 함' },
    { code: '@@no_recursive_search', label: '재귀 검색 제외', hint: '다른 로어 내용에서 검색 안 함' },
    { code: '@@activate', label: '강제 활성', hint: '조건 무시 항상 켜기' },
    { code: '@@dont_activate', label: '강제 비활성', hint: '임시로 발동 끄기' },
    { code: '@@match_full_word', label: '단어 단위', hint: '완전 단어 일치만 허용' },
    { code: '@@keep_activate_after_match', label: '한 번 켜지면 유지', hint: '매칭 이후 계속 유지' },
    { code: '@@dont_activate_after_match', label: '1회만 발동', hint: '한 번 발동 후 비활성' },
    { code: '@@ignore_on_max_context', label: '토큰 부족 시 제외', hint: '우선순위 최하위로 낮춤' },
] as const

export interface SplitLoreDecorators {
    decorators: string[]
    decoratorBlock: string
    body: string
}

/**
 * Splits leading `@@...` decorator lines from the rest of a lorebook entry's content.
 */
export function splitLoreDecorators(content: string | undefined | null): SplitLoreDecorators {
    const raw = String(content ?? '')
    if (!raw.startsWith('@@')) {
        return { decorators: [], decoratorBlock: '', body: raw }
    }
    const lines = raw.split('\n')
    let n = 0
    while (n < lines.length && lines[n].trimStart().startsWith('@@')) {
        n++
    }
    const decorators = lines.slice(0, n).map((l) => l.trim()).filter(Boolean)
    return {
        decorators,
        decoratorBlock: decorators.join('\n'),
        body: lines.slice(n).join('\n'),
    }
}

export function countLoreDecorators(content: string | undefined | null): number {
    return splitLoreDecorators(content).decorators.length
}

/**
 * Toggles or upserts a `@@name ...` decorator at the top of `content`.
 * - If the exact `presetCode` is already present, removes it (toggle off).
 * - If another decorator with the same `@@name` exists (e.g. `@@position before_desc` -> `@@position after_desc`), replaces it.
 * - Otherwise inserts `presetCode` into the leading decorator block.
 */
export function toggleOrUpsertLoreDecorator(content: string | undefined | null, presetCode: string): string {
    const trimmedCode = presetCode.trim()
    if (!trimmedCode.startsWith('@@')) return String(content ?? '')
    const targetName = trimmedCode.split(/\s+/)[0].toLowerCase()
    const { decorators, body } = splitLoreDecorators(content)

    const exactIdx = decorators.findIndex((d) => d.toLowerCase() === trimmedCode.toLowerCase())
    let nextDecos: string[]
    if (exactIdx >= 0) {
        nextDecos = decorators.filter((_, i) => i !== exactIdx)
    } else {
        const sameNameIdx = decorators.findIndex((d) => d.split(/\s+/)[0].toLowerCase() === targetName)
        if (sameNameIdx >= 0) {
            nextDecos = [...decorators]
            nextDecos[sameNameIdx] = trimmedCode
        } else {
            nextDecos = [...decorators, trimmedCode]
        }
    }

    if (nextDecos.length === 0) return body
    return body ? `${nextDecos.join('\n')}\n${body}` : nextDecos.join('\n')
}

export function hasLoreDecorator(content: string | undefined | null, presetCode: string): boolean {
    const trimmed = presetCode.trim().toLowerCase()
    const { decorators } = splitLoreDecorators(content)
    return decorators.some((d) => d.toLowerCase() === trimmed)
}

// ------------------------------------------------------------------ Lore Favorite Templates (Snippet Vault)

export const LORE_TEMPLATES_STORAGE_KEY = 'minirisu_og_lore_templates_v1'

export interface LoreTemplateItem {
    id: string
    name: string
    createdAt: number
    entries: loreBook[]
}

function cloneEntryForTemplate(entry: loreBook): loreBook {
    let copy: loreBook
    try {
        copy = safeStructuredClone(entry)
    } catch {
        copy = JSON.parse(JSON.stringify(entry))
    }
    delete copy.folder
    return copy
}

export function readLoreTemplates(storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null): LoreTemplateItem[] {
    if (!storage) return []
    try {
        const raw = storage.getItem(LORE_TEMPLATES_STORAGE_KEY)
        if (!raw) return []
        const parsed = JSON.parse(raw)
        const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.templates) ? parsed.templates : []
        const out: LoreTemplateItem[] = []
        for (const t of list) {
            if (!t || typeof t !== 'object') continue
            const entriesSrc = Array.isArray(t.entries) ? t.entries : Array.isArray(t.lores) ? t.lores : []
            const entries = entriesSrc
                .filter((e: any) => e && typeof e === 'object' && e.mode !== 'folder')
                .map((e: loreBook) => cloneEntryForTemplate(e))
            if (entries.length === 0) continue
            out.push({
                id: typeof t.id === 'string' && t.id ? t.id : v4(),
                name: typeof t.name === 'string' && t.name.trim() ? t.name.trim() : (entries[0].comment || '로어 템플릿'),
                createdAt: Number.isFinite(Number(t.createdAt)) ? Number(t.createdAt) : Date.now(),
                entries,
            })
        }
        return out
    } catch {
        return []
    }
}

export function writeLoreTemplates(
    templates: readonly LoreTemplateItem[],
    storage: Pick<Storage, 'setItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null
): boolean {
    if (!storage) return false
    try {
        storage.setItem(LORE_TEMPLATES_STORAGE_KEY, JSON.stringify({ version: 1, templates }))
        return true
    } catch {
        return false
    }
}

export function createLoreTemplateFromEntries(
    name: string,
    entries: readonly loreBook[]
): LoreTemplateItem | null {
    const clean = entries.filter((e) => e && e.mode !== 'folder').map(cloneEntryForTemplate)
    if (clean.length === 0) return null
    const trimmedName = name.trim() || clean[0].comment || clean[0].key || '새 로어 템플릿'
    return {
        id: v4(),
        name: trimmedName,
        createdAt: Date.now(),
        entries: clean,
    }
}
