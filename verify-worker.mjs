import { chromium } from 'playwright'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { baseline } from './seed.mjs'
import { execFileSync } from 'node:child_process'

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
    assert.match(await home.text(), /Zhafir/)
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
  const object = 'zhafir-cms-staging/test/round-trip'
  const run = (...args) =>
    execFileSync('bun', ['run', 'wrangler', 'r2', 'object', ...args, ...config], { env })
  const sample = dir + '/sample'
  await Bun.write(sample, 'zhafir')
  run('put', object, '--file', sample)
  assert.equal(run('get', object, '--pipe').toString(), 'zhafir')
  console.log('Worker authentication, D1 catalog and R2 round-trip passed locally')
} finally {
  await browser?.close()
  server.kill()
  await server.exited
  rmSync(dir, { recursive: true, force: true })
}
