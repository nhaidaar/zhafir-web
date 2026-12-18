import { prepareMedia } from './media.mjs'
import { isDeepStrictEqual } from 'node:util'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { api, baseline, validateArtwork } from './seed.mjs'
const { readCatalog } = await import(api + '/src/modules/curriculum/service.ts')

export function review(draft) {
  validateArtwork(readCatalog(draft))
  assert.equal(draft.revision, baseline.revision + 1, 'Refresh the release candidate')
  return createHash('sha256')
    .update(JSON.stringify([baseline, draft]))
    .digest('hex')
}
export function approve(draft, digest) {
  assert.equal(review(draft), digest, 'Review this exact candidate before publication')
  return draft
}

if (import.meta.main) {
  const [action, file, digest] = process.argv.slice(2)
  assert(
    file && ['review', 'publish-local', 'media-staging'].includes(action),
    'Expected review, media-staging or publish-local and a candidate filename',
  )
  const draft = await Bun.file(file).json()
  const dir = mkdtempSync(tmpdir() + '/zhafir-review-')
  try {
    const candidate = dir + '/candidate.json'
    const save = (name, data) =>
      writeFileSync(name, JSON.stringify(readCatalog(data), null, 2) + '\n')
    save(candidate, draft)
    if (action === 'review') {
      const hash = review(draft)
      prepareMedia(draft, action)
      save(dir + '/current.json', baseline)
      const result = Bun.spawnSync(
        [
          'git',
          'diff',
          '--no-index',
          '--no-ext-diff',
          '--no-textconv',
          dir + '/current.json',
          candidate,
        ],
        { stdout: 'inherit', stderr: 'inherit' },
      )
      assert([0, 1].includes(result.exitCode), 'Could not display the changes')
      for (const level of draft.levels) {
        const before = baseline.levels.find((l) => l.id === level.id)
        if (isDeepStrictEqual(level, before)) continue
        const paths = draft.paths.filter((p) => p.levels.some((x) => x.id === level.id))
        console.log(
          before ? 'Edited' : 'Added',
          level.id,
          paths.map((p) => p.id + ' (grades ' + p.grades.join(', ') + ')').join(', '),
        )
      }
      console.log('Review digest', hash)
    } else {
      approve(draft, digest)
      prepareMedia(draft, action)
      if (action === 'publish-local')
        execFileSync('bun', ['run', 'content:publish', candidate], { cwd: api, stdio: 'inherit' })
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
