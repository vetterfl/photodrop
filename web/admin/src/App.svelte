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

  type Stats = {
    photos: { visible: number; hidden: number; deleted: number; active: number };
    guests: { total: number; signal: number; web: number };
    reports: number;
    lastHour: number;
  };
  type Guest = {
    token: string;
    name: string | null;
    source: 'signal' | 'web';
    photoCount: number;
    linkSent: boolean;
    createdAt: string;
  };
  type Settings = {
    projectName: string;
    projectMotto: string;
    slideshowMinMs: number;
    slideshowMaxMs: number;
    slideshowReportThreshold: number;
    galleryReportThreshold: number;
  };

  type Tab = 'queue' | 'all' | 'guests' | 'settings';

  let tab = $state<Tab>('queue');
  let items = $state<Item[]>([]);
  let guests = $state<Guest[]>([]);
  let stats = $state<Stats | null>(null);
  let settings = $state<Settings | null>(null);
  let savedFlash = $state(false);
  let loading = $state(false);
  let lightbox = $state<Item | null>(null);

  async function loadStats() {
    stats = await (await fetch('/api/admin/stats')).json();
  }

  async function loadPhotos() {
    const path = tab === 'queue' ? '/api/admin/queue' : '/api/admin/photos';
    items = (await (await fetch(path)).json()).photos;
  }

  async function loadGuests() {
    guests = (await (await fetch('/api/admin/guests')).json()).guests;
  }

  async function loadSettings() {
    settings = await (await fetch('/api/admin/settings')).json();
  }

  async function reload() {
    loading = true;
    await loadStats();
    if (tab === 'queue' || tab === 'all') await loadPhotos();
    else if (tab === 'guests') await loadGuests();
    else if (tab === 'settings') await loadSettings();
    loading = false;
  }

  async function saveSettings() {
    if (!settings) return;
    const res = await fetch('/api/admin/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    });
    settings = await res.json();
    savedFlash = true;
    setTimeout(() => (savedFlash = false), 1500);
  }

  async function restore(item: Item) {
    await fetch(`/api/admin/photos/${item.id}/restore`, { method: 'POST' });
    await reload();
  }

  async function hardDelete(item: Item) {
    if (!confirm('Endgültig löschen? Datei wird vom Server entfernt.')) return;
    await fetch(`/api/admin/photos/${item.id}`, { method: 'DELETE' });
    if (lightbox?.id === item.id) lightbox = null;
    await reload();
  }

  async function resend(token: string, name: string | null) {
    const res = await fetch(`/api/admin/guests/${token}/resend`, { method: 'POST' });
    const data = await res.json();
    await navigator.clipboard?.writeText(data.link).catch(() => {});
    alert(`Link für ${name ?? 'Gast'} (kopiert):\n\n${data.link}`);
  }

  async function deleteGuest(g: Guest) {
    const label = g.name ?? 'diesen Gast';
    if (!confirm(`${label} und alle ${g.photoCount} Foto(s) endgültig entfernen?`)) return;
    await fetch(`/api/admin/guests/${g.token}`, { method: 'DELETE' });
    await reload();
  }

  $effect(() => {
    tab; // re-run on tab change
    reload();
  });
</script>

<header>
  <span class="logo">photodrop · admin</span>
  <a class="btn ghost" href="/api/admin/export">⬇ Export (ZIP)</a>
</header>

{#if stats}
  <section class="stats">
    <div class="stat"><b>{stats.photos.active}</b><span>Fotos sichtbar/aktiv</span></div>
    <div class="stat"><b>{stats.photos.hidden}</b><span>versteckt (2+ Meldungen)</span></div>
    <div class="stat"><b>{stats.guests.total}</b><span>Gäste ({stats.guests.signal}× Signal · {stats.guests.web}× Web)</span></div>
    <div class="stat"><b>{stats.reports}</b><span>Meldungen</span></div>
    <div class="stat"><b>{stats.lastHour}</b><span>Fotos letzte Stunde</span></div>
    <div class="stat"><b>{stats.photos.deleted}</b><span>gelöscht</span></div>
  </section>
{/if}

<nav class="tabs">
  <button class:active={tab === 'queue'} onclick={() => (tab = 'queue')}>Review-Queue</button>
  <button class:active={tab === 'all'} onclick={() => (tab = 'all')}>Alle Fotos</button>
  <button class:active={tab === 'guests'} onclick={() => (tab = 'guests')}>Gäste</button>
  <button class:active={tab === 'settings'} onclick={() => (tab = 'settings')}>Einstellungen</button>
</nav>

{#if loading}
  <p class="muted center">lädt…</p>
{:else if tab === 'guests'}
  {#if guests.length === 0}
    <p class="muted center">Noch keine Gäste registriert.</p>
  {:else}
    <table class="guests">
      <thead>
        <tr><th>Name</th><th>Quelle</th><th>Fotos</th><th>Link</th><th>Registriert</th><th></th></tr>
      </thead>
      <tbody>
        {#each guests as g (g.token)}
          <tr>
            <td>{g.name ?? '—'}</td>
            <td><span class="src src-{g.source}">{g.source}</span></td>
            <td>{g.photoCount}</td>
            <td>{g.linkSent ? '✓' : '—'}</td>
            <td class="muted small">{new Date(g.createdAt + 'Z').toLocaleString('de-DE')}</td>
            <td class="actions">
              <button class="btn ghost" onclick={() => resend(g.token, g.name)}>Link</button>
              <button class="btn danger" onclick={() => deleteGuest(g)}>Löschen</button>
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
{:else if tab === 'settings'}
  {#if settings}
    <form class="settings" onsubmit={(e) => { e.preventDefault(); saveSettings(); }}>
      <label>
        Projektname
        <input type="text" bind:value={settings.projectName} maxlength="60" />
      </label>
      <label>
        Motto / Slogan
        <input type="text" bind:value={settings.projectMotto} maxlength="120" placeholder="z. B. Bines Gartenparty 2026" />
      </label>
      <div class="dur">
        <label>
          Slideshow min (Sek.)
          <input type="number" min="1" max="120" value={Math.round(settings.slideshowMinMs / 1000)}
            oninput={(e) => settings && (settings.slideshowMinMs = Number((e.target as HTMLInputElement).value) * 1000)} />
        </label>
        <label>
          Slideshow max (Sek.)
          <input type="number" min="1" max="120" value={Math.round(settings.slideshowMaxMs / 1000)}
            oninput={(e) => settings && (settings.slideshowMaxMs = Number((e.target as HTMLInputElement).value) * 1000)} />
        </label>
      </div>
      <div class="dur">
        <label>
          Meldungen → aus Slideshow
          <input type="number" min="1" max="50" bind:value={settings.slideshowReportThreshold} />
        </label>
        <label>
          Meldungen → aus Galerie
          <input type="number" min="1" max="50" bind:value={settings.galleryReportThreshold} />
        </label>
      </div>
      <p class="muted small hint">Ab so vielen Meldungen verschwindet ein Foto. Galerie-Schwelle wird automatisch ≥ Slideshow-Schwelle gesetzt.</p>
      <button class="btn ok" type="submit">Speichern</button>
      {#if savedFlash}<span class="saved">✓ gespeichert (Slideshow aktualisiert sich live)</span>{/if}
    </form>
  {/if}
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
            {#if p.status === 'hidden' || p.reportCount > 0}
              <button class="btn ok" onclick={() => restore(p)}>
                {p.status === 'hidden' ? 'Wiederherstellen' : 'Meldung verwerfen'}
              </button>
            {/if}
            <button class="btn danger" onclick={() => hardDelete(p)}>Löschen</button>
            <button class="btn ghost" onclick={() => resend(p.guestToken, p.guestName)}>Link</button>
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
  .stats {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    padding: 0.75rem 1rem 0;
  }
  .stat {
    flex: 1 1 130px;
    background: #1d1714;
    border: 1px solid #2a2220;
    border-radius: 10px;
    padding: 0.6rem 0.8rem;
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
  }
  .stat b { font-size: 1.5rem; line-height: 1; }
  .stat span { font-size: 0.72rem; color: #978a83; }
  .tabs { display: flex; flex-wrap: wrap; gap: 0.5rem; padding: 0.75rem 1rem; }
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
  .guests {
    width: calc(100% - 2rem);
    margin: 0 1rem;
    border-collapse: collapse;
    font-size: 0.9rem;
  }
  .guests th, .guests td {
    text-align: left;
    padding: 0.5rem 0.6rem;
    border-bottom: 1px solid #251e1b;
  }
  .guests th { color: #978a83; font-weight: 600; font-size: 0.78rem; }
  .src { font-size: 0.7rem; padding: 1px 8px; border-radius: 999px; text-transform: uppercase; }
  .src-signal { background: #16314a; color: #8ec6e0; }
  .src-web { background: #2f2a16; color: #d9cf8b; }
  .settings {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    max-width: 460px;
    padding: 0.5rem 1rem 2rem;
  }
  .settings label { display: flex; flex-direction: column; gap: 0.3rem; font-size: 0.85rem; color: #cbbfb9; }
  .settings input {
    background: #1d1714;
    border: 1px solid #34281f;
    border-radius: 8px;
    padding: 0.55rem 0.7rem;
    color: #efe9e5;
    font-size: 1rem;
  }
  .dur { display: flex; gap: 1rem; }
  .dur label { flex: 1; }
  .saved { color: #8be0a0; font-size: 0.85rem; align-self: center; }
  .hint { margin: -0.4rem 0 0; line-height: 1.4; }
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
