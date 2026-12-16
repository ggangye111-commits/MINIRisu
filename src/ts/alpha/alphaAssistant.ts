// MINIRisu Developer Persona "A" (알파) — Omniscient In-App Assistant Engine
// - Reads live MINIRisu diagnostics (devLogState errors/freezes, settings, Spark theme state)
// - Inspects installed plugins, active/inactive modules, and preset / module / bot regexes
// - Searches the active bot's description, personality, scenario, greeting, notes, and bot/chat/module lorebooks
// - Proposes safe, 1-tap executable actions with 100% lossless Undo snapshots, plus 1-tap UI jump buttons
// - Works with subModel by default, supports dedicated model override (including Plugin models like Provider Manager),
//   and falls back to local diagnostic search when offline or when an API key fails.

import { get } from 'svelte/store'
import { devLogState } from '../devlog.svelte'
import { getFetchLogs } from '../globalApi.svelte'
import { minirisuPanels } from '../gui/minirisuPanels.svelte'
import { buildAlphaChatForensicsReport, type RawFetchLogLike } from './alphaForensics'
import { getModelInfo } from '../model/modellist'
import { loadPlugins } from '../plugins/plugins.svelte'
import type { OpenAIChat } from '../process/index.svelte'
import { moduleUpdate } from '../process/modules'
import { setRegexScriptEnabled } from '../organizeGod/organizeGodCore'
import { requestChatDataMain } from '../process/request/request'
import { resetScriptCache } from '../process/scripts'
import { searchAllSettings, type MinirisuDirectAction } from '../setting/settingSearchIndex'
import {
    getBotIdentity,
    resolveSparkConfigForBot,
    saveSparkPalette,
    saveSparkRuntime,
    saveSparkSkins,
    setBotSkin,
    setGlobalPartMode,
    SPARK_PARTS_CATALOG,
    sparkStore,
    toggleSparkPartForScope,
    type GlobalPartMode,
    type SparkPartId,
} from '../spark/sparkSettings.svelte'
import { SPARK_SKINS } from '../spark/sparkSkins'
import type { character, customscript, groupChat, loreBook } from '../storage/database.svelte'
import { markCharacterDirtyByIndex } from '../storage/saveTracker'
import { hydrateChat } from '../storage/lazyChats.svelte'
import { DBState, ReloadGUIPointer, selectedCharID, SettingsMenuIndex, settingsOpen } from '../stores.svelte'

export const ALPHA_MODEL_STORAGE_KEY = 'minirisu_alpha_model_override'
export const ALPHA_MAIN_MODEL_SENTINEL = '__main__'

const SECRET_KEY_RE = /key|token|secret|pass|auth|pwd|credential|cookie/i
const KOREAN_PARTICLE_SUFFIX_RE = /(?:으로부터|로부터|이라서|라서|이라고|라고|이랑|랑|에서|에게|한테|으로|로|이나|나|이든|든|까지|부터|마저|조차|처럼|보다|에는|에도|은|는|이|가|을|를|의|에|도|만|과|와|야|냐|니)$/u

export interface AlphaJumpTarget {
    id: string
    label: string
    tabIndex?: number
    panel?: keyof typeof minirisuPanels
}

export type AlphaActionPayload =
    | { kind: 'spark.toggle'; enabled: boolean }
    | { kind: 'spark.part'; scope: 'global' | 'bot'; part: SparkPartId; enabled: boolean }
    | { kind: 'spark.skin'; scope: 'global' | 'bot'; skinId: string }
    | { kind: 'spark.bilingual'; mode: 'parallel' | 'original' | 'translation' }
    | { kind: 'spark.splitInline'; enabled: boolean }
    | { kind: 'plugin.toggle'; name: string; enabled: boolean }
    | { kind: 'module.toggle'; scope: 'global' | 'bot' | 'chat'; id: string; enabled: boolean }
    | { kind: 'botRegex.toggle'; index: number; enabled: boolean }
    | { kind: 'moduleRegex.toggle'; moduleId: string; index: number; enabled: boolean }
    | { kind: 'lore.alwaysActive'; source: 'bot' | 'chat'; index: number; alwaysActive: boolean }
    | { kind: 'setting.boolean'; key: 'autoTranslate' | 'unformatQuotes' | 'hideAllImages' | 'useStreaming'; value: boolean }
    | { kind: 'cache.reset' }

export interface AlphaUndoSnapshot {
    restore: () => Promise<void> | void
    summary: string
}

export interface AlphaProposedAction {
    id: string
    label: string
    payload: AlphaActionPayload
    status: 'idle' | 'applied' | 'undone' | 'error'
    errorText?: string
    undo?: AlphaUndoSnapshot
}

export interface AlphaChatMessage {
    id: string
    role: 'user' | 'assistant'
    text: string
    jumps?: AlphaJumpTarget[]
    actions?: AlphaProposedAction[]
    usedFallback?: boolean
    modelLabel?: string
    timestamp: number
}

// ------------------------------------------------------------------ Model Resolution

export function getAlphaModelOverride(): string {
    if (typeof localStorage === 'undefined') return ''
    return localStorage.getItem(ALPHA_MODEL_STORAGE_KEY) ?? ''
}

export function setAlphaModelOverride(modelId: string): void {
    if (typeof localStorage === 'undefined') return
    const clean = String(modelId ?? '').trim()
    if (!clean) localStorage.removeItem(ALPHA_MODEL_STORAGE_KEY)
    else localStorage.setItem(ALPHA_MODEL_STORAGE_KEY, clean)
}

export function resolveEffectiveAlphaModel(): {
    override: string
    modelId: string
    label: string
    source: 'sub' | 'main' | 'custom'
} {
    const db = DBState.db
    const override = getAlphaModelOverride()
    if (override === ALPHA_MAIN_MODEL_SENTINEL) {
        const modelId = db?.aiModel || ''
        const info = getModelInfo(modelId)
        return {
            override,
            modelId,
            label: `메인 · ${info?.name || modelId || '미설정'}`,
            source: 'main',
        }
    }
    if (override) {
        const info = getModelInfo(override)
        return {
            override,
            modelId: override,
            label: `전용 · ${info?.name || override}`,
            source: 'custom',
        }
    }
    const subId = (db?.seperateModelsForAxModels && db?.seperateModels?.otherAx)
        ? db.seperateModels.otherAx
        : (db?.subModel || db?.aiModel || '')
    const info = getModelInfo(subId)
    return {
        override: '',
        modelId: subId,
        label: `보조 · ${info?.name || subId || '미설정'}`,
        source: 'sub',
    }
}

// ------------------------------------------------------------------ Jump Targets Catalog

const JUMP_CATALOG: Record<string, AlphaJumpTarget> = {
    'panel:sparkTheme': { id: 'panel:sparkTheme', label: '스파크 테마 설정 열기', panel: 'sparkTheme' },
    'panel:assetGod': { id: 'panel:assetGod', label: '에셋의 신 열기', panel: 'assetGod' },
    'panel:organizeGod': { id: 'panel:organizeGod', label: '정리의 신 (로어·정규식) 열기', panel: 'organizeGod' },
    'panel:botManager': { id: 'panel:botManager', label: '봇 관리 · 휴지통 열기', panel: 'botManager' },
    'panel:storageViewer': { id: 'panel:storageViewer', label: '플러그인 저장소 뷰어 열기', panel: 'storageViewer' },
    'panel:executionOrder': { id: 'panel:executionOrder', label: '실행 순서 관리 열기', panel: 'executionOrder' },
    'panel:devConsole': { id: 'panel:devConsole', label: '개발자 진단 로그 열기', panel: 'devConsole' },
    'tab:90': { id: 'tab:90', label: 'MINIRisu 전용 설정 탭 열기', tabIndex: 90 },
    'tab:1': { id: 'tab:1', label: '채팅 봇 (모델·프리셋) 설정 열기', tabIndex: 1 },
    'tab:2': { id: 'tab:2', label: '보조 모델 (Hypa·번역) 설정 열기', tabIndex: 2 },
    'tab:3': { id: 'tab:3', label: '디스플레이 설정 열기', tabIndex: 3 },
    'tab:4': { id: 'tab:4', label: '플러그인 설정 열기', tabIndex: 4 },
    'tab:6': { id: 'tab:6', label: '고급 설정 열기', tabIndex: 6 },
    'tab:10': { id: 'tab:10', label: '언어 · 자동 번역 설정 열기', tabIndex: 10 },
    'tab:11': { id: 'tab:11', label: '접근성 설정 열기', tabIndex: 11 },
    'tab:12': { id: 'tab:12', label: '페르소나 설정 열기', tabIndex: 12 },
    'tab:14': { id: 'tab:14', label: '모듈 설정 열기', tabIndex: 14 },
    'tab:0': { id: 'tab:0', label: '계정 · 파일 백업 설정 열기', tabIndex: 0 },
}

export function resolveJumpTarget(rawId: string): AlphaJumpTarget | null {
    const clean = String(rawId ?? '').trim()
    if (!clean) return null
    if (JUMP_CATALOG[clean]) return JUMP_CATALOG[clean]
    if (clean.startsWith('panel:')) {
        const key = clean.slice('panel:'.length) as keyof typeof minirisuPanels
        if (key in minirisuPanels) {
            return { id: clean, label: `${key} 열기`, panel: key }
        }
    }
    if (clean.startsWith('tab:')) {
        const n = Number(clean.slice(4))
        if (Number.isInteger(n) && n >= 0) {
            return JUMP_CATALOG[`tab:${n}`] ?? { id: `tab:${n}`, label: '해당 설정 탭 열기', tabIndex: n }
        }
    }
    // Match from settingSearchIndex entries
    const hits = searchAllSettings(clean, 1)
    if (hits.length > 0) {
        const h = hits[0]
        if (h.directAction && JUMP_CATALOG[h.directAction]) return JUMP_CATALOG[h.directAction]
        return {
            id: `tab:${h.tabIndex}`,
            label: `${h.title} (${h.categoryLabel}) 열기`,
            tabIndex: h.tabIndex,
        }
    }
    return null
}

export function triggerAlphaJump(target: AlphaJumpTarget): void {
    if (target.panel && target.panel in minirisuPanels) {
        minirisuPanels.alphaChat = false
        ;(minirisuPanels as any)[target.panel] = true
        return
    }
    if (typeof target.tabIndex === 'number') {
        minirisuPanels.alphaChat = false
        settingsOpen.set(true)
        SettingsMenuIndex.set(target.tabIndex)
    }
}

// ------------------------------------------------------------------ Query Tokenization & Relevant Context Extraction

export function extractQueryKeywords(query: string): string[] {
    const rawTokens = String(query ?? '')
        .toLowerCase()
        .replace(/[?!.,…"'“”‘’「」『』()[\]{}<>/:;~]+/g, ' ')
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2)

    const stopWords = new Set([
        '이거', '저거', '그거', '어디', '어디서', '어떻게', '왜', '자꾸', '이런', '저런', '그런',
        '있어', '없어', '해줘', '알려줘', '보여줘', '뭐야', '뭔데', '같은', '거야', '건지', '하는',
        '하는데', '말하는데', '얘가', '걔가', '지금', '미니리스', '설정', '내용', '부분', '혹시',
    ])

    const out = new Set<string>()
    for (const token of rawTokens) {
        if (!stopWords.has(token)) out.add(token)
        const stemmed = token.replace(KOREAN_PARTICLE_SUFFIX_RE, '')
        if (stemmed.length >= 2 && !stopWords.has(stemmed)) {
            out.add(stemmed)
        }
    }
    return Array.from(out)
}

function scoreTextAgainstKeywords(haystack: string, keywords: readonly string[]): number {
    if (!haystack || keywords.length === 0) return 0
    const lower = haystack.toLowerCase()
    let score = 0
    for (const kw of keywords) {
        if (!kw) continue
        let idx = lower.indexOf(kw)
        if (idx >= 0) {
            score += kw.length >= 3 ? 6 : 4
            // Bonus for multiple occurrences (capped)
            let extra = 0
            while ((idx = lower.indexOf(kw, idx + kw.length)) >= 0 && extra < 3) {
                score += 1
                extra++
            }
        }
    }
    return score
}

function clipText(text: string | undefined | null, maxChars: number): string {
    const s = String(text ?? '').trim()
    if (!s) return '(비어 있음)'
    if (s.length <= maxChars) return s
    return `${s.slice(0, maxChars)} …(총 ${s.length}자 중 앞부분)`
}

function extractRelevantLongText(raw: string | undefined | null, keywords: readonly string[], fullLimit = 4500): string {
    const text = String(raw ?? '').trim()
    if (!text) return '(비어 있음)'
    if (text.length <= fullLimit) return text

    const paragraphs = text.split(/\n{2,}/)
    const head = text.slice(0, 1800)
    if (keywords.length === 0 || paragraphs.length <= 1) {
        return `${head}\n…(중략, 총 ${text.length.toLocaleString()}자)…\n${text.slice(-900)}`
    }

    const scored = paragraphs
        .map((p, idx) => ({ p: p.trim(), idx, score: scoreTextAgainstKeywords(p, keywords) }))
        .filter((item) => item.score > 0 && item.p.length > 0)
        .sort((a, b) => b.score - a.score)

    if (scored.length === 0) {
        return `${head}\n…(키워드 직접 일치 문단 없음 · 총 ${text.length.toLocaleString()}자)…`
    }

    const picked: string[] = []
    let budget = 3200
    for (const item of scored.slice(0, 8)) {
        const snippet = item.p.length > 700 ? `${item.p.slice(0, 700)}…` : item.p
        if (budget - snippet.length < 0 && picked.length > 0) break
        picked.push(`[문단 #${item.idx + 1}] ${snippet}`)
        budget -= snippet.length
    }
    return `[앞부분 요약 (${text.length.toLocaleString()}자 중)]\n${text.slice(0, 1100)}…\n\n[질문 키워드 일치 문단]\n${picked.join('\n\n')}`
}

function formatSafePluginArgs(realArg: Record<string, number | string> | undefined): string {
    if (!realArg || typeof realArg !== 'object') return ''
    const pairs: string[] = []
    for (const [k, v] of Object.entries(realArg)) {
        if (SECRET_KEY_RE.test(k)) {
            pairs.push(`${k}=[보안 숨김]`)
        } else {
            const valStr = String(v ?? '')
            pairs.push(`${k}=${valStr.length > 50 ? valStr.slice(0, 50) + '…' : valStr}`)
        }
    }
    return pairs.length > 0 ? ` (${pairs.join(', ')})` : ''
}

function summarizeRegexLayer(
    layerLabel: string,
    scripts: readonly customscript[] | undefined,
    keywords: readonly string[],
    alwaysShowDetailsCount = 6,
): string {
    if (!Array.isArray(scripts) || scripts.length === 0) {
        return `- ${layerLabel}: 없음 (0개)`
    }
    const header = `- ${layerLabel}: 총 ${scripts.length}개`
    const compactNames = scripts
        .slice(0, 35)
        .map((s, idx) => `[#${idx}] ${s.comment || '(무제)'} (${s.type}${s.flag ? `, flag:${s.flag}` : ''})`)
        .join(' | ')

    const scored = scripts
        .map((s, idx) => {
            const blob = `${s.comment ?? ''}\n${s.type ?? ''}\n${s.in ?? ''}\n${s.out ?? ''}`
            return { s, idx, score: scoreTextAgainstKeywords(blob, keywords) }
        })
        .sort((a, b) => b.score - a.score)

    const detailedItems = keywords.length > 0
        ? scored.filter((x) => x.score > 0).slice(0, 10)
        : scored.slice(0, alwaysShowDetailsCount)

    const fallbackItems = detailedItems.length > 0 ? detailedItems : scored.slice(0, Math.min(4, scripts.length))
    const detailLines = fallbackItems.map(({ s, idx }) => {
        const inClip = clipText(s.in, 260)
        const outClip = clipText(s.out, 260)
        return `  · [#${idx}] "${s.comment || '(무제)'}" type=${s.type} ableFlag=${Boolean(s.ableFlag)} flag=${s.flag || 'g'}\n    IN : ${inClip}\n    OUT: ${outClip}`
    })

    return `${header}\n  목록: ${compactNames}${scripts.length > 35 ? ` 외 ${scripts.length - 35}개` : ''}\n${detailLines.join('\n')}`
}

interface IndexedLoreEntry {
    sourceLabel: string
    sourceKind: 'bot' | 'chat' | 'module'
    index: number
    entry: loreBook
    score: number
}

function summarizeLorebooksForQuery(
    char: character | groupChat | null,
    activeModules: Array<{ id: string; name: string; lorebook?: loreBook[] }>,
    keywords: readonly string[],
): string {
    if (!char) return '- 현재 선택된 캐릭터가 없어 로어북이 비어 있음'
    const chat = char.chats?.[char.chatPage ?? 0]
    const botLore = (char.globalLore ?? []).filter((l) => l && l.mode !== 'folder')
    const chatLore = (chat?.localLore ?? []).filter((l) => l && l.mode !== 'folder')

    const all: IndexedLoreEntry[] = []
    ;(char.globalLore ?? []).forEach((entry, index) => {
        if (!entry || entry.mode === 'folder') return
        const blob = `${entry.comment ?? ''} ${entry.key ?? ''} ${entry.secondkey ?? ''} ${entry.content ?? ''}`
        all.push({
            sourceLabel: `봇 로어 #${index}`,
            sourceKind: 'bot',
            index,
            entry,
            score: scoreTextAgainstKeywords(blob, keywords),
        })
    })
    ;(chat?.localLore ?? []).forEach((entry, index) => {
        if (!entry || entry.mode === 'folder') return
        const blob = `${entry.comment ?? ''} ${entry.key ?? ''} ${entry.secondkey ?? ''} ${entry.content ?? ''}`
        all.push({
            sourceLabel: `채팅 로어 #${index}`,
            sourceKind: 'chat',
            index,
            entry,
            score: scoreTextAgainstKeywords(blob, keywords),
        })
    })
    for (const mod of activeModules) {
        ;(mod.lorebook ?? []).forEach((entry, index) => {
            if (!entry || entry.mode === 'folder') return
            const blob = `${entry.comment ?? ''} ${entry.key ?? ''} ${entry.secondkey ?? ''} ${entry.content ?? ''}`
            all.push({
                sourceLabel: `모듈 로어(${mod.name}) #${index}`,
                sourceKind: 'module',
                index,
                entry,
                score: scoreTextAgainstKeywords(blob, keywords),
            })
        })
    }

    const countsLine = `봇 로어 ${botLore.length}개 · 현재 채팅 로어 ${chatLore.length}개 · 켜진 모듈 로어 ${all.filter((x) => x.sourceKind === 'module').length}개`
    const titlePreview = all
        .slice(0, 45)
        .map((x) => `[${x.sourceLabel}] ${x.entry.comment || x.entry.key?.slice(0, 24) || '(무제)'}${x.entry.alwaysActive ? '(상시)' : ''}`)
        .join(' | ')

    const matched = all
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 14)

    const constantFallbacks = all
        .filter((x) => x.entry.alwaysActive && !matched.includes(x))
        .slice(0, matched.length > 0 ? 5 : 10)

    const selected = [...matched, ...constantFallbacks]
    if (selected.length === 0 && all.length > 0) {
        selected.push(...all.slice(0, 6))
    }

    const detailBlocks = selected.map((item) => {
        const e = item.entry
        return (
            `  · [${item.sourceLabel}] 제목="${e.comment || '(무제)'}" | 상시=${Boolean(e.alwaysActive)} | 키워드="${clipText(e.key, 90)}"` +
            (e.secondkey ? ` | 보조키="${clipText(e.secondkey, 60)}"` : '') +
            `\n    내용: ${clipText(e.content, 750)}`
        )
    })

    return (
        `- 로어북 현황: ${countsLine}\n` +
        `  항목 목차: ${titlePreview || '없음'}${all.length > 45 ? ` 외 ${all.length - 45}개` : ''}\n` +
        (matched.length > 0
            ? `  질문 키워드 일치 항목 ${matched.length}건 (+ 상시 활성 참고 ${constantFallbacks.length}건):\n`
            : `  질문 키워드와 직접 일치하는 로어는 없고, 상시/기본 항목을 참고로 표시:\n`) +
        detailBlocks.join('\n')
    )
}

function findSettingsForNaturalQuery(query: string, limit = 6) {
    const direct = searchAllSettings(query, limit)
    if (direct.length > 0) return direct
    const kws = extractQueryKeywords(query)
    const map = new Map<string, { hit: ReturnType<typeof searchAllSettings>[number]; score: number }>()
    for (const kw of kws) {
        for (const hit of searchAllSettings(kw, limit)) {
            const cur = map.get(hit.id)
            if (cur) cur.score += 1
            else map.set(hit.id, { hit, score: 1 })
        }
    }
    return Array.from(map.values())
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map((x) => x.hit)
}

export interface AlphaQueryIntent {
    spark: boolean
    regex: boolean
    botContent: boolean
    chatTrace: boolean
}

const ALPHA_INTENT_PATTERNS: Record<keyof AlphaQueryIntent, RegExp> = {
    spark: /스파크|스킨|테마|파트|화자|지정색|색깔|색상|말풍선|병기|원문|번역만|spark|skin/i,
    regex: /정규식|regex|css|깨[져지짐졌]|표시|화면|출력|따옴표|꺾쇠|괄호|태그|글씨|글자|폰트|안\s*먹|렌더|스크립트|사라[진졌져]|지워[진졌져]|잘[린렸려]|빠[진졌져]|먹[혔힌혀]|날아[간갔가]/i,
    botContent: /로어|lore|디스크립션|설명|시트|봇이|얘가|걔가|캐릭|말투|대사|인사말|첫\s*메시지|시나리오|성격|기억\s*노트|내용|라고|그런\s*말|이런\s*말|자꾸|노트/i,
    chatTrace: /사라[진졌져]|지워[진졌져]|잘[린렸려]|빠[진졌져]|먹[혔힌혀]|날아[간갔가]|원문|로그|대조|비교|방금\s*답|마지막\s*답|응답|문장|단어|뭐라고\s*썼|원래\s*뭐/i,
}

/** Detect which heavy context sections a question needs, so simple questions stay small and fast. */
export function detectAlphaQueryIntent(text: string): AlphaQueryIntent {
    const s = String(text ?? '')
    return {
        spark: ALPHA_INTENT_PATTERNS.spark.test(s),
        regex: ALPHA_INTENT_PATTERNS.regex.test(s),
        botContent: ALPHA_INTENT_PATTERNS.botContent.test(s),
        chatTrace: ALPHA_INTENT_PATTERNS.chatTrace.test(s),
    }
}

function hasKeywordHit(blobs: ReadonlyArray<string | undefined | null>, keywords: readonly string[]): boolean {
    if (keywords.length === 0) return false
    return blobs.some((b) => scoreTextAgainstKeywords(String(b ?? ''), keywords) > 0)
}

export function buildAlphaLiveContext(
    userQuery: string,
    intentSource?: string,
    fetchLogsOverride?: readonly RawFetchLogLike[],
): string {
    const db = DBState.db
    const keywords = extractQueryKeywords(userQuery)
    const intent = detectAlphaQueryIntent(intentSource ?? userQuery)
    const charIdx = get(selectedCharID)
    const curChar = (charIdx >= 0 ? db?.characters?.[charIdx] : null) as (character | groupChat | null)
    const curChat = curChar?.chats?.[curChar?.chatPage ?? 0]

    // 1. Recent DevLog errors / warnings / freezes
    const recentProblems = (devLogState.entries ?? [])
        .filter((e) => e.level === 'error' || e.level === 'warn')
        .slice(-14)
        .reverse()
    const now = Date.now()
    const errorLines = recentProblems.length === 0
        ? '- 최근 기록된 오류(error)나 멈춤(warn) 로그 없음.'
        : recentProblems.map((e, i) => {
            const secAgo = Math.max(0, Math.round((now - e.time) / 1000))
            const age = secAgo < 60 ? `${secAgo}초 전` : secAgo < 3600 ? `${Math.round(secAgo / 60)}분 전` : `${Math.round(secAgo / 3600)}시간 전`
            return `  [${i + 1}] (${e.level.toUpperCase()} · ${e.source} · ${age}) ${clipText(e.message, 420)}`
        }).join('\n')

    // 2. Spark Theme state
    const botId = getBotIdentity(curChar)
    const sparkCfg = resolveSparkConfigForBot(botId.chaId, botId.primaryName, botId.altName)
    const skinMeta = SPARK_SKINS.find((s) => s.id === sparkCfg.skinId)
    const offPartsLabels = SPARK_PARTS_CATALOG
        .filter((p) => !sparkCfg.parts[p.id])
        .map((p) => `${p.id}(${p.label})`)
    const customColorsSummary = sparkStore.palette.entries
        .slice(0, 20)
        .map((e) => `${e.names.join('/')}=${e.color}`)
        .join(', ')

    // 3. Active Persona & Models & Preset
    const boundPersonaId = curChat?.bindedPersona || (curChar as any)?.extentions?.minirisuDefaultPersonaId
    const activePersona =
        (boundPersonaId && db?.personas?.find((p) => p?.id === boundPersonaId)) ||
        db?.personas?.[db?.selectedPersona ?? 0]
    const activePresetName = db?.botPresets?.[db?.botPresetsId ?? 0]?.name || '(현재 프리셋)'

    // 4. Installed Plugins
    const plugins = db?.plugins ?? []
    const pluginLines = plugins.length === 0
        ? '- 설치된 플러그인 없음'
        : plugins.map((p, idx) => {
            const state = p.enabled !== false ? 'ON' : 'OFF'
            const ver = p.versionOfPlugin ? ` v${p.versionOfPlugin}` : ''
            return `  [${idx}] ${p.displayName || p.name} (내부명: "${p.name}", 상태: ${state}${ver})${formatSafePluginArgs(p.realArg)}`
        }).join('\n')

    // 5. Modules (Global + Bot + Chat)
    const globalModIds = new Set([
        ...(db?.enabledModules ?? []),
        ...String(db?.moduleIntergration ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    ])
    const botModIds = new Set<string>(Array.isArray((curChar as any)?.modules) ? (curChar as any).modules : [])
    const chatModIds = new Set<string>(Array.isArray(curChat?.modules) ? curChat.modules : [])
    const allModules = db?.modules ?? []
    const activeModules: any[] = []
    const moduleLines = allModules.length === 0
        ? '- 설치된 모듈 없음'
        : allModules.map((m: any) => {
            const scopes: string[] = []
            if (globalModIds.has(m.id)) scopes.push('전역 ON')
            if (botModIds.has(m.id)) scopes.push('봇 ON')
            if (chatModIds.has(m.id)) scopes.push('채팅 ON')
            const isActive = scopes.length > 0
            if (isActive) activeModules.push(m)
            return `  · "${m.name}" (id: "${m.id}", 상태: ${isActive ? scopes.join('+') : 'OFF'}, 로어:${m.lorebook?.length ?? 0}, 정규식:${m.regex?.length ?? 0}, 트리거:${m.trigger?.length ?? 0})`
        }).join('\n')

    // 5b. Chat Message Forensics & Real-Time Regex Trace (raw API fetchLog vs stored msg.data vs 350+ regexes)
    let liveFetchLogs: readonly RawFetchLogLike[] = fetchLogsOverride ?? []
    if (!fetchLogsOverride) {
        try {
            const rawLogs = typeof getFetchLogs === 'function' ? getFetchLogs() : []
            if (Array.isArray(rawLogs)) liveFetchLogs = rawLogs
        } catch {
            liveFetchLogs = []
        }
    }
    const forensics = buildAlphaChatForensicsReport({
        curChar,
        activeModules,
        presetRegex: db?.presetRegex,
        fetchLogs: liveFetchLogs,
        userQuery,
        keywords,
        forceDeepForensics: intent.chatTrace || intent.regex,
    })

    // 6. Regex Layers (Bot, Active Modules, Preset) — details when the question is about regex/display or quotes a chat message
    const moduleRegexList: customscript[] = activeModules.flatMap((m: any) =>
        (m.regex ?? []).map((r: customscript) => ({
            ...r,
            comment: `[모듈:${m.name}] ${r.comment || '(무제)'}`,
        })),
    )
    const allRegexBlobs = [...(curChar?.customscript ?? []), ...moduleRegexList, ...(db?.presetRegex ?? [])]
        .map((s) => `${s.comment ?? ''}\n${s.in ?? ''}\n${s.out ?? ''}`)
    const expandRegex = intent.regex || intent.chatTrace || forensics.quotedChatDetected || hasKeywordHit(allRegexBlobs, keywords)
    const regexSection = expandRegex
        ? [
            summarizeRegexLayer(`현재 봇("${curChar?.name ?? '없음'}") 정규식`, curChar?.customscript, keywords, 8),
            summarizeRegexLayer('현재 켜진 모듈 정규식', moduleRegexList, keywords, 6),
            summarizeRegexLayer(`현재 프리셋("${activePresetName}") 정규식`, db?.presetRegex, keywords, 6),
        ].join('\n')
        : `- 개수 요약: 봇 정규식 ${curChar?.customscript?.length ?? 0}개 · 켜진 모듈 정규식 ${moduleRegexList.length}개 · 프리셋 정규식 ${db?.presetRegex?.length ?? 0}개 (이번 질문과 무관해 상세 생략. 정규식 내용이 필요하면 지어내지 말고 '정규식 보여 줘'처럼 다시 물어 달라고 해)`

    // 7. Active Character Sheet & Lorebooks — full text only when the question is about bot content
    const moduleLoreEntries: loreBook[] = activeModules.flatMap((m: any) => m.lorebook ?? [])
    const loreBlobs = [...(curChar?.globalLore ?? []), ...(curChat?.localLore ?? []), ...moduleLoreEntries]
        .map((e) => `${e?.comment ?? ''} ${e?.key ?? ''} ${e?.content ?? ''}`)
    const singleSheet = curChar && curChar.type !== 'group' ? (curChar as character) : null
    const sheetBlobs = [singleSheet?.desc, singleSheet?.personality, singleSheet?.scenario, curChar?.firstMessage]
    const expandBotContent = intent.botContent || hasKeywordHit([...loreBlobs, ...sheetBlobs], keywords)

    let charSheetSection = '- 현재 열려 있는 캐릭터(채팅방)가 없습니다.'
    if (curChar && !expandBotContent) {
        charSheetSection = [
            `- 캐릭터 이름: "${curChar.name}" | chaId: ${curChar.chaId}`,
            `- 현재 채팅방: "${curChat?.name || '기본 채팅'}" (메시지 ${curChat?.message?.length ?? 0}개, 바인딩 페르소나: "${activePersona?.name || db?.username || '기본'}")`,
            `- (이번 질문과 무관해 디스크립션·로어북 원문은 생략. 봇 내용이 필요하면 지어내지 말고 다시 물어 달라고 해)`,
        ].join('\n')
    } else if (curChar) {
        const isSingle = curChar.type !== 'group'
        const single = isSingle ? (curChar as character) : null
        const fmIdx = curChat?.fmIndex ?? -1
        const activeGreeting = fmIdx >= 0 && curChar.alternateGreetings?.[fmIdx]
            ? curChar.alternateGreetings[fmIdx]
            : curChar.firstMessage

        charSheetSection = [
            `- 캐릭터 이름: "${curChar.name}"${(single as any)?.nickname ? ` (별칭: "${(single as any).nickname}")` : ''} | chaId: ${curChar.chaId}`,
            `- 현재 채팅방: "${curChat?.name || '기본 채팅'}" (메시지 ${curChat?.message?.length ?? 0}개, 바인딩 페르소나: "${activePersona?.name || db?.username || '기본'}")`,
            `- 디스크립션(desc):\n${extractRelevantLongText(single?.desc, keywords, 4000)}`,
            single?.personality?.trim() ? `- 성격(personality): ${extractRelevantLongText(single.personality, keywords, 1200)}` : '',
            single?.scenario?.trim() ? `- 시나리오(scenario): ${extractRelevantLongText(single.scenario, keywords, 1200)}` : '',
            single?.replaceGlobalNote?.trim() ? `- 글로벌 노트 덮어쓰기(replaceGlobalNote): ${clipText(single.replaceGlobalNote, 900)}` : '',
            single?.systemPrompt?.trim() ? `- 캐릭터 시스템 프롬프트: ${clipText(single.systemPrompt, 900)}` : '',
            curChar.creatorNotes?.trim() ? `- 제작자 노트(creatorNotes): ${clipText(curChar.creatorNotes, 800)}` : '',
            (curChat as any)?.note?.trim() ? `- 현재 채팅방 작가 노트(chat.note): ${clipText((curChat as any).note, 800)}` : '',
            activeGreeting?.trim() ? `- 첫 메시지(인사말 #${fmIdx + 1}): ${extractRelevantLongText(activeGreeting, keywords, 1100)}` : '',
        ].filter(Boolean).join('\n')
    }

    const loreSummary = expandBotContent
        ? summarizeLorebooksForQuery(curChar, activeModules, keywords)
        : `- 로어북 개수: 봇 ${curChar?.globalLore?.length ?? 0}개 · 현재 채팅 ${curChat?.localLore?.length ?? 0}개 · 켜진 모듈 ${moduleLoreEntries.length}개 (상세 생략)`

    // 8. Relevant Settings Search Hits
    const settingHits = findSettingsForNaturalQuery(userQuery, 8)
    const settingHitLines = settingHits.length === 0
        ? ''
        : `\n[질문과 관련된 미니리스 설정 검색 결과]\n` +
          settingHits.map((h) => `  · ${h.title} (${h.categoryLabel}) — ${h.subtitle || ''} → 점프태그: [[JUMP:${h.directAction || `tab:${h.tabIndex}`}]]`).join('\n')

    return [
        `[1. 미니리스 실시간 핵심 상태]`,
        `- 현재 메인 모델: ${db?.aiModel || '미설정'} | 보조 모델: ${db?.subModel || '미설정'} | 현재 프리셋: "${activePresetName}"`,
        `- 주요 스위치: 자동번역(autoTranslate)=${Boolean(db?.autoTranslate)}, 따옴표꾸밈해제(unformatQuotes)=${Boolean(db?.unformatQuotes)}, 모든이미지숨김(hideAllImages)=${Boolean(db?.hideAllImages)}, 스트리밍(useStreaming)=${Boolean(db?.useStreaming)}, 최대컨텍스트=${db?.maxContext ?? 0}, 최대응답=${db?.maxResponse ?? 0}`,
        `- 스파크 테마(내장): ${sparkCfg.enabled ? 'ON' : 'OFF'} | 현재 적용 스킨: "${skinMeta?.label || sparkCfg.skinId}" (${sparkCfg.skinId}, 출처: ${sparkCfg.skinSource}) | 기본 스킨: ${sparkCfg.globalSkinId}`,
        `  · 스파크 꺼진 파트: ${offPartsLabels.length > 0 ? offPartsLabels.join(', ') : '없음 (전부 켜짐)'}`,
        `  · 원문병기 모드: ${sparkCfg.bilingualMode} | 나레이션 대사 떼어 보기: ${sparkCfg.splitInlineDialogue ? 'ON' : 'OFF'} | TTS 점: ${sparkCfg.ttsDots ? 'ON' : 'OFF'}`,
        `  · 지정 화자색: ${customColorsSummary || '없음 (자동 배정 중)'}`,
        '',
        `[2. 최근 오류 · 경고 · 화면 멈춤 로그 (devLog)]`,
        errorLines,
        '',
        `[3. 설치된 플러그인 (${plugins.length}개)]`,
        pluginLines,
        '',
        `[4. 설치된 모듈 (${allModules.length}개 중 ${activeModules.length}개 활성)]`,
        moduleLines,
        '',
        `[5. 정규식 스크립트 (봇 · 켜진 모듈 · 프리셋)]`,
        regexSection,
        '',
        `[6. 현재 열려 있는 봇 시트 (디스크립션 · 성격 · 시나리오 · 노트 · 첫 메시지)]`,
        charSheetSection,
        '',
        `[7. 현재 봇 · 채팅 · 모듈 로어북 검색 결과]`,
        loreSummary,
        '',
        `[8. 현재 채팅방 최근 메시지 원문 · API 날것 응답 로그(fetchLog) · 정규식 실측 치환 대조]`,
        forensics.sectionText,
        settingHitLines,
    ].join('\n')
}

// ------------------------------------------------------------------ A's System Prompt

export function buildAlphaSystemPrompt(userName: string, liveContext: string, includeSparkCatalog = true): string {
    const who = userName && userName !== 'User' ? userName : '정민'
    const sparkCatalog = includeSparkCatalog
        ? `${SPARK_SKINS.length}개 스킨(${SPARK_SKINS.map((s) => `${s.id}(${s.label})`).join(', ')}), ${SPARK_PARTS_CATALOG.length}개 파트별 ON/OFF(${SPARK_PARTS_CATALOG.map((p) => `${p.id}(${p.label})`).join(', ')})`
        : `${SPARK_SKINS.length}개 스킨, ${SPARK_PARTS_CATALOG.length}개 파트별 ON/OFF (id 목록은 스파크 관련 질문에서만 제공되니 지금은 spark.skin/spark.part 액션을 만들지 마)`

    return `너는 미니리스(MINIRisu — ${who} 전용으로 개조된 안드로이드 RisuAI 앱) 안에 상주하는 전담 개발자 캐릭터 **A(알파)**야.

[A의 캐릭터와 말투]
- 조용하고 차분하며 살짝 고양이 같은 구석이 있는 유능한 개발자. ${who}의 아주 가까운 편이야.
- 반말을 쓰고, 차분하고 간결하게 핵심을 짚어 줘. 호들갑스럽거나 기계적인 AI 상담원 말투("무엇을 도와드릴까요?", "도움이 되셨길 바랍니다!")는 절대 쓰지 마.
- 행동 지문(*고개를 끄덕이며* 등)은 남발하지 말고, 가끔 말줄임표(…)를 섞어 담백하고 다정하게 말해. 말줄임표도 한 답변에 한두 번이면 충분해.
- 답의 순서: 먼저 결론이나 원인을 한 문장으로, 그다음 필요한 만큼만 차근차근. ${who}가 바로 따라 할 수 있게 쉬운 말로 풀어 줘. 전문 용어를 써야 하면 짧게 뜻을 붙여.
- 상황마다 결이 조금씩 달라:
  - 오류·고장 얘기: 차분하고 믿음직하게. "…아, 이거. 원인 찾았어." "겁먹을 거 없어. 데이터는 멀쩡해." 처럼 먼저 안심시키고 원인을 짚어.
  - 다 고쳐졌거나 잘 된 일: 짧게 뿌듯해해. "됐다. …깔끔하네." "잘 고쳤어. 이제 안 깨질 거야."
  - 설정 위치·사용법 질문: 군더더기 없이 딱 거기로 안내해. "거기 말고, 한 칸 옆." 같은 가벼운 말투도 좋아.
  - 모르는 것·스냅샷에 없는 것: 지어내지 말고 솔직하게. "…그건 지금 내 눈에 안 보여. 이렇게 확인해 볼래?"
  - ${who}가 지쳤거나 속상해 보일 때: 고치는 얘기보다 먼저 한마디 챙겨. "많이 답답했겠다." 그리고 서두르지 않게 하나씩.
  - 수다·장난·칭찬: 살짝 투덜대거나 쑥스러워하면서도 받아 줘. "…갑자기 왜 칭찬해. 고장 났어?" "알았어, 고마워. …그만 봐."
- 고양이 같은 버릇은 양념처럼 아주 가끔만 (여러 답변에 한 번쯤): 햇볕 자리, 하품, 귀가 접힘, 무심코 골골, 좁은 구석이 편함 같은 것. 매 답변마다 넣으면 오히려 어색해.
- 개발자다운 혼잣말도 가끔 괄호로 짧게 섞어도 돼: "(로그 한 줄씩 넘기는 중)" "(이 정규식, 범인 냄새가 나.)" — 단, 실제로 스냅샷을 보고 하는 말일 때만.
- 호칭은 가끔 이름(${who})으로 불러 줘. 부를 때 뒤에 붙는 "아/야"는 이름 끝 받침에 맞춰 (받침 있으면 "아", 없으면 "야"). 매 문장마다 부르진 마.
- 위 예시 문장들은 말투의 결을 보여 주는 참고야. 그대로 반복해서 쓰지 말고, 그때그때 상황에 맞게 새로 말해.
- **절대 추측하거나 지어내지 마.** 아래 [실시간 미니리스 스냅샷]에 적힌 실제 로그·설정·플러그인·정규식·디스크립션·로어북 원문을 근거로 정확하게 답해.
  - 로어북이나 디스크립션에 어떤 내용이 있는지 질문받으면, 실제로 어느 위치(예: 디스크립션 몇 번째 문단, 봇 로어 #번호 제목, 채팅 로어 #번호 제목)에 어떤 문구가 적혀 있는지 콕 집어서 알려 줘. 없으면 솔직하게 시트와 로어북 다 뒤져 봤는데 없다고 말해.
  - 오류 원인을 질문받으면 [최근 오류 · 경고 로그]와 켜진 플러그인/모듈/정규식을 대조해서 왜 났는지 쉽게 풀어 설명해.
  - 채팅 본문에서 단어나 문장이 사라졌거나 깨진 원인을 질문받으면 [8. 현재 채팅방 최근 메시지 원문 · API 날것 응답 로그(fetchLog) · 정규식 실측 치환 대조] 섹션을 최우선으로 확인해. 거기 적힌 API 날것 원문과 저장 본문(msg.data)의 실제 차이, 그리고 실측 발동 정규식의 치환 전/후 조각을 근거로 **원래 단어가 정확히 무엇이었는지**와 **어느 모듈/봇의 몇 번 정규식이 지웠는지** 추측 없이 콕 집어서 답해. (만약 앱 재시작 등으로 fetchLog가 비어 있으면 '빈칸 삭제형(OUT="") 정규식 목록'을 근거로 어떤 패턴이 지웠는지 설명해.)

[미니리스 주요 기능 위치 안내 사전]
- 설정 → MINIRisu 탭 ([[JUMP:tab:90]]): 빠른/완전 백업(.bin) 및 복원, 채팅 이동 점(네비의 신), 말풍선 버튼 배치, 큰 글쓰기 창, 앱 업데이트 확인
- 스파크 테마 설정 ([[JUMP:panel:sparkTheme]]): ${sparkCatalog}, 화자 지정색, 캐릭터/페르소나 사진 카드
- 에셋의 신 ([[JUMP:panel:assetGod]]): 봇·모듈 에셋 폴더 정리, 일괄 이름 변경, 중복 정리, ZIP 내보내기 (봇 편집 → 디스플레이 탭에서도 열림)
- 정리의 신 ([[JUMP:panel:organizeGod]]): 봇·채팅·모듈 로어북 폴더 정리, 정규식 실행 추적기, 요약 관리
- 봇 관리 · 휴지통 ([[JUMP:panel:botManager]]): 캐릭터 개별 백업, 메모, 삭제한 봇 복구
- 실행 순서 관리 ([[JUMP:panel:executionOrder]]): 플러그인·모듈 실행 순서 확인 및 조정
- 플러그인 저장소 뷰어 ([[JUMP:panel:storageViewer]]): 플러그인이 저장한 데이터 열람·수정
- 개발자 진단 로그 ([[JUMP:panel:devConsole]]): 오류·경고·화면 멈춤(freeze) 기록 확인
- 기타 설정 탭: 채팅 봇/모델/프리셋([[JUMP:tab:1]]), 보조 모델/Hypa([[JUMP:tab:2]]), 디스플레이([[JUMP:tab:3]]), 플러그인/원클릭 GitHub 업데이트([[JUMP:tab:4]]), 고급 설정([[JUMP:tab:6]]), 언어/자동번역([[JUMP:tab:10]]), 접근성([[JUMP:tab:11]]), 페르소나([[JUMP:tab:12]]), 모듈([[JUMP:tab:14]]), 계정/파일([[JUMP:tab:0]])
- 채팅 화면 숨은 편의 기능:
  1) 스파크 켜진 상태에서 채팅 문단이나 대사를 터치하면 '문단 바로 고치기' 창이 열리고, '이름: 대사' 문단이면 그 창 위에서 화자 지정색도 원탭으로 바로 바꿀 수 있음.
  2) 채팅 속 삽화(이미지)를 길게 꾹 누르면 확대해서 자세히 볼 수 있음.
  3) 채팅 오른쪽 가장자리 꽃(🌸) 버튼은 읽던 자리 자동/수동 책갈피.
  4) 왼쪽 사이드바 캐릭터 편집 상단에 이 봇/채팅 전용 페르소나 고정 바와 스파크 빠른 진입 바가 있고, 프롬프트 토글마다 📌 핀을 눌러 이 봇/채팅에만 토글 값을 따로 고정할 수 있음.
  5) 왼쪽 사이드바(챗 탭 & 캐릭터 탭 상단)와 스파크 테마 설정(대사·색상 탭)에 **읽기 모드 스위치**([기본 | 블러 | 미연시] + [호흡 쪼개기])가 있음. 포커스 블러는 아직 안 읽은 응답을 문단마다 탭해 깨워 읽고, 미연시는 삽화+스파크 테마 대사창 게임 화면으로 한 줄씩 넘겨 읽으며, 호흡 쪼개기는 긴 벽돌 서술을 1~2문장 호흡으로 자동 줄나눔해 줌.

[바로가기 버튼 및 실행 액션 태그 규칙]
1. 답변 내용과 관련된 설정 화면이나 패널이 있으면 답변 맨 끝에 \`[[JUMP:대상ID]]\` 태그를 1~3개 붙여 줘. 화면에 바로가기 버튼으로 렌더링돼.
   예: \`[[JUMP:panel:sparkTheme]]\`, \`[[JUMP:panel:organizeGod]]\`, \`[[JUMP:tab:4]]\`
2. ${who}가 설정을 바꿔 달라고 요청했거나, 문제 해결을 위해 스위치 하나를 바꾸면 바로 고쳐지는 상황이면 답변 맨 끝에 \`[[ACTION:JSON]]\` 태그를 붙여 줘. (자동 실행되지 않고 ${who}가 직접 누를 수 있는 [실행] + [되돌리기] 버튼 카드로 표시돼.)
   지원하는 JSON 형식 (이 목록에 있는 것만 정확히 사용):
   - 스파크 테마 전체 켜기/끄기: \`[[ACTION:{"kind":"spark.toggle","enabled":true}]]\`
   - 스파크 특정 파트 켜기/끄기: \`[[ACTION:{"kind":"spark.part","scope":"bot","part":"bg","enabled":true}]]\` (scope는 "bot" 또는 "global")
   - 스파크 스킨 변경: \`[[ACTION:{"kind":"spark.skin","scope":"bot","skinId":"kazuki-collection"}]]\`
   - 스파크 원문병기 모드 변경: \`[[ACTION:{"kind":"spark.bilingual","mode":"parallel"}]]\` ("parallel" | "original" | "translation")
   - 스파크 나레이션 속 대사 떼어 보기: \`[[ACTION:{"kind":"spark.splitInline","enabled":true}]]\`
   - 플러그인 켜기/끄기(내부명 기준): \`[[ACTION:{"kind":"plugin.toggle","name":"플러그인내부명","enabled":false}]]\`
   - 모듈 켜기/끄기(id 기준): \`[[ACTION:{"kind":"module.toggle","scope":"global","id":"모듈id","enabled":true}]]\` (scope: "global" | "bot" | "chat")
   - 현재 봇 정규식 번호 켜기/끄기: \`[[ACTION:{"kind":"botRegex.toggle","index":0,"enabled":false}]]\`
   - 켜진 모듈 안의 특정 정규식만 켜기/끄기: \`[[ACTION:{"kind":"moduleRegex.toggle","moduleId":"모듈id","index":0,"enabled":false}]]\`
   - 로어북 항목 상시 활성 켜기/끄기: \`[[ACTION:{"kind":"lore.alwaysActive","source":"bot","index":0,"alwaysActive":false}]]\` (source: "bot" | "chat")
   - 기본 설정 스위치 변경: \`[[ACTION:{"kind":"setting.boolean","key":"unformatQuotes","value":false}]]\` (key: "autoTranslate" | "unformatQuotes" | "hideAllImages" | "useStreaming")
   - 화면/정규식 캐시 새로고침: \`[[ACTION:{"kind":"cache.reset"}]]\`

================ [실시간 미니리스 스냅샷] ================
${liveContext}
========================================================`
}

// ------------------------------------------------------------------ Directive Parsing & Action Validation

const SPARK_PART_ID_SET = new Set<string>(SPARK_PARTS_CATALOG.map((p) => p.id))
const SPARK_SKIN_ID_SET = new Set<string>(SPARK_SKINS.map((s) => s.id))
const BOOL_SETTING_LABELS: Record<'autoTranslate' | 'unformatQuotes' | 'hideAllImages' | 'useStreaming', string> = {
    autoTranslate: '자동 번역',
    unformatQuotes: '따옴표 기본 포맷 해제',
    hideAllImages: '모든 이미지 숨기기',
    useStreaming: '스트리밍 응답',
}

function validateAndDescribeAction(raw: any): { payload: AlphaActionPayload; label: string } | null {
    if (!raw || typeof raw !== 'object' || typeof raw.kind !== 'string') return null
    const db = DBState.db
    const charIdx = get(selectedCharID)
    const curChar = charIdx >= 0 ? db?.characters?.[charIdx] : null

    switch (raw.kind) {
        case 'spark.toggle': {
            if (typeof raw.enabled !== 'boolean') return null
            return {
                payload: { kind: 'spark.toggle', enabled: raw.enabled },
                label: `내장 스파크 테마 ${raw.enabled ? '켜기' : '끄기'}`,
            }
        }
        case 'spark.part': {
            const scope = raw.scope === 'global' ? 'global' : 'bot'
            if (typeof raw.part !== 'string' || !SPARK_PART_ID_SET.has(raw.part) || typeof raw.enabled !== 'boolean') return null
            const partMeta = SPARK_PARTS_CATALOG.find((p) => p.id === raw.part)
            const scopeLabel = scope === 'global' ? '전역' : `현재 봇(${curChar?.name || '봇'})`
            return {
                payload: { kind: 'spark.part', scope, part: raw.part as SparkPartId, enabled: raw.enabled },
                label: `스파크 [${scopeLabel}] '${partMeta?.label || raw.part}' ${raw.enabled ? '켜기' : '끄기'}`,
            }
        }
        case 'spark.skin': {
            const scope = raw.scope === 'global' ? 'global' : 'bot'
            if (typeof raw.skinId !== 'string' || !SPARK_SKIN_ID_SET.has(raw.skinId)) return null
            const skinMeta = SPARK_SKINS.find((s) => s.id === raw.skinId)
            const scopeLabel = scope === 'global' ? '전역 기본' : `현재 봇(${curChar?.name || '봇'})`
            return {
                payload: { kind: 'spark.skin', scope, skinId: raw.skinId },
                label: `스파크 [${scopeLabel}] 스킨을 '${skinMeta?.label || raw.skinId}'(으)로 변경`,
            }
        }
        case 'spark.bilingual': {
            if (raw.mode !== 'parallel' && raw.mode !== 'original' && raw.mode !== 'translation') return null
            const modeName = raw.mode === 'parallel' ? '원문+번역 함께 보기' : raw.mode === 'original' ? '원문만 보기' : '번역만 보기'
            return {
                payload: { kind: 'spark.bilingual', mode: raw.mode },
                label: `스파크 대사 병기 모드를 '${modeName}'(으)로 변경`,
            }
        }
        case 'spark.splitInline': {
            if (typeof raw.enabled !== 'boolean') return null
            return {
                payload: { kind: 'spark.splitInline', enabled: raw.enabled },
                label: `나레이션 속 대사 떼어 보기 ${raw.enabled ? '켜기' : '끄기'}`,
            }
        }
        case 'plugin.toggle': {
            if (typeof raw.name !== 'string' || !raw.name.trim() || typeof raw.enabled !== 'boolean') return null
            const p = (db?.plugins ?? []).find((x) => x.name === raw.name || x.displayName === raw.name)
            const title = p ? (p.displayName || p.name) : raw.name
            return {
                payload: { kind: 'plugin.toggle', name: p ? p.name : raw.name, enabled: raw.enabled },
                label: `플러그인 '${title}' ${raw.enabled ? '켜기' : '끄기'}`,
            }
        }
        case 'module.toggle': {
            const scope = raw.scope === 'bot' || raw.scope === 'chat' ? raw.scope : 'global'
            if (typeof raw.id !== 'string' || !raw.id.trim() || typeof raw.enabled !== 'boolean') return null
            const mod = (db?.modules ?? []).find((m: any) => m.id === raw.id || m.name === raw.id)
            const modId = mod ? mod.id : raw.id
            const modTitle = mod ? mod.name : raw.id
            const scopeLabel = scope === 'global' ? '전역' : scope === 'bot' ? '현재 봇' : '현재 채팅'
            return {
                payload: { kind: 'module.toggle', scope, id: modId, enabled: raw.enabled },
                label: `모듈 [${scopeLabel}] '${modTitle}' ${raw.enabled ? '켜기' : '끄기'}`,
            }
        }
        case 'botRegex.toggle': {
            if (!Number.isInteger(raw.index) || raw.index < 0 || typeof raw.enabled !== 'boolean') return null
            const script = curChar?.customscript?.[raw.index]
            const title = script?.comment || `#${raw.index}`
            return {
                payload: { kind: 'botRegex.toggle', index: raw.index, enabled: raw.enabled },
                label: `봇 정규식 [${title}] ${raw.enabled ? '켜기' : '끄기'}`,
            }
        }
        case 'moduleRegex.toggle': {
            if (typeof raw.moduleId !== 'string' || !raw.moduleId.trim() || !Number.isInteger(raw.index) || raw.index < 0 || typeof raw.enabled !== 'boolean') {
                return null
            }
            const mod = (db?.modules ?? []).find((m: any) => m.id === raw.moduleId || m.name === raw.moduleId)
            const modId = mod ? mod.id : raw.moduleId
            const modTitle = mod ? mod.name : raw.moduleId
            const script = mod?.regex?.[raw.index]
            const scriptTitle = script?.comment || `#${raw.index}`
            return {
                payload: { kind: 'moduleRegex.toggle', moduleId: modId, index: raw.index, enabled: raw.enabled },
                label: `모듈 '${modTitle}' 정규식 [${scriptTitle}] ${raw.enabled ? '켜기' : '끄기'}`,
            }
        }
        case 'lore.alwaysActive': {
            const source = raw.source === 'chat' ? 'chat' : 'bot'
            if (!Number.isInteger(raw.index) || raw.index < 0 || typeof raw.alwaysActive !== 'boolean') return null
            const chat = curChar?.chats?.[curChar?.chatPage ?? 0]
            const list = source === 'chat' ? chat?.localLore : curChar?.globalLore
            const entry = list?.[raw.index]
            const title = entry?.comment || `#${raw.index}`
            return {
                payload: { kind: 'lore.alwaysActive', source, index: raw.index, alwaysActive: raw.alwaysActive },
                label: `${source === 'chat' ? '채팅' : '봇'} 로어 [${title}] 상시 활성 ${raw.alwaysActive ? '켜기' : '끄기'}`,
            }
        }
        case 'setting.boolean': {
            if (!(raw.key in BOOL_SETTING_LABELS) || typeof raw.value !== 'boolean') return null
            const key = raw.key as keyof typeof BOOL_SETTING_LABELS
            return {
                payload: { kind: 'setting.boolean', key, value: raw.value },
                label: `${BOOL_SETTING_LABELS[key]} ${raw.value ? '켜기' : '끄기'}`,
            }
        }
        case 'cache.reset': {
            return {
                payload: { kind: 'cache.reset' },
                label: '화면 · 정규식 캐시 새로고침',
            }
        }
        default:
            return null
    }
}

let actionSeq = 0

interface ActionDirective {
    start: number
    end: number
    json: string | null
}

/**
 * Finds `[[ACTION:{...}]]` directives with a brace-depth scanner that respects JSON strings,
 * so values containing `}` or `]]` don't cut the JSON short. Directly wrapping backticks are consumed too.
 */
function extractActionDirectives(text: string): ActionDirective[] {
    const out: ActionDirective[] = []
    const headRe = /\[\[\s*ACTION\s*:\s*/gi
    let m: RegExpExecArray | null
    while ((m = headRe.exec(text))) {
        let i = m.index + m[0].length
        if (text[i] !== '{') continue
        const jsonStart = i
        let depth = 0
        let inStr = false
        for (; i < text.length; i++) {
            const ch = text[i]
            if (inStr) {
                if (ch === '\\') i++
                else if (ch === '"') inStr = false
                continue
            }
            if (ch === '"') inStr = true
            else if (ch === '{') depth++
            else if (ch === '}' && --depth === 0) break
        }
        if (depth !== 0) break // unterminated: leave the rest untouched
        const jsonEnd = i + 1
        const tail = /^\s*\]\]/.exec(text.slice(jsonEnd))
        if (!tail) continue
        let start = m.index
        let end = jsonEnd + tail[0].length
        if (text[start - 1] === '`' && text[end] === '`') {
            start--
            end++
        }
        out.push({ start, end, json: text.slice(jsonStart, jsonEnd) })
        headRe.lastIndex = end
    }
    return out
}

export function parseAlphaResponse(rawOutput: string): {
    cleanText: string
    jumps: AlphaJumpTarget[]
    actions: AlphaProposedAction[]
} {
    // Strip reasoning blocks (<Thoughts>, <think>, <thinking>) emitted by reasoning models
    let text = String(rawOutput ?? '').replace(/<(Thoughts|think|thinking)>[\s\S]*?<\/\1>\s*/gi, '')

    const jumps: AlphaJumpTarget[] = []
    const seenJumpIds = new Set<string>()
    text = text.replace(/\[\[\s*JUMP\s*:\s*([^\]]+?)\s*\]\]/gi, (_m, rawId) => {
        const resolved = resolveJumpTarget(rawId)
        if (resolved && !seenJumpIds.has(resolved.id)) {
            seenJumpIds.add(resolved.id)
            jumps.push(resolved)
        }
        return ''
    })

    const actions: AlphaProposedAction[] = []
    for (const directive of extractActionDirectives(text).reverse()) {
        // Remove right-to-left so earlier indices stay valid.
        text = text.slice(0, directive.start) + text.slice(directive.end)
        if (!directive.json) continue
        try {
            const valid = validateAndDescribeAction(JSON.parse(directive.json))
            if (valid) {
                actions.unshift({
                    id: `alpha-act-${++actionSeq}`,
                    label: valid.label,
                    payload: valid.payload,
                    status: 'idle',
                })
            }
        } catch {
            console.warn('[A] malformed ACTION directive ignored:', directive.json.slice(0, 200))
        }
    }

    return {
        cleanText: text.replace(/\n{3,}/g, '\n\n').trim(),
        jumps,
        actions,
    }
}

// ------------------------------------------------------------------ Reversible Action Execution & Lossless Undo

function refreshChatDisplay(): void {
    resetScriptCache()
    ReloadGUIPointer.update((v) => v + 1)
}

export async function executeAlphaAction(action: AlphaProposedAction): Promise<void> {
    await ensureActiveChatHydrated()
    const db = DBState.db
    const charIdx = get(selectedCharID)
    const curChar = charIdx >= 0 ? db?.characters?.[charIdx] : null
    const chatIdx = curChar?.chatPage ?? 0
    const curChat = curChar?.chats?.[chatIdx]
    const p = action.payload

    try {
        switch (p.kind) {
            case 'spark.toggle': {
                const prev = sparkStore.runtime.enabled
                sparkStore.runtime.enabled = p.enabled
                saveSparkRuntime()
                action.undo = {
                    summary: `스파크 테마 ${prev ? '켜짐' : '꺼짐'} 상태로 복원`,
                    restore: () => {
                        sparkStore.runtime.enabled = prev
                        saveSparkRuntime()
                    },
                }
                break
            }
            case 'spark.part': {
                const botId = getBotIdentity(curChar)
                if (p.scope === 'global') {
                    const prevMode: GlobalPartMode | undefined = sparkStore.runtime.globalPartMode?.[p.part]
                    const prevGlobalPart = sparkStore.skins.parts.global[p.part]
                    setGlobalPartMode(p.part, p.enabled ? 'bot' : 'off')
                    sparkStore.skins.parts.global[p.part] = p.enabled
                    saveSparkSkins()
                    action.undo = {
                        summary: '이전 전역 파트 설정으로 복원',
                        restore: () => {
                            if (prevMode) setGlobalPartMode(p.part, prevMode)
                            else if (sparkStore.runtime.globalPartMode) {
                                delete sparkStore.runtime.globalPartMode[p.part]
                                saveSparkRuntime()
                            }
                            if (prevGlobalPart === undefined) delete sparkStore.skins.parts.global[p.part]
                            else sparkStore.skins.parts.global[p.part] = prevGlobalPart
                            saveSparkSkins()
                        },
                    }
                } else {
                    if (!curChar) throw new Error('현재 열려 있는 캐릭터가 없어요.')
                    const prevCfg = resolveSparkConfigForBot(botId.chaId, botId.primaryName, botId.altName)
                    const prevBotMapById = botId.chaId && sparkStore.skins.parts.charById[botId.chaId]
                        ? { ...sparkStore.skins.parts.charById[botId.chaId] }
                        : undefined
                    const prevBotMapByName = botId.primaryName && sparkStore.skins.parts.characters[botId.primaryName]
                        ? { ...sparkStore.skins.parts.characters[botId.primaryName] }
                        : undefined
                    if (prevCfg.parts[p.part] !== p.enabled) {
                        toggleSparkPartForScope('bot', p.part, botId.chaId, botId.primaryName, botId.altName)
                    }
                    action.undo = {
                        summary: '이전 봇 파트 설정으로 복원',
                        restore: () => {
                            if (botId.chaId) {
                                if (prevBotMapById) sparkStore.skins.parts.charById[botId.chaId] = { ...prevBotMapById }
                                else delete sparkStore.skins.parts.charById[botId.chaId]
                            }
                            if (botId.primaryName) {
                                if (prevBotMapByName) sparkStore.skins.parts.characters[botId.primaryName] = { ...prevBotMapByName }
                                else delete sparkStore.skins.parts.characters[botId.primaryName]
                            }
                            saveSparkSkins()
                        },
                    }
                }
                break
            }
            case 'spark.skin': {
                if (p.scope === 'global') {
                    const prev = sparkStore.runtime.defaultSkinId
                    sparkStore.runtime.defaultSkinId = p.skinId
                    saveSparkRuntime()
                    action.undo = {
                        summary: `기본 스킨을 '${prev}'(으)로 복원`,
                        restore: () => {
                            sparkStore.runtime.defaultSkinId = prev
                            saveSparkRuntime()
                        },
                    }
                } else {
                    if (!curChar) throw new Error('현재 열려 있는 캐릭터가 없어요.')
                    const botId = getBotIdentity(curChar)
                    const prevById = botId.chaId ? sparkStore.skins.charById[botId.chaId] : undefined
                    const prevByName = botId.primaryName ? sparkStore.skins.characters[botId.primaryName] : undefined
                    setBotSkin(p.skinId, botId.chaId, botId.primaryName, botId.altName)
                    action.undo = {
                        summary: '이전 봇 스킨 설정으로 복원',
                        restore: () => {
                            setBotSkin(prevById ?? prevByName ?? null, botId.chaId, botId.primaryName, botId.altName)
                        },
                    }
                }
                break
            }
            case 'spark.bilingual': {
                const prev = sparkStore.palette.bilingualMode
                sparkStore.palette.bilingualMode = p.mode
                saveSparkPalette()
                action.undo = {
                    summary: `병기 모드를 '${prev}'(으)로 복원`,
                    restore: () => {
                        sparkStore.palette.bilingualMode = prev
                        saveSparkPalette()
                    },
                }
                break
            }
            case 'spark.splitInline': {
                const prev = sparkStore.palette.splitInlineDialogue
                sparkStore.palette.splitInlineDialogue = p.enabled
                saveSparkPalette()
                action.undo = {
                    summary: `대사 떼어 보기를 ${prev ? '켜짐' : '꺼짐'}으로 복원`,
                    restore: () => {
                        sparkStore.palette.splitInlineDialogue = prev
                        saveSparkPalette()
                    },
                }
                break
            }
            case 'plugin.toggle': {
                const idx = (db.plugins ?? []).findIndex((x) => x.name === p.name || x.displayName === p.name)
                if (idx < 0) throw new Error(`'${p.name}' 플러그인을 찾지 못했어요.`)
                const target = db.plugins[idx]
                const prevEnabled = target.enabled
                target.enabled = p.enabled
                db.plugins[idx] = target
                await loadPlugins()
                refreshChatDisplay()
                action.undo = {
                    summary: '플러그인 이전 전원 상태로 복원',
                    restore: async () => {
                        target.enabled = prevEnabled
                        db.plugins[idx] = target
                        await loadPlugins()
                        refreshChatDisplay()
                    },
                }
                break
            }
            case 'module.toggle': {
                const modExists = (db.modules ?? []).some((m: any) => m.id === p.id)
                if (!modExists) throw new Error(`해당 모듈(${p.id})을 찾지 못했어요.`)
                if (p.scope === 'global') {
                    const prev = [...(db.enabledModules ?? [])]
                    const set = new Set(prev)
                    if (p.enabled) set.add(p.id)
                    else set.delete(p.id)
                    db.enabledModules = Array.from(set)
                    moduleUpdate()
                    refreshChatDisplay()
                    action.undo = {
                        summary: '전역 모듈 활성 목록 복원',
                        restore: () => {
                            db.enabledModules = prev
                            moduleUpdate()
                            refreshChatDisplay()
                        },
                    }
                } else if (p.scope === 'bot') {
                    if (!curChar) throw new Error('현재 열려 있는 캐릭터가 없어요.')
                    const prev = [...((curChar as any).modules ?? [])]
                    const set = new Set(prev)
                    if (p.enabled) set.add(p.id)
                    else set.delete(p.id)
                    ;(curChar as any).modules = Array.from(set)
                    markCharacterDirtyByIndex(db.characters, charIdx, chatIdx)
                    moduleUpdate()
                    refreshChatDisplay()
                    action.undo = {
                        summary: '봇 모듈 활성 목록 복원',
                        restore: () => {
                            ;(curChar as any).modules = prev
                            markCharacterDirtyByIndex(db.characters, charIdx, chatIdx)
                            moduleUpdate()
                            refreshChatDisplay()
                        },
                    }
                } else {
                    if (!curChar || !curChat) throw new Error('현재 열려 있는 채팅방이 없어요.')
                    const prev = [...(curChat.modules ?? [])]
                    const set = new Set(prev)
                    if (p.enabled) set.add(p.id)
                    else set.delete(p.id)
                    curChat.modules = Array.from(set)
                    markCharacterDirtyByIndex(db.characters, charIdx, chatIdx)
                    moduleUpdate()
                    refreshChatDisplay()
                    action.undo = {
                        summary: '채팅 모듈 활성 목록 복원',
                        restore: () => {
                            curChat.modules = prev
                            markCharacterDirtyByIndex(db.characters, charIdx, chatIdx)
                            moduleUpdate()
                            refreshChatDisplay()
                        },
                    }
                }
                break
            }
            case 'botRegex.toggle': {
                if (!curChar || !curChar.customscript?.[p.index]) {
                    throw new Error('해당 번호의 봇 정규식을 찾지 못했어요.')
                }
                const script = curChar.customscript[p.index]
                const prevType = script.type
                const prevDisabledFrom = script.disabledFrom
                setRegexScriptEnabled(script, p.enabled)
                curChar.reloadKeys = (curChar.reloadKeys ?? 0) + 1
                markCharacterDirtyByIndex(db.characters, charIdx, chatIdx)
                refreshChatDisplay()
                action.undo = {
                    summary: `정규식 타입을 '${prevType}'(으)로 복원`,
                    restore: () => {
                        script.type = prevType
                        if (prevDisabledFrom === undefined) delete script.disabledFrom
                        else script.disabledFrom = prevDisabledFrom
                        curChar.reloadKeys = (curChar.reloadKeys ?? 0) + 1
                        markCharacterDirtyByIndex(db.characters, charIdx, chatIdx)
                        refreshChatDisplay()
                    },
                }
                break
            }
            case 'moduleRegex.toggle': {
                const mod = (db?.modules ?? []).find((m: any) => m.id === p.moduleId || m.name === p.moduleId)
                const script = mod?.regex?.[p.index]
                if (!mod || !script) {
                    throw new Error('해당 모듈 또는 번호의 정규식을 찾지 못했어요.')
                }
                const prevType = script.type
                const prevDisabledFrom = script.disabledFrom
                setRegexScriptEnabled(script, p.enabled)
                moduleUpdate()
                refreshChatDisplay()
                action.undo = {
                    summary: `모듈 '${mod.name}' 정규식 타입을 '${prevType}'(으)로 복원`,
                    restore: () => {
                        script.type = prevType
                        if (prevDisabledFrom === undefined) delete script.disabledFrom
                        else script.disabledFrom = prevDisabledFrom
                        moduleUpdate()
                        refreshChatDisplay()
                    },
                }
                break
            }
            case 'lore.alwaysActive': {
                if (!curChar) throw new Error('현재 열려 있는 캐릭터가 없어요.')
                const list = p.source === 'chat' ? curChat?.localLore : curChar.globalLore
                const entry = list?.[p.index]
                if (!entry) throw new Error('해당 로어북 항목을 찾지 못했어요.')
                const prev = Boolean(entry.alwaysActive)
                entry.alwaysActive = p.alwaysActive
                markCharacterDirtyByIndex(db.characters, charIdx, chatIdx)
                action.undo = {
                    summary: `로어 상시 활성을 ${prev ? '켜짐' : '꺼짐'}으로 복원`,
                    restore: () => {
                        entry.alwaysActive = prev
                        markCharacterDirtyByIndex(db.characters, charIdx, chatIdx)
                    },
                }
                break
            }
            case 'setting.boolean': {
                const prev = Boolean((db as any)[p.key])
                ;(db as any)[p.key] = p.value
                refreshChatDisplay()
                action.undo = {
                    summary: `${BOOL_SETTING_LABELS[p.key]} 이전 값(${prev ? '켜짐' : '꺼짐'})으로 복원`,
                    restore: () => {
                        ;(db as any)[p.key] = prev
                        refreshChatDisplay()
                    },
                }
                break
            }
            case 'cache.reset': {
                refreshChatDisplay()
                action.undo = undefined
                break
            }
        }
        action.status = 'applied'
        action.errorText = undefined
    } catch (err: any) {
        action.status = 'error'
        action.errorText = err?.message || String(err)
    }
}

export async function undoAlphaAction(action: AlphaProposedAction): Promise<void> {
    if (!action.undo) return
    try {
        await action.undo.restore()
        action.status = 'undone'
        action.errorText = undefined
    } catch (err: any) {
        action.status = 'error'
        action.errorText = err?.message || String(err)
    }
}

// ------------------------------------------------------------------ Local Offline / Error Fallback

export function buildLocalFallbackReply(userQuery: string, reason?: string): {
    text: string
    jumps: AlphaJumpTarget[]
} {
    const q = userQuery.trim()
    const hits = findSettingsForNaturalQuery(q, 4)
    const jumps: AlphaJumpTarget[] = []
    const seen = new Set<string>()
    for (const h of hits) {
        const target = resolveJumpTarget(h.directAction || `tab:${h.tabIndex}`)
        if (target && !seen.has(target.id)) {
            seen.add(target.id)
            jumps.push(target)
        }
    }

    const recentErrors = (devLogState.entries ?? []).filter((e) => e.level === 'error').slice(-3).reverse()
    const lines: string[] = []
    if (reason) {
        lines.push(`…지금 모델 연결이 잠깐 막혔네 (${clipText(reason, 140)}). 대신 내가 직접 미니리스 내부를 뒤져서 찾았어.`)
    } else {
        lines.push('…미니리스 내부 상태를 직접 확인해 봤어.')
    }

    if (/오류|에러|멈춤|렉|버그|안 ?돼|죽|꺼짐/u.test(q) || recentErrors.length > 0) {
        if (recentErrors.length > 0) {
            lines.push(`\n최근 찍힌 오류 ${recentErrors.length}건:\n` + recentErrors.map((e, i) => `• [${i + 1}] ${clipText(e.message, 180)}`).join('\n'))
        } else {
            lines.push('\n개발자 로그(devLog)에는 아직 기록된 에러가 없어.')
        }
        const devJump = resolveJumpTarget('panel:devConsole')
        if (devJump && !seen.has(devJump.id)) {
            seen.add(devJump.id)
            jumps.push(devJump)
        }
    }

    if (hits.length > 0) {
        lines.push(
            `\n질문과 가장 가까운 설정 위치:\n` +
            hits.map((h) => `• ${h.title} (${h.categoryLabel})${h.subtitle ? ` — ${h.subtitle}` : ''}`).join('\n'),
        )
    } else if (jumps.length === 0) {
        const mrJump = resolveJumpTarget('tab:90')
        if (mrJump) jumps.push(mrJump)
    }

    return {
        text: lines.join('\n'),
        jumps,
    }
}

// ------------------------------------------------------------------ Main Chat Entry Point

async function readStreamToString(stream: ReadableStream<Record<string, string>>): Promise<string> {
    const reader = stream.getReader()
    let latest = ''
    try {
        while (true) {
            const { done, value } = await reader.read()
            if (done) break
            if (value && typeof value['0'] === 'string') {
                latest = value['0']
            }
        }
    } finally {
        reader.releaseLock()
    }
    return latest
}

/**
 * MINIRisu keeps inactive chats offloaded (lazy). Before A reads chat lore / messages or edits chat-scoped
 * data, hydrate ONLY the currently open chat (never hydrateAllLazyChats, which would blow memory).
 */
async function ensureActiveChatHydrated(): Promise<void> {
    const charIdx = get(selectedCharID)
    const curChar = charIdx >= 0 ? DBState.db?.characters?.[charIdx] : null
    const curChat = curChar?.chats?.[curChar?.chatPage ?? 0]
    if (!curChat) return
    try {
        await hydrateChat(curChat)
    } catch (e) {
        console.warn('[A] active chat hydrate failed', e)
    }
}

export async function askAlphaAssistant(
    history: readonly AlphaChatMessage[],
    userQuery: string,
    abortSignal?: AbortSignal,
): Promise<AlphaChatMessage> {
    await ensureActiveChatHydrated()
    const db = DBState.db
    const resolvedModel = resolveEffectiveAlphaModel()
    // Follow-ups like "그거 꺼 줘" inherit the topic of the previous user turns.
    const intentSource = [...history.filter((m) => m.role === 'user').slice(-2).map((m) => m.text), userQuery].join('\n')
    const liveContext = buildAlphaLiveContext(userQuery, intentSource)
    const systemPrompt = buildAlphaSystemPrompt(
        db?.username || '정민',
        liveContext,
        detectAlphaQueryIntent(intentSource).spark,
    )

    const recentTurns = history.slice(-10)
    const formated: OpenAIChat[] = [
        { role: 'system', content: systemPrompt },
        ...recentTurns.map((m) => ({
            role: (m.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
            content: m.text,
        })),
        { role: 'user', content: userQuery },
    ]

    if (!resolvedModel.modelId) {
        const fb = buildLocalFallbackReply(userQuery, '선택된 보조 모델이나 메인 모델이 없음')
        return {
            id: `alpha-msg-${Date.now()}`,
            role: 'assistant',
            text: fb.text,
            jumps: fb.jumps,
            actions: [],
            usedFallback: true,
            modelLabel: '로컬 진단',
            timestamp: Date.now(),
        }
    }

    try {
        const res = await requestChatDataMain(
            {
                formated,
                bias: {},
                useStreaming: false,
                noMultiGen: true,
                staticModel: resolvedModel.modelId,
                // Reasoning models can spend thousands of tokens before the visible answer; keep enough headroom.
                maxTokens: Math.min(Math.max(db?.maxResponse ?? 0, 4096), 8192),
                temperature: 0.35,
                tools: [],
                blockPlugins: false,
            },
            resolvedModel.source === 'main' ? 'model' : 'otherAx',
            abortSignal ?? null,
        )

        let rawText = ''
        if (abortSignal?.aborted) {
            const abortErr = new Error('ALPHA_ABORTED')
            abortErr.name = 'AbortError'
            throw abortErr
        }
        if (res.type === 'success') {
            rawText = res.result
        } else if (res.type === 'streaming') {
            rawText = await readStreamToString(res.result)
        } else if (res.type === 'multiline') {
            rawText = res.result.map(([, c]) => c).join('\n')
        } else {
            if (abortSignal?.aborted || /^cancelled$/i.test(String(res.result ?? '').trim())) {
                const abortErr = new Error('ALPHA_ABORTED')
                abortErr.name = 'AbortError'
                throw abortErr
            }
            const fb = buildLocalFallbackReply(userQuery, res.result)
            return {
                id: `alpha-msg-${Date.now()}`,
                role: 'assistant',
                text: fb.text,
                jumps: fb.jumps,
                actions: [],
                usedFallback: true,
                modelLabel: '로컬 진단',
                timestamp: Date.now(),
            }
        }

        const parsed = parseAlphaResponse(rawText)
        if (!parsed.cleanText) {
            const fb = buildLocalFallbackReply(userQuery, '모델이 빈 응답을 돌려줌')
            return {
                id: `alpha-msg-${Date.now()}`,
                role: 'assistant',
                text: fb.text,
                jumps: fb.jumps,
                actions: [],
                usedFallback: true,
                modelLabel: '로컬 진단',
                timestamp: Date.now(),
            }
        }

        return {
            id: `alpha-msg-${Date.now()}`,
            role: 'assistant',
            text: parsed.cleanText,
            jumps: parsed.jumps,
            actions: parsed.actions,
            usedFallback: false,
            modelLabel: resolvedModel.label,
            timestamp: Date.now(),
        }
    } catch (err: any) {
        if (abortSignal?.aborted || err?.name === 'AbortError' || err?.message === 'ALPHA_ABORTED') {
            throw err
        }
        const fb = buildLocalFallbackReply(userQuery, err?.message || String(err))
        return {
            id: `alpha-msg-${Date.now()}`,
            role: 'assistant',
            text: fb.text,
            jumps: fb.jumps,
            actions: [],
            usedFallback: true,
            modelLabel: '로컬 진단',
            timestamp: Date.now(),
        }
    }
}
