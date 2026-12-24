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
import type { Citation, Claim, LiteratureReview, Section, Work } from './types.js'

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
 * counts are kept for the section.
 */
export function importReview(paper: Paper, data: any, bundlePath: string): void {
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
  lit.counts.excludedScreening = Math.max(0, lit.counts.screened - lit.counts.retrieved)
  lit.counts.excludedFullText = Math.max(0, lit.counts.retrieved - lit.counts.reviewed)
  lit.limits = processLimits(data, lit)
  lit.caveats = (answer.caveats ?? []).map((c: any) => tidy(String(typeof c === 'string' ? c : c?.description ?? c?.text ?? ''))).filter(Boolean).slice(0, 8)
  // The review's limits are the authors' to see beside the text as well. galley wrote them from the record and no
  // seat's call made them, so they are galley's own notes. A paper that is the review has no review section to put
  // them beside: they stand on the paper as a whole, and its Limitations section states them.
  const notes = (s.authorNotes ??= [])
  const beside = paper.config.literatureReview === 'load-bearing' ? null : REVIEW_SECTION
  for (const limit of lit.limits) if (!notes.some((n) => n.text === limit)) notes.push({ id: `N${notes.length + 1}`, sectionId: beside, quote: '', text: limit, kind: 'limitation', seat: 'galley', family: null, behavior: 'literature-review', at: new Date().toISOString() })
  lit.gaps = (answer.gaps ?? []).map((g: any) => tidy(String(g.description ?? ''))).filter(Boolean).slice(0, 8)
  lit.contradictions = (answer.contradictions ?? []).map((k: any) => tidy(String(k.description ?? ''))).filter(Boolean).slice(0, 6)
  lit.claimIds = claimIds
  const section = s.outline?.sections.find((sec) => sec.id === REVIEW_SECTION)
  if (section) section.claimIds = claimIds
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
  const unread = Array.isArray(research.access?.excluded) ? research.access.excluded.length : 0
  // The declared access decides; a run that declared none is read by its access record, which only retrieval of
  // public full texts makes.
  const openOnly = declared.access ? declared.access === 'open_full_text' : !!research.access
  if (openOnly) limits.push(`It read only publications with an open-access full text, so work without an open copy is not included${unread ? `; of the publications it sought in full, ${thousands(unread)} could not be read` : ''}.`)
  else if (unread) limits.push(`Of the publications it sought in full, ${thousands(unread)} could not be read.`)
  if (lit.models?.research) limits.push(`One model screened the records and extracted the findings, rather than people working independently, and ${lit.models.audit === lit.models.research ? 'the same model audited each finding in a separate session' : 'a second model audited each finding'}.`)
  if (selectionOf(data) && !screenedAll(data)) limits.push('It screened the records that covered most of its question rather than every record its searches found, so it does not claim complete recall.')
  // A review set to screen every record still screens only what its searches retrieved (searches cut off before their
  // last page are said below), and says how many of those it left unscreened when it ended.
  const unscreened = Number(run.screen_all_incomplete?.unscreened) || 0
  if (screenedAll(data) && unscreened) limits.push(`It was set to screen every record its searches retrieved, but ${thousands(unscreened)} of them were left unscreened when it ended, so it does not claim complete recall of what its searches found.`)
  if (lit.stopping) limits.push(`It stopped screening by the rule it recorded: ${sentence(lit.stopping)}`)
  const target = Number(coverage.target_papers ?? run.minimum_papers ?? run.target_papers ?? declared.target_papers)
  const scarcity = tidy(String(coverage.scarcity_statement ?? ''))
  if (lit.counts && lit.counts.reviewed < target) limits.push(`It included ${thousands(lit.counts.reviewed)} papers read in full, fewer than its target of ${thousands(target)}${scarcity ? `: ${sentence(scarcity)}` : '.'}`)
  const searches = Object.values(coverage.search_progress?.queries ?? {}) as any[]
  const cut = searches.filter((q) => q?.truncated === true).length
  if (cut) limits.push(`${cut} of its ${searches.length} searches stopped before their last page of results, so the records they matched beyond the pages it retrieved were not considered.`)
  return limits
}

/** The review's placeholders, for the one section that reports it. */
export const LIT_PLACEHOLDERS: Record<string, string> = {
  'lit.discovered': 'records the searches identified',
  'lit.screened': 'candidates screened by title and abstract',
  'lit.retrieved': 'full texts retrieved',
  'lit.reviewed': 'publications read in full and included',
  'lit.core': 'included studies that answer the question directly (core)',
  'lit.supporting': 'included studies that inform it (supporting)',
  'lit.queries': 'search queries run',
  'lit.findings': 'findings reported',
  'lit.audited': 'findings the audit checked',
  'lit.cited': 'included publications cited',
  'lit.excludedScreening': 'candidates excluded on title and abstract',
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
  return `THE LITERATURE REVIEW, a targeted review and not a systematic review in the formal sense, carried out for this paper with Canary (searched ${lit.searchedOn}). Its method, ${stated ? 'limits, ' : ''}disagreements and open questions below may be stated as facts of the review:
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
Why the search stopped: ${lit.stopping || (lit.selection === 'screen_all' ? 'no reason recorded; it was set to screen every record its searches retrieved' : 'a coverage rule, not exhaustion')}
${limits}
Appendix: the paper's appendix gives the full protocol, how the records were narrowed (with a figure), every query and every included publication, each in the references.
Where the studies disagree: ${lit.contradictions?.join(' | ') || 'none recorded'}
What they leave open: ${lit.gaps?.join(' | ') || 'none recorded'}
The review's numbers, written only as these placeholders:
${Object.entries(LIT_PLACEHOLDERS).map(([key, meaning]) => `{{${key}}}: ${meaning}`).join('\n')}`
}

/** How the review section is written, on top of the rules every section follows. */
export const REVIEW_SECTION_RULES = `This section reports the literature review above. Write it in this order:
1. How the review was done, in one paragraph: the question, the source and the queries, how records were chosen for screening, the eligibility criteria, the screening and full-text reading, the audit as the review above describes it and why the search stopped, with every count as its placeholder; then that the appendix gives the full protocol, every query and every included publication. Call it a literature review throughout, and never a systematic review: it is a targeted review, not a systematic review in the formal sense.
2. What the reviewed studies establish, organised by theme rather than study by study: each finding above with its citations, stated plainly with its citations; where a finding's evidence is thin, say so in a note for the authors, not in the text.
3. Where the studies disagree and what they leave open, from the review above.
4. One short paragraph relating this paper's contribution to what the review found, claiming no more than the paper's own claims.
The review's method, disagreements and open questions above may be stated as facts of the review; every other factual sentence states one of the findings. Name no model or tool that did the work: that belongs to the statement on the use of AI.`

const thousands = (n: number) => n.toLocaleString('en-US')
const cell = (text: string) => text.replace(/\|/g, '/').replace(/\s+/g, ' ').trim()

/** The figure of how the review narrowed its records, drawn by the system from Canary's counts, never by a model. */
export function reviewFlowTypst(lit: LiteratureReview): string | null {
  const c = lit.counts
  if (!c) return null
  const notScreened = Math.max(0, c.discovered - c.screened)
  return `#set page(width: 14cm, height: auto, margin: 6pt)
#set text(font: "New Computer Modern", size: 9pt)
#let stage(body) = rect(width: 100%, inset: 7pt, stroke: 0.7pt + rgb("#2b5797"), radius: 2pt)[#align(center, body)]
#let out(body) = rect(width: 100%, inset: 7pt, stroke: 0.6pt + luma(140), fill: luma(246), radius: 2pt)[#align(center, body)]
#let down = align(center, text(size: 11pt)[↓])
#grid(columns: (8cm, 0.8cm, 1fr), row-gutter: 4pt, align: horizon,
  stage[Records found by ${c.queries} queries in OpenAlex \\ *n = ${thousands(c.discovered)}*], align(center)[→], out[Not chosen for screening \\ *n = ${thousands(notScreened)}*],
  down, [], [],
  stage[Chosen and screened by title and abstract \\ *n = ${thousands(c.screened)}*], align(center)[→], out[Excluded on title and abstract \\ *n = ${thousands(c.excludedScreening ?? Math.max(0, c.screened - c.retrieved))}*],
  down, [], [],
  stage[Open-access full texts retrieved and read \\ *n = ${thousands(c.retrieved)}*], align(center)[→], out[Excluded after reading \\ *n = ${thousands(c.excludedFullText ?? Math.max(0, c.retrieved - c.reviewed))}*],
  down, [], [],
  stage[Included \\ *n = ${thousands(c.reviewed)}* (${c.core} core, ${c.supporting} supporting)], [], [],
)
`
}

/**
 * The review as a reader can check and repeat it: its protocol, how its records
 * were narrowed, every query it ran and every publication it included, each one
 * cited so that it appears in the references.
 */
/** Words run together with their spaces lost ("FCRICTarchitectureanddelayinjections"), links aside. */
/**
 * The parts of the review's appendix written from Canary's records: its question, its eligibility rules and why its
 * search stopped. Canary writes them for its own agents, so they can read as instructions; a reading that finds one
 * printed so has it written again from the same records (blocks.ts).
 */
export function reviewBlocks(paper: Paper): PrintedBlock[] {
  const lit = paper.state.literature
  if (lit?.status !== 'done' || !lit.protocol) return []
  const e = lit.protocol.eligibility
  return [
    { id: 'review-question', label: 'the question of the literature review, in its appendix', text: `**Question.** ${lit.question}`, source: { question: lit.question } },
    { id: 'review-eligibility', label: 'the eligibility rules of the literature review, in its appendix', text: `**Eligibility.** Core studies: ${e.core || 'as the question defines them'} Supporting studies: ${e.supporting || 'studies that inform the question'} Excluded: ${e.exclusion || 'studies outside the question'}`, source: { question: lit.question, eligibility: e } },
    ...(lit.stopping ? [{ id: 'review-stopping', label: 'why the search of the literature review stopped, in its appendix', text: `**Why the search stopped.** ${lit.stopping}`, source: { stopping: lit.stopping, counts: lit.counts ?? null } }] : []),
  ]
}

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
  return [
    // What the review is, plainly: it screens the records that cover most of its question, so it is not a systematic
    // review in the formal sense, however much the paper rests on it.
    `The literature review reported in this paper searched OpenAlex on ${lit.searchedOn}. It is a targeted review, not a systematic review in the formal sense: it screened the records that covered most of its question rather than every record its searches found${lit.stopping ? ', and stopped by the rule given below' : ''}. This appendix gives its protocol, how its records were narrowed, every query it ran and every publication it included, so that it can be checked and repeated.`,
    part('review-question'),
    `**Source.** OpenAlex: titles, abstracts and indexed full text, limited to publications with an open-access full text.`,
    part('review-eligibility'),
    `**Screening, reading and audit.** Records were chosen for screening by how much of the question each would cover, screened by title and abstract and read in full by one model, which extracted each finding with the verbatim passages it rests on. ${auditor(lit).replace(/^\w/, (c) => c.toUpperCase())} audited every finding against those passages.`,
    part('review-stopping'),
    // Each figure and table is referred to by the number it prints with.
    `**How the records were narrowed.** ${flowFigure ? `Figure ${numbers.figure} shows the flow of records, and Table ${numbers.table}` : `Table ${numbers.table}`} gives the count at each stage.`,
    flowFigure ? `![How the review narrowed its records: ${thousands(c.discovered)} found, ${thousands(c.screened)} screened, ${thousands(c.retrieved)} read in full, ${thousands(c.reviewed)} included.](${flowFigure}){#fig-review-flow width=85%}` : '',
    `| Stage | Records |\n|:---|---:|\n| Found by the searches | ${thousands(c.discovered)} |\n| Chosen and screened by title and abstract | ${thousands(c.screened)} |\n| Excluded on title and abstract | ${thousands(c.excludedScreening ?? Math.max(0, c.screened - c.retrieved))} |\n| Open-access full texts retrieved and read | ${thousands(c.retrieved)} |\n| Excluded after reading the full text | ${thousands(c.excludedFullText ?? Math.max(0, c.retrieved - c.reviewed))} |\n| Included | ${thousands(c.reviewed)} (${c.core} core, ${c.supporting} supporting) |\n\n: Records at each stage of the review.`,
    `**The ${lit.protocol.queries.length} queries.**\n\n${lit.protocol.queries.map((q, i) => `${i + 1}. ${q}`).join('\n')}`,
    rows.length ? `**The ${rows.length} included publications.** Table ${numbers.table + 1} lists them. Core studies answer the question directly; supporting studies inform it.\n\n| Publication | Role |\n|:-----------------------|:---------|\n${rows.join('\n')}\n\n: The publications the review included.` : '',
  ].filter(Boolean).join('\n\n')
}
