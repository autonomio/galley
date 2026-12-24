// A paper that is the recorded review: galley's literature review behaviour run against the replay from where a
// paper's review stands once its Canary run is submitted, so that what the paper keeps of the review, and prints from
// it, is what galley makes of the recording.
import { literatureReview } from '../../../src/engine/behaviors/literature.js'
import type { PaperConfig } from '../../../src/engine/config.js'
import { Paper } from '../../../src/engine/paper.js'
import { recording } from './replay.js'

/** The paper at `dir` that is the recorded review, with `config`, read from the replay that replayCanary serves. */
export async function reviewedPaper(dir: string, config: Partial<PaperConfig> = {}): Promise<Paper> {
  const { key, question } = recording()
  const paper = Paper.create(dir, 'seed', { literatureReview: 'load-bearing', ...config })
  // As far as a paper has got when its review is under way: its brief read, its aim settled and the run submitted.
  paper.state.brief = { hasSubject: true, concern: question, contribution: '', objectType: 'finding', field: 'orthopaedic surgery', audience: 'orthopaedic surgeons' }
  paper.settle('position:seed', 'done')
  paper.settle('review-idea:seed', 'done')
  paper.state.literature = { question, status: 'running', key }
  const [review] = literatureReview.ready(paper)
  if (!review) throw new Error('The literature review did not start on the recorded review')
  await review.run()
  return paper
}
