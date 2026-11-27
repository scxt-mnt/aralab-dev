// Blind chat (v97): meet another student anonymously. Press Find, get paired with someone who is also looking, chat as "Blue Fox".
// Nobody learns who the other is until BOTH press Reveal. The app never receives the other student's id (see blindApi.js and supabase-chat.sql).
// v98: the male/female identifier is gone — every student can be matched with every other student. Long-press a message for reply + reactions.
// Rendered by Chat.jsx when the "Find a buddy" tab is open; it draws the same two-pane layout as the direct messages.
import { useEffect, useMemo, useRef, useState } from 'react'
import Avatar from './UserAvatar'
import Icon from './Icons'
import { Sheet, ReportSheet } from './ChatParts'
import { currentBlind, blindSession, loadBlind, sendBlind, endBlind, revealBlind, blindPeer, blockBlind, reportBlind, reactBlind, blindReactions } from './blindApi'
import { getPerson, typingChannel } from './chatApi'
import { startBlindSearch, cancelBlindSearch, clearBlindSearch, getBlindSearch, subscribeBlind } from './blindSearch'
import { POLL_MS, MAX_BLIND_LEN, aliasHue, aliasInitial, blindChips, mergeBlind, lastStamp, revealState } from './blindLogic'
import { REACTIONS, clean, groupByDay, replyPreview } from './chatLogic'

const coarse = () => { try { return window.matchMedia('(pointer: coarse)').matches } catch { return false } }

function AliasAvatar({ alias, size = 42 }) {
  return <span className="bl-av" aria-hidden="true" style={{ width: size, height: size, fontSize: Math.round(size * 0.44), background: `hsl(${aliasHue(alias)} 62% 46%)` }}>{aliasInitial(alias)}</span>
}

function BlindBubble({ m, acts, open, chips, peerName, onHold, onToggle, onReact, onReply, onCopy, onJump, onReport }) {
  const hold = useRef(null), held = useRef(false)
  useEffect(() => () => clearTimeout(hold.current), [])
  const startHold = () => { held.current = false; clearTimeout(hold.current); hold.current = setTimeout(() => { held.current = true; try { navigator.vibrate?.(10) } catch { /* phones only */ } onHold() }, 380) }
  const endHold = () => clearTimeout(hold.current)
  const time = new Date(m.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return (
    <div className={`ch-b ${m.mine ? 'mine' : 'theirs'}${acts ? ' picked' : ''}`} id={`bmsg-${m.id}`}>
      {acts && (
        <div className="ch-acts" role="group" aria-label="Message actions">
          <div className="ch-acts-bar">
            {REACTIONS.map(e => <button key={e} type="button" className={chips.some(c => c.emoji === e && c.mine) ? 'on' : ''} aria-pressed={chips.some(c => c.emoji === e && c.mine)} onClick={() => onReact(e)} aria-label={`React with ${e}`}>{e}</button>)}
          </div>
          <div className="ch-acts-row">
            <button type="button" onClick={onReply}><Icon name="reply" size={15} /> Reply</button>
            <button type="button" onClick={onCopy}><Icon name="copy" size={15} /> Copy</button>
            {!m.mine && <button type="button" className="dng" onClick={onReport}><Icon name="flag" size={15} /> Report</button>}
          </div>
        </div>
      )}
      <div className="ch-bub"
        onPointerDown={e => { if (e.pointerType === 'mouse' && e.button !== 0) return; startHold() }}
        onPointerUp={endHold} onPointerLeave={endHold} onPointerCancel={endHold}
        onContextMenu={e => { e.preventDefault(); onHold() }}
        onClick={e => { e.stopPropagation(); if (held.current) { held.current = false; return } onToggle() }}>
        {m.reply_to && (
          <button type="button" className="ch-quote" onClick={e => { e.stopPropagation(); onJump(m.reply_to) }}>
            <b>{m.reply_mine ? 'You' : peerName}</b>
            <span>{m.reply_preview || 'Message'}</span>
          </button>
        )}
        <p>{m.body}</p>
      </div>
      {chips.length > 0 && (
        <div className="ch-chips">
          {chips.map(c => <button key={c.emoji} type="button" className={c.mine ? 'on' : ''} aria-pressed={c.mine} onClick={() => onReact(c.emoji)} aria-label={`${c.emoji}${c.count > 1 ? `, ${c.count}` : ''}`}>{c.emoji}{c.count > 1 && <b>{c.count}</b>}</button>)}
        </div>
      )}
      {open && <small className="ch-meta">{time}</small>}
      {open && !m.mine && <button type="button" className="ch-del" onClick={onReport}><Icon name="flag" size={14} /> Report</button>}
    </div>
  )
}

export default function BlindChat({ me, active, head, toast, onOpenProfile, onMessage }) {
  const [err, setErr] = useState('')
  const [search, setSearch] = useState(() => getBlindSearch())   // v98: the search runs in blindSearch.js, even when this screen is not visible
  const [session, setSession] = useState(null), [open, setOpen] = useState(true), [msgs, setMsgs] = useState([]), [peer, setPeer] = useState(null)
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [sel, setSel] = useState(null), [acts, setActs] = useState(null), [replyTo, setReplyTo] = useState(null)
  const [reacts, setReacts] = useState([]), [menu, setMenu] = useState(false), [report, setReport] = useState(null)
  const [typing, setTyping] = useState(0)   // v98: the other side is writing
  const lastRef = useRef(null), end = useRef(null), ta = useRef(null), typingRef = useRef(null), typingT = useRef(null)
  lastRef.current = lastStamp(msgs)
  const peerTyping = typing > 0 && Date.now() - typing < 3500

  // a chat that is still going (after a refresh). v98: no identifier to load or save any more.
  useEffect(() => {
    let live = true
    currentBlind().then(s => {
      if (!live) return
      if (s && !s.ended) { setSession(s); setOpen(true); clearBlindSearch() }   // a match that finished while this screen was closed
    }).catch(e => { if (live) setErr(e.message) })
    return () => { live = false }
  }, [me])

  // v98: follow the module-level search; a match opens the chat even if it arrived while the student was on another page
  useEffect(() => {
    const adopt = s => {
      setSearch(s)
      if (s.status === 'matched' && s.session) { setSession(prev => (prev?.id === s.session.id ? { ...prev, ...s.session } : s.session)); setOpen(true) }
    }
    adopt(getBlindSearch())
    return subscribeBlind(adopt)
  }, [])

  // a different buddy: start with a clean message list and composer
  useEffect(() => {
    setMsgs([]); setReacts([]); setPeer(null); setText(''); setSel(null); setActs(null); setReplyTo(null)
  }, [session?.id])

  // v98: "typing…" in the anonymous chat too (a broadcast keyed by the session id; no identities involved)
  useEffect(() => {
    if (!session?.id || session.ended) { setTyping(0); return }
    const c = typingChannel('blind-typing-' + session.id, me, () => {
      setTyping(Date.now())
      clearTimeout(typingT.current)
      typingT.current = setTimeout(() => setTyping(0), 3500)
    })
    typingRef.current = c
    return () => { clearTimeout(typingT.current); typingRef.current = null; c.stop(); setTyping(0) }
  }, [session?.id, session?.ended, me])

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
          if (n % 2 === 0) { const v = await blindSession(id); if (live && v) { setSession(cur => (cur && cur.id === id ? { ...cur, ...v } : cur)); if (v.ended) over = true } }
          const r = await blindReactions(id)
          if (live) setReacts(r)
        } catch { /* a network hiccup: the next round tries again */ }
      }
      n++
      if (live && !over) timer = setTimeout(tick, POLL_MS)
    }
    loadBlind(id).then(rows => { if (live) setMsgs(l => mergeBlind(l, rows)) }).catch(e => { if (live) toast(e.message) })
    blindReactions(id).then(r => { if (live) setReacts(r) }).catch(() => {})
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

  const find = () => { setErr(''); clearBlindSearch(); startBlindSearch() }
  const stop = () => { cancelBlindSearch() }
  const leave = () => { setSession(null); setMsgs([]); setReacts([]); setPeer(null); setText(''); setSel(null); setActs(null); setReplyTo(null) }
  const skip = async () => {
    setMenu(false)
    try { if (session && !session.ended) await endBlind(session.id) } catch (e) { toast(e.message); return }
    leave(); clearBlindSearch(); startBlindSearch()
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
    try {
      const m = await sendBlind(session.id, body, replyTo?.id || null)
      setMsgs(l => mergeBlind(l, m)); setText(''); setReplyTo(null); ta.current?.focus({ preventScroll: true })
    } catch (e) { toast(e.message) } finally { setBusy(false) }
  }
  // v98: one reaction per student per message, like the direct messages
  const react = async (m, emoji) => {
    const mine = blindChips(reacts, m.id).find(c => c.mine)?.emoji
    const next = mine === emoji ? null : emoji
    setReacts(l => (next ? [...l.filter(r => !(r.message_id === m.id && r.mine)), { message_id: m.id, mine: true, emoji: next }] : l.filter(r => !(r.message_id === m.id && r.mine))))
    try { await reactBlind(m.id, emoji) } catch (e) { toast(e.message) }
  }
  const startReply = m => { setActs(null); setSel(null); setReplyTo(m); setTimeout(() => ta.current?.focus({ preventScroll: true }), 30) }
  const copyMsg = async m => {
    setActs(null)
    try { await navigator.clipboard.writeText(m.body || ''); toast('Copied.') } catch { toast('Could not copy this message.') }
  }
  // tap a quoted message to jump to it, like Messenger
  const jump = id => {
    setActs(null); setSel(null)
    const el = document.getElementById('bmsg-' + id)
    if (!el) return toast('That message is further up.')
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.classList.add('ch-hit'); setTimeout(() => el.classList.remove('ch-hit'), 1400)
  }

  const rs = revealState(session)
  const home = (
    <div className="bl-home">
      {err ? <div className="bl-card"><p className="ch-err" role="alert">{err}</p></div>
        : search.status === 'searching' ? (
          <div className="bl-card bl-center" role="status">
            <span className="bl-pulse" aria-hidden="true"><Icon name="search" size={26} /></span>
            <b>Looking for a buddy…</b>
            <small>You can switch pages while you wait. We will tell you the moment someone is found.</small>
            <button type="button" className="btn" onClick={stop}>Cancel search</button>
          </div>
        ) : search.status === 'timeout' ? (
          <div className="bl-card bl-center">
            <Icon name="ghost" size={30} />
            <b>No one is around right now</b>
            <small>Try again in a little while. It works best when more students are online.</small>
            <button type="button" className="btn pri" onClick={find}>Try again</button>
          </div>
        ) : search.status === 'error' ? (
          <div className="bl-card bl-center">
            <Icon name="alert" size={30} />
            <b>Could not search right now</b>
            <small>{search.error || 'Check your connection and try again.'}</small>
            <button type="button" className="btn pri" onClick={find}>Try again</button>
          </div>
        ) : (
          <div className="bl-card bl-center">
            <span className="bl-hero" aria-hidden="true"><Icon name="ghost" size={30} /></span>
            <h3>Find a buddy</h3>
            <p>Meet a fellow student you do not know yet. You only see a nickname like <b>Blue Fox</b>. Reveal yourselves only if you both want to.</p>
            {session && !open && <button type="button" className="btn pri" onClick={() => setOpen(true)}>Back to your chat with {session.peer_alias}</button>}
            {(!session || session.ended) && <button type="button" className="bl-find" onClick={() => { if (session) leave(); find() }}>Find a buddy</button>}
            <ul className="bl-tips">
              <li>Anyone can be matched with anyone — no forms or gender filters.</li>
              <li>Be kind. Never share your address, passwords or money details.</li>
              <li>You can skip, block or report anyone at any time.</li>
            </ul>
          </div>
        )}
    </div>
  )

  return (
    <div className={`chat${showing ? ' has-open' : ''}`}>
      <section className="ch-list" aria-label="Find a buddy">{head}{home}</section>
      {active && session && open ? (
        <section className="ch-thread" aria-label={`Blind chat with ${session.peer_alias}`}>
          <header className="ch-th">
            <button type="button" className="ch-back" onClick={() => setOpen(false)} aria-label="Back"><Icon name="back" size={20} /></button>
            <div className="ch-who bl-who">
              {rs === 'done' && peer ? <Avatar person={peer} size={42} /> : <AliasAvatar alias={session.peer_alias} />}
              <span><b>{rs === 'done' && peer ? peer.display_name : session.peer_alias}</b><small>{peerTyping ? <span className="ch-typing-lbl">typing<i /><i /><i /></span> : rs === 'done' ? 'Revealed' : 'Anonymous'}</small></span>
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
          <div className="ch-msgs" onClick={() => { setSel(null); setActs(null) }}>
            {!msgs.length && <p className="ch-note">You are chatting as <b>{session.me_alias}</b>. Say hi to {session.peer_alias} 👋</p>}
            {groups.map(g => (
              <div key={g.label + g.items[0].id}>
                <div className="ch-day"><span>{g.label}</span></div>
                {g.items.map(m => (
                  <BlindBubble key={m.id} m={m} open={sel === m.id} acts={acts === m.id} chips={blindChips(reacts, m.id)} peerName={session.peer_alias}
                    onHold={() => { setSel(m.id); setActs(m.id) }}
                    onToggle={() => { setActs(null); setSel(s => (s === m.id ? null : m.id)) }}
                    onReact={e => react(m, e)} onReply={() => startReply(m)} onCopy={() => copyMsg(m)} onJump={jump}
                    onReport={() => { setSel(null); setActs(null); setReport(m) }} />
                ))}
              </div>
            ))}
            {peerTyping && <div className="ch-typing" aria-label={`${session.peer_alias} is typing`}><i /><i /><i /></div>}
            <div ref={end} />
          </div>
          {session.ended
            ? <footer className="ch-blocked"><span>This chat has ended.</span><button type="button" onClick={skip}>Find someone new</button></footer>
            : (
              <div className="ch-compose-wrap">
                {replyTo && (
                  <div className="ch-reply-bar">
                    <div><b>{replyTo.mine ? 'You' : session.peer_alias}</b><span>{replyPreview(replyTo.body)}</span></div>
                    <button type="button" className="ch-ic sm" onClick={() => setReplyTo(null)} aria-label="Cancel reply"><Icon name="x" size={16} /></button>
                  </div>
                )}
                <footer className="ch-compose">
                  <textarea ref={ta} rows={1} value={text} maxLength={MAX_BLIND_LEN} placeholder={replyTo ? `Reply to ${replyTo.mine ? 'yourself' : session.peer_alias}…` : 'Message…'} aria-label="Message"
                    onChange={e => { setText(e.target.value); if (e.target.value.trim()) typingRef.current?.send() }}
                    onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !coarse()) { e.preventDefault(); send() } }} />
                  <button type="button" className="ch-send" onClick={send} disabled={busy || !clean(text)} aria-label="Send"><Icon name="send" size={20} /></button>
                </footer>
              </div>
            )}
          {menu && (
            <Sheet title={session.peer_alias} onClose={() => setMenu(false)}>
              <div className="ch-sh-list">
                {!session.ended && rs !== 'done' && rs !== 'asked' && <button type="button" className="ch-row" onClick={reveal}><Icon name="eye" size={20} /><span className="ch-rt"><b>Reveal who I am</b><small>Only works if {session.peer_alias} reveals too.</small></span></button>}
                <button type="button" className="ch-row" onClick={skip}><Icon name="refresh" size={20} /><span className="ch-rt"><b>Skip to someone new</b><small>Ends this chat and looks for another buddy.</small></span></button>
                {!session.ended && <button type="button" className="ch-row" onClick={endChat}><Icon name="x" size={20} /><span className="ch-rt"><b>End chat</b></span></button>}
                <button type="button" className="ch-row" onClick={block}><Icon name="alert" size={20} /><span className="ch-rt"><b>Block {session.peer_alias}</b><small>You will not be matched again.</small></span></button>
              </div>
            </Sheet>
          )}
          {report && <ReportSheet name={session.peer_alias} onSend={sendReport} onClose={() => setReport(null)} />}
        </section>
      ) : (
        <div className="ch-pane-empty"><Icon name="ghost" size={34} /><b>Find a buddy</b><small>Press “Find a buddy” to meet someone new.</small></div>
      )}
    </div>
  )
}
