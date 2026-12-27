# StoneIntelligence – Design

Stand 27.12.2026. Gilt für Webapp und Obsidian-Plugin. Löst die monochrome Fassung vom 24.11. ab.

## Idee

Ruhige Arbeitsoberfläche: große gehauene Überschriften, flache Listen mit Haarlinien, viel Weiß. Farbe
kommt von einem Akzent und von den Menschen. **Zustände stehen als Wort da**, ein Icon hilft nur mit.

**Keine Stein-Metapher in der Oberfläche.** Bis zum 27.12.2026 hatte jeder Vault einen eigenen Stein, der bei
fehlendem Sync aufriss, und der Verlauf war ein Bohrkern. Tom: zu abstrakt, zu übertrieben. Der Stein
steht nur noch auf Anmeldung und Einladung, weil er dort zum Namen passt, und im Logo.

Menschen sind ein schlichtes Quadrat mit Initiale in ihrer Cursorfarbe (`personMark`), die KI ist „KI“.

Nicht einbauen: grüne Punkte, Häkchen-Badges, Sync-Spinner, Emoji-Kennzeichen, Karten in Karten,
Pillen, Versal-Labels.

`public/stones/door-left/right.webp` sind aus Onyx 006 von [ambientCG](https://ambientcg.com) (CC0) geschnitten.

## Farbe

Tokens in `src/app.css`, hell und dunkel, Neutrale ohne Farbstich. Primäraktion ist Tinte (`--ink`).
`--accent` (Petrol) markiert aktiven Reiter, Links in Notizen, Fundstellen und Fortschritt.
Sonst kommt Farbe nur von Menschen. `--success/--warning/--danger` tragen nur Bedeutung.
Text mindestens 4,5:1, Feldrahmen mindestens 3:1.

## Schrift und Form

- Geologica (variabel). Überschriften und Namen 600 mit Achse `SHRP` 100, dadurch wirken die Buchstaben
  gehauen. Fließtext 380 ohne Schärfe. JetBrains Mono nur für Code.
- Satzschreibung, keine Kursive, `tabular-nums`. Keine Ketten mit „·“, stattdessen Komma oder Satz.
- Radius 3 an Bedienelementen, 0 an Flächen. Schatten nur an dem, was über der Seite liegt.
- Icons: Lucide, Strich 2, in `Icon.svelte`.

## Aufbau

- **Kopfzeile:** Vault-Name mit Menü zum Wechseln, Bereiche als Reiter, Suche (Strg/⌘+K), Hinweise, Hell/Dunkel, Konto.
  Unter 1080 px wandern die Bereiche hinter den Burger.
- **Notizen:** Liste, Text, Versionen. Kommentare treten an die Stelle der Versionen. Diese laden rechts
  erst ab 1180 px, darunter liegen sie unter „Versionen und Verlauf“ am Ende der Notiz. Ohne offene Notiz: „Zuletzt geändert“.
- **Anmeldung und Einladung** liegen im Spalt eines aufgeschnittenen Steins. Beim Anmelden schließt er sich.
- `App.svelte` setzt die Höhe, die Spalten scrollen einzeln; unter 760 px scrollt die Seite.

## Obsidian-Plugin

- Farben, Schrift und Abstände nur aus Obsidian-Variablen, damit jedes Theme greift.
- Zeilen in Ansichten und Dialogen sind flache Listen (`.stoneintelligence-list`), sonst zeichnet Obsidian
  um jede Einstellung eine Karte. In schmalen Bereichen rutscht das Bedienelement unter die Beschriftung.
- `aria-label` erzeugt in Obsidian einen sichtbaren Tooltip, also nur an Symbolen ohne Text.

## Laden und Bewegung

Skeletons in der Form des Inhalts nach 300 ms (`LoadingGate` hält sie mindestens 400 ms), ohne Pulsieren.
Nur ease-out, Dauern als Tokens. Kein Schweben, keine Parallaxe. `prefers-reduced-motion` schaltet alles
bis auf kurzes Einblenden ab. Bereichs- und Notizwechsel blenden über (`src/lib/motion.ts`).

## Technik

- Ein Stylesheet (`src/app.css`), keine `<style>`-Blöcke. Ausnahme im Markup: Werte aus
  Daten (`--depth`, `--person`).
- `accessPlan.ts`, `historyText.ts`, `versionText.ts`, `askStatus.ts`, `person.ts`, `when.ts` sind exakte Kopien aus
  `plugin/src/sync/`. Änderungen immer dort machen.
- E2E ohne heruntergeladenes Playwright-Chromium: `PW_CHANNEL=chrome npx playwright test`.
