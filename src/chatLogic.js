// Chat (v93), pure helpers: easy to test, no React, no Supabase.
export const MAX_LEN = 2000

export const otherId = (c, me) => (c.user_a === me ? c.user_b : c.user_a)

// trim, drop trailing spaces on each line and collapse 3+ blank lines into one blank line
export const clean = s => String(s ?? '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_LEN)

export const canSend = (body, reviewerId) => !!(clean(body) || reviewerId)

// inbox preview line: "You: ..." for my messages
export function previewText(c, me) {
  if (c.blocked) return 'Blocked'
  const t = c.last_text || ''
  if (!t) return 'Say hi 👋'
  const line = c.last_sender === me ? `You: ${t}` : t
  return isOutgoingRequest(c, me) ? `Request sent · ${line}` : line
}

// v97 message requests. status: 'accepted' (a normal chat; also every chat from before v97), 'request' (waiting), 'declined' (the sender is never told).
// Students who follow each other chat straight away; anyone else starts a request that the other student accepts or declines.
export const isRequest = c => !!c && (c.status === 'request' || c.status === 'declined')
export const isIncomingRequest = (c, me) => !!c && c.status === 'request' && !!c.requester && c.requester !== me
export const isOutgoingRequest = (c, me) => isRequest(c) && c.requester === me
// the main list gets normal chats and requests I sent; "Requests" gets the ones waiting for me; a request I declined disappears
export function splitConversations(list, me) {
  const main = [], requests = []
  for (const c of list || []) {
    if (isIncomingRequest(c, me)) requests.push(c)
    else if (c.status === 'declined' && c.requester !== me) continue
    else main.push(c)
  }
  return { main, requests }
}
// the sender of a request gets ONE message until it is accepted
export const waitingForAccept = (c, me, msgs) => isOutgoingRequest(c, me) && (c.status === 'declined' || (msgs || []).some(m => m.sender_id === me))

const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
const dayDiff = (iso, now) => Math.round((startOfDay(now) - startOfDay(new Date(iso))) / 864e5)

// inbox time: "9:38 AM" today, "Yesterday", then "26 May"
export function timeLabel(iso, now = new Date()) {
  if (!iso) return ''
  const d = new Date(iso), n = dayDiff(iso, now)
  if (n <= 0) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (n === 1) return 'Yesterday'
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(n > 300 ? { year: 'numeric' } : {}) })
}

// separator inside a conversation: "Today", "Yesterday", "26 May"
export function dayLabel(iso, now = new Date()) {
  const n = dayDiff(iso, now)
  if (n <= 0) return 'Today'
  if (n === 1) return 'Yesterday'
  return new Date(iso).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', ...(n > 300 ? { year: 'numeric' } : {}) })
}

export function groupByDay(msgs, now = new Date()) {
  const out = []
  for (const m of msgs) {
    const label = dayLabel(m.created_at, now), last = out[out.length - 1]
    if (last && last.label === label) last.items.push(m); else out.push({ label, items: [m] })
  }
  return out
}

// add or replace a message (realtime and the send result can both deliver the same row), oldest first
export function mergeMessage(list, m) {
  if (!m || !m.id) return list
  const i = list.findIndex(x => x.id === m.id)
  const next = i >= 0 ? list.map((x, k) => (k === i ? { ...x, ...m } : x)) : [...list, m]
  return next.sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0))
}

export function mergeMany(list, rows) { return rows.reduce(mergeMessage, list) }

export function unreadByConv(rows) {
  const out = {}
  for (const r of rows) out[r.conversation_id] = (out[r.conversation_id] || 0) + 1
  return out
}

// "Seen" goes under my newest message, and only if the other person has read it
export function seenId(msgs, me) {
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i]
    if (m.sender_id === me && !m.deleted_at) return m.read_at ? m.id : null
  }
  return null
}

// v98: "Delivered" goes under my newest message when the other app has it but the chat was not opened yet
export function deliveredId(msgs, me) {
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i]
    if (m.sender_id === me && !m.deleted_at) return (m.delivered_at && !m.read_at) ? m.id : null
  }
  return null
}

export const badgeText = n => (n > 99 ? '99+' : String(n))

// ---- v98: replies + reactions (hold a message, like Messenger) ----
// The quick reaction row. One reaction per student per message: tapping the same one again removes it.
export const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '😡']
export const isReaction = e => REACTIONS.includes(e)

// the quoted line inside a reply: one line, short, never empty
export function replyPreview(body) {
  const t = String(body ?? '').replace(/\s+/g, ' ').trim()
  if (!t) return 'Message'
  return t.length > 140 ? t.slice(0, 140) + '…' : t
}

// reactions are rows {message_id, user_id, emoji}. merge a row from realtime (INSERT/UPDATE).
export function mergeReaction(list, row) {
  if (!row?.message_id || !row?.user_id) return list
  const i = (list || []).findIndex(r => r.message_id === row.message_id && r.user_id === row.user_id)
  if (i < 0) return [...(list || []), row]
  return list.map((r, k) => (k === i ? { ...r, ...row } : r))
}

// remove one student's reaction (DELETE from realtime, or tapping the same emoji again)
export function dropReaction(list, messageId, userId) {
  return (list || []).filter(r => !(r.message_id === messageId && r.user_id === userId))
}

// what sits under a bubble: [{ emoji, count, mine }] in the order people reacted first
export function reactionsFor(list, messageId, me) {
  const out = []
  for (const r of list || []) {
    if (r.message_id !== messageId || !r.emoji) continue
    let hit = out.find(x => x.emoji === r.emoji)
    if (!hit) { hit = { emoji: r.emoji, count: 0, mine: false }; out.push(hit) }
    hit.count++
    if (r.user_id === me) hit.mine = true
  }
  return out
}

// must match the check constraint on chat_reports.reason in supabase-chat.sql
export const REPORT_REASONS = [['spam', 'Spam or scam'], ['harassment', 'Harassment or bullying'], ['inappropriate', 'Inappropriate content'], ['other', 'Something else']]
export const reasonLabel = k => (REPORT_REASONS.find(r => r[0] === k) || [k, k])[1]
