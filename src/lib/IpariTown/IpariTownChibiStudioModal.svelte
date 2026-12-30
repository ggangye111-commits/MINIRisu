<script lang="ts">
    import { onMount } from 'svelte'
    import {
        EyeIcon,
        EyeOffIcon,
        PinIcon,
        PlusIcon,
        RefreshCwIcon,
        RotateCcwIcon,
        SparklesIcon,
        Trash2Icon,
        Undo2Icon,
        UploadIcon,
        WandSparklesIcon,
        XIcon,
    } from '@lucide/svelte'
    import { DBState } from 'src/ts/stores.svelte'
    import type { character } from 'src/ts/storage/database.svelte'
    import {
        extractAppearanceTagsWithSubmodel,
        generateChibiPoseWithNovelAi,
        importChibiSpriteFromFile,
        resolveEffectiveNaiSettings,
    } from 'src/ts/ipariTown/ipariChibiGenerator'
    import {
        addCustomIpariResident,
        ipariTownStore,
        respawnRoomActors,
        resolveIpariAssetUrl,
        scheduleIpariTownSave,
        syncResidentsWithDatabaseAsync,
    } from 'src/ts/ipariTown/ipariTownStore.svelte'
    import {
        DEFAULT_CHIBI_BASE_POSITIVE_PROMPT,
        DEFAULT_CHIBI_NEGATIVE_PROMPT,
        IPARI_CHIBI_POSES,
        type IpariChibiPose,
        type IpariResidentProfile,
    } from 'src/ts/ipariTown/ipariTownTypes'

    let searchQuery = $state('')
    let filterTab = $state<'all' | 'pinned' | 'actors' | 'custom'>('all')
    let selectedId = $state<string>('persona:user')
    let showNaiConfig = $state(false)
    let newCustomName = $state('')

    let busyStatus = $state('')
    let activeGeneratingPose = $state<IpariChibiPose | null>(null)
    let errorMsg = $state('')
    let assetMaidLinked = $state(false)
    let assetMaidModelName = $state('')

    onMount(async () => {
        await syncResidentsWithDatabaseAsync()
        if (
            ipariTownStore.studioInitialResidentId &&
            ipariTownStore.data.profiles[ipariTownStore.studioInitialResidentId]
        ) {
            selectedId = ipariTownStore.studioInitialResidentId
        } else {
            const firstNonPersona = Object.values(ipariTownStore.data.profiles).find(
                (p) => p.kind !== 'persona'
            )
            selectedId = firstNonPersona?.id || 'persona:user'
        }
        await refreshNaiStatus()
    })

    async function refreshNaiStatus() {
        const eff = await resolveEffectiveNaiSettings(ipariTownStore.data.nai)
        assetMaidLinked = eff.fromAssetMaid
        assetMaidModelName = eff.model
    }

    let allProfiles = $derived.by(() => {
        const list = Object.values(ipariTownStore.data.profiles)
        const q = searchQuery.trim().toLowerCase()
        return list
            .filter((p) => {
                if (filterTab === 'pinned' && !p.pinned && p.kind !== 'persona') return false
                if (filterTab === 'actors' && p.kind !== 'actor') return false
                if (filterTab === 'custom' && p.kind !== 'custom') return false
                if (q && !p.name.toLowerCase().includes(q)) return false
                return true
            })
            .sort((a, b) => {
                if (a.kind === 'persona') return -1
                if (b.kind === 'persona') return 1
                if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
                const aSpr = Object.keys(a.sprites || {}).length
                const bSpr = Object.keys(b.sprites || {}).length
                if (aSpr !== bSpr) return bSpr - aSpr
                return (b.lastUpdated || 0) - (a.lastUpdated || 0)
            })
    })

    let selectedProfile = $derived<IpariResidentProfile | undefined>(
        ipariTownStore.data.profiles[selectedId]
    )

    let availableBots = $derived(
        (DBState.db?.characters ?? []).filter(
            (c): c is character => Boolean(c && c.type !== 'group' && !c.trashTime && c.chaId)
        )
    )

    let missingPosesCount = $derived.by(() => {
        if (!selectedProfile) return 0
        return IPARI_CHIBI_POSES.filter((p) => !selectedProfile.sprites?.[p.id]).length
    })

    function saveAndRefreshActors() {
        scheduleIpariTownSave()
        respawnRoomActors(ipariTownStore.data.activeRoomId)
    }

    function commitSpriteForPose(profile: IpariResidentProfile, pose: IpariChibiPose, newAssetId: string) {
        const prev = profile.sprites?.[pose]
        if (prev && prev !== newAssetId) {
            profile.previousSprites = {
                ...(profile.previousSprites || {}),
                [pose]: prev,
            }
        }
        profile.sprites = {
            ...(profile.sprites || {}),
            [pose]: newAssetId,
        }
        profile.lastUpdated = Date.now()
        resolveIpariAssetUrl(newAssetId)
    }

    /** Swaps current sprite and previous sprite so user can compare before/after reroll freely! */
    function swapWithPreviousSprite(pose: IpariChibiPose) {
        if (!selectedProfile) return
        const prev = selectedProfile.previousSprites?.[pose]
        if (!prev) return
        const current = selectedProfile.sprites?.[pose]
        selectedProfile.sprites = {
            ...(selectedProfile.sprites || {}),
            [pose]: prev,
        }
        const nextPrevMap = { ...(selectedProfile.previousSprites || {}) }
        if (current) {
            nextPrevMap[pose] = current
        } else {
            delete nextPrevMap[pose]
        }
        selectedProfile.previousSprites = nextPrevMap
        selectedProfile.lastUpdated = Date.now()
        resolveIpariAssetUrl(prev)
        saveAndRefreshActors()
    }

    function updatePosePromptOverride(pose: IpariChibiPose, val: string) {
        if (!selectedProfile) return
        const next = { ...(selectedProfile.posePromptOverrides || {}) }
        if (val.trim()) {
            next[pose] = val
        } else {
            delete next[pose]
        }
        selectedProfile.posePromptOverrides = next
        scheduleIpariTownSave()
    }

    function handleCreateCustomResident() {
        const created = addCustomIpariResident(newCustomName || '새 치비 주민')
        newCustomName = ''
        selectedId = created.id
    }

    function handleDeleteCustomResident(profile: IpariResidentProfile) {
        if (profile.kind !== 'custom') return
        delete ipariTownStore.data.profiles[profile.id]
        selectedId = 'persona:user'
        saveAndRefreshActors()
    }

    async function handleFileUpload(e: Event, pose: IpariChibiPose) {
        const input = e.currentTarget as HTMLInputElement
        const file = input.files?.[0]
        input.value = ''
        if (!file || !selectedProfile) return

        errorMsg = ''
        activeGeneratingPose = pose
        busyStatus = `${selectedProfile.name} [${pose}] 이미지 투명화·등록 중…`
        try {
            const assetId = await importChibiSpriteFromFile(
                file,
                ipariTownStore.data.nai.autoRemoveBg
            )
            commitSpriteForPose(selectedProfile, pose, assetId)
            saveAndRefreshActors()
        } catch (err) {
            errorMsg = err instanceof Error ? err.message : '이미지 업로드 처리 실패'
        } finally {
            activeGeneratingPose = null
            busyStatus = ''
        }
    }

    async function ensureAppearanceTagsReady(profile: IpariResidentProfile): Promise<string> {
        const existing = profile.appearanceTags.trim()
        if (existing) return existing

        // Auto-extract from linked bot sheet via subModel so tapping [뽑기] works in 1 step!
        const linkedChar = profile.chaId
            ? availableBots.find((c) => c.chaId === profile.chaId)
            : undefined
        if (linkedChar) {
            busyStatus = `${profile.name} 캐릭터 시트에서 외형 태그 자동 추출 중…`
            const extracted = await extractAppearanceTagsWithSubmodel(linkedChar, profile.name)
            if (extracted.trim()) {
                profile.appearanceTags = extracted.trim()
                scheduleIpariTownSave()
                return profile.appearanceTags
            }
        }
        throw new Error(
            '외형 태그가 비어 있습니다. 외형 태그 칸에 태그(예: solo, 1boy, ...)를 적어 주세요.'
        )
    }

    async function handleGenerateSinglePose(pose: IpariChibiPose) {
        if (!selectedProfile || busyStatus) return
        const poseInfo = IPARI_CHIBI_POSES.find((p) => p.id === pose)
        const isReroll = Boolean(selectedProfile.sprites?.[pose])
        errorMsg = ''
        activeGeneratingPose = pose
        busyStatus = `${selectedProfile.name} [${poseInfo?.label ?? pose}] 준비 중…`
        try {
            const readyTags = await ensureAppearanceTagsReady(selectedProfile)
            busyStatus = `NovelAI (${assetMaidModelName || ipariTownStore.data.nai.naiModel})로 ${selectedProfile.name} [${poseInfo?.label ?? pose}] ${isReroll ? '리롤' : '생성'} 중…`
            const assetId = await generateChibiPoseWithNovelAi({
                appearanceTags: readyTags,
                pose,
                posePromptOverride: selectedProfile.posePromptOverrides?.[pose],
                naiSettings: ipariTownStore.data.nai,
            })
            commitSpriteForPose(selectedProfile, pose, assetId)
            saveAndRefreshActors()
        } catch (err) {
            errorMsg = err instanceof Error ? err.message : 'NovelAI 치비 생성 실패'
        } finally {
            activeGeneratingPose = null
            busyStatus = ''
        }
    }

    async function handleGenerateBatchPoses(onlyMissing: boolean) {
        if (!selectedProfile || busyStatus) return
        const targets = onlyMissing
            ? IPARI_CHIBI_POSES.filter((p) => !selectedProfile.sprites?.[p.id])
            : IPARI_CHIBI_POSES
        if (targets.length === 0) return

        errorMsg = ''
        try {
            activeGeneratingPose = targets[0].id
            const readyTags = await ensureAppearanceTagsReady(selectedProfile)
            for (let i = 0; i < targets.length; i++) {
                const p = targets[i]
                activeGeneratingPose = p.id
                busyStatus = `NovelAI 동작 생성 중 (${i + 1}/${targets.length}: ${p.label})…`
                const assetId = await generateChibiPoseWithNovelAi({
                    appearanceTags: readyTags,
                    pose: p.id,
                    posePromptOverride: selectedProfile.posePromptOverrides?.[p.id],
                    naiSettings: ipariTownStore.data.nai,
                })
                commitSpriteForPose(selectedProfile, p.id, assetId)
            }
            saveAndRefreshActors()
        } catch (err) {
            errorMsg = err instanceof Error ? err.message : 'NovelAI 연속 생성 중단'
        } finally {
            activeGeneratingPose = null
            busyStatus = ''
        }
    }

    async function handleExtractTagsViaSubmodel() {
        if (!selectedProfile || busyStatus) return
        const linkedChar = availableBots.find((c) => c.chaId === selectedProfile.chaId)
        if (!linkedChar) {
            errorMsg = '연결된 캐릭터 봇을 먼저 선택해 주세요.'
            return
        }
        errorMsg = ''
        busyStatus = '보조모델로 캐릭터 시트에서 외형 태그 추출 중…'
        try {
            const tags = await extractAppearanceTagsWithSubmodel(linkedChar, selectedProfile.name)
            selectedProfile.appearanceTags = tags
            scheduleIpariTownSave()
        } catch (err) {
            errorMsg = err instanceof Error ? err.message : '외형 태그 추출 실패'
        } finally {
            busyStatus = ''
        }
    }

    function clearPoseSprite(pose: IpariChibiPose) {
        if (!selectedProfile?.sprites?.[pose]) return
        const prev = selectedProfile.sprites[pose]
        if (prev) {
            selectedProfile.previousSprites = {
                ...(selectedProfile.previousSprites || {}),
                [pose]: prev,
            }
        }
        const copy = { ...selectedProfile.sprites }
        delete copy[pose]
        selectedProfile.sprites = copy
        saveAndRefreshActors()
    }
</script>

<div
    class="fixed inset-0 z-[1300] bg-black/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
>
    <div
        class="w-full max-w-4xl max-h-[92vh] rounded-2xl bg-[#141622] border border-white/15 shadow-2xl text-[#f4f2ec] flex flex-col overflow-hidden"
    >
        <!-- Modal Header -->
        <div class="flex items-center justify-between px-4 py-3 border-b border-white/10 bg-[#191c2b]">
            <div class="flex items-center gap-2 min-w-0">
                <span class="text-base font-bold">🎨 이파리 타운 · 치비 스튜디오</span>
                {#if assetMaidLinked}
                    <span
                        class="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/35 text-emerald-200 text-[11px]"
                    >
                        에셋메이드 NAI 연동됨 ({assetMaidModelName})
                    </span>
                {/if}
            </div>
            <button
                type="button"
                class="p-1.5 rounded-xl bg-white/10 hover:bg-rose-500/30 text-white/80 hover:text-white"
                onclick={() => {
                    ipariTownStore.studioOpen = false
                }}
                aria-label="스튜디오 닫기"
            >
                <XIcon size={18} />
            </button>
        </div>

        <!-- Non-scrolling Pinned Status / Error Banner (always visible regardless of scroll position!) -->
        {#if busyStatus || errorMsg}
            <div class="px-4 py-2 border-b border-white/10 bg-[#151826] flex flex-col gap-1.5 shrink-0">
                {#if busyStatus}
                    <div
                        class="px-3 py-1.5 rounded-xl bg-amber-500/20 border border-amber-400/45 text-amber-100 text-xs font-semibold animate-pulse"
                    >
                        ⏳ {busyStatus}
                    </div>
                {/if}
                {#if errorMsg}
                    <div
                        class="px-3 py-1.5 rounded-xl bg-rose-950/85 border border-rose-400/45 text-rose-100 text-xs flex items-center justify-between gap-2"
                    >
                        <span class="break-keep">{errorMsg}</span>
                        <button
                            type="button"
                            class="text-rose-200/70 hover:text-white shrink-0 text-[11px]"
                            onclick={() => {
                                errorMsg = ''
                            }}
                        >
                            닫기
                        </button>
                    </div>
                {/if}
            </div>
        {/if}

        <div class="flex-1 overflow-y-auto p-3 sm:p-4 flex flex-col gap-4">

            <!-- Top Town Population Settings + Add Custom Resident -->
            <div class="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-white/5 border border-white/10">
                <div class="flex flex-wrap items-center gap-3 text-xs">
                    <label class="flex items-center gap-1.5">
                        <span class="text-white/70">방 최대 인원</span>
                        <select
                            bind:value={ipariTownStore.data.maxActiveResidents}
                            onchange={saveAndRefreshActors}
                            class="px-2 py-1 rounded-lg bg-[#0e1018] border border-white/15 text-xs text-white"
                        >
                            {#each [2, 3, 4, 5, 6, 7, 8] as n (n)}
                                <option value={n}>{n}명</option>
                            {/each}
                        </select>
                    </label>
                    <label class="flex items-center gap-1.5 cursor-pointer">
                        <input
                            type="checkbox"
                            bind:checked={ipariTownStore.data.showPersonaChibi}
                            onchange={saveAndRefreshActors}
                        />
                        <span>내 페르소나 치비 표시</span>
                    </label>
                    <label class="flex items-center gap-1.5 cursor-pointer">
                        <input
                            type="checkbox"
                            bind:checked={ipariTownStore.data.autoBanterOnEnter}
                            onchange={() => scheduleIpariTownSave()}
                        />
                        <span>입장 시 자동 신경전</span>
                    </label>
                </div>

                <!-- Quick Add Custom Chibi -->
                <div class="flex items-center gap-1.5">
                    <input
                        type="text"
                        bind:value={newCustomName}
                        placeholder="새 인물 이름 (예: 요시다)"
                        class="w-36 sm:w-44 px-2.5 py-1 rounded-lg bg-[#0e1018] border border-white/15 text-xs text-white placeholder:text-white/35"
                    />
                    <button
                        type="button"
                        class="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold active:scale-95"
                        onclick={handleCreateCustomResident}
                    >
                        <PlusIcon size={13} />
                        <span>인물 추가</span>
                    </button>
                </div>
            </div>

            <!-- Resident Selector Grid -->
            <div class="rounded-xl bg-white/5 border border-white/10 p-3 flex flex-col gap-2">
                <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="flex flex-wrap gap-1">
                        {#each [
                            { id: 'all', label: '전체' },
                            { id: 'pinned', label: '📌 고정 주민' },
                            { id: 'actors', label: '🎭 시뮬봇 인물' },
                            { id: 'custom', label: '✨ 직접 추가' },
                        ] as tab (tab.id)}
                            <button
                                type="button"
                                class="px-2.5 py-1 rounded-lg text-xs font-medium {filterTab === tab.id
                                    ? 'bg-emerald-600/35 text-emerald-100 border border-emerald-400/50'
                                    : 'bg-white/5 text-white/65 hover:text-white'}"
                                onclick={() => {
                                    filterTab = tab.id as typeof filterTab
                                }}
                            >
                                {tab.label}
                            </button>
                        {/each}
                    </div>
                    <input
                        type="text"
                        bind:value={searchQuery}
                        placeholder="주민 검색…"
                        class="w-36 sm:w-48 px-2.5 py-1 rounded-lg bg-[#0e1018] border border-white/15 text-xs text-white"
                    />
                </div>

                <div class="max-h-36 overflow-y-auto flex flex-wrap gap-1.5 pt-1">
                    {#each allProfiles as prof (prof.id)}
                        {@const active = selectedId === prof.id}
                        {@const sprCount = Object.keys(prof.sprites || {}).length}
                        <button
                            type="button"
                            class="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs border transition-all {active
                                ? 'bg-emerald-600/30 border-emerald-400 text-white font-semibold'
                                : 'bg-[#0e1018]/80 border-white/10 text-white/75 hover:text-white'}"
                            onclick={() => {
                                selectedId = prof.id
                            }}
                        >
                            {#if prof.kind === 'persona'}
                                <span>🌿</span>
                            {:else if prof.pinned}
                                <span>📌</span>
                            {/if}
                            <span class="max-w-[120px] truncate">{prof.name}</span>
                            {#if sprCount > 0}
                                <span
                                    class="px-1 py-0.2 rounded bg-emerald-500/25 text-emerald-200 text-[10px]"
                                    title="등록된 동작 수"
                                >
                                    {sprCount}/4
                                </span>
                            {/if}
                        </button>
                    {/each}
                </div>
            </div>

            <!-- Selected Resident Editor -->
            {#if selectedProfile}
                <div class="rounded-2xl bg-white/5 border border-white/12 p-3.5 flex flex-col gap-3">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                        <div class="flex flex-wrap items-center gap-2">
                            <input
                                type="text"
                                bind:value={selectedProfile.name}
                                onchange={saveAndRefreshActors}
                                class="px-2.5 py-1 rounded-lg bg-[#0e1018] border border-white/15 text-sm font-bold text-white w-44"
                            />
                            {#if selectedProfile.kind !== 'persona'}
                                <button
                                    type="button"
                                    class="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border {selectedProfile.pinned
                                        ? 'bg-amber-500/25 border-amber-400/60 text-amber-100'
                                        : 'bg-white/8 border-white/15 text-white/70'}"
                                    onclick={() => {
                                        selectedProfile.pinned = !selectedProfile.pinned
                                        if (selectedProfile.pinned) selectedProfile.hidden = false
                                        saveAndRefreshActors()
                                    }}
                                >
                                    <PinIcon size={12} />
                                    <span>{selectedProfile.pinned ? '마을 고정됨' : '마을에 고정하기'}</span>
                                </button>
                                <button
                                    type="button"
                                    class="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border {selectedProfile.hidden
                                        ? 'bg-rose-500/20 border-rose-400/45 text-rose-200'
                                        : 'bg-white/8 border-white/15 text-white/65 hover:text-white'}"
                                    onclick={() => {
                                        selectedProfile.hidden = !selectedProfile.hidden
                                        if (selectedProfile.hidden) selectedProfile.pinned = false
                                        saveAndRefreshActors()
                                    }}
                                    title="시뮬봇 본체 등 마을에 나오지 않게 숨깁니다"
                                >
                                    {#if selectedProfile.hidden}
                                        <EyeIcon size={12} />
                                        <span>숨김 해제</span>
                                    {:else}
                                        <EyeOffIcon size={12} />
                                        <span>마을에서 숨기기</span>
                                    {/if}
                                </button>
                            {/if}
                            {#if selectedProfile.kind === 'custom'}
                                <button
                                    type="button"
                                    class="flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 text-xs"
                                    onclick={() => handleDeleteCustomResident(selectedProfile)}
                                >
                                    <Trash2Icon size={12} />
                                    <span>주민 삭제</span>
                                </button>
                            {/if}
                        </div>

                        <div class="flex flex-wrap items-center gap-1.5">
                            {#if missingPosesCount > 0 && missingPosesCount < 4}
                                <button
                                    type="button"
                                    disabled={Boolean(busyStatus)}
                                    class="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-semibold active:scale-95"
                                    onclick={() => void handleGenerateBatchPoses(true)}
                                    title="이미 마음에 들어 남겨 둔 동작은 유지하고 비어 있는 동작만 채워 뽑습니다"
                                >
                                    <SparklesIcon size={13} />
                                    <span>빈 동작만 뽑기 ({missingPosesCount}개)</span>
                                </button>
                            {/if}
                            <button
                                type="button"
                                disabled={Boolean(busyStatus)}
                                class="flex items-center gap-1.5 px-3 py-1.5 rounded-xl {missingPosesCount === 4
                                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                                    : 'bg-white/10 hover:bg-white/18 border border-white/15 text-white/85'} disabled:opacity-45 text-xs font-semibold active:scale-95"
                                onclick={() => void handleGenerateBatchPoses(false)}
                                title="4가지 동작을 순서대로 모두 새로 뽑습니다 (이전 도트는 각 칸의 [이전] 버튼으로 복구 가능)"
                            >
                                <RefreshCwIcon size={13} />
                                <span>{missingPosesCount === 4 ? '4동작 연속 뽑기' : '4동작 전체 리롤'}</span>
                            </button>
                        </div>
                    </div>

                    <!-- Optional Bot Link & Personality Hint -->
                    {#if selectedProfile.kind === 'custom' || selectedProfile.kind === 'actor'}
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                            <label class="flex flex-col gap-1">
                                <span class="text-white/65">최근 채팅을 읽어 올 본편 봇 연결</span>
                                <select
                                    bind:value={selectedProfile.chaId}
                                    onchange={() => scheduleIpariTownSave()}
                                    class="px-2.5 py-1.5 rounded-lg bg-[#0e1018] border border-white/15 text-xs text-white"
                                >
                                    <option value="">연결 안 함</option>
                                    {#each availableBots as b (b.chaId)}
                                        <option value={b.chaId}>{b.name}</option>
                                    {/each}
                                </select>
                            </label>
                            <label class="flex flex-col gap-1">
                                <span class="text-white/65">성격 · 말투 한줄 메모 (신경전·대화 반영)</span>
                                <input
                                    type="text"
                                    bind:value={selectedProfile.personalityHint}
                                    onchange={() => scheduleIpariTownSave()}
                                    placeholder="예: 능글맞은 존댓말과 반말 혼용, 은근한 독점욕"
                                    class="px-2.5 py-1.5 rounded-lg bg-[#0e1018] border border-white/15 text-xs text-white"
                                />
                            </label>
                        </div>
                    {/if}

                    <!-- Appearance Danbooru Tags -->
                    <div class="flex flex-col gap-1">
                        <div class="flex items-center justify-between gap-2">
                            <span class="text-xs text-white/70">
                                치비 외형 태그 (에셋메이드 자동 연동 · 직접 수정 가능)
                            </span>
                            {#if selectedProfile.chaId}
                                <button
                                    type="button"
                                    disabled={Boolean(busyStatus)}
                                    class="flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/10 hover:bg-white/18 text-[11px] text-amber-200 disabled:opacity-45"
                                    onclick={() => void handleExtractTagsViaSubmodel()}
                                >
                                    <WandSparklesIcon size={11} />
                                    <span>시트에서 보조모델 추출</span>
                                </button>
                            {/if}
                        </div>
                        <textarea
                            rows="2"
                            bind:value={selectedProfile.appearanceTags}
                            onchange={() => scheduleIpariTownSave()}
                            placeholder="예: solo, 1boy, yoshida hirofumi (chainsaw man), black hair, mole under mouth, earrings, white jacket, black shirt"
                            class="w-full px-2.5 py-1.5 rounded-xl bg-[#0e1018] border border-white/15 text-xs text-white font-mono"
                        ></textarea>
                    </div>

                    <!-- 4 Chibi Pose Slots: Per-Pose Generate, Single Reroll, 1-Tap Undo/Compare, Custom Pose Tags -->
                    <div>
                        <div class="text-[11px] text-white/55 mb-2">
                            💡 동작마다 하나씩 따로 <b>[뽑기]</b> / <b>[리롤]</b> 할 수 있고, 리롤 후 전 그림이 더 나았으면 <b>[이전]</b>으로 언제든 바꿀 수 있어요.
                        </div>
                        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                            {#each IPARI_CHIBI_POSES as p (p.id)}
                                {@const savedAsset = selectedProfile.sprites?.[p.id]}
                                {@const prevAsset = selectedProfile.previousSprites?.[p.id]}
                                {@const previewUrl = savedAsset ? resolveIpariAssetUrl(savedAsset) : ''}
                                {@const poseOverride = selectedProfile.posePromptOverrides?.[p.id] ?? ''}
                                {@const isThisGenerating = activeGeneratingPose === p.id}

                                <div
                                    class="rounded-xl bg-[#0d0f17] border {isThisGenerating
                                        ? 'border-amber-400/70'
                                        : 'border-white/12'} p-2.5 flex flex-col gap-2"
                                >
                                    <!-- Card Top Header: Label + Undo/Swap + Delete -->
                                    <div class="w-full flex items-center justify-between gap-1 text-xs font-semibold">
                                        <span>{p.label}</span>
                                        <div class="flex items-center gap-1">
                                            {#if prevAsset}
                                                <button
                                                    type="button"
                                                    disabled={Boolean(busyStatus)}
                                                    class="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white/10 hover:bg-amber-500/25 text-[10px] text-amber-200 disabled:opacity-40"
                                                    onclick={() => swapWithPreviousSprite(p.id)}
                                                    title="리롤 직전 도트와 맞바꾸기 (다시 누르면 방금 뽑은 도트로 전환)"
                                                >
                                                    <Undo2Icon size={10} />
                                                    <span>이전</span>
                                                </button>
                                            {/if}
                                            {#if savedAsset}
                                                <button
                                                    type="button"
                                                    disabled={Boolean(busyStatus)}
                                                    class="p-0.5 text-white/45 hover:text-rose-300 disabled:opacity-40"
                                                    onclick={() => clearPoseSprite(p.id)}
                                                    title="이 동작 도트 비우기"
                                                >
                                                    <Trash2Icon size={12} />
                                                </button>
                                            {/if}
                                        </div>
                                    </div>

                                    <!-- Checkerboard Transparency Preview Box -->
                                    <div
                                        class="relative w-28 h-28 mx-auto rounded-xl border border-white/10 flex items-center justify-center overflow-hidden bg-[repeating-conic-gradient(#1c1f2e_0%_25%,#141622_0%_50%)] bg-[length:14px_14px]"
                                    >
                                        {#if previewUrl}
                                            <img
                                                src={previewUrl}
                                                alt={p.label}
                                                class="w-full h-full object-contain {isThisGenerating
                                                    ? 'opacity-40'
                                                    : ''}"
                                                style="image-rendering: pixelated;"
                                            />
                                        {:else}
                                            <span class="text-[11px] text-white/30">비어 있음</span>
                                        {/if}
                                        {#if isThisGenerating}
                                            <div
                                                class="absolute inset-0 flex items-center justify-center bg-black/45 text-[11px] font-semibold text-amber-200"
                                            >
                                                생성 중…
                                            </div>
                                        {/if}
                                    </div>

                                    <!-- Action Buttons: Upload & Individual Generate / Reroll -->
                                    <div class="w-full flex gap-1.5">
                                        <label
                                            class="flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-white/10 hover:bg-white/18 text-[11px] font-medium cursor-pointer active:scale-95"
                                            title="직접 뽑아 둔 이미지 파일 올리기"
                                        >
                                            <UploadIcon size={11} />
                                            <span>파일</span>
                                            <input
                                                type="file"
                                                accept="image/png,image/webp,image/jpeg"
                                                class="hidden"
                                                onchange={(e) => void handleFileUpload(e, p.id)}
                                            />
                                        </label>

                                        <button
                                            type="button"
                                            disabled={Boolean(busyStatus)}
                                            class="flex-1 flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg border text-[11px] font-semibold disabled:opacity-45 active:scale-95 {savedAsset
                                                ? 'bg-amber-500/20 hover:bg-amber-500/35 border-amber-400/45 text-amber-100'
                                                : 'bg-emerald-600/30 hover:bg-emerald-600/45 border-emerald-400/45 text-emerald-100'}"
                                            onclick={() => void handleGenerateSinglePose(p.id)}
                                        >
                                            {#if savedAsset}
                                                <RefreshCwIcon size={11} />
                                                <span>리롤</span>
                                            {:else}
                                                <SparklesIcon size={11} />
                                                <span>뽑기</span>
                                            {/if}
                                        </button>
                                    </div>

                                    <!-- Per-Pose Prompt Tag Tweak Input -->
                                    <input
                                        type="text"
                                        value={poseOverride}
                                        placeholder={p.promptTags}
                                        title="이 동작에만 들어갈 포즈·표정 태그 (비워 두면 기본값 사용)"
                                        onchange={(e) =>
                                            updatePosePromptOverride(
                                                p.id,
                                                (e.currentTarget as HTMLInputElement).value
                                            )}
                                        class="w-full px-2 py-1 rounded-lg bg-[#141724] border border-white/10 focus:border-emerald-400/50 focus:outline-none text-[10px] text-white/85 placeholder:text-white/30 font-mono"
                                    />
                                </div>
                            {/each}
                        </div>
                    </div>
                </div>
            {/if}

            <!-- Collapsible Global NovelAI & Chibi Artist Prompt Settings -->
            <div class="rounded-xl bg-white/5 border border-white/10 p-3">
                <button
                    type="button"
                    class="w-full flex items-center justify-between text-xs font-bold text-white/85"
                    onclick={() => {
                        showNaiConfig = !showNaiConfig
                    }}
                >
                    <span>⚙️ 치비 작가 태그 · 부정 프롬프트 · NovelAI 연동 설정</span>
                    <span class="text-white/50">{showNaiConfig ? '접기 ▲' : '열기 ▼'}</span>
                </button>

                {#if showNaiConfig}
                    <div class="mt-3 flex flex-col gap-2.5 text-xs">
                        <div class="flex flex-wrap items-center gap-4">
                            <label class="flex items-center gap-1.5 cursor-pointer">
                                <input
                                    type="checkbox"
                                    bind:checked={ipariTownStore.data.nai.useAssetMaidCredentials}
                                    onchange={async () => {
                                        scheduleIpariTownSave()
                                        await refreshNaiStatus()
                                    }}
                                />
                                <span>에셋메이드 NAI API 키 · 모델 우선 사용</span>
                            </label>
                            <label class="flex items-center gap-1.5 cursor-pointer">
                                <input
                                    type="checkbox"
                                    bind:checked={ipariTownStore.data.nai.autoRemoveBg}
                                    onchange={() => scheduleIpariTownSave()}
                                />
                                <span>외곽 흰 배경 · 스티커 테두리 자동 투명화 (흰 머리카락 보호)</span>
                            </label>
                        </div>

                        {#if !ipariTownStore.data.nai.useAssetMaidCredentials || !assetMaidLinked}
                            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <label class="flex flex-col gap-1">
                                    <span class="text-white/65">NovelAI API Key (직접 입력 시)</span>
                                    <input
                                        type="password"
                                        bind:value={ipariTownStore.data.nai.apiKey}
                                        onchange={() => scheduleIpariTownSave()}
                                        placeholder="pst-..."
                                        class="px-2.5 py-1.5 rounded-lg bg-[#0e1018] border border-white/15 text-xs text-white"
                                    />
                                </label>
                                <label class="flex flex-col gap-1">
                                    <span class="text-white/65">NovelAI 모델</span>
                                    <select
                                        bind:value={ipariTownStore.data.nai.naiModel}
                                        onchange={async () => {
                                            scheduleIpariTownSave()
                                            await refreshNaiStatus()
                                        }}
                                        class="px-2.5 py-1.5 rounded-lg bg-[#0e1018] border border-white/15 text-xs text-white"
                                    >
                                        <option value="nai-diffusion-5-full">nai-diffusion-5-full</option>
                                        <option value="nai-diffusion-5-curated">nai-diffusion-5-curated</option>
                                        <option value="nai-diffusion-4-5-full">nai-diffusion-4-5-full</option>
                                        <option value="nai-diffusion-4-5-curated">nai-diffusion-4-5-curated</option>
                                    </select>
                                </label>
                            </div>
                        {/if}

                        <div class="flex flex-col gap-1">
                            <div class="flex items-center justify-between">
                                <span class="text-white/65">고정 치비 작가·화풍 태그 (Base Positive)</span>
                                <button
                                    type="button"
                                    class="flex items-center gap-1 text-[11px] text-amber-200 hover:underline"
                                    onclick={() => {
                                        ipariTownStore.data.nai.basePositivePrompt =
                                            DEFAULT_CHIBI_BASE_POSITIVE_PROMPT
                                        scheduleIpariTownSave()
                                    }}
                                >
                                    <RotateCcwIcon size={11} />
                                    <span>기본 작가태그 복원</span>
                                </button>
                            </div>
                            <textarea
                                rows="3"
                                bind:value={ipariTownStore.data.nai.basePositivePrompt}
                                onchange={() => scheduleIpariTownSave()}
                                class="w-full px-2.5 py-1.5 rounded-xl bg-[#0e1018] border border-white/15 text-[11px] text-white font-mono"
                            ></textarea>
                        </div>

                        <div class="flex flex-col gap-1">
                            <div class="flex items-center justify-between">
                                <span class="text-white/65">부정 프롬프트 (Negative Prompt)</span>
                                <button
                                    type="button"
                                    class="flex items-center gap-1 text-[11px] text-amber-200 hover:underline"
                                    onclick={() => {
                                        ipariTownStore.data.nai.negativePrompt =
                                            DEFAULT_CHIBI_NEGATIVE_PROMPT
                                        scheduleIpariTownSave()
                                    }}
                                >
                                    <RotateCcwIcon size={11} />
                                    <span>기본 부정프롬 복원</span>
                                </button>
                            </div>
                            <textarea
                                rows="3"
                                bind:value={ipariTownStore.data.nai.negativePrompt}
                                onchange={() => scheduleIpariTownSave()}
                                class="w-full px-2.5 py-1.5 rounded-xl bg-[#0e1018] border border-white/15 text-[11px] text-white font-mono"
                            ></textarea>
                        </div>
                    </div>
                {/if}
            </div>
        </div>
    </div>
</div>
