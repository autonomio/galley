// From an outline with settled evidence to a manuscript: draft each section,
// check it against its claims, draw its figures, and write its frame.
import { execFile } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import type { Paper } from '../paper.js'
import { HOUSE, placeholderGuide, STYLE } from '../prompts.js'
import type { Behavior, Target } from '../scheduler.js'
import { arr, enm, obj, str } from '../schema.js'
import { applyExact, dropUnknownCitations, words } from '../text.js'
import type { Figure, Passage, Section } from '../types.js'
import { activeClaims, briefBlock, citableKeys, claimsBlock, keyFor, live, manuscriptBlock, noteForAuthors, now, planHeld, seatFamily, sectionName, sectionText } from './common.js'
import { verifyCitationsSettled } from './truth.js'
import { awaitsReview } from './front.js'
import { literatureBlock, REVIEW_SECTION, REVIEW_SECTION_RULES, reviewName } from '../literature.js'
import { keepQuotes, refreshChecklist, reviewAbstract } from '../prisma.js'
import { simulationSeries } from '../simulations.js'
import { fillPlaceholders, productionRecord, promptRecord } from '../record.js'
import { chartCatalog, panelLabels } from '../charts.js'
import { calledOut } from './proof.js'

const knownKeys = citableKeys

function figureNumbers(paper: Paper): Map<string, number> {
  const numbers = new Map<string, number>()
  let n = 0
  for (const section of paper.state.outline?.sections ?? []) {
    for (const fig of paper.state.figures.filter((f) => f.sectionId === section.id && f.status !== 'skipped')) numbers.set(fig.id, ++n)
  }
  return numbers
}

export function setPassage(paper: Paper, sectionId: string, text: string, by: Passage['revisions'][number]['by'], reason: string): void {
  const passage = paper.state.passages[sectionId] ?? { sectionId, text: '', revisions: [], checked: 'unchecked' as const }
  if (passage.text === text) return
  passage.text = text
  passage.revisions.push({ at: now(), text, by, reason })
  passage.checked = 'unchecked'
  paper.state.passages[sectionId] = passage
}

export const draft: Behavior = {
  id: 'draft', stage: 'skeleton', improver: false, title: 'Draft passage',
  ready: (paper) => {
    const s = paper.state
    if (!live(paper) || !s.outline || !planHeld(paper)) return []
    const evidenceOff = paper.config.off.includes('find-evidence')
    return s.outline.sections
      // The review section waits for Canary's findings, and the outline's own review of the literature for Canary to end;
      // every other section, for its evidence.
      .filter((section) => !s.passages[section.id] && (section.id === REVIEW_SECTION ? s.literature?.status === 'done' : !awaitsReview(paper, section) && (evidenceOff || verifyCitationsSettled(paper, section.claimIds))))
      .map((section): Target => ({
        key: `draft:${section.id}`, label: `${section.id} ${section.title}`,
        run: async () => {
          const family = seatFamily(paper, 'author')
          const numbers = figureNumbers(paper)
          const figures = s.figures.filter((f) => f.sectionId === section.id && f.status !== 'skipped')
          const reply = await paper.ask<any>({
            behavior: 'draft', target: section.id, seat: 'author', family,
            prompt: `${HOUSE}

${STYLE}

Write one section of the paper in Pandoc Markdown.

${briefBlock(paper)}
Venue: ${paper.config.venue}. Style for this venue and field: ${s.outline!.style}
Glossary: ${s.outline!.glossary.join('; ')}

The whole paper, so you know what the other sections cover:
${s.outline!.sections.map((sec) => `${sectionName(paper, sec)}: ${sec.purpose}`).join('\n')}

YOUR SECTION: ${sectionName(paper, section)}
Purpose: ${section.purpose}
Length: about ${section.words} words.
${figures.length ? `Figures placed after this section's text, to refer to by number: ${figures.map((f) => `Figure ${numbers.get(f.id)}: ${f.caption}`).join('; ')}` : ''}

Claims this section establishes, with their evidence:
${claimsBlock(paper, section.claimIds) || '(none; this section connects and frames)'}

Rules:
- Every factual sentence states one of the claims above or connects them. Add no new factual claims, numbers or names.
- Refer to another section by the number it prints with, as listed above (Section 5), never by its id.
- A statement about what the data or an analysis shows agrees with the measurement it rests on. Where the paper reads a result differently from what an analysis recorded (for example under a stricter definition), it says so where it states the result: what the record holds, and why the paper reads it as it does.
- Define a term, symbol or quantity only in the section whose purpose it is (see the whole paper above). Every other section uses it as defined there, pointing to that section or definition where a reader needs it, and never defines it again; the introduction names the central idea in a sentence, not its full definition. Each symbol stands for one thing only.
- Cite only with the keys given above, in Pandoc form: [@key] or [@key1; @key2], or @key for a narrative citation. Cite a claim's evidence where the claim is made. Never cite a key that is not listed.
- A claim without verified evidence is stated plainly, like the paper's other claims, and gets a note for the authors saying it has no verified source.
- notes: everything the authors should know about this section that the text must not say: a claim with no verified source, a limit of the work, a doubt, a caution.${paper.config.literatureReview === 'load-bearing' && s.literature?.status === 'done' ? ' The exception: this paper is the literature review, and its Limitations section (or the Limitations subsection of its discussion) states the review\'s limits as given with the review; there they are text, not notes.' : ''} Each note gives quote (the exact words of your section it concerns, copied character for character) and note (one or two sentences to the authors).
- Do not write the section heading. You may use ## subheadings if the section is long.
- Numbers about how this manuscript itself was produced may be written only as these placeholders, which are filled in from the production record at typesetting:
${placeholderGuide()}
${section.id === REVIEW_SECTION ? `\n${literatureBlock(paper)}\n\n${REVIEW_SECTION_RULES}\n` : ''}
Return markdown (the section body), used_claims (ids of the claims you stated) and notes.`,
            schema: obj({ markdown: str(), used_claims: arr(str()), notes: arr(obj({ quote: str(), note: str() })) }),
          })
          // A section a person wrote while it was being drafted is theirs: the draft is not used.
          if (s.passages[section.id]) {
            paper.note('draft', `${section.id} was written in the editor while it was being drafted; that text stands.`)
            return
          }
          const { text, dropped } = dropUnknownCitations(String(reply.markdown ?? '').trim(), knownKeys(paper))
          // A draft with no text is no draft: the step fails, and is tried again, rather than settle with no passage.
          if (!text) throw new Error(`the draft of ${section.id} came back empty`)
          if (dropped.length) paper.note('draft', `${section.id}: removed citations to unknown keys ${[...new Set(dropped)].join(', ')}`)
          setPassage(paper, section.id, text, { kind: 'agent', family, model: paper.modelFor({ seat: 'author', family }).model, seat: 'author', behavior: 'draft' }, 'first draft')
          // The caution the text leaves out goes beside it, for the authors.
          for (const n of reply.notes ?? []) noteForAuthors(paper, { sectionId: section.id, quote: text.includes(String(n.quote ?? '')) ? String(n.quote) : '', text: String(n.note ?? ''), kind: /source|evidence|verif|cit/i.test(String(n.note)) ? 'unverified' : 'caution', seat: 'author', family, behavior: 'draft' })
          // A claim the section states without a verified source is flagged for the authors even when the draft did not say so.
          for (const c of activeClaims(paper).filter((k) => section.claimIds.includes(k.id) && k.status === 'unsupported' && (reply.used_claims ?? []).includes(k.id))) {
            if (!(paper.state.authorNotes ?? []).some((n) => n.sectionId === section.id && n.kind === 'unverified' && n.text.includes(c.id))) noteForAuthors(paper, { sectionId: section.id, quote: '', text: `${c.id} has no verified source: "${c.text}" Cite a source for it, or cut it.`, kind: 'unverified', seat: 'author', family, behavior: 'draft' })
          }
          paper.save()
        },
      }))
  },
}

export const fidelity: Behavior = {
  id: 'fidelity', stage: 'truth', improver: true, title: 'Check fidelity',
  ready: (paper) => {
    const s = paper.state
    if (!live(paper) || !s.outline) return []
    return s.outline.sections
      .filter((section) => section.role !== 'limitations' && s.passages[section.id] && !s.passages[section.id].revisions.some((r) => r.reason.startsWith('fidelity')) && s.passages[section.id].checked === 'unchecked')
      .map((section): Target => ({
        key: `fidelity:${section.id}`, label: `${section.id} against its claims`,
        run: async () => {
          const family = seatFamily(paper, 'checker')
          const text = sectionText(paper, section.id)
          const reply = await paper.ask<any>({
            behavior: 'fidelity', target: section.id, seat: 'checker', family,
            prompt: `${HOUSE}

${STYLE}

Check one section of a manuscript against the claims and evidence it is allowed to state. Report each sentence that says more than its claim or passage supports (overclaim), states a fact that is not among the claims (unsupported), cites a key whose passage does not back the sentence (miscite), contradicts another claim (contradiction), or breaks the style rules (style). For each, give the exact text to replace (old, copied character for character from the section, long enough to be unique) and its replacement (new): the smallest change that makes the sentence faithful. Fix an overclaim by stating exactly what the evidence supports, plainly; never by adding a hedge (may, might, could, appears, suggests) or a caveat. When a citation is wrong, remove or replace its key; never write an author's name in its place. Placeholders like {{run.calls}} are filled in later and are allowed. Report nothing for sentences that are fine.

Section ${section.id} ${section.title} (purpose: ${section.purpose}):
"""
${text}
"""

Claims and evidence for this section:
${claimsBlock(paper, section.claimIds) || '(none)'}${section.id === REVIEW_SECTION || (paper.config.literatureReview === 'load-bearing' && paper.state.literature?.status === 'done') ? `\n\nThis section reports a ${reviewName(paper.state.literature)}. Each citation's passage is an excerpt of the full text the review read, and the review's audit, in a session separate from the one that read them, checked every finding against those texts: report a miscite only when a passage is about something else or contradicts the sentence, not because the excerpt leaves out a detail the finding states. Besides its findings the section may state the review's method, ${paper.config.literatureReview === 'load-bearing' ? 'limits, ' : ''}disagreements and open questions as given here:\n${literatureBlock(paper)}` : ''}`,
            schema: obj({ issues: arr(obj({ problem: enm(['overclaim', 'unsupported', 'miscite', 'contradiction', 'style']), severity: enm(['minor', 'material']), old: str(), new: str() })) }),
          })
          // The fixes go into the section as it stands now: a person may have changed it while the check ran.
          const current = sectionText(paper, section.id)
          let next = current
          let applied = 0
          let missed = 0
          for (const issue of reply.issues ?? []) {
            const changed = applyExact(next, issue)
            if (changed === null) { missed++; continue }
            next = changed
            applied++
          }
          const { text: clean } = dropUnknownCitations(next, knownKeys(paper))
          if (clean !== current) setPassage(paper, section.id, clean, { kind: 'agent', family, model: paper.modelFor({ seat: 'checker', family }).model, seat: 'checker', behavior: 'fidelity' }, `fidelity: ${applied} fixes`)
          s.passages[section.id].checked = missed ? 'changes_requested' : 'faithful'
          if (missed) paper.journal({ event: 'fidelity_unanchored', section: section.id, count: missed })
          paper.save()
        },
      }))
  },
}

function typst(args: string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => execFile('typst', args, { cwd, timeout: 120_000 }, (error, _stdout, stderr) => error ? reject(new Error(stderr || error.message)) : resolve(stderr)))
}

/** What a figure shows as drawn: a drawing's specification and Typst source, or a chart's panels and the series each draws. */
function asDrawn(paper: Paper, fig: Figure): string {
  if (fig.kind !== 'chart' || !fig.chart) return `Its specification: ${fig.spec}\n\nIts Typst source:\n"""\n${fig.source ?? ''}\n"""`
  const about = new Map(chartCatalog(paper).map((d) => [d.ref, d.about]))
  const panels = fig.chart.panels.map((panel, i) => {
    const labels = panelLabels(panel)
    return [
      `Panel ${i + 1} (${panel.kind}): horizontal axis "${panel.x}"${panel.xUnit ? ` (${panel.xUnit})` : ''}, vertical axis "${panel.y}"${panel.unit && panel.unit !== '1' ? `; the measured quantity is in ${panel.unit}` : ''}${panel.group ? `; its series are told apart by "${panel.group}"` : ''}. It draws, under these labels:`,
      ...panel.data.map((ref, j) => `- "${labels[j]}": ${about.get(ref) ?? ref}`),
      ...panel.marks.map((m) => `- a reference line at ${m.axis} = ${m.value}, labelled "${m.label}"`),
    ].join('\n')
  })
  return `${panels.join('\n\n')}${fig.source ? `\n\nThe specification Astetik drew it from:\n${fig.source}` : ''}`
}

/**
 * Once a figure is drawn, a family other than the author's reads its caption, and every passage of the text that refers
 * to it, against what was drawn. What they state that the figure does not show goes back to the author, who fixes the
 * caption or the sentence with exact edits; the figure stays as drawn. An improvement: when the reading cannot be made,
 * the figure stands and a note says so.
 */
export async function matchDrawing(paper: Paper, fig: Figure, behavior: string): Promise<void> {
  const n = figureNumbers(paper).get(fig.id)
  if (!n) return
  try {
    const record = promptRecord(paper)
    const drawn = asDrawn(paper, fig)
    // The text refers to a figure by its number. Each paragraph that does is read whole, so that a sentence going on
    // about the figure ("its upper panel") is read too.
    const passages = (paper.state.outline?.sections ?? []).flatMap((sec) => sectionText(paper, sec.id).split(/\n\s*\n/)
      .filter((p) => calledOut(p, n)).map((text) => ({ sectionId: sec.id, text: text.trim() })))
    const reply = await paper.ask<any>({
      behavior, target: `as-drawn:${fig.id}`, seat: 'checker', family: seatFamily(paper, 'checker'),
      prompt: `${HOUSE}

Figure ${n} of a paper has just been drawn. Below is what it shows as drawn, then its caption and the passages of the text that refer to it. Report each statement, in the caption or in a sentence of these passages that describes the figure, that the figure as drawn does not show: a series, panel, quantity, comparison, label, reference line or value it says the figure shows that is not drawn. Report nothing else: not the figure's design, not the prose, not the research. None is an expected answer: when the caption and the sentences say only what the figure shows, return no mismatches. For each, give where (${fig.id} for the caption, or the id in brackets of the passage), quote (the words concerned, copied character for character) and problem (what the figure does not show).

FIGURE ${n} AS DRAWN:
${drawn}

[${fig.id}] CAPTION:
${fillPlaceholders(fig.caption, record).text}
${passages.length ? `\nPASSAGES THAT REFER TO FIGURE ${n}:\n${passages.map((p) => `[${p.sectionId}] ${fillPlaceholders(p.text, record).text}`).join('\n\n')}\n` : ''}`,
      schema: obj({ mismatches: arr(obj({ where: str(), quote: str(), problem: str() })) }),
    })
    const found: { where: string; quote: string; problem: string }[] = (reply.mismatches ?? [])
      .map((m: any) => ({ where: String(m.where ?? '').replace(/[[\]]/g, '').trim(), quote: String(m.quote ?? ''), problem: String(m.problem ?? '').trim() }))
      .filter((m: { problem: string }) => m.problem)
    if (!found.length) return
    const author = seatFamily(paper, 'author')
    const answer = await paper.ask<any>({
      behavior, target: `as-drawn-fix:${fig.id}`, seat: 'author', family: author,
      prompt: `${HOUSE}

A reader from another family compared Figure ${n}, as drawn, with its caption and the passages of the text that refer to it, and found statements the figure does not show:
${found.map((m, i) => `${i + 1}. [${m.where}] "${m.quote}": ${m.problem}`).join('\n')}

The figure stays as drawn. Fix each statement with exact edits, so that the caption and the sentences describe only what the figure shows: in is ${fig.id} for the caption or the id in brackets of the passage, old is copied character for character from it below, and new replaces it; {{placeholders}} stay as they are where they belong. A sentence of a passage keeps every number, citation and claim it states: only what it says the figure shows changes. The caption names no internal identifier and refers to no section by its number. Change nothing else.

FIGURE ${n} AS DRAWN:
${drawn}

[${fig.id}] CAPTION:
"""
${fig.caption}
"""
${passages.map((p) => `\n[${p.sectionId}]\n"""\n${p.text}\n"""`).join('\n')}`,
      schema: obj({ edits: arr(obj({ in: str(), old: str(), new: str() })) }),
    })
    let caption = fig.caption
    const texts = new Map<string, string>()
    for (const edit of answer.edits ?? []) {
      const id = String(edit.in ?? '').replace(/[[\]]/g, '').trim()
      const change = { old: String(edit.old ?? ''), new: String(edit.new ?? '') }
      if (id === fig.id) { caption = applyExact(caption, change) ?? caption; continue }
      // Only a passage that refers to the figure is changed here.
      if (!passages.some((p) => p.sectionId === id && applyExact(p.text, change) !== null)) continue
      const after = applyExact(texts.get(id) ?? sectionText(paper, id), change)
      if (after !== null) texts.set(id, after)
    }
    const by = { kind: 'agent' as const, family: author, model: paper.modelFor({ seat: 'author', family: author }).model, seat: 'author' as const, behavior }
    for (const [id, text] of texts) setPassage(paper, id, text, by, `made to say only what Figure ${n} shows`)
    const changed = texts.size + (caption === fig.caption ? 0 : 1)
    fig.caption = caption
    paper.journal({ event: 'figure-as-drawn', figure: fig.id, found: found.length, changed })
    paper.note(behavior, `Figure ${n}'s caption or the text that refers to it stated what the figure does not show (${found.slice(0, 3).map((m) => m.problem.slice(0, 200)).join(' | ')}); ${changed} caption${changed === 1 ? '' : 's'} or section${changed === 1 ? '' : 's'} changed to say what it shows.`)
    paper.save()
  } catch (error) {
    paper.note(behavior, `Figure ${n}'s caption and the text that refers to it were not compared with the figure as drawn: ${(error as Error).message.slice(0, 300)}`)
  }
}

export const figure: Behavior = {
  id: 'figure', stage: 'substance', improver: true, title: 'Make figure',
  ready: (paper) => {
    const s = paper.state
    if (!live(paper) || !s.outline || !planHeld(paper)) return []
    // A chart is drawn by Astetik in the story step; this draws the rest.
    return s.figures.filter((f) => f.status === 'planned' && f.kind !== 'chart').map((fig): Target => ({
      // A figure a reader sent back is drawn again as a step of its own: the first drawing's step is long settled.
      key: fig.redraws ? `figure:${fig.id}:redraw${fig.redraws}` : `figure:${fig.id}`, label: fig.id,
      run: async () => {
        const dir = paper.path('build', 'figures')
        mkdirSync(dir, { recursive: true })
        const lastError = paper.state.notes.filter((n) => n.behavior === `figure:${fig.id}`).pop()?.text
        // Drawn again after review, a figure follows the section as it now reads, so the two say the same.
        const sectionNow = paper.state.passages[fig.sectionId]?.text.slice(0, 9000) ?? ''
        const reply = await paper.ask<any>({
          behavior: 'figure', target: fig.id, seat: 'author', family: seatFamily(paper, 'author'),
          prompt: `${HOUSE}

Draw one figure for the paper as a standalone Typst document (Typst 0.15). Use only built-in Typst: rect, circle, ellipse, line, polygon, path, place, grid, stack, box, block, align, text, table, arrows drawn with line and polygon. Do not import packages. Design it at the size it will be printed, which is exactly the size you draw it: start with #set page(width: 14cm, height: auto, margin: 6pt) and #set text(font: "New Computer Modern", size: 9pt), keep every label at 8pt or larger, and keep the figure no wider than it is tall by more than about two to one, so it stays legible on a printed page; stack or wrap rows rather than running one long row. Keep it clean and legible in greyscale with one accent colour (rgb("#2b5797")). The figure must show only what the paper describes; no invented data. Print no internal identifier (no claim, dataset, scenario, simulation, plan or section id such as C12, D1, S2 or P3): name each thing as the text names it. Put no citation or author–year reference inside the figure; the caption and the text cite. Put no note, paragraph or explanation inside the figure either: the caption explains it, so the figure carries only its labels, axis titles and legend.

${briefBlock(paper)}
Figure: ${fig.caption}
Specification: ${fig.spec}
Section it illustrates: ${paper.state.outline!.sections.find((sec) => sec.id === fig.sectionId)?.title}
Relevant claims:
${claimsBlock(paper, paper.state.outline!.sections.find((sec) => sec.id === fig.sectionId)?.claimIds ?? [])}
${sectionNow ? `\nThe section as it now reads; the figure and its caption must agree with it (its counts, categories, statuses and wording):\n"""\n${sectionNow}\n"""\n` : ''}${simulationSeries(paper) ? `\n${simulationSeries(paper)}\nChart a simulation only from these values, and label the axes with the quantities and units the paper uses.` : ''}
${lastError ? `\nThe previous attempt failed to compile with: ${lastError}\nFix that.` : ''}${fig.revise ? `\nIn the typeset paper, a reader found this in the figure: ${fig.revise}\nDraw it again without that defect.` : ''}
A number may be written as its {{placeholder}}; it is filled in with its recorded value before the figure is drawn.

Return typst (the complete document source), and caption: the caption as it should print under the figure. Keep the current caption unless it no longer matches the figure as drawn or the section as it reads; never name an internal identifier in it, never refer to a section by its number (remove any such reference), and write any mathematics in it in LaTeX between dollar signs ($W_t$, not W_t).`,
          schema: obj({ typst: str(), caption: str() }),
        })
        // A figure is a picture: its numbers are written in before it is drawn, never left as placeholders. No label is
        // set smaller than 8pt, whatever the drawing asked for, so it stays legible at the size it is printed.
        const source = fillPlaceholders(String(reply.typst ?? ''), productionRecord(paper)).text
          .replace(/size:\s*(\d+(?:\.\d+)?)pt/g, (setting: string, size: string) => Number(size) < 8 ? 'size: 8pt' : setting)
        writeFileSync(`${dir}/${fig.id}.typ`, source)
        try {
          await typst(['compile', `${fig.id}.typ`, `${fig.id}.png`, '--ppi', '600'], dir)
        } catch (error) {
          const message = (error as Error).message.slice(0, 600)
          paper.state.notes.push({ at: now(), behavior: `figure:${fig.id}`, text: message })
          paper.save()
          throw new Error(`figure ${fig.id} did not compile: ${message}`)
        }
        fig.status = 'rendered'
        fig.file = `figures/${fig.id}.png`
        fig.source = source
        if (String(reply.caption ?? '').trim()) fig.caption = String(reply.caption).trim()
        delete fig.revise
        paper.save()
        // The author keeps its caption unless it sees it no longer fits; another family reads it against the drawing.
        await matchDrawing(paper, fig, 'figure')
      },
      skip: () => { fig.status = 'skipped' },
    }))
  },
}

function fidelityDone(paper: Paper, section: Section): boolean {
  return paper.config.off.includes('fidelity') || paper.isSettled(`fidelity:${section.id}`)
}

/** The run goes on after the frame is written, so its numbers are placeholders, filled in wherever the paper is shown. */
export const FRAME_NUMBERS = 'Write any number about this manuscript\'s own production as its placeholder from the list below (for example {{run.hours}}), never as a figure: the run is still going, and placeholders are filled in when the paper is typeset.'

export const frame: Behavior = {
  id: 'frame', stage: 'manuscript', improver: false, title: 'Write frame',
  ready: (paper) => {
    const s = paper.state
    if (!live(paper) || !s.outline || s.frame) return []
    if (!s.outline.sections.every((sec) => s.passages[sec.id] && fidelityDone(paper, sec))) return []
    if (s.figures.some((f) => f.status === 'planned' && !paper.config.off.includes('figure'))) return []
    return [{
      key: 'frame:paper', label: 'title, abstract and keywords',
      run: async () => {
        // A paper that is the literature review writes its abstract to PRISMA 2020 for Abstracts, from Canary's checklist.
        await refreshChecklist(paper)
        const review = reviewAbstract(paper)
        const reply = await paper.ask<any>({
          behavior: 'frame', target: 'paper', seat: 'author', family: seatFamily(paper, 'author'),
          prompt: `${HOUSE}

${STYLE}

Write the frame of this manuscript.
- title: at most 15 words, specific, carrying the paper's noun if it has one; no colon-subtitle unless the field expects it.${review?.title ? ` ${review.title}` : ''}
- abstract: ${review?.rule ?? `150 to 250 words, one paragraph, no citations: the problem, what the paper contributes, how the contribution is supported, and what it opens. State only what the manuscript states. ${FRAME_NUMBERS}`}
- keywords: 5 to 7.${review ? `\n- items: ${review.items}` : ''}

${placeholderGuide()}${review ? `\n\n${review.record}` : ''}

${briefBlock(paper)}

MANUSCRIPT:
${manuscriptBlock(paper, false)}`,
          schema: obj({ title: str(), abstract: str(), keywords: arr(str()), ...(review ? { items: review.schema } : {}) }),
        })
        s.frame = { title: reply.title, abstract: reply.abstract, keywords: reply.keywords ?? [], limitations: '', opens: '' }
        if (review) keepQuotes(paper, reply.items)
        paper.save()
      },
    }]
  },
}

export const manuscriptWords = (paper: Paper) => Object.values(paper.state.passages).reduce((n, p) => n + words(p.text), 0)
