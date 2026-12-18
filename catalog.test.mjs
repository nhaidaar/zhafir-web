import { test, expect, afterAll } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { Database } from 'bun:sqlite'
import { baseline, seed } from './seed.mjs'
import { approve, review } from './release.mjs'
import { exportCatalog } from './export.mjs'

const dir = mkdtempSync(tmpdir() + '/zhafir-catalog-')
await Bun.write(dir + '/seed.json', JSON.stringify(seed))
execFileSync('bun', [
  'x',
  '--no-install',
  'emdash',
  'seed',
  dir + '/seed.json',
  '--database',
  dir + '/data.db',
])
const db = new Database(dir + '/data.db')
afterAll(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

test('all curriculum entries round-trip through EmDash with only a new revision', async () => {
  expect(await exportCatalog(db)).toEqual({ ...baseline, revision: baseline.revision + 1 })
})

for (const [label, sql] of [
  ['missing CMS image', `UPDATE ec_lessons SET artwork='[{"upload":{"id":"missing"}}]'`],
  [
    'ambiguous artwork',
    `UPDATE ec_lessons SET artwork='[{"picture":"subjects/sempoa","upload":{"id":"missing"}}]'`,
  ],
  [
    'unreviewed raw object key',
    `UPDATE ec_lessons SET artwork='[{"picture":"illustrations/${'a'.repeat(64)}"}]'`,
  ],
  ['missing bundled cover', "UPDATE ec_lessons SET cover='missing-cover'"],
  [
    'changed question ID',
    "UPDATE ec_questions SET question_key='changed' WHERE slug='b-mtk-1-equal'",
  ],
  ['lost placement', 'DELETE FROM ec_placements'],
  ['missing lesson link', 'DELETE FROM _emdash_content_references'],
  ['negative coins', 'UPDATE ec_placements SET coins=-1'],
  ['ambiguous order', 'UPDATE ec_questions SET position=1'],
  ['empty answer set', "UPDATE ec_questions SET choices='[]' WHERE slug='b-mtk-1-equal'"],
  ['oversized quiz', 'UPDATE ec_lessons SET draw_count=99'],
]) {
  test('rejects ' + label, async () => {
    db.run('BEGIN')
    try {
      db.run(sql)
      await expect(exportCatalog(db)).rejects.toThrow()
    } finally {
      db.run('ROLLBACK')
    }
  })
}

test('a new shared lesson, practice, quiz and two grade placements survive export', async () => {
  const copy = structuredClone(seed)
  const id = 'new-oranges'
  for (const [kind, items] of Object.entries(copy.content)) {
    copy.content[kind] = items
      .filter((x) => x.slug === 'b-mtk-1' || x.data.lesson === '$ref:b-mtk-1')
      .map((x) => {
        x.id = x.slug = x.slug.replace('b-mtk-1', id)
        if (kind !== 'lessons') x.data.lesson = '$ref:' + id
        if (kind === 'placements') {
          x.data.position = baseline.paths.find((p) => x.slug === p.id + '-' + id).levels.length + 1
        }
        if (kind === 'lessons') x.data.scene = 'shareOranges'
        return x
      })
  }
  const file = dir + '/added.json'
  writeFileSync(file, JSON.stringify(copy))
  execFileSync('bun', ['x', '--no-install', 'emdash', 'seed', file, '--database', dir + '/data.db'])
  const result = await exportCatalog(db)
  const level = result.levels.find((l) => l.id === id)
  expect(level.lesson.scene).toBe('shareOranges')
  expect(level.quiz.questions).toHaveLength(4)
  expect(result.paths.filter((p) => p.levels.at(-1).id === id)).toHaveLength(2)
})

test('review approval is bound to exactly the reviewed snapshot', async () => {
  const draft = await exportCatalog(db)
  const digest = review(draft)
  expect(() => approve(draft, 'bad')).toThrow()
  expect(approve(draft, digest)).toEqual(draft)
  draft.paths[0].levels[0].coins++
  expect(() => approve(draft, digest)).toThrow()
})

test('a manually changed candidate with an unknown artwork key cannot be approved', async () => {
  const draft = await exportCatalog(db)
  draft.levels[0].art = 'missing-cover'
  expect(() => review(draft)).toThrow()
})
