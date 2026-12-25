import { writable } from "svelte/store";
import { inlayTokenRegex } from "src/ts/util/inlayTokens";
import type { OpenAIChat } from "../index.svelte";

export interface LoreTokenEntry {
    name: string;
    tokens: number;
    pos: string;
}

export interface HypaContextXRaySnapshot {
    updatedAt: number;
    maxContextTokens: number;
    presetAndSystemTokens: number;
    characterTokens: number;
    lorebookTokens: number;
    activeChatTokens: number;
    summarizedOutChatTokens: number;
    prefixMemoryTokens: number;
    tailRecallTokens: number;
    totalInputTokens: number;
    remainingTokens: number;
    cacheFrozen: boolean;
    frozenSummaryCount: number;
    tailRecallCount: number;
    keptMessageCount: number;
    totalMessageCount: number;
    topLores: LoreTokenEntry[];
}

export const hypaContextXRayStore = writable<HypaContextXRaySnapshot | null>(null);

export function updateHypaContextXRay(snapshot: HypaContextXRaySnapshot): void {
    hypaContextXRayStore.set(snapshot);
}

export const DEFAULT_DENSE_SUMMARY_PROMPT = `[Roleplay Episodic Memory Archivist]
Summarize the provided conversation segment in Korean using compact, high-density bullet points.
Rules:
1. Preserve concrete facts: in-story date/time, location changes, key actions and outcomes, promises/debts, secrets revealed, items exchanged, injuries, and relationship or title shifts.
2. Never omit milestone moments (first meeting, confession, betrayal, major turning points).
3. Strip purple prose, repetitive atmosphere descriptions, status-bar boilerplate, and OOC/UI tags.
4. Keep character names exact. Distinguish completed past events from unresolved ongoing plans.
5. Output ONLY the factual bullet points without introductory or closing remarks.`;

export const DEFAULT_DENSE_RESUMMARY_PROMPT = `[Roleplay Memory Compactor]
Merge the provided episodic summaries in Korean into a single chronological, non-redundant record.
Rules:
1. Keep all milestone events (first meeting, turning points), dates/locations, promises, secrets, and relationship changes intact.
2. Merge duplicate state descriptions and remove superseded minor details.
3. Keep bullet points terse, factual, and strictly chronological. Output ONLY the merged summary.`;

/**
 * Strips bulky UI/plugin projection markup (e.g. hidden illustration history sources,
 * inline style/script blocks, decorative HTML wrappers) while preserving actual
 * narrative text, dialogue, illustration quote captions, and bracketed scene headers.
 */
export function cleanChatContentForMemory(raw: string, aggressiveHtmlClean = true): string {
    if (!raw) return "";
    let text = raw.replace(inlayTokenRegex, "[Image]");

    if (!aggressiveHtmlClean) {
        return text.trim();
    }

    // 1. Remove hidden history asset galleries & inline styles/scripts completely
    text = text
        .replace(/<span\b[^>]*class=["'][^"']*am-illustration-history-sources[^"']*["'][^>]*>[\s\S]*?<\/span>/gi, "")
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
        .replace(/<!--[\s\S]*?-->/g, "");

    // 2. Preserve meaningful caption quotes inside illustration projections before stripping tags
    text = text
        .replace(
            /<span\b[^>]*class=["'][^"']*am-illustration-quote["'][^>]*>\s*<span\b[^>]*class=["'][^"']*am-illustration-quote__speaker["'][^>]*>([\s\S]*?)<\/span>\s*<span\b[^>]*class=["'][^"']*am-illustration-quote__text["'][^>]*>([\s\S]*?)<\/span>\s*<\/span>/gi,
            (_m, speakerRaw: string, lineRaw: string) => {
                const speaker = speakerRaw.trim();
                const line = lineRaw.trim();
                if (speaker && line) return `\n[삽화 대사 - ${speaker}: "${line}"]\n`;
                if (line) return `\n[삽화 대사: "${line}"]\n`;
                return "";
            }
        )
        .replace(
            /<span\b[^>]*class=["'][^"']*am-illustration-quote__text["'][^>]*>([\s\S]*?)<\/span>/gi,
            (_m, lineRaw: string) => {
                const line = lineRaw.trim();
                return line ? `\n[삽화 대사: "${line}"]\n` : "";
            }
        );

    // 3. Strip pure media / decorative HTML tags while preserving XML-like semantic tags or plain text
    text = text
        .replace(/<img\b[^>]*>/gi, "")
        .replace(/<\/?(?:div|span|figure|figcaption|picture|source|section|article|header|footer|aside|p|br|hr)\b[^>]*>/gi, "\n");

    // 4. Remove leftover raw asset macro tokens
    text = text
        .replace(/\{\{(?:raw|img|image|asset|emotion|inlay|inlayed|inlayeddata)::[^}]+\}\}/gi, "")
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n");

    return text.trim();
}

/**
 * Resilient summary boundary resolver:
 * Even if the user edited, regenerated, or deleted the very last message of the newest summary,
 * scans backwards across all summaries and their `chatMemos` to find the furthest surviving
 * chat message index that has already been summarized.
 */
export function resolveSummarizedBoundaryIndex(
    chats: ReadonlyArray<Pick<OpenAIChat, "memo">>,
    summaries: ReadonlyArray<{ chatMemos: Set<string | undefined> | ReadonlyArray<string | undefined> }>
): number {
    if (!summaries || summaries.length === 0 || chats.length === 0) {
        return -1;
    }

    const memoToIndex = new Map<string, number>();
    for (let i = 0; i < chats.length; i++) {
        const memo = chats[i]?.memo;
        if (memo && memo !== "NewChat" && memo !== "NewChatExample" && memo !== "supaMemory" && memo !== "hypaMemory") {
            memoToIndex.set(memo, i);
        }
    }

    if (memoToIndex.size === 0) {
        return -1;
    }

    let maxIndex = -1;
    for (let sIdx = summaries.length - 1; sIdx >= 0; sIdx--) {
        const memos = summaries[sIdx].chatMemos;
        for (const memo of memos) {
            if (!memo) continue;
            const foundIdx = memoToIndex.get(memo);
            if (foundIdx !== undefined && foundIdx > maxIndex) {
                maxIndex = foundIdx;
            }
        }
        // Once we find surviving anchors in the latest reachable summary, we have our boundary
        if (maxIndex !== -1) {
            break;
        }
    }

    return maxIndex;
}

/**
 * Prunes only *completely* orphaned summaries (where 0 of their original `chatMemos` exist in `chats`),
 * rather than wiping out an entire 6-turn summary just because 1 message inside it was deleted or edited.
 */
export function pruneCompletelyOrphanedSummaries<
    T extends { chatMemos: Set<string | undefined> }
>(chats: ReadonlyArray<Pick<OpenAIChat, "memo">>, summaries: T[]): { kept: T[]; removedCount: number } {
    const activeMemos = new Set<string>();
    for (const chat of chats) {
        if (chat?.memo) {
            activeMemos.add(chat.memo);
        }
    }

    const kept: T[] = [];
    let removedCount = 0;

    for (const summary of summaries) {
        if (!summary.chatMemos || summary.chatMemos.size === 0) {
            // Manually created or converted summary without memo bindings — keep safe
            kept.push(summary);
            continue;
        }
        let hasAnySurvivingMemo = false;
        for (const memo of summary.chatMemos) {
            if (memo && activeMemos.has(memo)) {
                hasAnySurvivingMemo = true;
                break;
            }
        }
        if (hasAnySurvivingMemo) {
            kept.push(summary);
        } else {
            removedCount++;
        }
    }

    return { kept, removedCount };
}

/**
 * Computes a lightweight deterministic signature of summaries so we know when the
 * frozen prefix cache can stay 100% byte-identical vs when a user edited/pinned a summary.
 */
export function computeSummariesSignature(
    summaries: ReadonlyArray<{ text: string; isImportant: boolean }>
): string {
    let hash = 2166136261 >>> 0;
    for (let i = 0; i < summaries.length; i++) {
        const s = summaries[i];
        const flag = s.isImportant ? 1 : 0;
        const len = s.text.length;
        const head = s.text.charCodeAt(0) || 0;
        const tail = s.text.charCodeAt(Math.max(0, len - 1)) || 0;
        hash ^= (i + 1) * 31 + flag * 131 + len * 17 + head * 7 + tail;
        hash = Math.imul(hash, 16777619) >>> 0;
    }
    return `${summaries.length}:${hash.toString(16)}`;
}

/**
 * On-demand live scanner for HypaV3Modal & Settings:
 * Measures the active room's token breakdown (Preset/System, Character Sheet,
 * Active Lorebooks with Top 8 heaviest entries, Hypa summaries, and Recent Chats)
 * even when the last send failed before completion.
 */
export async function inspectCurrentRoomContextXRay(): Promise<HypaContextXRaySnapshot | null> {
    try {
        const [
            { get },
            { DBState, selectedCharID },
            { loadLoreBookV3Prompt },
            { tokenize },
            { risuChatParser },
            { processScriptFull },
        ] = await Promise.all([
            import("svelte/store"),
            import("src/ts/stores.svelte"),
            import("../lorebook.svelte"),
            import("src/ts/tokenizer"),
            import("src/ts/parser/parser.svelte"),
            import("../scripts"),
        ]);

        const db = DBState.db;
        const charIdx = get(selectedCharID);
        const char = db.characters?.[charIdx];
        if (!char) return null;
        const chat = char.chats?.[char.chatPage];
        if (!chat) return null;

        const maxContextTokens = db.maxContext || 0;
        const parseCbs = (raw: string) => {
            if (!raw) return "";
            try {
                return risuChatParser(raw, { chara: char as any });
            } catch {
                return raw;
            }
        };

        // 1. Character sheet tokens (after CBS)
        let characterTokens = 0;
        if (char.type !== "group") {
            characterTokens += await tokenize(parseCbs(char.desc || ""));
            characterTokens += await tokenize(parseCbs(char.personality || ""));
            characterTokens += await tokenize(parseCbs(char.scenario || ""));
        }

        // 2. Preset & Persona static prompt estimate (after CBS toggle evaluation!)
        let presetAndSystemTokens = 0;
        if (db.personaPrompt) {
            presetAndSystemTokens += await tokenize(parseCbs(db.personaPrompt));
        }
        if (Array.isArray(db.promptTemplate) && db.promptTemplate.length > 0) {
            for (const card of db.promptTemplate) {
                if (card.type === "plain" || card.type === "jailbreak" || card.type === "cot" || card.type === "chatML") {
                    if (card.type === "jailbreak" && !db.jailbreakToggle) continue;
                    if (card.type === "cot" && !db.chainOfThought) continue;
                    const txt = parseCbs((card as any).text || "");
                    if (txt) presetAndSystemTokens += await tokenize(txt);
                } else if ((card as any).innerFormat) {
                    const fmt = parseCbs(String((card as any).innerFormat).replace("{{slot}}", ""));
                    if (fmt) presetAndSystemTokens += await tokenize(fmt);
                }
            }
        } else {
            presetAndSystemTokens += await tokenize(parseCbs(db.mainPrompt || ""));
            presetAndSystemTokens += await tokenize(parseCbs(db.globalNote || ""));
            if (db.jailbreakToggle) presetAndSystemTokens += await tokenize(parseCbs(db.jailbreak || ""));
        }
        if (chat.note) {
            presetAndSystemTokens += await tokenize(parseCbs(chat.note));
        }

        // 3. Active Lorebooks + Top 8 heaviest entries
        let lorebookTokens = 0;
        const topLores: LoreTokenEntry[] = [];
        try {
            const loreResult = await loadLoreBookV3Prompt();
            const entries: LoreTokenEntry[] = [];
            for (const act of loreResult.actives) {
                const tok = await tokenize(act.prompt || "");
                lorebookTokens += tok;
                const rawTitle = String((act as any).source || "").trim();
                const firstLine = (act.prompt || "")
                    .split("\n")
                    .map((l) => l.trim())
                    .find((l) => l.length > 0) || "(내용 없음)";
                const baseLabel = rawTitle || firstLine;
                const label = baseLabel.length > 44 ? baseLabel.slice(0, 44) + "…" : baseLabel;
                entries.push({
                    name: label,
                    tokens: tok,
                    pos: act.pos || "lorebook",
                });
            }
            entries.sort((a, b) => b.tokens - a.tokens);
            topLores.push(...entries.slice(0, 8));
        } catch {
            // Ignore lorebook scan errors cleanly
        }

        // 4. Messages (active vs already summarized)
        const activeMessages = (chat.message || []).filter((m) => !m.disabled);
        const summaries = chat.hypaV3Data?.summaries ?? [];
        const pseudoChats = activeMessages.map((m) => ({ memo: m.chatId }));
        const boundaryIdx = resolveSummarizedBoundaryIndex(pseudoChats, summaries);

        let summarizedOutChatTokens = 0;
        let activeChatTokens = 0;
        if (char.type !== "group") {
            const fm = chat.fmIndex === -1 ? char.firstMessage : char.alternateGreetings?.[chat.fmIndex];
            if (fm) {
                const fmTok = await tokenize(fm);
                if (boundaryIdx >= 0) {
                    summarizedOutChatTokens += fmTok;
                } else {
                    activeChatTokens += fmTok;
                }
            }
        }
        for (let i = 0; i < activeMessages.length; i++) {
            const msg = activeMessages[i];
            let effectiveText = msg.data || "";
            if (i > boundaryIdx && effectiveText) {
                try {
                    const processed = await processScriptFull(
                        char as any,
                        parseCbs(effectiveText),
                        "editprocess",
                        i,
                        { chatRole: msg.role }
                    );
                    effectiveText = processed.data;
                } catch {
                    // Fallback to raw data on regex error
                }
            }
            const tok = await tokenize(effectiveText);
            if (i <= boundaryIdx) {
                summarizedOutChatTokens += tok;
            } else {
                activeChatTokens += tok;
            }
        }

        // 5. HypaV3 last selected memory tokens
        let prefixMemoryTokens = 0;
        let tailRecallTokens = 0;
        const metrics = chat.hypaV3Data?.metrics;
        const frozenSet = new Set<number>([
            ...(metrics?.lastImportantSummaries ?? []),
            ...(metrics?.lastRecentSummaries ?? []),
        ]);
        const tailSet = new Set<number>([
            ...(metrics?.lastSimilarSummaries ?? []),
            ...(metrics?.lastRandomSummaries ?? []),
        ]);
        for (const idx of frozenSet) {
            if (summaries[idx]) prefixMemoryTokens += await tokenize(summaries[idx].text);
        }
        for (const idx of tailSet) {
            if (!frozenSet.has(idx) && summaries[idx]) {
                tailRecallTokens += await tokenize(summaries[idx].text);
            }
        }

        const totalInputTokens =
            presetAndSystemTokens +
            characterTokens +
            lorebookTokens +
            activeChatTokens +
            prefixMemoryTokens +
            tailRecallTokens;

        const snapshot: HypaContextXRaySnapshot = {
            updatedAt: Date.now(),
            maxContextTokens,
            presetAndSystemTokens,
            characterTokens,
            lorebookTokens,
            activeChatTokens,
            summarizedOutChatTokens,
            prefixMemoryTokens,
            tailRecallTokens,
            totalInputTokens,
            remainingTokens: maxContextTokens - totalInputTokens,
            cacheFrozen: Boolean((chat.hypaV3Data as any)?.frozenPrefix?.summaryIndices?.length),
            frozenSummaryCount: frozenSet.size,
            tailRecallCount: tailSet.size,
            keptMessageCount: Math.max(0, activeMessages.length - (boundaryIdx + 1)),
            totalMessageCount: activeMessages.length,
            topLores,
        };
        hypaContextXRayStore.set(snapshot);
        return snapshot;
    } catch {
        return null;
    }
}

