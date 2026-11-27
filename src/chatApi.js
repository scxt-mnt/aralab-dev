// Chat (v93), data layer. Direct messages only. Needs supabase-chat.sql (test mode has its own in-memory version).
// Realtime cost stays small on purpose: ONE channel for the whole app (new messages addressed to me) plus ONE channel
// while a conversation is open (read receipts and deletes). Typing indicators are not stored anywhere.
import { sb } from './supabase'
import { otherId, unreadByConv, replyPreview } from './chatLogic'

export const PAGE = 40
export const chatState = { openConv: null }       // which conversation is on screen right now (so a toast is not shown for it)

const listeners = new Set()
export const onChatEvent = fn => { listeners.add(fn); return () => listeners.delete(fn) }
const fire = e => listeners.forEach(fn => { try { fn(e) } catch { /* one broken listener must not stop the others */ } })

const fail = e => { throw new Error(/relation|schema cache|function .* does not exist|could not find/i.test(e.message || '') ? 'Chat is not set up yet. Run supabase-chat.sql in Supabase.' : (e.message || 'Something went wrong.')) }

// app-wide: new messages sent to me
export function startInbox(me) {
  const ch = sb.channel('chat-in-' + me)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `recipient_id=eq.${me}` }, p => {
      if (p.new?.recipient_id === me) fire({ type: 'message', message: p.new })
    }).subscribe()
  markAllDelivered()          // v98: anything that arrived while we were away is now on this device
  return () => sb.removeChannel(ch)
}

// v98: "Delivered" = the other student's app has the message, but they have not opened the chat ("Seen" comes later).
// These are background niceties, so they never show an error: before the v98 SQL is run they just do nothing.
export async function markDelivered(conv) {
  if (!conv) return
  try { await sb.rpc('chat_mark_delivered', { _conv: conv }) } catch { /* older database */ }
}
export async function markAllDelivered() {
  try { await sb.rpc('chat_mark_delivered_all') } catch { /* older database */ }
}

// v98: "typing…" over a Realtime broadcast channel. Nothing is written to the database and it disappears by itself.
// name is the room ("chat-typing-<conversation>" or "blind-typing-<session>"); your own events are ignored.
export function typingChannel(name, me, onTyping) {
  const ch = sb.channel(name, { config: { broadcast: { self: false } } })
  ch.on('broadcast', { event: 'typing' }, p => {
    if (p.payload?.user_id && p.payload.user_id !== me) onTyping(Number(p.payload.at) || Date.now())
  }).subscribe()
  let last = 0
  return {
    send() {
      const now = Date.now()
      if (now - last < 2200) return                 // at most one event every 2.2 s while they keep typing
      last = now
      try { const r = ch.send({ type: 'broadcast', event: 'typing', payload: { user_id: me, at: now } }); if (r && r.catch) r.catch(() => {}) } catch { /* not connected yet */ }
    },
    stop() { try { sb.removeChannel(ch) } catch { /* already closed */ } },
  }
}

// only while a conversation is open: the other person read my messages, or somebody deleted one.
// v98: the same channel also carries reactions, so a 😂 from the other student appears without a refresh.
export function watchConversation(convId, cb, onReaction) {
  const ch = sb.channel('chat-c-' + convId)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages', filter: `conversation_id=eq.${convId}` }, p => {
      if (p.new?.conversation_id === convId) cb(p.new)
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'message_reactions' }, p => {
      const row = p.new?.message_id ? p.new : p.old
      if (onReaction && row?.message_id) onReaction(p.eventType, row)
    }).subscribe()
  return () => sb.removeChannel(ch)
}

export async function unreadTotal(me) {
  const { count, error } = await sb.from('messages').select('id', { count: 'exact', head: true }).eq('recipient_id', me).is('read_at', null).is('deleted_at', null)
  return error ? 0 : (count || 0)
}

async function unreadCounts(me) {
  const { data } = await sb.from('messages').select('conversation_id').eq('recipient_id', me).is('read_at', null).is('deleted_at', null).limit(500)
  return unreadByConv(data || [])
}

export async function listConversations(me) {
  const { data, error } = await sb.from('conversations').select('*').or(`user_a.eq.${me},user_b.eq.${me}`).order('last_at', { ascending: false }).limit(80)
  if (error) fail(error)
  const rows = (data || []).filter(c => (c.user_a === me || c.user_b === me) && !(c.user_a === me ? c.hidden_a_at : c.hidden_b_at))   // v98: deleted chats stay hidden until a new message
  if (!rows.length) return []
  const ids = rows.map(c => otherId(c, me))
  const [{ data: people }, unread, blocked] = await Promise.all([
    sb.from('profiles').select('user_id,display_name,avatar_url,school').in('user_id', ids),
    unreadCounts(me),
    blockedIds(me).catch(() => new Set()),
  ])
  return rows.map(c => {
    const oid = otherId(c, me)
    return { ...c, other: (people || []).find(p => p.user_id === oid) || { user_id: oid, display_name: 'Student' }, unread: unread[c.id] || 0, blocked: blocked.has(oid) }
  })
}

export async function loadMessages(convId, before) {
  let q = sb.from('messages').select('*').eq('conversation_id', convId).order('created_at', { ascending: false }).limit(PAGE)
  if (before) q = q.lt('created_at', before)
  const { data, error } = await q
  if (error) fail(error)
  const rows = [...(data || [])].reverse()
  return { rows, reactions: await loadReactions(rows.map(m => m.id)), more: (data || []).length >= PAGE }
}

// v98: reactions for the messages on screen (one row per student per message)
export async function loadReactions(ids) {
  if (!ids?.length) return []
  const { data, error } = await sb.from('message_reactions').select('message_id,user_id,emoji').in('message_id', ids)
  return error ? [] : (data || [])     // before the v98 SQL is run this just comes back empty
}

// tap the same emoji again to remove it; picking another one replaces it (Messenger behaviour)
export async function reactMessage({ messageId, me, emoji, current }) {
  if (current === emoji) {
    const { error } = await sb.from('message_reactions').delete().eq('message_id', messageId).eq('user_id', me)
    if (error) fail(error)
    return null
  }
  const { error } = await sb.from('message_reactions').upsert({ message_id: messageId, user_id: me, emoji }, { onConflict: 'message_id,user_id' })
  if (error) fail(error)
  return emoji
}

export async function openChat(other) {
  const { data, error } = await sb.rpc('chat_open', { _other: other })
  if (error) fail(error)
  return data
}

// v97: status of a conversation ('accepted' | 'request' | 'declined') and who started it
export async function getConversation(id) {
  const { data } = await sb.from('conversations').select('id,status,requester').eq('id', id).maybeSingle()
  return data || null
}
export async function acceptRequest(id) { const { error } = await sb.rpc('chat_accept', { _conv: id }); if (error) fail(error) }
export async function declineRequest(id) { const { error } = await sb.rpc('chat_decline', { _conv: id }); if (error) fail(error) }

// v98: "Delete chat" hides it for me only (the other student keeps theirs). A new message brings it back.
export async function deleteConversation(conv) {
  const { error } = await sb.rpc('chat_delete_conversation', { _conv: conv })
  if (error) fail(error)
}

export async function sendMessage({ conv, me, to, body, reviewerId, reply }) {
  const row = { conversation_id: conv, sender_id: me, recipient_id: to, body, reviewer_id: reviewerId || null }
  // v98: a reply keeps a short copy of the quoted message, so it still reads right when the original is older than the loaded page
  if (reply?.id) { row.reply_to = reply.id; row.reply_preview = replyPreview(reply.body); row.reply_sender = reply.sender_id || null }
  const { data, error } = await sb.from('messages').insert(row).select().single()
  if (error) fail(error)
  return data
}

export async function markRead(conv) {
  const { error } = await sb.rpc('chat_mark_read', { _conv: conv })
  if (!error) fire({ type: 'read', conv })
}

export async function deleteMessage(id) {
  const { error } = await sb.rpc('chat_delete_message', { _id: id })
  if (error) fail(error)
}

export async function getPerson(id) {
  const { data } = await sb.from('profiles').select('user_id,display_name,avatar_url,school').eq('user_id', id).maybeSingle()
  return data || { user_id: id, display_name: 'Student' }
}

const sanitize = s => String(s || '').replace(/[,()*"\\%_]/g, ' ').trim()

export async function searchPeople(me, q) {
  const c = sanitize(q)
  let query = sb.from('profiles').select('user_id,display_name,avatar_url,school,student_no').neq('user_id', me).order('display_name').limit(15)
  if (c) query = query.or(`display_name.ilike.%${c}%,student_no.ilike.%${c}%`)
  const { data } = await query
  const s = c.toLowerCase()
  return (data || []).filter(p => !s || (p.display_name || '').toLowerCase().includes(s) || (p.student_no || '').toLowerCase().includes(s))
}

export async function followedPeople(me) {
  const { data } = await sb.from('follows').select('followee').eq('follower', me).limit(30)
  const ids = (data || []).map(r => r.followee)
  if (!ids.length) return []
  const r = await sb.from('profiles').select('user_id,display_name,avatar_url,school').in('user_id', ids)
  return r.data || []
}

// v94: block and report
export async function blockedIds(me) {
  const { data } = await sb.from('chat_blocks').select('blocked').eq('blocker', me).limit(500)
  return new Set((data || []).map(r => r.blocked))
}
export async function blockUser(me, id) {
  const { error } = await sb.from('chat_blocks').insert({ blocker: me, blocked: id })
  if (error && !/duplicate|unique/i.test(error.message || '')) fail(error)
}
export async function unblockUser(me, id) {
  const { error } = await sb.from('chat_blocks').delete().eq('blocker', me).eq('blocked', id)
  if (error) fail(error)
}
export async function reportMessage(id, reason) {
  const { error } = await sb.rpc('chat_report', { _message: id, _reason: reason })
  if (error) fail(error)
}
