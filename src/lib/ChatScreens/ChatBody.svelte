<script lang="ts">
    import isEqual from "lodash/isEqual"
    import { tick } from "svelte"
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
    import { markCharacterDirtyByIndex } from "src/ts/storage/saveTracker";
    import SparkTapEditModal from "../Others/SparkTapEditModal.svelte";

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
        if (!sparkEnabled) return
        if (window.getSelection && String(window.getSelection()).trim().length > 0) return
        const target = e.target as HTMLElement | null
        if (!target) return
        // Touch priority: image zoom, buttons, links, disclosures, TTS dot, GTN controls always win
        if (target.closest('img, a, button, input, textarea, select, label, summary, .x-risu-spark-tts, .x-risu-spark-gt-original, .x-risu-ssp-view-toggle')) return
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
        // Re-render messages when Spark skin/parts settings change
        sparkStore.revision
        return markParsing(msgDisplay, character, idx, renderRevision)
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
</script>

{#if shouldRenderRawStreaming}
    {#if sparkEnabled}
        <section class="x-risu-ssp-message x-risu-ssp-skin-{activeSparkCfg.skinId} {activeSparkCfg.offClasses.map((c) => 'x-risu-' + c).join(' ')}">
            <div class="x-risu-ssp-copy whitespace-pre-wrap">{rawStreamingText}</div>
        </section>
    {:else}
        <span class="whitespace-pre-wrap">{rawStreamingText}</span>
    {/if}
{:else if sparkEnabled}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="spark-body-host" onclick={handleSparkBlockClick}>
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
    {@html addMetadataToElement(shownHtml, modelShortName)}
{/if}
