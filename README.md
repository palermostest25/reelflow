# Reelflow

**A self-hosted publishing desk for Instagram, YouTube, TikTok, and Multicam DJ edits.**

Built for TRADES, the DJ duo; configurable for any artist, creator, or business. Reelflow imports the connected account's recent captions and available engagement rather than imposing a generic brand voice.

Start with [Docker deployment](#run-it-one-container-one-compose-file), follow the [exact Meta setup](#first-time-setup-meta-and-instagram), then complete [live acceptance and operations](#finish-setup-and-verify-unattended-operation).

## What it does

- Watches a read-only footage folder, including a TrueNAS dataset or mounted share. Also accepts browser uploads.
- Waits for files to settle, deduplicates by SHA-256 and identical-audio detection, validates video, prepares H.264/AAC MP4s and previews in the source aspect ratio, up to 1920 pixels on the longest side. Landscape stays landscape and portrait stays portrait, without added black bars or crops. Original footage stays untouched.
- Picks a Reel cover from seven sampled frames using exposure and detail, with an optional colour preference. Review the chosen frame or scrub to your own frame in the Footage library.
- Writes one- or two-sentence captions from three silent video frames, account context, operator notes, and up to 30 previous captions with available engagement counts. Supports **OpenRouter** (OAuth PKCE or API key) and **custom OpenAI-compatible endpoints** such as **CLIProxyAPI** or local servers, with a live searchable model picker.
- Dedicated sidebar & mobile tabs for **Instagram**, **YouTube**, and **TikTok** with matching queue, review, scheduled, history, and **Post now…** multi-platform controls, plus a **Studio (Cutroom dark)** / **Classic (Paper light)** theme switcher and a **unified timed Pause / Snooze** sheet ("Pause for 1d / 3d / 7d / 14d / N days").
- YouTube and TikTok always mirror the Instagram grid: every grid Reel goes out as a YouTube Short and a TikTok at the same time with the same caption, and moving, holding or placing a post on any of the three moves all of them. Neither keeps a schedule of its own.
- Creates **one regular Reel and one Trial Reel per unique clip**. Regular Reels share to feed; Trials use `trial_params.graduation_strategy=MANUAL` and never silently fall back to regular Reels. No automatic Trial graduation.
- Schedules up to five Trial Reels and one main post daily by default, with multi-day main cadences (`main_every_days`, 1–14 days). Both limits (0–10), the preview length (1–90 days), posting window and timing learning are editable in the UI. Conservation has its own editable cadence and daily counts; its defaults are one post per lane every second day. Normal cadence returns when sufficient new footage arrives.
- Takes talking-to-camera, behind-the-scenes and promo clips alongside DJ footage, sprinkles them in at the spacing you choose, and posts any clip on a date you set or only within a date window.
- Treats each upload or footage subfolder as a set and rotates across recent sets, artists, and scenes so the same night or artist doesn't repeat back to back. A set can instead be kept together and posted next.
- Listens to every prepared clip with **Chromaprint audio fingerprints** (via FFmpeg) and **Shazam song recognition** (`shazamio`), automatically removes identical-audio duplicate clips, normalizes remix/mix suffixes, and keeps clips of the same song at least 7 calendar days apart by default.
- Picks five hashtags per post from a hashtag library: tags you always include, large lists the caption model chooses from (with per-group limits and rotation), tags you never want, and optionally a few the model finds itself. Paste lists in any format; reach per tag is tracked.
- Built-in **Multicam** editor (enabled by default): sync a DJ mix and 1–8 camera angles into a beat-synced 16:9 full set (delivered straight to YouTube review) plus non-overlapping 9:16 social clips (added to the queue). Automatically trims stretches without a consistent song (talking between sets) from both the full set and short clips, and supports two people uploading audio/cameras separately from different computers using the same Reelflow login.
- Makes quick funny edits: mark someone's head on one frame and Reelflow follows them with an arrow, label, circle, spotlight or zoom punch-in. The edit is saved as a new clip; the original is never modified.
- Mixes new clips into flexible queue positions, avoids adjacent scene categories where practical, and keeps edited captions and pinned times intact. Default same-clip separation across lanes: one day, editable down to zero.
- Starts with editable posting windows for every weekday. After at least five mature, same-weekday observations in a lane, smoothed engagement per reach guides time selection. Every fifth calendar date explores a window. These are experiments, not a promise of optimal reach.
- Queues **YouTube Shorts** (automatically converting horizontal 16:9 DJ clips ≤ 3 min into 9:16 blurred-background Shorts by default, with zero cropping) and finished **full sets** (`public` + Music category by default).
- Publishes to **TikTok** via **Zernio** or your own TikTok developer app, with hands-free auto-approval enabled by default (or per-post/batch explicit review when toggled off).
- Sends prioritized `ntfy` stock, shortage, connection, upload-failure and Multicam alerts with delivery retries. Enter a "no new footage until" date in Settings. If your conservation pace cannot cover it, Reelflow tells you; it does not invent footage or recycle clips secretly.
- Persists containers and upload sessions before publishing. A timeout or crash at the publish boundary produces a reconciliation hold; it does **not** trigger an automatic duplicate post.

## Run it: one container, one Compose file

Save [compose.yaml](https://github.com/palermostest25/reelflow/blob/main/compose.yaml) into a folder. Edit `PUBLIC_URL`, `META_APP_ID`, `META_APP_SECRET`, and the footage mount's host path, then run:

```sh
docker compose up -d
```

Docker pulls the prebuilt `ghcr.io/palermostest25/reelflow:latest` image. GitHub Actions builds and tests native AMD64 and ARM64 images before publishing; your server needs no application source, build tools, environment files or external cron.

Open [the local desk](http://localhost:8080), or port 8080 on your Docker host. Get the generated admin password with `docker compose logs reelflow`. Installation keys and your password persist alongside the database and media in the Docker volume. Optionally add `ADMIN_PASSWORD` to the same Compose environment mapping to choose your own password.

The one container runs the web UI and both publishing workers. A supervisor stops the container if any process exits; Docker restarts it. Compose exposes only port 8080 and contains no gateway, shared YAML blocks or healthchecks.

**Cloudflare Tunnel:** point your tunnel at `http://DOCKER-HOST:8080` and set `PUBLIC_URL` to its public `https://reels.example.com` address. The container uses HTTP; Cloudflare provides public HTTPS for Instagram login callbacks and signed video downloads. If the tunnel runs in another container, use a reachable host address or shared Docker network rather than that container's `localhost`. Allow Instagram to fetch signed `/media/*` URLs without an interactive Cloudflare Access challenge. The dashboard has its own login.

Connect OpenRouter and ntfy through the UI. The app starts paused in dry run; live publishing uses the **official Instagram API**, creating a Reel container with `POST /{ig_id}/media`, letting Instagram fetch the signed video URL, then publishing with `POST /{ig_id}/media_publish`. A Meta app and eligible professional account are required. See [deployment](docs/DEPLOYMENT.md) for account setup, TrueNAS permissions, updates and backups.

To update a Compose installation from the directory containing its Compose file:

```sh
docker compose up -d --pull always --force-recreate reelflow
```

For **TrueNAS Apps**, keep the image on `ghcr.io/palermostest25/reelflow:latest` with `pull_policy: always` in the app YAML. Use **Apps → Reelflow → Update** when available, or pull and redeploy from the TrueNAS shell:

```sh
sudo midclt call -j app.pull_images reelflow '{"redeploy": true}'
```

Fallback if `app.pull_images` is unavailable on your TrueNAS version:

```sh
sudo midclt call -j app.redeploy reelflow
```

Refresh Reelflow and check its footer (or sidebar bottom) for the running version (`1.0.x`) and short commit ID. `/healthz` also reports the version and full revision. Releases are available as `:latest`, a numbered tag such as `:1.0.61`, and `:sha-<full-commit>`. Updates preserve the existing `/data` and footage mounts.

## Plan before publishing

Open **Schedule** for the running order by date and time. Linked copies share one row, with a link to each platform's review. Use the platform filter to focus the view. **Schedule settings** contains the preview length and Instagram daily limits. **Channels** keeps the individual platform queues, with review, scheduled, and history views. **Settings → Connections** shows which platforms are connected, paused, or need sign-in. The Schedule page links directly to any connection that needs attention.

**Drag and drop.** In **Schedule → Arrange posts**, drag an upcoming post to another day or destination. The time is set between the posts you drop it between (90 minutes after the one above if it's last, or that day's usual time on an empty day). The footage tray shows prepared clips and held posts. Drag a clip from **Footage** straight onto a day, drag a post onto the panel to put it **On hold** (out of the schedule until you place it again), or press **Auto** on a held post to hand it back to the planner. A post you place is pinned and goes out that day even past the daily limit, so dropping two grid Reels on one day posts both; the automatic planner fills the other days around it. On a phone, press and hold a post to pick it up. Moving a post between Trial and grid takes the old one out of the schedule (it waits On hold). A clip already posted to a destination can't be dropped there again; use **Remove & repost**.

**YouTube and TikTok always match the Instagram grid.** With YouTube or TikTok connected, the schedule shows their lanes alongside Instagram. Every grid Reel goes out as a YouTube Short and a TikTok at the same time with the same caption; this can't be switched off. Moving or holding a post on any of the three moves or holds all of them, and placing a clip on YouTube or TikTok puts it on the grid at that time. Copies made before this rule (the old standalone Shorts schedule, **Build from footage**) join their clip's grid Reel, or wait in drafts when the clip has none coming up. Approving a held YouTube draft gives its grid Reel back to the planner. Only full sets keep a YouTube schedule of their own, and **Post now** still sends one clip to just the platforms you pick. Horizontal (16:9) DJ clips up to 3 minutes are automatically converted into 9:16 blurred-background YouTube Shorts on upload (`landscape_mode: pad`, configurable to upload as 16:9 or skip). YouTube defaults to **Public** visibility and **Music** category (updating visibility in YouTube preferences also updates upcoming unstarted drafts/queued uploads).

### Custom AI caption endpoints (CLIProxyAPI & OpenAI-compatible APIs)

Under **Settings → Captions → Caption provider**, switch **Connection** from **Deployment default (OpenRouter)** to **Custom OpenAI-compatible endpoint (CLIProxyAPI, Ollama, etc.)**. Enter the base URL reachable from the Reelflow container (for example `http://your-cliproxy:8317/v1`, without `/chat/completions`), paste your API key (encrypted at rest in Reelflow's SQLite secrets table and never returned to the browser), and click **Save endpoint & browse models** to fetch the live model list from `/models` and pick a model ID.

**Backup models.** One subscription running out (a CLIProxyAPI five-hour window, OpenRouter credit, a rate limit) no longer stops captions. Under **Backup models**, list more model IDs on the same connection, and optionally add a **Backup connection** (for example OpenRouter with its own key) with its own models. When a model fails, the next one in the list answers straight away. A model that is out of quota rests for **Retry a failed model after** (3 hours by default) before it is tried again; timeouts and server errors are retried within minutes. Settings shows each model in the chain and whether it is resting. OpenRouter-style IDs such as `google/gemini-3.1-flash-lite` are also tried without the `google/` prefix on a proxy that doesn't know them. Each caption records the model that wrote it.

Daily limits range from 0 to 10 per destination; 0 stops that destination. New installations default to **five Trials and one grid Reel per day**. Updates preserve existing saved settings: if you previously had three Trials, change it to five in this UI. The preview defaults to seven days and supports 1–90. Building a schedule leaves pause/dry-run controls unchanged. Review while paused before resuming; no dummy posts fill gaps when footage, captions or suitable slots are unavailable.

In **Settings → The posting rhythm**, change the timezone, first/last posting hours, preferred hour for each weekday and whether times learn from engagement. Extra posts spread across the posting window, with at least 90 minutes between posts to the same destination. A high daily limit needs a wide enough window. Daily publishing limits use the configured timezone's calendar day. Pinned times survive replanning, but do not bypass the publisher's daily limits. In **Keep the footage going**, change the low-stock threshold, footage break date, conservation interval and each destination's limit on active days. Runway estimates follow the configured daily pace.

**Trials and grid posts have different audiences.** Trial Reels use Instagram's native Trial mode, shown to non-followers first and kept off your profile grid; automatic graduation stays disabled. Followers can still encounter a Trial through a direct share or an audio page. Grid Reels are regular Reels shared to your profile and feed. Account eligibility and distribution are controlled by Instagram. [Meta's explanation of Trial Reels](https://about.fb.com/news/2024/12/trial-reels-try-content-non-followers-first-see-what-perfoms-best/).

Open **Footage library → Caption guidance** (also available under **Settings → Captions & voice**) to set tone, vocabulary and style. **Settings → Captions & voice → Caption rules** adds enforceable rules: one blocked phrase per line, up to four allowed sign-offs, favourite hashtags, hashtags per post, a camera-language rule, and a check for repeated captions and openings.

**Hashtags.** **Settings → Hashtag library** holds your tags in groups. Each group is one of:

- **Always include:** added to every post first, e.g. your own name tag. Up to five, and they count toward the five.
- **AI picks from these:** paste in a big list (hundreds is fine, up to 500 per group and 1,500 in total). For each post the caption model picks the tags that fit the clip, within the group's **at least / at most per post** limits. If it skips a group with a minimum, Reelflow fills that minimum with the group's least recently used tags, so the whole list rotates over time.
- **Never use:** blocked, even if the model suggests them.

Any group can be limited to some clip types (for example, ticket tags for promos only). **Hashtags per post** defaults to five, Instagram's limit; 0 turns hashtags off. **New tags the AI may add** (default 1) lets the model add tags outside your library; with no pick-from groups at all, it finds every tag itself. Generic engagement tags such as #fyp, #viral and #explore are always dropped, and your blocked words apply to new tags too (CamelCase tags are read as words). Tags go before the sign-off.

**Add tags** accepts any pasted list: `#a #b`, one per line, comma separated, numbered or bulleted, or an AI's answer with a sentence on top. It reports how many were added, skipped as duplicates or ignored as invalid. Each tag shows how many times it has been posted and the average reach of those posts. **Sort by reach** orders a group by that, and the caption model is shown your best-reaching tags. **Find more with AI** suggests 12, 30 or 60 tags not already in the library; click one or **Add all** to put them in a group. Your old favourites list becomes a group called Favourites when you update. Existing captions keep their tags until you regenerate them.

For TRADES, the blocked-phrase field can include `trade`, `traded`, `trading`, `trades off`, `taking turns`, `take turns`, and `swap at the decks`, each on its own line. Use **Block it** for camera and editing language. If Perth is your booking market, a starting set of favourites is `#PerthDJs #PerthMusic #UndergroundDanceMusic #DJDuo #DJSet`. Tags are chosen for relevance; Reelflow does not measure their recent activity.

To update existing captions, tick the clips you want in the **Footage library** and choose **Regenerate selected**. **Select page** selects prepared clips on the current page. **Select all clips** includes every page. Selections carry across pages until you clear them or reload. Use **One-off guidance** for instructions that should take priority just for this selection. The rewrite runs on the server as one batch, so you can close the tab and come back. Reelflow captions up to five clips of the same type per request, which takes far fewer provider calls than one per clip; any caption that breaks a rule is retried on its own. Temporary failures (timeouts, rate limits, 502s, a dropped connection) are retried automatically with growing pauses until every clip is done. Problems that retrying can't fix, such as a rejected key or no credit, pause the batch with the reason; fix it and press **Resume**. A batch interrupted by a restart carries on when Reelflow starts. A clip that keeps breaking caption rules after four tries is marked failed and stays selected; **Retry the failed clips** tries again. If a rewrite fails, completed captions stay saved and the rest remain selected for retry. Published posts and individually edited post captions are preserved.

### Mix sets and keep songs apart

Each upload is a set, and each subfolder of the watched footage folder is a set; loose files in the folder's root are grouped by import day. When you upload, choose **Mix it in (recommended)** to spread the new clips through the queue alongside earlier sets, or **Keep together, post next** to post that set first, in filename order. Change your mind later under **Footage library → Sets & mixing**.

**How much of each set, each week.** Under **Sets & mixing**, every set has **Grid a week** and **Trials a week**. Leave them blank for no limit, type a number to cap that set (for example 2 grid posts a week from an old night while a new one gets the rest), or type 0 to hold a set back for now. Weeks run Monday to Sunday in your time zone. A set with an amount that is behind its pace goes first, so the posts spread through the week instead of bunching at the start, and each row shows how many are posted or scheduled this week and next. Grid posts are also the YouTube Shorts and TikToks.

Reelflow fingerprints the audio of every prepared clip (a few per worker pass) and links clips playing the same song: the same moment from two angles, or a repeated loop or drop. Matches show in the library as **Same song · N clips · %**. Around 100% means the same moment of the track; 60–80% usually means a repeated section. The automatic planner leaves seven calendar days between clips of the same song, counting the grid (and the Shorts and TikToks that mirror it) and Trial Reels together, so a song can't come back the next day as a different post type. The same clip waits at least seven days between its Trial and its grid post. **Schedule → Song spacing** shows every song posted or planned in the last three weeks and the next four, one row per song and one column per day, with any repeat that came (or is planned) too close ringed in red, plus the same as a list. A new clip waits out of the main posts until its audio has been checked (usually a few minutes), so a big multicam batch can't slip the same track in twice before it is recognised. It chooses other songs first and can leave a slot open if everything eligible repeats. Change the gap in Settings. Manual placements and dated posts can override it. Type a **Song name** on a clip to group clips yourself; giving a clip a different name splits it from a wrong audio match. Clips without audio, or shorter than about two seconds, are not matched.

Use **Not posted yet**, **Already posted** and **Same song** in the Footage library to filter. Each clip's drawer lists its posting history with Instagram links and the clips it matches, with percentages.

### TikTok

**TikTok** has its own top level queue, review and connection view. Open a prepared clip in **Footage library → Choose destinations** to choose Instagram grid, YouTube Short and TikTok together or separately. Connected platforms are selected by default when the export is eligible. **Post now** shows platform checkboxes. TikTok still requires its own preview, privacy and music usage consent before a post can go out. Schedule groups linked posts and lets you arrange them together.

#### Use Zernio instead of a TikTok developer app

1. Rotate any Zernio API key that was pasted into a chat. Create a replacement in Zernio, then choose **Zernio** under **Settings → Connections → TikTok** and save that replacement in the password field. Reelflow encrypts it in its existing data volume and never returns it to the browser. Keep the data volume and its encryption key private.
2. Choose **Load profiles** and select the Zernio workspace that should own the TikTok connection. Choose **Connect TikTok through Zernio** to authorize the account, or connect it in the Zernio dashboard. Refresh the account list and explicitly select the TikTok account to use. A profile is a Zernio workspace, not a TikTok username. Reconnecting a different TikTok account to the same Zernio profile can replace the old one and remove its Zernio history; check the account name before authorizing.
3. Keep **Pause TikTok posting** on while reviewing the queue. Choose the account and review each post with its caption, audience, interactions, disclosures and consent before approving it. Switching backend, key or account clears pending TikTok approvals. Existing mirrored posts keep following their Instagram grid Reel until placed by hand.
4. When ready, turn off the TikTok pause. At each due time Reelflow uploads the clip to Zernio storage and sends an immediate post. It records Zernio's post ID and checks later for TikTok's result and public URL. A failed post appears as needing attention. If the submission result is unknown, check Zernio before retrying to avoid a duplicate.

Zernio's new TikTok Business connections allow **public video direct posts only**. The review screen will show the creator's available choices, but Zernio rejects other audiences for a Business-connected video. Reelflow does not silently convert a direct post to a TikTok inbox draft. Zernio's account and posting limits still apply. The API key is configured at runtime; do not put it in Compose, `.env` committed to Git, logs, or source code. [Zernio quickstart](https://zernio.com/agent-quickstart.md), [TikTok publishing guide](https://docs.zernio.com/platforms/tiktok), [post lifecycle](https://docs.zernio.com/guides/post-lifecycle).

#### Use your own TikTok developer app

1. Create an app at developers.tiktok.com with **Login Kit** and the **Content Posting API** (Direct Post), scopes `user.info.basic` and `video.publish`, and the redirect URI Reelflow shows (`https://your-address/auth/tiktok/callback`).
2. Paste its client key and secret into Settings → Connections → TikTok and press **Save TikTok app**. They are stored encrypted.
3. Press **Connect TikTok** and sign in. Then turn off **Pause TikTok posting** when you're ready.

**Post every grid Reel to TikTok too** (on by default) sends each Instagram grid Reel to TikTok at the same time, with its caption plus anything in **Add to every TikTok caption**, and follows it when it moves. TikTok has its own lane when arranging posts: drag posts there, between days, or onto On hold like any other. Videos go up as chunked file uploads, so TikTok never has to fetch from your server. Access tokens last a day and refresh automatically.

**TikTok review vs hands-free auto-approval.** By default, **Auto-approve TikTok posts (hands-free)** is enabled under **Settings → Connections → TikTok** with standing audience (`Everyone`) and interaction defaults (`Comments`, `Duet`, `Stitch`) so mirrored and queued TikTok posts publish automatically. If you turn auto-approval off — or if posts were queued before enabling it, or after switching your TikTok backend, Zernio API key, or selected TikTok account — those posts show **Needs OK** (even when mirroring an already-scheduled Grid Reel) because TikTok's Content Sharing Guidelines require explicit confirmation of audience, interactions, commercial disclosure, and TikTok's Music Usage Confirmation, which Instagram scheduling does not collect. Open **TikTok → Review** (or click **Approve waiting**) to approve the whole batch in one pass. Videos longer than the account's TikTok limit are refused before upload.

**Public pages.** TikTok, Meta and Google ask for a website, Terms of Service and a Privacy Policy. Reelflow serves them without sign-in at `/about`, `/legal/terms` and `/legal/privacy`, filled in from **Settings → Public pages** (name and contact email). For TikTok's **URL properties** check, choose the URL prefix option and paste the file name and contents TikTok gives you into the same section; Reelflow serves that file at your address. The pages are templates, not legal advice.

**TikTok keeps posts from apps it hasn't audited private**: until your app is approved, only **Only me** works. Submit the app for review in the TikTok developer portal. Refusals show TikTok's error code (for example `unaudited_client_can_only_post_to_private_accounts`). TikTok takes videos from 3 seconds to 10 minutes. This was written against TikTok's documented Content Posting API and tested against a stand-in, not a live TikTok account.

### Collaborators

**Settings → Collaborators** invites your other Instagram accounts as collaborators on every grid Reel (Trials never get collaborators: they are meant for non-followers). Add usernames, put them in order, and choose:

- **Invite per post** (1–3, Instagram's limit). With more accounts listed, each Reel invites the next ones in turn so every account gets posts.
- **Accept automatically** per account. Sign the account in to Reelflow: log in to Instagram as that account in your browser, then press its **Sign in as @…** link. Signing a collaborator in never replaces your main account. While your Meta app is in development mode, add each account as an Instagram tester first.
- **Accept order** (the order above, or random), **First accepts after** and **Then one more every**, in hours (24 and 24 by default: the first account accepts a day after the Reel goes up, the next a day after that).

Accounts that aren't signed in, or have automatic accepting off, still get the invite and accept in the Instagram app. A published post's drawer shows each collaborator's status. If an invite hasn't reached an account yet, Reelflow checks hourly for a day; refusals show Meta's reason. Accepting uses the Instagram API's collaboration invites for the invited account. That part couldn't be checked against Meta's documentation when it was written, so watch the first few posts.

### Stories

**Settings → Reel covers & export → Share to Instagram Stories** posts each Reel's video as a Story after the Reel publishes: grid Reels by default, grid and Trial Reels, or off. Instagram's API can't add the Reel sticker you get in the app, so the Story is the video itself, cut to the first 59 seconds when longer (Stories are at most 60 seconds). Sharing Trials to Stories shows them to followers, which works against what a Trial is for. Story status shows in the post's drawer.

### Talking clips, extras and dates

Not everything is DJ footage. Every set and clip has a type: **DJ / performance**, **Talking to camera**, **Behind the scenes** or **Promo / announcement**. Choose it when you upload, per set under **Footage library → Sets & mixing**, or per clip in its drawer; a clip follows its set unless you change it. Footage subfolders with names like `talking`, `BTS` or `promo` are typed automatically.

**Settings → Content mix** controls the non-DJ types. **Post to** picks Grid and Trials, Grid only (the default for promos, which are for followers) or Trials only. **At most one every N posts** keeps them sprinkled between DJ clips in each lane, never back to back; 0 removes the gap. The caption model is told the clip type. It can't hear talking clips, so put what's said in **Facts & context**; promos only use dates, venues and ticket details from your notes.

Open any clip and use **Type & timing → When should it post?**:

- **Whenever it fits:** mixed into the queue as usual.
- **On a specific date:** posts that day, at your chosen time or the day's best slot if you leave the time blank. Other posts work around it. Daily limits still apply, so a day already full of posted Reels can hold it.
- **Between two dates:** never scheduled before the first date or after the second. Once the window ends, unposted copies stay unscheduled and say why.

Use the **Dated & windows** and **Talking & extras** filters to review them. The schedule marks these posts **Talking**, **Behind the scenes**, **Promo** and **Dated**.

### Multicam editor

The **Multicam** tab is enabled by default (toggleable under **Settings → Footage → Multicam editor**). It works the same on a phone, tablet or computer.

1. **Add files.** Tap **Add files** (or drop them on the box) and choose the mix (WAV, AIFF, FLAC, MP3 or M4A) and 1–8 camera videos (MP4 or MOV). Each file starts uploading the moment you choose it. There is no separate upload step, and you can leave the edit open while it works.
2. **Add more from other devices.** Everyone signs in with the same Reelflow login, opens **Multicam** and taps **Join** on the edit (or opens the **Invite** link). Four phones can upload to one edit at the same time. Each file shows who is sending it, its progress, speed and time left, and everyone sees everyone else's progress live. Camera names, the main camera and which audio is the mix are shared, so everyone sees the same choices. Two phones that both produce `IMG_0001.MOV` stay separate files.
3. **Uploads survive trouble.** Files go in small pieces (8 MB on phones, 16 MB on computers) that resume where they stopped after a dropped connection, a server restart, or a closed tab. If the page closes, open the edit again and choose the same file: it carries on from where it was, not from zero. The screen stays awake while a phone uploads where the browser allows it. Uploads that finish out the wrong size are discarded rather than corrupting the edit, and ReelFlow refuses a file up front if the server is short on disk space.
4. **Mix in parts.** Add every part (`Set-Part1.wav`, `Set-Part2.wav`, …). They play in name order (Part 2 before Part 10); move a part up or down, or mark one **Don't use**. ReelFlow warns if a number seems to be missing. If the recorder was stopped between parts, ReelFlow finds a camera that kept rolling across the break, measures how long the break really was, keeps every camera in sync across it, and cuts the break out of the full set and the clips. A seamless split (a recorder starting a new file at its size limit) is joined directly. A camera clip needs about 15 seconds on each side of a break to measure it; if none does, the parts are joined back to back.
5. **Cameras that move.** Each camera can have many clips. When a phone or camera is stopped, moved and started again, its new clip joins the same camera automatically (same device, same naming, recorded at a different time). Clips recorded at the same moment, such as two GoPros sending files from one laptop, become separate cameras. Clips with no recording time are kept apart, which is always safe. Use the menu on any clip to move it to another camera or **New camera**. Up to 8 cameras and 64 clips.
6. **Checked as they arrive.** Each finished upload is read straight away, so a damaged file, a video with no sound (which cannot be lined up with the mix) or a missing audio part shows up in the room before anyone presses start, not an hour into the render. A clip that cannot be lined up when the edit runs, such as a phone filming while the recorder was off, is left out and listed on the finished edit instead of failing it.
7. **Make the edit.** Defaults are good. Press **Make the edit** once everything is in, or **Start when uploads finish** to start automatically. Anyone can start it, and everyone else's page then follows its progress under **Edits**.

For very large files, copy them into the footage folder's `multicam` subfolder on the server and pick them under **What to make → Use files already on the server**; normal intake ignores that folder.

Choose what to make: a 16:9 **full edit** (added directly to YouTube **Review** when the rendered result meets YouTube’s size and duration limits) and up to 30 **social clips**, added to the Footage library and the posting queue as soon as the edit finishes (they post once prepared and captioned). YouTube drafts require title, audience, visibility and timing review before approval. **Remove spoken gaps** conservatively looks for sustained silence or speech without a steady musical pulse, excludes those ranges from social clips and splices them out of the full edit. Add exact `start-end` ranges on separate lines for talking the automatic pass misses. Keep your original recordings if you want to compare the cuts. **Pace**, **Looks**, **Quality** and optional **Notes for the AI** cover the rest.

The editing engine is Multicam Studio's, vendored in `app/multicam_engine`. It syncs each camera to the mix by its sound (including clock drift), finds the tempo, bars, phrases, build-ups, drops and breakdowns, and cuts on bar lines and phrase starts, always on a drop's first downbeat: quick through drops, accelerating through build-ups and long in breakdowns, choosing angles for variety rather than a fixed back-and-forth. Grid posts lead with clips that land a drop; build-ups and breakdowns from older edits go to Trials first. Social clips are whole musical phrases that start on a bar line and land on the downbeat after their last bar, and every one pays off: each drop gets a clip (the build-up into the drop, or straight in on the drop) before anything else is cut, a build-up never stops short of its drop, breakdowns are only cut when you mark them as a favourite moment, and grooves only fill in (at most one for every three drop clips when you ask for as many as fit). Each opens on a different camera, so clips from the same song differ, and with **Mix it up** about a third are black and white while the rest rotate through colour looks. Picture scoring (exposure, blur, a blocked lens) runs when the server can decode video in hardware.

**Clip shape.** **Match the cameras** (the default) makes landscape clips when the main camera is landscape. Whatever the shape, every camera fills the whole clip: a camera of another shape is cropped around where the action is (found from the movement in its picture), never shown over bars or a blurred copy. YouTube Shorts only accepts vertical or square videos, so Reelflow uploads a vertical copy there automatically (or a regular video, see YouTube settings). Choose **Vertical 9:16**, **Square** or **Portrait 4:5** to force a shape.

**Bars baked into footage.** Edits made before that change put landscape cameras into vertical clips over a blurred copy, and imported clips sometimes carry black bars. ReelFlow finds them (a sharp picture inside a centred, featureless fill, agreed across several frames) and prepares the clip again with only the real picture, keeping its caption and queue place. New footage is checked as it comes in, and older multicam clips are checked in the background, soonest-posting first. **Cut bars away** and **Show the whole frame** in a clip's details do it by hand. Turn the check off with `remove_bars: false`.

**Syncing cameras that do more than the mix.** A camera that rolls before the recorder starts, through a break, after the set, or while it is carried somewhere loud is still lined up from the part it shares with the mix: about one check every 45 seconds, and several agreeing checks are enough. A camera that kept rolling straight through a break between audio parts is lined up part by part: if the break was measured slightly wrong (or not at all), each side of it gets its own line-up instead of the camera being refused. It is only split at a real part break, and only when the two sides tell one continuous story, so repeated music is still never guessed. Each finished edit lists its **Cameras**: where in the set each clip landed, and in plain words why any clip couldn't be placed, with **Line it up by hand** next to it.

**Footage filmed on its side.** Phones normally store which way up they were held, and ReelFlow follows that. When a video has no such flag (a phone locked in portrait, a camera mounted on its side, a file copied without it), ReelFlow checks a few frames for faces in each of the four turns, and when that can't decide and AI vision is on, asks the caption model about two frames; both answers must agree. Anything unsure stays as filmed. This runs for new library footage and Multicam cameras, and older multicam clips are looked at in the background (soonest-posting first) and prepared again upright when they need it. Put one right by hand with **Turn left / Turn right** in a clip's details (it's prepared again from the original; caption and queue place stay), the ↻ button on a Multicam clip, or **Picture** in **Change & redo**. Turn the check off with `auto_rotate: false`.

**The poster teaches the cutter.** Every clip remembers how it was cut: the kind (build-up and drop, drop, groove), how many bars, which cameras are in it and how much of each, which one leads, and its look. Posting views show this under each post and in the clip's details. Once a clip has been posted for a day, its engagement (likes, comments, saves and shares per person reached, and views) is compared with your other posts on the same lane. **Multicam → What your posts teach the cutter** shows how each kind does compared with your usual post, and says it plainly when one isn't working (say, "Groove clips do 30% worse"). The next edit, or **Re-cut with what works** on an edit whose camera files are still on the server, picks more of what works and less of what doesn't, and the queue lets a weak kind wait behind the ones that work. A kind needs three posts before it is judged.

**Change & redo.** Every finished edit has **Change & redo**:
- **Favourite moments.** Scrub the preview (a small copy of the full edit, or the mix if there is none), tap **★ This bit is really good**, and that moment gets its own clip on the next render, on top of the clip count. This works even where only the audio and one camera were rolling.
- **Cameras.** Rename cameras, pick the main one, or **Line it up by hand**: enter one moment you can hear in both, as its time in the set and its time in the clip.
- **What to make.** Change the clip count, shape, pace, looks, quality, notes or cut ranges.

Only what the change affects renders again: clip-only changes leave the full edit alone, and the same settings render nothing. New clips take the place of the earlier clips at the same moments, keeping their captions, queue places and posting history. Clips no longer made leave the queue unless they were already posted. A redone full edit replaces its YouTube draft's file instead of adding a second draft. **Add or swap files** reopens the shared room to add a forgotten camera or replace a file. Camera and audio files are kept for 30 days after the last render so an edit can be redone, then cleared automatically (**Clear camera files** frees the space sooner). An edit whose files were cleared shows **Reopen to add files**. The reopened room lists **Files from last time** by camera; add the same files again and each goes straight back to its old camera with its name, hand line-up and turn, and the next render still replaces the earlier clips. Files picked from the server folder are never changed. One edit renders at a time. **Cancel**, **Retry** and **Delete** are on each edit, and a restart marks a running edit as interrupted so you can retry it (analysis is cached).

### Funny edits

Open a prepared clip and choose **Funny edit**. Pause on the moment, drag a box around someone's head (or tap a dashed box from face detection), then choose **Arrow**, **Circle**, **Spotlight** and/or **Zoom punch-in**. Add an optional label and pick how long the effect lasts. Reelflow follows the person with OpenCV's CSRT tracker, re-anchors on detected faces if it drifts, smooths the movement, eases the effect in and out, and fades it if the person leaves the frame. FFmpeg re-encodes the video with the original audio.

The edit is saved as a new clip in the same set, with the original's caption, and is linked to the original as the same song. **Replace the original in the queue** (on by default) excludes the original from future posting; its file and history stay. One edit renders at a time, usually in under a minute for a 30-second clip. Rendering continues if you close the drawer.

### Use an NVIDIA GPU

With an NVIDIA GPU (a T1000 works well), Reelflow encodes clip exports and funny edits with NVENC, and multicam renders use NVENC with CUDA decoding (which also turns on the engine's picture scoring). Each path checks the GPU with a real test encode and falls back to the CPU if it is missing or busy.

1. Install the NVIDIA driver on the host. On TrueNAS SCALE: **Apps → Configuration → Settings → Install NVIDIA Drivers**, then confirm `nvidia-smi` works in the shell.
2. Pass the GPU to the container. In `compose.yaml`, remove the `#` from the six `deploy:` lines under the `reelflow` service. In a TrueNAS custom app, add the same `deploy:` block to the app's YAML (or pick the GPU in the app's resources settings if your version offers it).
3. Redeploy. **Settings → Reel covers & export → Video encoding** shows the GPU's name once Reelflow can use it. Choose **CPU only** there to keep the GPU free for something else.

### Review covers and export quality

Under **Settings → Reel covers & export**, choose automatic cover selection, automatic with a colour preference, or Instagram's own default. The worker fills covers for existing prepared footage over successive passes. In the **Footage library**, open a clip to see the current cover. To override it, scrub to the frame you want, click **Use current frame**, then **Save footage**. **Use cover setting** clears the override. One clip's cover applies to its future grid and Trial uploads. The cover preview shows the selected frame; Instagram controls how it is cropped across its surfaces. [Meta's Reel cover parameters](https://github.com/fbsamples/reels_publishing_apis/blob/main/insta_reels_publishing_api_sample/README.md).

Choose **Higher detail** to encode new exports at a lower compression setting with a higher video bitrate. Use **Footage library → Rebuild all videos** to apply it to earlier exports, then use **Download export** in a clip to inspect the actual MP4. If the downloaded file already contains bars, check the original for embedded padding. If the file is clean and the bars appear in Instagram's portrait viewer, the placement controls that framing. Instagram can also recompress the upload.

To send one Reel immediately, open its review panel under **Up next** and click **Post now**. Save any caption edits first. The request uses the chosen destination and saved caption, works while the automatic schedule is paused, and requires Dry run to be off. It overrides Reelflow’s automatic scheduling, destination and clip exclusions, posting gaps and daily targets. It still requires a ready export, valid Instagram access and duplicate protection. A successful manual post leaves the automatic cadence available, so flexible posts move forward and pinned times stay put. Check **Activity** for the result; Instagram may need time to process the video.

To replace a Reel, open it under **Published**, use **Open on Instagram** to delete or archive it there, then choose **Remove & repost → I removed it — requeue**. Reelflow preserves the previous publication history and creates a new Instagram upload when you use **Post now** again. The requeued Reel needs explicit approval or a Post now request before it can publish.

## YouTube Shorts and full sets

1. Open **Settings → Connections → YouTube → Google app credentials** in Reelflow. In [Google Cloud](https://console.cloud.google.com/apis/library/youtube.googleapis.com), enable **YouTube Data API v3** in your project. Configure the [Google Auth Platform](https://console.cloud.google.com/auth/overview) for your account. If the OAuth app is in Testing, add your Google account as a test user. Testing refresh tokens for YouTube scopes can expire after seven days.
2. Under **Clients**, create a **Web application** and paste the exact redirect URI shown in Reelflow. It ends in `/auth/youtube/callback`. Copy the client ID and secret into the Reelflow form and choose **Save & connect Google**. Select the channel that should receive uploads. The app keeps the client secret, refresh token and active upload URLs encrypted in the existing data volume. [Google's OAuth guide](https://developers.google.com/identity/protocols/oauth2/web-server).
3. Shorts come from the Instagram grid: put a clip on the grid (or choose YouTube in its destinations, which puts it on the grid too) and its Short goes out at the same time. **Sync now** rebuilds the links straight away. By default (`landscape_mode: pad`), horizontal (16:9) DJ clips up to 3 minutes are automatically padded into 9:16 blurred-background Shorts on upload with zero cropping so YouTube classifies them as Shorts. You can switch to uploading them as regular 16:9 videos or skipping horizontal clips under **Settings → Connections → YouTube**. [YouTube Shorts eligibility and music claims](https://support.google.com/youtube/answer/15424877).
4. For a full set, use **Multicam** to make a finished set and add its export directly to YouTube Review. You can also place an already finished file in the `youtube-sets` watched subfolder or use **Add full set**. Reelflow waits for a watched copy to settle and deduplicates by content. The YouTube channel must be [verified for videos longer than 15 minutes](https://support.google.com/youtube/answer/71673).
5. Open a draft to check the title, description, category, audience, visibility and time. **Approve for schedule** puts it into the automatic queue. **Upload now** sends that item with its saved visibility, including when automatic uploads are paused. Start with a private upload and check the result in YouTube Studio before enabling public defaults.
6. Use **Automation & defaults** to choose each format's schedule, whether new drafts are approved automatically, and a description footer for bookings or links. Choose **Resume automatic uploads** when ready. The Instagram pause and dry-run controls apply to Instagram. The YouTube page has its own pause control.

Use **YouTube → Scheduled → Matches your Instagram grid** to see whether upcoming Reels are linked, lack an eligible export, are already on YouTube from before, or exclude YouTube in their destinations. **Sync now** rebuilds those links. In **Settings → Connections → YouTube**, **Check connection** verifies Google channel access without uploading a video.

YouTube uploads resume from the saved session after an interruption. If a session expires without a confirmed result, check **YouTube Studio** from the job's recovery menu before retrying. Published items retain their upload-time visibility and link to Studio, where you can check current visibility, processing and copyright claims. [YouTube's resumable upload protocol](https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol).

## First-time setup: Meta and Instagram

Follow these steps for TRADES or another professional account you own/manage. This uses **Instagram API with Instagram Login**. A linked Facebook Page is not required. For your own managed account added in the dashboard, **Standard Access does not require App Review**. Serving other businesses without app roles requires Advanced Access, App Review and Business Verification. Publishing the source on GitHub does not grant Meta permissions or make this a multi-account service. See Meta's [access overview](https://developers.facebook.com/documentation/instagram-platform/overview) and [review scenarios](https://developers.facebook.com/documentation/instagram-platform/app-review).

### 1. Get your public address working

Choose a hostname such as `reels.example.com`. Configure your own Cloudflare Tunnel to send it to `http://DOCKER-HOST:8080`. Use that hostname throughout the following steps, replacing the example everywhere.

In your local `compose.yaml`, set:

```yaml
    environment:
      PUBLIC_URL: "https://reels.example.com"
      META_APP_ID: ""     # Instagram App ID, copied in step 4
      META_APP_SECRET: "" # Instagram App Secret, copied in step 4
```

Keep `PUBLIC_URL` as an origin: no extra path or trailing slash. Open the app through this HTTPS address after configuring it; HTTPS settings produce Secure login cookies, so plain HTTP LAN access will no longer retain your login. The container itself still uses HTTP.

### 2. Prepare the Instagram account and your Meta developer login

- Confirm TRADES is a **public Business or Creator account**. If it is Personal, switch it to a professional account in Instagram's account settings.
- Open the [Meta App Dashboard](https://developers.facebook.com/apps/), sign in with your Facebook developer account, and finish developer registration if prompted. The Facebook account owns the developer app; the later Instagram authorization uses TRADES' Instagram credentials.
- If Meta keeps choosing the wrong Facebook account, open a new **Private/Incognito window**, paste `https://developers.facebook.com/apps/`, and sign in explicitly with the personal Facebook profile that should own the app. A redirect to a Facebook/Meta login page is expected. You are not creating the developer app inside a Facebook Page. After login, complete **Get started** developer registration if shown, then return to the dashboard for **Create App**. Do the later Reelflow-to-Instagram authorization as TRADES; the two logins have different purposes.

### 3. Create the developer app

In the current dashboard:

1. Choose **Create App**, name it `Reelflow`, and enter a contact email you monitor.
2. Select **Manage messaging & content on Instagram** as the use case. Continue through the account/business association screens and finish creating the app.
3. In the app dashboard, open **Use cases** and click **Customize** on the Instagram card.
4. Open **API setup with Instagram login** in the use-case menu. This is the configuration Reelflow uses.

Some accounts still show the older creation flow from Meta's [app creation guide](https://developers.facebook.com/documentation/instagram-platform/create-an-instagram-app): **Other → Business**, followed by adding the Instagram product. If the direct Instagram use case is available, choose it. The destination is the same Instagram Login setup. The current dashboard path above was checked directly on 20 October 2026.

### 4. Configure business login and copy the right credentials

On the Instagram setup page, find **Set up Instagram business login** and choose **Set up** / **Business login settings**.

On the current page this is **4. Set up Instagram business login**. The separate **3. Configure webhooks** section also has a Callback URL field and a Verify token field: **leave both webhook fields blank**. Reelflow does not need a webhook verify token. Your Instagram app secret belongs in Compose, and the following OAuth URL belongs in business-login settings.

Save this exact OAuth redirect URI, replacing the hostname:

```text
https://reels.example.com/auth/instagram/callback
```

Check the saved address: the path, HTTPS scheme and trailing slash must match exactly. Reelflow's callback has **no trailing slash**.

Copy the **Instagram App ID** and reveal/copy the **Instagram App Secret** from this Instagram setup/business-login section into `META_APP_ID` and `META_APP_SECRET` in your local Compose file. Despite those environment variable names, they need the **Instagram-specific credentials**, not the parent Meta/Facebook app credentials. Reelflow already implements the login button; you do not need to paste Meta's embed snippet into its source. [Official business-login instructions](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login).

Keep the configured Compose file private. The public repository contains blank placeholders only.

### 5. Add TRADES and enable the permissions Reelflow uses

From **Use cases → Instagram → Customize**, open **Permissions and features** and add these three permissions individually:

| Permission | Reelflow uses it for |
| --- | --- |
| `instagram_business_basic` | Account identity and recent media/caption import |
| `instagram_business_content_publish` | Regular and Trial Reel publishing |
| `instagram_business_manage_insights` | Available media engagement metrics |

The setup page's **Add all required permissions** button is a messaging bundle: it includes comments/DM permissions and does not replace this publishing/insights selection. Reelflow does not need comment moderation, messaging or Human Agent permissions. The publishing permissions are documented in [Content Publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing); the insights permission is documented in [Insights](https://developers.facebook.com/documentation/instagram-platform/insights). Reelflow requests all three during login.

Next open **App roles → Roles** and add TRADES as an **Instagram Tester**. Accept any pending invitation while signed in to TRADES under Instagram's **Apps and websites → Tester invites** settings. Confirm the role is accepted rather than pending.

Return to **API setup with Instagram login → Generate access tokens → Add account** and complete the TRADES account association. The current setup page explicitly requires the Instagram Tester role before this step. You do not need to copy a generated token into Reelflow.

For this own-account setup, retain Standard Access and the required account roles. You do not need to open the app to everyone to post to TRADES. Development/Standard Access does **not** make publishing a sandbox: authorized live requests can create real posts.

Reelflow obtains and stores its token during login. There is no access-token field to fill in Compose and no need to copy a dashboard-generated token. It also does not use Instagram webhooks: leave webhook configuration out of this deployment, and do not enter the OAuth callback as a webhook URL.

### 6. Restart and connect from Reelflow

Save Compose, including the TrueNAS footage path, then run:

```sh
docker compose up -d
docker compose logs reelflow
```

Use the generated password from the logs to sign in at your public HTTPS hostname. In **Settings**, choose **Connect Instagram**, sign in to TRADES, and approve all requested permissions. Complete the return in the same browser within ten minutes.

Confirm Settings shows the correct Instagram username and that recent captions appear after the worker's next pass. Reelflow exchanges the login code for a long-lived token and attempts refresh when fewer than ten days remain. Meta permits refresh only for valid tokens older than 24 hours; expiration/revocation can require reconnecting. [Token lifecycle](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login).

### 7. If you later offer this to other businesses

Follow Meta's [App Review guide](https://developers.facebook.com/documentation/instagram-platform/app-review), request Advanced Access only for the three permissions used, complete Business Verification, and supply the requested reviewer instructions, test access and recordings demonstrating each permission. Finish the dashboard's publishing requirements before admitting users outside the allowed roles.

Provide genuine privacy and data-deletion information and any required deauthorization handling. This release does **not** include hosted privacy/deletion pages or Meta deauthorization/deletion webhook handlers. Never enter invented URLs, the home page, or the OAuth callback to bypass those fields. Those additional release requirements and a multi-account architecture need implementing before using this as a public service. Your self-hosted TRADES installation remains the own-account path above.

### Meta connection troubleshooting

| What you see | What to check |
| --- | --- |
| Invalid platform app / invalid client ID | Use the Instagram App ID and matching Instagram secret from the Instagram setup page. |
| Redirect URI mismatch | Save exactly `PUBLIC_URL` + `/auth/instagram/callback`, including scheme and slash handling. Recreate the container after editing Compose. |
| Insufficient developer role / app unavailable | Add the target account and accept its pending invitation. Standard Access is limited to the permitted accounts/roles. |
| Invalid scope / missing permission | Confirm the Instagram Login product and the three permissions above. If a documented permission is unavailable for your app, record the exact error and stop setup for investigation; do not substitute a Facebook Login permission. |
| Login state expired / repeated login screen | Start again from the app's HTTPS hostname in the same browser, allow cookies, and finish within ten minutes. |
| Account connects but publishing fails | Check Activity, signed-video reachability, account restrictions and content eligibility. A connected account alone does not prove publishing works. |
| Insights unavailable | Confirm the insights permission was granted; some metrics depend on account size/media eligibility. Unknown metrics remain unknown. |
| Trial fails | Validate Trial eligibility on the account. Reelflow holds the failure and does not turn it into a regular Reel. |

## Finish setup and verify unattended operation

### AI, alerts, footage and schedule

1. In Settings, connect OpenRouter, fund its credits and choose a model supporting image inputs. Alternatively enter a supported provider API key. Check generated captions against a few real clips; generation samples three silent frames and can miss audio/context.
2. Enter your ntfy server, topic and optional access token. Send a test and confirm receipt on the phone subscribed to that topic. Use a private/authenticated topic for operational alerts.
3. Mount the footage folder read-only. The container runs as UID/GID 1000: grant read/traverse access, and keep application storage writable. Keep `/data` on local storage; SQLite WAL should not live on SMB/NFS. Source footage can come from a mounted share.
4. Set the audience timezone and weekday posting windows. Set the low-footage threshold and, when needed, **No new footage until**. Keep the default one regular per day and up to three Trials, with every clip used once in each lane. Timing improves only after sufficient measured history; it is not immediately a proven best time.
5. Leave dry run enabled while checking imports, captions, framing, source audio, rejection and queue mixing. Enable **Require approval** for the pilot and inspect the approval state of existing jobs too.

### Live acceptance: finish this before leaving it unattended

- [ ] Public HTTPS hostname works and the correct account completes OAuth.
- [ ] Historical captions import and permitted engagement metrics load.
- [ ] A signed `/media/*` URL downloads from outside the LAN without an admin login or Cloudflare challenge. The dashboard/library remain protected.
- [ ] A deliberately approved regular Reel publishes and appears correctly in Instagram.
- [ ] A deliberately approved Trial publishes and is identified as a **Trial inside Instagram**, rather than merely being absent from the grid. Meta documents `trial_params.graduation_strategy=MANUAL`; Reelflow does not auto-graduate Trials. [Trial publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing#trial-reels-posts).
- [ ] ntfy test and low-stock/error alerts reach the subscribed device; footage drought changes the queue's pacing.
- [ ] New footage mixes into flexible positions; denied posts remain denied; edits and pinned times survive replanning.
- [ ] Restarting the deployment retains credentials and queue state. Test network interruptions with disposable footage; reconcile any uncertain publish against Instagram before retrying.
- [ ] Token refresh succeeds when eligible, and connection failures are visible. Initial login alone does not verify refresh.
- [ ] A backup restores successfully into a separate, paused test deployment before any live worker is started there.

To publish the pilot, reject/exclude unwanted queued clips, approve only the intended jobs, disable dry run and resume. Observe several days of real posting and alerts before removing routine approval. A publish already accepted by Instagram cannot be recalled by pausing the app.

### Backups, monitoring and updates

Create a consistent database snapshot:

```sh
docker compose exec -T reelflow python scripts/backup.py
```

Schedule this on your host/NAS and copy backups off the Docker host. Back up the entire persistent data volume, including hidden `/data/.runtime.json` (the token encryption key), media/uploads and database snapshots; back up watched originals separately. A database copy without its original encryption key cannot restore saved connections. Do not use `docker compose down -v` when preserving the installation.

Restore with the app stopped, retaining `.runtime.json` and media and using a consistent snapshot for `reelflow.sqlite3`. Clear stale SQLite sidecars only while all database users are stopped. Keep restored test installations paused and disconnected from live publishing. See [restore details](docs/DEPLOYMENT.md#backups).

Configure an external uptime monitor against your deployment, plus NAS disk-space alerts. A dead host cannot deliver its own ntfy alert. `/healthz` reports `status` and `worker_alive`; check both if your monitor supports JSON assertions. A long conversion pass can temporarily age the heartbeat. Process crashes trigger Docker restart; a hung worker needs investigation.

Back up before updates. Pull and recreate using the commands above; for controlled upgrades, replace `:latest` with a tested `:sha-<full-commit>` tag. Keep the configured Compose file, admin password, Docker logs and backups private. Automated checks cover application logic and container recovery; live account/network checks remain deployment-specific.

## What is verified

The automated suite exercises the real application and real FFmpeg conversion. It covers authentication/CSRF, encrypted credentials, signed media and Range requests, queue cadence and mixing, set interleaving, same-song spacing, audio-fingerprint matching on synthesized music, hashtag selection, head-tracking accuracy and edit rendering, background caption rewrites, rejection persistence, conservation, account expiry, distinct Trial payloads, publishing holds, and saved-container recovery. GitHub Actions also builds and starts the Docker image on AMD64 and ARM64, checks login and persistent credentials after a restart, and verifies that a crashed worker triggers a container restart before publishing to GHCR. The installation check also confirms that the image's FFmpeg includes Chromaprint and that OpenCV's tracker loads.

**Live integration is not verified until you connect your Meta app and Instagram account.** Trial availability depends on the account and API permissions. The connector follows Meta's documented Graph container/publish flow and Trial parameter contract. The setup above was checked against Meta's current documentation on 20 October 2026; account-specific live acceptance remains outstanding. Validate one regular Reel and one eligible Trial on your account before unattended use. No footage or account credentials are bundled.

This is a single-account, single-admin deployment. Use a separate data directory for each account. It is not a multi-tenant SaaS or an Instagram password/session scraper.

## AI authentication

The implemented sign-in is [OpenRouter's official OAuth PKCE](https://openrouter.ai/docs/guides/overview/auth/oauth). The resulting user-controlled API key is encrypted at rest; inference uses the user's OpenRouter credit. Choose a model with image inputs for visual captions. Exact model IDs are loaded from the provider, rather than assuming an unverified model name.

Caption requests allow up to 4,096 output tokens, including reasoning. For OpenRouter models, Reelflow checks the public model catalog, selects the lowest supported reasoning effort and requests strict JSON output when supported. This allows reasoning models such as Muse Spark to finish their short caption rather than spend the entire budget thinking. Captions still have a 400-character limit; reasoning text is never used as a caption.

If captions fail, the clip editor shows whether the problem is authentication, credit, rate limiting, model availability, truncated output or invalid caption fields. Failed clips stay held. Temporary connection/provider failures retry after one minute, invalid output after five minutes, and configuration/credit failures after thirty minutes. After updating an installation with a waiting batch, open one failed clip and click **Rewrite caption**; a successful rewrite clears the batch cooldown. Changing the model also clears it.

In **Settings → Captions**, choose **Custom OpenAI-compatible endpoint**, enter the API base URL and its API key, then save. For [CLIProxyAPI](https://help.router-for.me/agent-client/opencode), a typical base is `http://your-proxy:8317/v1`. Use an address reachable from inside the ReelFlow container. Choose **Load models from saved endpoint** to look up your model alias, or type the exact alias. Turn off sampled footage frames for a text-only model. The endpoint and its key are stored together using encrypted storage, and changes take effect without restarting. **Deployment default** returns to your existing OpenRouter or `AI_BASE_URL` configuration.

OpenAI now documents [Sign in with ChatGPT plan usage](https://developers.openai.com/siwc/token-sharing-open-source). Its current registration flow uses a `127.0.0.1` loopback listener and its inference flow uses streamed Responses with explicit preview limitations. That separate host-login adapter is **not implemented here**. Reelflow does not reuse Codex or Claude Code session credentials. OpenRouter sign-in/API credentials are the supported unattended path.

## Development

```sh
python3 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
# Optional source development only; deployment uses Docker Compose above.
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8080 --no-access-log
.venv/bin/python -m app.worker
.venv/bin/python -m pytest -q
node --test tests/frontend.test.cjs
```

Install FFmpeg and FFprobe on the host for local development. Docker includes them. For source development, run the web and worker commands in separate terminals; the Docker launcher starts both automatically. Run only one deployment per local data directory; a process lock prevents overlapping worker/cron passes.

## Architecture

FastAPI serves the interface and authenticated API. Session keys, encryption keys and a generated admin password are initialized under a process lock in the persistent data volume, so both processes and later restarts share the same installation. The supervised Python worker handles media, captions, planning, account sync, publishing and notices. SQLite WAL stores application records; processed footage and thumbnails live beside it. Tokens are encrypted with Fernet using a separately retained key. Signed 48-hour, clip-specific media URLs allow Instagram to fetch only the intended MP4, including byte ranges, without exposing the dashboard or library.

See [operations and integration details](docs/OPERATIONS.md) for failure states, data retention and practical limits.
