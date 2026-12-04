<script lang="ts">
    // Plugin storage viewer, built in (replaces the "플러그인 스토리지 뷰어" plugin).
    // Lists keys instantly with their sizes; a value is only read when you open it (the plugin
    // read every value up front, which was slow with large values).
    import { CopyIcon, DownloadIcon, PencilIcon, RefreshCwIcon, Trash2Icon, UploadIcon, XIcon } from "@lucide/svelte";
    import BackLayer from "src/lib/UI/BackLayer.svelte";
    import { pluginStorage } from "src/ts/process/coldstorage.svelte";
    import { minirisuPanels } from "src/ts/gui/minirisuPanels.svelte";
    import { alertConfirm, alertError } from "src/ts/alert";
    import { downloadFile } from "src/ts/globalApi.svelte";
    import { selectSingleFile } from "src/ts/util";

    // Plugins see three stores. getLocalPluginStorage() is pluginStorage under a "safe_plugin_"
    // prefix, and safeLocalStorage is this device's localStorage under the same prefix.
    const PREFIX = 'safe_plugin_'
    type Tab = 'plugin' | 'pluginLocal' | 'local'
    const TABS: { id: Tab, label: string, api: string, desc: string }[] = [
        { id: 'plugin', label: '플러그인 저장소', api: 'pluginStorage', desc: '저장 데이터에 들어가요 · 백업·동기화에 같이 가요' },
        { id: 'pluginLocal', label: '플러그인 개인 칸', api: 'getLocalPluginStorage()', desc: '저장 데이터에 들어가요 · 백업에 같이 가요' },
        { id: 'local', label: '이 기기 전용', api: 'safeLocalStorage', desc: '이 폰에만 있어요 · 백업에 안 들어가요 (글자만)' },
    ]

    interface Row { key: string, size: number | null }

    let tab: Tab = $state('plugin')
    let rows: Row[] = $state([])
    let loading = $state(true)
    let search = $state('')
    let open: { key: string, value: string, isJson: boolean } | null = $state(null)
    let editing = $state(false)
    let draft = $state('')
    let toast = $state('')
    const say = (m: string) => { toast = m; setTimeout(() => { toast = '' }, 1800) }

    const fullKey = (key: string) => tab === 'plugin' ? key : PREFIX + key

    async function loadRows() {
        loading = true
        const current = tab
        try {
            let list: Row[] = []
            if (current === 'local') {
                for (let i = 0; i < localStorage.length; i++) {
                    const k = localStorage.key(i)
                    if (k?.startsWith(PREFIX)) list.push({ key: k.slice(PREFIX.length), size: localStorage.getItem(k)?.length ?? 0 })
                }
            } else {
                const all = await pluginStorage.describeKeys()
                list = all
                    .filter(r => current === 'plugin' ? !r.key.startsWith(PREFIX) : r.key.startsWith(PREFIX))
                    .map(r => current === 'plugin' ? r : { key: r.key.slice(PREFIX.length), size: r.size })
            }
            list.sort((a, b) => a.key.localeCompare(b.key))
            if (current === tab) rows = list
        } catch (e) {
            alertError(e)
            rows = []
        } finally {
            loading = false
        }
    }

    let shown = $derived(rows.filter(r => !search || r.key.toLowerCase().includes(search.toLowerCase())))

    function formatSize(chars: number | null) {
        if (chars === null) return '큰 값'
        const bytes = chars * 2
        if (bytes < 1024) return `${bytes}B`
        if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)}KB`
        return `${(bytes / 1048576).toFixed(1)}MB`
    }

    async function readValue(key: string): Promise<unknown> {
        if (tab === 'local') return localStorage.getItem(PREFIX + key)
        return await pluginStorage.getItem(fullKey(key))
    }

    async function openRow(row: Row) {
        const value = await readValue(row.key)
        const isJson = tab !== 'local' && typeof value !== 'string'
        let text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
        // A string that holds JSON is shown neatly too (many plugins store JSON text).
        if (typeof value === 'string') {
            try { text = JSON.stringify(JSON.parse(value), null, 2) } catch {}
        }
        open = { key: row.key, value: text ?? '', isJson }
        editing = false
    }

    async function saveEdit() {
        if (!open) return
        try {
            if (tab === 'local') {
                // Keep what the plugin expects: compact JSON text if it is JSON, the text otherwise.
                let text = draft
                try { text = JSON.stringify(JSON.parse(draft)) } catch {}
                localStorage.setItem(PREFIX + open.key, text)
            } else if (open.isJson) {
                await pluginStorage.setItem(fullKey(open.key), JSON.parse(draft))
            } else {
                let text = draft
                try { text = JSON.stringify(JSON.parse(draft)) } catch {}
                await pluginStorage.setItem(fullKey(open.key), text)
            }
            open = { ...open, value: draft }
            editing = false
            say('저장했어요')
            loadRows()
        } catch (e) {
            alertError(open.isJson ? `JSON 형식이 맞지 않아요: ${(e as Error).message}` : e)
        }
    }

    async function removeRow(key: string) {
        if (!(await alertConfirm(`"${key}" 키를 지울까요? 이 값을 쓰는 플러그인의 설정이 사라질 수 있어요.`))) return
        if (tab === 'local') localStorage.removeItem(PREFIX + key)
        else await pluginStorage.removeItem(fullKey(key))
        if (open?.key === key) open = null
        say('지웠어요')
        loadRows()
    }

    // ---- move all three stores to another device ----
    async function exportAll() {
        const out: Record<Tab, Record<string, unknown>> = { plugin: {}, pluginLocal: {}, local: {} }
        for (const key of await pluginStorage.keys()) {
            const value = await pluginStorage.getItem(key)
            if (key.startsWith(PREFIX)) out.pluginLocal[key.slice(PREFIX.length)] = value
            else out.plugin[key] = value
        }
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i)
            if (k?.startsWith(PREFIX)) out.local[k.slice(PREFIX.length)] = localStorage.getItem(k)
        }
        const d = new Date()
        await downloadFile(`MINIRisu_plugin_storage_${d.toLocaleDateString('sv')}.json`,
            JSON.stringify({ format: 'minirisu-plugin-storage', version: 1, date: d.toISOString(), stores: out }, null, 1))
        say('파일로 내보냈어요')
    }

    async function importAll() {
        const file = await selectSingleFile(['json'])
        if (!file) return
        let stores: Record<Tab, Record<string, unknown>>
        try {
            const parsed = JSON.parse(new TextDecoder().decode(file.data))
            if (parsed?.format !== 'minirisu-plugin-storage') throw new Error('형식이 달라요')
            stores = parsed.stores
        } catch (e) {
            alertError(`미니리스 플러그인 저장소 파일이 아니에요 (${(e as Error).message})`)
            return
        }
        const count = Object.values(stores).reduce((n, s) => n + Object.keys(s ?? {}).length, 0)
        if (!(await alertConfirm(`${count}개 키를 가져올게요. 같은 이름의 키는 파일 내용으로 바뀌어요. 계속할까요?`))) return
        for (const [key, value] of Object.entries(stores.plugin ?? {})) await pluginStorage.setItem(key, value)
        for (const [key, value] of Object.entries(stores.pluginLocal ?? {})) await pluginStorage.setItem(PREFIX + key, value)
        for (const [key, value] of Object.entries(stores.local ?? {})) localStorage.setItem(PREFIX + key, typeof value === 'string' ? value : JSON.stringify(value))
        say(`${count}개 키를 가져왔어요`)
        loadRows()
    }

    async function copyValue() {
        if (!open) return
        try { await navigator.clipboard.writeText(open.value); say('복사했어요') } catch { say('복사하지 못했어요') }
    }

    $effect(() => { tab; open = null; loadRows() })
</script>

{#if open}
    <BackLayer onback={() => { if (editing) editing = false; else open = null }} />
{/if}

<div class="fixed inset-0 z-[9990] flex flex-col bg-bgcolor text-textcolor">
    <div class="flex items-center gap-1 px-3 py-2 border-b border-darkborderc">
        <span class="grow font-semibold">플러그인 저장소</span>
        <button class="p-2 rounded-md hover:bg-selected" title="파일로 내보내기 (세 곳 모두)" aria-label="내보내기" onclick={exportAll}><DownloadIcon size={18} /></button>
        <button class="p-2 rounded-md hover:bg-selected" title="파일에서 가져오기" aria-label="가져오기" onclick={importAll}><UploadIcon size={18} /></button>
        <button class="p-2 rounded-md hover:bg-selected" aria-label="새로고침" onclick={loadRows}><RefreshCwIcon size={18} /></button>
        <button class="p-2 rounded-md hover:bg-selected" aria-label="닫기" onclick={() => { minirisuPanels.storageViewer = false }}><XIcon size={20} /></button>
    </div>
    <div class="flex gap-1 p-1 mx-3 mt-2 rounded-md bg-darkbg">
        {#each TABS as t}
            <button class="flex-1 py-1.5 rounded text-xs" class:bg-selected={tab === t.id} class:text-textcolor2={tab !== t.id} onclick={() => { tab = t.id }}>{t.label}</button>
        {/each}
    </div>
    <p class="mx-3 mt-1 text-[11px] text-textcolor2">{TABS.find(t => t.id === tab)?.api} · {TABS.find(t => t.id === tab)?.desc}</p>
    <input class="mx-3 mt-2 px-3 py-2 rounded-md bg-darkbg border border-darkborderc text-sm outline-hidden" placeholder="키 이름으로 찾기" bind:value={search} />
    <p class="mx-3 mt-1 text-xs text-textcolor2">{shown.length} / {rows.length}개</p>

    <div class="grow min-h-0 overflow-y-auto px-3 py-1">
        {#if loading}
            <p class="text-center text-textcolor2 text-sm py-10">불러오는 중…</p>
        {:else if shown.length === 0}
            <p class="text-center text-textcolor2 text-sm py-10">키가 없어요</p>
        {/if}
        {#each shown as row (row.key)}
            <div class="flex items-center gap-2 mb-1 px-2.5 py-2 rounded-md bg-darkbg border border-darkborderc">
                <button class="grow min-w-0 text-left text-sm font-mono break-all" onclick={() => openRow(row)}>{row.key}</button>
                <span class="text-[11px] text-textcolor2 whitespace-nowrap">{formatSize(row.size)}</span>
                <button class="p-1.5 rounded text-textcolor2 hover:text-red-400" aria-label="지우기" onclick={() => removeRow(row.key)}><Trash2Icon size={15} /></button>
            </div>
        {/each}
    </div>

    {#if open}
        <div class="absolute inset-0 z-10 flex flex-col bg-bgcolor">
            <div class="flex items-center gap-1 px-3 py-2 border-b border-darkborderc">
                <span class="grow min-w-0 font-mono text-sm break-all">{open.key}</span>
                {#if !editing}
                    <button class="p-2 rounded-md hover:bg-selected" aria-label="복사" onclick={copyValue}><CopyIcon size={18} /></button>
                    <button class="p-2 rounded-md hover:bg-selected" aria-label="고치기" onclick={() => { draft = open.value; editing = true }}><PencilIcon size={18} /></button>
                {/if}
                <button class="p-2 rounded-md hover:bg-selected" aria-label="닫기" onclick={() => { if (editing) editing = false; else open = null }}><XIcon size={20} /></button>
            </div>
            <p class="px-3 pt-1 text-[11px] text-textcolor2">{open.value.length.toLocaleString()}자 · {open.isJson ? 'JSON 값' : '글자 값'}</p>
            {#if editing}
                <textarea class="grow m-3 p-3 rounded-md bg-darkbg border border-darkborderc font-mono text-xs outline-hidden resize-none" bind:value={draft} spellcheck="false"></textarea>
                <div class="flex gap-2 px-3 pb-3">
                    <button class="flex-1 py-2 rounded-md border border-darkborderc" onclick={() => { editing = false }}>취소</button>
                    <button class="flex-1 py-2 rounded-md bg-selected font-semibold" onclick={saveEdit}>저장</button>
                </div>
            {:else}
                <pre class="grow m-3 p-3 rounded-md bg-darkbg border border-darkborderc font-mono text-xs whitespace-pre-wrap break-all overflow-y-auto">{open.value}</pre>
            {/if}
        </div>
    {/if}

    {#if toast}
        <div class="absolute left-1/2 bottom-6 -translate-x-1/2 z-20 px-4 py-2 rounded-md bg-bgcolor border border-borderc text-sm shadow-lg pointer-events-none">{toast}</div>
    {/if}
</div>
