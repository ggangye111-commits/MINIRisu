<script lang="ts">
    import { DynamicGUI, settingsOpen, sideBarStore, ShowRealmFrameStore, openPresetList, openPersonaList, MobileGUI, CustomGUISettingMenuStore, loadedStore, alertStore, LoadingStatusState, bookmarkListOpen, popupStore, easyPanelStore, popUpEditorStore, loadoutModalStore, onboardingModalStore, irisStore, customSideBarConfigDialogStore } from './ts/stores.svelte';
    import Sidebar from './lib/SideBars/Sidebar.svelte';
    import { DBState, selectedCharID } from './ts/stores.svelte';
    import ChatScreen from './lib/ChatScreens/ChatScreen.svelte';
    import AlertComp from './lib/Others/AlertComp.svelte';
    import RealmPopUp from './lib/UI/Realm/RealmPopUp.svelte';
    import GridChars from './lib/Others/GridCatalog.svelte';
    import WelcomeRisu from './lib/Others/WelcomeRisu.svelte';
    import BookmarkList from './lib/Others/BookmarkList.svelte';
    import { untrack } from 'svelte';
    import Settings from './lib/Setting/Settings.svelte';
    import { showRealmInfoStore, importCharacterProcess } from './ts/characterCards';
    import { importPreset, getDatabase, setDatabase } from './ts/storage/database.svelte';
    import { readModule, moduleUpdate } from './ts/process/modules';
    import { alertNormal, dismissAlert } from './ts/alert';
    import BackLayer from './lib/UI/BackLayer.svelte';
    import LoadingDiagnostics from './lib/Others/LoadingDiagnostics.svelte';
    import { language } from './lang';
    import RealmFrame from './lib/UI/Realm/RealmFrame.svelte';
    import SavePopupIconComp from './lib/Others/SavePopupIcon.svelte';
    import Botpreset from './lib/Setting/botpreset.svelte';
    import ListedPersona from './lib/Setting/listedPersona.svelte';
    import MobileHeader from './lib/Mobile/MobileHeader.svelte';
    import MobileBody from './lib/Mobile/MobileBody.svelte';
    import MobileFooter from './lib/Mobile/MobileFooter.svelte';
    import CustomGUISettingMenu from './lib/Setting/Pages/CustomGUISettingMenu.svelte';
    import { checkCharOrder } from './ts/globalApi.svelte';
    import { ArrowUpIcon, GlobeIcon, PlusIcon } from '@lucide/svelte';
    import { hypaV3ModalOpen, hypaV3ProgressStore } from "./ts/stores.svelte";
    import HypaV3Modal from './lib/Others/HypaV3Modal.svelte';
    import HypaV3Progress from './lib/Others/HypaV3Progress.svelte';
    import PluginAlertModal from './lib/Others/PluginAlertModal.svelte';
    import PopupList from './lib/UI/PopupList.svelte';
    import EasyPanel from './lib/Others/ProTools/EasyPanel.svelte';
    import { createKeepAliveAudio } from './ts/keepAliveAudio';
    import PopupEditor from './lib/Others/PopupEditor.svelte';
    import BigTextEditor from './lib/Others/BigTextEditor.svelte';
    import DevConsole from './lib/Others/DevConsole.svelte';
    import BotManager from './lib/Others/BotManager.svelte';
    import StorageViewer from './lib/Others/StorageViewer.svelte';
    import ExecutionOrderManager from './lib/Others/ExecutionOrderManager.svelte';
    import AssetGodPanel from './lib/Others/AssetGodPanel.svelte';
    import OrganizeGodPanel from './lib/Others/OrganizeGodPanel.svelte';
    import SparkSettingsPanel from './lib/Others/SparkSettingsPanel.svelte';
    import VisualNovelReaderModal from './lib/Others/VisualNovelReaderModal.svelte';
    import { readingModeState } from './ts/spark/sparkReadingMode.svelte';
    import AlphaAssistantModal from './lib/Setting/AlphaAssistantModal.svelte';
    import SparkCutinOverlay from './lib/Others/SparkCutinOverlay.svelte';
    import SparkTouchEffects from './lib/Others/SparkTouchEffects.svelte';
    import { minirisuPanels } from './ts/gui/minirisuPanels.svelte';
    import {
        ensureSparkLoaded,
        getBotIdentity,
        markDailyCutinShown,
        resolveSparkConfigForBot,
        shouldShowDailyCutin,
        sparkStore,
    } from './ts/spark/sparkSettings.svelte';
    import { sparkCutinPreview } from './ts/spark/sparkCutins.svelte';
    import { resetScriptCache } from './ts/process/scripts';
    import { SPARK_SKINS, syncSparkStylesToDom } from './ts/spark/sparkSkins';
    import { getFileSrc } from './ts/globalApi.svelte';
    import { bigEditor } from './ts/gui/bigEditor.svelte';
    import LoadoutModal from './lib/Others/LoadoutModal.svelte';
    import OnboardingModal from './lib/Others/OnboardingModal.svelte';
    import IrisModal from './lib/Others/IrisModal.svelte';
    import PluginDockSheet from './lib/Others/PluginDockSheet.svelte';
    import { pluginDock } from './ts/gui/pluginDock.svelte';
    import Legal from './lib/Others/Legal.svelte';
    import CustomSidebarConfig from './lib/Others/CustomSidebarConfig.svelte';
    import ImageQuickZoom from './lib/Others/ImageQuickZoom.svelte';
    import { pluginContainerState } from './ts/plugins/apiV3/minirisuPluginBridge.svelte';
    import { RISU_APP_INTERNAL_DRAG_TYPE, RISU_SIDEBAR_DRAG_TYPE } from './ts/dragTypes';
    import { startAuroraArt } from './ts/gui/auroraArt';
    import { ColorSchemeTypeStore } from './ts/gui/colorscheme';
    import { ebookStealthState, syncEbookStealthRootClass } from './ts/gui/ebookStealthMode.svelte';
    import { chatPolish, syncChatPolishRootClasses } from './ts/gui/chatPolish.svelte';
    import IpariTownFullscreenModal from './lib/IpariTown/IpariTownFullscreenModal.svelte';
    import IpariTownChibiStudioModal from './lib/IpariTown/IpariTownChibiStudioModal.svelte';
    import { ipariTownStore } from './ts/ipariTown/ipariTownStore.svelte';


  
    let didFirstSetup: boolean  = $derived(DBState.db?.didFirstSetup)
    let gridOpen = $state(false)
    let keepingSessionAlive = $state(false)
    let keepAliveAudio: HTMLAudioElement | null = null

    const getMainDropEffect = (e:DragEvent): DataTransfer['dropEffect'] => {
        const types = Array.from(e.dataTransfer?.types ?? [])
        if(types.includes(RISU_SIDEBAR_DRAG_TYPE)){
            return 'none'
        }
        if(types.includes(RISU_APP_INTERNAL_DRAG_TYPE)){
            return 'none'
        }
        return types.includes('Files') ? 'copy' : 'none'
    }

    const markAppInternalDrag = (e:DragEvent) => {
        e.dataTransfer?.setData(RISU_APP_INTERNAL_DRAG_TYPE, 'true')
    }

    $effect(() => {
        syncEbookStealthRootClass(ebookStealthState.enabled)
    })

    // Chat polish switches (sticky message bar, Korean word wrap, tidy settings) live as <html> classes;
    // mr-corner-buttons tells styles.css the top corner buttons are on screen so the sticky bar parks below them.
    $effect(() => {
        syncChatPolishRootClasses(chatPolish)
        document.documentElement.classList.toggle('mr-corner-buttons', !$MobileGUI)
    })

    // The Aurora theme styles the whole app from styles.css, keyed on these classes
    $effect(() => {
        const aurora = DBState.db.theme === 'aurora'
        const dark = $ColorSchemeTypeStore === 'dark'
        const root = document.documentElement
        root.classList.toggle('risu-aurora', aurora)
        root.classList.toggle('risu-aurora-light', aurora && !dark)
        root.classList.toggle('risu-aurora-font', aurora && (DBState.db.font ?? 'default') === 'default')
        if (!aurora) {
            return
        }
        return startAuroraArt(dark)
    })

    // MINIRisu Built-in Spark Theme: hydrate once from DB in $effect (never inside $derived!),
    // lazy-load only the current bot's skin CSS & trigger 1x/day cut-in AFTER mount.
    $effect(() => {
        if ($loadedStore) {
            ensureSparkLoaded()
        }
    })

    let activeSparkCutin = $state<{ chaId: string; skinId: string; name: string; imageUrl: string; skinLabel: string; preview?: boolean } | null>(null)
    // A preview asked for from Spark settings: same overlay, but the day is not recorded.
    $effect(() => {
        const req = sparkCutinPreview.request
        if (!req) return
        sparkCutinPreview.request = null
        const skinLabel = SPARK_SKINS.find((s) => s.id === req.skinId)?.label ?? ''
        activeSparkCutin = null
        queueMicrotask(() => {
            activeSparkCutin = { chaId: '', skinId: req.skinId, name: req.name, imageUrl: '', skinLabel, preview: true }
        })
    })
    let activeSparkConfig = $derived.by(() => {
        sparkStore.revision
        const cur = $selectedCharID >= 0 ? DBState.db.characters?.[$selectedCharID] : null
        const id = getBotIdentity(cur)
        return resolveSparkConfigForBot(id.chaId, id.primaryName, id.altName)
    })

    // Built-in Spark draws its own speaker head and photo card, so Risu's own icon + name row is hidden while it is on
    // (moduleUpdate folds sparkStore.runtime.enabled into HideIconStore). Only the on/off value is a dependency:
    // moduleUpdate reads every module and the current bot, and tracking those here re-ran it on any edit.
    $effect(() => {
        sparkStore.runtime.enabled
        untrack(() => moduleUpdate())
    })

    $effect(() => {
        const cfg = activeSparkConfig
        resetScriptCache()
        void syncSparkStylesToDom({
            enabled: cfg.enabled,
            skinId: cfg.skinId,
            globalSkinId: cfg.globalSkinId,
            botSkinId: cfg.botSkinId,
            parts: cfg.parts,
            partSkinMap: cfg.partSkinMap,
            usesMixedSkins: cfg.usesMixedSkins,
        })
    })

    $effect(() => {
        const idx = $selectedCharID
        if (idx < 0 || ebookStealthState.enabled || !activeSparkConfig.enabled || $sideBarStore || $settingsOpen) return
        const char = DBState.db.characters?.[idx]
        if (!char?.chaId) return
        if (!shouldShowDailyCutin(char.chaId, char.name)) return
        const chaId = char.chaId
        // The cut-in part may follow its own theme when the bot mixes skins per part.
        const skinId = activeSparkConfig.partSkinMap.dailyCutin ?? activeSparkConfig.skinId
        const skinLabel = SPARK_SKINS.find((s) => s.id === skinId)?.label ?? ''
        const name = char.name || ''
        if (char.image) {
            getFileSrc(char.image).then((imageUrl) => {
                activeSparkCutin = { chaId, skinId, name, imageUrl: imageUrl || '', skinLabel }
            }).catch(() => {
                activeSparkCutin = { chaId, skinId, name, imageUrl: '', skinLabel }
            })
        } else {
            activeSparkCutin = { chaId, skinId, name, imageUrl: '', skinLabel }
        }
    })

</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<main class="flex bg-bg w-full h-full max-w-100vw text-textcolor" ondragover={(e) => {
    const dropEffect = getMainDropEffect(e)
    e.preventDefault()
    e.dataTransfer.dropEffect = dropEffect
}} ondragstart={markAppInternalDrag} ondrop={async (e) => {
    const types = Array.from(e.dataTransfer.types ?? [])
    if (types.includes(RISU_APP_INTERNAL_DRAG_TYPE) || types.includes(RISU_SIDEBAR_DRAG_TYPE)) {
        e.preventDefault()
        return
    }
    const file = e.dataTransfer.files[0]
    if (!file) {
        e.preventDefault()
        return
    }
    e.preventDefault()
    const name = file.name.toLowerCase()

    if (name.endsWith('.risup')) {
        const data = new Uint8Array(await file.arrayBuffer())
        await importPreset({ name: file.name, data })
        alertNormal(language.successImport)
    } else if (name.endsWith('.risum')) {
        const data = new Uint8Array(await file.arrayBuffer())
        const module = await readModule(Buffer.from(data))
        DBState.db.modules.push(module)
        alertNormal(language.successImport)
    } else {
        await importCharacterProcess({
            name: file.name,
            data: file
        })
        checkCharOrder()
    }
}} onclick={() => {
    if(keepingSessionAlive){
        return
    }

    const aliveMode = DBState?.db?.keepSessionAlive
    switch(aliveMode){
        case 'pip':{

            break
        }
        case 'sound':{
            console.log("Starting inaudible audio to keep session alive")
            if(!keepAliveAudio){
                keepAliveAudio = createKeepAliveAudio()
                // Paused by the OS or by another app taking audio focus; restart on the next click
                keepAliveAudio.addEventListener('pause', () => {
                    keepingSessionAlive = false
                })
            }
            keepingSessionAlive = true
            keepAliveAudio.play().catch(() => {
                keepingSessionAlive = false
            })
            if('mediaSession' in navigator){
                navigator.mediaSession.metadata = new MediaMetadata({
                    title: '서재'
                })
            }
            break
        }
    }

}}>
    {#if !(import.meta.env.VITE_RISU_LEGAL_CONFIGURED || globalThis.__RISU_LEGAL_CONFIGURED__)}
        <Legal />
    {:else if !$loadedStore}
        <div class="w-full h-full flex justify-center items-center text-textcolor text-xl bg-gray-900 flex-col">
            <div class="flex flex-row items-center">
                <svg class="animate-spin -ml-1 mr-3 h-5 w-5 text-textcolor" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                    <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
                    <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path>
                </svg>
                <span>Loading...</span>
            </div>

            <span class="text-sm mt-2 text-textcolor2">{LoadingStatusState.text}</span>
            <LoadingDiagnostics />
        </div>
    {:else if $CustomGUISettingMenuStore}
        <CustomGUISettingMenu />
        <BackLayer onback={() => {$CustomGUISettingMenuStore = false}} />
    {:else if !didFirstSetup}
        <WelcomeRisu />
    {:else if $settingsOpen}
        <Settings />
    {:else if $MobileGUI}
        <div class="w-full h-full flex flex-col">
            <MobileHeader />
            <MobileBody />
            <MobileFooter />
        </div>
    {:else}
        {#if gridOpen}
            <GridChars endGrid={() => {gridOpen = false}} />
            <BackLayer onback={() => {gridOpen = false}} />
        {:else}
            {#if (!$DynamicGUI)}
                <Sidebar openGrid={() => {gridOpen = true}} hidden={!$sideBarStore} />
            {:else}
                {#if $sideBarStore}
                    <!-- the sidebar covers the chat as an overlay here, so back closes it -->
                    <BackLayer onback={() => {$sideBarStore = false}} />
                {/if}
                <div class="top-0 w-full h-full left-0 z-30 flex flex-row items-center risu-sidebar-overlay" class:fixed={$sideBarStore} class:hidden={!$sideBarStore} >
                    <!-- svelte-ignore a11y_click_events_have_key_events -->
                    <Sidebar openGrid={() => {gridOpen = true}}  hidden={false} />



                </div>
            {/if}
            <ChatScreen />
        {/if}
    {/if}
    {#if $alertStore.type !== 'none'}
        <!-- MINIRisu: alerts sit above the full-screen MINIRisu windows (bot manager, big editor, ...),
             which are opened over Risu's own popups; otherwise their confirm dialogs were hidden. -->
        <div class="minirisu-alert-layer fixed inset-0 z-[10000] pointer-events-none">
            <AlertComp />
        </div>
        {#if $alertStore.type !== 'toast'}
            <!-- 'wait' alerts swallow back (dismissAlert ignores them) so the app is not left mid-task -->
            <BackLayer onback={dismissAlert} />
        {/if}
    {/if}
    {#if $showRealmInfoStore}
        <RealmPopUp bind:openedData={$showRealmInfoStore} />
        <BackLayer onback={() => {$showRealmInfoStore = null}} />
    {/if}
    {#if $ShowRealmFrameStore}
        <RealmFrame />
        <BackLayer onback={() => {$ShowRealmFrameStore = ''}} />
    {/if}
    {#if $openPresetList}
        <Botpreset close={() => {$openPresetList = false}} />
        <BackLayer onback={() => {$openPresetList = false}} />
    {/if}
    {#if $openPersonaList}
        <ListedPersona close={() => {$openPersonaList = false}} />
        <BackLayer onback={() => {$openPersonaList = false}} />
    {/if}
    {#if $bookmarkListOpen}
        <BookmarkList />
        <BackLayer onback={() => {$bookmarkListOpen = false}} />
    {/if}
    {#if $hypaV3ModalOpen}
        <HypaV3Modal />
        <BackLayer onback={() => {$hypaV3ModalOpen = false}} />
    {/if}
    <SavePopupIconComp />
    {#if $hypaV3ProgressStore.open}
        <HypaV3Progress />
    {/if}
    <PluginAlertModal />
    {#if popupStore.children}
        <PopupList />
        <BackLayer onback={() => {popupStore.children = null}} />
    {/if}
    {#if easyPanelStore.open}
        <EasyPanel />
    {/if}
    {#if popUpEditorStore.open}
        <PopupEditor />
        <BackLayer onback={() => {popUpEditorStore.open = false}} />
    {/if}
    {#if pluginDock.open}
        <PluginDockSheet />
        <BackLayer onback={() => { pluginDock.open = null }} />
    {/if}
    {#if minirisuPanels.botManager}
        <BotManager />
        <BackLayer onback={() => { minirisuPanels.botManager = false }} />
    {/if}
    {#if minirisuPanels.storageViewer}
        <StorageViewer />
        <BackLayer onback={() => { minirisuPanels.storageViewer = false }} />
    {/if}
    {#if minirisuPanels.devConsole}
        <DevConsole />
        <BackLayer onback={() => { minirisuPanels.devConsole = false }} />
    {/if}
    {#if minirisuPanels.executionOrder}
        <ExecutionOrderManager />
        <BackLayer onback={() => { minirisuPanels.executionOrder = false }} />
    {/if}
    {#if minirisuPanels.assetGod}
        <BackLayer onback={() => { minirisuPanels.assetGod = false; minirisuPanels.assetGodContext = null }} />
        <AssetGodPanel fullscreen={true} initialContext={minirisuPanels.assetGodContext} onClose={() => { minirisuPanels.assetGod = false; minirisuPanels.assetGodContext = null }} />
    {/if}
    {#if minirisuPanels.organizeGod}
        <BackLayer onback={() => { minirisuPanels.organizeGod = false; minirisuPanels.organizeGodContext = null }} />
        <OrganizeGodPanel fullscreen={true} initialContext={minirisuPanels.organizeGodContext} onClose={() => { minirisuPanels.organizeGod = false; minirisuPanels.organizeGodContext = null }} />
    {/if}
    {#if minirisuPanels.sparkTheme}
        <SparkSettingsPanel />
        <BackLayer onback={() => { minirisuPanels.sparkTheme = false }} />
    {/if}
    {#if minirisuPanels.alphaChat}
        <AlphaAssistantModal />
        <BackLayer onback={() => { minirisuPanels.alphaChat = false }} />
    {/if}
    {#if ipariTownStore.fullscreenOpen && !ebookStealthState.enabled}
        <IpariTownFullscreenModal />
        <BackLayer onback={() => {
            if (ipariTownStore.eavesdropSession) {
                ipariTownStore.eavesdropSession = null
            } else if (ipariTownStore.vnSession) {
                ipariTownStore.vnSession = null
            } else {
                ipariTownStore.fullscreenOpen = false
            }
        }} />
    {/if}
    {#if ipariTownStore.studioOpen && !ebookStealthState.enabled}
        <IpariTownChibiStudioModal />
        <BackLayer onback={() => { ipariTownStore.studioOpen = false }} />
    {/if}
    {#if readingModeState.activeVn}
        <VisualNovelReaderModal session={readingModeState.activeVn} />
    {/if}
    {#if activeSparkCutin && (!ebookStealthState.enabled || activeSparkCutin.preview)}
        <SparkCutinOverlay
            skinId={activeSparkCutin.skinId}
            name={activeSparkCutin.name}
            imageUrl={activeSparkCutin.imageUrl}
            skinLabel={activeSparkCutin.skinLabel}
            onShown={() => { if (activeSparkCutin && !activeSparkCutin.preview) markDailyCutinShown(activeSparkCutin.chaId) }}
            onClose={() => { activeSparkCutin = null }}
        />
    {/if}
    <SparkTouchEffects
        enabled={!ebookStealthState.enabled && activeSparkConfig.enabled && activeSparkConfig.parts.touchEffects}
        skinId={activeSparkConfig.partSkinMap.touchEffects ?? activeSparkConfig.skinId}
    />
    <ImageQuickZoom />
    {#if pluginContainerState.open}
        <BackLayer onback={() => { pluginContainerState.close?.() }} />
    {/if}
    {#if bigEditor.open}
        <BigTextEditor />
    {/if}
    {#if loadoutModalStore.open}
        <LoadoutModal />
    {/if}
    {#if onboardingModalStore.open}
        <OnboardingModal />
    {/if}
    {#if irisStore.open}
        <IrisModal />
    {/if}
    {#if customSideBarConfigDialogStore.open}
        <CustomSidebarConfig />
        <BackLayer onback={() => {customSideBarConfigDialogStore.open = false}} />
    {/if}
</main>

<style>
    .minirisu-alert-layer > :global(*) { pointer-events: auto; }
</style>
