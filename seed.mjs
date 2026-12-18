import { existsSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const defaultApi = existsSync('../zhafir-api/content/catalog.json')
  ? '../zhafir-api'
  : '../kids-learning-app/zhafir-api'
export const api = resolve(process.env.ZHAFIR_API ?? defaultApi)
export const baseline = await Bun.file(api + '/content/catalog.json').json()

const field = (slug, type = 'string', validation, required = true) => ({
  slug,
  label: slug.replaceAll('_', ' '),
  type,
  validation,
  required,
})
const assets = resolve(process.env.ZHAFIR_ASSETS ?? api + '/../assets')
const keys = (folder) =>
  readdirSync(assets + '/' + folder)
    .filter((x) => /^[a-z0-9-]+\.svg$/.test(x))
    .map((x) => x.slice(0, -4))
    .sort()
export const covers = keys('levels')
export const pictures = ['subjects', 'objects'].flatMap((folder) =>
  keys(folder).map((x) => folder + '/' + x),
)
const published = baseline.levels
  .flatMap((l) => l.lesson.artwork)
  .filter((k) => k.startsWith('illustrations/'))
export const illustrations = [
  ...pictures,
  ...covers.map((x) => 'levels/' + x),
  ...new Set(published),
]
const select = (slug, options, required = true) => field(slug, 'select', { options }, required)
const number = (slug, min = 1, required = true) => field(slug, 'integer', { min }, required)
const rows = (slug, ...subFields) => field(slug, 'repeater', { subFields }, false)
const link = field('lesson', 'reference', { targetCollection: 'lessons', multiple: false })
const answers = {
  ...rows('choices', field('choice'), field('correct', 'boolean', undefined, false)),
  label: 'Choices · mark the correct answers',
}
const prompt = [
  field('prompt', 'text'),
  field('hint', 'text', undefined, false),
  field('explanation', 'text'),
]
const collections = [],
  content = {}
function collection(slug, label, ...fields) {
  collections.push({
    slug,
    label,
    labelSingular: label.slice(0, -1),
    supports: ['drafts', 'revisions'],
    fields: [{ ...field('title'), label: 'Editor label' }, ...fields],
  })
  content[slug] = []
  return (id, data) => content[slug].push({ id, slug: id, status: 'draft', data })
}
const lesson = collection(
  'lessons',
  'Lessons',
  field('lesson_title'),
  select('cover', covers),
  rows(
    'artwork',
    select('picture', illustrations, false),
    field('upload', 'image', { allowedMimeTypes: ['image/png'] }, false),
  ),
  select('scene', ['shareOranges', 'village', 'quarters', 'rotation'], false),
  number('per_group', 1, false),
  rows('pattern', number('amount')),
  field('material', 'text'),
  field('example', 'text'),
  number('seconds', 1, false),
  number('draw_count', 1, false),
)
const placement = collection(
  'placements',
  'Placements',
  link,
  select(
    'path_key',
    baseline.paths.map((p) => p.id),
  ),
  number('position'),
  number('xp'),
  number('coins', 0),
)
const practice = collection(
  'practices',
  'Practice steps',
  link,
  number('position'),
  number('groups', 1, false),
  ...prompt,
  answers,
)
const question = collection(
  'questions',
  'Questions',
  link,
  number('position'),
  field('question_key'),
  select('question_type', [
    'single_choice',
    'multiple_choice',
    'true_false',
    'image_choice',
    'matching',
    'ordering',
    'counting',
    'fill_blank',
  ]),
  select('blank_mode', ['text', 'number', 'decimal', 'bank', 'tiles'], false),
  number('items', 1, false),
  select('item_picture', pictures, false),
  ...prompt,
  rows('choices', ...answers.validation.subFields, select('picture', pictures, false)),
  {
    ...rows('solutions', field('stem', 'string', undefined, false), field('answer')),
    label: 'Solutions · only for questions without choices. Use stems for matching.',
  },
)

function options(q) {
  if (q.type === 'true_false') return ['Benar', 'Salah']
  if (q.type === 'image_choice') return Object.keys(q.images)
  return q.options
}
for (const { id, title, art, lesson: l, quiz } of baseline.levels) {
  const ref = '$ref:' + id
  const paths = baseline.paths.filter((p) => p.levels.some((x) => x.id === id))
  const affected = paths.map((p) => 'Grade ' + p.grades.join(', ') + ' · ' + p.id).join(' / ')
  lesson(id, {
    title: title + ' · ' + affected,
    lesson_title: title,
    cover: art,
    artwork: l.artwork.map((picture) => ({ picture })),
    scene: l.scene,
    per_group: l.perGroup,
    pattern: l.pattern?.map((amount) => ({ amount })),
    material: l.material,
    example: l.example,
    seconds: quiz.seconds,
    draw_count: quiz.count,
  })
  for (const path of paths) {
    const i = path.levels.findIndex((x) => x.id === id)
    const { xp, coins } = path.levels[i]
    placement(path.id + '-' + id, {
      title: 'Grade ' + path.grades + ' · ' + path.id + ' · ' + title,
      lesson: ref,
      path_key: path.id,
      position: i + 1,
      xp,
      coins,
    })
  }
  const common = (q, i) => ({
    lesson: ref,
    position: i + 1,
    prompt: q.prompt,
    hint: q.hint,
    explanation: q.explanation,
  })
  for (const [i, q] of [l, ...(l.followUps ?? [])].entries()) {
    practice(id + '-step-' + i, {
      title: title + ' · ' + (i + 1) + ' · ' + affected,
      ...common(q, i),
      groups: q.groups,
      choices: q.choices.map((choice, j) => ({ choice, correct: j === q.correctIndex })),
    })
  }
  quiz.questions.forEach((q, i) => {
    const list = options(q)
    question(id + '-' + q.id, {
      title: title + ' · ' + q.type + ' · ' + q.id + ' · ' + affected,
      ...common(q, i),
      question_key: q.id,
      question_type: q.type,
      blank_mode: q.mode,
      items: q.items,
      item_picture: q.images?.item,
      choices: list?.map((choice) => ({
        choice,
        correct: q.answers.includes(choice),
        picture: q.images?.[choice],
      })),
      solutions: list ? undefined : q.answers.map((answer, j) => ({ stem: q.stems?.[j], answer })),
    })
  })
}
export const seed = {
  version: '1',
  meta: { name: 'Zhafir' },
  settings: { title: 'Zhafir' },
  collections,
  content,
}
export function validateArtwork(catalog) {
  for (const { id, art, lesson, quiz } of catalog.levels) {
    if (
      !covers.includes(art) ||
      !lesson.artwork.every(
        (key) => illustrations.includes(key) || /^illustrations\/[0-9a-f]{64}$/.test(key),
      )
    )
      throw Error(id + ' invalid artwork')
    for (const q of quiz.questions) {
      if (q.images && !Object.values(q.images).every((key) => pictures.includes(key)))
        throw Error(id + ' ' + q.id + ' invalid picture')
    }
  }
}

if (import.meta.main) {
  if (existsSync('data.db') && !process.argv.includes('--schema'))
    throw Error('Use a fresh directory. Existing CMS data was left intact.')
  mkdirSync('seed', { recursive: true })
  writeFileSync('seed/seed.json', JSON.stringify(seed, null, 2))
  if (!existsSync('seed/source.json')) writeFileSync('seed/source.json', JSON.stringify(baseline))
}
