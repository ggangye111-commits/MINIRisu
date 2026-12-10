<script lang="ts">
    import { ChevronDownIcon, ChevronRightIcon } from "@lucide/svelte";
    import {
        evaluateCbsConditionPreview,
        hasCbsConditional,
        type CbsPreviewNode,
    } from "src/ts/organizeGod/cbsConditionPreview";
    import type { character, groupChat } from "src/ts/storage/database.svelte";
    import { DBState, selectedCharID } from "src/ts/stores.svelte";

    let {
        content = '',
        chara = undefined,
        defaultOpen = true,
    }: {
        content?: string
        chara?: character | groupChat | null
        defaultOpen?: boolean
    } = $props()

    let open = $state(true)
    $effect(() => {
        open = defaultOpen
    })

    let hasCond = $derived(hasCbsConditional(content))

    let preview = $derived.by(() => {
        if (!hasCond) return null
        // Subscribe reactively to live toggles, chat page, firstmsgindex, and chat scriptstate
        const db = DBState.db
        const activeChar = chara ?? (db?.characters?.[$selectedCharID] ?? null)
        const activeChat = activeChar?.chats?.[activeChar?.chatPage ?? 0]
        // Touch reactive keys so toggling any prompt toggle or variable re-evaluates immediately
        if (db?.globalChatVariables) {
            void Object.values(db.globalChatVariables).length
            for (const k in db.globalChatVariables) {
                void db.globalChatVariables[k]
            }
        }
        void activeChat?.fmIndex
        if (activeChat?.scriptstate) {
            for (const k in activeChat.scriptstate) {
                void activeChat.scriptstate[k]
            }
        }
        return evaluateCbsConditionPreview(content, { chara: activeChar })
    })

    function formatExprShort(expr: string): string {
        const clean = expr.trim()
        if (clean === ':else') return 'else (나머지 경우)'
        return clean.length > 68 ? `${clean.slice(0, 66)}…` : clean
    }
</script>

{#if preview && preview.hasConditionals}
    <div class="cbs-prev-box">
        <button
            type="button"
            class="cbs-prev-bar"
            onclick={() => { open = !open }}
        >
            <span class="cbs-prev-left">
                {#if open}
                    <ChevronDownIcon size={13} />
                {:else}
                    <ChevronRightIcon size={13} />
                {/if}
                <span class="cbs-prev-title">조건 분기 상태</span>
            </span>
            <span class="cbs-prev-counts">
                <span class="cbs-pill cbs-pill-on">켜짐 {preview.activeBranchCount}</span>
                <span class="cbs-pill cbs-pill-off">꺼짐 {preview.inactiveBranchCount}</span>
            </span>
        </button>

        {#if open}
            <div class="cbs-prev-body">
                {#snippet renderNodes(nodes: CbsPreviewNode[])}
                    {#each nodes as node, idx (idx)}
                        {#if node.kind === 'text'}
                            {#if node.text.trim().length > 0}
                                <div class="cbs-text" class:cbs-text-off={!node.active}>{node.text.trim()}</div>
                            {/if}
                        {:else}
                            <div class="cbs-branch" class:cbs-branch-on={node.active} class:cbs-branch-off={!node.active}>
                                <div class="cbs-branch-head">
                                    <span class="cbs-state-tag" class:cbs-state-on={node.active} class:cbs-state-off={!node.active}>
                                        {node.active ? 'ON' : 'OFF'}
                                    </span>
                                    <code class="cbs-expr" title={node.headerExpr}>{formatExprShort(node.headerExpr)}</code>
                                </div>
                                {#if node.resolvedHints.length > 0}
                                    <div class="cbs-hints">
                                        {#each node.resolvedHints as h}
                                            <span class="cbs-hint-chip">{h.expr} = <b>{h.value}</b></span>
                                        {/each}
                                    </div>
                                {/if}
                                <div class="cbs-branch-content">
                                    {@render renderNodes(node.children)}
                                </div>
                            </div>
                        {/if}
                    {/each}
                {/snippet}

                {@render renderNodes(preview.nodes)}
            </div>
        {/if}
    </div>
{/if}

<style>
    .cbs-prev-box {
        margin-top: 6px;
        border-radius: 8px;
        border: 1px solid rgba(148, 163, 184, 0.2);
        background: #101319;
        overflow: hidden;
    }
    .cbs-prev-bar {
        width: 100%;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 6px 9px;
        background: rgba(255, 255, 255, 0.03);
        border: 0;
        color: #cbd5e1;
        font-size: 11.5px;
        cursor: pointer;
    }
    .cbs-prev-left {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-weight: 700;
    }
    .cbs-prev-title {
        letter-spacing: -0.01em;
    }
    .cbs-prev-counts {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        flex-shrink: 0;
    }
    .cbs-pill {
        font-size: 10px;
        font-weight: 700;
        padding: 1px 6px;
        border-radius: 999px;
        white-space: nowrap;
    }
    .cbs-pill-on {
        background: rgba(52, 211, 153, 0.16);
        border: 1px solid rgba(52, 211, 153, 0.42);
        color: #6ee7b7;
    }
    .cbs-pill-off {
        background: rgba(148, 163, 184, 0.12);
        border: 1px solid rgba(148, 163, 184, 0.26);
        color: #94a3b8;
    }
    .cbs-prev-body {
        padding: 8px;
        display: flex;
        flex-direction: column;
        gap: 7px;
        max-height: 260px;
        overflow-y: auto;
        border-top: 1px solid rgba(148, 163, 184, 0.14);
    }
    .cbs-branch {
        border-radius: 6px;
        padding: 6px 8px;
        display: flex;
        flex-direction: column;
        gap: 5px;
        min-width: 0;
    }
    .cbs-branch-on {
        background: rgba(52, 211, 153, 0.075);
        border: 1px solid rgba(52, 211, 153, 0.26);
        border-left: 3px solid #34d399;
    }
    .cbs-branch-off {
        background: rgba(15, 18, 25, 0.65);
        border: 1px solid rgba(148, 163, 184, 0.14);
        border-left: 3px dashed rgba(148, 163, 184, 0.35);
    }
    .cbs-branch-head {
        display: flex;
        align-items: flex-start;
        gap: 5px;
        min-width: 0;
    }
    .cbs-state-tag {
        font-size: 9.5px;
        font-weight: 800;
        padding: 1px 5px;
        border-radius: 4px;
        letter-spacing: 0.04em;
        flex-shrink: 0;
        margin-top: 1px;
    }
    .cbs-state-on {
        background: rgba(52, 211, 153, 0.22);
        color: #6ee7b7;
    }
    .cbs-state-off {
        background: rgba(148, 163, 184, 0.16);
        color: #94a3b8;
    }
    .cbs-expr {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 10.5px;
        line-height: 1.4;
        color: #cbd5e1;
        word-break: break-all;
        min-width: 0;
    }
    .cbs-branch-off .cbs-expr {
        color: #64748b;
    }
    .cbs-hints {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
    }
    .cbs-hint-chip {
        font-size: 10px;
        padding: 1px 6px;
        border-radius: 4px;
        background: rgba(125, 211, 252, 0.09);
        border: 1px solid rgba(125, 211, 252, 0.22);
        color: #93c5fd;
    }
    .cbs-hint-chip b {
        color: #e0f2fe;
        font-weight: 700;
    }
    .cbs-branch-off .cbs-hint-chip {
        background: rgba(148, 163, 184, 0.08);
        border-color: rgba(148, 163, 184, 0.18);
        color: #94a3b8;
    }
    .cbs-branch-off .cbs-hint-chip b {
        color: #cbd5e1;
    }
    .cbs-branch-content {
        display: flex;
        flex-direction: column;
        gap: 5px;
    }
    .cbs-text {
        font-size: 11.5px;
        line-height: 1.5;
        color: #e2e8f0;
        white-space: pre-wrap;
        word-break: keep-all;
        overflow-wrap: anywhere;
    }
    .cbs-text-off {
        color: #94a3b8;
        opacity: 0.44;
    }
</style>
