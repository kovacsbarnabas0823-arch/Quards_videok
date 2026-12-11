# QUARDS Cinema Studio 8.0

Önálló **QUARDS** B2B videó- és tartalomstúdió: 19 animált vendéglátós Reel sablon (9:16, 4:5, 1:1), **SoundStudio 2.0** foley/ASMR hangmotor, saját hang & SFX feltöltés, ügyfélkártya-testreszabó és determinisztikus `H.264 + 48 kHz AAC` MP4 export.

## Gyors indítás (`git clone` után)

1. Klónozd a repót:
   ```bash
   git clone https://github.com/kovacsbarnabas0823-arch/quards-studio.git
   cd quards-studio
   ```
2. Indítsd el 1 dupla kattintással: **`START_QUARDS_STUDIO.bat`**
   - Első indításkor automatikusan beállítja a hordozható `FFmpeg` MP4 motort (`.venv`), majd megnyitja a böngészőben:
     - **Videó Stúdió:** `http://localhost:3000/engine/quards_studio.html`
     - **Tartalom Hub (19 értékposzt):** `http://localhost:3000/engine/hub.html`
   - Előfeltétel: csak **Python 3** (Windows).

## Fő mappák
- `engine/` — QUARDS Studio 8.0, Tartalom Hub, SoundStudio 2.0, MP4 Exporter
- `assets/quards/` — hivatalos QUARDS logók, textúrák és B-roll klipek
- `assets/sfx/quards/` — saját hangeffektek auto-betöltő mappája (`tick`, `impact`, `whoosh`, `stamp`, `push`, `ding`, `rise`, `rustle`)
- `audio/` — beépített narrációk és szóra szinkronizált feliratok (az #1 és #2 videón saját szinkronizált narrációval)
- `output/mp4_exports/` — előre lerenderelt és frissen exportált `.mp4` videók
