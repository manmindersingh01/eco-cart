import {
  loadAiConfig,
  loadAuthConfig,
  loadLedgerConfig,
  loadRazorpayConfig,
  loadShiprocketConfig,
  loadStorageConfig,
  requireEnv,
  trustedProxyCount,
} from '@ecokart/core'

/**
 * Reads every setting the web app needs and stops with one clear error if
 * any is missing or still an example value in production. Called once when
 * the server starts (src/instrumentation.ts), so a bad deploy never takes
 * traffic, rather than failing on the first request that needs the setting.
 */
export function checkWebSettings(env: NodeJS.ProcessEnv = process.env): void {
  requireEnv('DATABASE_URL', env)
  loadAuthConfig(env)
  loadStorageConfig(env)
  trustedProxyCount(env)
  // AI (backend spec step 17).
  loadAiConfig(env)
  // Razorpay (backend spec step 12): all three keys, or none for cash on
  // delivery only.
  loadRazorpayConfig(env)
  // Shiprocket (backend spec step 21): all three settings, or none for
  // parcels sent with the sellers' own couriers.
  loadShiprocketConfig(env)
  // Sealing sellers' bank account numbers (step 15).
  loadLedgerConfig(env)
}
