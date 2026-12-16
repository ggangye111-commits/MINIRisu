<script lang="ts">
  import { tooltipRight } from "src/ts/gui/tooltip";
  import { getCharActivityBadge, getCharActivityLabel, type CharActivityState } from "src/ts/process/charActivity.svelte";
  import { ebookStealthState } from "src/ts/gui/ebookStealthMode.svelte";

  interface Props {
    rounded: boolean;
    src: string|Promise<string>;
    name: string;
    size?: string;
    onClick?: any;
    bordered?: boolean;
    color?: string;
    backgroundimg?: string|Promise<string>;
    children?: import('svelte').Snippet;
    oncontextmenu?: (event: MouseEvent & {
        currentTarget: EventTarget & HTMLDivElement;
    }) => any
    chaId?: string;
    activityState?: CharActivityState;
  }

  let {
    rounded,
    src,
    name,
    size = "22",
    onClick = () => {},
    bordered = false,
    color = '',
    backgroundimg = '',
    children,
    oncontextmenu,
    chaId,
    activityState
  }: Props = $props();

  let badge = $derived<CharActivityState>(activityState !== undefined ? activityState : getCharActivityBadge(chaId));
  let badgeTitle = $derived(getCharActivityLabel(badge));
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<span class="relative flex shrink-0 items-center justify-center avatar"
      class:border = {bordered}
      class:border-selected={bordered}
      class:rounded-md={bordered}
      oncontextmenu={oncontextmenu}
      onclick={onClick} use:tooltipRight={name}
      role="button"
      tabindex="0"
      data-char-id={chaId}
>
  {#if ebookStealthState.enabled && src !== "slot"}
    <div
      class="sidebar-avatar rounded-md flex items-center justify-center font-serif font-semibold text-sm select-none"
      style:width={size + "px"}
      style:height={size + "px"}
      style:minWidth={size + "px"}
    >
      {(name ?? '').trim().slice(0, 1) || '·'}
    </div>
  {:else if src}
    {#if src === "slot"}
      {#await backgroundimg}
      <div
        class="bg-skin-border sidebar-avatar rounded-md bg-top flex items-center justify-center {
          color === 'red' ? 'bg-red-700/50' :
          color === 'yellow' ? 'bg-yellow-700/50' :
          color === 'green' ? 'bg-green-700/50' :
          color === 'blue' ? 'bg-blue-700/50' :
          color === 'indigo' ? 'bg-indigo-700/50' :
          color === 'purple' ? 'bg-purple-700/50' :
          color === 'pink' ? 'bg-pink-700/50' :
          'bg-darkbg/50'
        }"
        style:width={size + "px"}
        style:height={size + "px"}
        style:minWidth={size + "px"}
        class:rounded-md={!rounded} class:rounded-full={rounded}
      ></div>
      {:then resolvedBgImg}
      <div
        class="bg-skin-border sidebar-avatar rounded-md bg-top flex items-center justify-center {
          color === 'red' ? 'bg-red-700/50' :
          color === 'yellow' ? 'bg-yellow-700/50' :
          color === 'green' ? 'bg-green-700/50' :
          color === 'blue' ? 'bg-blue-700/50' :
          color === 'indigo' ? 'bg-indigo-700/50' :
          color === 'purple' ? 'bg-purple-700/50' :
          color === 'pink' ? 'bg-pink-700/50' :
          'bg-darkbg/50'
        }"
        style:width={size + "px"}
        style:height={size + "px"}
        style:minWidth={size + "px"}
        style:background-image={!ebookStealthState.enabled && resolvedBgImg ? `url('${resolvedBgImg}')` : undefined}
        style:background-size={!ebookStealthState.enabled && resolvedBgImg ? "cover" : undefined}
        style:background-position={!ebookStealthState.enabled && resolvedBgImg ? "center" : undefined}
        class:rounded-md={!rounded} class:rounded-full={rounded}
      >
      {#if !resolvedBgImg || ebookStealthState.enabled}
        {@render children?.()}
      {/if}
        </div>
    {/await}
    {:else}
      {#await src}
        <div
          class="bg-skin-border sidebar-avatar rounded-md bg-top"
          style:width={size + "px"}
          style:height={size + "px"}
          style:minWidth={size + "px"}
          class:rounded-md={!rounded} class:rounded-full={rounded} 
></div>
      {:then img}
        <img
          src={img}
          class="bg-skin-border sidebar-avatar rounded-md object-cover object-top"
          style:width={size + "px"}
          style:height={size + "px"}
          style:minWidth={size + "px"}
          class:rounded-md={!rounded} class:rounded-full={rounded} 
          alt="avatar"
        />
      {/await}
    {/if}
  {:else}
    <div
      class="bg-skin-border sidebar-avatar rounded-md bg-top"
      style:width={size + "px"}
      style:height={size + "px"}
      style:minWidth={size + "px"}
      class:rounded-md={!rounded} class:rounded-full={rounded} 
></div>
  {/if}
  {#if badge}
    <span
      class="minirisu-char-dot"
      class:is-unread={badge === 'unread'}
      class:is-replying={badge === 'replying'}
      class:is-queued={badge === 'queued'}
      title={badgeTitle}
      aria-label={badgeTitle}
    ></span>
  {/if}
</span>

<style>
  .minirisu-char-dot {
    position: absolute;
    top: -2px;
    right: -2px;
    width: 11px;
    height: 11px;
    border-radius: 9999px;
    border: 2px solid var(--risu-theme-bgcolor, #18181b);
    pointer-events: none;
    z-index: 15;
  }
  .minirisu-char-dot.is-unread {
    background: #fb7185;
    box-shadow: 0 0 6px rgba(251, 113, 133, 0.7);
  }
  .minirisu-char-dot.is-replying {
    background: #38bdf8;
    box-shadow: 0 0 6px rgba(56, 189, 248, 0.65);
    animation: minirisuDotPulse 1.3s ease-in-out infinite;
  }
  .minirisu-char-dot.is-queued {
    background: #fbbf24;
    box-shadow: 0 0 5px rgba(251, 191, 36, 0.55);
  }
  @keyframes minirisuDotPulse {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.45; transform: scale(0.84); }
  }
</style>
