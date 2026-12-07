# Deploying Participation Guess Part 2 Tracker

About 20 minutes. You end up with:

| What | Name |
|---|---|
| Google Cloud project + OAuth client | `participation-guess-part2-tracker` |
| Render database | `participation-guess-part2-db` (new, free) |
| Render web service | `participation-guess-part2-tracker` |
| Site address | `https://participation-guess-part2-tracker.onrender.com` |

Part 1's Google project is not touched. Part 1's database is suspended (Part B1), with its data kept.

---

## Part A: Google sign-in (a new OAuth client)

### A1. Create a new Google Cloud project
1. Open https://console.cloud.google.com/ and sign in with the Google account you used last time.
2. Click the **project picker** at the top left (it shows your Part 1 project's name) → **New project**.
3. **Project name:** `participation-guess-part2-tracker`. Leave **Location** as it is → **Create**.
4. When the notification says it's ready, click **Select project**. Check that the picker at the top now shows the new name. Everything below happens inside this project.

### A2. Set up the consent screen
1. Open the menu (☰) → **APIs & Services → OAuth consent screen**. (Newer layout: **Google Auth Platform → Overview**.) Click **Get started**.
2. **App information**
   - **App name:** `Participation Guess Part 2 Tracker`
   - **User support email:** pick your email → **Next**
3. **Audience:** choose **External** → **Next**.
4. **Contact information:** your email → **Next**.
5. Tick **I agree to the Google API Services: User Data Policy** → **Continue** → **Create**.
6. Don't upload a logo. A logo makes Google require a verification review.
7. Leave **Data access** (scopes) alone. Sign-in only uses the basic `openid`, `email` and `profile`, which need no review.

### A3. Publish the app (important)
1. Go to **Audience** (older layout: the consent screen page).
2. Under **Publishing status** it says **Testing**. Click **Publish app** → **Confirm**.
3. It should now say **In production**. If you skip this, only listed test users can sign in, and every student gets "Access blocked".

### A4. Create the OAuth client
1. Go to **Clients** (older layout: **Credentials → + Create credentials → OAuth client ID**) → **+ Create client**.
2. **Application type:** **Web application**.
3. **Name:** `Participation Guess Part 2 Tracker (web)`.
4. **Authorized JavaScript origins** → **+ Add URI**:
   ```
   https://participation-guess-part2-tracker.onrender.com
   ```
   - Use exactly this: `https`, no trailing slash, no path.
   - Optional, for local testing: also add `http://localhost:3000`.
5. **Authorized redirect URIs:** leave empty. This site doesn't use redirects.
6. Click **Create**. Copy the **Client ID** (it ends in `.apps.googleusercontent.com`) and keep it for Part B.
7. Ignore the client secret. This site doesn't need it.

---

## Part B: Render (a new database and web service)

Render allows **only one active free Postgres database per workspace**, and Part 1's database is using that slot. So first take Part 1's database out of the way, then deploy.

### B1. Suspend Part 1's database
1. Make sure you have the Part 1 export (`p2-tracker-export.zip`) saved somewhere safe. A suspended database should keep its data, but free databases have **no backups**, and they're still deleted when they expire. So the export is your real copy.
2. In the Render dashboard, open **`p2-participation-db`** (Part 1's database) → **Settings**, scroll to the bottom → **Suspend Database** → confirm.
3. Part 1's site keeps loading, but its count area stays empty ("starting up") while its database is suspended. That's expected. Part 1 is finished.

> **If Render still refuses the new database** in B3 (a message like "you can only have one free database"), suspending isn't enough on your account. Then pick one:
> - **New workspace (keeps Part 1 fully alive):** click the workspace name at the top left → **+ New workspace** → name it `Participation Guess Part 2`, free **Hobby** plan. Do B2 and B3 there. Each workspace gets its own free database.
> - **Delete Part 1's database** (**Settings → Delete Database**). Only do this once you're sure the export is safe. It can't be undone.

### B2. Let Render see the new repo
1. **Account settings → GitHub → Configure account** (or, in a new workspace, **+ New → Blueprint → Connect GitHub**).
2. On GitHub's page, under **Repository access**, add `p2-participation-tracker-part2-tds` → **Save**.

### B3. Deploy the Blueprint
1. **+ New → Blueprint** → click **Connect** next to `23f1001027-bit/p2-participation-tracker-part2-tds`.
2. **Blueprint name:** `participation-guess-part2`. **Branch:** `main`.
3. Render reads `render.yaml` and lists two resources to create:
   - **Database** `participation-guess-part2-db` (Free, Singapore)
   - **Web service** `participation-guess-part2-tracker` (Free, Singapore)
4. Render asks for one value:
   - **GOOGLE_CLIENT_ID**: paste the Client ID from step A4.

   Everything else is automatic: `DATABASE_URL` comes from the new database, `SESSION_SECRET` and `HASH_SALT` are generated, and `DEADLINE` and `CHECKPOINT` are preset.
5. Click **Apply** (or **Deploy Blueprint**).
6. Wait about 3–5 minutes. The database is created first, then the site builds. The web service should show **Live**.

### B4. Check the address
1. Open the web service. Its address is at the top, under the name.
2. If it's exactly `https://participation-guess-part2-tracker.onrender.com`, you're done here.
3. If Render added a suffix (it does when a name is already taken anywhere on Render, e.g. `…-tracker-x7k2.onrender.com`), add that exact address to the Google client's **Authorized JavaScript origins** (step A4) too, and **Save**.

---

## Part C: Test it (5 minutes after saving Google settings)

1. `https://participation-guess-part2-tracker.onrender.com/api/config` should show your client ID and `"deadline":"2026-12-13T23:59:59+05:30"`.
2. Click **Sign in with Google** and use your `@ds.study.iitm.ac.in` account.
   - Carlos pops up, and the count goes up by 1.
   - **Undo** takes it back down.
3. A personal Gmail account should be refused.

**If sign-in fails**
- `Error 400: origin_mismatch`: the origin in A4 doesn't exactly match the address bar. Fix it, Save, and wait 5 minutes.
- `Access blocked: … has not completed the Google verification process` or "app is being tested": the app is still in **Testing**. Do A3.
- The Google button doesn't appear: check the `GOOGLE_CLIENT_ID` in Render (service → **Environment**). No spaces.

---

## Part D: During the week

Set these in the web service's **Environment** tab. Saving restarts the site, which takes about a minute.

| When | Set | What the site does |
|---|---|---|
| After the course announces the Saturday count | `CHECKPOINT_COUNT` = that number | The checkpoint card shows the official number, what this tracker had counted at that moment, and the share it caught. The **Part 1 pace** panel also shows what Part 1's pace would make of it, and the **Forecast** card appears (likely range for the final count, updated every minute). If it ever needs to go, set `FORECAST_ENABLED` = `false` |
| After the final answer is released | `OFFICIAL_ANSWER` = that number | A yellow "Official answer" box appears under the count |

## Notes
- **Type numbers only** (e.g. `420` or `1,020`). Anything else is ignored and logged in **Logs**, so a typo can't show a wrong number. Dates must look like `2026-12-13T23:59:59+05:30`.
- **Tracking includes the whole final second:** `DEADLINE` is the last second that counts, so sign-ins close at exactly midnight.
- **Free database expiry:** a free database expires 30 days after it's created (around 6 January if you create it now), well after the 13 December deadline. Export anything you want before then.
- **Staying awake:** the site pings itself every 10 minutes until 2 hours after the deadline, so it doesn't sleep.
- **Don't change `HASH_SALT`** after people sign in. Everyone would be counted again.
- Every push to `main` redeploys automatically.
