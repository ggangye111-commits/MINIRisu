// must be first: records native calls from the very start (see the file for why)
import "./ts/gui/loadingDiagnostics";
import { installDevLog } from "./ts/devlog.svelte";
import "./ts/polyfill";
import "core-js/actual"
import "./ts/storage/database.svelte"
import App from "./App.svelte";
import { loadData } from "./ts/bootstrap";
import { initHotkey } from "./ts/hotkey";
import { installAndroidBackHandler } from "./ts/gui/androidBack";
import { installNativeDownloads } from "./ts/android/nativeFiles";
import { installKeepAlive } from "./ts/android/keepAlive";
import { installMemoryTrim } from "./ts/android/memoryTrim";
import { installLazyChats } from "./ts/storage/lazyChats.svelte";
import { installSystemBarSync } from "./ts/android/systemBars";
import { installBigEditorButton } from "./ts/gui/bigEditor.svelte";
import { preLoadCheck } from "./preload";
import { installSaveOnHide } from "./ts/globalApi.svelte";
import { mount } from "svelte";

window.addEventListener('vite:preloadError', (event) => {
    console.error("Chunk load error detected:", event);
    alert("The server has been updated or the network connection has been lost. Please refresh the page.");
});

// MINIRisu developer log (Settings → MINIRisu → 개발자 창)
installDevLog()
preLoadCheck()
let app = mount(App, {
    target: document.getElementById("app"),
});
loadData()
initHotkey()
installAndroidBackHandler()
installNativeDownloads()
installKeepAlive()
installMemoryTrim()
installLazyChats()
installSystemBarSync()
installBigEditorButton()
installSaveOnHide()
document.getElementById('preloading').remove()

export default app;