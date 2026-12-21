// Settings as a writer uses it: sections with addresses of their own, Find
// over all of them, a model CLI signed in from a terminal under its row, a
// paper default that a new paper starts with, and a key that is written once.
// The CLIs are stand-ins (tests/fixtures/accounts/bin) that keep their
// sign-ins in a home of this run's own.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

test('Settings opens on Accounts, moves between sections in place, and finds a setting in any of them', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('link', { name: 'Settings', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Accounts', level: 1 })).toBeVisible()
  await expect(page).toHaveURL(/settings=accounts/)
  const sections = page.getByRole('navigation', { name: 'Settings sections' })
  await sections.getByRole('link', { name: 'Papers' }).click()
  await expect(page.getByRole('heading', { name: 'Papers', level: 1 })).toBeVisible()
  await expect(page).toHaveURL(/settings=papers/)
  await expect(sections.getByRole('link', { name: 'Papers' })).toHaveAttribute('aria-current', 'page')

  await page.keyboard.press('/')
  const find = page.getByRole('searchbox', { name: 'Find a setting' })
  await expect(find).toBeFocused()
  await page.keyboard.type('sandbox')
  await page.getByRole('list', { name: 'Settings found' }).getByRole('link', { name: /Sandbox/ }).click()
  await expect(page.getByRole('heading', { name: 'This install', level: 1 })).toBeVisible()
  await expect(page).toHaveURL(/settings=install&setting=seal/)
  await expect(page.locator('[data-setting="seal"]')).toHaveClass(/is-lit/, { timeout: 15_000 })
  await expect(page.locator('[data-setting="tool-pandoc"]')).toBeVisible()

  // Moving between sections replaced the address, so Back leaves Settings.
  await page.goBack()
  await expect(page.getByRole('link', { name: 'Settings', exact: true })).toBeVisible()
})

test('Connect runs a CLI’s own sign-in in a terminal under its row, and the row then says who is signed in', async ({ page }) => {
  await page.goto('/?settings=accounts')
  const claude = page.locator('[data-setting="claude"]')
  await expect(claude.getByText('Not signed in')).toBeVisible()
  await expect(claude.getByText('Claude Code 2.1.999')).toBeVisible()
  await claude.getByRole('button', { name: 'Connect Anthropic' }).click()
  const terminal = claude.getByRole('group', { name: 'Terminal: claude auth login --claudeai' })
  await expect(terminal).toContainText('https://claude.ai/oauth/authorize')
  await expect(terminal).toContainText('Paste code here')
  // One terminal at a time.
  await expect(page.getByRole('button', { name: 'Connect OpenAI' })).toBeDisabled()

  await terminal.locator('.xterm-screen').click()
  await page.keyboard.type('fake-code')
  await page.keyboard.press('Enter')
  await expect(terminal).toContainText('Login successful.')
  await expect(terminal.getByRole('status')).toHaveText('Exited with code 0.')
  await expect(claude.getByText('Signed in as writer@example.com')).toBeVisible()
  await expect(claude.getByText(/Claude Max subscription/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Connect OpenAI' })).toBeEnabled()

  await terminal.getByRole('button', { name: 'Close' }).click()
  await expect(terminal).toBeHidden()
  await expect(claude.getByRole('button', { name: 'Reconnect Anthropic' })).toBeEnabled()
})

test('a paper default saved in Settings is what a new paper starts with', async ({ page, request }) => {
  const url = '/api/galley-settings'
  try {
    await page.goto('/?settings=papers')
    const author = page.getByRole('textbox', { name: 'Author', exact: true })
    await author.fill('Ada Lovelace')
    await author.press('Enter')
    await expect(page.locator('[data-setting="author"]').getByRole('status')).toContainText('Saved')
    const length = page.getByRole('group', { name: 'Length', exact: true })
    await length.getByRole('button', { name: '5,000', exact: true }).click()
    await expect(length.getByRole('button', { name: '5,000', exact: true })).toHaveAttribute('aria-pressed', 'true')
    const words = page.locator('[data-setting="words"]')
    await expect(words.getByRole('status')).toContainText('Saved')
    await page.reload()
    await expect(author).toHaveValue('Ada Lovelace')
    await expect(words.getByRole('button', { name: 'Reset to 7,000 words' })).toBeVisible()

    const context = await (await request.get('/api/galley-papers/_context')).json()
    expect(context.defaults).toMatchObject({ author: 'Ada Lovelace', words: 5000 })
    expect(JSON.stringify(context.seats)).not.toContain('Ada Lovelace')

    const dir = process.env.GALLEY_E2E_DIR!
    const slug = `defaults-${Date.now()}`
    writeFileSync(join(dir, `${slug}.md`), `# Street trees\n\n${'City trees die young in narrow pavement pits. '.repeat(20)}\n`)
    await page.goto('/')
    await page.waitForFunction(() => !!window.galley?.slug)
    await page.evaluate((s) => window.galley.open(s), slug)
    await page.waitForFunction((s) => window.galley.slug === s, slug)
    // A context that arrives after the Settings step leaves what is on screen alone, so it is read first.
    const read = page.waitForResponse((response) => response.url().includes('/api/galley-papers/_context'))
    await page.locator('[data-action="write-paper"]').click()
    await read
    const wizard = page.locator('dialog.gw')
    await wizard.getByRole('radio', { name: /A paper/ }).click()
    for (const step of ['Next: Seed', 'Next: Materials', 'Next: Settings']) await wizard.getByRole('button', { name: step }).click()
    await expect(wizard.getByLabel('Name')).toHaveValue('Ada Lovelace')
    await expect(wizard.getByRole('radio', { name: '5,000 words' })).toHaveAttribute('aria-checked', 'true')
  } finally {
    const current = await (await request.get(url)).json()
    expect((await request.put(url, { data: { revision: current.revision, papers: current.builtins } })).ok()).toBe(true)
  }
})

test('the OpenAlex key is written once and never shown again', async ({ page, request }) => {
  const key = 'e2e-openalex-key-0123456789'
  await page.goto('/?settings=accounts')
  const row = page.locator('[data-setting="openalex"]')
  await page.getByLabel('OpenAlex API key').fill(key)
  await page.getByRole('button', { name: 'Save key' }).click()
  await expect(row.getByRole('status')).toContainText('Saved')
  await expect(page.getByLabel('OpenAlex API key')).toHaveValue('')
  expect(await page.content()).not.toContain(key)
  expect(await (await request.get('/api/galley-accounts')).text()).not.toContain(key)
  await page.reload()
  await expect(row.getByRole('status')).toHaveText('A key saved here is in use.')
  await row.getByRole('button', { name: 'Remove the saved key' }).click()
  await expect(row.getByRole('status')).toContainText('Removed')
  await expect(row.getByRole('button', { name: 'Remove the saved key' })).toBeHidden()
})
