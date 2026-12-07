<script lang="ts">
    import { PlusIcon, TrashIcon, LinkIcon, CodeXmlIcon, PowerIcon, PowerOffIcon, DownloadIcon, ArchiveIcon, ArchiveRestoreIcon, RefreshCwIcon, KeyRoundIcon, GlobeIcon, CheckIcon } from "@lucide/svelte";
    import { language } from "src/lang";
    import { alertConfirm, alertError, alertMd, alertSelect, alertToast } from "src/ts/alert";
    import { TriangleAlert } from '@lucide/svelte';

    import { DBState, hotReloading } from "src/ts/stores.svelte";
    import { importPlugin, loadPlugins } from "src/ts/plugins/plugins.svelte";
    import {
        fetchPluginChangelog,
        getEffectivePluginSourceUrl,
        getSavedGitHubToken,
        hasSavedGitHubToken,
        installPluginFromUrl,
        resolvePluginSource,
        setPluginSourceUrl,
        setSavedGitHubToken,
        updateExistingPluginFromSource,
        type PluginCommitEntry,
    } from "src/ts/plugins/pluginUpdater";
    import TextInput from "src/lib/UI/GUI/TextInput.svelte";
    import NumberInput from "src/lib/UI/GUI/NumberInput.svelte";
    import SelectInput from "src/lib/UI/GUI/SelectInput.svelte";
    import OptionInput from "src/lib/UI/GUI/OptionInput.svelte";
    import CheckInput from "src/lib/UI/GUI/CheckInput.svelte";
    import TextAreaInput from "src/lib/UI/GUI/TextAreaInput.svelte";
    import { hotReloadPluginFiles } from "src/ts/plugins/apiV3/developMode";
    import { backupAllPlugins, exportPlugin, restorePluginBackup } from "src/ts/plugins/pluginBackup";

    let showParams = $state<number[]>([])
    let editingUrlIdx = $state<number | null>(null)
    let editingUrlDraft = $state('')
    let updatingIdx = $state<number | null>(null)
    let updatingAll = $state(false)
    let updateNotice = $state<{ ok: boolean; text: string; details?: Array<{ label: string; commits: PluginCommitEntry[] }> } | null>(null)

    let openLogIdx = $state<number | null>(null)
    let logLoading = $state(false)
    let logEntriesMap = $state<Record<string, { entries: PluginCommitEntry[]; error?: string }>>({})

    function formatCommitDate(iso: string): string {
        if (!iso) return ''
        const d = new Date(iso)
        if (Number.isNaN(d.getTime())) return iso
        const m = String(d.getMonth() + 1).padStart(2, '0')
        const day = String(d.getDate()).padStart(2, '0')
        const hh = String(d.getHours()).padStart(2, '0')
        const mm = String(d.getMinutes()).padStart(2, '0')
        return `${m}/${day} ${hh}:${mm}`
    }

    async function toggleChangelogForPlugin(idx: number, e: MouseEvent) {
        e.stopPropagation()
        if (openLogIdx === idx) {
            openLogIdx = null
            return
        }
        const plugin = DBState.db.plugins?.[idx]
        if (!plugin) return
        const url = getEffectivePluginSourceUrl(plugin)
        if (!url) return
        openLogIdx = idx
        logLoading = true
        try {
            const res = await fetchPluginChangelog(plugin.name, url, { fallbackCode: plugin.script })
            logEntriesMap = { ...logEntriesMap, [plugin.name]: { entries: res.entries, error: res.error } }
        } finally {
            logLoading = false
        }
    }

    let showInstallUrlBox = $state(false)
    let installUrlDraft = $state('')
    let installingUrl = $state(false)

    let showTokenBox = $state(false)
    let tokenSaved = $state(hasSavedGitHubToken())
    let tokenDraft = $state('')

    function flashNotice(ok: boolean, text: string, details?: Array<{ label: string; commits: PluginCommitEntry[] }>) {
        updateNotice = { ok, text, details }
    }

    function toggleEditSourceUrl(idx: number, e: MouseEvent) {
        e.stopPropagation()
        if (editingUrlIdx === idx) {
            editingUrlIdx = null
            return
        }
        const plugin = DBState.db.plugins?.[idx]
        editingUrlDraft = plugin ? getEffectivePluginSourceUrl(plugin) : ''
        editingUrlIdx = idx
    }

    function saveSourceUrlForPlugin(idx: number) {
        const trimmed = editingUrlDraft.trim()
        if (trimmed && !resolvePluginSource(trimmed)) {
            alertError('올바른 GitHub 주소(또는 owner/repo:파일.js)나 https:// 주소를 입력해 주세요.')
            return
        }
        setPluginSourceUrl(idx, trimmed)
        editingUrlIdx = null
        flashNotice(true, trimmed ? '업데이트 주소를 저장했어요.' : '업데이트 주소를 비웠어요.')
    }

    async function handleOneClickUpdate(idx: number, e: MouseEvent) {
        e.stopPropagation()
        if (updatingIdx !== null || updatingAll) return
        updatingIdx = idx
        try {
            const res = await updateExistingPluginFromSource(idx)
            const msg = res.changed
                ? `업데이트 완료: ${res.previousDisplayName} → ${res.newDisplayName}`
                : `이미 최신 버전이에요: ${res.newDisplayName}`
            flashNotice(true, msg, res.appliedCommits.length > 0 ? [{ label: res.newDisplayName, commits: res.appliedCommits }] : undefined)
            alertToast(res.changed ? `업데이트 완료: ${res.newDisplayName}` : msg)
        } catch (err: any) {
            const msg = err?.message ?? String(err)
            flashNotice(false, msg)
            alertError(msg)
        } finally {
            updatingIdx = null
        }
    }

    async function handleUpdateAllLinked() {
        if (updatingIdx !== null || updatingAll) return
        const plugins = DBState.db.plugins ?? []
        const targets = plugins
            .map((p, idx) => ({ idx, url: getEffectivePluginSourceUrl(p) }))
            .filter((t) => Boolean(t.url))
        if (targets.length === 0) return

        updatingAll = true
        let updatedCount = 0
        let sameCount = 0
        const failedNames: string[] = []
        const updatedLabels: string[] = []
        const updatedDetails: Array<{ label: string; commits: PluginCommitEntry[] }> = []

        try {
            for (const t of targets) {
                updatingIdx = t.idx
                try {
                    const res = await updateExistingPluginFromSource(t.idx, t.url, { skipReload: true })
                    if (res.changed) {
                        updatedCount++
                        updatedLabels.push(res.newDisplayName)
                        if (res.appliedCommits.length > 0) {
                            updatedDetails.push({ label: res.newDisplayName, commits: res.appliedCommits })
                        }
                    } else {
                        sameCount++
                    }
                } catch {
                    const p = DBState.db.plugins?.[t.idx]
                    failedNames.push(p?.displayName || p?.name || `#${t.idx + 1}`)
                }
            }
            if (updatedCount > 0) {
                await loadPlugins()
            }
            const summary = updatedCount > 0
                ? `새로 바뀜 ${updatedCount}개 (${updatedLabels.join(', ')}) · 최신 유지 ${sameCount}개`
                : `모두 최신 버전이에요 (${sameCount}개 확인)`
            if (failedNames.length > 0) {
                flashNotice(false, `${summary} · 실패: ${failedNames.join(', ')}`, updatedDetails)
            } else {
                flashNotice(true, summary, updatedDetails)
                alertToast(summary)
            }
        } finally {
            updatingIdx = null
            updatingAll = false
        }
    }

    async function handleInstallFromUrl() {
        const url = installUrlDraft.trim()
        if (!url || installingUrl) return
        installingUrl = true
        try {
            const res = await installPluginFromUrl(url, {
                confirmOverwrite: (name) => alertConfirm(`이미 설치된 "${name}" 플러그인을 새 파일로 교체할까요? (기존 설정값은 유지됩니다)`),
            })
            const label = res.plugin.displayName || res.plugin.name
            const msg = res.replaced ? `업데이트 설치 완료: ${label}` : `새 플러그인 설치 완료: ${label}`
            installUrlDraft = ''
            showInstallUrlBox = false
            flashNotice(true, msg)
            alertToast(msg)
        } catch (err: any) {
            const msg = err?.message ?? String(err)
            if (msg !== '설치를 취소했어요.') {
                flashNotice(false, msg)
                alertError(msg)
            }
        } finally {
            installingUrl = false
        }
    }

    function handleSaveToken() {
        setSavedGitHubToken(tokenDraft)
        tokenSaved = hasSavedGitHubToken()
        tokenDraft = ''
        showTokenBox = false
        flashNotice(true, tokenSaved ? 'GitHub 읽기 토큰을 이 기기에만 안전하게 저장했어요.' : '저장된 GitHub 토큰을 지웠어요.')
    }

    function handleClearToken() {
        setSavedGitHubToken('')
        tokenSaved = false
        tokenDraft = ''
        flashNotice(true, '저장된 GitHub 토큰을 지웠어요.')
    }
</script>

<h2 class="mb-2 text-2xl font-bold mt-2">{language.plugin}</h2>

<span class="text-draculared text-xs mb-3">{language.pluginWarn}</span>

{#if updateNotice}
    <div class="mb-3 px-3 py-2.5 text-xs flex flex-col gap-2 border-l-2 {updateNotice.ok ? 'bg-emerald-950/35 border-emerald-400 text-emerald-200' : 'bg-red-950/35 border-red-400 text-red-200'}">
        <div class="flex items-center justify-between gap-2">
            <span class="leading-relaxed font-semibold">{updateNotice.text}</span>
            <button type="button" class="opacity-70 hover:opacity-100 px-1 shrink-0" onclick={() => { updateNotice = null }}>✕</button>
        </div>
        {#if updateNotice.details && updateNotice.details.length > 0}
            <div class="flex flex-col gap-1.5 pt-1 border-t border-white/10 text-textcolor">
                {#each updateNotice.details as det}
                    <div class="font-semibold text-[11.5px]">{det.label}</div>
                    {#each det.commits.slice(0, 3) as c}
                        <div class="pl-2.5 border-l border-emerald-400/50 text-[11px] text-textcolor2">
                            <span class="text-textcolor">{c.title}</span>
                            {#if c.shortSha}<span class="opacity-60 ml-1 font-mono">({c.shortSha})</span>{/if}
                        </div>
                    {/each}
                {/each}
            </div>
        {/if}
    </div>
{/if}

<div class="border-solid border-darkborderc p-2 flex flex-col border-1 risu-panel risu-list risu-plugin-list">
    {#if !DBState.db.plugins || DBState.db.plugins?.length === 0}
        <span class="text-textcolor2">{language.noPlugins}</span>
    {/if}
    {#each DBState.db.plugins as plugin, i}
        {@const effectiveSourceUrl = getEffectivePluginSourceUrl(plugin)}
        {#if i!==0}
        <div
            class="border-darkborderc mt-2 mb-2 w-full border-solid border-b-1 seperator"
        ></div>
        {/if}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <div class="flex gap-2 risu-list-row" aria-labelledby="show-params" role='button' tabindex="0" onclick={() => {
            if(showParams.includes(i)){
                showParams.splice(showParams.indexOf(i),1)
            }
            else{
                showParams.push(i)
            }
        }}>
            <div class="font-bold grow">
                <span>
                    {plugin.displayName ?? plugin.name}
                </span>
                {#if hotReloading.includes(plugin.name)}
                    <span class="text-sm rounded bg-amber-700 ml-2 px-2 py-1 text-white">
                        Hot
                    </span>
                {/if}
            </div>
            {#if plugin.version === 2 || plugin.version === "2.1"}
                <button class="text-yellow-400 hover:gray-200 cursor-pointer" onclick={() => {
                    alertMd(language.pluginV2Warning);
                }} >
                    <TriangleAlert />
                </button>
            {/if}

            {#if effectiveSourceUrl}
                <button
                    type="button"
                    class="px-2 py-1 text-xs font-semibold text-textcolor2 hover:text-textcolor cursor-pointer shrink-0 {openLogIdx === i ? 'text-sky-300 underline underline-offset-4' : ''}"
                    title="최근 변경 내역(커밋 로그) 보기"
                    onclick={(e) => toggleChangelogForPlugin(i, e)}
                >
                    로그
                </button>
                <button
                    type="button"
                    class="px-2 py-1 rounded text-xs font-semibold flex items-center gap-1 border border-sky-500/40 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25 cursor-pointer shrink-0 disabled:opacity-50"
                    title="GitHub 최신 버전으로 바로 업데이트"
                    disabled={updatingIdx !== null || updatingAll}
                    onclick={(e) => handleOneClickUpdate(i, e)}
                >
                    <RefreshCwIcon size={13} class={updatingIdx === i ? 'animate-spin' : ''} />
                    <span>업데이트</span>
                </button>
            {/if}

            <button
                type="button"
                class="cursor-pointer shrink-0 {editingUrlIdx === i || effectiveSourceUrl ? 'text-sky-300' : 'text-textcolor2'} hover:text-textcolor"
                title={effectiveSourceUrl ? `업데이트 주소 설정됨 (${effectiveSourceUrl})` : 'GitHub 업데이트 주소 연결'}
                aria-label="업데이트 주소 설정"
                onclick={(e) => toggleEditSourceUrl(i, e)}
            >
                <LinkIcon size={18} />
            </button>

            <button
                class="textcolor2 hover:gray-200 cursor-pointer"
                onclick={async (e) => {
                    plugin.enabled = !plugin.enabled
                    DBState.db.plugins[i] = plugin
                    loadPlugins()
                    e.preventDefault()
                }}
            >
                {#if plugin.enabled}
                    <PowerIcon />
                {:else}
                    <PowerOffIcon />
                {/if}
            </button>

            <button
                class="textcolor2 hover:gray-200 cursor-pointer"
                title={language.pluginExport}
                aria-label={language.pluginExport}
                onclick={(e) => {
                    e.stopPropagation()
                    exportPlugin(plugin).catch(alertError)
                }}
            >
                <DownloadIcon />
            </button>

            <!--Also, remove button.-->
            <button
                class="textcolor2 hover:gray-200 cursor-pointer"
                onclick={async () => {
                    const v = await alertConfirm(
                        language.removeConfirm +
                            (plugin.displayName ?? plugin.name),
                    );
                    if (v) {
                        if (DBState.db.currentPluginProvider === plugin.name) {
                            DBState.db.currentPluginProvider = "";
                        }
                        let plugins = DBState.db.plugins ?? [];
                        plugins.splice(i, 1);
                        DBState.db.plugins = plugins;
                        loadPlugins()
                    }
                }}
            >
                <TrashIcon />
            </button>
        </div>
        {#if openLogIdx === i}
            {@const logState = logEntriesMap[plugin.name]}
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div class="mt-2 px-3 py-2.5 bg-white/[0.02] border-l-2 border-sky-400/60 flex flex-col gap-2 text-xs" onclick={(e) => e.stopPropagation()}>
                <div class="flex items-center justify-between text-[11px] text-textcolor2">
                    <span>최근 업데이트 내역 ({plugin.displayName ?? plugin.name})</span>
                    <button type="button" class="hover:text-textcolor" onclick={() => { openLogIdx = null }}>닫기 ✕</button>
                </div>
                {#if logLoading}
                    <div class="text-textcolor2 py-1">GitHub 변경 내역을 불러오는 중이에요...</div>
                {:else if logState?.error && (!logState.entries || logState.entries.length === 0)}
                    <div class="text-red-300">{logState.error}</div>
                {:else if !logState || logState.entries.length === 0}
                    <div class="text-textcolor2">표시할 변경 내역이 없어요.</div>
                {:else}
                    {#each logState.entries as entry (entry.sha + entry.title)}
                        <div class="pl-2.5 border-l-2 {entry.isUnread ? 'border-emerald-400' : 'border-white/15'} flex flex-col gap-0.5">
                            <div class="flex items-center justify-between gap-2 text-[11px]">
                                <span class="{entry.isUnread ? 'text-emerald-300 font-bold' : 'text-textcolor font-semibold'}">
                                    {#if entry.isUnread}[새 변경] {/if}{entry.title}
                                </span>
                                <span class="text-textcolor2 shrink-0 font-mono text-[10px]">
                                    {formatCommitDate(entry.dateIso)}
                                </span>
                            </div>
                            {#if entry.body}
                                <div class="text-[11px] text-textcolor2 whitespace-pre-wrap leading-relaxed">{entry.body}</div>
                            {/if}
                        </div>
                    {/each}
                {/if}
            </div>
        {/if}
        {#if editingUrlIdx === i}
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div class="mt-2 p-2.5 rounded bg-darkbg border border-darkborderc flex flex-col gap-1.5 text-xs" onclick={(e) => e.stopPropagation()}>
                <span class="text-textcolor2">GitHub 파일 주소 또는 <code class="text-textcolor">소유자/저장소:파일.js</code></span>
                <div class="flex gap-1.5">
                    <input
                        class="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-bgcolor border border-darkborderc text-textcolor text-xs outline-none"
                        type="url"
                        placeholder="예: ggangye111-commits/asset-maid-mini:AssetMaid.js"
                        bind:value={editingUrlDraft}
                        onkeydown={(e) => { if (e.key === 'Enter') saveSourceUrlForPlugin(i) }}
                    />
                    <button
                        type="button"
                        class="px-3 py-1.5 rounded bg-selected text-textcolor font-semibold shrink-0 flex items-center gap-1"
                        onclick={() => saveSourceUrlForPlugin(i)}
                    >
                        <CheckIcon size={13} /> 저장
                    </button>
                </div>
            </div>
        {/if}
        {#if plugin.version === 1}
            <span class="text-draculared text-xs">
                {language.pluginVersionWarn
                    .replace("{{plugin_version}}", "API V1")
                    .replace("{{required_version}}", "API V3")}
            </span>
            <!--List up args-->
        {:else if Object.keys(plugin.arguments).filter((i) => !i.startsWith("hidden_")).length > 0 && showParams.includes(i)}
            <div class="flex flex-col mt-2 bg-dark-900/50 p-3 risu-list-editor">
                {#each Object.keys(plugin.arguments) as arg}
                    {#if !arg.startsWith("hidden_")}
                        {#if typeof(plugin?.argMeta?.[arg]?.divider) === 'string'}
                            {#if plugin?.argMeta?.[arg]?.divider}
                                <div class="flex items-center mt-6">
                                    <div aria-hidden="true" class="w-full border-t border-darkborderc"></div>
                                    <div class="relative flex justify-center">
                                        <span class="px-2 text-sm text-textarea text-nowrap">{plugin?.argMeta?.[arg]?.divider}</span>
                                    </div>
                                    <div aria-hidden="true" class="w-full border-t border-darkborderc"></div>
                                </div>
                            {:else}
                                <div aria-hidden="true" class="w-full border-t border-darkborderc mt-6"></div>
                            {/if}
                        {/if}
                        <span class="mb-2 mt-6">{plugin?.argMeta?.[arg]?.name || arg}</span>
                        {#if plugin?.argMeta?.[arg]?.description}
                            <span class="mb-2 text-sm text-textcolor2">{plugin?.argMeta?.[arg]?.description}</span>
                        {/if}
                        {#if Array.isArray(plugin.arguments[arg])}
                            <SelectInput
                                className="mt-2 mb-4"
                                bind:value={
                                    DBState.db.plugins[i].realArg[arg] as string
                                }
                            >
                                {#each plugin.arguments[arg] as a}
                                    <OptionInput value={a}>a</OptionInput>
                                {/each}
                            </SelectInput>
                        {:else if plugin.arguments[arg] === "string"}

                            {#if plugin?.argMeta?.[arg]?.textarea}
                                <TextAreaInput
                                    bind:value={
                                        DBState.db.plugins[i].realArg[arg] as string
                                    }
                                    placeholder={plugin?.argMeta?.[arg]?.placeholder}
                                />
                            {:else if plugin?.argMeta?.[arg]?.radio}
                                {#each plugin?.argMeta?.[arg]?.radio?.split(",") as radioOption}
                                    <CheckInput
                                        check={DBState.db.plugins[i].realArg[arg] === (radioOption.split('|').at(-1))}
                                        onChange={(e) => {
                                            if(e){
                                                DBState.db.plugins[i].realArg[arg] = (radioOption.split('|').at(-1))
                                            }
                                        }}
                                        margin={false}
                                        name={radioOption.split('|').at(0)}
                                    />
                                {/each}
                            {:else}
                                <TextInput
                                    bind:value={
                                        DBState.db.plugins[i].realArg[arg] as string
                                    }
                                    placeholder={plugin?.argMeta?.[arg]?.placeholder}
                                />
                            {/if}
                        {:else if plugin.arguments[arg] === "int"}
                            {#if plugin?.argMeta?.[arg]?.checkbox}
                                <CheckInput
                                    check={DBState.db.plugins[i].realArg[arg] === '1'}
                                    onChange={(e) => {
                                        DBState.db.plugins[i].realArg[arg] = e ? '1' : '0'
                                    }}
                                    margin={false}
                                    name={
                                        plugin?.argMeta?.[arg]?.checkbox === '1' ? language.enable : plugin?.argMeta?.[arg]?.checkbox
                                    }
                                />
                            {:else if plugin?.argMeta?.[arg]?.radio}
                                {#each plugin?.argMeta?.[arg]?.radio?.split(",") as radioOption}
                                    <CheckInput
                                        check={DBState.db.plugins[i].realArg[arg] === parseInt(radioOption.split('|').at(-1))}
                                        onChange={(e) => {
                                            if(e){
                                                DBState.db.plugins[i].realArg[arg] = parseInt(radioOption.split('|').at(-1))
                                            }
                                        }}
                                        margin={false}
                                        name={radioOption.split('|').at(0)}
                                    />
                                {/each}
                            {:else}
                                <NumberInput
                                    bind:value={
                                        DBState.db.plugins[i].realArg[arg] as number
                                    }
                                    placeholder={plugin?.argMeta?.[arg]?.placeholder}
                                />
                            {/if}
                        {/if}
                    {/if}
                {/each}
            </div>
        {/if}
    {/each}
</div>
<div class="text-textcolor2 mt-2.5 flex flex-wrap items-center gap-2 risu-icon-row">
    <button
        onclick={() => {
            importPlugin()
        }}
        class="hover:text-textcolor cursor-pointer"
        title="파일에서 플러그인 불러오기"
    >
        <PlusIcon />
    </button>

    <button
        type="button"
        onclick={() => { showInstallUrlBox = !showInstallUrlBox; showTokenBox = false }}
        class="px-2.5 py-1 rounded border border-darkborderc bg-darkbg text-xs hover:text-textcolor flex items-center gap-1 cursor-pointer"
    >
        <GlobeIcon size={14} />
        <span>URL로 설치</span>
    </button>

    {#if (DBState.db.plugins ?? []).some((p) => Boolean(getEffectivePluginSourceUrl(p)))}
        <button
            type="button"
            disabled={updatingIdx !== null || updatingAll}
            onclick={handleUpdateAllLinked}
            class="px-2.5 py-1 rounded border border-darkborderc bg-darkbg text-xs hover:text-textcolor flex items-center gap-1 cursor-pointer disabled:opacity-50"
        >
            <RefreshCwIcon size={14} class={updatingAll ? 'animate-spin' : ''} />
            <span>전체 업데이트</span>
        </button>
    {/if}

    <button
        type="button"
        onclick={() => {
            showTokenBox = !showTokenBox
            showInstallUrlBox = false
            tokenDraft = ''
        }}
        class="px-2.5 py-1 rounded border border-darkborderc bg-darkbg text-xs hover:text-textcolor flex items-center gap-1 cursor-pointer {tokenSaved ? 'text-emerald-300 border-emerald-500/40' : ''}"
    >
        <KeyRoundIcon size={14} />
        <span>GitHub 토큰{tokenSaved ? ' (저장됨)' : ''}</span>
    </button>

    <button
        onclick={() => { backupAllPlugins().catch(alertError) }}
        class="hover:text-textcolor cursor-pointer ml-auto"
        title={language.pluginBackupAll}
        aria-label={language.pluginBackupAll}
    >
        <ArchiveIcon />
    </button>

    <button
        onclick={() => { restorePluginBackup().catch(alertError) }}
        class="hover:text-textcolor cursor-pointer"
        title={language.pluginRestoreBackup}
        aria-label={language.pluginRestoreBackup}
    >
        <ArchiveRestoreIcon />
    </button>

    <button
        onclick={async () => {
            const v = parseInt(await alertSelect([
                "Import plugin with hot reload",
                "Download plugin template",
                language.cancel
            ]))
            switch(v){
                case 0:
                    await hotReloadPluginFiles()
                    break;
                case 1:{
                    const a = document.createElement('a');
                    a.href = '/plugin_start.7z';
                    a.download = 'plugin_starter.7z';
                    document.body.appendChild(a);
                }
            }
        }}
        class="hover:text-textcolor cursor-pointer"
    >
        <CodeXmlIcon />
    </button>
</div>

{#if showInstallUrlBox}
    <div class="mt-2 p-3 rounded-md border border-darkborderc bg-darkbg flex flex-col gap-2 text-xs">
        <span class="font-semibold text-textcolor">GitHub / URL로 새 플러그인 설치</span>
        <div class="flex gap-1.5">
            <input
                class="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-bgcolor border border-darkborderc text-textcolor text-xs outline-none"
                type="url"
                placeholder="예: https://github.com/ggangye111-commits/asset-maid-mini/blob/main/AssetMaid.js"
                bind:value={installUrlDraft}
                onkeydown={(e) => { if (e.key === 'Enter') handleInstallFromUrl() }}
            />
            <button
                type="button"
                disabled={installingUrl || !installUrlDraft.trim()}
                class="px-3 py-1.5 rounded bg-selected text-textcolor font-semibold shrink-0 disabled:opacity-50"
                onclick={handleInstallFromUrl}
            >
                {installingUrl ? '설치 중...' : '설치'}
            </button>
        </div>
    </div>
{/if}

{#if showTokenBox}
    <div class="mt-2 p-3 rounded-md border border-darkborderc bg-darkbg flex flex-col gap-2 text-xs">
        <span class="font-semibold text-textcolor">비공개(Private) GitHub 저장소용 읽기 토큰 (선택)</span>
        <span class="text-textcolor2 leading-relaxed">공개 저장소는 토큰 없이 바로 받아져요. 비공개 저장소가 있을 때만 넣으며, 이 기기 로컬에만 보관되고 백업 파일에는 절대 포함되지 않아요.</span>
        <div class="flex gap-1.5">
            <input
                class="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-bgcolor border border-darkborderc text-textcolor text-xs outline-none"
                type="password"
                autocomplete="off"
                placeholder={tokenSaved ? '새 토큰으로 바꾸려면 입력...' : 'github_pat_... 또는 ghp_...'}
                bind:value={tokenDraft}
                onkeydown={(e) => { if (e.key === 'Enter' && tokenDraft.trim()) handleSaveToken() }}
            />
            <button
                type="button"
                disabled={!tokenDraft.trim()}
                class="px-3 py-1.5 rounded bg-selected text-textcolor font-semibold shrink-0 disabled:opacity-50"
                onclick={handleSaveToken}
            >저장</button>
            {#if tokenSaved}
                <button
                    type="button"
                    class="px-2.5 py-1.5 rounded border border-red-500/40 text-red-300 shrink-0"
                    onclick={handleClearToken}
                >지우기</button>
            {/if}
        </div>
    </div>
{/if}
