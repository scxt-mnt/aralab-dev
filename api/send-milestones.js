// POST from the app right after a visit reaches a milestone (any signed-in student), or GET from the daily Vercel cron (CRON_SECRET).
// Sends the milestone e-mails that are waiting in the database. Safe to call any time: it only sends rows the database created, once each.
// v96: the cron run ALSO sends the "come back" reminder e-mails (server/nudges.js), and the unsubscribe link in those e-mails lands here
// (?unsub=<user id>&t=<signed token>), so no extra serverless function is needed.
import { makeDb, supabaseUrl } from '../server/db.js'
import { pickMailer } from '../server/mailer.js'
import { sendPending } from '../server/milestones.js'
import { sendNudges, verifyUnsub, unsubscribePage } from '../server/nudges.js'

export default async function handler(req, res) {
  if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ error: 'GET or POST only.' })
  if (!supabaseUrl() || !process.env.SUPABASE_SERVICE_ROLE_KEY) return res.status(500).json({ error: 'Server is missing SUPABASE_SERVICE_ROLE_KEY.' })
  const db = makeDb()
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY
  const q = req.query || {}
  if (q.unsub) {   // one-click unsubscribe from the e-mail: the signed token proves the link was made by this server for this student
    const uid = String(q.unsub), ok = verifyUnsub(uid, String(q.t || ''), secret)
    if (ok) await db.from('member_activity').upsert({ user_id: uid, email_nudges: false })
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    return res.status(ok ? 200 : 400).send(unsubscribePage(ok))
  }
  const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  const cron = !!process.env.CRON_SECRET && bearer === process.env.CRON_SECRET
  if (!cron) {
    if (!bearer) return res.status(401).json({ error: 'Not signed in.' })
    const { data: u } = await db.auth.getUser(bearer)
    if (!u?.user) return res.status(401).json({ error: 'Not signed in.' })
  }
  try {
    const mailer = pickMailer(), appUrl = process.env.APP_URL || ''
    const out = await sendPending({ db, mailer, appUrl })
    // reminders go out only on the cron run, never because a student called this endpoint
    if (cron) out.nudges = await sendNudges({ db, mailer, appUrl, secret, limit: Math.max(1, Number(process.env.NUDGE_DAILY_LIMIT) || 25), deadline: Date.now() + 40000 }).catch(e => ({ error: e.message }))
    return res.status(200).json(out)
  } catch (e) { return res.status(502).json({ error: e.message }) }
}
