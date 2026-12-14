// Playwright wraps Date but IndexedDB returns native Dates. Dexie's live
// query cache uses the constructor to distinguish Dates from plain objects.
// Keep that check valid in this browser fixture when advancing calendar days.
export async function installReviewClock(page, time) {
  await page.clock.install({ time })
  await page.addInitScript(() => {
    Object.getPrototypeOf(structuredClone(new Date())).constructor = Date
  })
}
