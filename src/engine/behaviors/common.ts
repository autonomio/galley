// What several behaviors need: readable views of the state for prompts, and
// the few state changes that more than one behavior makes.
import { asSent } from '../models.js'
import type { Paper } from '../paper.js'
import { fillPlaceholders, promptRecord } from '../record.js'
import { systemBlock } from '../self.js'
import { datasetSources, materialsBlock, measurementsBlock } from '../materials.js'
import { simulationsBlock } from '../simulations.js'
import { literatureBlock, systematicReview } from '../literature.js'
import { softwareBlock, softwarePaperPurpose } from '../software.js'
import { authorYear, citationKey } from '../text.js'
import { nobj, str, type Schema } from '../schema.js'
import type { AuthorNote, Citation, Claim, ClaimStatus, Direction, Family, PaperState, Seat, Work } from '../types.js'
import { worldModelBlock } from '../worldmodel.js'

export const now = () => new Date().toISOString()

export const live = (paper: Paper) => !paper.state.outcome || finishedPaper(paper.state.outcome)
/** A paper that ran to its end: ready, or finished with defects a reader would see still open. */
export const finishedPaper = (outcome: string | null | undefined) => outcome === 'ready_for_submission' || outcome === 'finished_with_open_defects'
/**
 * Whether the plan is settled for drafting: read by the other families, or needing no reading (switched off, or a paper
 * whose drafting began before plans were read).
 */
export const planHeld = (paper: Paper) => !!paper.state.planReview || paper.config.off.includes('plan-review') || Object.keys(paper.state.passages).length > 0
/** A breaking defect: P0, or one an earlier engine recorded as P1 or with no severity. P2 and P3 break nothing. */
export const serious = (d: { severity?: string }) => d.severity !== 'P2' && d.severity !== 'P3'

export function seatFamily(paper: Paper, seat: Exclude<Seat, 'referee' | 'adjudicator'>): Family {
  return paper.config.seats[seat]
}

export function claim(paper: Paper, id: string): Claim | undefined {
  return paper.state.claims.find((c) => c.id === id)
}

export function activeClaims(paper: Paper): Claim[] {
  return paper.state.claims.filter((c) => c.status !== 'dropped')
}

export function setClaim(paper: Paper, c: Claim, status: ClaimStatus, behavior: string, reason: string, text?: string): void {
  const before = `${c.status}: ${c.text}`
  c.status = status
  if (text && text.trim() && text.trim() !== c.text) c.text = text.trim()
  c.history.push({ at: now(), behavior, from: before, to: `${c.status}: ${c.text}`, reason })
}

export function nextClaimId(paper: Paper): string {
  const n = Math.max(0, ...paper.state.claims.map((c) => Number(c.id.slice(1)) || 0)) + 1
  return `C${n}`
}

export function keyFor(paper: Paper, work: Work): string {
  if (!work.bibKey) {
    const taken = new Set(Object.values(paper.state.works).map((w) => w.bibKey).filter(Boolean) as string[])
    work.bibKey = citationKey(work, taken)
  }
  return work.bibKey
}

/** The citation keys a passage may carry: every verified citation's, and each dataset's own and its first report's. */
export function citableKeys(paper: Paper): Set<string> {
  const keys = new Set(paper.state.citations.filter((c) => c.status === 'verified').map((c) => keyFor(paper, paper.state.works[c.workId])))
  for (const unit of paper.config.datasets ?? []) {
    const sources = datasetSources(paper, unit)
    for (const id of [sources.data, sources.article]) if (id) keys.add(keyFor(paper, paper.state.works[id]))
  }
  return keys
}

export function verifiedCitations(paper: Paper, claimId: string): Citation[] {
  return paper.state.citations.filter((c) => c.claimId === claimId && c.status === 'verified')
}

export function describeClaim(paper: Paper, c: Claim): string {
  const cites = verifiedCitations(paper, c.id).map((cite) => {
    const work = paper.state.works[cite.workId]
    return `    [@${keyFor(paper, work)}] ${authorYear(work)}, "${work.title}"${work.venue ? `, ${work.venue}` : ''}. Passage: "${cite.passage}"`
  })
  const support = c.status === 'supported' || c.status === 'narrowed'
    ? `evidence:\n${cites.join('\n')}`
    : c.status === 'internal' ? 'evidence: the authors\' own work; state it plainly as a property of what this paper presents; do not cite'
      : c.status === 'assumed' ? 'evidence: none needed (common knowledge or a stated premise)'
        : 'evidence: none verified; state it plainly as the paper states its own claims, and add a note for the authors that it has no verified source; or leave it out if the section works without it'
  // The audit's grade of this one claim, never the certainty of the evidence for an outcome, which only the review's
  // assessors rate (studies.ts): its label keeps the two apart wherever a seat repeats it.
  const review = c.origin === 'review' ? `, finding of the ${systematicReview(paper.state.literature) ? 'systematic' : 'targeted'} review, the audit's uncertainty grade for this claim alone: ${c.uncertainty ?? 'moderate'}` : ''
  return `- ${c.id} [${c.kind}${c.loadBearing ? ', load-bearing' : ''}${review}] ${c.text}\n  ${support}${c.softwareEvidence?.length ? `\n  Software evaluation evidence: ${c.softwareEvidence.join(', ')}.` : ''}`
}

export function claimsBlock(paper: Paper, ids?: string[]): string {
  const list = ids ? ids.map((id) => claim(paper, id)).filter((c): c is Claim => !!c && c.status !== 'dropped') : activeClaims(paper)
  return list.map((c) => describeClaim(paper, c)).join('\n')
}

/** The direction the paper takes, as it now stands: as chosen, or as a plan restated it. */
export function chosenDirection(state: PaperState): Direction | undefined {
  const { selectedDirection, directions } = state
  const chosen = selectedDirection && directions.find((d) => d.id === selectedDirection.id)
  return chosen && selectedDirection.restated ? { ...chosen, title: selectedDirection.restated.title, question: selectedDirection.restated.question, shift: selectedDirection.restated.shift } : chosen
}

/**
 * A plan restates the chosen direction where the work showed it can support less or other than the direction
 * promised, so that no seat reads a direction the thesis has left behind: what a plan asks for, and its field.
 */
export function directionRule(paper: Paper): string {
  return chosenDirection(paper.state) ? '- direction: the selected direction as this plan takes it, or null when it holds as it stands. Where the plan argues less or other than the direction promises (for example where the data, the analyses or the literature cannot support part of it), restate its title, question and shift so that it promises no more than the thesis. It stays the same direction: restate it, never trade it for another.' : ''
}
export const directionField = (paper: Paper): Record<string, Schema> => chosenDirection(paper.state) ? { direction: nobj({ title: str(), question: str(), shift: str() }) } : {}

/** A direction a plan restated, kept beside the one chosen, which stays as it was proposed. */
export function restateDirection(paper: Paper, direction: any, behavior: string): void {
  const s = paper.state
  const now = chosenDirection(s)
  if (!now || !s.selectedDirection || !direction?.question) return
  // An empty shift keeps the one before only for the same question: a narrowed question would carry its promise on.
  const question = String(direction.question)
  const next = { title: String(direction.title || now.title), question, shift: String(direction.shift || (question === now.question ? now.shift : '')) }
  if (next.title === now.title && next.question === now.question && next.shift === now.shift) return
  s.selectedDirection.restated = { ...next, by: behavior }
  paper.journal({ event: 'direction-restated', behavior, id: s.selectedDirection.id, title: next.title, question: next.question, shift: next.shift })
}

/** What every seat reads about the paper; fullSchema gives a connected database's whole schema, for the steps that plan its analysis. */
export function briefBlock(paper: Paper, options: { fullSchema?: boolean } = {}): string {
  const { brief, plan } = paper.state
  const lines = [
    brief ? `Concern: ${brief.concern}\nContribution (as the seed states it): ${brief.contribution}\nObject type: ${brief.objectType}\nHost field: ${brief.field}\nAudience: ${brief.audience}` : '',
    plan ? `Thesis: ${plan.thesis}\nWorking title: ${plan.workingTitle}\nThe paper's noun: ${plan.noun}` : '',
    // The text speaks of its authors as the byline has them: one author is never "the authors".
    paper.config.authors?.length ? `The paper has ${paper.config.authors.length === 1 ? 'one author' : `${paper.config.authors.length} authors`}.` : '',
  ]
  const chosen = chosenDirection(paper.state)
  if (chosen) lines.push(`Selected direction: ${chosen.title}: ${chosen.question}${chosen.shift ? ` (shift: ${chosen.shift})` : ''}`)
  // A paper that is a systematic review carries the review's protocol into every prompt.
  const review = paper.config.literatureReview === 'load-bearing' ? literatureBlock(paper) : ''
  // A paper built on a world model reads the world model's claims closest to what it is about.
  const model = worldModelBlock(paper, [paper.state.seed.text, plan?.thesis ?? '', brief?.contribution ?? '', brief?.concern ?? ''].join(' '))
  const subject = paper.state.softwareSubject
  const extra = [model, materialsBlock(paper, options), measurementsBlock(paper), subject && softwareBlock(subject, paper.softwareRole ?? 'introduction', paper.state.softwareEvaluation), review, simulationsBlock(paper), systemBlock(paper)].filter(Boolean)
  return [lines.filter(Boolean).join('\n'), ...extra].join('\n\n')
}

export function sectionText(paper: Paper, sectionId: string): string {
  return paper.state.passages[sectionId]?.text ?? ''
}

/** The number a section prints with, or null for one printed without a number (the Limitations section). */
export function printedNumber(paper: Paper, sectionId: string): number | null {
  const numbered = (paper.state.outline?.sections ?? []).filter((sec) => sec.role !== 'limitations')
  const i = numbered.findIndex((sec) => sec.id === sectionId)
  return i < 0 ? null : i + 1
}

/** How a section is named to a model: its id, its title and the number it prints with, so a cross-reference is right. */
export function sectionName(paper: Paper, section: { id: string; title: string }): string {
  const n = printedNumber(paper, section.id)
  return `${section.id} ${section.title} (${n ? `printed as Section ${n}` : 'printed without a number'})`
}

/** The manuscript as the referees and the frame read it: sections tagged with their ids. */
export function manuscriptBlock(paper: Paper, withAbstract = true, withLedger = true): string {
  const parts: string[] = []
  const purpose = softwarePaperPurpose(paper.softwareRole)
  if (purpose) parts.push(`MANUSCRIPT PURPOSE: ${purpose}`)
  const { frame, outline } = paper.state
  // Production numbers are shown as they stand now, never as raw placeholders; the run's own counts go as counters, so
  // a replay that asks the same is keyed the same.
  const record = promptRecord(paper)
  if (frame && withAbstract) parts.push(`TITLE: ${paper.config.title || frame.title}\n\nABSTRACT: ${fillPlaceholders(frame.abstract, record).text}`)
  for (const section of outline?.sections ?? []) {
    const n = printedNumber(paper, section.id)
    parts.push(`[${section.id}] # ${section.title} (${n ? `printed as Section ${n}` : 'printed without a number'})\n\n${fillPlaceholders(sectionText(paper, section.id), record).text}`)
  }
  if (outline && withLedger && paper.config.ledgerAppendix === true) parts.push(`[Appendix A, generated from the claim ledger at typesetting: it changes when claims change, and is not edited directly] # Claim ledger\n\n${fillPlaceholders(ledgerAppendix(paper), record).text}`)
  return parts.join('\n\n')
}

const STATUS_WORDS: Record<string, string> = {
  supported: 'supported', narrowed: 'narrowed to its evidence', internal: "the authors' own work", assumed: 'premise',
  unsupported: 'hypothesis: no verified evidence', open: 'open',
}

/** The claim ledger as an appendix: every claim of the final argument, its kind, its standing and its evidence. */
export function ledgerAppendix(paper: Paper): string {
  const lines = activeClaims(paper).map((c) => {
    const keys = verifiedCitations(paper, c.id).map((cite) => `@${keyFor(paper, paper.state.works[cite.workId])}`)
    const evidence = keys.length ? ` [${keys.join('; ')}]` : ''
    return `- **${c.id}** (${c.kind.replace(/_/g, ' ')}${c.loadBearing ? ', load-bearing' : ''}; ${STATUS_WORDS[c.status] ?? c.status}${c.origin === 'review' ? `; from the literature review, the audit's uncertainty grade for this claim: ${c.uncertainty ?? 'moderate'}` : c.origin === 'system' ? '; added by the system' : '; from the seed'})${evidence}. ${c.text}`
  })
  return `Every claim of the final argument, as the claim ledger holds it: its kind, its standing, where it came from, and the verified sources it rests on.\n\n${lines.join('\n')}`
}

/** For prompts that edit stored text: what each placeholder in it stands for right now. */
export function placeholderLegend(paper: Paper, text: string): string {
  // A number already filled in as a counter is no placeholder of the text: only the text as sent is read for them.
  const keys = [...new Set([...asSent(text).matchAll(/\{\{\s*([A-Za-z0-9_.]+)\s*\}\}/g)].map((m) => m[1]))]
  if (!keys.length) return ''
  const record = promptRecord(paper)
  return `Text like {{run.calls}} is a placeholder for a number from this manuscript's own production record; it is filled in wherever the paper is shown and typeset. Keep placeholders as they are in edits. Current values: ${keys.map((k) => `{{${k}}} = ${record[k] ?? 'not recorded'}`).join('; ')}.`
}

export function referencesBlock(paper: Paper): string {
  const cited = paper.state.citations.filter((c) => c.status === 'verified')
  const seen = new Set<string>()
  const lines: string[] = []
  for (const cite of cited) {
    const work = paper.state.works[cite.workId]
    const key = keyFor(paper, work)
    if (seen.has(key)) continue
    seen.add(key)
    lines.push(`@${key}: ${authorYear(work)}. ${work.title}.${work.venue ? ` ${work.venue}.` : ''}`)
  }
  return lines.join('\n')
}

export function citationEvidenceBlock(paper: Paper): string {
  return paper.state.citations.filter((c) => c.status === 'verified').map((cite) => {
    const work = paper.state.works[cite.workId]
    const c = claim(paper, cite.claimId)
    return `[@${keyFor(paper, work)}] supports ${cite.claimId} ("${c?.text ?? ''}") with the passage: "${cite.passage}"`
  }).join('\n')
}

/**
 * A comment for the authors beside the text, never printed: the caution an agent keeps out of the paper (a claim with
 * no verified source, a limit of the work, a doubt). The same note on the same words is kept once.
 */
export function noteForAuthors(paper: Paper, note: Omit<AuthorNote, 'id' | 'at'>): void {
  const notes = (paper.state.authorNotes ??= [])
  const text = note.text.trim()
  if (!text || notes.some((n) => n.sectionId === note.sectionId && n.quote === note.quote && n.text === text)) return
  notes.push({ ...note, text, id: `N${notes.length + 1}`, at: new Date().toISOString() })
}
