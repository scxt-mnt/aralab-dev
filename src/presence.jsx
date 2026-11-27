// "Active now" + "Active 5 minutes ago": everyone who has AraLab open and visible right now, and the last moment we saw the rest.
// Uses Supabase Realtime presence, so it needs no database change. A person drops off a few seconds after closing the tab or hiding it.
// v98: while somebody is online we refresh their timestamp (once a minute and on every presence event), so when they leave the app can say
// "Active 5 min ago" instead of jumping straight to nothing. The timestamps are remembered on this device (localStorage) so the label still
// makes sense after a refresh. Nobody can see a timestamp for a student they have never been online with.
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react'
import { sb } from './supabase'
import { lastSeenText, pruneSeen } from './lastSeen'

export const PresenceCtx = createContext(new Set())

const HIDE_KEY = 'rl-hide-active'
export const activeHidden = () => { try { return localStorage.getItem(HIDE_KEY) === '1' } catch { return false } }
export const setActiveHidden = v => { try { localStorage.setItem(HIDE_KEY, v ? '1' : '0') } catch { /* private mode */ } window.dispatchEvent(new Event('rl-active-pref')) }

// ---- last-seen store (module level, shared by every label) ----
const SEEN_KEY = 'rl-last-seen-v1'
const readSeen = () => { try { return pruneSeen(JSON.parse(localStorage.getItem(SEEN_KEY) || '{}')) } catch { return {} } }
let seen = readSeen()
const seenSubs = new Set()
let saveTimer = null
const notifySeen = () => seenSubs.forEach(fn => { try { fn() } catch { /* a broken label must not stop the others */ } })
const saveSeen = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { localStorage.setItem(SEEN_KEY, JSON.stringify(pruneSeen(seen))) } catch { /* private mode */ } }, 400) }
// remember a timestamp; never move backwards
const remember = (id, at) => {
  if (!id || !(at > 0) || seen[id] >= at) return false
  seen[id] = at
  return true
}
export const lastSeenOf = id => seen[id] || 0
const subscribeSeen = cb => { seenSubs.add(cb); return () => seenSubs.delete(cb) }
export function useLastSeen(id) { return useSyncExternalStore(subscribeSeen, () => seen[id] || 0, () => 0) }

// re-render a label every so often so "3 mins ago" becomes "4 mins ago"
function useNow(step = 30000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), step); return () => clearInterval(t) }, [step])
  return now
}

export function usePresence(me) {
  const [online, setOnline] = useState(() => new Set())
  useEffect(() => {
    if (!me) { setOnline(new Set()); return }
    const ch = sb.channel('aralab-online', { config: { presence: { key: me } } })
    let on = false
    // many people joining at once would redraw the whole app for every single join: batch them (at most one redraw per 2 s)
    let timer = null
    const touch = () => {
      const ids = Object.keys(ch.presenceState())
      const now = Date.now()
      let changed = false
      for (const id of ids) if (remember(id, now)) changed = true
      if (changed) { saveSeen(); notifySeen() }
    }
    const sync = () => {
      if (timer) return
      timer = setTimeout(() => { timer = null; setOnline(new Set(Object.keys(ch.presenceState()))); touch() }, 2000)
    }
    const show = async () => { if (on || document.hidden || activeHidden()) return; on = true; try { await ch.track({ at: Date.now() }); touch() } catch { on = false } }
    const hide = async () => { if (!on) return; on = false; try { await ch.untrack() } catch { /* channel already closed */ } }
    const vis = () => (document.hidden || activeHidden() ? hide() : show())
    ch.on('presence', { event: 'sync' }, sync).subscribe(status => { if (status === 'SUBSCRIBED') show() })
    document.addEventListener('visibilitychange', vis); window.addEventListener('rl-active-pref', vis)
    window.addEventListener('pagehide', hide)
    // a quiet heartbeat: keeps the timestamp fresh while somebody stays on the same screen for hours
    const beat = setInterval(() => { if (!on || document.hidden || activeHidden()) return; try { ch.track({ at: Date.now() }) } catch { /* next beat */ } touch() }, 60000)
    return () => {
      clearTimeout(timer); clearInterval(beat)
      document.removeEventListener('visibilitychange', vis); window.removeEventListener('rl-active-pref', vis); window.removeEventListener('pagehide', hide)
      sb.removeChannel(ch)
    }
  }, [me])
  return online
}

export const useIsOnline = id => useContext(PresenceCtx).has(id)

// The line under a name: "Active now", then "Active 5 mins ago", "Active yesterday", "Last seen 12 Nov". Nothing if never seen.
export function ActiveLabel({ id, className = '' }) {
  const on = useIsOnline(id)
  const at = useLastSeen(id)
  const now = useNow()
  const text = on ? 'Active now' : lastSeenText(at, now)
  if (!text) return null
  return <span className={`${on ? 'active-now' : 'active-ago'} ${className}`.trim()}><i className="online-dot inline" aria-hidden="true" /> {text}</span>
}

export function OnlineDot({ id, className = '', size }) {
  const on = useIsOnline(id)
  return on ? <i className={`online-dot ${className}`} style={size ? { width: size, height: size } : undefined} title="Active now" role="img" aria-label="Active now" /> : null
}
