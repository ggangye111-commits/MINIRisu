<script lang="ts">
    // Grid of every plugin button for one place (settings menu / side bar / chat menu).
    // Tap a tile to use it; tap its star to keep it in that place's list (src/ts/gui/pluginDock.svelte.ts).
    import { StarIcon, XIcon } from "@lucide/svelte";
    import PluginDefinedIcon from "./PluginDefinedIcon.svelte";
    import { DOCK_PLACES, isPinned, pluginDock, togglePin, dockKey } from "src/ts/gui/pluginDock.svelte";
    import type { MenuDef } from "src/ts/stores.svelte";

    let place = $derived(pluginDock.open)
    let info = $derived(place ? DOCK_PLACES[place] : null)

    function use(menu: MenuDef) {
        pluginDock.open = null
        menu.callback()
    }
</script>

{#if place && info}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="dock-backdrop" onclick={() => { pluginDock.open = null }}>
        <div class="dock-sheet" onclick={(e) => e.stopPropagation()}>
            <div class="dock-head">
                <span>{info.title}</span>
                <button aria-label="닫기" onclick={() => { pluginDock.open = null }}><XIcon size={20} /></button>
            </div>
            <p class="dock-hint">☆를 누르면 {place === 'settings' ? '설정 목록' : place === 'sidebar' ? '옆 줄' : '채팅 메뉴'}에 바로 보여요.</p>
            {#if info.list.length === 0}
                <p class="dock-hint">여기에 버튼을 단 플러그인이 없어요.</p>
            {/if}
            <div class="dock-grid">
                {#each info.list as menu (dockKey(menu) + menu.id)}
                    {@const pinned = isPinned(place, menu)}
                    <div class="dock-tile">
                        <button class="dock-use" onclick={() => use(menu)}>
                            <PluginDefinedIcon ico={menu} className="w-7 h-7" />
                            <span>{menu.name}</span>
                        </button>
                        <button class="dock-star" class:on={pinned} aria-label={pinned ? '목록에서 빼기' : '목록에 꽂기'}
                            onclick={() => togglePin(place, menu)}>
                            <StarIcon size={16} fill={pinned ? 'currentColor' : 'none'} />
                        </button>
                    </div>
                {/each}
            </div>
        </div>
    </div>
{/if}

<style>
    .dock-backdrop { position: fixed; inset: 0; z-index: 9000; background: rgb(0 0 0 / 0.5); display: flex; align-items: flex-end; justify-content: center; }
    .dock-sheet {
        width: min(560px, 100%); max-height: 75dvh; overflow-y: auto; padding: 14px 14px 22px;
        background: var(--risu-theme-bgcolor); color: var(--risu-theme-textcolor);
        border-radius: 18px 18px 0 0; border-top: 1px solid var(--risu-theme-darkborderc);
    }
    .dock-head { display: flex; align-items: center; justify-content: space-between; font-weight: 600; font-size: 16px; }
    .dock-hint { color: var(--risu-theme-textcolor2); font-size: 12px; margin: 4px 0 12px; }
    .dock-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
    .dock-tile { position: relative; }
    .dock-use {
        width: 100%; min-height: 86px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px;
        padding: 10px 6px; border-radius: 14px; background: var(--risu-theme-darkbg); border: 1px solid var(--risu-theme-darkborderc);
        font-size: 12px; line-height: 1.3; text-align: center; word-break: keep-all;
    }
    .dock-use:active { background: var(--risu-theme-selected); }
    .dock-star { position: absolute; top: 4px; right: 4px; padding: 4px; color: var(--risu-theme-textcolor2); }
    .dock-star.on { color: #f5c542; }
</style>
