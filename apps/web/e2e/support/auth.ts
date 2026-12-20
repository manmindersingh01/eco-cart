import { randomUUID } from 'node:crypto'
import { createDatabase, createPool, type Database } from '@ecokart/core'
import { forgetEmailCodeRequests } from '@ecokart/core/testing'
import { expect, type Page } from '@playwright/test'
import { z } from 'zod'
import { pollUntil } from './processes.ts'

let signInDatabase: Database | undefined

/** The run's disposable database as ecokart_web, opened on first use. */
function testDatabase(): Database {
  signInDatabase ??= createDatabase(
    createPool(process.env.DATABASE_URL!, 'e2e-sign-in', { maxConnections: 1 }),
  )
  return signInDatabase
}

const mailSearch = z.object({
  messages: z.array(
    z.object({
      ID: z.string(),
      To: z.array(z.object({ Address: z.string() })),
      Created: z.string(),
      Subject: z.string(),
    }),
  ),
})

/** Reads only a new message addressed to this test's unique mailbox. */
export async function deliveredCode(
  email: string,
  since: number,
  subject?: string,
): Promise<string> {
  const base = process.env.MAILPIT_URL ?? 'http://localhost:8025'
  return pollUntil(
    'Mailpit OTP delivery',
    async () => {
      const response = await fetch(
        `${base}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
        {
          signal: AbortSignal.timeout(5000),
        },
      )
      if (!response.ok) throw new Error('Mailpit search is unavailable')
      const body = mailSearch.parse(await response.json())
      const message = body.messages.find(
        (item) =>
          item.To.some(
            (recipient) =>
              recipient.Address.toLowerCase() === email.toLowerCase(),
          ) &&
          new Date(item.Created).getTime() >= since - 1000 &&
          (!subject || item.Subject === subject),
      )
      if (!message) return ''
      const detail = await fetch(`${base}/api/v1/message/${message.ID}`, {
        signal: AbortSignal.timeout(5000),
      })
      if (!detail.ok) throw new Error('Mailpit message could not be read')
      const content = z.object({ Text: z.string() }).parse(await detail.json())
      return /\b(\d{6})\b/.exec(content.Text)?.[1] ?? ''
    },
    (code) => code.length === 6,
  )
}

export async function signIn(
  page: Page,
  email = `buyer-${randomUUID()}@example.test`,
  checkInvalidState?: () => Promise<void>,
) {
  await page.goto('/sign-in')
  await page.getByLabel('Email address').fill(email)
  // Each project shares one fixture administrator and seller, which a full
  // run signs in more than 5 times an hour; each test starts uncounted.
  await forgetEmailCodeRequests(testDatabase(), email)
  const since = Date.now()
  await page.getByRole('button', { name: 'Send sign-in code' }).click()
  await expect(page.getByLabel('Six-digit code')).toBeVisible()
  const code = await deliveredCode(email, since)
  if (checkInvalidState) {
    await page
      .getByLabel('Six-digit code')
      .fill(code === '000000' ? '111111' : '000000')
    const refused = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/auth/sign-in/email-otp' &&
        response.request().method() === 'POST',
    )
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    expect((await refused).status()).toBe(400)
    await expect(
      page.getByRole('alert').filter({ hasText: 'Sign-in failed' }),
    ).toBeVisible()
    await checkInvalidState()
  }
  await page.getByLabel('Six-digit code').fill(code)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).not.toHaveURL(/\/sign-in/)
  // A dev-server keep-alive connection may reset after navigation.
  // Playwright retries only ECONNRESET here, never HTTP errors or writes.
  const me = await page.request.get('/api/me', { maxRetries: 2 })
  expect(me.status()).toBe(200)
  return z
    .object({ role: z.string(), email: z.string() })
    .parse(await me.json())
}
