# MoCHI · Museum of CHI

MoCHI is a web companion for the ACM CHI conference. The Museum visualizes changes in HCI research across conference years. Connections traces relationships through shared papers. Schedule and Moments help attendees plan sessions and keep notes and photos.

## Run locally

Use Node.js 20 or later. The server and browser app require no package installation.

```sh
cd webapp
npm test
npm start
```

Open `http://127.0.0.1:8787`. The empty installation exposes the web interface, browser-local notes and photos, and the same-origin programme API. Sign-in and paid AI features are optional.

## Try the app with fictional records

Generate examples locally when you want to test search, paper details, author connections, and the 3D Museum. The generator writes to the ignored `webapp/.data/demo/` directory by default. It refuses to replace existing files.

```sh
npm run demo:data
MOCHI_PROGRAM_FILE=.data/demo/program.json \
MOCHI_MUSEUM_FILE=.data/demo/museum.json \
MOCHI_CORPUS_FILE=.data/demo/corpus.json \
npm start
```

Search Schedule for **Readable navigation** or try **Demo Researcher 1** and **Demo Researcher 3** in Connections.

## Configure an independent instance

Copy `webapp/.env.example` to `webapp/.env`. Relative input paths are resolved from `webapp/`. The optional files below are loaded at startup. Restart to pick up edits.

| Setting | File |
| --- | --- |
| `MOCHI_PROGRAM_FILE` | Programme in `mochi.program.v1` format. Place optional `abstracts.json` with a `byCid` map beside it. |
| `MOCHI_MUSEUM_FILE` | Museum JSON with five floors, work categories and optional topic streams. |
| `MOCHI_CORPUS_FILE` | Paper metadata JSON with a `papers` array for Connections, Community and gallery search. |
| `MOCHI_VIDEOS_FILE` | Optional JSON index of talk videos for the Museum gallery. |
| `MOCHI_GEOGRAPHY_FILE` | Optional JSON array of map outlines for the network view. |

The local generator shows the expected structure of the programme, Museum and paper corpus. The programme API is documented in [the API contract](webapp/docs/api-contract.md).

Files configured as programme or exhibition inputs are **visible to app visitors**. Use material you have permission to publish. Keep credentials, user profiles and participant records outside the web root. Operators can optionally provide their own venue map files under `webapp/public/data/independent/maps/` and reference them from the programme.

Run a separate instance with a persistent `MOCHI_DATA_DIR` outside `webapp/public/` for profiles, Circles, uploaded social photos, reminders and quota counters. The implementation uses files in that directory and needs no database. Use a single writer instance for these stores. Deploy behind HTTPS when enabling sign-in, notifications or browser media features.

Register your own ORCID client and callback, generate a unique session secret and configure your own OpenAI or Azure OpenAI credentials on the server if you want paid features. Server-side ORCID checks and per-account and app-wide daily caps guard paid chat, vision and voice. The guest chat path uses programme rules. For a private instance, set `MOCHI_SITE_PASSWORD` or protect the entire deployment using your host’s access controls.

The code-only package supports local photo capture. Automatic device OCR requires operator-supplied Tesseract assets at `webapp/public/vendor/tesseract/`. Semantic-model weights, embeddings, recorded demos and original branding artwork are absent from the bundle.

## Research background

Yun Huang. 2026. *“AI Scientists” with Productive Friction: Preserving Human Agency in AI-Mediated Research*. Proceedings of the ACM AI Summit 2026. The paper discusses how PapersClaw’s explainable matching and selective disclosure give researchers control over how they connect. In MoCHI, Connections lets attendees inspect the shared papers behind a co-author path before deciding whom to contact. [Paper](https://doi.org/10.1145/3806096.3844855) · [Author’s talk and project notes](https://socioai-sig.github.io/talk/)

## Credits and license

Dr. Yun Huang leads the design and development of MoCHI. The app’s [About page source](webapp/public/js/about.js) preserves team attribution. The web release retains [ConTour notices](webapp/public/vendor/contour/README.md), [Three.js license](webapp/public/vendor/three/LICENSE) and the project’s existing [AGPL-3.0 license](LICENSE).

The open-source license applies to the released source code only. Production datasets, research data, user-generated content, private credentials, and hosted services are not included in this release and are subject to separate access policies and licensing terms.
