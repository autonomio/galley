// PRISMA 2020 for a paper that is the literature review (#101, #99). Canary keeps the review's checklist; only galley
// knows where the printed paper states each entry. Every printed part says which entries it answers with a mark that
// prints nothing in any format, read back from the typeset paper with the page and the heading it stands under, so an
// entry is located only while the passage behind it is printed. The abstract is written to PRISMA 2020 for Abstracts,
// its figures filled from Canary's answers.
import { execFile } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { canaryPort } from './evidence.js'
import { ensureCanary, LIT_PLACEHOLDERS, reviewName, systematicReview } from './literature.js'
import type { Paper } from './paper.js'
import { PARTLY } from './prisma-marks.js'
import { arr, enm, obj, str, type Schema } from './schema.js'
import type { PrismaEntry, PrismaStatus, Section } from './types.js'

/** Canary's checklist, as its route answers it: what galley reads of it. */
interface Report {
  question?: string
  citation?: string
  license?: string
  counts?: { label: string; value: number | null }[]
  items: { id: string; title: string; heading: string; status: PrismaStatus; elements: Element[] }[]
}
interface Element { requirement: string; status: PrismaStatus; passages?: { text: string; evidence?: unknown[]; supplier?: string }[] }

/** Whether the paper ships a PRISMA 2020 checklist: it is the literature review, and the review is done. */
export const checklistApplies = (paper: Paper): boolean =>
  paper.config.literatureReview === 'load-bearing' && paper.state.literature?.status === 'done' && !!paper.state.literature.key

const savedPath = (paper: Paper) => paper.path('canary', 'prisma-checklist.json')
const answered = (status?: PrismaStatus) => status === 'complete' || status === 'partial'

/** Canary's checklist as last fetched, or null. */
function savedChecklist(paper: Paper): Report | null {
  try {
    const report = JSON.parse(readFileSync(savedPath(paper), 'utf8'))
    return Array.isArray(report?.items) ? report : null
  } catch { return null }
}

/** Canary's answer on a route of its service, read as galley reads a review's bundle; a busy service is given time. */
async function readChecklist(route: string): Promise<Report> {
  const response = await fetch(`http://127.0.0.1:${canaryPort()}${route}`, { signal: AbortSignal.timeout(180_000) })
  const text = await response.text()
  let report: any = null
  try { report = JSON.parse(text) } catch { /* not JSON */ }
  if (!response.ok) throw new Error(report?.error ?? `HTTP ${response.status}`)
  if (!Array.isArray(report?.items)) throw new Error('its answer holds no checklist items')
  return report
}
const refused = (error: unknown) => (error as { cause?: { code?: string } }).cause?.code === 'ECONNREFUSED'

/**
 * Canary's checklist fetched again, at every typeset and before each abstract is written. When no service answers on
 * Canary's port, it is started as for a review, on Canary at the tip of its main, and asked again. It never fails the
 * paper: when Canary cannot give it (an older Canary without the route, a service that does not answer), the copy
 * fetched last stands, and the sign-off sheet says so.
 */
export async function refreshChecklist(paper: Paper): Promise<void> {
  if (!checklistApplies(paper)) return
  const lit = paper.state.literature!
  const route = `/api/runs/${encodeURIComponent(lit.key!)}/prisma/checklist`
  const { unavailable: _, ...kept } = lit.prisma ?? {}
  try {
    let report: Report
    try {
      report = await readChecklist(route)
    } catch (error) {
      if (!refused(error)) throw error
      await ensureCanary()
      report = await readChecklist(route)
    }
    mkdirSync(dirname(savedPath(paper)), { recursive: true })
    writeFileSync(savedPath(paper), JSON.stringify(report, null, 2))
    lit.prisma = { ...kept, fetchedAt: new Date().toISOString(), numbers: Object.fromEntries(figures(report, paper.config.declarations).map((f) => [f.key, f.value])) }
  } catch (error) {
    const unavailable = `Canary's PRISMA 2020 checklist (GET ${route}) could not be fetched: ${(error as Error).message.slice(0, 300)}.`
    if (lit.prisma?.unavailable !== unavailable) paper.note('typeset', unavailable)
    lit.prisma = { ...kept, unavailable }
  }
  paper.save()
}

// ---------------------------------------------------------------- what each printed part answers

/** A part's mark: Typst metadata, which prints nothing and moves nothing on the page, and the other formats drop. */
const mark = (items: string[], where = '') => `#metadata((items: "${items.join(',')}", where: "${where}")) <galley-prisma>`
const inlineMark = (items: string[], where = '') => `\`${mark(items, where)}\`{=typst}`
const blockMark = (items: string[]) => `\`\`\`{=typst}\n${mark(items)}\n\`\`\``

/**
 * A printed part, with the PRISMA 2020 entries it answers: items ('17') or their elements ('17:1'), numbered as in
 * Canary's checklist, and those it answers only in part with PARTLY after them. Tagging a part is wrapping its text:
 * `prismaPart(paper, ['17:1'], text)`. A part that is a figure or a table carries the mark in its caption, so it is
 * read on the page the figure is printed on; any other, before its first block, under the heading it is printed under.
 * A paper without a checklist prints the text as it is.
 */
export function prismaPart(paper: Paper, items: string[], text: string): string {
  if (!items.length || !text.trim() || !checklistApplies(paper)) return text
  if (text.startsWith('![')) return `![${inlineMark(items)}${text.slice(2)}`
  const caption = /^((?:Table)?:[ \t]+)/m
  if (/^(?:\|.*\|\s*|(?:Table)?:[ \t].*)$/.test(text.split('\n')[0]) && caption.test(text)) return text.replace(caption, `$1${inlineMark(items)}`)
  return `${blockMark(items)}\n\n${text}`
}

/** The mark of a part printed where no heading names it (the title, the abstract), named by `where`: '' for none. */
export function prismaInline(paper: Paper, items: string[], where: string): string {
  return items.length && checklistApplies(paper) ? inlineMark(items, where) : ''
}

const SYSTEMATIC = /\bsystematic\s+review|\bmeta-analys/i
/**
 * What the title answers: it is informative (1:2), and it identifies the paper as a systematic review (1:1, and
 * abstract-1 of PRISMA 2020 for Abstracts) only where the review is one, as Canary's draft title says, and the title
 * says so.
 */
export const titleAnswers = (paper: Paper, title: string): string[] => ['1:2', ...(systematicReview(paper.state.literature) && SYSTEMATIC.test(title) ? ['1:1', 'abstract-1'] : [])]

/** What a section answers by its role: the Limitations section, the limits of the evidence (23b) and of the review's methods (23c). */
const BY_ROLE: Record<string, string[]> = { limitations: ['23b', '23c'] }
/** The heading of a Limitations subsection, which states the same in the section that holds it. */
const LIMITATIONS = /^#{2,}[ \t]*(?:strengths\s+and\s+)?limitations\b.*$/im
/** An outcome's certainty of the evidence, as the text writes it beside each finding of its synthesis. */
const CERTAINTY = /\{\{\s*(lit\.certainty\d+)\s*\}\}/g
const certainties = (text: string) => new Set([...text.matchAll(CERTAINTY)].map((m) => m[1]))

/**
 * A printed section with what it answers: by its role, or by a Limitations subsection, marked under its heading; and,
 * where it states a finding with its outcome's certainty (`written`, the section before its placeholders are filled),
 * the certainty communicated where results are reported (22:3).
 */
export function sectionAnswers(paper: Paper, section: Section, text: string, written = text): string {
  if (!checklistApplies(paper)) return text
  const items = [...(section.role ? BY_ROLE[section.role] ?? [] : []), ...(certainties(written).size ? ['22:3'] : []), ...authorPlaced(paper, section.title)]
  const marked = prismaPart(paper, items, text)
  return section.role && BY_ROLE[section.role] ? marked : marked.replace(LIMITATIONS, (heading) => `${heading}\n\n${blockMark(BY_ROLE.limitations)}`)
}

/**
 * The elements the authors answered in Canary by naming a section of the paper, as a decision's evidence names where
 * the paper states it (the Discussion, say, for 23a): placed where that section prints, as the authors said.
 */
function authorPlaced(paper: Paper, title: string): string[] {
  const report = savedChecklist(paper)
  const want = plainWords(title)
  if (!report || !want) return []
  return report.items.flatMap((item) => item.elements.flatMap((e, i) => (e.passages ?? []).some((p) => p.supplier === 'author' && (p.evidence ?? []).some((ev) => typeof ev === 'string' && plainWords(ev) === want)) ? [`${item.id}:${i + 1}`] : []))
}

/** The figures of PRISMA 2020 for Abstracts, each stated by its placeholder: where one is printed, its entry is. */
const FIGURES: [RegExp, string][] = [
  [/\{\{\s*prisma\.sources\s*\}\}/, 'abstract-4'],
  [/\{\{\s*prisma\.studies\s*\}\}/, 'abstract-7:1'],
  [/\{\{\s*prisma\.participants\s*\}\}/, 'abstract-7:2'],
  [/\{\{\s*prisma\.outcome\.\d+\s*\}\}/, 'abstract-8:2'],
  [/\{\{\s*prisma\.estimate\.\d+\s*\}\}/, 'abstract-8:3'],
  [/\{\{\s*prisma\.funding\s*\}\}/, 'abstract-11'],
  [/\{\{\s*prisma\.registration\s*\}\}/, 'abstract-12'],
]

/** The entries of PRISMA 2020 for Abstracts the abstract states in words: each is found by the words quoted for it. */
const IN_WORDS: Record<string, string> = {
  'abstract-2': 'the question the review addresses',
  'abstract-3': 'what made a study eligible, and what excluded it',
  'abstract-5': 'how the risk of bias of the included studies was assessed',
  'abstract-6': 'how the results were presented and combined',
  'abstract-7:3': 'what characterises the included studies',
  'abstract-8:1': 'the main outcomes',
  'abstract-8:4': 'which group each result favours, where results compare groups',
  'abstract-9': 'the limitations of the evidence',
  'abstract-10': 'what the results mean and imply',
}

const plainWords = (text: string) => text.replace(/[‘’]/g, '\'').replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase()
/** Whether words quoted from a text still stand in it: three words at least, the punctuation at their ends aside. */
const stands = (text: string, quote: string) => {
  const words = plainWords(quote).replace(/^[\s"'.,;:]+|[\s"'.,;:]+$/g, '')
  return words.split(' ').length >= 3 && plainWords(text).includes(words)
}

/**
 * What the abstract answers: item 2, an abstract; each figure it states by its placeholder; each item it states in
 * words, while the words its author quoted for it still stand in it; and, where it states a finding's certainty, the
 * certainty communicated in the abstract (22:3), which is in part the limitations of the evidence (abstract-9).
 */
export function abstractAnswers(paper: Paper, abstract: string): string[] {
  if (!abstract.trim()) return []
  const quotes = paper.state.literature?.prisma?.quotes ?? {}
  return ['2', ...FIGURES.filter(([placeholder]) => placeholder.test(abstract)).map(([, entry]) => entry), ...Object.keys(IN_WORDS).filter((id) => quotes[id] && stands(abstract, quotes[id])),
    ...(certainties(abstract).size ? ['22:3', `abstract-9${PARTLY}`] : [])]
}

/** What PRISMA 2020 for Abstracts requires the abstract to say in words, which no rule against caveats may cut. */
const REQUIRED: Record<string, string> = { 'abstract-9': 'the limitations of the evidence', 'abstract-5': 'how the risk of bias of the included studies was assessed' }

/**
 * What a rewrite of a review's title or abstract would lose that PRISMA 2020 asks of them: the sentences its author
 * quoted for the limitations of the evidence and for how the risk of bias was assessed, each outcome's certainty
 * beside its finding, and a title's naming of the paper as a systematic review where it is one. These are required in
 * a review's abstract, not caveats out of place. Nothing for any other paper or part.
 */
export function prismaLost(paper: Paper, id: string, before: string, after: string): string[] {
  if (!checklistApplies(paper) || before === after) return []
  if (id === 'title') return SYSTEMATIC.test(before) && !SYSTEMATIC.test(after) && systematicReview(paper.state.literature) ? ['it no longer names the paper a systematic review, as PRISMA 2020 item 1 asks of its title'] : []
  if (id !== 'abstract') return []
  const quotes = paper.state.literature?.prisma?.quotes ?? {}
  const now = certainties(after)
  return [
    ...[...certainties(before)].filter((key) => !now.has(key)).map((key) => `it removes {{${key}}}, the certainty of the evidence the abstract states beside its finding, which PRISMA 2020 asks wherever results are reported`),
    ...Object.entries(REQUIRED).filter(([item]) => quotes[item] && stands(before, quotes[item]) && !stands(after, quotes[item])).map(([, what]) => `it removes what the abstract says of ${what}, which PRISMA 2020 for Abstracts requires of a review's abstract`),
  ]
}

/** The words of the abstract its author quoted for each entry it states in words, kept to find each entry by. */
export function keepQuotes(paper: Paper, items: unknown): void {
  const lit = paper.state.literature
  if (!lit || !Array.isArray(items)) return
  const quotes = Object.fromEntries(items.filter((i) => typeof i?.item === 'string' && i.item in IN_WORDS && typeof i?.quote === 'string' && i.quote.trim()).map((i) => [i.item, i.quote.trim()]))
  lit.prisma = { ...lit.prisma, quotes }
}

// ---------------------------------------------------------------- the abstract's figures

/** What the abstract's fixed placeholders stand for; each outcome and estimate has one of its own, numbered. */
export const PRISMA_PLACEHOLDERS: Record<string, string> = {
  'prisma.sources': 'the sources the review searched, each with the date it was last searched',
  'prisma.studies': 'the number of studies the review included, with the reports they come from',
  'prisma.participants': 'the total number of participants in the included studies',
  'prisma.funding': 'the primary source of funding for the review, as the authors declared it',
  'prisma.registration': 'the register and registration number of the review, as the authors declared them',
}

interface Figure { key: string; meaning: string; value: string }
/** A declaration of nothing, in so many words. */
const NOTHING = /^(?:none|none declared|nothing to declare|no|nil|n\/?a|not applicable)$/i
const bare = (text: string) => text.trim().replace(/\.$/, '')
const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/**
 * The abstract's figures, each in Canary's own words for its entry of PRISMA 2020 for Abstracts, never a count galley
 * makes: a study or participant total Canary leaves unknown reads as unknown, and a count of papers is never a count of
 * studies.
 */
function figures(report: Report, own: { funding?: string; registration?: string } = {}): Figure[] {
  const element = (id: string, n: number) => report.items.find((i) => i.id === id)?.elements[n - 1]
  const texts = (e?: Element) => (e?.passages ?? []).map((p) => String(p.text ?? '').trim()).filter(Boolean)
  const firstLines = (e?: Element) => texts(e).map((t) => t.split('\n')[0].trim())
  const counted = report.counts?.find((c) => c.label === 'Included reports')?.value
  const reports = typeof counted === 'number' ? ` from ${plural(counted, 'included report', 'included reports')}` : ''
  const known = (e?: Element) => e?.status === 'complete' && firstLines(e)[0] ? bare(firstLines(e)[0]) : null
  const dated = texts(element('abstract-4', 2)).flatMap((t) => t.split('\n')).map((line) => line.match(/^(.+?): (last searched .+|last search date not recorded)$/)).filter((m): m is RegExpMatchArray => !!m).map((m) => `${m[1]} (${m[2]})`)
  const named = firstLines(element('abstract-4', 1))[0]?.replace(/^Sources searched:\s*/, '')
  // A disclosure as Canary states it from the authors' declaration recorded with it: what was said, after its
  // judgement where that adds to it ("Not registered", "None declared" alone where the words only repeat it); one not
  // disclosed says so. An author's own answer follows Canary's note that the disclosure is missing, which is then not
  // stated. One the authors declared that Canary holds no record of (none reached it) reads as they declared it, since
  // the paper prints it: only one declared nowhere is not disclosed.
  const disclosed = (e?: Element, declared?: string) => {
    const lines = e && answered(e.status) ? firstLines(e).filter((line) => !/ was not disclosed\. Record it as disclosure:\S+$/.test(line)) : []
    return lines.length ? lines.map((line) => {
      const m = line.match(/^([^:]{2,40}):\s*(.+)$/)
      if (!m) return bare(line)
      const [, judgement, said] = m
      if (judgement === 'Stated' || judgement === 'Registered') return bare(said)
      return NOTHING.test(bare(said)) || plainWords(bare(said)) === plainWords(judgement) ? judgement : `${judgement}. ${bare(said)}`
    }).join('; ') : declared?.trim() ? bare(declared) : 'not disclosed'
  }
  const outcomes = texts(element('abstract-8', 2)).map((t) => t.match(/^([\s\S]*): (\d[\d,]* stud(?:y|ies)), (\d[\d,]* participants?|participant total unknown)\./)).filter((m): m is RegExpMatchArray => !!m)
  const estimates = element('abstract-8', 3)?.status === 'inapplicable' ? [] : texts(element('abstract-8', 3)).map((t) => t.match(/^([\s\S]*): ([^\n]*\(95% interval [^)]*\)[^\n]*?)\.?$/)).filter((m): m is RegExpMatchArray => !!m)
  return [
    { key: 'prisma.sources', meaning: PRISMA_PLACEHOLDERS['prisma.sources'], value: dated.length ? dated.join(', ') : named ? bare(named) : 'sources not recorded' },
    { key: 'prisma.studies', meaning: PRISMA_PLACEHOLDERS['prisma.studies'], value: known(element('abstract-7', 1)) ?? `an unknown number of studies${reports}` },
    { key: 'prisma.participants', meaning: PRISMA_PLACEHOLDERS['prisma.participants'], value: known(element('abstract-7', 2)) ?? 'an unknown number of participants' },
    ...outcomes.map((m, i) => ({ key: `prisma.outcome.${i + 1}`, meaning: `the studies and participants behind the outcome "${m[1].trim()}"`, value: `${m[2]}, ${m[3]}` })),
    ...estimates.map((m, i) => ({ key: `prisma.estimate.${i + 1}`, meaning: `the summary estimate of "${m[1].trim()}", with its interval`, value: m[2].trim() })),
    { key: 'prisma.funding', meaning: PRISMA_PLACEHOLDERS['prisma.funding'], value: disclosed(element('abstract-11', 1), own.funding) },
    { key: 'prisma.registration', meaning: PRISMA_PLACEHOLDERS['prisma.registration'], value: disclosed(element('abstract-12', 1), own.registration) },
  ]
}

/** The abstract's figures as galley reads them from a checklist, by placeholder: what the contract test compares. */
export const checklistFigures = (report: unknown): Record<string, string> => Object.fromEntries(figures(report as Report).map((f) => [f.key, f.value]))

/** The entries whose figures the placeholders give: their passages are not shown to the author, so none is copied. */
const BY_PLACEHOLDER = new Set(['abstract-4:1', 'abstract-4:2', 'abstract-7:1', 'abstract-7:2', 'abstract-8:2', 'abstract-8:3', 'abstract-11:1', 'abstract-12:1', 'abstract-12:2'])
const clip = (text: string, max: number) => text.length > max ? `${text.slice(0, max - 1)}…` : text

/**
 * The abstract rule of a paper that is the literature review: PRISMA 2020 for Abstracts, item by item, from Canary's
 * answers to it, every figure a placeholder filled at typeset. Null when the paper is not one, or Canary's checklist is
 * not to hand: the abstract then keeps the rule every paper has.
 */
export function reviewAbstract(paper: Paper): { rule: string; title: string; items: string; record: string; schema: Schema } | null {
  if (!checklistApplies(paper)) return null
  const report = savedChecklist(paper)
  if (!report) return null
  const figs = figures(report, paper.config.declarations)
  const lit = paper.state.literature
  const assessed = report.items.find((i) => i.id === 'abstract-5')?.elements.some((e) => answered(e.status))
  // Each outcome's certainty is the review's own rating of its evidence, written beside each finding of its synthesis.
  const rated = (lit?.records?.syntheses ?? []).some((x) => x.statement)
  const venue = paper.config.venue ? `${paper.config.venue} sets` : 'the venue sets'
  const rule = `150 to 250 words, or up to the word limit ${venue} for the abstract of a review where it allows more; one paragraph, no citations. The paper is the literature review, and its abstract is written to the PRISMA 2020 for Abstracts checklist: it gives each of these in this order, plainly, each in a sentence or two: the question the review addresses; what made a study eligible and what excluded it; the sources searched and when each was last searched, as {{prisma.sources}}; how the risk of bias of the included studies was assessed${assessed ? '' : ' (the review did not assess it, so it says plainly that the risk of bias of the included studies was not assessed)'}; how the results were presented and combined; the included studies, as {{prisma.studies}} with {{prisma.participants}}, and what characterises them; the main outcomes, with the studies and participants behind each as its placeholder below${figs.some((f) => f.key.startsWith('prisma.estimate.')) ? ' and its summary estimate as its own' : ''}${rated ? ', each finding of a synthesis with the certainty of its evidence written exactly as that synthesis\'s {{lit.certaintyN}} placeholder, as the review\'s studies and syntheses give it' : ''}, and, where results compare groups, which group each favours; the limitations of the evidence, briefly; and what the results mean and imply, claiming no more than the manuscript. It ends with exactly: "Funding: {{prisma.funding}}. Registration: {{prisma.registration}}." A review's abstract states the limitations of its evidence and how it was done, as PRISMA 2020 for Abstracts asks: here, and only here, the rules above that the text carries no hedges, limitations or caveats and that its limits are printed only in the Limitations section give way, and these are stated.${rated ? ' The certainty beside a finding is the review\'s own rating of the evidence (PRISMA 2020 item 22), not a hedge or a caveat on the paper\'s claims: no rule against hedges or caveats removes it, and it is never reworded, strengthened or weakened.' : ''} Every count, date and estimate in it is one of the placeholders below, written as the placeholder and never as what it reads; where a limitation or a result rests on a count no placeholder gives, it is stated without the count. A placeholder that reads as unknown is stated as unknown. {{lit.reviewed}} counts publications read in full, never studies: no count of papers is given as a number of studies. It calls the work a ${reviewName(lit)}${systematicReview(lit) ? '' : ', never a systematic review'}, and names no model or tool.`
  const items = `for each of these the abstract gives, the entry and the abstract's own words that give it, copied exactly from it: ${Object.entries(IN_WORDS).map(([id, what]) => `${id}, ${what}`).join('; ')}.`
  const said = report.items.filter((i) => i.id.startsWith('abstract-') && i.id !== 'abstract-1').flatMap((i) => i.elements.map((e, n) => ({ id: `${i.id}:${n + 1}`, title: i.title, e })))
    .filter(({ id }) => !BY_PLACEHOLDER.has(id))
    .map(({ id, title, e }) => `${id} ${title}, ${e.requirement} [${e.status}]: ${clip((e.passages ?? []).map((p) => clip(String(p.text ?? '').replace(/\s+/g, ' ').trim(), 400)).join(' | ') || 'nothing recorded', 1600)}`)
  const record = `THE ABSTRACT'S PLACEHOLDERS, filled from Canary's record of the review when the paper is typeset:
${figs.map((f) => `{{${f.key}}}: ${f.meaning} (reads now: "${f.value}")`).join('\n')}
${Object.entries(LIT_PLACEHOLDERS).map(([key, meaning]) => `{{${key}}}: ${meaning}`).join('\n')}

CANARY'S ANSWERS TO PRISMA 2020 FOR ABSTRACTS, each with its status and what it records (its figures are the placeholders above):
${said.join('\n')}`
  // A systematic review's title names it one (item 1): the rule each frame adds to how it writes the title.
  const title = systematicReview(lit) ? 'This paper is a systematic review, as Canary\'s record of it shows: the title names it one, as PRISMA 2020 item 1 asks.' : ''
  return { rule, title, items, record, schema: arr(obj({ item: enm(Object.keys(IN_WORDS)), quote: str() })) }
}

// ---------------------------------------------------------------- the checklist completed from the typeset paper

interface Mark { items: string[]; where: string; page: number; section: { number: string | null; title: string } | null }

/** Typst code run in the typeset paper's own context: every mark, with the page Typst set it on and the heading it is under. */
const READ_MARKS = `{
  let plain(it) = if type(it) == str { it } else if it.has("text") { it.text } else if it.has("children") { it.children.map(plain).join("") } else if it.has("body") { plain(it.body) } else if it.func() == smartquote { if it.double { "\\"" } else { "'" } } else if it == [ ] { " " } else { "" }
  query(<galley-prisma>).map(m => {
    let at = m.location()
    let h = query(selector(heading).before(at)).at(-1, default: none)
    (mark: m.value, page: counter(page).at(at).first(), section: if h == none { none } else { (number: if h.numbering == none { none } else { numbering(h.numbering, ..counter(heading).at(h.location())) }, title: plain(h.body)) })
  })
}`

/** The marks of the paper typeset in `dir`, read from paper.typ, which is set exactly as paper.pdf. */
function readMarks(dir: string): Promise<Mark[]> {
  return new Promise((resolve, reject) => execFile('typst', ['eval', READ_MARKS, '--in', 'paper.typ'], { cwd: dir, timeout: 300_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
    if (error) return reject(new Error(String(stderr || error.message).trim().slice(0, 300)))
    try {
      resolve((JSON.parse(stdout) as any[]).map((m) => ({ items: String(m?.mark?.items ?? '').split(',').filter(Boolean), where: String(m?.mark?.where ?? ''), page: Number(m?.page), section: m?.section ?? null })))
    } catch (parse) { reject(parse as Error) }
  }))
}

/** Where a mark stands, as a reader finds it: its part or section, and the page number printed on its page. */
function place(m: Mark): string {
  const s = m.section
  const where = m.where || (!s ? 'Front matter' : s.number ? `Section ${s.number} ${s.title}` : s.title.match(/^Appendix [A-Z]\b/)?.[0] ?? s.title)
  return `${where}, p. ${m.page}`
}

const RANK: Record<string, number> = { missing: 0, partial: 1, complete: 2 }
/** The lower of two statuses: the paper never puts an entry above Canary's status for it. */
const lower = (canary: PrismaStatus, found: PrismaStatus): PrismaStatus => canary === 'inapplicable' || found === 'inapplicable' || RANK[found] >= RANK[canary] ? canary : found
/** An item's status from its elements', as Canary combines them. */
function combined(statuses: PrismaStatus[]): PrismaStatus {
  if (statuses.every((s) => s === 'inapplicable')) return 'inapplicable'
  if (statuses.every((s) => s === 'complete' || s === 'inapplicable')) return 'complete'
  return statuses.some((s) => s === 'complete' || s === 'partial') ? 'partial' : 'missing'
}

/**
 * Each entry as the typeset paper answers it: an element Canary answers is placed where a printed part says it answers
 * it, and is missing where none does, so removing the passage behind an answer turns it back to missing. An element
 * the paper states only in part is at most partial, and its place says so. With no marks read, Canary's statuses
 * stand, with no places.
 */
function completed(report: Report, marks: Mark[] | null): PrismaEntry[] {
  const entries: PrismaEntry[] = report.items.map((item) => {
    const elements = item.elements.map((e, i) => {
      const own = [item.id, `${item.id}:${i + 1}`]
      const found = answered(e.status) && marks ? marks.filter((m) => m.items.some((x) => own.includes(x.replace(PARTLY, '')))) : []
      const whole = found.filter((m) => m.items.some((x) => own.includes(x)))
      const places = [...new Set(found.map((m) => whole.includes(m) ? place(m) : `${place(m)} (in part)`))]
      const status = !answered(e.status) || !marks ? e.status : !found.length ? 'missing' as const : whole.length ? e.status : lower(e.status, 'partial')
      return { canary: e.status, status, places }
    })
    return { id: item.id, title: item.title, heading: item.heading, canary: item.status, status: lower(item.status, combined(elements.map((e) => e.status))), elements }
  })
  // Item 2 is an abstract addressing PRISMA 2020 for Abstracts: it answers no more of it than the abstract's items do.
  const abstract = entries.filter((e) => e.id.startsWith('abstract-'))
  const two = entries.find((e) => e.id === '2')
  if (two && abstract.length) {
    const cap = combined(abstract.map((e) => e.status))
    two.elements = two.elements.map((e) => ({ ...e, status: lower(e.status, cap) }))
    two.status = lower(two.canary, combined(two.elements.map((e) => e.status)))
  }
  return entries
}

const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim()
const statusOf = (e: { canary: PrismaStatus; status: PrismaStatus }) => e.status === e.canary ? e.status : `${e.status} (Canary: ${e.canary})`
/** Where the paper states an entry, element by element; an entry stated whole in one place reads that place once. */
function location(e: PrismaEntry): string {
  const [first] = e.elements
  if (first.places.length && e.elements.every((el) => el.places.join() === first.places.join())) return first.places.join(' and ')
  return e.elements.map((el, i) => {
    const n = e.elements.length > 1 ? `${i + 1}: ` : ''
    if (el.places.length) return `${n}${el.places.join(' and ')}`
    return el.status !== el.canary ? `${n}not found in the paper (Canary: ${el.canary})` : ''
  }).filter(Boolean).join('; ')
}

/** The completed checklist, as the paper ships it. */
function checklistText(paper: Paper, report: Report, entries: PrismaEntry[]): string {
  const lit = paper.state.literature!
  const p = lit.prisma ?? {}
  const main = entries.filter((e) => !e.id.startsWith('abstract-'))
  const abstract = entries.filter((e) => e.id.startsWith('abstract-'))
  return `# PRISMA 2020 checklist

The literature review (targeted) this paper reports: Canary run ${lit.key}, whose checklist was fetched on ${p.fetchedAt?.slice(0, 10) ?? 'an earlier typeset'}.
Question: ${report.question ?? lit.question}

Each status is Canary's: complete, partial, missing or inapplicable. Galley adds where paper.pdf states each element Canary answers, by its section and the page number printed on that page. An element Canary answers that no printed part of the paper states is missing here, with Canary's status beside it; galley never raises a status. Elements are numbered as in Canary's checklist.${p.unavailable ? `\n\n${p.unavailable} The checklist fetched last is used.` : ''}${p.unlocated ? `\n\n${p.unlocated} The entries keep Canary's statuses, without locations.` : ''}

## Main checklist

| Section and topic | Item | Checklist item | Status | Location where the item is reported |
|:---|:---|:---|:---|:---|
${main.map((e) => `| ${cell(e.heading)} | ${e.id} | ${cell(e.title)} | ${statusOf(e)} | ${cell(location(e))} |`).join('\n')}

## PRISMA 2020 for Abstracts

| Item | Checklist item | Status | Location where the item is reported |
|:---|:---|:---|:---|
${abstract.map((e) => `| ${e.id.replace(/^abstract-/, '')} | ${cell(e.title)} | ${statusOf(e)} | ${cell(location(e))} |`).join('\n')}

From PRISMA 2020: ${report.citation ?? 'Page MJ et al. BMJ 2021;372:n71. https://doi.org/10.1136/bmj.n71'}. Licensed under CC BY 4.0: ${report.license ?? 'https://creativecommons.org/licenses/by/4.0/'}.
`
}

/**
 * The checklist completed from the paper typeset in `dir`, written there as prisma-checklist.md: each element Canary
 * answers with the section and page of paper.pdf that states it, read back from paper.typ. False when the paper has none.
 */
export async function completeChecklist(paper: Paper, dir: string): Promise<boolean> {
  const report = checklistApplies(paper) ? savedChecklist(paper) : null
  if (!report) return false
  const lit = paper.state.literature!
  const { unlocated: _, ...kept } = lit.prisma ?? {}
  let marks: Mark[] | null = null
  let unlocated: string | undefined
  try { marks = await readMarks(dir) } catch (error) { unlocated = `The pages of paper.pdf could not be read back from paper.typ: ${(error as Error).message}.` }
  lit.prisma = { ...kept, ...(unlocated ? { unlocated } : {}), entries: completed(report, marks) }
  paper.save()
  writeFileSync(join(dir, 'prisma-checklist.md'), checklistText(paper, report, lit.prisma.entries!))
  return true
}

/** Figures the abstract states in digits, outside its placeholders: none is filled from Canary's record. */
const typedFigures = (abstract: string) => [...new Set((abstract.replace(/\{\{[^}]*\}\}/g, ' ').match(/(?<![\w-])\d[\d,.:/\-–]*%?(?![A-Za-z])/g) ?? []).map((n) => n.replace(/[^\d%]+$/, '')))]

/**
 * The sign-off sheet's part on the PRISMA 2020 checklist: what is unavailable, any figure the abstract states that is
 * not filled from Canary's record, and each entry left missing or partial.
 */
export function checklistSignoff(paper: Paper): string {
  if (!checklistApplies(paper)) return ''
  const p = paper.state.literature!.prisma
  const open = (p?.entries ?? []).filter((e) => e.status === 'missing' || e.status === 'partial')
  // Only an abstract written to PRISMA 2020 for Abstracts has every figure a placeholder; the rule every paper has does not.
  const typed = p?.numbers ? typedFigures(paper.state.frame?.abstract ?? '') : []
  const lines = [
    ...(!p ? ['Not fetched yet: it is fetched from Canary when the paper is typeset.'] : []),
    ...(p?.unavailable ? [`${p.unavailable} ${p.fetchedAt ? `The checklist fetched on ${p.fetchedAt.slice(0, 10)} is used.` : 'The paper ships without one.'}`] : []),
    ...(p?.unlocated ? [`${p.unlocated} Its entries keep Canary's statuses, without locations.`] : []),
    ...(typed.length ? [`The abstract states ${typed.length === 1 ? 'this figure' : 'these figures'} in digits, not from Canary's record: ${typed.join(', ')}. Check each against the record, or write it as its placeholder.`] : []),
    ...open.map((e) => `${e.id} ${e.title}: ${e.status}${e.status === e.canary ? '' : ` (Canary: ${e.canary}; ${e.status === 'missing' ? 'not found in the paper' : 'found in part in the paper'})`}`),
  ]
  return `## PRISMA 2020 checklist${p?.entries ? `: entries missing or partial (${open.length} of ${p.entries.length})` : ''}
${p?.entries ? 'prisma-checklist.md gives where paper.pdf states each entry. Complete each one, or say why it does not apply:\n' : ''}${lines.map((line) => `- ${line}`).join('\n')}

`
}
