<script lang="ts">
    // MINIRisu Built-in Spark Theme Settings Panel
    // Supports global defaults + per-bot overrides, 38 lazy-loaded skins,
    // 3-way color separation (chatBg / narrationColor / dialogueColor),
    // legacy plugin/module detection + 1-click disable, and speaker color management.
    import { PaletteIcon, RotateCcwIcon, SearchIcon, SparklesIcon, Trash2Icon, XIcon } from "@lucide/svelte";
    import { DBState, selectedCharID } from "src/ts/stores.svelte";
    import { minirisuPanels } from "src/ts/gui/minirisuPanels.svelte";
    import { SPARK_SKINS } from "src/ts/spark/sparkSkins";
    import {
        clearBotSparkOverrides,
        detectLegacySparkPluginsAndModules,
        migrateLegacySparkSettingsOnce,
        resolveSparkConfigForBot,
        saveSparkSettings,
        setBotSparkOverride,
        setSpeakerColor,
        sparkSettings,
    } from "src/ts/spark/sparkSettings.svelte";
    import { loadPlugins } from "src/ts/plugins/plugins.svelte";
    import { moduleUpdate } from "src/ts/process/modules";

    let scope: 'bot' | 'global' = $state('bot')
    let skinQuery = $state('')
    let newSpeakerName = $state('')
    let newSpeakerColor = $state('#7dd3fc')
    let toast = $state('')

    function say(msg: string) {
        toast = msg
        setTimeout(() => { toast = '' }, 2000)
    }

    let currentChar = $derived(DBState.db.characters?.[$selectedCharID] ?? null)
    let currentChaId = $derived(currentChar?.chaId ?? '')
    let resolved = $derived(resolveSparkConfigForBot(currentChaId))
    let botOverride = $derived(currentChaId ? (sparkSettings.perBot[currentChaId] ?? {}) : {})

    let legacyDetected = $derived(detectLegacySparkPluginsAndModules())
    let hasLegacy = $derived(legacyDetected.pluginNames.length > 0 || legacyDetected.moduleIds.length > 0)

    let filteredSkins = $derived.by(() => {
        const q = skinQuery.trim().toLowerCase()
        if (!q) return SPARK_SKINS
        return SPARK_SKINS.filter((s) =>
            s.label.toLowerCase().includes(q) ||
            s.id.toLowerCase().includes(q) ||
            s.description.toLowerCase().includes(q)
        )
    })

    function handleToggleMaster() {
        sparkSettings.enabled = !sparkSettings.enabled
        if (sparkSettings.enabled && !sparkSettings.migratedLegacy) {
            const res = migrateLegacySparkSettingsOnce()
            if (res.migratedBots > 0 || res.migratedSpeakers > 0) {
                say(`기존 스파크 설정 이사 완료 (봇 ${res.migratedBots}개 · 화자색 ${res.migratedSpeakers}개)`)
            }
        }
        saveSparkSettings()
    }

    async function handleDisableLegacy() {
        for (const p of DBState.db.plugins ?? []) {
            if (p && /스파크|spark/i.test(`${p.name ?? ''} ${p.displayName ?? ''}`)) {
                p.enabled = false
            }
        }
        const dropIds = new Set(legacyDetected.moduleIds)
        if (dropIds.size > 0) {
            DBState.db.enabledModules = (DBState.db.enabledModules ?? []).filter((id) => !dropIds.has(id))
            moduleUpdate()
        }
        await loadPlugins()
        say('구 스파크 플러그인·모듈을 껐어요')
    }

    function selectSkin(skinId: string) {
        if (scope === 'bot' && currentChaId) {
            setBotSparkOverride(currentChaId, 'skinId', skinId)
        } else {
            sparkSettings.defaultSkinId = skinId
            saveSparkSettings()
        }
    }

    function toggleOption(
        key: 'chatBg' | 'narrationColor' | 'dialogueColor' | 'themeBotSettings' | 'dailyCutin' | 'touchEffects' | 'splitInlineDialogue'
    ) {
        if (scope === 'bot' && currentChaId) {
            setBotSparkOverride(currentChaId, key, !resolved[key])
        } else {
            const map = {
                chatBg: 'defaultChatBg',
                narrationColor: 'defaultNarrationColor',
                dialogueColor: 'defaultDialogueColor',
                themeBotSettings: 'defaultThemeBotSettings',
                dailyCutin: 'defaultDailyCutin',
                touchEffects: 'defaultTouchEffects',
                splitInlineDialogue: 'defaultSplitInlineDialogue',
            } as const
            const dk = map[key]
            sparkSettings[dk] = !sparkSettings[dk]
            saveSparkSettings()
        }
    }

    function currentSkinValue(): string {
        return scope === 'bot' && currentChaId ? resolved.skinId : sparkSettings.defaultSkinId
    }

    function currentBoolValue(
        key: 'chatBg' | 'narrationColor' | 'dialogueColor' | 'themeBotSettings' | 'dailyCutin' | 'touchEffects' | 'splitInlineDialogue'
    ): boolean {
        if (scope === 'bot' && currentChaId) return resolved[key]
        const map = {
            chatBg: sparkSettings.defaultChatBg,
            narrationColor: sparkSettings.defaultNarrationColor,
            dialogueColor: sparkSettings.defaultDialogueColor,
            themeBotSettings: sparkSettings.defaultThemeBotSettings,
            dailyCutin: sparkSettings.defaultDailyCutin,
            touchEffects: sparkSettings.defaultTouchEffects,
            splitInlineDialogue: sparkSettings.defaultSplitInlineDialogue,
        }
        return map[key]
    }
</script>

<div class="fixed inset-0 z-[9990] flex flex-col bg-bgcolor text-textcolor">
    <div class="flex items-center gap-2 px-3 py-2 border-b border-darkborderc shrink-0">
        <PaletteIcon size={18} class="text-pink-300" />
        <span class="grow font-semibold">스파크 테마 (내장)</span>
        <button type="button" class="p-2 rounded-md hover:bg-selected" aria-label="닫기" onclick={() => { minirisuPanels.sparkTheme = false }}>
            <XIcon size={20} />
        </button>
    </div>

    <div class="grow min-h-0 overflow-y-auto px-3 py-3 flex flex-col gap-3">
        <!-- Master Toggle -->
        <div class="p-3 rounded-xl bg-darkbg border border-darkborderc flex items-center justify-between gap-3">
            <div>
                <div class="font-semibold text-sm">내장 스파크 테마 켜기</div>
                <div class="text-xs text-textcolor2">38개 스킨 · 원문 위치 터치 수정 · 컷인 · 터치 효과를 앱 본체에서 바로 돌려요</div>
            </div>
            <input type="checkbox" class="w-5 h-5" checked={sparkSettings.enabled} onchange={handleToggleMaster} />
        </div>

        <!-- Legacy Plugin / Module Duplicate Warning -->
        {#if sparkSettings.enabled && hasLegacy}
            <div class="p-3 rounded-xl bg-amber-950/40 border border-amber-500/40 text-xs flex flex-col gap-2">
                <div class="font-semibold text-amber-300">구 스파크 플러그인·모듈이 아직 켜져 있어요</div>
                <div class="text-textcolor2">
                    함께 켜 두면 화면이 두 번 그려져요: {[...legacyDetected.pluginNames, ...legacyDetected.moduleNames].join(', ')}
                </div>
                <button type="button" class="self-start px-3 py-1.5 rounded-lg bg-amber-600/80 text-white font-medium" onclick={handleDisableLegacy}>
                    구 스파크 플러그인·모듈 한 번에 끄기
                </button>
            </div>
        {/if}

        <!-- Scope Switcher: Current Bot vs Global Default -->
        <div class="flex gap-1 p-1 rounded-lg bg-darkbg border border-darkborderc text-xs">
            <button
                type="button"
                class="flex-1 py-1.5 rounded-md"
                class:bg-selected={scope === 'bot'}
                disabled={!currentChaId}
                onclick={() => { scope = 'bot' }}
            >
                현재 봇 ({currentChar?.name || '없음'})
            </button>
            <button
                type="button"
                class="flex-1 py-1.5 rounded-md"
                class:bg-selected={scope === 'global'}
                onclick={() => { scope = 'global' }}
            >
                전체 기본값
            </button>
        </div>

        {#if scope === 'bot' && currentChaId && Object.keys(botOverride).length > 0}
            <button
                type="button"
                class="self-start inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-darkborderc bg-darkbg text-xs text-textcolor2"
                onclick={() => { clearBotSparkOverrides(currentChaId); say('이 봇을 전체 기본값으로 되돌렸어요') }}
            >
                <RotateCcwIcon size={12} />이 봇 개별 설정 초기화 (전체 기본값 따르기)
            </button>
        {/if}

        <!-- 3-Way Color Separation + Feature Toggles -->
        <div class="p-3 rounded-xl bg-darkbg border border-darkborderc flex flex-col gap-2.5 text-sm">
            <div class="font-semibold text-xs text-textcolor2">색상 분리 설정 (어두운 기본 배경 + 밝은 대사창 겹침 방지!)</div>
            <label class="flex items-center justify-between">
                <span>채팅 배경색 적용</span>
                <input type="checkbox" checked={currentBoolValue('chatBg')} onchange={() => toggleOption('chatBg')} />
            </label>
            <label class="flex items-center justify-between">
                <span>나레이션 글씨색 적용</span>
                <input type="checkbox" checked={currentBoolValue('narrationColor')} onchange={() => toggleOption('narrationColor')} />
            </label>
            <label class="flex items-center justify-between">
                <span>대사창 글씨색 적용</span>
                <input type="checkbox" checked={currentBoolValue('dialogueColor')} onchange={() => toggleOption('dialogueColor')} />
            </label>

            <hr class="border-darkborderc my-1" />
            <div class="font-semibold text-xs text-textcolor2">꾸미기 · 편의 기능</div>
            <label class="flex items-center justify-between">
                <span>봇 설정 화면에도 테마 적용</span>
                <input type="checkbox" checked={currentBoolValue('themeBotSettings')} onchange={() => toggleOption('themeBotSettings')} />
            </label>
            <label class="flex items-center justify-between">
                <span>애프터톤 컷인 (봇마다 하루 1번)</span>
                <input type="checkbox" checked={currentBoolValue('dailyCutin')} onchange={() => toggleOption('dailyCutin')} />
            </label>
            <label class="flex items-center justify-between">
                <span>터치 · 드래그 반짝임 효과</span>
                <input type="checkbox" checked={currentBoolValue('touchEffects')} onchange={() => toggleOption('touchEffects')} />
            </label>
            <label class="flex items-center justify-between">
                <span>나레이션 속 대사 떼어 보기</span>
                <input type="checkbox" checked={currentBoolValue('splitInlineDialogue')} onchange={() => toggleOption('splitInlineDialogue')} />
            </label>
        </div>

        <!-- 38 Skin Selector -->
        <div class="p-3 rounded-xl bg-darkbg border border-darkborderc flex flex-col gap-2">
            <div class="flex items-center justify-between">
                <b class="text-sm"><SparklesIcon size={14} class="inline mr-1" />스킨 고르기 ({SPARK_SKINS.length}개)</b>
                <button
                    type="button"
                    class="text-xs px-2 py-0.5 rounded border border-darkborderc"
                    class:bg-selected={currentSkinValue() === 'none'}
                    onclick={() => selectSkin('none')}
                >테마 끄기</button>
            </div>
            <div class="relative">
                <SearchIcon size={14} class="absolute left-2.5 top-1/2 -translate-y-1/2 text-textcolor2 pointer-events-none" />
                <input
                    type="text"
                    bind:value={skinQuery}
                    placeholder="스킨 이름 검색 (예: 고죠, 카즈키, 호그와트…)"
                    class="w-full pl-8 pr-3 py-1.5 rounded-lg bg-bgcolor border border-darkborderc text-sm text-textcolor"
                />
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-72 overflow-y-auto">
                {#each filteredSkins as skin (skin.id)}
                    {@const active = currentSkinValue() === skin.id}
                    <button
                        type="button"
                        class="text-left p-2.5 rounded-lg border transition-colors"
                        class:bg-selected={active}
                        class:border-borderc={active}
                        class:bg-bgcolor={!active}
                        class:border-darkborderc={!active}
                        onclick={() => selectSkin(skin.id)}
                    >
                        <div class="text-sm font-semibold">{skin.label}</div>
                        <div class="text-[11px] text-textcolor2 line-clamp-2 mt-0.5">{skin.description}</div>
                    </button>
                {/each}
            </div>
        </div>

        <!-- Speaker Colors -->
        <div class="p-3 rounded-xl bg-darkbg border border-darkborderc flex flex-col gap-2 text-xs">
            <b class="text-sm">화자 이름 색상</b>
            <p class="text-textcolor2">정민·민·시노자키 등 유저 이름은 자동으로 분홍색이 적용돼요.</p>
            <div class="flex gap-1.5">
                <input
                    type="text"
                    bind:value={newSpeakerName}
                    placeholder="화자 이름"
                    class="grow px-2.5 py-1.5 rounded-lg bg-bgcolor border border-darkborderc text-sm text-textcolor"
                />
                <input type="color" bind:value={newSpeakerColor} class="w-10 h-9 rounded bg-bgcolor border border-darkborderc" />
                <button
                    type="button"
                    class="px-3 py-1.5 rounded-lg bg-selected text-sm shrink-0"
                    onclick={() => {
                        if (!newSpeakerName.trim()) return
                        setSpeakerColor(newSpeakerName, newSpeakerColor)
                        newSpeakerName = ''
                    }}
                >추가</button>
            </div>
            {#each Object.entries(sparkSettings.speakerColors) as [name, col]}
                <div class="flex items-center gap-2 p-2 rounded-lg bg-bgcolor border border-darkborderc">
                    <span class="w-4 h-4 rounded-full shrink-0" style="background:{col}"></span>
                    <span class="grow text-sm">{name}</span>
                    <button type="button" class="p-1 text-textcolor2 hover:text-red-400" onclick={() => setSpeakerColor(name, null)}>
                        <Trash2Icon size={14} />
                    </button>
                </div>
            {/each}
        </div>
    </div>

    {#if toast}
        <div class="fixed left-1/2 bottom-20 -translate-x-1/2 z-[10010] px-4 py-2 rounded-full bg-darkbg border border-borderc text-sm shadow-lg pointer-events-none">{toast}</div>
    {/if}
</div>
