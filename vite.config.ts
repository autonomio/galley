// `npm run dev` serves the demo (demo/) with Galley's API mounted, keeping
// documents as markdown files in GALLEY_DIR (default ./.galley-data). An
// empty folder starts with the welcome document.
import { execFile, execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { closeSync, createReadStream, createWriteStream, existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream'
import { defineConfig, type Connect, type Plugin } from 'vite'
import { isSoftwareRole, SOFTWARE_ROLE_HINT, SOFTWARE_SUBJECT_HINT, softwareSubject } from './src/core/software-subject.js'
import { catalogRevision, modelCatalogPath, readModelCatalog, resolveRouting, restrictRouting } from './src/engine/model-catalog.js'
import { openalexKeyPath, settingsPath } from './src/engine/settings.js'
import { accountsHandler } from './src/server/accounts.js'
import { modelSettingsHandler } from './src/server/model-settings.js'
import { settingsHandler } from './src/server/settings.js'
import { livePapers, liveView } from './src/engine/live.js'
import { stopRun } from './src/engine/stop.js'
import { galleyVitePlugin } from './src/server/vite.js'

const dir = resolve(process.env.GALLEY_DIR || '.galley-data')
// Where papers are written; the end-to-end tests point it at a folder of their own.
const papers = resolve(process.env.GALLEY_PAPERS || 'papers')

// The hosted image serves this host with `vite preview`. Each plugin below
// mounts its routes there exactly as `npm run dev` does, so what runs in
// production is the whole application, never a part of it.
interface Routes { name: string; mount(server: { middlewares: Connect.Server }): void }
const routes = ({ name, mount }: Routes): Plugin => ({ name, configureServer: mount, configurePreviewServer: mount })

// The paper an editor document belongs to: papers/<doc>, or the paper whose
// slug makes that document's name.
function paperForDocument(doc: string): string | null {
  const direct = join(papers, doc)
  if (existsSync(join(direct, 'state.json'))) return direct
  if (!existsSync(papers)) return null
  for (const name of readdirSync(papers)) {
    if (name.toLowerCase().replace(/[^a-z0-9-]+/g, '-') === doc.toLowerCase() && existsSync(join(papers, name, 'state.json'))) return join(papers, name)
  }
  return null
}

// The project an editor document starts or shows: a seed document from before one-document projects has its paper
// at <doc>-paper, and any other the paper paperForDocument finds, so status, choices and files find the same one.
function projectOf(doc: string): string | null {
  const legacy = join(papers, `${doc}-paper`)
  return existsSync(join(legacy, 'state.json')) ? legacy : paperForDocument(doc)
}

/**
 * An upload's name in the folder it is written to, its own even when another upload has the same one (survey.csv
 * from two places), or the second would replace the first. Told apart whatever the case, as a disk may not.
 */
export function ownName(name: string, taken: Set<string>): string {
  // Only characters a file name keeps, and never a name of dots, which is the folder itself or the one above it.
  const safe = name.replace(/[^\w.-]+/g, '_').replace(/^\.+$/, '_')
  const dot = safe.lastIndexOf('.')
  const [stem, ext] = dot > 0 ? [safe.slice(0, dot), safe.slice(dot)] : [safe, '']
  let own = safe
  for (let n = 2; taken.has(own.toLowerCase()); n++) own = `${stem}-${n}${ext}`
  taken.add(own.toLowerCase())
  return own
}

// A citation choice as state.json keeps it: the options it offers, and the answer once there is one.
interface Choice { options?: { letter: string }[]; answered?: unknown }

/** Whether an answer can close a choice: one still open, with only letters it offers, or auto, or none. Any other would close it with nothing chosen. */
export function answerable(choice: Choice | undefined, answer: string): boolean {
  if (!choice || choice.answered) return false
  if (answer === 'auto' || answer === 'none') return true
  const letters = answer.split(/[, ]+/).filter(Boolean)
  return letters.length > 0 && letters.every((letter) => !!choice.options?.some((option) => option.letter === letter))
}

// Deleting a document deletes the project made from it: a run still going is
// stopped, the project's folder goes, and then the document and its notes. A
// project left without its document would stay beside every page.
function deleteProjectPlugin(): Plugin {
  return routes({
    name: 'galley-delete-project',
    mount(server) {
      server.middlewares.use((req, res, next) => {
        const match = req.method === 'DELETE' ? (req.url || '').split('?')[0].match(/^\/api\/galley\/doc\/([^/]+)$/) : null
        let doc = ''
        try { doc = match ? decodeURIComponent(match[1]) : '' } catch { /* not a document's address */ }
        const paperDir = /^[a-z0-9][a-z0-9-]*$/i.test(doc) ? paperForDocument(doc) : null
        if (!paperDir) { next(); return }
        void stopRun(paperDir).then((stopped) => {
          if (!stopped) { res.statusCode = 409; res.end('the project\'s run could not be stopped'); return }
          rmSync(paperDir, { recursive: true, force: true })
          next()
        }).catch((error: Error) => { res.statusCode = 500; res.end(`the project could not be deleted: ${error.message}`) })
      })
    },
  })
}

// A paper being written, as the editor shows it beside the text: who is
// working on what right now, its working notes and what has happened.
// /api/galley-live alone is every paper at once, each with whether its
// document is here and whether it has a PDF yet, the ways into it.
// Read from the paper's files; it never touches the run.
function livePlugin(): Plugin {
  return routes({
    name: 'galley-live',
    mount(server) {
      server.middlewares.use('/api/galley-live', (req, res) => {
        const doc = decodeURIComponent((req.url || '').replace(/^\//, '').split('?')[0])
        if (!doc) {
          const list = livePapers(papers).map(({ dir: paperDir, view }) => ({ ...view, document: existsSync(join(dir, `${view.doc}.md`)), pdf: existsSync(join(paperDir, 'out', view.mode === 'thesis' ? 'thesis.pdf' : 'paper.pdf')) }))
          res.setHeader('Content-Type', 'application/json')
          res.setHeader('Cache-Control', 'no-store')
          res.end(JSON.stringify({ papers: list }))
          return
        }
        if (!/^[a-z0-9][a-z0-9-]*$/i.test(doc)) { res.statusCode = 400; res.end(); return }
        const paperDir = paperForDocument(doc)
        const view = paperDir ? liveView(paperDir) : null
        if (!view) { res.statusCode = 404; res.end(); return }
        res.setHeader('Content-Type', 'application/json')
        res.setHeader('Cache-Control', 'no-store')
        res.end(JSON.stringify(view))
      })
    },
  })
}

// The demo host's side of galley papers: the changes agents propose for a
// document live beside it as <slug>.proposals.json, and Accept or Decline
// is written back there for the paper's next run.
function proposalsPlugin(): Plugin {
  return routes({
    name: 'galley-proposals',
    mount(server) {
      server.middlewares.use('/api/galley-proposals', (req, res) => {
        const slug = decodeURIComponent((req.url || '').replace(/^\//, '').split('?')[0])
        if (!/^[a-z0-9][a-z0-9-]*$/i.test(slug)) { res.statusCode = 400; res.end(); return }
        const file = resolve(dir, `${slug}.proposals.json`)
        const read = () => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { proposals: [] }
        if (req.method === 'POST') {
          let body = ''
          req.on('data', (chunk) => { body += chunk })
          req.on('end', () => {
            let id: unknown, state: unknown
            try { ({ id, state } = JSON.parse(body || '{}')) } catch { /* answered below, as a decision on nothing */ }
            const data = read()
            const proposal = data.proposals.find((p: { id: string }) => p.id === id)
            if (!proposal || !['accepted', 'declined'].includes(String(state))) { res.statusCode = 404; res.end(); return }
            proposal.state = state
            writeFileSync(file, JSON.stringify(data, null, 2))
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify(proposal))
          })
          return
        }
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify(read()))
      })
    },
  })
}

// A seed document becomes a paper, in the same document: the engine runs
// detached, writes its progress to papers/<slug>/run.log, takes the seed into
// the project, and writes the living paper into the document it started from.
function papersPlugin(): Plugin {
  // GALLEY_CLI stands a test's engine in for the real one; nothing else sets it.
  const engine = resolve('dist/engine/cli.js')
  const cli = process.env.GALLEY_CLI ? resolve(process.env.GALLEY_CLI) : engine
  return routes({
    name: 'galley-papers',
    mount(server) {
      // Settings: the model accounts and their sign-in terminals, the models, and what a new paper starts with.
      server.middlewares.use('/api/galley-accounts', accountsHandler({ openalexKey: openalexKeyPath(dir) }))
      server.middlewares.use('/api/galley-models', modelSettingsHandler(modelCatalogPath(dir)))
      server.middlewares.use('/api/galley-settings', settingsHandler({ settings: settingsPath(dir), documents: dir, papers, engine, root: process.cwd() }))
      server.middlewares.use('/api/galley-papers', (req, res) => {
        const [slugPart, sub] = decodeURIComponent((req.url || '').replace(/^\//, '').split('?')[0]).split('/')
        if (slugPart === '_context') {
          // What the wizard shows before a paper starts: seats, models, defaults, and whether OpenAlex has a key.
          if (!existsSync(engine)) { res.statusCode = 503; res.end('build galley first: npm run build'); return }
          res.setHeader('Content-Type', 'application/json')
          try {
            res.end(execFileSync(process.execPath, [engine, 'context'], { env: { ...process.env, GALLEY_DIR: dir }, stdio: ['ignore', 'pipe', 'pipe'] }).toString())
          } catch {
            res.statusCode = 500
            res.end(JSON.stringify({ error: 'The model settings could not be read.' }))
          }
          return
        }
        if (slugPart === '_databases') {
          // POST { line } (user@server, or a clickhouse:// address): every ClickHouse found there, with its databases.
          // GET: the connections saved on the machine that runs galley, passwords left out. The line may carry a
          // password, so it travels in the body and reaches the CLI on its stdin, never in a URL or a process argument.
          if (!existsSync(cli)) { res.statusCode = 503; res.end('build galley first: npm run build'); return }
          const answer = (input?: string) => {
            const child = execFile(process.execPath, [cli, 'db', ...(input ? ['-'] : [])], { timeout: 120_000 }, (error, stdout, stderr) => {
              if (error) { res.statusCode = 502; res.end(String(stderr || error.message).split('\n').filter(Boolean).at(-1) ?? 'the server could not be reached'); return }
              res.setHeader('Content-Type', 'application/json')
              res.end(stdout)
            })
            child.stdin?.end(input ?? '')
          }
          if (req.method !== 'POST') { answer(); return }
          let body = ''
          req.on('data', (chunk) => { body += chunk })
          req.on('end', () => {
            let line = ''
            try { line = String(JSON.parse(body || '{}').line ?? '').trim() } catch { /* answered below */ }
            if (!/^([\w.-]+@[\w.-]+|(clickhouses?|https?):\/\/\S+)$/i.test(line) || line.length > 1000) { res.statusCode = 400; res.end('user@server, or a clickhouse:// or http(s):// address'); return }
            answer(line)
          })
          return
        }
        if (slugPart === '_world-model') {
          // A world model (a Resolvent repository as a zip) is uploaded as it is and read once by the engine. Its records
          // are kept until a paper starts with it, under a token; the zip itself is removed once read.
          if (req.method !== 'POST') { res.statusCode = 405; res.end(''); return }
          if (!existsSync(cli)) { res.statusCode = 503; res.end('build galley first: npm run build'); return }
          const uploads = join(papers, '.uploads')
          mkdirSync(uploads, { recursive: true })
          const token = randomBytes(12).toString('hex')
          const zip = join(uploads, `${token}.zip`)
          const name = String(new URL(req.url || '/', 'http://localhost').searchParams.get('name') ?? '').replace(/\.zip$/i, '').replace(/[^\w.-]+/g, '_').slice(0, 120)
          // Read only once all of it is on disk. An upload cut off, or one the disk cannot take, is answered and leaves no zip behind.
          pipeline(req, createWriteStream(zip), (failed) => {
            if (failed) { rmSync(zip, { force: true }); res.statusCode = 500; res.end('the world model could not be received'); return }
            execFile(process.execPath, [cli, 'world-model', zip, '--out', join(uploads, `${token}.json`), ...(name ? ['--name', name] : [])], { timeout: 900_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
              rmSync(zip, { force: true })
              if (error) { res.statusCode = 422; res.end(String(stderr || error.message).split('\n').filter(Boolean).at(-1) ?? 'the world model could not be read'); return }
              // What the engine printed is read here, in a callback no request handler guards: output that is not JSON is
              // answered, never thrown.
              let read: Record<string, unknown>
              try { read = JSON.parse(stdout) } catch { res.statusCode = 500; res.end('the world model could not be read'); return }
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ token, ...read }))
            })
          })
          return
        }
        if (slugPart === '_record') {
          // What a dataset's published record says (a Zenodo record or its DOI), for the wizard to show before the paper starts.
          const link = new URL(req.url || '/', 'http://localhost').searchParams.get('link') ?? ''
          if (!/^(https?:\/\/\S+|10\.\d{4,9}\/\S+)$/i.test(link)) { res.statusCode = 400; res.end('a link or DOI'); return }
          if (!existsSync(cli)) { res.statusCode = 503; res.end('build galley first: npm run build'); return }
          execFile(process.execPath, [cli, 'record', link], { timeout: 90_000 }, (error, stdout, stderr) => {
            if (error) { res.statusCode = 502; res.end(String(stderr || error.message).split('\n').filter(Boolean).at(-1) ?? 'the record could not be read'); return }
            res.setHeader('Content-Type', 'application/json')
            res.end(stdout)
          })
          return
        }
        const slug = slugPart
        if (!/^[a-z0-9][a-z0-9-]*$/i.test(slug)) { res.statusCode = 400; res.end('bad document name'); return }
        // One document, one project: the paper is written into the document it starts from, so its folder takes the
        // document's name. A project started before this keeps its <name>-paper folder, and one the CLI made in a folder
        // of its own name (Orchard Simulation, for orchard-simulation), and both are still found.
        const paperDir = projectOf(slug) ?? join(papers, slug)
        if (sub === 'models' && req.method === 'POST') {
          // The project's model families, changed from its settings: a running paper deals its seats again at its next step.
          if (!existsSync(join(paperDir, 'paper.json'))) { res.statusCode = 404; res.end(); return }
          let body = ''
          req.on('data', (chunk) => { body += chunk })
          req.on('end', () => {
            // A body that is not JSON, or families that are not a list, is answered like too few, never left without an answer.
            let given: unknown
            try { given = JSON.parse(body || '{}').families } catch { /* answered below */ }
            const families = Array.isArray(given) ? given.filter((f: unknown) => ['claude', 'gpt', 'gemini'].includes(String(f))) : []
            if (families.length < 2) { res.statusCode = 400; res.end('choose at least two model families'); return }
            execFile(process.execPath, [cli, 'models', paperDir, families.join(',')], { timeout: 30_000 }, (error, stdout, stderr) => {
              if (error) { res.statusCode = 500; res.end(String(stderr || error.message)); return }
              res.setHeader('Content-Type', 'application/json')
              res.end(stdout)
            })
          })
          return
        }
        if (sub === 'choices') {
          // "For this claim, choose a, b or c": the open choices, and a person's answer to one.
          const statePath = join(paperDir, 'state.json')
          if (!existsSync(statePath)) { res.statusCode = 404; res.end(); return }
          if (req.method === 'POST') {
            let body = ''
            req.on('data', (chunk) => { body += chunk })
            req.on('end', () => {
              let claimId: unknown, answer: unknown, choice: Choice | undefined
              try {
                ({ claimId, answer } = JSON.parse(body || '{}'))
                choice = JSON.parse(readFileSync(statePath, 'utf8')).choices?.[String(claimId)]
              } catch { /* answered below */ }
              if (!/^C\d+$/.test(String(claimId)) || typeof answer !== 'string' || !answerable(choice, answer)) { res.statusCode = 400; res.end(); return }
              // An answer the engine refuses is answered too: a throw here, after the request, would take the server down.
              let out: string
              try { out = execFileSync(process.execPath, [cli, 'choose', paperDir, String(claimId), answer]).toString() } catch { res.statusCode = 500; res.end('the choice could not be recorded'); return }
              let state: { choices?: Record<string, { answered?: unknown }> }
              try { state = JSON.parse(readFileSync(statePath, 'utf8')) } catch { res.statusCode = 500; res.end('the paper could not be read after the choice'); return }
              const open = Object.values(state.choices ?? {}).filter((c: any) => !c.answered).length
              let running = false
              try { process.kill(JSON.parse(readFileSync(join(paperDir, 'progress.json'), 'utf8')).pid, 0); running = true } catch { /* not running */ }
              // Once every choice is answered, the paper carries on by itself.
              if (!open && !running) {
                const log = openSync(join(paperDir, 'run.log'), 'a')
                spawn(process.execPath, [cli, 'run', paperDir], { detached: true, stdio: ['ignore', log, log] }).unref()
              }
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ message: out.trim(), open }))
            })
            return
          }
          const state = JSON.parse(readFileSync(statePath, 'utf8'))
          const choices = Object.values(state.choices ?? {}).filter((c: any) => !c.answered).map((c: any) => ({
            claimId: c.claimId,
            claim: state.claims.find((x: any) => x.id === c.claimId)?.text ?? '',
            options: c.options.map((o: any) => {
              const w = state.works[o.workId] ?? {}
              return { letter: o.letter, passage: o.passage, fit: o.fit, role: o.role, title: w.title, year: w.year, authors: (w.authors ?? []).slice(0, 3) }
            }),
          }))
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ choices }))
          return
        }
        if (req.method !== 'POST') {
          if (!existsSync(join(paperDir, 'state.json'))) { res.statusCode = 404; res.end(); return }
          // Where the paper stands, as data the status view draws; reading it never touches the run.
          let data: unknown = null
          try { data = JSON.parse(execFileSync(process.execPath, [cli, 'status', paperDir, '--json']).toString()) } catch (error) { res.statusCode = 500; res.end(String(error)); return }
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ data }))
          return
        }
        if (!existsSync(cli)) { res.statusCode = 503; res.end('build galley first: npm run build'); return }
        if (existsSync(join(paperDir, 'state.json'))) { res.statusCode = 409; res.end('a paper for this document already exists'); return }
        let body = ''
        req.on('data', (chunk) => { body += chunk })
        req.on('end', () => {
          let input
          try { input = JSON.parse(body) } catch { res.statusCode = 400; res.end('Invalid paper request.'); return }
          const { text, settings = {}, materials = [], datasets = [], citations, worldModel, modelRevision, softwareCommit, softwareRole } = input ?? {}
          const subject = typeof softwareCommit === 'string' ? softwareSubject(softwareCommit) : null
          if (softwareCommit !== undefined && (!subject || settings.mode === 'thesis')) { res.statusCode = 400; res.end(SOFTWARE_SUBJECT_HINT); return }
          if (softwareRole !== undefined && (!subject || !isSoftwareRole(softwareRole))) { res.statusCode = 400; res.end(SOFTWARE_ROLE_HINT); return }
          const families = Array.isArray(settings.families) ? [...new Set<import('./src/engine/types.js').Family>(settings.families.filter((f: string) => ['claude', 'gpt', 'gemini'].includes(f)))] : undefined
          let routing: ReturnType<typeof resolveRouting>
          try {
            const catalog = readModelCatalog(modelCatalogPath(dir))
            if (modelRevision !== undefined && modelRevision !== catalogRevision(catalog)) { res.statusCode = 409; res.end('Model settings changed. Review the updated plan before starting.'); return }
            routing = resolveRouting(catalog)
            restrictRouting(routing, families)
          } catch (error) {
            res.statusCode = 400
            res.end((error as Error).message)
            return
          }
          const stamp = Date.now()
          const seed = join(tmpdir(), `galley-seed-${slug}-${stamp}.md`)
          writeFileSync(seed, String(text || ''))
          // The wizard's settings become the engine's flags; each value is checked against what the engine accepts.
          const s = settings as Record<string, unknown>
          const args: string[] = []
          if (subject) args.push('--software-commit', subject.url)
          if (isSoftwareRole(softwareRole)) args.push('--software-role', softwareRole)
          const add = (name: string, value: unknown, ok: (v: string) => boolean) => { const v = String(value ?? '').trim(); if (v && ok(v)) args.push(`--${name}`, v) }
          add('author', s.author, (v) => v.length <= 200)
          add('affiliation', s.affiliation, (v) => v.length <= 300)
          // Declarations only the author can make: printed as written, never sent to a model.
          add('funding', s.funding, (v) => v.length <= 2000)
          add('competing-interests', s.competingInterests, (v) => v.length <= 2000)
          add('acknowledgements', s.acknowledgements, (v) => v.length <= 2000)
          add('venue', s.venue, (v) => v.length <= 200)
          add('words', s.words, (v) => /^\d{3,5}$/.test(v))
          add('rounds', s.rounds, (v) => /^[12]$/.test(v))
          add('dial', s.dial, (v) => ['autonomous', 'assisted', 'propose'].includes(v))
          add('citations', s.citations ?? citations, (v) => ['auto', 'choose', 'mixed'].includes(v))
          // A thesis instead of a paper, from the stance the person chose; its run brings its own literature review.
          if (s.mode === 'thesis') args.push('--mode', 'thesis', '--stance', ['extend', 'contest', 'reframe'].includes(String(s.stance)) ? String(s.stance) : 'extend')
          // An option the paper includes, in support or as what its main contribution rests on.
          else if (s.literatureReview === true) args.push('--literature-review', s.reviewRole === 'load-bearing' ? 'load-bearing' : 'yes')
          else if (subject && s.literatureReview === false) args.push('--literature-review', 'no')
          // A paper that is the review: how far Canary screens, and the declarations its PRISMA checklist asks for.
          if (s.mode !== 'thesis' && s.literatureReview === true && s.reviewRole === 'load-bearing') {
            if (s.screenAll === true) args.push('--screen-all', 'yes')
            for (const [name, key] of [['review-description', 'reviewDescription'], ['registration', 'registration'], ['protocol', 'protocol'], ['amendments', 'amendments'], ['funder-role', 'funderRole'], ['interest-management', 'interestManagement'], ['data-collection-forms', 'forms'], ['extracted-data', 'extractedData'], ['analysis-data', 'analysisData'], ['analytic-code', 'analyticCode'], ['other-materials', 'otherMaterials']]) add(name, s[key], (v) => v.length <= 2000)
          }
          if (s.mode !== 'thesis' && s.simulation === true) args.push('--simulation', s.simulationRole === 'load-bearing' ? 'load-bearing' : 'yes')
          // Primary sources from the web are on unless the person turned them off.
          if (s.webSources === false) args.push('--web-sources', 'no')
          if (families) args.push('--models', families.join(','))
          // The world model the sources come from, as read when it was uploaded: only its sources unless the person allowed others.
          const wm = worldModel as { token?: string; only?: boolean } | undefined
          if (wm?.token && /^[0-9a-f]{24}$/.test(wm.token) && existsSync(join(papers, '.uploads', `${wm.token}.json`))) {
            args.push('--world-model', join(papers, '.uploads', `${wm.token}.json`))
            if (wm.only === false) args.push('--other-sources', 'yes')
          }
          // Uploaded files are written under their own names for the engine to copy into the paper; links pass as they are.
          const inbox = join(tmpdir(), `galley-materials-${slug}-${stamp}`)
          const inInbox = new Set<string>()
          for (const m of materials as { name?: string; url?: string; data?: string; private?: boolean }[]) {
            if (m.url && /^https?:\/\//i.test(m.url)) { args.push('--material', m.url); continue }
            if (!m.data || !m.name) continue
            mkdirSync(inbox, { recursive: true })
            const file = join(inbox, ownName(m.name, inInbox))
            writeFileSync(file, Buffer.from(m.data, 'base64'))
            args.push(m.private === false ? '--shared-material' : '--material', file)
          }
          // A dataset is one unit of one or more files: they go in a folder of their own, with a manifest of where the data comes from.
          const short = (value: unknown, max: number) => { const v = String(value ?? '').trim(); return v && v.length <= max ? v : undefined }
          for (const [i, d] of (datasets as { name?: string; record?: string; database?: Record<string, unknown>; files?: { name?: string; data?: string }[]; producedBy?: string; version?: string; doi?: string; describedIn?: string; licence?: string; citation?: string; private?: boolean }[]).entries()) {
            const folder = join(inbox, `dataset-${i + 1}`)
            // A database: its connection (a saved name, or where it was found) and which database; the engine saves the
            // connection on this machine and reads the database's schema. The manifest is read once and removed.
            if (d.database && typeof d.database.database === 'string') {
              const db = d.database
              const pick = (k: string, max = 300) => typeof db[k] === 'string' ? short(db[k], max) : undefined
              mkdirSync(folder, { recursive: true })
              const manifest = join(folder, 'database.json')
              writeFileSync(manifest, JSON.stringify({ connection: pick('connection'), line: pick('line'), via: db.via === 'http' ? 'http' : db.via === 'ssh' ? 'ssh' : undefined, host: pick('host'), container: pick('container'), url: pick('url'), user: pick('user'), password: pick('password', 500), database: pick('database', 200), name: short(d.name, 200), producedBy: d.producedBy === 'authors' ? 'authors' : 'others', private: d.private !== false }), { mode: 0o600 })
              args.push('--database', manifest)
              continue
            }
            // A dataset given by its link: the engine reads the record and downloads its files, with the person's answers on top.
            if (d.record && /^(https?:\/\/\S+|10\.\d{4,9}\/\S+)$/i.test(d.record)) {
              mkdirSync(folder, { recursive: true })
              writeFileSync(join(folder, 'dataset.json'), JSON.stringify({ record: d.record, name: short(d.name, 200), producedBy: d.producedBy === 'authors' ? 'authors' : 'others', describedIn: short(d.describedIn, 300), private: d.private === true }, null, 2))
              args.push('--dataset', join(folder, 'dataset.json'))
              continue
            }
            const files = (d.files ?? []).filter((f) => f.name && f.data)
            if (!files.length) continue
            mkdirSync(folder, { recursive: true })
            const inFolder = new Set<string>()
            const names = files.map((f) => {
              const name = ownName(f.name!, inFolder)
              writeFileSync(join(folder, name), Buffer.from(f.data!, 'base64'))
              return name
            })
            const manifest = {
              name: short(d.name, 200) ?? `Dataset ${i + 1}`, files: names, producedBy: d.producedBy === 'others' ? 'others' : 'authors',
              version: short(d.version, 50), doi: short(d.doi, 300), describedIn: short(d.describedIn, 300), licence: short(d.licence, 200), citation: short(d.citation, 1000), private: d.private !== false,
            }
            writeFileSync(join(folder, 'dataset.json'), JSON.stringify(manifest, null, 2))
            args.push('--dataset', join(folder, 'dataset.json'))
          }
          mkdirSync(paperDir, { recursive: true })
          const log = openSync(join(paperDir, 'run.log'), 'a')
          // The paper is written into the document it starts from, by that document's exact name.
          spawn(process.execPath, [cli, 'write', seed, paperDir, '--editor', dir, '--editor-doc', slug, ...args], { detached: true, stdio: ['ignore', log, log], env: { ...process.env, GALLEY_DIR: dir, GALLEY_MODEL_ROUTING: JSON.stringify(routing) } }).unref()
          closeSync(log)
          res.statusCode = 202
          res.end(JSON.stringify({ dir: paperDir }))
        })
      })
    },
  })
}

// How a paper's file is sent: shown in the browser where it can be, saved where it cannot.
const TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  zip: 'application/zip',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  json: 'application/json; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
}
// Sources, references and records read as they are, as text.
const TEXT = /\.(md|markdown|tex|typ|bib|jsonl|ya?ml|txt|log|ris|html?)$/i

/** Every file under a folder, hidden ones left out, as paths relative to it. */
function listFiles(root: string): { path: string, size: number, modified: string }[] {
  const files: { path: string, size: number, modified: string }[] = []
  const walk = (dir: string, prefix: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || files.length >= 10_000) continue
      const path = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(join(dir, entry.name), path)
      else if (entry.isFile()) {
        const stats = statSync(join(dir, entry.name))
        files.push({ path, size: stats.size, modified: stats.mtime.toISOString() })
      }
    }
  }
  walk(root, '')
  return files.sort((a, b) => a.path.localeCompare(b.path))
}

function sendFile(res: ServerResponse, file: string): void {
  const ext = (/\.([a-z0-9]+)$/i.exec(file)?.[1] ?? '').toLowerCase()
  const stats = statSync(file)
  res.setHeader('Content-Type', TYPES[ext] ?? (TEXT.test(file) ? 'text/plain; charset=utf-8' : 'application/octet-stream'))
  res.setHeader('Content-Length', String(stats.size))
  res.setHeader('Last-Modified', stats.mtime.toUTCString())
  // The paper is typeset again whenever its text changes: always the latest.
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  // A figure is a picture, never a page that runs.
  if (ext === 'svg') res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:")
  createReadStream(file).on('error', () => res.destroy()).pipe(res)
}

/**
 * A download's Content-Disposition. A header carries Latin-1 at most, and a folder's name can be any text: the name
 * goes in full as UTF-8 in filename*, and as plain ASCII in filename for a browser that reads only that.
 */
export function attachment(name: string): string {
  const plain = name.replace(/[^\x20-\x7e]|["\\]/g, '_')
  const utf8 = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  return `attachment; filename="${plain}"; filename*=UTF-8''${utf8}`
}

/** The list of a project whose document is not in this editor (its outputs copied on their own): a page of links. */
function listPage(doc: string, files: { path: string, size: number }[]): string {
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
  const href = (path: string) => `/papers/${encodeURIComponent(doc)}/${path.split('/').map(encodeURIComponent).join('/')}`
  const rows = files.map((f) => `<li><a href="${esc(href(f.path))}">${esc(f.path)}</a> · ${f.size.toLocaleString('en-US')} bytes</li>`).join('')
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>${esc(doc)}: files</title><h1>${esc(doc)}</h1>`
    + (files.length ? `<p><a href="/papers/${encodeURIComponent(doc)}.zip">Download everything</a></p><ul>${rows}</ul>` : '<p>Nothing here yet.</p>')
}

// A folder of out/, or all of it, as one zip made while it is sent, by the zip
// the engine packs submission.zip with. It holds exactly the files the list
// shows: zip left to walk a folder itself packs what a link in it points to,
// which can be the materials outside out/.
function sendZip(res: ServerResponse, out: string, files: string[], name: string): void {
  // A name is read one per line, so a name with a line break in it could name another file.
  const names = files.filter((f) => !/[\r\n]/.test(f))
  if (!names.length) { res.statusCode = 404; res.end('Nothing here yet.'); return }
  // -nw: a name is a name, never a pattern; -y: a link that appears after the list was read is packed as a link.
  const zip = spawn('zip', ['-q', '-nw', '-y', '-', '-@'], { cwd: out })
  zip.stdin.on('error', () => { /* zip is gone; its own error answers */ })
  zip.stdin.end(names.join('\n') + '\n')
  zip.on('error', () => {
    if (res.headersSent) { res.destroy(); return }
    res.removeHeader('Content-Disposition')
    res.statusCode = 501
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    res.end('zip is not installed on this machine')
  })
  res.on('close', () => zip.kill())
  res.setHeader('Content-Type', 'application/zip')
  res.setHeader('Content-Disposition', attachment(name))
  res.setHeader('Cache-Control', 'no-store')
  // The zip is only whole once zip says so: a file it could not read cuts the
  // download off, so the browser reports it failed instead of saving half an archive.
  zip.stdout.pipe(res, { end: false })
  zip.on('close', (code) => {
    if (res.writableEnded) return // answered already: no zip on this machine
    if (code === 0) res.end()
    else res.destroy()
  })
}

// What a paper has made, each file at a link of its own: /papers/<doc>/<file>
// is one file of its out/ folder, /papers/<doc>/<folder>.zip one of its
// folders, /papers/<doc>.zip all of it, and /papers/<doc>/ the list, open in
// the editor. /api/galley-files/<doc> is that list as data. Only out/ is ever
// served: the materials a person brought stay where they are.
function paperFilesPlugin(): Plugin {
  const NAME = /^[a-z0-9][a-z0-9-]*$/i
  const outOf = (doc: string): string | null => {
    const project = projectOf(doc)
    return project && existsSync(join(project, 'out')) ? realpathSync(join(project, 'out')) : null
  }
  const inside = (out: string, path: string) => existsSync(path) && realpathSync(path).startsWith(out + sep)
  return routes({
    name: 'galley-files',
    mount(server) {
      server.middlewares.use('/api/galley-files', (req, res) => {
        let doc = ''
        try { doc = decodeURIComponent((req.url || '').replace(/^\//, '').split('?')[0]) } catch { /* a malformed name is no name */ }
        if (!NAME.test(doc)) { res.statusCode = 400; res.end(); return }
        const out = outOf(doc)
        res.setHeader('Content-Type', 'application/json')
        res.setHeader('Cache-Control', 'no-store')
        res.end(JSON.stringify({ paper: !!projectOf(doc), files: out ? listFiles(out) : [] }))
      })
      server.middlewares.use('/papers', (req, res, next) => {
        let parts: string[]
        try { parts = new URL(req.url || '/', 'http://localhost').pathname.split('/').filter(Boolean).map(decodeURIComponent) } catch { res.statusCode = 400; res.end(); return }
        const whole = parts.length === 1 && parts[0].endsWith('.zip')
        const doc = whole ? parts[0].slice(0, -4) : parts[0] ?? ''
        if (!NAME.test(doc)) { next(); return }
        if (parts.length === 1 && !whole) {
          // The list opens in the editor, beside its document. A project whose document is not here still has a list:
          // the editor would open another document in its place, and the list with it would not be this one's.
          const alone = existsSync(join(dir, `${doc}.md`)) ? null : outOf(doc)
          if (alone) {
            res.setHeader('Content-Type', 'text/html; charset=utf-8')
            res.setHeader('Cache-Control', 'no-store')
            res.end(listPage(doc, listFiles(alone)))
            return
          }
          res.statusCode = 302
          res.setHeader('Location', `/?doc=${encodeURIComponent(doc)}&view=files`)
          res.end()
          return
        }
        const out = outOf(doc)
        if (!out) { res.statusCode = 404; res.end('This document has no files yet.'); return }
        const listed = () => listFiles(out).map((f) => f.path)
        // A whole-project zip leaves out submission.zip, which is most of it zipped already.
        if (whole) { sendZip(res, out, listed().filter((p) => p !== 'submission.zip'), `${doc}.zip`); return }
        const rel = parts.slice(1).join('/')
        // Nothing outside out/, and nothing hidden in it.
        if (rel.split('/').some((p) => !p || p.startsWith('.'))) { res.statusCode = 404; res.end(); return }
        const target = resolve(out, rel)
        if (inside(out, target) && statSync(target).isFile()) { sendFile(res, realpathSync(target)); return }
        const folder = rel.endsWith('.zip') ? rel.slice(0, -4) : ''
        if (folder && inside(out, resolve(out, folder)) && statSync(resolve(out, folder)).isDirectory()) {
          sendZip(res, out, listed().filter((p) => p.startsWith(`${folder}/`)), `${doc}-${folder.replace(/\//g, '-')}.zip`)
          return
        }
        res.statusCode = 404
        res.end()
      })
    },
  })
}

export default defineConfig(({ command }) => {
  if (command === 'serve') {
    mkdirSync(dir, { recursive: true })
    if (!readdirSync(dir).some((name) => name.endsWith('.md'))) {
      writeFileSync(resolve(dir, 'welcome.md'), readFileSync(resolve('demo/welcome.md'), 'utf8'))
    }
  }
  return {
    root: 'demo',
    // The project goes before the document: its plugin answers a document's delete first.
    plugins: [deleteProjectPlugin(), galleyVitePlugin({ dir }), proposalsPlugin(), papersPlugin(), livePlugin(), paperFilesPlugin()],
    server: {
      port: Number(process.env.PORT || 5174),
      strictPort: !!process.env.PORT,
      fs: { allow: ['..'] },
    },
    preview: {
      port: Number(process.env.PORT || 4173),
      strictPort: !!process.env.PORT,
      allowedHosts: process.env.GALLEY_HOST ? [process.env.GALLEY_HOST] : [],
    },
    build: {
      outDir: '../dist-demo',
      emptyOutDir: true,
    },
  }
})
