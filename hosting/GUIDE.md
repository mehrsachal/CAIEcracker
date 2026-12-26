# How CAIE Cracker reaches students

| | Test site (staging) | Live |
|---|---|---|
| Address | caiecracker-staging.pages.dev, behind a password | caiecracker-app.pages.dev, main page at caiecracker.pages.dev |
| Git branch | `main` | `live` |
| Database | CAIE Cracker Staging, made-up students | CAIE Cracker |

**Every update takes the same path.** Change goes to `main` → Cloudflare and Supabase put it on staging → it is tried there → Actions > **Release to live** > type LIVE → Cloudflare and Supabase do the same on live. Nobody pushes to `live` by hand: only the Release to live button moves it, because whatever is on `live` reaches students and a free private repo can't lock a branch.

## Rules for whoever writes the code
1. **Database changes are files** in `supabase/migrations/`, named `YYYYMMDDHHMMSS_what_it_does.sql`, later than every file there. Never change a file that has run, and never run structure changes on either database by hand: Supabase stops releasing when its history and the files differ.
2. **Add first, remove later.** The site and the database go live within minutes of each other, in either order. A release may add tables, columns and functions; remove or rename the old ones only in a later release, once nothing uses them.
3. **Going back.** Site: run Release to live with the earlier commit, or press Rollback on that deployment in Cloudflare. Database: it never goes back by itself, so write a new file that undoes the change. The free plan has no backups, so copy a table before a change that rewrites its rows.
4. **Server functions** live in `supabase/functions/` and are named in `supabase/config.toml`. Addresses come from `hosting/site.config.json`; run `node hosting/sync.mjs` after changing it.
5. **Secrets** (Stripe, Safepay, OpenRouter) are typed in Admin on each site. Staging gets Stripe test, Safepay sandbox and its own OpenRouter key with a limit of about $1, never a live key, and never live data or real scans: its password covers the site, not its database address. Nothing secret goes in the code, in GitHub or in chat.
6. **Students never clear anything.** Open tabs check for a new version and load it only on a quiet tab, never in a quiz, drill, duel, checkout or form. The last two versions' code files stay up, so nothing breaks before that.
7. **The Android app shows the live site**, so ordinary updates need no new app. Build one (Actions > **Build the Android app**, from `main`, then release) only when its address, icon, name or Android rules change. Tick "must update" only if older apps stop working: they then show an "Update the app" bar.

## Staging sleeps
Supabase pauses a free database after about a week without use. The site then says it can't connect. Open the project in Supabase and press Restore; nothing is lost. If a release to staging ran while it slept, push again or re-run it.

## Moving to a domain
1. Add the domain to the two Cloudflare projects (Custom domains).
2. In `hosting/site.config.json` put the new addresses, and move the old one into `oldAddresses`; run `node hosting/sync.mjs`; release.
3. Supabase > Authentication > URL Configuration: add the new address, then make it the Site URL.
4. Admin > Settings > App address: the new address.
5. Build the Android app with "must update" ticked, and release.
Students sign in once more at the new address. Payment webhooks don't change.
