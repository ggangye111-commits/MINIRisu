<script lang="ts">
    import { onMount } from 'svelte'
    import {
        ArrowRightLeftIcon,
        CheckCircle2Icon,
        DownloadIcon,
        EyeIcon,
        EyeOffIcon,
        FolderInputIcon,
        MegaphoneIcon,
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
        distributeResidentsAcrossRooms,
        ipariTownStore,
        markIpariAssetBroken,
        respawnRoomActors,
        resolveIpariAssetUrl,
        scheduleIpariTownSave,
        summonResidentToCurrentRoom,
        syncResidentsWithDatabaseAsync,
        transferChibiSprites,
    } from 'src/ts/ipariTown/ipariTownStore.svelte'
    import {
        exportAllResidentPosesPng,
        exportChibiPosePng,
        exportIpariTownBackupZip,
        importIpariTownBackupZipBytes,
    } from 'src/ts/ipariTown/ipariTownBackup'
    import { listSelectableLoreEntriesForChar } from 'src/ts/ipariTown/ipariDialogue'
    import {
        DEFAULT_CHIBI_BASE_POSITIVE_PROMPT,
        DEFAULT_CHIBI_NEGATIVE_PROMPT,
        IPARI_CHIBI_POSES,
        type IpariChibiPose,
        type IpariResidentProfile,
    } from 'src/ts/ipariTown/ipariTownTypes'

    let searchQuery = $state('')
    // Clean separated tabs so mob actors never clutter main bots!
    let filterTab = $state<'bots' | 'pinned' | 'actors' | 'custom'>('bots')
    let selectedSimBotChaId = $state<string>('')
    let selectedId = $state<string>('persona:user')
    let showNaiConfig = $state(false)
    let showTransferBox = $state(false)
    let showLoreSourceBox = $state(false)
    let loreSearchQuery = $state('')
    let transferTargetId = $state('')
    let newCustomName = $state('')

    let busyStatus = $state('')
    let activeGeneratingPose = $state<IpariChibiPose | null>(null)
    let errorMsg = $state('')
    let noticeMsg = $state('')
    let assetMaidLinked = $state(false)
    let assetMaidModelName = $state('')

    onMount(async () => {
        await syncResidentsWithDatabaseAsync()
        if (
            ipariTownStore.studioInitialResidentId &&
            ipariTownStore.data.profiles[ipariTownStore.studioInitialResidentId]
        ) {
            selectedId = ipariTownStore.studioInitialResidentId
            const p = ipariTownStore.data.profiles[selectedId]
            if (p?.kind === 'actor') {
                filterTab = 'actors'
                if (p.chaId) selectedSimBotChaId = p.chaId
            } else if (p?.kind === 'custom') {
                filterTab = 'custom'
            }
        } else {
            const firstBot = Object.values(ipariTownStore.data.profiles).find(
                (p) => p.kind === 'bot'
            )
            selectedId = firstBot?.id || 'persona:user'
        }
        await refreshNaiStatus()
    })

    async function refreshNaiStatus() {
        const eff = await resolveEffectiveNaiSettings(ipariTownStore.data.nai)
        assetMaidLinked = eff.fromAssetMaid
        assetMaidModelName = eff.model
    }

    let availableBots = $derived(
        (DBState.db?.characters ?? []).filter(
            (c): c is character => Boolean(c && c.type !== 'group' && !c.trashTime && c.chaId)
        )
    )

    function toggleLoreSelection(refId: string) {
        if (!selectedProfile) return
        const current = new Set(selectedProfile.selectedLoreIds ?? [])
        if (current.has(refId)) {
            current.delete(refId)
        } else {
            current.add(refId)
        }
        selectedProfile.selectedLoreIds = Array.from(current)
        scheduleIpariTownSave()
    }

    function clearLoreSelection() {
        if (!selectedProfile) return
        selectedProfile.selectedLoreIds = []
        scheduleIpariTownSave()
    }

    let botNameByChaId = $derived.by(() => {
        const m = new Map<string, string>()
        for (const b of availableBots) {
            m.set(b.chaId, b.name || 'Unnamed')
        }
        return m
    })

    let pinnedCount = $derived(
        Object.values(ipariTownStore.data.profiles).filter((p) => p.kind !== 'persona' && p.pinned && !p.hidden).length
    )

    // Sim bots that actually have AssetMaid actors, for clean per-bot filtering in the Actors tab!
    let simBotsWithActors = $derived.by(() => {
        const counts = new Map<string, number>()
        for (const p of Object.values(ipariTownStore.data.profiles)) {
            if (p.kind === 'actor' && p.chaId) {
                counts.set(p.chaId, (counts.get(p.chaId) ?? 0) + 1)
            }
        }
        return Array.from(counts.entries())
            .map(([chaId, count]) => ({
                chaId,
                name: botNameByChaId.get(chaId) || chaId,
                count,
            }))
            .sort((a, b) => a.name.localeCompare(b.name))
    })

    let filteredProfiles = $derived.by(() => {
        const list = Object.values(ipariTownStore.data.profiles)
        const q = searchQuery.trim().toLowerCase()
        return list
            .filter((p) => {
                if (filterTab === 'bots') {
                    if (p.kind !== 'bot' && p.kind !== 'persona') return false
                } else if (filterTab === 'pinned') {
                    if (!p.pinned && p.kind !== 'persona') return false
                } else if (filterTab === 'actors') {
                    if (p.kind !== 'actor') return false
                    if (selectedSimBotChaId && p.chaId !== selectedSimBotChaId) return false
                } else if (filterTab === 'custom') {
                    if (p.kind !== 'custom') return false
                }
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

    let linkedBotForSelected = $derived(
        selectedProfile?.chaId
            ? availableBots.find((b) => b.chaId === selectedProfile.chaId)
            : undefined
    )

    let selectableLoresForSelected = $derived(
        listSelectableLoreEntriesForChar(linkedBotForSelected)
    )

    let filteredSelectableLores = $derived.by(() => {
        const q = loreSearchQuery.trim().toLowerCase()
        if (!q) return selectableLoresForSelected
        return selectableLoresForSelected.filter(
            (l) =>
                l.label.toLowerCase().includes(q) || l.keyHint.toLowerCase().includes(q)
        )
    })

    let transferCandidates = $derived.by(() => {
        return Object.values(ipariTownStore.data.profiles)
            .filter((p) => p.id !== selectedId && (p.kind === 'bot' || p.kind === 'custom' || p.kind === 'persona' || p.pinned))
            .sort((a, b) => a.name.localeCompare(b.name))
    })

    let missingPosesCount = $derived.by(() => {
        if (!selectedProfile) return 0
        return IPARI_CHIBI_POSES.filter((p) => !selectedProfile.sprites?.[p.id]).length
    })

    function getChipThumb(prof: IpariResidentProfile): string {
        const asset =
            prof.sprites?.normal ||
            prof.sprites?.happy ||
            prof.fallbackAvatar
        return asset ? resolveIpariAssetUrl(asset) : ''
    }

    function flashNotice(msg: string) {
        noticeMsg = msg
        setTimeout(() => {
            if (noticeMsg === msg) noticeMsg = ''
        }, 2800)
    }

    function saveAndRefreshActors(redistribute = false) {
        scheduleIpariTownSave()
        if (redistribute) {
            distributeResidentsAcrossRooms(true)
        }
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
        filterTab = 'custom'
        selectedId = created.id
        flashNotice(`"${created.name}" 주민을 추가하고 지금 방에 데려왔어요.`)
    }

    function handleDeleteCustomResident(profile: IpariResidentProfile) {
        if (profile.kind !== 'custom') return
        delete ipariTownStore.data.profiles[profile.id]
        selectedId = 'persona:user'
        saveAndRefreshActors(true)
    }

    function handleTransferSprites(move: boolean) {
        if (!selectedProfile || !transferTargetId) return
        const target = ipariTownStore.data.profiles[transferTargetId]
        if (!target) return
        if (transferChibiSprites(selectedProfile.id, target.id, move)) {
            showTransferBox = false
            transferTargetId = ''
            selectedId = target.id
            flashNotice(`치비 도트를 "${target.name}" 쪽으로 ${move ? '옮겼어요' : '복사했어요'}.`)
        }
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

    async function handleExportBackup() {
        if (busyStatus) return
        errorMsg = ''
        busyStatus = '이파리 타운 치비 도트·설정 백업 ZIP 만드는 중…'
        try {
            const res = await exportIpariTownBackupZip()
            flashNotice(
                `백업 완료 (${res.fileName} · 주민 ${res.profileCount}명, 도트 ${res.spriteCount}장)`
            )
        } catch (err) {
            errorMsg = err instanceof Error ? err.message : '백업 저장 실패'
        } finally {
            busyStatus = ''
        }
    }

    async function handleImportBackup(e: Event) {
        const input = e.currentTarget as HTMLInputElement
        const file = input.files?.[0]
        input.value = ''
        if (!file || busyStatus) return
        errorMsg = ''
        busyStatus = '이파리 타운 백업 ZIP 복원 중…'
        try {
            const bytes = new Uint8Array(await file.arrayBuffer())
            const res = await importIpariTownBackupZipBytes(bytes)
            flashNotice(
                `백업 복원 완료 (주민 ${res.restoredProfiles}명, 도트 ${res.restoredSprites}장 복구됨)`
            )
        } catch (err) {
            errorMsg = err instanceof Error ? err.message : '백업 복원 실패'
        } finally {
            busyStatus = ''
        }
    }

    async function handleDownloadPosePng(pose: IpariChibiPose) {
        if (!selectedProfile || busyStatus) return
        const assetPath = selectedProfile.sprites?.[pose]
        if (!assetPath) return
        errorMsg = ''
        try {
            const fileName = await exportChibiPosePng(selectedProfile.name, pose, assetPath)
            flashNotice(`${fileName} 투명 PNG를 다운로드 폴더에 저장했어요.`)
        } catch (err) {
            errorMsg = err instanceof Error ? err.message : '투명 PNG 저장 실패'
        }
    }

    async function handleDownloadAllPosesPng() {
        if (!selectedProfile || busyStatus) return
        errorMsg = ''
        try {
            const files = await exportAllResidentPosesPng(selectedProfile)
            flashNotice(`${selectedProfile.name} 투명 PNG ${files.length}장을 다운로드 폴더에 저장했어요.`)
        } catch (err) {
            errorMsg = err instanceof Error ? err.message : '투명 PNG 일괄 저장 실패'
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
    class="fixed inset-0 z-[1300] bg-black/88 flex items-center justify-center p-2 sm:p-4"
>
    <div
        class="w-full max-w-4xl max-h-[92vh] rounded-2xl bg-[#141622] border border-white/15 shadow-2xl text-[#f4f2ec] flex flex-col overflow-hidden"
    >
        <!-- Modal Header -->
        <div class="flex items-center justify-between px-4 py-3 border-b border-white/10 bg-[#191c2b] shrink-0">
            <div class="flex flex-wrap items-center gap-2 min-w-0">
                <span class="text-base font-bold">🎨 이파리 타운 · 치비 스튜디오</span>
                {#if assetMaidLinked}
                    <span
                        class="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/35 text-emerald-200 text-[11px]"
                    >
                        에셋메이드 연동 ({assetMaidModelName})
                    </span>
                {/if}
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
                <button
                    type="button"
                    disabled={Boolean(busyStatus)}
                    class="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-emerald-600/30 border border-white/15 text-xs font-medium text-white/90 active:scale-95 disabled:opacity-45"
                    onclick={() => void handleExportBackup()}
                    title="뽑아 둔 치비 도트 이미지 전부와 주민 설정을 ZIP 파일로 저장합니다"
                >
                    <DownloadIcon size={13} />
                    <span>백업</span>
                </button>
                <label
                    class="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-amber-500/25 border border-white/15 text-xs font-medium text-white/90 cursor-pointer active:scale-95"
                    title="이파리 타운 백업 ZIP 파일을 불러와 치비 도트와 설정을 복원합니다"
                >
                    <FolderInputIcon size={13} />
                    <span>복원</span>
                    <input
                        type="file"
                        accept=".zip,application/zip"
                        class="hidden"
                        onchange={(e) => void handleImportBackup(e)}
                    />
                </label>
                <button
                    type="button"
                    class="p-1.5 rounded-xl bg-white/10 hover:bg-rose-500/30 text-white/80 hover:text-white shrink-0"
                    onclick={() => {
                        ipariTownStore.studioOpen = false
                    }}
                    aria-label="스튜디오 닫기"
                >
                    <XIcon size={18} />
                </button>
            </div>
        </div>

        <!-- Non-scrolling Pinned Status / Error / Notice Banner -->
        {#if busyStatus || errorMsg || noticeMsg}
            <div class="px-4 py-2 border-b border-white/10 bg-[#151826] flex flex-col gap-1.5 shrink-0">
                {#if busyStatus}
                    <div
                        class="px-3 py-1.5 rounded-xl bg-amber-500/20 border border-amber-400/45 text-amber-100 text-xs font-semibold animate-pulse"
                    >
                        ⏳ {busyStatus}
                    </div>
                {/if}
                {#if noticeMsg}
                    <div
                        class="px-3 py-1.5 rounded-xl bg-emerald-500/20 border border-emerald-400/45 text-emerald-100 text-xs font-medium"
                    >
                        ✓ {noticeMsg}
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

        <div class="flex-1 overflow-y-auto p-3 sm:p-4 flex flex-col gap-3.5">
            <!-- Town Roster Mode & Quick Custom Add -->
            <div class="flex flex-col gap-2 p-3 rounded-xl bg-white/5 border border-white/10">
                <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="flex flex-wrap items-center gap-3 text-xs">
                        <label
                            class="flex items-center gap-1.5 cursor-pointer px-2.5 py-1 rounded-lg border {ipariTownStore.data.pinnedOnlyMode
                                ? 'bg-amber-500/20 border-amber-400/50 text-amber-100 font-semibold'
                                : 'bg-white/5 border-white/10 text-white/80'}"
                            title="고정한 주민이 100명이어도 4개 방에 방당 0~3명씩 매번 랜덤으로 놀러 나와요"
                        >
                            <input
                                type="checkbox"
                                bind:checked={ipariTownStore.data.pinnedOnlyMode}
                                onchange={() => saveAndRefreshActors(true)}
                            />
                            <span>📌 고정한 주민만 마을 등장 ({pinnedCount}명 입주)</span>
                        </label>
                        <label class="flex items-center gap-1.5 cursor-pointer">
                            <input
                                type="checkbox"
                                bind:checked={ipariTownStore.data.showPersonaChibi}
                                onchange={() => saveAndRefreshActors()}
                            />
                            <span>내 페르소나 표시</span>
                        </label>
                        <label class="flex items-center gap-1.5 cursor-pointer">
                            <input
                                type="checkbox"
                                bind:checked={ipariTownStore.data.autoBanterOnEnter}
                                onchange={() => scheduleIpariTownSave()}
                            />
                            <span>입장 시 자동 혼잣말·수다</span>
                        </label>
                    </div>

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
                {#if ipariTownStore.data.pinnedOnlyMode}
                    <p class="text-[11px] text-amber-200/75">
                        💡 고정한 주민 {pinnedCount}명 중에서 4개 장소에 방마다 0~3명씩 매번 랜덤으로 놀러 나와요. 모브캐를 일일이 숨길 필요가 없어요!
                    </p>
                {/if}
            </div>

            <!-- Resident Selector (Cleanly separated tabs + Sim-Bot filter dropdown + Avatars!) -->
            <div class="rounded-xl bg-white/5 border border-white/10 p-3 flex flex-col gap-2">
                <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="flex flex-wrap gap-1">
                        {#each [
                            { id: 'bots', label: '📖 봇 목록' },
                            { id: 'pinned', label: `📌 고정 (${pinnedCount})` },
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
                        placeholder="이름 검색…"
                        class="w-36 sm:w-48 px-2.5 py-1 rounded-lg bg-[#0e1018] border border-white/15 text-xs text-white"
                    />
                </div>

                {#if filterTab === 'actors'}
                    <div class="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
                        <span class="text-white/60">시뮬봇 선택:</span>
                        <select
                            bind:value={selectedSimBotChaId}
                            class="px-2.5 py-1 rounded-lg bg-[#0e1018] border border-white/15 text-xs text-white max-w-xs"
                        >
                            <option value="">전체 시뮬봇 ({simBotsWithActors.reduce((s, x) => s + x.count, 0)}명)</option>
                            {#each simBotsWithActors as sb (sb.chaId)}
                                <option value={sb.chaId}>{sb.name} ({sb.count}명)</option>
                            {/each}
                        </select>
                        <span class="text-[11px] text-white/45">
                            원하는 최애만 눌러서 [마을에 고정하기]를 켜 두세요
                        </span>
                    </div>
                {/if}

                <div class="max-h-40 overflow-y-auto flex flex-wrap gap-1.5 pt-1">
                    {#each filteredProfiles as prof (prof.id)}
                        {@const active = selectedId === prof.id}
                        {@const sprCount = Object.keys(prof.sprites || {}).length}
                        {@const thumbUrl = getChipThumb(prof)}
                        <button
                            type="button"
                            class="flex items-center gap-1.5 pl-1.5 pr-2.5 py-1 rounded-xl text-xs border transition-all {active
                                ? 'bg-emerald-600/30 border-emerald-400 text-white font-semibold'
                                : prof.hidden
                                  ? 'bg-[#0e1018]/45 border-white/5 text-white/40 line-through'
                                  : 'bg-[#0e1018]/80 border-white/10 text-white/80 hover:text-white'}"
                            onclick={() => {
                                selectedId = prof.id
                                showTransferBox = false
                            }}
                        >
                            {#if thumbUrl}
                                <img
                                    src={thumbUrl}
                                    alt=""
                                    loading="lazy"
                                    decoding="async"
                                    class="w-5 h-5 rounded-md object-cover bg-black/40 shrink-0"
                                />
                            {:else if prof.kind === 'persona'}
                                <span class="text-xs">🌿</span>
                            {/if}
                            {#if prof.pinned && prof.kind !== 'persona'}
                                <span class="text-[10px]">📌</span>
                            {/if}
                            <span class="max-w-[125px] truncate">{prof.name}</span>
                            {#if sprCount > 0}
                                <span
                                    class="px-1 rounded bg-emerald-500/25 text-emerald-200 text-[10px]"
                                >
                                    {sprCount}/4
                                </span>
                            {/if}
                        </button>
                    {/each}
                    {#if filteredProfiles.length === 0}
                        <span class="text-xs text-white/40 py-2">표시할 주민이 없어요.</span>
                    {/if}
                </div>
            </div>

            <!-- Selected Resident Editor -->
            {#if selectedProfile}
                {@const hasAnySprite = Object.keys(selectedProfile.sprites || {}).length > 0}
                <div class="rounded-2xl bg-white/5 border border-white/12 p-3.5 flex flex-col gap-3">
                    <!-- Resident Title & Action Buttons -->
                    <div class="flex flex-wrap items-center justify-between gap-2">
                        <div class="flex flex-wrap items-center gap-1.5">
                            <input
                                type="text"
                                bind:value={selectedProfile.name}
                                onchange={() => saveAndRefreshActors()}
                                class="px-2.5 py-1 rounded-lg bg-[#0e1018] border border-white/15 text-sm font-bold text-white w-40"
                            />
                            {#if selectedProfile.kind !== 'persona'}
                                <button
                                    type="button"
                                    class="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border {selectedProfile.pinned
                                        ? 'bg-amber-500/25 border-amber-400/60 text-amber-100'
                                        : 'bg-white/8 border-white/15 text-white/75'}"
                                    onclick={() => {
                                        selectedProfile.pinned = !selectedProfile.pinned
                                        if (selectedProfile.pinned) selectedProfile.hidden = false
                                        saveAndRefreshActors(true)
                                    }}
                                >
                                    <PinIcon size={12} />
                                    <span>{selectedProfile.pinned ? '마을 고정됨' : '마을에 고정하기'}</span>
                                </button>
                                <button
                                    type="button"
                                    class="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-400/40 text-emerald-100 text-xs font-medium active:scale-95"
                                    onclick={() => {
                                        summonResidentToCurrentRoom(selectedProfile.id)
                                        flashNotice(`"${selectedProfile.name}" 주민을 지금 방으로 불렀어요!`)
                                    }}
                                    title="지금 보고 있는 방으로 바로 소환합니다"
                                >
                                    <MegaphoneIcon size={12} />
                                    <span>지금 방으로 부르기</span>
                                </button>
                                <button
                                    type="button"
                                    class="flex items-center gap-1 px-2 py-1 rounded-lg text-xs border {selectedProfile.hidden
                                        ? 'bg-rose-500/20 border-rose-400/45 text-rose-200'
                                        : 'bg-white/6 border-white/12 text-white/60 hover:text-white'}"
                                    onclick={() => {
                                        selectedProfile.hidden = !selectedProfile.hidden
                                        if (selectedProfile.hidden) selectedProfile.pinned = false
                                        saveAndRefreshActors(true)
                                    }}
                                >
                                    {#if selectedProfile.hidden}
                                        <EyeIcon size={12} />
                                        <span>숨김 해제</span>
                                    {:else}
                                        <EyeOffIcon size={12} />
                                        <span>숨기기</span>
                                    {/if}
                                </button>
                            {/if}
                            {#if hasAnySprite}
                                <button
                                    type="button"
                                    class="flex items-center gap-1 px-2 py-1 rounded-lg bg-white/8 hover:bg-white/15 border border-white/12 text-white/75 text-xs"
                                    onclick={() => {
                                        showTransferBox = !showTransferBox
                                    }}
                                    title="이 치비 도트 4동작을 다른 주민으로 복사하거나 옮깁니다"
                                >
                                    <ArrowRightLeftIcon size={12} />
                                    <span>도트 옮기기</span>
                                </button>
                            {/if}
                            {#if selectedProfile.kind === 'custom'}
                                <button
                                    type="button"
                                    class="flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 text-xs"
                                    onclick={() => handleDeleteCustomResident(selectedProfile)}
                                >
                                    <Trash2Icon size={12} />
                                    <span>삭제</span>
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
                            >
                                <RefreshCwIcon size={13} />
                                <span>{missingPosesCount === 4 ? '4동작 연속 뽑기' : '4동작 전체 리롤'}</span>
                            </button>
                            {#if hasAnySprite}
                                <button
                                    type="button"
                                    disabled={Boolean(busyStatus)}
                                    class="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/35 text-sky-100 disabled:opacity-45 text-xs font-semibold active:scale-95"
                                    onclick={() => void handleDownloadAllPosesPng()}
                                    title="이 주민의 뽑힌 투명 PNG 도트를 다운로드 폴더에 모두 저장합니다"
                                >
                                    <DownloadIcon size={13} />
                                    <span>PNG 모두 저장</span>
                                </button>
                            {/if}
                        </div>
                    </div>

                    <!-- Sprite Copy / Move Box -->
                    {#if showTransferBox && hasAnySprite}
                        <div class="flex flex-wrap items-center gap-2 p-2.5 rounded-xl bg-amber-500/10 border border-amber-400/30 text-xs">
                            <span class="text-amber-200 font-semibold">도트 보낼 주민:</span>
                            <select
                                bind:value={transferTargetId}
                                class="px-2.5 py-1 rounded-lg bg-[#0e1018] border border-white/15 text-xs text-white max-w-xs"
                            >
                                <option value="">주민 선택…</option>
                                {#each transferCandidates as cand (cand.id)}
                                    <option value={cand.id}>
                                        {cand.name} ({cand.kind === 'bot' ? '본편 봇' : cand.kind === 'persona' ? '내 페르소나' : '인물'})
                                    </option>
                                {/each}
                            </select>
                            <button
                                type="button"
                                disabled={!transferTargetId}
                                class="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-semibold"
                                onclick={() => handleTransferSprites(false)}
                            >
                                복사
                            </button>
                            <button
                                type="button"
                                disabled={!transferTargetId}
                                class="px-2.5 py-1 rounded-lg bg-amber-500/30 hover:bg-amber-500/45 disabled:opacity-40 text-amber-100 font-semibold"
                                onclick={() => handleTransferSprites(true)}
                            >
                                이동
                            </button>
                        </div>
                    {/if}

                    <!-- Clear Chat Link Indicator for Main Bots, or Dropdown for Custom/Sim-Bot Actors -->
                    {#if selectedProfile.kind === 'bot'}
                        <div class="flex flex-col gap-2">
                            <div class="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-400/25 text-xs text-emerald-200">
                                <CheckCircle2Icon size={14} class="shrink-0" />
                                <span>
                                    본편 봇 <b>[{botNameByChaId.get(selectedProfile.chaId || '') || selectedProfile.name}]</b>와 자동 연결됨 · 최근 채팅과 시트·로어북을 자동으로 읽어요.
                                </span>
                            </div>
                            <label class="flex flex-col gap-1 text-xs">
                                <span class="text-white/65">추가 말투·성격 보충 메모 (선택)</span>
                                <input
                                    type="text"
                                    bind:value={selectedProfile.personalityHint}
                                    onchange={() => scheduleIpariTownSave()}
                                    placeholder="강조하고 싶은 말버릇이 있을 때만 추가 (예: 무뚝뚝한 반말, 은근한 집착)"
                                    class="px-2.5 py-1.5 rounded-lg bg-[#0e1018] border border-white/15 text-xs text-white"
                                />
                            </label>
                        </div>
                    {:else if selectedProfile.kind === 'custom' || selectedProfile.kind === 'actor'}
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                            <label class="flex flex-col gap-1">
                                <span class="text-white/65">최근 채팅·시트를 읽어 올 본편 봇 연결</span>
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
                                <span class="text-white/65">추가 말투·성격 보충 메모 (선택)</span>
                                <input
                                    type="text"
                                    bind:value={selectedProfile.personalityHint}
                                    onchange={() => scheduleIpariTownSave()}
                                    placeholder="강조하고 싶은 말버릇이 있을 때만 추가 (예: 능글맞은 존댓말)"
                                    class="px-2.5 py-1.5 rounded-lg bg-[#0e1018] border border-white/15 text-xs text-white"
                                />
                            </label>
                        </div>
                    {/if}

                    <!-- Per-Resident Character Sheet / Lorebook Source Picker -->
                    {#if linkedBotForSelected && selectedProfile.kind !== 'persona'}
                        {@const selectedCount = selectedProfile.selectedLoreIds?.length ?? 0}
                        {@const readDescOn = selectedProfile.readDescription !== false}
                        <div class="rounded-xl bg-[#0e1018]/90 border border-white/10 overflow-hidden">
                            <button
                                type="button"
                                class="w-full px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-white/5"
                                onclick={() => {
                                    showLoreSourceBox = !showLoreSourceBox
                                }}
                            >
                                <span class="font-semibold text-white/85 truncate">
                                    📖 캐해 참고 소스 · {readDescOn ? '디스크립션 ON' : '디스크립션 OFF'} · {selectedCount > 0 ? `로어북 ${selectedCount}개 지정` : '로어북 자동'}
                                </span>
                                <span class="text-[11px] text-white/50 shrink-0">
                                    {showLoreSourceBox ? '접기 ▲' : '고르기 ▼'}
                                </span>
                            </button>

                            {#if showLoreSourceBox}
                                <div class="px-3 pb-3 pt-1 border-t border-white/10 flex flex-col gap-2 text-xs">
                                    <div class="flex flex-wrap items-center justify-between gap-2">
                                        <label class="flex items-center gap-1.5 cursor-pointer select-none">
                                            <input
                                                type="checkbox"
                                                checked={readDescOn}
                                                onchange={(e) => {
                                                    if (!selectedProfile) return
                                                    selectedProfile.readDescription = (e.currentTarget as HTMLInputElement).checked
                                                    scheduleIpariTownSave()
                                                }}
                                                class="accent-emerald-500"
                                            />
                                            <span class="text-white/90 font-medium">
                                                본편 디스크립션·성격 읽기 (최대 3,200자)
                                            </span>
                                        </label>

                                        {#if selectedCount > 0}
                                            <button
                                                type="button"
                                                class="px-2 py-0.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] text-amber-200"
                                                onclick={() => clearLoreSelection()}
                                            >
                                                로어북 선택 초기화 (자동으로)
                                            </button>
                                        {/if}
                                    </div>

                                    {#if selectableLoresForSelected.length > 0}
                                        <div class="flex flex-col gap-1.5">
                                            <div class="flex flex-wrap items-center justify-between gap-1.5">
                                                <span class="text-[11px] text-white/60">
                                                    읽을 로어북 항목 선택 (비워 두면 이름·상시 로어북 자동 읽기, 체크하면 선택한 항목만 전문 읽기)
                                                </span>
                                                <input
                                                    type="text"
                                                    bind:value={loreSearchQuery}
                                                    placeholder="로어북 검색…"
                                                    class="w-36 px-2 py-0.5 rounded-lg bg-[#141622] border border-white/15 text-[11px] text-white"
                                                />
                                            </div>
                                            <div class="max-h-40 overflow-y-auto flex flex-col gap-1 pr-1">
                                                {#each filteredSelectableLores as entry (entry.refId)}
                                                    {@const checked = Boolean(
                                                        selectedProfile.selectedLoreIds?.includes(entry.refId)
                                                    )}
                                                    <label
                                                        class="flex items-center justify-between gap-2 px-2 py-1 rounded-lg border cursor-pointer transition-colors {checked
                                                            ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-100'
                                                            : 'bg-[#141622]/80 border-white/8 text-white/75 hover:bg-white/5'}"
                                                    >
                                                        <span class="flex items-center gap-1.5 min-w-0">
                                                            <input
                                                                type="checkbox"
                                                                {checked}
                                                                onchange={() => toggleLoreSelection(entry.refId)}
                                                                class="accent-emerald-500 shrink-0"
                                                            />
                                                            <span class="truncate">{entry.label}</span>
                                                        </span>
                                                        <span class="text-[10px] text-white/45 shrink-0">
                                                            {entry.charLength.toLocaleString()}자
                                                        </span>
                                                    </label>
                                                {/each}
                                            </div>
                                        </div>
                                    {:else}
                                        <div class="text-[11px] text-white/45">
                                            이 봇에 선택할 수 있는 캐릭터 로어북 항목이 없어요.
                                        </div>
                                    {/if}
                                </div>
                            {/if}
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

                    <!-- 4 Chibi Pose Slots -->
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
                                    <div class="w-full flex items-center justify-between gap-1 text-xs font-semibold">
                                        <span>{p.label}</span>
                                        <div class="flex items-center gap-1">
                                            {#if prevAsset}
                                                <button
                                                    type="button"
                                                    disabled={Boolean(busyStatus)}
                                                    class="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white/10 hover:bg-amber-500/25 text-[10px] text-amber-200 disabled:opacity-40"
                                                    onclick={() => swapWithPreviousSprite(p.id)}
                                                    title="리롤 직전 도트와 맞바꾸기"
                                                >
                                                    <Undo2Icon size={10} />
                                                    <span>이전</span>
                                                </button>
                                            {/if}
                                            {#if savedAsset}
                                                <button
                                                    type="button"
                                                    disabled={Boolean(busyStatus)}
                                                    class="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-500/20 hover:bg-sky-500/35 text-[10px] text-sky-200 disabled:opacity-40"
                                                    onclick={() => void handleDownloadPosePng(p.id)}
                                                    title="투명 배경 PNG 원본 파일로 저장"
                                                >
                                                    <DownloadIcon size={10} />
                                                    <span>저장</span>
                                                </button>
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

                                    <div
                                        class="relative w-28 h-28 mx-auto rounded-xl border border-white/10 flex items-center justify-center overflow-hidden bg-[repeating-conic-gradient(#1c1f2e_0%_25%,#141622_0%_50%)] bg-[length:14px_14px]"
                                    >
                                        {#if previewUrl && savedAsset && !ipariTownStore.brokenAssetPaths[savedAsset]}
                                            <img
                                                src={previewUrl}
                                                alt={p.label}
                                                onerror={() => markIpariAssetBroken(savedAsset)}
                                                class="w-full h-full object-contain {isThisGenerating
                                                    ? 'opacity-40'
                                                    : ''}"
                                                style="image-rendering: pixelated;"
                                            />
                                        {:else if savedAsset && ipariTownStore.brokenAssetPaths[savedAsset]}
                                            <span class="px-2 text-center text-[10px] leading-tight text-amber-200/80">
                                                이전 버전 정리로 누락됨<br />[리롤]로 다시 뽑기
                                            </span>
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

                                    <div class="w-full flex gap-1.5">
                                        <label
                                            class="flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-white/10 hover:bg-white/18 text-[11px] font-medium cursor-pointer active:scale-95"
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

                                    <input
                                        type="text"
                                        value={poseOverride}
                                        placeholder={p.promptTags}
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
