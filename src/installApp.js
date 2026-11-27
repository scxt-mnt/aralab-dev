// v86: "Install AraLab" logic. Chrome / Edge / Samsung Internet (Android + desktop) fire `beforeinstallprompt`; we keep it
// and show our own button. iPhone / iPad Safari has no such event, so there we explain Share > Add to Home Screen.
let deferred = null
const subs = new Set()
const emit = () => subs.forEach(f => f())
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; emit() })
  window.addEventListener('appinstalled', () => { deferred = null; emit() })
}
export const subscribeInstall = f => { subs.add(f); return () => subs.delete(f) }
export const isStandalone = () => typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true)
export const isIos = (ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '', touch = typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0) => /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1)
export const canPrompt = () => !!deferred
// 'installed' | 'prompt' (one tap install) | 'ios' (manual steps) | 'manual' (other browser: menu) 
export const installState = () => (isStandalone() ? 'installed' : deferred ? 'prompt' : isIos() ? 'ios' : 'manual')
export async function promptInstall() {
  if (!deferred) return 'none'
  const d = deferred; deferred = null; emit()
  try { await d.prompt(); const r = await d.userChoice; return r?.outcome || 'dismissed' } catch { return 'dismissed' }
}
