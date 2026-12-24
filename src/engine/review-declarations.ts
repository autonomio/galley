// The declarations of a paper that is the review (#102): what only its authors can state about the review's
// registration, protocol, amendments, support, competing interests and materials. Each one is recorded in Canary as a
// review decision, as the first author's own statement, so that Canary's PRISMA checklist answers items 24 to 27 (and
// abstract items 11 and 12) from the statements the paper prints, and drafts the review's title from its description.
// The description galley drafts with the review question is not the authors' statement: Canary holds it as galley's
// proposal, which no person has decided, until the authors give one.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { ReviewMaterial } from './config.js'
import { canaryPort } from './evidence.js'
import { modelName, reviewRun } from './literature.js'
import type { Paper } from './paper.js'
import { prismaPart } from './prisma.js'
import type { LiteratureReview } from './types.js'

const MATERIALS: ReviewMaterial[] = ['forms', 'extracted_data', 'analysis_data', 'code', 'other']
export type DeclarationField = 'description' | 'registration' | 'protocol' | 'amendments' | 'support' | 'sponsor_roles' | 'competing_interests' | 'interest_management' | `materials:${ReviewMaterial}`

/** Each declaration by Canary's subject for it (disclosures.py), where the authors give it, and what it asks of them. */
const FIELDS: Record<DeclarationField, { subject: string; key: string; flag?: string; asks: string }> = {
  description: { subject: 'Review description', key: 'description', flag: 'review-description', asks: 'the review\'s subject in one line, as a title names it; Canary drafts the review\'s title from it' },
  registration: { subject: 'Registration', key: 'registration', flag: 'registration', asks: 'the registry and the registration number, or "not registered"' },
  protocol: { subject: 'Protocol location', key: 'protocol', flag: 'protocol', asks: 'where the protocol can be read, or "not prepared"' },
  amendments: { subject: 'Amendments and their reasons', key: 'amendments', flag: 'amendments', asks: 'each amendment to the registration or protocol and why it was made, or "none"' },
  support: { subject: 'Financial and other support', key: 'funding', flag: 'funding', asks: 'the funding and other support, or "none"' },
  sponsor_roles: { subject: 'Role of funders and sponsors', key: 'sponsor_roles', flag: 'funder-role', asks: 'their role in the review, or "none"' },
  competing_interests: { subject: 'Competing interests', key: 'competing_interests', flag: 'competing-interests', asks: 'the authors\' competing interests, or "none"' },
  interest_management: { subject: 'How competing interests were managed', key: 'interest_management', flag: 'interest-management', asks: 'how they were managed, or "none"' },
  'materials:forms': { subject: 'Data collection forms', key: 'materials.forms', flag: 'data-collection-forms', asks: '' },
  'materials:extracted_data': { subject: 'Data extracted from included studies', key: 'materials.extracted_data', flag: 'extracted-data', asks: '' },
  'materials:analysis_data': { subject: 'Data used for the analyses', key: 'materials.analysis_data', flag: 'analysis-data', asks: '' },
  'materials:code': { subject: 'Analytic code', key: 'materials.code', flag: 'analytic-code', asks: '' },
  'materials:other': { subject: 'Other materials', key: 'materials.other', flag: 'other-materials', asks: '' },
}
const MATERIAL_ASKS = 'an HTTPS link where it is public, a contact email or request form where it is available on request, or "not available"'

/** Canary's words for each judgement. */
const WORDS: Record<string, string> = {
  stated: 'Stated', none: 'None declared', registered: 'Registered', unregistered: 'Not registered', available: 'Available',
  not_prepared: 'No protocol was prepared', public: 'Publicly available', on_request: 'Available on request', not_available: 'Not available',
}

// Canary's own test of a contact; and of a link a reader can open, an HTTPS address on a public host.
const EMAIL = /[^@\s]+@[^@\s]+\.[^@\s]+/
const LINK = /https?:\/\/[^\s<>"'()]*[^\s<>"'().,;:!?]/g
const linksIn = (text: string) => [...new Set(text.match(LINK) ?? [])]
function publicLink(link: string): boolean {
  let url: URL
  try { url = new URL(link) } catch { return false }
  const host = url.hostname.toLowerCase()
  // A host given by its address is not taken for a public one: Canary takes a global address, which a record rarely has.
  return url.protocol === 'https:' && host.includes('.') && !/^[\d.]+$|^\[/.test(host) && !/\.(localhost|local|internal|lan|home|test)$/.test(host)
}

/** A statement without its closing stop. */
const plain = (text: string) => text.trim().replace(/[.!\s]+$/, '')
/** Nothing to declare, in so many words. */
const BARE = /^(none|none declared|nothing to declare|no|nil|n\/?a|not applicable)$/i
/** A statement that there is none of what the field asks about. */
const NONE: Partial<Record<DeclarationField, RegExp>> = {
  amendments: /\bno (amendments?|changes|deviations)\b|\bnot (been )?amended\b|\bwithout (any )?amendments?\b/i,
  support: /\bno (specific |external |financial |dedicated )*(funding|grants?|support)\b|\b(not|un)funded\b|\bdid not receive (any )?(specific )?(funding|support|grants?)\b/i,
  sponsor_roles: /\bno (funders?|sponsors?|funding)\b/i,
  competing_interests: /\bno (known |relevant |potential )?(competing|conflicts?|conflicting|financial)\b|\bnothing to declare\b/i,
  interest_management: /\bno (known |relevant |potential )?(competing|conflicts?|conflicting)\b/i,
}

/**
 * The judgement Canary records for a statement, in the words the field takes. A "none" is a single sentence saying there
 * is none, naming no one who has any; anything else said is "stated". A material with a link is public, one with a
 * request or a contact is available on request.
 */
export function judgementOf(field: DeclarationField, text: string): string {
  const t = plain(text)
  if (field === 'description') return 'stated'
  if (field === 'registration') return /^(no|none|n\/?a|not applicable|unregistered|not registered|never registered)\b|^(the |this )?(review|protocol) (was|is|has) not (been )?registered\b/i.test(t) ? 'unregistered' : 'registered'
  if (field === 'protocol') return /^(no|none|n\/?a|not applicable|not prepared|no protocol)\b|^(a |the )?(review )?protocol (was|is|has) not (been )?(prepared|written|published)\b/i.test(t) ? 'not_prepared' : 'available'
  if (field.startsWith('materials:')) return /^(no|none|n\/?a|not applicable|not available|unavailable|not shared|not public)\b/i.test(t) ? 'not_available' : /\brequest\b/i.test(t) || EMAIL.test(t) ? 'on_request' : 'public'
  if (BARE.test(t)) return 'none'
  const single = !/[.;!?]\s+\S/.test(t) && !/\b(other|remaining) authors?\b|\bexcept\b|\bbut\b/i.test(t)
  return single && NONE[field]?.test(t) ? 'none' : 'stated'
}

export interface Declaration { field: DeclarationField; judgement: string; statement: string; links: string[]; drafted?: string }

/** The review's declarations as the authors gave them, with the description galley drafted: none unless the paper is the review. */
export function reviewDeclarations(paper: Paper): Declaration[] {
  if (paper.config.literatureReview !== 'load-bearing') return []
  const d = paper.config.declarations ?? {}
  const lit = paper.state.literature
  // Today's declarations answer Canary's fields as well: the funding is the review's support, and one availability
  // statement answers for every material the authors did not declare on its own.
  const given: [DeclarationField, string | undefined, string?][] = [
    ['description', d.description || lit?.description, d.description ? undefined : lit?.descriptionBy],
    ['registration', d.registration], ['protocol', d.protocol], ['amendments', d.amendments],
    ['support', d.funding], ['sponsor_roles', d.sponsor_roles],
    ['competing_interests', d.competing_interests], ['interest_management', d.interest_management],
    ...MATERIALS.map((m): [DeclarationField, string | undefined] => [`materials:${m}`, d.materials?.[m] || d.availability]),
  ]
  return given.flatMap(([field, text, drafted]) => text?.trim()
    ? [{ field, judgement: judgementOf(field, text), statement: text.trim(), links: linksIn(text), ...(drafted ? { drafted } : {}) }]
    : [])
}

/**
 * The flag Canary raises on a declaration it does not hold yet, by its rule in disclosures.py: a public answer with no
 * public link, an on-request answer with no contact. Once Canary holds the declaration, its own flag is shown instead.
 */
export function flagOf(d: Declaration): string | null {
  const open = d.links.filter(publicLink)
  if (['public', 'available', 'registered'].includes(d.judgement) && !open.length) return 'No public link was supplied. A local path or description does not show that readers can open it.'
  if (d.judgement === 'on_request' && !open.length && ![d.statement, ...d.links].some((t) => EMAIL.test(t))) return 'No contact was given. Name who handles requests and how to reach them.'
  return null
}

const authorOf = (paper: Paper) => paper.config.authors.find((a) => a.name?.trim())?.name.trim()

/**
 * galley's drafted description as Canary records a draft (review_decisions.py): software's proposal, with no one
 * deciding it, so Canary's checklist and title do not count it as the authors' statement.
 */
function proposalOf(d: Declaration, question: string) {
  return {
    subject: FIELDS[d.field].subject, subject_id: `disclosure:${d.field}`, judgement: d.judgement, status: 'proposed', reason: d.statement,
    evidence: [question.trim() ? `The review question: ${question.trim()}` : 'The review question'],
    proposed_by: { kind: 'software', name: 'galley', model_version: d.drafted, prompt_reference: 'galley literature-review: the review question and its description' },
    decided_by: null, checked_by: null,
  }
}

/**
 * The authors' decision on a declaration: their statement as the reason, its links as the evidence. Replacing galley's
 * proposal, it decides it: accepted, still galley's proposal, when they gave the description galley drafted.
 */
function decisionOf(d: Declaration, author: string, before?: Entry) {
  const proposal = before?.decision?.status === 'proposed' ? before.decision : undefined
  const taken = proposal?.judgement === d.judgement && proposal?.reason === d.statement
  return {
    subject: FIELDS[d.field].subject, subject_id: `disclosure:${d.field}`, judgement: d.judgement,
    // A changed declaration corrects the one galley recorded, so Canary keeps one standing answer, not two that disagree.
    status: before && !taken ? 'modified' : 'accepted', reason: d.statement,
    evidence: d.links.length ? d.links : ['Author statement'],
    proposed_by: taken ? proposal.proposed_by : null,
    decided_by: { kind: 'person', name: author, role: 'author', identity: 'self_declared' },
    checked_by: null,
  }
}

/** What the declarations are as they stand: a new one, a changed one or a new run makes another, and galley records again. */
export function declarationsFingerprint(paper: Paper): string {
  return createHash('sha256').update(JSON.stringify([paper.state.literature?.key ?? '', authorOf(paper) ?? '', reviewDeclarations(paper)])).digest('hex').slice(0, 16)
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** One request to Canary's service, with its status: a refusal is an answer, not an error. */
async function canary(path: string, init: RequestInit = {}): Promise<{ ok: boolean; status: number; data: any }> {
  const response = await fetch(`http://127.0.0.1:${canaryPort()}${path}`, { ...init, headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(120_000) })
  const text = await response.text()
  let data: any = null
  try { data = JSON.parse(text) } catch { /* not JSON */ }
  return { ok: response.ok, status: response.status, data }
}

interface Entry { id: string; request_id: string; replaces: string | null; subject_id?: string; decision: any }
interface Edition { last_entry: string; entries: Entry[] }

/**
 * The run's recorded decisions, once Canary has a research bundle to record them in: its worker writes one when it
 * starts, and a run waiting its turn has none, so galley waits while the run lasts.
 */
async function editionOf(key: string): Promise<Edition> {
  const path = `/api/runs/${encodeURIComponent(key)}/review-decisions`
  let errors = 0
  for (;;) {
    try {
      const reply = await canary(path)
      if (reply.ok) return reply.data
      // A run Canary paused when model use ran out, or whose finalization was interrupted, has not ended: galley resumes it.
      const run = await reviewRun(key)
      if (run.ended && !run.canResume && !run.canResumeFinalization) throw new Error(`Canary keeps nothing to record the declarations in for run ${key}: ${reply.data?.error ?? `HTTP ${reply.status}`}`)
      errors = 0
    } catch (error) {
      if (++errors > 30 || /keeps nothing/.test(String(error))) throw error
    }
    await sleep(60_000)
  }
}

/**
 * galley's standing entry on a field, its proposal included: its latest one nothing has replaced, as Canary lets an
 * entry be replaced only once. Decisions others record in Canary stay theirs.
 */
function standing(edition: Edition, field: DeclarationField): Entry | undefined {
  const replaced = new Set(edition.entries.map((e) => e.replaces).filter(Boolean))
  return edition.entries.filter((e) => e.subject_id === `disclosure:${field}` && String(e.request_id).startsWith('galley-') && !replaced.has(e.id) && e.decision?.status !== 'rejected').at(-1)
}
const same = (a: any, b: any) => !!a && (a.status === 'proposed') === (b.status === 'proposed') && a.judgement === b.judgement && a.reason === b.reason && JSON.stringify(a.evidence) === JSON.stringify(b.evidence) && a.decided_by?.name === b.decided_by?.name
const requestId = (...parts: unknown[]) => `galley-${createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 40)}`

/**
 * Canary's own flags on the declarations galley recorded, from the methods appendix Canary gives once the review has
 * finished: the warning disclosures.py raised on each entry. The appendix galley kept when the review came in serves
 * while it holds every one of them; otherwise Canary is asked again. None while Canary has no appendix to give.
 */
async function canaryFlags(paper: Paper, key: string, entries: Record<string, string>): Promise<Record<string, string> | undefined> {
  const fieldOf = new Map(Object.entries(entries).map(([field, entry]) => [entry, field]))
  const flagsIn = (appendix: any, whole: boolean) => {
    if (!Array.isArray(appendix?.disclosures)) return undefined
    const flags: Record<string, string> = {}
    const seen = new Set<string>()
    for (const disclosure of appendix.disclosures) {
      for (const s of disclosure?.statements ?? []) {
        if (!fieldOf.has(s?.entry)) continue
        seen.add(s.entry)
        if (s.warning) flags[fieldOf.get(s.entry)!] = String(s.warning)
      }
    }
    return !whole || seen.size === fieldOf.size ? flags : undefined
  }
  const file = paper.state.literature?.methods?.file
  try {
    const kept = file && flagsIn(JSON.parse(readFileSync(paper.path(file), 'utf8')), true)
    if (kept) return kept
  } catch { /* none kept, or not readable: Canary is asked */ }
  try {
    const reply = await canary(`/api/runs/${encodeURIComponent(key)}/prisma/methods`)
    return reply.ok ? flagsIn(reply.data, false) : undefined
  } catch {
    return undefined
  }
}

/**
 * Records each declaration in Canary run `key` as a review decision in the first author's name, each one Canary does not
 * hold already, and galley's drafted description as its proposal. A refusal is the authors' to see, as a note and on
 * the sign-off sheet, and the others are still sent. Once the review has finished, it reads Canary's flags on them.
 * How many entries it recorded.
 */
export async function recordDeclarations(paper: Paper, key: string, fingerprint: string): Promise<number> {
  const wanted = reviewDeclarations(paper)
  const author = authorOf(paper)
  const lit = paper.state.literature
  const declared: NonNullable<LiteratureReview['declared']> = { key, fingerprint, at: new Date().toISOString(), recorded: [], entries: {}, refused: [], finished: lit?.status === 'done' }
  const path = `/api/runs/${encodeURIComponent(key)}/review-decisions`
  const held = (field: DeclarationField, entry: string) => { declared.recorded.push(field); declared.entries![field] = entry }
  let posted = 0
  if (wanted.length && !author) declared.unrecorded = 'No author is named in paper.json, and Canary records a declaration only as a person\'s own statement.'
  else if (wanted.length) {
    let edition = await editionOf(key)
    for (const d of wanted) {
      for (let tries = 0; ; tries++) {
        const before = standing(edition, d.field)
        // A draft is only ever galley's proposal, made once on a description Canary holds nothing on: whatever is
        // recorded on it since (the authors' description, or a person's decision on the proposal) is a person's.
        const decision = d.drafted ? proposalOf(d, lit?.question ?? '') : decisionOf(d, author!, before)
        if (same(before?.decision, decision)) { held(d.field, before!.id); break }
        if (d.drafted && edition.entries.some((e) => e.subject_id === decision.subject_id)) break
        const replaces = d.drafted ? undefined : before?.id
        const body = { request_id: requestId(key, decision, replaces ?? null, edition.last_entry), expected_last_entry: edition.last_entry, decision, ...(replaces ? { replaces } : {}) }
        const reply = await canary(path, { method: 'POST', body: JSON.stringify(body) })
        if (reply.ok) {
          edition = { last_entry: reply.data.last_entry, entries: [...edition.entries, { id: reply.data.last_entry, request_id: body.request_id, replaces: replaces ?? null, subject_id: decision.subject_id, decision }] }
          held(d.field, reply.data.last_entry)
          posted++
          break
        }
        // A decision was recorded since the edition was read: read it again and decide afresh.
        if (reply.status === 409 && reply.data?.code === 'review_conflict' && tries < 3) { edition = await editionOf(key); continue }
        const error = String(reply.data?.error ?? `HTTP ${reply.status}`)
        declared.refused.push({ field: d.field, status: reply.status, error })
        paper.note('review-declarations', `Canary ${reply.status === 400 ? 'refused' : 'did not record'} the review's declaration "${FIELDS[d.field].subject}" (HTTP ${reply.status}): ${error}`, true)
        break
      }
    }
  }
  // Canary flags what it holds in its own words, once its review has finished and it gives its methods appendix.
  // galley's proposal is no one's decision, and Canary flags none.
  const decided = Object.fromEntries(Object.entries(declared.entries!).filter(([field]) => !wanted.find((d) => d.field === field)?.drafted))
  if (declared.finished && Object.keys(decided).length) declared.flags = await canaryFlags(paper, key, decided)
  // A review submitted again since has declarations of its own to record.
  if (lit?.key === key) lit.declared = declared
  paper.journal({ event: 'review_declarations', key, recorded: declared.recorded, refused: declared.refused.map((r) => r.field), unrecorded: declared.unrecorded ?? null, flagged: declared.flags ? Object.keys(declared.flags) : null })
  paper.save()
  return posted
}

/** A statement as the authors wrote it; a bare answer ("none", "not registered") in Canary's words for it. */
function printedStatement(d: Declaration): string {
  return /^(none|none declared|nothing to declare|no|nil|n\/?a|not applicable|not registered|unregistered|not prepared|no protocol|not available|unavailable|public|on request|available on request)$/i.test(plain(d.statement)) ? `${WORDS[d.judgement]}.` : d.statement
}

/** The PRISMA 2020 element Canary answers from each declaration printed on its own (disclosures.py ITEMS); the materials go with the availability statement, which answers 27. */
const ANSWERS: Partial<Record<DeclarationField, string[]>> = { registration: ['24a:1'], protocol: ['24b:1'], amendments: ['24c:1'], sponsor_roles: ['25:2'], interest_management: ['26:2'] }

/**
 * The review's declarations where the paper prints its declarations: registration, protocol and amendments under their
 * own heading, the funders' role with the funding, how competing interests were managed with them, and each material
 * declared on its own with the paper's availability statement, each with the PRISMA 2020 entry it answers. Empty for
 * a paper that is not the review.
 */
export function printedDeclarations(paper: Paper): { registration: string; funding: string; interests: string; materials: string } {
  const by = new Map(reviewDeclarations(paper).map((d) => [d.field, d]))
  const own = paper.config.declarations?.materials ?? {}
  const part = (field: DeclarationField) => { const d = by.get(field); return d ? prismaPart(paper, ANSWERS[field] ?? [], `**${FIELDS[d.field].subject}.** ${printedStatement(d)}`) : '' }
  const join = (...parts: string[]) => parts.filter(Boolean).join('\n\n')
  return {
    // Amendments the authors did not declare: Canary's own record of the protocol answers where it holds none (24c:1).
    registration: join(part('registration'), part('protocol'), part('amendments') || unamended(paper)),
    funding: part('sponsor_roles'),
    interests: part('interest_management'),
    // The one availability statement is printed once, as the paper's own.
    materials: join(...MATERIALS.filter((m) => own[m]?.trim()).map((m) => part(`materials:${m}`))),
  }
}

/** That the review's protocol was not amended, where Canary's record of its protocol history says so and the authors declared nothing of it. */
function unamended(paper: Paper): string {
  const file = paper.state.literature?.methods?.file
  if (!file) return ''
  let appendix: any
  try { appendix = JSON.parse(readFileSync(paper.path(file), 'utf8')) } catch { return '' }
  const held = Array.isArray(appendix?.disclosures) ? appendix.disclosures.find((d: any) => d?.field === 'amendments') : null
  const none = held?.status === 'answered' && Array.isArray(held.statements) && held.statements.some((s: any) => s?.judgement === 'none' && s?.source === 'declaration')
  return none ? prismaPart(paper, ANSWERS.amendments ?? [], `**${FIELDS.amendments.subject}.** None: the review's protocol history, as Canary records it, holds no amendment.`) : ''
}

/** Which of the review's declarations are made and which are still to make, by Canary's names for them, as a project's settings show them. */
export function declarationsMade(paper: Paper): { made: string[]; missing: string[] } {
  // galley's draft of the description is not one the authors made.
  const made = new Set(reviewDeclarations(paper).filter((d) => !d.drafted).map((d) => d.field))
  const fields = Object.keys(FIELDS) as DeclarationField[]
  return { made: fields.filter((f) => made.has(f)).map((f) => FIELDS[f].subject), missing: fields.filter((f) => !made.has(f)).map((f) => FIELDS[f].subject) }
}

/** The review's declarations on the sign-off sheet: each one as Canary records it, with Canary's flag or refusal, and each one still to make. */
export function declarationsSheet(paper: Paper): string {
  if (paper.config.literatureReview !== 'load-bearing') return ''
  const lit = paper.state.literature
  const given = reviewDeclarations(paper)
  const by = new Map(given.map((d) => [d.field, d]))
  // What galley last recorded, while it is still what the declarations say.
  const record = lit?.key && lit.declared?.key === lit.key && lit.declared.fingerprint === declarationsFingerprint(paper) ? lit.declared : undefined
  const lines = (Object.keys(FIELDS) as DeclarationField[]).map((field) => {
    const { subject, key, flag, asks } = FIELDS[field]
    const d = by.get(field)
    const held = record?.recorded.includes(field)
    const toDeclare = `${subject}: to declare, in paper.json "declarations.${key}"${flag ? ` or --${flag}` : ''}: ${asks || MATERIAL_ASKS}.`
    if (!d) return toDeclare
    // galley's draft is the authors' to declare, as it stands or in their own words.
    if (d.drafted) return `${toDeclare} galley drafted "${plain(d.statement)}" from the review question (${modelName(d.drafted)})${held ? '; Canary holds it as galley\'s proposal, which counts once you declare a description, this one or your own' : ''}.`
    const refused = record?.refused.find((r) => r.field === field)
    // Canary's own flag on what it holds, once it has given its flags; galley's reading of its rule on what it does not hold.
    const raised = held ? record?.flags?.[field] : flagOf(d)
    return [
      `${subject}: ${WORDS[d.judgement]}: "${d.statement}"${/[.!?]$/.test(d.statement) ? '' : '.'}`,
      refused ? ` Canary ${refused.status === 400 ? 'refused' : 'did not record'} it (HTTP ${refused.status}): ${refused.error}` : held || record?.unrecorded ? '' : ' Not recorded in Canary yet.',
      raised ? (held ? ` Canary flags it: ${raised}` : ` Canary will flag it once it holds it: ${raised}`) : '',
    ].join('')
  })
  const unflagged = record && !record.flags && given.some((d) => !d.drafted && record.recorded.includes(d.field))
    ? record.finished ? ' galley could not read Canary\'s flags on them from its methods appendix.' : ' Canary flags what it holds once its review has finished.'
    : ''
  return `## The review's declarations, for its PRISMA checklist (${given.filter((d) => !d.drafted).length} of ${lines.length} made)
Canary answers PRISMA items 24 to 27 and abstract items 11 and 12 from these, each recorded${lit?.key ? ` in Canary run ${lit.key}` : ''} as ${authorOf(paper) ?? 'the first author'}'s own statement, and the paper prints them. Each one left to declare is missing from Canary's checklist.${unflagged}
${record?.unrecorded ? `None is recorded in Canary: ${record.unrecorded}\n` : ''}${lines.map((l) => `- ${l}`).join('\n')}

`
}
