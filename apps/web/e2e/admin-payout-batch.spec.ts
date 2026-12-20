import { z } from 'zod'
import { signIn } from './support/auth.ts'
import { expect, fixturesFor, test } from './support/test.ts'

test('administrator records an external transfer against a prepared batch', async ({
  page,
  checkPage,
}, info) => {
  const { runId, sellerId, itemId } = z
    .object({
      payoutBatches: z.record(
        z.string(),
        z.object({ runId: z.uuid(), sellerId: z.uuid(), itemId: z.uuid() }),
      ),
    })
    .parse(JSON.parse(process.env.E2E_FIXTURES ?? '{}')).payoutBatches[
    info.project.name
  ]!
  const path = `/admin/payouts/runs/${runId}`
  const endpoint = `/api/admin/payouts/runs/${runId}/items/${itemId}`
  await page.goto(path)
  await expect(page).toHaveURL(/\/sign-in\?returnTo=/)
  expect(
    (
      await page.request.post(endpoint, {
        data: { action: 'release', reason: 'No transfer' },
      })
    ).status(),
  ).toBe(401)
  expect(
    (await signIn(page, fixturesFor(info.project.name).adminEmail)).role,
  ).toBe('admin')
  await page.goto(path)

  await expect(
    page.getByRole('heading', { name: 'Payout batch' }),
  ).toBeVisible()
  await expect(
    page.getByText('Awaiting transfer', { exact: true }),
  ).toBeVisible()
  const amount = page.getByLabel('Completed transfer amount (₹)')
  await expect(amount).toHaveValue('250')
  await expect(page.getByText('•••• 6789 · HDFC0001234')).toBeVisible()
  await checkPage()
  await page.emulateMedia({ colorScheme: 'dark' })
  await checkPage()

  const reference = `PAYOUT-${info.project.name.toUpperCase()}`
  const legacy = await page.request.post(
    `/api/admin/sellers/${sellerId}/payouts`,
    { data: { amountPaise: 20_000, reference } },
  )
  expect(legacy.status()).toBe(409)
  await amount.fill('200')
  await page.keyboard.press('Tab')
  const referenceField = page.getByLabel('Bank transfer reference (UTR)')
  await expect(referenceField).toBeFocused()
  await referenceField.fill(reference)
  await page.keyboard.press('Tab')
  const review = page.getByRole('button', { name: 'Review transfer record' })
  await expect(review).toBeFocused()
  await expect(review).toBeEnabled()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', {
    name: 'Record completed transfer?',
  })
  await expect(dialog).toBeVisible()
  await dialog
    .getByRole('button', { name: 'Record completed transfer' })
    .press('Enter')
  await expect(page.getByText('Recorded', { exact: true })).toBeVisible()
  await expect(page.getByText(reference, { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByText('Recorded', { exact: true })).toBeVisible()
  const ledger = await page.request.get(`/api/admin/sellers/${sellerId}/ledger`)
  const entries = z
    .object({
      items: z.array(
        z.object({ reference: z.string().nullable(), amountPaise: z.number() }),
      ),
    })
    .parse(await ledger.json())
  expect(
    entries.items.filter((entry) => entry.reference === reference),
  ).toEqual([{ reference, amountPaise: -20_000 }])
  await checkPage()
})
