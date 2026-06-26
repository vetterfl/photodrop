# Tech Stack — Gartenparty Fotos

Bezug: [[Fotos]]

Verwandt: [[Tech Stack]] (Musik-Setup, evtl. gleicher Server-PC + Display)

Grobskizze für Foto-Sharing via Messenger + Slideshow + Self-Service-Gallery. Noch keine Implementierung — nur Architektur, Optionen, offene Fragen.

## Komponenten (logisch)

1. **Messaging Bridge** — empfängt Fotos via Signal/WhatsApp, übergibt Backend
2. **Backend** — speichert Fotos lokal, verwaltet Gast-Mapping, generiert Link-Tokens, liefert APIs
3. **Slideshow-View** — Fullscreen-Webview am Display, zyklische Anzeige aller Fotos
4. **Gallery-View (Gast)** — Smartphone-Browser, Gast sieht/löscht eigene Fotos
5. **Admin-UI** — Moderation, Reports, alle Fotos durchsuchen, harte Löschung
6. **Storage** — lokales Dateisystem + SQLite-Metadaten

## Architekturskizze

```
[Gast-Phone] ──Signal/WhatsApp──→ [Bridge (signal-cli / wa-web.js)]
                                          │
                                          ▼
                                  [Backend + SQLite]
                                  [Files: /photos/{guest}/{id}.jpg]
                                          │
                          ┌───────────────┼───────────────┐
                          ▼               ▼               ▼
              [Display: Slideshow]  [Gast-Gallery]   [Admin-UI]
                  (HDMI/Kiosk)      (WiFi-Browser)   (WiFi-Browser)
```

Server-PC: empfängt Messages, schreibt Files, serviert Web-Apps. Idealerweise derselbe wie Musik-Server.

## Optionen abgewogen

### Messaging-Plattform

| Option | Pro | Contra |
|--------|-----|--------|
| **WhatsApp via `whatsapp-web.js`** (unofficial) | Größte Verbreitung bei Gästen | **Account-Ban-Risiko**, brüchig bei WA-Updates, Session-QR nötig |
| **WhatsApp Business Cloud API** (Meta offiziell) | Stabil, supported | Verifizierte Business-Nummer + Meta-Approval, Setup-Aufwand, Kosten |
| **Signal via `signal-cli`** | Sauberer, datenschutzfreundlich, kostenlos | Weniger Gäste haben Signal → schlechtere Adoption |
| **Telegram Bot API** | Offiziell, gratis, simpel, robust | Noch weniger Gäste mit Telegram |
| **Nativer Upload (Web-Form + QR)** | Kein Messenger nötig, voll kontrolliert, kein API-Hack | Kein „send to number"-Flow wie gewünscht |

→ **Empfehlung: Signal + nativer Upload als Fallback.** Signal-Bridge für die Core-Idee, plus QR-Code-Upload für Gäste ohne Signal. WhatsApp-web zu fragil für eine einzige Nacht.

### Backend / Frontend / Host

→ siehe [[Tech Stack]]. Gleiche Stack-Empfehlungen: **Node.js + SvelteKit/Vanilla + SQLite**, gleicher Laptop als Host.

### Speicherort & Format

- **Originaldatei + Thumbnail** (z.B. 800px Long-Edge) für Slideshow + Gallery
- Ordnerstruktur: `/photos/{guest-token}/{photo-id}.{ext}`
- **EXIF strippen** (Privacy: GPS, Kameramodell)
- Max Upload-Size: ~20 MB pro Bild, Server-side Resize falls größer
- Videos/GIFs: V1 ablehnen oder durchwinken? → ablehnen (Slideshow-Komplexität)

### Gast-Identifikation

- **Phone-Number gehasht** (SHA-256 + Salt) → keine Klartext-Speicherung
- Mapping: `hash(phone) ↔ guest_token (UUID)`
- Link-URL enthält nur `guest_token`, nicht Phone
- Erstes Foto → Backend generiert Token → Bridge antwortet mit Link

### Moderation (Report-Flow)

- **A) Sofort verstecken bei erstem Report** → schützt schnell, aber False Positives möglich (Witz-Report)
- **B) Admin-Review nötig** → langsam, aber kontrolliert
- **C) Threshold: ab N Reports auto-hide, Admin reviewed danach**

→ **Empfehlung: C, N=1 für Slideshow, N=2 für Gallery.** Slideshow ist sichtbarer → schneller raus. Gallery weniger kritisch. Admin sieht alles in Review-Queue.

### Slideshow-Verhalten

- **Reihenfolge:** random gemixt vs. chronologisch (neueste zuerst) → vermutlich **„weighted random"**: neue Fotos bevorzugt, ältere bleiben im Pool
- **Auto-Update**: WebSocket pusht neues Foto → fade-in
- **Display-Time**: 5–8s pro Foto
- **Versteckte/gelöschte Fotos**: live aus Pool entfernt
- Coexistenz mit Musik-Display: split-screen? eigenes Display? Wechsel-Modus? → siehe offene Fragen

### Privacy & Lifecycle

- **Auto-Delete nach X Tagen** (z.B. 7 Tage nach Party) — nur Florian behält Export
	- Auto delete nicht notwendig, wird nach der feier abgeschaltet.
- **DSGVO-mäßig:** Gäste können selbst löschen, klare Info im ersten Bot-Reply
- **Backup während Party**: alle paar Minuten auf USB/zweite Disk syncen (Datenverlust = Stimmung im Eimer) - optional

## Workflow (End-to-End)

1. Server-PC startet: Backend, Bridge (Signal-Daemon mit Party-Nummer), Slideshow-Browser im Kiosk-Mode
2. QR-Code/Aushang zeigt: „Foto an Signal: +49…" + alternativ QR zu Upload-URL
3. Gast sendet erstes Foto an Party-Nummer
4. Bridge empfängt Foto + Phone-Nr → Backend
5. Backend: prüft Hash, legt Guest-Token an wenn neu, speichert Foto + Thumbnail, strippt EXIF
6. Bridge antwortet via Signal: „Hi! Dein Link: http://party.local/g/abc123 — dort kannst du deine Fotos sehen/löschen"
7. Foto erscheint in Slideshow + Gallery
8. Gast öffnet Link → Token-View → sieht eigene Fotos → Lösch-Button pro Foto
9. Jeder Gast kann Gesamt-Gallery sehen → „Melden"-Button pro fremdem Foto
10. Bei Report ≥ Threshold: Foto auto-hidden, in Admin-Review-Queue
11. Admin (Florian/Bine) reviewed: bestätigen (hard-delete) oder freischalten
12. Nach Party: Export aller Fotos für Florian, Auto-Delete-Timer startet

## Offene Fragen

- [ ] Welche Messaging-Plattform final? Signal allein, + Telegram, + WhatsApp-web (Risiko), oder doch nur nativer Web-Upload?
	- [ ] Signal und Web native upload
- [ ] Eigene Signal-Nummer / virtuelle Nummer besorgen oder Florians?
	- [ ] eigene nummer für diesen dienst
- [ ] Wie Slideshow + Musik-Display zusammenbringen? Eigenes Display, Split-Screen, abwechselnd?
	- [ ] erstmal eigenes display
- [ ] Phone-Nummern: hashen + speichern, oder nur in-memory während Session?
	- [ ] ja, speichern
- [ ] EXIF strippen — auch Datum/Zeit behalten oder alles weg?
	- [ ] datum und zeit behalten
- [ ] Videos & GIFs zulassen oder nur Standbilder?
	- [ ] gif und video zurückweisen
- [ ] Max Anzahl Fotos pro Gast / Rate-Limit?
	- [ ] einstellbares rate limit (10 pro stunde)
- [ ] Slideshow-Reihenfolge: weighted random / chronologisch / Admin-kuratiert?
	- [ ] weighted random.
- [ ] Report-Threshold: ab wann auto-hide? (1 für Slideshow, 2 für Gallery?)
	- [ ] ja
- [ ] Backup-Strategie während Party (USB-Sync? Cloud?)
	- [ ] optionales feature. vielleicht per script?
- [ ] Was bei verlorenem Link? Gast schickt nochmal Foto → gleicher Token oder neu?
	- [ ] token bleibt gekoppelt an die absender nummer. manuelle versendung eines neuen link per admin dashboard
- [ ] Sticker/Voice-Notes/Documents im Messenger ignorieren oder als Foto verarbeiten?
	- [ ] text, welcher gemeinsam mit dem bild versendet wird, bitte ins foto rendern. todo for V2
- [ ] Wer ist „Admin" — beide Phones, ein Master-PC, oder Hardcoded-Login?
	- [ ] hardcoded login, .env file
- [ ] DSGVO-Hinweis im ersten Bot-Reply formulieren
	- [ ] link template editierbar (config oder .env)

## Nächste Schritte (vor Implementierung)

1. Messaging-Entscheidung treffen (Signal vs. nativer Upload vs. Mix)
2. Signal-Test-Nummer beschaffen, `signal-cli` lokal aufsetzen, manuell ein Foto durchschicken
3. Display-Setup mit Musik-Slideshow abstimmen (ein Display für beides? zwei?)
4. Privacy-Konzept mit Bine durchgehen (Hashing, Auto-Delete, DSGVO-Hinweis)
5. Minimal-Scope V1 definieren (vermutlich: Signal-only, nur Fotos, kein Voting, Auto-Hide bei 1 Report)
