<script lang="ts">
    import isEqual from "lodash/isEqual"
    import { tick, untrack } from "svelte"
    import { DBState, selectedCharID } from 'src/ts/stores.svelte'
    import { sleep } from "src/ts/util"
    import { alertError } from "../../ts/alert"
    import { addMetadataToElement, getDistance, ParseMarkdown, postTranslationParse, trimMarkdown, type CbsConditions, type simpleCharacterArgument } from "../../ts/parser/parser.svelte"
    import { getLLMCache, translateHTML } from "../../ts/translator/translator"
    import { getModuleAssets } from "src/ts/process/modules";
    import { getCurrentCharacter } from "src/ts/storage/database.svelte";
    import { getFileSrc } from "src/ts/globalApi.svelte";
    import { getBotIdentity, resolveSparkConfigForBot, sparkStore } from "src/ts/spark/sparkSettings.svelte";
    import { applyVerifiedRawPatch, extractSpeakerFromRawBlock, findTapFocusRange, resolveRawTapEditBlock, type RawTapEditBlock } from "src/ts/spark/sparkEngine";
    import {
        advanceActiveVnSession,
        buildReadingMsgKey,
        getRevealedBlockSet,
        getSavedVnStep,
        isMessageUnreadForReadingMode,
        markMessageCompleted,
        openVnSession,
        readingModeState,
        revealBlurBlock,
    } from "src/ts/spark/sparkReadingMode.svelte";
    import { markCharacterDirtyByIndex } from "src/ts/storage/saveTracker";
    import SparkTapEditModal from "../Others/SparkTapEditModal.svelte";
    import { applyStealthImageFolds, ebookStealthState, handleStealthAttachmentTap, observeStealthImageFolds } from "src/ts/gui/ebookStealthMode.svelte";

    interface Props {
        character?: simpleCharacterArgument|string|null
        firstMessage?: boolean
        idx?: number
        msgDisplay?: string
        name?: string
        role: string|null
        translated: boolean
        translating: boolean
        retranslate: boolean
        renderRevision?: number|string
        bodyRoot?: HTMLElement|null
        modelShortName: string
        renderRawStreaming?: boolean
        rawStreamingText?: string
    }

    let {
        character = null,
        idx = 0,
        firstMessage = false,
        msgDisplay,
        role,
        translated = $bindable(false),
        translating = $bindable(false),
        retranslate = $bindable(false),
        renderRevision = 0,
        bodyRoot,
        modelShortName = '',
        renderRawStreaming = false,
        rawStreamingText = '',
    }: Props =  $props()

    // svelte-ignore non_reactive_update
    let lastParsed = ''
    // MINIRisu: what the bubble shows. It is replaced in one step, and only once the new HTML is
    // ready, its images included. The old {#await} block drew the bubble twice per change (old text
    // as fresh nodes, then the new text) and each time the images started at zero height until they
    // loaded again. The bubble shrank and grew back, so the chat scroll jumped and, when the shrink
    // reached the bottom of the list, never came back.
    let shownHtml = $state('')
    /** Set by markParsing when something must show while it works (the translation spinner). */
    let pendingHtml: string | null = null
    let showToken = 0
    /** A broken or slow image must not hold back the new text for longer than this. */
    const IMAGE_READY_WAIT_MS = 3000
    let lastCharArg:string|simpleCharacterArgument = null
    let lastChatId = -10
    let lastRenderedRevision: number | string | null = null

    function getCbsCondition(){
        try{
            const cbsConditions:CbsConditions = {
                firstmsg: firstMessage ?? false,
                chatRole: role,
            }
            return cbsConditions
        }
        catch(e){
            return {
                firstmsg: firstMessage ?? false,
                chatRole: null,
            }
        }
    }

    let shouldRenderRawStreaming = $derived(renderRawStreaming && !translated && !retranslate)

    let activeSparkCfg = $derived.by(() => {
        sparkStore.revision
        const cur = DBState.db.characters?.[$selectedCharID]
        const id = getBotIdentity(cur)
        return resolveSparkConfigForBot(id.chaId, id.primaryName, id.altName)
    })

    let sparkEnabled = $derived(activeSparkCfg.enabled && idx >= 0)

    let sparkHostEl = $state<HTMLDivElement | null>(null)
    let pointerDownPos: { x: number; y: number } | null = null
    let blurTotalBlocks = $state(0)

    let activeRoomMeta = $derived.by(() => {
        const curChar = DBState.db.characters?.[$selectedCharID]
        const curChat = curChar?.chats?.[curChar?.chatPage ?? 0]
        const roomKey = curChat?.id
            ? `chat:${curChat.id}`
            : curChar?.chaId
                ? `char:${curChar.chaId}:${curChar?.chatPage ?? 0}`
                : undefined
        const rawMsg = curChat?.message?.[idx]
        const msgKey = buildReadingMsgKey(rawMsg, idx)
        const boundPersonaId = curChat?.bindedPersona || (curChar as any)?.extentions?.minirisuDefaultPersonaId
        const activePersona =
            (boundPersonaId && DBState.db.personas?.find((p: any) => p?.id === boundPersonaId)) ||
            DBState.db.personas?.[DBState.db.selectedPersona ?? 0]
        const userName = String(activePersona?.name || DBState.db.username || '정민')
        const charName = String((curChar as any)?.nickname || curChar?.name || name || 'Character')
        return { curChar, curChat, roomKey, rawMsg, msgKey, userName, charName }
    })

    let isUnreadReadingTarget = $derived.by(() => {
        readingModeState.revision
        if (shouldRenderRawStreaming || role !== 'char' || idx < 0) return false
        const mode = readingModeState.settings.mode
        if (mode === 'normal') return false
        return isMessageUnreadForReadingMode(
            activeRoomMeta.roomKey,
            idx,
            activeRoomMeta.msgKey,
            role ?? undefined,
            activeRoomMeta.curChat?.message,
        )
    })

    let isFirstUnreadInRoom = $derived.by(() => {
        readingModeState.revision
        if (!isUnreadReadingTarget || !activeRoomMeta.roomKey) return false
        const msgs = activeRoomMeta.curChat?.message ?? []
        for (let i = 0; i < idx; i++) {
            const m = msgs[i]
            if (m?.role === 'char') {
                const k = buildReadingMsgKey(m, i)
                if (isMessageUnreadForReadingMode(activeRoomMeta.roomKey, i, k, 'char', msgs)) {
                    return false
                }
            }
        }
        return true
    })

    let revealedSetForBlur = $derived.by(() => {
        readingModeState.revision
        if (readingModeState.settings.mode !== 'blur' || !isUnreadReadingTarget) return new Set<number>()
        return getRevealedBlockSet(activeRoomMeta.roomKey, activeRoomMeta.msgKey)
    })

    let savedVnStepForMsg = $derived.by(() => {
        readingModeState.revision
        if (!activeRoomMeta.roomKey) return 0
        return getSavedVnStep(activeRoomMeta.roomKey, activeRoomMeta.msgKey)
    })

    function buildVnSessionPayload(isReplay = false) {
        if (!activeRoomMeta.roomKey || !shownHtml.trim()) return null
        return {
            roomKey: activeRoomMeta.roomKey,
            msgIndex: idx,
            msgKey: activeRoomMeta.msgKey,
            renderedHtml: shownHtml,
            rawData: typeof activeRoomMeta.rawMsg?.data === 'string' ? activeRoomMeta.rawMsg.data : undefined,
            charName: activeRoomMeta.charName,
            userName: activeRoomMeta.userName,
            skinId: activeSparkCfg.skinId,
            chaId: activeRoomMeta.curChar?.chaId,
            isReplay,
        }
    }

    function launchVnForThisMessage() {
        const payload = buildVnSessionPayload(false)
        if (!payload) return
        openVnSession(payload)
    }

    // Auto-open or smoothly advance fullscreen Visual Novel stage for the earliest unread bot reply once ready
    $effect(() => {
        readingModeState.revision
        const html = shownHtml
        const active = readingModeState.activeVn
        if (
            readingModeState.settings.mode === 'vn' &&
            isUnreadReadingTarget &&
            isFirstUnreadInRoom &&
            html.trim().length > 0 &&
            !translating &&
            !readingModeState.vnDismissedAutoOpen[activeRoomMeta.msgKey]
        ) {
            if (active === null) {
                untrack(() => launchVnForThisMessage())
            } else if (
                !active.isReplay &&
                active.roomKey === activeRoomMeta.roomKey &&
                active.msgKey !== activeRoomMeta.msgKey &&
                idx >= active.msgIndex
            ) {
                const payload = buildVnSessionPayload(false)
                if (payload) {
                    untrack(() => advanceActiveVnSession(payload))
                }
            }
        }
    })

    // Sync Focus Blur classes onto rendered paragraph/dialogue blocks inside `sparkHostEl`
    $effect(() => {
        readingModeState.revision
        const host = sparkHostEl
        const html = shownHtml
        const blurActive = readingModeState.settings.mode === 'blur' && isUnreadReadingTarget
        if (!host || !html) {
            blurTotalBlocks = 0
            return
        }

        // Tag fallback paragraphs if Spark isn't active on this bubble
        const existingTagged = host.querySelectorAll<HTMLElement>('[data-spark-block]')
        if (existingTagged.length === 0) {
            let fbIdx = 0
            host.querySelectorAll<HTMLElement>('p, blockquote, li').forEach((el) => {
                if ((el.textContent ?? '').trim().length >= 2) {
                    el.setAttribute('data-reading-fb-block', String(fbIdx++))
                }
            })
        }

        const targets = host.querySelectorAll<HTMLElement>('[data-spark-block], [data-reading-fb-block]')
        if (!blurActive) {
            blurTotalBlocks = 0
            targets.forEach((el) => {
                el.classList.remove('spark-blur-locked', 'spark-blur-cue-locked')
            })
            return
        }

        const uniqueIds = new Set<number>()
        targets.forEach((el) => {
            const rawId = el.getAttribute('data-spark-block') ?? el.getAttribute('data-reading-fb-block')
            const num = rawId !== null ? Number(rawId) : NaN
            if (Number.isFinite(num)) uniqueIds.add(num)
        })
        blurTotalBlocks = uniqueIds.size

        const revealed = revealedSetForBlur
        targets.forEach((el) => {
            const rawId = el.getAttribute('data-spark-block') ?? el.getAttribute('data-reading-fb-block')
            const num = rawId !== null ? Number(rawId) : NaN
            if (!Number.isFinite(num)) return
            const isLocked = !revealed.has(num)
            if (el.classList.contains('x-risu-spark-edit-cue-label')) {
                el.classList.toggle('spark-blur-cue-locked', isLocked)
                el.classList.remove('spark-blur-locked')
            } else {
                el.classList.toggle('spark-blur-locked', isLocked)
            }
        })
    })

    function handleHostPointerDown(e: PointerEvent) {
        pointerDownPos = { x: e.clientX, y: e.clientY }
    }

    let tapEditTarget = $state<{
        block: RawTapEditBlock | null
        fullMessage: string
        isFullFallback: boolean
        focusRange: { start: number; end: number } | null
        clickedSnippet: string
        speakerName: string | null
        roomKey?: string
        userName?: string
    } | null>(null)

    function findClickableTextBlock(target: HTMLElement): HTMLElement | null {
        const sparkBlock = target.closest<HTMLElement>(
            '.x-risu-spark-edit-narration, .x-risu-spark-edit-cue-dialogue, .x-risu-spark-edit-thought, .x-risu-spark-edit-cue-label, .x-risu-spark-edit-orphan, .x-risu-spark-tip-box'
        )
        if (sparkBlock) return sparkBlock

        // Also allow tapping inside custom HTML/CSS blocks (e.g., status cards, styled divs/paragraphs)
        let cur: HTMLElement | null = target
        while (cur && !cur.classList.contains('spark-body-host')) {
            if (
                cur.classList.contains('x-risu-ssp-message') ||
                cur.classList.contains('x-risu-ssp-copy') ||
                cur.classList.contains('x-risu-ssp-layout')
            ) {
                break
            }
            const tag = cur.tagName.toLowerCase()
            if (['p', 'li', 'blockquote', 'div', 'section', 'article', 'td', 'th', 'span'].includes(tag)) {
                const len = (cur.textContent ?? '').trim().length
                if (len >= 4 && len <= 2500) {
                    return cur
                }
            }
            cur = cur.parentElement
        }
        return null
    }

    function handleSparkBlockClick(e: MouseEvent) {
        if (pointerDownPos) {
            const moved = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y)
            pointerDownPos = null
            if (moved > 12) return
        }
        if (window.getSelection && String(window.getSelection()).trim().length > 0) return
        const target = e.target as HTMLElement | null
        if (!target) return
        if (handleStealthAttachmentTap(target)) {
            e.stopPropagation()
            return
        }
        // Touch priority: image zoom, buttons, links, disclosures, TTS dot, GTN controls always win
        if (target.closest('img, a, button, input, textarea, select, label, summary, .x-risu-spark-tts, .x-risu-spark-gt-original, .x-risu-ssp-view-toggle')) return

        // Focus Blur (Unlock-as-you-read): first tap on a locked block reveals it; second tap opens edit

        if (readingModeState.settings.mode === 'blur' && isUnreadReadingTarget && activeRoomMeta.roomKey) {
            const blurEl = target.closest<HTMLElement>('[data-spark-block], [data-reading-fb-block]')
            if (blurEl) {
                const rawId = blurEl.getAttribute('data-spark-block') ?? blurEl.getAttribute('data-reading-fb-block')
                const bIdx = rawId !== null ? Number(rawId) : NaN
                if (Number.isFinite(bIdx) && !revealedSetForBlur.has(bIdx)) {
                    e.stopPropagation()
                    revealBlurBlock(
                        activeRoomMeta.roomKey,
                        activeRoomMeta.msgKey,
                        bIdx,
                        blurTotalBlocks,
                        activeRoomMeta.curChat?.message,
                    )
                    return
                }
            }
        }

        if (!sparkEnabled) return
        const blockEl = findClickableTextBlock(target)
        if (!blockEl) return
        const char = DBState.db.characters?.[$selectedCharID]
        const chat = char?.chats?.[char.chatPage ?? 0]
        const msg = chat?.message?.[idx]
        if (!msg || typeof msg.data !== 'string') return
        const clickedText = (blockEl.textContent ?? '').trim()
        if (!clickedText) return
        const parentEl = blockEl.parentElement && !blockEl.parentElement.classList.contains('spark-body-host')
            ? blockEl.parentElement
            : null
        const parentContextText = parentEl ? (parentEl.textContent ?? '').trim() : undefined

        let resolved = resolveRawTapEditBlock(msg.data, clickedText, parentContextText)
        // If tapping a tiny inner `<span>` inside a custom CSS dialogue card yielded nothing or a tiny fragment,
        // promote once to the enclosing card/paragraph element (<= 1600 visible chars) so the whole dialogue opens!
        if (
            (!resolved || (resolved.kind === 'substring' && resolved.rawText.length < 18)) &&
            parentEl &&
            parentContextText &&
            parentContextText.length >= 6 &&
            parentContextText.length <= 1600
        ) {
            const promoted = resolveRawTapEditBlock(msg.data, parentContextText)
            if (promoted) resolved = promoted
        }

        const focusRange = resolved
            ? { start: resolved.start, end: resolved.end }
            : findTapFocusRange(msg.data, clickedText, parentContextText)
        const clickedSnippet = clickedText.replace(/\s+/g, ' ').slice(0, 20)
        const roomKey = chat?.id ? `chat:${chat.id}` : (char?.chaId ? `char:${char.chaId}` : undefined)
        const boundPersonaId = chat?.bindedPersona || (char as any)?.extentions?.minirisuDefaultPersonaId
        const activePersona =
            (boundPersonaId && DBState.db.personas?.find((p: any) => p?.id === boundPersonaId)) ||
            DBState.db.personas?.[DBState.db.selectedPersona ?? 0]
        const userName = String(activePersona?.name || DBState.db.username || '')
        const speakerName = resolved ? extractSpeakerFromRawBlock(resolved.rawText) : null
        if (resolved) {
            tapEditTarget = {
                block: resolved,
                fullMessage: msg.data,
                isFullFallback: false,
                focusRange,
                clickedSnippet,
                speakerName,
                roomKey,
                userName,
            }
        } else {
            // S1 safety: never guess offsets when CBS/regex generated text; open full message with auto-focus & quick-find bar
            tapEditTarget = {
                block: null,
                fullMessage: msg.data,
                isFullFallback: true,
                focusRange,
                clickedSnippet,
                speakerName: null,
                roomKey,
                userName,
            }
        }
    }

    function applyTapEdit(nextText: string) {
        if (!tapEditTarget) return
        const charIdx = $selectedCharID
        const char = DBState.db.characters?.[charIdx]
        const chatIdx = char?.chatPage ?? 0
        const msg = char?.chats?.[chatIdx]?.message?.[idx]
        if (!msg || typeof msg.data !== 'string') { tapEditTarget = null; return }

        if (tapEditTarget.isFullFallback || !tapEditTarget.block) {
            msg.data = nextText
            char.reloadKeys = (char.reloadKeys ?? 0) + 1
            markCharacterDirtyByIndex(DBState.db.characters, charIdx, chatIdx)
        } else {
            const updated = applyVerifiedRawPatch(msg.data, tapEditTarget.block, nextText)
            if (updated !== null) {
                msg.data = updated
                char.reloadKeys = (char.reloadKeys ?? 0) + 1
                markCharacterDirtyByIndex(DBState.db.characters, charIdx, chatIdx)
            }
        }
        tapEditTarget = null
    }

    function applyTapDelete() {
        if (!tapEditTarget || !tapEditTarget.block) { tapEditTarget = null; return }
        const charIdx = $selectedCharID
        const char = DBState.db.characters?.[charIdx]
        const chatIdx = char?.chatPage ?? 0
        const msg = char?.chats?.[chatIdx]?.message?.[idx]
        if (!msg || typeof msg.data !== 'string') { tapEditTarget = null; return }
        const updated = applyVerifiedRawPatch(msg.data, tapEditTarget.block, null)
        if (updated !== null) {
            msg.data = updated
            char.reloadKeys = (char.reloadKeys ?? 0) + 1
            markCharacterDirtyByIndex(DBState.db.characters, charIdx, chatIdx)
        }
        tapEditTarget = null
    }

    const markParsing = async (data: string, charArg: string | simpleCharacterArgument, chatID: number, requestedRevision: number | string, tries?:number) => {
        // track 'translated' and 'retranslate' state
        translated;
        retranslate;
        const preservePendingContent = lastRenderedRevision !== null && requestedRevision !== lastRenderedRevision
        let lastParsedQueue = ''
        let mode = 'notrim' as const
        try {
            if((!isEqual(lastCharArg, charArg)) || (chatID !== lastChatId)){
                lastParsedQueue = ''
                lastCharArg = charArg
                lastChatId = chatID
                let translateText = false
                try {
                    if(DBState.db.autoTranslate){
                        if(DBState.db.autoTranslateCachedOnly && DBState.db.translatorType === 'llm'){
                            const cache = DBState.db.translateBeforeHTMLFormatting
                            ? await getLLMCache(data)
                            : !DBState.db.legacyTranslation
                            ? await getLLMCache(await ParseMarkdown(data, charArg, 'pretranslate', chatID, getCbsCondition()))
                            : await getLLMCache(await ParseMarkdown(data, charArg, mode, chatID, getCbsCondition()))
                  
                            translateText = cache !== null
                        }
                        else{
                            translateText = true
                        }
                    }

                    const lastTranslated = translated

                    setTimeout(() => {
                            translated = translateText
                    }, 10)

                    // State change of `translated` triggers markParsing again,
                    // causing redundant translation attempts
                    if (lastTranslated !== translateText) {
                        return;
                    }
                } catch (error) {
                    console.error(error)
                }
            }
            if(retranslate || translated){
                if (DBState.db.showTranslationLoading && !preservePendingContent) {
                    lastParsed = pendingHtml = `<div style="display:flex;justify-content:center;align-items:center;height:48px;"><div style="animation: spin 1s linear infinite; border-radius: 50%; height: 32px; width: 32px; border: 2px solid #3b82f6; border-top: 2px solid transparent;"></div></div><style>@keyframes spin { to { transform: rotate(360deg); } }</style>`
                }

                let transResult
                
                if(DBState.db.translatorType === 'llm' && DBState.db.translateBeforeHTMLFormatting){
                    await sleep(100)
                    translating = true
                    data = await translateHTML(data, false, charArg, chatID, retranslate)
                    translating = false
                    const marked = await ParseMarkdown(data, charArg, mode, chatID, getCbsCondition())
                    lastParsedQueue = marked
                    lastCharArg = charArg
                    transResult = marked
                }
                else if(!DBState.db.legacyTranslation){
                    const marked = await ParseMarkdown(data, charArg, 'pretranslate', chatID, getCbsCondition())
                    translating = true
                    const translated = await postTranslationParse(await translateHTML(marked, false, charArg, chatID, retranslate))
                    translating = false
                    lastParsedQueue = translated
                    lastCharArg = charArg
                    transResult = translated
                }
                else{
                    const marked = await ParseMarkdown(data, charArg, mode, chatID, getCbsCondition())
                    translating = true
                    const translated = await translateHTML(marked, false, charArg, chatID, retranslate)
                    translating = false
                    lastParsedQueue = translated
                    lastCharArg = charArg
                    transResult = translated
                }

                setTimeout(() => {
                    retranslate = false
                }, 10);

                return transResult
            }
            else{
                const marked = await ParseMarkdown(data, charArg, mode, chatID, getCbsCondition())
                lastParsedQueue = marked
                lastCharArg = charArg
                return marked
            }   
        } catch (error) {
            //retry
            if(tries > 2){
                const wrapped = new Error(`Error while parsing chat message: ${error?.message ?? error}`)
                if(error instanceof Error){
                    wrapped.stack = error.stack
                }
                alertError(wrapped)
                return data
            }
            const retried = await markParsing(data, charArg, chatID, requestedRevision, (tries ?? 0) + 1)
            if (retried !== undefined) {
                lastParsedQueue = retried
            }
            return retried
        }
        finally{
            //since trimMarkdown is fast, we don't need to cache it
            lastParsed = lastParsedQueue
            lastRenderedRevision = requestedRevision
        }
    }

    /** Gives asset-name images their real file source, like the old live-DOM checkImg did. */
    async function resolveAssetImages(root: ParentNode) {
        if(!DBState.db.newImageHandlingBeta){
            return
        }
        const imgs = root.querySelectorAll('img:not([src^="data:"]):not([src^="http:"]):not([src^="https:"]):not([src^="blob:"]):not([src^="file:"]):not([src^="tauri:"]):not([noimage])') as NodeListOf<HTMLImageElement>
        if (imgs.length === 0) {
            return
        }
        const currentCharacter = getCurrentCharacter()
        const styl = currentCharacter.prebuiltAssetStyle
        const assets = getModuleAssets().concat(currentCharacter.additionalAssets ?? [])
        const normalizedAssets = assets.map((asset) => {
            return {
                name: asset[0].toLocaleLowerCase(),
                path: asset[1]
            }
        })
        const exactAssets = new Map(normalizedAssets.map((asset) => [asset.name, asset.path]))

        await Promise.all(Array.from(imgs).map(async (img) => {
            const name = img.getAttribute('src')?.toLocaleLowerCase() || ''

            if(
                name.length > 200 ||
                name.includes(':')
            ){
                img.setAttribute('noimage', 'true')
                return
            }

            const foundAsset = exactAssets.get(name)
            if(foundAsset){
                img.classList.add('root-loaded-image')
                img.classList.add('root-loaded-image-' + styl)
                img.setAttribute('src', await getFileSrc(foundAsset))
                return
            }

            if(name.length < 3){
                img.setAttribute('noimage', 'true')
                return
            }
            const prefixLoc = name.lastIndexOf('.')
            const prefix = prefixLoc > 0 ? name.substring(0, prefixLoc) : ''
            let currentDistance = 1000
            let currentFound = ''
            for(const asset of normalizedAssets){
                if(!asset.name.startsWith(prefix)){
                    continue
                }
                const distance = getDistance(name, asset.name)
                if(distance < currentDistance){
                    currentDistance = distance
                    currentFound = asset.path
                }
            }
            if(currentFound){
                img.setAttribute('src', await getFileSrc(currentFound))
                if(img.classList.length === 0){
                    img.classList.add('root-loaded-image')
                    img.classList.add('root-loaded-image-' + styl)
                }
                img.removeAttribute('noimage')
            }
            else{
                img.setAttribute('noimage', 'true')
            }
        }))
    }

    /**
     * Loads every image of the new HTML before it is shown. An image the page has already loaded
     * is drawn at its real size the moment its element is created, so the bubble gets its final
     * height in the same step as the new text instead of shrinking and growing back.
     * Returns the loaders; they must stay referenced until the new HTML is on screen.
     */
    async function preloadImages(root: ParentNode): Promise<HTMLImageElement[]> {
        const sources = new Set<string>()
        root.querySelectorAll('img[src]').forEach((img) => {
            const src = img.getAttribute('src')
            if(src && !img.hasAttribute('noimage')){
                sources.add(src)
            }
        })
        const loaders = Array.from(sources).map((src) => {
            const loader = new Image()
            loader.src = src
            return loader
        })
        if(loaders.length > 0){
            let timer: ReturnType<typeof setTimeout> | undefined
            await Promise.race([
                Promise.all(loaders.map((loader) => loader.decode().catch(() => {}))),
                new Promise<void>((resolve) => { timer = setTimeout(resolve, IMAGE_READY_WAIT_MS) }),
            ])
            clearTimeout(timer)
        }
        return loaders
    }

    /** Turns parsed markdown into the HTML the bubble will show, with its images ready. */
    async function prepareForDisplay(md: string): Promise<{ html: string, loaders: HTMLImageElement[] }> {
        const html = trimMarkdown(md)
        if(!html.includes('<img')){
            return { html, loaders: [] }
        }
        const template = document.createElement('template')
        template.innerHTML = html
        await resolveAssetImages(template.content)
        const loaders = await preloadImages(template.content)
        return { html: template.innerHTML, loaders }
    }

    let markParsingResult = $derived.by(() => {
        // Re-render messages when Spark skin/parts or breath-splitting toggle changes
        sparkStore.revision
        const breathFlag = readingModeState.settings.breathSplit ? 'b1' : 'b0'
        return markParsing(msgDisplay, character, idx, `${renderRevision}:${breathFlag}`)
    })

    $effect(() => {
        if(shouldRenderRawStreaming){
            return
        }
        const run = markParsingResult
        const token = ++showToken
        if(pendingHtml !== null){
            shownHtml = pendingHtml
            pendingHtml = null
        }
        run.then(async (md) => {
            // undefined: this run only switched the translation state and a new run is on its way.
            if(token !== showToken || md === undefined){
                return
            }
            const prepared = await prepareForDisplay(md)
            if(token !== showToken){
                return
            }
            shownHtml = prepared.html
            // Keep the loaders until the new elements exist, so the images stay in the page's cache.
            await tick()
            prepared.loaders.length = 0
        })
    })
    $effect(() => {
        const stealthOn = ebookStealthState.enabled
        shownHtml
        const host = sparkHostEl
        if (!host) return
        applyStealthImageFolds(host, stealthOn)
        if (stealthOn) {
            return observeStealthImageFolds(host)
        }
    })
</script>

{#if shouldRenderRawStreaming}
    {#if sparkEnabled}
        <section class="x-risu-ssp-message x-risu-ssp-skin-{activeSparkCfg.skinId} {activeSparkCfg.offClasses.map((c) => 'x-risu-' + c).join(' ')}">
            <div class="x-risu-ssp-copy whitespace-pre-wrap">{rawStreamingText}</div>
        </section>
    {:else}
        <span class="whitespace-pre-wrap">{rawStreamingText}</span>
    {/if}
{:else if readingModeState.settings.mode === 'vn' && isUnreadReadingTarget}
    <div class="vn-stage-card">
        <div class="vn-stage-card-left">
            <span class="vn-stage-badge">미연시 모드</span>
            <span class="vn-stage-title">
                {savedVnStepForMsg > 0
                    ? `${activeRoomMeta.charName}의 응답 (${savedVnStepForMsg + 1}번째 장면부터 이어 읽기)`
                    : `${activeRoomMeta.charName}의 새 응답이 도착했어요`}
            </span>
        </div>
        <div class="vn-stage-card-btns">
            <button type="button" class="vn-card-play" onclick={launchVnForThisMessage}>
                ▶ {savedVnStepForMsg > 0 ? '이어 읽기' : '미연시로 읽기'}
            </button>
            <button
                type="button"
                class="vn-card-skip"
                onclick={() => {
                    if (activeRoomMeta.roomKey) {
                        markMessageCompleted(activeRoomMeta.roomKey, activeRoomMeta.msgKey, activeRoomMeta.curChat?.message)
                    }
                }}
            >
                일반 본문 보기
            </button>
        </div>
    </div>
{:else if sparkEnabled || (readingModeState.settings.mode === 'blur' && isUnreadReadingTarget)}
    {#if readingModeState.settings.mode === 'blur' && isUnreadReadingTarget && blurTotalBlocks > 0}
        <div class="blur-progress-bar">
            <span class="blur-progress-info">
                블러 깨워 읽기 · <b>{revealedSetForBlur.size}</b> / {blurTotalBlocks}
                <small>(문단을 탭하면 켜져요)</small>
            </span>
            <button
                type="button"
                class="blur-unlock-all"
                onclick={() => {
                    if (activeRoomMeta.roomKey) {
                        markMessageCompleted(activeRoomMeta.roomKey, activeRoomMeta.msgKey, activeRoomMeta.curChat?.message)
                    }
                }}
            >
                한 번에 다 켜기
            </button>
        </div>
    {/if}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
        class="spark-body-host"
        bind:this={sparkHostEl}
        onpointerdown={handleHostPointerDown}
        onclick={handleSparkBlockClick}
    >
        {@html addMetadataToElement(shownHtml, modelShortName)}
    </div>
    {#if tapEditTarget}
        <SparkTapEditModal
            initialText={tapEditTarget.isFullFallback ? tapEditTarget.fullMessage : (tapEditTarget.block?.rawText ?? '')}
            isFullMessageFallback={tapEditTarget.isFullFallback}
            blockKind={tapEditTarget.block?.kind}
            focusRange={tapEditTarget.focusRange}
            initialSearch={tapEditTarget.clickedSnippet}
            speakerName={tapEditTarget.speakerName}
            roomKey={tapEditTarget.roomKey}
            userName={tapEditTarget.userName}
            onSave={applyTapEdit}
            onDelete={applyTapDelete}
            onOpenFullMessage={() => {
                if (tapEditTarget) {
                    tapEditTarget = { ...tapEditTarget, isFullFallback: true }
                }
            }}
            onClose={() => { tapEditTarget = null }}
        />
    {/if}
{:else}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
        class="spark-body-host spark-nonspark-host"
        bind:this={sparkHostEl}
        onclick={(e) => {
            if (handleStealthAttachmentTap(e.target as HTMLElement | null)) {
                e.stopPropagation()
            }
        }}
    >
        {@html addMetadataToElement(shownHtml, modelShortName)}
    </div>
{/if}

<style>
    .spark-body-host :global(.spark-blur-locked) {
        filter: blur(5.8px);
        opacity: 0.32;
        user-select: none;
        cursor: pointer;
        transition: filter 0.24s ease, opacity 0.24s ease;
        border-radius: 4px;
    }
    .spark-body-host :global(.spark-blur-cue-locked) {
        opacity: 0.72;
        cursor: pointer;
        transition: opacity 0.2s ease;
    }
    .spark-body-host :global([data-spark-block]),
    .spark-body-host :global([data-reading-fb-block]) {
        transition: filter 0.24s ease, opacity 0.24s ease;
    }
    .blur-progress-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin: 4px 0 6px;
        padding: 5px 10px;
        border-radius: 8px;
        background: rgba(18, 21, 28, 0.78);
        border: 1px solid rgba(186, 230, 253, 0.18);
        font-size: 11.5px;
        color: #cbd5e1;
    }
    .blur-progress-info b {
        color: #7dd3fc;
    }
    .blur-progress-info small {
        color: #64748b;
        margin-left: 3px;
        font-size: 10.5px;
    }
    .blur-unlock-all {
        font-size: 11px;
        font-weight: 600;
        padding: 2px 8px;
        border-radius: 5px;
        color: #bae6fd;
        background: rgba(125, 211, 252, 0.12);
        border: 1px solid rgba(125, 211, 252, 0.28);
        white-space: nowrap;
    }
    .vn-stage-card {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 10px;
        margin: 8px 0;
        padding: 12px 14px;
        border-radius: 11px;
        background: #13161e;
        border: 1px solid rgba(186, 230, 253, 0.22);
    }
    .vn-stage-card-left {
        display: flex;
        flex-direction: column;
        gap: 3px;
        min-width: 0;
    }
    .vn-stage-badge {
        width: fit-content;
        font-size: 10px;
        font-weight: 800;
        letter-spacing: 0.06em;
        padding: 1px 6px;
        border-radius: 4px;
        background: rgba(125, 211, 252, 0.16);
        color: #7dd3fc;
    }
    .vn-stage-title {
        font-size: 13px;
        font-weight: 600;
        color: #e2e8f0;
    }
    .vn-stage-card-btns {
        display: flex;
        align-items: center;
        gap: 6px;
    }
    .vn-card-play {
        padding: 6px 12px;
        border-radius: 7px;
        font-size: 12px;
        font-weight: 700;
        background: rgba(125, 211, 252, 0.2);
        border: 1px solid rgba(125, 211, 252, 0.48);
        color: #e0f2fe;
        white-space: nowrap;
    }
    .vn-card-skip {
        padding: 6px 10px;
        border-radius: 7px;
        font-size: 11.5px;
        color: #94a3b8;
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(148, 163, 184, 0.2);
        white-space: nowrap;
    }
</style>
