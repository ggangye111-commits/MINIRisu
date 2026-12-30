<script lang="ts">
    import { DBState, settingsOpen } from 'src/ts/stores.svelte';
    import Hub from "./Realm/RealmMain.svelte";
    import { OpenRealmStore, RealmInitialOpenChar } from "src/ts/stores.svelte";
    import { ArrowLeft, BookOpenIcon, FolderCodeIcon, GlobeIcon, MailIcon, Send, HardDriveIcon, SettingsIcon, UserIcon, UsersIcon } from "@lucide/svelte";
    import { openURL } from "src/ts/globalApi.svelte";
    import { language } from "src/lang";
    import { getRisuHub, hubAdditionalHTML, type hubType } from "src/ts/characterCards";
    import { changeChar, getCharImage } from "src/ts/characters";
    import { minirisuPanels } from "src/ts/gui/minirisuPanels.svelte";
    import { isTauriMobile } from "src/ts/platform";
    import RisuHubIcon from "./Realm/RealmHubIcon.svelte";
    import RisuHubIconSkeleton from "./Realm/RealmHubIconSkeleton.svelte";
    import RealmBannerSkeleton from "./Realm/RealmBannerSkeleton.svelte";
    import AlphaGreeting from "../Setting/AlphaGreeting.svelte";
    import IpariTownWidget from "../IpariTown/IpariTownWidget.svelte";
    import { ebookStealthState, toggleEbookStealthMode } from "src/ts/gui/ebookStealthMode.svelte";

    const recentCharacters = $derived.by(() => {
        const chars = DBState.db?.characters ?? [];
        const items: { index: number; name: string; image: string; type: string; lastInteraction: number }[] = [];
        for (let i = 0; i < chars.length; i++) {
            const c = chars[i];
            if (!c || c.trashTime) continue;
            items.push({
                index: i,
                name: c.name || 'Unnamed',
                image: c.image || '',
                type: c.type || 'character',
                lastInteraction: c.lastInteraction ?? 0,
            });
        }
        items.sort((a, b) => b.lastInteraction - a.lastInteraction);
        return items.slice(0, 8);
    });

    type RelatedLink = {
      title: string;
      description: string;
      href: string;
      logoIcon: "source" | "globe" | "mail" | "paper-airplane";
    };

    // The home screen only previews the hub: a fixed number of cards, so the space can be
    // reserved before the list arrives. "Get More" opens the full list.
    const realmPreviewCount = 6

    // The preview and the full list behind "Get More" start from the same request, so it is
    // made once and shared. It is asked again when it gets old or the blocked creators change,
    // and a failed load is never kept.
    const realmListMaxAge = 5 * 60 * 1000
    let realmList: { key: string, time: number, promise: Promise<hubType[]> } | null = null

    function loadRealmList(){
        const key = JSON.stringify(DBState.db.blockedRealmCreators ?? [])
        if(!realmList || realmList.key !== key || Date.now() - realmList.time > realmListMaxAge){
            const entry = {
                key,
                time: Date.now(),
                promise: getRisuHub({
                    search: '',
                    page: 0,
                    nsfw: false,
                    sort: 'recommended'
                })
            }
            entry.promise.then((charas) => {
                if(charas.length === 0 && realmList === entry){
                    realmList = null
                }
            })
            realmList = entry
        }
        return realmList.promise
    }

    const relatedLinkIconClass =
      "h-40 w-40 md:h-44 md:w-44 origin-right -rotate-12 opacity-[0.12] transition-all duration-500 group-hover:scale-105 group-hover:opacity-[0.22]";

    const relatedLinks: RelatedLink[] = [
      {
        title: "Discord",
        description: "Join our Discord server to chat with other users and the developer.",
        href: "https://discord.gg/Exy3NrqkGm",
        logoIcon: "paper-airplane"
      },
      {
        title: "Website",
        description: "See the official website for the project.",
        href: "https://risuai.net",
        logoIcon: "globe"
      },
      {
        title: "GitHub",
        description: "View the source code and contribute to the project.",
        href: "https://github.com/kwaroran/RisuAI",
        logoIcon: "source"
      },
      {
        title: "Email",
        description: "Contact the developer directly.",
        href: "mailto:support@risuai.net",
        logoIcon: "mail"
      }
    ];
</script>
<div class="h-full w-full flex flex-col overflow-y-auto items-center risu-home">
    <div class="w-full flex p-4 pt-6 flex-col text-textcolor max-w-4xl">
      {#if !$OpenRealmStore}
      <div class="flex items-center justify-between pl-11 pr-10 mb-3">
        <div class="flex items-baseline gap-2">
          <h1 class="text-xl font-bold tracking-tight text-textcolor" style={ebookStealthState.enabled ? 'font-family: "Noto Serif KR", Georgia, serif;' : ''}>서재</h1>
        </div>
        <button
          type="button"
          class="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-all active:scale-95 {ebookStealthState.enabled ? 'bg-[#3a362e] text-[#f5f2eb] border-[#3a362e]' : 'bg-darkbg border-darkborderc/60 text-textcolor2 hover:text-textcolor'}"
          onclick={() => toggleEbookStealthMode()}
          title="밖에서 볼 때 전자책 리더 화면으로 전환하고 그림을 [첨부] 줄로 접습니다"
        >
          <BookOpenIcon size={13} />
          <span>{ebookStealthState.enabled ? '전자책 모드 중' : '외출 모드'}</span>
        </button>
      </div>
      {#if isTauriMobile || ebookStealthState.enabled}
        <div class="mt-2 mb-4 w-full border-t border-t-selected"></div>
        <AlphaGreeting variant="home" />
        <div class="flex flex-wrap gap-2 mb-5">
          <button
            type="button"
            class="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-darkbg border border-darkborderc/60 text-sm text-textcolor hover:bg-selected/60 active:scale-95 transition-all"
            onclick={() => { minirisuPanels.botManager = true }}
          >
            <BookOpenIcon size={16} />
            <span>서재 관리</span>
          </button>
          <button
            type="button"
            class="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-darkbg border border-darkborderc/60 text-sm text-textcolor hover:bg-selected/60 active:scale-95 transition-all"
            onclick={() => { minirisuPanels.storageViewer = true }}
          >
            <HardDriveIcon size={16} />
            <span>저장소</span>
          </button>
          <button
            type="button"
            class="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-darkbg border border-darkborderc/60 text-sm text-textcolor hover:bg-selected/60 active:scale-95 transition-all"
            onclick={() => { settingsOpen.set(true) }}
          >
            <SettingsIcon size={16} />
            <span>설정</span>
          </button>
          {#if !DBState.db.hideRealm && !ebookStealthState.enabled}
            <button
              type="button"
              class="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-darkbg border border-darkborderc/60 text-sm text-textcolor2 hover:text-textcolor hover:bg-selected/60 active:scale-95 transition-all"
              onclick={() => { $OpenRealmStore = true }}
            >
              <GlobeIcon size={16} />
              <span>카탈로그</span>
            </button>
          {/if}
        </div>

        <IpariTownWidget />

        {#if recentCharacters.length > 0}
          <h2 class="text-base font-bold mb-3 risu-home-section">
            <span class="risu-home-heading">최근 읽은 목록</span>
          </h2>
          {#if ebookStealthState.enabled}
            <div class="flex flex-col divide-y divide-darkborderc/50 border-y border-darkborderc/60 w-full">
              {#each recentCharacters as char, idx (char.index)}
                <button
                  type="button"
                  class="flex items-center justify-between py-2.5 px-2 text-left hover:bg-selected/40 active:bg-selected/60 transition-colors"
                  onclick={() => { changeChar(char.index) }}
                >
                  <div class="flex items-baseline gap-3 min-w-0">
                    <span class="text-xs text-textcolor2 tabular-nums shrink-0">{String(idx + 1).padStart(2, '0')}</span>
                    <span class="text-sm text-textcolor truncate" style='font-family: "Noto Serif KR", Georgia, serif;'>{char.name}</span>
                  </div>
                  <span class="text-xs text-textcolor2 shrink-0 ml-2">열기 ›</span>
                </button>
              {/each}
            </div>
          {:else}
            <div class="grid grid-cols-4 gap-3 w-full">
              {#each recentCharacters as char (char.index)}
                <button
                  type="button"
                  class="flex flex-col items-center gap-1.5 p-2 rounded-xl bg-darkbg border border-darkborderc/40 hover:bg-selected/50 active:scale-95 transition-all min-w-0"
                  onclick={() => { changeChar(char.index) }}
                >
                  {#if char.image}
                    {#await getCharImage(char.image, 'css')}
                      <div class="w-14 h-14 rounded-lg bg-selected/60"></div>
                    {:then styleCss}
                      <div class="w-14 h-14 rounded-lg bg-cover bg-center shrink-0" style={styleCss}></div>
                    {/await}
                  {:else}
                    <div class="w-14 h-14 rounded-lg bg-selected flex items-center justify-center text-textcolor2 shrink-0">
                      {#if char.type === 'group'}
                        <UsersIcon size={22} />
                      {:else}
                        <UserIcon size={22} />
                      {/if}
                    </div>
                  {/if}
                  <span class="text-xs text-textcolor w-full truncate text-center leading-tight">{char.name}</span>
                </button>
              {/each}
            </div>
          {/if}
        {/if}
      {:else}
      <div class="mt-4 mb-4 w-full border-t border-t-selected"></div>
      <AlphaGreeting variant="home" />
      <IpariTownWidget />
      <h1 class="text-2xl font-bold risu-home-section"><span class="risu-home-heading">Recently Uploaded</span><button class="text-base font-medium float-right hover:ring-3 p-1 bg-darkbg rounded-md risu-home-chip" onclick={() => {
        $OpenRealmStore = true
      }}>Get More</button></h1>
          {#if !DBState.db.hideRealm}
            {#await loadRealmList()}
              <RealmBannerSkeleton />
              <div class="w-full flex gap-4 p-2 flex-wrap justify-center">
                  <RisuHubIconSkeleton count={realmPreviewCount} />
              </div>
            {:then charas}
            {#if charas.length > 0}
              <div class="hub-notice">{@html hubAdditionalHTML}</div>
              <div class="w-full flex gap-4 p-2 flex-wrap justify-center">
                  {#each charas.slice(0, realmPreviewCount) as chara}
                      <RisuHubIcon onClick={() => {
                        $OpenRealmStore = true
                        if(DBState.db.realmDirectOpen){
                            $RealmInitialOpenChar = chara
                        }
                      }} chara={chara} />
                  {/each}
              </div>
            {:else}
              <div class="text-textcolor2 risu-home-note">Failed to load {language.hub}...</div>
            {/if}
          {/await}
        {:else}
          <div class="text-textcolor2 risu-home-note">{language.hideRealm}</div>
        {/if}
      {#if !DBState.db.hideRelatedLinks}
      <div class="mt-4 mb-4 w-full border-t border-t-selected"></div>
      <h1 class="text-2xl font-bold mb-4 risu-home-section">
        <span class="risu-home-heading">Related Links</span>
      </h1>
        <div class="grid w-full grid-cols-1 gap-4 p-2 md:grid-cols-2">
          {#each relatedLinks as relatedLink}
            <button class="group relative flex min-h-[140px] flex-col justify-center overflow-hidden rounded-2xl border border-borderc/10 p-6 text-left transition-all duration-300 hover:-translate-y-1 hover:border-borderc/30 hover:bg-selected/50 hover:shadow-xl hover:shadow-darkbg/50 bg-darkbg risu-card" onclick={() => {
              openURL(relatedLink.href)
            }}>
              <div class="relative z-10 w-[68%] sm:w-[70%]">
                  <h2 class="text-2xl font-bold tracking-tight text-textcolor">{relatedLink.title}</h2>
                  <span class="mt-2 block text-base leading-relaxed text-textcolor2">
                    {relatedLink.description}
                  </span>
              </div>
              
              <div aria-hidden="true" class="pointer-events-none absolute -right-12 top-1/2 -translate-y-1/2 text-textcolor">
                  {#if relatedLink.logoIcon === "globe"}
                    <GlobeIcon class={relatedLinkIconClass} strokeWidth={1} />
                  {:else if relatedLink.logoIcon === "mail"}
                    <MailIcon class={relatedLinkIconClass} strokeWidth={1} />
                  {:else if relatedLink.logoIcon === "paper-airplane"}
                    <Send class={relatedLinkIconClass} strokeWidth={1} />
                  {:else if relatedLink.logoIcon === "source"}
                    <FolderCodeIcon class={relatedLinkIconClass} strokeWidth={1} />
                  {/if}
              </div>
            </button>
          {/each}
      </div>
      {/if}
      {/if}

      {:else}
        <div class="flex items-center mt-4">
          <button class="mr-2 text-textcolor2 hover:text-green-500" onclick={() => ($OpenRealmStore = false)}>
            <ArrowLeft/>
          </button>
        </div>
        <Hub initialList={loadRealmList()} />
      {/if}
  </div>
</div>
