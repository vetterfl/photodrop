# Rate-Limit: Fotos pro Gast und Stunde

Das Rate-Limit begrenzt, wie viele Fotos **ein Gast** in **60 Minuten** hochladen
kann. Es schützt Slideshow und Speicher vor Massen-Uploads, zum Beispiel wenn
jemand die halbe Kamerarolle auf einmal schickt. Es gilt für **Signal und
Web-Upload** gleichermaßen.

## Einstellen

**Admin → Einstellungen → Rate-Limit (Fotos pro Gast und Stunde)**

- Standard: **10**. Erlaubt sind 0 bis 10 000.
- **0 = kein Limit.**
- Änderungen gelten sofort für den nächsten Upload, ohne Neustart.

`RATE_LIMIT_PER_HOUR` in der `.env` ist nur der **Startwert**. Er wird beim
ersten Start in die Datenbank übernommen (Tabelle `settings`, Schlüssel
`rate_limit_per_hour`). Danach zählt nur noch der Wert aus dem Admin. Eine
spätere Änderung der `.env` hat keine Wirkung mehr.

Ausnahme: **Neue Party** mit „Auch Einstellungen & Design zurücksetzen“ setzt
alle Einstellungen zurück und übernimmt den Startwert wieder aus der `.env`.

## Wie gezählt wird

Code: `src/server/ratelimit.ts` und `countRecentPhotos()` in `src/server/repo.ts`.

- **Gleitendes Fenster:** Gezählt werden die Fotos des Gastes, deren
  Upload-Zeitpunkt (`created_at`) in den **letzten 60 Minuten** liegt. Es gibt
  kein festes Stunden-Raster. Sobald das älteste Foto im Fenster älter als
  60 Minuten ist, wird wieder ein Platz frei.
- **Pro Gast:** Bei Signal ist das die Absender-Identität (gehashte Nummer bzw.
  Signal-ID), beim Web-Upload das Gäste-Token aus dem Galerie-Link.
- **Was zählt:**

  | Foto | zählt mit? |
  |---|---|
  | angenommen und sichtbar | ja |
  | gemeldet / versteckt | ja |
  | **vom Gast selbst gelöscht** | **ja**, die Zeile bleibt mit Status `deleted` |
  | vom Admin gelöscht | nein, die Zeile wird entfernt |
  | abgelehnt (Video, GIF, kein Bild) | nein, wird nie gespeichert |
  | wegen Limit abgelehnt | nein |

  Dass selbst gelöschte Fotos mitzählen, ist Absicht: Sonst ließe sich das Limit
  durch Hochladen und gleich wieder Löschen umgehen.

- **Wann geprüft wird:** vor der Bildverarbeitung, für jedes Foto einzeln
  (`ingestPhoto()` in `src/server/ingest/types.ts`). Ist der Gast am Limit, wird
  das Foto verworfen, bevor es verarbeitet oder gespeichert wird.

## Was der Gast merkt

**Web-Upload:** Die Galerie lädt mehrere ausgewählte Fotos nacheinander hoch. Ab
dem ersten abgelehnten Foto bricht sie ab und zeigt denselben Wortlaut wie der
Signal-Bot, nur ohne Link, zum Beispiel „Du hast das Limit von 10 Fotos pro
Stunde erreicht, 3 Foto(s) wurden nicht übernommen. Versuch es in ca. 12 Min.
nochmal.“ Die Fotos davor sind angenommen. Technisch antwortet der Server mit
HTTP `429` und `{"error":"rate_limit","limit":10,"minutes":12}`. Der Text ist im
Galerie-Code fest hinterlegt, `BOT_RATE_LIMIT_TEMPLATE` gilt nur für Signal.

**Signal:** Fotos über dem Limit werden verworfen, und der Bot antwortet mit
einer Nachricht, zum Beispiel:

> Du hast das Limit von 10 Fotos pro Stunde erreicht, 3 Foto(s) wurden nicht
> übernommen. Versuch es in ca. 12 Min. nochmal. Deine Galerie: …

- Text aus `BOT_RATE_LIMIT_TEMPLATE` in der `.env`. Fehlt der Eintrag, gilt der
  Text oben. Platzhalter: `{limit}`, `{count}` (nicht übernommene Fotos dieser
  Nachricht), `{minutes}` (bis der nächste Platz frei wird, mindestens 1) und
  `{link}`.
- **Höchstens eine Limit-Nachricht pro Gast und Minute**, damit jemand, der
  weiter Fotos schickt, nicht mit Antworten geflutet wird. Die Sperre liegt im
  Speicher und ist nach einem Neustart des Servers weg.
- Sind in derselben Nachricht auch Fotos angenommen worden und ist der Gast neu,
  kommt zuerst wie gewohnt der Galerie-Link, danach die Limit-Nachricht.

## Admin-Ansicht

**Admin → Gäste**, Spalte **Fotos/h**:

- zeigt die Uploads der letzten 60 Minuten, gezählt genau wie beim Limit, zum
  Beispiel `7 / 10`;
- ein rotes **LIMIT**-Abzeichen, wenn der Gast am Limit ist;
- bei Limit 0 nur die Zahl.

Weil selbst gelöschte Fotos mitzählen, kann „Fotos/h“ größer sein als „Fotos“.
Der Wert wird beim Öffnen bzw. Neuladen des Tabs berechnet, nicht live.

**Einem Gast vorzeitig Luft verschaffen:** Das Limit kurz hochsetzen (oder auf 0)
und später wieder zurück. Fotos des Gastes als Admin zu löschen gibt ebenfalls
Plätze frei.

## Eigenheiten

- **Gleichzeitige Uploads:** Die Prüfung erfolgt vor der Bildverarbeitung, das
  Speichern danach. Laufen mehrere Uploads desselben Gastes wirklich parallel
  (zum Beispiel zwei Browser-Tabs), kann das Limit knapp überschritten werden.
  Die Galerie selbst lädt nacheinander hoch, eine Signal-Nachricht mit mehreren
  Fotos wird ebenfalls nacheinander verarbeitet.
- **Neues Token = neues Kontingent:** Wer im Web ohne gespeicherten Link (anderer
  Browser, privater Tab) neu startet, ist ein neuer Gast mit eigenem Limit. Bei
  Signal geht das nicht, die Identität hängt an der Nummer bzw. Signal-ID.
- **Zeitzone:** `created_at` und die Prüfung nutzen beide die UTC-Zeit von
  SQLite. Sommer-/Winterzeit spielt keine Rolle.
