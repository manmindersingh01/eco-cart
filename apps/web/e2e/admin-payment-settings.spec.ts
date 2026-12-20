import { deliveredCode, signIn } from './support/auth.ts'
import { expect, fixturesFor, test } from './support/test.ts'

test('administrator confirms the payment split and payout cadence by email', async ({
  page,
  checkPage,
  expectedHttpErrors,
}, info) => {
  const { adminEmail } = fixturesFor(info.project.name)
  expect((await signIn(page, adminEmail)).role).toBe('admin')
  await page.goto('/admin/settings')

  const split = page.getByLabel('Platform share (%)', { exact: true })
  const cadence = page.getByLabel('Payout cadence', { exact: true })
  const active = page.locator('dl[aria-label="Active payment settings"]')
  const save = page.getByRole('button', { name: 'Save and email code' })
  const codeField = page.getByLabel('Email confirmation code')
  await expect(save).toBeEnabled()
  const activeSettings = await active.innerText()
  const percent = (await split.inputValue()) === '12.5' ? '10' : '12.5'
  const interval = (await cadence.inputValue()) === '7' ? '5' : '7'
  await split.fill(percent)
  await page.keyboard.press('Tab')
  await expect(cadence).toBeFocused()
  await cadence.selectOption(interval)
  await page.keyboard.press('Tab')
  await expect(save).toBeFocused()

  const since = Date.now()
  await page.keyboard.press('Enter')
  await expect(codeField).toBeFocused()
  await expect(active).toHaveText(activeSettings, { useInnerText: true })
  await checkPage()
  await page.emulateMedia({ colorScheme: 'dark' })
  await checkPage()

  const code = await deliveredCode(
    adminEmail,
    since,
    'Your EcoKart payment settings code',
  )
  expectedHttpErrors.push({
    pathname: '/api/admin/settings/payment-change/confirm',
    status: 400,
  })
  await codeField.fill(code === '000000' ? '111111' : '000000')
  await codeField.press('Enter')
  await expect(
    page.getByRole('region', { name: 'Payments' }).getByRole('alert'),
  ).toContainText('That code is incorrect')
  await expect(active).toHaveText(activeSettings, { useInnerText: true })

  await codeField.fill(code)
  await codeField.press('Enter')
  await expect(
    page.getByText('Payment settings saved.', { exact: true }),
  ).toBeVisible()
  await expect(active).toContainText(`${percent}%`)
  await expect(active).toContainText(percent === '12.5' ? '87.5%' : '90%')
  await expect(active).toContainText(`Every ${interval} days`)
  await page.reload()
  await expect(split).toHaveValue(percent)
  await expect(cadence).toHaveValue(interval)
  await checkPage()

  await page.goto('/admin/payouts')
  const schedule = page.getByRole('region', { name: 'Payout schedule' })
  await expect(schedule).toContainText(`Every ${interval} days`)
  await expect(
    schedule.getByText('Next scheduled batch preparation'),
  ).toBeVisible()
  const nextRun = schedule.locator('dl time')
  await expect(nextRun).toContainText('IST')
  await expect(nextRun).toHaveAttribute('datetime', /T03:30:00\.000Z$/)
  const refresh = page.getByRole('button', { name: 'Refresh payouts' })
  await refresh.focus()
  await expect(refresh).toBeFocused()
  await refresh.press('Enter')
  await checkPage()
  await page.emulateMedia({ colorScheme: 'light' })
  await checkPage()
})
