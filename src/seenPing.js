// v96: tell the server when this student was last on AraLab. It is only used to decide who gets a "come back" e-mail.
// The row is private (member_activity: each student can see and change only their own), and it is written at most every 6 hours.
import { sb } from './supabase'
import { dueToPing } from './seenLogic'

export async function pingSeen(me) {
  const key = 'rl-seen-ping-' + me
  try {
    if (!dueToPing(localStorage.getItem(key))) return
    const { error } = await sb.from('member_activity').upsert({ user_id: me, last_seen_at: new Date().toISOString() }, { onConflict: 'user_id' })
    if (!error) localStorage.setItem(key, String(Date.now()))   // before the v96 SQL is run this just fails quietly
  } catch { /* never get in the way of the app */ }
}

// the "remind me when I have been away" switch in Settings (default on)
export async function loadNudgePref(me) {
  try { const { data } = await sb.from('member_activity').select('email_nudges').eq('user_id', me).maybeSingle(); return data?.email_nudges !== false } catch { return true }
}
export const saveNudgePref = (me, on) => sb.from('member_activity').upsert({ user_id: me, email_nudges: !!on }, { onConflict: 'user_id' })
