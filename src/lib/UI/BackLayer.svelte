<script lang="ts">
    // Registers a closable layer in the back navigation stack while this component is mounted.
    // Put it inside the {#if} block that shows a layer, with the same action as that layer's close button.
    import { onMount } from "svelte";
    import { pushBackLayer } from "src/ts/gui/backNavigation";

    let { onback }: { onback: () => void } = $props();

    onMount(() => {
        // Read the prop at call time so a re-rendered parent's latest close action is used.
        return pushBackLayer(() => onback());
    });
</script>
