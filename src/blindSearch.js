// v98: the "Find a buddy" search lives outside the chat screen.
// It used to sit inside BlindChat.jsx, so leaving the Chat page (or switching app tabs) stopped it. Now it is a module-level
// singleton: start it, switch pages, and a toast tells you when a buddy is found. BlindChat reads the same state when you return.
import { findPeer, cancelFind } from './blindApi'

export const POLL_MS = 3000
export const FIND_TIMEOUT_MS = 60000

// idle | searching | matched | timeout | error
let state = { status: 'idle', session: null, error: '', startedAt: 0 }
let timer = null
const subs = new Set()

const emit = () => { const s = getBlindSearch(); subs.forEach(fn => { try { fn(s) } catch { /* one broken listener must not stop the others */ } }) }
const setState = patch => { state = { ...state, ...patch }; emit() }
const stopTimer = () => { if (timer) { clearTimeout(timer); timer = null } }

export const getBlindSearch = () => ({ ...state })
export const subscribeBlind = fn => { subs.add(fn); return () => subs.delete(fn) }

async function tick() {
  if (state.status !== 'searching') return
  try {
    const s = await findPeer()
    if (state.status !== 'searching') return          // cancelled while the server was answering
    if (s) { stopTimer(); setState({ status: 'matched', session: s, error: '' }); return }
    if (Date.now() - state.startedAt > FIND_TIMEOUT_MS) {
      stopTimer(); setState({ status: 'timeout', session: null }); cancelFind().catch(() => {})
      return
    }
  } catch (e) {
    if (state.status !== 'searching') return
    stopTimer(); cancelFind().catch(() => {})
    setState({ status: 'error', session: null, error: e.message || 'Could not search right now.' })
    return
  }
  timer = setTimeout(tick, POLL_MS)
}

export function startBlindSearch() {
  if (state.status === 'searching') return
  stopTimer()
  state = { status: 'searching', session: null, error: '', startedAt: Date.now() }
  emit()
  tick()
}

// leaving the queue (the Cancel button, or closing the app screen)
export function cancelBlindSearch() {
  stopTimer()
  const was = state.status
  state = { status: 'idle', session: null, error: '', startedAt: 0 }
  emit()
  if (was === 'searching') cancelFind().catch(() => {})
}

// hide the toast without touching the server (the matched chat is still picked up by BlindChat/blind_mine)
export function clearBlindSearch() {
  stopTimer()
  if (state.status === 'idle') return
  state = { status: 'idle', session: null, error: '', startedAt: 0 }
  emit()
}
