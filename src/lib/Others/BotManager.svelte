<script lang="ts">
    // Bot manager window (logic in src/ts/botManager.svelte.ts). One list with filters
    // (전체 / 변경됨 / 휴지통); pick bots, then act on them from the bar at the bottom.
    // Library-wide jobs (all-chat backup, restore, personas, history) are in the ⋯ menu.
    import {
        ArchiveRestoreIcon, SquareCheckIcon, EllipsisVerticalIcon, Grid2X2Icon, HistoryIcon, ImageIcon,
        ListIcon, MessageSquareTextIcon, PackageIcon, StickyNoteIcon, Trash2Icon, UndoIcon, UserRoundIcon,
        XIcon, FlagIcon, DownloadIcon, UploadIcon, ZapIcon
    } from "@lucide/svelte";
    import { onMount } from "svelte";
    import BackLayer from "src/lib/UI/BackLayer.svelte";
    import { DBState, selectedCharID } from "src/ts/stores.svelte";
    import { getCharImage } from "src/ts/characters";
    import { alertConfirm, alertSelect } from "src/ts/alert";
    import { selectMultipleFile, selectSingleFile } from "src/ts/util";
    import { minirisuPanels } from "src/ts/gui/minirisuPanels.svelte";
    import { autoLoadMore } from "src/ts/gui/infiniteScrollAction";
    import {
        activeBots, backupAssetsOnly, backupCharx, backupChats, backupPersonas, botKey, botManager, botName, changeType,
        clearHistory, cropThumbnail, deleteForever, lastChatTime, loadBotManagerState, markCheckpointNow, moveToTrash,
        restoreChatBackups, restoreFromTrash, restorePersonas, setMemo, setThumb, TRASH_KEEP_DAYS, type Bot
    } from "src/ts/botManager.svelte";

    type Filter = 'all' | 'changed' | 'trash'
    const VIEW_KEY = 'minirisu_bot_manager_view'
    const PAGE = 60

    let filter: Filter = $state('all')
    let search = $state('')
    let sort: 'newest' | 'oldest' | 'name' | 'lastChat' = $state('lastChat')
    let view: 'grid' | 'list' = $state(localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid')
    let selected: Set<string> = $state(new Set())
    let limit = $state(PAGE)
    let menuOpen = $state(false)
    let historyOpen = $state(false)
    let itemSheet: { bot: Bot, index: number } | null = $state(null)
    let memoDraft = $state('')
    let ready = $state(false)

    const rel = (t: number) => {
        if (!t) return ''
        const m = Math.floor((Date.now() - t) / 60000)
        if (m < 1) return '방금'
        if (m < 60) return `${m}분 전`
        if (m < 1440) return `${Math.floor(m / 60)}시간 전`
        if (m < 43200) return `${Math.floor(m / 1440)}일 전`
        return new Date(t).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' })
    }

    // Everything the list needs, worked out once per change of the bots.
    let items = $derived(DBState.db.characters.map((bot, index) => ({
        bot, index, key: botKey(bot, index), name: botName(bot, index),
        trashed: !!bot.trashTime, change: changeType(bot, index), chats: bot.chats?.length ?? 0,
        last: lastChatTime(bot),
    })))
    let counts = $derived({
        all: items.filter(i => !i.trashed).length,
        changed: items.filter(i => i.change).length,
        trash: items.filter(i => i.trashed).length,
    })
    let filtered = $derived.by(() => {
        const q = search.trim().toLowerCase()
        const list = items.filter(i =>
            (filter === 'trash' ? i.trashed : !i.trashed) &&
            (filter !== 'changed' || i.change) &&
            (!q || i.name.toLowerCase().includes(q) || (botManager.memos[i.bot.chaId] ?? '').toLowerCase().includes(q)))
        if (sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name))
        else if (sort === 'oldest') list.sort((a, b) => a.index - b.index)
        else if (sort === 'newest') list.sort((a, b) => b.index - a.index)
        else list.sort((a, b) => b.last - a.last)
        return list
    })
    let picked = $derived(items.filter(i => selected.has(i.key)).map(i => ({ bot: i.bot, index: i.index })))

    function toggle(key: string) {
        selected.has(key) ? selected.delete(key) : selected.add(key)
        selected = new Set(selected)
    }
    function setFilter(f: Filter) { filter = f; selected = new Set(); limit = PAGE }
    const selectAllShown = () => { selected = new Set(filtered.map(i => i.key)) }

    // ---- thumbnails, loaded when a card comes into view ----
    function thumb(node: HTMLElement, src: { image: string, custom: string | undefined }) {
        let current = src
        const show = async () => {
            const url = current.custom || (current.image ? await getCharImage(current.image, 'plain') : '')
            const img = node.querySelector('img')
            if (img && url) { img.src = url; img.hidden = false }
        }
        const io = new IntersectionObserver(entries => {
            if (entries.some(e => e.isIntersecting)) { io.disconnect(); show() }
        }, { rootMargin: '200px' })
        io.observe(node)
        return {
            update(next: typeof src) { current = next; if (node.querySelector('img')?.src) show() },
            destroy() { io.disconnect() },
        }
    }

    // ---- actions ----
    async function charx() {
        const pick = parseInt(await alertSelect(['채팅·에셋 모두 넣기', '에셋 빼고 (메인 그림·채팅만)', '취소']))
        if (pick === 0 || pick === 1) await backupCharx(picked, pick === 0)
    }
    async function trash() {
        if (!(await alertConfirm(`${picked.length}개 봇을 휴지통으로 옮길까요?\n휴지통은 ${TRASH_KEEP_DAYS}일이 지나면 리스가 자동으로 비워요.`))) return
        await moveToTrash(picked); selected = new Set()
    }
    async function untrash() { await restoreFromTrash(picked); selected = new Set() }
    async function purge() { await deleteForever(picked); selected = new Set() }

    async function menu(action: string) {
        menuOpen = false
        if (action === 'all') await backupChats(activeBots(), 'all')
        else if (action === 'changed') await backupChats(items.filter(i => i.change).map(i => ({ bot: i.bot, index: i.index })), 'merge')
        else if (action === 'restore') {
            const files = await selectMultipleFile(['json', 'zip', 'charx'])
            if (files?.length) await restoreChatBackups(files)
        }
        else if (action === 'checkpoint') {
            if (await alertConfirm('지금 상태를 백업 기준점으로 삼을까요? (파일은 안 받아요)')) await markCheckpointNow()
        }
        else if (action === 'personaBackup') await backupPersonas()
        else if (action === 'personaRestore') {
            const file = await selectSingleFile(['zip'])
            if (file) await restorePersonas(file)
        }
        else if (action === 'history') historyOpen = true
    }

    function openItem(item: { bot: Bot, index: number }) {
        itemSheet = item
        memoDraft = botManager.memos[item.bot.chaId] ?? ''
    }
    async function pickThumb() {
        if (!itemSheet) return
        const file = await selectSingleFile(['png', 'jpg', 'jpeg', 'webp', 'gif'])
        if (!file) return
        await setThumb(itemSheet.bot, await cropThumbnail(new Blob([file.data as BlobPart])))
    }
    function openChat() {
        if (!itemSheet) return
        selectedCharID.set(itemSheet.index)
        minirisuPanels.botManager = false
    }

    onMount(async () => {
        await loadBotManagerState()
        ready = true
    })
</script>

{#if itemSheet}
    <BackLayer onback={() => { itemSheet = null }} />
{/if}
{#if menuOpen}
    <BackLayer onback={() => { menuOpen = false }} />
{/if}
{#if historyOpen}
    <BackLayer onback={() => { historyOpen = false }} />
{/if}

<div class="fixed inset-0 z-[9990] flex flex-col bg-bgcolor text-textcolor">
    <!-- header -->
    <div class="flex items-center gap-1 px-3 py-2 border-b border-darkborderc">
        <span class="grow font-semibold">봇 관리</span>
        <button class="p-2 rounded-md hover:bg-selected" aria-label="전체 작업" onclick={() => { menuOpen = true }}><EllipsisVerticalIcon size={20} /></button>
        <button class="p-2 rounded-md hover:bg-selected" aria-label="닫기" onclick={() => { minirisuPanels.botManager = false }}><XIcon size={20} /></button>
    </div>

    <div class="px-3 pt-2 text-xs text-textcolor2">
        {#if botManager.checkpoint}
            마지막 백업 기준점 {new Date(botManager.checkpoint.timestamp).toLocaleString('ko-KR')} · 그 뒤 바뀐 봇 <b class="text-textcolor">{counts.changed}개</b>
        {:else}
            아직 백업 기준점이 없어요. ⋯ → "모든 봇 채팅 백업"을 하면 생겨요.
        {/if}
    </div>

    <!-- search, sort, view -->
    <div class="flex gap-1.5 px-3 pt-2">
        <input class="grow min-w-0 px-3 py-2 rounded-md bg-darkbg border border-darkborderc text-sm outline-hidden" placeholder="이름이나 메모로 찾기" bind:value={search} oninput={() => { limit = PAGE }} />
        <select class="px-2 rounded-md bg-darkbg border border-darkborderc text-sm" bind:value={sort}>
            <option value="lastChat">최근 대화순</option>
            <option value="newest">최근 추가순</option>
            <option value="oldest">오래된순</option>
            <option value="name">이름순</option>
        </select>
        <button class="px-2.5 rounded-md bg-darkbg border border-darkborderc" aria-label="보기 바꾸기"
            onclick={() => { view = view === 'grid' ? 'list' : 'grid'; localStorage.setItem(VIEW_KEY, view) }}>
            {#if view === 'grid'}<ListIcon size={18} />{:else}<Grid2X2Icon size={18} />{/if}
        </button>
    </div>

    <!-- filters -->
    <div class="flex gap-1.5 px-3 pt-2 text-sm">
        <button class="px-3 py-1 rounded-full border border-darkborderc" class:bg-selected={filter === 'all'} onclick={() => setFilter('all')}>전체 {counts.all}</button>
        <button class="px-3 py-1 rounded-full border border-darkborderc flex items-center gap-1" class:bg-selected={filter === 'changed'} onclick={() => setFilter('changed')}><ZapIcon size={13} />변경됨 {counts.changed}</button>
        <button class="px-3 py-1 rounded-full border border-darkborderc flex items-center gap-1" class:bg-selected={filter === 'trash'} onclick={() => setFilter('trash')}><Trash2Icon size={13} />휴지통 {counts.trash}</button>
    </div>
    {#if filter === 'trash'}
        <p class="px-3 pt-1 text-[11px] text-textcolor2">휴지통에 넣은 지 {TRASH_KEEP_DAYS}일이 지난 봇은 리스가 켜질 때 자동으로 지워요.</p>
    {/if}

    <!-- list -->
    <div class="grow min-h-0 overflow-y-auto px-3 py-2">
        {#if !ready}
            <p class="text-center text-textcolor2 text-sm py-10">불러오는 중…</p>
        {:else if filtered.length === 0}
            <p class="text-center text-textcolor2 text-sm py-10">{filter === 'trash' ? '휴지통이 비어 있어요' : '봇이 없어요'}</p>
        {/if}
        <div class={view === 'grid' ? 'grid grid-cols-3 gap-2' : 'flex flex-col gap-1'}>
            {#each filtered.slice(0, limit) as item (item.key)}
                {@const memo = botManager.memos[item.bot.chaId]}
                <div class="relative rounded-lg border bg-darkbg overflow-hidden"
                    class:border-borderc={selected.has(item.key)} class:border-darkborderc={!selected.has(item.key)}
                    class:ring-2={selected.has(item.key)} class:ring-borderc={selected.has(item.key)}>
                    <button class="w-full text-left {view === 'grid' ? 'flex flex-col' : 'flex items-center gap-2 p-2'}" onclick={() => toggle(item.key)}>
                        {#if view === 'grid'}
                            <div class="aspect-[3/4] bg-bgcolor flex items-center justify-center text-textcolor2" use:thumb={{ image: item.bot.image, custom: botManager.thumbs[item.bot.chaId] }}>
                                <img alt="" hidden class="w-full h-full object-cover" />
                                <UserRoundIcon size={28} />
                            </div>
                        {/if}
                        <div class="{view === 'grid' ? 'px-1.5 py-1' : 'grow min-w-0'}">
                            <div class="text-xs font-semibold truncate">{item.name}</div>
                            <div class="text-[10px] text-textcolor2 truncate">
                                💬{item.chats}{item.last ? ` · ${rel(item.last)}` : ''}{item.trashed ? ` · 🗑 ${rel(item.bot.trashTime)}` : ''}
                            </div>
                            {#if memo && view === 'list'}<div class="text-[10px] text-textcolor2 truncate">📝 {memo}</div>{/if}
                        </div>
                    </button>
                    {#if item.change}
                        <span class="absolute top-1 left-1 text-[10px] px-1.5 rounded bg-yellow-500 text-black font-semibold">{item.change === 'new' ? '새 봇' : '바뀜'}</span>
                    {/if}
                    {#if selected.has(item.key)}
                        <span class="absolute top-1 right-8 w-5 h-5 rounded-full bg-selected border border-borderc flex items-center justify-center text-[11px]">✓</span>
                    {/if}
                    <button class="absolute top-0.5 right-0.5 p-1 rounded-md bg-bgcolor/70" aria-label="메모·썸네일" onclick={() => openItem(item)}>
                        {#if memo}<StickyNoteIcon size={15} />{:else}<EllipsisVerticalIcon size={15} />{/if}
                    </button>
                </div>
            {/each}
        </div>
        {#if filtered.length > limit}
            <button
                class="w-full mt-2 py-2 rounded-md border border-darkborderc text-sm text-textcolor2"
                use:autoLoadMore={{
                    hasMore: filtered.length > limit,
                    onLoadMore: () => { limit += PAGE },
                }}
                onclick={() => { limit += PAGE }}
            >
                스크롤 시 자동 로딩 ({Math.min(limit, filtered.length)}/{filtered.length})
            </button>
        {/if}
    </div>

    <!-- action bar -->
    <div class="border-t border-darkborderc px-2 py-2">
        <div class="flex items-center gap-2 px-1 pb-1.5 text-xs text-textcolor2">
            <span>{selected.size}개 고름</span>
            <button class="ml-auto flex items-center gap-1" onclick={selectAllShown}><SquareCheckIcon size={14} />보이는 것 모두</button>
            {#if selected.size}<button onclick={() => { selected = new Set() }}>고르기 풀기</button>{/if}
        </div>
        {#if filter === 'trash'}
            <div class="grid grid-cols-2 gap-2">
                <button class="bm-act" disabled={!selected.size} onclick={untrash}><UndoIcon size={16} />되살리기</button>
                <button class="bm-act text-red-400" disabled={!selected.size} onclick={purge}><Trash2Icon size={16} />영구 삭제</button>
            </div>
        {:else}
            <div class="grid grid-cols-4 gap-1.5">
                <button class="bm-act" disabled={!selected.size} onclick={() => backupChats(picked)}><MessageSquareTextIcon size={16} />채팅</button>
                <button class="bm-act" disabled={!selected.size} onclick={charx}><PackageIcon size={16} />CHARX</button>
                <button class="bm-act" disabled={!selected.size} onclick={() => backupAssetsOnly(picked)}><ImageIcon size={16} />에셋만</button>
                <button class="bm-act text-red-400" disabled={!selected.size} onclick={trash}><Trash2Icon size={16} />휴지통</button>
            </div>
        {/if}
    </div>

    <!-- whole-library menu -->
    {#if menuOpen}
        <button class="absolute inset-0 bg-black/40" aria-label="닫기" onclick={() => { menuOpen = false }}></button>
        <div class="absolute left-0 right-0 bottom-0 rounded-t-xl bg-bgcolor border-t border-darkborderc p-2 pb-4 flex flex-col">
            <p class="px-2 py-1 text-xs text-textcolor2">채팅 백업</p>
            <button class="bm-row" onclick={() => menu('all')}><DownloadIcon size={18} /><span>모든 봇 채팅 백업 <small>· 기준점도 지금으로</small></span></button>
            <button class="bm-row" disabled={!counts.changed} onclick={() => menu('changed')}><ZapIcon size={18} /><span>바뀐 봇만 채팅 백업 ({counts.changed}개)</span></button>
            <button class="bm-row" onclick={() => menu('restore')}><ArchiveRestoreIcon size={18} /><span>채팅 백업 되살리기 <small>· json/zip/charx 여러 개 가능</small></span></button>
            <button class="bm-row" onclick={() => menu('checkpoint')}><FlagIcon size={18} /><span>지금을 백업 기준점으로</span></button>
            <p class="px-2 py-1 mt-1 text-xs text-textcolor2">페르소나</p>
            <button class="bm-row" onclick={() => menu('personaBackup')}><UploadIcon size={18} /><span>모든 페르소나 백업 <small>· 프로필 그림 포함</small></span></button>
            <button class="bm-row" onclick={() => menu('personaRestore')}><ArchiveRestoreIcon size={18} /><span>페르소나 되살리기 <small>· 없는 것만 더해요</small></span></button>
            <p class="px-2 py-1 mt-1 text-xs text-textcolor2">기록</p>
            <button class="bm-row" onclick={() => menu('history')}><HistoryIcon size={18} /><span>변경 기록 ({botManager.history.length})</span></button>
        </div>
    {/if}

    <!-- one bot: memo, thumbnail, open -->
    {#if itemSheet}
        <button class="absolute inset-0 bg-black/40" aria-label="닫기" onclick={() => { itemSheet = null }}></button>
        <div class="absolute left-0 right-0 bottom-0 rounded-t-xl bg-bgcolor border-t border-darkborderc p-3 flex flex-col gap-2">
            <div class="font-semibold">{botName(itemSheet.bot, itemSheet.index)}</div>
            <textarea class="min-h-24 p-2 rounded-md bg-darkbg border border-darkborderc text-sm outline-hidden" placeholder="이 봇에 대한 메모" bind:value={memoDraft}></textarea>
            <div class="grid grid-cols-2 gap-2">
                <button class="bm-act" onclick={async () => { await setMemo(itemSheet.bot, memoDraft); itemSheet = null }}>메모 저장</button>
                <button class="bm-act" onclick={pickThumb}><ImageIcon size={16} />목록 썸네일 바꾸기</button>
                {#if botManager.thumbs[itemSheet.bot.chaId]}
                    <button class="bm-act" onclick={() => setThumb(itemSheet.bot, null)}>썸네일 원래대로</button>
                {/if}
                {#if !itemSheet.bot.trashTime}
                    <button class="bm-act" onclick={openChat}><MessageSquareTextIcon size={16} />채팅 열기</button>
                {/if}
            </div>
        </div>
    {/if}

    <!-- change history -->
    {#if historyOpen}
        <div class="absolute inset-0 z-10 flex flex-col bg-bgcolor">
            <div class="flex items-center gap-1 px-3 py-2 border-b border-darkborderc">
                <span class="grow font-semibold">변경 기록</span>
                <button class="px-2 py-1 text-xs rounded-md border border-darkborderc" onclick={async () => { if (await alertConfirm('변경 기록을 지울까요?')) clearHistory() }}>지우기</button>
                <button class="p-2 rounded-md hover:bg-selected" aria-label="닫기" onclick={() => { historyOpen = false }}><XIcon size={20} /></button>
            </div>
            <p class="px-3 pt-1 text-[11px] text-textcolor2">봇 관리를 열 때마다 지난번과 달라진 점을 적어요 (최대 200개)</p>
            <div class="grow overflow-y-auto px-3 py-2">
                {#if botManager.history.length === 0}<p class="text-center text-textcolor2 text-sm py-10">기록이 없어요</p>{/if}
                {#each botManager.history as h}
                    <div class="mb-1.5 p-2 rounded-md bg-darkbg border border-darkborderc">
                        <div class="flex text-sm"><span class="grow font-semibold">{h.type === 'import' ? '➕' : h.type === 'delete' ? '🔥' : '📝'} {h.charName}</span><span class="text-[11px] text-textcolor2">{new Date(h.timestamp).toLocaleString('ko-KR')}</span></div>
                        <div class="flex flex-wrap gap-1 mt-1">{#each h.details as d}<span class="text-[11px] px-1.5 rounded bg-bgcolor border border-darkborderc">{d}</span>{/each}</div>
                    </div>
                {/each}
            </div>
        </div>
    {/if}

    {#if botManager.busy}
        <div class="absolute inset-0 z-20 bg-black/50 flex items-center justify-center">
            <div class="px-5 py-4 rounded-lg bg-bgcolor border border-borderc text-sm min-w-56 text-center">
                <div>{botManager.busy}…</div>
                {#if botManager.progress !== null}
                    <div class="mt-2 h-1.5 rounded bg-darkbg overflow-hidden"><div class="h-full bg-textcolor2" style:width="{botManager.progress}%"></div></div>
                {/if}
            </div>
        </div>
    {/if}
</div>

<style>
    .bm-act {
        display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px;
        padding: 8px 4px; border-radius: 8px; font-size: 12px;
        background: var(--risu-theme-darkbutton); border: 1px solid var(--risu-theme-darkborderc);
    }
    .bm-act:disabled { opacity: 0.4; }
    .bm-row {
        display: flex; align-items: center; gap: 10px; padding: 10px 8px; border-radius: 8px; text-align: left; font-size: 14px;
    }
    .bm-row:hover { background: var(--risu-theme-selected); }
    .bm-row:disabled { opacity: 0.4; }
    .bm-row small { color: var(--risu-theme-textcolor2); }
</style>
