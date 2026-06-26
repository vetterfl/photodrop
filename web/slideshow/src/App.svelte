<script lang="ts">
  type Photo = { id: string; url: string; width: number; height: number; createdAt: string; name: string | null };
  type Settings = { projectName: string; projectMotto: string; slideshowMinMs: number; slideshowMaxMs: number };

  // Each older photo (by recency rank) gets this fraction of the next-newer one's
  // weight. 0.78 → newest ~22% per tick regardless of pool size (≈9× uniform in a
  // big pool), so fresh uploads surface fast; older photos still appear occasionally.
  const RECENCY_BIAS = 0.78;

  let minMs = $state(5000);
  let maxMs = $state(8000);
  let projectName = $state('photodrop');
  let projectMotto = $state('');

  let pool = $state<Photo[]>([]);
  let photoA = $state<Photo | null>(null);
  let photoB = $state<Photo | null>(null);
  let showA = $state(true);
  let connected = $state(false);
  let currentName = $state<string | null>(null);

  function applySettings(s: Partial<Settings> | null) {
    if (!s) return;
    if (typeof s.projectName === 'string') projectName = s.projectName;
    if (typeof s.projectMotto === 'string') projectMotto = s.projectMotto;
    if (s.slideshowMinMs) minMs = s.slideshowMinMs;
    if (s.slideshowMaxMs) maxMs = Math.max(s.slideshowMinMs ?? minMs, s.slideshowMaxMs);
  }

  async function loadSettings() {
    try {
      applySettings(await (await fetch('/api/settings')).json());
    } catch {
      /* keep defaults */
    }
  }

  let currentId: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const byId = new Set<string>();

  function addToPool(p: Photo) {
    if (byId.has(p.id)) return;
    byId.add(p.id);
    pool.push(p);
    // first photo ever → start immediately
    if (!currentId) advance(p);
  }

  function removeFromPool(id: string) {
    byId.delete(id);
    pool = pool.filter((p) => p.id !== id);
    if (currentId === id) advance(); // it's on screen now → move on
  }

  /**
   * Recency-weighted random pick (pool is sorted oldest→newest), no immediate
   * repeat. Weight decays geometrically from the newest, so a fresh upload is
   * strongly favoured while older photos still surface occasionally.
   */
  function pickNext(): Photo | null {
    if (pool.length === 0) return null;
    const candidates = pool.length > 1 ? pool.filter((p) => p.id !== currentId) : pool;
    const n = candidates.length;
    let total = 0;
    const cum = candidates.map((_, i) => {
      total += Math.pow(RECENCY_BIAS, n - 1 - i); // rank 0 = newest → weight 1
      return total;
    });
    const r = Math.random() * total;
    const idx = cum.findIndex((c) => r <= c);
    return candidates[idx === -1 ? n - 1 : idx];
  }

  function show(p: Photo) {
    currentId = p.id;
    currentName = p.name;
    // load into the hidden layer, then flip for a clean crossfade
    const img = new Image();
    img.onload = () => {
      if (showA) photoB = p;
      else photoA = p;
      showA = !showA;
    };
    img.onerror = () => scheduleNext();
    img.src = p.url;
  }

  function advance(forced?: Photo) {
    if (timer) clearTimeout(timer);
    const next = forced ?? pickNext();
    if (next) show(next);
    else {
      currentId = null;
      currentName = null;
    }
    scheduleNext();
  }

  function scheduleNext() {
    if (timer) clearTimeout(timer);
    const delay = minMs + Math.random() * Math.max(0, maxMs - minMs);
    timer = setTimeout(() => advance(), delay);
  }

  async function loadInitial() {
    try {
      const res = await fetch('/api/slideshow/photos');
      const data = (await res.json()) as { photos: Photo[] };
      for (const p of data.photos) addToPool(p);
    } catch {
      /* retry happens via WS / next poll */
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
      if (msg.type === 'new-photo') addToPool(msg.photo);
      else if (msg.type === 'removed-photo') removeFromPool(msg.id);
      else if (msg.type === 'settings') applySettings(msg.settings);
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

  const empty = $derived(pool.length === 0);
</script>

<main>
  <div class="layer" class:visible={showA} style:background-image={photoA ? `url(${photoA.url})` : 'none'}></div>
  <div class="layer" class:visible={!showA} style:background-image={photoB ? `url(${photoB.url})` : 'none'}></div>

  <div class="brand">
    <span class="brand-name">{projectName}</span>
    {#if projectMotto}<span class="brand-motto">{projectMotto}</span>{/if}
  </div>

  {#if currentName && !empty}
    <div class="credit">📷 {currentName}</div>
  {/if}

  {#if empty}
    <div class="splash">
      <div class="logo">{projectName}</div>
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
    background: #000;
    overflow: hidden;
  }
  main {
    position: fixed;
    inset: 0;
    background: #000;
  }
  .layer {
    position: absolute;
    inset: 0;
    background-size: contain;
    background-position: center;
    background-repeat: no-repeat;
    opacity: 0;
    transition: opacity 900ms ease-in-out;
  }
  .layer.visible {
    opacity: 1;
  }
  .splash {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    color: #fff;
    font-family: system-ui, sans-serif;
    gap: 0.5rem;
  }
  .logo {
    font-size: clamp(2rem, 8vw, 6rem);
    font-weight: 800;
    letter-spacing: -0.03em;
    background: linear-gradient(120deg, #ff9d6c, #bb4e75);
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
  }
  .splash p {
    font-size: clamp(1rem, 2.5vw, 1.6rem);
    opacity: 0.7;
  }
  .splash-motto {
    font-size: clamp(1rem, 3vw, 2rem);
    color: #e9dcd5;
    opacity: 0.85;
    margin-top: -0.25rem;
  }
  .brand {
    position: absolute;
    top: clamp(0.75rem, 2.5vh, 2rem);
    left: clamp(0.9rem, 2.5vw, 2.5rem);
    z-index: 3;
    display: flex;
    align-items: baseline;
    gap: 0.6rem;
    text-shadow: 0 2px 14px rgba(0, 0, 0, 0.7);
    pointer-events: none;
  }
  .brand-name {
    font-size: clamp(1.3rem, 3.2vw, 2.6rem);
    font-weight: 800;
    letter-spacing: -0.03em;
    background: linear-gradient(120deg, #ff9d6c, #bb4e75);
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
  }
  .brand-motto {
    font-size: clamp(0.85rem, 1.6vw, 1.3rem);
    font-weight: 500;
    color: #f4efec;
    opacity: 0.92;
  }
  .credit {
    position: absolute;
    bottom: clamp(0.9rem, 3vh, 2.5rem);
    left: clamp(0.9rem, 2.5vw, 2.5rem);
    z-index: 3;
    font-size: clamp(1rem, 2vw, 1.7rem);
    font-weight: 600;
    color: #fff;
    padding: 0.35em 0.8em;
    background: rgba(0, 0, 0, 0.45);
    border-radius: 999px;
    backdrop-filter: blur(6px);
    text-shadow: 0 1px 6px rgba(0, 0, 0, 0.6);
    pointer-events: none;
  }
  .offline {
    position: absolute;
    top: 1rem;
    right: 1rem;
    width: 0.7rem;
    height: 0.7rem;
    border-radius: 50%;
    background: #e0245e;
    box-shadow: 0 0 8px #e0245e;
    animation: pulse 1.5s ease-in-out infinite;
  }
  @keyframes pulse {
    0%, 100% { opacity: 0.3; }
    50% { opacity: 1; }
  }
</style>
