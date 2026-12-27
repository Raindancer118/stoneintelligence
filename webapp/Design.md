# StoneIntelligence – Design

Stand 27.12.2026. Gilt für Webapp und Obsidian-Plugin. Löst die monochrome Fassung vom 24.11. ab.

## Idee

**Ein Vault ist ein Stein.** Er ist ganz, wenn alle denselben Stand haben, und gespalten, sobald etwas
fehlt: offline, abgemeldet, Konflikt. Der Riss klafft oben und läuft unten zusammen (Hälften um den
Fuß gekippt); parallel verschoben sah er aus wie eine aufgemalte Welle. Beim Abgleichen schließt sich der Spalt mit dem Fortschritt.
Der Verlauf einer Notiz ist ihr **Bohrkern**, geschnitten aus dem Foto des Vault-Steins: ein Stück je
Version, neueste oben, dicker bei mehr Änderungen. Die Adern laufen über die Schnitte weiter.

Menschen sind ein schlichtes Quadrat mit Initiale in ihrer Cursorfarbe (`personMark`), die KI ist „KI“.
Gezeichnete Gesteinsmuster je Person gab es kurz, sie wirkten wie seltsame Profilbilder.

Das ersetzt: grüne Punkte, Häkchen-Badges, Sync-Spinner, Emoji-Kennzeichen, Karten in Karten, Pillen,
Versal-Labels. Wer davon etwas einbauen will, fragt zuerst, ob Stein oder Schicht es schon sagt.

- `src/lib/stone.ts` rechnet beides aus (Stein aus der Vault-ID, Schnittkurve aus dem Logo, Schichten).
  Quelle ist `plugin/src/sync/stone.ts`, ein Test prüft die Kopie.
- Zwölf Steine in `public/stones/` (`<id>.webp` groß, `<id>-s.webp` klein), Fotos von
  [ambientCG](https://ambientcg.com), CC0: Onyx 003, 006, 009, 010, 011, 013, 014, Travertine 004, 006,
  010, 011, Marble 023. `door-left/right.webp` sind aus Onyx 006 geschnitten.
- Das Plugin bringt eigene Kacheln mit (`plugin/src/assets/stones/`, 340 px), eingebettet in `main.js`.

## Farbe

Tokens in `src/app.css`, hell und dunkel, Neutrale ohne Farbstich. Primäraktion ist Tinte (`--ink`).
`--stone` ist der Akzent des gewählten Vaults: aktiver Reiter, Links in Notizen, Fundstellen,
Fortschritt. Sonst kommt Farbe nur von Menschen. `--success/--warning/--danger` tragen nur Bedeutung.
Text mindestens 4,5:1, Feldrahmen mindestens 3:1.

## Schrift und Form

- Geologica (variabel). Überschriften und Namen 600 mit Achse `SHRP` 100, dadurch wirken die Buchstaben
  gehauen. Fließtext 380 ohne Schärfe. JetBrains Mono nur für Code.
- Satzschreibung, keine Kursive, `tabular-nums`. Keine Ketten mit „·“, stattdessen Komma oder Satz.
- Radius 3 an Bedienelementen, 0 an Flächen. Schatten nur an dem, was über der Seite liegt.
- Icons: Lucide, Strich 2, in `Icon.svelte`.

## Aufbau

- **Links die Steine** (72 px): alle Vaults untereinander, der offene wächst. Auf dem Handy ein Streifen oben.
- **Kopfzeile:** Vault-Name mit Menü, Bereiche als Reiter, Suche (Strg/⌘+K), Hinweise, Hell/Dunkel, Konto.
  Unter 1080 px wandern die Bereiche hinter den Burger.
- **Notizen:** Liste, Text, Bohrkern. Kommentare treten an die Stelle des Bohrkerns. Der Bohrkern lädt
  erst ab 1180 px, darunter liegt er unter „Versionen und Verlauf“ am Ende der Notiz. Ohne offene Notiz: „Zuletzt geändert“.
- **Anmeldung und Einladung** liegen im Spalt eines aufgeschnittenen Steins. Beim Anmelden schließt er sich.
- `App.svelte` setzt die Höhe, die Spalten scrollen einzeln; unter 760 px scrollt die Seite.

## Obsidian-Plugin

- Farben, Schrift und Abstände nur aus Obsidian-Variablen, damit jedes Theme greift. Eigen ist nur der Stein.
- Zeilen in Ansichten und Dialogen sind flache Listen (`.stoneintelligence-list`), sonst zeichnet Obsidian
  um jede Einstellung eine Karte. In schmalen Bereichen rutscht das Bedienelement unter die Beschriftung.
- `aria-label` erzeugt in Obsidian einen sichtbaren Tooltip, also nur an Symbolen ohne Text.

## Laden und Bewegung

Skeletons in der Form des Inhalts nach 300 ms (`LoadingGate` hält sie mindestens 400 ms), ohne Pulsieren.
Nur ease-out, Dauern als Tokens. Kein Schweben, keine Parallaxe. `prefers-reduced-motion` schaltet alles
bis auf kurzes Einblenden ab. Bereichs- und Notizwechsel blenden über (`src/lib/motion.ts`).

## Technik

- Ein Stylesheet (`src/app.css`), keine `<style>`-Blöcke. Ausnahme im Markup: Werte aus
  Daten (`--depth`, `--rock-image`, `--person`, `clip-path` der Schichten).
- `accessPlan.ts`, `historyText.ts`, `versionText.ts`, `askStatus.ts`, `stone.ts`, `when.ts` sind exakte Kopien aus
  `plugin/src/sync/`. Änderungen immer dort machen.
- E2E ohne heruntergeladenes Playwright-Chromium: `PW_CHANNEL=chrome npx playwright test`.
