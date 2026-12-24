// Records one finished Canary review as the fixture the PRISMA work is tested against (#96). The review runs through
// galley's own code, with the declaration a paper's review sends; the authors' decisions the checklist and the
// declarations read are added to it; and what galley fetches from Canary is saved here, so tests run offline on one
// fixed review. See README.md.
//
//   npm run record:canary              record the run recording.json names, or start one when it names none
//   npm run record:canary -- --new     start a fresh review and record it once it ends (hours)
//   npm run record:canary -- --key K   record run K, adding the fixture's decisions to it
//   --wait          only start or wait for the run, and record nothing
//   --out DIR       write the recording to DIR instead of this folder
//   --no-decisions  add no decisions (to record a run that is not the fixture's own)
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '../../..')
const args = process.argv.slice(2)
const flag = (name) => args.includes(name)
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const OUT = option('--out') ? resolve(option('--out')) : HERE
const RECORDING = join(OUT, 'recording.json')
const log = (...parts) => console.log(new Date().toISOString(), ...parts)

// A narrow clinical question whose trials report one outcome in one unit, so that Canary has figures to group (#103).
const QUESTION = 'In randomized controlled trials of primary total knee arthroplasty, how much does intravenous tranexamic acid reduce total blood loss compared with placebo?'
// Few papers, so that the review ends within a few hours and the fixture stays small.
const TARGET = 8
const NAME = 'galley: PRISMA fixture (#96)'

// The authors' answers the fixture carries, shaped as Canary's own dashboard records them: disclosures for #102, one
// of them without the contact Canary asks for, and for #101 a checklist element only the paper can answer.
const AUTHOR = { kind: 'person', name: 'Fixture Author', role: 'author', identity: 'self_declared' }
const decision = (subject_id, subject, judgement, reason, evidence = ['Author statement']) =>
  ({ subject, subject_id, judgement, status: 'accepted', reason, evidence, proposed_by: null, decided_by: AUTHOR, checked_by: null })
const DECISIONS = [
  ['galley-fixture-registration', decision('disclosure:registration', 'Registration', 'unregistered', 'The review was not registered.')],
  ['galley-fixture-support', decision('disclosure:support', 'Financial and other support', 'none', 'The review received no specific funding.')],
  ['galley-fixture-extracted-data', decision('disclosure:materials:extracted_data', 'Data extracted from included studies', 'on_request', 'The extracted data are available from the authors on request.')],
  ['galley-fixture-interpretation', decision('prisma:23a:1', 'Interpretation', 'reported', 'The Discussion interprets the results in the context of other evidence.', ['Discussion'])],
]

// The routes the fixture holds. The runs list, the run and the bundle keep only what galley reads (reads.ts): the first
// two carry this machine's paths and process ids, and the bundle is large. The other routes are kept whole.
const ROUTES = ['/api/runs', '/api/runs/{key}', '/api/runs/{key}/bundle', '/api/runs/{key}/prisma/checklist', '/api/runs/{key}/prisma/methods',
  '/api/runs/{key}/prisma/protocol', '/api/runs/{key}/prisma/report', '/api/runs/{key}/studies', '/api/runs/{key}/syntheses',
  '/api/runs/{key}/analyses', '/api/runs/{key}/assessments', '/api/runs/{key}/missing-results', '/api/runs/{key}/certainty',
  '/api/runs/{key}/review-decisions']
const TRIMMED = new Set(['/api/runs', '/api/runs/{key}', '/api/runs/{key}/bundle'])

// galley's engine is TypeScript that imports its siblings as .js, which Node cannot resolve; Vite loads it as the tests do.
const vite = await createServer({ root: ROOT, configFile: false, logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true } })
const [literature, evidence, reads] = await Promise.all(['/src/engine/literature.ts', '/src/engine/evidence.ts', '/tests/fixtures/canary-review/reads.ts'].map((path) => vite.ssrLoadModule(path)))
await vite.close()

const base = () => `http://127.0.0.1:${evidence.canaryPort()}`
async function request(path, init = {}) {
  const response = await fetch(base() + path, { ...init, headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(600_000) })
  const text = await response.text()
  if (!response.ok) throw new Error(`Canary ${path}: HTTP ${response.status} ${text.slice(0, 300)}`)
  return { text, type: response.headers.get('content-type') ?? '' }
}
const json = async (path, init) => JSON.parse((await request(path, init)).text)

const saved = existsSync(RECORDING) ? JSON.parse(readFileSync(RECORDING, 'utf8')) : null
let key = option('--key') ?? (flag('--new') ? undefined : saved?.key)
let meta = saved?.key === key ? saved : { key }
if (!key) {
  log(`Starting a review of ${TARGET} papers through galley's declaration: ${QUESTION}`)
  const started = await literature.submitReview(QUESTION, NAME, TARGET)
  key = started.key
  if (started.note) log(started.note)
  meta = { key, question: QUESTION, target_papers: TARGET, submitted_at: new Date().toISOString() }
  // Saved at once, so that a restart rejoins this run rather than starting another.
  mkdirSync(OUT, { recursive: true })
  writeFileSync(RECORDING, JSON.stringify(meta, null, 2) + '\n')
  log(`Canary run ${key} started on port ${evidence.canaryPort()}`)
}

// Progress at every change and every ten minutes, so that the log never goes quiet.
const begun = Date.now()
let said = ''
let saidAt = 0
const ended = await literature.awaitReview(key, (covered) => {
  const line = `papers covered: ${covered ?? 'none yet'}`
  if (line === said && Date.now() - saidAt < 10 * 60_000) return
  said = line
  saidAt = Date.now()
  literature.reviewRun(key).then((run) => log(`${key}: ${run.status}, ${line}, ${Math.round((Date.now() - begun) / 60_000)} min`), () => log(`${key}: ${line}`))
})
log(`${key} ended: ${ended.status}${ended.answered ? ', answered' : ', without an answer'}`)
if (!ended.answered) {
  log('FAILED: the review ended without an answer, so nothing was recorded')
  process.exit(1)
}
if (flag('--wait')) process.exit(0)

const path = (route) => route.replace('{key}', encodeURIComponent(key))
if (!flag('--no-decisions')) {
  const history = await json(path('/api/runs/{key}/review-decisions'))
  let last = history.last_entry
  const known = new Set(history.entries.map((entry) => entry.request_id))
  for (const [request_id, body] of DECISIONS) {
    if (known.has(request_id)) continue
    last = (await json(path('/api/runs/{key}/review-decisions'), { method: 'POST', body: JSON.stringify({ request_id, expected_last_entry: last, decision: body }) })).last_entry
    log(`Recorded ${body.subject_id}: ${body.judgement}`)
  }
}

const run = await json(path('/api/runs/{key}'))
const routes = {}
let full = null
for (const route of ROUTES) {
  const { text, type } = await request(path(route))
  const file = route === '/api/runs' ? 'runs.json' : route === '/api/runs/{key}' ? 'run.json' : `${route.slice('/api/runs/{key}/'.length)}.${type.includes('html') ? 'html' : 'json'}`
  let body = text
  if (file.endsWith('.json')) {
    let data = JSON.parse(text)
    if (route === '/api/runs/{key}/bundle') full = data
    if (route === '/api/runs') data = { runs: data.runs.filter((row) => row.key === key) }
    if (TRIMMED.has(route)) data = reads.only(data, reads.READS[route])
    // Compact, as small as the route allows; read it with jq.
    body = JSON.stringify(data) + '\n'
  }
  if (body.includes(homedir())) log(`Warning: ${file} names this machine's home folder`)
  mkdirSync(dirname(join(OUT, file)), { recursive: true })
  writeFileSync(join(OUT, file), body)
  routes[route] = file
}

// Which Canary made the run: the copy installed, checked against the source hashes the bundle recorded.
const tool = dirname(dirname(evidence.canaryPython()))
const packages = readdirSync(join(tool, 'lib')).map((python) => join(tool, 'lib', python, 'site-packages')).find((dir) => existsSync(dir))
const info = packages ? readdirSync(packages).find((dir) => /^canary-[^-]+\.dist-info$/.test(dir)) : undefined
const sources = Object.entries(full?.bundle?.specification?.engine?.sources ?? {})
const same = sources.filter(([file, sha]) => {
  try { return createHash('sha256').update(readFileSync(join(packages, 'canary', file))).digest('hex') === sha } catch { return false }
}).length
meta = {
  ...meta, key, question: meta.question ?? run.brief ?? null, target_papers: meta.target_papers ?? run.target_papers ?? null,
  canary: { version: info ? info.slice('canary-'.length, -'.dist-info'.length) : null, commit: evidence.installedCanary() || null, engine_sources_matching: `${same} of ${sources.length}` },
  recorded_at: new Date().toISOString(), decisions: flag('--no-decisions') ? [] : DECISIONS.map(([, body]) => body.subject_id), routes,
}
writeFileSync(RECORDING, JSON.stringify(meta, null, 2) + '\n')
const bytes = Object.values(routes).reduce((n, file) => n + statSync(join(OUT, file)).size, 0)
log(`DONE: recorded ${key} (Canary ${meta.canary.version}, ${String(meta.canary.commit).slice(0, 9)}, engine sources matching ${meta.canary.engine_sources_matching}): ${Object.keys(routes).length} routes, ${Math.round(bytes / 1024)} KB in ${OUT}`)
