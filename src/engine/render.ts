// Rendering: the state becomes a Pandoc manuscript and, through Typst, a PDF,
// plus LaTeX, Word, the editor's document with its notes, the sign-off sheet,
// the production record and a Resolvent evidence package.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { harness } from './analysis.js'
import { claim, finishedPaper, keyFor, ledgerAppendix, serious } from './behaviors/common.js'
import { FINDINGS_PER_READING } from './behaviors/review.js'
import { blockText, type PrintedBlock } from './blocks.js'
import { lightSpecFor, specFor } from './config.js'
import { bareTitle, cleanCsl, completeByTitle, cslForDoi, cslFromWork, titleWords } from './evidence.js'
import { CATEGORIES } from './findings.js'
import { FAMILY_WORDS, type Paper } from './paper.js'
import { LIT_PLACEHOLDERS, modelName, reviewAppendix, reviewFlowTypst, reviewKind, reviewName, reviewRecordNotes, shown, systematicReview, targetedMeaning } from './literature.js'
import { abstractAnswers, checklistSignoff, completeChecklist, PRISMA_PLACEHOLDERS, prismaInline, prismaPart, refreshChecklist, sectionAnswers, titleAnswers } from './prisma.js'
import { declarationsSheet, printedDeclarations } from './review-declarations.js'
import { worldModelOf } from './worldmodel.js'
import { availabilityStatement, datasetSources, describeData } from './materials.js'
import { methodWords, runsOf, sizeOf } from './simulations.js'
import { citable, writeReproduction } from './simulation/index.js'
import { PLACEHOLDERS } from './prompts.js'
import { fillPlaceholders, modelCalls, productionRecord, type Call, type Record_ } from './record.js'
import { software, sourceStatement } from './self.js'
import { recordsKey, studiesAppendix, studiesSignoff } from './studies.js'
import { authorsNamed, authorYear, escapeUnknownCitations, squash } from './text.js'
import type { Annotation, AnnotationAuthor, AnnotationLabel, AnnotationReply } from '../types.js'
import type { AuthorNote, Citation, Claim, Family, Finding, ProofDefect, Section, Work } from './types.js'

function exec(cmd: string, args: string[], cwd: string, warnings?: Set<string>): Promise<string> {
  return new Promise((resolve, reject) => execFile(cmd, args, { cwd, timeout: 300_000, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
    if (error) return reject(new Error(`${cmd} ${args.slice(0, 3).join(' ')}: ${stderr || error.message}`))
    // Pandoc warns, and still succeeds, when it prints a paper without something it holds (a figure it cannot find).
    for (const line of stderr.split('\n')) if (line.startsWith('[WARNING]')) warnings?.add(line.slice('[WARNING]'.length).trim())
    resolve(stdout)
  }))
}

// ---------------------------------------------------------------- references

async function references(paper: Paper): Promise<{ refs: Record<string, unknown>[]; aliases: Map<string, string> }> {
  const seen = new Set<string>()
  const out: Record<string, unknown>[] = []
  // One work found twice (a document from the web and its record in the index, a preprint and its journal version) is
  // listed once: every key it was cited under prints the first entry.
  const aliases = new Map<string, string>()
  const firstBy = new Map<string, string>()
  const add = async (work: Work) => {
    const key = keyFor(paper, work)
    if (seen.has(key)) return
    seen.add(key)
    // A document found on the web is cited as the publication it is, when the index holds one by its exact title:
    // its issuer is not its author, and the day it was read is not when it was published.
    if (work.id.startsWith('web:') && !work.titleChecked) {
      work.titleChecked = true
      if (await completeByTitle(work, true)) delete work.csl
    }
    // A reference that would print as only a title, a year and a link is looked up once by its title.
    if (!work.csl && !work.doi && (!work.authors.length || !work.venue) && !work.titleChecked) {
      work.titleChecked = true
      await completeByTitle(work)
    }
    if (!work.csl && work.doi) {
      const csl = await cslForDoi(work.doi)
      if (csl) work.csl = csl
    }
    const title = titleWords(work.title)
    // A title is one work's only with its first author (or, without one, its year): two works can share a title.
    const by = work.authors[0] ? titleWords(work.authors[0]).at(-1) : work.year
    const ids = [work.doi ? `doi:${work.doi.toLowerCase()}` : '', title.length >= 4 ? `title:${title.join(' ')}|${by ?? ''}` : ''].filter(Boolean)
    const first = ids.map((id) => firstBy.get(id)).find(Boolean)
    if (first) {
      aliases.set(key, first)
      return
    }
    for (const id of ids) firstBy.set(id, key)
    out.push({ ...cleanCsl(work.csl ?? cslFromWork(work)), id: key })
  }
  for (const cite of paper.state.citations.filter((c) => c.status === 'verified')) {
    const work = paper.state.works[cite.workId]
    if (work) await add(work)
  }
  // Every publication a systematic review included is listed in its appendix, and each dataset is cited where it is
  // described, so each one is in the references too.
  // So is every work the text names.
  const datasets = (paper.config.datasets ?? []).flatMap((unit) => Object.values(datasetSources(paper, unit))).map((workId) => ({ workId }))
  for (const { workId } of [...(paper.state.literature?.status === 'done' ? paper.state.literature.included ?? [] : []), ...datasets, ...(paper.state.named ?? [])]) {
    const work = paper.state.works[workId]
    if (work) await add(work)
  }
  paper.save()
  return { refs: out, aliases }
}

// ---------------------------------------------------------------- manuscript

const yamlString = (text: string) => JSON.stringify(text)

function unplacedNames(paper: Paper, known: Set<string>): string[] {
  const keys = [...new Set((paper.state.named ?? []).filter((n) => !n.placed && paper.state.works[n.workId]).map((n) => keyFor(paper, paper.state.works[n.workId])))].filter((key) => known.has(key))
  return keys.length ? [`nocite: ${yamlString(keys.map((key) => `@${key}`).join(', '))}`] : []
}

/** Every pipe table in Markdown has one rule line under its header, and Typst numbers every table, so this counts them. */
export const tablesIn = (markdown: string) => (markdown.match(/^\|(?:\s*:?-+:?\s*\|)+\s*$/gm) ?? []).length

/** Who wrote the seed, as the byline has them: one author or several (possessive: whose machine). */
function theAuthors(paper: Paper, possessive = false): string {
  return authorsNamed(paper.config.authors.length, possessive)
}

/** "A", "A and B", "A, B and C". */
const listed = (items: string[]) => items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0] ?? ''

/** The models some calls ran on, named as a reader knows them, in the order they first answered. */
const namesOf = (calls: Call[]) => [...new Set(calls.map((c) => modelName(c.model)))]

/** The model behind something an agent did: the last call of its family that could have made it, no later than it was made. */
function madeBy(calls: Call[], family: Family, made: (c: Call) => boolean, before?: string): string | undefined {
  return calls.findLast((c) => c.family === family && made(c) && (!before || c.at <= before))?.model
}

/** A model as a reader knows it, or its family where the journal holds no call to name it by. */
const nameOr = (model: string | undefined, family: Family) => model ? modelName(model) : FAMILY_WORDS[family]

/** A call that asked about the finding: its target lists the findings it answered, judged or decided. */
const about = (f: Finding, behavior: string) => (c: Call) => c.behavior === behavior && c.target.split(',').includes(f.id)

/** A finding adjudication settled: the author's fallback for one it could not settle is marked adjudicated too. */
const adjudicated = (f: Finding) => f.status === 'adjudicated' && !!f.adjudication && !f.adjudication.fallback

/** A call that confirmed what a reading found (findings.ts): its target is the reading's, marked as the confirmation. */
const confirming = (c: Call) => c.target.endsWith(':confirm') || c.target.startsWith('confirm-')

/** The reading a confirmation judged: the last call before it of the same behavior, on the target it confirms. */
function readingOf(calls: Call[], c: Call): Call | undefined {
  const target = c.target.endsWith(':confirm') ? c.target.slice(0, -':confirm'.length) : c.target.replace(/^confirm-/, 'reading-')
  return calls.findLast((r) => r.behavior === c.behavior && r.target === target && r.at <= c.at)
}

/** What a call answered, from its record in the calls folder; nothing where that record is gone. */
function answerOf(paper: Paper, c: Call | undefined): any {
  if (!c?.call) return undefined
  try { return JSON.parse(readFileSync(paper.path('calls', c.call), 'utf8')).output } catch { return undefined }
}

/**
 * How the findings the referees raised were confirmed before the author answered them, from the call records: the
 * models that confirmed them, how many went on confirmed, how many went on unconfirmed because no such model was on,
 * and how many the referees reported were dropped unconfirmed (what each confirmed reading reported less what went on
 * from it; null where a reading's record is gone). A finding an earlier engine raised carries no category and was never
 * confirmed: those are given apart, by the round of each.
 */
function refereeConfirmation(paper: Paper, calls: Call[]): { by: string[]; kept: number; unconfirmed: number; dropped: number | null; earlier: number[] } {
  const confirms = calls.filter((c) => c.behavior === 'referee' && confirming(c))
  const readings = new Set(confirms.map((c) => c.target.slice(0, -':confirm'.length)))
  const reading = (f: Finding) => `r${f.round}:${f.seat}`
  const agents = paper.state.findings.filter((f) => f.origin === 'agent')
  const raised = agents.filter((f) => f.category)
  const kept = raised.filter((f) => readings.has(reading(f)))
  let dropped: number | null = 0
  for (const target of readings) {
    const reported = answerOf(paper, calls.findLast((c) => c.behavior === 'referee' && c.target === target))?.findings
    // Of what a reading reports, only the first FINDINGS_PER_READING go on to be confirmed.
    dropped = dropped === null || !Array.isArray(reported) ? null : dropped + Math.max(0, Math.min(reported.length, FINDINGS_PER_READING) - kept.filter((f) => reading(f) === target).length)
  }
  return { by: namesOf(confirms), kept: kept.length, unconfirmed: raised.length - kept.length, dropped, earlier: agents.filter((f) => !f.category).map((f) => f.round) }
}

/**
 * How the family that settled a finding by adjudication stands to the families that raised and answered it. A finding
 * a person raised carries the family that stands in as its referee, as adjudication itself takes it.
 */
function settledBy(f: Finding): 'third' | 'raised' | 'answered' {
  const family = f.adjudication?.family
  if (family === f.family) return 'raised'
  return f.dispositions.some((d) => d.family === family) ? 'answered' : 'third'
}

/** Who settled findings by adjudication: the model of the last adjudication call on each, or the family the finding records when the journal has none. */
function deciders(calls: Call[], findings: Finding[]): string[] {
  return [...new Set(findings.map((f) => nameOr(madeBy(calls, f.adjudication!.family, about(f, 'adjudicate')), f.adjudication!.family)))]
}

/**
 * Who settled some findings by adjudication, group by group: a third model family only where the deciding family
 * neither raised nor answered the finding; otherwise the models that decided, and how they stand to it.
 */
function settlers(calls: Call[], findings: Finding[]): [number, string][] {
  return (['third', 'raised', 'answered'] as const).map((how): [number, string] => {
    const found = findings.filter((f) => settledBy(f) === how)
    return [found.length, how === 'third' ? 'a third model family' : `${listed(deciders(calls, found))}, of the family that ${how} ${found.length === 1 ? 'it' : 'them'}`]
  }).filter(([n]) => n > 0)
}

/**
 * Each check a family made of its own family's work, from the call records: a seat other than the author's judging the
 * author's work (a web search judges nothing, and adjudication is taken finding by finding), the verifier judging
 * passages the checker chose, the checker choosing among directions the challenger proposed, a confirmation by the
 * family whose reading found what it confirmed (a routing can give one family two models), and an adjudication by the
 * family that raised or answered the finding.
 */
function ownWork(paper: Paper, calls: Call[]): string[] {
  const sharing = (judging: (c: Call) => boolean, making: (c: Call) => boolean) => {
    const makers = new Set(calls.filter(making).map((c) => c.family))
    return namesOf(calls.filter((c) => judging(c) && makers.has(c.family)))
  }
  const checks: [string[], (its: string) => string][] = [
    [sharing((c) => c.seat !== 'author' && c.behavior !== 'web-sources' && c.behavior !== 'adjudicate', (c) => c.seat === 'author'), (its) => `judged work ${its} own family wrote`],
    [sharing((c) => c.behavior === 'verify', (c) => c.behavior === 'find-evidence'), (its) => `verified passages ${its} own family chose`],
    [sharing((c) => c.behavior === 'select-direction', (c) => c.behavior === 'reformulate'), (its) => `chose among directions ${its} own family proposed`],
    [namesOf(calls.filter((c) => confirming(c) && readingOf(calls, c)?.family === c.family)), (its) => `confirmed what ${its} own family found`],
    ...(['raised', 'answered'] as const).map((how): [string[], (its: string) => string] => {
      const found = paper.state.findings.filter((f) => adjudicated(f) && settledBy(f) === how)
      return [deciders(calls, found), (its) => `decided findings ${its} own family ${how}`]
    }),
  ]
  return checks.filter(([who]) => who.length).map(([who, what]) => `${listed(who)} ${what(who.length > 1 ? 'their' : 'its')}`)
}

/**
 * The calls that ran on lighter settings: first answers and first verdicts on a family's lighter model and effort
 * rather than its full ones. Only a paper without model routing makes any (Paper.modelFor).
 */
function lighterCalls(paper: Paper, calls: Call[]): Call[] {
  if (paper.config.routing) return []
  const on = (c: Call, spec: { model: string; effort: string }) => c.model === spec.model && c.effort === spec.effort
  return calls.filter((c) => (c.behavior === 'respond' || c.behavior === 'verify-disposition') && on(c, lightSpecFor(paper.config, c.family)) && !on(c, specFor(paper.config, c.family)))
}

/** Who did each part of the work, named by the models its calls ran on: parts the same models did share a sentence, and a part no call did is not stated. */
function whoDid(calls: Call[], parts: [behavior: string, what: string][]): string {
  const said: { who: string; what: string[] }[] = []
  for (const [behavior, what] of parts) {
    const who = listed(namesOf(calls.filter((c) => c.behavior === behavior)))
    if (!who) continue
    const last = said.at(-1)
    if (last?.who === who) last.what.push(what)
    else said.push({ who, what: [what] })
  }
  return said.map(({ who, what }) => ` ${who} ${listed(what)}.`).join('')
}

/**
 * How the manuscript was produced, and its production record. Which model did each part of the work, at what settings,
 * and who checked whom are read from the run's call records, and a safeguard is stated only where they show it held.
 */
export function disclosure(paper: Paper, record: Record_, table = 1): string {
  const calls = modelCalls(paper)
  const of = (behavior: string) => calls.filter((c) => c.behavior === behavior)
  const lit = paper.state.literature?.status === 'done' ? paper.state.literature : null
  const everyCitation = lit ? 'every citation outside the literature review' : 'every citation'
  // A count of the review's record flow may be Canary's words for one it cannot give exactly ("at least 1,142").
  const count = (key: string) => shown(record[key] ?? 0)
  const wm = paper.config.worldModel
  const work = whoDid(calls, [
    ['extract', "extracted the seed's claims"], ['plan', 'planned the argument'], ['draft', 'drafted every section'], ['respond', 'answered the referees'],
    ['find-evidence', wm?.only ? 'selected candidate passages' : 'wrote the literature searches, selected candidate passages'], ['fidelity', 'checked each section against its claims'],
    ['review-idea', 'challenged the idea before drafting'], ['verify', `verified ${everyCitation} against the passage it rests on`],
  ])
  const authorFamilies = new Set(calls.filter((c) => c.seat === 'author').map((c) => c.family))
  // A call that confirmed referee findings is no referee report: it is named below, as the confirmation it was.
  const reports = of('referee').filter((c) => !confirming(c))
  // Each answer is judged by the family that raised the finding, or the stand-in referee of one a person raised.
  const verdicts = of('verify-disposition')
  const byRaiser = verdicts.length > 0 && verdicts.every((c) => c.target.split(',').every((id) => paper.state.findings.find((f) => f.id === id)?.family === c.family))
  const refereeing = reports.length ? ` Referee reports came from ${listed(namesOf(reports))}${reports.some((c) => authorFamilies.has(c.family)) ? '' : ', never from the family that drafted the text'}${byRaiser ? ', and each answer to a material finding was verified by the referee family that raised it' : ''}.` : ''
  // A finding the referees raise goes on to the author only once a model other than the one that raised it confirms it.
  // In a review split by an engine upgrade, the rounds before it confirmed nothing, so their findings are told apart.
  const check = refereeConfirmation(paper, calls)
  const rounds = [...new Set(check.earlier)].sort((a, b) => a - b).map(String)
  const before = check.earlier.length && (check.by.length || check.unconfirmed) ? ` ${check.earlier.length} finding${check.earlier.length === 1 ? '' : 's'} the referees raised in round${rounds.length === 1 ? '' : 's'} ${listed(rounds)}, before the review confirmed findings, went to the author unconfirmed.` : ''
  const unconfirmed = check.unconfirmed ? ` ${check.unconfirmed} finding${check.unconfirmed === 1 ? '' : 's'} the referees raised went to the author unconfirmed: no model other than the referee's and the author's was on to confirm ${check.unconfirmed === 1 ? 'it' : 'them'}.` : ''
  const dropped = check.dropped ? `; ${check.dropped} ${check.kept ? 'more ' : ''}that they reported ${check.dropped === 1 ? 'was' : 'were'} dropped unconfirmed` : ''
  const confirmed = check.by.length ? ` Before it was answered, each ${before || unconfirmed ? 'other ' : ''}finding the referees raised was confirmed by a model other than the one that raised it (${listed(check.by)})${dropped}.` : ''
  // Lighter settings are stated only for the calls that ran on them, and the rest only if the calls show full settings.
  const light = lighterCalls(paper, calls)
  const answers = light.filter((c) => c.behavior === 'respond').length
  const firsts = [answers ? `${answers} that gave first answers` : '', light.length > answers ? `${light.length - answers} that gave first verdicts on ${answers ? 'them' : 'answers'}` : ''].filter(Boolean).join(' and ')
  const rest = calls.filter((c) => ['respond', 'verify-disposition', 'adjudicate'].includes(c.behavior) && !light.includes(c))
  const atFull = rest.length > 0 && rest.every((c) => { const spec = specFor(paper.config, c.family); return c.model === spec.model && c.effort === spec.effort })
  const settled = light.length ? ` Of the calls that answered, judged or decided findings, ${firsts} ran on lighter reasoning settings (${[...new Set(light.map((c) => `${modelName(c.model)} at ${c.effort} effort`))].join(', ')})${atFull ? `, and the other ${rest.length} at full settings` : ''}.` : ''
  // Primary sources from the web, when any is cited.
  // A document from the web that turned out to be a scholarly publication is cited as that publication, not as a web document.
  const web = new Set(paper.state.citations.filter((c) => c.status === 'verified' && c.workId.startsWith('web:') && !paper.state.works[c.workId]?.doi).map((c) => c.workId)).size
  // The search is the web-sources call that is not the checker copying passages from what it found.
  const searchers = namesOf(calls.filter((c) => c.behavior === 'web-sources' && !c.target.endsWith(':passages')))
  const fromWeb = web ? ` Where the scholarly index had no source for a claim, ${searchers.length ? `${listed(searchers)} searched the web for the primary document` : 'the primary document was found on the web'} (the issuer's own rules, standards, specifications or reports); galley fetched and kept a copy of ${web === 1 ? 'the one document cited' : `each of the ${web} documents cited`}, and every citation of ${web === 1 ? 'it' : 'one'} was verified against its passage like any other.` : ''
  const sims = runsOf(paper)
  // A simulation is designed by the simulate behavior, and designed again when a reading of the plan asks for it.
  const designers = namesOf(calls.filter((c) => c.behavior === 'simulate' || (c.behavior === 'plan-review' && c.target.startsWith('simulations-'))))
  const simulated = sims.length ? ` The Monte Carlo simulation${sims.length > 1 ? 's' : ''} (${sims.map((r) => `${r.id}, ${methodWords(r.result.method)} with ${sizeOf(r.result)}, seed ${r.result.provenance.seed}`).join('; ')}) ran on ${theAuthors(paper, true)} machine with galley's simulation engine${designers.length ? `, from a specification ${listed(designers)} wrote` : ''}; every simulated number in the text is filled in from that run at the precision its Monte Carlo error supports, and the evidence package holds each specification with its results, so every number can be reproduced.` : ''
  // Canary can audit a review with the model that carried it out; the statement then says so.
  const sameAudit = !!lit?.models && lit.models.audit === lit.models.research
  const review = lit ? ` The ${reviewName(lit)} ${paper.config.literatureReview === 'load-bearing' ? 'this paper reports' : 'reported in its own section'} was carried out with Canary: ${modelName(lit.models?.research)} planned the search of OpenAlex, screened the candidates, read the full texts and quoted the passages behind each finding, and ${sameAudit ? 'the same model' : modelName(lit.models?.audit)} audited every finding against those passages; the review's citations rest on them.` : ''
  // A paper built on a world model says so, and whether it searched anything else.
  const checker = listed(namesOf(of('find-evidence')))
  const sources = wm
    ? ` Its sources come from the world model "${wm.name}", a Resolvent world model of ${wm.claims.toLocaleString('en-US')} claims resting on the verbatim passages of ${wm.sources.toLocaleString('en-US')} sources${wm.only ? '; no other literature was searched' : ', searched first, and then the literature through Canary over OpenAlex'}. For each claim galley searched the world model's sources${checker ? `, and ${checker} chose the passages, copied verbatim from each source's excerpt` : ''}. Bibliographic records come from the DOI registries.`
    : ' Literature search ran through Canary over OpenAlex; bibliographic records come from the DOI registries.'
  // No model reviewed its own work only if no family judged its own family's work and another model audited the
  // review; otherwise the statement says which checks were not independent.
  const own = ownWork(paper, calls)
  const reviewApart = !lit || (!!lit.models && !sameAudit)
  const safeguard = own.length ? ` Some checks were made by the family whose work they judged: ${own.join('; ')}.`
    : reviewApart ? ' No model reviewed its own work.' : ' Outside the literature review, no model reviewed its own work.'
  return `This manuscript was produced with ${software()} from a seed text written by ${theAuthors(paper)}.${work}${refereeing}${before}${unconfirmed}${confirmed}${settled}${sources}${fromWeb}${review}${simulated}${safeguard} The production journal that accompanies this manuscript records every step, model call, verdict and decision with its time, and the evidence package holds each claim with the verbatim passage and verdict behind every citation. Table ${table} gives the run in numbers.

| Production record | |
|:---|:---|
| Model calls | ${record['run.calls']} (Claude ${record['run.calls_claude']}, GPT ${record['run.calls_gpt']}, Gemini ${record['run.calls_gemini']}) |
| Tokens | ${record['run.tokens_in_m']} M in, ${Number(record['run.tokens_out_k']) >= 1000 ? `${(Number(record['run.tokens_out_k']) / 1000).toFixed(1)} M` : `${record['run.tokens_out_k']} k`} out |
| Claims | ${record['run.claims']} (${record['run.claims_seed']} from the seed, ${Number(record['run.claims_review'] ?? 0) ? `${record['run.claims_review']} from the literature review, ` : ''}${record['run.claims_added']} added; ${record['run.claims_narrowed']} narrowed; ${record['run.claims_unsupported']} stated as hypotheses) |
| Works screened for citations | ${record['run.works_screened']} |
| Claim–source pairs | ${record['run.citations_verified']} verified against the source's passage, ${record['run.citations_rejected']} rejected |
${sims.length ? `| Simulations | ${sims.map((r) => { const noted = r.result.provenance.checks.filter((c) => !c.ok).length; return `${r.id}: ${methodWords(r.result.method)}, ${sizeOf(r.result)}; ${r.result.provenance.ok ? 'every check passed' : `${noted} ${noted === 1 ? 'check' : 'checks'} noted`}` }).join('; ')} |\n` : ''}${lit ? `| ${reviewName(lit).replace(/^\w/, (c) => c.toUpperCase())} | ${count('lit.discovered')} records found, ${count('lit.screened')} screened, ${count('lit.retrieved')} read in full, ${count('lit.reviewed')} included; ${count('lit.findings')} findings, ${count('lit.audited')} audited |\n` : ''}| Referee findings | ${findingsSummary(paper, record, calls, theAuthors(paper))} |
| Verifier calibration | ${record['run.calibration'] === 'none to check' ? 'no verified citations to check' : `${record['run.calibration']} planted defective citations caught${String(record['run.calibration_controls']).endsWith(' of 0') ? '' : `; ${record['run.calibration_controls']} unaltered controls accepted`}`} |

: The production record of this manuscript.
`
}

/**
 * Display equations are numbered in order, and a label the author gave one ({#eq:name}) becomes its number wherever
 * the text refers to it (@eq:name), so no label reaches the page as raw text.
 */
export function numberEquations(texts: string[]): string[] {
  const numbers = new Map<string, number>()
  let n = 0
  const numbered = texts.map((text) => text.replace(/\$\$([\s\S]*?)\$\$([ \t]*\{#eq:([\w:-]+)\})?/g, (_match, body: string, _label: string, name?: string) => {
    n++
    if (name) numbers.set(name, n)
    return `$$${body}$$`
  }))
  return numbered.map((text) => text
    .replace(/\[@eq:([\w:-]+)\]|@eq:([\w:-]+)/g, (match, a?: string, b?: string) => {
      const at = numbers.get((a ?? b)!)
      return at ? `(${at})` : match
    })
    .replace(/[ \t]*\{#eq:[\w:-]+\}/g, ''))
}

/** The systematic review's flow figure, drawn from Canary's counts when the paper is typeset. */
const REVIEW_FLOW = 'figures/review-flow.png'

/**
 * Typst settings both PDFs share: display equations carry their number, a heading never breaks a word across lines,
 * and a table is set a size smaller than the text and may run on to the next page (pandoc puts each table in a figure,
 * which otherwise cannot break, so a long table ran past the foot of the page and over itself).
 */
const TYPST_HEADER = [
  '#set math.equation(numbering: "(1)")',
  '#show heading: set text(hyphenate: false)',
  // A figure or table floats to the top or bottom of a page, so no page is left half empty in front of one, and a
  // table is never split; one too long for a page is let break, with its header repeated (see fitTables).
  '#show figure.where(kind: image): set figure(placement: auto)',
  '#show figure.where(kind: table): set figure(placement: auto)',
  '#show table: set text(size: 9pt)',
  '#show table: set par(justify: false)',
  // A paragraph or caption does not end on a line holding a single word.
  '#set text(costs: (runt: 500%))',
  // A display equation too wide for the column is set smaller until it fits beside its number.
  '#show math.equation.where(block: true): it => layout(size => {',
  '  let w = measure(math.equation(block: false, math.display(it.body))).width',
  '  let room = size.width - 4 * text.size',
  '  if w <= room { it } else { let f = room / w; scale(f * 100%, reflow: true, block(width: size.width / f, it)) }',
  '})',
].join('\n')

const UNITS = 'ns|µs|ms|s|min|h|Hz|kHz|MHz|GHz|mV|V|kV|mA|A|W|kW|MW|GW|Wh|kWh|MWh|J|kJ|K|°C|dB|dBm|B|kB|MB|GB|TB|ppm|%|mm|cm|m|km|g|kg'

/**
 * The text as a typesetter prints it, outside math and code:
 * - Single quotes are curly. Pandoc hands Typst straight quotes, and Typst opens a quote after a full stop or a plus
 *   sign, so "et al.'s" and "RSR++'s" printed with an opening quote. A quote after a space or an opening bracket opens;
 *   any other is an apostrophe or a closing quote. The PDF and Typst are written with pandoc's smart quotes off, so
 *   they stay as written.
 * - A number keeps its unit on the same line (a no-break space, which LaTeX and Word keep too).
 * - A negative number has a minus sign, not a hyphen.
 */
export function printedQuotes(text: string): string {
  const pattern = new RegExp(`(\\$\\$[\\s\\S]*?\\$\\$|\\$[^$\\n]+?\\$|\`[^\`\\n]*\`)|'|(?<=\\d) (?=(?:${UNITS})(?![\\p{L}\\d]))|(?<![\\p{L}\\d\\-–—.,/:])-(?=\\d)`, 'gu')
  return text.replace(pattern, (match: string, kept: string | undefined, at: number) => {
    if (kept) return kept
    if (match === ' ') return '\u00a0'
    // A negative number is printed with a minus sign, as it is in the mathematics beside it.
    if (match === '-') return '−'
    return /[\s([{“"—–/]/.test(text[at - 1] ?? ' ') ? '‘' : '’'
  })
}


/** About how many characters a cell or formula takes when printed: TeX commands and markup take none or one. */
export function printedLength(text: string): number {
  return text
    .replace(/\$([^$]*)\$/g, (_m, tex: string) => tex
      .replace(/\\(?:mathrm|mathbf|mathit|mathsf|mathcal|text|operatorname|overline|underline|hat|bar|tilde|widehat|left|right|bigl|bigr|Bigl|Bigr|big|Big|displaystyle|tfrac|dfrac|frac|quad|qquad)(?![a-zA-Z])/g, '')
      .replace(/\\[,;:! ]/g, '')
      .replace(/\\[a-zA-Z]+/g, 'x')
      .replace(/[{}^_\s&]/g, ''))
    .replace(/\[@[^\]]*\]/g, 'Author 2026')
    .replace(/\*\*|__|`/g, '')
    .trim().length
}


const STATEMENTS = 'Definition|Proposition|Theorem|Lemma|Corollary|Remark|Assumption|Conjecture|Example|Claim'

/**
 * The house conventions a typesetter applies to text drafted section by section:
 * - A numbered statement carries its name inside its bold label, as every other one does: "**Definition 7**
 *   (Concordance)." prints as "**Definition 7 (Concordance).**".
 * - A citation that a preposition makes a noun is the narrative form: "summarized in [@nist]" prints "summarized in
 *   NIST (2026)", not "summarized in (NIST 2026)".
 * - Sized delimiters are paired as \left and \right, which every format sizes to their contents; a size given alone is
 *   dropped. Pandoc draws \big( for Typst as a scaled box, which prints with gaps around it.
 */
export function conventions(text: string): string {
  return text
    .replace(new RegExp(`\\*\\*(${STATEMENTS}) (\\d+(?:\\.\\d+)*)\\*\\*\\s*\\(([^()\\n]{1,80})\\)\\.?`, 'g'), '**$1 $2 ($3).**')
    .replace(/(\b(?:in|by|from|of|following|per|with|than|to)) \[@([\w:.#$%&+?<>~/-]+)\]/g, '$1 @$2')
    .replace(/\$\$[\s\S]*?\$\$|\$[^$\n]+\$/g, (math) => {
      const opens = math.match(/\\(?:big|Big|bigg|Bigg)l(?![a-zA-Z])/g)?.length ?? 0
      const closes = math.match(/\\(?:big|Big|bigg|Bigg)r(?![a-zA-Z])/g)?.length ?? 0
      const paired = opens === closes ? math.replace(/\\(?:big|Big|bigg|Bigg)l(?![a-zA-Z])/g, '\\left').replace(/\\(?:big|Big|bigg|Bigg)r(?![a-zA-Z])/g, '\\right') : math
      return paired.replace(/\\(?:big|Big|bigg|Bigg)[lrm]?(?![a-zA-Z])\s*/g, '')
    })
}

// A table taller than this, as estimated from its cells, breaks across pages instead of floating whole.
const TALL_TABLE_CM = 17

/** How a table is set once a reading finds it does not fit its page, level by level. */
export const TABLE_LEVELS = [{ size: '7.5pt', landscape: false }, { size: '7.5pt', landscape: true }, { size: '6.5pt', landscape: true }] as const
/** The width a figure prints at, at each level, once a reading finds it and its caption do not fit their page. */
export const FIGURE_WIDTHS = ['95%', '80%', '65%', '50%'] as const
/** A table's name for its layout: its header row, which keeps it as tables before it come and go. */
export const tableKey = (header: string) => createHash('sha256').update(squash(header).toLowerCase()).digest('hex').slice(0, 12)

/**
 * Pipe tables as the typesetter should lay them out. Pandoc gives each column the share of the width its dashes have in
 * the separator line, so the dashes are drawn in proportion to what each column holds: a column of symbols stays
 * narrow and the one that explains them gets the room. A table too tall for a page is let break across pages, its
 * header repeated, instead of floating whole (raw Typst around it; the other formats ignore it).
 */
/**
 * How a table's width is shared among its columns, given the printed length of each column's longest cell: each column
 * gets the room that cell needs on one line, at about 95 characters of 9pt text across the page. When they do not all
 * fit, the columns that need less than an even share keep what they need and the others share the rest evenly, so no
 * column is squeezed to a sliver beside one that stands half empty.
 */
export function columnShares(widths: number[]): number[] {
  const LINE = 95
  const need = widths.map((w) => w + 3)
  const room = need.map(() => 0)
  let open = need.map((_, c) => c)
  let left = LINE
  while (open.length) {
    const even = left / open.length
    const fits = open.filter((c) => need[c] <= even)
    if (!fits.length) {
      for (const c of open) room[c] = even
      break
    }
    for (const c of fits) {
      room[c] = need[c]
      left -= need[c]
    }
    open = open.filter((c) => need[c] > even)
  }
  const used = room.reduce((a, b) => a + b, 0)
  return room.map((r) => Math.max(0.08, r / used))
}

export function fitTables(markdown: string, layout: Record<string, number> = {}): string {
  const row = /^\|.*\|\s*$/
  const separator = /^\|(?:\s*:?-+:?\s*\|)+\s*$/
  const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/)
  const lines = markdown.split('\n')
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    if (!(row.test(lines[i]) && separator.test(lines[i + 1] ?? ''))) { out.push(lines[i]); continue }
    let end = i + 2
    while (end < lines.length && row.test(lines[end])) end++
    const rows = [lines[i], ...lines.slice(i + 2, end)].map(cells)
    const aligns = cells(lines[i + 1]).map((a) => a.trim())
    const widths = aligns.map((_, c) => Math.max(4, ...rows.map((r) => printedLength(r[c] ?? ''))))
    const shares = columnShares(widths)
    const dashes = shares.map((share) => Math.max(3, Math.round(share * 60)))
    const rule = `|${aligns.map((a, c) => `${a.startsWith(':') ? ':' : ''}${'-'.repeat(dashes[c])}${a.endsWith(':') ? ':' : ''}`).join('|')}|`
    // Its height: each row as many lines as its fullest cell wraps to, at about 95 characters of 9pt text a line. A
    // row's cells past the header's columns are not printed (pandoc drops them), so they take no room.
    const sum = shares.reduce((a, b) => a + b, 0)
    const height = rows.reduce((h, r) => h + 0.42 * (1 + Math.max(1, ...r.slice(0, shares.length).map((cell, c) => Math.ceil(printedLength(cell) / Math.max(4, 95 * shares[c] / sum))))), 0)
    const table = [lines[i], rule, ...lines.slice(i + 2, end)]
    // A table a reading found did not fit its page is set as its level says: in smaller type, then on a page turned
    // to landscape, then both.
    const level = Math.min(TABLE_LEVELS.length, layout[tableKey(lines[i])] ?? 0)
    const set = level ? TABLE_LEVELS[level - 1] : null
    // The caption, after the table or before it, stays with it.
    let after = end
    while (after < lines.length && !lines[after].trim()) after++
    const captionAfter = /^(?:Table)?:\s/.test(lines[after] ?? '')
    if (height <= TALL_TABLE_CM && !set) {
      out.push(...table)
      i = end - 1
      continue
    }
    let before = out.length
    while (before > 0 && !out[before - 1].trim()) before--
    let start = before
    while (start > 0 && out[start - 1].trim()) start--
    const captionBefore = !captionAfter && /^(?:Table)?:\s/.test(out[start] ?? '')
    const lead = captionBefore ? out.splice(start) : []
    out.push('```{=typst}', ...(set?.landscape ? ['#page(flipped: true)['] : []), '#[', ...(set ? [`#show table: set text(size: ${set.size})`] : []), '#show figure: set figure(placement: none)', '#show figure: set block(breakable: true)', '```', '', ...lead, ...table)
    if (captionAfter) {
      let last = after
      while (last < lines.length && lines[last].trim()) last++
      out.push(...lines.slice(end, last))
      end = last
    }
    out.push('', '```{=typst}', ']', ...(set?.landscape ? [']'] : []), '```')
    i = end - 1
  }
  return out.join('\n')
}

// A display whose formulas, set side by side, print longer than this is set one formula a line.
const WIDE_EQUATION = 60

/** The parts of a formula between separators at the top level, outside every brace. */
function topLevel(tex: string, separator: RegExp): string[] {
  const parts: string[] = []
  let depth = 0
  let from = 0
  for (let at = 0; at < tex.length; at++) {
    const ch = tex[at]
    if (ch === '\\' && (tex[at + 1] === '{' || tex[at + 1] === '}')) { at++; continue }
    if (ch === '{') depth++
    else if (ch === '}') depth--
    else if (depth === 0 && ch === '\\') {
      const m = tex.slice(at).match(separator)
      if (m?.index === 0) {
        parts.push(tex.slice(from, at))
        from = at + m[0].length
        at = from - 1
      }
    }
  }
  parts.push(tex.slice(from))
  return parts
}

const RELATION = /(?<![\\<>!])(?:=|<|>)|\\(?:le|leq|ge|geq|approx|sim|equiv|propto)(?![a-zA-Z])/

/**
 * Two formulas set side by side in one display (`A, \qquad B`) that together print wider than the column are set one
 * above the other, aligned at their first relation, under the display's one number. A part that states no relation
 * (`\qquad \text{for all } i`) stays with the formula before it.
 */
export function splitWideEquations(text: string): string {
  return text.replace(/\$\$([\s\S]+?)\$\$/g, (match, tex: string) => {
    if (/\\begin\{/.test(tex) || printedLength(`$${tex}$`) <= WIDE_EQUATION) return match
    const parts: string[] = []
    for (const part of topLevel(tex, /^\\qquad(?![a-zA-Z])/)) {
      if (parts.length && atTop(part, RELATION) < 0) parts[parts.length - 1] += ` \\qquad ${part.trim()}`
      else parts.push(part.trim())
    }
    if (parts.length < 2) return match
    const aligned = parts.map((part) => {
      const at = atTop(part, RELATION)
      return at > 0 ? `${part.slice(0, at)}&${part.slice(at)}` : `&${part}`
    })
    return `$$\n\\begin{aligned}\n${aligned.join(' \\\\\n')}\n\\end{aligned}\n$$`
  })
}

/** Where the first match of a pattern outside every brace starts, or -1. */
function atTop(tex: string, pattern: RegExp): number {
  let depth = 0
  for (let at = 0; at < tex.length; at++) {
    const ch = tex[at]
    if (ch === '\\' && (tex[at + 1] === '{' || tex[at + 1] === '}')) { at++; continue }
    if (ch === '{') depth++
    else if (ch === '}') depth--
    else if (depth === 0 && tex.slice(at).search(pattern) === 0) return at
  }
  return -1
}


/** Words a title-cased heading keeps in lower case, unless they open it or follow a colon. */
const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'into', 'nor', 'of', 'on', 'or', 'over', 'per', 'the', 'to', 'via', 'vs', 'with'])

/** Whether a paper's section headings are in title case ("Results of the Paired Audit"), not sentence case. */
export function inTitleCase(titles: string[]): boolean {
  const words = titles.flatMap((t) => t.split(/\s+/).slice(1)).filter((w) => /^[A-Za-z]/.test(w) && !SMALL_WORDS.has(w.toLowerCase()))
  return words.length > 0 && words.filter((w) => /^[A-Z]/.test(w)).length / words.length > 0.6
}

/** A heading in title case: each word capitalised but the small ones inside it. */
export function titleCased(title: string): string {
  return title.split(/(\s+)/).map((word, i, all) => {
    const opens = i === 0 || /:$/.test(all[i - 2] ?? '')
    return /^[a-z]/.test(word) && (opens || !SMALL_WORDS.has(word.toLowerCase())) ? word[0].toUpperCase() + word.slice(1) : word
  }).join('')
}

/** Prose never prints as code: a paragraph an edit left starting with spaces starts at the margin; a fenced block keeps its own. */
export function unindent(text: string): string {
  let fenced = false
  const lines = text.split('\n')
  return lines.map((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; return line }
    if (fenced) return line
    if (!line.trim()) return ''
    const opens = i === 0 || !lines[i - 1].trim()
    return opens && /^( {4,}|\t)/.test(line) && !/^\s*([-*+]|\d+[.)])\s/.test(line) ? line.trimStart() : line
  }).join('\n')
}

/**
 * A citation written by hand as a link to its reference ("[Lundstrom et al. 2018](#ref-lundstrom2018fast)") prints as
 * the citation it names when the paper lists that work, and as its words when it does not: never as a link to a label
 * the typeset paper does not have.
 */
export function handLinks(text: string, known: Set<string>): string {
  return text
    .replace(/\(\s*\[([^\]]+)\]\(#ref-([^)\s]+)\)\s*\)/g, (_m, words: string, key: string) => known.has(key) ? `[@${key}]` : `(${words})`)
    .replace(/\[([^\]]+)\]\(#ref-([^)\s]+)\)/g, (_m, words: string, key: string) => known.has(key) ? `@${key}` : words)
}

/**
 * The data and code availability statement, from what accompanies the paper: the data and where they are, the evidence
 * package, the code of each analysis with the software it ran on, and the simulations' reproduction package.
 */
export function availabilityBlock(paper: Paper): PrintedBlock {
  const s = paper.state
  const data = availabilityStatement(paper)
  const subject = s.softwareSubject
  const software = subject && (paper.softwareRole === 'introduction' || s.softwareEvaluation?.instrument?.run.status === 'completed')
    ? { name: subject.name, url: subject.url, commit: subject.commit, role: paper.softwareRole }
    : null
  const revision = software
    ? `${software.role === 'introduction' ? 'The software introduced in this paper is' : 'The study ran'} [${software.name}](${software.url}) at commit \`${software.commit}\`${software.role === 'instrument' ? ' as a research instrument' : ''}. `
    : ''
  const a = s.analysis
  const analyses = a?.mode === 'code' && a.runs ? Object.entries(a.runs).filter(([, run]) => run.ok).map(([id]) => id) : []
  const runs = runsOf(paper)
  const evidence = 'The claims of this manuscript, the evidence each rests on and the verbatim passages of its sources accompany it as a supplementary evidence package.'
  const analysis = analyses.length ? ' The code of each analysis of the data accompanies it as it ran, with the versions of the software it ran on (analysis/: one folder for each analysis, run with `python analysis.py data.json`).' : ''
  const reproduction = runs.length ? ' The simulations can be rerun with the reproduction package that accompanies it (simulation/: `node simulate.mjs --verify`, or index.html in a browser), which checks every number of each run against the value recorded when this manuscript was typeset.' : ''
  return {
    id: 'availability',
    label: 'the data and code availability statement',
    text: `${revision}${data ? `${data} ` : ''}${s.brief?.aboutSystem ? `${sourceStatement()} ` : ''}${evidence}${analysis}${reproduction}`,
    source: {
      data: data || null,
      ...(software ? { softwareRelease: software } : {}),
      ...(s.brief?.aboutSystem ? { software: sourceStatement() } : {}),
      evidencePackage: 'the claims of the manuscript, the evidence each rests on and the verbatim passages of its sources',
      analysis: analyses.length ? { folder: 'analysis/', analyses, run: 'python analysis.py data.json', software: a?.environment ?? null } : null,
      simulation: runs.length ? { folder: 'simulation/', verify: 'node simulate.mjs --verify, or index.html in a browser', runs: runs.map((r) => ({ id: r.id, seed: r.result.provenance.seed })) } : null,
    },
  }
}

/**
 * Whether a text prints anything in the PDF and the Word file: both drop raw LaTeX (a ```{=latex} block, a `…`{=latex}
 * span, an environment or a command outside math and code), so a text of only that prints nothing.
 */
export function printsText(text: string): boolean {
  const left = text.replace(/```\s*\{=(?:latex|tex)\}[\s\S]*?```|`[^`\n]*`\{=(?:latex|tex)\}|(```[\s\S]*?```|`[^`\n]*`|\$\$[\s\S]*?\$\$|\$[^$\n]+\$)|\\begin\{([A-Za-z*]+)\}[\s\S]*?\\end\{\2\}|\\[A-Za-z]+(?:\[[^\]\n]*\])?(?:\{[^{}\n]*\})*/g, (_m, kept?: string) => kept ?? ' ')
  return /[\p{L}\p{N}]/u.test(left)
}

/** The sections the paper prints, in order: a section with no text and no figure prints no heading, a hole in the paper. */
export function printedSections(paper: Paper): Section[] {
  const s = paper.state
  return (s.outline?.sections ?? []).filter((section) => printsText(s.passages[section.id]?.text ?? '') || s.figures.some((f) => f.sectionId === section.id && f.status === 'rendered' && f.file))
}

export async function buildManuscript(paper: Paper): Promise<{ markdown: string; refs: Record<string, unknown>[]; record: Record_ }> {
  const s = paper.state
  const record = productionRecord(paper)
  const { refs, aliases } = await references(paper)
  // Escaped before quoting, so the backslash survives the YAML string.
  const known = new Set(refs.map((r) => String(r.id)))
  // A work listed once is cited by the one key it is listed under.
  const cited = (text: string) => [...aliases].reduce((t, [from, to]) => t.replace(new RegExp(`@${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w:-])`, 'g'), `@${to}`), text)
  const plain = (text: string) => escapeUnknownCitations(printedQuotes(cited(text)), known)
  const title = paper.config.title || s.frame?.title || s.plan?.workingTitle || 'Untitled'
  // A paper never prints a blank for its author to fill: with none set it has no author line, and the sign-off asks for them.
  const authors = paper.config.authors
  const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
  const head = [
    '---',
    `title: ${yamlString(prismaInline(paper, titleAnswers(paper, title), 'Title') + plain(title))}`,
    ...(authors.length ? ['author:'] : []),
    ...authors.map((a) => `  - name: ${yamlString(a.name)}${a.affiliation ? `\n    affiliation: ${yamlString(a.affiliation)}` : ''}${a.email ? `\n    email: ${yamlString(a.email)}` : ''}`),
    `date: ${yamlString(date)}`,
    `abstract: ${yamlString(prismaInline(paper, abstractAnswers(paper, s.frame?.abstract ?? ''), 'Abstract') + plain(fillPlaceholders(s.frame?.abstract ?? '', record).text))}`,
    `keywords: [${(s.frame?.keywords ?? []).map((k) => yamlString(plain(k))).join(', ')}]`,
    'link-citations: true',
    'reference-section-title: References',
    // A work the text names where its words could not be found to cite it is still listed among the references.
    ...unplacedNames(paper, known),
    '---',
  ].join('\n')
  const body: string[] = []
  const unknown: string[] = []
  const sections = printedSections(paper)
  const numbered = numberEquations(sections.map((section) => s.passages[section.id]?.text ?? ''))
  for (const [i, section] of sections.entries()) {
    const filled = fillPlaceholders(numbered[i], record)
    unknown.push(...filled.unknown)
    // The Limitations section prints after the conclusion without a number, so no section's number moves.
    body.push(`# ${section.title}${section.role === 'limitations' ? ' {.unnumbered}' : ''}\n\n${sectionAnswers(paper, section, splitWideEquations(conventions(unindent(filled.text))), numbered[i])}`)
    for (const fig of s.figures.filter((f) => f.sectionId === section.id && f.status === 'rendered' && f.file)) {
      // A caption can state a measured or simulated number, so it is filled like the text it sits in.
      body.push(`![${conventions(fillPlaceholders(fig.caption, record).text).replace(/\n/g, ' ')}](${fig.file}){#fig-${fig.id} width=${FIGURE_WIDTHS[Math.min(FIGURE_WIDTHS.length - 1, s.layout?.figures?.[fig.id] ?? 0)]}}`)
    }
  }
  // Every figure and table of the body is printed before the back matter begins, and the back matter's own stand where
  // they are written: none drifts into the next part, nor into the references.
  body.push('```{=typst}\n#place.flush()\n#show figure: set figure(placement: none)\n```')
  const decl = paper.config.declarations ?? {}
  // The ledger quotes claims as they stand, placeholders included, so it is filled like every other part of the text.
  const appendices: [string, string][] = []
  if (paper.config.ledgerAppendix === true) appendices.push(['Claim ledger', fillPlaceholders(ledgerAppendix(paper), record).text])
  const described = describeData(paper, tablesIn([...body, ...appendices.map(([, text]) => text)].join('\n\n')) + 1)
  if (described) appendices.push(['The data', described])
  const flow = existsSync(paper.path('build', REVIEW_FLOW)) ? REVIEW_FLOW : null
  // The review's flow figure and tables come after every figure and table before them, and are referred to by number.
  const numbers = { figure: body.join('\n\n').match(/\]\([^)]*\)\{#fig-/g)?.length ?? 0, table: tablesIn([...body, ...appendices.map(([, text]) => text)].join('\n\n')) }
  const review = reviewAppendix(paper, (workId) => s.works[workId] ? `[@${keyFor(paper, s.works[workId])}]` : workId, flow, { figure: numbers.figure + 1, table: numbers.table + 1 })
  if (review) appendices.push([`The literature review: ${s.literature?.methods ? 'methods, record flow' : 'protocol, queries'} and included publications`, review])
  // A paper that is the review prints Canary's studies and syntheses, numbered after every table before them, its numbers filled.
  const studied = studiesAppendix(paper, (workId) => s.works[workId] ? `[@${keyFor(paper, s.works[workId])}]` : '', tablesIn([...body, ...appendices.map(([, text]) => text)].join('\n\n')) + 1)
  if (studied) appendices.push(['The literature review: studies, results and syntheses', fillPlaceholders(studied, record).text])
  // The back matter's headings follow the case of the paper's own.
  const heading = (title: string) => inTitleCase(sections.map((sec) => sec.title)) ? titleCased(title) : title
  appendices.forEach(([title, text], i) => body.push(`# ${heading(`Appendix ${String.fromCharCode(65 + i)}: ${title}`)} {.unnumbered}\n\n${text}`))
  body.push(`# ${heading('Use of AI and production record')} {.unnumbered}\n\n${prismaPart(paper, ['8:4', '9:3'], disclosure(paper, record, tablesIn(body.join('\n\n')) + 1))}`)
  // A paper that is the review prints its own declarations beside the others (review-declarations.ts), each with the
  // PRISMA 2020 entry Canary answers from it once it is recorded there (24 to 27).
  const declared = printedDeclarations(paper)
  if (declared.registration) body.push(`# ${heading('Registration and protocol')} {.unnumbered}\n\n${declared.registration}`)
  // What accompanies the paper, unless the authors declared it themselves.
  body.push(`# ${heading('Data and code availability')} {.unnumbered}\n\n${prismaPart(paper, ['27:1', '27:2', '27:3'], [decl.availability || blockText(paper, availabilityBlock(paper)), declared.materials].filter(Boolean).join('\n\n'))}`)
  // A declaration only the author can make is printed once they have made it; until then the sign-off asks for it.
  const interests = [prismaPart(paper, ['26:1'], decl.competing_interests?.trim() ?? ''), declared.interests].filter(Boolean).join('\n\n')
  if (interests) body.push(`# ${heading('Competing interests')} {.unnumbered}\n\n${interests}`)
  const funding = [prismaPart(paper, ['25:1'], decl.funding?.trim() ?? ''), declared.funding].filter(Boolean).join('\n\n')
  if (funding) body.push(`# Funding {.unnumbered}\n\n${funding}`)
  if (decl.acknowledgements?.trim()) body.push(`# Acknowledgements {.unnumbered}\n\n${decl.acknowledgements.trim()}`)
  body.push('# References {.unnumbered}\n\n::: {#refs}\n:::')
  if (unknown.length) paper.note('typeset', `Unknown placeholders left as "[not recorded]": ${[...new Set(unknown)].join(', ')}`)
  const printed = printedQuotes(fitTables(body.join('\n\n'), s.layout?.tables))
  return { markdown: `${head}\n\n${escapeUnknownCitations(handLinks(cited(printed), known), known)}\n`, refs, record }
}

// ---------------------------------------------------------------- editor document and notes

function annotationFor(lines: string[], quote: string, fallbackHeading: string): Annotation['range'] & { snippet: string } {
  const q = quote.trim()
  if (q.length >= 8) {
    for (let i = 0; i < lines.length; i++) {
      const at = lines[i].indexOf(q)
      if (at >= 0) return { start_line: i, start_offset: at, end_line: i, end_offset: at + q.length, snippet: q }
    }
    // Fall back to the first dozen words, which often survive small edits.
    const short = q.split(/\s+/).slice(0, 12).join(' ')
    for (let i = 0; i < lines.length && short.length >= 8; i++) {
      const at = lines[i].indexOf(short)
      if (at >= 0) return { start_line: i, start_offset: at, end_line: i, end_offset: at + short.length, snippet: short }
    }
  }
  const heading = Math.max(0, lines.findIndex((line) => line.replace(/^#+\s*/, '') === fallbackHeading))
  return { start_line: heading, start_offset: 0, end_line: heading, end_offset: lines[heading]?.length ?? 0, snippet: lines[heading] ?? '' }
}

// In the editor every seat is a named colleague: the role, and the model behind it, as the call that made it records.
const TONES: Record<Family, AnnotationAuthor['tone']> = { claude: 'a', gpt: 'b', gemini: 'c' }
const agentAuthor = (name: string, family: Family, model?: string): AnnotationAuthor => ({ name, kind: 'agent', detail: nameOr(model, family), tone: TONES[family] })
const refereeAuthor = (seat: string, family: Family, model?: string) => agentAuthor(`${seat.charAt(0).toUpperCase()}${seat.slice(1)} referee`, family, model)
const ANSWER: Record<string, string> = { fixed: 'Fixed.', rebutted: 'Rebutted.', limitation: 'A limitation, left for you.', needs_evidence: 'Needs evidence.' }
const VERDICT: Record<string, string> = { verified: 'Verified the answer.', disagrees: 'Disagrees.', uncertain: 'Not sure yet.' }
const SETTLED: Record<string, string> = { fixed: 'Fixed', rebutted: 'Rebutted', limitation: 'Limitation', adjudicated: 'Settled', applied: 'Applied', noted: 'Noted', dropped: 'Dropped' }
const later = (iso: string | undefined, ms: number) => new Date((iso ? Date.parse(iso) : Date.now()) + ms).toISOString()
const byTime = (a: AnnotationReply, b: AnnotationReply) => a.created_at.localeCompare(b.created_at)
/** Replies galley did not write: a person's, which are never rewritten. */
const theirOwn = (replies: AnnotationReply[] = []) => replies.filter((r) => !r.id.startsWith('galley-'))

/**
 * A finding's answers as replies in its thread: each answer, the referee's verdict on it, and the adjudicator's
 * decision, each by the model whose call made it. A verdict comes before the next answer, and the author's fallback for
 * a finding adjudication could not settle was made by no call.
 */
function answers(f: Finding, calls: Call[]): AnnotationReply[] {
  const out: AnnotationReply[] = []
  f.dispositions.forEach((d, k) => {
    const lead = ANSWER[d.kind]
    const text = d.text.trim()
    const opens = !!lead && text.toLowerCase().startsWith(lead.slice(0, -1).toLowerCase())
    out.push({ id: `galley-${f.id}-d${k}`, author: agentAuthor('Author', d.family, madeBy(calls, d.family, about(f, 'respond'), d.at)), text: opens ? text.replace(/^([^.]+\.)/, '**$1**') : lead ? `**${lead}** ${text}` : text, created_at: d.at })
    if (d.verification) {
      const model = madeBy(calls, d.verification.family, about(f, 'verify-disposition'), f.dispositions[k + 1]?.at)
      const judge = f.origin === 'human' ? agentAuthor('Referee', d.verification.family, model) : refereeAuthor(f.seat, d.verification.family, model)
      out.push({ id: `galley-${f.id}-v${k}`, author: judge, text: `**${VERDICT[d.verification.outcome] ?? d.verification.outcome}** ${d.verification.reason}`, created_at: later(d.at, 1) })
    }
  })
  if (f.adjudication) out.push({ id: `galley-${f.id}-adj`, author: agentAuthor('Adjudicator', f.adjudication.family, f.adjudication.fallback ? undefined : madeBy(calls, f.adjudication.family, about(f, 'adjudicate'))), text: f.adjudication.decision, created_at: later(f.dispositions.at(-1)?.at ?? f.at, 2) })
  return out
}

/** What the agents answered to a person's replies in a thread. */
function childAnswers(paper: Paper, parentId: string): AnnotationReply[] {
  const calls = modelCalls(paper)
  return paper.state.findings.filter((c) => c.parent === parentId).flatMap((c) => answers(c, calls))
}

/** A finding settled as a limitation: never written into the paper, it stays beside the text for the authors. */
const leftForAuthors = (f: Finding) => f.status === 'limitation' || (f.status === 'adjudicated' && !!f.adjudication?.decision.startsWith('limitation'))

function findingLabels(paper: Paper, f: Finding, resolved: boolean): AnnotationLabel[] {
  const waiting = (paper.state.proposals ?? []).some((p) => p.findingId === f.id && p.state === 'pending')
  const labels: AnnotationLabel[] = [f.severity === 'critical' ? { text: f.severity, tone: 'failed' } : { text: f.severity }]
  if (leftForAuthors(f)) labels.push({ text: 'limitation · for you', tone: 'attention' })
  else if (waiting) labels.push({ text: 'change waits for you', tone: 'attention' })
  else if (resolved) labels.push({ text: SETTLED[f.status] ?? f.status, tone: 'done' })
  else if (f.assignee !== 'agents') labels.push({ text: 'needs you', tone: 'attention' })
  else labels.push({ text: f.dispositions.length ? 'answered' : 'open' })
  return labels
}

/** A referee's finding as a thread: the question opens it, every answer follows, and a person's replies keep their place. */
function findingThread(paper: Paper, f: Finding, lines: string[], fallbackHeading: string, existing: Annotation | undefined): Annotation {
  const waiting = (paper.state.proposals ?? []).some((p) => p.findingId === f.id && p.state === 'pending')
  // A limitation stays open beside the text until a person resolves it there.
  const resolved = leftForAuthors(f) ? !!existing?.resolved : !!SETTLED[f.status] && !waiting
  // A note the editor has placed keeps its place: the editor re-finds passages as the text changes.
  const place = existing
    ? { range: existing.range, snippet: existing.snippet }
    : (({ snippet, ...range }) => ({ range, snippet }))(annotationFor(lines, f.quote, fallbackHeading))
  // Findings from older runs carry no time of their own: the first answer bounds it.
  const at = existing?.created_at ?? f.at ?? (f.dispositions[0] ? later(f.dispositions[0].at, -60_000) : new Date().toISOString())
  const calls = modelCalls(paper)
  const replies = [...answers(f, calls), ...childAnswers(paper, f.id), ...theirOwn(existing?.replies)].sort(byTime)
  const note: Annotation = {
    id: `galley-${f.id}`, ...place,
    comment: f.alternatives ? `${f.question}\n\n${f.alternatives}` : f.question,
    created_at: at, updated_at: replies.at(-1)?.created_at ?? at,
    // The referee's report of the round raised the finding.
    author: refereeAuthor(f.seat, f.family, madeBy(calls, f.family, (c) => c.behavior === 'referee' && c.target === `r${f.round}:${f.seat}`)),
    labels: findingLabels(paper, f, resolved),
  }
  if (replies.length) note.replies = replies
  if (resolved) note.resolved = true
  return note
}

const NOTE_KIND: Record<AuthorNote['kind'], string> = { unverified: 'no verified source', limitation: 'limitation', caution: 'caution' }
// A note galley wrote itself, from a record, is galley's, as the live view names it: no seat or model made it.
const GALLEY_AUTHOR: AnnotationAuthor = { name: 'Galley', kind: 'agent' }

/** A note an agent left for the authors: a comment beside the passage it concerns, never printed, theirs to resolve. */
function authorNoteThread(paper: Paper, n: AuthorNote, lines: string[], fallbackHeading: string, existing: Annotation | undefined): Annotation {
  const place = existing
    ? { range: existing.range, snippet: existing.snippet }
    : (({ snippet, ...range }) => ({ range, snippet }))(annotationFor(lines, n.quote, fallbackHeading))
  const replies = [...theirOwn(existing?.replies), ...childAnswers(paper, `note-${n.id}`)].sort(byTime)
  const note: Annotation = {
    id: `galley-note-${n.id}`, ...place, comment: n.text, created_at: n.at, updated_at: replies.at(-1)?.created_at ?? n.at,
    author: n.seat === 'galley' || !n.family ? GALLEY_AUTHOR
      : agentAuthor(`${n.seat.charAt(0).toUpperCase()}${n.seat.slice(1)}`, n.family, madeBy(modelCalls(paper), n.family, (c) => c.behavior === n.behavior && c.seat === n.seat, n.at)),
    labels: [{ text: NOTE_KIND[n.kind], tone: 'attention' }],
  }
  if (replies.length) note.replies = replies
  if (existing?.resolved) note.resolved = true
  return note
}

/** A person's own note, with what the agents answered. Its words, place and resolution stay theirs. */
function withAnswers(paper: Paper, note: Annotation): Annotation {
  const own = paper.state.findings.find((f) => f.id === `H-${note.id}`)
  const replies = [...theirOwn(note.replies), ...(own ? answers(own, modelCalls(paper)) : []), ...childAnswers(paper, `H-${note.id}`)].sort(byTime)
  const out: Annotation = { ...note }
  delete out.replies
  delete out.labels
  if (replies.length) out.replies = replies
  if (own) {
    out.labels = [own.assignee === 'humans' ? { text: 'yours' }
      : SETTLED[own.status] ? { text: 'answered', tone: 'done' }
      : own.assignee === 'both' ? { text: 'agents propose, you decide' } : { text: 'with the agents' }]
  }
  return out
}

// The document the project started from keeps its exact name; a project from the command line gets its folder's.
const editorSlug = (paper: Paper) => paper.config.editorDoc || paper.state.slug.toLowerCase().replace(/[^a-z0-9-]+/g, '-')
/** The editor's own document folder, the one `npm run dev` lists, so every paper's manuscript shows up there. */
const EDITOR_DOCUMENTS = resolve(process.env.GALLEY_DIR || join(dirname(fileURLToPath(import.meta.url)), '..', '..', '.galley-data'))
export const editorDir = (paper: Paper) => paper.config.editorDir || EDITOR_DOCUMENTS
// In the editor the title is #, sections are ##, and a section's own subheadings sit one level lower.
const demote = (text: string) => text.replace(/^(#{1,5}) /gm, '#$1 ')
const promote = (text: string) => text.replace(/^#(#{1,5}) /gm, '$1 ')

/** Writes a file even where a stale link stands in its place: a link whose target is gone gives way to the file. */
export function writeReplacing(path: string, text: string): void {
  try { if (lstatSync(path).isSymbolicLink() && !existsSync(path)) unlinkSync(path) } catch { /* nothing there yet */ }
  writeFileSync(path, text)
}

/** The editor shows the manuscript's source: what a person changes there is what the paper says. */
/** The editor's copy of the paper as it stands: the title from the start, sections once outlined, each section's text once someone has written it. */
function editorCopy(paper: Paper): { text: string, base: Record<string, string> } {
  const s = paper.state
  const title = paper.config.title || s.titleByHuman || s.frame?.title || s.plan?.workingTitle || 'Untitled paper'
  const base: Record<string, string> = { title, abstract: s.frame?.abstract ?? '' }
  const blocks = [`# ${title}`]
  if (s.frame) blocks.push(`## Abstract\n\n${base.abstract}`)
  for (const section of s.outline?.sections ?? []) {
    const passage = s.passages[section.id]?.text ?? ''
    base[section.id] = passage
    blocks.push(passage ? `## ${section.title}\n\n${demote(passage)}` : `## ${section.title}`)
  }
  return { text: blocks.join('\n\n') + '\n', base }
}

const fileText = (path: string): string | null => { try { return readFileSync(path, 'utf8') } catch { return null } }

/**
 * An editor file's entries (its notes, or its proposed changes). One that cannot be read, such as a file cut short,
 * holds none, so the paper goes on; it is kept beside the run as it was, for a person to look at.
 */
function sidecarEntries<T>(paper: Paper, path: string, json: string, key: 'annotations' | 'proposals'): T[] {
  try {
    const entries = JSON.parse(json)?.[key]
    return Array.isArray(entries) ? entries : []
  } catch {
    const kept = paper.path(`unreadable.${basename(path)}`)
    if (fileText(kept) !== json) {
      writeFileSync(kept, json)
      paper.note('editor', `The editor's ${basename(path)} could not be read, so it was taken as empty; it is kept as it was beside the run, as ${basename(kept)}.`)
    }
    return []
  }
}
const touchedWithin = (path: string, ms: number) => { try { return Date.now() - statSync(path).mtimeMs < ms } catch { return false } }
const digest = (text: string | null) => (text === null ? '' : createHash('sha256').update(text).digest('hex'))

/**
 * Write the editor's copy and its notes. `seen` is what the files held when
 * galley last read them: if a person saved since, that file is left alone
 * now, and the next pass takes their change in first.
 */
function writeEditorDocument(paper: Paper, seen?: { doc: string | null, notes: string | null }): void {
  const s = paper.state
  const dir = editorDir(paper)
  mkdirSync(dir, { recursive: true })
  const docPath = join(dir, `${editorSlug(paper)}.md`)
  const notesPath = join(dir, `${editorSlug(paper)}.annotations.json`)
  const { text, base } = editorCopy(paper)
  const docOnDisk = fileText(docPath)
  if (seen && docOnDisk !== seen.doc) return
  if (docOnDisk !== text) writeReplacing(docPath, text)
  s.editorBase = base
  const notesOnDisk = fileText(notesPath)
  let notes = notesOnDisk
  if (!seen || notesOnDisk === seen.notes) {
    const existing = notesOnDisk ? sidecarEntries<Annotation>(paper, notesPath, notesOnDisk, 'annotations') : []
    const placed = new Map(existing.map((a) => [a.id, a]))
    const lines = text.split('\n')
    const human = existing.filter((a) => !a.id.startsWith('galley-')).map((a) => withAnswers(paper, a))
    const heading = (sectionId: string | null | undefined) => s.outline?.sections.find((sec) => sec.id === sectionId)?.title ?? base.title
    // Every finding is a thread but a minor one a referee's own edit fixed in place: one whose edit did not fit is
    // answered like any other, and shows as its answers leave it.
    const ours = s.findings
      .filter((f) => f.origin === 'agent' && !f.parent && !(f.severity === 'minor' && f.status === 'applied'))
      .map((f) => findingThread(paper, f, lines, heading(f.sectionId), placed.get(`galley-${f.id}`)))
    // The caution the agents keep out of the paper, beside the words it concerns.
    const cautions = (s.authorNotes ?? []).map((n) => authorNoteThread(paper, n, lines, heading(n.sectionId), placed.get(`galley-note-${n.id}`)))
    notes = JSON.stringify({ annotations: [...human, ...ours, ...cautions] }, null, 2)
    if (notes !== notesOnDisk) writeReplacing(notesPath, notes)
    s.editorResolved = ours.filter((a) => a.resolved).map((a) => a.id)
  }
  s.editorWritten = { doc: digest(text), notes: digest(notes) }
  paper.save()
  const proposalsPath = join(dir, `${editorSlug(paper)}.proposals.json`)
  const proposals = JSON.stringify({ proposals: (s.proposals ?? []).filter((p) => p.state === 'pending') }, null, 2)
  if (fileText(proposalsPath) !== proposals) writeReplacing(proposalsPath, proposals)
}

// A note half typed is not yet a note: galley reads a person's changes once they pause.
const PAUSE_MS = 4_000

const thousands = (n: number) => n.toLocaleString('en-US')

/**
 * A work as the brief names it: its authors and year from its record, or else from the citation data it came with (a
 * deposited dataset has them only there), and its title without a footnote mark.
 */
function asNamed(w: Work): Work {
  const csl = w.csl ?? {}
  const people = Array.isArray(csl.author) ? csl.author as { given?: string; family?: string; literal?: string }[] : []
  const authors = w.authors.length ? w.authors : people.map((p) => p.literal ?? [p.given, p.family].filter(Boolean).join(' '))
  const issued = Number((csl.issued as { 'date-parts'?: unknown[][] } | undefined)?.['date-parts']?.[0]?.[0])
  // A name a registry wrote family first ("Liu, Fangcheng") reads given name first, like the rest.
  const givenFirst = (name: string) => name.replace(/^([^,]+),\s*(?!(?:Jr|Sr|II|III|IV)\.?$)([^,]+)$/, '$2 $1')
  return { ...w, authors: authors.map((a) => givenFirst(a.replace(/\s+/g, ' ').trim())).filter(Boolean), year: w.year ?? (Number.isInteger(issued) ? issued : null), title: bareTitle(w.title) }
}

/** How the brief cites a work in its text: author and year, or a work without authors by the start of its title. */
function citeName(w: Work): string {
  if (w.authors.length) return authorYear(w)
  const words = w.title.split(/\s+/)
  return `${words.slice(0, 4).join(' ')}${words.length > 4 ? '…' : ''} ${w.year ?? 'n.d.'}`
}

/** A work named in the sentence itself, as its subject or object: "Xu et al. (2025) report…". */
function narrativeName(w: Work): string {
  const cited = citeName(w)
  const year = String(w.year ?? 'n.d.')
  return cited.endsWith(` ${year}`) ? `${cited.slice(0, -year.length - 1)} (${year})` : cited
}

/** A DOI as a registry holds it, whatever link or prefix a source wrote it with. */
const bareDoi = (doi: string | null | undefined) => doi?.trim().replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/i, '') || null

/**
 * A clause the model wrote as a sentence, made to read on after "that": its first letter lowered, unless its first
 * word is a name or an acronym, which the brief also writes with a capital where no sentence starts.
 */
function continuing(clause: string, context: string): string {
  const word = clause.match(/^(?:A(?= )|\p{Lu}\p{Ll}+(?![\p{L}\p{N}]))/u)?.[0]
  if (!word || word !== 'A' && new RegExp(`[\\p{Ll}\\p{N},;:]\\s+${word}(?![\\p{L}\\p{N}])`, 'u').test(context)) return clause
  return clause[0].toLowerCase() + clause.slice(1)
}

/** The authors as a list of sources names them: up to three in full, more as the first and et al. */
function sourceAuthors(authors: string[]): string {
  if (authors.length > 3) return `${authors[0]} et al.`
  return authors.length === 3 ? `${authors[0]}, ${authors[1]} and ${authors[2]}` : authors.join(' and ')
}

/** The thesis as a brief: the thesis, how it stands to the field, what it holds under, depends on and opens, and its test. */
export function thesisMarkdown(paper: Paper): string {
  const s = paper.state
  const t = s.thesis
  if (!t) return ''
  const byKey = new Map(Object.values(s.works).filter((w) => w.bibKey).map((w) => [w.bibKey!, asNamed(w)]))
  const used = new Set<string>()
  const escaped = (key: string) => key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // Sources cited after a sentence, less any the sentence already cites in its text: each is cited once.
  const cite = (keys: string[], text = '') => {
    const works = keys.filter((k) => !new RegExp(`@?\\b${escaped(k)}\\b`).test(text)).map((k) => byKey.get(k)).filter((w): w is Work => !!w)
    works.forEach((w) => used.add(w.bibKey!))
    return works.length ? ` (${works.map(citeName).join('; ')})` : ''
  }
  // A source cited inside the text, as @key or a bare key, reads as its authors and year, like those cited by key:
  // within parentheses as "(Xu et al. 2025)", in the sentence itself as "Xu et al. (2025)".
  const keys = [...byKey.keys()].sort((a, b) => b.length - a.length).map(escaped)
  const keyed = keys.length ? new RegExp(`@?\\b(${keys.join('|')})\\b`, 'g') : null
  const prose = (text: string) => !keyed ? text : text.replace(keyed, (match: string, key: string, at: number, whole: string) => {
    used.add(key)
    const before = whole.slice(0, at)
    const inside = before.lastIndexOf('(') > before.lastIndexOf(')') && /^[^()]*\)/.test(whole.slice(at + match.length))
    return inside ? citeName(byKey.get(key)!) : narrativeName(byKey.get(key)!)
  })
  const context = [t.statement, t.relation, t.sharedAssumption, t.setAside, ...t.positions.flatMap((p) => [p.holds, p.restsOn])].join(' ')
  const source = (w: Work) => {
    const title = `${w.title}${/[.?!]$/.test(w.title) ? '' : '.'}`
    const head = w.authors.length ? `${sourceAuthors(w.authors)} (${w.year ?? 'n.d.'}). ${title}` : `${title} (${w.year ?? 'n.d.'}).`
    const doi = bareDoi(w.doi)
    return `- ${head}${w.venue ? ` ${w.venue}.` : ''}${doi ? ` https://doi.org/${doi}` : ''}`
  }
  const stance = ({ extend: 'Extend: it builds on what the field holds.', contest: 'Contest: it goes against what the field holds.', reframe: 'Reframe: it goes beyond what the field holds, onto another axis.' } as const)[t.stance]
  const status = { given: 'given by the seed', assumed: 'assumed', supported: 'supported', unknown: 'not yet known' } as const
  const authors = paper.config.authors.map((a) => a.affiliation ? `${a.name}, ${a.affiliation}` : a.name).join('; ')
  const date = new Date(s.thesis?.test ? Date.now() : Date.parse(s.createdAt)).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
  const lit = s.literature?.status === 'done' ? s.literature : null
  const test = t.test
  const parts = [
    // A title the person set stands over the one the thesis was given.
    `# ${paper.config.title || prose(t.title) || 'Thesis'}`,
    [authors, date].filter(Boolean).join(' · '),
    `**Thesis.** ${prose(t.statement)}`,
    `**Stance.** ${stance}`,
    `## How it stands to the field\n\n${prose(t.relation)}`,
    t.positions.length ? `The positions that draw most of the work on this subject:\n\n${t.positions.map((p) => `- **${p.name}.** ${prose(p.holds)} It rests on the assumption that ${prose(continuing(p.restsOn.replace(/\.$/, ''), context))}${cite(p.sources, `${p.holds} ${p.restsOn}`)}.`).join('\n')}` : '',
    t.sharedAssumption ? `What every position takes for granted: ${prose(t.sharedAssumption)}` : '',
    t.setAside ? `The first idea, set aside: ${prose(t.setAside)}` : '',
    t.conditions.length ? `## What it holds under\n\n${t.conditions.map((c) => `- ${prose(c.statement.replace(/\.$/, ''))}${cite(c.sources, c.statement)}. *${status[c.status]}*`).join('\n')}` : '',
    t.dependsOn.length ? `## What it depends on\n\n${t.dependsOn.map((d) => `- ${prose(d)}`).join('\n')}` : '',
    t.decides ? `## What would decide it\n\n${prose(t.decides)}` : '',
    t.opens ? `## What it opens\n\n${prose(t.opens)}` : '',
    t.residue ? `## What it leaves open\n\n${prose(t.residue)}` : '',
    test ? [
      '## Tested against the literature',
      test.passes ? 'It meets the test for its stance.' : 'It does not yet meet the test for its stance.',
      test.objections.length ? test.objections.map((o) => `- ${prose(o)}`).join('\n') : '',
      // What its novelty was checked against: the nearest work a search found, and what the thesis claims that it does not.
      test.closest?.length ? `The closest work the search found, and how the thesis differs from it:\n\n${test.closest.map((c) => `- ${c.title} (${c.year ?? 'n.d.'}). ${prose(c.differs)}${bareDoi(c.doi) ? ` https://doi.org/${bareDoi(c.doi)}` : ''}`).join('\n')}`
        : test.searched === 0 ? 'The search for work already stating it found none to compare.'
          : test.searched === null ? 'No search for work already stating it ran.' : '',
      test.already.length ? `Already stated in: ${test.already.join('; ')}.` : '',
      test.revisedFrom ? `The thesis was formulated again after a first test. It first read: ${prose(test.revisedFrom)}` : '',
    ].filter(Boolean).join('\n\n') : paper.config.off.includes('test-thesis') ? '## Tested against the literature\n\nThe test was turned off for this run, so the thesis was not tested.' : '',
    lit ? `## The literature it draws on\n\nA literature review run with Canary on ${lit.searchedOn} asked: "${lit.question}" Of ${shown(lit.counts?.discovered ?? 0)} records found, ${shown(lit.counts?.screened ?? 0)} were screened, ${shown(lit.counts?.retrieved ?? 0)} read in full and ${shown(lit.counts?.reviewed ?? 0)} included. It is ${reviewKind(lit)}.` : '',
    used.size ? `## Sources\n\n${[...used].map((k) => source(byKey.get(k)!)).join('\n')}` : '',
  ]
  return `${parts.filter(Boolean).join('\n\n')}\n`
}

/** Writes the brief beside the run (Markdown and PDF) and into the document the run started from; true once its PDF is made. */
export async function writeThesisBrief(paper: Paper): Promise<boolean> {
  const markdown = thesisMarkdown(paper)
  const out = paper.path('out')
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'thesis.md'), markdown)
  writeThesisToEditor(paper, markdown)
  try {
    await exec('pandoc', ['thesis.md', '-f', 'markdown-citations', '-o', 'thesis.pdf', '--pdf-engine=typst', '-V', 'papersize=a4', '-V', 'fontsize=10.5pt', '-V', `header-includes=${TYPST_HEADER}`], out)
    return true
  } catch (error) {
    paper.note('thesis-brief', `The brief's PDF was not made: ${(error as Error).message.slice(0, 200)}`)
    return false
  }
}

/**
 * The document the run started from becomes the brief, as a paper's document becomes the paper. Each brief is written
 * there once: from then on the document is the person's, and a brief that replaces a document they changed keeps
 * their version beside the run.
 */
function writeThesisToEditor(paper: Paper, markdown: string): void {
  const s = paper.state
  if (!markdown || digest(markdown) === s.editorWritten?.doc) return
  const dir = editorDir(paper)
  mkdirSync(dir, { recursive: true })
  const docPath = join(dir, `${editorSlug(paper)}.md`)
  const held = fileText(docPath)
  if (held?.trim() && ![markdown, s.seed.text].some((text) => squash(text) === squash(held)) && digest(held) !== s.editorWritten?.doc) {
    writeFileSync(paper.path('document.before-brief.md'), held)
    paper.note('thesis-brief', 'The brief replaced a document you had changed; your version is kept beside the run as document.before-brief.md.')
  }
  keepSeedThreads(paper)
  if (held !== markdown) writeReplacing(docPath, markdown)
  s.editorWritten = { doc: digest(markdown), notes: s.editorWritten?.notes ?? '' }
}

/**
 * On galley's first write the document still holds the seed: its notes and proposals belong to the seed, so they move
 * into the project with it, and the first write carries only its own threads.
 */
function keepSeedThreads(paper: Paper): void {
  if (paper.state.editorWritten) return
  const dir = editorDir(paper)
  for (const [file, kept] of [[join(dir, `${editorSlug(paper)}.annotations.json`), 'seed.annotations.json'], [join(dir, `${editorSlug(paper)}.proposals.json`), 'seed.proposals.json']] as const) {
    const held = fileText(file)
    if (held === null) continue
    writeFileSync(paper.path(kept), held)
    rmSync(file, { force: true })
  }
}

/**
 * Keep the editor's copy in step with the paper, while it is being written:
 * take in what a person changed there (edits, notes, replies, decisions on
 * proposed changes), then write what the paper now says.
 */
export function syncEditor(paper: Paper): { edits: string[], notes: number, decisions: number } {
  const s = paper.state
  const dir = editorDir(paper)
  const docPath = join(dir, `${editorSlug(paper)}.md`)
  const notesPath = join(dir, `${editorSlug(paper)}.annotations.json`)
  // A thesis run leaves the document, and the seed's notes, as they are until the brief is ready; then the brief is
  // written there once, and the document is the person's again.
  if (paper.config.mode === 'thesis') {
    if (s.outcome === 'thesis_ready') writeThesisToEditor(paper, fileText(paper.path('out', 'thesis.md')) ?? '')
    return { edits: [], notes: 0, decisions: 0 }
  }
  keepSeedThreads(paper)
  const seen = { doc: fileText(docPath), notes: fileText(notesPath) }
  const docChanged = seen.doc !== null && digest(seen.doc) !== s.editorWritten?.doc
  const notesChanged = seen.notes !== null && digest(seen.notes) !== s.editorWritten?.notes
  if ((docChanged && touchedWithin(docPath, PAUSE_MS)) || (notesChanged && touchedWithin(notesPath, PAUSE_MS))) return { edits: [], notes: 0, decisions: 0 }
  const decisions = importProposalDecisions(paper)
  const edits = docChanged ? importEditorEdits(paper, seen.doc!) : []
  const notes = seen.notes !== null ? importHumanNotes(paper, seen.notes) : 0
  writeEditorDocument(paper, seen)
  return { edits, notes, decisions }
}

/** Accept and Decline from the editor: an accepted change is already in the text; a declined one is closed. */
export function importProposalDecisions(paper: Paper): number {
  const s = paper.state
  const path = join(editorDir(paper), `${editorSlug(paper)}.proposals.json`)
  if (!existsSync(path) || !s.proposals?.length) return 0
  const decided = sidecarEntries<{ id: string; state: string }>(paper, path, readFileSync(path, 'utf8'), 'proposals')
  let n = 0
  for (const d of decided) {
    const p = s.proposals.find((x) => x.id === d.id)
    if (!p || p.state !== 'pending' || (d.state !== 'accepted' && d.state !== 'declined')) continue
    p.state = d.state
    n++
    const f = s.findings.find((x) => x.id === p.findingId)
    if (!f) continue
    const pending = s.proposals.filter((x) => x.findingId === f.id && x.state === 'pending')
    if (pending.length) continue
    const accepted = s.proposals.filter((x) => x.findingId === f.id && x.state === 'accepted')
    if (accepted.length) {
      f.dispositions.at(-1)?.edits.push(...accepted.map((x) => ({ old: x.old, new: x.new })))
      f.status = 'fixed'
      f.assignee = 'agents'
    } else {
      // Declining every change proposed for a finding is the person's decision: it is theirs, and settled.
      f.status = 'noted'
      f.assignee = 'humans'
      paper.note('proposals', `You declined the changes proposed for ${f.id} (${f.question}).`)
    }
  }
  if (n) paper.save()
  return n
}

/** Text a person changed in the editor since galley last wrote it becomes their revision of the paper. */
export function importEditorEdits(paper: Paper, text?: string): string[] {
  const s = paper.state
  if (text === undefined) {
    const path = join(editorDir(paper), `${editorSlug(paper)}.md`)
    if (!existsSync(path)) return []
    text = readFileSync(path, 'utf8')
  }
  if (!s.editorBase) return []
  const author = paper.config.authors[0]?.name ?? 'the author'
  const changed: string[] = []
  const titleLine = text.match(/^# (.+)$/m)?.[1]?.trim()
  if (titleLine && titleLine !== s.editorBase.title) {
    s.titleByHuman = titleLine
    if (s.frame) s.frame.title = titleLine
    changed.push('title')
  }
  const blocks = text.split(/^## /m).slice(1).map((block) => {
    const newline = block.indexOf('\n')
    return newline < 0 ? { heading: block.trim(), body: '' } : { heading: block.slice(0, newline).trim(), body: block.slice(newline + 1).trim() }
  })
  const abstract = blocks.find((b) => b.heading === 'Abstract')
  if (abstract && s.frame && abstract.body !== s.editorBase.abstract.trim()) { s.frame.abstract = abstract.body; changed.push('abstract') }
  const rest = blocks.filter((b) => b !== abstract)
  const titles = new Set(s.outline?.sections.map((section) => section.title))
  s.outline?.sections.forEach((section, i) => {
    // A section's block is the one under its heading, or else the one in its place whose heading a person reworded: never
    // one under another section's heading, which is that section's (a section removed above it moves it into this place).
    const block = rest.find((b) => b.heading === section.title) ?? (rest[i] && !titles.has(rest[i].heading) ? rest[i] : undefined)
    if (!block) return
    const body = promote(block.body)
    if (body === (s.editorBase![section.id] ?? '').trim()) return
    if (s.passages[section.id]) setPassageText(paper, section.id, body, author)
    else if (body) {
      // A section a person writes before the Author reaches it is theirs: the Author drafts only sections no one has written.
      s.passages[section.id] = { sectionId: section.id, text: body, revisions: [{ at: new Date().toISOString(), text: body, by: { kind: 'human', name: author }, reason: 'written in the editor' }], checked: 'unchecked' }
    } else return
    changed.push(section.id)
  })
  if (changed.length) {
    // A paper marked ready was ready as it then stood. A person's change makes a new revision, and the paper is marked
    // again only once that revision is typeset and read as a reader sees it.
    const reopened = finishedPaper(s.outcome) ? s.outcome : undefined
    if (reopened) delete s.outcome
    paper.journal({ event: 'human_edits', sections: changed, ...(reopened ? { reopened } : {}) })
    paper.save()
  }
  return changed
}

function setPassageText(paper: Paper, sectionId: string, text: string, name: string): void {
  const passage = paper.state.passages[sectionId]
  if (!passage || passage.text === text) return
  passage.text = text
  passage.revisions.push({ at: new Date().toISOString(), text, by: { kind: 'human', name }, reason: 'edited in the editor' })
}

/** Notes a person wrote in the editor become threads; the agents answer them on the next run. */
export function importHumanNotes(paper: Paper, json?: string): number {
  const s = paper.state
  const path = join(editorDir(paper), `${editorSlug(paper)}.annotations.json`)
  if (json === undefined) {
    if (!existsSync(path)) return 0
    json = readFileSync(path, 'utf8')
  }
  const annotations = sidecarEntries<Annotation>(paper, path, json, 'annotations')
  const seen = new Set(s.repliesSeen ?? [])
  const assigned = (text: string) => /@(humans?|me)\b/i.test(text) ? 'humans' as const : /@both\b/i.test(text) ? 'both' as const : 'agents' as const
  const untagged = (text: string) => text.replace(/@(humans?|me|both|agents)\b/gi, '').trim()
  const sectionOf = (snippet: string) => s.outline?.sections.find((sec) => squash(s.passages[sec.id]?.text ?? '').includes(squash(snippet).slice(0, 60)))?.id ?? null
  let added = 0
  for (const a of annotations) {
    // A person's own note, once they have stopped typing it.
    if (!a.id.startsWith('galley-') && !s.findings.some((f) => f.id === `H-${a.id}`)) {
      const comment = a.comment.trim()
      if (comment && Date.now() - Date.parse(a.updated_at) > NOTE_SETTLE_MS) {
        s.findings.push({
          id: `H-${a.id}`, at: a.created_at, round: s.round, seat: 'human', family: paper.config.seats.challenger, model: 'human',
          severity: 'material', sectionId: sectionOf(a.snippet), quote: a.snippet, question: untagged(comment),
          alternatives: '', evidence: '', decision: comment, edit: null, status: 'open', assignee: assigned(comment), origin: 'human', dispositions: [],
        })
        added++
      }
    }
    // An answer a person gave in a thread, theirs or an agent's: the agents take it up there.
    for (const r of a.replies ?? []) {
      if (r.author.kind !== 'human' || seen.has(r.id)) continue
      seen.add(r.id)
      const parentId = a.id.startsWith('galley-') ? a.id.slice('galley-'.length) : `H-${a.id}`
      const parent = s.findings.find((f) => f.id === parentId)
      s.findings.push({
        id: `H-${r.id}`, parent: parentId, at: r.created_at, round: s.round, seat: 'human', family: paper.config.seats.challenger, model: 'human',
        severity: 'material', sectionId: parent?.sectionId ?? sectionOf(a.snippet), quote: a.snippet,
        question: parent ? `On ${parentId} (${parent.question}): ${untagged(r.text)}` : untagged(r.text),
        alternatives: '', evidence: '', decision: r.text, edit: null, status: 'open', assignee: assigned(r.text), origin: 'human', dispositions: [],
      })
      added++
    }
    // A thread a person resolved is settled: the agents stop working on it. galley marks a thread resolved itself
    // once its finding is answered; that mark is not a person's decision, and a referee who rejects the answer
    // reopens the finding for the agents.
    if (a.resolved && a.id.startsWith('galley-') && s.editorResolved && !s.editorResolved.includes(a.id)) {
      const f = s.findings.find((x) => x.id === a.id.slice('galley-'.length))
      if (f && f.status === 'open') {
        f.status = 'noted'
        f.assignee = 'humans'
        paper.note('editor', `You resolved ${f.id} in the editor: ${f.question}`)
        added++
      }
    }
  }
  s.repliesSeen = [...seen]
  if (added) paper.save()
  return added
}

// How long a note must sit unchanged before galley takes it as written.
const NOTE_SETTLE_MS = 15_000

/** How the referee findings were settled, every material one accounted for, and who settled those adjudication did. */
function findingsSummary(paper: Paper, record: Record_, calls: Call[], authors = 'the authors'): string {
  const n = (key: string) => Number(record[key]) || 0
  // A finding left for the authors is one category, whether its answer was a stated limitation or adjudication could
  // not settle it.
  const left = n('run.findings_limitation') + n('run.findings_fallback')
  const unsettled = n('run.findings_fallback')
  const leftWords = `left for ${authors}${unsettled ? ` (${unsettled === left ? '' : `${unsettled} of them `}because adjudication could not settle ${unsettled === 1 ? 'it' : 'them'})` : ''}`
  const material = paper.state.findings.filter((f) => f.severity !== 'minor' && adjudicated(f))
  const decided = settlers(calls, material.filter((f) => !f.adjudication!.setAside)).map(([count, who]): [number, string] => [count, `decided by ${who}`])
  const setAside = settlers(calls, material.filter((f) => f.adjudication!.setAside)).map(([count, who]): [number, string] => [count, `set aside by ${who}, with the text answering ${count === 1 ? 'it' : 'each'}`])
  const parts = ([
    [n('run.findings_fixed'), 'fixed'], [n('run.findings_rebutted'), 'rebutted'], [left, leftWords],
    ...decided, ...setAside,
    [n('run.findings_yours'), `set aside by ${authors}`], [n('run.findings_open'), 'still open'],
  ] as [number, string][]).filter(([count]) => count > 0).map(([count, what]) => `${count} ${what}`)
  // Every finding the review keeps now breaks the paper, so the parts account for all of them; only a record from an
  // earlier engine, whose referees also raised minor findings, names its material ones apart.
  const minor = paper.state.findings.some((f) => f.severity === 'minor')
  return `${record['run.findings']} over ${record['run.rounds']} round${Number(record['run.rounds']) === 1 ? '' : 's'}${minor ? `; ${record['run.findings_material']} material or critical` : ''}${parts.length ? `: ${parts.join(', ')}` : ''}`
}

// ---------------------------------------------------------------- sign-off

/**
 * How a defect left in the printed paper breaks it, as the reading found it, or that it breaks nothing a reader needs,
 * for what a check finds that does not hold the paper. An earlier engine gave each defect a severity instead.
 */
const breaks = (d: ProofDefect, earlier: boolean) => earlier ? d.severity : d.category ? CATEGORIES[d.category] : 'breaks nothing'

export function signoff(paper: Paper, record: Record_): string {
  const s = paper.state
  const calls = modelCalls(paper)
  // A finding set aside names who set it aside, as the production record does.
  const aside = s.findings.filter((f) => f.adjudication?.setAside)
  const asideBy = settlers(calls, aside)
  const title = paper.config.title || s.frame?.title || s.plan?.workingTitle || 'Untitled'
  const active = s.claims.filter((c) => c.status !== 'dropped')
  const list = (items: string[], empty: string) => items.length ? items.map((x) => `- ${x}`).join('\n') : `- ${empty}`
  // galley's own notes are the literature review's limits, listed with the review below; the rest are the agents'.
  const agentNotes = (s.authorNotes ?? []).filter((n) => n.seat !== 'galley')
  const lit = s.literature?.status === 'done' ? s.literature : null
  const decl = paper.config.declarations ?? {}
  const declare = [
    !paper.config.authors.length ? 'Authors: none set. Add them to paper.json ("authors": [{"name", "affiliation", "email"}]).' : '',
    !paper.config.authors.some((a) => a.affiliation) ? 'Affiliations: none set.' : '',
    !decl.competing_interests ? 'Competing interests: to declare (paper.json "declarations.competing_interests").' : '',
    !decl.funding ? 'Funding: to declare ("declarations.funding").' : '',
    'Use of AI: confirm the statement in the manuscript describes your process, and check your venue\'s policy on AI-assisted manuscripts.',
  ].filter(Boolean)
  // A record from an earlier engine gave a defect that holds the paper a severity and no category: it is listed so.
  const earlier = !!s.proof?.left.some((d) => serious(d) && !d.category)
  return `# Sign-off: ${title}

Outcome: **${s.outcome ?? 'in progress'}**. ${s.outcome === 'ready_for_submission' ? 'Every step the system can take is done. What follows is yours.' : s.outcome === 'finished_with_open_defects' ? `Every step the system can take is done, but the last reading of the typeset paper found defects a reader would see that it could not fix: they are listed under the reading below, each with ${earlier ? 'its severity' : 'how it breaks'}.` : ''}

## Declarations only you can make
${list(declare, 'All declared.')}

${declarationsSheet(paper)}${s.unreferenced?.length ? `## Works the text names that no source was found for (${s.unreferenced.length}). Add the reference, or drop the name
${list(s.unreferenced.map((u) => `${u.sectionId}: "${u.quote}"`), 'None.')}

` : ''}## Claims the system added (${active.filter((c) => c.origin === 'system').length}). Stand behind each, or cut it
${list(active.filter((c) => c.origin === 'system').map((c) => `${c.id} [${c.status}] ${c.text}`), 'None.')}

## Claims without a verified source (${active.filter((c) => c.status === 'unsupported').length}). The text states each plainly, and a comment beside it says so: cite a source, or cut it
${list(active.filter((c) => c.status === 'unsupported').map((c) => `${c.id}: ${c.text}`), 'None.')}

## Comments the agents left for you beside the text (${agentNotes.length + s.findings.filter((f) => f.status === 'limitation' || (f.status === 'adjudicated' && f.adjudication?.decision.startsWith('limitation'))).length}). The paper states none of them
${list([
    ...agentNotes.map((n) => `${n.sectionId ?? 'paper'} [${NOTE_KIND[n.kind]}]${n.quote ? ` on "${n.quote.slice(0, 80)}"` : ''}: ${n.text}`),
    ...s.findings.filter((f) => f.status === 'limitation' || (f.status === 'adjudicated' && f.adjudication?.decision.startsWith('limitation'))).map((f) => `${f.sectionId ?? 'paper'} [limitation, ${f.id}]: ${f.question}`),
  ], 'None.')}

## Claims narrowed to what their evidence supports (${active.filter((c) => c.status === 'narrowed').length})
${list(active.filter((c) => c.status === 'narrowed').map((c) => `${c.id}: ${c.text}`), 'None.')}

## Adjudication decisions and notes left for you
${list(s.notes.filter((n) => n.forHuman).map((n) => n.text), 'None.')}

## Findings set aside in adjudication (${aside.length})${asideBy.length === 1 ? `, by ${asideBy[0][1]}` : asideBy.length ? `: ${asideBy.map(([count, who]) => `${count} by ${who}`).join('; ')}` : ''}. Check that each reason holds
${list(aside.map((f) => `${f.id}: ${f.question} Reason: ${f.adjudication!.decision.replace(/^set_aside: /, '')} ${f.adjudication!.handledBy ? `Answered by: "${f.adjudication!.handledBy}"` : `Answered by the edits: ${f.adjudication!.edits.map((e) => `"${e.new}"`).join('; ')}`}`), 'None.')}

## Findings stated as limitations because adjudication could not settle them (${s.findings.filter((f) => f.adjudication?.fallback).length})
${list(s.findings.filter((f) => f.adjudication?.fallback).map((f) => `${f.id}: ${f.question} The paper now says: "${f.adjudication!.edits[0]?.new ?? ''}"`), 'None.')}

## Typeset review
${s.proof ? `Read ${s.proof.rounds === 1 ? 'once' : `${s.proof.rounds} times`} as a reader sees it; ${s.proof.fixed} defect${s.proof.fixed === 1 ? '' : 's'} sent back and fixed. ${s.proof.left.length ? `Still to fix before submission (${s.proof.left.length}):` : 'The last reading found nothing left to fix.'}` : 'Not run.'}
${s.proof?.left.length ? list(s.proof.left.map((d) => `${breaks(d, earlier) ? `${breaks(d, earlier)}, ` : ''}page ${d.page ?? '?'}, ${d.where}: "${d.quote}". ${d.problem} Fix: ${d.fix}`), 'None.') : ''}

## Threads assigned to people
${list(s.findings.filter((f) => f.assignee === 'humans' && f.status === 'open').map((f) => `${f.id}: ${f.question}`), 'None.')}

## Steps skipped along the way
${list(s.notes.filter((n) => / was skipped /.test(n.text)).map((n) => `${n.behavior}: ${n.text}`), 'None.')}

${lit ? `${systematicReview(lit) ? `## The systematic review
Systematic means that ${reviewKind(lit).replace(/^a systematic review: /, '')}.` : `## The literature review (targeted)
Targeted means that ${targetedMeaning(lit.selection)}`}
Question: ${lit.question}
Canary run ${lit.key}, searched ${lit.searchedOn}: ${lit.counts?.discovered} records identified, ${lit.counts?.screened} screened, ${lit.counts?.retrieved} read in full and ${lit.counts?.reviewed} included; ${lit.counts?.findings} findings, cited from ${lit.counts?.cited} publications. The full research bundle is ${lit.bundle}. Check that the question is the one you want answered; the findings appear in the claim ledger as "from the literature review".
What it cannot claim about how it was done, as its run recorded it. ${paper.config.literatureReview === 'load-bearing' ? 'Check that the paper\'s Limitations section, or the Limitations subsection of its discussion, states each of these, with the limits of the evidence after them:' : 'galley left these beside the review\'s section as comments; the paper does not state them:'}
${list(lit.limits ?? [], 'None recorded.')}
${paper.config.literatureReview === 'load-bearing' ? `The limits of the evidence, as Canary recorded them:\n${list(lit.caveats ?? [], 'None recorded.')}\n` : ''}${lit.status === 'done' ? `The review's record, as galley read it from Canary:\n${list(reviewRecordNotes(lit), 'Nothing to note.')}\n` : ''}
` : ''}${checklistSignoff(paper)}${runsOf(paper).length ? `## Simulations: check what each one assumes
${runsOf(paper).map((r) => `${r.id} ${r.title} (${methodWords(r.result.method)}, ${sizeOf(r.result)}, seed ${r.result.provenance.seed}${r.result.provenance.ok ? '' : `; checks: ${r.result.provenance.checks.filter((c) => !c.ok).map((c) => c.detail).join('; ')}`})\n${r.result.spec.inputs.map((i) => `- ${i.name} ~ ${i.dist}: ${r.assumptions.find((a) => a.name === i.name)?.basis ?? 'no basis given'}`).join('\n')}`).join('\n\n')}

` : ''}${s.analysis?.plan.length ? `## The analysis of your data: check it is the one your field expects
Field: ${s.analysis.field || 'not named'}. ${s.analysis.mode === 'code' ? `The analyses ran as code in a sandbox on ${Object.entries(s.analysis.environment ?? {}).map(([k, v]) => `${k} ${v}`).join(', ')}; each script is in analysis/.` : 'The analyses ran as galley\'s built-in operations.'} ${s.analysis.reviewed ? `The plan was reviewed by a statistician (${nameOr(madeBy(calls, s.analysis.reviewed.family, (c) => c.behavior === 'analysis-review'), s.analysis.reviewed.family)}): ${s.analysis.reviewed.notes.join(' ')}` : 'The plan was not reviewed.'}
${s.analysis.extracts?.length ? `Extracts taken from the database (each query is in the evidence package, analysis.json):\n${list(s.analysis.extracts.map((e) => `${e.id} ${e.purpose}: ${e.ok ? `${e.rows} rows` : `not taken: ${e.error}`}`), '')}\n` : ''}${s.analysis.prepare?.report ? `The shared preparation, as it ran:\n${list(s.analysis.prepare.report.steps.map((st) => `${st.step}${st.rows_before !== undefined && st.rows_after !== undefined ? ` (${st.rows_before} rows to ${st.rows_after})` : ''}: ${st.note}`), 'No steps reported.')}\n` : ''}${list(Object.entries(s.analysis.runs ?? {}).flatMap(([id, r]) => r.checks.filter((c) => !c.holds).map((c) => `${id}: the assumption "${c.assumption}" does not hold (${c.method}). ${c.note}`)), 'Every assumption check held.')}
${s.analysis.notComputed?.length ? `Planned but not computed, so the paper does not describe them:\n${list(s.analysis.notComputed.map((n) => `${n.id} ${n.question}: ${n.why.split('\n').at(-1)}`), '')}` : ''}

` : ''}## Your datasets: check where each one comes from
${list((paper.config.datasets ?? []).map((u) => `${u.id} "${u.name}"${u.version ? `, version ${u.version}` : ''}: ${u.producedBy === 'others' ? 'produced by others' : 'produced by you'}${u.doi ? `, DOI ${u.doi}` : u.url ? `, at ${u.url}` : ', not published'}${u.describedIn ? `, first reported in ${u.describedIn}` : ''}${u.licence ? `, licence ${u.licence}` : ''}; ${u.private ? 'private' : 'shared'}; files ${u.materials.join(', ')}`), 'None given as datasets.')}

## Your materials
${list((paper.config.materials ?? []).map((m) => `${m.id} ${m.kind} ${m.url ?? m.name}${m.kind === 'dataset' ? (m.private ? ': private, the models saw only its profile and the measurements' : ': shared, the models saw its profile and first rows') : ''}`), 'None.')}
${paper.config.worldModel ? `
## The world model the sources come from: check it is the version you meant
- "${paper.config.worldModel.name}": ${paper.config.worldModel.claims.toLocaleString('en-US')} claims, ${paper.config.worldModel.evidence.toLocaleString('en-US')} evidence records, ${paper.config.worldModel.sources.toLocaleString('en-US')} sources with an excerpt; SHA-256 ${paper.config.worldModel.sha256}
- ${paper.config.worldModel.only ? 'The paper\'s only sources: no other literature was searched, and there was no literature review or web search.' : 'Searched first; the literature and the web were searched as well.'}
- Cited from it: ${new Set(s.citations.filter((c) => c.status === 'verified' && worldModelOf(paper)?.publications.has(c.workId)).map((c) => c.workId)).size} sources
` : ''}
${Object.values(s.measurements ?? {}).length ? `\nMeasurements galley computed from your data (check each against your own analysis):\n${Object.values(s.measurements ?? {}).map((m) => `- ${m.id}: ${m.summary}`).join('\n')}\n` : ''}
${studiesSignoff(paper)}
## Production record
${Object.entries(record).filter(([k]) => !recordsKey(k)).map(([k, v]) => `- ${PLACEHOLDERS[k] ?? LIT_PLACEHOLDERS[k] ?? PRISMA_PLACEHOLDERS[k] ?? k}: ${v}`).join('\n')}
`
}

/** The sign-off sheet, written again when something after typesetting changes what it says (the typeset review). */
export function writeSignoff(paper: Paper): void {
  const out = paper.path('out')
  if (!existsSync(out)) return
  writeFileSync(join(out, 'signoff.md'), signoff(paper, productionRecord(paper)))
}

// ---------------------------------------------------------------- evidence package

const uuidish = (text: string) => {
  const h = createHash('sha256').update(text).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`
}

const yaml = (record: Record<string, unknown>) => Object.entries(record).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n') + '\n'

function claimClass(c: Claim): string {
  if (c.status === 'internal') return 'derived_inference'
  if (c.status === 'assumed') return 'assumption'
  if (c.status === 'unsupported' || c.status === 'open') return 'hypothesis'
  return 'observed_fact'
}

/**
 * What a citation's passage was verified against, as the evidence package labels it: the kind of source, where in it
 * the passage is, and what that leaves unchecked.
 */
function verifiedAgainst(cite: Citation, claim: Claim, work: Work, excerpts?: { source: string; text: string }[], review = 'literature review (targeted)'): { kind: string; locator: string; limitation: string } {
  // A finding of the systematic review was quoted from the full text and audited there; its locator names the
  // paragraphs (one imported before locators were kept says only that it was the full text).
  if (/^full text\b/i.test(cite.locator ?? '') || (!cite.locator && claim.origin === 'review')) {
    return { kind: 'publication', locator: cite.locator ?? 'full text', limitation: `Quoted from the full text and audited by the ${review}; galley's verifier did not check it again.` }
  }
  // A document from the web is verified against the passage copied from the copy galley fetched and kept; it is a
  // publication only where the index turned out to hold it as one.
  if (cite.workId.startsWith('web:')) {
    return { kind: work.doi ? 'publication' : 'web', locator: cite.locator ?? 'fetched document', limitation: 'Verified against the passage copied from the document galley fetched and kept a copy of; the document may have changed since.' }
  }
  // A world model's source is verified against its excerpt there.
  if (excerpts) {
    const sources = excerpts.filter((e) => squash(e.text).includes(squash(cite.passage))).map((e) => e.source)
    return { kind: 'publication', locator: cite.locator ?? (sources.length ? `world model source ${sources.join(', ')}` : 'world model excerpt'), limitation: 'Verified against the source\'s excerpt in the world model; the full text was not inspected.' }
  }
  return { kind: 'publication', locator: cite.locator ?? 'abstract', limitation: 'Verified against the abstract; the full text was not inspected.' }
}

/** The evidence package, in `out` (the folder a revision's outputs are written to). */
export function exportEvidence(paper: Paper, record: Record_, out = paper.path('out')): void {
  const s = paper.state
  const root = join(out, 'evidence')
  rmSync(root, { recursive: true, force: true })
  for (const d of ['claims', 'evidence', 'sources']) mkdirSync(join(root, d), { recursive: true })
  if (paper.state.softwareEvaluation) writeFileSync(join(root, 'software-evaluation.json'), JSON.stringify(paper.state.softwareEvaluation, null, 2) + '\n')
  const model = worldModelOf(paper)
  for (const c of s.claims.filter((x) => x.status !== 'dropped')) {
    const cid = `C-${uuidish(`${s.slug}:${c.id}`)}`
    const evidenceIds: string[] = []
    const cites = s.citations.filter((k) => k.claimId === c.id && k.status === 'verified')
    for (const cite of cites) {
      const work = s.works[cite.workId]
      const sid = `S-${uuidish(`${s.slug}:${cite.workId}:${cite.passage}`)}`
      const eid = `E-${uuidish(`${s.slug}:${cite.id}`)}`
      const basis = verifiedAgainst(cite, c, work, model?.publications.get(cite.workId)?.excerpts, reviewName(s.literature))
      writeFileSync(join(root, 'sources', `${sid}.yaml`), yaml({ id: sid, kind: basis.kind, title: work.title, uri: work.doi ? `https://doi.org/${work.doi}` : work.url, date: work.year ? String(work.year) : null, locator: basis.locator, excerpt: cite.passage, access: 'inspected' }))
      writeFileSync(join(root, 'evidence', `${eid}.yaml`), yaml({ id: eid, kind: 'external', summary: `${cite.verdict?.outcome ?? 'supported'}: ${cite.verdict?.reason ?? ''}`.trim(), source_ids: [sid], independent: false, limitations: [basis.limitation], premise_claim_ids: [], claim_ids: [cid] }))
      evidenceIds.push(eid)
    }
    // A claim that states simulated numbers rests on the run that produced them, kept in this package.
    const simulated = [...c.text.matchAll(/\{\{\s*(sim\.[A-Za-z0-9_.]+?)\s*\}\}/g)].map((m) => m[1])
    for (const run of runsOf(paper).filter((r) => simulated.some((key) => key.startsWith(`sim.${r.id}.`)))) {
      const numbers = citable(run.result).filter((n) => simulated.includes(n.key)).map((n) => `${n.key} = ${n.value} (${n.meaning})`).join('; ')
      const sid = `S-${uuidish(`${s.slug}:simulation:${run.id}`)}`
      const eid = `E-${uuidish(`${s.slug}:simulation:${c.id}:${run.id}`)}`
      writeFileSync(join(root, 'sources', `${sid}.yaml`), yaml({ id: sid, kind: 'simulation', title: `Simulation ${run.id}: ${run.title}`, uri: null, date: s.createdAt.slice(0, 10), locator: `simulations/${run.id}.json`, excerpt: numbers || run.title, access: 'inspected' }))
      writeFileSync(join(root, 'evidence', `${eid}.yaml`), yaml({ id: eid, kind: 'simulation', summary: `Simulated by ${methodWords(run.result.method)} with ${sizeOf(run.result)}, seed ${run.result.provenance.seed}: ${numbers || run.title}`, source_ids: [sid], independent: false, limitations: ['A simulation shows what follows from the inputs its specification assumes, each with its basis; it observes nothing.'], premise_claim_ids: [], claim_ids: [cid] }))
      evidenceIds.push(eid)
    }
    // A claim that states numbers galley measured in the authors' data rests on those measurements, kept in this package.
    for (const id of new Set([...c.text.matchAll(/\{\{\s*data\.([A-Za-z0-9_]+)/g)].map((m) => m[1]))) {
      const m = s.measurements?.[id]
      if (!m) continue
      const sid = `S-${uuidish(`${s.slug}:measurement:${id}`)}`
      const eid = `E-${uuidish(`${s.slug}:measurement:${c.id}:${id}`)}`
      writeFileSync(join(root, 'sources', `${sid}.yaml`), yaml({ id: sid, kind: 'reasoning', title: `Measurement ${id} of the authors' data`, uri: null, date: s.createdAt.slice(0, 10), locator: `measurements.json#/${Object.keys(s.measurements!).indexOf(id)}`, excerpt: m.summary || m.value, access: 'inspected' }))
      writeFileSync(join(root, 'evidence', `${eid}.yaml`), yaml({ id: eid, kind: 'derivation', summary: `Computed from the authors' data: ${m.summary || m.value}`, source_ids: [sid], independent: false, limitations: [], premise_claim_ids: [], claim_ids: [cid] }))
      evidenceIds.push(eid)
    }
    const study = s.softwareEvaluation
    if (study) for (const id of c.softwareEvidence ?? []) {
      const index = Number(id.slice(1)) - 1
      const collection = id.startsWith('F') ? 'findings' : 'benchmarks'
      const item = id === 'I1' ? study.instrument : study[collection][index]
      if (!item) continue
      const locator = id === 'I1' ? 'software-evaluation.json#/instrument' : `software-evaluation.json#/${collection}/${index}`
      const sid = `S-${uuidish(`${s.slug}:software:${id}`)}`
      const eid = `E-${uuidish(`${s.slug}:software:${c.id}:${id}`)}`
      const excerpt = 'finding' in item ? `${item.finding}\n${item.evidence}` : 'task' in item
        ? `${item.task.title}\n${item.task.conditions}\n${item.result?.excerpt || (item.run.status === 'completed' ? item.run.stdout.excerpt : '')}`
        : `${item.title}\n${item.conditions}`
      writeFileSync(join(root, 'sources', `${sid}.yaml`), yaml({ id: sid, kind: 'web', title: `${study.subject.name} software evaluation`, uri: null, date: s.createdAt.slice(0, 10), locator, excerpt, access: 'inspected' }))
      writeFileSync(join(root, 'evidence', `${eid}.yaml`), yaml({ id: eid, kind: 'external', summary: `Software evaluation ${id} at ${study.subject.commit}`, source_ids: [sid], independent: false, limitations: [], premise_claim_ids: [], claim_ids: [cid] }))
      evidenceIds.push(eid)
    }
    if (!evidenceIds.length) {
      const sid = `S-${uuidish(`${s.slug}:seed:${c.id}`)}`
      const eid = `E-${uuidish(`${s.slug}:own:${c.id}`)}`
      const kind = c.status === 'assumed' || c.status === 'unsupported' ? 'assumption' : 'statement'
      writeFileSync(join(root, 'sources', `${sid}.yaml`), yaml({ id: sid, kind: c.origin === 'seed' ? 'conversation' : 'reasoning', title: c.origin === 'seed' ? 'Seed text supplied by the author' : 'Argument plan of the manuscript', uri: null, date: s.createdAt.slice(0, 10), locator: c.id, excerpt: c.seedQuote || c.text, access: 'inspected' }))
      writeFileSync(join(root, 'evidence', `${eid}.yaml`), yaml({ id: eid, kind, summary: c.status === 'internal' ? 'Stated by the authors about their own work, as presented in the manuscript.' : c.status === 'unsupported' ? 'No external evidence was verified; the manuscript states this as a hypothesis.' : 'Common knowledge or a stated premise.', source_ids: [sid], independent: false, limitations: [], premise_claim_ids: [], claim_ids: [cid] }))
      evidenceIds.push(eid)
    }
    // A review finding keeps Canary's class, made conservative as Canary does for Resolvent: low and moderate become medium.
    const uncertainty = c.origin === 'review' ? (c.uncertainty === 'high' ? 'high' : 'medium') : c.status === 'supported' && cites.length >= 2 ? 'low' : c.status === 'supported' || c.status === 'narrowed' || c.status === 'internal' ? 'medium' : 'high'
    writeFileSync(join(root, 'claims', `${cid}.yaml`), yaml({ id: cid, class: claimClass(c), statement: fillPlaceholders(c.text, record).text, uncertainty, evidence_ids: evidenceIds, state: 'active' }))
  }
  // Each simulation's specification and results: with the seed, anyone can rerun it and get the same numbers.
  for (const r of runsOf(paper)) {
    mkdirSync(join(root, 'simulations'), { recursive: true })
    writeFileSync(join(root, 'simulations', `${r.id}.json`), JSON.stringify({ id: r.id, title: r.title, purpose: r.purpose, assumptions: r.assumptions, spec: r.result.spec, provenance: r.result.provenance, outputs: r.result.outputs, events: r.result.events, numbers: r.result.numbers, series: r.result.series }, null, 2))
  }
  // The systematic review's protocol and counts, beside Canary's own bundle in the paper folder.
  // Canary's methods appendix goes whole, every search request as submitted included: the paper's appendix prints it in short.
  const methods = s.literature?.status === 'done' && s.literature.methods?.file ? paper.path(s.literature.methods.file) : ''
  if (methods && existsSync(methods)) { mkdirSync(join(root, dirname(s.literature!.methods!.file!)), { recursive: true }); copyFileSync(methods, join(root, s.literature!.methods!.file!)) }
  if (s.literature?.status === 'done') writeFileSync(join(root, 'literature-review.json'), JSON.stringify({ question: s.literature.question, canary_run: s.literature.key, searched: s.literature.searchedOn, models: s.literature.models, protocol: s.literature.protocol, counts: s.literature.counts, record_flow: s.literature.flow, draft_title: s.literature.title, disagreements: s.literature.contradictions, open_questions: s.literature.gaps, findings: s.literature.claimIds }, null, 2))
  // Measurements carry their exact specification, so anyone holding the data can recompute every number.
  const measurements = Object.values(s.measurements ?? {})
  if (measurements.length) writeFileSync(join(root, 'measurements.json'), JSON.stringify(measurements.map((m) => m.spec
    ? { id: m.id, dataset: (paper.config.materials ?? []).find((x) => x.id === m.spec!.dataset)?.name ?? m.spec.dataset, spec: m.spec, result: m.summary, n: m.n }
    : { id: m.id, analysis: m.analysis, name: m.name, value: m.value, ci: m.ci ?? null, n: m.n, result: m.summary, code: `analysis/${m.analysis}/analysis.py` }), null, 2) + '\n')
  // The analysis as planned, reviewed and run: the field's conventions, the preparation, each analysis with its checks
  // and what a statistician still found wrong in its results, so no reader takes those for usable evidence, and what did not run.
  const a = s.analysis
  if (a?.plan.length) writeFileSync(join(root, 'analysis.json'), JSON.stringify({ field: a.field, conventions: a.conventions, preparation: a.preparation, mode: a.mode, reviewed_by: a.reviewed?.family ?? null, review_notes: a.reviewed?.notes ?? [], environment: a.environment ?? null, preparation_report: a.prepare?.report ?? null, extracts: (a.extracts ?? []).map((e) => ({ id: e.id, database: (paper.config.datasets ?? []).find((u) => u.id === e.database)?.name ?? e.database, purpose: e.purpose, sql: e.sql, ran: e.ok, rows: e.rows ?? null, sha256: e.sha256 ?? null, error: e.error ?? null })), analyses: a.plan.map((p) => ({ ...p, ran: a.runs?.[p.id]?.ok ?? false, results: a.runs?.[p.id]?.results ?? [], checks: a.runs?.[p.id]?.checks ?? [], tables: a.runs?.[p.id]?.tables ?? [], missing: a.runs?.[p.id]?.missing ?? [], defects: a.runs?.[p.id]?.defects ?? [] })), not_computed: a.notComputed ?? [] }, null, 2) + '\n')
  writeFileSync(join(root, 'README.md'), `# Evidence package\n\nThe claims of this manuscript, the evidence each rests on, and the verbatim passages of its sources, as Resolvent records (claims/, evidence/, sources/). Copy them into a Resolvent world model to admit them there.${measurements.length ? '\n\nmeasurements.json holds every number the manuscript states about the authors\' data, with the analysis that produced it; analysis.json holds the analysis plan, its review, and each analysis\'s results and assumption checks.' : ''}\n`)
}

/** The analyses as runnable code: each analysis's script, with what it needs and how to run it on the data. */
export function writeAnalysisPackage(paper: Paper, dir: string): void {
  const a = paper.state.analysis
  if (a?.mode !== 'code' || !a.runs) return
  mkdirSync(dir, { recursive: true })
  // The analysis code could write anything in its own folder, a link to a file elsewhere on this machine included. So
  // the scripts are written from the record of what ran, and a table is copied only as a plain file that lies inside
  // the paper's analysis folder.
  const prep = a.prepare?.ok ? a.prepare.code : ''
  const root = realpathSync(paper.path('analysis'))
  const plain = (file: string) => {
    try {
      const stat = lstatSync(file)
      return stat.isFile() && stat.nlink === 1 && realpathSync(file).startsWith(root + sep)
    } catch { return false }
  }
  for (const [id, run] of Object.entries(a.runs)) {
    if (!run.ok) continue
    mkdirSync(join(dir, id), { recursive: true })
    writeFileSync(join(dir, id, 'analysis.py'), harness(run.code, prep))
    // Its tables, whole, as the harness wrote them.
    const tables = paper.path('analysis', id, 'tables')
    for (const name of existsSync(tables) ? readdirSync(tables) : []) {
      if (!name.endsWith('.csv') || !plain(join(tables, name))) continue
      mkdirSync(join(dir, id, 'tables'), { recursive: true })
      copyFileSync(join(tables, name), join(dir, id, 'tables', name))
    }
  }
  // The shared preparation on its own: run it to see each step with the rows it kept (every analysis.py holds it too).
  if (prep) {
    mkdirSync(join(dir, 'preparation'), { recursive: true })
    writeFileSync(join(dir, 'preparation', 'prepare.py'), harness('', prep, 'preparation'))
  }
  const datasets = (paper.config.materials ?? []).filter((m) => m.kind === 'dataset')
  writeFileSync(join(dir, 'README.md'), `# The analyses\n\nEach folder holds one analysis of the paper's data as it ran, for galley, in a sandbox with no network. To run one, write a data.json that maps each dataset id to the CSV file holding it, then run \`python analysis.py data.json\`; it prints its findings, its assumption checks and what each of its tables holds as JSON, and writes each table whole to tables/ beside it.\n\nDatasets:\n${datasets.map((d) => `- ${d.id}: ${d.name}`).join('\n')}\n\nIt ran on ${Object.entries(a.environment ?? {}).map(([k, v]) => `${k} ${v}`).join(', ') || 'Python with numpy, scipy, pandas and statsmodels'}.\n`)
}

// ---------------------------------------------------------------- typeset

export function contentHash(paper: Paper): string {
  const s = paper.state
  // A reference record corrected after a reading prints a new entry, so it is a new revision too.
  const corrected = Object.values(s.works).filter((w) => w.corrected?.length).map((w) => [w.id, w.corrected])
  return createHash('sha256').update(JSON.stringify({
    ...(corrected.length ? { corrected } : {}),
    // A part written again from its records, and a table or figure set to fit its page, print a new revision too.
    ...(s.blocks ? { blocks: s.blocks } : {}), ...(s.layout ? { layout: s.layout } : {}),
    // So does the claim ledger, printed as an appendix only when it is asked for.
    ...(paper.config.ledgerAppendix === true ? { ledgerAppendix: true } : {}),
    passages: Object.values(s.passages).map((p) => p.text), frame: s.frame, outcome: s.outcome,
    // The claim ledger is printed as an appendix, so a restated claim is a new revision too.
    claims: s.claims.map((c) => [c.id, c.status, c.text]),
    findings: s.findings.map((f) => [f.id, f.status, f.dispositions.length]), citations: s.citations.map((c) => [c.id, c.status]),
    // A figure drawn again is a new revision, though its status is the same as before.
    figures: s.figures.map((f) => [f.id, f.status, f.source ?? null, f.caption]), title: paper.config.title, authors: paper.config.authors, decl: paper.config.declarations,
  })).digest('hex').slice(0, 16)
}

/** What typesetting makes, afresh for every revision. Anything else in out/ (a thesis brief) is left where it is. */
const OUTPUTS = new Set(['paper.pdf', 'paper-review.pdf', 'paper.tex', 'paper.docx', 'paper.typ', 'refs.bib', 'refs.json', 'manuscript.md', 'signoff.md', 'production-journal.jsonl', 'submission.zip', 'evidence', 'figures', 'analysis', 'simulation', 'prisma-checklist.md'])

/**
 * A revision written whole in `next` takes the place of the one in `out` at once, so a download never mixes two
 * revisions. What typesetting does not make moves across with it; what it makes is the new revision's alone.
 */
function swapIn(next: string, out: string): void {
  if (existsSync(out)) for (const name of readdirSync(out)) if (!OUTPUTS.has(name) && !existsSync(join(next, name))) renameSync(join(out, name), join(next, name))
  const old = join(dirname(next), 'out.old')
  rmSync(old, { recursive: true, force: true })
  if (existsSync(out)) renameSync(out, old)
  renameSync(next, out)
  rmSync(old, { recursive: true, force: true })
}

export async function typeset(paper: Paper): Promise<string[]> {
  const build = paper.path('build')
  const out = paper.path('out')
  mkdirSync(build, { recursive: true })
  // The paper as it stands: what a person changed in the editor is taken in before anything is built from it. The
  // editor's copy is a convenience: a failure to write it is noted, never a reason the paper stops.
  try { syncEditor(paper) } catch (error) { paper.note('typeset', `The editor copy of the manuscript was not written: ${(error as Error).message.slice(0, 200)}`) }
  // The revision is written beside the one being served, and replaces it only once it is whole.
  const next = join(build, 'out.next')
  rmSync(next, { recursive: true, force: true })
  mkdirSync(next, { recursive: true })
  // The review's flow figure is drawn from its counts by the system before the manuscript is built around it.
  const flowSource = paper.state.literature?.status === 'done' ? reviewFlowTypst(paper.state.literature) : null
  const drawn = [...paper.state.figures.filter((f) => f.status === 'rendered' && f.file).map((f) => f.file!), ...(flowSource ? [REVIEW_FLOW] : [])]
  // A paper whose figures were kept only with its outputs (build/ does not travel with a paper) is typeset with those.
  for (const file of drawn) {
    if (existsSync(join(build, file)) || !existsSync(join(out, file))) continue
    mkdirSync(dirname(join(build, file)), { recursive: true })
    copyFileSync(join(out, file), join(build, file))
  }
  if (flowSource) {
    const figures = join(build, 'figures')
    mkdirSync(figures, { recursive: true })
    writeFileSync(join(figures, 'review-flow.typ'), flowSource)
    try { await exec('typst', ['compile', 'review-flow.typ', 'review-flow.png', '--ppi', '600'], figures) } catch (error) { paper.note('typeset', `The literature review's flow figure was not drawn: ${(error as Error).message.slice(0, 200)}`) }
  }
  // A paper that is the literature review fetches Canary's PRISMA 2020 checklist afresh: its abstract's figures come from it.
  await refreshChecklist(paper)
  const { markdown, refs, record } = await buildManuscript(paper)
  writeFileSync(join(build, 'manuscript.md'), markdown)
  writeFileSync(join(build, 'refs.json'), JSON.stringify(refs, null, 2))
  const common = ['manuscript.md', '--citeproc', '--bibliography', 'refs.json', '--resource-path', build]
  // Typst is written with pandoc's smart quotes off, so the quotes stay as printedQuotes wrote them.
  const typstOut = ['-t', 'typst-smart']
  const made: string[] = []
  const warnings = new Set<string>()
  await exec('pandoc', [...common, ...typstOut, '-o', join(next, 'paper.pdf'), '--pdf-engine=typst', '-V', 'papersize=a4', '-V', 'fontsize=10.5pt', '-V', 'section-numbering=1.1', '-V', `header-includes=${TYPST_HEADER}`], build, warnings)
  made.push('paper.pdf')
  // The version many journals ask for at submission: line-numbered, with room between lines.
  try {
    await exec('pandoc', [...common, ...typstOut, '-o', join(next, 'paper-review.pdf'), '--pdf-engine=typst', '-V', 'papersize=a4', '-V', 'fontsize=11pt', '-V', 'section-numbering=1.1',
      '-V', `header-includes=${TYPST_HEADER}\n#set par.line(numbering: "1", numbering-scope: "page")\n#set par(leading: 1.1em)`], build, warnings)
    made.push('paper-review.pdf')
  } catch (error) {
    paper.note('typeset', `paper-review.pdf was not produced: ${(error as Error).message.slice(0, 200)}`)
  }
  // LaTeX and Word name the authors as the byline reads: pandoc's templates for them print an author's name only from
  // plain text (an author with an affiliation printed as "true"), so each author is given to them that way.
  const byline = paper.config.authors.flatMap((a) => ['-M', `author=${[a.name, a.affiliation].filter(Boolean).join(', ')}`])
  // Each source numbers its sections as the PDF does, so "Section 4" points somewhere in every format; the Typst source
  // is set exactly as the PDF was.
  const formats: [string, string, string[]][] = [
    ['latex', 'paper.tex', ['--number-sections', ...byline]],
    ['docx', 'paper.docx', ['--number-sections', ...byline]],
    ['typst-smart', 'paper.typ', ['-V', 'papersize=a4', '-V', 'fontsize=10.5pt', '-V', 'section-numbering=1.1', '-V', `header-includes=${TYPST_HEADER}`]],
  ]
  for (const [format, file, options] of formats) {
    try {
      await exec('pandoc', [...common, '-s', '-t', format, ...options, '-o', join(next, file)], build, warnings)
      made.push(file)
    } catch (error) {
      paper.note('typeset', `${file} was not produced: ${(error as Error).message.slice(0, 200)}`)
    }
  }
  try { await exec('pandoc', ['refs.json', '-f', 'csljson', '-t', 'biblatex', '-s', '-o', join(next, 'refs.bib')], build); made.push('refs.bib') } catch { /* LaTeX users can still use the PDF */ }
  if (warnings.size) paper.note('typeset', `Pandoc made the paper with warnings: ${[...warnings].join('; ').slice(0, 600)}`)
  copyFileSync(join(build, 'manuscript.md'), join(next, 'manuscript.md'))
  copyFileSync(join(build, 'refs.json'), join(next, 'refs.json'))
  // Every figure the paper prints goes with it.
  for (const file of drawn.filter((f) => existsSync(join(build, f)))) {
    mkdirSync(dirname(join(next, file)), { recursive: true })
    copyFileSync(join(build, file), join(next, file))
  }
  // Its checklist, with where paper.pdf states each entry, read back from the Typst source set exactly as the PDF.
  if (await completeChecklist(paper, next)) made.push('prisma-checklist.md')
  exportEvidence(paper, productionRecord(paper), next)
  // The analyses of the authors' data, as the code that ran them.
  try { writeAnalysisPackage(paper, join(next, 'analysis')) } catch (error) { paper.note('typeset', `The analysis package was not written: ${(error as Error).message.slice(0, 200)}`) }
  // The runnable reproduction of the paper's simulations: a reader reruns them and checks every simulated number with Node or a browser.
  if (runsOf(paper).length) {
    try { writeReproduction(join(next, 'simulation'), runsOf(paper), { title: paper.config.title || paper.state.frame?.title }) } catch (error) { paper.note('typeset', `The simulation reproduction package was not written: ${(error as Error).message.slice(0, 200)}`) }
  }
  writeFileSync(join(next, 'signoff.md'), signoff(paper, record))
  // The journal goes into the package last, with this render recorded in it, so the package names the render it came from.
  paper.journal({ event: 'typeset', hash: contentHash(paper), files: made })
  if (existsSync(paper.path('journal.jsonl'))) copyFileSync(paper.path('journal.jsonl'), join(next, 'production-journal.jsonl'))
  try {
    await exec('zip', ['-qr', 'submission.zip', ...made, 'manuscript.md', 'refs.json', 'signoff.md', 'evidence', ...['production-journal.jsonl', 'figures', 'analysis', 'simulation'].filter((name) => existsSync(join(next, name)))], next)
    made.push('submission.zip')
  } catch (error) {
    // The folder itself is the package.
    paper.note('typeset', `submission.zip was not made: ${(error as Error).message.slice(0, 200)}`)
  }
  swapIn(next, out)
  return made
}

export { claim }

export { fillPlaceholders, productionRecord }
