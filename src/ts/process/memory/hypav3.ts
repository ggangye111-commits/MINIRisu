import { type HypaModel, type memoryVector, HypaProcesser, similarity } from "./hypamemory";
import { isContextModel, getContextProvider } from "./contextualEmbedding";
import {
    createContextualChunkCacheKey,
    mapContextualChunkEmbeddings,
} from "./contextualEmbeddingCache";
import { TaskRateLimiter } from "./taskRateLimiter";
import {
    type EmbeddingText,
    type EmbeddingResult,
    HypaProcessorV2,
} from "./hypamemoryv2";
import { type DisplayMode as ModalDisplayMode } from "src/lib/Others/HypaV3Modal/types";
import { parseChatML } from "src/ts/parser/chatML";
import {
    type Chat,
    type character,
    type groupChat,
    getDatabase,
} from "src/ts/storage/database.svelte";
import { type OpenAIChat } from "../index.svelte";
import { requestChatData } from "../request/request";
import { chatCompletion, unloadEngine } from "../webllm";
import { hypaV3ProgressStore } from "src/ts/stores.svelte";
import { type ChatTokenizer } from "src/ts/tokenizer";
import {
    DEFAULT_DENSE_RESUMMARY_PROMPT,
    DEFAULT_DENSE_SUMMARY_PROMPT,
    cleanChatContentForMemory,
    computeSummariesSignature,
    pruneCompletelyOrphanedSummaries,
    resolveSummarizedBoundaryIndex,
} from "./hypaContextXRay";

export interface HypaV3Preset {
    name: string;
    settings: HypaV3Settings;
}

export interface HypaV3Settings {
    summarizationModel: string;
    summarizationPrompt: string;
    reSummarizationPrompt: string;
    memoryTokensRatio: number;
    extraSummarizationRatio: number;
    maxChatsPerSummary: number;
    recentMemoryRatio: number;
    similarMemoryRatio: number;
    enableSimilarityCorrection: boolean;
    preserveOrphanedMemory: boolean;
    processRegexScript: boolean;
    doNotSummarizeUserMessage: boolean;
    summaryChunkSeparator: string;
    // Experimental
    useExperimentalImpl: boolean;
    summarizationRequestsPerMinute: number;
    summarizationMaxConcurrent: number;
    embeddingRequestsPerMinute: number;
    embeddingMaxConcurrent: number;
    alwaysToggleOn: boolean;
    queryChatCount: number;
    // MINIRisu Remastered Cache-Friendly & Elastic Long-Term Memory
    cacheFriendlyMode: boolean;
    elasticBudgetMode: boolean;
    disableRandomMemory: boolean;
    maxMemoryTokensCap: number;
    tailRecallMaxTokens: number;
    minBatchBufferChats: number;
    cleanNoiseBeforeSummary: boolean;
}

export interface FrozenPrefixState {
    summaryIndices: number[];
    summaryCountSnapshot: number;
    signature: string;
}

interface HypaV3Data {
    summaries: Summary[];
    categories?: { id: string; name: string }[];
    lastSelectedSummaries?: number[]; // legacy
    frozenPrefix?: FrozenPrefixState;
    metrics?: {
        lastImportantSummaries: number[];
        lastRecentSummaries: number[];
        lastSimilarSummaries: number[];
        lastRandomSummaries: number[];
    };
    modalSettings?: {
        displayMode: ModalDisplayMode;
        displayRangeFrom: number;
        displayRangeTo: number;
        displayRecentCount: number;
        displayImportant: boolean;
        displaySelected: boolean;
    };
}

export interface SerializableHypaV3Data extends Omit<HypaV3Data, "summaries"> {
    summaries: SerializableSummary[];
}

interface Summary {
    text: string;
    chatMemos: Set<string>;
    isImportant: boolean;
    categoryId?: string;
    tags?: string[];
}

export interface SerializableSummary extends Omit<Summary, "chatMemos"> {
    chatMemos: string[];
}

interface SummaryChunk {
    text: string;
    summary: Summary;
}

export interface HypaV3Result {
    currentTokens: number;
    chats: OpenAIChat[];
    tailMemory?: OpenAIChat;
    error?: string;
    memory?: SerializableHypaV3Data;
}

const logPrefix = "[HypaV3]";
const memoryPromptTag = "Past Events Summary";
const tailRecallPromptTag = "Recalled Past Context";
const summarySeparator = "\n\n";
/** Headroom reserved so preset `memory` innerFormat wrappers (<Fermented>, etc.) never trigger raw chat eviction in stage-3 token rechecking. */
const WRAPPER_SAFETY_HEADROOM_TOKENS = 280;

function splitBySeparator(text: string, separator: string): string[] {
    try {
        const regexMatch = separator.match(/^\/(.+)\/([gimuy]*)$/);
        if (regexMatch) {
            const [, pattern, flags] = regexMatch;
            return text.split(new RegExp(pattern, flags));
        }
        return text.split(new RegExp(separator));
    } catch {
        return text.split("\n\n");
    }
}

export async function hypaMemoryV3(
    chats: OpenAIChat[],
    currentTokens: number,
    maxContextTokens: number,
    room: Chat,
    char: character | groupChat,
    tokenizer: ChatTokenizer
): Promise<HypaV3Result> {
    const settings = getCurrentHypaV3Preset().settings;

    try {
        return await hypaMemoryV3Core(
            chats,
            currentTokens,
            maxContextTokens,
            room,
            char,
            tokenizer,
            Boolean(settings.useExperimentalImpl)
        );
    } catch (error) {
        if (error instanceof Error) {
            error.message = error.message.startsWith(logPrefix)
                ? error.message
                : `${logPrefix} ${error.message}`;
            throw error;
        }

        let errorMessage: string;
        try {
            errorMessage = JSON.stringify(error);
        } catch {
            errorMessage = String(error);
        }

        throw new Error(`${logPrefix} ${errorMessage}`);
    } finally {
        if (settings.summarizationModel !== "subModel") {
            try {
                await unloadEngine();
            } catch {}
        }
    }
}

function shouldSummarizeChatItem(chat: OpenAIChat, settings: HypaV3Settings): boolean {
    if (
        chat.name === "example_user" ||
        chat.name === "example_assistant" ||
        chat.memo === "NewChatExample"
    ) {
        return false;
    }
    if (chat.memo === "NewChat") {
        return false;
    }
    if (chat.content.trim().length === 0) {
        return false;
    }
    if (settings.doNotSummarizeUserMessage && chat.role === "user") {
        return false;
    }
    return true;
}

async function hypaMemoryV3Core(
    chats: OpenAIChat[],
    currentTokens: number,
    maxContextTokens: number,
    room: Chat,
    _char: character | groupChat,
    tokenizer: ChatTokenizer,
    experimentalMode: boolean
): Promise<HypaV3Result> {
    const db = getDatabase();
    const settings = getCurrentHypaV3Preset().settings;

    // Validate settings (only required in legacy single-block mode; cache-friendly mode separates prefix recent & tail similar budgets)
    if (!settings.cacheFriendlyMode && settings.recentMemoryRatio + settings.similarMemoryRatio > 1) {
        return {
            currentTokens,
            chats,
            error: `${logPrefix} 최근 메모리 비율과 유사 메모리 비율의 합이 1을 초과합니다.`,
        };
    }

    // Initial token correction (index.svelte.ts starts currentTokens with db.maxResponse)
    currentTokens -= db.maxResponse;

    const data: HypaV3Data = room.hypaV3Data
        ? toHypaV3Data(room.hypaV3Data)
        : {
              summaries: [],
          };

    // Prune ONLY completely orphaned summaries (0 surviving chatMemos) so deleting/editing 1 message never wipes a multi-turn summary
    if (!settings.preserveOrphanedMemory && data.summaries.length > 0) {
        const pruned = pruneCompletelyOrphanedSummaries(chats, data.summaries);
        if (pruned.removedCount > 0) {
            data.summaries = pruned.kept;
            data.frozenPrefix = undefined;
            console.log(logPrefix, `Cleaned ${pruned.removedCount} completely orphaned summaries.`);
        }
    }

    // Resilient boundary detection across surviving chatMemos
    let startIdx = 0;
    if (data.summaries.length > 0) {
        const lastChatIndex = resolveSummarizedBoundaryIndex(chats, data.summaries);
        if (lastChatIndex !== -1) {
            startIdx = lastChatIndex + 1;
            const summarizedChats = chats.slice(0, startIdx);
            for (const chat of summarizedChats) {
                currentTokens -= await tokenizer.tokenizeChat(chat);
            }
        }
    }

    const emptyPrefixWrapperTokens = await tokenizer.tokenizeChat({
        role: "system",
        content: wrapWithXml(memoryPromptTag, ""),
    });
    const emptyTailWrapperTokens = settings.cacheFriendlyMode
        ? await tokenizer.tokenizeChat({
              role: "system",
              content: wrapWithXml(tailRecallPromptTag, ""),
          })
        : 0;

    const safetyHeadroom = settings.elasticBudgetMode ? WRAPPER_SAFETY_HEADROOM_TOKENS : 0;
    const effectiveMaxContext = Math.max(512, maxContextTokens - safetyHeadroom);

    const rawRatioTokens = Math.floor(maxContextTokens * settings.memoryTokensRatio);
    const desiredPrefixTokens =
        settings.maxMemoryTokensCap > 0
            ? Math.min(rawRatioTokens, settings.maxMemoryTokensCap)
            : rawRatioTokens;
    const desiredTailTokens = settings.cacheFriendlyMode
        ? Math.max(0, settings.tailRecallMaxTokens || 0)
        : 0;
    const desiredTotalMemoryReserve = settings.cacheFriendlyMode
        ? desiredPrefixTokens + desiredTailTokens
        : desiredPrefixTokens;

    let didSummarizeThisTurn = false;

    if (settings.elasticBudgetMode) {
        // Elastic Budget Mode:
        // Never add phantom reserved tokens that block sending when base tokens fit inside maxContext.
        // Instead, summarize older chats when (base + desired memory reserve > effectiveMaxContext) AND there are summarizeable messages left.
        const shouldTrySummarize =
            currentTokens + (data.summaries.length > 0 ? desiredTotalMemoryReserve : emptyPrefixWrapperTokens) >
                effectiveMaxContext || currentTokens > effectiveMaxContext;

        if (shouldTrySummarize) {
            const effectiveExtraRatio = settings.cacheFriendlyMode
                ? Math.max(settings.extraSummarizationRatio, 0.06)
                : settings.extraSummarizationRatio;
            const targetBaseTokens = Math.max(
                0,
                Math.floor(effectiveMaxContext * (1 - effectiveExtraRatio)) - desiredTotalMemoryReserve
            );
            const minBatchSpan = settings.cacheFriendlyMode
                ? Math.max(settings.maxChatsPerSummary, settings.minBatchBufferChats || settings.maxChatsPerSummary)
                : settings.maxChatsPerSummary;

            let summarizedSpanChats = 0;
            const pendingBatches: OpenAIChat[][] = [];

            while (
                currentTokens > targetBaseTokens ||
                (pendingBatches.length > 0 && summarizedSpanChats < minBatchSpan)
            ) {
                if (chats.length - startIdx <= settings.queryChatCount) {
                    // Minimum recent messages reached: only fail if base tokens ALONE (with 0 summary content) exceed maxContextTokens!
                    if (currentTokens + emptyPrefixWrapperTokens > maxContextTokens) {
                        const overBy = currentTokens + emptyPrefixWrapperTokens - maxContextTokens;
                        return {
                            currentTokens,
                            chats,
                            error: `${logPrefix} 장기기억 요약본을 0토큰으로 비워도 기본 프롬프트·활성 로어북 + 최근 ${settings.queryChatCount}개 메시지(${(currentTokens + emptyPrefixWrapperTokens).toLocaleString()} 토큰)만으로 최대 컨텍스트(${maxContextTokens.toLocaleString()} 토큰)를 ${overBy.toLocaleString()} 토큰 초과했습니다. 하이파 창의 '컨텍스트 X-Ray'에서 무거운 상시 로어북을 줄이거나 최대 컨텍스트를 넓혀 주세요.`,
                            memory: toSerializableHypaV3Data(data),
                        };
                    }
                    break;
                }

                const batch: OpenAIChat[] = [];
                let batchTokens = 0;
                let cursor = startIdx;
                const maxCursor = chats.length - settings.queryChatCount;

                while (batch.length < settings.maxChatsPerSummary && cursor < maxCursor) {
                    const chat = chats[cursor];
                    const chatTok = await tokenizer.tokenizeChat(chat);
                    batchTokens += chatTok;
                    if (shouldSummarizeChatItem(chat, settings)) {
                        batch.push(chat);
                    }
                    cursor++;
                }

                if (cursor === startIdx) {
                    break;
                }

                if (experimentalMode) {
                    if (batch.length > 0) {
                        pendingBatches.push(batch);
                    }
                } else {
                    if (batch.length > 0) {
                        try {
                            const summaryText = await summarize(batch);
                            data.summaries.push({
                                text: summaryText,
                                chatMemos: new Set(batch.map((c) => c.memo)),
                                isImportant: false,
                                categoryId: undefined,
                                tags: [],
                            });
                            didSummarizeThisTurn = true;
                        } catch (error) {
                            return {
                                currentTokens,
                                chats,
                                error: `${logPrefix} 요약 생성 실패: ${error}`,
                                memory: toSerializableHypaV3Data(data),
                            };
                        }
                    }
                }

                summarizedSpanChats += cursor - startIdx;
                currentTokens -= batchTokens;
                startIdx = cursor;
            }

            if (experimentalMode && pendingBatches.length > 0) {
                const batchError = await executeExperimentalSummaryBatches(pendingBatches, settings, data);
                if (batchError) {
                    return {
                        currentTokens,
                        chats,
                        error: batchError,
                        memory: toSerializableHypaV3Data(data),
                    };
                }
                didSummarizeThisTurn = true;
            }
        } else if (currentTokens + emptyPrefixWrapperTokens > maxContextTokens) {
            return {
                currentTokens,
                chats,
                error: `${logPrefix} 기본 프롬프트·활성 로어북 + 현재 대화(${(currentTokens + emptyPrefixWrapperTokens).toLocaleString()} 토큰)가 최대 컨텍스트(${maxContextTokens.toLocaleString()} 토큰)를 초과했습니다.`,
                memory: toSerializableHypaV3Data(data),
            };
        }
    } else {
        // Strict Legacy Budget Mode (only when user explicitly disables elasticBudgetMode)
        const shouldReserve = data.summaries.length > 0 || currentTokens + emptyPrefixWrapperTokens > maxContextTokens;
        const reserved = shouldReserve ? desiredPrefixTokens : emptyPrefixWrapperTokens;
        let workingTokens = currentTokens + reserved;
        const summarizationMode = workingTokens > maxContextTokens;
        const targetTokens = maxContextTokens * (1 - settings.extraSummarizationRatio);
        const pendingBatches: OpenAIChat[][] = [];

        while (summarizationMode) {
            if (workingTokens <= targetTokens) break;
            if (chats.length - startIdx <= settings.queryChatCount) {
                if (workingTokens <= maxContextTokens) {
                    break;
                }
                return {
                    currentTokens: workingTokens,
                    chats,
                    error: `${logPrefix} Cannot summarize further: input token count (${workingTokens}) exceeds max context size (${maxContextTokens}), but minimum ${settings.queryChatCount} messages required.`,
                    memory: toSerializableHypaV3Data(data),
                };
            }

            const batch: OpenAIChat[] = [];
            let batchTokens = 0;
            let cursor = startIdx;
            const maxCursor = chats.length - settings.queryChatCount;

            while (batch.length < settings.maxChatsPerSummary && cursor < maxCursor) {
                const chat = chats[cursor];
                batchTokens += await tokenizer.tokenizeChat(chat);
                if (shouldSummarizeChatItem(chat, settings)) {
                    batch.push(chat);
                }
                cursor++;
            }

            if (workingTokens <= maxContextTokens && workingTokens - batchTokens < targetTokens) {
                break;
            }

            if (experimentalMode) {
                if (batch.length > 0) pendingBatches.push(batch);
            } else if (batch.length > 0) {
                try {
                    const summaryText = await summarize(batch);
                    data.summaries.push({
                        text: summaryText,
                        chatMemos: new Set(batch.map((c) => c.memo)),
                        isImportant: false,
                        categoryId: undefined,
                        tags: [],
                    });
                    didSummarizeThisTurn = true;
                } catch (error) {
                    return {
                        currentTokens: workingTokens,
                        chats,
                        error: `${logPrefix} Summarization failed: ${error}`,
                        memory: toSerializableHypaV3Data(data),
                    };
                }
            }

            workingTokens -= batchTokens;
            currentTokens -= batchTokens;
            startIdx = cursor;
        }

        if (experimentalMode && pendingBatches.length > 0) {
            const batchError = await executeExperimentalSummaryBatches(pendingBatches, settings, data);
            if (batchError) {
                return {
                    currentTokens,
                    chats,
                    error: batchError,
                    memory: toSerializableHypaV3Data(data),
                };
            }
            didSummarizeThisTurn = true;
        }
    }

    // Early return if no summaries exist yet
    if (data.summaries.length === 0) {
        if (experimentalMode) {
            return {
                currentTokens,
                chats: chats.slice(startIdx),
                memory: toSerializableHypaV3Data(data),
            };
        }
        const emptyMemory = wrapWithXml(memoryPromptTag, "");
        currentTokens += emptyPrefixWrapperTokens;
        return {
            currentTokens,
            chats: [
                {
                    role: "system",
                    content: emptyMemory,
                    memo: "supaMemory",
                },
                ...chats.slice(startIdx),
            ],
            memory: toSerializableHypaV3Data(data),
        };
    }

    // =========================================================================
    // Mode A: Cache-Friendly 2-Tier Memory (Frozen Prefix + Tail Similar Recall)
    // =========================================================================
    if (settings.cacheFriendlyMode) {
        const actualAvailableSpace = Math.max(0, effectiveMaxContext - currentTokens);
        const prefixTokenCap = Math.max(
            0,
            Math.min(desiredPrefixTokens, actualAvailableSpace) - emptyPrefixWrapperTokens
        );

        const currentSig = computeSummariesSignature(data.summaries);
        let prefixSummaries: Summary[] = [];
        const selectedImportantSummaries: Summary[] = [];
        const selectedRecentSummaries: Summary[] = [];

        // Check if we can reuse the exact frozen prefix from the previous turn (100% byte-identical KV cache!)
        let reusedFrozenPrefix = false;
        if (
            !didSummarizeThisTurn &&
            data.frozenPrefix &&
            data.frozenPrefix.summaryCountSnapshot === data.summaries.length &&
            data.frozenPrefix.signature === currentSig &&
            Array.isArray(data.frozenPrefix.summaryIndices) &&
            data.frozenPrefix.summaryIndices.length > 0
        ) {
            const candidateIndices = data.frozenPrefix.summaryIndices.filter(
                (idx) => Number.isInteger(idx) && idx >= 0 && idx < data.summaries.length
            );
            let candidateTokens = 0;
            for (const idx of candidateIndices) {
                candidateTokens += await tokenizer.tokenizeChat({
                    role: "system",
                    content: data.summaries[idx].text + summarySeparator,
                });
            }
            if (candidateTokens <= prefixTokenCap) {
                prefixSummaries = candidateIndices.map((idx) => data.summaries[idx]);
                for (const s of prefixSummaries) {
                    if (s.isImportant) selectedImportantSummaries.push(s);
                    else selectedRecentSummaries.push(s);
                }
                reusedFrozenPrefix = true;
            }
        }

        if (!reusedFrozenPrefix) {
            let remainingPrefixBudget = prefixTokenCap;

            // 1. Important summaries first (chronological)
            for (const summary of data.summaries) {
                if (!summary.isImportant) continue;
                const tok = await tokenizer.tokenizeChat({
                    role: "system",
                    content: summary.text + summarySeparator,
                });
                if (tok > remainingPrefixBudget) break;
                selectedImportantSummaries.push(summary);
                remainingPrefixBudget -= tok;
            }

            // 2. Fill remaining prefix budget with stable newest summaries (no random / no per-turn similar thrashing in prefix!)
            const importantSet = new Set(selectedImportantSummaries);
            for (let i = data.summaries.length - 1; i >= 0; i--) {
                const summary = data.summaries[i];
                if (importantSet.has(summary)) continue;
                const tok = await tokenizer.tokenizeChat({
                    role: "system",
                    content: summary.text + summarySeparator,
                });
                if (tok > remainingPrefixBudget) {
                    break;
                }
                selectedRecentSummaries.push(summary);
                remainingPrefixBudget -= tok;
            }

            prefixSummaries = [...selectedImportantSummaries, ...selectedRecentSummaries].sort(
                (a, b) => data.summaries.indexOf(a) - data.summaries.indexOf(b)
            );

            data.frozenPrefix = {
                summaryIndices: prefixSummaries.map((s) => data.summaries.indexOf(s)),
                summaryCountSnapshot: data.summaries.length,
                signature: currentSig,
            };
        }

        // Fit-guarantee loop against exact XML tokenization so we NEVER throw an unexpected overflow
        let prefixXml = wrapWithXml(
            memoryPromptTag,
            prefixSummaries.map((s) => s.text).join(summarySeparator)
        );
        let realPrefixTokens = await tokenizer.tokenizeChat({
            role: "system",
            content: prefixXml,
        });

        while (prefixSummaries.length > 0 && currentTokens + realPrefixTokens > maxContextTokens) {
            // Drop oldest non-important summary first, or oldest summary if all are important
            const dropIdx = prefixSummaries.findIndex((s) => !s.isImportant);
            const actualDrop = dropIdx >= 0 ? dropIdx : 0;
            const removed = prefixSummaries.splice(actualDrop, 1)[0];
            const impPos = selectedImportantSummaries.indexOf(removed);
            if (impPos >= 0) selectedImportantSummaries.splice(impPos, 1);
            const recPos = selectedRecentSummaries.indexOf(removed);
            if (recPos >= 0) selectedRecentSummaries.splice(recPos, 1);

            prefixXml = wrapWithXml(
                memoryPromptTag,
                prefixSummaries.map((s) => s.text).join(summarySeparator)
            );
            realPrefixTokens = await tokenizer.tokenizeChat({
                role: "system",
                content: prefixXml,
            });
            data.frozenPrefix = {
                summaryIndices: prefixSummaries.map((s) => data.summaries.indexOf(s)),
                summaryCountSnapshot: data.summaries.length,
                signature: currentSig,
            };
        }

        currentTokens += realPrefixTokens;

        // 3. Tail Similar Recall (placed at conversation tail so prefix KV cache stays 100% intact!)
        const selectedSimilarSummaries: Summary[] = [];
        let tailMemoryChat: OpenAIChat | undefined = undefined;

        const prefixSet = new Set(prefixSummaries);
        const unusedForTail = data.summaries.filter((s) => !prefixSet.has(s));
        const spaceAfterPrefix = Math.max(0, effectiveMaxContext - currentTokens);
        const tailAvailableTokens = Math.max(
            0,
            Math.min(desiredTailTokens, spaceAfterPrefix) - emptyTailWrapperTokens
        );

        if (
            unusedForTail.length > 0 &&
            desiredTailTokens > 0 &&
            settings.similarMemoryRatio > 0 &&
            tailAvailableTokens > 32
        ) {
            const simResult = await rankSimilarSummaries(
                unusedForTail,
                chats,
                settings,
                db.hypaModel,
                db.supaMemoryKey,
                experimentalMode
            );
            if (simResult.error) {
                // In cache-friendly mode, if embedding API hiccups, degrade gracefully to prefix memory instead of blocking user's chat!
                console.warn(logPrefix, "Tail similarity recall skipped due to error:", simResult.error);
            } else {
                let consumedTail = 0;
                for (const summary of simResult.ranked) {
                    const tok = await tokenizer.tokenizeChat({
                        role: "system",
                        content: summary.text + summarySeparator,
                    });
                    if (consumedTail + tok > tailAvailableTokens) {
                        continue;
                    }
                    selectedSimilarSummaries.push(summary);
                    consumedTail += tok;
                }

                if (selectedSimilarSummaries.length > 0) {
                    selectedSimilarSummaries.sort(
                        (a, b) => data.summaries.indexOf(a) - data.summaries.indexOf(b)
                    );
                    const tailXml = wrapWithXml(
                        tailRecallPromptTag,
                        selectedSimilarSummaries.map((s) => s.text).join(summarySeparator)
                    );
                    const realTailTokens = await tokenizer.tokenizeChat({
                        role: "system",
                        content: tailXml,
                    });
                    if (currentTokens + realTailTokens <= maxContextTokens) {
                        currentTokens += realTailTokens;
                        tailMemoryChat = {
                            role: "system",
                            content: tailXml,
                            memo: "hypaRecall",
                        };
                    } else {
                        selectedSimilarSummaries.length = 0;
                    }
                }
            }
        }

        data.metrics = {
            lastImportantSummaries: selectedImportantSummaries.map((s) => data.summaries.indexOf(s)),
            lastRecentSummaries: selectedRecentSummaries.map((s) => data.summaries.indexOf(s)),
            lastSimilarSummaries: selectedSimilarSummaries.map((s) => data.summaries.indexOf(s)),
            lastRandomSummaries: [],
        };

        const newChats: OpenAIChat[] = [
            {
                role: "system",
                content: prefixXml,
                memo: "supaMemory",
            },
            ...chats.slice(startIdx),
        ];

        return {
            currentTokens,
            chats: newChats,
            tailMemory: tailMemoryChat,
            memory: toSerializableHypaV3Data(data),
        };
    }

    // =========================================================================
    // Mode B: Legacy Single-Block Selection (when user turns off cacheFriendlyMode)
    // =========================================================================
    const actualSpace = Math.max(0, effectiveMaxContext - currentTokens);
    let availableMemoryTokens = Math.max(
        0,
        Math.min(desiredPrefixTokens, actualSpace) - emptyPrefixWrapperTokens
    );

    const selectedSummaries: Summary[] = [];
    const selectedImportantSummaries: Summary[] = [];
    const selectedRecentSummaries: Summary[] = [];
    const selectedSimilarSummaries: Summary[] = [];
    const selectedRandomSummaries: Summary[] = [];

    for (const summary of data.summaries) {
        if (summary.isImportant) {
            const tok = await tokenizer.tokenizeChat({
                role: "system",
                content: summary.text + summarySeparator,
            });
            if (tok > availableMemoryTokens) break;
            selectedImportantSummaries.push(summary);
            availableMemoryTokens -= tok;
        }
    }
    selectedSummaries.push(...selectedImportantSummaries);

    const randomMemoryRatio = settings.disableRandomMemory
        ? 0
        : Math.max(0, 1 - settings.recentMemoryRatio - settings.similarMemoryRatio);

    const reservedRecentMemoryTokens = Math.floor(availableMemoryTokens * settings.recentMemoryRatio);
    let consumedRecentMemoryTokens = 0;

    if (settings.recentMemoryRatio > 0) {
        const unused = data.summaries.filter((e) => !selectedSummaries.includes(e));
        for (let i = unused.length - 1; i >= 0; i--) {
            const summary = unused[i];
            const tok = await tokenizer.tokenizeChat({
                role: "system",
                content: summary.text + summarySeparator,
            });
            if (tok + consumedRecentMemoryTokens > reservedRecentMemoryTokens) break;
            selectedRecentSummaries.push(summary);
            consumedRecentMemoryTokens += tok;
        }
        selectedSummaries.push(...selectedRecentSummaries);
    }

    let reservedSimilarMemoryTokens = Math.floor(availableMemoryTokens * settings.similarMemoryRatio);
    let consumedSimilarMemoryTokens = 0;

    if (settings.similarMemoryRatio > 0) {
        if (randomMemoryRatio <= 0) {
            reservedSimilarMemoryTokens += reservedRecentMemoryTokens - consumedRecentMemoryTokens;
        }
        const unused = data.summaries.filter((e) => !selectedSummaries.includes(e));
        if (unused.length > 0 && reservedSimilarMemoryTokens > 32) {
            const simResult = await rankSimilarSummaries(
                unused,
                chats,
                settings,
                db.hypaModel,
                db.supaMemoryKey,
                experimentalMode
            );
            if (simResult.error) {
                return {
                    currentTokens,
                    chats,
                    error: `${logPrefix} Similarity search failed: ${simResult.error}`,
                    memory: toSerializableHypaV3Data(data),
                };
            }
            for (const summary of simResult.ranked) {
                const tok = await tokenizer.tokenizeChat({
                    role: "system",
                    content: summary.text + summarySeparator,
                });
                if (tok + consumedSimilarMemoryTokens > reservedSimilarMemoryTokens) break;
                selectedSimilarSummaries.push(summary);
                consumedSimilarMemoryTokens += tok;
            }
            selectedSummaries.push(...selectedSimilarSummaries);
        }
    }

    if (randomMemoryRatio > 0 && !settings.disableRandomMemory) {
        let reservedRandom =
            Math.floor(availableMemoryTokens * randomMemoryRatio) +
            (reservedRecentMemoryTokens - consumedRecentMemoryTokens) +
            (reservedSimilarMemoryTokens - consumedSimilarMemoryTokens);
        let consumedRandom = 0;
        const unused = data.summaries
            .filter((e) => !selectedSummaries.includes(e))
            .sort(() => Math.random() - 0.5);
        for (const summary of unused) {
            const tok = await tokenizer.tokenizeChat({
                role: "system",
                content: summary.text + summarySeparator,
            });
            if (tok + consumedRandom > reservedRandom) continue;
            selectedRandomSummaries.push(summary);
            consumedRandom += tok;
        }
        selectedSummaries.push(...selectedRandomSummaries);
    }

    selectedSummaries.sort((a, b) => data.summaries.indexOf(a) - data.summaries.indexOf(b));
    let memoryXml = wrapWithXml(
        memoryPromptTag,
        selectedSummaries.map((e) => e.text).join(summarySeparator)
    );
    let realMemoryTokens = await tokenizer.tokenizeChat({
        role: "system",
        content: memoryXml,
    });

    while (selectedSummaries.length > 0 && currentTokens + realMemoryTokens > maxContextTokens) {
        const dropIdx = selectedSummaries.findIndex((s) => !s.isImportant);
        selectedSummaries.splice(dropIdx >= 0 ? dropIdx : 0, 1);
        memoryXml = wrapWithXml(
            memoryPromptTag,
            selectedSummaries.map((e) => e.text).join(summarySeparator)
        );
        realMemoryTokens = await tokenizer.tokenizeChat({
            role: "system",
            content: memoryXml,
        });
    }

    currentTokens += realMemoryTokens;

    data.metrics = {
        lastImportantSummaries: selectedImportantSummaries
            .filter((s) => selectedSummaries.includes(s))
            .map((s) => data.summaries.indexOf(s)),
        lastRecentSummaries: selectedRecentSummaries
            .filter((s) => selectedSummaries.includes(s))
            .map((s) => data.summaries.indexOf(s)),
        lastSimilarSummaries: selectedSimilarSummaries
            .filter((s) => selectedSummaries.includes(s))
            .map((s) => data.summaries.indexOf(s)),
        lastRandomSummaries: selectedRandomSummaries
            .filter((s) => selectedSummaries.includes(s))
            .map((s) => data.summaries.indexOf(s)),
    };

    return {
        currentTokens,
        chats: [
            {
                role: "system",
                content: memoryXml,
                memo: "supaMemory",
            },
            ...chats.slice(startIdx),
        ],
        memory: toSerializableHypaV3Data(data),
    };
}

async function executeExperimentalSummaryBatches(
    toSummarizeArray: OpenAIChat[][],
    settings: HypaV3Settings,
    data: HypaV3Data
): Promise<string | null> {
    const rateLimiter = new TaskRateLimiter({
        tasksPerMinute:
            settings.summarizationModel === "subModel"
                ? settings.summarizationRequestsPerMinute
                : 1000,
        maxConcurrentTasks:
            settings.summarizationModel === "subModel"
                ? settings.summarizationMaxConcurrent
                : 1,
    });

    rateLimiter.taskQueueChangeCallback = () => {
        hypaV3ProgressStore.set({
            open: true,
            miniMsg: `${rateLimiter.queuedTaskCount}`,
            msg: `${logPrefix} 요약 진행 중...`,
            subMsg: `${rateLimiter.queuedTaskCount}개 대기`,
        });
    };

    try {
        const summarizationTasks = toSummarizeArray.map((item) => () => summarize(item));
        const batchResult = await rateLimiter.executeBatch<string>(summarizationTasks);

        for (let i = 0; i < batchResult.results.length; i++) {
            const result = batchResult.results[i];
            if (!result.success || !result.data) {
                const errorMessage = !result.success ? result.error : "Empty summary returned";
                return `${logPrefix} 요약 생성 실패: ${errorMessage}`;
            }
            data.summaries.push({
                text: result.data,
                chatMemos: new Set(toSummarizeArray[i].map((chat) => chat.memo)),
                isImportant: false,
                categoryId: undefined,
                tags: [],
            });
        }
        return null;
    } finally {
        hypaV3ProgressStore.set({
            open: false,
            miniMsg: "",
            msg: "",
            subMsg: "",
        });
    }
}

async function rankSimilarSummaries(
    unusedSummaries: Summary[],
    chats: OpenAIChat[],
    settings: HypaV3Settings,
    hypaModel: "auto" | HypaModel,
    supaMemoryKey: string,
    experimentalMode: boolean
): Promise<{ ranked: Summary[]; error?: unknown }> {
    const recentChats = chats
        .slice(-settings.queryChatCount)
        .filter((chat) => chat.content.trim().length > 0);

    if (recentChats.length === 0 || unusedSummaries.length === 0) {
        return { ranked: [] };
    }

    if (experimentalMode) {
        const ebdTexts: EmbeddingText<Summary>[] = unusedSummaries.flatMap(
            (summary, summaryIndex) => {
                const splitted = splitBySeparator(summary.text, settings.summaryChunkSeparator).filter(
                    (e) => e.trim().length > 0
                );
                return splitted.map((chunk, chunkIndex) => ({
                    id: `${summaryIndex}-${chunkIndex}`,
                    content: chunk.trim(),
                    metadata: summary,
                }));
            }
        );

        if (ebdTexts.length === 0) {
            return { ranked: [] };
        }

        const processor = new HypaProcessorV2<Summary>({
            rateLimiter: new TaskRateLimiter({
                tasksPerMinute: settings.embeddingRequestsPerMinute,
                maxConcurrentTasks: settings.embeddingMaxConcurrent,
            }),
        });

        processor.progressCallback = (queuedCount) => {
            hypaV3ProgressStore.set({
                open: true,
                miniMsg: `${queuedCount}`,
                msg: `${logPrefix} 연관 기억 검색 중...`,
                subMsg: `${queuedCount}개 대기`,
            });
        };

        try {
            await processor.addTexts(ebdTexts);
            const queries = recentChats
                .map((chat, index) => {
                    const cleaned = cleanChatContentForMemory(
                        chat.content,
                        settings.cleanNoiseBeforeSummary
                    );
                    const subQueries = cleaned.split("\n\n").filter((e) => e.trim().length > 0);
                    if (subQueries.length === 0) return [];
                    const weight =
                        (index + 1) /
                        ((recentChats.length * (recentChats.length + 1)) / 2) /
                        subQueries.length;
                    return subQueries.map((content) => ({ content, weight }));
                })
                .flat();

            if (queries.length === 0) return { ranked: [] };

            const batchScoredResults = await processor.similaritySearchScoredBatch(
                queries.map((q) => q.content)
            );
            const rankedChunks = simpleCC<EmbeddingResult<Summary>>(
                batchScoredResults,
                (listIndex) => queries[listIndex].weight
            );
            const rankedSummaries = childToParentRRF<EmbeddingResult<Summary>, Summary>(
                rankedChunks,
                (chunk) => chunk.metadata
            );
            return { ranked: rankedSummaries };
        } catch (error) {
            return { ranked: [], error };
        } finally {
            hypaV3ProgressStore.set({
                open: false,
                miniMsg: "",
                msg: "",
                subMsg: "",
            });
        }
    }

    // Standard similarity engine (with Contextual Embedding support)
    const summaryChunks: SummaryChunk[] = [];
    for (const summary of unusedSummaries) {
        const splitted = splitBySeparator(summary.text, settings.summaryChunkSeparator).filter(
            (e) => e.trim().length > 0
        );
        for (const chunk of splitted) {
            summaryChunks.push({
                text: chunk.trim(),
                summary,
            });
        }
    }

    if (summaryChunks.length === 0) {
        return { ranked: [] };
    }

    const processor = new HypaProcesserEx(hypaModel);
    processor.oaikey = supaMemoryKey;

    try {
        await processor.addSummaryChunks(summaryChunks);
        const queries = recentChats
            .map((chat) => cleanChatContentForMemory(chat.content, settings.cleanNoiseBeforeSummary))
            .filter((q) => q.length > 0);

        if (queries.length === 0) {
            return { ranked: [] };
        }

        if (settings.enableSimilarityCorrection && recentChats.length > 1) {
            const summarizeResult = await summarize(recentChats);
            queries.push(summarizeResult);
        }

        const scoredLists: [SummaryChunk, number][][] = [];
        for (const query of queries) {
            const scoredChunks = await processor.similaritySearchScoredEx(query);
            scoredLists.push(scoredChunks);
        }

        const rankedChunks = simpleCC<SummaryChunk>(
            scoredLists,
            (listIndex, totalLists) => (listIndex + 1) / ((totalLists * (totalLists + 1)) / 2)
        );
        const rankedSummaries = childToParentRRF<SummaryChunk, Summary>(
            rankedChunks,
            (chunk) => chunk.summary
        );
        return { ranked: rankedSummaries };
    } catch (error) {
        return { ranked: [], error };
    }
}

function toHypaV3Data(serialData: SerializableHypaV3Data): HypaV3Data {
    const { lastSelectedSummaries, ...restData } = serialData;

    return {
        ...restData,
        summaries: (serialData.summaries ?? []).map((summary) => ({
            ...summary,
            chatMemos: new Set(
                (summary.chatMemos ?? []).map((memo) => (memo === null ? undefined : memo))
            ),
        })),
    };
}

function toSerializableHypaV3Data(data: HypaV3Data): SerializableHypaV3Data {
    return {
        ...data,
        summaries: data.summaries.map((summary) => ({
            ...summary,
            chatMemos: [...summary.chatMemos],
        })),
    };
}

function wrapWithXml(tag: string, content: string): string {
    return `<${tag}>\n${content}\n</${tag}>`;
}

export async function summarize(
    oaiMessages: OpenAIChat[],
    isResummarize: boolean = false
): Promise<string> {
    const db = getDatabase();
    const settings = getCurrentHypaV3Preset().settings;

    const strMessages = oaiMessages
        .map((chat) => {
            const cleaned = cleanChatContentForMemory(
                chat.content,
                isResummarize ? false : Boolean(settings.cleanNoiseBeforeSummary)
            );
            return cleaned ? `${chat.role}: ${cleaned}` : "";
        })
        .filter((line) => line.length > 0)
        .join("\n\n");

    const summarizationPrompt = isResummarize
        ? settings.reSummarizationPrompt.trim() === ""
            ? DEFAULT_DENSE_RESUMMARY_PROMPT
            : settings.reSummarizationPrompt
        : settings.summarizationPrompt.trim() === ""
          ? DEFAULT_DENSE_SUMMARY_PROMPT
          : settings.summarizationPrompt;

    const formated: OpenAIChat[] = parseChatML(
        summarizationPrompt.replaceAll("{{slot}}", strMessages)
    ) ?? [
        {
            role: "user",
            content: strMessages,
        },
        {
            role: "system",
            content: summarizationPrompt,
        },
    ];

    if (settings.summarizationModel === "subModel") {
        console.log(logPrefix, `Using ax model ${db.subModel} for summarization.`);

        const response = await requestChatData(
            {
                formated,
                bias: {},
                useStreaming: false,
                noMultiGen: true,
            },
            "memory"
        );

        if (response.type === "streaming" || response.type === "multiline") {
            throw new Error("Unexpected response type");
        }

        if (response.type === "fail") {
            throw new Error(response.result);
        }

        if (!response.result || response.result.trim().length === 0) {
            throw new Error("Empty summary returned");
        }

        const result = response.result
            .replace(/<Thoughts>[\s\S]*?<\/Thoughts>/gi, "")
            .replace(/<think>[\s\S]*?<\/think>/gi, "")
            .trim();

        if (result.length === 0) {
            throw new Error("Empty summary after removing thoughts content");
        }

        return result;
    }

    // Local WebLLM model — ensure system message comes first
    const firstSystemIndex = formated.findIndex((m) => m.role === "system");
    if (firstSystemIndex > 0) {
        const [system] = formated.splice(firstSystemIndex, 1);
        formated.unshift(system);
    }

    const content = await chatCompletion(formated, settings.summarizationModel, {
        max_tokens: 8192,
        temperature: 0,
        extra_body: {
            enable_thinking: false,
        },
    });

    if (!content || content.trim().length === 0) {
        throw new Error("Empty summary returned");
    }

    const result = content.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();

    if (result.length === 0) {
        throw new Error("Empty summary after removing think content");
    }

    return result;
}

export function getCurrentHypaV3Preset(): HypaV3Preset {
    const db = getDatabase();
    const preset = db.hypaV3Presets?.[db.hypaV3PresetId];

    if (!preset) {
        throw new Error("Preset not found. Please select a valid preset.");
    }

    return preset;
}

export function applyRecommendedHypaV3Settings(target: HypaV3Settings): HypaV3Settings {
    target.cacheFriendlyMode = true;
    target.elasticBudgetMode = true;
    target.disableRandomMemory = true;
    target.cleanNoiseBeforeSummary = true;
    target.maxMemoryTokensCap = 4000;
    target.tailRecallMaxTokens = 700;
    target.minBatchBufferChats = 8;
    target.memoryTokensRatio = 0.12;
    target.extraSummarizationRatio = 0.06;
    target.maxChatsPerSummary = 6;
    target.queryChatCount = 3;
    target.recentMemoryRatio = 0.7;
    target.similarMemoryRatio = 0.3;
    target.enableSimilarityCorrection = false;
    return target;
}

export function createHypaV3Preset(
    name = "New Preset",
    existingSettings: Partial<HypaV3Settings> | Record<string, unknown> = {}
): HypaV3Preset {
    const settings: HypaV3Settings = {
        summarizationModel: "subModel",
        summarizationPrompt: "",
        reSummarizationPrompt: "",
        memoryTokensRatio: 0.15,
        extraSummarizationRatio: 0.06,
        maxChatsPerSummary: 6,
        recentMemoryRatio: 0.65,
        similarMemoryRatio: 0.35,
        enableSimilarityCorrection: false,
        preserveOrphanedMemory: false,
        processRegexScript: false,
        doNotSummarizeUserMessage: false,
        summaryChunkSeparator: "\\n\\n",
        // Experimental
        useExperimentalImpl: false,
        summarizationRequestsPerMinute: 20,
        summarizationMaxConcurrent: 1,
        embeddingRequestsPerMinute: 100,
        embeddingMaxConcurrent: 1,
        alwaysToggleOn: false,
        queryChatCount: 3,
        // MINIRisu Remastered Defaults (active immediately on existing presets too)
        cacheFriendlyMode: true,
        elasticBudgetMode: true,
        disableRandomMemory: true,
        maxMemoryTokensCap: 4000,
        tailRecallMaxTokens: 700,
        minBatchBufferChats: 8,
        cleanNoiseBeforeSummary: true,
    };

    if (
        existingSettings &&
        typeof existingSettings === "object" &&
        !Array.isArray(existingSettings)
    ) {
        for (const [key, value] of Object.entries(existingSettings)) {
            if (key in settings && typeof value === typeof (settings as any)[key]) {
                (settings as any)[key] = value;
            }
        }
    }

    return {
        name,
        settings,
    };
}

function simpleCC<T>(
    scoredLists: [T, number][][],
    weightFunc?: (listIndex: number, totalLists: number) => number
): T[] {
    const scores = new Map<T, number>();

    for (let listIndex = 0; listIndex < scoredLists.length; listIndex++) {
        const list = scoredLists[listIndex];
        const weight = weightFunc
            ? weightFunc(listIndex, scoredLists.length)
            : 1 / scoredLists.length;

        for (const [item, score] of list) {
            scores.set(item, (scores.get(item) || 0) + score * weight);
        }
    }

    return Array.from(scores.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([item]) => item);
}

function childToParentRRF<C, P>(
    rankedChildren: C[],
    parentFunc: (child: C) => P,
    k: number = 60
): P[] {
    const scores = new Map<P, number>();

    for (let childIndex = 0; childIndex < rankedChildren.length; childIndex++) {
        const child = rankedChildren[childIndex];
        const parent = parentFunc(child);
        const rank = childIndex + 1;
        const rrfTerm = 1 / (k + rank);

        scores.set(parent, (scores.get(parent) || 0) + rrfTerm);
    }

    return Array.from(scores.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([parent]) => parent);
}

interface SummaryChunkVector {
    chunk: SummaryChunk;
    vector: memoryVector;
}

class HypaProcesserEx extends HypaProcesser {
    summaryChunkVectors: SummaryChunkVector[] = [];

    async addSummaryChunks(chunks: SummaryChunk[]): Promise<void> {
        if (isContextModel(this.model)) {
            await this.addSummaryChunksContextual(chunks);
            return;
        }

        const texts = chunks.map((chunk) => chunk.text);
        await this.addText(texts);

        const newSummaryChunkVectors: SummaryChunkVector[] = [];
        for (const chunk of chunks) {
            const vector = this.vectors.find((v) => v.content === chunk.text);
            if (!vector) {
                throw new Error(
                    `Failed to create vector for summary chunk:\n${chunk.text}`
                );
            }
            newSummaryChunkVectors.push({ chunk, vector });
        }

        this.summaryChunkVectors.push(...newSummaryChunkVectors);
    }

    private async addSummaryChunksContextual(chunks: SummaryChunk[]): Promise<void> {
        const provider = getContextProvider(this.model);

        const cacheKeyFor = (text: string, groupTexts: string[], chunkIndex: number) => {
            return createContextualChunkCacheKey(
                text,
                provider.getCacheKeySuffix(groupTexts),
                chunkIndex
            );
        };

        const summaryGroups = new Map<Summary, SummaryChunk[]>();
        for (const chunk of chunks) {
            const group = summaryGroups.get(chunk.summary) || [];
            group.push(chunk);
            summaryGroups.set(chunk.summary, group);
        }

        const groupsToEmbed: SummaryChunk[][] = [];
        const cachedVectors = new Map<SummaryChunk, memoryVector>();

        for (const [, group] of summaryGroups) {
            const groupTexts = group.map((c) => c.text);
            let allCached = true;
            const groupCache = new Map<SummaryChunk, memoryVector>();

            for (let chunkIndex = 0; chunkIndex < group.length; chunkIndex++) {
                const chunk = group[chunkIndex];
                const cached: memoryVector = await this.forage.getItem(
                    cacheKeyFor(chunk.text, groupTexts, chunkIndex)
                );
                if (cached) {
                    groupCache.set(chunk, cached);
                } else {
                    allCached = false;
                }
            }

            if (allCached) {
                for (const [chunk, vector] of groupCache) {
                    cachedVectors.set(chunk, vector);
                }
            } else {
                groupsToEmbed.push(group);
            }
        }

        if (groupsToEmbed.length > 0) {
            const groups = groupsToEmbed.map((group) => group.map((chunk) => chunk.text));
            const results = await provider.embedDocumentGroups(groups);

            for (let i = 0; i < groupsToEmbed.length; i++) {
                const group = groupsToEmbed[i];
                const groupTexts = group.map((c) => c.text);
                const embeddings = results[i] ?? [];
                const groupVectors = mapContextualChunkEmbeddings(group, embeddings);

                for (let chunkIndex = 0; chunkIndex < group.length; chunkIndex++) {
                    const chunk = group[chunkIndex];
                    const vector = groupVectors.get(chunk);
                    if (!vector) {
                        throw new Error(
                            `Failed to map contextual vector for summary chunk:\n${chunk.text}`
                        );
                    }

                    await this.forage.setItem(
                        cacheKeyFor(chunk.text, groupTexts, chunkIndex),
                        vector
                    );
                    cachedVectors.set(chunk, vector);
                }
            }
        }

        for (const chunk of chunks) {
            const vector = cachedVectors.get(chunk);
            if (!vector) {
                throw new Error(
                    `Failed to create vector for summary chunk:\n${chunk.text}`
                );
            }

            this.vectors.push(vector);
            this.summaryChunkVectors.push({ chunk, vector });
        }
    }

    async similaritySearchScoredEx(query: string): Promise<[SummaryChunk, number][]> {
        const queryVector = (await this.getEmbeds(query))[0];

        return this.summaryChunkVectors
            .map((scv) => ({
                chunk: scv.chunk,
                similarity: similarity(queryVector, scv.vector.embedding),
            }))
            .sort((a, b) => b.similarity - a.similarity)
            .map((result) => [result.chunk, result.similarity]);
    }
}
