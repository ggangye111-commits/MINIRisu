<script lang="ts">
    import { PuzzleIcon, WrenchIcon, AccessibilityIcon, ActivityIcon, PackageIcon, BotIcon, BoxIcon, CodeIcon, ContactIcon, LanguagesIcon, MonitorIcon, Sailboat, UserIcon, CircleXIcon, KeyboardIcon, SparkleIcon } from "@lucide/svelte";
    import { language } from "src/lang";
    import DisplaySettings from "./Pages/DisplaySettings.svelte";
    import UserSettings from "./Pages/UserSettings.svelte";
    import BotSettings from "./Pages/BotSettings.svelte";
    import OtherBotSettings from "./Pages/OtherBotSettings.svelte";
    import PluginSettings from "./Pages/PluginSettings.svelte";
    import FilesSettings from "./Pages/FilesSettings.svelte";
    import AdvancedSettings from "./Pages/AdvancedSettings.svelte";
    import { additionalSettingsMenu, easyPanelStore, MobileGUI, SettingsMenuIndex, settingsOpen } from "src/ts/stores.svelte";
    import { DBState } from "src/ts/stores.svelte";
    import Communities from "./Pages/Communities.svelte";
    import GlobalLoreBookSettings from "./Pages/GlobalLoreBookSettings.svelte";
    import Lorepreset from "./lorepreset.svelte";
    import GlobalRegex from "./Pages/GlobalRegex.svelte";
    import LanguageSettings from "./Pages/LanguageSettings.svelte";
    import AccessibilitySettings from "./Pages/AccessibilitySettings.svelte";
    import PersonaSettings from "./Pages/PersonaSettings.svelte";
    import PromptSettings from "./Pages/PromptSettings.svelte";
    import ThanksPage from "./Pages/ThanksPage.svelte";
    import ModuleSettings from "./Pages/Module/ModuleSettings.svelte";
  import { isLite } from "src/ts/lite";
    import HotkeySettings from "./Pages/HotkeySettings.svelte";
    import MINIRisuSettings from "./Pages/MINIRisuSettings.svelte";
    import AlphaGreeting from "./AlphaGreeting.svelte";
    import { pinnedMenus, pluginDock } from "src/ts/gui/pluginDock.svelte";
    import PluginDefinedIcon from "../Others/PluginDefinedIcon.svelte";

    import BackLayer from "src/lib/UI/BackLayer.svelte";
    import { isTauriMobile } from "src/ts/platform";
    import { searchAllSettings, type SettingSearchEntry } from "src/ts/setting/settingSearchIndex";
    import { minirisuPanels } from "src/ts/gui/minirisuPanels.svelte";

    let openLoreList = $state(false)
    let settingSearch = $state('')
    let settingHits = $derived.by(() => searchAllSettings(settingSearch, 18))

    function jumpToSettingHit(hit: SettingSearchEntry) {
        settingSearch = ''
        if (hit.directAction) {
            const key = hit.directAction.replace('panel:', '') as keyof typeof minirisuPanels
            if (key in minirisuPanels) {
                (minirisuPanels as any)[key] = true
                return
            }
        }
        $SettingsMenuIndex = hit.tabIndex
    }

    // Same steps as the close buttons below: on a narrow screen a page goes back
    // to the menu list first; otherwise settings close.
    function settingsBack(){
        if(window.innerWidth < 700 && $SettingsMenuIndex !== -1){
            $SettingsMenuIndex = -1
        }
        else{
            settingsOpen.set(false)
        }
    }

    if(window.innerWidth >= 900 && $SettingsMenuIndex === -1 && !$MobileGUI){
        $SettingsMenuIndex = 1
    }

</script>
{#if !$MobileGUI}
    <!-- in MobileGUI, settings live in a tab and the mobile header handles back -->
    <BackLayer onback={settingsBack} />
{/if}
<div class="h-full w-full flex justify-center rs-setting-cont" class:bg-bgcolor={$MobileGUI} class:setting-bg={!$MobileGUI}>
    <div class="h-full max-w-(--breakpoint-lg) w-full flex relative rs-setting-cont-2">
        {#if (window.innerWidth >= 700 && !$MobileGUI) || $SettingsMenuIndex === -1}
            <div class="flex h-full flex-col p-4 pt-8 gap-2 overflow-y-auto relative rs-setting-cont-3 shrink-0"
                class:w-full={window.innerWidth < 700 || $MobileGUI}
                class:bg-darkbg={!$MobileGUI} class:bg-bgcolor={$MobileGUI}
            >
                <AlphaGreeting />

                <!-- Unified Global Setting & Feature Search (Finds any MINIRisu tool or Risu tab!) -->
                <div class="mb-2 pb-2 border-b border-white/10">
                    <div class="flex items-center gap-2 border-b border-white/15 pb-1.5">
                        <input
                            type="text"
                            bind:value={settingSearch}
                            placeholder="기능 · 설정 검색 (예: 말풍선, 글꼴, 백업, 토글...)"
                            class="flex-1 min-w-0 bg-transparent text-xs text-textcolor outline-none placeholder:text-textcolor2"
                        />
                        {#if settingSearch}
                            <button type="button" class="text-xs text-textcolor2 px-1" onclick={() => { settingSearch = '' }}>✕</button>
                        {/if}
                    </div>
                    {#if settingSearch.trim()}
                        <div class="mt-2 flex flex-col divide-y divide-white/[0.06] max-h-72 overflow-y-auto">
                            {#if settingHits.length === 0}
                                <span class="text-xs text-textcolor2 py-2">일치하는 설정이나 기능이 없어요.</span>
                            {:else}
                                {#each settingHits as hit (hit.id)}
                                    <button
                                        type="button"
                                        class="py-2 px-1 text-left flex items-center justify-between gap-2 hover:bg-white/[0.04]"
                                        onclick={() => jumpToSettingHit(hit)}
                                    >
                                        <div class="min-w-0 flex-1">
                                            <div class="text-xs font-semibold text-textcolor truncate">{hit.title}</div>
                                            {#if hit.subtitle}
                                                <div class="text-[10.5px] text-textcolor2 truncate">{hit.subtitle}</div>
                                            {/if}
                                        </div>
                                        <span
                                            class="text-[10px] font-bold px-1.5 py-0.5 shrink-0"
                                            style="color: {hit.categoryColor}; background: {hit.categoryColor}1a;"
                                        >
                                            {hit.categoryLabel}
                                        </span>
                                    </button>
                                {/each}
                            {/if}
                        </div>
                    {/if}
                </div>

                {#if !settingSearch.trim()}
                {#if !$isLite}
                    <button class="flex gap-2.5 items-center py-2 px-2.5 mb-1 border-l-2 border-[#f4a8b8] bg-[#f4a8b8]/10 hover:bg-[#f4a8b8]/18 text-left"
                        class:text-textcolor={$SettingsMenuIndex === 90}
                        class:text-textcolor2={$SettingsMenuIndex !== 90}
                        onclick={() => {
                        $SettingsMenuIndex = 90
                    }}>
                        <WrenchIcon size={18} color="#f4a8b8" />
                        <span class="font-bold text-textcolor">MINIRisu 전용 도구</span>
                    </button>

                    <div class="text-[10.5px] font-bold tracking-wider text-textcolor2/75 mt-2 mb-0.5 px-1">캐릭터 · 대화</div>
                    <button class="flex gap-2 items-center py-1 hover:text-textcolor"
                        class:text-textcolor={$SettingsMenuIndex === 1 || $SettingsMenuIndex === 13}
                        class:text-textcolor2={$SettingsMenuIndex !== 1 && $SettingsMenuIndex !== 13}
                        onclick={() => {
                            $SettingsMenuIndex = 1
                            
                    }}>
                        <BotIcon size={18} color="#93c5fd" />
                        <span>{language.chatBot}</span>
                    </button>
                    <button class="flex gap-2 items-center py-1 hover:text-textcolor"
                        class:text-textcolor={$SettingsMenuIndex === 12}
                        class:text-textcolor2={$SettingsMenuIndex !== 12}
                        onclick={() => {
                            $SettingsMenuIndex = 12
                    }}>
                        <ContactIcon size={18} color="#f4a8b8" />
                        <span>{language.persona}</span>
                    </button>
                    <button class="flex gap-2 items-center py-1 hover:text-textcolor"
                        class:text-textcolor={$SettingsMenuIndex === 2}
                        class:text-textcolor2={$SettingsMenuIndex !== 2}
                        onclick={() => {
                            $SettingsMenuIndex = 2
                    }}>
                        <Sailboat size={18} color="#93c5fd" />
                        <span>{language.otherBots}</span>
                    </button>

                    <div class="text-[10.5px] font-bold tracking-wider text-textcolor2/75 mt-3 mb-0.5 px-1">화면 · 편의</div>
                    <button class="flex gap-2 items-center py-1 hover:text-textcolor"
                        class:text-textcolor={$SettingsMenuIndex === 3}
                        class:text-textcolor2={$SettingsMenuIndex !== 3}
                        onclick={() => {
                            $SettingsMenuIndex = 3
                    }}>
                        <MonitorIcon size={18} color="#c4b5fd" />
                        <span>{language.display}</span>
                    </button>
                {/if}
                <button class="flex gap-2 items-center py-1 hover:text-textcolor"
                    class:text-textcolor={$SettingsMenuIndex === 10}
                    class:text-textcolor2={$SettingsMenuIndex !== 10}
                    onclick={() => {
                        $SettingsMenuIndex = 10
                }}>
                    <LanguagesIcon size={18} color="#c4b5fd" />
                    <span>{language.language}</span>
                </button>
                {#if !$isLite}
                    <button class="flex gap-2 items-center py-1 hover:text-textcolor"
                        class:text-textcolor={$SettingsMenuIndex === 11}
                        class:text-textcolor2={$SettingsMenuIndex !== 11}
                        onclick={() => {
                            $SettingsMenuIndex = 11
                    }}>
                        <AccessibilityIcon size={18} color="#c4b5fd" />
                        <span>{language.accessibility}</span>
                    </button>

                    <div class="text-[10.5px] font-bold tracking-wider text-textcolor2/75 mt-3 mb-0.5 px-1">확장 · 데이터</div>
                    <button class="flex gap-2 items-center py-1 hover:text-textcolor"
                        class:text-textcolor={$SettingsMenuIndex === 14}
                        class:text-textcolor2={$SettingsMenuIndex !== 14}
                        onclick={() => {
                            $SettingsMenuIndex = 14
                    }}>
                        <PackageIcon size={18} color="#6ee7b7" />
                        <span>{language.modules}</span>
                    </button>
                    <button class="flex gap-2 items-center py-1 hover:text-textcolor"
                        class:text-textcolor={$SettingsMenuIndex === 4}
                        class:text-textcolor2={$SettingsMenuIndex !== 4}
                        onclick={() => {
                        $SettingsMenuIndex = 4
                    }}>
                        <CodeIcon size={18} color="#6ee7b7" />
                        <span>{language.plugin}</span>
                    </button>
                {/if}
                <button class="flex gap-2 items-center py-1 hover:text-textcolor"
                    class:text-textcolor={$SettingsMenuIndex === 0}
                    class:text-textcolor2={$SettingsMenuIndex !== 0}
                    onclick={() => {
                        $SettingsMenuIndex = 0
                }}>
                    <UserIcon size={18} color="#6ee7b7" />
                    <span>{language.account} & {language.files}</span>
                </button>
                {#if !isTauriMobile}
                <button class="flex gap-2 items-center py-1 hover:text-textcolor"
                        class:text-textcolor={$SettingsMenuIndex === 15}
                        class:text-textcolor2={$SettingsMenuIndex !== 15}
                        onclick={() => {
                        $SettingsMenuIndex = 15
                    }}>
                        <KeyboardIcon size={18} color="#c4b5fd" />
                        <span>{language.hotkey}</span>
                    </button>
                {/if}
                {#if !$isLite}
                    <button class="flex gap-2 items-center py-1 hover:text-textcolor"
                        class:text-textcolor={$SettingsMenuIndex === 6}
                        class:text-textcolor2={$SettingsMenuIndex !== 6}
                        onclick={() => {
                        $SettingsMenuIndex = 6
                    }}>
                        <ActivityIcon size={18} color="#fcd34d" />
                        <span>{language.advancedSettings}</span>
                    </button>
                    <button class="flex gap-2 items-center py-1 hover:text-textcolor"
                        class:text-textcolor={$SettingsMenuIndex === 77}
                        class:text-textcolor2={$SettingsMenuIndex !== 77}
                        onclick={() => {
                        $SettingsMenuIndex = 77
                    }}>
                        <BoxIcon size={18} color="#9aa2b2" />
                        <span>{language.supporterThanks}</span>
                    </button>
                    {#if pinnedMenus('settings', additionalSettingsMenu).length > 0 || additionalSettingsMenu.length > 0}
                        <div class="text-[10.5px] font-bold tracking-wider text-textcolor2/75 mt-3 mb-0.5 px-1">설치된 플러그인</div>
                    {/if}
                    {#each pinnedMenus('settings', additionalSettingsMenu) as menu}
                        <button class="flex gap-2 items-center py-1 hover:text-textcolor text-textcolor2"
                            onclick={() => {
                                menu.callback()
                        }}>
                            <PluginDefinedIcon ico={menu} />
                            <span>{menu.name}</span>
                        </button>
                    {/each}
                    {#if additionalSettingsMenu.length > 0}
                        <button class="flex gap-2 items-center py-1 hover:text-textcolor text-textcolor2"
                            onclick={() => { pluginDock.open = 'settings' }}>
                            <PuzzleIcon size={18} color="#93c5fd" />
                            <span>플러그인 {additionalSettingsMenu.length}</span>
                        </button>
                    {/if}

                    {#if DBState.db.enableRisuaiProTools}
                        <button class="flex gap-2 items-center py-1 hover:text-textcolor"
                            class:text-textcolor={$SettingsMenuIndex === 16}
                            class:text-textcolor2={$SettingsMenuIndex !== 16}
                            onclick={() => {
                            easyPanelStore.open = true
                        }}>
                            <!-- From Lucide Icons, licensed under MIT/ISC License, modified to fit the design. see license from bundled lucide icons. -->
                            <svg width={24} height={24}>
                                <defs>
                                    <linearGradient id={`grad1`} x1='0' y1='0' x2='1' y2='0'>
                                    <stop offset='0%' style="stop-color:#587bff"/>
                                    <stop offset='100%' style="stop-color:#00a1ad"/>
                                    </linearGradient>
                                </defs>
                                    <SparkleIcon color="url(#grad1)" />
                            </svg>
                            <span>{language.easyPanel}</span>
                        </button>
                    {/if}
                {/if}
                {/if}
                {#if window.innerWidth < 700 && !$MobileGUI}
                    <button class="absolute top-2 right-2 hover:text-green-500 text-textcolor mr-settings-close" onclick={() => {
                        settingsOpen.set(false)
                    }}> <CircleXIcon size={DBState.db.settingsCloseButtonSize} /> </button>
                {/if}
            </div>
        {/if}
        {#if (window.innerWidth >= 700 && !$MobileGUI) || $SettingsMenuIndex !== -1}
            {#key $SettingsMenuIndex}
                <div class="grow py-6 px-4 bg-bgcolor flex flex-col text-textcolor overflow-y-auto relative rs-setting-cont-4 min-w-0">
                    {#if $SettingsMenuIndex === 0}
                        <UserSettings />
                    {:else if $SettingsMenuIndex === 1}
                        <BotSettings goPromptTemplate={() => {
                            $SettingsMenuIndex = 13
                        }} />
                    {:else if $SettingsMenuIndex === 2}
                        <OtherBotSettings />
                    {:else if $SettingsMenuIndex === 3}
                        <DisplaySettings />
                    {:else if $SettingsMenuIndex === 4}
                        <PluginSettings />
                    {:else if $SettingsMenuIndex === 5}
                        <FilesSettings />
                    {:else if $SettingsMenuIndex === 6}
                        <AdvancedSettings />
                    {:else if $SettingsMenuIndex === 7}
                        <Communities />
                    {:else if $SettingsMenuIndex === 8}
                        <GlobalLoreBookSettings bind:openLoreList />
                    {:else if $SettingsMenuIndex === 9}
                        <GlobalRegex/>
                    {:else if $SettingsMenuIndex === 10}
                        <LanguageSettings/>
                    {:else if $SettingsMenuIndex === 11}
                        <AccessibilitySettings/>
                    {:else if $SettingsMenuIndex === 12}
                        <PersonaSettings/>
                    {:else if $SettingsMenuIndex === 14}
                        <ModuleSettings/>
                    {:else if $SettingsMenuIndex === 13}
                        <PromptSettings onGoBack={() => {
                            $SettingsMenuIndex = 1
                        }}/>
                    {:else if $SettingsMenuIndex === 15 && window.innerWidth >= 768}
                        <HotkeySettings/>
                    {:else if $SettingsMenuIndex === 77}
                        <ThanksPage/>
                    {:else if $SettingsMenuIndex === 90}
                        <MINIRisuSettings/>
                    {/if}
            </div>
            {/key}
            {#if !$MobileGUI}
                <button class="absolute top-2 right-2 hover:text-green-500 text-textcolor mr-settings-close" onclick={() => {
                    if(window.innerWidth >= 700){
                        settingsOpen.set(false)
                    }
                    else{
                        $SettingsMenuIndex = -1
                    }
                }}>
                    <CircleXIcon size={DBState.db.settingsCloseButtonSize} />
                </button>
            {/if}
        {/if}
    </div>
</div>
{#if openLoreList}
    <Lorepreset close={() => {openLoreList = false}} />
    <BackLayer onback={() => {openLoreList = false}} />
{/if}
<style>
    .setting-bg{
        background: linear-gradient(to right, var(--risu-theme-darkbg) 50%, var(--risu-theme-bgcolor) 50%);

    }
</style>