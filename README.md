# Color Translator — For a Lifetime of Lives

A device and an installation that give color names back to a community. An ESP32-S3 camera unit sees a color, translates it into three "languages" — hex, Korean/Chinese color names, and Werner's Nomenclature classification (animal / vegetable / mineral witnesses) — lights the matching LED, and shares the reading with a room: screens accumulate the colors people capture, so a wall of color slowly grows into a portrait of the community. Documentation site included; the experience and firmware are in this repo.

This is Module 3 of a class project sequence (see also `werners-bloodlines`). By Soram & Yitong.

## What is inside

- `site/` — the **Color Translator documentation website** (plain HTML/CSS/JS). Serve `site/` with any static server (`cd site && python3 -m http.server`). Uses only the small JPGs under `site/device`, `site/process`, `site/interface`. *(The huge PNG originals and the raw phone footage from production are intentionally not in this repo.)*
- `experience/` — **For a Lifetime of Lives**, the packaged final experience: `index.html`, `mapping-models/` (3D witnesses as base64 glTF loaded via `Three.js`, see `mapping-models/Three.js-LICENSE.txt`), `贴图材质/` (textures), `fonts/` (Slabo 13px, Zhuque Fangsong, Maru Buri). Open `experience/index.html` over HTTP (Chrome/Edge recommended). Camera picking needs a `localhost` origin; the automatic demo works without a camera.
- `firmware/` — development history of the ESP32-S3 firmware (`step2…step5b`, plus diagnostics). Each sketch that needs credentials ships a `secrets.h.example`; **copy it to `secrets.h` and fill in your own Wi-Fi/server values — `secrets.h` is git-ignored and must never be committed** (it carries the Wi-Fi password and the device token in real deployments).
- `server/` — the local, zero-dependency Node.js server used at installation time (`server.js`, `public/` pages `show`/`test`, `thumbs/`, `text/`, the colour datasets it needs to boot — `korean-data.js`, `chinese-data.js`, and the Werner CSV — duplicated from `data/` so the server folder is self-contained). `PORT` can be set via env (`PORT=8080 node server.js`). It is a local-only piece of the work: it reads/writes `records.csv` and serves device photos from `captures/`, neither of which belongs in this repo. `/screen` expects the (excluded) `soton-2/` working copy mounted next to it.
- `data/` — color datasets used by the device and site: `Werner's Nomenclature of Colours - Colors.csv`, `chinese_colors_526.csv`, `chinese-data.js`, `korean-data.js`. (`records.csv` — the log of actual captures from the device — is deliberately excluded.)
- `media/` — `color-translator-video.mp4`, the full-size demo video (the site itself embeds the smaller `site/video/color-translator-video-web.mp4`).

## How to view

- Documentation site: static server + browser, as above. Also deployable to Netlify/Pages from `site/`.
- Experience: static server + Chrome/Edge; "自动演示" (auto demo) needs no camera or device.
- Firmware: Arduino core 3.3.13, LVGL 8.4.0 for ESP32-S3 (ESP32-S3-Touch-LCD-2 reference board), ~115200 baud. Create `secrets.h` per sketch folder first.

## Credits

- Colour data after Abraham Werner, *Werner's Nomenclature of Colours*, as digitised by [Nicholas Rougeux](https://www.c82.net/werner/)
- Chinese colour names from the traditional Chinese colour corpus (`chinese_colors_526.csv`); Korean colour names as compiled in the class project
- [Three.js](https://threejs.org/) (see `experience/mapping-models/Three.js-LICENSE.txt`), [p5.js](https://p5js.org/)
- Fonts: IBM Plex Mono (site), Slabo 13px / Zhuque Fangsong / Maru Buri (experience), via Google Fonts / open font licenses
- Documentation photography by the authors; device build, firmware, experience, and text by Soram & Yitong.

## AI use disclosure

Code across the firmware, server, site, and experience — and parts of the site text and layout — were developed with the help of AI tools, including LLM-based pair-programming; the documentation site structure was bootstrapped from an AI prompt. All project decisions, designs, the device build, and final edits are the authors'. Team communication with the AI assistant is preserved in the original working folders but deliberately excluded from this repo.

## Video

> **VIDEO PLACEHOLDER** — an unlisted video (YouTube/Vimeo) will be embedded here and in `site/index.html`. Link to be added later. The full-size demo video is in `media/color-translator-video.mp4`.
