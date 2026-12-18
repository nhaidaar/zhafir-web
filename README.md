# Zhafir Web

Curriculum authoring with EmDash 1.8, Astro and Bun. Use Bun 1.4.2 and commit bun.lock. The framework CLIs also need a compatible Node runtime (tested on Node 24). Clone this repository into `kids-learning-app/zhafir-web` beside `../zhafir-api` and `../assets`. A sibling checkout outside the app still works via `../kids-learning-app/zhafir-api`. Override them with absolute ZHAFIR_API and ZHAFIR_ASSETS paths. Install the API's locked dependencies first.

## Open the editor

On a new checkout run the following.

```sh
bun install --frozen-lockfile
bun run seed
bun run dev
```

Run seed once. It refuses to replace data.db. Open [the local admin](http://localhost:4321/admin), choose **Sample content** during setup and create a local passkey. Keep the server on loopback. Wait for **Saved** and leave everything as drafts. Publishing inside EmDash blocks the catalog export.

For an existing local editor, stop the server and back up data.db and uploads. Run `bun seed.mjs --schema` followed by `bun x --no-install emdash seed seed/seed.json --on-conflict update --no-content` to update the fields without reseeding drafts.

## Add a lesson

Use **Add New** in each collection. Use short unique editor labels and stable URL slugs. The editor label helps locate a draft. The lesson title appears in the app.

1. Under **Lessons**, choose a short lowercase slug with hyphens. It becomes the level ID. Pick a bundled cover. For each artwork row choose a picture or upload a static PNG. Use at least one row and at most four uploads per lesson. Each upload must be at most 256 KiB and 1024 × 1024 pixels. Built-in scenes use their own artwork. Quiz pictures stay bundled. Enter a title, material and example. Leave seconds blank for a regular quiz. Leave draw count blank to use all questions. Pick a scene only when its interaction matches the lesson. For village, keep the road and house choices in that order.
2. Under **Practice steps**, select the lesson. Start positions at 1. Provide a prompt, explanation and at least two choices with one correct answer. Set per group on the lesson if using groups. Additional steps become follow-ups.
3. Under **Questions**, link each question to the lesson. Use a unique question key per lesson and a position starting at 1. Include a hint and explanation. Use the table below to fill only the fields for the selected type.
4. Under **Placements**, select the lesson and path, position, positive XP and nonnegative coins. Add a separate placement for each additional path. Keep positions consecutive. A shared path like a-mtk affects grades 1 and 2. The b-mtk and 4-mtk paths can assign different rewards to one shared lesson.
5. Review the exported diff and affected grades. Keep existing IDs, links and placement paths stable. Changes to map membership or new bundled artwork still require an app or source catalog change.

| Type | Fields |
| --- | --- |
| Single or multiple choice | Enter choices and mark the correct ones. Single choice requires one. |
| True or false | Enter Benar then Salah and check one. |
| Image choice | Give every choice a unique label and a picture. Mark one correct. |
| Matching | Use solutions with one stem and answer per row. |
| Ordering | Use solutions in correct order. Leave stems blank. |
| Counting | Set items and item picture. Enter one solution with the correct count. |
| Fill blank | Select a blank mode. Bank uses choices. Other modes use solutions, one accepted answer per row. |

## Review and publish

```sh
bun run export draft-review.json
bun run review draft-review.json
```

One SQL statement reads the current drafts and references. Export validates against the app artwork and API schema, increments the source revision and refuses to overwrite an existing file. Review shows a normalized diff, the affected maps for edited lessons and a SHA-256 digest bound to the source and candidate. A changed file needs a fresh review.

Export checks the selected EmDash media records, decodes each PNG and saves a private copy in `.emdash/illustrations/`. Inspect the PNGs listed by review. The catalog contains SHA-256 references only. Keep the copies with the candidate until publication. Changes to the CMS originals require a fresh export to appear in the candidate.

Local publication writes the approved copies to the API checkout’s local R2 before updating D1. For staging, obtain approval for the R2 write, then run `bun run media:staging draft-staging.json <digest>` before submitting the API catalog. This copies new images to the private staging bucket. It does not deploy the catalog. Retain every `illustrations/` object for older revisions. Deploy compatible app and API versions before publishing the first lesson with uploads.

A maintainer can approve the reviewed candidate for **local** publication using `bun run publish:local draft-review.json <digest>`. This writes to the configured API checkout's local D1. The digest detects changes. It does not authenticate a reviewer. For staging, submit the reviewed file as content/catalog.json in the API repository for a separate PR and owner approval. The API's Alchemy release process remains the only deployment path. Never overwrite a published revision. Before refreshing a checkout for a new source revision, archive the previous database and outstanding drafts.

## Cloudflare staging

[Worker setup](https://developers.cloudflare.com/workers/framework-guides/web-apps/emdash/) uses one staging Worker, `zhafir-web-staging`, and a dedicated D1 database, `zhafir-web-db-staging`. Astro prerenders the homepage as static HTML. Cloudflare Access authenticates the editor without Astro session KV. EmDash stores uploads in the API stack’s existing private R2 bucket, `zhafir-bucket-staging`, through the `MEDIA` binding. Keep public bucket access disabled. Access covers the media file route under `/_emdash/api/media/file/`. Uploading a file does not publish it to learners. The local Node editor keeps its passkey sessions and local storage. The public homepage is a short introduction while the full landing page is in development.

| Environment | Public homepage | CMS entry | Separate API |
| --- | --- | --- | --- |
| Staging | `https://zhafir-staging.naufal.work/` | `/admin` | `api.zhafir-staging.naufal.work` |
| Production (planned) | `https://zhafir.naufal.work/` | `/admin` | `api.zhafir.naufal.work` |

The staging Access application protects `/admin`, `/admin/*`, `/_emdash` and `/_emdash/*`. The short entry redirects to `/_emdash/admin/`. The same Access policy covers setup and the CMS API. The root stays public. Worker preview URLs and workers.dev are disabled.

1. Confirm the hostname and use an existing restricted Access group. Configure the Alchemy OAuth profile. Copy .env.example to .env.staging and enter the Access team domain, Access group UUID and a separate EmDash encryption key privately. Keep environment files out of Git. Use [EmDash Access authentication](https://docs.emdashcms.com/guides/authentication/). Restrict the staging group to the designated Cloudflare account email only. The first EmDash sign-in becomes administrator. EmDash retains that role across logins. Any future accounts default to subscriber. Keep parent identities separate.
2. Run `bun run plan:staging` and inspect the specific resources. Obtain explicit approval for this one deployment before `bun run deploy:staging`. No API deployment is included.
3. Check the web database against the deployment manifest as described below. Complete this before the first administrator opens setup, even when Alchemy reports no infrastructure changes.
4. Confirm the homepage opens anonymously and Access blocks anonymous requests to both CMS paths, the CMS API and a known uploaded media URL at the edge before opening setup as the administrator. Choose **Sample content** once. Sign in again and verify the administrator can save a test draft. Keep it unpublished.
5. A release operator with D1 and R2 read access can use `bun run export draft-staging.json d1-staging` with Wrangler authenticated to the staging account. Review the diff, revert test edits and verify the baseline again. Keep the API catalog intact during this test.

### Staging database migrations

Use the `.emdash/migrations.json` generated by the deployed Worker build. If it is missing, check out the deployed commit, install the locked dependencies and run `bun --env-file=.env.staging run build:worker`. Supply `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` privately to the EmDash CLI. Keep these credentials out of Git and the Worker bundle.

1. Run `bun run migrations:staging --status`. Match the account and database UUID to the web Worker's DB binding for `zhafir-web-db-staging`. Stop on unknown migrations or an active migration lock.
2. If migrations are pending, run `bun run migrations:staging` and confirm the displayed target. For a noninteractive run, pass `--expected-target-fingerprint` with the verified target fingerprint.
3. Run `bun run migrations:staging --check`. Require a successful exit, no pending or unknown migrations and no held lock before testing sign-in. A redirect to Access alone verifies only the edge policy.

If an interrupted migration left a lock, confirm the process ended and the lock ID has stayed unchanged. Use `bun run migrations:staging --take-over-lock <id>` to resume that specific migration run. Check the status again before any retry.

## Verification

```sh
bunx playwright install chromium
bun run verify
bun run verify:worker
```

The first suite checks the infrastructure types, catalog, frozen install, Node build, editor changes and authenticated uploads and content creation in Chromium. It checks the published image bytes in local R2. It publishes both revisions into a disposable local D1, retries and checks the stored lesson and grade rewards. The second builds the Worker with a test Access domain, starts local Wrangler and checks the generated D1, R2 and static asset bindings, prerendered homepage, admin redirect, anonymous draft denial and D1 export with a local R2 image. Both use temporary databases. Neither deploys.

The exporter depends on the pinned EmDash storage schema. Run both suites before upgrades. The example tests target catalog revision 2.
