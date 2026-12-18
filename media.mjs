import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import sharp from 'sharp'
import { api, baseline } from './seed.mjs'

const digest = (bytes, algorithm = 'sha256') => createHash(algorithm).update(bytes).digest('hex')
const cache = '.emdash/'
const bucket = 'zhafir-bucket-staging/'

export async function snapshotImage(source, key, size, hash) {
  assert(
    /^[a-z0-9_-]+\.png$/i.test(key) && size > 0 && size <= 256 * 1024,
    'Use a PNG up to 256 KiB',
  )
  const target =
    source === 'd1-local'
      ? [
          '--local',
          '--config',
          'wrangler.local.jsonc',
          ...(process.env.ZHAFIR_D1_STATE ? ['--persist-to', process.env.ZHAFIR_D1_STATE] : []),
        ]
      : ['--remote']
  const bytes =
    source === 'sqlite'
      ? readFileSync('uploads/' + key)
      : execFileSync('bun', [
          'run',
          'wrangler',
          'r2',
          'object',
          'get',
          bucket + key,
          ...target,
          '--pipe',
        ])
  assert(
    bytes.length === size && (!hash || hash === 'sha1:' + digest(bytes, 'sha1')),
    'Media changed during export',
  )
  const image = sharp(bytes, { limitInputPixels: 1024 * 1024 })
  const meta = await image.metadata()
  assert(
    meta.format === 'png' && meta.width <= 1024 && meta.height <= 1024 && !bytes.includes('acTL'),
    'Use a static PNG up to 1024 × 1024',
  )
  await image.raw().toBuffer()
  const name = 'illustrations/' + digest(bytes)
  await Bun.write(cache + name + '.png', bytes)
  return name
}

const keys = (catalog) =>
  new Set(
    catalog.levels.flatMap((l) => l.lesson.artwork).filter((k) => k.startsWith('illustrations/')),
  )
export function prepareMedia(draft, action) {
  const published = keys(baseline)
  for (const key of keys(draft)) {
    if (published.has(key)) continue
    const file = cache + key + '.png'
    const bytes = readFileSync(file)
    assert(key === 'illustrations/' + digest(bytes), 'Re-export changed artwork')
    if (action === 'review') {
      console.log('Inspect', file)
      continue
    }
    const local = action === 'publish-local'
    const object = (local ? 'zhafir-bucket-local/' : bucket) + key
    execFileSync(
      'bun',
      [
        'run',
        'wrangler',
        'r2',
        'object',
        'put',
        object,
        local ? '--local' : '--remote',
        '--pipe',
        '--content-type',
        'image/png',
      ],
      { cwd: api, input: bytes },
    )
  }
}
