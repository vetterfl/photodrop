<script lang="ts">
  import { backOut, cubicIn } from 'svelte/easing';

  type Photo = { id: string; url: string; width: number; height: number; createdAt: string; name: string | null };
  type Settings = {
    projectMotto: string;
    slideshowMinMs: number;
    slideshowMaxMs: number;
    slideshowOrder: 'random' | 'newest';
    slideshowRecencyBias: number;
    slideshowNewFirst: boolean;
  };
  type Card = { key: number; photo: Photo; rot: number; dx: number; dy: number };

  // How many polaroids stay on the pile before the oldest slides off the back.
  const STACK_CAP = 6;
  // Random mode skips the last few shown photos (only the last one if the pool is this small or smaller).
  const NO_REPEAT = 3;

  const reduceMotion =
    typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  let minMs = $state(5000);
  let maxMs = $state(8000);
  // 'random': recency-weighted draw. 'newest': newest→oldest in turn, then wrap.
  let order: 'random' | 'newest' = 'random';
  // Each older photo (by recency rank) gets this fraction of the next-newer one's
  // weight; 1 = uniform. Admin-settable. See docs/slideshow-reihenfolge.md.
  let recencyBias = 0.94;
  // New arrivals are queued and shown at the next change, ahead of the draw.
  let newFirst = true;
  let projectMotto = $state('');

  let pool = $state<Photo[]>([]);
  let stack = $state<Card[]>([]);
  let connected = $state(false);

  function applySettings(s: Partial<Settings> | null) {
    if (!s) return;
    if (typeof s.projectMotto === 'string') projectMotto = s.projectMotto;
    if (s.slideshowMinMs) minMs = s.slideshowMinMs;
    if (s.slideshowMaxMs) maxMs = Math.max(s.slideshowMinMs ?? minMs, s.slideshowMaxMs);
    if ((s.slideshowOrder === 'random' || s.slideshowOrder === 'newest') && s.slideshowOrder !== order) {
      order = s.slideshowOrder;
      cursorId = null; // sorted run restarts at the newest
    }
    if (typeof s.slideshowRecencyBias === 'number') recencyBias = s.slideshowRecencyBias;
    if (typeof s.slideshowNewFirst === 'boolean') {
      newFirst = s.slideshowNewFirst;
      if (!newFirst) fresh.length = 0;
    }
  }

  async function loadSettings() {
    try {
      applySettings(await (await fetch('/api/settings')).json());
    } catch {
      /* keep defaults */
    }
  }

  let currentId: string | null = null;
  let seq = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const byId = new Set<string>();
  /** Live arrivals waiting to be shown next (FIFO), when newFirst is on. */
  const fresh: Photo[] = [];
  /** Ids of the most recently shown photos, newest last (random-mode repeat guard). */
  const recent: string[] = [];
  /** 'newest' mode: last photo of the sorted run; null = start again at the newest. */
  let cursorId: string | null = null;

  /** live = arrived over the WebSocket (vs. the initial load). */
  function addToPool(p: Photo, live = false) {
    if (byId.has(p.id)) return;
    byId.add(p.id);
    pool.push(p);
    if (!live) return;
    if (!currentId) advance(p); // nothing on screen → toss it on right away
    else if (newFirst) fresh.push(p);
  }

  function removeFromPool(id: string) {
    byId.delete(id);
    if (cursorId === id) {
      // Hand the cursor to the next-newer neighbour so the run continues below it.
      const i = pool.findIndex((p) => p.id === id);
      cursorId = pool[i + 1]?.id ?? null;
    }
    pool = pool.filter((p) => p.id !== id);
    stack = stack.filter((c) => c.photo.id !== id); // if it's on the pile, take it off
    const queued = fresh.findIndex((p) => p.id === id);
    if (queued !== -1) fresh.splice(queued, 1);
    if (currentId === id) advance();
  }

  /** Queued arrivals first, then the configured order. Pool is sorted oldest→newest. */
  function pickNext(): Photo | null {
    if (fresh.length > 0) return fresh.shift()!;
    if (pool.length === 0) return null;
    return order === 'newest' ? pickSorted() : pickRandom();
  }

  /** Next-older photo after the cursor; wraps to the newest after the oldest. */
  function pickSorted(): Photo {
    const i = cursorId ? pool.findIndex((p) => p.id === cursorId) : -1;
    const next = i > 0 ? pool[i - 1] : pool[pool.length - 1];
    cursorId = next.id;
    return next;
  }

  /**
   * Recency-weighted random pick, skipping the last NO_REPEAT shown photos (only
   * the last one when the pool has NO_REPEAT or fewer). Weight decays
   * geometrically from the newest.
   */
  function pickRandom(): Photo {
    const skip = new Set(recent.slice(pool.length > NO_REPEAT ? -NO_REPEAT : -1));
    const filtered = pool.filter((p) => !skip.has(p.id));
    const candidates = filtered.length > 0 ? filtered : pool;
    const n = candidates.length;
    let total = 0;
    const cum = candidates.map((_, i) => {
      total += Math.pow(recencyBias, n - 1 - i);
      return total;
    });
    const r = Math.random() * total;
    const idx = cum.findIndex((c) => r <= c);
    return candidates[idx === -1 ? n - 1 : idx];
  }

  const rand = (spread: number) => (Math.random() * 2 - 1) * spread;

  function tossOn(p: Photo) {
    currentId = p.id;
    recent.push(p.id);
    if (recent.length > NO_REPEAT) recent.shift();
    stack.push({ key: ++seq, photo: p, rot: rand(6.5), dx: rand(5), dy: rand(4) });
    if (stack.length > STACK_CAP) stack.shift(); // FIFO: oldest slides off the back
  }

  function advance(forced?: Photo) {
    if (timer) clearTimeout(timer);
    const next = forced ?? pickNext();
    if (next) tossOn(next);
    else currentId = null;
    scheduleNext();
  }

  function scheduleNext() {
    if (timer) clearTimeout(timer);
    const delay = minMs + Math.random() * Math.max(0, maxMs - minMs);
    timer = setTimeout(() => advance(), delay);
  }

  // A photo flies in from above, over-rotated, and settles onto the pile.
  function toss(_node: Element, { rot, dx, dy }: Card) {
    if (reduceMotion) return { duration: 260, css: (t: number) => `opacity:${t}` };
    const kick = rot >= 0 ? 22 : -22;
    return {
      duration: 780,
      easing: backOut,
      css: (t: number) => {
        const y = dy + (1 - t) * (-118 - dy); // -118vh → resting dy
        const r = rot + (1 - t) * kick;
        const s = 1 + (1 - t) * 0.14;
        return `transform: translate(${dx}vw, ${y}vh) rotate(${r}deg) scale(${s}); opacity:${Math.min(1, t * 2)};`;
      },
    };
  }

  // The oldest photo drops away toward the back.
  function drop(_node: Element, { rot, dx, dy }: Card) {
    if (reduceMotion) return { duration: 200, css: (t: number) => `opacity:${t}` };
    return {
      duration: 620,
      easing: cubicIn,
      css: (t: number) => {
        const u = 1 - t;
        return `transform: translate(${dx}vw, ${dy + u * 16}vh) rotate(${rot + u * 9}deg) scale(${0.82 + t * 0.18}); opacity:${t};`;
      },
    };
  }

  /** Party reset from the admin: forget every photo and show the splash. */
  function resetPool() {
    if (timer) clearTimeout(timer);
    pool = [];
    stack = [];
    byId.clear();
    fresh.length = 0;
    recent.length = 0;
    cursorId = null;
    currentId = null;
    scheduleNext();
  }

  /** Swap in a fresh /theme.css; the old sheet stays until the new one loaded (no flash). */
  function reloadTheme() {
    const old = document.querySelector<HTMLLinkElement>('link[href^="/theme.css"]');
    const next = document.createElement('link');
    next.rel = 'stylesheet';
    next.href = `/theme.css?v=${Date.now()}`;
    next.onload = () => old?.remove();
    document.head.appendChild(next);
  }

  async function loadInitial() {
    try {
      const res = await fetch('/api/slideshow/photos');
      const data = (await res.json()) as { photos: Photo[] };
      for (const p of data.photos) addToPool(p);
      if (!currentId && pool.length > 0) advance(); // first pick per the configured order, not simply the oldest
    } catch {
      /* retry via WS / next poll */
    }
  }

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws/slideshow`);
    ws.onopen = () => (connected = true);
    ws.onclose = () => {
      connected = false;
      setTimeout(connect, 2000);
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'new-photo') addToPool(msg.photo, true);
      else if (msg.type === 'removed-photo') removeFromPool(msg.id);
      else if (msg.type === 'settings') applySettings(msg.settings);
      else if (msg.type === 'theme') reloadTheme();
      else if (msg.type === 'reset') resetPool();
    };
  }

  $effect(() => {
    loadSettings();
    loadInitial();
    connect();
    scheduleNext();
    return () => {
      if (timer) clearTimeout(timer);
    };
  });

  // Kiosk display: hide the mouse cursor after a few idle seconds, reveal on
  // move. Done in-app (not via unclutter/xset) so it works on the Pi's Wayland
  // session regardless of compositor.
  $effect(() => {
    let idle: ReturnType<typeof setTimeout>;
    const hide = () => (document.body.style.cursor = 'none');
    const wake = () => {
      document.body.style.cursor = '';
      clearTimeout(idle);
      idle = setTimeout(hide, 3000);
    };
    window.addEventListener('mousemove', wake, { passive: true });
    idle = setTimeout(hide, 3000);
    return () => {
      window.removeEventListener('mousemove', wake);
      clearTimeout(idle);
      document.body.style.cursor = '';
    };
  });

  const empty = $derived(stack.length === 0);
</script>

<main>
  <div class="stage">
    {#each stack as card, i (card.key)}
      <figure
        class="polaroid"
        style:z-index={i}
        style:--ar={card.photo.width && card.photo.height ? card.photo.width / card.photo.height : 0.8}
        style:transform={`translate(${card.dx}vw, ${card.dy}vh) rotate(${card.rot}deg)`}
        in:toss={card}
        out:drop={card}
      >
        <img class="shot" src={card.photo.url} alt="" />
        {#if card.photo.name}<figcaption>{card.photo.name}</figcaption>{/if}
      </figure>
    {/each}
  </div>

  <div class="brand">
    <span class="brand-name">photodrop</span>
    {#if projectMotto}<span class="brand-motto">{projectMotto}</span>{/if}
  </div>

  {#if empty}
    <div class="splash">
      <div class="logo">photodrop</div>
      {#if projectMotto}<div class="splash-motto">{projectMotto}</div>{/if}
      <p>Warte auf Fotos…</p>
    </div>
  {/if}

  {#if !connected}
    <div class="offline" title="Verbindung verloren – versuche neu zu verbinden"></div>
  {/if}
</main>

<style>
  :global(html, body) {
    margin: 0;
    height: 100%;
    overflow: hidden;
  }
  :global(#app) {
    font-family: 'Bricolage Grotesque', system-ui, sans-serif;
  }
  main {
    position: fixed;
    inset: 0;
    /* Garden-night surface: warm lamplight pooling in the middle, dark at the edges. */
    --bg: var(--pd-slide-bg, #141a15);
    background: radial-gradient(
      120% 90% at 50% 38%,
      color-mix(in srgb, var(--bg), #fff 9%) 0%,
      var(--bg) 46%,
      color-mix(in srgb, var(--bg), #000 50%) 100%
    );
  }

  /* All polaroids share one centered grid cell and stack via z-index + their own
     translate/rotate, so the pile sits centered without extra centering math. */
  .stage {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
  }
  .polaroid {
    grid-area: 1 / 1;
    margin: 0;
    position: relative;
    line-height: 0;
    /* Tiny white edge only — the photo is the frame. Card hugs the image. */
    padding: 0.7vmin;
    background: var(--pd-slide-frame, #f7f3ea);
    border-radius: 2px;
    box-shadow:
      0 2px 3px rgba(0, 0, 0, 0.4),
      0 26px 60px rgba(0, 0, 0, 0.62);
    will-change: transform;
  }
  .shot {
    display: block;
    /* Largest size preserving the photo's real aspect within a near-fullscreen
       box: wide photos take the width, tall photos take the height. Rotated
       corners are meant to bleed off-screen. */
    aspect-ratio: var(--ar, 0.8);
    width: min(92vw, calc(88vh * var(--ar, 0.8)));
    height: auto;
    background-color: #ddd6c8;
  }
  figcaption {
    position: absolute;
    left: 0.7vmin;
    right: 0.7vmin;
    bottom: 0.7vmin;
    padding: 1.6em 0.8em 0.5em;
    font-family: 'Caveat', cursive;
    font-weight: 600;
    font-size: clamp(1.2rem, 3vmin, 2.4rem);
    line-height: 1;
    color: #fff;
    text-align: left;
    text-shadow: 0 1px 8px rgba(0, 0, 0, 0.85);
    background: linear-gradient(to top, rgba(0, 0, 0, 0.5), rgba(0, 0, 0, 0));
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    pointer-events: none;
  }

  .brand {
    position: absolute;
    top: clamp(0.75rem, 2.5vh, 2rem);
    left: clamp(0.9rem, 2.5vw, 2.5rem);
    z-index: 50;
    display: flex;
    align-items: baseline;
    gap: 0.55rem;
    pointer-events: none;
  }
  .brand-name {
    font-weight: 800;
    font-size: clamp(1.25rem, 3vw, 2.4rem);
    letter-spacing: -0.02em;
    color: var(--pd-slide-text, #f3ede0);
    text-shadow: 0 2px 18px rgba(0, 0, 0, 0.6);
  }
  .brand-motto {
    font-family: 'Caveat', cursive;
    font-weight: 700;
    font-size: clamp(1rem, 2vw, 1.7rem);
    color: var(--pd-slide-accent, #ecb64f);
    text-shadow: 0 2px 14px rgba(0, 0, 0, 0.5);
  }

  .splash {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.4rem;
    color: var(--pd-slide-text, #f3ede0);
  }
  .logo {
    font-weight: 800;
    font-size: clamp(2rem, 8vw, 6rem);
    letter-spacing: -0.03em;
    color: var(--pd-slide-text, #f3ede0);
  }
  .splash-motto {
    font-family: 'Caveat', cursive;
    font-weight: 700;
    font-size: clamp(1.3rem, 3.5vw, 2.4rem);
    color: var(--pd-slide-accent, #ecb64f);
  }
  .splash p {
    font-family: 'Caveat', cursive;
    font-size: clamp(1.2rem, 3vw, 2rem);
    color: color-mix(in srgb, var(--pd-slide-text, #f3ede0) 70%, var(--pd-slide-bg, #141a15));
    margin: 0.2rem 0 0;
  }

  .offline {
    position: absolute;
    top: 1rem;
    right: 1rem;
    z-index: 50;
    width: 0.7rem;
    height: 0.7rem;
    border-radius: 50%;
    background: #e0a24a;
    box-shadow: 0 0 10px #e0a24a;
    animation: pulse 1.5s ease-in-out infinite;
  }
  @keyframes pulse {
    0%, 100% { opacity: 0.25; }
    50% { opacity: 1; }
  }

  @media (prefers-reduced-motion: reduce) {
    .offline { animation: none; }
  }
</style>
