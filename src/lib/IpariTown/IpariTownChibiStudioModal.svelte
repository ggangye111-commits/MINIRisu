<script lang="ts">
    import { onMount } from 'svelte'
    import {
        PinIcon,
        PlusIcon,
        RotateCcwIcon,
        SparklesIcon,
        Trash2Icon,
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
        syncResidentsWithDatabase,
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
    let errorMsg = $state('')
    let assetMaidLinked = $state(false)
    let assetMaidModelName = $state('')

    onMount(async () => {
        syncResidentsWithDatabase()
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

    function saveAndRefreshActors() {
        scheduleIpariTownSave()
        respawnRoomActors(ipariTownStore.data.activeRoomId)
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
        busyStatus = `${selectedProfile.name} (${pose}) 이미지 투명화·등록 중…`
        try {
            const assetId = await importChibiSpriteFromFile(
                file,
                ipariTownStore.data.nai.autoRemoveBg
            )
            selectedProfile.sprites = {
                ...(selectedProfile.sprites || {}),
                [pose]: assetId,
            }
            selectedProfile.lastUpdated = Date.now()
            resolveIpariAssetUrl(assetId)
            saveAndRefreshActors()
        } catch (err) {
            errorMsg = err instanceof Error ? err.message : '이미지 업로드 처리 실패'
        } finally {
            busyStatus = ''
        }
    }

    async function handleGenerateSinglePose(pose: IpariChibiPose) {
        if (!selectedProfile || busyStatus) return
        errorMsg = ''
        busyStatus = `NovelAI로 ${selectedProfile.name} [${pose}] 치비 도트 생성 중…`
        try {
            const assetId = await generateChibiPoseWithNovelAi({
                appearanceTags: selectedProfile.appearanceTags,
                pose,
                naiSettings: ipariTownStore.data.nai,
            })
            selectedProfile.sprites = {
                ...(selectedProfile.sprites || {}),
                [pose]: assetId,
            }
            selectedProfile.lastUpdated = Date.now()
            resolveIpariAssetUrl(assetId)
            saveAndRefreshActors()
        } catch (err) {
            errorMsg = err instanceof Error ? err.message : 'NovelAI 치비 생성 실패'
        } finally {
            busyStatus = ''
        }
    }

    async function handleGenerateAllFourPoses() {
        if (!selectedProfile || busyStatus) return
        errorMsg = ''
        try {
            for (let i = 0; i < IPARI_CHIBI_POSES.length; i++) {
                const p = IPARI_CHIBI_POSES[i]
                busyStatus = `NovelAI 4포즈 연속 생성 중 (${i + 1}/4: ${p.label})…`
                const assetId = await generateChibiPoseWithNovelAi({
                    appearanceTags: selectedProfile.appearanceTags,
                    pose: p.id,
                    naiSettings: ipariTownStore.data.nai,
                })
                selectedProfile.sprites = {
                    ...(selectedProfile.sprites || {}),
                    [p.id]: assetId,
                }
                resolveIpariAssetUrl(assetId)
            }
            selectedProfile.lastUpdated = Date.now()
            saveAndRefreshActors()
        } catch (err) {
            errorMsg = err instanceof Error ? err.message : 'NovelAI 연속 생성 중단'
        } finally {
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
        if (!selectedProfile?.sprites) return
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

        <div class="flex-1 overflow-y-auto p-3 sm:p-4 flex flex-col gap-4">
            <!-- Status / Error Banner -->
            {#if busyStatus}
                <div
                    class="px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-400/35 text-amber-200 text-xs font-medium animate-pulse"
                >
                    ⏳ {busyStatus}
                </div>
            {/if}
            {#if errorMsg}
                <div
                    class="px-3 py-2 rounded-xl bg-rose-950/70 border border-rose-400/40 text-rose-200 text-xs"
                >
                    {errorMsg}
                </div>
            {/if}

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

                <!-- Quick Add Custom Chibi (great for multi-character sim-bot characters or pre-generated chibi PNGs!) -->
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
                        {@const hasSpr = Object.keys(prof.sprites || {}).length > 0}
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
                            {#if hasSpr}
                                <span class="w-1.5 h-1.5 rounded-full bg-emerald-400" title="치비 도트 등록됨"></span>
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
                                        saveAndRefreshActors()
                                    }}
                                >
                                    <PinIcon size={12} />
                                    <span>{selectedProfile.pinned ? '마을 고정됨' : '마을에 고정하기'}</span>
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

                        <button
                            type="button"
                            disabled={Boolean(busyStatus)}
                            class="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-semibold active:scale-95"
                            onclick={() => void handleGenerateAllFourPoses()}
                        >
                            <SparklesIcon size={13} />
                            <span>NAI 4포즈 한 번에 뽑기</span>
                        </button>
                    </div>

                    <!-- Optional Bot Link & Personality Hint (for Custom / Sim-Bot Actors so they read that bot's recent chat!) -->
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

                    <!-- 4 Chibi Pose Slots (Direct Upload OR NovelAI Generate! 1 pose is enough to play immediately!) -->
                    <div>
                        <div class="text-[11px] text-white/55 mb-2">
                            💡 <b>기본</b> 도트 1장만 올려도 점프·시메지 물리·온천 입수가 모두 작동해요. 뽑아 둔 치비 PNG를 바로 올려 보세요.
                        </div>
                        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                            {#each IPARI_CHIBI_POSES as p (p.id)}
                                {@const savedAsset = selectedProfile.sprites?.[p.id]}
                                {@const previewUrl = savedAsset ? resolveIpariAssetUrl(savedAsset) : ''}
                                <div
                                    class="rounded-xl bg-[#0d0f17] border border-white/12 p-2.5 flex flex-col items-center gap-2"
                                >
                                    <div class="w-full flex items-center justify-between text-xs font-semibold">
                                        <span>{p.label}</span>
                                        {#if savedAsset}
                                            <button
                                                type="button"
                                                class="text-white/45 hover:text-rose-300"
                                                onclick={() => clearPoseSprite(p.id)}
                                                title="이 포즈 도트 지우기"
                                            >
                                                <Trash2Icon size={12} />
                                            </button>
                                        {/if}
                                    </div>

                                    <!-- Checkerboard Transparency Preview Box -->
                                    <div
                                        class="w-24 h-24 rounded-xl border border-white/10 flex items-center justify-center overflow-hidden bg-[repeating-conic-gradient(#1c1f2e_0%_25%,#141622_0%_50%)] bg-[length:14px_14px]"
                                    >
                                        {#if previewUrl}
                                            <img
                                                src={previewUrl}
                                                alt={p.label}
                                                class="w-full h-full object-contain"
                                                style="image-rendering: pixelated;"
                                            />
                                        {:else}
                                            <span class="text-[11px] text-white/30">비어 있음</span>
                                        {/if}
                                    </div>

                                    <div class="w-full flex gap-1">
                                        <label
                                            class="flex-1 flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-white/10 hover:bg-white/18 text-[11px] font-medium cursor-pointer active:scale-95"
                                        >
                                            <UploadIcon size={11} />
                                            <span>올리기</span>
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
                                            class="flex-1 flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-emerald-600/25 hover:bg-emerald-600/40 border border-emerald-400/35 text-emerald-100 text-[11px] font-medium disabled:opacity-45 active:scale-95"
                                            onclick={() => void handleGenerateSinglePose(p.id)}
                                        >
                                            <SparklesIcon size={11} />
                                            <span>NAI</span>
                                        </button>
                                    </div>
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
                                    <input
                                        type="text"
                                        bind:value={ipariTownStore.data.nai.naiModel}
                                        onchange={() => scheduleIpariTownSave()}
                                        placeholder="nai-diffusion-4-5-full"
                                        class="px-2.5 py-1.5 rounded-lg bg-[#0e1018] border border-white/15 text-xs text-white"
                                    />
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
