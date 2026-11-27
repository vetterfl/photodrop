# Slideshow: Wie die Reihenfolge entsteht

Beschreibt das aktuelle Verhalten. Die Stellschrauben liegen im Admin unter
**Einstellungen**: *Slideshow-Reihenfolge* (Zufall oder sortiert), *Bevorzugung
neuer Fotos* (Recency-Bias, nur bei Zufall) und *Neue Fotos sofort zeigen*.

Die Reihenfolge wird komplett **im Browser der Slideshow** berechnet
(`web/slideshow/src/App.svelte`). Der Server liefert nur, welche Fotos überhaupt
dabei sind, und meldet Änderungen live per WebSocket.

## 1. Welche Fotos im Pool sind

Der Server (`getSlideshowPool()` in `src/server/repo.ts`) liefert beim Laden alle
Fotos mit:

- `status = 'visible'` (nicht versteckt, nicht gelöscht) **und**
- `report_count` < Slideshow-Meldeschwelle (Admin → Einstellungen, Standard 1).

Sortiert nach `created_at` aufsteigend, also **Upload-Zeitpunkt** (nicht das
EXIF-Aufnahmedatum). Der Browser hält diese Liste als `pool`, älteste zuerst,
neueste zuletzt.

Live-Änderungen über `/ws/slideshow`:

| Ereignis | Nachricht | Wirkung im Pool |
|---|---|---|
| Neues Foto (Signal oder Web) | `new-photo` | wird **hinten** angehängt (= neuestes) |
| Gast löscht eigenes Foto | `removed-photo` | fliegt raus |
| Meldeschwelle Slideshow erreicht | `removed-photo` | fliegt raus |
| Admin löscht Foto / Gast | `removed-photo` | fliegt raus |
| Admin stellt Foto wieder her | `new-photo` | wird **hinten** angehängt (siehe Eigenheiten) |
| Neue Party (Reset) | `reset` | Pool komplett leer |

Bias, Anzeigedauer und „Neue Fotos sofort zeigen“ werden live übernommen.
Ändert der Admin die Meldeschwellen, wird der Pool **nicht** live neu berechnet.
Das wirkt erst beim nächsten Neuladen der Slideshow.

## 2. Wann gewechselt wird

Nach jedem Foto wird ein Timer gestellt, dessen Dauer **gleichverteilt zufällig**
zwischen *Slideshow min* und *Slideshow max* liegt (Standard 5–8 s, im Mittel 6,5 s).
Neue Werte aus dem Admin gelten ab dem nächsten Wechsel.

Ausnahmen, bei denen sofort gewechselt wird:

- **Erstes Foto:** Beim Laden wird sofort ein Foto gewählt (gewichtet, siehe
  unten). Ist gerade nichts zu sehen (leerer Pool), wird ein neu ankommendes
  Foto sofort gezeigt.
- **Aktuelles Foto entfernt:** Wird das gerade gezeigte Foto gelöscht oder
  gemeldet, kommt sofort das nächste.

## 3. Neue Fotos sofort zeigen (Option, Standard an)

Ist die Option an, landet jedes per WebSocket ankommende Foto in einer
Warteschlange (FIFO). Beim nächsten Wechsel wird zuerst die Warteschlange
abgearbeitet, erst danach wird wieder gelost. Ein neues Foto erscheint also
spätestens nach *Slideshow max* Sekunden und bekommt die normale Anzeigedauer.
Lädt ein Gast fünf Fotos auf einmal hoch, kommen die fünf nacheinander.

Ist die Option aus, landen neue Fotos nur im Pool und haben über den
Recency-Bias die höchste Chance, aber keine Garantie.

## 4. Welches Foto als nächstes kommt

Ist die Warteschlange leer, entscheidet die eingestellte Reihenfolge.

### Sortiert: neueste zuerst

Die Show beginnt beim neuesten Foto und geht dann Foto für Foto zum ältesten.
Danach fängt sie wieder beim dann neuesten an. Ein Zeiger merkt sich das zuletzt
gezeigte Foto der Reihe.

- Fotos, die während eines Durchlaufs neu dazukommen, sind beim nächsten
  Durchlauf vorn. Mit „Neue Fotos sofort zeigen“ kommen sie zusätzlich sofort
  einmal dazwischen, ohne den Durchlauf zu verschieben.
- Wird das Foto am Zeiger entfernt, geht es beim nächstälteren weiter.
- Beim Umschalten auf „sortiert“ beginnt der Durchlauf beim neuesten Foto.

### Zufall (neuere bevorzugt)

`pickRandom()` zieht gewichtet zufällig:

1. **Kandidaten** = alle Pool-Fotos außer den **3 zuletzt gezeigten**. Bei 3 oder
   weniger Fotos im Pool wird nur das zuletzt gezeigte ausgeschlossen. Ist nur
   ein Foto im Pool, wird es wiederholt. Bei genau 4 Fotos bleibt so immer nur ein
   Kandidat, die Show läuft dann praktisch reihum.
2. **Gewicht** pro Kandidat nach Rang *k* ab dem neuesten (*k* = 0 für das neueste):

   ```
   Gewicht = Bias ^ k        (Admin-Einstellung, Standard 0,94, Bereich 0,5–1)
   ```

   Bei 0,94 hat jedes ältere Foto also 94 % des Gewichts des nächstneueren.
   Bei 1 sind alle gleich (reiner Zufall).
3. Zufallszahl über die Summe der Gewichte ziehen, das getroffene Foto zeigen.

Darüber hinaus gibt es kein Gedächtnis über bereits gezeigte Fotos und keinen
Seed. Mehrere Displays zeigen deshalb
unabhängige Abfolgen.

### Was der Bias in Zahlen heißt

Faustregeln: Das neueste Foto kommt mit etwa **(1 − Bias)** pro Wechsel dran,
und die Show dreht sich im Wesentlichen um die letzten **1 / (1 − Bias)** Fotos.
Ab etwa 0,9 spielt zusätzlich die Poolgröße mit.

Pool von 100 Fotos, 6,5 s mittlere Anzeigedauer:

| Bias | Neuestes pro Wechsel | Anteil Top 10 | Ø Wartezeit für Foto mit 20 neueren | Ø Wartezeit für Foto mit 50 neueren |
|---|---|---|---|---|
| 0,5 | 50 % | ~100 % | Monate | nie |
| 0,78 (alter fester Wert) | 22 % | 92 % | ~70 min | praktisch nie |
| 0,9 | 10 % | 65 % | ~9 min | ~3,5 h |
| **0,94** (Standard) | 6 % | 46 % | ~6 min | ~40 min |
| 0,95 | 5 % | 40 % | ~6 min | ~28 min |
| 0,99 | 1,6 % | 15 % | ~8 min | ~11 min |
| 1,0 | 1 % | 10 % | ~11 min | ~11 min |

Der Rang eines Fotos ist die Zahl der neueren Fotos. Es rutscht also mit jedem
neuen Upload eine Stelle nach hinten, egal wie viel Zeit vergangen ist.

**Abwägung:** Ein kleiner Bias zeigt fast nur Neues, ältere Fotos verschwinden
faktisch. Ein großer Bias ist fair zu allen, neue Fotos gehen ohne
„Neue Fotos sofort zeigen“ aber im Pool unter. Mit der Option an darf der Bias
deshalb eher hoch sein. Das Admin-UI zeigt beim Schieben live, welchen Anteil
das neueste Foto und die 10 neuesten bei 100 Fotos bekommen.

## 5. Darstellung (Stapel)

Rein optisch, ohne Einfluss auf die Auswahl: Jedes gewählte Foto „fliegt“ als
Polaroid mit zufälliger Drehung (±6,5°) und Versatz auf einen Stapel. Maximal
6 Polaroids liegen übereinander, das älteste rutscht dann hinten weg. Wird ein
Foto aus dem Pool entfernt, verschwindet es auch vom Stapel.

## 6. Eigenheiten

- **Wiederhergestellte Fotos gelten als neu.** Der Admin-Restore schickt
  `new-photo`. Das Foto wird hinten angehängt und bekommt das höchste Gewicht,
  obwohl es alt ist. Mit „Neue Fotos sofort zeigen“ kommt es außerdem beim
  nächsten Wechsel dran. Nach einem Neuladen der Slideshow sitzt es wieder an seinem
  ursprünglichen Platz.
- **Uploads in derselben Sekunde:** `created_at` hat Sekundenauflösung. Die
  Reihenfolge gleichzeitiger Uploads ist beim Laden nicht festgelegt.
- **Neuladen ändert die Reihenfolge:** Nach einem Reload gilt die Reihenfolge
  aus der Datenbank. Bis dahin gilt die Reihenfolge, in der die Fotos per
  WebSocket ankamen (praktisch dieselbe, bis auf Restores).
- **Uploads, während die Verbindung weg ist:** Bricht der WebSocket ab, wird nur
  neu verbunden, aber der Pool nicht neu geladen. Fotos, die in der Lücke
  hochgeladen wurden, fehlen bis zum nächsten Neuladen der Seite.
