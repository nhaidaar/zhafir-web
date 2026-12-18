import { chromium } from 'playwright'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { baseline } from './seed.mjs'
import { execFileSync } from 'node:child_process'

const output = '.cloudflare/output/v1/workers/default'
const worker = await Bun.file(output + '/worker.config.json').json()
assert.deepEqual(worker.env, {
  DB: { type: 'd1' },
  MEDIA: { type: 'r2' },
  ASSETS: { type: 'assets' },
})
const configs = new Bun.Glob('bundle/chunks/config_*.mjs')
const chunks = await Array.fromAsync(configs.scan({ cwd: output, absolute: true }))
const auth = (await Promise.all(chunks.map((path) => Bun.file(path).text()))).find((text) =>
  text.includes('CF_ACCESS_AUDIENCE'),
)
assert(auth && /"defaultRole":\s*10,/.test(auth), 'Default to subscriber')
assert(/"syncRoles":\s*false/.test(auth), 'Email login must preserve the first administrator role')
const homepage = await Bun.file(output + '/assets/index.html').text()
assert.match(homepage, /Zhafir/)

const dir = mkdtempSync(tmpdir() + '/zhafir-worker-')
const env = {
  ...process.env,
  WRANGLER_HIDE_BANNER: 'true',
  WRANGLER_SEND_METRICS: 'false',
  ZHAFIR_D1_STATE: dir,
}
const port = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() })
const origin = 'http://127.0.0.1:' + port.port
const config = ['--local', '--config', 'wrangler.local.jsonc', '--persist-to', dir]
const args = ['dev', ...config, '--ip', '127.0.0.1', '--port', String(port.port)]
port.stop(true)
const server = Bun.spawn(['node_modules/.bin/wrangler', ...args], {
  env,
  stdout: 'ignore',
  stderr: 'ignore',
})
let browser
try {
  for (let i = 0; i < 100; i++) {
    if (await fetch(origin).catch(() => false)) break
    await Bun.sleep(150)
  }
  browser = await chromium.launch()
  const page = await browser.newPage()
  async function checkPublicRoutes() {
    const home = await fetch(origin, { redirect: 'manual' })
    assert.equal(home.status, 200, 'Homepage must be public')
    assert.equal(await home.text(), homepage)
    for (const path of ['/admin', '/admin/']) {
      const entry = await fetch(origin + path, { redirect: 'manual' })
      assert.equal(entry.status, 302)
      assert.equal(new URL(entry.headers.get('location'), origin).href, origin + '/_emdash/admin/')
    }
  }
  await checkPublicRoutes()
  await page.goto(origin + '/admin')
  await page.getByPlaceholder('My Awesome Blog').fill('Zhafir')
  await page.getByText('Continue →').click()
  await page.getByText('Authentication failed').waitFor()
  await checkPublicRoutes()
  const response = await fetch(origin + '/_emdash/api/content/lessons')
  assert.equal(response.status, 401)
  const file = dir + '/draft.json'
  execFileSync('bun', ['export.mjs', file, 'd1-local'], { env })
  assert.deepEqual(await Bun.file(file).json(), { ...baseline, revision: baseline.revision + 1 })
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  )
  const object = 'zhafir-bucket-staging/example.png'
  execFileSync('bun', ['run', 'wrangler', 'r2', 'object', 'put', object, ...config, '--pipe'], {
    env,
    input: png,
  })
  const sql = `INSERT INTO media (id,filename,storage_key,mime_type,size)
    VALUES ('example','example.png','example.png','image/png',${png.length});
    UPDATE ec_lessons SET artwork='[{"upload":{"id":"example"}}]' WHERE slug='b-mtk-1'`
  execFileSync('bun', ['run', 'wrangler', 'd1', 'execute', 'DB', ...config, '--command', sql], {
    env,
  })
  execFileSync('bun', ['export.mjs', dir + '/uploaded.json', 'd1-local'], { env })
  const draft = await Bun.file(dir + '/uploaded.json').json()
  assert.deepEqual(draft.levels.find((l) => l.id === 'b-mtk-1').lesson.artwork, [
    'illustrations/431ced6916a2a21a156e38701afe55bbd7f88969fbbfc56d7fe099d47f265460',
  ])
  console.log('Static homepage, Worker authentication and D1/R2 catalog passed locally')
} finally {
  await browser?.close()
  server.kill()
  await server.exited
  rmSync(dir, { recursive: true, force: true })
}
