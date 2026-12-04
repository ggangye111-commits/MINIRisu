<script lang="ts">
    import type { character, groupChat, Message, StreamingDisplayOptimizationMode } from 'src/ts/storage/database.svelte';
    import { mount, onDestroy, unmount } from 'svelte';
    import Chat from './Chat.svelte';
    import { getCharImage } from 'src/ts/characters';
    import { createSimpleCharacter, DBState, selectedCharID, ReloadChatPointer } from 'src/ts/stores.svelte';
    import { chatFoldedStateMessageIndex } from 'src/ts/globalApi.svelte';
    import { get } from 'svelte/store';
    import isEqual from 'lodash/isEqual';
    import { createScrollAnchorKeeper } from 'src/ts/gui/scrollAnchor';
    
    const getCurrentChatRoomId = () => {
        const charId = get(selectedCharID);
        if (charId < 0) return null;
        const char = DBState.db.characters[charId];
        if (!char) return null;
        return char.chats?.[char.chatPage]?.id ?? null;
    };

    let {
        messages,
        currentCharacter,
        onReroll,
        unReroll,
        currentUsername,
        userIcon,
        loadPages,
        userIconPortrait,
        hasNewUnreadMessage = $bindable(false)
    }:{
        messages: Message[]
        currentCharacter: character|groupChat
        onReroll: () => void
        unReroll: () => void
        currentUsername: string
        userIcon: string
        loadPages: number
        userIconPortrait?: boolean
        hasNewUnreadMessage?: boolean
    } = $props();

    let chatBody: HTMLDivElement;
    type ChatProps = Record<string, any>
    type MountedMessage = {
        element: HTMLDivElement
        instance: ReturnType<typeof mount>
        /** Reactive props the bubble reads. Only written here, never read, so this effect does not depend on them. */
        props: ChatProps
        /** Plain copy of what was last given, for spotting changes. */
        last: ChatProps
    }
    // One mounted Chat per message, kept for as long as that message is on screen.
    // MINIRisu: messages used to be keyed by a hash of their text, so any change (an edit, an
    // inlay image, a trigger) threw the bubble away and mounted a new, empty one that only grew
    // back after parsing. That shrink-and-grow is what made the chat scroll jump. Now a message
    // keeps its bubble and only its props change; the body keeps showing the old text until the
    // new one is parsed.
    let mounted: Map<string, MountedMessage> = new Map();

    const anchorKeeper = createScrollAnchorKeeper(() => chatBody?.closest('.default-chat-screen') as HTMLElement | null)

    /** A message's identity: its chatId, or its position for old messages that have none. */
    function messageKey(message: Message, index: number): string {
        return message.chatId ? `id:${message.chatId}` : `idx:${index}`
    }

    const updateChatBody = () => {
        if(!chatBody){
            return
        }

        const charImage = getCharImage(currentCharacter.image, 'css')
        const userImage = getCharImage(userIcon, 'css')
        const simpleChar = createSimpleCharacter(currentCharacter);
        let loadStart = messages.length - 1
        let loadEnd = messages.length - loadPages
        const currentChat = currentCharacter.chats?.[currentCharacter.chatPage]
        const configuredPerformanceMode = DBState.db.streamingDisplayOptimizationMode ?? 'off';
        const performanceMode = currentChat?.isStreaming
            ? currentChat.activeStreamingDisplayOptimizationMode ?? configuredPerformanceMode
            : configuredPerformanceMode
        const activeStreamingIndex = performanceMode !== 'off' && currentChat?.isStreaming
            ? messages.length - 1
            : -1

        if(chatFoldedStateMessageIndex.index !== -1){
            loadStart = chatFoldedStateMessageIndex.index
            loadEnd = Math.max(0, chatFoldedStateMessageIndex.index - loadPages)
        }

        const seen: Set<string> = new Set();
        // Newest first: the container is column-reverse, so its first child shows at the bottom.
        let previous: Element | null = null;

        for(let i=loadStart ; i >= loadEnd; i--){
            if(i < 0) break; // Prevent out of bounds
            const message = messages[i];
            let key = messageKey(message, i)
            if(seen.has(key)) key = `idx:${i}` // two messages sharing a chatId: fall back to position
            seen.add(key)
            const messageLargePortrait = message.role === 'user' ? (userIconPortrait ?? false) : ((currentCharacter as character).largePortrait ?? false);
            const activeStreamingMessage = i === activeStreamingIndex && message.role === 'char';
            const next: ChatProps = {
                message: message.data,
                isLastMemory: false,
                idx: i,
                totalLength: messages.length,
                img: message.role === 'user' ? userImage : charImage,
                onReroll: onReroll,
                unReroll: unReroll,
                rerollIcon: 'dynamic',
                character: simpleChar,
                largePortrait: messageLargePortrait,
                messageGenerationInfo: message.generationInfo,
                role: message.role,
                name: message.role === 'user' ? currentUsername : currentCharacter.name,
                isComment: message.isComment ?? false,
                disabled: message.disabled ?? false,
                isOptimizedStreamingMessage: activeStreamingMessage,
                streamingOptimizationMode: performanceMode,
                rawStreamingText: message.data,
            }

            let entry = mounted.get(key)
            if(!entry){
                const element = document.createElement('div');
                element.classList.add('chat-message-container');
                element.setAttribute('x-message-key', key);
                const props = $state({ ...next })
                entry = { element, props, last: next, instance: mount(Chat, { target: element, props }) }
                mounted.set(key, entry)
                anchorKeeper.observe(element)
            }
            else{
                // Only assign what changed, so unchanged props do not wake up the bubble.
                // Objects (the character summary, generation info) are rebuilt on every update,
                // so they are compared by content; otherwise every bubble would re-parse each time.
                for(const name in next){
                    const before = entry.last[name]
                    const after = next[name]
                    const same = (before && after && typeof before === 'object' && typeof after === 'object')
                        ? isEqual(before, after)
                        : Object.is(before, after)
                    if(!same){
                        entry.props[name] = after
                    }
                }
                entry.last = next
            }

            const wanted: ChildNode | null = previous ? previous.nextSibling : chatBody.firstChild
            if(entry.element !== wanted){
                chatBody.insertBefore(entry.element, wanted)
            }
            previous = entry.element
        }

        for(const [key, entry] of mounted){
            if(seen.has(key)) continue
            anchorKeeper.unobserve(entry.element)
            unmount(entry.instance)
            entry.element.remove()
            mounted.delete(key)
        }
    };

    onDestroy(() => {
        console.log('Unmounting Chats');
        anchorKeeper.destroy();
        mounted.forEach((entry) => {
            unmount(entry.instance);
        });
        mounted.clear();
    })

    function checkIfAtBottom() {
        if (!chatBody || !chatBody.parentElement) return true;
        const sc = chatBody.parentElement;
        const lastEl = chatBody.firstElementChild;
        if (!lastEl) return true;
        const rect = lastEl.getBoundingClientRect();
        const scRect = sc.getBoundingClientRect();
        return rect.top <= scRect.bottom + 100;
    }

    export const scrollToLatestMessage = () => {
        if(!chatBody) return;
        hasNewUnreadMessage = false;
        const element = chatBody.firstElementChild;
        if(element){
             element.scrollIntoView({ behavior: 'instant', block: 'start' });
        }
    }

    let previousLength = 0;
    let previousChatRoomId: string | null = null;

    $effect(() => {
        console.log('Updating Chats');
        void $ReloadChatPointer; // Make $effect track ReloadChatPointer changes
        const wasAtBottom = checkIfAtBottom();
        updateChatBody()
        
        const currentChatRoomId = getCurrentChatRoomId();
        const isSameChat = currentChatRoomId === previousChatRoomId;
        
        // Only auto-scroll if it's the same chat and new messages were added
        if(isSameChat && messages.length > previousLength){
            const lastMsg = messages[messages.length - 1];
            if(lastMsg && lastMsg.role === 'char' && DBState.db.autoScrollToNewMessage){
                if(wasAtBottom || DBState.db.alwaysScrollToNewMessage){
                    const element = chatBody.firstElementChild;
                    if(element){
                        setTimeout(() => {
                            element.scrollIntoView({ behavior: 'instant', block: 'start' });
                        }, 700);
                    }
                } else {
                    hasNewUnreadMessage = true;
                }
            }
        }
        previousLength = messages.length;
        previousChatRoomId = currentChatRoomId;
    })

</script>

<div class="flex flex-col-reverse" bind:this={chatBody}></div>
