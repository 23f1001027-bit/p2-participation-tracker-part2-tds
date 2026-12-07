# Participation Guess Part 2 Tracker

Live at **https://participation-guess-part2-tracker.onrender.com** (once deployed).

A student-made site for TDS Project 2 **Participation Guess 2**:

> How many students with @ds.study.iitm.ac.in emails will answer THIS question by the end of Sunday, 13 December 2026 (India time)?

Students answer in the Telegram bot, then sign in here with their `@ds.study.iitm.ac.in` Google account to be counted (they can undo it). Anyone can see the live count. It is a floor, not the answer: last time this kind of tracker caught about half of the players.

## What's new in Part 2

- **The count is only for people who are in it.** `/api/count` and `/api/history` answer only to a signed-in student who is counted; everyone else gets the sign-in prompt with a short explanation (in Part 1 many people used the count without signing in). Signing in counts you, as before; undoing or signing out hides the count again. Once tracking closes, everyone can see the final count.
- **Copying is made harder.** Selecting, copying, dragging, the right-click menu (except on links) and printing are turned off. No website can block screenshots, and the page doesn't claim to.
- **Part 1 pace panel.** Uses the course's published Part 1 data (when each of the 606 players first answered) to show, live, what share of Part 1's players had answered with the same time left as now, and, once `CHECKPOINT_COUNT` is set, what Part 1's pace would make of the official Saturday count. Students can't influence it: it uses no sign-ins or student input, the data ships with the code (`data/part1-pace.json`), is validated at startup and served from memory at `/api/pace` (to counted students only, like the count), and the page uses the server's clock, not the device's.
- **Saturday checkpoint card.** The course announces the real count at the end of Saturday 12 December. Once you set `CHECKPOINT_COUNT`, the card shows that number next to what this tracker had counted at the same moment, and the share of players it caught. The card itself sticks to those facts; the forecast below does the projecting.
- **Forecast (after the checkpoint).** Once `CHECKPOINT_COUNT` is set, a card shows a likely range for the final count, recomputed every minute, in three visible steps: the official Saturday count, times this tracker's sign-in growth since then, divided by the share of Part 1's players who had answered with the same time left. The range allows ±5% on the growth step and Part 2 being up to 35% more or less last-minute than Part 1. The model is `forecast.js` (pure functions, no training); `node scripts/backtest-part1.js` replays it through Part 1's last day, where its range held the real answer (606) at every check. Guards: the official number anchors it and is the floor; growth only counts if at least 30 people had signed in by the checkpoint (otherwise it projects from the Saturday number alone); growth is capped at ×3; the card is hidden before the checkpoint passes. `FORECAST_ENABLED=false` turns it off.
- **Lessons from Part 1.** A band with the key numbers from the course's write-up (606 answered, 401 median guess, ~47% tracked, and so on).
- **Official answer by setting.** Set `OFFICIAL_ANSWER` and a yellow box appears under the count, with no code change.
- **Tracking runs until the question closes**, 11:59:59 p.m. IST on Sunday 13 December.
- **New look:** a bold, minimal poster style (cream, ink, sun yellow and poster red). The live count is the first thing on screen. Carlos the site doggo is back next to it: tap him to give him a bone.
- **Live activity chart** of sign-ins per 6-hour block. It refreshes every minute.
- **Its own database** in its own Render workspace. Part 1 is untouched.

## How it works

- **Sign-in:** Google Identity Services. The server checks the ID token's signature, audience, `email_verified`, `hd` claim and email suffix.
- **Privacy:** emails and names are never stored. Each student is `HMAC-SHA256(HASH_SALT, email)` plus the time they were counted. The API exposes only totals.
- **Sessions:** an HMAC-signed, `HttpOnly` cookie (7 days). No server-side session store.
- **Storage:** Postgres when `DATABASE_URL` is set, otherwise `./data.json` (local development).
- **Deadline:** after `DEADLINE`, sign-in and changes are refused by the server, and the page hides every sign-in control.

| Endpoint | Auth | Purpose |
|---|---|---|
| `GET /api/config` | none | Client ID, domain, deadline, checkpoint time |
| `POST /auth/google` | none | Swap a Google ID token for a session cookie (and count the student) |
| `POST /auth/logout` | none | Clear the cookie |
| `GET /api/me` | optional | `{ loggedIn, answered }` |
| `GET /api/count` | counted student (anyone after the deadline) | `{ count, lastSignIn, deadlinePassed, checkpoint, forecast, officialAnswer }` |
| `POST /api/answered` | student | `{ answered: true/false }` |
| `GET /api/pace` | counted student (anyone after the deadline) | Part 1 pace curve (read-only reference data) |
| `GET /api/history` | counted student (anyone after the deadline) | Sign-ins per block for the chart |

## Settings (Render → Environment)

| Variable | Default | What it does |
|---|---|---|
| `DEADLINE` | `2026-12-13T23:59:59+05:30` | The last second that still counts; tracking closes one second later (midnight) |
| `CHECKPOINT` | `2026-12-12T23:59:59+05:30` | The moment the course's checkpoint count refers to |
| `CHECKPOINT_COUNT` | empty | The official checkpoint number, once announced |
| `OFFICIAL_ANSWER` | empty | The final official number, once released |
| `FORECAST_ENABLED` | `true` | `false` hides the forecast card |
| `CHART_ENABLED` | `true` | `false` hides the chart |
| `CHART_BUCKET_MINUTES` | `60` | One bar per N minutes (60 = one bar per hour; 360 = 6-hour blocks, IST) |
| `CHART_START` / `CHART_END` | auto | Limit the chart's time range |
| `KEEP_AWAKE` | on | `false` stops the self-ping that keeps the free instance awake |

## Run locally

```bash
cp .env.example .env   # fill GOOGLE_CLIENT_ID
npm install
node --env-file=.env server.js
```

Open http://localhost:3000. Add `http://localhost:3000` to the OAuth client's **Authorized JavaScript origins** to test sign-in locally.

## Deploy

See **[DEPLOY.md](DEPLOY.md)**.
