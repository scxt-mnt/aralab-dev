// v98: "Active 5 minutes ago." Pure helpers for the presence layer (no React, no browser on import, so it can be tested).
// A student is "Active now" while their tab is open; after that we keep the last moment we saw them and say how long ago it was.
export const SEEN_TTL = 30 * 24 * 3600 * 1000   // forget anyone not seen for a month
export const SEEN_MAX = 300                     // keep the list small (localStorage)

// keep only real timestamps from the last month, newest first, at most SEEN_MAX
export function pruneSeen(map, now = Date.now()) {
  const out = {}
  const rows = Object.entries(map || {})
    .map(([id, ms]) => [String(id), Number(ms)])
    .filter(([id, ms]) => id && ms > 0 && now - ms < SEEN_TTL && ms <= now + 60000)
    .sort((a, b) => b[1] - a[1])
  for (const [id, ms] of rows.slice(0, SEEN_MAX)) out[id] = ms
  return out
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

// The label shown under a name. Empty when we have never seen the student.
export function lastSeenText(ms, now = Date.now()) {
  const at = Number(ms)
  if (!(at > 0) || at > now + 60000) return ''
  const s = Math.floor((now - at) / 1000)
  if (s < 60) return 'Active just now'
  const m = Math.floor(s / 60)
  if (m < 60) return `Active ${plural(m, 'min', 'mins')} ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `Active ${plural(h, 'hr', 'hrs')} ago`
  const d = Math.floor(h / 24)
  if (d === 1) return 'Active yesterday'
  if (d < 7) return `Active ${d} days ago`
  return `Last seen ${new Date(at).toLocaleDateString([], { day: 'numeric', month: 'short' })}`
}
