// The store apps (Capacitor, branch `store`): the same hymnal in a webview,
// bundled whole so it works with no signal. Everything here is inert on the
// web: Capacitor only exists inside the apps, and its plugins load lazily,
// only there.
const cap = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string } })
  .Capacitor

/* A build-time constant in store builds, so the bundler deletes the Paystack tip
   jar, install banners and analytics instead of shipping them hidden (App Review 5.6). */
declare const __STORE__: boolean
const STORE_BUILD = typeof __STORE__ === 'boolean' && __STORE__
export const storeApp = STORE_BUILD || Boolean(cap?.isNativePlatform?.())
export const androidApp = storeApp && cap?.getPlatform?.() === 'android'
export const iosApp = storeApp && !androidApp
export const STORE = androidApp ? 'Google Play' : 'the App Store'

/** The public site, for links that must open outside the app (a TV, a share). */
export const SITE = 'https://sdahymnal.vercel.app/'

/** Status bar icons follow the app's own theme, not the phone's. */
export async function setBarsDark(dark: boolean) {
  if (!storeApp) return
  const { SystemBars, SystemBarsStyle } = await import('@capacitor/core')
  await SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {})
}

// Tips: consumables that unlock nothing. There is no server, so nothing to
// verify a receipt against: the store charges, the app says thank you, and the
// purchase is finished on the spot (consumed on Android) so it can be given again.
export const TIPS = ['tip1', 'tip2', 'tip3'] as const
export type Tip = (typeof TIPS)[number]
const product = (t: Tip) => `com.feyidesigns.sdahymnal.${t}`

/** Store prices as the reader's storefront shows them. Empty if the store can't answer. */
export async function tipPrices(): Promise<Partial<Record<Tip, string>>> {
  const { NativePurchases } = await import('@capgo/native-purchases')
  const { products } = await NativePurchases.getProducts({ productIdentifiers: TIPS.map(product) })
  const out: Partial<Record<Tip, string>> = {}
  for (const p of products) {
    const t = TIPS.find((t) => product(t) === p.identifier)
    if (t) out[t] = p.priceString
  }
  return out
}

/** Resolves true once paid, false if the reader backed out. */
export async function giveTip(t: Tip): Promise<boolean> {
  const { NativePurchases } = await import('@capgo/native-purchases')
  try {
    await NativePurchases.purchaseProduct({ productIdentifier: product(t), quantity: 1, isConsumable: true })
    return true
  } catch (e) {
    const { code, message } = e as { code?: string; message?: string }
    // iOS says "User cancelled", Play says USER_CANCELED
    if (/cancel/i.test(`${code} ${message}`)) return false
    throw e
  }
}

// Asking for a rating. Ratings are what lift a new app in the stores, and the
// stores' own sheet (Google's in-app review, Apple's SKStoreReviewController)
// is the only kind they allow. Asked once, only after the reader has come back
// on three different days, two weeks or more after the first, with ten hymns opened: by then the app has earned
// it. The store decides whether the sheet actually shows.
const REVIEW_KEY = 'sdah.review'
type ReviewState = { opens: number; days: string[]; first?: string; asked?: boolean }

export function noteHymnOpened() {
  if (!storeApp) return
  let s: ReviewState = { opens: 0, days: [] }
  try {
    s = { ...s, ...JSON.parse(localStorage.getItem(REVIEW_KEY) || '{}') }
  } catch {
    /* fresh state */
  }
  if (s.asked) return
  const today = new Date().toISOString().slice(0, 10)
  s.first ??= today
  s.opens += 1
  if (!s.days.includes(today)) s.days = [...s.days, today].slice(-3)
  // Church use is weekly: wait for three different days at least two weeks
  // after the first hymn (say, three Sabbaths), not a busy first week.
  const weeks = (Date.parse(today) - Date.parse(s.first)) / 86_400_000 >= 14
  const ready = s.opens >= 10 && s.days.length >= 3 && weeks
  if (ready) s.asked = true
  try {
    localStorage.setItem(REVIEW_KEY, JSON.stringify(s))
  } catch {
    /* storage off: never ask rather than ask every time */
    return
  }
  if (ready) {
    // After the hymn has settled on screen, never over the page turn.
    setTimeout(() => {
      void import('@capacitor-community/in-app-review')
        .then(({ InAppReview }) => InAppReview.requestReview())
        .catch(() => {})
    }, 2500)
  }
}
