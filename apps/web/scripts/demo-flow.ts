import { randomBytes, randomInt } from 'node:crypto'
import { parseArgs } from 'node:util'
import { crc32, deflateSync } from 'node:zlib'
import {
  createAppAuth,
  createDatabase,
  createPool,
  ensureAdministrator,
  formatRupees,
  getPayoutBatch,
  loadAuthConfig,
  loadRazorpayConfig,
  loadShiprocketConfig,
  PREPARE_PAYOUTS_QUEUE,
  requireEnv,
  schema,
  startJobQueue,
} from '@ecokart/core'
import {
  createTestVideo,
  startFakeRazorpay,
  startFakeShiprocket,
  testPdf,
  type FakeRazorpay,
  type FakeShiprocket,
} from '@ecokart/core/testing'
import { eq } from 'drizzle-orm'
import { z } from 'zod'

/*
 * Walks the whole marketplace story through the real HTTP APIs of a running
 * web app and worker, the way the frontend will:
 *   pnpm demo:flow [--base-url http://localhost:3210] [--mailpit-url http://localhost:8025]
 *                  [--seller-joins applies|created]
 * A buyer applies to sell and an administrator approves them (or, with
 * `--seller-joins created`, the administrator creates the seller), the
 * seller lists a product, a buyer orders it with cash on delivery and
 * online, the seller delivers it, Shiprocket carries two more parcels, and
 * the money reaches the seller's ledger and a payout. Online payment runs against the stand-in Razorpay server
 * when the web app's RAZORPAY_* settings point at a local address. Every run uses new people and a new
 * product, so it can run again and again on the same local database. Sign-in
 * codes are read from Mailpit, so it only works against the local services.
 */

const { values } = parseArgs({
  options: {
    'base-url': {
      type: 'string',
      default: process.env.DEMO_BASE_URL ?? 'http://localhost:3210',
    },
    'mailpit-url': {
      type: 'string',
      default: process.env.MAILPIT_URL ?? 'http://localhost:8025',
    },
    'seller-joins': { type: 'string', default: 'applies' },
  },
})
if (
  values['seller-joins'] !== 'applies' &&
  values['seller-joins'] !== 'created'
) {
  console.error('--seller-joins must be applies or created')
  process.exit(1)
}
const sellerApplies = values['seller-joins'] === 'applies'
const baseUrl = values['base-url'].replace(/\/$/, '')
const mailpitUrl = values['mailpit-url'].replace(/\/$/, '')

// One tag per run keeps every email, name, SKU, and title new.
const tag = randomBytes(3).toString('hex')
const word = `Ekdemo${Array.from({ length: 5 }, () => String.fromCodePoint(97 + randomInt(26))).join('')}`
const emails = {
  admin: `demo-admin-${tag}@ecokart.test`,
  seller: `demo-seller-${tag}@ecokart.test`,
  buyer: `demo-buyer-${tag}@example.test`,
}

/*
 * Online payment. The web app reads its Razorpay settings when it starts, so
 * a local run gives it and this script the same stand-in settings, for
 * example:
 *   RAZORPAY_KEY_ID=rzp_test_ecokartdemo RAZORPAY_KEY_SECRET=demo-razorpay-key-secret
 *   RAZORPAY_WEBHOOK_SECRET=demo-razorpay-webhook-secret RAZORPAY_API_URL=http://127.0.0.1:4790
 * The script then plays Razorpay on that port. It never talks to a real one.
 */
const razorpayConfig = loadRazorpayConfig()
const razorpayUrl = razorpayConfig ? new URL(razorpayConfig.apiUrl) : null
let razorpayOff: string | null = null
let razorpay: FakeRazorpay | null = null
if (!razorpayConfig || !razorpayUrl) {
  razorpayOff =
    'online payment is off: start the web app and this run with RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET, and RAZORPAY_API_URL=http://127.0.0.1:<port> for the stand-in'
} else if (!['127.0.0.1', 'localhost'].includes(razorpayUrl.hostname)) {
  razorpayOff = `RAZORPAY_API_URL is ${razorpayUrl.origin}, not a local stand-in; the demo never pays a real Razorpay`
} else {
  razorpay = await startFakeRazorpay({
    keyId: razorpayConfig.keyId,
    keySecret: razorpayConfig.keySecret,
    webhookSecret: razorpayConfig.webhookSecret,
    port: Number(razorpayUrl.port),
  })
}

/*
 * Courier booking. Shiprocket has no test environment, so a local run gives
 * the web app, the worker, and this script the same stand-in settings, for
 * example:
 *   SHIPROCKET_EMAIL=api@ecokart.test SHIPROCKET_PASSWORD=demo-shiprocket-password
 *   SHIPROCKET_WEBHOOK_TOKEN=demoshiprockettoken0123456789 SHIPROCKET_API_URL=http://127.0.0.1:4791
 * The script then plays Shiprocket and its couriers on that port.
 */
const shiprocketConfig = loadShiprocketConfig()
const shiprocketUrl = shiprocketConfig ? new URL(shiprocketConfig.apiUrl) : null
let shiprocketOff: string | null = null
let shiprocket: FakeShiprocket | null = null
if (!shiprocketConfig || !shiprocketUrl) {
  shiprocketOff =
    'courier booking is off: start the web app, the worker, and this run with SHIPROCKET_EMAIL, SHIPROCKET_PASSWORD, SHIPROCKET_WEBHOOK_TOKEN, and SHIPROCKET_API_URL=http://127.0.0.1:<port> for the stand-in'
} else if (!['127.0.0.1', 'localhost'].includes(shiprocketUrl.hostname)) {
  shiprocketOff = `SHIPROCKET_API_URL is ${shiprocketUrl.origin}, not a local stand-in; the demo never books a real courier`
} else {
  shiprocket = await startFakeShiprocket({
    email: shiprocketConfig.email,
    password: shiprocketConfig.password,
    webhookToken: shiprocketConfig.webhookToken,
    port: Number(shiprocketUrl.port),
  })
}

/* ---------- Output ---------- */

const marks = { pass: '✓', fail: '✗', skip: '-' } as const
const counts = { pass: 0, fail: 0, skip: 0 }

function report(mark: keyof typeof marks, name: string, reason: string) {
  counts[mark] += 1
  console.info(`${marks[mark]} ${name}: ${reason}`)
}

/** A step that did not go as the story needs; the run stops there. */
class StepFailed extends Error {}

function fail(reason: string): never {
  throw new StepFailed(reason)
}

/** A step that finds the feature it shows is not there yet. */
class StepSkipped extends Error {}

function skip(reason: string): never {
  throw new StepSkipped(reason)
}

/* ---------- HTTP ---------- */

interface Answer {
  status: number
  body: unknown
  headers: Headers
}

/** A browser for one person: it keeps their cookies between requests. */
class Browser {
  readonly cookies = new Map<string, string>()

  async call(
    method: string,
    path: string,
    body?: unknown,
    options: { redirect?: 'manual' } = {},
  ): Promise<Answer> {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      redirect: options.redirect ?? 'follow',
      headers: {
        origin: baseUrl,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(this.cookies.size > 0
          ? {
              cookie: [...this.cookies]
                .map(([name, value]) => `${name}=${value}`)
                .join('; '),
            }
          : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    for (const line of response.headers.getSetCookie()) {
      const [pair = '', ...attributes] = line.split(';')
      const [name = '', ...rest] = pair.split('=')
      const expired = attributes.some((a) => /^\s*max-age=0\s*$/i.test(a))
      if (expired) this.cookies.delete(name.trim())
      else this.cookies.set(name.trim(), rest.join('='))
    }
    const raw = await response.text()
    let parsed: unknown = raw
    try {
      parsed = raw ? JSON.parse(raw) : null
    } catch {
      // Not JSON, for example a redirect or a PDF.
    }
    return { status: response.status, body: parsed, headers: response.headers }
  }

  get = (path: string) => this.call('GET', path)
  post = (path: string, body: unknown = {}) => this.call('POST', path, body)
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/** The objects in `value`, or none when it is not a list. */
const records = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter(isRecord) : []

/** The value at `path` in a JSON answer, such as `product.variants.0.id`. */
function pick(answer: Answer, path: string): unknown {
  let value: unknown = answer.body
  for (const part of path.split('.')) {
    if (typeof value !== 'object' || value === null) return undefined
    value = isRecord(value) ? value[part] : undefined
  }
  return value
}

function text(answer: Answer, path: string): string {
  const value = pick(answer, path)
  if (typeof value !== 'string' && typeof value !== 'number') {
    fail(`the answer has no ${path}: ${describe(answer)}`)
  }
  return String(value)
}

function object(answer: Answer, path: string): Record<string, unknown> {
  const value = pick(answer, path)
  if (!isRecord(value)) fail(`the answer has no ${path}: ${describe(answer)}`)
  return value
}

function list(answer: Answer, path: string): Record<string, unknown>[] {
  const value = pick(answer, path)
  if (!Array.isArray(value)) fail(`the answer has no list ${path}`)
  return records(value)
}

/** A short account of an answer for a failure message. */
function describe(answer: Answer): string {
  const error = pick(answer, 'error')
  const issues = pick(answer, 'issues')
  if (typeof error === 'string') {
    return `${answer.status} ${error}${Array.isArray(issues) && issues.length > 0 ? ` (${issues.join('; ')})` : ''}`
  }
  return `${answer.status} ${JSON.stringify(answer.body).slice(0, 200)}`
}

function expectStatus(answer: Answer, status: number, what: string): Answer {
  if (answer.status !== status) {
    fail(`${what} answered ${describe(answer)}, expected ${status}`)
  }
  return answer
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Asks again every half second until `check` gives a value. */
async function waitFor<T>(
  what: string,
  check: () => Promise<T | undefined>,
  seconds = 90,
): Promise<T> {
  const until = Date.now() + seconds * 1000
  for (;;) {
    const found = await check()
    if (found !== undefined) return found
    if (Date.now() > until)
      fail(`gave up after ${seconds} seconds waiting for ${what}`)
    await sleep(500)
  }
}

/* ---------- Sign-in through Mailpit ---------- */

/** The messages of a Mailpit search for `email`, newest first. */
async function mailTo(email: string, limit: number) {
  const found: unknown = await (
    await fetch(
      `${mailpitUrl}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}&limit=${limit}`,
    )
  ).json()
  return records(isRecord(found) ? found.messages : undefined).map(
    (message) => ({
      id: String(message.ID),
      created: new Date(String(message.Created)).getTime(),
      subject: String(message.Subject),
    }),
  )
}

async function codeSentTo(
  email: string,
  since: number,
  subject = 'Your EcoKart sign-in code',
): Promise<string> {
  return waitFor(
    `${subject} for ${email}`,
    async () => {
      for (const message of await mailTo(email, 5)) {
        if (message.created < since || message.subject !== subject) continue
        const full: unknown = await (
          await fetch(`${mailpitUrl}/api/v1/message/${message.id}`)
        ).json()
        const body = isRecord(full) ? String(full.Text) : ''
        const code = /\b(\d{6})\b/.exec(body)?.[1]
        if (code) return code
      }
      return undefined
    },
    30,
  )
}

/** The subject of the first email to `email` since `since` that matches. */
async function emailSentTo(
  email: string,
  since: number,
  subject: RegExp,
): Promise<string> {
  return waitFor(
    `an email to ${email} matching ${subject}`,
    async () => {
      return (await mailTo(email, 20)).find(
        (message) => message.created >= since && subject.test(message.subject),
      )?.subject
    },
    30,
  )
}

/**
 * Signs in with a code from Mailpit, the way a person types it in. A new
 * email becomes a buyer account. Waits out the one-minute limit on codes from
 * one address if an earlier run used it up.
 */
async function signIn(browser: Browser, email: string): Promise<string[]> {
  const since = Date.now() - 1000
  let sent = await browser.post('/api/auth/email-otp/send-verification-otp', {
    email,
    type: 'sign-in',
  })
  if (sent.status === 429) {
    const wait = Number(sent.headers.get('retry-after') ?? '60')
    console.info(
      `  (codes from this address are limited; waiting ${wait} seconds)`,
    )
    await sleep(wait * 1000)
    sent = await browser.post('/api/auth/email-otp/send-verification-otp', {
      email,
      type: 'sign-in',
    })
  }
  expectStatus(sent, 200, 'Asking for a sign-in code')
  const signedIn = await browser.post('/api/auth/sign-in/email-otp', {
    email,
    otp: await codeSentTo(email, since),
  })
  expectStatus(signedIn, 200, 'Signing in with the code')
  const me = await browser.get('/api/me')
  const roles = pick(me, 'roles')
  return Array.isArray(roles) ? roles.map(String) : [text(me, 'role')]
}

/* ---------- Files the people upload ---------- */

/** One PNG chunk: its length, type, data, and checksum. */
function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const check = Buffer.alloc(4)
  check.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, check])
}

/** An 800 by 800 PNG with a soft gradient, made without any image library. */
function demoPhoto(): Buffer {
  const side = 800
  const rows = Buffer.alloc((side * 3 + 1) * side)
  for (let y = 0; y < side; y += 1) {
    const start = y * (side * 3 + 1)
    for (let x = 0; x < side; x += 1) {
      const at = start + 1 + x * 3
      rows[at] = 40 + Math.round((x / side) * 120)
      rows[at + 1] = 120 + Math.round((y / side) * 100)
      rows[at + 2] = 90
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(side, 0)
  header.writeUInt32BE(side, 4)
  header.writeUInt8(8, 8) // bits per channel
  header.writeUInt8(2, 9) // red, green, blue
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(rows)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

/** Sends a file straight to object storage with a signed form, as a browser does. */
async function uploadWith(
  form: Answer,
  file: Buffer,
  contentType: string,
): Promise<string> {
  const url = text(form, 'upload.url')
  const fields = pick(form, 'upload.fields')
  if (!isRecord(fields)) fail('the upload form has no fields')
  const body = new FormData()
  for (const [name, value] of Object.entries(fields)) {
    body.append(name, String(value))
  }
  body.append('file', new Blob([new Uint8Array(file)], { type: contentType }))
  const stored = await fetch(url, { method: 'POST', body })
  if (!stored.ok) fail(`object storage refused the upload: ${stored.status}`)
  return text(form, 'upload.key')
}

/* ---------- The story ---------- */

const admin = new Browser()
const seller = new Browser()
const buyer = new Browser()
const visitor = new Browser()

const story: Record<string, string> = {}

interface Step {
  name: string
  run?: () => Promise<string>
  /** Why the step cannot run yet. */
  skip?: string
}

const capitalLetter = () => String.fromCodePoint(65 + randomInt(26))

/** The stock of the demo product's first variant, as its seller sees it. */
async function stockNow(): Promise<number> {
  const answer = await seller.get(`/api/seller/products/${story.productId}`)
  const variant = list(answer, 'product.variants').find(
    (item) => item.id === story.variantId,
  )
  return Number(variant?.stock)
}

/** How many sale entries the seller's ledger has for one order. */
async function salesOf(orderId: string): Promise<number> {
  const ledger = await seller.get('/api/seller/ledger?limit=100')
  return list(ledger, 'items').filter(
    (entry) => entry.orderId === orderId && entry.entryType === 'sale',
  ).length
}

/** The business details a seller gives, the same on both ways in. */
function businessDetails() {
  const pan = `DEMO${capitalLetter()}${String(randomInt(10_000)).padStart(4, '0')}${capitalLetter()}`
  return {
    displayName: `Demo Steelworks ${tag}`,
    legalName: `Demo Steelworks ${tag} Private Limited`,
    gstin: `27${pan}1Z5`,
    pan,
    line1: '12 MG Road',
    city: 'Pune',
    stateCode: '27',
    pincode: '411001',
    supportEmail: `support-${tag}@example.test`,
    supportPhone: '+919800000000',
    invoicePrefix: randomBytes(2).toString('hex').toUpperCase(),
  }
}

/** A buyer signs up and applies to sell, keeping their buyer account. */
async function applyAsBuyer(): Promise<string> {
  const roles = await signIn(seller, emails.seller)
  if (roles.join() !== 'buyer')
    fail(`signed up as ${roles.join(' and ')}, not a buyer`)
  expectStatus(
    await seller.post('/api/auth/update-user', { name: 'Demo Seller Owner' }),
    200,
    'Saving the applicant’s name',
  )
  const applied = expectStatus(
    await seller.post('/api/account/seller-application', businessDetails()),
    201,
    'Applying to sell',
  )
  story.sellerId = text(applied, 'application.id')
  const pending = expectStatus(
    await admin.get('/api/admin/sellers?status=pending&limit=100'),
    200,
    'The administrator’s pending sellers',
  )
  if (!list(pending, 'items').some((item) => item.id === story.sellerId)) {
    fail('the application is not in the administrator’s pending list')
  }
  return `${emails.seller} applied for ${text(applied, 'application.displayName')}; it is ${text(applied, 'application.status')} in the administrator’s list`
}

/** The administrator creates the seller's business and sign-in account. */
async function createSellerAsAdministrator(): Promise<string> {
  const created = expectStatus(
    await admin.post('/api/admin/sellers', {
      ...businessDetails(),
      owner: { email: emails.seller, name: 'Demo Seller Owner' },
    }),
    201,
    'Creating the seller',
  )
  story.sellerId = text(created, 'seller.id')
  return `${text(created, 'seller.displayName')} is ${text(created, 'seller.status')}, owned by ${emails.seller}`
}

const steps: Step[] = [
  {
    name: 'The administrator signs in',
    async run() {
      // There is no sign-up for administrators: like `pnpm admin:create`.
      const pool = createPool(requireEnv('DATABASE_URL'), 'ecokart-demo-flow')
      try {
        const db = createDatabase(pool)
        const auth = createAppAuth({
          db,
          getQueue: async () => fail('creating an administrator sends nothing'),
          config: loadAuthConfig(),
        })
        await ensureAdministrator(auth, db, {
          email: emails.admin,
          name: 'Demo Administrator',
        })
      } finally {
        await pool.end()
      }
      const roles = await signIn(admin, emails.admin)
      if (!roles.includes('admin'))
        fail(`signed in as ${roles.join(' and ')}, not admin`)
      return `${emails.admin} signed in with the code from Mailpit`
    },
  },
  {
    name: 'The administrator makes sure there is a return window, a category with a GST rate, and a brand',
    async run() {
      // Only the client can decide the return window; `pnpm db:seed` saves
      // an example, and an administrator saves it on a database seeded before.
      const settings = expectStatus(
        await admin.get('/api/admin/settings'),
        200,
        'The platform settings',
      )
      const window = list(settings, 'settings').find(
        (setting) => setting.key === 'return_window_days',
      )
      let windowNote = `${String(window?.value)}-day return window`
      if (!window || window.source === 'missing') {
        expectStatus(
          await admin.call('PUT', '/api/admin/settings/return_window_days', {
            value: 7,
          }),
          200,
          'Saving the return window',
        )
        windowNote = 'return window was not set, so it is now 7 days'
      }

      const name = 'Demo Kitchenware'
      const tree = expectStatus(
        await admin.get('/api/admin/categories'),
        200,
        'The category tree',
      )
      const find = (
        nodes: Record<string, unknown>[],
      ): Record<string, unknown> | undefined => {
        for (const node of nodes) {
          if (node.name === name) return node
          const below = find(records(node.children))
          if (below) return below
        }
        return undefined
      }
      let category = find(list(tree, 'categories'))
      if (!category) {
        const created = expectStatus(
          await admin.post('/api/admin/categories', {
            name,
            gstRateBps: 1800,
            defaultHsnCode: '7323',
          }),
          201,
          'Creating the category',
        )
        category = object(created, 'category')
      }
      story.categoryId = String(category.id)
      story.categorySlug = String(category.slug)

      const brandName = 'Demo Greenware'
      const brands = expectStatus(
        await admin.get(`/api/admin/brands?q=${encodeURIComponent(brandName)}`),
        200,
        'The brand list',
      )
      let brand = list(brands, 'items').find((b) => b.name === brandName)
      if (!brand) {
        const created = expectStatus(
          await admin.post('/api/admin/brands', { name: brandName }),
          201,
          'Creating the brand',
        )
        brand = object(created, 'brand')
      }
      story.brandId = String(brand.id)
      return `${windowNote}; ${name} (GST ${Number(category.gstRateBps) / 100}%) and ${brandName} are ready`
    },
  },
  // How the seller joins; the rest of the story is the same either way.
  sellerApplies
    ? {
        name: 'A buyer signs up and applies to become a seller',
        run: applyAsBuyer,
      }
    : {
        name: 'The administrator creates a seller',
        run: createSellerAsAdministrator,
      },
  {
    name: 'The administrator asks for the seller’s GST certificate',
    async run() {
      const asked = expectStatus(
        await admin.post(`/api/admin/sellers/${story.sellerId}/documents`, {
          documents: [
            {
              type: 'gst_certificate',
              note: 'Please upload your GST certificate',
            },
          ],
        }),
        201,
        'Asking for a document',
      )
      story.documentId = text(asked, 'documents.0.id')
      const early = await admin.post(
        `/api/admin/sellers/${story.sellerId}/approve`,
      )
      if (early.status !== 409) {
        fail(
          `approval before the document was answered ${describe(early)}, expected 409`,
        )
      }
      return 'asked, and approval waits for the document'
    },
  },
  {
    name: 'The seller uploads the GST certificate',
    async run() {
      // An applicant is signed in already; a seller the administrator made
      // signs in for the first time here.
      if (seller.cookies.size === 0) {
        const roles = await signIn(seller, emails.seller)
        if (!roles.includes('seller'))
          fail(`signed in as ${roles.join(' and ')}, not seller`)
      }
      const pdf = testPdf()
      const form = expectStatus(
        await seller.post(`/api/seller/documents/${story.documentId}/uploads`, {
          contentType: 'application/pdf',
          size: pdf.length,
        }),
        201,
        'The document upload form',
      )
      const uploadKey = await uploadWith(form, pdf, 'application/pdf')
      expectStatus(
        await seller.post(`/api/seller/documents/${story.documentId}/files`, {
          uploadKey,
        }),
        202,
        'Adding the uploaded file',
      )
      await waitFor('the worker to check the file', async () => {
        const answer = await seller.get(
          `/api/seller/documents/${story.documentId}`,
        )
        const file = list(answer, 'document.files')[0]
        if (file?.status === 'failed') {
          fail(`the worker refused the file: ${String(file.failureReason)}`)
        }
        return pick(answer, 'document.status') === 'received' ? true : undefined
      })
      return 'the worker checked the PDF, and it waits for review'
    },
  },
  {
    name: 'The administrator accepts the document and approves the seller',
    async run() {
      expectStatus(
        await admin.post(
          `/api/admin/seller-documents/${story.documentId}/accept`,
        ),
        200,
        'Accepting the document',
      )
      const approved = expectStatus(
        await admin.post(`/api/admin/sellers/${story.sellerId}/approve`),
        200,
        'Approving the seller',
      )
      const status = text(approved, 'seller.status')
      if (status !== 'approved') fail(`the seller is ${status}`)
      if (!sellerApplies) return 'document accepted, seller approved'
      // The applicant's one login now buys and sells.
      const roles = pick(await seller.get('/api/me'), 'roles')
      const both = Array.isArray(roles)
        ? roles.map(String).toSorted().join(' and ')
        : ''
      if (both !== 'buyer and seller')
        fail(`the applicant's login is ${both || 'unknown'}`)
      return 'document accepted, seller approved; the same login is now buyer and seller'
    },
  },
  {
    name: 'The seller lists a product with variants, a minimum quantity, photos, and a video',
    async run() {
      const created = expectStatus(
        await seller.post('/api/seller/products', {
          categoryId: story.categoryId,
          brandId: story.brandId,
          title: `Steel Lunch Box ${word}`,
          description:
            'A leak-proof stainless steel lunch box with two compartments, made for school and office.',
          highlights: ['Food-grade stainless steel', 'Leak-proof lid'],
          optionNames: ['Size'],
          minOrderQuantity: 2,
          variants: [
            {
              sku: `LB-${tag}-750`,
              options: { Size: '750 ml' },
              pricePaise: 64_900,
              mrpPaise: 79_900,
              stock: 40,
              // One box as packed for the courier.
              packageSize: {
                weightGrams: 450,
                lengthCm: 20,
                breadthCm: 14,
                heightCm: 9,
              },
            },
          ],
        }),
        201,
        'Creating the product',
      )
      story.productId = text(created, 'product.id')
      expectStatus(
        await seller.post(`/api/seller/products/${story.productId}/variants`, {
          sku: `LB-${tag}-1000`,
          options: { Size: '1 litre' },
          pricePaise: 74_900,
          mrpPaise: 89_900,
          stock: 25,
          packageSize: {
            weightGrams: 550,
            lengthCm: 22,
            breadthCm: 15,
            heightCm: 10,
          },
        }),
        201,
        'Adding a second variant',
      )

      for (let photo = 0; photo < 2; photo += 1) {
        const file = demoPhoto()
        const form = expectStatus(
          await seller.post(
            `/api/seller/products/${story.productId}/images/uploads`,
            {
              contentType: 'image/png',
              size: file.length,
            },
          ),
          201,
          'The photo upload form',
        )
        const uploadKey = await uploadWith(form, file, 'image/png')
        expectStatus(
          await seller.post(`/api/seller/products/${story.productId}/images`, {
            uploadKey,
          }),
          202,
          'Adding the photo',
        )
      }
      const video = await createTestVideo({
        width: 1280,
        height: 720,
        seconds: 2,
      })
      const videoForm = expectStatus(
        await seller.post(
          `/api/seller/products/${story.productId}/video/uploads`,
          {
            contentType: 'video/mp4',
            size: video.length,
          },
        ),
        201,
        'The video upload form',
      )
      const videoKey = await uploadWith(videoForm, video, 'video/mp4')
      expectStatus(
        await seller.post(`/api/seller/products/${story.productId}/video`, {
          uploadKey: videoKey,
        }),
        202,
        'Adding the video',
      )

      const ready = await waitFor(
        'the worker to process the photos and the video',
        async () => {
          const answer = await seller.get(
            `/api/seller/products/${story.productId}`,
          )
          const images = list(answer, 'product.images')
          const videoStatus = pick(answer, 'product.video.status')
          const failed = images.find((image) => image.status === 'failed')
          if (failed) fail(`a photo failed: ${String(failed.failureReason)}`)
          if (videoStatus === 'failed')
            fail(
              `the video failed: ${String(pick(answer, 'product.video.failureReason'))}`,
            )
          return images.length === 2 &&
            images.every((image) => image.status === 'ready') &&
            videoStatus === 'ready'
            ? answer
            : undefined
        },
        180,
      )
      story.variantId = text(ready, 'product.variants.0.id')
      return `2 variants, minimum 2, 2 photos and a video ready`
    },
  },
  {
    name: 'The seller submits the listing and the administrator approves it',
    async run() {
      expectStatus(
        await seller.post(`/api/seller/products/${story.productId}/submit`),
        200,
        'Submitting the listing',
      )
      // The administrator decides once the worker's screening has finished.
      const screened = await waitFor(
        'screening in the review queue',
        async () => {
          const queue = await admin.get('/api/admin/moderation?limit=100')
          const item = list(queue, 'items').find(
            (entry) =>
              isRecord(entry.product) && entry.product.id === story.productId,
          )
          return item && item.risk !== null ? item : undefined
        },
      )
      if (
        !isRecord(screened.seller) ||
        screened.seller.id !== story.sellerId ||
        typeof screened.seller.displayName !== 'string'
      ) {
        fail('the moderation listing does not identify its seller')
      }
      expectStatus(
        await seller.get('/api/admin/moderation'),
        403,
        'Seller opening admin moderation',
      )
      const approved = expectStatus(
        await admin.post(`/api/admin/products/${story.productId}/approve`),
        200,
        'Approving the listing',
      )
      story.productSlug = await waitFor(
        'the listing to be published',
        async () => {
          const answer = await seller.get(
            `/api/seller/products/${story.productId}`,
          )
          return pick(answer, 'product.status') === 'approved'
            ? text(answer, 'product.slug')
            : undefined
        },
      )
      const flags = records(screened.flags).map((flag) => String(flag.detail))
      return `screened as ${String(screened.risk)} risk${flags.length > 0 ? ` (${flags.join('; ')})` : ''}, linked to ${screened.seller.displayName}, approved (${approved.status}), live at /products/${story.productSlug}`
    },
  },
  {
    name: 'The seller imports more products from a CSV file',
    async run() {
      const headings = [
        'Product Name',
        'Category',
        'SKU',
        'Price (Rs)',
        'MRP (Rs)',
        'Stock',
        'Brand',
        'Min Qty',
      ]
      const rows = [
        [
          `Steel Water Bottle ${word}`,
          'Demo Kitchenware',
          `WB-${tag}`,
          '499',
          '599',
          '30',
          'Demo Greenware',
          '1',
        ],
        [
          `Steel Tiffin Carrier ${word}`,
          'Demo Kitchenware',
          `TC-${tag}`,
          '899',
          '1,099',
          '12',
          'Demo Greenware',
          '1',
        ],
        // No price, so this row is refused and listed in the error report.
        [
          `Copper Jug ${word}`,
          'Demo Kitchenware',
          `CJ-${tag}`,
          '',
          '999',
          '10',
          '',
          '1',
        ],
      ]
      const csv = Buffer.from(
        [headings, ...rows]
          .map((row) => row.join(',').replaceAll('1,099', '"1,099"'))
          .join('\n'),
      )
      const form = expectStatus(
        await seller.post('/api/seller/imports/uploads', {
          fileName: 'more-products.csv',
          size: csv.length,
        }),
        201,
        'The import upload form',
      )
      const fields = pick(form, 'upload.fields')
      const contentType =
        isRecord(fields) && typeof fields['Content-Type'] === 'string'
          ? fields['Content-Type']
          : 'text/csv'
      const uploadKey = await uploadWith(form, csv, contentType)
      const started = expectStatus(
        await seller.post('/api/seller/imports', {
          uploadKey,
          fileName: 'more-products.csv',
        }),
        202,
        'Starting the import',
      )
      const importId = text(started, 'import.id')
      const read = await waitFor('the worker to read the file', async () => {
        const answer = await seller.get(`/api/seller/imports/${importId}`)
        const status = pick(answer, 'import.status')
        if (status === 'failed')
          fail(`the import failed: ${String(pick(answer, 'import.error'))}`)
        return status === 'mapping_suggested' ? answer : undefined
      })
      // The seller accepts the suggested columns, as the mapping screen shows them.
      const suggested = object(read, 'import.suggestedMapping')
      const columnMapping = Object.fromEntries(
        Object.entries(suggested).flatMap(([heading, suggestion]) =>
          isRecord(suggestion) ? [[heading, String(suggestion.field)]] : [],
        ),
      )
      const unsettled = headings.filter(
        (heading) => !(heading in columnMapping),
      )
      expectStatus(
        await seller.call('PUT', `/api/seller/imports/${importId}/mapping`, {
          columnMapping,
        }),
        202,
        'Confirming the columns',
      )
      const done = await waitFor('the worker to make the drafts', async () => {
        const answer = await seller.get(`/api/seller/imports/${importId}`)
        const status = pick(answer, 'import.status')
        if (status === 'failed')
          fail(`the import failed: ${String(pick(answer, 'import.error'))}`)
        return status === 'completed' ? answer : undefined
      })
      const ok = Number(text(done, 'import.okRows'))
      const refused = Number(text(done, 'import.errorRows'))
      if (
        ok !== 2 ||
        refused !== 1 ||
        pick(done, 'import.hasErrorReport') !== true
      ) {
        fail(
          `expected 2 drafts and 1 refused row with a report, got ${ok} and ${refused}`,
        )
      }
      const drafts = expectStatus(
        await seller.get('/api/seller/products?status=draft&limit=100'),
        200,
        'The seller’s drafts',
      )
      const made = list(drafts, 'items').filter((item) =>
        String(item.title).endsWith(word),
      )
      return `the names matched ${headings.length - unsettled.length} of ${headings.length} columns${unsettled.length > 0 ? ` (not ${unsettled.join(', ')})` : ''}; ${made.length} drafts made, 1 row refused with an error report`
    },
  },
  {
    name: 'A buyer signs up with an email code',
    async run() {
      const roles = await signIn(buyer, emails.buyer)
      if (roles.join() !== 'buyer')
        fail(`signed up as ${roles.join(' and ')}, not a buyer`)
      expectStatus(
        await buyer.post('/api/auth/update-user', { name: 'Asha Verma' }),
        200,
        'Saving the buyer’s name',
      )
      return `${emails.buyer} is a new buyer`
    },
  },
  {
    name: 'The buyer browses the home page, the category, and a keyword search',
    async run() {
      expectStatus(await visitor.get('/api/home'), 200, 'The home page')
      await waitFor(
        'the product in its category',
        async () => {
          const page = await buyer.get(
            `/api/categories/${story.categorySlug}/products?limit=100`,
          )
          return list(page, 'items').some((item) => item.id === story.productId)
            ? true
            : undefined
        },
        30,
      )
      const found = expectStatus(
        await buyer.get(`/api/search?q=${encodeURIComponent(word)}`),
        200,
        'Keyword search',
      )
      const hits = list(found, 'items')
      if (!hits.some((item) => item.id === story.productId)) {
        fail(
          `searching for "${word}" did not find the product (${hits.length} results)`,
        )
      }
      const product = expectStatus(
        await buyer.get(`/api/products/${story.productSlug}`),
        200,
        'The product page',
      )
      return `found in ${story.categorySlug} and by searching "${word}"; the product page shows ${list(product, 'product.variants').length} variants`
    },
  },
  {
    name: 'The buyer asks the shopping assistant about the lunch box',
    async run() {
      const answer = await buyer.post('/api/assistant', {
        question: 'Will this lunch box keep dal from leaking?',
        history: [],
        productIds: [story.productId],
      })
      if (answer.status === 503) {
        skip(`the AI features are switched off here (${describe(answer)})`)
      }
      expectStatus(answer, 200, 'Asking the assistant')
      const cards = list(answer, 'products')
      return `${pick(answer, 'declined') === true ? 'declined' : 'answered'}, naming ${cards.length} product(s)`
    },
  },
  {
    name: 'The buyer adds to the cart: refused below the minimum, accepted at it',
    async run() {
      const below = await buyer.post('/api/cart/items', {
        variantId: story.variantId,
        quantity: 1,
      })
      if (below.status < 400 || below.status >= 500) {
        fail(`adding 1 answered ${describe(below)}, expected a refusal`)
      }
      const added = expectStatus(
        await buyer.post('/api/cart/items', {
          variantId: story.variantId,
          quantity: 2,
        }),
        200,
        'Adding 2',
      )
      story.totalPaise = text(added, 'cart.totalPaise')
      return `1 refused (${describe(below)}), 2 accepted; total ${formatRupees(Number(story.totalPaise))}`
    },
  },
  {
    name: 'The buyer adds an address and checks out with cash on delivery',
    async run() {
      const address = expectStatus(
        await buyer.post('/api/account/addresses', {
          fullName: 'Asha Verma',
          phone: '+919812345678',
          line1: '14 Lake Road',
          city: 'Bengaluru',
          stateCode: '29',
          pincode: '560001',
        }),
        201,
        'Saving the address',
      )
      story.addressId = text(address, 'address.id')
      const options = expectStatus(
        await buyer.get('/api/checkout'),
        200,
        'The ways to pay',
      )
      if (pick(options, 'cashOnDelivery') !== true)
        fail('cash on delivery is not offered')
      const since = Date.now() - 1000
      const placed = expectStatus(
        await buyer.post('/api/checkout', {
          addressId: text(address, 'address.id'),
          paymentMethod: 'cod',
          expectedTotalPaise: Number(story.totalPaise),
        }),
        201,
        'Placing the order',
      )
      story.orderId = text(placed, 'order.id')
      story.orderNumber = text(placed, 'order.orderNumber')
      const email = await emailSentTo(
        emails.buyer,
        since,
        new RegExp(story.orderNumber),
      )
      return `order ${story.orderNumber} is ${text(placed, 'order.status')}; the buyer got "${email}"`
    },
  },
  {
    name: 'The seller sees the order and dispatches it',
    async run() {
      const order = await waitFor(
        'the order in the seller’s to-dispatch tab',
        async () => {
          const tab = await seller.get(
            '/api/seller/orders?tab=to_dispatch&limit=100',
          )
          return list(tab, 'items').find((item) => item.id === story.orderId)
        },
        15,
      )
      const detail = expectStatus(
        await seller.get(`/api/seller/orders/${story.orderId}`),
        200,
        'The seller’s order',
      )
      const lineIds = list(detail, 'order.lines').map((line) => String(line.id))
      const since = Date.now() - 1000
      const dispatched = expectStatus(
        await seller.post(`/api/seller/orders/${story.orderId}/shipments`, {
          lineIds,
          courierName: 'Delhivery',
          trackingNumber: `DL${randomInt(10 ** 9, 10 ** 10)}`,
        }),
        201,
        'Dispatching',
      )
      story.shipmentId = text(dispatched, 'order.lines.0.shipment.id')
      const email = await emailSentTo(
        emails.buyer,
        since,
        /dispatch|shipped|on its way/i,
      )
      return `${String(order.orderNumber)} dispatched with Delhivery, ${lineIds.length} line(s); the buyer got "${email}"`
    },
  },
  {
    name: 'The parcel is marked delivered',
    async run() {
      const delivered = expectStatus(
        await seller.post(
          `/api/seller/shipments/${story.shipmentId}/delivered`,
        ),
        200,
        'Marking it delivered',
      )
      return `shipment is ${text(delivered, 'shipment.status')}`
    },
  },
  {
    name: 'The buyer sees the delivered order and downloads the invoice PDF',
    async run() {
      const order = expectStatus(
        await buyer.get(`/api/account/orders/${story.orderId}`),
        200,
        'The buyer’s order',
      )
      // Once every line is delivered, the order is complete.
      const status = text(order, 'order.status')
      story.lineId = text(order, 'order.lines.0.id')
      const lines = list(order, 'order.lines').map((line) => line.status)
      if (
        status !== 'completed' ||
        lines.some((line) => line !== 'delivered')
      ) {
        fail(`the order is ${status} with lines ${lines.join(', ')}`)
      }
      const invoices = expectStatus(
        await buyer.get(`/api/invoices?orderId=${story.orderId}`),
        200,
        'The order’s invoices',
      )
      const invoiceId = text(invoices, 'invoices.0.id')
      const link = await waitFor('the worker to make the PDF', async () => {
        const answer = await buyer.call(
          'GET',
          `/api/invoices/${invoiceId}/pdf`,
          undefined,
          {
            redirect: 'manual',
          },
        )
        if (answer.status === 409) return undefined
        if (answer.status !== 302)
          fail(`the PDF link answered ${describe(answer)}`)
        return (
          answer.headers.get('location') ?? fail('the PDF link has no address')
        )
      })
      const pdf = Buffer.from(await (await fetch(link)).arrayBuffer())
      if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-')
        fail('the download is not a PDF')
      return `order ${status} with every line delivered; invoice ${text(invoices, 'invoices.0.invoiceNumber')} downloaded, ${Math.round(pdf.length / 1024)} KB`
    },
  },
  {
    name: 'The buyer reviews the product',
    async run() {
      const review = expectStatus(
        await buyer.post(`/api/products/${story.productSlug}/reviews`, {
          rating: 5,
          authorName: 'Asha V.',
          title: 'Sturdy and truly leak-proof',
          body: 'Carried dal in it every day for a week without a single spill.',
        }),
        201,
        'Writing the review',
      )
      return `review is ${text(review, 'review.status')}`
    },
  },
  {
    name: 'The administrator sees the order, and no email in the story failed',
    async run() {
      const orders = expectStatus(
        await admin.get('/api/admin/orders?limit=100'),
        200,
        'The administrator’s order list',
      )
      if (!list(orders, 'items').some((order) => order.id === story.orderId)) {
        fail(`order ${story.orderNumber} is not in the administrator’s list`)
      }
      const failed = expectStatus(
        await admin.get('/api/admin/emails?limit=100'),
        200,
        'The failed and stuck emails',
      )
      const ours = list(failed, 'items').filter((email) =>
        Object.values(emails).includes(String(email.to)),
      )
      if (ours.length > 0) {
        fail(
          `emails did not go out: ${ours.map((email) => `${String(email.template)} to ${String(email.to)} (${String(email.lastError)})`).join('; ')}`,
        )
      }
      return `${story.orderNumber} is in the administrator’s list; every email went out`
    },
  },
  {
    name: 'The seller’s own login places an order as a buyer',
    async run() {
      // Another seller's product from the example data. A local database may
      // have taken some example listings off sale, so try a few words.
      let item: Record<string, unknown> | undefined
      for (const words of ['toothbrush', 'bamboo', 'jute', 'cotton']) {
        const found = expectStatus(
          await seller.get(`/api/search?q=${words}`),
          200,
          'Searching as the seller',
        )
        item = list(found, 'items').find(
          (candidate) =>
            candidate.inStock === true && candidate.slug !== story.productSlug,
        )
        if (item) break
      }
      if (!item) {
        fail(
          'no example product is on sale; run `pnpm db:seed` on a fresh database',
        )
      }
      const product = expectStatus(
        await seller.get(`/api/products/${String(item.slug)}`),
        200,
        'The product page',
      )
      const added = await seller.post('/api/cart/items', {
        variantId: text(product, 'product.variants.0.id'),
        quantity: Number(item.minOrderQuantity ?? 1),
      })
      if (added.status === 403) {
        skip(
          `a seller the administrator made has no buyer account (run with --seller-joins applies); the cart answered ${describe(added)}`,
        )
      }
      expectStatus(added, 200, 'Adding to the cart')
      const address = expectStatus(
        await seller.post('/api/account/addresses', {
          fullName: 'Demo Seller Owner',
          phone: '+919800000000',
          line1: '12 MG Road',
          city: 'Pune',
          stateCode: '27',
          pincode: '411001',
        }),
        201,
        'Saving the seller’s delivery address',
      )
      const placed = expectStatus(
        await seller.post('/api/checkout', {
          addressId: text(address, 'address.id'),
          paymentMethod: 'cod',
          expectedTotalPaise: Number(text(added, 'cart.totalPaise')),
        }),
        201,
        'Placing the order',
      )
      return `${emails.seller} bought ${text(product, 'product.title')} as order ${text(placed, 'order.orderNumber')}`
    },
  },
  {
    name: 'The buyer pays online through Razorpay, Pay now reopens the same payment, and a replayed webhook changes nothing',
    async run() {
      if (!razorpay) skip(razorpayOff ?? 'online payment is off')

      const stockBefore = await stockNow()
      const added = expectStatus(
        await buyer.post('/api/cart/items', {
          variantId: story.variantId,
          quantity: 2,
        }),
        200,
        'Adding 2 to the cart again',
      )
      const placed = expectStatus(
        await buyer.post('/api/checkout', {
          addressId: story.addressId,
          paymentMethod: 'razorpay',
          expectedTotalPaise: Number(text(added, 'cart.totalPaise')),
        }),
        201,
        'Placing the online order',
      )
      const orderId = text(placed, 'order.id')
      const orderNumber = text(placed, 'order.orderNumber')
      if (text(placed, 'order.status') !== 'pending_payment') {
        fail(`the order is ${text(placed, 'order.status')} before payment`)
      }

      // The buyer closes Razorpay's window, then chooses "Pay now" on the
      // order: it must reopen the same Razorpay order for the same amount,
      // so one order can never be paid twice, and only for its own buyer.
      const razorpayOrderId = text(placed, 'payment.razorpayOrderId')
      const resumed = expectStatus(
        await buyer.get(`/api/account/orders/${orderId}/payment`),
        200,
        'Pay now on the unpaid order',
      )
      if (
        text(resumed, 'payment.razorpayOrderId') !== razorpayOrderId ||
        text(resumed, 'payment.amountPaise') !==
          text(placed, 'payment.amountPaise')
      ) {
        fail(
          `Pay now reopened ${text(resumed, 'payment.razorpayOrderId')} for ${text(resumed, 'payment.amountPaise')} paise, not ${razorpayOrderId} for ${text(placed, 'payment.amountPaise')}`,
        )
      }
      // 404 for an account that also buys, 403 for a seller-only account.
      const stranger = await seller.get(
        `/api/account/orders/${orderId}/payment`,
      )
      if (stranger.status !== 404 && stranger.status !== 403) {
        fail(
          `Pay now on another buyer’s order answered ${describe(stranger)}, expected 404 or 403`,
        )
      }

      // The buyer pays on Razorpay's checkout, and Razorpay tells EcoKart.
      const payment = razorpay.pay(razorpayOrderId)
      const delivery = razorpay.webhook('payment.captured', payment)
      const deliver = async (signature: string) => {
        const response = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-razorpay-signature': signature,
            'x-razorpay-event-id': delivery.eventId,
          },
          body: delivery.rawBody,
        })
        const body: unknown = await response.json()
        return {
          status: response.status,
          outcome: isRecord(body) ? String(body.outcome ?? body.error) : '',
        }
      }
      const first = await deliver(delivery.signature)
      if (first.status !== 200)
        fail(`the webhook answered ${first.status} ${first.outcome}`)
      const order = expectStatus(
        await buyer.get(`/api/account/orders/${orderId}`),
        200,
        'The paid order',
      )
      const paymentState = text(order, 'order.paymentState')
      if (
        text(order, 'order.status') !== 'confirmed' ||
        paymentState !== 'paid'
      ) {
        fail(
          `after the webhook the order is ${text(order, 'order.status')} and ${paymentState}`,
        )
      }
      const stockPaid = await stockNow()
      const salesPaid = await salesOf(orderId)

      const replay = await deliver(delivery.signature)
      if (replay.status !== 200)
        fail(`the replay answered ${replay.status} ${replay.outcome}`)
      const stockAfter = await stockNow()
      const salesAfter = await salesOf(orderId)
      if (stockAfter !== stockBefore - 2 || stockPaid !== stockAfter) {
        fail(
          `stock went ${stockBefore} -> ${stockPaid} -> ${stockAfter}, expected one drop of 2`,
        )
      }
      if (salesPaid !== 1 || salesAfter !== 1) {
        fail(
          `the ledger has ${salesAfter} sale entries for the order, expected 1`,
        )
      }
      const forged = await deliver('0'.repeat(64))
      if (forged.status < 400 || forged.status >= 500) {
        fail(`a forged signature answered ${forged.status}`)
      }
      expectStatus(
        await buyer.get(`/api/account/orders/${orderId}/payment`),
        409,
        'Pay now once the order is paid',
      )
      return `${orderNumber} ${first.outcome} and ${paymentState}; Pay now reopened the same Razorpay order before payment, refused another buyer, and refused once paid; the replay answered ${replay.outcome}; stock ${stockBefore} -> ${stockAfter} once, 1 sale in the ledger; a forged signature got ${forged.status}`
    },
  },
  {
    name: 'Shiprocket books a cash on delivery parcel, the courier delivers it, and a parcel that comes back cancels its order',
    async run() {
      if (!shiprocket) skip(shiprocketOff ?? 'courier booking is off')
      const courier = shiprocket
      const stockBefore = await stockNow()

      async function placeCashOrder() {
        const added = expectStatus(
          await buyer.post('/api/cart/items', {
            // The product's minimum quantity.
            variantId: story.variantId,
            quantity: 2,
          }),
          200,
          'Adding 2 to the cart',
        )
        const placed = expectStatus(
          await buyer.post('/api/checkout', {
            addressId: story.addressId,
            paymentMethod: 'cod',
            expectedTotalPaise: Number(text(added, 'cart.totalPaise')),
          }),
          201,
          'Placing the cash on delivery order',
        )
        return {
          id: text(placed, 'order.id'),
          number: text(placed, 'order.orderNumber'),
          totalPaise: Number(text(placed, 'order.totalPaise')),
        }
      }

      /** The seller books the pickup and the worker gets its AWB. */
      async function bookPickup(orderId: string) {
        const detail = expectStatus(
          await seller.get(`/api/seller/orders/${orderId}`),
          200,
          'The seller’s order',
        )
        const requested = expectStatus(
          await seller.post(`/api/seller/orders/${orderId}/courier-bookings`, {
            lineIds: list(detail, 'order.lines').map((line) => String(line.id)),
            weightGrams: 750,
            lengthCm: 25,
            breadthCm: 15,
            heightCm: 10,
          }),
          202,
          'Booking the pickup',
        )
        if (text(requested, 'order.parcels.0.status') !== 'booking') {
          fail('the parcel is not being booked')
        }
        return waitFor(
          'the worker to book the parcel with Shiprocket',
          async () => {
            const now = expectStatus(
              await seller.get(`/api/seller/orders/${orderId}`),
              200,
              'The seller’s order',
            )
            const [parcel] = list(now, 'order.parcels')
            if (parcel?.status === 'booking_failed') {
              fail(`the booking failed: ${String(parcel.failureReason)}`)
            }
            return parcel?.status === 'dispatched'
              ? {
                  id: String(parcel.id),
                  awb: String(parcel.trackingNumber),
                  courier: String(parcel.courierName),
                }
              : undefined
          },
          30,
        )
      }

      /** The courier moves the parcel, and Shiprocket tells the webhook. */
      async function courierReports(awb: string, code: number, token?: string) {
        const delivery = courier.move(awb, code)
        return fetch(`${baseUrl}/api/webhooks/courier`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': token ?? delivery.token,
          },
          body: delivery.rawBody,
        })
      }

      // The first order: booked, labelled, tracked, and delivered.
      const since = Date.now() - 1000
      const first = await placeCashOrder()
      // The seller hears of the order at their business email.
      const newOrderEmail = await emailSentTo(
        `support-${tag}@example.test`,
        since,
        new RegExp(`${first.number} to dispatch`),
      )
      const parcel = await bookPickup(first.id)
      const booked = courier.orderOfAwb(parcel.awb)
      if (!booked) fail('Shiprocket has no order for the AWB')
      if (Math.round(booked.collectRupees * 100) !== first.totalPaise) {
        fail(
          `the courier would collect ₹${booked.collectRupees}, but the buyer owes ${formatRupees(first.totalPaise)}`,
        )
      }
      const label = await seller.call(
        'GET',
        `/api/shipments/${parcel.id}/label?as=seller`,
        undefined,
        { redirect: 'manual' },
      )
      if (label.status !== 302)
        fail(`the label link answered ${describe(label)}`)
      const pdf = Buffer.from(
        await (await fetch(label.headers.get('location')!)).arrayBuffer(),
      )
      if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-')
        fail('the label is not a PDF')
      const cancel = await buyer.post(
        `/api/account/orders/${first.id}/cancel`,
        {},
      )
      if (cancel.status !== 409)
        fail(`cancelling a dispatched order answered ${describe(cancel)}`)
      const forged = await courierReports(parcel.awb, 42, 'not-the-token')
      if (forged.status !== 401)
        fail(`a webhook with a wrong token answered ${forged.status}`)
      // Ready to ship until the courier collects it; then the buyer hears.
      const ready = expectStatus(
        await buyer.get(`/api/account/orders/${first.id}`),
        200,
        'The buyer’s order before pickup',
      )
      if (pick(ready, 'order.parcels.0.pickedUpAt') !== null) {
        fail('the parcel shows as picked up before the courier collected it')
      }
      for (const code of [42, 18, 17, 7]) {
        const answer = await courierReports(parcel.awb, code)
        if (answer.status !== 200)
          fail(`the courier's report ${code} answered ${answer.status}`)
      }
      const shippedEmail = await emailSentTo(emails.buyer, since, /on its way/i)
      const outEmail = await emailSentTo(
        emails.buyer,
        since,
        /out for delivery/i,
      )
      const deliveredEmail = await emailSentTo(
        emails.buyer,
        since,
        /is delivered/i,
      )
      const delivered = expectStatus(
        await buyer.get(`/api/account/orders/${first.id}`),
        200,
        'The buyer’s order',
      )
      if (
        text(delivered, 'order.status') !== 'completed' ||
        text(delivered, 'order.paymentState') !== 'paid'
      ) {
        fail(
          `the delivered order is ${text(delivered, 'order.status')} and ${text(delivered, 'order.paymentState')}`,
        )
      }
      const reports = list(delivered, 'order.parcels.0.tracking').length

      // The second order: the buyer refuses it and it comes back.
      const second = await placeCashOrder()
      const returning = await bookPickup(second.id)
      for (const code of [42, 21, 9, 46, 10]) {
        const answer = await courierReports(returning.awb, code)
        if (answer.status !== 200)
          fail(`the courier's report ${code} answered ${answer.status}`)
      }
      const returned = expectStatus(
        await buyer.get(`/api/account/orders/${second.id}`),
        200,
        'The buyer’s returned order',
      )
      if (text(returned, 'order.status') !== 'cancelled') {
        fail(`the returned order is ${text(returned, 'order.status')}`)
      }
      const stockAfter = await stockNow()
      if (stockAfter !== stockBefore - 2) {
        fail(
          `stock went ${stockBefore} -> ${stockAfter}, expected only the delivered 2 sold`,
        )
      }
      return `the seller got "${newOrderEmail}"; ${first.number} ready to ship with ${parcel.courier} (AWB ${parcel.awb}), the courier collects ${formatRupees(first.totalPaise)}, label downloaded; after pickup the buyer got "${shippedEmail}", "${outEmail}", and "${deliveredEmail}"; delivered and paid after ${reports} courier reports; ${second.number} came back and was cancelled; stock ${stockBefore} -> ${stockAfter}; a forged webhook got ${forged.status}`
    },
  },
  {
    name: 'The buyer asks to return one box, and the seller sees the request',
    async run() {
      const asked = expectStatus(
        await buyer.post('/api/account/returns', {
          orderItemId: story.lineId,
          quantity: 1,
          reasonCode: 'no_longer_needed',
          reasonText: 'Ordered one more than we need',
        }),
        201,
        'Asking for the return',
      )
      story.returnId = text(asked, 'return.id')
      const sellerView = expectStatus(
        await seller.get('/api/seller/returns?status=requested&limit=100'),
        200,
        'The seller’s returns',
      )
      if (
        !list(sellerView, 'items').some((item) => item.id === story.returnId)
      ) {
        fail('the return is not in the seller’s list')
      }
      return `return of 1 box is ${text(asked, 'return.status')}, and the seller sees it`
    },
  },
  {
    name: 'The administrator approves the return and records the refund',
    async run() {
      expectStatus(
        await admin.post(`/api/admin/returns/${story.returnId}/approve`, {
          note: 'Approved; the courier collects it this week',
        }),
        200,
        'Approving the return',
      )
      const approved = expectStatus(
        await admin.get(`/api/admin/returns/${story.returnId}`),
        200,
        'The approved return',
      )
      const amountPaise = Number(text(approved, 'return.maxRefundPaise'))
      // Cash on delivery is refunded by bank transfer, with its reference.
      expectStatus(
        await admin.post(`/api/admin/returns/${story.returnId}/refund`, {
          method: 'bank_transfer',
          amountPaise,
          note: `NEFT UTR ${randomInt(10 ** 9, 10 ** 10)}`,
        }),
        200,
        'Recording the refund',
      )
      const mine = expectStatus(
        await buyer.get(`/api/account/returns/${story.returnId}`),
        200,
        'The buyer’s return',
      )
      return `the buyer sees the return ${text(mine, 'return.status')} with ${formatRupees(amountPaise)} back`
    },
  },
  {
    name: 'The seller’s ledger shows the sale, the commission, and the return',
    async run() {
      const ledger = expectStatus(
        await seller.get('/api/seller/ledger?limit=100'),
        200,
        'The seller’s ledger',
      )
      const ofOrder = list(ledger, 'items').filter(
        (entry) => entry.orderId === story.orderId,
      )
      const amount = (type: string) =>
        ofOrder
          .filter((entry) => entry.entryType === type)
          .reduce((sum, entry) => sum + Number(entry.amountPaise), 0)
      const types = [
        'sale',
        'commission',
        'refund_reversal',
        'commission_reversal',
      ]
      const missing = types.filter(
        (type) => !ofOrder.some((entry) => entry.entryType === type),
      )
      if (missing.length > 0)
        fail(`the ledger has no ${missing.join(', ')} entry`)
      story.balancePaise = text(ledger, 'balancePaise')
      return `sale ${formatRupees(amount('sale'))}, commission ${formatRupees(amount('commission'))}, return ${formatRupees(amount('refund_reversal'))} with ${formatRupees(amount('commission_reversal'))} commission given back; balance ${formatRupees(Number(story.balancePaise))}`
    },
  },
  {
    name: 'The administrator pays the seller, and the seller’s statement shows it',
    async run() {
      expectStatus(
        await admin.call(
          'PUT',
          `/api/admin/sellers/${story.sellerId}/bank-account`,
          {
            accountHolder: `Demo Steelworks ${tag} Private Limited`,
            accountNumber: `50100${randomInt(10 ** 8, 10 ** 9)}`,
            ifsc: 'HDFC0001234',
          },
        ),
        200,
        'Saving the seller’s bank account',
      )
      const balances = expectStatus(
        await admin.get('/api/admin/seller-balances?limit=100'),
        200,
        'The sellers to pay',
      )
      const owed = list(balances, 'items').find(
        (item) => item.sellerId === story.sellerId,
      )
      if (!owed) fail('the seller is not in the list of sellers to pay')
      const amountPaise = Number(owed.balancePaise)
      const reference = `UTR${randomInt(10 ** 9, 10 ** 10)}`
      const paid = expectStatus(
        await admin.post(`/api/admin/sellers/${story.sellerId}/payouts`, {
          amountPaise,
          reference,
        }),
        201,
        'Recording the payout',
      )
      const after = Number(text(paid, 'balancePaise'))
      if (after !== 0)
        fail(`the balance after paying it all is ${formatRupees(after)}`)

      // The seller asks for today's statement, in India dates.
      const today = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
      }).format(new Date())
      const asked = expectStatus(
        await seller.post('/api/seller/settlement-statements', {
          from: today,
          to: today,
        }),
        202,
        'Asking for a statement',
      )
      const statementId = text(asked, 'statement.id')
      await waitFor('the worker to make the statement', async () => {
        const answer = await seller.get(
          `/api/settlement-statements/${statementId}?as=seller`,
        )
        const status = pick(answer, 'statement.status')
        if (status === 'failed') fail('the statement could not be made')
        return status === 'ready' ? true : undefined
      })
      const link = await seller.call(
        'GET',
        `/api/settlement-statements/${statementId}/file?as=seller`,
        undefined,
        { redirect: 'manual' },
      )
      if (link.status !== 302)
        fail(`the statement link answered ${describe(link)}`)
      const csv = await (await fetch(link.headers.get('location') ?? '')).text()
      if (!csv.includes(reference))
        fail('the statement does not show the payout')
      return `paid ${formatRupees(amountPaise)} with reference ${reference}, balance now ₹0; the seller’s statement for ${today} lists it (${csv.trim().split('\n').length} lines)`
    },
  },
]

if (process.env.ECOKART_E2E === '1') {
  steps.push({
    name: 'A shared checkout reaches the seller grid and one eligible payout',
    run: verifySellerOperations,
  })
}

async function verifySellerOperations(): Promise<string> {
  const runId = requireEnv('E2E_RUN_ID')
  const databaseUrl = new URL(requireEnv('E2E_OPERATIONS_DATABASE_URL'))
  if (
    !/^[a-f0-9]{12}$/.test(runId) ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(databaseUrl.hostname) ||
    !new RegExp(`^/ecokart_test_e2e_${runId}(?:_[a-z0-9_]+)?$`).test(
      databaseUrl.pathname,
    )
  )
    fail(
      'the payout clock can only be advanced in this run’s isolated database',
    )
  if (!razorpay)
    fail('the scheduled payout journey needs the Razorpay stand-in')

  const fixture = z.object({ email: z.email(), variantId: z.uuid() })
  const [first, second] = z
    .tuple([fixture, fixture])
    .parse(JSON.parse(requireEnv('E2E_OPERATIONS_FIXTURES')))
  const firstSeller = new Browser()
  const otherSeller = new Browser()
  await signIn(firstSeller, first.email)
  await signIn(otherSeller, second.email)
  const sellerId = text(
    expectStatus(
      await firstSeller.get('/api/seller/profile'),
      200,
      'First seller',
    ),
    'seller.id',
  )
  const otherId = text(
    expectStatus(
      await otherSeller.get('/api/seller/profile'),
      200,
      'Second seller',
    ),
    'seller.id',
  )
  const context = {
    role: 'admin',
    userId: text(await admin.get('/api/me'), 'id'),
  } as const
  const pool = createPool(databaseUrl.href, 'demo-payout-clock')
  const db = createDatabase(pool)
  const queue = await startJobQueue(databaseUrl.href, 'demo-payout-tick')
  try {
    const snapshot = async () => ({
      ledger: list(
        expectStatus(
          await seller.get('/api/seller/ledger?limit=100'),
          200,
          'Historical ledger',
        ),
        'items',
      ).filter((item) => item.orderId === story.orderId),
      invoices: list(
        expectStatus(
          await buyer.get(`/api/invoices?orderId=${story.orderId}`),
          200,
          'Historical invoices',
        ),
        'invoices',
      ),
    })
    const historical = await snapshot()
    if (historical.ledger.length === 0 || historical.invoices.length === 0)
      fail('the historical order has no ledger or invoice evidence')

    const since = Date.now() - 1000
    const change = expectStatus(
      await admin.post('/api/admin/settings/payment-change', {
        commissionBps: 1250,
        payoutIntervalDays: 1,
      }),
      202,
      'Requesting the payment settings code',
    )
    const changed = async () =>
      list(
        expectStatus(
          await admin.get('/api/admin/settings'),
          200,
          'Active settings',
        ),
        'settings',
      ).find((setting) => setting.key === 'commission_bps')?.value
    if ((await changed()) !== 1000)
      fail('the split changed before email confirmation')
    const code = await codeSentTo(
      emails.admin,
      since,
      'Your EcoKart payment settings code',
    )
    expectStatus(
      await admin.post('/api/admin/settings/payment-change/confirm', {
        id: text(change, 'id'),
        code,
      }),
      200,
      'Confirming payment settings',
    )
    const [schedule] = await db.select().from(schema.payoutSchedule)
    if (
      (await changed()) !== 1250 ||
      schedule?.intervalDays !== 1 ||
      !schedule.nextRunAt.toISOString().endsWith('T03:30:00.000Z')
    ) {
      fail(
        'verified settings did not put a one-day 09:00 IST schedule into effect',
      )
    }

    for (const variantId of [first.variantId, second.variantId]) {
      expectStatus(
        await buyer.post('/api/cart/items', { variantId, quantity: 1 }),
        200,
        'Adding both sellers to one cart',
      )
    }
    const placed = expectStatus(
      await buyer.post('/api/checkout', {
        addressId: story.addressId,
        paymentMethod: 'razorpay',
      }),
      201,
      'Checking out with two sellers',
    )
    const orderId = text(placed, 'order.id')
    const orderNumber = text(placed, 'order.orderNumber')
    const capture = razorpay.webhook(
      'payment.captured',
      razorpay.pay(text(placed, 'payment.razorpayOrderId')),
    )
    for (let i = 0; i < 2; i++) {
      const response = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
        method: 'POST',
        body: capture.rawBody,
        headers: {
          'content-type': 'application/json',
          'x-razorpay-signature': capture.signature,
          'x-razorpay-event-id': capture.eventId,
        },
      })
      if (response.status !== 200)
        fail(`the test payment webhook answered ${response.status}`)
    }
    const lines = await db
      .select()
      .from(schema.orderItems)
      .where(eq(schema.orderItems.orderId, orderId))
    if (
      lines.length !== 2 ||
      !lines.every((line) => line.commissionBps === 1250)
    )
      fail('the two new order lines did not use the verified split')
    if (JSON.stringify(await snapshot()) !== JSON.stringify(historical))
      fail('the split changed the historical ledger or invoice')
    const firstLine = lines.find((line) => line.sellerId === sellerId)
    const otherLine = lines.find((line) => line.sellerId === otherId)
    if (!firstLine || !otherLine) fail('the order did not contain both sellers')

    const ackPath = `/api/seller/orders/${orderId}/acknowledgement`
    expectStatus(
      await buyer.post(ackPath),
      403,
      'Buyer attempting seller acknowledgement',
    )
    const firstAck = expectStatus(
      await firstSeller.post(ackPath),
      200,
      'First seller acknowledges',
    )
    const repeat = expectStatus(
      await firstSeller.post(ackPath),
      200,
      'First seller repeats acknowledgement',
    )
    if (text(firstAck, 'acknowledgedAt') !== text(repeat, 'acknowledgedAt'))
      fail('a repeat changed the first acknowledgement')
    const parcel = async (actor: Browser, lineId: string, suffix: string) => {
      const visible = expectStatus(
        await actor.get(`/api/seller/orders/${orderId}`),
        200,
        'Seller’s share of the order',
      )
      if (
        list(visible, 'order.lines')
          .map((line) => line.id)
          .join() !== lineId
      )
        fail('the seller did not see only their own line')
      const dispatched = expectStatus(
        await actor.post(`/api/seller/orders/${orderId}/shipments`, {
          lineIds: [lineId],
          courierName: 'Local test courier',
          trackingNumber: `DEMO-${tag}-${suffix}`,
        }),
        201,
        'Dispatching one seller’s line',
      )
      return text(dispatched, 'order.lines.0.shipment.id')
    }
    const firstParcel = await parcel(firstSeller, firstLine.id, 'A')
    const gridPath = `/api/admin/orders?orderNumber=${encodeURIComponent(orderNumber)}`
    const rows = async (suffix = '') =>
      list(
        expectStatus(
          await admin.get(`${gridPath}${suffix}`),
          200,
          'Shared operations grid',
        ),
        'items.0.sellers',
      )
    const grid = await rows()
    const a = grid.find((row) => row.id === sellerId)
    const b = grid.find((row) => row.id === otherId)
    if (
      grid.length !== 2 ||
      !a?.name ||
      a.progress !== 'dispatched' ||
      !a.acknowledgedAt ||
      !b?.name ||
      b.progress !== 'confirmed' ||
      b.acknowledgedAt !== null
    ) {
      fail(
        'the grid did not distinguish the two sellers’ fulfilment and acknowledgement',
      )
    }
    const awaiting = await rows(`&sellerId=${otherId}&acknowledgement=awaiting`)
    if (awaiting.length !== 1 || awaiting[0]?.id !== otherId)
      fail('the seller and acknowledgement filters did not agree')
    expectStatus(
      await otherSeller.post(ackPath),
      200,
      'Second seller acknowledges independently',
    )
    const otherParcel = await parcel(otherSeller, otherLine.id, 'B')
    for (const [actor, shipmentId] of [
      [firstSeller, firstParcel],
      [otherSeller, otherParcel],
    ] as const) {
      expectStatus(
        await actor.post(`/api/seller/shipments/${shipmentId}/delivered`),
        200,
        'Delivering the seller’s parcel',
      )
    }
    expectStatus(
      await buyer.post('/api/account/returns', {
        orderItemId: otherLine.id,
        quantity: 1,
        reasonCode: 'no_longer_needed',
        reasonText: 'Payout hold test',
      }),
      201,
      'Opening a return on the second seller’s line',
    )

    for (const id of [sellerId, otherId]) {
      expectStatus(
        await admin.call('PUT', `/api/admin/sellers/${id}/bank-account`, {
          accountHolder: 'Demo payout seller',
          accountNumber: '50100123456789',
          ifsc: 'HDFC0001234',
        }),
        200,
        'Saving the seller’s bank details',
      )
    }

    // Advance only the test parcels beyond the return window. The worker
    // still applies the real cutoff, holds, and ledger rules on its own.
    const cutoff = new Date()
    const aged = new Date(cutoff.getTime() - 8 * 86_400_000)
    await db.transaction(async (tx) => {
      for (const id of [firstParcel, otherParcel]) {
        await tx
          .update(schema.shipments)
          .set({ deliveredAt: aged })
          .where(eq(schema.shipments.id, id))
      }
      await tx
        .update(schema.payoutSchedule)
        .set({ nextRunAt: cutoff })
        .where(eq(schema.payoutSchedule.id, 1))
      for (let i = 0; i < 2; i++)
        await queue.send(tx, PREPARE_PAYOUTS_QUEUE, { verification: tag })
    })
    await waitFor('both worker payout ticks', async () => {
      const jobs = await db.transaction((tx) =>
        queue.findJobsWithData(tx, PREPARE_PAYOUTS_QUEUE, {
          verification: tag,
        }),
      )
      if (jobs.some((job) => job.state === 'failed'))
        fail('the scheduled payout worker tick failed')
      return jobs.length === 2 && jobs.every((job) => job.state === 'completed')
        ? true
        : undefined
    })
    const [batch] = await db
      .select()
      .from(schema.payoutRuns)
      .where(eq(schema.payoutRuns.cutoffAt, cutoff))
    if (batch?.status !== 'prepared' || batch.attempts !== 1)
      fail('the repeated worker tick did not yield one prepared batch')
    const detail = await db.transaction((tx) =>
      getPayoutBatch(tx, context, batch.id),
    )
    const reservation = detail.items.find((item) => item.sellerId === sellerId)
    const amountPaise =
      firstLine.lineTotalPaise -
      firstLine.discountSharePaise -
      firstLine.commissionPaise
    if (
      !reservation?.bankVersion ||
      reservation.availablePaise !== amountPaise ||
      detail.items.some((item) => item.sellerId === otherId)
    ) {
      fail(
        'the batch did not reserve exactly the eligible seller share and hold the other seller',
      )
    }
    const endpoint = `/api/admin/payouts/runs/${batch.id}/items/${reservation.id}`
    const reference = `PAYOUT-DEMO-${tag.toUpperCase()}`
    const transfer = {
      action: 'record',
      confirmed: true,
      amountPaise,
      reference,
      bankVersion: reservation.bankVersion,
    }
    expectStatus(
      await otherSeller.post(endpoint, transfer),
      403,
      'Seller attempting to record a payout',
    )
    const receipts = await Promise.all([
      admin.post(endpoint, transfer),
      admin.post(endpoint, transfer),
    ])
    const entries = receipts.map((answer) =>
      text(
        expectStatus(answer, 200, 'Recording the stand-in bank transfer'),
        'entry.id',
      ),
    )
    const ledger = list(
      expectStatus(
        await firstSeller.get('/api/seller/ledger?limit=100'),
        200,
        'Reconciled seller ledger',
      ),
      'items',
    )
    if (
      entries[0] !== entries[1] ||
      ledger.filter(
        (item) =>
          item.reference === reference && item.amountPaise === -amountPaise,
      ).length !== 1
    ) {
      fail('repeated transfer recording did not return one ledger receipt')
    }
    return `order ${orderNumber}: two seller rows, 12.5% split with historical amounts unchanged, one worker batch held the open return and recorded ${formatRupees(amountPaise)} once`
  } finally {
    await Promise.all([pool.end(), queue.stop()])
  }
}

console.info(`EcoKart demo flow against ${baseUrl} (run ${tag})\n`)
let stopped = false
for (const step of steps) {
  if (step.skip) {
    report('skip', step.name, step.skip)
    continue
  }
  if (stopped) {
    report('skip', step.name, 'not run: an earlier step failed')
    continue
  }
  try {
    report('pass', step.name, await step.run!())
  } catch (error) {
    if (error instanceof StepSkipped) {
      report('skip', step.name, error.message)
      continue
    }
    stopped = true
    report(
      'fail',
      step.name,
      error instanceof StepFailed
        ? error.message
        : `unexpected error: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}
await razorpay?.close()
await shiprocket?.close()
console.info(
  `\n${counts.pass} passed, ${counts.fail} failed, ${counts.skip} skipped`,
)
process.exitCode = counts.fail > 0 ? 1 : 0
