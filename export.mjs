import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { Database } from 'bun:sqlite'
import { snapshotImage } from './media.mjs'
import { writeFileSync } from 'node:fs'
import { api, baseline, illustrations, seed, validateArtwork } from './seed.mjs'

const { readCatalog } = await import(api + '/src/modules/curriculum/service.ts')

// EmDash 1.8 stores the current draft separately from the seeded content.
// A single SELECT keeps the D1 read consistent while other editors are saving.
const fields = [...new Set(seed.collections.flatMap((c) => c.fields.map((f) => f.slug)))]
const sql =
  seed.collections
    .map(({ slug: kind, fields: columns }) => {
      const select = fields.map((key) =>
        columns.some((f) => f.slug === key && f.type !== 'reference')
          ? 'e."' + key + '"'
          : 'NULL AS "' + key + '"',
      )
      return `SELECT '${kind}' AS kind, e.slug,e.status,e.draft_revision_id,${select.join(',')},r.data AS draft,l.slug AS linked,l.translation_group AS lesson_group, NULL AS storage_key, NULL AS size, NULL AS content_hash
 FROM ec_${kind} e
 LEFT JOIN revisions r ON r.id=e.draft_revision_id AND r.entry_id=e.id AND r.collection='${kind}'
 LEFT JOIN _emdash_content_references c ON c.parent_group=e.translation_group
 AND c.relation_id=(SELECT id FROM _emdash_relations WHERE slug='${kind}_lesson')
 LEFT JOIN ec_lessons l ON l.translation_group=c.child_group AND l.deleted_at IS NULL
 WHERE e.deleted_at IS NULL`
    })
    .join(' UNION ALL ') +
  `
 UNION ALL SELECT 'media',id,status,NULL,${fields.map(() => 'NULL').join(',')},NULL,NULL,NULL,storage_key,size,content_hash
 FROM media WHERE status='ready' AND mime_type='image/png'`

function snapshot(all) {
  const entries = {}
  for (const [kind, expected] of Object.entries(seed.content)) {
    const rows = all.filter((x) => x.kind === kind)
    entries[kind] = []
    const required = new Map(expected.map((x) => [x.slug, x.data]))
    const seen = new Set()
    for (const row of rows) {
      assert(row.slug && !seen.has(row.slug), kind + ' missing or duplicate slug')
      seen.add(row.slug)
      const original = required.get(row.slug)
      required.delete(row.slug)
      assert.equal(row.status, 'draft', row.slug + ' must remain a draft')
      assert(!row.draft_revision_id || row.draft, row.slug + ' missing draft')
      const data = row.draft ? JSON.parse(row.draft) : row
      assert(!data._slug || data._slug === row.slug, row.slug + ' changed slug')
      if (kind !== 'lessons') {
        assert(row.linked, row.slug + ' missing lesson')
        if (original)
          assert.equal('$ref:' + row.linked, original.lesson, row.slug + ' changed lesson')
        if (data._references?.lesson)
          assert.deepEqual(
            data._references.lesson,
            [row.lesson_group],
            row.slug + ' draft link changed',
          )
      }
      for (const key of ['choices', 'solutions', 'artwork', 'pattern']) {
        if (typeof data[key] === 'string') data[key] = JSON.parse(data[key])
      }
      if (original && kind === 'questions')
        assert.equal(data.question_key, original.question_key, row.slug + ' changed question ID')
      if (original && kind === 'placements')
        assert.equal(data.path_key, original.path_key, row.slug + ' changed path')
      entries[kind].push({ ...data, slug: row.slug, linked: row.linked })
    }
    assert(!required.size, 'Missing ' + kind + ': ' + [...required.keys()].join(', '))
  }
  return entries
}

function ordered(items) {
  return items
    .sort((a, b) => a.position - b.position)
    .map((item, i) => {
      assert.equal(item.position, i + 1, item.slug + ' invalid or duplicate position')
      return item
    })
}
function prompt(d) {
  return { prompt: d.prompt, explanation: d.explanation, ...(d.hint ? { hint: d.hint } : {}) }
}
function practice(d) {
  assert.equal(
    d.choices?.filter((x) => x.correct === true).length,
    1,
    d.slug + ' needs one practice answer',
  )
  return {
    ...prompt(d),
    choices: d.choices.map((x) => x.choice),
    correctIndex: d.choices.findIndex((x) => x.correct === true),
    ...(d.groups != null ? { groups: d.groups } : {}),
  }
}
function question(d) {
  const q = { id: d.question_key, type: d.question_type, ...prompt(d) }
  if (d.blank_mode) q.mode = d.blank_mode
  if (d.items != null) q.items = d.items
  if (d.item_picture) {
    assert(q.type === 'counting', d.slug + ' invalid counting picture')
    q.images = { item: d.item_picture }
  }
  if (d.choices?.length) {
    assert(!d.solutions?.length, d.slug + ' use choices or solutions')
    const labels = d.choices.map((x) => x.choice)
    if (q.type === 'image_choice') {
      assert(
        labels.length === new Set(labels).size && d.choices.every((x) => x.picture),
        d.slug + ' invalid image choices',
      )
      q.images = Object.fromEntries(d.choices.map((x) => [x.choice, x.picture]))
    } else {
      assert(!d.choices.some((x) => x.picture), d.slug + ' only image choices use pictures')
      if (q.type === 'true_false') assert.deepEqual(labels, ['Benar', 'Salah'])
      else q.options = labels
    }
    q.answers = d.choices.filter((x) => x.correct === true).map((x) => x.choice)
  } else {
    assert(d.solutions?.length, d.slug + ' needs solutions')
    q.answers = d.solutions.map((x) => x.answer)
    if (q.type === 'matching') q.stems = d.solutions.map((x) => x.stem)
    else assert(!d.solutions.some((x) => x.stem), d.slug + ' only matching uses stems')
  }
  return q
}

export async function exportCatalog(db, source = 'sqlite') {
  const rows = Array.isArray(db) ? db : db.query(sql).all()
  const entries = snapshot(rows)
  const media = new Map(rows.filter((r) => r.kind === 'media').map((r) => [r.slug, r]))
  for (const lesson of entries.lessons) {
    for (const item of lesson.artwork ?? []) {
      assert(
        Boolean(item.picture) !== Boolean(item.upload),
        lesson.slug + ' choose one picture or upload',
      )
      if (!item.upload) {
        assert(illustrations.includes(item.picture), lesson.slug + ' unknown picture')
        continue
      }
      const row = media.get(item.upload.id)
      assert(row, lesson.slug + ' needs a ready PNG upload')
      row.snapshot ??= await snapshotImage(source, row.storage_key, row.size, row.content_hash)
      item.picture = row.snapshot
    }
  }
  const catalog = structuredClone(baseline)
  catalog.revision++
  const lessons = new Map(entries.lessons.map((d) => [d.slug, d]))
  const ids = new Set([...catalog.levels.map((l) => l.id), ...[...lessons.keys()].sort()])
  catalog.levels = [...ids].map((id) => {
    const d = lessons.get(id)
    const [first, ...rest] = ordered(entries.practices.filter((x) => x.linked === id)).map(practice)
    assert(first, id + ' needs practice')
    assert(d.artwork?.length, id + ' missing artwork')
    const lesson = {
      material: d.material,
      example: d.example,
      artwork: d.artwork.map((x) => x.picture),
      ...first,
    }
    if (rest.length) lesson.followUps = rest
    if (d.scene) lesson.scene = d.scene
    if (d.per_group != null) lesson.perGroup = d.per_group
    if (d.pattern?.length) lesson.pattern = d.pattern.map((x) => x.amount)
    const quiz = {
      ...baseline.levels.find((x) => x.id === id)?.quiz,
      questions: ordered(entries.questions.filter((x) => x.linked === id)).map(question),
    }
    delete quiz.seconds
    delete quiz.count
    if (d.seconds != null) quiz.seconds = d.seconds
    if (d.draw_count != null) quiz.count = d.draw_count
    return { id, title: d.lesson_title, art: d.cover, lesson, quiz }
  })
  for (const slot of entries.placements) {
    assert(
      catalog.paths.some((p) => p.id === slot.path_key),
      slot.slug + ' unknown path',
    )
  }
  for (const path of catalog.paths) {
    path.levels = ordered(entries.placements.filter((x) => x.path_key === path.id)).map(
      ({ linked, xp, coins }) => ({ id: linked, xp, coins }),
    )
  }
  validateArtwork(readCatalog(catalog))
  return catalog
}
if (import.meta.main) {
  assert.deepEqual(
    await Bun.file('seed/source.json').json(),
    baseline,
    'API catalog changed since seeding',
  )
  const source = process.argv[3] ?? 'sqlite'
  assert(['sqlite', 'd1-local', 'd1-staging'].includes(source), 'Unknown database')
  let catalog
  if (source === 'sqlite') {
    // SQLite may need to create WAL sidecars when the editor is stopped.
    const db = new Database('data.db', { readwrite: true, create: false })
    db.run('PRAGMA query_only=ON')
    catalog = await exportCatalog(db)
    db.close()
  } else {
    const local = source === 'd1-local'
    const target = local
      ? ['DB', '--local', '--config', 'wrangler.local.jsonc']
      : ['zhafir-web-db-staging', '--remote']
    if (local && process.env.ZHAFIR_D1_STATE)
      target.push('--persist-to', process.env.ZHAFIR_D1_STATE)
    const output = execFileSync(
      'bun',
      ['run', 'wrangler', 'd1', 'execute', ...target, '--json', '--command', sql],
      { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
    )
    catalog = await exportCatalog(JSON.parse(output)[0].results, source)
  }
  const file = process.argv[2] ?? 'draft.json'
  writeFileSync(file, JSON.stringify(catalog, null, 2) + '\n', { flag: 'wx' })
  console.log('Validated revision', catalog.revision, 'in', file)
}
