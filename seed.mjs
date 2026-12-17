import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

export const api = resolve(process.env.ZHAFIR_API ?? '../kids-learning-app/zhafir-api')
export const baseline = await Bun.file(api + '/content/catalog.json').json()

const field = (slug, type = 'string', validation, required = true) => ({
  slug,
  label: slug.replaceAll('_', ' '),
  type,
  validation,
  required,
})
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
    fields: [{ ...field('title'), label: 'Catalog label (keep unchanged)' }, ...fields],
  })
  content[slug] = []
  return (id, data) => content[slug].push({ id, slug: id, status: 'draft', data })
}
const lesson = collection(
  'lessons',
  'Lessons',
  field('lesson_title'),
  field('material', 'text'),
  field('example', 'text'),
  number('seconds', 1, false),
  number('draw_count', 1, false),
)
const placement = collection(
  'placements',
  'Placements',
  link,
  number('position'),
  number('xp'),
  number('coins', 0),
)
const practice = collection('practices', 'Practice steps', link, number('position'), ...prompt, answers)
const question = collection('questions', 'Questions', link, number('position'), ...prompt, answers, {
  ...rows('solutions', field('stem', 'string', undefined, false), field('answer')),
  label: 'Solutions · only for questions without choices. Use stems for matching.',
})

export function options(q) {
  if (q.type === 'true_false') return ['Benar', 'Salah']
  if (q.type === 'image_choice') return Object.keys(q.images)
  return q.options
}
for (const { id, title, lesson: l, quiz } of baseline.levels) {
  const ref = '$ref:' + id
  const paths = baseline.paths.filter((p) => p.levels.some((x) => x.id === id))
  const affected = paths.map((p) => 'Grade ' + p.grades.join(', ') + ' · ' + p.id).join(' / ')
  lesson(id, {
    title: title + ' · ' + affected,
    lesson_title: title,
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
      choices: q.choices.map((choice, j) => ({ choice, correct: j === q.correctIndex })),
    })
  }
  quiz.questions.forEach((q, i) => {
    const list = options(q)
    question(id + '-' + q.id, {
      title: title + ' · ' + q.type + ' · ' + q.id + ' · ' + affected,
      ...common(q, i),
      choices: list?.map((choice) => ({ choice, correct: q.answers.includes(choice) })),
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
if (import.meta.main) {
  if (existsSync('data.db')) throw Error('Use a fresh directory. Existing CMS data was left intact.')
  mkdirSync('seed', { recursive: true })
  writeFileSync('seed/seed.json', JSON.stringify(seed, null, 2))
  writeFileSync('seed/source.json', JSON.stringify(baseline))
}
