// The plan, read before a word of the paper is written. Once the argument is
// planned and outlined, families other than the author's read the whole plan:
// its question and direction, what it defines, every claim and what it rests
// on, the analysis of the data as it ran and the simulations as they ran. They
// report only what would break the paper the plan will produce, while that can
// still be changed, and another model confirms each finding before anything is
// changed for it: one of a family other than the finder's and the author's where
// one is on, otherwise another model, never the author's. The author revises
// the argument and the outline, and designs the simulations again where a
// finding is about them, until a reading finds nothing that is confirmed, at
// most three readings. What still stands then goes to the authors as notes,
// and drafting goes ahead: the review improves a plan, it never stops one.
import { breakingRubric, CATEGORIES, confirmBreaking, REPORT_BREAKING } from '../findings.js'
import type { Paper } from '../paper.js'
import { BLUEPRINT, HOUSE } from '../prompts.js'
import type { Behavior } from '../scheduler.js'
import { arr, bool, enm, int, nstr, obj, str } from '../schema.js'
import type { Category, Family, PlanFinding } from '../types.js'
import { activeClaims, briefBlock, directionField, directionRule, live, noteForAuthors, restateDirection, seatFamily } from './common.js'
import { planText } from './data.js'
import { applyClaims, applyOutline, claimRules, KINDS, outlineRules, positioningBlock } from './front.js'
import { designSimulations } from './simulate.js'

/** Readings of the plan: the first, and one after each of at most two revisions. */
export const PLAN_READINGS = 3
const ABOUT = ['argument', 'definition', 'analysis', 'simulation', 'evidence'] as const
/** What a reading of the plan asks would break. */
const PLANNED = 'the paper this plan will produce'

/** The whole plan, as the readers and the author see it. */
function dossier(paper: Paper): string {
  const s = paper.state
  const a = s.analysis
  return [
    briefBlock(paper, { fullSchema: true }),
    positioningBlock(paper),
    a?.plan.length ? `THE ANALYSIS OF THE DATA, as planned, reviewed by a statistician and run (its results are among the measurements above):\n${planText(a.plan)}${a.notComputed?.length ? `\nPlanned but not computed: ${a.notComputed.map((n) => `${n.id} (${n.why.split('\n').at(-1)})`).join('; ')}` : ''}` : '',
    `THE CLAIMS:\n${activeClaims(paper).map((c) => `- ${c.id} [${c.kind}, need ${c.need}${c.loadBearing ? ', load-bearing' : ''}${c.dependsOn.length ? `, rests on ${c.dependsOn.join(', ')}` : ''}] ${c.text}`).join('\n')}`,
    `THE OUTLINE:\n${s.outline!.sections.map((sec) => `${sec.id} ${sec.title} (about ${sec.words} words): ${sec.purpose} Establishes: ${sec.claimIds.join(', ') || 'none'}.`).join('\n')}\nFigures: ${s.figures.map((f) => `${f.id} in ${f.sectionId}: ${f.caption}`).join('; ') || 'none'}\nGlossary:\n${s.outline!.glossary.map((g) => `- ${g}`).join('\n') || '- none'}`,
  ].filter(Boolean).join('\n\n')
}

const listed = (findings: PlanFinding[]) => findings.map((f) => `${f.id} [${f.category} ${CATEGORIES[f.category] ?? 'breaking'}, ${f.about}${f.where ? `, ${f.where}` : ''}] ${f.problem}${f.quote ? ` Quote: "${f.quote}"` : ''}${f.evidence ? ` Evidence: "${f.evidence}"` : ''} Fix: ${f.fix}${f.answer ? `\n  The author ${f.answer.action === 'fixed' ? 'fixed it' : 'rebutted it'}: ${f.answer.how}` : ''}`).join('\n')

/** One family's reading of the plan: what would break the paper it will produce. */
async function readPlan(paper: Paper, seat: 'checker' | 'challenger', family: Family, reading: number, earlier: PlanFinding[]): Promise<PlanFinding[]> {
  const reply = await paper.ask<any>({
    behavior: 'plan-review', target: `reading-${reading}:${family}`, seat, family,
    prompt: `${HOUSE}

You are a referee reading the plan of a paper before any of it is written, so that what would break the paper can still be changed: its question and direction, what it defines, every claim and what it rests on, the analysis of the data as it ran, and the simulations as they ran.
${breakingRubric(PLANNED)}
In a plan, that is:
- 1: an analysis or simulation that computes something other than what the claim it serves says (the wrong window, event, baseline, population or unit), or a claim its results contradict;
- 2: a claim the data, the simulations or the literature as positioned cannot support, a claim that does not follow from the claims it rests on, or a headline that follows from the model's own definitions by algebra, put as what its simulation or analysis shows;
- 3: a definition that contradicts another one, or sections whose purposes contradict each other;
- 4: a claim or a section that rests on an analysis that was not computed, or a planned figure with nothing to show.
${REPORT_BREAKING} Do not report what a later step does: sources for the claims are found and verified after this reading, and the text is reviewed again once it is written.
For each finding give category (1 to 4), about (argument, definition, analysis, simulation or evidence), where (the ids it concerns: claims, sections, analyses or simulations), quote (the words of the plan it concerns, copied exactly), evidence (the words of the plan or its records that show it breaks, copied exactly), problem, and fix (what the plan should do instead).
${earlier.length ? `\nAn earlier reading found these, and the author revised the plan:\n${listed(earlier)}\nReport again any that still stand in the plan below, and anything new.\n` : ''}
${dossier(paper)}`,
    schema: obj({ findings: arr(obj({ category: enm(['1', '2', '3', '4']), about: enm([...ABOUT]), where: str(), quote: str(), evidence: str(), problem: str(), fix: str() })) }),
  })
  return (reply.findings ?? []).map((f: any) => ({
    id: '', reading, family, category: Number(f.category) as Category, about: ABOUT.includes(f.about) ? f.about : 'argument',
    where: String(f.where ?? ''), quote: String(f.quote ?? ''), evidence: String(f.evidence ?? ''), problem: String(f.problem ?? ''), fix: String(f.fix ?? ''),
  }))
}

/** The author's revision of the plan for what a reading found: the simulations designed again first, where it found them wanting. */
async function revisePlan(paper: Paper, found: PlanFinding[], reading: number): Promise<void> {
  const s = paper.state
  const author = seatFamily(paper, 'author')
  const simFindings = found.filter((f) => f.about === 'simulation')
  let redesigned = false
  if (simFindings.length && Object.keys(s.simulations ?? {}).length) {
    const { runs } = await designSimulations(paper, { behavior: 'plan-review', target: `simulations-${reading}`, request: `A reading of the paper's plan found these problems in its simulations. Design them again so that each is met, or keep a simulation as it is where the finding does not hold:\n${listed(simFindings)}` })
    if (Object.keys(runs).length) {
      s.simulations = runs
      for (const run of Object.values(runs)) {
        const p = run.result.provenance
        paper.journal({ event: 'simulated', id: run.id, method: p.method, size: p.size, seed: p.seed, fingerprint: p.fingerprint, ms: Math.round(p.runtimeMs), checks_ok: p.ok })
      }
      redesigned = true
    }
  }
  const reply = await paper.ask<any>({
    behavior: 'plan-review', target: `revision-${reading}`, seat: 'author', family: author,
    prompt: `${HOUSE}

${BLUEPRINT}

Referees from other model families read the plan of this paper before any of it was written, and found these problems:
${listed(found)}
${redesigned ? '\nThe simulations were designed again for the findings about them, and ran again: their results are in the plan below.\n' : ''}
Revise the plan so that it holds. Meet each finding in the plan, or, where it does not hold, say why. A finding about the analysis of the data cannot be met by running the analysis again at this point: revise the argument so that it rests only on what the analysis as it ran can support, narrowing or dropping the claims that rest on the rest, and say in your answer which analysis would settle it. The seed is the person's: keep its concern and its claims unless a finding shows one is wrong.
Return the whole plan as it should stand:
- thesis: the one sentence the paper argues.
- working_title: a plain working title.
- noun: the name the paper gives its central idea, method or artifact, if it has one (else an empty string).
- opens: 3 to 6 concrete next papers strangers could write because this one exists.
${directionRule(paper)}
${claimRules(paper, true)}
${outlineRules(paper)}
- answers: for each finding (${found.map((f) => f.id).join(', ')}), whether it was fixed or rebutted, and how.

${dossier(paper)}`,
    schema: obj({
      thesis: str(), working_title: str(), noun: str(), opens: arr(str()),
      claims: arr(obj({ id: nstr(), action: enm(['keep', 'reword', 'drop', 'add']), text: str(), kind: enm(KINDS), need: enm(['external', 'internal', 'none']), load_bearing: bool(), depends_on: arr(str()), reason: str(), ...(s.softwareSubject ? { software_evidence: arr(str()) } : {}) })),
      sections: arr(obj({ id: str(), title: str(), purpose: str(), claim_ids: arr(str()), words: int(), figures: arr(obj({ id: str(), caption: str(), spec: str() })) })),
      style: str(), glossary: arr(str()),
      answers: arr(obj({ id: str(), action: enm(['fixed', 'rebutted']), how: str() })),
      ...directionField(paper),
    }),
  })
  s.plan = { ...s.plan!, thesis: reply.thesis || s.plan!.thesis, workingTitle: reply.working_title || s.plan!.workingTitle, noun: reply.noun ?? s.plan!.noun, opens: reply.opens?.length ? reply.opens : s.plan!.opens }
  restateDirection(paper, reply.direction, 'plan-review')
  applyClaims(paper, reply.claims ?? [], 'plan-review')
  if (reply.sections?.length) applyOutline(paper, reply)
  for (const f of found) {
    const answer = (reply.answers ?? []).find((x: any) => x.id === f.id)
    if (answer) f.answer = { action: answer.action === 'rebutted' ? 'rebutted' : 'fixed', how: String(answer.how ?? '') }
  }
}

export const reviewPlan: Behavior = {
  id: 'plan-review', stage: 'skeleton', improver: true, title: 'Read the plan before drafting',
  ready: (paper) => {
    const s = paper.state
    // A paper whose drafting has begun keeps the plan it is written to.
    if (!live(paper) || !s.outline || !s.plan || s.planReview || paper.config.off.includes('plan-review') || Object.keys(s.passages).length) return []
    return [{
      key: 'plan-review:plan', label: 'the plan, by the other families',
      run: async () => {
        const author = seatFamily(paper, 'author')
        // Each reader is a family other than the author's, the checker's first.
        const readers = (['checker', 'challenger'] as const).map((seat) => ({ seat, family: seatFamily(paper, seat) }))
          .filter((r, i, all) => r.family !== author && all.findIndex((x) => x.family === r.family) === i)
        const findings: PlanFinding[] = []
        let open: PlanFinding[] = []
        let readings = 0
        while (readers.length && readings < PLAN_READINGS) {
          readings++
          const earlier = findings.filter((f) => f.reading === readings - 1)
          // Only what another model confirms is revised for, and the plan holds once a reading leaves nothing confirmed.
          const found = (await Promise.all(readers.map(async (r) => {
            const read = await readPlan(paper, r.seat, r.family, readings, earlier)
            return confirmBreaking(paper, { behavior: 'plan-review', target: `confirm-${readings}:${r.family}`, finder: r, paper: PLANNED }, read)
          }))).flat()
          found.forEach((f, i) => { f.id = `R${readings}.${i + 1}` })
          findings.push(...found)
          open = found
          paper.journal({ event: 'plan-review', reading: readings, findings: found.length })
          if (!found.length || readings === PLAN_READINGS) break
          await revisePlan(paper, found, readings)
        }
        const s = paper.state
        // A plan no other family read does not hold: it was never read.
        s.planReview = { readings, holds: readings > 0 && !open.length, findings }
        // What still stands goes to the authors, as does any analysis the argument was narrowed around; one the author
        // rebutted was not narrowed around, and its rebuttal stays in the record of the reading.
        for (const f of open) noteForAuthors(paper, { sectionId: null, quote: '', text: `The reading of the plan before drafting left this open (${CATEGORIES[f.category] ?? 'breaking'}, ${f.about}${f.where ? `, ${f.where}` : ''}): ${f.problem} What would settle it: ${f.fix}`, kind: 'caution', seat: 'checker', family: f.family, behavior: 'plan-review' })
        for (const f of findings.filter((x) => x.about === 'analysis' && x.answer?.action === 'fixed' && !open.includes(x))) noteForAuthors(paper, { sectionId: null, quote: '', text: `A reading of the plan found this in the analysis of the data (${f.where || 'the analysis'}): ${f.problem} The argument was revised around it, as the analysis could not run again: ${f.answer!.how}`, kind: 'caution', seat: 'author', family: author, behavior: 'plan-review' })
        if (!readers.length) paper.note('plan-review', 'No family other than the author\'s was available to read the plan, so drafting starts from the plan as it was made.', true)
        paper.save()
      },
      // A plan that could not be read is drafted as it was made; the sign-off sheet says why.
      skip: () => {
        paper.state.planReview = { readings: 0, holds: false, findings: [] }
        paper.note('plan-review', 'The plan could not be read before drafting, so the paper is written from the plan as it was made.', true)
      },
    }]
  },
}
