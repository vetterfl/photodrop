<script lang="ts">
  type Item = { id: string; url: string; thumbUrl: string; mine: boolean; createdAt: string };

  const TOKEN_KEY = 'photodrop_token';
  const NAME_KEY = 'photodrop_name';

  let token = $state<string | null>(null);
  let mode = $state<'loading' | 'upload' | 'gallery' | 'notfound'>('loading');
  let name = $state('');
  let guestName = $state<string | null>(null);
  let photos = $state<Item[]>([]);
  let tab = $state<'all' | 'mine'>('all');
  let uploading = $state(false);
  let uploadMsg = $state<string | null>(null);
  let lightbox = $state<Item | null>(null);
  let allowAnonymous = $state(false);
  let anonymous = $state(false);

  // First upload needs a name, unless the admin allows the "Anonym" option.
  const canUpload = $derived((allowAnonymous && anonymous) || name.trim().length > 0);

  const mineCount = $derived(photos.filter((p) => p.mine).length);
  const shown = $derived(tab === 'mine' ? photos.filter((p) => p.mine) : photos);

  async function load() {
    const res = await fetch(`/api/g/${token}/photos`);
    if (res.status === 404) {
      // Stale token (e.g. after a party reset): forget it, or / would bounce
      // straight back here.
      localStorage.removeItem(TOKEN_KEY);
      mode = 'notfound';
      return;
    }
    const data = await res.json();
    guestName = data.guest?.name ?? null;
    photos = data.photos;
    mode = 'gallery';
  }

  async function uploadFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    uploading = true;
    uploadMsg = null;
    const trimmedName = allowAnonymous && anonymous ? '' : name.trim();
    if (trimmedName) localStorage.setItem(NAME_KEY, trimmedName);
    let lastToken = token;
    let okCount = 0;
    let rejected = 0;
    const list = Array.from(files);
    for (const [i, file] of list.entries()) {
      const fd = new FormData();
      fd.append('file', file);
      if (trimmedName) fd.append('name', trimmedName);
      const url = lastToken ? `/api/upload?token=${lastToken}` : '/api/upload';
      const res = await fetch(url, { method: 'POST', body: fd });
      if (res.ok) {
        const j = await res.json();
        lastToken = j.token;
        okCount++;
      } else if (res.status === 415) {
        rejected++;
      } else if (res.status === 400 && (await res.json().catch(() => ({}))).error === 'name_required') {
        uploadMsg = 'Bitte gib deinen Namen ein.';
        break;
      } else if (res.status === 429) {
        // Same wording as the Signal bot's limit notice (minus the link).
        const j = await res.json().catch(() => ({}));
        const skipped = list.length - i;
        uploadMsg =
          `Du hast das Limit von ${j.limit ?? '?'} Fotos pro Stunde erreicht, ${skipped} Foto(s) wurden nicht übernommen.` +
          ` Versuch es in ca. ${j.minutes ?? '?'} Min. nochmal.`;
        break;
      }
    }
    uploading = false;

    if (rejected > 0) uploadMsg = `${rejected} Datei(en) abgelehnt (nur Fotos, keine Videos/GIFs).`;

    if (lastToken && lastToken !== token) {
      // first-ever upload: adopt the new token and move into the gallery
      token = lastToken;
      localStorage.setItem(TOKEN_KEY, lastToken);
      history.replaceState(null, '', `/g/${lastToken}`);
    }
    if (okCount > 0 || mode === 'gallery') await load();
  }

  async function del(item: Item) {
    if (!confirm('Dieses Foto löschen?')) return;
    const res = await fetch(`/api/g/${token}/photos/${item.id}`, { method: 'DELETE' });
    if (res.ok) {
      photos = photos.filter((p) => p.id !== item.id);
      if (lightbox?.id === item.id) closeLightbox();
    }
  }

  async function report(item: Item) {
    if (!confirm('Dieses Foto den Veranstaltern melden?')) return;
    const res = await fetch(`/api/g/${token}/photos/${item.id}/report`, { method: 'POST' });
    if (res.ok) {
      photos = photos.filter((p) => p.id !== item.id);
      if (lightbox?.id === item.id) closeLightbox();
      uploadMsg = 'Foto gemeldet. Danke!';
    } else if (res.status === 400) {
      uploadMsg = 'Eigene Fotos kannst du nicht melden.';
    }
  }

  // Pick up other guests' new photos without a manual reload. Skipped while a
  // photo is open (so it can't vanish from under the viewer) or uploading, and
  // while the tab is hidden; returning to the tab refreshes right away.
  const REFRESH_MS = 30_000;

  async function refresh() {
    if (mode !== 'gallery' || lightbox || uploading || document.hidden) return;
    try {
      await load();
    } catch {
      /* offline for a moment: next tick retries */
    }
  }

  $effect(() => {
    const timer = setInterval(refresh, REFRESH_MS);
    const onVisible = () => {
      if (!document.hidden) refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  });

  // --- lightbox ---

  const lbIndex = $derived(lightbox ? shown.findIndex((p) => p.id === lightbox!.id) : -1);

  /** Opening pushes a history entry, so the phone's back button/gesture closes it. */
  function openLightbox(p: Item) {
    if (!lightbox) history.pushState({ lightbox: true }, '');
    lightbox = p;
  }

  function closeLightbox() {
    if (!lightbox) return;
    if (history.state?.lightbox) history.back(); // popstate clears it
    else lightbox = null;
  }

  function step(dir: 1 | -1) {
    const next = shown[lbIndex + dir];
    if (next) lightbox = next;
  }

  function downloadName(p: Item): string {
    return `photodrop-${p.createdAt.replace(/\D/g, '').slice(0, 14)}-${p.id.slice(0, 6)}.jpg`;
  }

  // Swipe: left/right = next/previous, down = close.
  let touchX = 0;
  let touchY = 0;
  function onTouchStart(e: TouchEvent) {
    touchX = e.touches[0].clientX;
    touchY = e.touches[0].clientY;
  }
  function onTouchEnd(e: TouchEvent) {
    const dx = e.changedTouches[0].clientX - touchX;
    const dy = e.changedTouches[0].clientY - touchY;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
    else if (dy > 90 && dy > Math.abs(dx)) closeLightbox();
  }

  function onKey(e: KeyboardEvent) {
    if (!lightbox) return;
    if (e.key === 'Escape') closeLightbox();
    else if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'ArrowLeft') step(-1);
  }

  $effect(() => {
    const onPop = () => (lightbox = null);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  });

  // No background scrolling under the open photo.
  $effect(() => {
    document.body.style.overflow = lightbox ? 'hidden' : '';
  });

  // Preload the neighbours so swiping feels instant.
  $effect(() => {
    for (const n of [shown[lbIndex - 1], shown[lbIndex + 1]]) if (n) new Image().src = n.url;
  });

  function onPick(e: Event) {
    const input = e.target as HTMLInputElement;
    uploadFiles(input.files);
    input.value = '';
  }

  async function loadSettings() {
    try {
      allowAnonymous = (await (await fetch('/api/settings')).json()).allowAnonymous === true;
    } catch {
      /* keep name required */
    }
  }

  $effect(() => {
    name = localStorage.getItem(NAME_KEY) ?? '';
    const m = location.pathname.match(/^\/g\/([^/?#]+)/);
    if (m) {
      token = decodeURIComponent(m[1]);
      load();
    } else {
      const stored = localStorage.getItem(TOKEN_KEY);
      if (stored) {
        location.replace(`/g/${stored}`);
      } else {
        loadSettings();
        mode = 'upload';
      }
    }
  });
</script>

<header>
  <span class="logo">photodrop</span>
</header>

{#if mode === 'gallery'}
  <!-- Floating add button: bottom center, in thumb reach, always visible while scrolling. -->
  <label class="fab" class:busy={uploading}>
    <input type="file" accept="image/*" multiple class="vh" onchange={onPick} disabled={uploading} />
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
    {uploading ? 'Lädt hoch…' : 'Foto hinzufügen'}
  </label>
{/if}

{#if uploadMsg}
  <div class="toast">{uploadMsg}</div>
{/if}

{#if mode === 'loading'}
  <div class="center muted">lädt…</div>
{:else if mode === 'notfound'}
  <div class="center">
    <p>Diese Galerie gibt es nicht.</p>
    <a class="btn" href="/">Foto hochladen</a>
  </div>
{:else if mode === 'upload'}
  <div class="center upload-hero">
    <h1>Teile deine Party-Fotos 🎉</h1>
    <p class="muted">Lade Fotos hoch – sie erscheinen auf der Leinwand und in der Galerie.</p>
    <input class="name-input" type="text" bind:value={name} maxlength="60" placeholder="Dein Name"
      required disabled={allowAnonymous && anonymous} />
    {#if allowAnonymous}
      <label class="anon">
        <input type="checkbox" bind:checked={anonymous} />
        Anonym hochladen
      </label>
    {/if}
    <label class="btn big" class:disabled={!canUpload}>
      <input type="file" accept="image/*" multiple class="vh" onchange={onPick} disabled={uploading || !canUpload} />
      {uploading ? 'Lädt hoch…' : 'Fotos auswählen'}
    </label>
    {#if !canUpload}
      <p class="muted small">Bitte gib zuerst deinen Namen ein{allowAnonymous ? ' oder wähle „Anonym“' : ''}.</p>
    {/if}
  </div>
{:else}
  <div class="tabs">
    <button class:active={tab === 'all'} onclick={() => (tab = 'all')}>Alle ({photos.length})</button>
    <button class:active={tab === 'mine'} onclick={() => (tab = 'mine')}>Meine ({mineCount})</button>
  </div>

  {#if shown.length === 0}
    <div class="center muted">
      {tab === 'mine' ? 'Du hast noch keine Fotos hochgeladen.' : 'Noch keine Fotos.'}
    </div>
  {:else}
    <div class="grid">
      {#each shown as p (p.id)}
        <div class="cell">
          <button class="thumb" onclick={() => openLightbox(p)} style:background-image={`url(${p.thumbUrl})`} aria-label="Foto ansehen"></button>
          {#if p.mine}
            <span class="badge">du</span>
            <button class="del" onclick={() => del(p)} aria-label="Löschen">🗑</button>
          {:else}
            <button class="report" onclick={() => report(p)} aria-label="Melden">⚐</button>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
{/if}

<svelte:window onkeydown={onKey} />

{#if lightbox}
  <!-- Keyboard (Esc / arrows) is handled on svelte:window above. -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div class="lb" role="dialog" aria-modal="true" aria-label="Foto" tabindex="-1"
    onclick={closeLightbox} ontouchstart={onTouchStart} ontouchend={onTouchEnd}>
    <div class="lb-top">
      <button class="lb-icon" onclick={(e) => { e.stopPropagation(); closeLightbox(); }} aria-label="Zurück zur Galerie">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
      </button>
      <span class="lb-count">{lbIndex + 1} / {shown.length}</span>
      <a class="lb-icon" href={lightbox.url} download={downloadName(lightbox)}
        onclick={(e) => e.stopPropagation()} aria-label="Foto herunterladen" title="Herunterladen">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>
      </a>
    </div>

    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
    <img src={lightbox.url} alt="Foto" onclick={(e) => e.stopPropagation()} />

    {#if lbIndex > 0}
      <button class="lb-nav prev" onclick={(e) => { e.stopPropagation(); step(-1); }} aria-label="Vorheriges Foto">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
      </button>
    {/if}
    {#if lbIndex < shown.length - 1}
      <button class="lb-nav next" onclick={(e) => { e.stopPropagation(); step(1); }} aria-label="Nächstes Foto">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
      </button>
    {/if}

    {#if lightbox.mine}
      <button class="lb-del" onclick={(e) => { e.stopPropagation(); del(lightbox!); }}>Löschen</button>
    {:else}
      <button class="lb-report" onclick={(e) => { e.stopPropagation(); report(lightbox!); }}>Melden</button>
    {/if}
  </div>
{/if}

<style>
  /* Palette from the admin theme (/theme.css); everything else is derived. */
  :global(:root) {
    color-scheme: dark;
    --bg: var(--pd-gallery-bg, #15110f);
    --surface: var(--pd-gallery-surface, #221b19);
    --text: var(--pd-gallery-text, #f4efec);
    --accent: var(--pd-gallery-accent, #ff9d6c);
    --accent2: var(--pd-gallery-accent2, #bb4e75);
    --muted: color-mix(in srgb, var(--text) 55%, var(--bg));
    --line: color-mix(in srgb, var(--text) 9%, var(--bg));
    --gradient: linear-gradient(120deg, var(--accent), var(--accent2));
  }
  :global(html, body) {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: system-ui, -apple-system, sans-serif;
  }
  header {
    position: sticky;
    top: 0;
    z-index: 5;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.75rem 1rem;
    background: color-mix(in srgb, var(--bg) 85%, transparent);
    backdrop-filter: blur(8px);
    border-bottom: 1px solid var(--line);
  }
  .logo {
    font-weight: 800;
    font-size: 1.25rem;
    letter-spacing: -0.03em;
    background: var(--gradient);
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
  }
  .btn {
    cursor: pointer;
    border: none;
    border-radius: 999px;
    padding: 0.5rem 1rem;
    font-weight: 600;
    color: #fff;
    background: var(--gradient);
    position: relative;
  }
  .fab {
    position: fixed;
    left: 50%;
    bottom: calc(1.1rem + env(safe-area-inset-bottom));
    transform: translateX(-50%);
    z-index: 10;
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.95rem 1.6rem 0.95rem 1.3rem;
    border-radius: 999px;
    font-weight: 700;
    font-size: 1.1rem;
    white-space: nowrap;
    color: #fff;
    background: var(--gradient);
    box-shadow:
      0 6px 20px color-mix(in srgb, var(--accent2) 45%, transparent),
      0 2px 6px rgba(0, 0, 0, 0.4);
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }
  .fab:active { transform: translateX(-50%) scale(0.96); }
  .fab.busy { opacity: 0.7; cursor: progress; }
  .fab svg {
    width: 1.4rem;
    height: 1.4rem;
    fill: none;
    stroke: currentColor;
    stroke-width: 2.6;
    stroke-linecap: round;
  }
  .btn.big { padding: 0.9rem 1.6rem; font-size: 1.1rem; display: inline-block; }
  /* Visually hide the file input but keep it rendered: a display:none/hidden
     file input won't open the picker on several Android browsers, even via a
     wrapping label. This keeps it in the layout so the label activates it. */
  .vh {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
    border: 0;
  }
  .tabs {
    display: flex;
    gap: 0.5rem;
    padding: 0.75rem 1rem;
  }
  .tabs button {
    background: var(--surface);
    color: color-mix(in srgb, var(--text) 80%, var(--bg));
    border: 1px solid color-mix(in srgb, var(--text) 6%, var(--surface));
    border-radius: 999px;
    padding: 0.4rem 0.9rem;
    font-weight: 600;
    cursor: pointer;
  }
  .tabs button.active {
    background: color-mix(in srgb, var(--text) 12%, var(--surface));
    color: var(--text);
    border-color: color-mix(in srgb, var(--text) 25%, var(--surface));
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(110px, 1fr));
    gap: 4px;
    /* Room below the last row so the floating add button never covers a photo. */
    padding: 0 4px calc(6rem + env(safe-area-inset-bottom));
  }
  .cell { position: relative; aspect-ratio: 1; }
  .thumb {
    width: 100%;
    height: 100%;
    border: none;
    padding: 0;
    cursor: pointer;
    background-color: var(--surface);
    background-size: cover;
    background-position: center;
    border-radius: 6px;
  }
  .badge {
    position: absolute;
    left: 6px;
    bottom: 6px;
    font-size: 0.65rem;
    background: rgba(0, 0, 0, 0.6);
    padding: 1px 6px;
    border-radius: 999px;
  }
  .del, .report {
    position: absolute;
    top: 4px;
    right: 4px;
    border: none;
    background: rgba(0, 0, 0, 0.55);
    color: #fff;
    border-radius: 6px;
    cursor: pointer;
    font-size: 0.85rem;
    padding: 2px 6px;
  }
  .report { background: rgba(120, 80, 0, 0.7); }
  .lb-report {
    position: fixed;
    bottom: calc(1.5rem + env(safe-area-inset-bottom));
    left: 50%;
    transform: translateX(-50%);
    background: #b8860b;
    color: #fff;
    border: none;
    border-radius: 999px;
    padding: 0.7rem 1.4rem;
    font-weight: 600;
    cursor: pointer;
  }
  .center {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1rem;
    min-height: 60vh;
    text-align: center;
    padding: 1.5rem;
  }
  .upload-hero h1 { font-size: 1.6rem; margin: 0; }
  .name-input {
    width: min(320px, 80vw);
    background: var(--surface);
    border: 1px solid color-mix(in srgb, var(--text) 10%, var(--surface));
    border-radius: 999px;
    padding: 0.75rem 1.1rem;
    color: var(--text);
    font-size: 1rem;
    text-align: center;
  }
  .name-input::placeholder { color: var(--muted); }
  .name-input:disabled { opacity: 0.4; }
  .anon {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    color: var(--muted);
    cursor: pointer;
  }
  .anon input { width: 1.1rem; height: 1.1rem; accent-color: var(--accent2); }
  .btn.disabled { opacity: 0.4; cursor: not-allowed; }
  .small { font-size: 0.85rem; margin: 0; }
  .muted { color: var(--muted); }
  .toast {
    margin: 0.5rem 1rem;
    padding: 0.6rem 0.9rem;
    background: color-mix(in srgb, var(--accent2) 22%, var(--surface));
    border: 1px solid color-mix(in srgb, var(--accent2) 50%, var(--surface));
    border-radius: 8px;
    font-size: 0.9rem;
  }
  .lb {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.92);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 20;
  }
  .lb img {
    max-width: 100vw;
    max-height: calc(100dvh - 9rem);
    object-fit: contain;
    user-select: none;
    -webkit-user-drag: none;
  }
  .lb-top {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: calc(0.6rem + env(safe-area-inset-top)) 0.75rem 1.5rem;
    background: linear-gradient(to bottom, rgba(0, 0, 0, 0.6), transparent);
  }
  .lb-count { font-size: 0.9rem; color: rgba(255, 255, 255, 0.75); font-variant-numeric: tabular-nums; }
  .lb-icon {
    width: 2.75rem;
    height: 2.75rem;
    display: grid;
    place-items: center;
    border: none;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.14);
    color: #fff;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }
  .lb-icon:active { background: rgba(255, 255, 255, 0.28); }
  .lb svg {
    width: 1.5rem;
    height: 1.5rem;
    fill: none;
    stroke: currentColor;
    stroke-width: 2.4;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  /* Side arrows only where there's a mouse; phones swipe. */
  .lb-nav {
    display: none;
    position: fixed;
    top: 50%;
    transform: translateY(-50%);
    width: 3rem;
    height: 3rem;
    place-items: center;
    border: none;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.12);
    color: #fff;
    cursor: pointer;
  }
  .lb-nav:hover { background: rgba(255, 255, 255, 0.25); }
  .lb-nav.prev { left: 1rem; }
  .lb-nav.next { right: 1rem; }
  @media (hover: hover) and (pointer: fine) {
    .lb-nav { display: grid; }
  }
  .lb-del {
    position: fixed;
    bottom: calc(1.5rem + env(safe-area-inset-bottom));
    left: 50%;
    transform: translateX(-50%);
    background: #c0392b;
    color: #fff;
    border: none;
    border-radius: 999px;
    padding: 0.7rem 1.4rem;
    font-weight: 600;
    cursor: pointer;
  }
</style>
