// Blind chat (v97): meet another student anonymously. Press Find, get paired with someone who is also looking, chat as "Blue Fox".
// Nobody learns who the other is until BOTH press Reveal. The app never receives the other student's id (see blindApi.js and supabase-chat.sql).
// Rendered by Chat.jsx when the Blind tab is open; it draws the same two-pane layout as the direct messages.
import { useEffect, useMemo, useRef, useState } from 'react'
import Avatar from './UserAvatar'
import Icon from './Icons'
import { Sheet, ReportSheet } from './ChatParts'
import { getPrefs, savePrefs, findPeer, cancelFind, currentBlind, blindSession, loadBlind, sendBlind, endBlind, revealBlind, blindPeer, blockBlind, reportBlind } from './blindApi'
import { getPerson } from './chatApi'
import { IDENTITIES, LOOKING, POLL_MS, FIND_TIMEOUT_MS, MAX_BLIND_LEN, aliasHue, aliasInitial, identityLabel, lookingLabel, mergeBlind, lastStamp, revealState } from './blindLogic'
import { clean, groupByDay } from './chatLogic'

const coarse = () => { try { return window.matchMedia('(pointer: coarse)').matches } catch { return false } }

function AliasAvatar({ alias, size = 42 }) {
  return <span className="bl-av" aria-hidden="true" style={{ width: size, height: size, fontSize: Math.round(size * 0.44), background: `hsl(${aliasHue(alias)} 62% 46%)` }}>{aliasInitial(alias)}</span>
}

// identifier (required, "Prefer not to say" is the opt-out) + who to meet
function Setup({ initial, busy, onSave, onCancel }) {
  const [identity, setIdentity] = useState(initial?.identity || ''), [looking, setLooking] = useState(initial?.looking || 'any')
  return (
    <form className="bl-card" onSubmit={e => { e.preventDefault(); if (identity) onSave({ identity, looking }) }}>
      <h3>Before you start</h3>
      <fieldset className="bl-set">
        <legend>Your identifier <em>required</em></legend>
        {IDENTITIES.map(([k, label]) => (
          <label key={k} className={`bl-opt${identity === k ? ' on' : ''}`}><input type="radio" name="bl-identity" checked={identity === k} onChange={() => setIdentity(k)} /> {label}</label>
        ))}
        <small>Used only to match you. The other student sees it as a small label in your chat. “Prefer not to say” is fine, but then you can only meet people who chose Anyone.</small>
      </fieldset>
      <fieldset className="bl-set">
        <legend>Who do you want to meet?</legend>
        {LOOKING.map(([k, label]) => (
          <label key={k} className={`bl-opt${looking === k ? ' on' : ''}`}><input type="radio" name="bl-looking" checked={looking === k} onChange={() => setLooking(k)} /> {label}</label>
        ))}
      </fieldset>
      <div className="bl-acts">
        {onCancel && <button type="button" className="btn" onClick={onCancel}>Cancel</button>}
        <button type="submit" className="btn pri" disabled={!identity || busy}>{busy ? 'Saving…' : 'Save and continue'}</button>
      </div>
    </form>
  )
}

function BlindBubble({ m, open, onToggle, onReport }) {
  const time = new Date(m.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return (
    <div className={`ch-b ${m.mine ? 'mine' : 'theirs'}`}>
      <div className="ch-bub" onClick={e => { e.stopPropagation(); onToggle() }}><p>{m.body}</p></div>
      {open && <small className="ch-meta">{time}</small>}
      {open && !m.mine && <button type="button" className="ch-del" onClick={onReport}><Icon name="flag" size={14} /> Report</button>}
    </div>
  )
}

export default function BlindChat({ me, active, head, toast, onOpenProfile, onMessage }) {
  const [prefs, setPrefs] = useState(undefined), [editing, setEditing] = useState(false), [saving, setSaving] = useState(false), [err, setErr] = useState('')
  const [phase, setPhase] = useState('home')                        // home | searching | timeout
  const [session, setSession] = useState(null), [open, setOpen] = useState(true), [msgs, setMsgs] = useState([]), [peer, setPeer] = useState(null)
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [sel, setSel] = useState(null), [menu, setMenu] = useState(false), [report, setReport] = useState(null)
  const lastRef = useRef(null), end = useRef(null), ta = useRef(null)
  lastRef.current = lastStamp(msgs)

  // my identifier and a chat that is still going (after a refresh)
  useEffect(() => {
    let live = true
    Promise.all([getPrefs(me), currentBlind()]).then(([p, s]) => { if (!live) return; setPrefs(p); if (s && !s.ended) { setSession(s); setOpen(true) } })
      .catch(e => { if (live) { setErr(e.message); setPrefs(null) } })
    return () => { live = false }
  }, [me])

  // looking for a peer: ask again every few seconds, give up after a minute; leaving the screen leaves the queue
  useEffect(() => {
    if (phase !== 'searching' || !active) return
    let live = true, matched = false, timer = null
    const t0 = Date.now()
    const tick = async () => {
      try {
        const s = await findPeer()
        if (!live) return
        if (s) { matched = true; setSession(s); setMsgs([]); setPeer(null); setOpen(true); setPhase('home'); return }
        if (Date.now() - t0 > FIND_TIMEOUT_MS) { setPhase('timeout'); return }
      } catch (e) { if (live) { toast(e.message); setPhase('home') } return }
      timer = setTimeout(tick, POLL_MS)
    }
    tick()
    return () => { live = false; clearTimeout(timer); if (!matched) cancelFind() }
  }, [phase, active, toast])

  // chatting: pull new messages every few seconds (and the session itself, for "ended" and "wants to reveal") while the screen is visible
  useEffect(() => {
    if (!session?.id || !active) return
    const id = session.id
    let live = true, n = 0, timer = null, over = !!session.ended
    const tick = async () => {
      if (!live) return
      if (!document.hidden) {
        try {
          const rows = await loadBlind(id, lastRef.current)
          if (!live) return
          if (rows.length) setMsgs(l => mergeBlind(l, rows))
          if (n++ % 2 === 0) { const v = await blindSession(id); if (live && v) { setSession(cur => (cur && cur.id === id ? { ...cur, ...v } : cur)); if (v.ended) over = true } }
        } catch { /* a network hiccup: the next round tries again */ }
      }
      if (live && !over) timer = setTimeout(tick, POLL_MS)
    }
    loadBlind(id).then(rows => { if (live) setMsgs(l => mergeBlind(l, rows)) }).catch(e => { if (live) toast(e.message) })
    if (!over) timer = setTimeout(tick, POLL_MS)
    const vis = () => { if (!document.hidden && !over) { clearTimeout(timer); tick() } }
    document.addEventListener('visibilitychange', vis)
    return () => { live = false; clearTimeout(timer); document.removeEventListener('visibilitychange', vis) }
  }, [session?.id, session?.ended, active, toast])

  // after BOTH revealed: who is it?
  useEffect(() => {
    if (!session?.revealed) { setPeer(null); return }
    let live = true
    blindPeer(session.id).then(id => (id ? getPerson(id) : null)).then(p => { if (live) setPeer(p) }).catch(() => {})
    return () => { live = false }
  }, [session?.id, session?.revealed])

  // a conversation on screen hides the Quick start button (same as the direct messages)
  const showing = active && !!session && open
  useEffect(() => {
    document.body.classList.toggle('chat-open', showing)
    return () => document.body.classList.remove('chat-open')
  }, [showing])

  const lastId = msgs.length ? msgs[msgs.length - 1].id : null
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [lastId, session?.id])
  useEffect(() => { const t = ta.current; if (!t) return; t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 130) + 'px' }, [text])
  const groups = useMemo(() => groupByDay(msgs), [msgs])

  const savePref = async v => {
    setSaving(true)
    try { await savePrefs(me, v); setPrefs(v); setEditing(false); setErr('') } catch (e) { toast(e.message) } finally { setSaving(false) }
  }
  const find = () => { setErr(''); setPhase('searching') }
  const stop = () => { setPhase('home') }
  const leave = () => { setSession(null); setMsgs([]); setPeer(null); setText(''); setSel(null) }
  const skip = async () => {
    setMenu(false)
    try { if (session && !session.ended) await endBlind(session.id) } catch (e) { toast(e.message); return }
    leave(); setPhase('searching')
  }
  const endChat = async () => {
    setMenu(false)
    if (!window.confirm('End this chat? You will not be able to continue it.')) return
    try { await endBlind(session.id); setSession(s => ({ ...s, ended: true })) } catch (e) { toast(e.message) }
  }
  const reveal = async () => {
    setMenu(false)
    if (!window.confirm(`Reveal who you are? ${session.peer_alias} only sees your name and photo if they reveal too.`)) return
    try { const v = await revealBlind(session.id); setSession(s => ({ ...s, ...v })) } catch (e) { toast(e.message) }
  }
  const block = async () => {
    setMenu(false)
    if (!window.confirm(`Block ${session.peer_alias}? The chat ends and you will not be matched with them again.`)) return
    try { await blockBlind(session.id); setSession(s => ({ ...s, ended: true })); toast('Blocked.') } catch (e) { toast(e.message) }
  }
  const sendReport = async (reason, alsoBlock) => {
    try { await reportBlind(report.id, reason, alsoBlock); if (alsoBlock) setSession(s => ({ ...s, ended: true })); toast('Reported. Our team will review it.'); setReport(null) } catch (e) { toast(e.message) }
  }
  const send = async () => {
    const body = clean(text).slice(0, MAX_BLIND_LEN)
    if (busy || !body || session.ended) return
    setBusy(true)
    try { const m = await sendBlind(session.id, body); setMsgs(l => mergeBlind(l, m)); setText(''); ta.current?.focus({ preventScroll: true }) }
    catch (e) { toast(e.message) } finally { setBusy(false) }
  }

  const rs = revealState(session)
  const home = (
    <div className="bl-home">
      {err ? <div className="bl-card"><p className="ch-err" role="alert">{err}</p></div>
        : prefs === undefined ? <p className="ch-note">Loading…</p>
        : (!prefs || editing) ? <Setup initial={prefs} busy={saving} onSave={savePref} onCancel={prefs ? () => setEditing(false) : null} />
        : phase === 'searching' ? (
          <div className="bl-card bl-center" role="status">
            <span className="bl-pulse" aria-hidden="true"><Icon name="search" size={26} /></span>
            <b>Looking for a peer…</b>
            <small>This usually takes a few seconds when others are online.</small>
            <button type="button" className="btn" onClick={stop}>Cancel</button>
          </div>
        ) : phase === 'timeout' ? (
          <div className="bl-card bl-center">
            <Icon name="ghost" size={30} />
            <b>No one is around right now</b>
            <small>Try again in a little while. It works best when more students are online.</small>
            <button type="button" className="btn pri" onClick={find}>Try again</button>
          </div>
        ) : (
          <div className="bl-card bl-center">
            <span className="bl-hero" aria-hidden="true"><Icon name="ghost" size={30} /></span>
            <h3>Blind chat</h3>
            <p>Meet a fellow student you do not know yet. You only see a nickname. Reveal yourselves only if you both want to.</p>
            {session && !open && <button type="button" className="btn pri" onClick={() => setOpen(true)}>Back to your chat with {session.peer_alias}</button>}
            {(!session || session.ended) && <button type="button" className="bl-find" onClick={() => { if (session) leave(); find() }}>Find a peer</button>}
            <p className="bl-pref">You are <b>{identityLabel(prefs.identity)}</b> · meeting <b>{lookingLabel(prefs.looking)}</b> <button type="button" className="link-btn" onClick={() => setEditing(true)}>Change</button></p>
            <ul className="bl-tips">
              <li>Be kind. Never share your address, passwords or money details.</li>
              <li>You can skip, block or report anyone at any time.</li>
            </ul>
          </div>
        )}
    </div>
  )

  return (
    <div className={`chat${showing ? ' has-open' : ''}`}>
      <section className="ch-list" aria-label="Blind chat">{head}{home}</section>
      {active && session && open ? (
        <section className="ch-thread" aria-label={`Blind chat with ${session.peer_alias}`}>
          <header className="ch-th">
            <button type="button" className="ch-back" onClick={() => setOpen(false)} aria-label="Back"><Icon name="back" size={20} /></button>
            <div className="ch-who bl-who">
              {rs === 'done' && peer ? <Avatar person={peer} size={42} /> : <AliasAvatar alias={session.peer_alias} />}
              <span><b>{rs === 'done' && peer ? peer.display_name : session.peer_alias}</b><small>{rs === 'done' ? 'Revealed' : `Anonymous · ${identityLabel(session.peer_identity)}`}</small></span>
            </div>
            <button type="button" className="ch-back" onClick={() => setMenu(true)} aria-label="Chat options" aria-haspopup="dialog"><Icon name="more" size={20} /></button>
          </header>
          {rs === 'wants' && !session.ended && <div className="bl-banner" role="status"><span><b>{session.peer_alias}</b> wants to reveal who they are.</span><button type="button" onClick={reveal}>Reveal too</button></div>}
          {rs === 'asked' && !session.ended && <div className="bl-banner" role="status"><span>You asked to reveal. Waiting for {session.peer_alias}…</span></div>}
          {rs === 'done' && (
            <div className="bl-banner done" role="status">
              {peer ? <>
                <span><b>{peer.display_name || 'Student'}</b>{peer.school ? ` · ${peer.school}` : ''}</span>
                <button type="button" onClick={() => onOpenProfile(peer.user_id)}>Profile</button>
                <button type="button" onClick={() => onMessage(peer.user_id)}>Message</button>
              </> : <span>You both revealed. Loading…</span>}
            </div>
          )}
          <div className="ch-msgs" onClick={() => setSel(null)}>
            {!msgs.length && <p className="ch-note">You are chatting as <b>{session.me_alias}</b>. Say hi to {session.peer_alias} 👋</p>}
            {groups.map(g => (
              <div key={g.label + g.items[0].id}>
                <div className="ch-day"><span>{g.label}</span></div>
                {g.items.map(m => <BlindBubble key={m.id} m={m} open={sel === m.id} onToggle={() => setSel(s => (s === m.id ? null : m.id))} onReport={() => { setSel(null); setReport(m) }} />)}
              </div>
            ))}
            <div ref={end} />
          </div>
          {session.ended
            ? <footer className="ch-blocked"><span>This chat has ended.</span><button type="button" onClick={skip}>Find someone new</button></footer>
            : (
              <footer className="ch-compose">
                <textarea ref={ta} rows={1} value={text} maxLength={MAX_BLIND_LEN} placeholder="Message…" aria-label="Message"
                  onChange={e => setText(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !coarse()) { e.preventDefault(); send() } }} />
                <button type="button" className="ch-send" onClick={send} disabled={busy || !clean(text)} aria-label="Send"><Icon name="send" size={20} /></button>
              </footer>
            )}
          {menu && (
            <Sheet title={session.peer_alias} onClose={() => setMenu(false)}>
              <div className="ch-sh-list">
                {!session.ended && rs !== 'done' && rs !== 'asked' && <button type="button" className="ch-row" onClick={reveal}><Icon name="eye" size={20} /><span className="ch-rt"><b>Reveal who I am</b><small>Only works if {session.peer_alias} reveals too.</small></span></button>}
                <button type="button" className="ch-row" onClick={skip}><Icon name="refresh" size={20} /><span className="ch-rt"><b>Skip to someone new</b><small>Ends this chat and looks for another peer.</small></span></button>
                {!session.ended && <button type="button" className="ch-row" onClick={endChat}><Icon name="x" size={20} /><span className="ch-rt"><b>End chat</b></span></button>}
                <button type="button" className="ch-row" onClick={block}><Icon name="alert" size={20} /><span className="ch-rt"><b>Block {session.peer_alias}</b><small>You will not be matched again.</small></span></button>
              </div>
            </Sheet>
          )}
          {report && <ReportSheet name={session.peer_alias} onSend={sendReport} onClose={() => setReport(null)} />}
        </section>
      ) : (
        <div className="ch-pane-empty"><Icon name="ghost" size={34} /><b>Blind chat</b><small>Press “Find a peer” to meet someone new.</small></div>
      )}
    </div>
  )
}
