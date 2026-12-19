import {
  createShiprocket,
  loadShiprocketConfig,
  type Shiprocket,
} from '@ecokart/core'

const globalForShiprocket = globalThis as typeof globalThis & {
  ecokartShiprocket?: Shiprocket | null
}

/**
 * The Shiprocket client, or null while its settings are blank, which leaves
 * sellers recording parcels sent with their own courier (backend spec
 * step 21). The web app only checks webhook tokens and cancels bookings;
 * the worker books parcels.
 */
export function getShiprocket(): Shiprocket | null {
  if (globalForShiprocket.ecokartShiprocket === undefined) {
    const config = loadShiprocketConfig()
    globalForShiprocket.ecokartShiprocket = config
      ? createShiprocket(config)
      : null
  }
  return globalForShiprocket.ecokartShiprocket
}
