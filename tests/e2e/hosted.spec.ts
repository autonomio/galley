// The hosted image is the whole application. It serves a production build
// with `vite preview`; a writer there has every paper feature `npm run dev`
// has, never only the editor.
import { expect, test } from '@playwright/test'
import { writePaper } from './support/papers.js'

const docs = () => process.env.GALLEY_E2E_DIR!
const papers = () => process.env.GALLEY_E2E_PAPERS!

test('the production build has the papers, their actions and the engine behind them', async ({ page, request }) => {
  const paper = writePaper(docs(), papers(), { title: 'Hosted Street Trees', running: true })
  await page.goto('/')
  await expect(page.getByRole('navigation', { name: 'Papers' }).locator('.pr-item', { hasText: paper.title })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Make a thesis or a paper from this document' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Settings', exact: true })).toBeVisible()
  for (const route of ['/api/galley-live', '/api/galley-models', '/api/galley-accounts', '/api/galley-settings', '/api/galley-settings/install', '/api/galley-papers/_context', '/api/galley-files/welcome']) {
    expect((await request.get(route)).status(), route).toBe(200)
  }
})
