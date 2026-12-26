# Lyrics Generator — kontext pre Claude Code

Offline generátor animovaných textov (lyrics) pre LED obrazovky. Používateľ vloží text,
vyberie štýl/font/animáciu a exportuje MP4 s čiernym pozadím v ľubovoľnom rozlíšení.
Autor: Dejvo (JEF PRODUCTION). UI aj komunikácia sú **po slovensky**.

## Výstup
Jeden samostatný súbor `LyricsGenerator.html` (otvára sa dvojklikom v Chrome/Edge, funguje offline).
Fonty a knižnice sú doň vložené ako base64 / inline — žiadne externé požiadavky.

## Štruktúra
- `src/engine.js` — renderovací engine. Pole `STYLES` (44 štýlov: 01–16 podľa predlohy „Lyrics Template“, 17–44 nové, 39–44 v 3D),
  `autoStyles()` (AUTO režim — iný štýl pre každý klip), `getSlides()/joinSlides()` (klipy + časy `[mm:ss.cc]`),
  `renderSongFrame()` (aktívny klip podľa času v skladbe), `glyphs(R)` (pozície jednotlivých písmen), `proj3()/paint3()/dof()` (3D perspektíva, hĺbka ostrosti),
  `renderFrame(ctx, W, H, t, S, text, styleIdx, Doverride)`, rozloženie textu `makeLayout()`,
  kreslenie `paint()` (text so žiarou), `strokePath()` (čiary), časovanie `stagIn/stagOut/beatSpot`.
  Všetky rozmery sú relatívne k výške obrazu → náhľad aj export vyzerajú rovnako.
- `src/app.js` — UI, náhľad (requestAnimationFrame), náhľady štýlov, export cez WebCodecs
  `VideoEncoder` + `mp4-muxer` (H.264, fallback VP9), ukladanie do priečinka (File System Access API)
  alebo Stiahnutých. Nastavenia a nahrané fonty v localStorage.
- `src/audio.js` — analýza skladby (BPM, fáza dôb, priebeh, začiatok/koniec hudby), import LRC/SRT.
- `src/app.html` — HTML/CSS šablóna so značkami `/*@@FONTS@@*/`, `//@@MP4MUXER@@`, `//@@ENGINE@@`, `//@@AUDIO@@`, `//@@APP@@`.
- `server.py` — lokálny server (port 5173): servíruje appku + `/api/align` (stable-ts `model.align(..., original_split=True)`,
  voliteľne `denoiser='demucs'`), úlohy na pozadí `/api/job/<id>`. Python prostredie v `.venv`, modely v `models/`.
  Zariadenie vyberá `pick_device()`: cuda → mps (Mac, `patch_dtw()` obchádza chýbajúci float64) → cpu.
  Spúšťa ho `spustit.command` (Mac, balíky z `requirements-mac.txt`) alebo `spustit.bat` (Windows, torch cu126). V appke `aiAlign()` posiela 16 kHz mono float32 PCM + riadky.
- `desktop/main.js` — appka pre Mac (Electron). Stránka beží na `app://lyrics/`, `/api/*` sa posiela do `server.py`
  na voľnom porte. AI prostredie a modely sú v `~/Library/Application Support/Lyrics Generator/ai`, inštaluje ich `/api/install`.
  `npm run app` (`desktop/build.mjs`) zostaví `dist/Lyrics Generator.app`. Test: `node tests/app.mjs export` a `node tests/app.mjs ai`.
- `build.py` — vloží fonty (@fontsource, latin + latin-ext) a skripty do `LyricsGenerator.html`.

## Príkazy
```
npm install          # fonty (@fontsource/*) a mp4-muxer
python3 build.py     # zostaví LyricsGenerator.html
```
Po každej zmene v `src/` treba spustiť `python3 build.py`, pre appku `npm run app` (spustí aj build.py).
Verzia je v `package.json` a musí sedieť s `CHANGELOG.md`.

## Štýly (index → key)
01 clean · 02 highlight (`*SLOVO*` v texte) · 03 fade · 04 outline · 05 wordbyword · 06 slide ·
07 stack · 08 lines · 09 scale · 10 split · 11 frame · 12 chain · 13 glitch · 14 circle ·
15 fadewords · 16 bar · 17 typewriter · 18 reveal · 19 wave · 20 neon · 21 karaoke · 22 bounce · 23 zoom · 24 echo · 25 flip · 26 rgb ·
27 scramble · 28 particles · 29 sweep · 30 wipe · 31 strobe · 32 extrude · 33 swing · 34 spiral · 35 maskup ·
36 heartbeat · 37 rain · 38 shatter · 39 fly3d · 40 orbit · 41 cylinder · 42 floor · 43 depth · 44 cube
(AUTO sady v `AUTO_SETS`: all, calm, energy, space)

## Režim Skladba
Nahraná skladba (dekódovaná na 48 kHz, pamätá sa v IndexedDB) + text, kde klip začína časom `[mm:ss.cc]`
(klip iba s časom = pauza). Časy: Automaticky (rovnomerne po dobách), Ťukanie (Enter počas prehrávania),
import LRC/SRT, ťahanie značiek na časovej osi. Klip trvá do ďalšieho času (max. `songMax`), začína o `lead` skôr.
Úsek skladby (`S.rangeOn/rangeA/rangeB`, `range()`; klávesy I/O, ťahanie oranžových okrajov): prehrávanie
v slučke, export len úseku (zvuk cez `sliceBuffer()`), automatické rozloženie aj AI (`toMono16k(buf, a, b)` + posun časov).
Export celej skladby = jedno MP4 s H.264 + AAC (fallback Opus), zapisované priamo do súboru (File System Access).

Nový štýl: objekt `{ key, name, lay?, draw(R) }` v `STYLES`. `R.L` = rozloženie (lines, words, px, capH,
cx, cy, blockW…), `R.t` čas, `R.D` dĺžka, `R.pin/R.pout` priebeh nábehu/odchodu (0–1),
`R.vin/R.vout/R.vis` viditeľnosť, `R.beat` dĺžka doby z BPM, `R.rgb/R.acc` farby, `R.dimA` tlmenie.
`lay`: `single` (všetko na jeden riadok), `row` (slová vedľa seba), `rowsH` (výška pre opakované riadky),
`padW/padH` (miesto pre rámik). Náhodnosť len cez deterministické `rnd()` — export musí byť opakovateľný.

## Pravidlá
- Text v UI a hláškach po slovensky, s diakritikou.
- Pozadie čierne (`S.bg`), rozlíšenie zadáva používateľ (párne čísla — `even()` pri exporte).
- Žiadne externé CDN — všetko musí fungovať offline v jednom súbore.
- Testovanie: Playwright/Chromium — render kontaktného hárku všetkých štýlov v rôznych časoch
  a export (kontrola cez ffprobe: rozlíšenie, počet snímok, dĺžka). Spustenie: `node tests/smoke.mjs`, `node tests/align.mjs`, `node tests/range.mjs`
  (playwright-core + nainštalovaný Chrome/Brave/Edge, výber v `tests/env.mjs`; treba `ffprobe`; testovacia skladba `tests/out/test120.wav` sa generuje Pythonom).
- Lokálny server pre náhľad: `.claude/launch.json` (`server.py` cez `.venv/bin/python`, port 5173).

## Nápady na ďalej
- Export PNG sekvencie s priehľadným pozadím (alfa) pre Resolume / Madrix
- Predvoľby (uložené kombinácie štýl + font + farby)
