// Blind chat (v97), pure helpers: easy to test, no React, no Supabase.
// v98: the male/female filter is gone. Blind chat is open to every student: anyone can be matched with anyone.
// There is no identifier to pick and nothing about the other student is shown before both choose to reveal.
export const POLL_MS = 3000           // how often the app asks "did anyone join?" and "any new message?"
export const FIND_TIMEOUT_MS = 60000  // stop looking after a minute
export const MAX_BLIND_LEN = 1000

// nicknames: the same word lists as blind_alias() in supabase-chat.sql (the database makes the real ones; the test mode uses this)
export const ADJECTIVES = ['Blue', 'Red', 'Green', 'Golden', 'Silver', 'Quiet', 'Brave', 'Sunny', 'Misty', 'Lucky', 'Gentle', 'Swift', 'Cosmic', 'Cozy', 'Witty', 'Calm']
export const ANIMALS = ['Fox', 'Owl', 'Panda', 'Otter', 'Tiger', 'Koala', 'Falcon', 'Turtle', 'Dolphin', 'Rabbit', 'Lynx', 'Heron', 'Tamaraw', 'Maya', 'Eagle', 'Gecko']
export const makeAlias = (rand = Math.random) => `${ADJECTIVES[Math.floor(rand() * ADJECTIVES.length)]} ${ANIMALS[Math.floor(rand() * ANIMALS.length)]}`
export const aliasInitial = a => String(a || '?').trim().charAt(0).toUpperCase() || '?'
// a steady colour per nickname, so the same stranger always looks the same
export function aliasHue(a) { let h = 0; for (const ch of String(a || '')) h = (h * 31 + ch.charCodeAt(0)) % 360; return h }

// add or replace a message by id, oldest first (the send result and the next poll can both return the same row)
export function mergeBlind(list, rows) {
  const by = new Map((list || []).map(m => [m.id, m]))
  for (const m of [].concat(rows || [])) if (m && m.id) by.set(m.id, { ...by.get(m.id), ...m })
  return [...by.values()].sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0))
}
export const lastStamp = list => (list && list.length ? list[list.length - 1].created_at : null)

// v98: reactions in the anonymous chat: [{ emoji, count, mine }] (there are no user ids on this side of the wall)
export function blindChips(list, messageId) {
  const out = []
  for (const r of list || []) {
    if (r.message_id !== messageId || !r.emoji) continue
    let hit = out.find(x => x.emoji === r.emoji)
    if (!hit) { hit = { emoji: r.emoji, count: 0, mine: false }; out.push(hit) }
    hit.count++
    if (r.mine) hit.mine = true
  }
  return out
}

// what the reveal bar shows: 'none' | 'asked' (I pressed it, waiting) | 'wants' (they pressed it) | 'done'
export function revealState(s) {
  if (!s) return 'none'
  if (s.revealed) return 'done'
  if (s.i_revealed) return 'asked'
  return s.peer_revealed ? 'wants' : 'none'
}
