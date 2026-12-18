// Plain-language view of one reply's generation info (the bot-icon button under a reply).
// The raw upstream panel listed internal IDs and "0.1 + 0.1 + 113.1 + 0 = 113.3s" with no labels;
// this turns the same data into named steps and a short explanation of what actually took the time.

import type { MessageGenerationInfo } from 'src/ts/storage/database.svelte'

export type StageKey = 'stage1' | 'stage2' | 'stage3' | 'stage4'

export interface StageView {
    key: StageKey
    label: string
    hint: string
    color: string
    seconds: number
    /** Share of the total, 0..1. */
    ratio: number
}

export interface TimingView {
    stages: StageView[]
    totalSeconds: number
    slowest: StageView | null
    advice: string
}

// What each pipeline stage in src/ts/process/index.svelte.ts measures (stageTimings.stage1..4).
const STAGE_META: Record<StageKey, { label: string; hint: string; color: string }> = {
    stage1: { label: '보낼 글 준비', hint: '봇 설정·로어북·지난 대화를 모아 프롬프트를 만드는 시간', color: '#60a5fa' },
    stage2: { label: '기억 요약', hint: '긴 대화를 요약 메모리로 줄이는 시간 (안 쓰면 0초)', color: '#db2777' },
    stage3: { label: 'AI 답변 기다림', hint: 'AI 서버가 답을 쓰고 받아 오는 시간 + 출력 정규식', color: '#34d399' },
    stage4: { label: '마무리', hint: '감정 이미지 고르기 같은 뒷정리 시간', color: '#8b5cf6' },
}

const STAGE_ORDER: StageKey[] = ['stage1', 'stage2', 'stage3', 'stage4']

function toSeconds(ms: unknown): number {
    const n = typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? ms : 0
    return Math.round(n / 100) / 10
}

export function describeStageTiming(stageTiming: MessageGenerationInfo['stageTiming']): TimingView | null {
    if (!stageTiming) return null
    const raw = STAGE_ORDER.map((key) => ({ key, seconds: toSeconds(stageTiming[key]) }))
    const totalSeconds = Math.round(raw.reduce((sum, s) => sum + s.seconds, 0) * 10) / 10
    const stages: StageView[] = raw.map(({ key, seconds }) => ({
        key,
        seconds,
        ratio: totalSeconds > 0 ? seconds / totalSeconds : 0,
        ...STAGE_META[key],
    }))
    const slowest = totalSeconds > 0
        ? stages.reduce((a, b) => (b.seconds > a.seconds ? b : a))
        : null
    return { stages, totalSeconds, slowest, advice: adviceFor(slowest, totalSeconds) }
}

function adviceFor(slowest: StageView | null, total: number): string {
    if (!slowest || total <= 0) return '시간 기록이 없어요.'
    const share = Math.round(slowest.ratio * 100)
    switch (slowest.key) {
        case 'stage3':
            return `거의 전부(${share}%)가 AI 서버에서 답을 쓰는 데 걸린 시간이에요. 앱이 느린 게 아니라 모델·서버 속도예요.`
        case 'stage1':
            return `보낼 글을 만드는 데 ${share}%가 걸렸어요. 로어북·정규식·지난 대화가 많을수록 길어져요.`
        case 'stage2':
            return `기억 요약에 ${share}%가 걸렸어요. 요약 메모리가 새로 정리될 때 한 번씩 길어져요.`
        case 'stage4':
            return `마무리 단계에 ${share}%가 걸렸어요. 감정 이미지 고르기 설정을 확인해 보세요.`
    }
}

/** Output speed during the waiting-for-AI stage, or null when it cannot be measured. */
export function tokensPerSecond(outputTokens: number | null | undefined, aiSeconds: number): number | null {
    if (!outputTokens || outputTokens <= 0 || !(aiSeconds > 0)) return null
    return Math.round(outputTokens / aiSeconds)
}

/** Share of the model's context window used by this request, 0..100, or null when unknown. */
export function contextUsagePercent(inputTokens: number | null | undefined, maxContext: number | null | undefined): number | null {
    if (!inputTokens || !maxContext || maxContext <= 0) return null
    return Math.min(100, Math.round((inputTokens / maxContext) * 100))
}

export function formatReceivedAt(time: number | null | undefined): string {
    if (!time) return '기록 없음'
    return new Date(time).toLocaleString('ko-KR', {
        month: 'long',
        day: 'numeric',
        weekday: 'short',
        hour: 'numeric',
        minute: '2-digit',
    })
}

export function formatSeconds(seconds: number): string {
    if (seconds >= 60) {
        const m = Math.floor(seconds / 60)
        const s = Math.round(seconds - m * 60)
        return s > 0 ? `${m}분 ${s}초` : `${m}분`
    }
    return `${seconds}초`
}
