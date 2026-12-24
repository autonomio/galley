// What a finding is, wherever galley reads its own work: the one question every
// reading asks (is this breaking?), the model that confirms a finding before
// anything is changed for it, and when a referee finding counts as settled, for
// the review loop and for the production record alike.
import { adjudicationAssignment, modelForPlace, modelSpec, type CatalogModel, type Place } from './model-catalog.js'
import { modelName } from './literature.js'
import type { Paper } from './paper.js'
import { HOUSE } from './prompts.js'
import { arr, bool, int, obj, str } from './schema.js'
import type { Category, Family, Finding } from './types.js'

/**
 * What breaks a paper: the one definition the plan review, the referees and the proof read by, and every confirmation
 * judges by. `paper` names what would break: the finished paper, the paper a plan will produce, or the printed paper.
 */
export function breakingRubric(paper = 'the finished paper'): string {
  return `A defect is breaking only if ${paper}:
1. states something false: a number, interval, direction or comparison its records contradict, or a description of its own method that its records contradict;
2. states as a finding or conclusion something its evidence does not support (an overclaim), as opposed to a limitation it already states;
3. contradicts itself on a substantive point: two values or definitions for the same thing, or a conclusion a section reverses;
4. leaves a reader unable to use a core part: an empty or unreadable table or figure, a section heading with no content, a result the text refers to that is not there, or, in print, something printed raw that must never be printed (a placeholder, a broken reference).
Nothing else is breaking: not wording, style, tone, repetition, formatting, reference metadata or layout, not the bookkeeping of a plan's own structure, not a method one would have chosen instead, and not a limitation the paper already states.`
}

/** How a reading reports what breaks: each defect with its quote and its evidence, and none at all where nothing breaks. */
export const REPORT_BREAKING = 'Report only what is breaking, each defect with the exact sentence or element it concerns and the exact words that show it breaks: the record entry, the passage, the other of two places that contradict each other, or, for a part a reader cannot use, what stands in its place. A defect without both is not reported. Finding none is a valid answer, and the expected one where the work is sound: there is no quota.'

/** The four ways a paper breaks, as notes and later readings name them. */
export const CATEGORIES: Record<Category, string> = { 1: 'false', 2: 'overclaim', 3: 'contradiction', 4: 'unusable' }

/** A defect as a reading reports it: how it breaks, the words it concerns, the words that show it, and what is wrong. */
export interface Claimed { category?: Category; quote: string; evidence?: string; problem: string }

/** A seat that reads, as it is asked: its family and, where the paper routes models, the model it is assigned. */
export interface Reader { seat: string; family: Family; assignedModel?: CatalogModel }

/**
 * Who confirms what a reader found: never the author's model, so no model judges a critique of its own work, and never
 * the reader's own. Where the paper routes models, it is the model adjudication would settle the reader's findings
 * with: one of another family where one is on, otherwise another model, unless the paper restricts its families.
 * Without routing, it is a seat whose family is neither the reader's nor the author's. None when no such model is on.
 */
export function confirmerOf(paper: Paper, finder: Reader): Reader | null {
  const { seats, referees, routing } = paper.config
  const candidates = [
    ...(['checker', 'challenger', 'verifier'] as const).map((seat) => ({ seat: seat as string, family: seats[seat] })),
    ...referees.map((r) => ({ seat: `referee:${r.seat}`, family: r.family })),
  ]
  if (!routing) return candidates.find((c) => c.family !== seats.author && c.family !== finder.family) ?? null
  const place = (seat: string) => seat.replace(/^referee:/, '') as Place
  const found = finder.assignedModel ?? modelForPlace(routing, place(finder.seat))
  const model = adjudicationAssignment(routing, found)
  // An adjudicator pinned to a slot can be the author's model or the reader's; neither confirms.
  if (!model || model.identity === found.identity || model.identity === modelForPlace(routing, 'author').identity) return null
  // The call goes as a seat the model already plays, so the journal reads as the routing does.
  const seat = candidates.find((c) => modelForPlace(routing, place(c.seat)).identity === model.identity)?.seat ?? 'adjudicator'
  return { seat, family: modelSpec(model).family, assignedModel: model }
}

const clip = (text: string) => text.length > 200 ? `${text.slice(0, 199)}…` : text

/**
 * Nothing is changed for what a reading found until a model that is neither the reader's nor the author's confirms it:
 * one short call that sees each defect, its quote and its evidence, and answers whether it holds. What it does not
 * confirm is dropped, and a note records it; with no such model on, every defect stands, and a note says so. The notes
 * name each model as a reader knows it, so they say which model found a defect and which judged it.
 */
export async function confirmBreaking<T extends Claimed>(paper: Paper, at: { behavior: string; target: string; finder: Reader; paper?: string }, found: T[]): Promise<T[]> {
  if (!found.length) return found
  const what = at.paper ?? 'the finished paper'
  const listed = (items: { d: T; reason?: string }[]) => items.map(({ d, reason }) => `"${clip(d.quote)}": ${clip(d.problem)}${reason ? ` (${clip(reason)})` : ''}`).join('; ')
  const finder = modelName(paper.modelFor(at.finder).model)
  const by = confirmerOf(paper, at.finder)
  if (!by) {
    paper.note(at.behavior, `${finder} reported these, and no model other than it and the author's was available to confirm them, so each stands unconfirmed: ${listed(found.map((d) => ({ d })))}`)
    return found
  }
  const reply = await paper.ask<any>({
    behavior: at.behavior, target: at.target, seat: by.seat, family: by.family, assignedModel: by.assignedModel,
    prompt: `${HOUSE}

A reading by another model reported the defects below as breaking ${what}. Nothing is changed for a defect until a second model confirms it: say for each whether it holds, judging only from what it quotes.
${breakingRubric(what)}
- holds: true when its evidence, as quoted, shows that what it quotes breaks ${what} in one of the four ways above.
- holds: false when the evidence does not show it, when the quote and the evidence do not bear on each other, or when what it describes is not breaking.
Give a verdict for each defect, by its number, with a one-sentence reason.

DEFECTS:
${found.map((d, i) => `${i + 1}. [${d.category ? `${d.category}, ${CATEGORIES[d.category] ?? 'breaking'}` : 'breaking'}] ${d.problem}\n  quote: "${d.quote}"\n  evidence: "${d.evidence ?? ''}"`).join('\n\n')}`,
    schema: obj({ verdicts: arr(obj({ n: int(), holds: bool(), reason: str() })) }),
  })
  const verdicts = new Map<number, { holds: boolean; reason: string }>((reply.verdicts ?? []).map((v: any) => [Number(v.n), { holds: v.holds === true, reason: String(v.reason ?? '') }]))
  const judged = found.map((d, i) => ({ d, holds: !!verdicts.get(i + 1)?.holds, reason: verdicts.get(i + 1)?.reason || 'not judged' }))
  const dropped = judged.filter((x) => !x.holds)
  if (dropped.length) paper.note(at.behavior, `${modelName(paper.modelFor(by).model)} did not confirm these, of what ${finder} reported, so each was dropped and nothing was changed for it: ${listed(dropped)}`)
  return judged.filter((x) => x.holds).map((x) => x.d)
}

/** A finding the review loop acts on: every one a referee reports now breaks the paper; a minor one is an earlier engine's. */
export const breaking = (f: Finding) => f.severity !== 'minor'

/**
 * Settled: answered and, for a material finding, the answer verified by the referee who raised it, or decided by a
 * third family in the text. galley never sets a finding aside on its own: a finding left aside is settled only by
 * a person's own decision.
 */
export const resolved = (f: Finding) => {
  if (f.status === 'open') return false
  if (f.status === 'noted') return f.assignee === 'humans'
  if (f.status === 'adjudicated' || f.status === 'applied' || f.status === 'dropped' || f.severity === 'minor') return true
  return f.dispositions.at(-1)?.verification?.outcome === 'verified'
}
