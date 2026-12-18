<script lang="ts">
    // "응답 정보" tab of the reply info popup: what took how long, how long the reply is, which model —
    // in plain words first, raw IDs folded away under 개발자용 정보.
    import { CheckIcon, CopyIcon } from '@lucide/svelte'
    import type { Message, MessageGenerationInfo } from 'src/ts/storage/database.svelte'
    import { getModelInfo } from 'src/ts/model/modellist'
    import { tokenize } from 'src/ts/tokenizer'
    import {
        contextUsagePercent,
        describeStageTiming,
        formatReceivedAt,
        formatSeconds,
        tokensPerSecond,
    } from 'src/ts/gui/messageInfo'

    interface Props {
        genInfo: MessageGenerationInfo
        message: Message | undefined
        idx: number
    }

    let { genInfo, message, idx }: Props = $props()

    let modelLabel = $derived.by(() => {
        const info = getModelInfo(genInfo?.model)
        return info.fullName || info.name || genInfo?.model || '알 수 없음'
    })
    let timing = $derived(describeStageTiming(genInfo?.stageTiming))
    let aiSeconds = $derived(timing?.stages.find((s) => s.key === 'stage3')?.seconds ?? 0)
    let usage = $derived(contextUsagePercent(genInfo?.inputTokens, genInfo?.maxContext))
    let charCount = $derived((message?.data ?? '').length)
    let replyTokens = $derived(message?.data ? tokenize(message.data) : Promise.resolve(0))

    let copiedKey = $state('')
    async function copy(key: string, value: string) {
        try {
            await navigator.clipboard.writeText(value)
            copiedKey = key
            setTimeout(() => { if (copiedKey === key) copiedKey = '' }, 1200)
        } catch {}
    }

    let devRows = $derived([
        { key: 'chatId', label: '메시지 ID', value: message?.chatId ?? '' },
        { key: 'genId', label: '생성 ID', value: genInfo?.generationId ?? '' },
        { key: 'saying', label: '말한 캐릭터 ID', value: message?.saying ?? '' },
        { key: 'model', label: '모델 원래 이름', value: genInfo?.model ?? '' },
        { key: 'size', label: '저장 크기', value: message ? `${JSON.stringify(message).length.toLocaleString()} Bytes` : '' },
        { key: 'index', label: '내부 순번', value: String(idx) },
    ].filter((r) => r.value))
</script>

<div class="mi-root">
    <div class="mi-cards">
        <div class="mi-card">
            <span class="mi-card-label">걸린 시간</span>
            <b class="mi-card-value">{timing ? formatSeconds(timing.totalSeconds) : '기록 없음'}</b>
        </div>
        <div class="mi-card">
            <span class="mi-card-label">답변 길이</span>
            <b class="mi-card-value">
                {#await replyTokens}
                    …
                {:then tokens}
                    {tokens.toLocaleString()} 토큰
                {/await}
            </b>
            <span class="mi-card-sub">{charCount.toLocaleString()}자</span>
        </div>
    </div>

    <div class="mi-rows">
        <div class="mi-row"><span>모델</span><b>{modelLabel}</b></div>
        <div class="mi-row"><span>받은 시각</span><b>{formatReceivedAt(message?.time)}</b></div>
        <div class="mi-row"><span>순서</span><b>이 채팅의 {(idx + 1).toLocaleString()}번째 메시지</b></div>
        {#await replyTokens then tokens}
            {@const speed = tokensPerSecond(genInfo?.outputTokens || tokens, aiSeconds)}
            {#if speed !== null}
                <div class="mi-row"><span>쓰는 속도</span><b>초당 약 {speed.toLocaleString()} 토큰</b></div>
            {/if}
        {/await}
        {#if usage !== null}
            <div class="mi-row">
                <span>보낸 글 양</span>
                <b>{(genInfo.inputTokens ?? 0).toLocaleString()} / {(genInfo.maxContext ?? 0).toLocaleString()} 토큰 ({usage}%)</b>
            </div>
            <div class="mi-meter" title="모델이 한 번에 읽을 수 있는 양 중 이번에 쓴 비율">
                <div class="mi-meter-fill" style:width="{usage}%" class:warn={usage >= 90}></div>
            </div>
        {/if}
    </div>

    {#if timing}
        <div class="mi-section-title">시간이 어디서 걸렸나</div>
        <div class="mi-stackbar" aria-hidden="true">
            {#each timing.stages as s (s.key)}
                {#if s.ratio > 0}
                    <div style:width="{Math.max(s.ratio * 100, 1.5)}%" style:background={s.color}></div>
                {/if}
            {/each}
        </div>
        <div class="mi-stage-list">
            {#each timing.stages as s (s.key)}
                <div class="mi-stage" class:dim={s.seconds === 0}>
                    <span class="mi-dot" style:background={s.color}></span>
                    <div class="mi-stage-text">
                        <b>{s.label}</b>
                        <small>{s.hint}</small>
                    </div>
                    <span class="mi-stage-sec">{formatSeconds(s.seconds)}</span>
                </div>
            {/each}
        </div>
        <p class="mi-advice">{timing.advice}</p>
    {/if}

    {#if devRows.length > 0}
        <details class="mi-dev">
            <summary>개발자용 정보 (ID · 크기)</summary>
            {#each devRows as row (row.key)}
                <div class="mi-dev-row">
                    <span>{row.label}</span>
                    <code>{row.value}</code>
                    <button type="button" class="mi-copy" title="복사" onclick={() => copy(row.key, row.value)}>
                        {#if copiedKey === row.key}<CheckIcon size={14} />{:else}<CopyIcon size={14} />{/if}
                    </button>
                </div>
            {/each}
        </details>
    {/if}
</div>

<style>
    .mi-root {
        display: flex;
        flex-direction: column;
        gap: 12px;
        margin-top: 14px;
        color: var(--risu-theme-textcolor, #e8ebf2);
    }
    .mi-cards {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 8px;
    }
    .mi-card {
        display: flex;
        flex-direction: column;
        gap: 2px;
        padding: 10px 12px;
        border-radius: 10px;
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.08);
    }
    .mi-card-label, .mi-card-sub {
        font-size: 12px;
        color: var(--risu-theme-textcolor2, #9aa2b2);
    }
    .mi-card-value {
        font-size: 19px;
        line-height: 1.25;
    }
    .mi-rows {
        display: flex;
        flex-direction: column;
        gap: 7px;
    }
    .mi-row {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
        gap: 12px;
        font-size: 14px;
    }
    .mi-row span {
        flex-shrink: 0;
        color: var(--risu-theme-textcolor2, #9aa2b2);
    }
    .mi-row b {
        font-weight: 600;
        text-align: right;
        overflow-wrap: anywhere;
    }
    .mi-meter {
        height: 6px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.08);
        overflow: hidden;
    }
    .mi-meter-fill {
        height: 100%;
        background: #60a5fa;
    }
    .mi-meter-fill.warn {
        background: #f59e0b;
    }
    .mi-section-title {
        margin-top: 4px;
        font-size: 13px;
        font-weight: 700;
        color: var(--risu-theme-textcolor2, #9aa2b2);
    }
    .mi-stackbar {
        display: flex;
        height: 10px;
        border-radius: 999px;
        overflow: hidden;
        background: rgba(255, 255, 255, 0.06);
    }
    .mi-stage-list {
        display: flex;
        flex-direction: column;
        gap: 8px;
    }
    .mi-stage {
        display: flex;
        align-items: center;
        gap: 10px;
    }
    .mi-stage.dim {
        opacity: 0.45;
    }
    .mi-dot {
        width: 10px;
        height: 10px;
        border-radius: 50%;
        flex-shrink: 0;
    }
    .mi-stage-text {
        flex: 1;
        min-width: 0;
        display: flex;
        flex-direction: column;
    }
    .mi-stage-text b {
        font-size: 14px;
        font-weight: 600;
    }
    .mi-stage-text small {
        font-size: 11.5px;
        line-height: 1.35;
        color: var(--risu-theme-textcolor2, #9aa2b2);
        word-break: keep-all;
    }
    .mi-stage-sec {
        font-size: 14px;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        flex-shrink: 0;
    }
    .mi-advice {
        margin: 0;
        padding: 9px 11px;
        border-radius: 8px;
        font-size: 13px;
        line-height: 1.5;
        word-break: keep-all;
        background: rgba(52, 211, 153, 0.08);
        border-left: 3px solid #34d399;
    }
    .mi-dev {
        border-top: 1px solid rgba(255, 255, 255, 0.08);
        padding-top: 8px;
        font-size: 12.5px;
    }
    .mi-dev summary {
        cursor: pointer;
        color: var(--risu-theme-textcolor2, #9aa2b2);
        padding: 6px 0;
    }
    .mi-dev-row {
        display: grid;
        grid-template-columns: auto 1fr auto;
        align-items: center;
        gap: 8px;
        padding: 5px 0;
    }
    .mi-dev-row span {
        color: var(--risu-theme-textcolor2, #9aa2b2);
        white-space: nowrap;
    }
    .mi-dev-row code {
        font-size: 11.5px;
        overflow-wrap: anywhere;
        text-align: right;
    }
    .mi-copy {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 36px;
        min-height: 36px;
        color: var(--risu-theme-textcolor2, #9aa2b2);
    }
</style>
