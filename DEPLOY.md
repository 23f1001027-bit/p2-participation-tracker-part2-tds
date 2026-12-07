# Deploying Part II to Render

About 10 minutes. You can reuse everything from Part I: the same Google OAuth client and the same Render database.

## 1. Google sign-in: add the new site to your existing OAuth client

You don't need a new Google project or a new client.

1. Open https://console.cloud.google.com/ and pick the project you made for Part I.
2. Go to **APIs & Services → Credentials** (in the newer layout: **Google Auth Platform → Clients**) and open the Part I **Web application** client.
3. Copy its **Client ID** (`…apps.googleusercontent.com`). You'll paste it into Render in step 2.
4. Leave this tab open. In step 3 you'll add the new site's address under **Authorized JavaScript origins**.

Check **OAuth consent screen → Audience**: the app should still be **In production**. If it's in *Testing*, only listed test users can sign in.

> Want a separate client instead? **Create credentials → OAuth client ID → Web application**, leave the origins empty for now, and copy the new Client ID. Everything else below is the same.

## 2. Create the Render service (Blueprint)

1. In Render, make sure it can see the new repo: **Account settings → GitHub → Configure**, and add `p2-participation-tracker-part2-tds` to the repositories Render may access.
2. Open your **Part I database** (`p2-participation-db`) → **Info** → **Connections**, and copy the **Internal Database URL**.
   - Render's free plan allows only one free database per workspace. Part II stores everything in its own tables (named `p2b_…`), so sharing is safe and Part I's data is untouched.
3. **New + → Blueprint** → pick `23f1001027-bit/p2-participation-tracker-part2-tds` → branch `main`.
4. Render plans one free web service, `p2-participation-tracker-part2`, and asks for two values:
   - **GOOGLE_CLIENT_ID**: the Client ID from step 1
   - **DATABASE_URL**: the Internal Database URL from step 2

   `SESSION_SECRET` and `HASH_SALT` are generated for you. `DEADLINE` and `CHECKPOINT` are already set.
5. Click **Apply** and wait for **Live**. You get a URL like `https://p2-participation-tracker-part2.onrender.com`.

## 3. Connect Google to the new URL

1. Back in the Google tab, under **Authorized JavaScript origins**, click **Add URI** and paste the exact Render URL, e.g. `https://p2-participation-tracker-part2.onrender.com`. Use no trailing slash and no path.
2. Keep the Part I origin there too, so the old site keeps working.
3. Save. It can take 5 minutes, occasionally longer.

## 4. Test it

- Open the site and sign in with a `@ds.study.iitm.ac.in` account. Carlos should pop up and the count should go up by 1. Undo should bring it back down.
- A personal Gmail account should be refused.
- https://your-url/api/config should show `"deadline":"2026-12-13T23:59:59+05:30"`.

## 5. During the week: the checkpoint and the answer

Set these under the service's **Environment** tab when the numbers come out. Saving restarts the site, which takes about a minute, and nothing else changes.

| When | Set | What the site does |
|---|---|---|
| After the course announces the Saturday count | `CHECKPOINT_COUNT` = that number | The checkpoint card shows the official number, what this tracker had counted at that moment, and the share of players it caught |
| After the final answer is released | `OFFICIAL_ANSWER` = that number | A yellow "Official answer" box appears under the count |

## Notes

- **Staying awake:** the server pings itself every 10 minutes, so the free instance doesn't sleep. It stops 2 hours after the deadline. Free web services share 750 instance hours a month per workspace. Part I has stopped pinging and sleeps, so there's plenty for both.
- **The free database expires 30 days after it was created** (Part I's, so early January). That's after the 13 December deadline, but export anything you want to keep before then.
- **Don't change `HASH_SALT`** after people sign in, or everyone would be counted again.
- `Error 400: origin_mismatch` in the Google popup means the origin in step 3 doesn't exactly match the address bar.
- Every push to `main` redeploys automatically.
