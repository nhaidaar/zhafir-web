# Zhafir Web

Local curriculum authoring with Astro, EmDash 1.8 and SQLite. Use Bun 1.4.2 and commit bun.lock. The Astro and EmDash CLIs also need a compatible Node runtime (tested with Node 24). Keep the Worker checkout at ../kids-learning-app/zhafir-api or set ZHAFIR_API to its absolute path. Install the Worker's locked dependencies with Bun first.

## Open the editor

On a fresh checkout run these commands.

```sh
bun install --frozen-lockfile
bun run seed
bun run dev
```

Run seed once. The current workspace is already seeded. It refuses to replace an existing data.db. Open [the local admin](http://localhost:4321/_emdash/admin/), choose **Sample content** during setup and create your own local passkey. Keep this development server on loopback. Keep edits as drafts. Wait for **Saved** before exporting.

## Edit the catalog

The 185 drafts cover 33 lessons, 34 practice steps, 83 questions and 35 placements. The API expands shared paths into 26 grade maps and 59 placements. The catalog label shows the original name and affected paths. Keep that label, slugs and references intact.

- **Lessons** edits the shared title, material, example, quiz duration and draw count. Empty seconds gives a regular quiz. Empty draw count uses all questions.
- **Practice steps** edits prompts, hints, explanations and choices. Mark one correct choice. Keep the step order.
- **Questions** uses numbered positions within a lesson. For choices, mark correct answers alongside the labels. Keep image and true/false labels intact. For matching, pair a stem and answer in each solution row. For ordering, list solutions in order. For free input, list accepted answers. Keep the unused repeater empty.
- **Placements** sets path order, positive XP and nonnegative coins. Positions start at one with no gaps. Editing b-mtk changes grade 3. Editing 4-mtk changes grade 4. A shared path like a-mtk affects both grades 1 and 2.

The current workflow edits existing material. New entries, changes to grade membership, question types, artwork and activity configuration need a source catalog update. The original API catalog supplies those fields. An updated source requires a fresh workspace. Preserve the previous database and review any outstanding drafts first.

## Review a candidate

```sh
bun run export draft-review.json
git diff --no-index ../kids-learning-app/zhafir-api/content/catalog.json draft-review.json
```

Export reads one SQLite snapshot including saved drafts, proposes the next revision, calls the Worker's readCatalog validator and creates a new file. An existing filename is never replaced. A diff exits with 1 when changes exist. Review the revision, affected grades, answer keys and rewards. Exporting never publishes. EmDash's Publish action does not release a Zhafir catalog. Keep the API's checked-in release and publisher as the release path.

## Verify locally

```sh
bunx playwright install chromium
bun run verify
```

Verification uses temporary directories. It installs from bun.lock, seeds a clean CMS, exports with the server stopped, builds the app and edits real admin forms in Chromium with a disposable passkey. It compares the entire exported catalog, migrates an isolated local D1 database, publishes the baseline and edited candidate, retries publication and reads both versions back. The browser examples target revision 2. Update the examples when those lessons change.

The exporter depends on the pinned EmDash SQLite schema. Rerun verification before upgrades. Hosted D1 export, editor permissions, release approvals and deployment are outside this local workflow.
