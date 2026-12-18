import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync, symlinkSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { Database } from 'bun:sqlite'
import { chromium } from 'playwright'
import { api, baseline, seed } from './seed.mjs'

const dir = mkdtempSync(tmpdir() + '/zhafir-web-')
const worker = dir + '/worker'
const env = {
  ...process.env,
  ZHAFIR_API: api,
  ZHAFIR_ASSETS: process.env.ZHAFIR_ASSETS ?? api + '/../assets',
  ASTRO_TELEMETRY_DISABLED: '1',
  WRANGLER_SEND_METRICS: 'false',
  WRANGLER_HIDE_BANNER: 'true',
}
function run(cwd, ...args) {
  const out = execFileSync('bun', args, { cwd, env, encoding: 'utf8' })
  console.log(out.trim().split('\n').at(-1))
  return out
}
let server, browser
try {
  for (const name of [
    'astro.config.mjs',
    'src',
    'bun.lock',
    'package.json',
    'seed.mjs',
    'export.mjs',
    'media.mjs',
    'release.mjs',
  ]) {
    cpSync(name, dir + '/' + name, { recursive: true })
  }
  run(dir, 'install', '--frozen-lockfile')
  run(dir, 'run', 'seed')
  run(dir, 'run', 'export', 'initial.json')
  assert.deepEqual(await Bun.file(dir + '/initial.json').json(), {
    ...baseline,
    revision: baseline.revision + 1,
  })
  run(dir, 'run', 'build')
  const port = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() })
  const url = 'http://localhost:' + port.port
  const portNumber = port.port
  port.stop(true)
  server = Bun.spawn(['bun', 'dist/server/entry.mjs'], {
    cwd: dir,
    env: { ...env, EMDASH_SITE_URL: url, HOST: '127.0.0.1', PORT: String(portNumber) },
    stdout: 'inherit',
    stderr: 'inherit',
  })
  browser = await chromium.launch()
  const p = await browser.newPage()
  p.on('response', (r) => {
    if (r.status() >= 400) console.log(r.status(), r.url().split('?')[0])
  })
  const cdp = await p.context().newCDPSession(p)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  p.setDefaultTimeout(12000)
  const click = (name) => p.getByText(name, { exact: true }).first().click()
  for (let i = 0; i < 50; i++) {
    if (await fetch(url).catch(() => false)) break
    await Bun.sleep(100)
  }
  await p.goto(url)
  await p.getByRole('heading', { name: 'Zhafir' }).waitFor()
  await p.goto(url + '/admin')
  await p.getByPlaceholder('My Awesome Blog').fill('Zhafir')
  await click('Continue →')
  await p.getByPlaceholder('you@example.com').fill('editor@example.invalid')
  await p.getByPlaceholder('Jane Doe').fill('Local editor')
  await click('Continue →')
  await click('Create passkey')
  await click('Open the dashboard')
  await click('Get Started')
  const db = new Database(dir + '/data.db', { readonly: true })
  async function edit(kind, slug, field, value) {
    const { id } = db.query('SELECT id FROM ec_' + kind + ' WHERE slug=?').get(slug)
    await p.goto(url + '/_emdash/admin/content/' + kind + '/' + id + '?locale=en')
    const input = p.locator('[id="field-' + field + '"]')
    await input.waitFor()
    const saved = p.waitForResponse(
      (r) =>
        r.url().includes('/content/' + kind + '/' + id) &&
        ['PUT', 'PATCH'].includes(r.request().method()),
    )
    await input.fill(value)
    await input.blur()
    assert((await saved).ok())
    await p.getByText('Saved', { exact: true }).first().waitFor()
  }
  const expected = structuredClone(baseline)
  expected.revision++
  const level = expected.levels.find((l) => l.id === 'b-mtk-1')
  level.lesson.example += ' 🍊'
  await edit('lessons', level.id, 'example', level.lesson.example)
  await edit('practices', 'b-mtk-1-step-1', 'prompt', 'Empat keranjang. Berapa jumlah jeruknya?')
  level.lesson.followUps[0].prompt = 'Empat keranjang. Berapa jumlah jeruknya?'
  await edit('placements', 'b-mtk-b-mtk-1', 'coins', '15')
  expected.paths.find((p) => p.id === 'b-mtk').levels[0].coins = 15
  await edit('questions', 'b-mtk-1-equal', 'choices.2.choice', '4 + 1')
  level.quiz.questions.find((q) => q.id === 'equal').options[2] = '4 + 1'
  await edit('questions', 'b-mtk-1-baskets', 'solutions.1.stem', '3 keranjang 🍊')
  level.quiz.questions.find((q) => q.id === 'baskets').stems[1] = '3 keranjang 🍊'
  await edit('lessons', 'b-bhs-1', 'seconds', '95')
  expected.levels.find((l) => l.id === 'b-bhs-1').quiz.seconds = 95
  // Create a new lesson and its related drafts through EmDash's authenticated API.
  const id = 'new-oranges'
  const template = baseline.levels.find((x) => x.id === 'a-mtk-1')
  const fresh = structuredClone(template)
  fresh.id = id
  fresh.title = 'New lesson'
  fresh.art = level.art
  fresh.lesson.scene = 'shareOranges'
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  )
  const upload = await p.request.post(url + '/_emdash/api/media', {
    headers: { 'X-EmDash-Request': '1', Origin: url },
    multipart: { file: { name: 'lesson.png', mimeType: 'image/png', buffer: png } },
  })
  assert(upload.ok(), 'EmDash upload failed ' + upload.status())
  const image = (await upload.json()).data.item
  const key = 'illustrations/431ced6916a2a21a156e38701afe55bbd7f88969fbbfc56d7fe099d47f265460'
  fresh.lesson.artwork = [key]
  expected.levels.push(fresh)
  let lessonId
  for (const [kind, items] of Object.entries(seed.content)) {
    for (const row of items.filter(
      (x) => x.slug === template.id || x.data.lesson === '$ref:' + template.id,
    )) {
      const data = structuredClone(row.data)
      data.title = 'New ' + row.slug
      delete data.lesson
      if (kind === 'lessons')
        Object.assign(data, {
          artwork: [{ picture: null, upload: { id: image.id, src: image.url } }],
          lesson_title: fresh.title,
          scene: fresh.lesson.scene,
          cover: fresh.art,
        })
      if (kind === 'placements') {
        const path = expected.paths.find((p) => p.id === data.path_key)
        data.position = path.levels.length + 1
        path.levels.push({ id, xp: data.xp, coins: data.coins })
      }
      const response = await p.request.post(url + '/_emdash/api/content/' + kind, {
        headers: { 'X-EmDash-Request': '1', Origin: url },
        data: {
          slug: row.slug.replace(template.id, id),
          data,
          status: 'draft',
          references: lessonId ? { lesson: [lessonId] } : undefined,
        },
      })
      if (!response.ok())
        throw Error(kind + ' ' + response.status() + ' ' + (await response.text()).slice(0, 300))
      if (kind === 'lessons') lessonId = (await response.json()).data.item.id
    }
  }
  db.close()
  run(dir, 'run', 'export')
  const removed = await p.request.delete(url + '/_emdash/api/media/' + image.id, {
    headers: { 'X-EmDash-Request': '1', Origin: url },
  })
  assert(removed.ok(), 'Could not remove the test upload after export')
  const draft = dir + '/draft.json'
  assert.deepEqual(await Bun.file(draft).json(), expected)
  console.log('Browser changes matched the full catalog')
  mkdirSync(worker)
  for (const name of [
    'wrangler.jsonc',
    'package.json',
    'src',
    'scripts',
    'migrations',
    'content/catalog.json',
  ]) {
    cpSync(api + '/' + name, worker + '/' + name, { recursive: true })
  }
  symlinkSync(api + '/node_modules', worker + '/node_modules')
  run(worker, 'run', 'db:migrate')
  run(worker, 'run', 'content:check', draft)
  run(worker, 'run', 'content:publish')
  const digest = run(dir, 'run', 'review', draft).trim().split(' ').at(-1)
  env.ZHAFIR_API = worker
  run(dir, 'run', 'publish:local', draft, digest)
  const file = dir + '/published.png'
  run(
    worker,
    'run',
    'wrangler',
    'r2',
    'object',
    'get',
    'zhafir-bucket-local/' + key,
    '--local',
    '--file',
    file,
  )
  assert.deepEqual(Buffer.from(await Bun.file(file).arrayBuffer()), png)
  assert.equal(JSON.parse(run(worker, 'run', 'content:publish', draft)).status, 'unchanged')
  const sql =
    "SELECT p.revision, p.grade, p.coins, json_extract(l.content,'$.lesson.example') AS example FROM placements p JOIN lesson_packages l USING (revision,level_id) WHERE p.level_id='b-mtk-1' ORDER BY p.revision,p.grade"
  const rows = JSON.parse(
    run(
      worker,
      'x',
      '--no-install',
      'wrangler',
      'd1',
      'execute',
      'DB',
      '--local',
      '--json',
      '--command',
      sql,
    ),
  )[0].results
  assert.deepEqual(
    rows,
    [baseline, expected].flatMap((c) =>
      [3, 4].map((grade) => ({
        revision: c.revision,
        grade,
        coins: c === expected && grade === 3 ? 15 : 10,
        example: c.levels.find((l) => l.id === level.id).lesson.example,
      })),
    ),
  )
  const added = JSON.parse(
    run(
      worker,
      'x',
      '--no-install',
      'wrangler',
      'd1',
      'execute',
      'DB',
      '--local',
      '--json',
      '--command',
      "SELECT revision, grade FROM placements WHERE level_id='new-oranges' ORDER BY grade",
    ),
  )[0].results
  assert.deepEqual(added, [
    { revision: expected.revision, grade: 1 },
    { revision: expected.revision, grade: 2 },
  ])
  console.log('Local publication preserved both revisions and isolated grade rewards')
} finally {
  await browser?.close()
  server?.kill()
  if (server) await server.exited
  rmSync(dir, { recursive: true, force: true })
}
