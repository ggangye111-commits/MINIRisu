<script lang="ts">
    import { RotateCcwIcon } from "@lucide/svelte";
    import { DBState, selectedCharID } from "src/ts/stores.svelte";
    import { ebookStealthState, toggleEbookStealthMode } from "src/ts/gui/ebookStealthMode.svelte";
    import {
        buildReadingMsgKey,
        ensureRoomReadingBaseline,
        readingModeState,
        reLockMessageForReading,
        setBreathSplitEnabled,
        setSparkReadingMode,
        type SparkReadingModeId,
    } from "src/ts/spark/sparkReadingMode.svelte";

    let mode = $derived(readingModeState.settings.mode)
    let breathSplit = $derived(readingModeState.settings.breathSplit)

    function selectMode(next: SparkReadingModeId) {
        if (next !== 'normal') {
            const curChar = DBState.db?.characters?.[$selectedCharID]
            const curChat = curChar?.chats?.[curChar?.chatPage ?? 0]
            const roomKey = curChat?.id
                ? `chat:${curChat.id}`
                : curChar?.chaId
                    ? `char:${curChar.chaId}:${curChar?.chatPage ?? 0}`
                    : undefined
            if (roomKey) {
                ensureRoomReadingBaseline(roomKey, curChat?.message)
            }
        }
        setSparkReadingMode(next)
    }

    function replayLatestBotReply() {
        const curChar = DBState.db?.characters?.[$selectedCharID]
        const curChat = curChar?.chats?.[curChar?.chatPage ?? 0]
        const msgs = curChat?.message ?? []
        const roomKey = curChat?.id
            ? `chat:${curChat.id}`
            : curChar?.chaId
                ? `char:${curChar.chaId}:${curChar?.chatPage ?? 0}`
                : undefined
        if (!roomKey || msgs.length === 0) return

        for (let i = msgs.length - 1; i >= 0; i--) {
            if (msgs[i]?.role === 'char') {
                const msgKey = buildReadingMsgKey(msgs[i], i)
                reLockMessageForReading(roomKey, i, msgKey, msgs)
                return
            }
        }
    }
</script>

<div class="rmq-bar" aria-label="읽기 모드 빠른 전환">
    <div class="rmq-seg" role="group" aria-label="읽기 방식">
        <button
            type="button"
            class="rmq-btn"
            class:rmq-active={mode === 'normal'}
            onclick={() => selectMode('normal')}
            title="기본 스크롤 채팅"
        >기본</button>
        <button
            type="button"
            class="rmq-btn"
            class:rmq-active={mode === 'blur'}
            onclick={() => selectMode('blur')}
            title="포커스 블러: 문단을 탭할 때마다 하나씩 깨워 읽기"
        >블러</button>
        <button
            type="button"
            class="rmq-btn"
            class:rmq-active={mode === 'vn'}
            onclick={() => selectMode('vn')}
            title="미연시 게임 화면으로 한 호흡씩 넘겨 읽기"
        >미연시</button>
    </div>

    <div class="rmq-right">
        {#if mode !== 'normal'}
            <button
                type="button"
                class="rmq-replay"
                onclick={replayLatestBotReply}
                title="마지막 응답을 다시 안 읽은 상태로 되돌려 읽기"
                aria-label="마지막 응답 다시 읽기"
            >
                <RotateCcwIcon size={11} />
            </button>
        {/if}
        <button
            type="button"
            class="rmq-breath"
            class:rmq-breath-on={breathSplit}
            onclick={() => setBreathSplitEnabled(!breathSplit)}
            title="긴 서술 문단을 1~2문장 호흡 단위로 자동 줄나눔"
        >
            호흡
        </button>
        <button
            type="button"
            class="rmq-breath"
            class:rmq-stealth-on={ebookStealthState.enabled}
            onclick={() => toggleEbookStealthMode()}
            title="외출 모드: 리디·밀리풍 전자책 페이지로 위장하고 그림을 [첨부] 줄로 접기"
        >
            외출
        </button>
    </div>
</div>

<style>
    .rmq-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 5px 8px;
        border-top: 1px solid rgba(255, 255, 255, 0.07);
        background: rgba(255, 255, 255, 0.015);
    }
    .rmq-seg {
        display: inline-flex;
        align-items: center;
        border-radius: 6px;
        padding: 1.5px;
        background: rgba(0, 0, 0, 0.28);
        border: 1px solid rgba(255, 255, 255, 0.1);
    }
    .rmq-btn {
        padding: 2.5px 8px;
        border-radius: 4.5px;
        font-size: 11px;
        font-weight: 600;
        color: var(--risu-theme-textcolor2);
        white-space: nowrap;
        transition: background 0.14s ease, color 0.14s ease;
    }
    .rmq-active {
        background: rgba(125, 211, 252, 0.2);
        color: #e0f2fe;
    }
    .rmq-right {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        flex-shrink: 0;
    }
    .rmq-replay {
        width: 22px;
        height: 22px;
        border-radius: 5px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: var(--risu-theme-textcolor2);
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(255, 255, 255, 0.1);
    }
    .rmq-replay:hover {
        color: #e0f2fe;
    }
    .rmq-breath {
        padding: 2.5px 8px;
        border-radius: 6px;
        font-size: 11px;
        font-weight: 600;
        color: var(--risu-theme-textcolor2);
        background: rgba(255, 255, 255, 0.03);
        border: 1px solid rgba(255, 255, 255, 0.1);
        white-space: nowrap;
        transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
    }
    .rmq-breath-on {
        color: #6ee7b7;
        background: rgba(52, 211, 153, 0.14);
        border-color: rgba(52, 211, 153, 0.4);
    }
    .rmq-stealth-on {
        color: #f5f2eb;
        background: #3a362e;
        border-color: #3a362e;
    }
</style>
