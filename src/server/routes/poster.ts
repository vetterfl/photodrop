import type { FastifyInstance } from 'fastify';
import QRCode from 'qrcode';
import { config } from '../config.js';
import { getPublicSettings } from '../settings.js';

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Printable guest poster at GET /poster: Signal number, the guest-page URL and
 * a matching QR code. The guest page is the site root (the gallery/upload SPA),
 * so the QR encodes config.publicBaseUrl. Print straight from the browser.
 */
export async function registerPoster(app: FastifyInstance): Promise<void> {
  app.get('/poster', async (_req, reply) => {
    const url = config.publicBaseUrl;
    const { projectName, projectMotto } = getPublicSettings();
    const signal = config.signalNumber.trim();

    // High EC so it still scans if the print smudges; no quiet-zone margin (the
    // CSS frame provides whitespace around it).
    const qrSvg = await QRCode.toString(url, {
      type: 'svg',
      errorCorrectionLevel: 'H',
      margin: 0,
    });

    reply.type('text/html').send(page({ projectName, projectMotto, signal, url, qrSvg }));
  });
}

function page(o: {
  projectName: string;
  projectMotto: string;
  signal: string;
  url: string;
  qrSvg: string;
}): string {
  const pretty = o.url.replace(/^https?:\/\//, '');
  const signalBlock = o.signal
    ? `<section class="way">
        <div class="num">1</div>
        <div class="body">
          <h2>Per Signal schicken</h2>
          <p>Schick deine Fotos einfach an diese Signal-Nummer:</p>
          <p class="signal">${esc(o.signal)}</p>
        </div>
      </section>`
    : '';
  const webNum = o.signal ? '2' : '1';

  return `<!doctype html>
<html lang="de" data-view="poster">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(o.projectName)} – Fotos teilen</title>
<style>
  :root {
    color-scheme: light;
    /* Slideshow palette from the admin theme (/theme.css, loaded below). */
    --bg: var(--pd-slide-bg, #1c261e);
    --text: var(--pd-slide-text, #f3ede0);
    --accent: var(--pd-slide-accent, #ecb64f);
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; }
  body {
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    color: #1a1f1a;
    background: #eef0ea;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .sheet {
    width: 190mm;
    min-height: 277mm;
    margin: 6mm auto;
    padding: 20mm 16mm;
    background: radial-gradient(
      120% 80% at 50% 12%,
      color-mix(in srgb, var(--bg), #fff 8%) 0%,
      var(--bg) 55%,
      color-mix(in srgb, var(--bg), #000 30%) 100%
    );
    color: var(--text);
    border-radius: 6mm;
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
  }
  .brand { font-size: 34pt; font-weight: 800; letter-spacing: -0.02em; margin: 0; }
  .motto { font-size: 15pt; color: var(--accent); margin: 2mm 0 0; }
  .lead { font-size: 14pt; color: color-mix(in srgb, var(--text) 85%, var(--bg)); margin: 6mm 0 10mm; max-width: 150mm; }
  .way {
    display: flex; gap: 6mm; align-items: flex-start;
    width: 100%; max-width: 150mm;
    text-align: left; margin: 0 0 8mm;
  }
  .num {
    flex: 0 0 auto; width: 11mm; height: 11mm; border-radius: 50%;
    background: var(--accent); color: var(--bg); font-weight: 800; font-size: 16pt;
    display: grid; place-items: center;
  }
  .body h2 { font-size: 18pt; margin: 1mm 0 2mm; }
  .body p { font-size: 13pt; margin: 0 0 2mm; color: color-mix(in srgb, var(--text) 92%, var(--bg)); }
  .signal { font-size: 22pt !important; font-weight: 800; color: var(--text) !important; letter-spacing: 0.01em; }
  .url { font-size: 17pt; font-weight: 700; color: var(--text); word-break: break-all; }
  .qr {
    background: #fff; padding: 6mm; border-radius: 4mm; margin: 3mm 0 0;
    width: 62mm; height: 62mm;
  }
  .qr svg { width: 100%; height: 100%; display: block; }
  .foot { margin-top: auto; padding-top: 8mm; font-size: 10.5pt; color: color-mix(in srgb, var(--text) 65%, var(--bg)); max-width: 150mm; }
  @media print {
    body { background: #fff; }
    .sheet { margin: 0; border-radius: 0; width: 210mm; min-height: 297mm; }
    @page { size: A4; margin: 0; }
  }
</style>
<link rel="stylesheet" href="/theme.css" />
</head>
<body>
  <div class="sheet">
    <h1 class="brand">${esc(o.projectName)}</h1>
    ${o.projectMotto ? `<p class="motto">${esc(o.projectMotto)}</p>` : ''}
    <p class="lead">Teile deine Fotos vom Abend – sie erscheinen auf der Leinwand und in deiner eigenen Galerie.</p>

    ${signalBlock}

    <section class="way">
      <div class="num">${webNum}</div>
      <div class="body">
        <h2>Oder im Browser hochladen</h2>
        <p>Scanne den QR-Code oder öffne:</p>
        <p class="url">${esc(pretty)}</p>
        <div class="qr">${o.qrSvg}</div>
      </div>
    </section>

    <p class="foot">Über deinen persönlichen Link kannst du eigene Fotos jederzeit ansehen und löschen (DSGVO). Keine Fotos an Dritte – alles bleibt auf dem Party-Server.</p>
  </div>
</body>
</html>`;
}
