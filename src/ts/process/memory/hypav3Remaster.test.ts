import { describe, expect, it, vi, beforeEach } from "vitest";
import {
    cleanChatContentForMemory,
    computeSummariesSignature,
    pruneCompletelyOrphanedSummaries,
    resolveSummarizedBoundaryIndex,
} from "./hypaContextXRay";

const { mockDb } = vi.hoisted(() => ({
    mockDb: {
        maxResponse: 4000,
        hypaModel: "MiniLM",
        supaMemoryKey: "",
        subModel: "ax-mock",
        hypaV3PresetId: 0,
        hypaV3Presets: [] as any[],
    },
}));

vi.mock("src/ts/storage/database.svelte", () => ({
    getDatabase: () => mockDb,
}));

vi.mock("../request/request", () => ({
    requestChatData: vi.fn(async () => ({
        type: "success",
        result: "- [10/16 19:12] 요약된 핵심 사건 기록",
    })),
}));

vi.mock("../webllm", () => ({
    chatCompletion: vi.fn(async () => "- 로컬 요약"),
    unloadEngine: vi.fn(async () => {}),
}));

vi.mock("./hypamemory", () => ({
    HypaProcesser: class {
        vectors: any[] = [];
        oaikey = "";
        forage = { getItem: async () => null, setItem: async () => {} };
        constructor(_model?: any) {}
        async addText(_texts: string[]) {}
        async getEmbeds(_q: string) {
            return [[1, 0]];
        }
    },
    similarity: () => 0.5,
}));

vi.mock("./hypamemoryv2", () => ({
    HypaProcessorV2: class {
        progressCallback?: (n: number) => void;
        constructor(_opts?: any) {}
        async addTexts(_items: any[]) {}
        async similaritySearchScoredBatch(_queries: string[]) {
            return [];
        }
    },
}));

vi.mock("src/ts/stores.svelte", () => ({
    hypaV3ProgressStore: {
        set: vi.fn(),
    },
    selectedCharID: {
        subscribe: vi.fn(() => () => {}),
    },
    selIdState: { selId: 0 },
    DBState: { db: mockDb },
}));

import { createHypaV3Preset, hypaMemoryV3 } from "./hypav3";

function makeFakeTokenizer() {
    return {
        // Simple deterministic 1 token per 4 chars + 4 overhead
        tokenizeChat: async (chat: { content: string }) =>
            Math.ceil((chat.content || "").length / 4) + 4,
    } as any;
}

describe("HypaV3 Remaster — Elastic Budget, Cache Freezing & Noise Sanitizer", () => {
    beforeEach(() => {
        mockDb.maxResponse = 4000;
        mockDb.hypaV3PresetId = 0;
        mockDb.hypaV3Presets = [
            createHypaV3Preset("Default", {
                memoryTokensRatio: 0.11,
                queryChatCount: 3,
                maxChatsPerSummary: 4,
                tailRecallMaxTokens: 0, // skip live embedding network call in unit test
            }),
        ];
    });

    it("strips hidden illustration history sources while preserving quote captions and narrative", () => {
        const htmlNoisyChat = `
[Scene|1997년 10월 16일|19:12|하야카와 아파트]
방문 틈새로 서늘한 외풍이 밀려들었다.
<div class="am-illustration-projection" data-am-slot-id="slot:8"><span class="am-image"><img class="am-image__media" src="{{raw::asset.123}}"></span><span class="am-illustration-quote"><span class="am-illustration-quote__speaker">篠崎</span><span class="am-illustration-quote__text">ほら、息を吐いて力を抜いて…</span></span><span class="am-illustration-history-sources" style="display:none!important"><img src="{{raw::old.1}}"><img src="{{raw::old.2}}"></span></div>
<style>.custom-box { color: red; }</style>
아키의 어깨가 흠칫 굳었다.`;

        const cleaned = cleanChatContentForMemory(htmlNoisyChat, true);
        expect(cleaned).toContain("[Scene|1997년 10월 16일|19:12|하야카와 아파트]");
        expect(cleaned).toContain("방문 틈새로 서늘한 외풍이 밀려들었다.");
        expect(cleaned).toContain('[삽화 대사 - 篠崎: "ほら、息を吐いて力を抜いて…"]');
        expect(cleaned).toContain("아키의 어깨가 흠칫 굳었다.");
        expect(cleaned).not.toContain("am-illustration-history-sources");
        expect(cleaned).not.toContain("old.1");
        expect(cleaned).not.toContain(".custom-box");
    });

    it("recovers summary boundary even when the last summarized message was deleted or regenerated", () => {
        const chats = [
            { memo: "m1" },
            { memo: "m2" },
            { memo: "m3_regenerated_new_id" }, // m3 was regenerated!
            { memo: "m4" },
            { memo: "m5" },
        ];
        const summaries = [
            { chatMemos: new Set(["m1", "m2", "m3"]) },
        ];

        // Legacy code returned -1 because only "m3" (.at(-1)) was checked; remastered finds "m2" (index 1)
        expect(resolveSummarizedBoundaryIndex(chats, summaries)).toBe(1);

        // And partial orphan pruning must NOT delete the summary while m1 & m2 still survive
        const pruned = pruneCompletelyOrphanedSummaries(chats, summaries);
        expect(pruned.removedCount).toBe(0);
        expect(pruned.kept.length).toBe(1);
    });

    it("passes cleanly without 'Cannot summarize further' when base=66,917 and maxContext=70,000", async () => {
        const tokenizer = makeFakeTokenizer();
        const chats = [
            { role: "user" as const, content: "old turn 1 ".repeat(40), memo: "c1" },
            { role: "assistant" as const, content: "old turn 2 ".repeat(40), memo: "c2" },
            { role: "user" as const, content: "recent 1 ".repeat(30), memo: "c3" },
            { role: "assistant" as const, content: "recent 2 ".repeat(30), memo: "c4" },
            { role: "user" as const, content: "recent 3 ".repeat(30), memo: "c5" },
        ];

        const oldTurnTokens =
            (await tokenizer.tokenizeChat(chats[0])) + (await tokenizer.tokenizeChat(chats[1]));

        // Simulate exact scenario: after subtracting maxResponse (4000) and already-summarized c1..c2,
        // base prompt + lorebooks + 3 recent messages = 66,917 tokens inside a 70,000 maxContext!
        const startingCurrentTokens = 66917 + mockDb.maxResponse + oldTurnTokens;

        const room: any = {
            hypaV3Data: {
                summaries: [
                    {
                        text: "요약 1: 첫 만남과 약속 ".repeat(40), // ~240 tokens
                        chatMemos: ["c1", "c2"],
                        isImportant: true,
                    },
                    {
                        text: "요약 2: 최근 사건 경과 ".repeat(120), // ~720 tokens
                        chatMemos: ["c1", "c2"],
                        isImportant: false,
                    },
                    {
                        text: "요약 3: 너무 길어서 남은 칸을 넘기는 아주 긴 요약 ".repeat(350), // ~4,300 tokens (exceeds ~2,800 remaining)
                        chatMemos: ["c1", "c2"],
                        isImportant: false,
                    },
                ],
            },
        };

        const res = await hypaMemoryV3(
            chats,
            startingCurrentTokens,
            70000,
            room,
            {} as any,
            tokenizer
        );

        expect(res.error).toBeUndefined();
        expect(res.currentTokens).toBeLessThanOrEqual(70000);
        // Fits the summaries that fit into remaining space without throwing!
        expect(res.chats[0].memo).toBe("supaMemory");
        expect(res.chats[0].content).toContain("요약 1: 첫 만남과 약속");
    });

    it("freezes prefix memory byte-identically across consecutive non-summarizing turns for 100% KV cache hit", async () => {
        const tokenizer = makeFakeTokenizer();
        const baseChats = [
            { role: "user" as const, content: "옛 대화 1", memo: "c1" },
            { role: "assistant" as const, content: "옛 대화 2", memo: "c2" },
            { role: "user" as const, content: "최근 대화 1", memo: "c3" },
            { role: "assistant" as const, content: "최근 대화 2", memo: "c4" },
            { role: "user" as const, content: "최근 대화 3", memo: "c5" },
        ];

        const room: any = {
            hypaV3Data: {
                summaries: [
                    { text: "에피소드 1 요약 기록", chatMemos: ["c1"], isImportant: false },
                    { text: "에피소드 2 요약 기록", chatMemos: ["c2"], isImportant: false },
                ],
            },
        };

        const turn1 = await hypaMemoryV3(baseChats, 25000, 60000, room, {} as any, tokenizer);
        expect(turn1.error).toBeUndefined();
        room.hypaV3Data = turn1.memory;

        // Next turn: user & assistant exchange 2 more messages (still well under 60,000 maxContext)
        const turn2Chats = [
            ...baseChats,
            { role: "assistant" as const, content: "새 응답 4", memo: "c6" },
            { role: "user" as const, content: "새 질문 5", memo: "c7" },
        ];

        const turn2 = await hypaMemoryV3(turn2Chats, 26500, 60000, room, {} as any, tokenizer);
        expect(turn2.error).toBeUndefined();

        // Prefix <Past Events Summary> block MUST be 100% byte-for-byte identical!
        expect(turn2.chats[0].content).toBe(turn1.chats[0].content);
        expect(turn2.memory?.frozenPrefix?.signature).toBe(
            computeSummariesSignature(room.hypaV3Data.summaries)
        );
    });
});
