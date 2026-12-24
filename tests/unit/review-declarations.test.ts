// A paper that is the review records its declarations in Canary as review decisions, in
// the first author's name, and the description galley drafted only as galley's proposal;
// it prints them where it prints its declarations, and keeps on its sign-off sheet what
// Canary flags or refuses and what is still to declare. Canary is a stub of its
// review-decisions route and its methods appendix; nothing reaches a running service.
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reviewDeclarations as recording } from '../../src/engine/behaviors/literature.js'
import { Paper } from '../../src/engine/paper.js'
import { buildManuscript, writeSignoff } from '../../src/engine/render.js'
import { declarationsFingerprint, declarationsMade, recordDeclarations, reviewDeclarations } from '../../src/engine/review-declarations.js'

let dir = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
  vi.stubEnv('CANARY_RUNS_PORT', '18789')
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

/**
 * Canary's review-decisions route as dashboard.py answers it: the edition to read, and each decision recorded, or
 * refused with a 400. Its methods appendix gives the disclosures as disclosures.collect does, each standing decision
 * a person made with the warning `warn` gives it, once the review has finished. Any other route it does not know;
 * `asked` keeps every path read.
 */
function canary(refuse: (decision: any) => string | null = () => null, warn: (decision: any) => string | null = () => null) {
  const posted: any[] = []
  const entries: any[] = []
  const asked: string[] = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const reply = (status: number, body: unknown) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) })
    const path = new URL(url).pathname
    asked.push(path)
    if (path === '/api/runs/k/prisma/methods') {
      const replaced = new Set(entries.map((e) => e.replaces))
      const standing = entries.filter((e) => !replaced.has(e.id) && e.decision.decided_by?.kind === 'person')
      return reply(200, { disclosures: [...new Set(standing.map((e) => e.subject_id))].map((subject) => ({
        field: subject.slice('disclosure:'.length), status: 'answered',
        statements: standing.filter((e) => e.subject_id === subject).map((e) => ({ judgement: e.decision.judgement, text: e.decision.reason, source: 'decision', entry: e.id, warning: warn(e.decision) })),
      })) })
    }
    if (path !== '/api/runs/k/review-decisions') return reply(404, { error: 'unknown run' })
    if (init?.method !== 'POST') return reply(200, { version: 1, bundle_id: 'RB-1', base_sha256: null, last_entry: entries.at(-1)?.id ?? 'initial', entries })
    const body = JSON.parse(String(init.body))
    posted.push(body)
    const error = refuse(body.decision)
    if (error) return reply(400, { error })
    const id = `E${entries.length + 1}`
    entries.push({ id, previous: body.expected_last_entry, request_id: body.request_id, replaces: body.replaces ?? null, recorded_at: '2026-12-24T10:00:00Z', subject_id: body.decision.subject_id, decision: body.decision })
    return reply(200, { last_entry: id })
  })
  return Object.assign(posted, { asked })
}

const review = (declarations: NonNullable<Paper['config']['declarations']>) => {
  const paper = Paper.create(join(dir, 'p'), 'seed', { literatureReview: 'load-bearing', authors: [{ name: 'Ada Lovelace' }], declarations })
  paper.state.literature = { question: 'Does tranexamic acid reduce blood loss in knee arthroplasty?', status: 'running', key: 'k' }
  return paper
}
const sheet = (paper: Paper) => {
  mkdirSync(paper.path('out'), { recursive: true })
  writeSignoff(paper)
  return readFileSync(paper.path('out', 'signoff.md'), 'utf8')
}

describe('the declarations of a paper that is the review', () => {
  it('records each in Canary with its subject id and judgement, as the first author\'s statement, and prints it', async () => {
    const paper = review({
      registration: 'PROSPERO CRD42024512345, https://www.crd.york.ac.uk/prospero/display_record.php?RecordID=512345',
      protocol: 'not prepared', amendments: 'None', sponsor_roles: 'The funder had no role in the review.', interest_management: 'Not applicable.',
      materials: { forms: 'https://osf.io/abcde', extracted_data: 'On request from ada@example.org', analysis_data: 'not available', code: 'https://github.com/example/review', other: 'none' },
    })
    Object.assign(paper.state.literature!, { description: 'Tranexamic acid and blood loss in knee arthroplasty', descriptionBy: 'claude-opus-5-5' })
    const posted = canary()
    // Ready once the review is submitted, in the background.
    const first = declarationsFingerprint(paper)
    expect(recording.ready(paper).map((t) => [t.key, t.background])).toEqual([[`review-declarations:${first}:first`, true]])
    await recordDeclarations(paper, 'k', declarationsFingerprint(paper))
    expect(recording.ready(paper)).toEqual([])
    expect(posted.map((b) => [b.decision.subject_id, b.decision.judgement])).toEqual([
      ['disclosure:description', 'stated'], ['disclosure:registration', 'registered'], ['disclosure:protocol', 'not_prepared'],
      ['disclosure:amendments', 'none'], ['disclosure:sponsor_roles', 'stated'], ['disclosure:interest_management', 'none'],
      ['disclosure:materials:forms', 'public'], ['disclosure:materials:extracted_data', 'on_request'], ['disclosure:materials:analysis_data', 'not_available'],
      ['disclosure:materials:code', 'public'], ['disclosure:materials:other', 'not_available'],
    ])
    // Exactly the body Canary takes: a request id, the edition it amends and the decision, with a person deciding.
    expect(Object.keys(posted[1]).sort()).toEqual(['decision', 'expected_last_entry', 'request_id'])
    expect(posted[1].request_id).toMatch(/^galley-[0-9a-f]{40}$/)
    expect(posted[1]).toMatchObject({ expected_last_entry: 'E1', decision: {
      subject: 'Registration', status: 'accepted', reason: 'PROSPERO CRD42024512345, https://www.crd.york.ac.uk/prospero/display_record.php?RecordID=512345',
      evidence: ['https://www.crd.york.ac.uk/prospero/display_record.php?RecordID=512345'], proposed_by: null, checked_by: null,
      decided_by: { kind: 'person', name: 'Ada Lovelace', role: 'author', identity: 'self_declared' },
    } })
    expect(posted[2].decision.evidence).toEqual(['Author statement'])
    // The description galley drafted is software's proposal, which no person has decided.
    expect(posted[0]).not.toHaveProperty('replaces')
    expect(posted[0].decision).toMatchObject({ status: 'proposed', reason: 'Tranexamic acid and blood loss in knee arthroplasty', decided_by: null, checked_by: null,
      evidence: ['The review question: Does tranexamic acid reduce blood loss in knee arthroplasty?'],
      proposed_by: { kind: 'software', name: 'galley', model_version: 'claude-opus-5-5', prompt_reference: 'galley literature-review: the review question and its description' } })
    expect(paper.state.literature!.declared).toMatchObject({ key: 'k', recorded: expect.arrayContaining(['description', 'registration', 'materials:other']), refused: [] })

    // A changed declaration corrects the one recorded; the unchanged ones are not sent again.
    paper.config.declarations!.protocol = 'https://osf.io/fghij'
    expect(recording.ready(paper)).toHaveLength(1)
    await recordDeclarations(paper, 'k', declarationsFingerprint(paper))
    expect(posted.slice(11).map((b) => [b.decision.subject_id, b.decision.judgement, b.decision.status, b.replaces])).toEqual([['disclosure:protocol', 'available', 'modified', 'E3']])
    // Changed back, it is recorded again: a new recording, not the first one settled.
    paper.config.declarations!.protocol = 'not prepared'
    expect(declarationsFingerprint(paper)).toBe(first)
    expect(recording.ready(paper).map((t) => t.key)).toEqual([`review-declarations:${first}:${paper.state.literature!.declared!.at}`])
    paper.config.declarations!.protocol = 'https://osf.io/fghij'

    const { markdown } = await buildManuscript(paper)
    expect(markdown).toContain('# Registration and protocol {.unnumbered}\n\n**Registration.** PROSPERO CRD42024512345')
    expect(markdown).toContain('**Amendments and their reasons.** None declared.')
    expect(markdown).toContain('**Role of funders and sponsors.** The funder had no role in the review.')
    expect(markdown).toContain('**Data used for the analyses.** Not available.')
  })

  it('keeps the description galley drafted its proposal, and on the sheet to declare, until the authors give theirs', async () => {
    const paper = review({ funding: 'None.' })
    const draft = 'Tranexamic acid and blood loss in knee arthroplasty'
    Object.assign(paper.state.literature!, { description: draft, descriptionBy: 'claude-opus-5-5' })
    const posted = canary()
    await recordDeclarations(paper, 'k', declarationsFingerprint(paper))
    expect(posted.map((b) => [b.decision.subject_id, b.decision.status, b.decision.decided_by?.name ?? null])).toEqual([['disclosure:description', 'proposed', null], ['disclosure:support', 'accepted', 'Ada Lovelace']])
    const text = sheet(paper)
    expect(text).toContain('PRISMA checklist (1 of 13 made)')
    expect(text).toContain(`- Review description: to declare, in paper.json "declarations.description" or --review-description: the review's subject in one line, as a title names it; Canary drafts the review's title from it. galley drafted "${draft}" from the review question (Claude Opus 5.5); Canary holds it as galley's proposal, which counts once you declare a description, this one or your own.`)
    expect(declarationsMade(paper).missing).toContain('Review description')
    // Proposed once: recorded again, it is not proposed a second time.
    await recordDeclarations(paper, 'k', declarationsFingerprint(paper))
    expect(posted).toHaveLength(2)
    // The authors' own description decides galley's proposal, as theirs.
    paper.config.declarations!.description = 'Tranexamic acid in total knee arthroplasty'
    await recordDeclarations(paper, 'k', declarationsFingerprint(paper))
    expect(posted.slice(2).map((b) => [b.decision.status, b.replaces, b.decision.proposed_by, b.decision.decided_by.name])).toEqual([['modified', 'E1', null, 'Ada Lovelace']])
    // Given as galley drafted it, it accepts the proposal: still galley's proposal, decided by the author.
    const other = Paper.create(join(dir, 'q'), 'seed', { literatureReview: 'load-bearing', authors: [{ name: 'Ada Lovelace' }] })
    other.state.literature = { question: 'q', status: 'running', key: 'k', description: draft, descriptionBy: 'claude-opus-5-5' }
    const again = canary()
    await recordDeclarations(other, 'k', declarationsFingerprint(other))
    other.config.declarations = { description: draft }
    await recordDeclarations(other, 'k', declarationsFingerprint(other))
    expect(again.map((b) => [b.decision.status, b.replaces ?? null, b.decision.proposed_by?.name ?? null, b.decision.decided_by?.name ?? null])).toEqual([['proposed', null, 'galley', null], ['accepted', 'E1', 'galley', 'Ada Lovelace']])
  })

  it('maps today\'s declarations onto Canary\'s, funding to support, competing interests, and availability to each material, as the authors\' own', async () => {
    const paper = review({
      funding: 'This research received no specific grant from any funding agency.',
      competing_interests: 'A.B. received consulting fees from Pharma Co; the other authors declare no competing interests.',
      availability: 'All data and code are at https://github.com/example/review.',
      materials: { code: 'On request from ada@example.org' }, registration: 'not registered',
    })
    expect(reviewDeclarations(paper).map((d) => [d.field, d.judgement, d.links])).toEqual([
      ['registration', 'unregistered', []], ['support', 'none', []], ['competing_interests', 'stated', []],
      ['materials:forms', 'public', ['https://github.com/example/review']], ['materials:extracted_data', 'public', ['https://github.com/example/review']],
      ['materials:analysis_data', 'public', ['https://github.com/example/review']], ['materials:code', 'on_request', []], ['materials:other', 'public', ['https://github.com/example/review']],
    ])
    // A paper with a review in its support declares nothing to Canary.
    expect(reviewDeclarations(Paper.create(join(dir, 'supporting'), 'seed', { literatureReview: true, declarations: { funding: 'None.' } }))).toEqual([])
    // Each goes to Canary as the authors' decision, so the checklist's items 24a, 25 and 26 read them.
    const posted = canary()
    await recordDeclarations(paper, 'k', declarationsFingerprint(paper))
    expect(posted.slice(0, 3).map((b) => [b.decision.subject_id, b.decision.status, b.decision.proposed_by, b.decision.decided_by])).toEqual(['registration', 'support', 'competing_interests'].map((field) =>
      [`disclosure:${field}`, 'accepted', null, { kind: 'person', name: 'Ada Lovelace', role: 'author', identity: 'self_declared' }]))
  })

  it('reads the review\'s records from Canary again once it records a declaration in a finished review', async () => {
    const paper = review({ funding: 'None.' })
    paper.state.literature!.status = 'done'
    mkdirSync(paper.path('out'), { recursive: true })
    const posted = canary()
    await recording.ready(paper)[0].run()
    expect(posted).toHaveLength(1)
    const after = posted.asked.slice(posted.asked.lastIndexOf('/api/runs/k/review-decisions') + 1)
    expect(after).toEqual(expect.arrayContaining(['studies', 'syntheses', 'analyses', 'assessments', 'missing-results', 'certainty'].map((route) => `/api/runs/k/${route}`)))
  })

  it('puts a refusal on the sign-off sheet and in the notes, and still records the rest', async () => {
    const paper = review({ registration: 'not registered', competing_interests: 'None.' })
    const posted = canary((decision) => decision.subject_id === 'disclosure:registration' ? 'A registration disclosure takes the judgement registered or unregistered.' : null)
    await recordDeclarations(paper, 'k', declarationsFingerprint(paper))
    expect(posted.map((b) => b.decision.subject_id)).toEqual(['disclosure:registration', 'disclosure:competing_interests'])
    const refusal = 'Canary refused the review\'s declaration "Registration" (HTTP 400): A registration disclosure takes the judgement registered or unregistered.'
    expect(paper.state.notes.filter((n) => n.forHuman).map((n) => n.text)).toEqual([refusal])
    const text = sheet(paper)
    expect(text).toContain('- Registration: Not registered: "not registered". Canary refused it (HTTP 400): A registration disclosure takes the judgement registered or unregistered.')
    expect(text).toContain('- Competing interests: None declared: "None."\n')
    expect(text).toContain(`- ${refusal}`)
    // One left unanswered stays on the sheet.
    expect(text).toContain('- Protocol location: to declare, in paper.json "declarations.protocol" or --protocol: where the protocol can be read, or "not prepared".')
  })

  it('shows Canary\'s own flags on what it holds once its review has finished, and its rule on what it does not hold yet', async () => {
    const paper = review({ registration: 'PROSPERO CRD42024512345', materials: { forms: 'https://osf.io/abcde', code: 'Available on reasonable request.', extracted_data: 'https://localhost:8080/data.csv' } })
    const noLink = 'No public link was supplied. A local path or description does not show that readers can open it.'
    let text = sheet(paper)
    expect(text).toContain(`- Registration: Registered: "PROSPERO CRD42024512345". Not recorded in Canary yet. Canary will flag it once it holds it: ${noLink}`)
    expect(text).toContain(`- Data extracted from included studies: Publicly available: "https://localhost:8080/data.csv". Not recorded in Canary yet. Canary will flag it once it holds it: ${noLink}`)
    expect(text).toContain('- Analytic code: Available on request: "Available on reasonable request." Not recorded in Canary yet. Canary will flag it once it holds it: No contact was given. Name who handles requests and how to reach them.')
    expect(text).toContain('- Data collection forms: Publicly available: "https://osf.io/abcde". Not recorded in Canary yet.\n')
    // Recorded while the review runs, they wait for Canary's own flags, which come with its methods appendix.
    const canarySays = (d: any) => d.subject_id === 'disclosure:registration' ? 'Canary\'s own words on the registration.' : d.subject_id === 'disclosure:materials:code' ? 'Canary\'s own words on the code.' : null
    canary(undefined, canarySays)
    await recordDeclarations(paper, 'k', declarationsFingerprint(paper))
    text = sheet(paper)
    expect(text).toContain('Canary flags what it holds once its review has finished.')
    expect(text).toContain('- Registration: Registered: "PROSPERO CRD42024512345".\n')
    // Once the review has finished, they are read again, and the sheet gives Canary's flags in its words.
    paper.state.literature!.status = 'done'
    expect(recording.ready(paper)).toHaveLength(1)
    await recordDeclarations(paper, 'k', declarationsFingerprint(paper))
    expect(recording.ready(paper)).toEqual([])
    text = sheet(paper)
    expect(text).not.toContain('once its review has finished')
    expect(text).toContain('- Registration: Registered: "PROSPERO CRD42024512345". Canary flags it: Canary\'s own words on the registration.')
    expect(text).toContain('- Analytic code: Available on request: "Available on reasonable request." Canary flags it: Canary\'s own words on the code.')
    expect(text).toContain('- Data extracted from included studies: Publicly available: "https://localhost:8080/data.csv".\n')
  })
})
