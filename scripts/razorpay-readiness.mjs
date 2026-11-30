import { parseArgs } from 'node:util'
import {
  loadRazorpayConfig,
  RAZORPAY_API_URL,
} from '../packages/core/src/lib/razorpay.ts'

const { values } = parseArgs({
  options: {
    'webhook-url': { type: 'string' },
    provider: { type: 'boolean', default: false },
  },
})
let failures = 0
function report(ok, name) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`)
  if (!ok) failures++
}

async function probe(url, init = {}) {
  try {
    const response = await fetch(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    })
    const body = await response.json().catch(() => null)
    return { status: response.status, body }
  } catch {
    // Network errors and provider bodies can contain private details.
    return { status: null, body: null }
  }
}

try {
  const config = loadRazorpayConfig()
  const providerTest =
    config?.keyId.startsWith('rzp_test_') && config.apiUrl === RAZORPAY_API_URL
  report(
    !!providerTest,
    'Test Mode keys and official provider endpoint configured',
  )
  console.log(
    'Configuration presence is not proof the dashboard secret matches.',
  )

  const health = await probe('http://127.0.0.1:3210/api/health')
  report(
    health.status === 200 && health.body?.database === 'ok',
    'Local web app and database healthy',
  )

  const urls = ['http://127.0.0.1:3210/api/webhooks/razorpay']
  if (values['webhook-url']) {
    const url = new URL(values['webhook-url'])
    if (
      url.protocol !== 'https:' ||
      url.pathname !== '/api/webhooks/razorpay' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      throw new Error('Invalid webhook URL')
    }
    urls.push(url.href)
  }
  for (const [index, url] of urls.entries()) {
    for (const signature of [null, '0'.repeat(64)]) {
      const result = await probe(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(signature ? { 'x-razorpay-signature': signature } : {}),
        },
        // Invalid JSON proves authentication happens before payload parsing.
        body: '{',
      })
      report(
        result.status === 400 &&
          result.body?.error === 'The webhook signature is not valid',
        `${index === 0 ? 'Local' : 'Tunnel'} webhook rejects ${signature ? 'forged' : 'missing'} signature with JSON`,
      )
    }
  }

  if (values.provider) {
    if (providerTest) {
      const result = await probe(`${RAZORPAY_API_URL}/orders?count=1`, {
        headers: {
          authorization: `Basic ${Buffer.from(`${config.keyId}:${config.keySecret}`).toString('base64')}`,
        },
      })
      report(
        result.status === 200 && result.body?.entity === 'collection',
        'Provider accepts Test Mode API credentials (read only)',
      )
    } else {
      report(
        false,
        'Provider credential check requires official Test Mode configuration',
      )
    }
  }
  console.log(
    'PENDING dashboard events, enabled status, capture settings, available methods and actual signed provider delivery.',
  )
} catch {
  report(
    false,
    'Readiness configuration could not be validated; check local settings privately',
  )
}
process.exitCode = failures ? 1 : 0
