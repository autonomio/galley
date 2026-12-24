// A literature review, done by Canary. Galley writes the
// review question; Canary plans the search, screens the candidates, reads the
// full papers, ties every finding to verbatim passages and audits each in a
// separate session. Galley turns the finished research bundle into ledger
// claims with verified citations and a section of the paper.
import { execFile, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { blockText, type PrintedBlock } from './blocks.js'
import { canaryPort, canaryPython, canaryService, installedCanary, latestCanary, openalexKey, withCanaryLock } from './evidence.js'
import { CANARY_MODEL } from './model-catalog.js'
import type { Paper } from './paper.js'
import { prismaPart } from './prisma.js'
import { PARTLY } from './prisma-marks.js'
import { studiesBlock } from './studies.js'
import type { Citation, Claim, FlowCount, LiteratureReview, MethodsSection, RecordFlow, Section, Work } from './types.js'

export const REVIEW_SECTION = 'LR'
// The current Canary compiler requires the same model and effort for both roles.
const REVIEW_MODEL = { model: CANARY_MODEL.selector, effort: CANARY_MODEL.effort }
const TARGET_PAPERS = 50
/** What the start dialog says about the review: who does it and how much it reads. */
export const REVIEW_SETTINGS = { research: REVIEW_MODEL.model, audit: REVIEW_MODEL.model, papers: TARGET_PAPERS }
/** What "targeted" means, said once where galley names the review to the authors: it is not a systematic review. */
export const TARGETED = `Canary screens the records that cover most of the question, reads at least ${TARGET_PAPERS} full papers, and stops by a recorded rule. It does not screen every record its searches find.`
/**
 * What a review that screens every record does instead, said wherever TARGETED is said of one. Canary's searches fetch
 * 5 pages of 200 records per query in a search round unless its research model asks for more (discover --pages), so a
 * large search still is not screened to its end.
 */
export const SCREEN_ALL = 'Canary screens every record its searches retrieve, by default 5 pages of 200 records per query in each search round, reads every record it includes in full, and stops by a recorded rule. Records a search matched beyond the pages it retrieved are not screened.'
/** How Canary chooses the records it screens: by how much of the question they cover, or every record retrieved. */
export type Selection = 'coverage' | 'screen_all'
/** What the review's name means, for how it chose its records. */
export const targetedMeaning = (selection?: Selection) => selection === 'screen_all' ? SCREEN_ALL : TARGETED
/** How a paper's review chooses its records: only a paper that is the review screens every record, and only when asked. */
export const selectionFor = (paper: Paper): Selection => paper.config.literatureReview === 'load-bearing' && paper.config.screenAll === true ? 'screen_all' : 'coverage'

/**
 * Whether the paper may call its review systematic: only when Canary's draft title does, which Canary gives once its
 * record shows every planned search finished, every retrieved record decided and every included report assessed, with
 * no stop at a paper target, time limit or usage limit. The rule is Canary's, and provisional, as Canary says (#106).
 */
export const systematicReview = (lit?: LiteratureReview | null): boolean => lit?.title?.systematic === true
/** What the paper calls its review, wherever it names it. */
export const reviewName = (lit?: LiteratureReview | null): string => systematicReview(lit) ? 'systematic review' : 'literature review (targeted)'
/** What kind of review it is, as the paper says it. */
export const reviewKind = (lit?: LiteratureReview | null): string => systematicReview(lit)
  ? 'a systematic review: Canary\'s record shows every planned search finished, every retrieved record decided and every included report assessed, with no stop at a paper target, time limit or usage limit'
  : 'a targeted review, not a systematic review in the formal sense'
/** How the review chose the records it screened, as the paper says it: every record its searches retrieved, or those covering most of its question. */
export const howScreened = (lit?: LiteratureReview | null): string => lit?.selection === 'screen_all'
  ? 'screened every record its searches retrieved, though not the records they matched beyond the pages it retrieved'
  : 'screened the records that covered most of its question rather than every record its searches found'

/** How the paper names its review, for the reading that makes it one voice. */
export function reviewNaming(paper: Paper): string {
  const lit = paper.state.literature
  return systematicReview(lit)
    ? `is ${reviewKind(lit)}. Wherever the paper names it, name it a systematic review.`
    : `${howScreened(lit)}: it is ${reviewKind(lit)}. Wherever the paper names it, name it so, and where the paper reports it, say plainly that it is not a systematic review in the formal sense${paper.config.literatureReview === 'load-bearing' ? ', though the paper rests on it' : ''}.`
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** The declaration Canary compiles: the question and the review's fixed settings. */
export function declaration(question: string, targetPapers = TARGET_PAPERS, selection: Selection = 'coverage'): string {
  return [
    'version: 1',
    `question: ${JSON.stringify(question)}`,
    `research: {model: ${REVIEW_MODEL.model}, effort: ${REVIEW_MODEL.effort}}`,
    `audit: {model: ${REVIEW_MODEL.model}, effort: ${REVIEW_MODEL.effort}}`,
    // Under screen-all the paper target no longer ends screening: Canary screens every record retrieved and reads every one it includes.
    `retrieval: {selection: ${selection}, target_papers: ${targetPapers}, corpus: fresh, access: open_full_text}`,
    'subagents: false',
  ].join('\n') + '\n'
}

async function call(path: string, init: RequestInit = {}): Promise<any> {
  const response = await fetch(`http://127.0.0.1:${canaryPort()}${path}`, { ...init, headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(120_000) })
  const text = await response.text()
  let data: any = null
  try { data = JSON.parse(text) } catch { /* not JSON */ }
  if (!response.ok) throw new Error(`Canary ${path}: ${data?.error ?? `HTTP ${response.status}`}${data?.issues ? ` ${JSON.stringify(data.issues).slice(0, 400)}` : ''}`)
  return data
}

/** Whether Canary's own service answers on its port. */
const answering = async () => Array.isArray(await canaryService())

/** The record of the service galley started on Canary's port, one per port, and the commit of Canary it runs. */
const served = () => join(homedir(), '.galley', `canary-service-${canaryPort()}.json`)
function record(): { pid: number; commit: string } | null {
  try {
    const { pid, commit } = JSON.parse(readFileSync(served(), 'utf8'))
    return { pid: Number(pid), commit: String(commit) }
  } catch { return null }
}
/** The service galley started on Canary's port, while it still runs. */
function servedBy(): { pid: number; commit: string } | null {
  const started = record()
  try {
    if (started) process.kill(started.pid, 0)
    return started
  } catch { return null }
}

/**
 * Canary's local service, on the tip of Canary's main: Canary is brought there
 * first, a service still running an older copy is restarted once no review runs
 * on it, and one is started if none is running. Returns what the person should
 * know about the service, or ''.
 */
export async function ensureCanary(): Promise<string> {
  const latest = await latestCanary()
  return withCanaryLock(() => serve(latest))
}

/** The service on the copy installed now: another process may have upgraded Canary since `latest` was returned. */
async function serve(latest: string): Promise<string> {
  const commit = latest && installedCanary()
  const service = await canaryService()
  if (commit && Array.isArray(service) && servedBy()?.commit !== commit && !service.some((run: any) => run?.live) && !(await stopCanary())) {
    return `Canary's service on port ${canaryPort()} may run an older copy of Canary, and galley cannot stop it: it did not start it, and lsof cannot find it. The review runs on that copy; restart the service to bring it to the tip of Canary's main.`
  }
  await startCanary(commit)
  return ''
}

/**
 * Stops Canary's service on its port, so that it starts again on the installed copy. Only called once Canary itself has
 * answered there, so whatever listens on the port is its service. False when no process can be found to stop: without
 * lsof, a service galley did not start is left running rather than failing the review.
 */
async function stopCanary(): Promise<boolean> {
  const listening = await new Promise<number[]>((resolve) => execFile('lsof', ['-t', `-iTCP:${canaryPort()}`, '-sTCP:LISTEN'], (error, out) => resolve(error ? [] : out.split('\n').map(Number).filter(Boolean))))
  const pids = listening.length ? listening : [servedBy()?.pid ?? 0].filter(Boolean)
  if (!pids.length) return false
  for (const pid of pids) {
    try { process.kill(pid, 'SIGTERM') } catch { /* already gone */ }
  }
  for (let i = 0; i < 15; i++) {
    if (!(await answering())) return true
    await sleep(1000)
  }
  throw new Error(`Canary's service on port ${canaryPort()} runs an older copy of Canary and did not stop`)
}

/** Starts Canary's service if it is not running, with the OpenAlex key when there is one, and records the commit it runs. */
async function startCanary(commit: string): Promise<void> {
  const service = await canaryService()
  if (Array.isArray(service)) return
  // Another program on the port is never stopped, and Canary cannot start beside it; nor beside one that cannot be told.
  if (service !== 'none') throw new Error(`Canary's port ${canaryPort()} is held by a program that does not answer as Canary's service; set CANARY_RUNS_PORT to a free port`)
  const key = openalexKey()
  const child = spawn(canaryPython(), ['-m', 'canary.cli', 'runs', 'serve', '--port', String(canaryPort())], { detached: true, stdio: 'ignore', env: key ? { ...process.env, OPENALEX_API_KEY: key } : process.env })
  child.unref()
  for (let i = 0; i < 30; i++) {
    await sleep(2000)
    if (await answering()) {
      if (commit && child.pid) {
        mkdirSync(dirname(served()), { recursive: true })
        writeFileSync(served(), JSON.stringify({ pid: child.pid, commit }))
      }
      return
    }
  }
  throw new Error(`Canary's service did not start on port ${canaryPort()}`)
}

/**
 * A review submitted to Canary's service as ensureCanary leaves it, while no other galley process changes Canary: its
 * run key, and what the person should know about the service, or ''.
 */
export async function submitReview(question: string, name: string, targetPapers = TARGET_PAPERS, selection: Selection = 'coverage'): Promise<{ key: string; note: string }> {
  const latest = await latestCanary()
  return withCanaryLock(async () => {
    const note = await serve(latest)
    const started = await call('/api/runs', { method: 'POST', body: JSON.stringify({ yaml: declaration(question, targetPapers, selection), name, brief: question }) })
    if (!started?.key) throw new Error('Canary did not return a run key')
    return { key: String(started.key), note }
  })
}

/**
 * Where a Canary run stands. It has ended once its worker has: a run keeps finalizing after its research records an
 * end time. Whether it answered is Canary's own verdict, whatever its status says of the coverage target (a review that
 * answered from fewer papers than its target is "partial").
 */
export async function reviewRun(key: string): Promise<{ status: string; ended: boolean; answered: boolean; covered: number | null; canResume: boolean; canResumeFinalization: boolean }> {
  const run = await call(`/api/runs/${encodeURIComponent(key)}`)
  return {
    status: String(run.status ?? ''), ended: run.live === false, answered: run.answered === true, covered: run.papers_covered ?? null, canResume: run.can_resume === true,
    // A finalization that was interrupted or ran out of time; one a person cancelled stays cancelled.
    canResumeFinalization: run.can_resume_finalization === true && run.status !== 'cancelled',
  }
}

export async function reviewBundle(key: string): Promise<any> {
  return call(`/api/runs/${encodeURIComponent(key)}/bundle`)
}

/**
 * What Canary records of a finished review for its report, besides the bundle: what importReview prints from, and
 * where in the paper folder its methods appendix is kept whole.
 */
export interface ReviewRecords { methods?: any; title?: any; unavailable?: string[]; methodsFile?: string }

/**
 * Canary's methods appendix of a finished review, with its record flow, and the draft title of its checklist. A Canary
 * that has no one of them for the review (an older copy, a review saved before it) leaves that one out, and what could
 * not be read is kept for the sign-off sheet: the paper goes on as it would have without it.
 */
export async function reviewRecords(key: string): Promise<ReviewRecords> {
  const unavailable: string[] = []
  const read = async (route: string, what: string) => {
    try {
      const data = await call(`/api/runs/${encodeURIComponent(key)}/${route}`)
      if (data && typeof data === 'object') return data
      unavailable.push(`${what}: Canary answered with no record`)
    } catch (error) {
      unavailable.push(`${what}: ${(error as Error).message}`)
    }
    return null
  }
  const methods = await read(CANARY_RECORD.routes.methods, 'Canary\'s methods appendix')
  // The checklist is read for its draft title alone.
  const checklist = await read(CANARY_RECORD.routes.checklist, 'Canary\'s draft title of the review')
  const title = typeof checklist?.title?.systematic === 'boolean' ? checklist.title : null
  if (checklist && !title) unavailable.push('Canary\'s draft title of the review: its checklist has none')
  return { methods, title, unavailable }
}

/** A finalization that fails again from its checkpoint is not resumed for ever: after this many, the run has ended as it stands. */
const FINALIZATION_RESUMES = 3

/**
 * Wait for a Canary run to end, riding out a service that stops answering for a while: how it ended, and whether it
 * answered. A run Canary paused when model use ran out (a budget stop) has not ended: Canary keeps its saved position,
 * and it is resumed from there, as often as it pauses. Nor has a run whose finalization was interrupted or ran out of
 * time: Canary keeps its checkpoint, and the finalization is resumed from there.
 */
export async function awaitReview(key: string, onPoll: (covered: number | null) => void = () => {}, onResume: (stopped: 'budget' | 'finalization') => void = () => {}): Promise<{ status: string; answered: boolean }> {
  let errors = 0
  let finalizations = 0
  for (;;) {
    try {
      const run = await reviewRun(key)
      errors = 0
      onPoll(run.covered)
      const route = run.canResume ? 'resume' : run.canResumeFinalization && finalizations < FINALIZATION_RESUMES ? 'resume-finalization' : null
      if (route) {
        // Canary resumes what it saved and takes an empty request for it. A run it refuses to resume has ended as it
        // stands, and the review starts again as before; a service that does not answer is waited out.
        try {
          await call(`/api/runs/${encodeURIComponent(key)}/${route}`, { method: 'POST', body: '{}' })
        } catch (error) {
          if (String((error as Error)?.message).startsWith('Canary /api/')) return { status: run.status, answered: run.answered }
          throw error
        }
        if (route === 'resume-finalization') finalizations++
        onResume(route === 'resume' ? 'budget' : 'finalization')
      } else if (run.ended) return { status: run.status, answered: run.answered }
    } catch (error) {
      if (++errors > 30) throw error
      // The service comes back only on the copy galley's record says it ran, while that is still the copy installed: a
      // review that started on a service galley did not start, or on an older copy, never finds other code under it.
      const ran = record()?.commit
      if (ran && ran === installedCanary()) await withCanaryLock(() => startCanary(ran)).catch(() => {})
    }
    await sleep(60_000)
  }
}

const tidy = (text: string) => text.replace(/\s+/g, ' ').trim()

/**
 * A model id as a reader expects it: gpt-6.1-sol is GPT-6.1 Sol, claude-opus-5-5 is Claude Opus 5.5, and
 * gemini-4-carbon-high is Gemini 4 Carbon, since a Gemini id ends in its effort, which is not part of its name.
 */
export function modelName(id = ''): string {
  const words: string[] = []
  for (const part of id.replace(/^(gemini-.+)-(?:low|medium|high|xhigh|max)$/, '$1').split('-')) {
    // A version written in parts is one number: Opus 5.5, not Opus 5 5.
    if (/^\d{1,2}$/.test(part) && /^\d+$/.test(words.at(-1) ?? '')) words[words.length - 1] += `.${part}`
    else words.push(part === 'gpt' ? 'GPT' : part.charAt(0).toUpperCase() + part.slice(1))
  }
  return words.join(' ').replace(/^GPT (\d)/, 'GPT-$1')
}

/** A passage short enough to read in a prompt and a ledger: the quote's opening, cut at a word. */
export function excerpt(quote: string, max = 500): string {
  const text = tidy(quote)
  if (text.length <= max) return text
  return `${text.slice(0, text.lastIndexOf(' ', max))} …`
}

/** A source's quoted passages for one finding, supporting ones first, each cut at a word, joined within a bound. */
export function passageOf(quotes: { text: string; relation: string }[], max = 1600): string {
  const ordered = [...quotes].sort((a, b) => Number(b.relation === 'supports') - Number(a.relation === 'supports'))
  const parts: string[] = []
  let used = 0
  for (const q of ordered) {
    const part = excerpt(q.text, Math.min(600, max - used))
    if (!part || used + part.length > max) break
    parts.push(part)
    used += part.length + 3
  }
  return parts.join(' … ')
}

/** The review's place in the outline: after the introduction unless placed `at` another, its words taken evenly from the other sections. */
export function withReviewSection(sections: Section[], totalWords: number, at = 1): Section[] {
  if (sections.some((s) => s.id === REVIEW_SECTION)) return sections
  const share = Math.min(1800, Math.max(700, Math.round(totalWords * 0.15)))
  const rest = sections.reduce((n, s) => n + s.words, 0)
  const scale = rest > 0 ? Math.max(0.5, (rest - share) / rest) : 1
  const scaled = sections.map((s) => ({ ...s, words: Math.max(150, Math.round(s.words * scale)) }))
  const review: Section = {
    // Named plainly, so it fits whichever designation the text and its referees settle on.
    id: REVIEW_SECTION, title: 'Literature Review', words: share, claimIds: [], figureIds: [],
    purpose: 'Reports the literature review of prior work carried out for this paper: how the literature was searched, screened and read, what it establishes, where studies disagree or are silent, and where this paper stands relative to it.',
  }
  return [...scaled.slice(0, at), review, ...scaled.slice(at)]
}

const nextId = (ids: string[], prefix: string) => `${prefix}${Math.max(0, ...ids.filter((id) => id.startsWith(prefix)).map((id) => Number(id.slice(prefix.length)) || 0)) + 1}`
const doiOf = (doi: unknown) => typeof doi === 'string' && doi ? doi.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').toLowerCase() : null

/**
 * The finished bundle into the paper: each finding the audit upheld becomes a
 * background claim, each of its sources a verified citation with the passage
 * Canary quoted and where in the full text it stands, and the protocol and
 * counts are kept for the section. Canary's methods appendix, record flow and
 * draft title are kept for the appendix and the review's label, when Canary has them.
 */
export function importReview(paper: Paper, data: any, bundlePath: string, records: ReviewRecords = {}): void {
  const s = paper.state
  const lit = s.literature as LiteratureReview
  const research = data?.research ?? {}
  const answer = research.answer ?? {}
  const net = research.query_net ?? {}
  const coverage = research.coverage ?? answer.coverage ?? {}
  const run = research.run ?? {}
  const passages = new Map<string, any>((answer.passages ?? []).map((p: any) => [p.id, p]))
  const references = new Map<string, any>((answer.references ?? []).map((r: any) => [r.id, r]))
  const evidence = new Map<string, any>((answer.evidence ?? []).map((e: any) => [e.id, e]))
  const checks = new Map<string, any>((answer.source_checks ?? []).map((c: any) => [c.claim_id, c]))
  // Where a quoted passage stands: the paragraph of the full text Canary read, as its bundle names it, with its page.
  const where = (id: string) => passages.get(id)?.page ? `${id} (p. ${passages.get(id).page})` : id
  const claimIds: string[] = []
  const cited = new Set<string>()
  let audited = 0
  for (const finding of answer.claims ?? []) {
    const assessment = String(checks.get(finding.id)?.assessment ?? '')
    // Only a finding the audit upheld as stated comes into the paper. One it never checked has no verdict to
    // rest a verified citation on, and one it upheld in part would be stated whole: both stay out, as rejected ones do.
    if (!/^supported$/i.test(assessment)) continue
    // Every passage Canary quoted from a source for this finding, so the citation carries what the finding states, and
    // the paragraphs of the full text they come from.
    const bySource = new Map<string, { quotes: { text: string; relation: string }[]; paragraphs: string[]; interpretation: string; ref: any }>()
    for (const id of finding.evidence_ids ?? []) {
      const e = evidence.get(id)
      if (!e) continue
      const refId = passages.get(e.paragraph_id)?.reference_id ?? String(e.paragraph_id ?? '').replace(/-p\d+$/, '')
      const ref = references.get(refId)
      const text = tidy(String(e.quote ?? ''))
      if (!ref?.paper || text.length < 20) continue
      const entry = bySource.get(refId) ?? { quotes: [], paragraphs: [], interpretation: String(e.interpretation ?? ''), ref }
      if (!entry.quotes.some((q) => q.text === text)) entry.quotes.push({ text, relation: String(e.relation ?? 'supports') })
      if (e.paragraph_id && !entry.paragraphs.includes(String(e.paragraph_id))) entry.paragraphs.push(String(e.paragraph_id))
      bySource.set(refId, entry)
    }
    if (!bySource.size) continue
    audited++
    const uncertainty = String(finding.uncertainty?.class ?? finding.uncertainty_class ?? 'moderate') as Claim['uncertainty']
    const claim: Claim = {
      id: nextId(s.claims.map((c) => c.id), 'C'), text: tidy(String(finding.text)), kind: 'background', seedQuote: '', origin: 'review',
      need: 'external', loadBearing: false, dependsOn: [], status: 'supported',
      uncertainty: ['low', 'moderate', 'high'].includes(uncertainty ?? '') ? uncertainty : 'moderate',
      history: [{ at: new Date().toISOString(), behavior: 'literature-review', from: '', to: tidy(String(finding.text)), reason: `finding ${finding.id} of Canary run ${lit.key}; audit: ${assessment}` }],
    }
    s.claims.push(claim)
    claimIds.push(claim.id)
    for (const [refId, best] of bySource) {
      const p = best.ref.paper
      const relation = best.quotes.some((q) => q.relation === 'supports') ? 'supports' : best.quotes[0].relation
      const existing = Object.values(s.works).find((w) => w.id === refId || (doiOf(p.doi) && w.doi === doiOf(p.doi)))
      const work: Work = existing ?? {
        id: refId, doi: doiOf(p.doi), title: tidy(String(p.title ?? '')), authors: (p.authors ?? []).map(String), year: Number(p.year) || null,
        venue: p.venue ?? null, abstract: String(p.abstract ?? ''), citedBy: null, url: p.url ?? null,
      }
      s.works[work.id] = work
      cited.add(work.id)
      const citation: Citation & { locator: string } = {
        id: nextId(s.citations.map((c) => c.id), 'K'), claimId: claim.id, workId: work.id, passage: passageOf(best.quotes),
        role: relation === 'contradicts' ? 'contrast' : 'support', status: 'verified', chosenBy: 'auto',
        verdict: { outcome: 'supported', reason: `Canary literature review: ${tidy(best.interpretation) || 'verbatim passage from the full text'}`, family: 'gpt' },
        locator: `full text: ${best.paragraphs.map(where).join(', ')}`,
      }
      s.citations.push(citation)
    }
  }
  // Every publication the review read in full and included, cited or not: the appendix lists them all, each one in the references.
  lit.included = []
  for (const ref of answer.references ?? []) {
    const p = ref?.paper
    if (!p || !ref.id) continue
    const existing = Object.values(s.works).find((w) => w.id === ref.id || (doiOf(p.doi) && w.doi === doiOf(p.doi)))
    const work: Work = existing ?? {
      id: String(ref.id), doi: doiOf(p.doi), title: tidy(String(p.title ?? '')), authors: (p.authors ?? []).map(String), year: Number(p.year) || null,
      venue: p.venue ?? null, abstract: String(p.abstract ?? ''), citedBy: null, url: p.url ?? null,
    }
    s.works[work.id] = work
    const role = String(ref.role ?? ref.review?.eligibility ?? '') === 'core' ? 'core' : 'supporting'
    lit.included.push({ workId: work.id, role, reason: tidy(String(ref.review?.reason ?? '')) })
  }
  lit.stopping = tidy(String(coverage.stopping_reason ?? ''))
  lit.selection = screenedAll(data) ? 'screen_all' : 'coverage'
  const eligibility = net.eligibility ?? {}
  lit.status = 'done'
  lit.finishedAt = new Date().toISOString()
  lit.bundle = bundlePath
  lit.searchedOn = String(run.started_at ?? data?.bundle?.created_at ?? '').slice(0, 10)
  lit.models = { research: String(run.research_model ?? REVIEW_MODEL.model), audit: String(run.audit_model ?? REVIEW_MODEL.model) }
  lit.protocol = {
    concepts: (net.concepts ?? []).map((c: any) => c.synonyms?.length ? `${c.name} (${c.synonyms.slice(0, 4).join(', ')})` : String(c.name)),
    eligibility: { core: tidy(String(eligibility.core ?? '')), supporting: tidy(String(eligibility.supporting ?? '')), exclusion: tidy(String(eligibility.exclusion ?? '')) },
    queries: (net.queries ?? []).map((q: any) => String(q.search)),
  }
  const n = (x: unknown) => Number(x) || 0
  lit.counts = {
    discovered: n(coverage.discovered_candidates ?? run.discovered), screened: n(coverage.assessed_candidates),
    retrieved: n(coverage.retrieved_sources ?? run.available_unique_sources), reviewed: n(coverage.reviewed_papers ?? run.papers_reviewed),
    core: n(coverage.core_papers ?? run.papers_core), supporting: n(coverage.supporting_papers ?? run.papers_supporting),
    cited: cited.size, queries: lit.protocol.queries.length, findings: claimIds.length, audited, minutes: Math.round(n(run.seconds) / 60),
  }
  lit.flow = recordFlow(records.methods?.flow)
  lit.methods = records.methods && typeof records.methods === 'object' ? { ...methodsOf(records.methods, lit.flow), ...(records.methodsFile ? { file: records.methodsFile } : {}) } : undefined
  lit.title = typeof records.title?.systematic === 'boolean'
    ? { text: typeof records.title.text === 'string' ? records.title.text : null, systematic: records.title.systematic, unfinished: (records.title.unfinished ?? []).map(String) }
    : undefined
  lit.unavailable = [...(records.unavailable ?? [])]
  if (lit.flow) {
    // Every count of the flow is the row Canary gives for it, so the text, the figure and the table give one number.
    for (const [key, [stage, label]] of Object.entries(FLOW_COUNTS)) {
      const value = flowCount(lit.flow, stage, label)
      if (value === undefined) lit.unavailable.push(`the record flow's row "${label}" (${stage}), so {{lit.${key}}} ${lit.counts[key as keyof typeof FLOW_COUNTS] === undefined ? 'is not filled' : 'is Canary\'s coverage total'}`)
      else lit.counts[key as keyof typeof FLOW_COUNTS] = value
    }
  } else {
    // A Canary without the record flow: the exclusions are what its totals leave, as before.
    lit.counts.excludedScreening = Math.max(0, Number(lit.counts.screened) - Number(lit.counts.retrieved))
    lit.counts.excludedFullText = Math.max(0, Number(lit.counts.retrieved) - Number(lit.counts.reviewed))
  }
  lit.limits = processLimits(data, lit)
  lit.caveats = (answer.caveats ?? []).map((c: any) => tidy(String(typeof c === 'string' ? c : c?.description ?? c?.text ?? ''))).filter(Boolean).slice(0, 8)
  // The review's limits are the authors' to see beside the text as well. galley wrote them from the record and no
  // seat's call made them, so they are galley's own notes. A paper that is the review has no review section to put
  // them beside: they stand on the paper as a whole, and its Limitations section states them.
  const notes = (s.authorNotes ??= [])
  const beside = paper.config.literatureReview === 'load-bearing' ? null : REVIEW_SECTION
  for (const limit of lit.limits) if (!notes.some((n) => n.text === limit)) notes.push({ id: `N${notes.length + 1}`, sectionId: beside, quote: '', text: limit, kind: 'limitation', seat: 'galley', family: null, behavior: 'literature-review', at: new Date().toISOString() })
  lit.gaps = (answer.gaps ?? []).map((g: any) => tidy(String(g.description ?? ''))).filter(Boolean).slice(0, 8)
  // The questions Canary's record says the review leaves open, from which its checklist answers item 23d:2.
  lit.nextQuestions = (answer.next_questions ?? []).map((q: any) => tidy(String(typeof q === 'string' ? q : q?.question ?? ''))).filter(Boolean)
  lit.contradictions = (answer.contradictions ?? []).map((k: any) => tidy(String(k.description ?? ''))).filter(Boolean).slice(0, 6)
  lit.claimIds = claimIds
  const section = s.outline?.sections.find((sec) => sec.id === REVIEW_SECTION)
  if (section) section.claimIds = claimIds
}

/**
 * Every name galley reads Canary's record of a review by, where the record carries nothing else to go on: its routes,
 * the titles of the parts of its methods appendix, the stage and label of the record flow's rows and entries, and the
 * lines of each search round. Kept in one place so that the contract test of the recorded review (#96) watches each
 * one: a Canary that renames one is caught there, where galley would otherwise fall back without a word.
 */
export const CANARY_RECORD = {
  routes: { methods: 'prisma/methods', checklist: 'prisma/checklist' },
  parts: {
    searches: 'Searches', outcomes: 'Full-text outcomes', roles: 'Reviewer roles', automation: 'Automation and checks', flow: 'Record flow',
    protocol: 'Original protocol', retained: 'Earliest retained protocol', amendment: 'Protocol amendment', registration: 'Protocol registration',
  },
  /**
   * Parts the paper prints elsewhere or not at all: each screening decision, record by record (a working record, kept
   * whole in canary/methods-appendix.json); the eligibility rules, which the appendix gives from the same records; the
   * studies, syntheses and declarations, which the paper reports from Canary's own records of them; and the findings,
   * which the paper states with their passages and citations.
   */
  elsewhere: ['Screening and access', 'Eligibility', 'Current eligibility', 'Reports and studies', 'Syntheses', 'Disclosures', 'Claims and supporting passages'],
  flowEntries: { ended: 'What ended the work', template: 'Flow template', cutoff: 'Search cut-off' },
  /** Each of galley's counts of the record flow, as the stage and label of the row Canary gives for it (#104). */
  flowCounts: {
    discovered: ['Identification', 'Unique records'],
    screened: ['Screening', 'Records screened'],
    excludedScreening: ['Screening', 'Excluded at screening'],
    retrieved: ['Eligibility', 'Reports assessed'],
    excludedFullText: ['Eligibility', 'Excluded after full-text review'],
    reviewed: ['Included', 'Reports included'],
  },
  notRetrieved: ['Retrieval', 'Not retrieved'],
  /** A search round's entry: its label ends in " · Round 9", and its first line is the query as run. */
  search: {
    round: ' · Round ', noTerms: 'Search terms were not recorded.', proposed: 'Proposed in ', filters: 'Filters: ', submitted: 'Submitted as: ',
    first: 'First search: ', last: 'Last search: ',
    /** An entry of the searches that is not a round: a limitation of how the records were selected, as the run recorded it. */
    limitation: 'Recorded limitation',
  },
} as const
const FLOW_COUNTS = CANARY_RECORD.flowCounts

/**
 * A count of the record flow as its row gives it, without the breakdown in brackets the table and figure print beside
 * it: a number, or Canary's words for it as the figure prints them ("1,054", "at least 1,142", "not known").
 */
function flowCount(flow: RecordFlow, stage: string, label: string): FlowCount | undefined {
  const row = flow.table.find((r) => r.stage === stage && r.label === label)
  if (!row) return undefined
  const value = row.value.replace(/\s*\(.*\)\s*$/, '').trim()
  return /^\d+$/.test(value) ? Number(value) : value
}

/** A count as a number, its thousands unmarked, or NaN where Canary could give none exactly. */
const countNumber = (value: FlowCount | undefined): number => typeof value === 'number' ? value : /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(String(value ?? '').trim()) ? Number(String(value).replace(/,/g, '')) : NaN

/** Canary's record flow, as the paper keeps it: its rows as given, or undefined when Canary rebuilt none. */
function recordFlow(flow: any): RecordFlow | undefined {
  if (!Array.isArray(flow?.table) || !flow.table.length) return undefined
  return {
    template: String(flow.template ?? ''),
    table: flow.table.map((r: any) => ({ stage: String(r?.stage ?? ''), label: String(r?.label ?? ''), value: String(r?.value ?? ''), side: r?.side === true })),
    update: flow.update && typeof flow.update === 'object' ? flow.update : null,
    // A flow that does not say it is final is a draft.
    final: flow.final === true,
    differences: (flow.differences ?? []).map(String),
  }
}

/** Parts of Canary's methods appendix the paper prints elsewhere or not at all. */
const ELSEWHERE = new Set<string>(CANARY_RECORD.elsewhere)

/**
 * The PRISMA 2020 elements each part of Canary's methods appendix states. Canary 0.36.5's checklist answers 6:1, 6:3,
 * 8:1, 8:5, 9:1, 9:3, 16a:1, 16a:3 and 16b:1 from these same parts (prisma_records.py: its evidence for them is under
 * /methods); the rest it answers from the run's records the part prints (prisma.py, disclosures.py): each search with
 * its query as run, and any citation search (7:1, 6:8); the run's recorded limitations of how it selected the records,
 * printed with the searches (23c:1); how the research session's software selected the studies (8:4, with the
 * selection method of the record flow); the protocol's outcomes with their units, time points and effect measures
 * (10a:1, 12:1); its registration (24a:1); and each amendment (24c:1). Some it prints only in part: each search names
 * its database, not the fields Canary searched in it (6:2), and the protocol names its other variables, which the
 * table of studies does not report study by study (10b:1). Where the protocol can be read (24b:1) is the authors'
 * declaration, printed with the paper's declarations.
 */
const METHODS_ANSWERS: Record<string, string[]> = {
  [CANARY_RECORD.parts.searches]: ['6:1', `6:2${PARTLY}`, '6:3', '6:8', '7:1'],
  [CANARY_RECORD.parts.outcomes]: ['16a:3', '16b:1'],
  [CANARY_RECORD.parts.roles]: ['8:1', '9:1'],
  [CANARY_RECORD.parts.automation]: ['8:4', '8:5', '9:3'],
  [CANARY_RECORD.parts.protocol]: ['10a:1', `10b:1${PARTLY}`, '12:1'],
  [CANARY_RECORD.parts.retained]: ['10a:1', `10b:1${PARTLY}`, '12:1'],
  [CANARY_RECORD.parts.registration]: ['24a:1'],
}
const methodsAnswers = (section: MethodsSection): string[] => [
  ...METHODS_ANSWERS[section.title] ?? (section.title.startsWith(`${CANARY_RECORD.parts.amendment} `) ? ['24c:1'] : []),
  ...(section.title === CANARY_RECORD.parts.searches && section.entries.some((e) => e.label === CANARY_RECORD.search.limitation) ? ['23c:1'] : []),
]
/** The record flow's figure and count table: its counts (16a:1), with an update's split (16a:2) and who excluded (16a:3). */
const FLOW_ANSWERS = ['16a:1', '16a:2', '16a:3']
/** Canary's part of its appendix that counts the records, which the paper draws as the figure and its table. */
const FLOW_PART = CANARY_RECORD.parts.flow

/** What ended the review's work, as Canary's record flow says it: how it ended, any stop it recorded, what remained. */
function endedBy(lit: LiteratureReview): string {
  const ended = lit.methods?.sections.find((section) => section.title === FLOW_PART)?.entries.find((e) => e.label === CANARY_RECORD.flowEntries.ended)
  return ended ? runOn(ended.text) : ''
}

/** Canary's methods appendix as the paper prints it: each part in Canary's order and words, and what its record lacks. */
function methodsOf(methods: any, flow?: RecordFlow): { sections: MethodsSection[]; missing: string[] } {
  const stages = new Set((flow?.table ?? []).map((row) => row.stage))
  const sections = (Array.isArray(methods.sections) ? methods.sections : [])
    .filter((section: any) => typeof section?.title === 'string' && !ELSEWHERE.has(section.title))
    .map((section: any) => ({
      title: section.title,
      entries: (Array.isArray(section.entries) ? section.entries : [])
        // The flow's counts are its figure and table, and each search's cut-off ends that search's own entry.
        .filter((e: any) => section.title !== FLOW_PART || !(stages.has(e?.label) || String(e?.label ?? '').startsWith(CANARY_RECORD.flowEntries.cutoff)))
        .map((e: any) => ({ label: String(e?.label ?? ''), text: typeof e?.text === 'string' ? e.text : JSON.stringify(e?.text ?? ''), ...(typeof e?.url === 'string' && e.url ? { url: e.url } : {}) })),
    }))
    .filter((section: MethodsSection) => section.entries.length || section.title === FLOW_PART)
  const titles = new Set(sections.map((section: MethodsSection) => section.title))
  // What the appendix prints from the record, named where a record saved before it existed lacks it.
  const missing = [
    Array.isArray(methods.protocol_versions) && methods.protocol_versions.length ? '' : 'the dated protocol and its amendments',
    titles.has(CANARY_RECORD.parts.searches) ? '' : 'each search as run: its source, query, dates, matches and records fetched',
    flow ? '' : 'the record flow: the records at each stage, the selection method and what ended the work',
    titles.has(CANARY_RECORD.parts.outcomes) ? '' : 'the reports excluded after full-text review, and those not retrieved',
    titles.has(CANARY_RECORD.parts.roles) ? '' : 'who carried out each step of the review',
    titles.has(CANARY_RECORD.parts.automation) ? '' : 'the software, model, reasoning effort and prompt of each automated step, and the evaluation that covers it',
  ].filter(Boolean)
  return { sections, missing }
}

/** A count as the paper prints it: a number with its thousands marked, or Canary's words for it, its numbers marked so. */
export const shown = (value: FlowCount | undefined): string => typeof value === 'number' ? thousands(value) : String(value ?? '').replace(/\d{4,}/g, (digits) => thousands(Number(digits)))

/**
 * What the person signing off should know of the review's record as galley read it from Canary: what the paper calls
 * the review and why, a record flow that is a draft with each of its differences, and what could not be read and what
 * the paper did instead. Each is a flag for the person, never a gate.
 */
export function reviewRecordNotes(lit: LiteratureReview): string[] {
  const notes: string[] = []
  if (systematicReview(lit)) notes.push(`Canary's draft title calls it a systematic review${lit.title?.text ? ` ("${lit.title.text}")` : ''}, so the paper does. The rule is Canary's and provisional: check that its record bears the name out.`)
  else if (lit.title) notes.push(`Canary's record shows ${lit.title.unfinished.length ? `${lit.title.unfinished.length === 1 ? 'one step' : `${lit.title.unfinished.length} steps`} of the review unfinished, listed in the appendix` : 'the review unfinished'}, so the paper calls it a literature review (targeted).`)
  else notes.push('Canary\'s draft title of the review was not read, so the paper calls it a literature review (targeted).')
  if (lit.flow && !lit.flow.final) notes.push(`The record flow is a draft: its stages disagree, and its figure and table are marked so. Check each difference:${lit.flow.differences.map((d) => `\n  - ${d}`).join('') || ' Canary gave none.'}`)
  if (!lit.flow) notes.push('Canary\'s record flow was not read, so the figure and table of the review\'s records are drawn from its coverage totals, with the exclusions computed as what they leave.')
  if (!lit.methods) notes.push('Canary\'s methods appendix was not read, so the review\'s appendix is written from its bundle and says what that leaves out.')
  else if (lit.methods.missing.length) notes.push(`Canary's record of the review does not include ${lit.methods.missing.join('; ')}; the appendix says so.`)
  for (const missing of lit.unavailable ?? []) notes.push(`Not available from Canary: ${missing.replace(/\.$/, '')}.`)
  return notes
}

/**
 * Who audited the review's findings, as its run recorded it: the model that did the research, in a separate session,
 * unless the run names another.
 */
const auditor = (lit: LiteratureReview) => !lit.models || lit.models.audit === lit.models.research ? 'the same model, in a separate session,' : 'a second model'

/** A recorded text as a sentence, ending in its own stop. */
const sentence = (text: string) => /[.!?]$/.test(text) ? text : `${text}.`

/** A source as a reader knows it, by the name its record gives it. */
const SOURCES: Record<string, string> = { openalex: 'OpenAlex' }

/** How the run chose its records, as it recorded the method (screen-all, coverage-guided), else as it was declared. */
function selectionOf(data: any): string {
  const research = data?.research ?? {}
  const coverage = research.coverage ?? research.answer?.coverage ?? {}
  return String(coverage.selection_method ?? research.run?.selection_method ?? data?.bundle?.specification?.resolved?.retrieval?.selection ?? '')
}
const screenedAll = (data: any) => /screen[-_ ]?all/i.test(selectionOf(data))

/**
 * What the review cannot claim about how it was done, each taken from what its run recorded: the sources it searched,
 * the full texts it could read, who screened, how it chose its records, why it stopped and which searches were cut
 * off. What the record does not say is not stated. Each is worded as the review's method, never as a remark on who
 * did or did not review the paper, which the printed reading takes out of a paper (proof.ts).
 */
function processLimits(data: any, lit: LiteratureReview): string[] {
  const research = data?.research ?? {}
  const run = research.run ?? {}
  const coverage = research.coverage ?? research.answer?.coverage ?? {}
  // The review as it was declared, in the bundle's own record of it.
  const declared = data?.bundle?.specification?.resolved?.retrieval ?? {}
  const limits: string[] = []
  // A query that names no source searched OpenAlex, Canary's default.
  const sources = [...new Set<string>([...(research.query_net?.queries ?? []).map((q: any) => String(q?.source ?? 'openalex')), ...(run.additional_sources ?? []).map(String)])].map((key) => SOURCES[key] ?? key)
  if (sources.length === 1) limits.push(`It searched one bibliographic source, ${sources[0]}, so work ${sources[0]} does not index is not included.`)
  else if (sources.length) limits.push(`It searched ${sources.length} sources (${sources.join(', ')}), so work none of them indexes is not included.`)
  // The publications it could not read are the record flow's count of them, where Canary rebuilt one.
  const flowed = lit.flow ? flowCount(lit.flow, ...CANARY_RECORD.notRetrieved) : undefined
  const unread = flowed === undefined ? (Array.isArray(research.access?.excluded) ? research.access.excluded.length : 0) : /[1-9]/.test(String(flowed)) ? flowed : 0
  // The declared access decides; a run that declared none is read by its access record, which only retrieval of
  // public full texts makes.
  const openOnly = declared.access ? declared.access === 'open_full_text' : !!research.access
  if (openOnly) limits.push(`It read only publications with an open-access full text, so work without an open copy is not included${unread ? `; of the publications it sought in full, ${shown(unread)} could not be read` : ''}.`)
  else if (unread) limits.push(`Of the publications it sought in full, ${shown(unread)} could not be read.`)
  if (lit.models?.research) limits.push(`One model screened the records and extracted the findings, rather than people working independently, and ${lit.models.audit === lit.models.research ? 'the same model audited each finding in a separate session' : 'a second model audited each finding'}.`)
  if (selectionOf(data) && !screenedAll(data)) limits.push('It screened the records that covered most of its question rather than every record its searches found, so it does not claim complete recall.')
  // A review set to screen every record still screens only what its searches retrieved (searches cut off before their
  // last page are said below), and says how many of those it left unscreened when it ended.
  const unscreened = Number(run.screen_all_incomplete?.unscreened) || 0
  if (screenedAll(data) && unscreened) limits.push(`It was set to screen every record its searches retrieved, but ${thousands(unscreened)} of them were left unscreened when it ended, so it does not claim complete recall of what its searches found.`)
  if (lit.stopping) limits.push(`It stopped screening by the rule it recorded: ${sentence(lit.stopping)}`)
  const target = Number(coverage.target_papers ?? run.minimum_papers ?? run.target_papers ?? declared.target_papers)
  const scarcity = tidy(String(coverage.scarcity_statement ?? ''))
  const reviewed = countNumber(lit.counts?.reviewed)
  if (lit.counts && reviewed < target) limits.push(`It included ${shown(lit.counts.reviewed)} papers read in full, fewer than its target of ${thousands(target)}${scarcity ? `: ${sentence(scarcity)}` : '.'}`)
  const searches = Object.values(coverage.search_progress?.queries ?? {}) as any[]
  const cut = searches.filter((q) => q?.truncated === true).length
  if (cut) limits.push(`${cut} of its ${searches.length} searches stopped before their last page of results, so the records they matched beyond the pages it retrieved were not considered.`)
  return limits
}

/**
 * The review's placeholders, for the one section that reports it. Those of the record flow are filled from its rows
 * where Canary rebuilt one (FLOW_COUNTS), so the text gives the numbers its figure does.
 */
export const LIT_PLACEHOLDERS: Record<string, string> = {
  'lit.discovered': 'unique records the searches identified',
  'lit.screened': 'records screened by title and abstract',
  'lit.retrieved': 'full texts retrieved and assessed',
  'lit.reviewed': 'publications read in full and included',
  'lit.core': 'included studies that answer the question directly (core)',
  'lit.supporting': 'included studies that inform it (supporting)',
  'lit.queries': 'search queries run',
  'lit.findings': 'findings reported',
  'lit.audited': 'findings the audit checked',
  'lit.cited': 'included publications cited',
  'lit.excludedScreening': 'records excluded on title and abstract',
  'lit.excludedFullText': 'full texts read and then excluded',
}

/** What the review section may state about how the review was done, besides its findings. */
export function literatureBlock(paper: Paper): string {
  const lit = paper.state.literature
  if (lit?.status !== 'done' || !lit.protocol) return ''
  // A paper that is the review states the review's limits, of how it was done and of the evidence it found, where it
  // states its limitations; a review in support of a paper leaves them to the authors.
  const stated = paper.config.literatureReview === 'load-bearing'
  const limits = stated
    ? `Its limits, which the paper states where it states its limitations (its Limitations section, or the Limitations subsection of its discussion) and nowhere else, each as given here, changing only what it needs to read in its place:
Of how it was done: ${(lit.limits ?? []).join(' ') || 'none recorded'}
Of the evidence it found: ${lit.caveats?.length ? lit.caveats.map(sentence).join(' ') : 'no caveats recorded.'} Where the studies disagree, below, is a limit of the evidence too.`
    : `Its limits, for notes to the authors and never for the text: ${(lit.limits ?? []).join(' ')}`
  return `THE LITERATURE REVIEW, carried out for this paper with Canary (searched ${lit.searchedOn}). It is ${reviewKind(lit)}. Call it ${systematicReview(lit) ? 'a systematic review' : 'a literature review throughout, and never a systematic review'}. Its method, ${stated ? 'limits, ' : ''}disagreements and open questions below may be stated as facts of the review:
Review question: ${lit.question}
Source: OpenAlex (titles, abstracts and indexed full text); open-access full texts only.
Concepts searched: ${lit.protocol.concepts.join('; ') || 'as in the question'}
Search queries: ${lit.protocol.queries.map((q) => `"${q}"`).join('; ')}
Eligible as core studies: ${lit.protocol.eligibility.core}
Eligible as supporting studies: ${lit.protocol.eligibility.supporting}
Excluded: ${lit.protocol.eligibility.exclusion}
How it was done: the search was planned from the question; ${lit.selection === 'screen_all'
    ? 'every record the searches retrieved (by default 5 pages of 200 records per query in each search round) was screened by title and abstract, and every record included was read in full, by one model'
    : 'records were chosen for screening by how much of the question each would cover, screened by title and abstract and read in full by one model'}, which extracted each finding with the verbatim passages it rests on; ${auditor(lit)} audited every finding against those passages.
Why the search stopped: ${endedBy(lit) || lit.stopping || (lit.selection === 'screen_all' ? 'no reason recorded; it was set to screen every record its searches retrieved' : 'a coverage rule, not exhaustion')}
${limits}
Appendix: the paper's appendix gives ${lit.methods ? 'the review\'s methods as Canary recorded them (its protocol, each search as run, the flow of records with a figure, who carried out each step and the software of each automated step)' : 'the full protocol, how the records were narrowed (with a figure), every query'} and every included publication, each in the references.
Where the studies disagree: ${lit.contradictions?.join(' | ') || 'none recorded'}
What they leave open: ${lit.gaps?.join(' | ') || 'none recorded'}
The review's numbers, written only as these placeholders:
${Object.entries(LIT_PLACEHOLDERS).map(([key, meaning]) => `{{${key}}}: ${meaning}`).join('\n')}${studiesBlock(paper)}`
}

/** How the review section is written, on top of the rules every section follows. */
export const REVIEW_SECTION_RULES = `This section reports the literature review above. Write it in this order:
1. How the review was done, in one paragraph: the question, the source and the queries, how records were chosen for screening, the eligibility criteria, the screening and full-text reading, the audit as the review above describes it and why the search stopped, with every count as its placeholder; then that the appendix gives the full protocol, every search and every included publication. Name the review throughout as THE LITERATURE REVIEW above names it.
2. What the reviewed studies establish, organised by theme rather than study by study: each finding above with its citations, stated plainly with its citations; where a finding's evidence is thin, say so in a note for the authors, not in the text.
3. Where the studies disagree and what they leave open, from the review above.
4. One short paragraph relating this paper's contribution to what the review found, claiming no more than the paper's own claims.
The review's method, disagreements and open questions above may be stated as facts of the review; every other factual sentence states one of the findings. Name no model or tool that did the work: that belongs to the statement on the use of AI.`

const thousands = (n: number) => n.toLocaleString('en-US')
const cell = (text: string) => text.replace(/\|/g, '/').replace(/\s+/g, ' ').trim()

/** Text as Typst prints it, its markup characters taken literally. */
const typ = (text: string) => text.replace(/[\\*_`#$@<>[\]~/]/g, '\\$&')

/**
 * The record flow as Canary rebuilt it, stage by stage in the order of its table: each stage's counts in its box and
 * its side boxes beside it, every value exactly as the row gives it. A flow whose stages disagree is marked as a draft.
 */
function recordFlowTypst(flow: RecordFlow): string {
  const box = (rows: RecordFlow['table']) => rows.map((r) => `${typ(r.label)}: *${typ(r.value)}*`).join(' \\ ')
  const cells = [...new Set(flow.table.map((r) => r.stage))].flatMap((stage, i) => {
    const rows = flow.table.filter((r) => r.stage === stage)
    const main = rows.filter((r) => !r.side)
    const side = rows.filter((r) => r.side)
    return [
      ...(i ? ['[]', 'down', '[]', '[]'] : []),
      `[*${typ(stage)}*]`, main.length ? `stage[${box(main)}]` : '[]', side.length ? 'align(center)[→]' : '[]', side.length ? `out[${box(side)}]` : '[]',
    ]
  })
  return `#set page(width: 16cm, height: auto, margin: 6pt)
#set text(font: "New Computer Modern", size: 8.5pt)
#let stage(body) = rect(width: 100%, inset: 6pt, stroke: 0.7pt + rgb("#2b5797"), radius: 2pt, body)
#let out(body) = rect(width: 100%, inset: 6pt, stroke: 0.6pt + luma(140), fill: luma(246), radius: 2pt, body)
#let down = align(center, text(size: 11pt)[↓])
${flow.final ? '' : '#align(center, text(weight: "bold", fill: rgb("#a3171e"))[Draft: the stages of this record flow disagree, so it is not final.])\n#v(4pt)\n'}#grid(columns: (2.3cm, 6.6cm, 0.7cm, 1fr), row-gutter: 4pt, align: horizon,
  ${cells.join(', ')},
)
`
}

/** The figure of how the review narrowed its records, drawn by the system from Canary's counts, never by a model. */
export function reviewFlowTypst(lit: LiteratureReview): string | null {
  if (lit.flow) return recordFlowTypst(lit.flow)
  // A Canary without the record flow: the figure is drawn from its totals, as before.
  const c = lit.counts
  if (!c) return null
  const notScreened = Math.max(0, Number(c.discovered) - Number(c.screened))
  return `#set page(width: 14cm, height: auto, margin: 6pt)
#set text(font: "New Computer Modern", size: 9pt)
#let stage(body) = rect(width: 100%, inset: 7pt, stroke: 0.7pt + rgb("#2b5797"), radius: 2pt)[#align(center, body)]
#let out(body) = rect(width: 100%, inset: 7pt, stroke: 0.6pt + luma(140), fill: luma(246), radius: 2pt)[#align(center, body)]
#let down = align(center, text(size: 11pt)[↓])
#grid(columns: (8cm, 0.8cm, 1fr), row-gutter: 4pt, align: horizon,
  stage[Records found by ${c.queries} queries in OpenAlex \\ *n = ${shown(c.discovered)}*], align(center)[→], out[Not chosen for screening \\ *n = ${shown(notScreened)}*],
  down, [], [],
  stage[Chosen and screened by title and abstract \\ *n = ${shown(c.screened)}*], align(center)[→], out[Excluded on title and abstract \\ *n = ${shown(excludedOnScreening(c))}*],
  down, [], [],
  stage[Open-access full texts retrieved and read \\ *n = ${shown(c.retrieved)}*], align(center)[→], out[Excluded after reading \\ *n = ${shown(excludedOnReading(c))}*],
  down, [], [],
  stage[Included \\ *n = ${shown(c.reviewed)}* (${c.core} core, ${c.supporting} supporting)], [], [],
)
`
}

type Counts = NonNullable<LiteratureReview['counts']>
/** The exclusions of a review read without the record flow: what Canary's totals leave, as before (#104). */
const excludedOnScreening = (c: Counts) => c.excludedScreening ?? Math.max(0, Number(c.screened) - Number(c.retrieved))
const excludedOnReading = (c: Counts) => c.excludedFullText ?? Math.max(0, Number(c.retrieved) - Number(c.reviewed))

/** Canary's words as Markdown prints them: its markup characters taken literally, and each web address a link. */
const md = (text: string) => text.split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:)\]])/).map((part, i) => i % 2 ? `<${part}>` : part.replace(/[\\`*_[\]<>#$^~@|]/g, '\\$&')).join('')
/** An entry Canary records line by line, as one paragraph with each line a sentence. */
const runOn = (text: string) => text.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => /[.!?:;]$/.test(line) ? line : `${line}.`).join(' ')
/** An entry of Canary's methods appendix as a list item: its label, then each line Canary recorded on a line of its own. */
const entryItem = (e: MethodsSection['entries'][number]) => {
  const lines = [...e.text.split('\n'), e.url ?? ''].map((line) => line.trim()).filter(Boolean)
    // A line that starts as Markdown starts a block (a rule, a heading underline) is printed as it reads, and a long
    // run without spaces (a search as it was submitted, a prompt's hash) starts a line of its own, so the words before
    // it keep their spacing.
    .map((line) => md(line).replace(/^[-+=]/, '\\$&').replace(/ (?=\S{40,})/g, '\\\n  '))
  return `- **${md(e.label.replace(/[.:]$/, ''))}.** ${lines.join('\\\n  ')}`
}
/** A part of Canary's methods appendix as the paper prints it: its title, and each entry with what Canary recorded. */
const methodsPart = (section: MethodsSection) => `**${md(section.title)}.**\n\n${section.entries.map(entryItem).join('\n')}`

/**
 * Canary's searches with each search once and its rounds under it. Canary records an entry for each round, and the
 * rounds of one search are its pages and its retries: each is printed with its date, the matches the source reported,
 * the records fetched and how it ended, in Canary's words, under the query as run. Where the evidence package holds
 * Canary's record whole (kept names that file), the request each round was submitted as stays there, unless Canary
 * recorded no query, when the request stands for it. An entry that is not a round is printed as Canary gives it.
 */
function searchesPart(section: MethodsSection, kept?: string): string {
  const S = CANARY_RECORD.search
  type Round = { round: string; lines: string[] }
  const groups = new Map<string, Round[]>()
  const items: (MethodsSection['entries'][number] | { query: string })[] = []
  for (const e of section.entries) {
    const at = e.label.lastIndexOf(S.round)
    if (at < 0) { items.push(e); continue }
    const query = e.label.slice(0, at)
    if (!groups.has(query)) { groups.set(query, []); items.push({ query }) }
    groups.get(query)!.push({ round: e.label.slice(at).replace(/^ · /, ''), lines: e.text.split('\n').map((line) => line.trim()).filter(Boolean) })
  }
  if (!groups.size) return methodsPart(section)
  const search = (query: string) => {
    const rounds = groups.get(query)!
    const terms = rounds[0].lines[0] ?? S.noTerms
    const asRun = terms !== S.noTerms
    // What every round of the search shares is said once: the query, where it was proposed, its filters, and the
    // request it was submitted as where no query was recorded.
    const shared = (line: string) => rounds.every((r) => r.lines.includes(line))
    const head = [terms, ...rounds[0].lines.slice(1).filter((line) => shared(line) && (line.startsWith(S.proposed) || line.startsWith(S.filters) || (!asRun && line.startsWith(S.submitted))))]
    const own = (r: Round) => {
      let lines = r.lines.filter((line, i) => !(i === 0 && line === terms) && !head.includes(line) && !(kept && asRun && line.startsWith(S.submitted)))
      const first = lines.find((line) => line.startsWith(S.first))
      const last = lines.find((line) => line.startsWith(S.last))
      if (first && last && first.slice(S.first.length) === last.slice(S.last.length)) lines = lines.filter((line) => line !== last).map((line) => line === first ? `First and last search: ${first.slice(S.first.length)}` : line)
      return lines.length ? `  - ${md(r.round)}: ${lines.map((line) => md(line.replace(/\.$/, ''))).join('; ')}.` : `  - ${md(r.round)}.`
    }
    const lines = head.map((line) => md(line).replace(/^[-+=]/, '\\$&').replace(/ (?=\S{40,})/g, '\\\n  '))
    return `- **${md(query)}.** ${lines.join('\\\n  ')}\n${rounds.map(own).join('\n')}`
  }
  return `**${md(section.title)}.** Each search is given once, with each of its rounds.${kept ? ` Canary's whole record of each round, with the request as it was submitted, is in the evidence package as ${md(kept)}.` : ''}\n\n${items.map((item) => 'query' in item ? search(item.query) : entryItem(item)).join('\n')}`
}

/**
 * The parts of the review's appendix written from Canary's records: its question, its eligibility rules and, where
 * Canary rebuilt no record flow to say what ended the work, why its search stopped. Canary writes them for its own
 * agents, so they can read as instructions; a reading that finds one printed so has it written again from the same
 * records (blocks.ts).
 */
export function reviewBlocks(paper: Paper): PrintedBlock[] {
  const lit = paper.state.literature
  if (lit?.status !== 'done' || !lit.protocol) return []
  const e = lit.protocol.eligibility
  return [
    { id: 'review-question', label: 'the question of the literature review, in its appendix', text: `**Question.** ${lit.question}`, source: { question: lit.question } },
    { id: 'review-eligibility', label: 'the eligibility rules of the literature review, in its appendix', text: `**Eligibility.** Core studies: ${e.core || 'as the question defines them'} Supporting studies: ${e.supporting || 'studies that inform the question'} Excluded: ${e.exclusion || 'studies outside the question'}`, source: { question: lit.question, eligibility: e } },
    ...(lit.stopping && !endedBy(lit) ? [{ id: 'review-stopping', label: 'why the search of the literature review stopped, in its appendix', text: `**Why the search stopped.** ${lit.stopping}`, source: { stopping: lit.stopping, counts: lit.counts ?? null } }] : []),
  ]
}

/**
 * The review as a reader can check and repeat it: what kind of review it is, its question and eligibility, Canary's
 * methods appendix for it in Canary's words (its protocol, each search as run, the record flow with its figure and
 * table, who carried out each step and the software of each automated step), what its record lacks, and every
 * publication it included, each one cited so that it appears in the references. A review read from a Canary without a
 * methods appendix is reported from its bundle, as before, and says what that leaves out.
 */
export function reviewAppendix(paper: Paper, cite: (workId: string) => string, flowFigure: string | null, numbers = { figure: 1, table: 1 }): string {
  const lit = paper.state.literature
  if (lit?.status !== 'done' || !lit.protocol || !lit.counts) return ''
  const blocks = reviewBlocks(paper)
  const part = (id: string) => { const block = blocks.find((b) => b.id === id); return block ? blockText(paper, block) : '' }
  const c = lit.counts
  const included = lit.included ?? []
  const order = (role: string) => role === 'core' ? 0 : 1
  // Each publication with its role. The screening's reasons are its working notes, written for the review, and stay out.
  const rows = [...included].sort((a, b) => order(a.role) - order(b.role)).map((i) => `| ${cite(i.workId)} | ${i.role} |`)
  const publications = rows.length ? `**The ${rows.length} included publications.** Table ${numbers.table + 1} lists them. Core studies answer the question directly; supporting studies inform it.\n\n| Publication | Role |\n|:-----------------------|:---------|\n${rows.join('\n')}\n\n: The publications the review included.` : ''
  // What the review is, plainly: a systematic review only as Canary's draft title is one; otherwise not one in the formal
  // sense, however much the paper rests on it, with how it chose its records and what Canary's record shows unfinished.
  const kind = systematicReview(lit)
    ? `It is ${reviewKind(lit)}${lit.title?.text ? `; Canary's draft title of it is "${md(lit.title.text)}"` : ''}.`
    : `It is a targeted review, not a systematic review in the formal sense: it ${howScreened(lit)}${lit.stopping || endedBy(lit) ? ', and stopped by the rule given below' : ''}.`
  const unfinished = !systematicReview(lit) && lit.title?.unfinished.length ? `Canary's record of the review shows this work unfinished:\n\n${lit.title.unfinished.map((line) => `- ${md(line)}`).join('\n')}` : ''
  if (!lit.methods) {
    return [
      prismaPart(paper, ['6:1'], `The literature review reported in this paper searched OpenAlex on ${lit.searchedOn}. ${kind} This appendix gives its protocol, how its records were narrowed, every query it ran and every publication it included, so that it can be checked and repeated.`),
      unfinished,
      prismaPart(paper, ['4:1'], part('review-question')),
      prismaPart(paper, ['6:2', '7:2'], `**Source.** OpenAlex: titles, abstracts and indexed full text, limited to publications with an open-access full text.`),
      prismaPart(paper, ['5:1'], part('review-eligibility')),
      prismaPart(paper, ['8:1', '8:4', '9:1', '9:3'], `**Screening, reading and audit.** Records were chosen for screening by how much of the question each would cover, screened by title and abstract and read in full by one model, which extracted each finding with the verbatim passages it rests on. ${auditor(lit).replace(/^\w/, (c) => c.toUpperCase())} audited every finding against those passages.`),
      part('review-stopping'),
      narrowed(paper, c, flowFigure, numbers),
      prismaPart(paper, ['7:1'], `**The ${lit.protocol.queries.length} queries.**\n\n${lit.protocol.queries.map((q, i) => `${i + 1}. ${q}`).join('\n')}`),
      // A review read without Canary's methods appendix says what that leaves out, rather than leaving it out silently.
      '**Not in the review\'s record.** Canary\'s methods appendix is not part of this review\'s record, so this appendix does not give each search as run, the record flow, who carried out each step of the review, or the software, model and prompt of each automated step and the evaluation that covers it.',
      prismaPart(paper, ['17:1'], publications),
      openQuestions(paper),
    ].filter(Boolean).join('\n\n')
  }
  // Canary's parts in its order, with the record flow after the searches whose records it counts.
  const sections = lit.methods.sections.filter((section) => section.title !== FLOW_PART)
  const searches = sections.findIndex((section) => section.title === CANARY_RECORD.parts.searches)
  const flowPart = lit.methods.sections.find((section) => section.title === FLOW_PART) ?? { title: FLOW_PART, entries: [] }
  const flowAt = searches >= 0 ? searches + 1 : sections.length
  const missing = lit.methods.missing
  // Canary's whole record, each request as submitted included, goes with the paper in its evidence package.
  const kept = lit.methods.file && existsSync(paper.path(lit.methods.file)) ? lit.methods.file : undefined
  // Each part says which PRISMA 2020 entries it states, for the checklist a paper that is the review ships (prisma.ts).
  const printed = (section: MethodsSection) => prismaPart(paper, methodsAnswers(section), section.title === CANARY_RECORD.parts.searches ? searchesPart(section, kept) : methodsPart(section))
  return [
    `The literature review reported in this paper was carried out with Canary${lit.searchedOn ? `, which began its searches on ${lit.searchedOn}` : ''}. ${kind} This appendix gives its question and eligibility, then its methods as Canary recorded them, in Canary's words, and every publication it included, so that it can be checked and repeated.`,
    unfinished,
    prismaPart(paper, ['4:1'], part('review-question')),
    prismaPart(paper, ['5:1'], part('review-eligibility')),
    ...sections.slice(0, flowAt).map(printed),
    // A Canary that rebuilt no record flow: the records are counted from its totals, as before.
    lit.flow ? flowAppendix(paper, lit.flow, flowPart, flowFigure, numbers) : narrowed(paper, c, flowFigure, numbers),
    part('review-stopping'),
    ...sections.slice(flowAt).map(printed),
    // A review saved before Canary recorded a part says so, rather than leaving it out silently.
    missing.length ? `**Not in the review's record.** Canary's record of this review does not include ${missing.length > 1 ? `${missing.slice(0, -1).join('; ')}; or ${missing.at(-1)}` : missing[0]}, so this appendix does not give ${missing.length > 1 ? 'them' : 'it'}.` : '',
    prismaPart(paper, ['17:1'], publications),
    openQuestions(paper),
  ].filter(Boolean).join('\n\n')
}

/** The questions Canary's record of the review leaves open, in its words: the recommendations for future research it makes (23d:2). */
function openQuestions(paper: Paper): string {
  const questions = paper.state.literature?.nextQuestions ?? []
  return questions.length ? prismaPart(paper, ['23d:2'], `**Questions the review leaves open.** Canary's record of the review names ${questions.length === 1 ? 'this question' : `these ${questions.length} questions`} for further research:\n\n${questions.map((q) => `- ${md(q)}`).join('\n')}`) : ''
}

/** How the records were narrowed, from Canary's totals, for a review read without its record flow. */
function narrowed(paper: Paper, c: Counts, flowFigure: string | null, numbers: { figure: number; table: number }): string {
  return [
    // Each figure and table is referred to by the number it prints with.
    `**How the records were narrowed.** ${flowFigure ? `Figure ${numbers.figure} shows the flow of records, and Table ${numbers.table}` : `Table ${numbers.table}`} gives the count at each stage.`,
    flowFigure ? prismaPart(paper, ['16a:1'], `![How the review narrowed its records: ${shown(c.discovered)} found, ${shown(c.screened)} screened, ${shown(c.retrieved)} read in full, ${shown(c.reviewed)} included.](${flowFigure}){#fig-review-flow width=85%}`) : '',
    prismaPart(paper, ['16a:1'], `| Stage | Records |\n|:---|---:|\n| Found by the searches | ${shown(c.discovered)} |\n| Chosen and screened by title and abstract | ${shown(c.screened)} |\n| Excluded on title and abstract | ${shown(excludedOnScreening(c))} |\n| Open-access full texts retrieved and read | ${shown(c.retrieved)} |\n| Excluded after reading the full text | ${shown(excludedOnReading(c))} |\n| Included | ${shown(c.reviewed)} (${c.core} core, ${c.supporting} supporting) |\n\n: Records at each stage of the review.`),
  ].filter(Boolean).join('\n\n')
}

/**
 * The record flow in the appendix: its figure and its count table, every value as Canary's row gives it and no count
 * computed here, then the rest of what Canary records of the flow (its template, what made it a draft, the selection
 * method and what ended the work).
 */
function flowAppendix(paper: Paper, flow: RecordFlow, section: MethodsSection, flowFigure: string | null, numbers: { figure: number; table: number }): string {
  const draft = flow.final ? '' : ' Its stages disagree, so the flow is a draft.'
  const stages = new Set<string>()
  const rows = flow.table.map((r) => {
    const first = !stages.has(r.stage)
    stages.add(r.stage)
    const label = md(cell(r.label))
    return `| ${first ? md(cell(r.stage)) : ''} | ${r.side ? `*${label}*` : label} | ${md(cell(r.value))} |`
  })
  return [
    `**${FLOW_PART}.** ${flowFigure ? `Figure ${numbers.figure} shows the flow of records, and Table ${numbers.table}` : `Table ${numbers.table}`} gives the count at each stage, as Canary rebuilt them from its saved searches and decisions${flow.template ? `, in the form of the ${md(flow.template)}` : ''}.${draft}`,
    flowFigure ? prismaPart(paper, FLOW_ANSWERS, `![The review's record flow, as Canary rebuilt it from its saved searches and decisions${flow.final ? '' : ' (a draft: its stages disagree)'}.](${flowFigure}){#fig-review-flow width=95%}`) : '',
    prismaPart(paper, FLOW_ANSWERS, `| Stage | What is counted | Number |\n|:---|:---|---:|\n${rows.join('\n')}\n\n: Records at each stage of the review, as Canary's record flow gives them; the counts in italics are the side boxes of the figure${flow.final ? '' : ' (a draft: the stages disagree)'}.`),
    // Its entries give the selection method, which with the software that ran it says how automation selected the studies.
    prismaPart(paper, ['8:4'], section.entries.filter((e) => !(flow.template && e.label === CANARY_RECORD.flowEntries.template)).map(entryItem).join('\n')),
  ].filter(Boolean).join('\n\n')
}
