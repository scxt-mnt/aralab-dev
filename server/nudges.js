// "Come back" e-mails (v96). A daily cron sends a friendly, randomly chosen e-mail to students who have been away for a few days:
// "Where are you?", "Visit AraLab for reviewers", and so on. Only the SERVER decides who gets one (a student cannot trigger it).
// Rules that keep it from becoming spam:
//   - only students who have been away for AWAY_DAYS or more, at most one e-mail per GAP_DAYS, and it stops after MAX_UNANSWERED e-mails in a row with no visit
//   - never to banned / suspended students, and never to anyone who turned it off (member_activity.email_nudges = false)
//   - every e-mail has a one-click unsubscribe link (signed, so nobody can unsubscribe someone else)
//   - at most `limit` e-mails per run, and it stops before the serverless time limit
import { createHmac, timingSafeEqual } from 'node:crypto'

export const AWAY_DAYS = 3, GAP_DAYS = 4, MAX_UNANSWERED = 5
const DAY = 86400000
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

// Edit freely: id must stay unique. kind 'miss' = "we noticed you are away", 'visit' = "here is a reason to open AraLab".
export const NUDGES = [
  { id: 'miss-where', kind: 'miss', subject: 'Where are you? 👀', heading: 'Where are you?', body: 'AraLab has not seen you in a few days. Your Library is still here, and so is every reviewer in it. Even 5 minutes of review today keeps the habit going.', cta: 'Back to AraLab' },
  { id: 'miss-nasaan', kind: 'miss', subject: 'Uy, nasaan ka na?', heading: 'Uy, nasaan ka na?', body: 'Ilang araw ka nang wala sa AraLab. Balik ka lang. Nandito pa rin ang mga reviewer, flashcards at quiz na pwede mong pag-aralan.', cta: 'Open AraLab' },
  { id: 'miss-five', kind: 'miss', subject: 'Got 5 minutes? Try a quick study round', heading: 'Got 5 minutes?', body: 'Open any reviewer and tap Study 5 min: three topics, a few recall cards and a short quiz, one screen at a time.', cta: 'Study 5 minutes' },
  { id: 'visit-library', kind: 'visit', subject: 'New reviewers are waiting for you on AraLab', heading: 'Reviewers are waiting for you', body: 'Students keep adding reviewers to the Library. Browse what is there, star the ones you like and add them to your collection.', cta: 'Browse the Library' },
  { id: 'visit-find', kind: 'visit', subject: 'Need a reviewer? Someone may have made it already', heading: 'Need a reviewer?', body: 'Search the Library by subject or school. A classmate may already have made the reviewer you need.', cta: 'Find a reviewer' },
  { id: 'visit-make', kind: 'visit', subject: 'Turn your notes into a reviewer in minutes', heading: 'Notes in, reviewer out', body: 'Upload your notes and AraLab builds the summary, flashcards and a quiz for you.', cta: 'Make a reviewer' },
  { id: 'visit-chat', kind: 'visit', subject: 'Study with a classmate on AraLab', heading: 'Study together', body: 'Message a classmate on AraLab and share a reviewer straight into the chat.', cta: 'Open Chat' },
]

// random template that is not the one this student got last time
export function pickNudge(rand = Math.random, lastId = null, pool = NUDGES) {
  const list = pool.filter(n => n.id !== lastId)
  const from = list.length ? list : pool
  return from[Math.min(from.length - 1, Math.floor(rand() * from.length))]
}

// Is this student due an e-mail right now? `p` is a profiles row.
export function isDue(p, now = Date.now(), o = {}) {
  const away = o.awayDays ?? AWAY_DAYS, gap = o.gapDays ?? GAP_DAYS, max = o.maxUnanswered ?? MAX_UNANSWERED
  if (!p || p.email_nudges === false || p.banned || p.onboarded === false) return false
  if (p.temp_ban_until && new Date(p.temp_ban_until).getTime() > now) return false
  const seen = p.last_seen_at ? new Date(p.last_seen_at).getTime() : NaN
  if (!Number.isFinite(seen)) return false                   // never seen = unknown: never guess
  if (now - seen < away * DAY) return false
  const last = p.last_nudge_at ? new Date(p.last_nudge_at).getTime() : 0
  if (last && now - last < gap * DAY) return false
  return unanswered(p) < max
}
// e-mails in a row that the student did not answer by visiting (a visit after the last e-mail resets it)
export function unanswered(p) {
  const seen = p.last_seen_at ? new Date(p.last_seen_at).getTime() : 0, last = p.last_nudge_at ? new Date(p.last_nudge_at).getTime() : 0
  return last && seen > last ? 0 : Number(p.nudges_unanswered) || 0
}

// signed unsubscribe link: HMAC of the user id with a server secret, so a link cannot be forged for someone else
export const unsubToken = (uid, secret) => createHmac('sha256', String(secret)).update(`unsub:${uid}`).digest('hex').slice(0, 40)
export function verifyUnsub(uid, token, secret) {
  if (!uid || !token || !secret) return false
  const a = Buffer.from(unsubToken(uid, secret)), b = Buffer.from(String(token))
  return a.length === b.length && timingSafeEqual(a, b)
}
export const unsubUrl = (appUrl, uid, secret) => `${String(appUrl).replace(/\/+$/, '')}/api/send-milestones?unsub=${encodeURIComponent(uid)}&t=${unsubToken(uid, secret)}`

export function nudgeEmail({ template, name, appUrl, unsub }) {
  const who = String(name || '').trim().split(/\s+/)[0] || 'there', n = template
  const home = String(appUrl).replace(/\/+$/, '')
  const text = `Hi ${who},\n\n${n.body}\n\n${n.cta}: ${home}\n\n--\nYou get this because you have an AraLab account. Not interested? Unsubscribe: ${unsub}`
  const html = `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#1b2140"><h2 style="margin:0 0 8px">${esc(n.heading)}</h2><p>Hi ${esc(who)},</p><p>${esc(n.body)}</p><p style="margin:22px 0"><a href="${esc(home)}" style="background:#6b5ce0;color:#fff;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:999px;display:inline-block">${esc(n.cta)}</a></p><p style="color:#6b7290;font-size:12px">You get this because you have an AraLab account. <a href="${esc(unsub)}" style="color:#6b7290">Unsubscribe</a> (or turn it off any time in your profile settings).</p></div>`
  return { subject: n.subject, text, html, headers: { 'List-Unsubscribe': `<${unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } }
}

// -> { sent, skipped, failed, note? }. Each student is claimed first (last_nudge_at set, only if it did not change), so two runs never send twice; a failed send puts the old values back.
export async function sendNudges({ db, mailer, appUrl = '', secret = '', now = Date.now(), limit = 25, rand = Math.random, deadline = Infinity }) {
  const out = { sent: 0, skipped: 0, failed: 0 }
  if (!mailer) return { ...out, note: 'E-mail is not set up on the server.' }
  if (!appUrl) return { ...out, note: 'Set APP_URL (your real site address) so the e-mails can link to AraLab.' }
  if (!secret) return { ...out, note: 'Server secret missing.' }
  const cutoff = new Date(now - AWAY_DAYS * DAY).toISOString()
  // activity + e-mail state live in member_activity (private to each student), the name and ban state in profiles
  const { data: acts, error } = await db.from('member_activity')
    .select('user_id,last_seen_at,last_nudge_at,last_nudge_kind,nudges_unanswered,email_nudges')
    .eq('email_nudges', true).lt('last_seen_at', cutoff)
    .order('last_nudge_at', { ascending: true, nullsFirst: true }).limit(limit * 4)
  if (error) { if (/relation|column|schema cache/i.test(error.message || '')) return { ...out, note: 'Run the v96 part of supabase-setup.sql first.' }; throw new Error(error.message) }
  const ids = (acts || []).map(a => a.user_id)
  const { data: profs } = ids.length ? await db.from('profiles').select('user_id,display_name,banned,onboarded,temp_ban_until').in('user_id', ids) : { data: [] }
  const byId = new Map((profs || []).map(r => [r.user_id, r]))
  for (const a of acts || []) {
    if (out.sent >= limit || Date.now() > deadline) break
    const p = { ...a, ...(byId.get(a.user_id) || { onboarded: false }) }   // no profile row = not set up: skipped
    if (!isDue(p, now)) { out.skipped++; continue }
    const prev = { last_nudge_at: a.last_nudge_at ?? null, last_nudge_kind: a.last_nudge_kind ?? null, nudges_unanswered: a.nudges_unanswered ?? 0 }
    const template = pickNudge(rand, a.last_nudge_kind)
    const claim = db.from('member_activity').update({ last_nudge_at: new Date(now).toISOString(), last_nudge_kind: template.id, nudges_unanswered: unanswered(p) + 1 }).eq('user_id', a.user_id)
    const { data: got } = await (prev.last_nudge_at === null ? claim.is('last_nudge_at', null) : claim.eq('last_nudge_at', prev.last_nudge_at)).select('user_id')
    if (!got?.length) continue
    const { data: u } = await db.auth.admin.getUserById(a.user_id)
    const to = u?.user?.email
    if (!to) { out.skipped++; await db.from('member_activity').update(prev).eq('user_id', a.user_id); continue }
    try { await mailer.send({ to, ...nudgeEmail({ template, name: p.display_name, appUrl, unsub: unsubUrl(appUrl, a.user_id, secret) }) }); out.sent++ }
    catch { out.failed++; await db.from('member_activity').update(prev).eq('user_id', a.user_id) }
  }
  return out
}

export const unsubscribePage = ok => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AraLab e-mails</title><body style="font-family:Arial,sans-serif;max-width:420px;margin:15vh auto;padding:0 20px;text-align:center;color:#1b2140"><h2>${ok ? 'You are unsubscribed' : 'This link is not valid'}</h2><p style="color:#6b7290">${ok ? 'We will not send you “come back” reminders any more. You can turn them on again in your AraLab profile settings.' : 'Open AraLab and turn the reminder e-mails off in your profile settings instead.'}</p></body>`
