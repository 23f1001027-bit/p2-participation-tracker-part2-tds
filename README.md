# Participation Guess Part 2 Tracker

Live at **https://participation-guess-part2-tracker.onrender.com** (once deployed).

A student-made site for TDS Project 2 **Participation Guess 2**:

> How many students with @ds.study.iitm.ac.in emails will answer THIS question by the end of Sunday, 13 December 2026 (India time)?

Students answer in the Telegram bot, then sign in here with their `@ds.study.iitm.ac.in` Google account to be counted (they can undo it). Anyone can see the live count. It is a floor, not the answer: last time this kind of tracker caught about half of the players.

## What's new in Part 2

- **Unique visitors.** Besides the voluntary sign-in count, the page shows how many unique browsers have opened it, and what share of them signed in. It uses a random ID cookie: no IP address, email or fingerprinting is stored, and bots that don't run JavaScript aren't counted.
- **Saturday checkpoint card.** The course announces the real count at the end of Saturday 12 December. Once you set `CHECKPOINT_COUNT`, the card shows that number next to what this tracker had counted at the same moment, and the share of players it caught. It doesn't turn that into a single "estimate", so students still make their own guesses (copied guesses don't cancel out).
- **Lessons from Part I.** A "Kind reminder" box and a row of medallions with the numbers from the course's write-up (606 answered, 401 median guess, ~47% tracked, and so on).
- **Official answer by setting.** Set `OFFICIAL_ANSWER` and a yellow box appears under the count, with no code change.
- **Tracking runs until the question closes**, 11:59:59 p.m. IST on Sunday 13 December.
- **New look:** a bold, minimal poster style (cream, ink, sun yellow and poster red). Carlos the site doggo is back in the hero, and you can pat him.
- **Live activity chart** with a Sign-ins / Visitors switch. It refreshes every minute.
- **Its own database** in its own Render workspace. Part 1 is untouched.

## How it works

- **Sign-in:** Google Identity Services. The server checks the ID token's signature, audience, `email_verified`, `hd` claim and email suffix.
- **Privacy:** emails and names are never stored. Each student is `HMAC-SHA256(HASH_SALT, email)` plus the time they were counted. The API exposes only totals.
- **Visitors:** the page POSTs to `/api/view` once per load. The browser gets a random `p2b_visitor` cookie (1 year), and the server stores `HMAC-SHA256(HASH_SALT, 'visitor:' + id)` plus a time. To stop inflation by clearing cookies, one IP may create at most `VISITOR_NEW_PER_IP_HOUR` new IDs an hour (kept in memory only). It stops counting at the deadline.
- **Sessions:** an HMAC-signed, `HttpOnly` cookie (7 days). No server-side session store.
- **Storage:** Postgres when `DATABASE_URL` is set, otherwise `./data.json` (local development).
- **Deadline:** after `DEADLINE`, sign-in and changes are refused by the server, and the page hides every sign-in control.

| Endpoint | Auth | Purpose |
|---|---|---|
| `GET /api/config` | none | Client ID, domain, deadline, checkpoint time |
| `POST /auth/google` | none | Swap a Google ID token for a session cookie (and count the student) |
| `POST /auth/logout` | none | Clear the cookie |
| `GET /api/me` | optional | `{ loggedIn, answered }` |
| `GET /api/count` | none | `{ count, views, lastSignIn, deadlinePassed, checkpoint, officialAnswer }` |
| `POST /api/answered` | student | `{ answered: true/false }` |
| `POST /api/view` | none | Count this browser once as a unique visitor |
| `GET /api/history` | none | Sign-ins (`n`) and new visitors (`v`) per block for the chart |

## Settings (Render → Environment)

| Variable | Default | What it does |
|---|---|---|
| `DEADLINE` | `2026-12-13T23:59:59+05:30` | When tracking stops |
| `CHECKPOINT` | `2026-12-12T23:59:59+05:30` | The moment the course's checkpoint count refers to |
| `CHECKPOINT_COUNT` | empty | The official checkpoint number, once announced |
| `OFFICIAL_ANSWER` | empty | The final official number, once released |
| `CHART_ENABLED` | `true` | `false` hides the chart |
| `CHART_BUCKET_MINUTES` | `360` | One bar per N minutes (360 = four 6-hour blocks a day, IST) |
| `CHART_START` / `CHART_END` | auto | Limit the chart's time range |
| `VISITOR_NEW_PER_IP_HOUR` | `30` | New unique visitors one IP address can add per hour |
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
