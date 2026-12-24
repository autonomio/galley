# A recorded Canary review

The PRISMA 2020 work (#95, #97–#107) is tested against this one finished Canary review, offline. Galley upgrades Canary to the tip of its main before every use (#89), so a test against a live Canary would change whenever Canary does, and a live review takes hours.

## The review

- Run `galley-prisma-fixture-96-202612241604`, submitted on 2026-12-24 through galley's own `submitReview`, with the declaration a paper's review sends and a target of 8 papers. It took galley's normal path: Canary at the tip of its main, on the service galley started, searching with galley's OpenAlex key. `recording.json` has every detail.
- The question: *In randomized controlled trials of primary total knee arthroplasty, how much does intravenous tranexamic acid reduce total blood loss compared with placebo?* It is narrow and clinical, and its trials report one outcome in one unit, so that Canary has figures to group (#103).
- Canary 0.36.5, commit `67149ea`. All 34 engine sources the bundle records match the installed copy (`canary.engine_sources_matching` in `recording.json`), so the run was made on that copy.
- Canary took 98 minutes and ended the run `partial` and answered, from 8 papers (3 core, 5 supporting). It holds 9 studies with 10 results, 9 of them with an estimate and its confidence interval, and 5 syntheses: two summaries of effect estimates without a meta-analysis, two results imported from earlier meta-analyses, and one narrative synthesis. None is a statistical synthesis, and no analysis was imported, so `analyses.json` is empty. No one assessed the studies' risk of bias, the syntheses' bias from missing results or their certainty: `assessments.json`, `missing-results.json` and `certainty.json` hold the studies and syntheses with no judgement.
- Canary's checklist has 11 items complete, 25 partial and 18 missing. The title is not reported as a systematic review: its list of unfinished work names the one search, which stopped at its page limit (5 pages, 1,000 of 2,314 matches), 982 records still to screen, a report read in full without an eligibility decision, and screening that stopped at the paper target.
- The recorder then added these decisions with `POST /api/runs/{key}/review-decisions`, shaped as Canary's dashboard records them, by "Fixture Author":
  - `disclosure:registration`: unregistered;
  - `disclosure:support`: none;
  - `disclosure:materials:extracted_data`: on request, with no contact given, so that Canary warns about it (#102);
  - `prisma:23a:1`: reported, the authors' answer to an element of checklist item 23a (#101).

## The files

| Route | File | Size | Kept |
|:---|:---|---:|:---|
| `GET /api/runs` | `runs.json` | 26 B | this run's row, with only the fields galley reads |
| `GET /api/runs/{key}` | `run.json` | 88 B | only the fields galley reads |
| `GET /api/runs/{key}/bundle` | `bundle.json` | 257 KB | only the fields galley reads, of 8.9 MB |
| `GET /api/runs/{key}/prisma/checklist` | `prisma/checklist.json` | 130 KB | whole |
| `GET /api/runs/{key}/prisma/methods` | `prisma/methods.json` | 472 KB | whole |
| `GET /api/runs/{key}/prisma/protocol` | `prisma/protocol.json` | 6 KB | whole |
| `GET /api/runs/{key}/prisma/report` | `prisma/report.html` | 112 KB | whole |
| `GET /api/runs/{key}/studies` | `studies.json` | 947 KB | whole |
| `GET /api/runs/{key}/syntheses` | `syntheses.json` | 11 KB | whole |
| `GET /api/runs/{key}/analyses` | `analyses.json` | 73 B | whole |
| `GET /api/runs/{key}/assessments` | `assessments.json` | 3 KB | whole |
| `GET /api/runs/{key}/missing-results` | `missing-results.json` | 1 KB | whole |
| `GET /api/runs/{key}/certainty` | `certainty.json` | 2 KB | whole |
| `GET /api/runs/{key}/review-decisions` | `review-decisions.json` | 3 KB | whole |

The runs list and the run carry this machine's paths and process IDs, and the bundle is large, so these keep only the fields galley reads, as `reads.ts` lists them. Importing the trimmed bundle gives the same paper as importing the whole one. The other routes are kept whole: they hold nothing of this machine, and a field galley comes to read from them is already there. Most of their bytes are the study table's editions in `studies.json` and the appendix sections in `prisma/methods.json`. The JSON is compact; read it with `jq`.

## In tests

```ts
import { reviewBundle } from '../../src/engine/literature.js'
import { recorded, replayCanary } from '../fixtures/canary-review/replay.js'

const replay = await replayCanary() // serves the recording on a free port and points CANARY_RUNS_PORT at it
try {
  const bundle = await reviewBundle(replay.key) // galley's own client, answered from the recording
  const checklist = await (await fetch(`http://127.0.0.1:${replay.port}/api/runs/${replay.key}/prisma/checklist`)).json()
  replay.requests // everything galley sent, with the bodies of its POSTs
} finally {
  await replay.close() // also puts CANARY_RUNS_PORT back
}
```

- `recorded(route)` reads one recorded response without a server, for a test of a pure function: `recorded('/api/runs/{key}/studies')`.
- The replay accepts a submitted review, answering with the recorded run's key, and a posted decision. Neither changes what it answers. Any other route answers 404, and so do the routes `replayCanary(FIXTURE, { without: ['/api/runs/{key}/analyses'] })` names, as an older Canary that lacks them answers.
- `reviewedPaper(dir, config)` in `paper.ts` is a paper that is this review: galley's literature review behaviour run against the replay, from the point where a paper's review is submitted. It holds what galley keeps of the review, and a test gives it a frame, an outline and passages to typeset it.
- A test that submits a review (`submitReview`, `ensureCanary`) or typesets a paper also sets `GALLEY_CANARY_PYTHON`, so that galley leaves the installed Canary as it is, and `HOME`, so that galley's lock stays in the test's folder.

The tests built on it: `canary-replay.test.ts`; the record flow's numbers in `review-record.test.ts`; the study table, the syntheses and the flags on changed inputs in `review-studies.test.ts`; and in `prisma-checklist.test.ts` the checklist's places, its statuses and #95's done-when, a review paper typeset from the recording. They expect this run's answers as they stand. The recording lacks a few things, and those tests stay on stubs of Canary's answers: a statistical synthesis, a report whose text Canary does not hold, a judgement software proposed, a certainty the assessors rated, bias from missing results printed in part, competing interests recorded with Canary, a draft record flow with partial counts, and the abstract's other cases.

## The contract test

`tests/unit/canary-contract.test.ts` fetches the recorded routes from a live Canary on galley's port (`CANARY_RUNS_PORT`, else 8789). It fails naming each field in `reads.ts` that the recording holds and Canary no longer returns, and each name galley finds its way through the methods appendix by, from `CANARY_RECORD` in `src/engine/literature.ts`, that the recording holds and Canary no longer gives: a part's title, an entry's label in the record flow and the searches, and a flow row's label (`labels` in `reads.ts`). It is skipped when no Canary answers, or when that Canary does not hold the recorded run, finished. When galley starts reading another field from Canary, add its path to `reads.ts`, so that the contract test watches it; a name added to `CANARY_RECORD` is watched as it is.

## Re-recording

```sh
npm run record:canary
```

This records the run `recording.json` names again, from the Canary on galley's port, and adds any of the decisions it lacks. It takes a few minutes. A run recorded afresh answers differently, so the tests built on the recording are brought to its answers with it.

`npm run record:canary -- --new` starts a fresh review with the same question and target through galley's `submitReview`, waits for it to end and records it. That takes hours and spends OpenAlex credits. Before it submits, galley brings Canary to the tip of its main and, when no review runs on it, restarts the service on the port on the new copy, with galley's OpenAlex key if it has one. Without a key, OpenAlex refuses to page a search past its first page (HTTP 401), so a keyless review stops each search at 200 records. When the service is someone else's, setting `GALLEY_CANARY_PYTHON` to Canary's interpreter (`~/.local/share/uv/tools/canary/bin/python3`) keeps galley from upgrading Canary or restarting the service, but then the review runs on whichever copy is installed. A review outlives a terminal session only as a launchd job: this recording ran as one, logging to `~/Library/Logs/galley-canary-fixture-0.36.log`. `record.mjs` lists its other options.
