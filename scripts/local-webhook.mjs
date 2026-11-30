import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'

const target = 'http://127.0.0.1:3210'
const temporaryClient = join(tmpdir(), 'ecokart-zrok', 'zrok2.exe')
const executable =
  process.env.ZROK_BIN ||
  (existsSync(temporaryClient) ? temporaryClient : 'zrok2')
const checkOnly = process.argv.includes('--check')

try {
  const response = await fetch(target + '/api/health', {
    signal: AbortSignal.timeout(5000),
  })
  if (!response.ok) throw new Error('Health check returned ' + response.status)
} catch {
  console.error('Start EcoKart with pnpm dev before starting the tunnel.')
  process.exit(1)
}

console.log('EcoKart is ready at ' + target)
if (!checkOnly) {
  console.log('Keep this terminal open. Stop the tunnel with Ctrl+C.')
  console.log(
    'Each new share can have a new URL. Edit your existing Razorpay Test Mode webhook.',
  )
}

const child = spawn(
  executable,
  checkOnly
    ? ['version']
    : ['share', 'public', target, '--headless', '--force-local'],
  { stdio: ['inherit', 'pipe', 'pipe'], windowsHide: true },
)
let printed = false
let recentOutput = ''
function output(chunk) {
  const message = chunk.toString()
  process.stdout.write(message)
  recentOutput = (recentOutput + message).slice(-8000)
  const address = recentOutput.match(
    /(?:https:\/\/)?([a-z0-9-]+\.(?:shares|share)\.zrok\.io)/i,
  )
  if (address && !printed) {
    printed = true
    console.log(
      '\nRAZORPAY WEBHOOK URL\nhttps://' +
        address[1] +
        '/api/webhooks/razorpay\n',
    )
    console.log('Use the existing RAZORPAY_WEBHOOK_SECRET from apps/web/.env.')
    console.log('Events: payment.captured, order.paid, payment.failed')
  }
}
child.stdout.on('data', output)
child.stderr.on('data', output)
child.on('error', (error) => {
  console.error('Could not start zrok: ' + error.message)
  console.error(
    'Set ZROK_BIN to the full path of zrok2.exe. See docs/local-razorpay.md.',
  )
  process.exitCode = 1
})
child.on('exit', (code) => {
  process.exitCode = code ?? 0
})
process.on('SIGINT', () => child.kill('SIGINT'))
process.on('SIGTERM', () => child.kill('SIGTERM'))
