# MoCHI programme API v1: the shared contract

One API, two clients: this web app and the glasses / Android companion app (Ziyi's app stays independent; it only
needs to call these endpoints if it wants to). Machine-readable version: [`openapi.yaml`](openapi.yaml).

- **Base path:** `/api/v1` on the Node server in `server/server.mjs` (`npm start`, default `http://127.0.0.1:8787`).
- **Source of truth:** `public/js/core/api-shapes.js`. The server and the web client's *local mode* call the same
  handler functions on the same programme file, so the JSON is identical. `tests/contract.test.mjs` checks this for every route.
- **Data:** this distribution serves one operator-supplied programme in `mochi.program.v1` format from `MOCHI_PROGRAM_FILE`. The default programme has no sessions. `/health` and `/conference` describe the loaded programme.

## Ids (same as the Android app)

The ids are the ones `ConferenceSync.kt` makes (with the edition's conference id), so a plan can move between the glasses app and the web app unchanged.

| Thing | Format | Example |
|---|---|---|
| Conference | the feed's conference id | `10127` (sandbox), `10142` (CHI 2026) |
| Session | `acm-{conferenceId}-{sessionId}` | `acm-10127-191350`, `acm-10142-215036` |
| Talk / paper (scheduled) | `acm-{conferenceId}-{sessionId}-{contentId}` | `acm-10127-191350-189073` |
| Talk / paper (no session) | `acm-{conferenceId}-content-{contentId}` | |
| Person | SIGCHI person id (string) | `184440` (sandbox), `217367` (CHI 2026) |

Times are local wall-clock times at the venue (`HH:MM`, time zone in `conference.timeZone`: `Asia/Tokyo` in the sandbox,
`Europe/Brussels` for CHI 2026), dates are ISO `YYYY-MM-DD`, `day` is the 0-based index into `days`.
A session that ends after midnight has `endsNextDay: true` (its `end` is the next day's clock time).

## Shapes

```text
SessionSummary { id, sessionId, title, type, date, day, start, end, room ("" = to be announced), floor, chairs: string[], talkCount,
                 url ("" when there is no official page, e.g. sandbox), endsNextDay, cancelled ("" or the reason),
                 movedFrom ("" or the previous room), rescheduled (how many times; 0) }
Item           { id, contentId, sessionId (full session id) | null, title, type, start, end,
                 authors: [{ personId, name, affiliation }], award: "Best Paper"|"Honorable Mention"|null, doi|null, keywords: string[] }
Person         { id, name, affiliation, workCount }
Command        { intent, ...fields }   // see public/js/core/commands.js and the help sheet
```

## Endpoints

| Method + path | Query / body | Answer |
|---|---|---|
| `GET /health` | | `{ ok, api: "v1", edition, editionLabel, conference, sessions, items, people, source }` |
| `GET /conference` | | `{ edition: { id, label, synthetic, note }, conference: { id, name, shortName, year, fullName, location, url, timeZone, programUrl }, days: [{ index, iso, label }], source }`. `conference` is exactly what the feed says (the sandbox's says CHI 2025, Yokohama). |
| `GET /sessions` | `q` (title, talk title, author, affiliation; `Last, First` works), `day` (0–4), `type`, `limit` (1–500, default 50), `offset` | `{ total, offset, sessions: [SessionSummary & { matched }] }` (`matched` explains a non-title hit, e.g. `Author: Yun Huang`) |
| `GET /sessions/{id}` | | `{ session: SessionSummary, items: Item[] }` or 404 |
| `GET /items/{id}` | | `{ item: Item, session: SessionSummary\|null }` or 404 |
| `GET /people` | `q` (`First Last` or `Last, First`), `limit` (≤ 200, default 20) | `{ total, people: Person[] }`. Without `q`: everyone with work in the programme. |
| `GET /people/{id}/work` | | `{ person: Person, sessions: SessionSummary[], items: Item[] }` or 404 |
| `GET /briefing` | `day`, `time` (`HH:MM`, else 400), `plan` (comma-separated session ids) | `{ day, time, sentences: string[] }`: the "Today" briefing, ready to show or speak |
| `POST /plan/check` | `{ session_ids: string[], candidate?: string }` | `{ overlaps: SessionSummary[] (planned sessions that overlap candidate), conflicts: string[] (planned ids that overlap each other), unknown: string[] }` |
| `POST /command/parse` | `{ text }` (≤ 500 chars used) | `{ command: Command }`: the same voice/text grammar the web app uses, so the glasses app can reuse it |
| `GET /program.json` | | The whole compact programme (`mochi.program.v1`), for clients that work offline |
| `GET /abstracts.json` | | Official paper abstracts (`mochi.abstracts.v1`, CC BY-NC-SA 4.0), keyed by content id. Lazily loaded by the web app |
| `GET /auth/config` | | Public probe for the Settings sign-in card. `{ enabled, sandbox }` when ORCID sign-in is configured (issue #147). |
| `GET /auth/session` | cookie | `{ authenticated, user: { provider, orcid, name } \| null }` |
| `GET /presence` | | `{ people: [{ orcid, name, affiliation }], ttlDays }`. Opted-in, unexpired presence only. Never includes people who have not turned on “Show me as at CHI'27”. |
| `GET /me/presence` | signed in | Own presence record, including `optedIn: false` when they have not opted in. |
| `PUT /me/presence` | signed in, same-site | `{ optedIn, affiliation? }`. Off by default. |
| `DELETE /me/presence` | signed in, same-site | Removes the record so they no longer appear. |
| `GET /ask/status` | | `{ model, vision, whisper }` booleans. Never returns keys. |
| `POST /ask` | `{ question, history?, savedSessionIds? }` | Grounded answer `{ text, sources, followups, empty, intent, engine, sandbox }`. Signed-out visitors and users who have reached a limit receive rule-based answers. Model-backed answers require ORCID and may only cite retrieved IDs. “Who’s here” uses opted-in presence only. |
| `POST /ask/vision` | `{ image }` (data URL, ≤ 4 MB) | Optional poster/badge read. Requires ORCID (401), a configured deployment (503), and available quota (429). The phone can use on-device OCR. |
| `GET /ask/realtime/status` | | `{ realtime, model, fallback }`. `GET /ask/status` also includes these booleans. |
| `POST /ask/realtime/sdp` | `{ sdp, view?, allowInterruptions? }` | Starts a WebRTC call. Requires ORCID and available quota. Returns the SDP answer and keeps both provider credentials on the server. The legacy `/ask/realtime/session` path is an alias that also requires an SDP offer. |
| `POST /ask/realtime/lookup` | `{ question }` | The Realtime function tool: same grounded Ask + presence rules as `POST /ask`. |

`POST /plan/check` keeps the Android plan payload shape (`session_ids`); the web app's local plan is stored as
`{ conference_id: "10142", session_ids: [...] }` under `mochi.plan.v1`, the same shape as the Android `My plan` export.

## Examples

```sh
curl 'http://127.0.0.1:8787/api/v1/people?q=Huang,%20Yun'          # sandbox (default edition)
# {"total":1,"people":[{"id":"184440","name":"Yun Huang","affiliation":"University of Illinois at Urbana-Champaign","workCount":9}]}

curl -X POST http://127.0.0.1:8787/api/v1/plan/check -H 'Content-Type: application/json' \
  -d '{"session_ids":["acm-10127-900006"],"candidate":"acm-10127-900007"}'      # the sandbox's double-booked pair
# {"overlaps":[{"id":"acm-10127-900006","title":"Double-Booked Session A",...}],"conflicts":[],"unknown":[]}

curl -X POST http://127.0.0.1:8787/api/v1/command/parse -H 'Content-Type: application/json' -d '{"text":"Hey guide, add vibe coding to my plan"}'
```

## Web Push reminders

Session reminders are device-based. The store lives under `MOCHI_DATA_DIR` (same pattern as presence) in `push.json`. Records hold only a push subscription (`endpoint` + keys) and `{ sessionId, fireAt, leadMinutes, mode }`. `mode` is `lead` (N minutes before the session) or `custom` (a chosen date and time in the conference time zone). No names, emails, ORCID iDs, or plans. VAPID keys come from `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` in the environment; the private key is never returned.

| Method | Body | Response |
|---|---|---|
| `GET /push/key` | | `{ publicKey, configured }`. Empty public key when not configured. Never the private key. |
| `GET /push/status` | | Same as `/push/key`. |
| `POST /push/subscribe` | same-site `{ endpoint, keys: { p256dh, auth } }` | `{ ok: true }` |
| `POST /push/unsubscribe` | same-site `{ endpoint }` | `{ ok: true }`. Also drops that endpoint's reminders. |
| `POST /push/reminders` | same-site `{ subscription, sessionId, leadMinutes?, mode?, fireDate?, fireTime?, fireAt? }` | `{ ok, reminder: { sessionId, fireAt, leadMinutes, mode, fireDate, fireTime, timeZone } }`. `mode: "custom"` uses `fireDate`+`fireTime` in the conference time zone (or `fireAt` as a UTC instant). The server post-checks that the UTC instant converts back to the same date and time. `409` with `{ past: true, sessionStart, fireAt }` when the fire time is already due (sandbox programme dates may be in the past — pick a future custom time instead). Changing the default lead time does not overwrite custom reminders. |
| `POST /push/reminders/list` | same-site `{ subscription }` | `{ reminders: [{ sessionId, fireAt, leadMinutes, mode, fireDate, fireTime, timeZone }] }` |
| `DELETE /push/reminders` | same-site `{ subscription, sessionId }` | `{ ok: true }` |
| `POST /push/test` | same-site `{ subscription, sessionId? }` | Sends one notification immediately. `{ ok, test: true }`. |

An in-process interval sends due reminders, then deletes them. HTTP 410/404 from the push service drops the subscription. Azure App Service may idle and stop the scheduler unless Always On is enabled.

## What is deliberately *not* in the API

- No plan storage or sync (the plan lives on each device; SIGCHI plan import is spec F25, not possible on the web yet).
- ORCID sign-in, profiles, and opt-in presence are optional and off unless configured. Presence stores only the ORCID iD, public name and optional affiliation, and is never listed without an explicit opt-in.
- On-device badge and poster OCR still run on the phone. `POST /ask/vision` is an optional server path when Azure OpenAI is configured; the phone falls back if it is not.
- Paid AI routes share a daily per-ORCID and app-wide budget. Defaults are 30 per account and 500 across the app, configurable via `MOCHI_AI_DAILY_PER_ACCOUNT` and `MOCHI_AI_DAILY_APP`. A model call or a realtime call start uses one reservation. These are request counts; voice duration and provider charges vary.
- Usage resets at midnight UTC. Counters live under `MOCHI_DATA_DIR` (default `/home/data/mochi` on Azure or `webapp/.data` locally). All instances serving one deployment must use the same persistent directory. If the counter cannot be updated, paid work stops and text Ask uses rule-based answers.
- API keys and ORCID session-signing secrets are server-side settings.
