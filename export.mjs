import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { writeFileSync } from 'node:fs'
import { api, baseline, seed, options } from './seed.mjs'

const { readCatalog } = await import(api + '/src/modules/curriculum/service.ts')

// EmDash 1.8 stores the current draft separately from the seeded content.
function snapshot(db) {
  const entries = new Map()
  for (const [kind, expected] of Object.entries(seed.content)) {
    const rows = db
      .query(
        `SELECT e.*, r.data AS draft, l.slug AS linked, l.translation_group AS lesson_group
   FROM ec_${kind} e
   LEFT JOIN revisions r ON r.id=e.draft_revision_id AND r.entry_id=e.id AND r.collection=?
   LEFT JOIN _emdash_content_references c ON c.parent_group=e.translation_group
     AND c.relation_id=(SELECT id FROM _emdash_relations WHERE slug=?)
   LEFT JOIN ec_lessons l ON l.translation_group=c.child_group AND l.deleted_at IS NULL
   WHERE e.deleted_at IS NULL`,
      )
      .all(kind, kind + '_lesson')
    assert.deepEqual(
      rows.map((x) => x.slug).sort(),
      expected.map((x) => x.slug).sort(),
      kind + ' entry set changed',
    )
    for (const row of rows) {
      const original = expected.find((x) => x.slug === row.slug).data
      assert.equal(row.status, 'draft', row.slug + ' must remain a draft')
      assert(!row.draft_revision_id || row.draft, row.slug + ' missing draft')
      const data = row.draft ? JSON.parse(row.draft) : row
      assert(!data._slug || data._slug === row.slug, row.slug + ' changed slug')
      assert.equal(data.title, original.title, row.slug + ' changed identifying label')
      if (kind !== 'lessons') {
        assert.equal('$ref:' + row.linked, original.lesson, row.slug + ' changed lesson')
        if (data._references?.lesson)
          assert.deepEqual(data._references.lesson, [row.lesson_group], row.slug + ' draft link changed')
      }
      for (const key of ['choices', 'solutions']) {
        if (typeof data[key] === 'string') data[key] = JSON.parse(data[key])
      }
      assert(!entries.has(row.slug), 'Duplicate entry ' + row.slug)
      entries.set(row.slug, data)
    }
  }
  return entries
}

function ordered(items, key, entries) {
  return items
    .map((item) => ({ item, edit: entries.get(key(item)) }))
    .sort((a, b) => a.edit.position - b.edit.position)
    .map(({ item, edit }, i) => {
      assert.equal(edit.position, i + 1, key(item) + ' invalid or duplicate position')
      return item
    })
}
function applyPrompt(target, edit) {
  target.prompt = edit.prompt
  target.explanation = edit.explanation
  if (edit.hint) target.hint = edit.hint
  else delete target.hint
}
export function exportCatalog(db) {
  const entries = db.transaction(() => snapshot(db))()
  const catalog = structuredClone(baseline)
  catalog.revision++
  for (const level of catalog.levels) {
    const { id, lesson, quiz } = level
    const edit = entries.get(id)
    level.title = edit.lesson_title
    lesson.material = edit.material
    lesson.example = edit.example
    if (edit.seconds != null) quiz.seconds = edit.seconds
    else delete quiz.seconds
    if (edit.draw_count != null) quiz.count = edit.draw_count
    else delete quiz.count
    for (const [i, step] of [lesson, ...(lesson.followUps ?? [])].entries()) {
      const data = entries.get(id + '-step-' + i)
      assert.equal(data.position, i + 1, id + ' practice order is fixed')
      applyPrompt(step, data)
      assert.equal(
        data.choices?.filter((x) => x.correct === true).length,
        1,
        id + ' needs one practice answer',
      )
      step.choices = data.choices.map((x) => x.choice)
      step.correctIndex = data.choices.findIndex((x) => x.correct === true)
    }
    const key = (q) => id + '-' + q.id
    quiz.questions = ordered(quiz.questions, key, entries)
    for (const q of quiz.questions) {
      const data = entries.get(key(q))
      applyPrompt(q, data)
      if (options(q)) {
        assert(!data.solutions?.length && data.choices?.length, key(q) + ' needs choices only')
        const labels = data.choices.map((x) => x.choice)
        if (q.options) q.options = labels
        else assert.deepEqual(labels, options(q), key(q) + ' fixed image or boolean labels')
        q.answers = data.choices.filter((x) => x.correct === true).map((x) => x.choice)
      } else {
        assert(!data.choices?.length && data.solutions?.length, key(q) + ' needs solutions only')
        q.answers = data.solutions.map((x) => x.answer)
        if (q.type === 'matching') q.stems = data.solutions.map((x) => x.stem)
        else assert(!data.solutions.some((x) => x.stem), key(q) + ' only matching uses stems')
      }
    }
  }
  for (const path of catalog.paths) {
    const key = (slot) => path.id + '-' + slot.id
    path.levels = ordered(path.levels, key, entries)
    for (const slot of path.levels) {
      const { xp, coins } = entries.get(key(slot))
      assert(
        Number.isInteger(xp) && xp > 0 && Number.isInteger(coins) && coins >= 0,
        key(slot) + ' invalid rewards',
      )
      Object.assign(slot, { xp, coins })
    }
  }
  readCatalog(catalog)
  return catalog
}
if (import.meta.main) {
  assert.deepEqual(
    await Bun.file('seed/source.json').json(),
    baseline,
    'API catalog changed since seeding',
  )
  // SQLite may need to create WAL sidecars when the editor is stopped.
  const db = new Database('data.db', { readwrite: true, create: false })
  db.run('PRAGMA query_only=ON')
  const catalog = exportCatalog(db)
  db.close()
  const file = process.argv[2] ?? 'draft.json'
  writeFileSync(file, JSON.stringify(catalog, null, 2) + '\n', { flag: 'wx' })
  console.log('Validated revision', catalog.revision, 'in', file)
}
