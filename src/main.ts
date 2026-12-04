// must be first: records native calls from the very start (see the file for why)
import "./ts/gui/loadingDiagnostics";
import "./ts/polyfill";
import "core-js/actual"
import "./ts/storage/database.svelte"
import App from "./App.svelte";
import { loadData } from "./ts/bootstrap";
import { initHotkey } from "./ts/hotkey";
import { installAndroidBackHandler } from "./ts/gui/androidBack";
import { installNativeDownloads } from "./ts/android/nativeFiles";
import { installSystemBarSync } from "./ts/android/systemBars";
import { installBigEditorButton } from "./ts/gui/bigEditor.svelte";
import { preLoadCheck } from "./preload";
import { mount } from "svelte";

window.addEventListener('vite:preloadError', (event) => {
    console.error("Chunk load error detected:", event);
    alert("The server has been updated or the network connection has been lost. Please refresh the page.");
});

preLoadCheck()
let app = mount(App, {
    target: document.getElementById("app"),
});
loadData()
initHotkey()
installAndroidBackHandler()
installNativeDownloads()
installSystemBarSync()
installBigEditorButton()
document.getElementById('preloading').remove()

export default app;