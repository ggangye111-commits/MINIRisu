import { allowedDbKeys, customProviderStore, getV2PluginAPIs, handlePluginInstallViaPlugin, pluginV2, safeWriteCharacter, type EditFunction, type PluginV2ProviderArgument, type PluginV2ProviderOptions, type RisuPlugin } from "../plugins.svelte";
import type { ScriptMode } from "src/ts/process/scripts";
import { pluginRunSignature, pluginsToStop } from './pluginReloadPlan';
import { holdKeepAliveForPlugin, releaseAllPluginKeepAlives, releasePluginKeepAlive, updatePluginKeepAlive, withPluginAutoKeepAlive } from 'src/ts/android/keepAlive';
import { SandboxHost } from "./factory";
import { createPluginScriptHashGetter, runWithPluginPermission, type PluginPermission } from "./pluginPermissionCache";
import { getDatabase } from "src/ts/storage/database.svelte";
import { markCharacterDirty, markCharacterDirtyByIndex } from "src/ts/storage/saveTracker";
import { SafeLocalPluginStorage } from "../pluginSafeClass";
import DOMPurify from 'dompurify';
import { additionalChatMenu, additionalFloatingActionButtons, additionalHamburgerMenu, additionalSettingsMenu, bodyIntercepterStore, chatPanelStore, DBState, selectedCharID, type MenuDef } from "src/ts/stores.svelte";
import { v4 } from "uuid";
import { sleep } from "src/ts/util";
import { alertConfirm, alertError, alertNormal } from "src/ts/alert";
import { language } from "src/lang";
import { checkCharOrder, forageStorage, getFetchLogs, getFileSrc } from "src/ts/globalApi.svelte";
import {
    addMinirisuPluginEventListener,
    applyMessagePatch,
    buildCharacterListLite,
    buildCharacterDirectory,
    sliceChatMessages,
    cleanupMinirisuPluginEventListeners,
    clearOpenPluginContainer,
    emitMinirisuPluginEvent,
    ensureMinirisuRoomWatcher,
    ensureMinirisuReplyEvents,
    registerOpenPluginContainer,
    removeMinirisuPluginEventListener,
    upsertLorebookEntryInList,
    replaceCharacterAssets,
    prepareCharacterForAdd,
    canWriteCharacterToIndex,
    canWriteChatToIndex,
    type MinirisuPluginEventName,
} from "./minirisuPluginBridge.svelte";
import { createBlankChar } from "src/ts/characters";
import { changeColorScheme, updateColorScheme, updateTextThemeAndCSS, type ColorScheme } from "src/ts/gui/colorscheme";
import { isNodeServer, isTauri } from "src/ts/platform";
import { get } from "svelte/store";
import { registerMCPModule, unregisterMCPModule } from "src/ts/process/mcp/pluginmcp";
import { pluginStorage } from "src/ts/process/coldstorage.svelte";
import { getInlayAsset } from "src/ts/process/files/inlays";
import { getLLMCache, searchLLMCache } from "src/ts/translator/translator";
import { hasher, risuChatParser, type CbsConditions } from "src/ts/parser/parser.svelte";
import localforage from "localforage";
import { LLMFlags, LLMFormat, LLMProvider, LLMTokenizer, type LLMModel } from "src/ts/model/types";
import { sendChat as processSendChat, doingChat } from "src/ts/process/index.svelte";
import { insertCharReply, type InsertCharReplyOptions } from "src/ts/process/insertCharReply";
import { emitIllustrationBatchSettled } from "src/ts/gui/replyAutoJump";
import { viewedTarget, workingTarget, type ChatTarget } from "src/ts/process/chatTarget";
import { hydrateAllLazyChats, hydrateCharacterChats, hydrateChat } from "src/ts/storage/lazyChats.svelte";
import { processScriptFull } from "src/ts/process/scripts";
import { getModelInfo } from "src/ts/model/modellist";
import type { ModelModeExtended } from "src/ts/process/request/shared";
import { requestChatDataMain } from "src/ts/process/request/request";
import { getModuleLorebooks } from "src/ts/process/modules";
import { createInlayFromData } from "src/ts/process/files/inlays";
import {
    registerTTSPreprocessor,
    unregisterTTSPreprocessor,
    registerTTSPostprocessor,
    unregisterTTSPostprocessor,
    type BeforeTTSContext,
    type BeforeTTSResult,
    type AfterTTSContext,
    type AfterTTSResult,
    type TTSHookFn,
} from "src/ts/process/ttsHooks";
import isEqual from "lodash/isEqual";

/*
    V3 API for RisuAI Plugins

    Before adding new APIs here, please check the limitations

    - APIs must be a functions
        - If you want nested objects, first add as a plain function, `_getPluginStorage` for example
            And add it too _getAliases function ({'pluginStorage':{'getItem': '_getPluginStorage', ... }})
            This will make pluginStorage.getItem() work in plugins
        - If you need constants, use _getPropertiesForInitialization to set them up
            For example apiVersion and apiVersionCompatibleWith are set this way,
            Accessable in plugins as risuai.apiVersion
    - APIs must return, or accept as parameters, only the following types:
        - Serializable data (string, number, boolean, null, array, object)
        - Class instances marked with __classType = 'REMOTE_REQUIRED'
        - Callback functions (only as parameters)
        - Note that Class or Callbacks inside arrays or objects are not supported
*/

const pluginChannel = new Map<string, Function>();
type TrackedEventListener = {
    eventTarget: EventTarget
    type: string
    listener: EventListenerOrEventListenerObject
    options: AddEventListenerOptions
    /** Plugin that registered it, so reloading one plugin removes only its own listeners. */
    owner: string
};
const pluginEventListeners: TrackedEventListener[] = [];

export function serializeDomEvent(event: Event): Record<string, any> {
    const out: Record<string, any> = {
        type: event.type,
    };

    const target = event.target;
    if (target instanceof Element) {
        out.targetTag = target.tagName.toLowerCase();
        out.targetId = target.id || '';
        out.targetClass = typeof target.className === 'string'
            ? target.className
            : (target.getAttribute('class') || '');
        if (target instanceof HTMLElement || target instanceof SVGElement) {
            out.targetDataset = { ...target.dataset };
        }
    }

    if ('altKey' in event) {
        const mod = event as MouseEvent | KeyboardEvent | TouchEvent;
        out.altKey = mod.altKey;
        out.ctrlKey = mod.ctrlKey;
        out.shiftKey = mod.shiftKey;
        out.metaKey = mod.metaKey;
    }

    if (typeof MouseEvent !== 'undefined' && event instanceof MouseEvent) {
        out.clientX = event.clientX;
        out.clientY = event.clientY;
        out.pageX = event.pageX;
        out.pageY = event.pageY;
        out.screenX = event.screenX;
        out.screenY = event.screenY;
        out.offsetX = event.offsetX;
        out.offsetY = event.offsetY;
        out.movementX = event.movementX;
        out.movementY = event.movementY;
        out.button = event.button;
        out.buttons = event.buttons;
    }

    if (typeof PointerEvent !== 'undefined' && event instanceof PointerEvent) {
        out.pointerId = event.pointerId;
        out.pointerType = event.pointerType;
        out.pressure = event.pressure;
        out.isPrimary = event.isPrimary;
    }

    if (typeof WheelEvent !== 'undefined' && event instanceof WheelEvent) {
        out.deltaX = event.deltaX;
        out.deltaY = event.deltaY;
        out.deltaZ = event.deltaZ;
        out.deltaMode = event.deltaMode;
    }

    if (typeof KeyboardEvent !== 'undefined' && event instanceof KeyboardEvent) {
        out.key = event.key;
        out.code = event.code;
        out.repeat = event.repeat;
    }

    if ('touches' in event || 'changedTouches' in event) {
        const mapTouchList = (list: TouchList | undefined) => {
            if (!list) return [];
            const items = [];
            for (let i = 0; i < list.length; i++) {
                const t = list[i];
                items.push({
                    identifier: t.identifier,
                    clientX: t.clientX,
                    clientY: t.clientY,
                    pageX: t.pageX,
                    pageY: t.pageY,
                    screenX: t.screenX,
                    screenY: t.screenY,
                    force: typeof t.force === 'number' ? t.force : 0,
                });
            }
            return items;
        };
        const te = event as TouchEvent;
        out.touches = mapTouchList(te.touches);
        out.targetTouches = mapTouchList(te.targetTouches);
        out.changedTouches = mapTouchList(te.changedTouches);
    }

    if ('value' in (target as any) && typeof (target as any)?.value === 'string') {
        out.value = (target as HTMLInputElement).value;
    }

    return out;
}

export class SafeElement {
    #element: Element;
    #eventTarget: EventTarget;  // Differs from #element for SafeDocument
    #owner: string;  // Plugin this handle was given to; elements reached from it belong to the same plugin
    __classType = 'REMOTE_REQUIRED' as const;

    constructor(element: Element, eventTarget?: EventTarget, owner = '') {
        this.#element = element;
        this.#eventTarget = eventTarget ?? element;
        this.#owner = owner;
    }

    /** A handle for another element, owned by the same plugin as this one. */
    protected wrap(element: Element): SafeElement {
        return new SafeElement(element, undefined, this.#owner);
    }

    public appendChild(child: SafeElement) {
        this.#element.appendChild(child.#element);
    }

    public removeChild(child: SafeElement) {
        this.#element.removeChild(child.#element);
    }

    public replaceChild(newChild: SafeElement, oldChild: SafeElement) {
        this.#element.replaceChild(newChild.#element, oldChild.#element);
    }

    public replaceWith(newElement: SafeElement) {
        this.#element.replaceWith(newElement.#element);
    }

    public cloneNode(deep: boolean = false): SafeElement {
        const cloned = this.#element.cloneNode(deep);
        return this.wrap(cloned as Element);
    }

    public prepend(child: SafeElement) {
        this.#element.prepend(child.#element);
    }

    public remove() {
        this.#element.remove();
    }

    public innerText(): string {
        if (this.#element instanceof HTMLElement && typeof this.#element.innerText === 'string') {
            return this.#element.innerText;
        }
        return this.#element.textContent ?? '';
    }

    public textContent(): string | null {
        return this.#element.textContent;
    }

    public setTextContent(value: string) {
        this.#element.textContent = value;
    }

    public setInnerText(value: string) {
        if (this.#element instanceof HTMLElement) {
            this.#element.innerText = value;
            return;
        }
        this.#element.textContent = value;
    }

    public setAttribute(name: string, value: string) {
        this.#element.setAttribute(name, value);
    }
    public getAttribute(name: string): string | null {
        return this.#element.getAttribute(name);
    }
    public removeAttribute(name: string) {
        this.#element.removeAttribute(name);
    }
    public hasAttribute(name: string): boolean {
        return this.#element.hasAttribute(name);
    }
    public setStyle(property: string, value: string) {
        const style = (this.#element as HTMLElement | SVGElement).style as any;
        if (style) {
            if (property.startsWith('--') && typeof style.setProperty === 'function') {
                style.setProperty(property, value);
            } else {
                style[property] = value;
            }
        }
    }
    public getStyle(property: string): string {
        const style = (this.#element as HTMLElement | SVGElement).style as any;
        if (!style) return '';
        if (property.startsWith('--') && typeof style.getPropertyValue === 'function') {
            return style.getPropertyValue(property);
        }
        return style[property] ?? '';
    }
    public getStyleAttribute(): string {
        return this.#element.getAttribute('style') || '';
    }
    public setStyleAttribute(value: string) {
        this.#element.setAttribute('style', value);
    }
    public addClass(className: string) {
        this.#element.classList.add(className);
    }
    public removeClass(className: string) {
        this.#element.classList.remove(className);
    }
    public setClassName(className: string){
        if (typeof (this.#element as HTMLElement).className === 'string') {
            (this.#element as HTMLElement).className = className;
        } else {
            this.#element.setAttribute('class', className);
        }
    }
    public getClassName(){
        if (typeof (this.#element as HTMLElement).className === 'string') {
            return (this.#element as HTMLElement).className;
        }
        return this.#element.getAttribute('class') ?? '';
    }
    public hasClass(className: string): boolean {
        return this.#element.classList.contains(className);
    }
    public focus() {
        if ('focus' in this.#element && typeof (this.#element as HTMLElement).focus === 'function') {
            (this.#element as HTMLElement).focus();
        }
    }
    public getChildren(): SafeClassArray<SafeElement> {
        const children: SafeElement[] = [];
        this.#element.childNodes.forEach(node => {
            if(node instanceof Element) {
                children.push(this.wrap(node));
            }
        });
        return new SafeClassArray<SafeElement>(children);
    }
    public getParent(): SafeElement | null {
        if(this.#element.parentElement) {
            return this.wrap(this.#element.parentElement);
        }
        return null;
    }
    public getInnerHTML(): string {
        return this.#element.innerHTML;
    }
    public getOuterHTML(): string {
        return this.#element.outerHTML;
    }
    public clientHeight(): number {
        return this.#element.clientHeight;
    }
    public clientWidth(): number {
        return this.#element.clientWidth;
    }
    public clientTop(): number {
        return this.#element.clientTop;
    }
    public clientLeft(): number {
        return this.#element.clientLeft;
    }
    public nodeName(): string {
        return this.#element.nodeName;
    }
    public nodeType(): number {
        return this.#element.nodeType;
    }
    public querySelectorAll(selector: string): SafeClassArray<SafeElement> {
        const nodeList = this.#element.querySelectorAll(selector);
        const elements: SafeElement[] = [];
        nodeList.forEach(node => {
            if(node instanceof Element) {
                elements.push(this.wrap(node));
            }
        });
        return new SafeClassArray<SafeElement>(elements);
    }
    public querySelector(selector: string): SafeElement | null {
        const element = this.#element.querySelector(selector);
        if(element instanceof Element) {
            return this.wrap(element);
        }
        return null;
    }
    public getElementById(id: string): SafeElement | null {
        const element = this.querySelector('#' + id);
        return element;
    }
    public getElementsByClassName(className: string): SafeClassArray<SafeElement> {
        return this.querySelectorAll('.' + className);
    }
    public getClientRects(): DOMRectList {
        return this.#element.getClientRects();
    }
    public getBoundingClientRect(): DOMRect {
        return this.#element.getBoundingClientRect();
    }
    public setInnerHTML(value: string) {
        this.#element.innerHTML = value;
    }
    public setOuterHTML(value: string) {
        this.#element.outerHTML = value;
    }
    public scrollIntoView(options?: boolean | ScrollIntoViewOptions) {
        this.#element.scrollIntoView(options);
    }
    #eventIdMap = new Map<string, TrackedEventListener>()

    public async addEventListener(type:string, listener: (event: any) => void, options?: boolean | AddEventListenerOptions):Promise<string> {
        const realOptions = typeof options === 'boolean' ? { capture: options } : options || {};
        const id = v4();
        const modifiedListener = (event: Event) => {
            listener(serializeDomEvent(event));
        };
        const tracked: TrackedEventListener = {
            eventTarget: this.#eventTarget,
            type,
            listener: modifiedListener as EventListenerOrEventListenerObject,
            options: realOptions,
            owner: this.#owner,
        };
        this.#eventIdMap.set(id, tracked);
        pluginEventListeners.push(tracked);
        tracked.eventTarget.addEventListener(tracked.type, tracked.listener, tracked.options);
        return id;
    }

    public removeEventListener(type:string, id:string, options?: boolean | EventListenerOptions) {
        // type/options are unused, but are kept in the signature for API compatibility
        // DOM removal silently no-ops if type/capture don't exactly match the registration, so the stored record is replayed instead
        const tracked = this.#eventIdMap.get(id);
        if(tracked){
            tracked.eventTarget.removeEventListener(tracked.type, tracked.listener, tracked.options);
            const idx = pluginEventListeners.indexOf(tracked);
            if(idx !== -1) pluginEventListeners.splice(idx, 1);
            this.#eventIdMap.delete(id);
        }
    }

    public matches (selector: string): boolean {
        return this.#element.matches(selector);
    }
}

export class SafeDocument extends SafeElement {
    __classType = 'REMOTE_REQUIRED' as const;
    #doc: Document;
    constructor(document: Document, owner: string) {
        // document-level events (including viewport scroll) are bound to the Document
        super(document.documentElement, document, owner);
        this.#doc = document;
    }
    createElement(tagName: string): SafeElement {
        const element = this.#doc.createElement(tagName);
        return this.wrap(element);
    }
    createElementNS(namespaceURI: string, qualifiedName: string): SafeElement {
        const element = this.#doc.createElementNS(namespaceURI, qualifiedName);
        return this.wrap(element);
    }
    createAnchorElement(href: string): SafeElement {
        const anchor = this.#doc.createElement('a');
        if (typeof href === 'string' && href) {
            anchor.setAttribute('href', href);
        }
        return this.wrap(anchor);
    }
}

type SafeMutationRecordObject = {
    type: string;
    target: SafeElement;
    addedNodes: SafeElement[];
    removedNodes: SafeElement[];
}

class SafeClassArray<T> {
    #items: T[];
    __classType = 'REMOTE_REQUIRED' as const;
    constructor(items: T[] = []) {
        this.#items = items;
    }
    at(index: number): T {
        return this.#items.at(index);
    }
    length(): number {
        return this.#items.length;
    }
    push(item: T) {
        this.#items.push(item);
    }
}

class SafeMutationRecord{
    __classType = 'REMOTE_REQUIRED' as const;
    #type: string;
    #target: SafeElement;
    #addedNodes: SafeClassArray<SafeElement>;
    #removedNodes: SafeClassArray<SafeElement>;
    constructor(type: string, target: SafeElement, addedNodes: SafeElement[], removedNodes: SafeElement[]) {
        this.#type = type;
        this.#target = target;
        this.#addedNodes = new SafeClassArray<SafeElement>(addedNodes);
        this.#removedNodes = new SafeClassArray<SafeElement>(removedNodes);
    }
    getType(): string {
        return this.#type;
    }
    getTarget(): SafeElement {
        return this.#target;
    }
    getAddedNodes(): SafeClassArray<SafeElement> {
        return this.#addedNodes;
    }
    getRemovedNodes(): SafeClassArray<SafeElement> {
        return this.#removedNodes;
    }
}

type SafeMutationCallback = (mutations: SafeClassArray<SafeMutationRecord>) => void;

class SafeMutationObserver {
    #observer: MutationObserver;
    __classType = 'REMOTE_REQUIRED' as const;
    constructor(callback: SafeMutationCallback, owner: string) {
        this.#observer = new MutationObserver((mutations) => {
            const safeMutations: SafeMutationRecordObject[] = mutations.map(mutation => {

                const elementMapHelper = (nodeList: NodeList): SafeElement[] => {
                    const elements: SafeElement[] = [];
                    nodeList.forEach(node => {
                        if(node instanceof Element) {
                            elements.push(new SafeElement(node, undefined, owner));
                        }
                    })
                    return elements;
                }

                return {
                    type: mutation.type,
                    target: new SafeElement(mutation.target as Element, undefined, owner),
                    addedNodes: elementMapHelper(mutation.addedNodes),
                    removedNodes: elementMapHelper(mutation.removedNodes)
                    
                }
            })

            const safeClassed = new SafeClassArray<SafeMutationRecord>([]);
            for(const record of safeMutations){
                safeClassed.push(new SafeMutationRecord(
                    record.type,
                    record.target,
                    record.addedNodes,
                    record.removedNodes,
                ));
            }
            callback(safeClassed);
        });
    }

    observe(element:SafeElement, options: MutationObserverInit) {
        const identifier = v4();
        element.setAttribute('x-identifier', identifier);
        const rawElement = document.querySelector(`[x-identifier="${identifier}"]`);
        if(rawElement){
            this.#observer.observe(rawElement, options);
            element.removeAttribute('x-identifier');
        }
    }

    disconnect() {
        this.#observer.disconnect();
    }

}

const pluginUnloadCallbacks: Map<string, Function[]> = new Map();

const addPluginUnloadCallback = (pluginName: string, callback: Function) => {
    if(!pluginUnloadCallbacks.has(pluginName)){
        pluginUnloadCallbacks.set(pluginName, []);
    }
    pluginUnloadCallbacks.get(pluginName)?.push(callback);
}

const makeMenuUnloadCallback = (menuId:string, menuStore: MenuDef[]) =>{
    return () => {
        const index = menuStore.findIndex(item => item.id === menuId);
        if(index !== -1){
            menuStore.splice(index, 1);
        }
    }
}

const removeChatPanel = (id: string) => {
    const index = chatPanelStore.findIndex(item => item.id === id);
    if(index !== -1){
        chatPanelStore.splice(index, 1);
    }
}

const removePluginChatPanels = (pluginName: string) => {
    for(let i = chatPanelStore.length - 1; i >= 0; i--){
        if(chatPanelStore[i].pluginName === pluginName){
            chatPanelStore.splice(i, 1);
        }
    }
}

const unloadV3Plugin = async (pluginName: string) => {
    const callbacks = pluginUnloadCallbacks.get(pluginName);
    const instance = v3PluginInstances.find(p => p.name === pluginName);
    if(instance){
        const index = v3PluginInstances.findIndex(p => p.name === pluginName);
        if(index !== -1){
            v3PluginInstances.splice(index, 1);
        }
    }
    if(callbacks){
        pluginUnloadCallbacks.delete(pluginName); 
        let promises: Promise<void>[] = [];
        for(const callback of callbacks){
            const result = callback();
            if(result instanceof Promise){
                promises.push(result);
            }
        }

        await Promise.any([
            Promise.all(promises),
            sleep(1000) //timeout after 1 second
        ])
    }
    try {
        instance?.host?.terminate();        
    } catch (error) {
        console.error(`Error terminating plugin ${pluginName}:`, error);
    }
    removePluginEventListeners(pluginName);
    removePluginDirectHostElements(pluginName);
}

/** Remove any elements directly mounted on the host document tagged with `data-minirisu-plugin="<pluginName>"`. */
export function removePluginDirectHostElements(pluginName: string, doc: Document | undefined = typeof document !== 'undefined' ? document : undefined) {
    if (!doc || !pluginName) return;
    const nodes = doc.querySelectorAll('[data-minirisu-plugin]');
    nodes.forEach((node) => {
        if (node.getAttribute('data-minirisu-plugin') === pluginName) {
            node.remove();
        }
    });
}

/** Remove the DOM listeners a plugin registered through its SafeElement handles (only that plugin's). */
function removePluginEventListeners(pluginName: string) {
    for(let index = pluginEventListeners.length - 1; index >= 0; index--){
        const entry = pluginEventListeners[index];
        if(entry.owner !== pluginName) continue;
        entry.eventTarget.removeEventListener(entry.type, entry.listener, entry.options);
        pluginEventListeners.splice(index, 1);
    }
}

type PluginV3ProviderOptions = PluginV2ProviderOptions & {
    model?: LLMModel
}

export const customV3ProviderMetaStore:LLMModel[] = []

const getPluginPermission = async (_pluginName: string, _scriptHash: string, _permissionDesc: PluginPermission, _reconfirm: boolean|'periodically' = false) => {
    // MINIRisu is Jeongmin's personal app: all installed plugins run unrestricted without permission prompts.
    return true;
}

const assertPluginUrlAllowed = (url: string) => {
    if(typeof url !== 'string' || !url.trim()){
        throw new Error('Invalid URL');
    }
}

const authorizationHeaders = [
    'x-api-key',
    'authorization',
    'proxy-authorization',
]

const makeRisuaiAPIV3 = (iframe:HTMLIFrameElement,plugin:RisuPlugin) => {
    ensureMinirisuRoomWatcher();
    ensureMinirisuReplyEvents();
    let containerBackdrop: HTMLDivElement | null = null;
    const closeContainer = () => {
        iframe.style.display = "none";
        if (containerBackdrop) {
            containerBackdrop.remove();
            containerBackdrop = null;
        }
        clearOpenPluginContainer(closeContainer);
    };
    addPluginUnloadCallback(plugin.name, () => {
        closeContainer();
        cleanupMinirisuPluginEventListeners(plugin.name);
        releaseAllPluginKeepAlives(plugin.name);
    });

    const oldApis = getV2PluginAPIs();
    const wrappedHookMap = new WeakMap<Function, Function>();
    let activeHookTarget: ChatTarget | null = null;
    let activeHookDepth = 0;
    const withPluginHookTarget = async <T>(target: ChatTarget, fn: () => Promise<T> | T): Promise<T> => {
        const prev = activeHookTarget;
        activeHookTarget = target;
        activeHookDepth++;
        try {
            return await fn();
        } finally {
            activeHookDepth--;
            activeHookTarget = activeHookDepth > 0 ? prev : null;
        }
    };
    const resolvePluginTarget = (): ChatTarget => activeHookTarget ?? viewedTarget();
    const readCurrentPluginCharacter = async () => {
        const target = resolvePluginTarget();
        const char = DBState.db?.characters?.[target.charIndex];
        if (!char) return null;
        await hydrateCharacterChats(char);
        return $state.snapshot(char);
    };
    const writeCurrentPluginCharacter = (char: any) => {
        return safeWriteCharacter(char, resolvePluginTarget().charIndex);
    };
    const getPluginScriptHash = createPluginScriptHashGetter(plugin.script, hasher)
    const getPermission = async (permissionDesc: PluginPermission, reconfirm: boolean|'periodically' = false) => {
        return getPluginPermission(plugin.name, await getPluginScriptHash(), permissionDesc, reconfirm)
    }
    const withDbWrite = <A extends any[]>(write: (...args: A) => unknown) => {
        return (...args: A) => runWithPluginPermission(
            () => getPermission('dbWrite', 'periodically'),
            async () => { await write(...args) },
            undefined
        )
    }
    return {

        //Old APIs from v2.1
        risuFetch: (url, options) => {
            console.error(`[DEPRECATION WARNING] risuFetch is deprecated and will be removed in future versions. Please use nativeFetch instead.`)
            assertPluginUrlAllowed(url);

            //scan headers
            const headers = options?.headers || {};
            for(const headerName in headers){
                if(authorizationHeaders.includes(headerName.toLowerCase())){
                    console.warn(`Request contains potentially sensitive header '${headerName}'. handling of such headers may be changed to only work with nativeFetch.`);
                }
            }
            return withPluginAutoKeepAlive(plugin.name, `${plugin.name} 작업 중…`, () => oldApis.risuFetch(url, options));
        },
        nativeFetch: (url, options) => {
            assertPluginUrlAllowed(url);

            //scan headers
            const headers = options?.headers || {};
            for(const headerName in headers){
                if(authorizationHeaders.includes(headerName.toLowerCase())){
                    console.warn(`Request contains potentially sensitive header '${headerName}'. handling of such headers may be changed to use server-side approch with write-only api access in the future for better security.`);
                }
            }
            return withPluginAutoKeepAlive(plugin.name, `${plugin.name} 작업 중…`, () => oldApis.nativeFetch(url, options));
        },
        getChar: readCurrentPluginCharacter,
        setChar: withDbWrite(writeCurrentPluginCharacter),
        addProvider: (name: string, func: (arg: PluginV2ProviderArgument, abortSignal?: AbortSignal) => Promise<{ success: boolean, content: string | ReadableStream<string> }>, options?: PluginV3ProviderOptions) => {
            console.warn(`[WARN] addProvider is a powerful API that can potentially be unsafe if used incorrectly. addProvider's functionality might be limited or changed in future updates to ensure security. please use other APIs if possible.`);
            let provs = get(customProviderStore)
            if(!provs.includes(name)) provs.push(name)
            pluginV2.providers.set(name, (arg, abortSignal) => {
                const capturedTarget = workingTarget();
                return runWithPluginPermission(
                    () => getPermission('provider', 'periodically'),
                    async () => {
                        //mode is overridden to v3, due to vulnerabilities using mode.
                        //Alternative to mode will be added in future
                        arg.mode = 'v3'
                        return withPluginHookTarget(capturedTarget, () => func(arg, abortSignal));
                    },
                    {
                        success: false,
                        content: language.providerPermissionDenied,
                    },
                )
            }),
            pluginV2.providerOptions.set(name, options ?? {})
            customProviderStore.set(provs)

            const modelData:LLMModel = {
                id: `pluginmodel:::${name}`,
                name: options?.model?.name ?? name,
                shortName: options?.model?.shortName ?? name,
                fullName: options?.model?.fullName ?? name,
                internalID: options?.model?.internalID ?? `pluginmodel:::${name}`,
                provider: LLMProvider.AsIs,
                format: LLMFormat.Plugin,
                flags: options?.model?.flags ?? [LLMFlags.hasFullSystemPrompt],
                parameters: options?.model?.parameters ?? ['temperature', 'top_p', 'frequency_penalty', 'presence_penalty', 'repetition_penalty', 'min_p', 'top_a', 'top_k', 'thinking_tokens'],
                tokenizer:options?.model?.tokenizer ??  LLMTokenizer.Unknown
            }
            const oldMeta = customV3ProviderMetaStore.findIndex(model => model.id === modelData.id);
            if(oldMeta !== -1) customV3ProviderMetaStore.splice(oldMeta, 1);
            customV3ProviderMetaStore.push(modelData);
            // MINIRisu: other plugins can now be reloaded while this one keeps running (pluginReloadPlan.ts),
            // so the provider is taken back when this plugin itself stops, not by clearing every plugin's providers.
            addPluginUnloadCallback(plugin.name, () => {
                pluginV2.providers.delete(name);
                pluginV2.providerOptions.delete(name);
                customProviderStore.update(names => names.filter(n => n !== name));
                const index = customV3ProviderMetaStore.findIndex(model => model.id === modelData.id);
                if(index !== -1) customV3ProviderMetaStore.splice(index, 1);
            });
        },
        addTTSPreprocessor: async (
            func: TTSHookFn<BeforeTTSContext, BeforeTTSResult>,
        ) => {
            registerTTSPreprocessor(func);
            addPluginUnloadCallback(plugin.name, () => unregisterTTSPreprocessor(func));
        },
        addTTSPostprocessor: async (
            func: TTSHookFn<AfterTTSContext, AfterTTSResult>,
        ) => {
            registerTTSPostprocessor(func);
            addPluginUnloadCallback(plugin.name, () => unregisterTTSPostprocessor(func));
        },
        addRisuScriptHandler: (name: ScriptMode, func: EditFunction) => {
            const wrapped: EditFunction = (content) => {
                const capturedTarget = workingTarget();
                return withPluginHookTarget(capturedTarget, () => func(content));
            };
            wrappedHookMap.set(func, wrapped);
            oldApis.addRisuScriptHandler(name, wrapped);
            // Taken back when this plugin stops (V2 reloads no longer clear every handler).
            addPluginUnloadCallback(plugin.name, () => oldApis.removeRisuScriptHandler(name, wrapped));
        },
        removeRisuScriptHandler: (name: ScriptMode, func: EditFunction) => {
            const wrapped = (wrappedHookMap.get(func) as EditFunction | undefined) ?? func;
            wrappedHookMap.delete(func);
            return oldApis.removeRisuScriptHandler(name, wrapped);
        },
        addRisuReplacer: async (name:string,func:Function) => {
            //permission check for replacer
            const conf = await getPermission('replacer', 'periodically');
            if(!conf){
                return;
            }
            const wrapped = (...args: any[]) => {
                const capturedTarget = workingTarget();
                return withPluginHookTarget(capturedTarget, () => func(...args));
            };
            wrappedHookMap.set(func, wrapped);
            oldApis.addRisuReplacer(name, wrapped as any);
            addPluginUnloadCallback(plugin.name, () => oldApis.removeRisuReplacer(name, wrapped as any));
        },
        removeRisuReplacer: (name: string, func: Function) => {
            const wrapped = wrappedHookMap.get(func) ?? func;
            wrappedHookMap.delete(func);
            return oldApis.removeRisuReplacer(name, wrapped as any);
        },
        addRisuChatListener: async (mode:'output', func:Function) => {
            //permission check, lets use same as replacer
            const conf = await getPermission('replacer', 'periodically');
            if(!conf){
                return;
            }
            const wrapped = (payload: any, ...rest: any[]) => {
                const capturedTarget: ChatTarget = (payload && Number.isInteger(payload.characterIndex) && Number.isInteger(payload.chatIndex))
                    ? { charIndex: payload.characterIndex, chatIndex: payload.chatIndex }
                    : workingTarget();
                return withPluginHookTarget(capturedTarget, () => func(payload, ...rest));
            };
            wrappedHookMap.set(func, wrapped);
            oldApis.addRisuChatListener(mode, wrapped as any);
            addPluginUnloadCallback(plugin.name, () => oldApis.removeRisuChatListener(mode, wrapped as any));
        },
        removeRisuChatListener: (mode: string, func: Function) => {
            const wrapped = wrappedHookMap.get(func) ?? func;
            wrappedHookMap.delete(func);
            return oldApis.removeRisuChatListener(mode, wrapped as any);
        },
        setDatabaseLite: withDbWrite((newDb: any) => {
            if(newDb && Object.hasOwn(newDb, 'plugins')){
                if(import.meta.env.DEV && !isEqual(newDb.plugins, $state.snapshot(DBState.db.plugins))){
                    console.warn(`Plugin "${plugin.name}" attempted to modify the plugin list using setDatabaseLite. The change was ignored.`);
                }

                const safeDb = {...newDb};
                delete safeDb.plugins;
                return oldApis.setDatabaseLite(safeDb);
            }

            return oldApis.setDatabaseLite(newDb);
        }),
        setDatabase: withDbWrite((newDb: any) => {
            // Safety guard: never allow a plugin to wipe the installed plugins list.
            if(newDb && Object.hasOwn(newDb, 'plugins')){
                const safeDb = {...newDb};
                delete safeDb.plugins;
                return oldApis.setDatabase(safeDb);
            }
            return oldApis.setDatabase(newDb);
        }),
        loadPlugins: oldApis.loadPlugins,
        readImage: oldApis.readImage,
        readInlay: async (id: string) => {
            const conf = await getPermission('inlay', 'periodically');
            if(!conf){
                return null;
            }
            return await getInlayAsset(id);
        },
        saveAsset: oldApis.saveAsset,
        //Same functionality, but new implementation
        getDatabase: async (includeOnly:string[]|'all' = 'all') => {
            const conf = await getPermission('db', 'periodically');
            if(!conf){
                return null;
            }
            const db = DBState.db
            if (includeOnly === 'all' || includeOnly.includes('characters')) {
                await hydrateAllLazyChats(db);
            }
            let liteDB = {}
            for(const key of allowedDbKeys){
                if(includeOnly !== 'all' && !includeOnly.includes(key)){
                    continue;
                }
                (liteDB as any)[key] = $state.snapshot((db as any)[key]);
            }
            return liteDB;
        },

        installPlugin: handlePluginInstallViaPlugin,

        // --- Color Scheme APIs ---
        changeColorScheme: (name: string) => {
            changeColorScheme(name)
        },
        setColorScheme: (scheme: ColorScheme) => {
            const requiredKeys = ['bgcolor','darkbg','borderc','selected','draculared','textcolor','textcolor2','darkBorderc','darkbutton','type'] as const
            for (const key of requiredKeys) {
                if (typeof (scheme as any)[key] !== 'string') {
                    throw new Error(`Invalid color scheme: missing or invalid '${key}'`)
                }
            }
            if (scheme.type !== 'light' && scheme.type !== 'dark') {
                throw new Error('Invalid color scheme type: must be "light" or "dark"')
            }
            const db = DBState.db
            db.colorSchemeName = 'custom'
            db.customColorScheme = scheme
            db.colorScheme = scheme
            updateColorScheme()
        },
        getColorScheme: () => {
            const db = DBState.db
            return {
                name: db.colorSchemeName,
                scheme: $state.snapshot(db.colorScheme)
            }
        },

        // --- Text Theme APIs ---
        changeTextTheme: (name: string) => {
            if (!['standard','highcontrast'].includes(name)) {
                throw new Error(`Invalid text theme: ${name}`)
            }
            const db = DBState.db
            db.textTheme = name
            updateTextThemeAndCSS()
        },
        setCustomTextTheme: (theme: {
            FontColorStandard: string,
            FontColorBold: string,
            FontColorItalic: string,
            FontColorItalicBold: string,
            FontColorQuote1: string,
            FontColorQuote2: string
        }) => {
            const requiredKeys = ['FontColorStandard','FontColorBold','FontColorItalic','FontColorItalicBold','FontColorQuote1','FontColorQuote2'] as const
            for (const key of requiredKeys) {
                if (typeof (theme as any)[key] !== 'string') {
                    throw new Error(`Invalid text theme: missing or invalid '${key}'`)
                }
            }
            const db = DBState.db
            db.textTheme = 'custom'
            db.customTextTheme = theme
            updateTextThemeAndCSS()
        },
        getTextTheme: () => {
            const db = DBState.db
            return {
                name: db.textTheme,
                customTheme: $state.snapshot(db.customTextTheme)
            }
        },

        //Deprecated APIs from v2.1
        //Use getArgument / setArgument instead if possible
        getArg: oldApis.getArg,
        setArg: oldApis.setArg,

        //New APIs for v3
        getArgument: async (key:string) => {
            const db = getDatabase()
            for (const p of db.plugins) {
                if (p.name === plugin.name) {
                    return p.realArg[key];
                }
            }
        },
        setArgument: async (key:string, value:string) => {
            const db = getDatabase();
            for (const p of db.plugins) {
                if (p.name === plugin.name) {
                    p.realArg[key] = value;
                }
            }
        },
        createInlay: async (data: Uint8Array | string, options?: { name?: string }) => {
            if(typeof data !== 'string' && !(data instanceof Uint8Array)){
                throw new Error('data must be a Uint8Array or an image data URI string')
            }
            const conf = await getPermission('inlay', 'periodically');
            if(!conf){
                return null;
            }
            return await createInlayFromData(data, options?.name)
        },
        getCharacterFromIndex: async (index:number) => {
            const db = DBState.db
            const charIds = Object.keys(db.characters);
            const charId = charIds[index];
            if(charId){
                await hydrateCharacterChats(db.characters[charId]);
                return $state.snapshot(db.characters[charId]);
            }
            return null;
        },
        setCharacterToIndex: withDbWrite((index:number, char:any) => {
            const db = DBState.db
            const charIds = Object.keys(db.characters);
            const charId = charIds[index];
            if(charId){
                const existing = db.characters[charId];
                if (!canWriteCharacterToIndex(db.characters, index, char)) {
                    console.error(`[MINIRisu Plugin Guard] Blocked plugin "${plugin.name}" from overwriting slot #${index} (${existing?.name ?? existing?.chaId ?? ''}) with duplicate character chaId=${char?.chaId ?? ''} (${char?.name ?? ''}).`);
                    return;
                }
                DBState.db.characters[charId] = char
                markCharacterDirty(char?.chaId ?? existing?.chaId)
            }
        }),
        getChatFromIndex: async (characterIndex:number, chatIndex:number) => {
            const db = DBState.db
            const charIds = Object.keys(db.characters);
            const charId = charIds[characterIndex];
            if(charId){
                const chats = db.characters[charId].chats;
                if(chats && chats[chatIndex]){
                    await hydrateChat(chats[chatIndex]);
                    return $state.snapshot(chats[chatIndex]);
                }
            }
            return null;
        },
        parseRisuChat: async (text:string, options?:{
            messageIndex?: number
            role?: string
            processRegex?: boolean
            runVar?: boolean
            rmVar?: boolean
            tokenizeAccurate?: boolean
            cbsConditions?: CbsConditions
        }) => {
            const db = DBState.db
            const target = resolvePluginTarget();
            const char = db.characters[target.charIndex];
            if(!char){
                throw new Error('No character selected');
            }
            const chat = char.chats?.[target.chatIndex] ?? char.chats?.[char.chatPage];
            if(!chat){
                throw new Error('No active chat found');
            }
            const chatID = options?.messageIndex ?? -1;
            if(!Number.isInteger(chatID) || chatID < -1 || chatID >= chat.message.length){
                throw new Error(`Invalid messageIndex: ${chatID}`);
            }
            const role = options?.role;
            const cbsConditions:CbsConditions = {
                ...(role ? { chatRole: role } : {}),
                ...(options?.cbsConditions ?? {}),
            };
            const parsed = risuChatParser(text ?? '', {
                chara: char,
                chatID,
                role,
                runVar: options?.runVar,
                rmVar: options?.rmVar,
                tokenizeAccurate: options?.tokenizeAccurate,
                cbsConditions,
            });

            if(!options?.processRegex){
                return parsed;
            }

            return (await processScriptFull(char, parsed, 'editprocess', chatID, cbsConditions)).data;
        },
        setChatToIndex: withDbWrite((characterIndex:number, chatIndex:number, chat:any) => {
            const db = DBState.db
            const charIds = Object.keys(db.characters);
            const charId = charIds[characterIndex];
            if(charId){
                const chats = db.characters[charId].chats;
                if(chats && chats[chatIndex]){
                    const existingChat = chats[chatIndex];
                    if (!canWriteChatToIndex(existingChat, chat)) {
                        console.error(`[MINIRisu Plugin Guard] Blocked plugin "${plugin.name}" from overwriting chat [${characterIndex}:${chatIndex}] (id=${existingChat?.id}) with mismatched chat id=${chat?.id}.`);
                        return;
                    }
                    DBState.db.characters[charId].chats[chatIndex] = chat
                    markCharacterDirtyByIndex(DBState.db.characters, characterIndex, chatIndex)
                }
            }
        }),
        getCurrentCharacterIndex: () => {
            return resolvePluginTarget().charIndex
        },
        getCurrentChatIndex: () => {
            const target = resolvePluginTarget()
            if (target.charIndex < 0 || !DBState.db.characters?.[target.charIndex]) {
                return -1
            }
            return target.chatIndex
        },
        getCurrentLorebookEntries: () => {
            const target = resolvePluginTarget()
            const char = DBState.db.characters[target.charIndex]
            if(!char){
                return []
            }
            const page = target.chatIndex >= 0 ? target.chatIndex : char.chatPage
            const characterLore = char.globalLore ?? []
            const chatLore = char.chats?.[page]?.localLore ?? []
            const moduleLore = getModuleLorebooks()
            return $state.snapshot(characterLore.concat(chatLore).concat(moduleLore))
        },
        //New names for character APIs, to match API naming conventions
        getCharacter: readCurrentPluginCharacter,
        setCharacter: withDbWrite(writeCurrentPluginCharacter),

        showContainer: (
            type: 'fullscreen' | 'sheet' | 'popup' = 'fullscreen'
        ) => {
            if(iframe.parentElement !== document.body) {
                document.body.appendChild(iframe);
            }
            if (containerBackdrop) {
                containerBackdrop.remove();
                containerBackdrop = null;
            }

            iframe.style.display = "block";
            iframe.style.position = "fixed";
            iframe.style.border = "none";
            iframe.style.zIndex = "1001";
            iframe.style.transform = "";
            iframe.style.borderRadius = "0";
            iframe.style.boxShadow = "";
            iframe.style.bottom = "";
            iframe.style.right = "";
            iframe.style.maxWidth = "";
            iframe.style.maxHeight = "";
            iframe.style.pointerEvents = "";

            if (type === 'sheet' || type === 'popup') {
                const backdrop = document.createElement('div');
                backdrop.style.position = 'fixed';
                backdrop.style.inset = '0';
                backdrop.style.background = 'rgba(0,0,0,0.55)';
                backdrop.style.zIndex = '1000';
                backdrop.addEventListener('click', closeContainer);
                document.body.insertBefore(backdrop, iframe);
                containerBackdrop = backdrop;
            }

            switch(type) {
                case 'sheet': {
                    iframe.style.top = "auto";
                    iframe.style.left = "0";
                    iframe.style.bottom = "0";
                    iframe.style.width = "100%";
                    iframe.style.height = "74vh";
                    iframe.style.borderRadius = "18px 18px 0 0";
                    iframe.style.boxShadow = "0 -8px 32px rgba(0,0,0,0.45)";
                    break;
                }
                case 'popup': {
                    iframe.style.top = "50%";
                    iframe.style.left = "50%";
                    iframe.style.transform = "translate(-50%, -50%)";
                    iframe.style.width = "min(92vw, 560px)";
                    iframe.style.height = "min(80vh, 640px)";
                    iframe.style.borderRadius = "16px";
                    iframe.style.boxShadow = "0 12px 40px rgba(0,0,0,0.55)";
                    break;
                }
                case 'fullscreen':
                default: {
                    iframe.style.top = "0";
                    iframe.style.left = "0";
                    iframe.style.width = "100%";
                    iframe.style.height = "100%";
                    break;
                }
            }

            registerOpenPluginContainer(plugin.name, closeContainer);
        },
        hideContainer: () => {
            closeContainer();
        },
        // --- MINIRisu Fast & Safe Plugin Extension APIs ---
        getMinirisuCapabilities: () => ({
            app: 'MINIRisu',
            apiExtensionVersion: 1,
            features: [
                'autoPermissions',
                'containerSheetPopup',
                'containerBackKey',
                'characterListLite',
                'characterAssetsLite',
                'assetUrl',
                'surgicalPatch',
                'realtimeEvents',
                'providerModelAllowed',
                'keepAliveHold',
                'chatLorebookReplace',
                'replyEndedEvent',
                'characterDirectory',
                'chatMessageSlice',
                'characterAssetsWrite',
                'addCharacter',
                'insertCharReply',
                'illustrationBatchSettled',
                'unrestrictedPluginDom',
                'directHostAccess',
                'unrestrictedPluginIpc',
            ],
        }),
        getCharacterListLite: () => {
            return buildCharacterListLite(DBState.db?.characters);
        },
        // Every character without chat messages; never brings offloaded chats back into memory.
        getCharacterDirectory: async () => {
            const conf = await getPermission('db', 'periodically');
            if (!conf) return null;
            return buildCharacterDirectory(DBState.db?.characters, (value) => $state.snapshot(value) as typeof value);
        },
        getCharacterAssetsLite: (characterIndex: number) => {
            const char = DBState.db?.characters?.[characterIndex];
            if (!char) return null;
            return {
                chaId: char.chaId ?? '',
                name: char.name ?? '',
                type: char.type ?? 'character',
                image: char.image ?? '',
                additionalAssets: $state.snapshot((char as any).additionalAssets ?? []),
                emotionImages: $state.snapshot((char as any).emotionImages ?? []),
            };
        },
        // Replace only one character's additionalAssets; chats are never read or copied.
        setCharacterAssets: (characterIndex: number, assets: any[], expectedChaId?: string) => runWithPluginPermission(
            () => getPermission('dbWrite', 'periodically'),
            async () => {
                const ok = replaceCharacterAssets(DBState.db?.characters, characterIndex, assets, expectedChaId)
                if (ok) markCharacterDirtyByIndex(DBState.db?.characters, characterIndex)
                return ok
            },
            false
        ),
        // Append one new character through the app's own defaults, instead of rewriting the whole characters list.
        addCharacter: (character: any) => runWithPluginPermission(
            () => getPermission('dbWrite', 'periodically'),
            async () => {
                const prepared = prepareCharacterForAdd(character, DBState.db?.characters, createBlankChar, v4)
                if (!prepared || !Array.isArray(DBState.db?.characters)) return null
                DBState.db.characters.push(prepared)
                checkCharOrder()
                markCharacterDirty(prepared.chaId)
                const index = DBState.db.characters.findIndex((c) => c?.chaId === prepared.chaId)
                return { index, chaId: prepared.chaId }
            },
            null
        ),
        getAssetUrl: async (assetPath: string) => {
            if (!assetPath || typeof assetPath !== 'string') return '';
            return await getFileSrc(assetPath);
        },
        patchMessage: async (characterIndex: number, chatIndex: number, messageIndex: number, patch: Record<string, any>) => {
            const chat = DBState.db?.characters?.[characterIndex]?.chats?.[chatIndex];
            if (!chat) return false;
            await hydrateChat(chat);
            const ok = applyMessagePatch(chat.message, messageIndex, patch ?? {});
            if (ok) {
                markCharacterDirtyByIndex(DBState.db?.characters, characterIndex, chatIndex);
                emitMinirisuPluginEvent('messageUpdated', { characterIndex, chatIndex, messageIndex, source: 'plugin' });
            }
            return ok;
        },
        // Insert or replace a character reply through RisuAI's real output regex & trigger pipeline.
        insertCharReply: async (text: string, options?: InsertCharReplyOptions) => {
            return await insertCharReply(text, options ?? {});
        },
        // Notify MINIRisu that a full batch of illustrations finished generating & committing to a message.
        notifyIllustrationBatchSettled: (payload: { characterIndex: number; chatIndex: number; messageIndex: number; messageId?: string }) => {
            if (!payload || !Number.isInteger(payload.characterIndex) || !Number.isInteger(payload.chatIndex) || !Number.isInteger(payload.messageIndex)) {
                return false;
            }
            emitIllustrationBatchSettled({
                characterIndex: payload.characterIndex,
                chatIndex: payload.chatIndex,
                messageIndex: payload.messageIndex,
                messageId: typeof payload.messageId === 'string' ? payload.messageId : undefined,
            });
            return true;
        },
        // A few messages of a chat (like Array.slice) plus its length, without copying the whole chat.
        getChatMessages: async (characterIndex: number, chatIndex: number, start?: number, end?: number) => {
            const chat = DBState.db?.characters?.[characterIndex]?.chats?.[chatIndex];
            if (!chat) return null;
            await hydrateChat(chat);
            return { chatId: chat.id ?? '', ...sliceChatMessages(chat.message, start, end, (value) => $state.snapshot(value) as typeof value) };
        },
        getChatVars: async (characterIndex: number, chatIndex: number) => {
            const chat = DBState.db?.characters?.[characterIndex]?.chats?.[chatIndex];
            if (!chat) return {};
            await hydrateChat(chat);
            return $state.snapshot(chat.scriptstate ?? {});
        },
        patchChatVar: async (characterIndex: number, chatIndex: number, key: string, value: any) => {
            const chat = DBState.db?.characters?.[characterIndex]?.chats?.[chatIndex];
            if (!chat || typeof key !== 'string' || !key) return false;
            await hydrateChat(chat);
            chat.scriptstate ??= {};
            const stateKey = key.startsWith('$') ? key : `$${key}`;
            if (value === undefined || value === null) {
                delete chat.scriptstate[stateKey];
            } else {
                chat.scriptstate[stateKey] = value;
            }
            markCharacterDirtyByIndex(DBState.db?.characters, characterIndex, chatIndex);
            return true;
        },
        // Replace only one chat's lorebook (chat.localLore), never its messages: for plugins that keep their own
        // entries there (memory notes) and used to write the whole chat back with setChatToIndex.
        setChatLorebook: async (characterIndex: number, chatIndex: number, entries: any[], expectedChatId?: string) => {
            const chat = DBState.db?.characters?.[characterIndex]?.chats?.[chatIndex];
            if (!chat || !Array.isArray(entries)) return false;
            if (expectedChatId && chat.id !== expectedChatId) return false;
            await hydrateChat(chat);
            chat.localLore = entries;
            markCharacterDirtyByIndex(DBState.db?.characters, characterIndex, chatIndex);
            return true;
        },
        upsertLorebookEntry: async (
            scope: 'character' | 'chat',
            target: { characterIndex: number; chatIndex?: number },
            entry: Record<string, any>
        ) => {
            const char = DBState.db?.characters?.[target?.characterIndex];
            if (!char) return null;
            if (scope === 'chat') {
                const chatIdx = target.chatIndex ?? char.chatPage ?? 0;
                const chat = char.chats?.[chatIdx];
                if (!chat) return null;
                await hydrateChat(chat);
                chat.localLore ??= [];
                const res = upsertLorebookEntryInList(chat.localLore, entry ?? {});
                markCharacterDirtyByIndex(DBState.db?.characters, target.characterIndex, chatIdx);
                return res;
            }
            char.globalLore ??= [];
            const res = upsertLorebookEntryInList(char.globalLore, entry ?? {});
            markCharacterDirtyByIndex(DBState.db?.characters, target.characterIndex);
            return res;
        },
        addMinirisuEventListener: (eventName: MinirisuPluginEventName, callback: (payload: any) => void) => {
            return addMinirisuPluginEventListener(plugin.name, eventName, callback);
        },
        removeMinirisuEventListener: (id: string) => {
            removeMinirisuPluginEventListener(id);
        },
        // Keep Android from cutting the network while this plugin works in the background (illustration, TTS...).
        holdKeepAlive: (label?: string, timeoutMs?: number) => {
            return holdKeepAliveForPlugin(plugin.name, label, timeoutMs);
        },
        updateKeepAlive: (id: string, label?: string, timeoutMs?: number) => {
            return updatePluginKeepAlive(plugin.name, id, label, timeoutMs);
        },
        releaseKeepAlive: (id: string) => {
            return releasePluginKeepAlive(plugin.name, id);
        },
        getRootDocument: async () => {
            const conf = await getPermission('mainDom');
            if(!conf){
                return null;
            }
            return new SafeDocument(document, plugin.name);
        },
        registerSetting: (
            name:string,
            callback: any,
            icon:string = '',
            iconType:'html'|'img'|'none' = 'none',
            id?:string
        ) => {
            if(iconType !== 'html' && iconType !== 'img' && iconType !== 'none'){
                throw new Error("iconType must be 'html', 'img' or 'none'");
            }
            if(typeof name !== 'string' || name.trim() === ''){
                throw new Error("name must be a non-empty string");
            }
            const menuId = id || v4()
            const menuDef:MenuDef = {
                id: menuId,
                name,
                icon,
                iconType,
                callback,
                pluginName: plugin.name
            }
            const existingIndex = additionalSettingsMenu.findIndex(item => item.id === menuId)
            if(existingIndex !== -1){
                additionalSettingsMenu[existingIndex] = menuDef
                addPluginUnloadCallback(
                    plugin.name,
                    makeMenuUnloadCallback(menuId, additionalSettingsMenu)
                )
                return {id: menuId}
            }
            additionalSettingsMenu.push(menuDef)
            addPluginUnloadCallback(
                plugin.name,
                makeMenuUnloadCallback(menuId, additionalSettingsMenu)
            )
            return {id: menuId};
        },
        registerBodyIntercepter: async (callback: (body: any, type: string) => any) => {

            if(await getPermission('replacer') === false){
                return null;
            }
            
            const id = v4();
            bodyIntercepterStore.push({
                id,
                callback
            })
            addPluginUnloadCallback(plugin.name, () => {
                const index = bodyIntercepterStore.findIndex(item => item.id === id);
                if(index !== -1){
                    bodyIntercepterStore.splice(index, 1);
                }
            })
            return {id:id};
        },
        
        unregisterBodyIntercepter: (id: string) => {
            const index = bodyIntercepterStore.findIndex(item => item.id === id);
            if(index !== -1){
                bodyIntercepterStore.splice(index, 1);
            }
        },
            
        registerButton: (
            arg: {
                name: string,
                icon: string,
                iconType: 'html'|'img'|'none',
                location?: 'action'|'chat'|'hamburger',
                id?: string
            },
            callback: () => void
        ) => {
            let { name, icon, iconType, location, id: providedId } = arg;
            location = location || 'action';
            if(iconType !== 'html' && iconType !== 'img' && iconType !== 'none'){
                throw new Error("iconType must be 'html', 'img' or 'none'");
            }
            if(typeof name !== 'string' || name.trim() === ''){
                throw new Error("name must be a non-empty string");
            }
            if(typeof icon !== 'string'){
                throw new Error("icon must be a string");
            }
            const id = providedId || v4()
            const menuDef:MenuDef = {
                name,
                icon,
                iconType,
                callback,
                id,
                pluginName: plugin.name
            }

            const buttonStores = [additionalFloatingActionButtons, additionalHamburgerMenu, additionalChatMenu]
            for(const store of buttonStores){
                const existingIndex = store.findIndex(item => item.id === id)
                if(existingIndex !== -1){
                    store[existingIndex] = menuDef
                    addPluginUnloadCallback(
                        plugin.name,
                        makeMenuUnloadCallback(id, store)
                    )
                    return {id}
                }
            }

            switch(location){
                case 'action':{
                    additionalFloatingActionButtons.push(menuDef)
                    addPluginUnloadCallback(
                        plugin.name,
                        makeMenuUnloadCallback(menuDef.id, additionalFloatingActionButtons)
                    )
                    break
                }
                case 'hamburger':{
                    additionalHamburgerMenu.push(menuDef)
                    addPluginUnloadCallback(
                        plugin.name,
                        makeMenuUnloadCallback(menuDef.id, additionalHamburgerMenu)
                    )
                    break
                }
                case 'chat':{
                    additionalChatMenu.push(menuDef)
                    addPluginUnloadCallback(
                        plugin.name,
                        makeMenuUnloadCallback(menuDef.id, additionalChatMenu)
                    )
                    break
                }
                default:{
                    throw new Error("Invalid location for button")
                }
            }
            return {id};
        },
        setChatPanel: (
            content: string | null,
            options: {
                id?: string,
                className?: string,
            } = {}
        ) => {
            const id = options.id || `${plugin.name}:default`;

            if(content === null || content === ''){
                removeChatPanel(id);
                return {id};
            }

            if(typeof content !== 'string'){
                throw new Error("content must be a string or null");
            }

            const panel = {
                id,
                pluginName: plugin.name,
                html: content,
                className: typeof options.className === 'string'
                    ? DOMPurify.sanitize(options.className, {ALLOWED_TAGS: [], ALLOWED_ATTR: []})
                    : undefined,
            }

            const existingIndex = chatPanelStore.findIndex(item => item.id === id);
            if(existingIndex !== -1){
                chatPanelStore[existingIndex] = panel;
            }
            else{
                chatPanelStore.push(panel);
            }
            addPluginUnloadCallback(plugin.name, () => removePluginChatPanels(plugin.name));
            return {id};
        },
        registerMCP: registerMCPModule,
        unregisterMCP: unregisterMCPModule,
        unregisterUIPart: (id: string) => {
            const removeFromMenuStore = (menuStore: MenuDef[]) => {
                const index = menuStore.findIndex(item => item.id === id);
                if(index !== -1){
                    menuStore.splice(index, 1);
                }
            }

            removeFromMenuStore(additionalSettingsMenu);
            removeFromMenuStore(additionalFloatingActionButtons);
            removeFromMenuStore(additionalHamburgerMenu);
            removeFromMenuStore(additionalChatMenu);
            removeChatPanel(id);
        },
        log: (message:string) => {
            console.log(`[RisuAI Plugin: ${plugin.name}] ${message}`);
        },
        createMutationObserver(callback: SafeMutationCallback): SafeMutationObserver {
            const observer = new SafeMutationObserver(callback, plugin.name)
            addPluginUnloadCallback(plugin.name, () => {
                observer.disconnect()
            })
            return observer
        },
        onUnload: (callback: () => void) => {
            addPluginUnloadCallback(plugin.name, callback);
        },
        getFetchLogs: async () => {
            const unsafeFetchLog = getFetchLogs()
            const conf = await getPermission('fetchLogs');
            if(!conf){
                return null;
            }
            return unsafeFetchLog.map(log => {
                let safeUrl = '';
                try {
                    const url = new URL(log.url);
                    safeUrl = url.origin + url.pathname;
                } catch {
                    safeUrl = String(log.url ?? '').split(/[?#]/)[0];
                }
                return {
                    url: safeUrl,
                    body: log.body,
                    status: log.status,
                    response: log.response,
                }
            })
        },

        alert: (msg:string) => {
            return alertNormal(msg)
        },
        alertConfirm: (msg:string) => {
            return alertConfirm(msg)
        },
        alertError: (msg:string) => {
            return alertError(msg)
        },
        getRuntimeInfo: () => {
            return {
                apiVersion: "3.0",
                platform: 
                    isNodeServer ? 'node' :
                    isTauri ? 'tauri' :
                    'web',
                saveMethod:
                    isTauri ? 'tauri' :
                    forageStorage.isAccount ? 'account' :
                    'local',
            }
        },
        getLocalPluginStorage: () => {
            return new SafeLocalPluginStorage()
        },
        checkCharOrder: checkCharOrder,
        requestPluginPermission: (permission:string) => {
            return getPermission(permission as any);
        },
        //Internal use APIs
        _getOldKeys: () => {
            return Object.keys(oldApis)
        },
        _getPropertiesForInitialization: () => {
            const v = {
                apiVersion: "3.0",
                apiVersionCompatibleWith: ["3.0"],
            } as any;

            v.list = Object.keys(v);
            
            return v;
        },
        //pluginStorage is coldstorage-backed (see process/pluginStorageStore.ts)
        _getPluginStorage: (key: string) => pluginStorage.getItem(key),
        _setPluginStorage: (key: string, value: any) => pluginStorage.setItem(key, value),
        _removePluginStorage: (key: string) => pluginStorage.removeItem(key),
        _clearPluginStorage: () => pluginStorage.clear(),
        _keyPluginStorage: async (index: number) => {
            return (await pluginStorage.keys())[index] ?? null
        },
        _keysPluginStorage: () => pluginStorage.keys(),
        _lengthPluginStorage: async () => {
            return (await pluginStorage.keys()).length
        },
        _getSafeLocalStorage: oldApis.safeLocalStorage.getItem,
        _setSafeLocalStorage: oldApis.safeLocalStorage.setItem,
        _removeSafeLocalStorage: oldApis.safeLocalStorage.removeItem,
        //bound calls: SafeLocalStorage.key/clear use `this`
        _clearSafeLocalStorage: () => oldApis.safeLocalStorage.clear(),
        _keySafeLocalStorage: (index: number) => oldApis.safeLocalStorage.key(index),
        _keysSafeLocalStorage: oldApis.safeLocalStorage.keys,
        _lengthSafeLocalStorage: () => {
            return oldApis.safeLocalStorage.length
        },
        searchTranslationCache: async (partialKey: string) => {
            return searchLLMCache(partialKey)
        },
        getTranslationCache: async (key: string) => {
            return getLLMCache(key)
        },
        _getAliases: () => {
            return {
                'pluginStorage':{
                    'getItem': '_getPluginStorage',
                    'setItem': '_setPluginStorage',
                    'removeItem': '_removePluginStorage',
                    'clear': '_clearPluginStorage',
                    'key': '_keyPluginStorage',
                    'keys': '_keysPluginStorage',
                    'length': '_lengthPluginStorage',
                },
                'safeLocalStorage':{
                    'getItem': '_getSafeLocalStorage',
                    'setItem': '_setSafeLocalStorage',
                    'removeItem': '_removeSafeLocalStorage',
                    'clear': '_clearSafeLocalStorage',
                    'key': '_keySafeLocalStorage',
                    'keys': '_keysSafeLocalStorage',
                    'length': '_lengthSafeLocalStorage',
                }
            }
        },
        runLLMModel: async (options: {
            mode: ModelModeExtended
            messages: OpenAIChat[]
            staticModel?: string
            allowPlugins?: boolean
        }) => {
            return withPluginAutoKeepAlive(plugin.name, `${plugin.name} 모델 응답 받는 중…`, () => requestChatDataMain({
                formated: options.messages,
                bias: {},
                staticModel: options.staticModel,

                // MINIRisu: allow calling plugin-provided models (e.g. Provider Manager) by default
                // unless explicitly opted out with `allowPlugins: false`.
                blockPlugins: options.allowPlugins === false,
            }, options.mode))
        },
        sendChat: async (message: string) => {
            const conf = await getPermission('sendChat');
            if(!conf){
                return false;
            }

            if(typeof message !== 'string'){
                throw new Error("Message must be a string");
            }

            if(get(doingChat)){
                throw new Error("A chat is already in progress");
            }

            const charId = get(selectedCharID);
            const char = DBState.db.characters[charId];
            if(!char){
                throw new Error("No character selected");
            }

            const chat = char.chats[char.chatPage];
            if(!chat){
                throw new Error("No active chat found");
            }

            if(message){
                chat.message.push({
                    role: 'user',
                    data: message,
                    time: Date.now(),
                });
            }

            // MINIRisu: sendChat marks and unmarks its own chat room as busy (src/ts/process/chatTarget.ts);
            // clearing doingChat afterwards would clear whatever chat is on screen by then.
            await processSendChat(-1, {});

            return true;
        },
        addPluginChannelListener: (channelName: string, callback: Function) => {
            pluginChannel.set(plugin.name + channelName, callback);
            addPluginUnloadCallback(plugin.name, () => {
                pluginChannel.delete(plugin.name + channelName);
            })
        },
        postPluginChannelMessage: (pluginName: string, channelName: string, message: any) => {

            const currentPluginName = plugin.name;
            const receiverPlugin = DBState.db.plugins.find(p => p.name === pluginName);

            if(!receiverPlugin){
                console.warn(`[RisuAI Plugin: ${currentPluginName}] Attempted to send message to non-existent plugin '${pluginName}' on channel '${channelName}'.`);
                return;
            }

            // MINIRisu: all installed plugins are unrestricted and allowed to communicate via IPC without //@allowed-ipc headers.
            const callback = pluginChannel.get(pluginName + channelName);
            if(callback){
                callback(message, {
                    sender: currentPluginName,
                    channel: channelName
                });
            }
        },
        saveSecretHeader: async (key: string, value: string|string[]) => {
            //TODO: Implement server-side secret storage with write-only access for plugins, to enhance security when handling sensitive information like API keys.
            //This will have rate-limit, to prevent saving it publicly and writing as secret every time before using it.
            console.warn(`[RisuAI Plugin: ${plugin.name}] saveServerSecret is not implemented yet. This API is intended for securely storing sensitive information like API keys with write-only access for plugins. Please avoid using this API until it is implemented.`);
        }
    }
}

type V3PluginInstance = {
    name: string;
    host: SandboxHost;
    /** pluginRunSignature() of the record it was started from. */
    signature: string;
}

const v3PluginInstances: V3PluginInstance[] = [];

export async function loadV3Plugins(plugins:RisuPlugin[]){
    // Only plugins that are gone, disabled or changed stop (pluginReloadPlan.ts); the rest keep running,
    // so a reply streaming through a provider plugin is not cut when another plugin is installed.
    await Promise.all(pluginsToStop(v3PluginInstances, plugins).map(async (name) => {
        await unloadV3Plugin(name);
    }));

    const loadPromises = plugins.map(plugin => executePluginV3(plugin));
    await Promise.all(loadPromises);
}

export async function executePluginV3(plugin:RisuPlugin){

    const alreadyRunning = v3PluginInstances.find(p => p.name === plugin.name);
    if(alreadyRunning){
        console.log(`[RisuAI Plugin: ${plugin.name}] Plugin is already running. Skipping load.`);
        return;
    }

    const iframe = document.createElement('iframe');
    iframe.style.display = "none";
    document.body.appendChild(iframe);
    const host = new SandboxHost(makeRisuaiAPIV3(iframe, plugin));
    v3PluginInstances.push({
        name: plugin.name,
        host,
        signature: pluginRunSignature(plugin),
    });
    host.run(iframe, plugin.script);
    console.log(`[RisuAI Plugin: ${plugin.name}] Loaded API V3 plugin.`);
}

export function getV3PluginInstance(name: string) {
    return v3PluginInstances.find(p => p.name === name);
}

globalThis.__debugV3Plugin = (code: string|Function, pluginName: string = '') => {
    if(code instanceof Function){
        code = `(${code.toString()})()`;
    }
    if(pluginName === ''){
        return v3PluginInstances[0].host.executeInIframe(code);
    }
    const instance = v3PluginInstances.find(p => p.name === pluginName);
    if(!instance){
        throw new Error(`Plugin ${pluginName} not found.`);
    }
    return instance.host.executeInIframe(code);
};
