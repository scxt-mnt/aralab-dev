// Blind chat (v97), data layer. Needs supabase-chat.sql (test mode has its own in-memory version).
// The app never gets the other student's id: sessions and messages are only reachable through these database functions.
import { sb } from './supabase'

const fail = e => { throw new Error(/relation|schema cache|function .* does not exist|could not find/i.test(e.message || '') ? 'Blind chat is not set up yet. Run supabase-chat.sql in Supabase.' : (e.message || 'Something went wrong.')) }

export async function getPrefs(me) {
  const { data, error } = await sb.from('blind_prefs').select('identity,looking').eq('user_id', me).maybeSingle()
  if (error) fail(error)
  return data || null
}
export async function savePrefs(me, { identity, looking }) {
  const { error } = await sb.from('blind_prefs').upsert({ user_id: me, identity, looking, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
  if (error) fail(error)
}
// -> a session, or null while waiting (call again every few seconds)
export async function findPeer() { const { data, error } = await sb.rpc('blind_find'); if (error) fail(error); return data || null }
export async function cancelFind() { await sb.rpc('blind_cancel').then(() => {}, () => {}) }
export async function currentBlind() { const { data, error } = await sb.rpc('blind_mine'); if (error) fail(error); return data || null }
export async function blindSession(id) { const { data, error } = await sb.rpc('blind_session', { _id: id }); if (error) fail(error); return data || null }
export async function loadBlind(id, after = null) {
  const { data, error } = await sb.rpc('blind_messages_get', { _session: id, _after: after })
  if (error) fail(error)
  return data || []
}
export async function sendBlind(id, body) { const { data, error } = await sb.rpc('blind_send', { _session: id, _body: body }); if (error) fail(error); return data }
export async function endBlind(id) { const { error } = await sb.rpc('blind_end', { _session: id }); if (error) fail(error) }
export async function revealBlind(id) { const { data, error } = await sb.rpc('blind_reveal', { _session: id }); if (error) fail(error); return data }
export async function blindPeer(id) { const { data, error } = await sb.rpc('blind_peer', { _session: id }); if (error) fail(error); return data || null }
export async function blockBlind(id) { const { error } = await sb.rpc('blind_block', { _session: id }); if (error) fail(error) }
export async function reportBlind(messageId, reason, block) { const { error } = await sb.rpc('blind_report', { _message: messageId, _reason: reason, _block: !!block }); if (error) fail(error) }
