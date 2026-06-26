<script lang="ts">
  type Photo = { id: string; url: string; width: number; height: number; createdAt: string };

  const MIN_MS = 5000;
  const MAX_MS = 8000;

  let pool = $state<Photo[]>([]);
  let photoA = $state<Photo | null>(null);
  let photoB = $state<Photo | null>(null);
  let showA = $state(true);
  let connected = $state(false);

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

  /** Recency-weighted random pick (pool is sorted oldest→newest), no immediate repeat. */
  function pickNext(): Photo | null {
    if (pool.length === 0) return null;
    const candidates = pool.length > 1 ? pool.filter((p) => p.id !== currentId) : pool;
    let total = 0;
    const weights = candidates.map((_, i) => {
      const w = i + 1; // newer (later) photos weighted higher
      total += w;
      return total;
    });
    const r = Math.random() * total;
    const idx = weights.findIndex((cum) => r <= cum);
    return candidates[idx === -1 ? candidates.length - 1 : idx];
  }

  function show(p: Photo) {
    currentId = p.id;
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
    else currentId = null;
    scheduleNext();
  }

  function scheduleNext() {
    if (timer) clearTimeout(timer);
    const delay = MIN_MS + Math.random() * (MAX_MS - MIN_MS);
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
    };
  }

  $effect(() => {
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

  {#if empty}
    <div class="splash">
      <div class="logo">photodrop</div>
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
