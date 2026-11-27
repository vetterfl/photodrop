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
    lastHour: number;
    linkSent: boolean;
    createdAt: string;
  };
  type Settings = {
    projectMotto: string;
    slideshowMinMs: number;
    slideshowMaxMs: number;
    slideshowOrder: 'random' | 'newest';
    slideshowRecencyBias: number;
    slideshowNewFirst: boolean;
    allowAnonymous: boolean;
    slideshowReportThreshold: number;
    galleryReportThreshold: number;
    rateLimitPerHour: number;
  };

  type ThemeColors = Record<string, string>;
  type Theme = { colors: ThemeColors; customCss: string; defaults: ThemeColors };

  type Tab = 'queue' | 'all' | 'guests' | 'settings' | 'design';

  // Theme color pickers, grouped by the view they style.
  const COLOR_GROUPS: Array<{ title: string; fields: Array<[string, string]> }> = [
    {
      title: 'Slideshow & Poster',
      fields: [
        ['slideBg', 'Hintergrund'],
        ['slideText', 'Schrift'],
        ['slideAccent', 'Akzent (Motto)'],
        ['slideFrame', 'Polaroid-Rahmen'],
      ],
    },
    {
      title: 'Gäste-Galerie',
      fields: [
        ['galleryBg', 'Hintergrund'],
        ['gallerySurface', 'Flächen (Kacheln, Felder)'],
        ['galleryText', 'Schrift'],
        ['galleryAccent', 'Akzent – Verlauf Start'],
        ['galleryAccent2', 'Akzent – Verlauf Ende'],
      ],
    },
  ];

  // Unambiguous characters for the reset confirmation code (no 0/O, 1/I/L).
  const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

  let tab = $state<Tab>('queue');
  let items = $state<Item[]>([]);
  let guests = $state<Guest[]>([]);
  let rateLimit = $state(0);
  let stats = $state<Stats | null>(null);
  let settings = $state<Settings | null>(null);
  let savedFlash = $state(false);
  let loading = $state(false);
  let lightbox = $state<Item | null>(null);
  let theme = $state<Theme | null>(null);
  let guestLink = $state<{ name: string | null; link: string; qrSvg: string } | null>(null);
  let copied = $state(false);

  // "Neue Party" dialog: the admin must type a random code to enable the button.
  let resetOpen = $state(false);
  let resetCode = $state('');
  let resetInput = $state('');
  let resetSettingsToo = $state(false);
  let resetting = $state(false);
  const resetArmed = $derived(resetInput.trim().toUpperCase() === resetCode);

  /** Share of changes for the newest photo / the 10 newest, in a pool of 100. */
  function biasPreview(b: number) {
    const pool = 100;
    const total = b >= 1 ? pool : (1 - b ** pool) / (1 - b);
    const top10 = b >= 1 ? 10 : (1 - b ** 10) / (1 - b);
    const pct = (x: number) => `${Math.round((x / total) * 100)} %`;
    return { newest: pct(1), top10: pct(top10) };
  }
  const preview = $derived(settings ? biasPreview(settings.slideshowRecencyBias) : null);

  async function loadStats() {
    stats = await (await fetch('/api/admin/stats')).json();
  }

  async function loadPhotos() {
    const path = tab === 'queue' ? '/api/admin/queue' : '/api/admin/photos';
    items = (await (await fetch(path)).json()).photos;
  }

  async function loadGuests() {
    const data = await (await fetch('/api/admin/guests')).json();
    guests = data.guests;
    rateLimit = data.rateLimitPerHour;
  }

  async function loadSettings() {
    settings = await (await fetch('/api/admin/settings')).json();
  }

  async function loadTheme() {
    theme = await (await fetch('/api/admin/theme')).json();
  }

  async function saveTheme() {
    if (!theme) return;
    const res = await fetch('/api/admin/theme', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ colors: theme.colors, customCss: theme.customCss }),
    });
    theme = await res.json();
    savedFlash = true;
    setTimeout(() => (savedFlash = false), 1500);
  }

  function defaultColors() {
    if (theme) theme.colors = { ...theme.defaults };
  }

  function openReset() {
    resetCode = Array.from({ length: 5 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
    resetInput = '';
    resetSettingsToo = false;
    resetOpen = true;
  }

  async function doReset() {
    if (!resetArmed || resetting) return;
    resetting = true;
    const res = await fetch('/api/admin/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: 'NEUE PARTY', resetSettings: resetSettingsToo }),
    });
    resetting = false;
    if (!res.ok) {
      alert('Zurücksetzen fehlgeschlagen.');
      return;
    }
    const data = await res.json();
    resetOpen = false;
    alert(`Neue Party gestartet. ${data.photos} Foto(s) und ${data.guests} Gäste entfernt.`);
    await reload();
  }

  async function reload() {
    loading = true;
    await loadStats();
    if (tab === 'queue' || tab === 'all') await loadPhotos();
    else if (tab === 'guests') await loadGuests();
    else if (tab === 'settings') await loadSettings();
    else if (tab === 'design') await loadTheme();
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
    guestLink = { name, link: data.link, qrSvg: data.qrSvg };
    copied = false;
    if (tab === 'guests') await loadGuests(); // refresh the ✓ in the Link column
  }

  async function copyLink() {
    if (!guestLink) return;
    await navigator.clipboard?.writeText(guestLink.link).catch(() => {});
    copied = true;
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
  <button class:active={tab === 'design'} onclick={() => (tab = 'design')}>Design</button>
</nav>

{#if loading}
  <p class="muted center">lädt…</p>
{:else if tab === 'guests'}
  {#if guests.length === 0}
    <p class="muted center">Noch keine Gäste registriert.</p>
  {:else}
    <table class="guests">
      <thead>
        <tr><th>Name</th><th>Quelle</th><th>Fotos</th><th title="Uploads in der letzten Stunde (zählt wie das Rate-Limit)">Fotos/h</th><th title="Link verschickt (Signal-Bot oder Admin)">Link</th><th>Registriert</th><th></th></tr>
      </thead>
      <tbody>
        {#each guests as g (g.token)}
          <tr>
            <td>{g.name ?? '—'}</td>
            <td><span class="src src-{g.source}">{g.source}</span></td>
            <td>{g.photoCount}</td>
            <td class="rate">
              {g.lastHour}{rateLimit > 0 ? ` / ${rateLimit}` : ''}
              {#if rateLimit > 0 && g.lastHour >= rateLimit}<span class="limited">Limit</span>{/if}
            </td>
            <td>{g.linkSent ? '✓' : '—'}</td>
            <td class="muted small">{new Date(g.createdAt + 'Z').toLocaleString('de-DE')}</td>
            <td class="actions">
              <button class="btn ghost" onclick={() => resend(g.token, g.name)}>Link / QR</button>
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
      <fieldset class="order">
        <legend>Slideshow-Reihenfolge</legend>
        <label class="check">
          <input type="radio" name="order" value="random" bind:group={settings.slideshowOrder} />
          Zufall (neuere bevorzugt)
        </label>
        <label class="check">
          <input type="radio" name="order" value="newest" bind:group={settings.slideshowOrder} />
          Sortiert: neueste zuerst, dann der Reihe nach bis zum ältesten
        </label>
      </fieldset>
      {#if settings.slideshowOrder === 'random'}
        <div class="field">
          <div class="label-row">
            <span>Bevorzugung neuer Fotos</span>
            <button type="button" class="info" popovertarget="bias-help" aria-label="Was macht dieser Wert?">?</button>
          </div>
          <div class="slider">
            <input type="range" min="0.5" max="1" step="0.01" bind:value={settings.slideshowRecencyBias} />
            <output>{settings.slideshowRecencyBias.toFixed(2)}</output>
          </div>
          {#if preview}
            <p class="muted small hint">
              Bei 100 Fotos: neuestes Foto {preview.newest} der Wechsel, die 10 neuesten zusammen {preview.top10}.
              Die letzten 3 gezeigten Fotos werden nicht wiederholt.
            </p>
          {/if}
        </div>
      {/if}
      <div id="bias-help" popover class="popover">
        <h4>Bevorzugung neuer Fotos</h4>
        <p>
          Die Slideshow wählt das nächste Foto per gewichtetem Zufall. Jedes Foto bekommt
          diesen Bruchteil des Gewichts des nächstneueren: Bei 0,94 hat das zweitneueste Foto
          94 % der Chance des neuesten, das drittneueste 94 % davon usw.
        </p>
        <ul>
          <li><b>kleiner (0,5–0,8):</b> fast nur die letzten Fotos, ältere verschwinden praktisch.</li>
          <li><b>mittel (0,9–0,95):</b> neue klar bevorzugt, ältere kommen noch regelmäßig (je älter, desto seltener).</li>
          <li><b>1,0:</b> reiner Zufall, alt und neu gleich oft.</li>
        </ul>
        <p>
          Mit „Neue Fotos sofort zeigen“ erscheint jedes neue Foto ohnehin beim nächsten Wechsel,
          deshalb darf der Wert eher hoch sein. Details: <code>docs/slideshow-reihenfolge.md</code>.
        </p>
        <button type="button" class="btn ghost" popovertarget="bias-help" popovertargetaction="hide">Schließen</button>
      </div>
      <label class="check">
        <input type="checkbox" bind:checked={settings.slideshowNewFirst} />
        Neue Fotos sofort zeigen
      </label>
      <p class="muted small hint">An: Jedes neu hochgeladene Foto kommt beim nächsten Wechsel dran (vor der Zufallsauswahl).</p>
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
      <label>
        Rate-Limit (Fotos pro Gast und Stunde)
        <input type="number" min="0" max="10000" bind:value={settings.rateLimitPerHour} />
      </label>
      <p class="muted small hint">0 = kein Limit. Gilt für Signal und Web, über die letzten 60 Minuten. Selbst gelöschte Fotos zählen mit.</p>
      <label class="check">
        <input type="checkbox" bind:checked={settings.allowAnonymous} />
        Anonyme Web-Uploads erlauben
      </label>
      <p class="muted small hint">Aus: Gäste müssen beim ersten Web-Upload ihren Namen angeben (keine „Anonym“-Option).</p>
      <button class="btn ok" type="submit">Speichern</button>
      {#if savedFlash}<span class="saved">✓ gespeichert (Slideshow aktualisiert sich live)</span>{/if}
    </form>

    <section class="danger-zone">
      <h3>Neue Party</h3>
      <p class="muted small">
        Löscht alle Fotos (inkl. Dateien), Gäste und Meldungen. Gäste-Links werden ungültig;
        Signal-Gäste bekommen beim nächsten Foto automatisch einen neuen Link.
      </p>
      <button class="btn danger" onclick={openReset}>Party zurücksetzen…</button>
    </section>
  {/if}
{:else if tab === 'design'}
  {#if theme}
    <form class="settings design" onsubmit={(e) => { e.preventDefault(); saveTheme(); }}>
      {#each COLOR_GROUPS as group (group.title)}
        <fieldset>
          <legend>{group.title}</legend>
          {#each group.fields as [key, label] (key)}
            <label class="color">
              <input type="color" bind:value={theme.colors[key]} />
              <span>{label}</span>
              <code class="muted small">{theme.colors[key]}</code>
            </label>
          {/each}
        </fieldset>
      {/each}
      <label>
        Custom CSS
        <textarea bind:value={theme.customCss} rows="10" spellcheck="false"
          placeholder={'[data-view="slideshow"] .brand-name { font-size: 4rem !important; }'}></textarea>
      </label>
      <p class="muted small hint">
        Gilt für Slideshow, Galerie und Poster. Pro Ansicht eingrenzen mit
        <code>[data-view="slideshow"]</code>, <code>[data-view="gallery"]</code> oder
        <code>[data-view="poster"]</code>. App-Styles haben höhere Spezifität – ggf. <code>!important</code>.
      </p>
      <div class="row-btns">
        <button class="btn ok" type="submit">Speichern</button>
        <button class="btn ghost" type="button" onclick={defaultColors}>Standardfarben</button>
        <a class="btn ghost" href="/slideshow/" target="_blank" rel="noopener">Slideshow ↗</a>
        <a class="btn ghost" href="/" target="_blank" rel="noopener">Galerie ↗</a>
        <a class="btn ghost" href="/poster" target="_blank" rel="noopener">Poster ↗</a>
      </div>
      {#if savedFlash}<span class="saved">✓ gespeichert (Slideshow aktualisiert sich live, Galerie beim Neuladen)</span>{/if}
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

{#if guestLink}
  <div class="modal-bg" role="presentation" onclick={() => (guestLink = null)}>
    <div class="modal qr-modal" role="dialog" aria-modal="true" aria-labelledby="qr-title"
      tabindex="-1" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.key === 'Escape' && (guestLink = null)}>
      <h3 id="qr-title">Galerie-Link für {guestLink.name ?? 'Gast'}</h3>
      <p class="muted small">Gast scannt den Code mit der Handykamera und landet in seiner Galerie.</p>
      <div class="qr">{@html guestLink.qrSvg}</div>
      <code class="link">{guestLink.link}</code>
      <div class="row-btns">
        <button class="btn ghost" onclick={copyLink}>{copied ? '✓ Kopiert' : 'Link kopieren'}</button>
        <button class="btn ok" onclick={() => (guestLink = null)}>Fertig</button>
      </div>
    </div>
  </div>
{/if}

{#if resetOpen}
  <div class="modal-bg" role="presentation" onclick={() => (resetOpen = false)}>
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="reset-title"
      tabindex="-1" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.key === 'Escape' && (resetOpen = false)}>
      <h3 id="reset-title">Party wirklich zurücksetzen?</h3>
      <p>
        Alle <b>{stats?.photos.active ?? '?'} Fotos</b>, <b>{stats?.guests.total ?? '?'} Gäste</b> und alle
        Meldungen werden <b>endgültig gelöscht</b>. Das lässt sich nicht rückgängig machen.
      </p>
      <p class="small"><a href="/api/admin/export">⬇ Vorher Export (ZIP) herunterladen</a></p>
      <label class="check">
        <input type="checkbox" bind:checked={resetSettingsToo} />
        Auch Einstellungen &amp; Design auf Standard zurücksetzen
      </label>
      <label>
        Zur Bestätigung diesen Code eintippen: <span class="code">{resetCode}</span>
        <!-- svelte-ignore a11y_autofocus -->
        <input type="text" bind:value={resetInput} autocomplete="off" autocapitalize="characters"
          spellcheck="false" autofocus onkeydown={(e) => e.key === 'Enter' && doReset()} />
      </label>
      <div class="row-btns">
        <button class="btn ghost" onclick={() => (resetOpen = false)}>Abbrechen</button>
        <button class="btn danger" disabled={!resetArmed || resetting} onclick={doReset}>
          {resetting ? 'Lösche…' : 'Endgültig zurücksetzen'}
        </button>
      </div>
    </div>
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
  .rate { white-space: nowrap; font-variant-numeric: tabular-nums; }
  .limited {
    margin-left: 0.4rem;
    font-size: 0.7rem;
    padding: 1px 8px;
    border-radius: 999px;
    background: #3a1f1f;
    color: #e09b8b;
    text-transform: uppercase;
  }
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
  .settings label.check { flex-direction: row; align-items: center; gap: 0.5rem; font-size: 0.9rem; }
  .dur { display: flex; gap: 1rem; }
  .order {
    border: 1px solid #2a2220;
    border-radius: 10px;
    padding: 0.5rem 0.9rem 0.7rem;
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }
  .order legend { color: #978a83; font-size: 0.8rem; font-weight: 600; padding: 0 0.3rem; }
  .field { display: flex; flex-direction: column; gap: 0.3rem; font-size: 0.85rem; color: #cbbfb9; }
  .label-row { display: flex; align-items: center; gap: 0.4rem; }
  .info {
    width: 1.3rem;
    height: 1.3rem;
    border-radius: 50%;
    border: 1px solid #4a3a34;
    background: #2c2421;
    color: #e7ddd8;
    font-weight: 700;
    font-size: 0.75rem;
    cursor: pointer;
    padding: 0;
  }
  .slider { display: flex; align-items: center; gap: 0.7rem; }
  .slider input { flex: 1; accent-color: #2e7d46; }
  .slider output { font: 600 0.95rem ui-monospace, Menlo, monospace; color: #efe9e5; min-width: 2.6rem; }
  .popover {
    max-width: min(420px, calc(100vw - 2rem));
    background: #1d1714;
    color: #e7ddd8;
    border: 1px solid #3a2e2a;
    border-radius: 12px;
    padding: 1rem 1.1rem;
    font-size: 0.88rem;
    line-height: 1.45;
  }
  .popover::backdrop { background: rgba(0, 0, 0, 0.5); }
  .popover h4 { margin: 0 0 0.5rem; }
  .popover p { margin: 0 0 0.6rem; }
  .popover ul { margin: 0 0 0.6rem; padding-left: 1.1rem; }
  .popover code { font-size: 0.8rem; }
  .dur label { flex: 1; }
  .saved { color: #8be0a0; font-size: 0.85rem; align-self: center; }
  .hint { margin: -0.4rem 0 0; line-height: 1.4; }
  .danger-zone {
    max-width: 460px;
    margin: 0 1rem 2rem;
    padding: 1rem;
    border: 1px solid #5a2620;
    border-radius: 10px;
    background: #1f1412;
  }
  .danger-zone h3 { margin: 0 0 0.3rem; color: #e09b8b; }
  .danger-zone p { margin: 0 0 0.8rem; line-height: 1.4; }
  .design { max-width: 560px; }
  .design fieldset {
    border: 1px solid #2a2220;
    border-radius: 10px;
    padding: 0.6rem 0.9rem 0.8rem;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .design legend { color: #978a83; font-size: 0.8rem; font-weight: 600; padding: 0 0.3rem; }
  .settings label.color { flex-direction: row; align-items: center; gap: 0.7rem; }
  .color span { flex: 1; }
  .settings input[type='color'] {
    width: 2.6rem;
    height: 2rem;
    padding: 2px;
    cursor: pointer;
  }
  .settings textarea {
    background: #1d1714;
    border: 1px solid #34281f;
    border-radius: 8px;
    padding: 0.6rem 0.7rem;
    color: #efe9e5;
    font: 0.85rem/1.45 ui-monospace, Menlo, monospace;
    resize: vertical;
  }
  .hint code, .color code { font-size: 0.78rem; }
  .row-btns { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
  .btn:disabled { opacity: 0.4; cursor: not-allowed; }
  .modal-bg {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.75);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 1rem;
    z-index: 30;
  }
  .modal {
    width: min(440px, 100%);
    background: #1d1714;
    border: 1px solid #5a2620;
    border-radius: 12px;
    padding: 1.1rem 1.2rem;
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
  }
  .modal h3 { margin: 0; color: #e09b8b; }
  .modal p { margin: 0; line-height: 1.45; }
  .modal a { color: #e7ddd8; }
  .modal label { display: flex; flex-direction: column; gap: 0.4rem; font-size: 0.88rem; color: #cbbfb9; }
  .modal label.check { flex-direction: row; align-items: center; gap: 0.5rem; }
  .modal input[type='text'] {
    background: #14110f;
    border: 1px solid #34281f;
    border-radius: 8px;
    padding: 0.55rem 0.7rem;
    color: #efe9e5;
    font: 600 1.1rem ui-monospace, Menlo, monospace;
    letter-spacing: 0.2em;
    text-transform: uppercase;
  }
  .code {
    font: 700 1.05rem ui-monospace, Menlo, monospace;
    letter-spacing: 0.2em;
    background: #2c2421;
    padding: 1px 8px;
    border-radius: 6px;
    color: #fff;
    user-select: none;
  }
  .modal .row-btns { justify-content: flex-end; }
  .qr-modal { align-items: center; text-align: center; }
  .qr-modal .row-btns { align-self: stretch; }
  .qr {
    width: min(300px, 70vw);
    aspect-ratio: 1;
    background: #fff;
    border-radius: 8px;
  }
  .qr :global(svg) { display: block; width: 100%; height: 100%; }
  .link { font-size: 0.78rem; word-break: break-all; color: #cbbfb9; }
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
