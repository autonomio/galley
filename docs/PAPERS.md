# Papers

Galley turns a seed (a rant, notes, a transcribed talk) into a pre-publication manuscript: a typeset PDF with verified citations, LaTeX, Word, a sign-off sheet and an evidence package. The person gives the seed; atomic behaviors do the rest; nothing waits on the person unless they choose to be in the loop.

## Write a paper

```bash
npm install && npm run build
```

```bash
node dist/engine/cli.js write my-seed.md --author "Your Name"
```

That creates `papers/my-seed/`, runs it to the end and prints where the PDF is. A run is never silent: every step prints when it starts and settles, every model call or search still in flight is named once a minute with how long it has been going, and `galley status` shows what is running right now (also kept in `progress.json`). A run is resumable at any point: run it again and it continues from the last settled step, replaying every model answer it already has.

```bash
node dist/engine/cli.js run papers/my-seed
```

| Command | |
| --- | --- |
| `write <seed.md> [dir]` | start a paper and run it to the end |
| `new <dir> <seed.md>` | start a paper without running it |
| `run <dir> [--until behavior]` | run or resume; picks up what you changed in the editor first |
| `status <dir>` | where the paper stands, what is running right now, and what it cost |
| `papers [root]` | every paper under `papers/` (or `root`), one line each: outcome or what is running, and title |
| `typeset <dir>` | render the outputs again from the paper as it stands, with no model calls |
| `open <dir>` | how to open the manuscript and its notes in the editor |
| `choices <dir>` / `choose <dir> <claim> <a,b \| auto \| none>` | citation choices, when you asked for them |
| `ladder` | every behavior, in order |
| `doctor` | check that each model, tool and source answers |

`write` and `new` take `--author`, `--affiliation`, `--funding`, `--competing-interests`, `--acknowledgements` (declarations printed as written; left out, they stay out of the paper and the sign-off sheet asks for them), `--venue`, `--words`, `--rounds 1|2`, `--citations auto|choose|mixed`, `--dial autonomous|assisted|propose`, `--literature-review yes|load-bearing` (a literature review (targeted), below), `--simulation yes|load-bearing` (a Monte Carlo simulation, below), `--web-sources no` (turns off primary sources from the web, below), `--dataset <dataset.json or link>` (a dataset as a unit, or a published dataset by its link, below), `--database <connection>` (a database, below), `--world-model <zip or folder>` and `--other-sources yes` (a world model as the sources, below), `--models gpt,gemini` (the model families to use, below), `--editor <dir>` (where the manuscript's editor document goes), and `--material <file or link>` and `--shared-material <dataset>` for your own materials (below), each as often as needed. Everything else is in the paper's `paper.json` (below).

## Use or introduce software

In **What the paper draws on**, enter the full GitHub commit link under **Software**, or select **Use commit from seed**. Choose how the paper uses that revision:

- **Use as an instrument.** The paper is about the research question in the seed. Galley attempts the corresponding task with the software and records its command and result. Attach study inputs as shared materials to make them available to the instrument. A completed task can supply evidence for the study.
- **Introduce our software.** The paper introduces software the authors built. The software and what it enables are the contribution. Canary’s literature review defaults to on, as support for the introduction. Any simulation also serves the software contribution.

In the CLI use `--software-commit <url> --software-role instrument|introduction`. A commit link on its own uses the introduction role for existing CLI callers. A resumed run keeps its revision, role, and model assignments.

Both roles start from the commit tree and verified source excerpts. Galley checks out the necessary paths and runs the commands on the host in an isolated workspace with installed tools and no network. The introduction applies the eight-dimension rubric. Each benchmark uses one warm-up and five measured runs, with a separate profiling pass. An instrument executes a study task and records its output. Available results support the paper, and gaps go to the working notes.

The manuscript identifies the commit it introduces or used. The evidence package records the role of the software, source excerpts, commands, host details, and the available findings and results in `out/evidence/software-evaluation.json`.

## What comes out

In `papers/<slug>/out/`:

| File | |
| --- | --- |
| `paper.pdf` | the manuscript, typeset with Typst |
| `paper-review.pdf` | the same, line-numbered with wider spacing, as many journals ask for at submission |
| `paper.tex`, `paper.docx`, `paper.typ`, `manuscript.md`, `refs.bib`, `refs.json` | the same manuscript for other venues and tools |
| `signoff.md` | what only you can decide before submitting: declarations, claims the system added, claims stated as hypotheses, the decisions adjudication made and who made them, steps that were skipped |
| `evidence/` | every claim, the evidence it rests on and the verbatim passage of each source, as Resolvent records (`claims/`, `evidence/`, `sources/`) |
| `production-journal.jsonl` | every step, model call, verdict and decision, with its time: the record that the paper was produced as described |
| `submission.zip` | all of the above |

The manuscript ends with a statement of how it was produced and its production record: model calls per family, tokens, claims added and narrowed, citations verified and rejected, referee findings and how they were resolved. The statement names the model each part of the work ran on, and who checked whom, from the run's call records. It states a safeguard (no model reviewed its own work, a third model family decided a finding) only where those records show it held; where one did not hold, it says what was the case. Numbers about the run that the text itself states are written as placeholders and filled in from that record wherever the paper is shown. The claim ledger (every claim, its kind, its standing, whether the seed or the system made it, and the sources it rests on) is the authors' to see, in the editor's working notes and the evidence package; the manuscript prints it as an appendix only with `"ledgerAppendix": true`.

Behind it, in the paper's folder: `seed.md`, `state.json` (everything decided so far), `journal.jsonl` (every step, call and outcome) and `calls/` (every prompt and answer). Every sentence traces back to the call that wrote it and the evidence it rests on.

## Who does what

Sign each provider's CLI in from **Settings → Accounts**: **Connect** runs the CLI's own sign-in (`claude auth login --claudeai`, `codex login --device-auth`, `agy`) in a terminal under its row, on the machine galley runs on, and the row then shows what the CLI itself reports: who is signed in, its plan and its version. Then open **Settings → Models** and select catalog models for **Primary**, **Secondary**, and **Tertiary**. Each slot has a **Test** action that sends a short connectivity check through the exact client, selector, and effort used in a paper. **Check now** refreshes the catalog from native CLI model lists and keeps saved identities, including when a provider cannot be reached.

Assign a slot to each role. Distinct model identities in the same provider are allowed. For a run without Claude, choose a GPT model and effort in Primary and leave the Author assigned to Primary. The default assignments are:

| Seat | Slot | Does |
| --- | --- | --- |
| Author | Primary | extracts claims, plans, outlines, drafts, frames, and answers referees |
| Checker | Secondary | searches for evidence and checks the draft against its claims |
| Challenger | Tertiary | challenges the idea, proposes directions, and reassesses the thesis |
| Verifier | Tertiary | verifies citations and runs the calibration |
| Methods and citations referees | Secondary | read for numbers, intervals and claims the analysis records contradict, for overclaims, and for sentences their cited passages do not support |
| Field referee and desk editor | Tertiary | read for findings that contradict the field's established results, for parts a reader cannot use, and for headlines the paper does not support |
| Adjudicator | Independent | selects a third model, preferring a provider distinct from both the author and referee |

On a paper without model routing (an earlier project whose `paper.json` sets its seats, models or lighter models), every seat runs at full reasoning (Claude and GPT at xhigh, Gemini as Carbon at high), except the first answer to a referee finding and the referee's first judgment of it, which run on lighter settings: Claude and GPT at medium effort and Gemini as Hydrogen (`gemini-4-hydrogen-medium`). Once a referee rejects an answer, the author answers again at full effort; a judgment that cannot tell is asked again at full effort; adjudication always runs at full effort. The lighter settings change no seat's family. A paper with model routing, as every new project has, runs each seat on its slot's model and effort, first answers included. The AI statement names lighter settings only for the calls that ran on them.

**Choosing the models.** Settings → Models saves the workspace catalog in `$GALLEY_DIR/.galley-models.json`. Each new project keeps a snapshot. The wizard and the project's settings can restrict that project to two configured families; the same option is available through `--models gpt,gemini` and `galley models <dir> gpt,gemini`. Future steps follow that choice using the saved models. The original referee's model is recorded with the finding. When no eligible original referee or independent adjudicator is available, the existing workflow leaves the unresolved point for the authors. Earlier projects keep their family settings and use their legacy model assignments.

Every reading of galley's own work, of the analyses' results, the plan, the manuscript and the printed paper, asks one question: is this breaking? A defect is breaking only if the finished paper (for the results, the paper that will report them; for the plan, the paper it will produce) states something false: a number, interval, direction or comparison its records contradict, or a description of its own method they contradict; states as a finding something its evidence does not support, rather than a limitation it already states; contradicts itself on a substantive point; or leaves a reader unable to use a core part: an empty or unreadable table or figure, a heading with no content, a result the text refers to that is not there, or in print a placeholder or a broken reference. Wording, style, tone, repetition, formatting, reference metadata, layout, the bookkeeping of the plan's own structure, a method one would prefer and a limitation the paper already states are not breaking, and are never acted on. Each defect gives its category, the exact sentence or element it concerns and the evidence that shows it breaks; finding none is a valid answer, and the expected one for sound work. Before anything is changed for a defect, another model confirms it, in a short call that sees the defect, its quote and its evidence. It is chosen as the adjudicator is: never the author's model, so no model judges a critique of its own work, and never the model that found the defect; of a family other than both where one is on, otherwise another model, unless the project restricts its families. Earlier projects, which keep their family settings, confirm with a family other than both. A defect it does not confirm is dropped, and a note names the model that found it and the model that did not confirm it; with no such model on, a defect stands, and a note says that no other model confirmed it. The AI statement names the models that confirmed the referee findings and how many findings were dropped unconfirmed, and says where a model confirmed what its own family found.

No confirmed referee finding is dropped. Every one ends in one of these ways: fixed, rebutted or stated as a limitation with the agreement of the referee who raised it; decided by adjudication, with the decision made in the text; set aside by adjudication because the point does not hold, with the sentence of the text that answers it; or, when adjudication cannot settle it in the text, stated as a limitation of the work. By default, adjudication goes to a third family, neither the author's nor the one that raised the finding, where one is available; otherwise another model decides, or, in a project restricted to two families, the finding is left for the authors. Only a person can set a finding aside without the text answering it, by resolving its thread in the editor. A paper is ready only when every finding has ended one of these ways, and the AI statement and the sign-off sheet say how many ended each way and who decided.

The plan is read before the paper is written. Once the argument is planned and outlined, and before any evidence is sought or a word drafted, families other than the author's read the whole plan: its question and direction, what it defines, every claim and what it rests on, the analysis of the data as it ran and the simulations as they ran. They report only what would break the paper it will produce: an analysis or simulation that computes something other than what its claim says, a claim its results contradict or its evidence cannot support, a headline that follows by algebra put as a finding, definitions or section purposes that contradict each other, a claim that rests on an analysis that was not computed. Another model confirms each finding, as above, before the author revises the argument and the outline, and designs the simulations again where a finding is about them. An analysis of the data cannot run again at this point, so the argument is narrowed to what it supports and the authors get a note. The plan is read again after each revision, at most three times, and it holds once a reading finds nothing that is confirmed; what still stands goes to the authors as notes, and drafting goes ahead.

The paper is also read as it is printed. Once the reviewed paper is typeset, a family other than the author's reads every page of the PDF: as images where it can see them (GPT, with `pdftoppm` installed) and as the pages' text in any case (`pdftotext`). It reports only what breaks the printed paper: a printed value that is false, or a part a reader cannot use. Checks run alongside for what must never reach a page: placeholders, raw labels, unresolved references and blanks left for someone to fill. Another model confirms each defect the reader reports, as above, before anything is changed for it. A defect in a section's words goes back to the author as exact edits, a defect in a figure has the figure drawn again with the defect named, and a claim-ledger entry the printed text does not bear out is restated as the text states it, or dropped. Each defect goes to what can fix it: a table that does not fit its page is set in smaller type, then on a landscape page; a figure whose caption runs off its page is set narrower; a part the system prints from its records (the literature review's protocol, the data and code availability statement) is written again by the author from those records and checked by another family; an author's name in the references is corrected with the name parts the paper's records hold. Then the paper is typeset and read again: four readings can still fix, a fifth records. What is left is listed on the sign-off sheet, each defect with how it breaks, and the paper is ready for submission only when no confirmed breaking defect is left (what the checks fix that breaks nothing, such as a figure the text never refers to, does not count); otherwise the run ends, finished with open defects, and says how many. A figure's numbers are written into it before it is drawn, display equations are numbered, and a declaration you have not made is left out of the paper rather than printed as a blank.

Each family runs through its own CLI with no tools and no delegation: Claude through `claude`, GPT through Codex (the CLI the ChatGPT app ships, which knows Sol 6.2), Gemini through `agy`. Literature search runs through Canary's search runtime over OpenAlex; bibliographic records come from the DOI registries.

When the seed is about galley itself (extract decides), every seat that writes or judges the manuscript also reads galley's description of itself: the ladder this run executes and what each behavior does (as `galley ladder` prints it), the seats and models, the run's settings and the rules the code enforces, generated from the code and the paper's configuration (`src/engine/self.ts`). A paper about galley therefore describes the system as it is, with nothing added to its seed. Every paper's production statement names the exact software that produced it.

## The ladder

Behaviors are atomic: each reads the paper's state, does one thing, and writes its result. The scheduler scans them in ladder order and runs whatever is ready; after anything settles it scans again from the top. No behavior knows what comes next. Long work outside the models (the literature review) runs in the background, alongside the rest; the run waits for it only when nothing else is left to do.

| # | Behavior | Stage | Ready when | Does |
| --- | --- | --- | --- | --- |
| 1 | extract | skeleton | a seed exists | claims, concern, contribution, field |
| 2 | position | aim | the brief exists | searches prior art, the bottleneck and the consensus |
| 3 | review-idea | aim | positioned | scores the idea on the seven impact factors |
| 4 | reformulate | aim | the idea should be reframed | exactly three directions |
| 5 | select-direction | aim | directions exist | picks one (never the challenger's family) |
| 6 | literature-review | substance | asked for, the direction is chosen | the review question; Canary's literature review (targeted) in the background; its upheld findings join the ledger with verified passages |
| 7 | analysis-plan | truth | a dataset was given, the direction is chosen | the field's conventions, the preparation, and each analysis with its method, uncertainty, assumption checks and the estimates it reports |
| 8 | analysis-review | truth | the analysis is planned | a statistician from another family holds the plan to the field's standard |
| 9 | analyze | truth | the plan is reviewed | each analysis runs as Python in a sandbox with no network; its findings (the planned estimates) with interval and n, everything else whole as tables; a statistician from another family reads what each gave against its plan for what would break the paper, and what another model confirms is written again |
| 10 | simulate | substance | asked for, the aim is settled (and the data measured) | the author's Monte Carlo spec with the basis of every input, run on your machine until it runs clean; the plan argues from its results |
| 11 | plan | skeleton | the aim is settled | thesis, the paper's noun, the full claim graph; the chosen direction restated where the work supports less than it promised |
| 12 | outline | skeleton | planned | sections, figures, style, glossary; a paper that is the review also gets a Limitations section for the review's limits, or a Limitations subsection of its discussion |
| 13 | plan-review | skeleton | outlined, nothing drafted | families other than the author's read the whole plan for what would break the paper, and another model confirms each finding; the author revises it, the chosen direction included, until a reading finds nothing confirmed, at most three readings |
| 14 | find-evidence | truth | the plan has been read, external claims are open | searches, then verbatim passages from abstracts |
| 15 | verify | truth | citations are selected | supported, narrower (the claim is narrowed) or rejected |
| 16 | web-sources | truth | the scholarly index had no source for a claim | the primary document from its issuer, found on the web and kept; its passage goes to verification |
| 17 | reassess | truth | a load-bearing claim lost its evidence | the thesis stands, narrows, or fails |
| 18 | calibrate | truth | citations are verified | plants defects and measures what the verifier catches |
| 19 | draft | skeleton | a section's evidence is settled | the section, citing only verified keys |
| 20 | figure | substance | a figure is planned | Typst source, compiled |
| 21 | fidelity | truth | a section is drafted | fixes sentences that say more than their evidence |
| 22 | frame | manuscript | every section is checked, and again once the ledger is reconciled | title, abstract, keywords; rewritten from the reviewed text |
| 23 | referee | referees | framed, nothing open | four seats review the whole manuscript for what breaks it; another model, never the author's, confirms each finding before the author answers it |
| 24 | close-round | referees | every seat reported | ends the round |
| 25 | respond | referees | a finding is open | fixed, rebutted, or stated as a limitation; after a rejected answer, at full effort |
| 26 | verify-disposition | referees | an answer is unverified | the referee who raised it judges the answer; a verdict that cannot tell is asked again |
| 27 | adjudicate | referees | a finding is still disputed at the cap | a third family decides where one is available, otherwise another model; the AI statement names who decided, and a decision other than a limitation lands in the text |
| 28 | handle-finding | referees | adjudication could not settle a finding | the paper states it as a limitation of the work |
| 29 | reconcile | close | the review is done | a family other than the author's reads the final text against every claim: confirmed, narrowed to the text's wording, or dropped as no longer stated |
| 30 | reprofile | close | the review is done | the finished paper against the seven factors |
| 31 | typeset | skeleton | the text changed | PDF, LaTeX, Word, editor document, evidence package, sign-off |
| 32 | proof | close | the reviewed paper is typeset | a family other than the author's reads every printed page for what breaks it, and another model confirms each defect; each goes to what can fix it (the author, the figure, the layout, a part written from its records, the ledger or a reference record), and the paper is typeset and read again |
| 33 | ready | close | every gate holds on one revision, the typeset reading included | ready for submission, or finished with open defects when the last reading left a confirmed breaking defect |

The skeleton (extract, plan, outline, draft, frame, typeset, ready) is what makes a paper exist. Everything else is an improver: it can make the paper better but can never stop it. An improver that fails twice is settled as skipped, its effect is written down (a claim without evidence is hedged; a figure is left out), and the paper moves on. A model provider at a usage limit is waited out for up to about six hours (a subscription's window), never counted as a failure; when the provider says when its quota resets, the call is tried again just after that; only a longer limit pauses the run, and running it again resumes it. A search index that is unavailable (OpenAlex pauses keyless search under heavy load) is waited out for up to three hours, retrying less often as the wait grows; after that the search is given up and the claims it was for are hedged.

Three things end a paper without a manuscript, each with a report: the seed has no subject; neither the idea nor any of its three reformulations has a contribution; the thesis fails once its evidence is in.

## Start a paper from the editor

Run the editor (`npm run dev`), write or paste your rant as a document, and press the play button (▷), **Write a paper from this document**. A four-step dialog opens; nothing starts until its last step:

1. **Seed.** Your words, as they are; nothing is added to them.
2. **Materials.** Drop datasets (CSV, TSV, JSON) and documents (Markdown, text, Word, PDF), or add links. Each dataset is private unless you switch it to shared.
3. **Settings.** Author and affiliation (set in the byline, never sent to a model), venue, length, one or two referee rounds, your part (autonomous, assisted, propose), how citations are chosen, whether to include a literature review (targeted) and a Monte Carlo simulation (each in support, or as the paper's main contribution), the seats and models, and whether literature search has an OpenAlex key. Each starts as **Settings → Papers** sets it (the byline too), and a change there reaches the next paper, never one already running.
4. **Start.** Every step the paper will go through, who does it and about how long it takes, and exactly what leaves your machine.

One document is one project. When the paper starts, your seed moves into the project's settings, where it stays for reference (folded away in the dialog and in the project's settings), and the document itself becomes the paper: the seed's text gives way to the working title, then the outline's sections, each section once it is drafted, and every revision after that. Press ▷ on the document any time for its stage, settings and seed. The run log is `papers/<your-document>/run.log`. Projects started before this keep their `<your-document>-paper` document and folder.

## Your own materials and private data

A paper can rest on your own material besides the literature. Datasets, documents and links are copied into the paper's `materials/` folder when it starts; links are read once then, so every step reads the same page.

- **A private dataset never leaves your machine.** The models see a profile of it (rows, columns, each column's type, missing values, summary statistics, and the values of repeating categories, never a value that occurs once) and the results galley computes.
- **Measure, then argue, to the standard of the field.** Before the argument is planned, the author plans the analysis of your data: the field it belongs to and that field's own conventions for preparing, analysing and reporting such data; the preparation steps; and each analysis with its method, how its uncertainty is computed (by a method valid for the data: a distribution-free interval for a quantile, a block bootstrap when successive observations may be dependent), how its assumptions are checked, and the estimates it reports: the numbers a sentence of the paper states, such as the 95th percentile of each series or, for a sweep over settings, where the outcome crosses a target and how far each setting moves it. It always starts with the descriptive statistics of each dataset and group. A statistician from another family reviews the plan before anything runs: it adds what the field requires and the plan missed, gives every estimate its n and a valid interval, keeps the estimates to what answers each analysis's question, checks every assumption, and cuts what the data cannot answer.
- **The analyses run as code, sealed off.** First the author writes the shared preparation once: the preparation steps as code, reporting every step with the rows it kept, plus the methods several analyses share (an interval for a quantile, a block bootstrap, how the error rate is split across a family of estimates). galley runs it and checks it before anything builds on it. Then the author writes each planned analysis in Python (numpy, scipy, pandas, statsmodels), starting from what the preparation returned and calling its shared methods, so every analysis uses the same data and the same definitions. Analyses that build on one another are written in the same call, and the rest a few to a call, side by side. galley runs each one on the machine it runs on, sealed off with no network and able to write only to its own folder: by sandbox-exec on macOS and by bubblewrap on Linux (`src/engine/sandbox.ts`). galley keeps its own Python for this in `~/.galley/analysis` and makes it on first use (or set `GALLEY_ANALYSIS_PYTHON`). An analysis that fails is written again once with its error, and one that still fails is listed as not computed and never described. A statistician from another family then reads what each analysis gave against its plan, while its code can still be written again, by the one question every reading asks: it reports only what would make a number the paper reports false (an interval of the wrong kind or one its method does not give, an n that is not the observations behind its number, a check whose verdict contradicts its own p) or a conclusion drawn from it unsupported, each with the finding it concerns and the evidence that shows it, and none is the expected answer for a sound analysis. Another model confirms each one, as it confirms every reading's defects: what it confirms goes back through the same one rewrite, and one it does not confirm is dropped with a note. Where the code did right but the plan described something else, the plan is corrected to say what ran, since the methods are written from it. What another model confirms in the rewrite is listed beside the results, and the paper rests nothing on it; if the rewrite does not run, the analysis stands as it first ran, with what was found. Every number the paper states about your data is a placeholder (`{{data.A1}}`, with `{{data.A1.ci}}` for its interval and `{{data.A1.n}}` for its n) filled in from the findings the code printed, which are exactly the planned estimates, never a figure a model wrote. Whatever else an analysis computes, such as the full grid of a sweep or a curve at every point, is written whole as a table, and so are the findings of a family planned over more than 100 groups and those an analysis prints past its first 400: the models see what each table holds (its dimensions and their levels, with a dimension's labels shown only as a dataset's profile shows a category's values, and its rows and columns), never its rows, so what they know of an analysis does not depend on how large it is. A planned estimate the code could not give is listed as not computed. The paper reports the assumption checks and what follows when one does not hold, and its methods describe only analyses that ran. An appendix describes every dataset as analysed (n, missing values, mean, SD, median, 5th, 95th and 99th percentiles, minimum, maximum), computed by galley from the data itself. Each analysis's script goes into `analysis/` with how to rerun it, and its tables beside it; the plan, its review, every result and every check go into the evidence package (`analysis.json`, `measurements.json`) and onto the sign-off sheet. Without a Python or a sandbox, galley's built-in operations measure instead (counts, means, medians, quantiles, shares, proportions, group means, correlations, mean differences with Welch's t), and the sign-off sheet says so.
- **A shared dataset** shows the models its first 15 rows as well.
- **Documents and links** are read by the models that write and review the paper.
- **A dataset is a unit, of one file or many.** Data files added together in the start dialog, or a folder, become one dataset, with any README among them as its documentation; more files can be added to it. Each dataset says where it comes from: who produced it (you or your group, or others), where it is published (a DOI or a link), its version, the publication that first reported it, and its licence. That provenance decides how the paper describes the data. Data you produced for this paper is your own work. Data others produced, or data published before, is described as such and cited where the paper describes it: the dataset itself and the publication that first reported it are both in the references, and the data availability statement says where it is. From the command line, `--dataset <dataset.json>` takes a manifest: `{"name", "files": [paths relative to the manifest], "producedBy": "authors" | "others", "doi", "version", "describedIn", "licence", "private"}`.
- **A dataset by its link.** Give the link of a published dataset's record (a Zenodo record, or its DOI) as a link in the start dialog. The record gives the dataset's name, creators, version, licence and DOI, the paper cites the dataset by it, and its files are downloaded (a zip unpacked) when the paper starts. From the command line, `--dataset <link>`.
- **A database.** One line in the start dialog connects it (Connect a database): `user@server` for a server reached over SSH, or `clickhouse://user:password@host:8123` (`clickhouses://` for TLS, port 8443 unless given). Over SSH galley uses the keys of the machine that runs it and finds ClickHouse there, in Docker (with the container's own credentials) or installed on the host. It lists the databases there, the ten largest that hold data first; pick one and it becomes a private dataset. The models plan the analysis from the database's schema (every table with its rows, size and columns, and the comments the database keeps on them), never from a row of it. Once the plan is reviewed, the author writes the extracts the analyses need, each one SELECT aggregated in the database. galley runs every query read-only (`readonly=1`, at most 300 s and 1,000,000 rows, whatever the SQL asks); an extract that sets its own settings or format is refused and written again. Each result becomes a private file of that dataset, analysed like any other. Every query goes into the evidence package (`analysis.json`, with each result's SHA-256) and onto the sign-off sheet, and the data availability statement says that anyone with access to the database can extract the same tables again.
- **Connections are kept on the machine that runs galley**, in `~/.galley/connections.json` (or `GALLEY_CONNECTIONS`), readable by its owner only, each under a name such as `origo on user@server`. A paper refers to a connection by its name, so once given, a password never reaches a paper, a prompt, a log or the browser. On a server that several people use, they share its connections file: connect once, and everyone picks the database by its name (Use origo on …). From the command line, `galley db <line>` lists the databases there (`-` reads the line from stdin; with no line, the saved connections), and `--database <name>`, `--database user@server#origo` or `--database <database.json>` gives a paper a database.

## Primary sources from the web

Many claims rest on documents no scholarly index holds: a grid operator's product rules, a standard, a regulation, a datasheet, official statistics, a government report. When the scholarly search finds no source for a claim, GPT, with live web search, looks for the primary document from whoever issues it, preferring the issuer's own site and the current version and never news, blogs, encyclopedias or forums. galley fetches each document itself and keeps a copy with its fingerprint in the paper's `sources/` folder. The checker copies the exact passage that states the claim from that copy, and the passage goes to verification by another family like any other citation; the reference carries the publisher, the address and the date galley retrieved it. No passage, no citation: a document that cannot be read (paywalled, behind a login) is named in the sign-off sheet for you to supply. It is on by default; untick **Web sources** in the start dialog, or pass `--web-sources no`, to keep to the scholarly index. The searches send only the claims' own terms, never your private data.

## A world model as the sources

A paper can take its sources from a Resolvent world model: a repository of claims, the evidence each rests on, and the sources behind the evidence, each with a verbatim excerpt. Choose its repository as a zip in the start dialog (A world model as the sources), or give `--world-model <zip or folder>` on the command line. galley reads only its records (`claims/`, `evidence/`, `sources/`, `graph/`), with PyYAML's safe loader in its own Python, so nothing in the repository runs; it keeps them in the paper's `world-model/world-model.json`. `galley world-model <zip or folder>` says what one holds.

- **Only this world model, by default.** Every source the paper cites comes from it. galley searches its sources for each claim, by the claim's own words, and for the positioning; there is no literature search, no literature review and no web search. Choose "Also the literature and the web" (`--other-sources yes`) to search the world model first and then Canary over OpenAlex and the web.
- **The models plan from it.** Every seat reads the world model's claims closest to the paper, with their uncertainty and how many sources each rests on, as ground the argument can build on.
- **Each claim is still checked.** The checker copies each passage verbatim from a source's excerpt, and a family that did not propose it judges whether the passage supports the claim, as for any citation. A world model keeps each passage it quotes as a source of its own, so galley cites a paper once, with all its passages, and takes its authors and venue from its DOI's record (or OpenAlex's record of it) before the text cites it.
- **The paper says where its sources came from.** The production statement names the world model and whether anything else was searched, and the sign-off sheet gives its name, its counts and its SHA-256, so you can check it was the version you meant.

## What the paper rests on

The literature review (targeted) and the simulation can each be added in one of two parts, chosen in the start dialog (Supporting or Main contribution) or with the flag's value:

| Part | Literature review (targeted) | Simulation |
| --- | --- | --- |
| Supporting (`yes`) | A review section after the introduction; the paper's own contribution stands beside it. The review runs alongside the rest. | Its results support the argument where they help. |
| Main contribution (`load-bearing`) | The paper is the literature review: the plan waits for the review, the thesis states what it establishes, its findings are the contribution claims, and the outline takes a review's structure (introduction, methods, results by theme, discussion, conclusion), with a Limitations section after the conclusion, or a Limitations subsection of the discussion where the venue expects one, that states the review's limits (below). | The thesis rests on what the simulation shows: the contribution claims are claims about its results, load-bearing and written with placeholders; the outline specifies the model, reports the results, says how they depend on the assumptions, and charts them. |

Both can be added, and both can be load-bearing.

## Literature review (targeted)

Tick **Literature review (targeted)** in the start dialog (or pass `--literature-review yes`) and the paper gets a review section that reports a literature review actually carried out for it, by Canary. Targeted means that Canary screens the records that cover most of the question, reads at least the target number of full papers (50), and stops by a recorded rule. It does not screen every record its searches find.

Provisional: the paper calls its review a systematic review only when Canary's draft title does (the `title` of `GET /api/runs/{key}/prisma/checklist`, read with the review). Canary gives it once its record shows every planned search finished, every retrieved record decided and every included report assessed, with no stop at a paper target, time limit or usage limit; the rule is Canary's, and Canary marks it provisional too. Otherwise the review stays a literature review (targeted), and its appendix gives its stopping rule and the steps Canary's record shows unfinished. The sign-off sheet says which it is and why.

1. Once the paper's direction is chosen, the author writes the review question: what is already known about the subject, in the field's own words.
2. Canary's research session (GPT-6.1 Sol) plans the search, screens OpenAlex candidates, aims to read 50 relevant full texts and quotes the passages behind each finding. A separate GPT-6.1 Sol session audits the findings against those passages with no fixed audit time limit. A supporting review runs alongside the rest of the paper.
3. Each finding the audit upholds joins the claim ledger as a background claim, with the audit's uncertainty grade for that one claim, and each of its sources becomes a verified citation carrying Canary's passage. A finding the audit does not uphold stays out. The grade is never printed or worded as the certainty of the evidence, which only the review's assessors rate (below).
4. The review section is reserved after the introduction from the start (the outline then has no separate related-work section). It is drafted once the findings are in: how the review was done (how records were chosen for screening and why the search stopped), with every count a placeholder filled from Canary's record ({{lit.reviewed}} and the rest), what the studies establish by theme, where they disagree and what they leave open, and where this paper stands. The fidelity check, the referees and the ledger reconciliation treat it like every other section.
5. An appendix reports the review so it can be checked and repeated, from Canary's methods appendix for it (`GET /api/runs/{key}/prisma/methods`, kept as `canary/methods-appendix.json`), in Canary's order and words, never from fixed text: the question and eligibility; the protocol and each amendment; each search as run, given once with its query as run and where it was proposed, then each of its rounds (Canary records each page or retry of a search as a round) with its dates, the matches the source reported, the records fetched and how it ended, in Canary's words, the request each round was submitted as staying in Canary's record in the evidence package, as the appendix says; the reports excluded after full-text review and those not retrieved; who carried out each step, and where the record does not say whether they worked independently; each automated step with its software, model, reasoning effort and prompt hash, and the evaluation that covers that configuration or that it has not been evaluated; and the protocol's approval. A record saved before Canary kept one of these parts says which it lacks. The record flow comes from the same route: a figure drawn by galley and a count table, each giving the rows of Canary's flow table exactly as Canary gives them (a partial count as its lower bound) in the PRISMA 2020 template Canary names, with the split between the earlier review and what was newly found for an updated review, then the selection method and what ended the work. A flow whose stages disagree is marked as a draft, and the sign-off sheet lists each difference. Every count of the flow in the text ({{lit.screened}} and the rest) is the same row as Canary prints it (1,054, or at least 1,142), so the text, the figure and the table give one number. Last comes a table of every included publication with its role (core or supporting). Each included publication is in the references, cited or not. With a Canary that has no methods appendix or no record flow, the appendix and the figure are written from the bundle's totals as before, and the sign-off sheet says what was not available.
6. What the review cannot claim about how it was done is taken from what its run recorded, never from fixed text: the sources it searched, that it read only open-access full texts (and how many it sought in full but could not retrieve), that one model screened the records and extracted the findings and which model audited them, how it chose its records and why it stopped, short of its target or not, and any search cut off before its last page of results. With them go Canary's caveats about the evidence it found. A supporting review leaves these to you as galley's comments beside its section. A paper that is the review states them, with where the studies disagree, in its Limitations section (or the Limitations subsection of its discussion, where the venue expects it there), and the comments stay beside the text as well; the abstract leaves them to that section. The sign-off sheet lists them with the review.
7. A paper that is the review also prints what Canary recorded of the studies and the syntheses, in an appendix of their own and in Canary's words (PRISMA 2020 items 17 to 22): the characteristics of each study with each of its reports and whether Canary holds its text (a report it holds none of is given as "No text held by Canary", with the reason, where Canary looked and who read it); each study's results by outcome, with the time point, the effect measure and unit, each group's statistics (a mean, its SD and n, or events and n) and the effect estimate with its precision, and how any value Canary computed was computed; each synthesis with its studies, why they were grouped, its method and effect measure, its statistics and any imported analysis; and the review's judgements of the risk of bias in each study, of bias from missing results in each synthesis and of the certainty of the evidence for each outcome, each with its reasons, Canary's notes beside it (such as "No reason given by the review authors", or the judgement the tool's rules give from the recorded answers), who made it and whether a person checked it. Galley reads them from Canary once the review is in (`/studies`, `/syntheses`, `/analyses`, `/assessments`, `/missing-results` and `/certainty`) and keeps the answers in the paper folder (`canary/review-records.json`). Every number is a placeholder filled at typesetting. The appendix says that Canary's research model grouped the studies, an interim default in Canary. A judgement software proposed is printed as a proposal, "proposed, not checked", never as the review's assessment, until a person decides it in Canary. Each outcome's certainty is one placeholder that every seat writes wherever the synthesis's finding is stated, so it reads the same in the results, the abstract and the conclusions. A synthesis whose inputs changed after it was made is marked in the appendix and listed on the sign-off sheet, with the proposals still unchecked and whatever an older Canary could not give; the paper still reaches ready.

Canary's full research bundle is kept in the paper folder (`canary/review-bundle.json`); the evidence package adds `literature-review.json` (question, protocol, counts, record flow, draft title, models) and Canary's methods appendix whole (`canary/methods-appendix.json`, every search request as submitted included), and the sign-off sheet names the run so you can open it in Canary. The production record table and the AI statement say which citations Canary's audit checked rather than galley's verifier. If a review ends without an answer twice, the paper goes on without the section and the sign-off sheet says so.

## Monte Carlo simulation

Tick **Monte Carlo simulation** in the start dialog (or pass `--simulation yes`) and the argument rests on a simulation galley runs for the paper:

1. Once the aim is settled (and your data measured, when you brought a dataset), the author designs the simulation the argument needs, choosing plain Monte Carlo for independent uncertain inputs, correlated Monte Carlo when inputs move together, or sequential Monte Carlo when the system evolves over time. It gives the basis of every input's distribution: the seed, your materials, published ranges, or its own judgment, said as such.
2. Galley runs the specification on your machine with its simulation engine ([Simulations](SIMULATION.md)): deterministic for a seed, with the Monte Carlo error of every number and checks on precision. When the engine cannot run a specification, its problems go back to the author until it can.
3. The plan is made from the results. A claim about a simulation names it, says only what the results show under its assumptions, and writes every number as a placeholder such as `{{sim.S1.profit.p95}}`, filled in at typesetting to the precision its Monte Carlo error supports; a model never types a simulated figure. Figures may chart a run's distributions or a sequential run's bands from the run itself.

The sign-off sheet lists each simulation's inputs with their bases for you to check, the AI statement says how each ran, and the evidence package holds every specification with its results (`simulations/S1.json`), so anyone can rerun it and get the same numbers.

## The paper in the editor

Every paper is written into the editor's own document list (`.galley-data/`, or `GALLEY_DIR` when set) from its first step, and kept in step while it runs: galley writes what the paper now says after every step, and every few seconds while a model is working. `--editor <dir>` puts a paper's document somewhere else.

```bash
npm run dev
```

Open the paper's document and the team works in it with you:

- **Who is working on it.** A strip under the toolbar shows every seat (Author, Checker, Challenger, Verifier, the referees, the Adjudicator) with the model behind it, and what each is doing right now; a mark in the margin sits beside the passage each one is working on. Where the paper stands (writing, its stage, a usage limit being waited out, ready) is at the strip's end.
- **Working notes.** Above the text: what galley read in your seed, where the idea sits among prior work, its score, the direction chosen, the evidence, the claim ledger, the sections written and the review, each as it settles.
- **History.** The History button opens a pane beside the editor: what is happening now, and everything that has happened, by stage, with what is new since you last looked. An entry about a finding opens its thread.
- **Threads.** Every referee finding is a thread under its passage: the referee's question opens it, and the Author's answers, the referee's verdict on each and a third family's decision follow as replies. A settled thread is resolved and drawn quietly.

You can work in it at any time, while the paper is being written:

- **Edit anything.** What you change becomes your revision of the paper as soon as you pause typing. A section you write before the Author reaches it is yours: the Author drafts only sections no one has written. A change to a paper already marked ready is a new revision: it is typeset and read as printed again before the paper is marked ready again.
- **Comment anywhere, and reply in any thread.** A note or a reply becomes work for the agents within seconds of you pausing. By default the agents take it over; write `@humans` (or `@me`) to keep it yours, or `@both` to have the agents propose a change that you accept. The agents' answers arrive as replies in the same thread. Resolving a referee's thread settles it: the agents stop working on it.
- **Your edits are never written over.** Galley reads and writes the document only while you are not typing in it; if you and an agent change the same lines at once, your version stands, and the agent's is kept in the paper's revisions.
- **Proposed changes.** The check-mark button in the toolbar lists the changes waiting for you, each with its reason, its before and after, and the passage lit when you hover. Accept applies it as one saved, undoable edit; Decline closes it. Set `"dial": "propose"` to have every answer to a referee wait for you this way.
- **Choose citations.** With `"citations": "choose"` (every claim) or `"mixed"` (load-bearing and contested claims), each claim waits for you with its options a, b, c and the passage each would rest on. In the editor, the **Citation choices** button on the seed document lists them; pick one, or Let galley pick, or No source (the claim is then stated as a hypothesis). Once every choice is answered the paper carries on by itself. From the command line: `galley choices <dir>`, then `galley choose <dir> C12 a,c` (or `auto`, or `none`).

## paper.json

| Key | Default | |
| --- | --- | --- |
| `authors` | none | `[{ "name", "affiliation", "email" }]`, used at typesetting only and never sent to a model |
| `title` | the system's | overrides the title |
| `venue` | `preprint (arXiv)` | shapes the outline and the referees |
| `words` | 7000 | |
| `dial` | `autonomous` | `assisted`: citations for load-bearing claims and answers to critical findings wait for you; `propose`: every answer to a referee waits for your Accept |
| `citations` | `auto` | `choose` or `mixed` |
| `rounds` | 2 | referee rounds |
| `fixAttempts` | 3 | answers per finding before adjudication |
| `routing` | resolved from Settings → Models | recorded slots and role assignments for the paper |
| `off` | none | behaviors to switch off, by id |
| `ledgerAppendix` | `false` | `true` prints the claim ledger as an appendix |
| `declarations` | none | `availability`, `competing_interests`, `funding` |

Earlier papers retain their family-based settings in `seats`, `models`, and `lightModels`.

## progress.json

A running paper keeps `progress.json` in its folder for anyone watching, such as a command view over several backends: `pid`, `at` (when the file was last written), `outcome`, `inFlight` (each call or search, with when it started), `settled` and `lastSettled`, and:

| Field | |
| --- | --- |
| `state` | where the run stands, in Poise's seven states (below) |
| `waiting_on` | what a `waiting` run is waiting out, in words, with the time the wait ends: a model at a usage limit or out of reach (the wait the editor shows), or the OpenAlex search index; otherwise `null` |
| `last_progress_at` | when a step last settled, done or skipped, in this run or the one before it; `null` until one has. `at` moves when work starts too, so it cannot say this |

| `state` | When |
| --- | --- |
| `running` | the run is at work |
| `waiting` | the run is waiting out a model's usage limit or outage, or an unavailable search index, and carries on by itself |
| `needs_you` | the run has stopped with citation choices waiting for you (`citations` `choose` or `mixed`, or the `assisted` dial) or proposed changes waiting for your Accept (the `assisted` or `propose` dial, or `@both`) |
| `idle` | the run has stopped without an outcome, and goes on when it is run again: after `--until`, a skeleton step that failed every attempt, or a usage limit that outlasted its wait |
| `done` | the run finished its paper or brief: `ready_for_submission`, `finished_with_open_defects` or `thesis_ready` |
| `failed` | the run ended without one: `no_subject`, `no_contribution` or `thesis_not_supported` |
| `blocked` | never written: a missing account, CLI or install reaches a run only as a step that fails, which it cannot tell from any other failure, so such a run is `idle` |

The run writes `state` itself: when it starts, while it works, and once more when it stops, so `needs_you`, `idle`, `done` and `failed` stay once its process is gone. A run that is killed cannot write that last state. A reader that finds `running` or `waiting` with a `pid` that is no longer alive (`kill -0` fails) reads it as `idle`.

## Requirements

Sign in to the native CLIs for the models you choose (Settings → Accounts), and install `uv`, `pandoc` and `typst`. Settings → This install shows the build galley runs, its sandbox for model-written code and the version of each tool. Canary is never pinned: before every use galley installs it as a uv tool from the tip of its main, or upgrades it there, and a Canary service still running an older copy is restarted once no review runs on it. One galley process at a time changes Canary, and a program other than Canary on its port (`CANARY_RUNS_PORT`, 8789 by default) is never stopped. `galley doctor` checks the configured slots, tools and sources, and installs Canary first when it is missing.

OpenAlex budgets its API in credits per day. Without a key it allows 1,000 credits, and a search costs 10 credits whatever its page size. With a key, a paper runs 7 positioning searches and two per claim that needs evidence (about 30); without one, one deeper search per claim (about 20), so four to five papers a day get their evidence. A free key (openalex.org) gives ten times the budget: paste it in **Settings → Accounts**, where it is saved in `$GALLEY_DIR/.galley-openalex-key` (readable only by its owner) and never shown again. Without one there, galley reads `OPENALEX_API_KEY`, then the `OPENALEX_API_KEY=…` line (either case) of `~/.env` or of `~/.local/share/canary/.env`, and hands the key to Canary. `galley doctor` and the start of every run say how much of today's budget is left; a search that finds the budget spent is skipped at once, and its claims are stated as hypotheses.

## Tests

`tests/unit/engine.test.ts` holds the rules that need no model: exact edits, verbatim passages, citation keys, placeholders, and a scheduler that skips a failing improver and pauses on a failing skeleton step. The whole unit suite runs in about a second. A behavior is proven by running it on a real seed; its recorded calls in `calls/cache/` replay it without a model. A prompt carries the run's own hours, calls and tokens keyed by their names, not their values, so a replay whose counts differ still finds them.
