# Zero Daily

A retro cyber desktop at zero.lookit.space. **Zero Daily** is the site. **Bugillion** ("one in a bugillion", mascot: a small pixel bug) is the daily rarity game: seven prompts a day, 25 s each, same for everyone. The rarer your answer, the deeper the ring (user, root, ring 0, -1, -2, -3 = the 0day). **Exploitle** is the weekly trial: a simulated compromised machine to investigate and clean up ("the box", `data/trials/<n>.json`, gate: `node scripts/check-trial.mjs`; see EXPLOITLE.md). This week's trial is free, past ones are behind the unlock. **sus.exe** is the phish-or-legit game: 8 fictional messages a day in `data/sus/YYYY-MM-DD.json` (gate: `node scripts/check-sus.mjs`), labels stay on the Worker (`/api/sus/today`, `/api/sus/answer`); set `HIRE_URL` in `public/pure.js` to show the checkup line. The name **sudo ku** is kept for a later game.

The page is a desktop of icons; each opens a draggable window (Bugillion, Unlimited, yesterday.log, Archive, Exploitle, sus.exe, Packs, Unlock, how-to-play.txt, help.txt). Deep links: `#bugreport #bugillion #unlimited #yesterday #archive #packs #unlock #exploitle #sus #howto #help`. Finishing the 7th prompt opens the results (total, curve, dive log, bearing, the catch, share, logbook, feedback) in the Bugillion window; the logbook lives in localStorage. On a phone every window is full screen.

## Layout

- `src/logic.ts` pure logic (normalise, fuzzy match, tier from share and prior, practice tier, Stripe signature check, restore codes). Re-exports the scoring tables from `public/pure.js`.
- `public/pure.js` pure helpers the page, the Worker and the tests all import (share text, depth bars, **scoring: points, bands, depth line, streak ranks, percentile**).
- `src/index.ts` the Worker, the `DayCounter` Durable Object (SQLite, one instance per day) and the `Ledger` Durable Object (two instances of one class: `ledger` holds paid devices and restore codes, `feedback` holds suggestions and ratings).
- `public/` the page: `index.html`, `app.js` (an ES module: window manager, games, unlock window), `results.js` (the finished-dive screen and the catch lists), `wallpaper.js` (the animated desktop background, see BG.md), `pure.js`, `style.css`, `favicon.svg`, `apple-touch-icon.png`, `og.png`. Static assets only. `scripts/og.html` is the source of `og.png` (the Chrome command is in its first comment); `scripts/icon.html` is the source of `apple-touch-icon.png` (the Chrome command is in its first comment; it wraps `favicon.svg` in a page, because screenshotting the bare SVG renders it blank).
- `data/days/<YYYY-MM-DD>.json` the day files. Server-only: the Worker bundles them; they are never under `public/`.
- `scripts/gen-days.mjs` writes `src/days.gen.ts` (static imports of every day file). Wrangler runs it before `dev` and `deploy`; it fails if `data/days` is empty.
- `test/` `node --test` tests plus two tiny fixtures used only by `npm run dev` when `data/days` is empty.

## Local

    npm install
    npm test            # needs Node 22.18+ (runs the .ts logic directly)
    npm run typecheck
    npm run dev         # wrangler dev; uses the fixtures if data/days is empty

Run the Worker with fake secrets (never real ones): `npx wrangler dev --port 8881 --var STRIPE_WEBHOOK_SECRET:whsec_fake --var ADMIN_TOKEN:fake`. Add `--var PAYWALL:0` to open everything.

## Scoring (`public/pure.js`, re-exported by `src/logic.ts`)

- Points by tier: user 10, root 25, ring 0 40, ring -1 60, ring -2 85, ring -3 100. Seven prompts, so the maximum is 700. A miss, a skip or an invalid answer is 0.
- A prompt's points are locked at the tier `/api/answer` returned when the player answered. A repeat call gets that first tier and those points back, whatever the counts have become since.
- Honeypot: an answer with `"honeypot": true` in its day file (looks rare, everyone thinks of it) scores a flat 5 points whatever its tier or share, shows as `honeypot` (API: `tier:0, ringLabel:"honeypot", honeypot:true`), never takes the LAN only-you bonus, and has its own mark `¤` in the depth bars (`h` in the share-card URL). A locked score is read from the stored points, so marking an answer later changes nothing already scored. The checker allows at most 1 per prompt, only on a tier 0-2 answer, and a honeypot does not count towards "every ring is reachable".
- Memory map (`memLayout`/`memAt` in `public/pure.js`, drawn by `public/memmap.js`): on the result card and the results replay, each locked answer moves a cursor down a stylised address space by its points (0 to 700): stack, shared libs, heap, .bss/.data, .text, the null page at 250, an integer underflow into kernel space at 251, then hypervisor/VMCS, SMRAM and ME firmware. Base addresses slide with a seed from the Bugillion number (one map per day). The share text is five lines (score, depth bars with a key, kernel reached or not with the ring level, a dare, link). The `/og` card (`src/card.ts`) shows the score, ring level, a six-zone rail with the stop marker and the underflow line, and the 7 bars; `/s/<id>` is a landing page with that card and a button to today's run (`node scripts/render-cards.mjs` writes samples to `design/cards/`). Crowd marks (`● 34% stopped here`) are up to 3 real 10-point histogram buckets with 5% or more of finished players, from 100 players and 20 finished.
- The bearing (band of the day's total): 0-150 user, 151-250 root, 251-350 ring 0, 351-449 ring -1, 450-599 ring -2, 600+ ring -3 ("one in a bugillion."). Each band has a one-line tagline (`BANDS`).
- Depth line: total times ten, "-2,340 m below userland" (`depthLine`).
- Streak ranks by consecutive days played (`STREAK_RANKS`, `streakRank`): 0 n00b, 5 script kiddie, 14 pentester, 30 red teamer, 45 APT, 60 nation-state, 75 fossil, 100 0day broker, 150 ring -3. The page keeps streaks in localStorage; nothing here stores them.
- Histogram: bucket = `min(70, floor(total / 10))`, 71 buckets. Percentile = whole percent of finished players in buckets below yours (`percentile`), so the best score in a field of 20 reads 95%.

## API

All JSON. A `device` is the page's random id: 8 to 64 characters of letters, digits, `-` and `_` (a UUID fits, and Stripe accepts it as `client_reference_id`).

- `GET /api/today` gives `{day, number, prompts:[{id,text}], players, marks}`; `text` is only a placeholder ("This page is out of date. Reload ..."): today's real texts come from `POST /api/start` (see BOARD.md) (`marks`: `[{points, pct}]`, where finished players stopped; empty below 100 players or 20 finished). Today's UTC file, else the latest file on or before today, else the earliest. `players` is the number of distinct devices with a counted answer that day.
- `POST /api/trial/hint` takes `{device, trial, objective, k}` and returns hint k (hints are not in `GET /api/trial`, which has `hintCount`); `POST /api/trial/start` marks the first action of the week's trial. Both feed the Exploitle board (BOARD.md, section 7).
- `POST /api/start` takes `{day, promptId, device}` and starts that device's server clock for today's prompt (first start wins). It needs every earlier prompt locked (`409` otherwise) and replies `{id, text, plain?, credit?, left, limit}` (`left` in ms). A daily guess later than 25 s + 5 s after its start locks as a miss (the normal miss reply); a guess with no start gets `400 {error:"start the prompt first"}` and locks nothing.
- `POST /api/answer` takes `{day, promptId, guess, device}` or, for a timeout or skip, `{day, promptId, device, miss:true}` (no `guess`). The reply that first locks a miss for a device also carries `could`: 3 answers `{name, blurb}` (lowest curated tier, no honeypot). A repeat or a rejected guess never carries it.
  - Valid guess: `{valid:true, name, tier, ringLabel, blurb, share, points, repeat, players}`. `share` is `null` until 100 answers are counted for the prompt. `repeat` is true when this device had already locked the prompt (its first name, tier and points come back).
  - Unrecognised guess: `{valid:false}`. Nothing is locked, so the player may try again until the timer ends (the page flashes "permission denied", keeps the input focused and remembers the last 3 rejected attempts per prompt); on timeout the page sends `miss:true`. An accepted answer locks the prompt.
  - Miss on a free prompt: `{valid:false, miss:true, points:0, repeat:false, players}`. The prompt is locked at 0 points with an empty answer; it counts toward no answer. A later guess for it returns `{valid:false, miss:true, points:0, repeat:true, players}`. A miss for a prompt already answered returns that answer.
  - `400` bad body, wrong day or unknown prompt.
- `GET /api/catch?day=YYYY-MM-DD&device=` is the finished-dive screen.
  - `day` = the serving day (today): free, and `403 {error:"finish all 7 prompts first"}` until the device has locked all 7. With the Turnstile gate on, `403 {error:"verify"}` first until the device has passed `POST /api/verify` that day (the page runs the widget and retries).
  - A finished past day: `402 {error:"unlock required"}` unless the device is entitled (or `PAYWALL` is `"0"`). An entitled device that did not play that day gets the lists with `finished:false`, `total`, `band`, `depth`, `percentile` all `null` and every `mine` `null`.
  - `403` for a day that is not over, `404` for an unknown day, `400` for a bad device.
  - Response:

        {day, number, players, done, finished,
         total, band:{name, tag}, depth, percentile,   // null until finished
         hist:[71 counts],                              // finished players per 10-point bucket
         prompts:[{id, text, points,
                   mine:{name, tier, ringLabel, points, others}|null,   // others = other players who chose it; null for a miss
                   answers:[{name, tier, ringLabel, points, n, own?, blurb?, source?}]}]}  // every curated answer, n desc

    `blurb` and `source` come only on the 0day and on the player's own answer. `own` marks the player's answer. Tiers in `answers` are what an answer is worth now, by the same rule that scored the live answers (`tierFor`: the deeper of the curated tier and the share tier below 100 counted answers, the share from 100; an answer nobody chose keeps its curated tier); the player's own answer shows the tier it was locked at. Lists hold at most 120 answers per prompt.
- `GET /api/reveal?day=YYYY-MM-DD&device=` gives `{day, number, players, prompts:[{id, text, gem, top}]}`. `403` for today and for the day `/api/today` is serving, `404` for unknown days. Locked (see paywall): `402 {error:"unlock required"}`; for yesterday (UTC) the 402 body also carries `{day, number, players, prompts:[{id,text}]}` as a teaser. Never answers.
- `GET /api/archive?device=` lists finished days: `{days:[{day, number, locked}]}`. `GET /api/archive?day=&device=` gives that day's prompt texts (no answers); `402` when locked. Same 403/404 rules as reveal.
- `POST /api/practice` takes `{day, promptId, guess, device}`, or `miss:true` in place of `guess` for a skip (gives `{valid:false, miss:true, could}`), for finished days only (`403` for today, the serving day and future days; `402` when locked). Gives `{valid, name, tier, ringLabel, blurb, practice:true}`. It reads the counts and never writes them. Progress is kept in the browser only.
- `GET /api/config` gives `{paywall:boolean, payUnlock:string|null, contact:string|null, turnstile:string|null}`. `turnstile` is the `TURNSTILE_SITE_KEY` var, only while the gate is on. `payUnlock` is the `PAY_UNLOCK` var, only if it starts with `https://`. `contact` is `CONTACT_EMAIL` when set. The paywall fails closed: `paywall` is `false` only when `PAYWALL` is exactly `"0"`.
- `POST /api/verify` takes `{device, token}` (a Turnstile token, at most 2048 chars). With the gate on it checks the token with Cloudflare's siteverify (sending `CF-Connecting-IP` as `remoteip`) and marks the device verified in today's `DayCounter` (`verified` table): `200 {ok:true}`, `403` failed check, `503` Cloudflare unreachable, `400` bad body. With the gate off it answers `200` and does nothing.
- `POST /api/stripe` is the Stripe webhook (Stripe calls it, the page never does). Needs a valid `Stripe-Signature` (400 otherwise, 503 while `STRIPE_WEBHOOK_SECRET` is unset). Unlocks on `checkout.session.completed` and `checkout.session.async_payment_succeeded` when the session is `paid`, the event is live mode (`livemode:true`; test events are ignored unless the local-only var `STRIPE_TEST` is `"1"`) and, when `PAY_UNLOCK_ID` is set, comes from that Payment Link. `400` for a signed event with no `data.object` (a Thin destination: the Worker needs the Snapshot payload). Answers `200 {ok:true}` for everything else, so Stripe never retries an event we ignore.
- `GET /api/unlock?device=&session=` gives `{unlocked:boolean, code?}`. `session` is the `cs_...` id from the `?unlocked=` redirect. The buyer's `session` id is proof of purchase: a device that presents a paid session is linked to its unlock (the 5-device rule applies) and gets the `code`, even if it is not the device id Stripe saw (blocked storage, a payment method that returns in another browser). Without a matching `session` there is never a code. Poll it a few times after the redirect: the webhook can land after the buyer.
- `POST /api/restore` takes `{device, code}` and links the device to the code (case, spaces and dashes in the code are ignored). `200 {unlocked:true}`; `404` unknown or malformed code; `400` bad device. A code holds 5 devices; the sixth replaces the oldest link, so a lost phone never locks the buyer out.
- `POST /api/suggest` takes `{device, text}` (3 to 200 characters, control characters become spaces). One per device per UTC day: `200 {ok:true}`, `429 {error:"one idea per day"}`, `400`. Feedback lives in its own Ledger instance with a day cap of 5,000 writes (suggest and rate together): past it, `429`.
- `POST /api/rate` takes `{device, day, stars}` (integer 1 to 5; `day` must be today or a finished day). One per device per day, a later post replaces. `200 {ok:true}`, `404` unknown day, `429` past the day cap, `400`.
- `POST /api/claim` takes `{day, prompt, text, handle?, device, token?}`: a player sends in a rejected answer as a 0-day. `day` must be the serving day; `text` 1 to 100 characters (stored capped at 60); `handle` follows the LAN nickname rules. `token` (Turnstile) is required while the gate is on. `200 {ok:true}` (also for a text already on the list, which is not stored), `403 {error:"only a missed prompt can be claimed"}` unless this device locked the prompt as a miss, `409 {error:"already submitted for this prompt"}` (one claim per prompt per device per day), `429` (10 claims per address per day, or the 2,000-a-day cap), `403`/`503` Turnstile, `400`. No score ever changes.
- `POST /api/idea` takes `{device, idea, examples?, handle?, token?}` (bugreport.exe): `idea` 3 to 100 characters, up to 3 `examples` of 40, an optional handle; `token` (Turnstile) is required while the gate is on. `200 {ok:true}`, `429` (3 per device per UTC day, or the 1,000-a-day cap), `400`, `403`/`503` Turnstile.
- `GET /api/admin/ideas?before=<id>` (same bearer token rules) gives `{ideas:[{id, day, at, idea, examples, handle}]}`, 200 newest first.
- `GET /api/admin/misses?day=YYYY-MM-DD` (same bearer token; `404` while `ADMIN_TOKEN` is unset, `401` wrong token) gives `{day, prompts:[{id, text, misses:[{text, ips, count, first}] (100, sent from the most addresses first), claims:[{text, handle, at}] (100, oldest first)}]}`.
- `GET /api/admin` with `Authorization: Bearer <ADMIN_TOKEN>` gives `{unlocks, suggestions:[{id, at, day, text}] (200, newest first), ratings:[{day, n, avg}]}`. `?before=<id>` pages back through the suggestions. `?session=cs_...` (the id is in the Stripe dashboard) adds `lookup:{code, at, devices}` or `lookup:null`, for support requests. `401` wrong token, `404` while `ADMIN_TOKEN` is unset.

### Where it lives

- `Inbox` (one instance per day for misses and claims plus one for ideas, tag `v4`, `src/inbox.ts` over `src/inbox-logic.ts`): `miss(day, prompt, text, n, first)` is the miss log (every off-list `/api/answer` guess, normalised, capped at 60 characters; a device counts once per text and adds at most 3 texts per prompt per day), `miss_dev` enforces that, `claims` holds 0-day claims, `ideas` the filed prompts, `cap` the per-day write caps (20,000 misses, 2,000 claims, 1,000 ideas), `ip_cap` the per-address daily caps (60 misses, 10 claims, 5 ideas), `miss_ip` which addresses sent each miss, and `salt`. Addresses are stored as a hash salted per instance and day; an alarm at the next 00:00 UTC deletes the salt, `ip_cap` and `miss_ip` for finished days, keeping per-miss address counts in `miss_past`. IPv6 counts by /48.
- `DayCounter` (per day): `seen` (one locked answer per prompt and device, an empty answer for a miss), `counts`, `devices` and `meta` (players, done), plus `lock` (tier and points per prompt and device), `dev` (running `total` and `n` per device) and `hist` (finished players per bucket). Each lock adds to the device's row; the 7th files the total in `hist` and bumps `done`. Every step is a primary-key read or write, no `COUNT(*)` on a hot path. All tables are created in the constructor, so no migration tag.
- A device with answers in `seen` but no `dev` row played before this code shipped. Its answers are locked once, lazily, at the current tiers, the first time it plays or asks for its catch (7 primary-key lookups; a device that never played writes nothing).
- `Ledger` (one class, tag `v2`; two instances so feedback traffic cannot queue behind paid unlocks): `idFromName("ledger")` has `unlocks(code, session, at)` and `devices(device, code, at)`; `idFromName("feedback")` has `suggestions`, `ratings` and `fbcap` (the day cap). No new class or migration for the second instance.

## 0-day desk (missing answers)

Off-list answers are logged, and a player can send one in from the results screen ("submit as 0-day"). To review and accept them, with `ADMIN_TOKEN` set on the Worker (`npx wrangler secret put ADMIN_TOKEN`) and, in your own shell, `ZD_URL` (the site address) and `ADMIN_TOKEN` (the same value):

    node scripts/zeroday.mjs list 2026-12-05
    node scripts/zeroday.mjs ideas
    node scripts/zeroday.mjs stats 14
    node scripts/zeroday.mjs accept 2026-12-05 p1 "Answer name" --tier 3 --credit Sam --blurb "One short sentence." --source https://...

A prompt in a day file may carry `"credit": "<handle>"` (whoever filed it through bugreport.exe); the game shows "prompt by <handle>" under it. The checker validates it like an answer credit.

A prompt may also carry `"plain": "<one line>"`: up to 110 characters, shown small and grey under the prompt while it is being played, for wording a first-year student may not know. The checker rejects a line that contains any name or alias of that prompt's answers (whole words, any case).

`accept` appends the answer (with `"credit"`, shown as "0-day by Sam") to the day file only if the checker passes, with no aliases (add them by hand). Commit and deploy to publish it. Scores already given never change.

## LAN party modes

`lan.exe` rooms run on one finished day; the host picks the mode in the lobby (`{t:"start", day, mode}`).

- **classic**: everyone answers each prompt on a shared 25 s clock; the host presses next.
- **panic** (`src/panic-logic.ts`): players hold one token in join order. Each prompt is a round with a hidden watchdog, a random 10 to 30 s fuse the Worker picks and never sends. A listed answer not yet used this round scores its tier's points (no only-you bonus) and passes the token to the next connected player; a tier 4 or 5 answer adds 3 s. Anything else is "permission denied". When the fuse fires, the holder takes a kernel panic, the round ends, and after an 8 s reveal the next prompt starts by itself, the token starting after whoever panicked. A holder who disconnects has 3 s to come back, then the token moves to the next connected player (it stays if nobody else is connected); a kicked holder's token moves on. Final order: points, fewer panics, join order.

## Money (Krillion style: today free, everything else behind one $5 unlock; packs included; no ads, ever)

One paid thing is built: a $5 one-time Stripe Payment Link. Today's dive and today's catch are free. With `PAYWALL` anything but `"0"` (`"1"` in `wrangler.jsonc`; a missing or mistyped var also locks) everything outside today needs it: Unlimited (`/api/practice`), the archive, yesterday.log's answers, every past day's reveal or catch, and past Exploitle trials (`/api/trial?n=`; this week's trial is free). `PAYWALL` = `"0"` opens everything (testing). Root and Founder are dropped for now; Packs is a "coming soon" window with no buy button.

How an unlock flows:

1. The page opens `PAY_UNLOCK + "?client_reference_id=" + device`. Stripe accepts letters, digits, `-` and `_` up to 200 characters there, and the device id uses only those. An invalid value is silently dropped by Stripe, which is one reason the Worker treats the buyer's session id as proof of purchase and links any device that presents it.
2. After payment Stripe redirects to `https://zero.lookit.space/?unlocked={CHECKOUT_SESSION_ID}` and sends `checkout.session.completed` to `/api/stripe`.
3. The Worker (live-mode events only) verifies `Stripe-Signature` (HMAC-SHA256 over `t.payload` with `crypto.subtle`, any one `v1` may match, `v0` ignored, 300 s tolerance), checks `payment_status` is `paid` (and `payment_link` equals `PAY_UNLOCK_ID` when that var is set), makes one random 10-character restore code per session (idempotent on the session id) and links `client_reference_id` (the device) to it.
4. The page calls `/api/unlock?device=&session=` until it says `unlocked`, shows the code ("write this down"), and `/api/restore` links up to 5 devices to a code. The session id is kept in localStorage until the code has been shown, so a reload before the webhook lands loses nothing. There is no email restore yet (`// ponytail:`).

Ads: never (owner ruling 2026-11-28).

## Deploy (the owner runs this)

Run once, in this folder (the one holding `wrangler.jsonc`, `public/` and `src/index.ts`).

1. Install Wrangler 4:

       npm install

2. Log in to the Cloudflare account that holds the lookit.space zone (opens a browser), and confirm it:

       npx wrangler login
       npx wrangler whoami

3. Deploy:

       npx wrangler deploy

   No dashboard step and no manual DNS step. With `custom_domain: true`, deploy creates the zero.lookit.space DNS record and certificate itself, because lookit.space is an active zone on the same account. It fails only if zero.lookit.space already has a CNAME record. If so, delete that record in the dashboard (lookit.space, DNS, Records), then rerun `npx wrangler deploy`.

   **Migrations.** Wave 4 adds tag `v4` with `new_sqlite_classes: ["Inbox"]`, applied by `wrangler deploy` like the earlier tags. The first deploy applied tag `v1` (`DayCounter`). This release adds tag `v2` with `new_sqlite_classes: ["Ledger"]`, applied by the same `wrangler deploy`. Never edit a tag that has been applied; add a new tag for each later change. Nothing else needs migrating: the new `DayCounter` tables are created in its constructor, and players who answered before this deploy are backfilled lazily.

4. Check: open https://zero.lookit.space/ (serves `./public`) and https://zero.lookit.space/api/today (hits the Worker). `curl https://zero.lookit.space/api/config` should show `"paywall":true`.

### Stripe setup (dashboard)

Docs checked (2026-11-28): Context7 `/websites/stripe` for the first pass (payment-links/url-parameters, payment-links/post-payment, webhooks, workbench/event-destinations); then WebFetch of docs.stripe.com/webhooks and docs.stripe.com/checkout/fulfillment.md for the steps below, after Context7's monthly quota ran out. Dashboard labels move around, so if a label differs, the linked page is the source.

5. Create the Payment Link ([docs.stripe.com/payment-links](https://docs.stripe.com/payment-links); the steps below follow docs.stripe.com/payment-links/post-payment):
   1. Dashboard, [Payment Links](https://dashboard.stripe.com/payment-links), **+ New**.
   2. Add a product: name "Zero Daily unlock", a **one-time** price of $5.00 USD.
   3. Redirect after payment (docs.stripe.com/checkout/fulfillment, "Configure a landing page URL", Payment Links created in the Dashboard): go to the **After Payment** tab, select **Don't show confirmation page**, and enter `https://zero.lookit.space/?unlocked={CHECKOUT_SESSION_ID}`. Stripe replaces the placeholder with the session id. (Per the same page, Checkout waits up to 10 seconds for the webhook to answer before redirecting, so the code is usually ready when the buyer lands.)
   4. **Create link.** Copy the URL (`https://buy.stripe.com/...`). It is public, so it can be committed.
   5. Copy the link's id (`plink_...`, shown on the link's page) if you want the webhook to ignore other products on the same Stripe account.
6. Set the vars in `wrangler.jsonc` under `vars`, next to `PAYWALL`, and redeploy (`wrangler deploy` deletes dashboard-only vars unless `keep_vars` is true):

       "PAY_UNLOCK": "https://buy.stripe.com/...",
       "PAY_UNLOCK_ID": "plink_...",          // optional but recommended: the webhook then only honours this link
       "CONTACT_EMAIL": "you@example.com"      // optional: shows a contact line in help.txt

   Without `PAY_UNLOCK_ID`, any paid Checkout Session on the account unlocks (the webhook sees every Checkout Session, not only this link's).
7. Create the webhook endpoint (docs.stripe.com/webhooks, "Create an event destination", Dashboard tab):
   1. Open the **Webhooks** tab in Workbench (dashboard.stripe.com/webhooks), click **Create an event destination**.
   2. Select **Your account**.
   3. Payload format: choose **Snapshot**, then pick the API version (the default is fine). The dashboard recommends Thin; do not take it. The Worker reads `data.object`, which thin events do not carry, so with Thin a paid buyer would never be unlocked (the Worker answers 400 and Stripe's Event deliveries tab shows the failures).
   4. Select the two events `checkout.session.completed` and `checkout.session.async_payment_succeeded` (the fulfilment guide handles both; the second covers delayed payment methods such as bank debit, if you ever enable them for the link).
   5. Select **Continue**, then **Webhook endpoint** as the destination type, **Continue**, and enter the endpoint URL `https://zero.lookit.space/api/stripe`.
   6. On the webhook settings page click **Reveal secret** and copy the `whsec_...` signing secret for the next step. Test mode and live mode have separate destinations and separate secrets; the Worker only unlocks on live-mode events, so make the live one.
8. Set the two secrets (each prompts for the value; never put them in `wrangler.jsonc` or commit them):

       npx wrangler secret put STRIPE_WEBHOOK_SECRET    # the whsec_... from step 7
       npx wrangler secret put ADMIN_TOKEN              # any long random string; it is the bearer token for /api/admin

   The Worker must exist first, so run these after step 3. Until `STRIPE_WEBHOOK_SECRET` is set, `/api/stripe` answers 503 and Stripe retries.
9. Test locally, never on the live site (a test `whsec_` or test link on production would let any visitor unlock with card 4242 4242 4242 4242). Per docs.stripe.com/checkout/fulfillment, "Test your event handler locally" (needs Stripe CLI v1.51.0 or later):

       npx wrangler dev --port 8787 --var STRIPE_WEBHOOK_SECRET:<the whsec_ that stripe listen prints> --var STRIPE_TEST:1 --var PAY_UNLOCK:<a test-mode Payment Link>
       stripe listen --all-snapshot --forward-to localhost:8787/api/stripe

   Give the test link the redirect `http://localhost:8787/?unlocked={CHECKOUT_SESSION_ID}` (the docs do not say whether the dashboard accepts a localhost URL; if it refuses, skip the redirect and read the result from `stripe listen` and `GET /api/admin`), pay with card `4242 4242 4242 4242`, any future expiry, any CVC, any postal code, and watch `stripe listen` forward `checkout.session.completed`. `STRIPE_TEST` is only for local `--var`; never put it in `wrangler.jsonc`. After going live, make one real $5 payment (refund it from the dashboard) and check `GET /api/admin` (`unlocks` goes up by one). A delivery that shows 200 in Stripe but leaves `unlocks` unchanged means the destination is Thin, the event is test mode, or `PAY_UNLOCK_ID` does not match the link. Stripe retries a failed delivery with a new signature and timestamp, and the Worker is idempotent on the session id, so a retry never makes a second code.

   Support: a buyer who lost their code can send you the `cs_...` checkout session id (or you find it in the Stripe dashboard from their receipt): `GET /api/admin?session=cs_...` gives their code, so you can send it back.

`GET https://zero.lookit.space/api/admin` (header `Authorization: Bearer <ADMIN_TOKEN>`) is the only way to read suggestions and ratings.

Docs checked for the Cloudflare side: Context7 `/cloudflare/cloudflare-docs` (custom `build` command, Durable Object SQLite API, static assets config); the vars note comes from the installed wrangler schema: `wrangler deploy` deletes dashboard-only vars unless `keep_vars` is true (wrangler 4.169).

## Turnstile (the answer-list gate; the owner runs this)

Without a pass, any made-up device id could post 7 misses and read today's whole core dump. With both keys set, `/api/catch` for today returns `403 {error:"verify"}` until the device passes Turnstile once that day. With either key missing the gate is off and nothing changes, so deploying first is safe.

1. Cloudflare dashboard > Turnstile > Add widget. Hostname `zero.lookit.space`, mode Managed. Copy the site key and the secret key.
2. Put the site key in `wrangler.jsonc` under `vars` as `"TURNSTILE_SITE_KEY": "<site key>"`.
3. Store the secret: `npx wrangler secret put TURNSTILE_SECRET`
4. `npm run deploy`

Docs used: https://developers.cloudflare.com/turnstile/get-started/server-side-validation/ (siteverify, 300 s single-use tokens) and https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/ (explicit render, `appearance: "interaction-only"`).

## Known shortcuts (marked `// ponytail:` in the code)

- No Turnstile and no rate limit on `/api/answer`, so it is an oracle for valid answers.
- The 25 s timer is client-side only; the server accepts late answers.
- Fuzzy matching allows 1 typo at 5+ characters and 2 at 9+, measured on the shorter of guess and answer. A fuzzy match must start with the same letter and carry the same digits, so a different number or first letter is never a typo.
- Below 100 counted answers a prompt takes the deeper of the curated tier and the share tier, so early players never demote a rare answer. From 100 answers the share decides (owner ruling, 2026-11-27).
- Only `payment_status` `paid` unlocks, on `checkout.session.completed` or `checkout.session.async_payment_succeeded`. A 100%-off promotion code completes as `no_payment_required` and does not unlock; Stripe's own guide fulfils on anything but `unpaid`, so change `src/index.ts` if you plan giveaways.
- A throwaway device id can post `miss:true` for the 7 prompts and then read today's whole catch (every answer, its tier and the 0day), the same ceiling as the `/api/answer` oracle. Its all-miss dive stays out of the curve and the percentile (a device needs a counted answer to be filed), The Turnstile gate closes that leak once both keys are set; while they are unset it stays open. A per-IP limit on `/api/answer` and `/api/catch` is still missing.
- The feedback day cap (5,000 writes) is global, not per IP.
- One global `Ledger` object serialises every entitlement lookup; shard by device hash if it ever shows.
- No email restore: a restore code on 5 devices (the sixth replaces the oldest) or the buyer's checkout session id are the only ways to move an unlock; the owner can look a session up in `/api/admin`.
- `/api/admin` scans the ratings table; fine for an owner-only page.
- `data/days/` holds every future answer, so keep this repository private (or gitignore that folder) until the days are played.

## Credits

Blurbs are short summaries of MITRE ATT&CK, Wikipedia, IANA, GTFOBins, Malpedia and CISA pages, each linked in its `source` field.

## Content

The daily content is private. Run locally with `ZD_FIXTURE=1 npm run dev`, which uses `test/fixture-day*.json`.

License: MIT (code only; the daily content is not included).
