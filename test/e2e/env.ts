/** Where the end-to-end tests run their own dev server. */
export const E2E_PORT = 5190
export const E2E_URL = `http://localhost:${E2E_PORT}`
/** `E2E_QUICK=1` runs a smaller matrix: two formats instead of every one. */
export const QUICK = process.env.E2E_QUICK === '1'
