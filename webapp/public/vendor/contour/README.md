# Vendored from salt-family/ConTour (PapersClaw UIST 2026 / CSCW 2026 web apps)

These files are copied from ConTour at commit `8e675a1` (read-only checkout; nothing was pushed to ConTour).
They are UMD scripts. `ocr.js` and `coffee-badge.js` (with Tesseract) are loaded only on the first scan (`js/scan.js` `loadScanner()`). `coffee-snap.js` (45 KB, no OCR engine) is also fetched when the app is idle (`loadQuestionBank()`), because spicy questions use it. In the browser they set a global, in Node (`package.json` here says `commonjs`) they export the same API,
so the unit tests run the exact code the phone runs.

| File here | ConTour path | Global | Used for | Changes |
|---|---|---|---|---|
| `ocr.js` | `webapp/public/uist26/ocr.js` | `PapersClawOcr` | Lazy self-hosted Tesseract.js loader, `readSmart` with a judge | One line: `VENDOR = self.MOCHI_OCR_VENDOR \|\| '/vendor/tesseract'`, so the app can live under a sub-path. Default unchanged. |
| `coffee-badge.js` | `webapp/public/uist26/coffee-badge.js` | `PapersClawCoffeeBadge` | Badge OCR lines → name + affiliation → programme person (F31) | none |
| `coffee-snap.js` | `webapp/public/uist26/coffee-snap.js` | `PapersClawCoffeeSnap` | Poster/slide OCR text → programme paper (F28/F29); spicy questions (`generateQuestions`, used by `js/core/spicy.js`) | none |
| `name-search.js` | `webapp/public/uist26/name-search.js` | `Uist26NameSearch` | "Last, First" person search | none |
| `award-search.js` | `webapp/public/uist26/award-search.js` | `Uist26AwardSearch` | UIST award search ("awards", "best paper", "honorable") in `js/core/uist-search.js` | none |
| `cscw26-org-utils.js` | `webapp/public/cscw26/cscw26-org-utils.js` | `Cscw26OrgUtils` | Organisation search ("UIUC", "CMU") in `js/core/uist-search.js` | none |
| `calendar-utils.js` | `webapp/public/cscw26/calendar-utils.js` | `AcmCalendarUtils` | `.ics` export of My plan | none |

`../tesseract/` is ConTour's self-hosted Tesseract.js 7 bundle, unchanged (Apache-2.0; see its README and LICENSE files).
Its README mentions `/uist26/ocr.js` and ConTour's server; in MoCHI the loader is `/vendor/contour/ocr.js` and the CSP
(`'wasm-unsafe-eval'`) is set by `server/server.mjs`.

Licence: Yun Huang, who wrote this ConTour code, confirmed on 26 Nov 2026 (PR #36) that it may be used in MoCHI under this repository's licence (Apache-2.0).
All recognition runs on the device; these scripts make no network requests except loading the files in `../tesseract/` from this origin.

## Spicy questions (UIST 2026 Coffee)

`js/core/spicy.js` reuses `PapersClawCoffeeSnap.generateQuestions` unchanged: a fixed bank of template questions (Method,
Evaluation, Limitation, Future work, Application; Mild / Medium / Hot), filled with the paper's system name and a keyword,
picked by a seeded random generator per paper, level and round. No LLM, no network, no API key. `LEVELS`, `LEVEL_UI` and
`levelSpoken` are copied from ConTour `webapp/public/uist26/coffee-mockup.js` (same commit). MoCHI has no abstracts, so
keywords come from the item's keywords or the title, as in ConTour's fallback.

## Programme search (UIST 2026 list search)

`js/core/uist-search.js` is MoCHI's only keyword search (Schedule search, command-bar suggestions, "search for / tell me
about / where is …", the poster scan's typed fallback). It copies these functions from ConTour
`webapp/public/cscw26/cscw26.js` (same commit, with the UIST feature flags on: `nameOrderSearch`, `awardSearch`):
`sessionSearchText`, `contributionSearchText`, `currentNameQuery`, `personNameMatchesQuery`, `sessionPersonNames`,
`sessionMatchesName`, `contributionMatchesName`, `searchMatchedContributions`, `contributionForGroup`,
`getSearchMatchContext`, `sessionPeopleWithOrgs`, `resolveSearchOrg`, `personMatchesOrgKeys`, `sessionMatchesOrg`,
`getOrgMatchContext`, `currentAwardSearch`, `normalizeTitleForCompare`. Changes: module globals (`searchQuery`,
`allSessions`, caches) became parameters / a per-model cache; the reason line is plain text instead of HTML with
`<mark>`; a matched paper title shows as "<type>: <title>" rather than listing its authors. An adapter turns MoCHI's
model into UIST's normalized session shape (authors grouped under each paper title, as UIST does). The Ask UIST
chatbot (LLM) is not ported. MoCHI adds: one result per paper (all its presentation slots on one card) and, for
suggestions, title hits before author/organisation hits. The fuzzy word-share match (`bestSessionFor`) is kept only for
spoken "add / remove / tell me about …" titles that are not an exact phrase.

## Schedule page (UIST 2026-style programme list, Refs #42)

The Schedule screen is a MoCHI implementation of the PapersClaw UIST 2026 sessions list (live: papersclaw.fun/uist26;
ConTour `webapp/public/uist26/index.html`, `uist26.css`, `filter-scroll.js`, and the shared list in
`webapp/public/cscw26/cscw26.js` / `cscw26-app.css`). Nothing was copied from papersclaw-fun/asta-theorizer-dashboard.

Ported in spirit (rewritten against MoCHI's model, palette and branding; not a file-for-file vendor):

- Collapsed-by-default **Filters** button (`#toggle-filters-btn` / `.filters-collapsed` pattern); expanding it reveals
  the filter chips **and** the venue floor map.
- Session cards: colour bar / type dot, time range, bold title, type chip, room, duration (`3h 15m`), item count,
  chairs / organizers line.
- Day/time group headers, “N matching sessions” summary, inline chips for active filters.
- Floor tabs, a self-hosted floor-map image, and a room list; tapping a room filters the list.

Not vendored as scripts: `cscw26.js` (202 KB) and `filter-scroll.js` (the › scroll-hint button). Chip rows use CSS
overflow and a soft fade instead.

The in-page Programme / My plan / Saved switcher is not used. My plan and Saved remain reachable from the Today briefing, the In my plan / Saved filter chips, and commands such as “open plan” and “open saved”.


## App chrome (UIST 2026-style top bar)

The bottom tab bar (Today / Schedule / Guide / Scan / Settings) and the header edition subtitle
(“CHI 2027 sandbox”) are replaced with a top bar modelled on PapersClaw UIST 2026
(`webapp/public/uist26/index.html` `header.topbar`, shared `cscw26-app.css` / `cscw26.js`
`#scroll-now-btn` and `#profile-btn`). Ported in spirit, not vendored as scripts; nothing was
copied from papersclaw-fun/asta-theorizer-dashboard.

- The **MoCHI** wordmark sits inside the logo mark (a single `.brand-mark` lockup). The brand
  links to Today (`#/today`). There is no edition subtitle in the header; edition switching
  stays in Settings › Programme data.
- **Schedule** is the UIST bell (`#nav-schedule`). On the Schedule list, at the top it is a bell
  that jumps to the session happening now (or the next one). After the list is scrolled more than
  40 px it becomes the UIST triangle + “TOP” control (`aria-label` “Back to the top of the
  programme”). On other screens it stays a bell and opens Schedule. It is never hidden.
- **Ask MoCHI** is placed like UIST’s Ask UIST button, but uses a Q/A speech-bubble icon — not
  the ConTour conch / shell mark — and is labelled “Ask MoCHI”.
- **Scan** is a new camera / viewfinder button.
- **Settings** uses the UIST “Me” person mark (head and shoulders), with accessible name Settings.
- Icon buttons are 44×44 px (larger than UIST’s 38×34) with visible names.
- The programme search lives in the list head, in the spirit of UIST 26’s `#search-input` in
  `.search-shell` (underline + magnifier). The same field also accepts MoCHI commands, with Send
  and the mic beside it (voice is only here, not on a bottom dock). Ask MoCHI has its own
  composer for typing; Today uses suggestion chips. The read-aloud bar appears only while
  MoCHI is speaking. There is no fixed bottom command bar or reserved speaker strip.

Skipped (UIST gamification and extras, unless noted as later work):

- Levels / points pill
- “TAKE A GUESS” fun cards
- “Surprise” dice button on day/time headers
- Floating coffee button
- “+ All” add-every-visible-session
- People filter chips (Organizing Committee, Keynote Speakers, …)
- Clickable room hotspots on the map (UIST uses hard-coded room rectangles; the SIGCHI CHI feed has no coordinates)

Floor maps are **not** loaded from ConTour’s `uist26/maps/`. They are downloaded at `npm run build:data` time from each
edition’s feed `floors[].mapImageUrl` (files.sigchi.org, CC BY-NC-SA 4.0, same licence as the programme) and self-hosted
under `public/data/<edition>/maps/`. See the README in that folder.
