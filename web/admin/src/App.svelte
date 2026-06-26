<script lang="ts">
  type Item = {
    id: string;
    url: string;
    thumbUrl: string;
    status: 'visible' | 'hidden' | 'deleted';
    reportCount: number;
    guestToken: string;
    guestName: string | null;
    createdAt: string;
  };

  let tab = $state<'queue' | 'all'>('queue');
  let items = $state<Item[]>([]);
  let loading = $state(false);
  let lightbox = $state<Item | null>(null);

  async function load() {
    loading = true;
    const path = tab === 'queue' ? '/api/admin/queue' : '/api/admin/photos';
    const res = await fetch(path);
    const data = await res.json();
    items = data.photos;
    loading = false;
  }

  async function restore(item: Item) {
    await fetch(`/api/admin/photos/${item.id}/restore`, { method: 'POST' });
    await load();
  }

  async function hardDelete(item: Item) {
    if (!confirm('Endgültig löschen? Datei wird vom Server entfernt.')) return;
    await fetch(`/api/admin/photos/${item.id}`, { method: 'DELETE' });
    if (lightbox?.id === item.id) lightbox = null;
    await load();
  }

  async function resend(item: Item) {
    const res = await fetch(`/api/admin/guests/${item.guestToken}/resend`, { method: 'POST' });
    const data = await res.json();
    await navigator.clipboard?.writeText(data.link).catch(() => {});
    alert(`Link für ${data.name ?? 'Gast'} (kopiert):\n\n${data.link}`);
  }

  $effect(() => {
    tab; // re-run on tab change
    load();
  });
</script>

<header>
  <span class="logo">photodrop · admin</span>
  <a class="btn ghost" href="/api/admin/export">⬇ Export (ZIP)</a>
</header>

<nav class="tabs">
  <button class:active={tab === 'queue'} onclick={() => (tab = 'queue')}>Review-Queue</button>
  <button class:active={tab === 'all'} onclick={() => (tab = 'all')}>Alle Fotos</button>
</nav>

{#if loading}
  <p class="muted center">lädt…</p>
{:else if items.length === 0}
  <p class="muted center">{tab === 'queue' ? 'Keine gemeldeten Fotos. 🎉' : 'Noch keine Fotos.'}</p>
{:else}
  <div class="grid">
    {#each items as p (p.id)}
      <div class="card">
        <button class="thumb" style:background-image={`url(${p.thumbUrl})`} onclick={() => (lightbox = p)} aria-label="Vergrößern"></button>
        <div class="meta">
          <div class="row">
            <span class="who">{p.guestName ?? 'Gast'}</span>
            <span class="status status-{p.status}">{p.status}</span>
          </div>
          <div class="row muted small">
            <span>{p.reportCount} Meldung(en)</span>
            <span>{new Date(p.createdAt + 'Z').toLocaleString('de-DE')}</span>
          </div>
          <div class="actions">
            {#if p.status === 'hidden'}
              <button class="btn ok" onclick={() => restore(p)}>Wiederherstellen</button>
            {/if}
            <button class="btn danger" onclick={() => hardDelete(p)}>Löschen</button>
            <button class="btn ghost" onclick={() => resend(p)}>Link</button>
          </div>
        </div>
      </div>
    {/each}
  </div>
{/if}

{#if lightbox}
  <div class="lb" onclick={() => (lightbox = null)} role="presentation">
    <img src={lightbox.url} alt="Foto" />
  </div>
{/if}

<style>
  :global(:root) { color-scheme: dark; }
  :global(html, body) {
    margin: 0;
    background: #14110f;
    color: #efe9e5;
    font-family: system-ui, -apple-system, sans-serif;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.75rem 1rem;
    border-bottom: 1px solid #2a2220;
  }
  .logo { font-weight: 800; letter-spacing: -0.02em; }
  .tabs { display: flex; gap: 0.5rem; padding: 0.75rem 1rem; }
  .tabs button {
    background: #221b19;
    color: #cbbfb9;
    border: 1px solid #2f2522;
    border-radius: 999px;
    padding: 0.4rem 0.9rem;
    font-weight: 600;
    cursor: pointer;
  }
  .tabs button.active { background: #3a2a26; color: #fff; }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
    gap: 1rem;
    padding: 0 1rem 2rem;
  }
  .card { background: #1d1714; border: 1px solid #2a2220; border-radius: 10px; overflow: hidden; }
  .thumb {
    width: 100%;
    height: 180px;
    border: none;
    cursor: pointer;
    background-color: #221b19;
    background-size: cover;
    background-position: center;
  }
  .meta { padding: 0.6rem 0.75rem; display: flex; flex-direction: column; gap: 0.35rem; }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; }
  .who { font-weight: 600; }
  .small { font-size: 0.78rem; }
  .muted { color: #978a83; }
  .status { font-size: 0.7rem; padding: 1px 8px; border-radius: 999px; text-transform: uppercase; }
  .status-visible { background: #1f3a24; color: #8be0a0; }
  .status-hidden { background: #3a1f1f; color: #e09b8b; }
  .actions { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-top: 0.25rem; }
  .btn {
    border: none;
    border-radius: 8px;
    padding: 0.4rem 0.7rem;
    font-weight: 600;
    font-size: 0.85rem;
    cursor: pointer;
    color: #fff;
    text-decoration: none;
    display: inline-block;
  }
  .btn.ok { background: #2e7d46; }
  .btn.danger { background: #b23b30; }
  .btn.ghost { background: #2c2421; color: #e7ddd8; }
  .center { text-align: center; margin-top: 3rem; }
  .lb {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.92);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 20;
  }
  .lb img { max-width: 95vw; max-height: 92vh; object-fit: contain; }
</style>
