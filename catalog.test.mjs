import { test, expect, afterAll } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { Database } from 'bun:sqlite'
import { baseline, seed } from './seed.mjs'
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

test('all curriculum entries round-trip through EmDash with only a new revision', () => {
  expect(exportCatalog(db)).toEqual({ ...baseline, revision: baseline.revision + 1 })
})

for (const [label, sql] of [
  ['lost placement', 'DELETE FROM ec_placements'],
  ['missing lesson link', 'DELETE FROM _emdash_content_references'],
  ['negative coins', 'UPDATE ec_placements SET coins=-1'],
  ['ambiguous order', 'UPDATE ec_questions SET position=1'],
  ['empty answer set', "UPDATE ec_questions SET choices='[]' WHERE slug='b-mtk-1-equal'"],
  ['oversized quiz', 'UPDATE ec_lessons SET draw_count=99'],
]) {
  test('rejects ' + label, () => {
    db.run('BEGIN')
    try {
      db.run(sql)
      expect(() => exportCatalog(db)).toThrow()
    } finally {
      db.run('ROLLBACK')
    }
  })
}
