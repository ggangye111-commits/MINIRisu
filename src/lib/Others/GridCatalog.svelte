<script lang="ts">
    import { changeChar, getCharImage, removeChar } from "../../ts/characters";
    import { type Database } from "../../ts/storage/database.svelte";
    import { DBState } from 'src/ts/stores.svelte';
    import { findCharacterIndexbyId } from "../../ts/util";
    import BarIcon from "../SideBars/BarIcon.svelte";
    import { ArrowLeft, User, Users, SquareMousePointer, TrashIcon, Undo2Icon } from "@lucide/svelte";
    import { getCharActivityBadge, getCharActivityLabel } from "src/ts/process/charActivity.svelte";
    import { selectedCharID } from "../../ts/stores.svelte";
    import TextInput from "../UI/GUI/TextInput.svelte";
    import Button from "../UI/GUI/Button.svelte";
    import { language } from "src/lang";
    import { parseMultilangString } from "src/ts/util";
    import { checkCharOrder } from "src/ts/globalApi.svelte";
    import MobileCharacters from "../Mobile/MobileCharacters.svelte";
    interface Props {
        endGrid?: any;
    }

    let { endGrid = () => {} }: Props = $props();
    let search = $state('')
    let selected = $state(3)

    function formatChars(search:string, db:Database, trash = false){
        let charas:{
            image:string
            index:number
            type:string,
            name:string
            desc:string
            chaId:string
        }[] = []

        for(let i=0;i<db.characters.length;i++){
            const c = db.characters[i]
            if(c.trashTime && !trash){
                continue
            }
            if(!c.trashTime && trash){
                continue
            }
            if(c.name.replace(/ /g,"").toLocaleLowerCase().includes(search.toLocaleLowerCase().replace(/ /g,""))){
                charas.push({
                    image: c.image,
                    index: i,
                    type: c.type,
                    name: c.name,
                    desc: c.creatorNotes ?? 'No description',
                    chaId: c.chaId
                })
            }
        }
        return charas
    }
</script>

<div class="h-full w-full flex justify-center">
    <div class="h-full p-6 bg-darkbg max-w-full w-2xl flex flex-col overflow-y-auto">
        <div class="mx-4 mb-6 flex flex-col">
            <div class="flex items-center gap-3 mb-2">
                <button 
                    class="flex items-center justify-center p-2 rounded-lg hover:bg-selected transition-colors shrink-0"
                    onclick={() => endGrid()}
                    title="Back"
                >
                    <ArrowLeft size={20} />
                </button>
                <div class="flex-1">
                    <TextInput placeholder="Search" bind:value={search} size="lg" autocomplete="off" fullwidth={true}/>
                </div>
            </div>
            <div class="flex flex-wrap gap-2 mt-2">
                <Button styled={selected === 3 ? 'primary' : 'outlined'} size="sm" onclick={() => {selected = 3}}>
                    {language.simple}
                </Button>
                <Button styled={selected === 0 ? 'primary' : 'outlined'} size="sm" onclick={() => {selected = 0}}>
                    {language.grid}
                </Button>
                <Button styled={selected === 1  ? 'primary' : 'outlined'} size="sm" onclick={() => {selected = 1}}>
                    {language.list}
                </Button>
                <Button styled={selected === 2  ? 'primary' : 'outlined'} size="sm" onclick={() => {selected = 2}}>
                    {language.trash}
                </Button>
                <div class="grow"></div>
                <span class="text-textcolor2 text-sm">
                    {formatChars(search, DBState.db).length} {language.character}
                </span>
            </div>
        </div>
        {#if selected === 0}
            <div class="w-full flex justify-center">
                <div class="grid grid-cols-4 sm:grid-cols-5 md:grid-cols-6 gap-3 w-full">
                    {#each formatChars(search, DBState.db) as char}
                        {@const badge = getCharActivityBadge(char.chaId)}
                        <button
                            type="button"
                            class="flex flex-col items-center gap-1.5 p-1.5 rounded-lg hover:bg-selected/60 active:scale-95 transition-all text-textcolor min-w-0"
                            onclick={() => { changeChar(char.index); endGrid(); }}
                        >
                            <span class="relative shrink-0">
                                {#if char.image}
                                    <BarIcon onClick={(e: MouseEvent) => { e.stopPropagation(); changeChar(char.index); endGrid(); }} additionalStyle={getCharImage(char.image, 'css')}></BarIcon>
                                {:else}
                                    <BarIcon onClick={(e: MouseEvent) => { e.stopPropagation(); changeChar(char.index); endGrid(); }} additionalStyle={char.index === $selectedCharID ? 'background:var(--risu-theme-selected)' : ''}>
                                        {#if char.type === 'group'}
                                            <Users />
                                        {:else}
                                            <User/>
                                        {/if}
                                    </BarIcon>
                                {/if}
                                {#if badge}
                                    <span
                                        class="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-bgcolor pointer-events-none"
                                        class:bg-rose-400={badge === 'unread'}
                                        class:bg-sky-400={badge === 'replying'}
                                        class:animate-pulse={badge === 'replying'}
                                        class:bg-amber-400={badge === 'queued'}
                                        title={getCharActivityLabel(badge)}
                                    ></span>
                                {/if}
                            </span>
                            <span class="text-xs text-textcolor w-full truncate text-center leading-tight">{char.name || "Unnamed"}</span>
                        </button>
                    {/each}
                </div>
            </div>
        {:else if selected === 1}
            {#each formatChars(search, DBState.db) as char}
                {@const badge = getCharActivityBadge(char.chaId)}
                <!-- svelte-ignore a11y_click_events_have_key_events -->
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <div class="flex p-2 border border-darkborderc rounded-md mb-2 cursor-pointer hover:bg-selected/40 transition-colors" onclick={() => { changeChar(char.index); endGrid(); }}>
                    <span class="relative shrink-0">
                        <BarIcon onClick={(e: MouseEvent) => { e.stopPropagation(); changeChar(char.index); endGrid(); }} additionalStyle={getCharImage(char.image, 'css')}></BarIcon>
                        {#if badge}
                            <span
                                class="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-bgcolor pointer-events-none"
                                class:bg-rose-400={badge === 'unread'}
                                class:bg-sky-400={badge === 'replying'}
                                class:animate-pulse={badge === 'replying'}
                                class:bg-amber-400={badge === 'queued'}
                                title={getCharActivityLabel(badge)}
                            ></span>
                        {/if}
                    </span>
                    <div class="flex-1 flex flex-col ml-2 min-w-0">
                        <h4 class="text-textcolor font-bold text-lg mb-1 truncate">{char.name || "Unnamed"}</h4>
                        <span class="text-textcolor2 line-clamp-2">{parseMultilangString(char.desc)['en'] || parseMultilangString(char.desc)['xx'] || 'No description'}</span>
                        <div class="flex gap-2 justify-end mt-1">
                            <button class="hover:text-textcolor text-textcolor2 p-1" onclick={(e) => {
                                e.stopPropagation();
                                changeChar(char.index);
                                endGrid();
                            }}>
                                <SquareMousePointer />
                            </button>
                            <button class="hover:text-textcolor text-textcolor2 p-1" onclick={(e) => {
                                e.stopPropagation();
                                removeChar(char.chaId, char.name)
                            }}>
                                <TrashIcon />
                            </button>
                        </div>
                    </div>
                </div>
            {/each}
        {:else if selected === 2}
            <span class="text-textcolor2 text-sm mb-2">{language.trashDesc}</span>
            {#each formatChars(search, DBState.db, true) as char}
                <div class="flex p-2 border border-darkborderc rounded-md mb-2">
                    <BarIcon onClick={() => {changeChar(char.index)}} additionalStyle={getCharImage(char.image, 'css')}></BarIcon>
                    <div class="flex-1 flex flex-col ml-2">
                        <h4 class="text-textcolor font-bold text-lg mb-1">{char.name || "Unnamed"}</h4>
                        <span class="text-textcolor2">{parseMultilangString(char.desc)['en'] || parseMultilangString(char.desc)['xx'] || 'No description'}</span>
                        <div class="flex gap-2 justify-end">
                            <button class="hover:text-textcolor text-textcolor2" onclick={() => {
                                const restoreIdx = findCharacterIndexbyId(char.chaId)
                                if (restoreIdx !== -1) {
                                    DBState.db.characters[restoreIdx].trashTime = undefined
                                    checkCharOrder()
                                }
                            }}>
                                <Undo2Icon />
                            </button>
                            <button class="hover:text-textcolor text-textcolor2" onclick={() => {
                                removeChar(char.chaId, char.name, 'permanent')
                            }}>
                                <TrashIcon />
                            </button>
                        </div>
                    </div>
                </div>
            {/each}
        {:else if selected === 3}
            <MobileCharacters endGrid={endGrid} search={search} hideTrash={true} />
        {/if}
    </div>
</div>
