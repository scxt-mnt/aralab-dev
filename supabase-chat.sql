-- AraLab chat (v93; block + report in v94; report notifications in v95; message requests + blind chat in v97; replies + reactions + open blind matching in v98): direct messages between two students. No rooms, no groups.
-- Run this in the Supabase SQL Editor AFTER supabase-setup.sql. It is safe to re-run.
-- Try it on your separate TEST Supabase project first, not the live one.
--
-- What it adds
--   conversations : one row per pair of students (user_a < user_b keeps the pair unique)
--   messages      : text and/or a shared reviewer, with read_at ("Seen") and a soft delete
--   chat_open / chat_mark_read / chat_delete_message : the only ways the app changes a conversation
--   Row Level Security so only the two people in a conversation can read or write it
--   chat_blocks + chat_report / chat_resolve_report (v94): block a student, report a message, admins decide
--   Realtime on messages and message_reactions (one insert = one event for the people in the conversation)
--   v97: message requests (chat only opens straight away between students who follow each other; otherwise it is a request the other student accepts or declines)
--        and blind chat (anonymous one-to-one matching; the other student's identity is never sent to the app until both choose to reveal)
--   v98: replies (a quoted line is copied so it still reads right later) and one-emoji reactions, in direct and blind chats;
--        blind matching no longer asks for a gender — anybody can be matched with anybody

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_a uuid not null references public.profiles(user_id) on delete cascade,
  user_b uuid not null references public.profiles(user_id) on delete cascade,
  created_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  last_text text not null default '',
  last_sender uuid,
  check (user_a < user_b),
  unique (user_a, user_b)
);
create index if not exists conversations_a_idx on public.conversations (user_a, last_at desc);
create index if not exists conversations_b_idx on public.conversations (user_b, last_at desc);

-- v97: message requests. 'accepted' = normal chat (everything that existed before v97 stays accepted), 'request' = waiting for the other
-- student, 'declined' = the other student said no (the sender is never told; they just cannot send more).
alter table public.conversations add column if not exists status text not null default 'accepted';
alter table public.conversations add column if not exists requester uuid;
do $$ begin
  alter table public.conversations add constraint conversations_status_chk check (status in ('accepted', 'request', 'declined'));
exception when duplicate_object then null; end $$;

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null default auth.uid() references public.profiles(user_id) on delete cascade,
  recipient_id uuid not null references public.profiles(user_id) on delete cascade,
  body text not null default '' check (char_length(body) <= 2000),
  reviewer_id text,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  deleted_at timestamptz,
  check (sender_id <> recipient_id),
  check (deleted_at is not null or char_length(btrim(body)) > 0 or reviewer_id is not null)
);
create index if not exists messages_conv_idx on public.messages (conversation_id, created_at desc);
create index if not exists messages_unread_idx on public.messages (recipient_id) where read_at is null and deleted_at is null;

-- ===== v94: block + report =====
create table if not exists public.chat_blocks (
  blocker uuid not null references public.profiles(user_id) on delete cascade,
  blocked uuid not null references public.profiles(user_id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked), check (blocker <> blocked)
);
alter table public.chat_blocks enable row level security;
drop policy if exists "block read" on public.chat_blocks;
drop policy if exists "block add" on public.chat_blocks;
drop policy if exists "block remove" on public.chat_blocks;
create policy "block read"   on public.chat_blocks for select to authenticated using (blocker = auth.uid());
create policy "block add"    on public.chat_blocks for insert to authenticated with check (blocker = auth.uid());
create policy "block remove" on public.chat_blocks for delete to authenticated using (blocker = auth.uid());

-- v97: blocks made in the blind chat live in their OWN table with no read policy. If they went into chat_blocks, the student who blocked a
-- stranger could read that stranger's user id back from their own block list, which would break the anonymity.
create table if not exists public.blind_blocks (
  blocker uuid not null references public.profiles(user_id) on delete cascade,
  blocked uuid not null references public.profiles(user_id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked), check (blocker <> blocked)
);
alter table public.blind_blocks enable row level security;     -- no policies: only the functions read or write it

-- true when either student blocked the other (a student can only SEE their own blocks, this function sees both directions)
create or replace function public.chat_is_blocked(_a uuid, _b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.chat_blocks where (blocker = _a and blocked = _b) or (blocker = _b and blocked = _a))
      or exists (select 1 from public.blind_blocks where (blocker = _a and blocked = _b) or (blocker = _b and blocked = _a))
$$;
revoke all on function public.chat_is_blocked(uuid, uuid) from public, anon;
grant execute on function public.chat_is_blocked(uuid, uuid) to authenticated;

create table if not exists public.chat_reports (
  id uuid primary key default gen_random_uuid(),
  reporter uuid not null references public.profiles(user_id) on delete cascade,
  reported uuid not null references public.profiles(user_id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete set null,
  message_id uuid,
  reason text not null check (reason in ('spam', 'harassment', 'inappropriate', 'other')),
  context jsonb not null default '[]'::jsonb,      -- the reported message and up to 5 before it, saved at report time
  status text not null default 'open' check (status in ('open', 'dismissed', 'banned')),
  admin_note text not null default '',
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  unique (reporter, message_id)
);
create index if not exists chat_reports_open_idx on public.chat_reports (status, created_at desc);
alter table public.chat_reports enable row level security;
drop policy if exists "chat reports admin read" on public.chat_reports;
create policy "chat reports admin read" on public.chat_reports for select to authenticated using (public.is_admin());
-- no insert/update policies: reports are filed and decided only through the functions below

-- report a message that was sent TO me; admins only ever see that message and the few before it
create or replace function public.chat_report(_message uuid, _reason text) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); m public.messages; ctx jsonb;
begin
  if me is null then raise exception 'Not signed in'; end if;
  select * into m from public.messages where id = _message;
  if not found or m.recipient_id <> me then raise exception 'You can only report messages sent to you'; end if;
  if m.deleted_at is not null then raise exception 'That message was deleted'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('sender', x.sender_id, 'body', x.body, 'reviewer', x.reviewer_id, 'at', x.created_at) order by x.created_at), '[]'::jsonb)
    into ctx
    from (select * from public.messages where conversation_id = m.conversation_id and created_at <= m.created_at and deleted_at is null order by created_at desc limit 6) x;
  insert into public.chat_reports (reporter, reported, conversation_id, message_id, reason, context)
  values (me, m.sender_id, m.conversation_id, m.id, _reason, ctx)
  on conflict (reporter, message_id) do nothing;
  if found then   -- a NEW report: tell the admins (once per report)
    insert into public.notifications (user_id, kind, text, ref, actor_id)
    select a.user_id, 'task_chat_report', 'A chat message was reported. Review it in Moderation > Chat reports.', null, null
      from public.admins a join public.profiles p on p.user_id = a.user_id;
  end if;
end $$;

-- admin decides: 'dismiss' or 'ban' (the ban uses the same profiles.banned flag as the rest of AraLab)
create or replace function public.chat_resolve_report(_id uuid, _action text, _note text default '') returns void
language plpgsql security definer set search_path = public as $$
declare r public.chat_reports;
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  select * into r from public.chat_reports where id = _id and status = 'open';
  if not found then return; end if;
  if _action = 'ban' then
    update public.profiles set banned = true, ban_reason = coalesce(nullif(btrim(_note), ''), 'Harassment or misuse in chat') where user_id = r.reported;
    update public.chat_reports set status = 'banned', admin_note = coalesce(_note, ''), decided_at = now() where id = _id;
    insert into public.notifications (user_id, kind, text, ref, actor_id) values (r.reporter, 'chat_report', 'Thanks for your report. We reviewed it and took action.', null, null);
  elsif _action = 'dismiss' then
    update public.chat_reports set status = 'dismissed', admin_note = coalesce(_note, ''), decided_at = now() where id = _id;
    insert into public.notifications (user_id, kind, text, ref, actor_id) values (r.reporter, 'chat_report', 'Thanks for your report. We reviewed it and no action was needed.', null, null);
  else
    raise exception 'Unknown action';
  end if;
end $$;
revoke all on function public.chat_report(uuid, text), public.chat_resolve_report(uuid, text, text) from public, anon;
grant execute on function public.chat_report(uuid, text), public.chat_resolve_report(uuid, text, text) to authenticated;

alter table public.conversations enable row level security;
alter table public.messages enable row level security;

drop policy if exists "conv read" on public.conversations;
create policy "conv read" on public.conversations for select to authenticated
  using (user_a = auth.uid() or user_b = auth.uid());
-- no insert/update/delete policies on purpose: conversations change only through the functions below

drop policy if exists "msg read" on public.messages;
drop policy if exists "msg send" on public.messages;
create policy "msg read" on public.messages for select to authenticated
  using (sender_id = auth.uid() or recipient_id = auth.uid());
create policy "msg send" on public.messages for insert to authenticated
  with check (
    sender_id = auth.uid() and not public.is_banned() and not public.chat_is_blocked(sender_id, recipient_id)
    and exists (
      select 1 from public.conversations c
      where c.id = conversation_id
        and ((c.user_a = auth.uid() and c.user_b = recipient_id) or (c.user_b = auth.uid() and c.user_a = recipient_id))
    )
  );
-- no update/delete policies: reading and deleting go through the functions below

-- keep the inbox row fresh and stop floods (more than 30 messages a minute from one student)
create or replace function public.chat_before_send() returns trigger
language plpgsql security definer set search_path = public as $$
declare c public.conversations;
begin
  if (select count(*) from public.messages where sender_id = new.sender_id and created_at > now() - interval '1 minute') >= 30 then
    raise exception 'You are sending messages too fast. Wait a moment.';
  end if;
  -- v97 message requests: a chat is open when the students follow each other or the other student accepted
  select * into c from public.conversations where id = new.conversation_id;
  if c.status <> 'accepted' then
    if public.chat_is_mutual(new.sender_id, new.recipient_id) then
      update public.conversations set status = 'accepted' where id = c.id;
    elsif c.requester is distinct from new.sender_id then
      update public.conversations set status = 'accepted' where id = c.id;     -- the student who got the request answers it: that accepts it
    elsif c.status = 'declined' or exists (select 1 from public.messages where conversation_id = c.id and sender_id = new.sender_id) then
      raise exception 'Your message request is waiting. You can send more once they accept.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists chat_before_send on public.messages;
create trigger chat_before_send before insert on public.messages for each row execute function public.chat_before_send();

create or replace function public.chat_after_send() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.conversations
     set last_at = new.created_at,
         last_sender = new.sender_id,
         last_text = case when btrim(new.body) <> '' then left(new.body, 80) else 'Shared a reviewer' end
   where id = new.conversation_id;
  return new;
end $$;
drop trigger if exists chat_after_send on public.messages;
create trigger chat_after_send after insert on public.messages for each row execute function public.chat_after_send();

-- start (or reopen) a conversation with another student; returns the conversation id
create or replace function public.chat_open(_other uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); a uuid; b uuid; cid uuid;
begin
  if me is null then raise exception 'Not signed in'; end if;
  if _other is null or _other = me then raise exception 'Pick another student'; end if;
  if public.is_banned() then raise exception 'Your account cannot send messages'; end if;
  if public.chat_is_blocked(me, _other) then raise exception 'You cannot message this student.'; end if;
  if not exists (select 1 from public.profiles where user_id = _other) then raise exception 'That student does not exist'; end if;
  if me < _other then a := me; b := _other; else a := _other; b := me; end if;
  select id into cid from public.conversations where user_a = a and user_b = b;
  if cid is null then
    -- v97: students who follow each other chat straight away; anyone else starts a message request
    insert into public.conversations (user_a, user_b, status, requester)
    values (a, b, case when public.chat_is_mutual(me, _other) then 'accepted' else 'request' end, me)
    on conflict (user_a, user_b) do nothing;
    select id into cid from public.conversations where user_a = a and user_b = b;
  end if;
  return cid;
end $$;

-- mark everything sent to me in a conversation as read ("Seen" for the other person)
create or replace function public.chat_mark_read(_conv uuid) returns void
language sql security definer set search_path = public as $$
  update public.messages set read_at = now()
   where conversation_id = _conv and recipient_id = auth.uid() and read_at is null;
$$;

-- delete one of my own messages (the row stays, the text is wiped, the app shows "Message deleted")
create or replace function public.chat_delete_message(_id uuid) returns void
language sql security definer set search_path = public as $$
  update public.messages set body = '', reviewer_id = null, deleted_at = now()
   where id = _id and sender_id = auth.uid() and deleted_at is null;
$$;

revoke all on function public.chat_open(uuid), public.chat_mark_read(uuid), public.chat_delete_message(uuid) from public, anon;
grant execute on function public.chat_open(uuid), public.chat_mark_read(uuid), public.chat_delete_message(uuid) to authenticated;


-- =====================================================================
-- ===== v97: message requests ========================================
-- =====================================================================
-- true when both students follow each other
create or replace function public.chat_is_mutual(_a uuid, _b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.follows where follower = _a and followee = _b)
     and exists (select 1 from public.follows where follower = _b and followee = _a)
$$;

-- the student who GOT a request accepts or declines it (the sender is never told about a decline)
create or replace function public.chat_accept(_conv uuid) returns void
language sql security definer set search_path = public as $$
  update public.conversations set status = 'accepted'
   where id = _conv and status in ('request', 'declined') and requester is distinct from auth.uid() and (user_a = auth.uid() or user_b = auth.uid());
$$;
create or replace function public.chat_decline(_conv uuid) returns void
language sql security definer set search_path = public as $$
  update public.conversations set status = 'declined'
   where id = _conv and status = 'request' and requester is distinct from auth.uid() and (user_a = auth.uid() or user_b = auth.uid());
$$;
revoke all on function public.chat_is_mutual(uuid, uuid), public.chat_accept(uuid), public.chat_decline(uuid) from public, anon;
grant execute on function public.chat_is_mutual(uuid, uuid), public.chat_accept(uuid), public.chat_decline(uuid) to authenticated;

-- =====================================================================
-- ===== v97: blind chat ===============================================
-- =====================================================================
-- Anonymous one-to-one chat. A student presses Find, the server pairs them with another student who is looking, and each only sees a
-- nickname ("Blue Fox") until BOTH press Reveal. The app never receives the other student's user id: blind_sessions, blind_messages
-- and blind_queue have no read policies, everything goes through the functions below, which return "mine: true/false" instead of ids.
--   blind_prefs    : my identifier (female / male / prefer not to say) and who I want to meet (anyone / female / male), own row only
--   a match needs both sides to accept each other's identifier; blocked students and the last hour's partners are never matched again
create table if not exists public.blind_prefs (
  user_id uuid primary key references public.profiles(user_id) on delete cascade,
  identity text not null check (identity in ('female', 'male', 'private')),
  looking text not null default 'any' check (looking in ('any', 'female', 'male')),
  updated_at timestamptz not null default now()
);
alter table public.blind_prefs enable row level security;
drop policy if exists "blind prefs read" on public.blind_prefs;
drop policy if exists "blind prefs insert" on public.blind_prefs;
drop policy if exists "blind prefs update" on public.blind_prefs;
create policy "blind prefs read"   on public.blind_prefs for select to authenticated using (user_id = auth.uid());
create policy "blind prefs insert" on public.blind_prefs for insert to authenticated with check (user_id = auth.uid());
create policy "blind prefs update" on public.blind_prefs for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create table if not exists public.blind_queue (
  user_id uuid primary key references public.profiles(user_id) on delete cascade,
  identity text not null, looking text not null,
  queued_at timestamptz not null default now(),
  pinged_at timestamptz not null default now()
);
alter table public.blind_queue enable row level security;      -- no policies: only the functions below touch it

create table if not exists public.blind_sessions (
  id uuid primary key default gen_random_uuid(),
  user_a uuid not null references public.profiles(user_id) on delete cascade,
  user_b uuid not null references public.profiles(user_id) on delete cascade,
  alias_a text not null, alias_b text not null,
  identity_a text not null, identity_b text not null,
  created_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  ended_at timestamptz, ended_by uuid,
  reveal_a boolean not null default false, reveal_b boolean not null default false,
  revealed_at timestamptz,
  check (user_a <> user_b)
);
create index if not exists blind_sessions_a_idx on public.blind_sessions (user_a) where ended_at is null;
create index if not exists blind_sessions_b_idx on public.blind_sessions (user_b) where ended_at is null;
alter table public.blind_sessions enable row level security;   -- no policies

create table if not exists public.blind_messages (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.blind_sessions(id) on delete cascade,
  sender_id uuid not null references public.profiles(user_id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists blind_messages_idx on public.blind_messages (session_id, created_at);
alter table public.blind_messages enable row level security;   -- no policies

-- a blind report is a normal chat report (admins see it in Moderation > Chat reports); it just points at a blind session instead of a conversation
alter table public.chat_reports add column if not exists blind_session_id uuid;

create or replace function public.blind_alias() returns text
language sql volatile set search_path = public as $$
  select (array['Blue','Red','Green','Golden','Silver','Quiet','Brave','Sunny','Misty','Lucky','Gentle','Swift','Cosmic','Cozy','Witty','Calm'])[1 + floor(random() * 16)::int]
      || ' ' ||
         (array['Fox','Owl','Panda','Otter','Tiger','Koala','Falcon','Turtle','Dolphin','Rabbit','Lynx','Heron','Tamaraw','Maya','Eagle','Gecko'])[1 + floor(random() * 16)::int]
$$;

-- what one student may know about a session: nicknames, the other side's identifier chip, reveal state. Never a user id.
create or replace function public.blind_view(s public.blind_sessions, me uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', s.id,
    'me_alias',      case when s.user_a = me then s.alias_a else s.alias_b end,
    'peer_alias',    case when s.user_a = me then s.alias_b else s.alias_a end,
    'peer_identity', case when s.user_a = me then s.identity_b else s.identity_a end,
    'i_revealed',    case when s.user_a = me then s.reveal_a else s.reveal_b end,
    'peer_revealed', case when s.user_a = me then s.reveal_b else s.reveal_a end,
    'revealed', s.revealed_at is not null,
    'ended', s.ended_at is not null,
    'created_at', s.created_at)
$$;

-- Find a peer. Safe to call again and again while waiting (the app calls it every 3 seconds): it returns my session as soon as there is one,
-- or null while I am waiting in the queue.
create or replace function public.blind_find() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); p public.blind_prefs; s public.blind_sessions; c public.blind_queue; aa text; bb text;
begin
  if me is null then raise exception 'Not signed in'; end if;
  if public.is_banned() then raise exception 'Your account cannot use blind chat'; end if;
  perform pg_advisory_xact_lock(hashtext('aralab_blind_find'));      -- one match at a time: nobody can be paired twice
  update public.blind_sessions set ended_at = now() where ended_at is null and (user_a = me or user_b = me) and last_at < now() - interval '2 hours';
  delete from public.blind_queue where pinged_at < now() - interval '1 minute';
  select * into s from public.blind_sessions where ended_at is null and (user_a = me or user_b = me) limit 1;
  if found then
    delete from public.blind_queue where user_id = me;
    return public.blind_view(s, me);
  end if;
  select * into p from public.blind_prefs where user_id = me;
  if not found then raise exception 'Choose your identifier first'; end if;
  select q.* into c from public.blind_queue q
   where q.user_id <> me
     and q.pinged_at > now() - interval '12 seconds'
     and (p.looking = 'any' or p.looking = q.identity)
     and (q.looking = 'any' or q.looking = p.identity)
     and not public.chat_is_blocked(me, q.user_id)
     and not exists (select 1 from public.blind_sessions x
                      where ((x.user_a = me and x.user_b = q.user_id) or (x.user_a = q.user_id and x.user_b = me)) and x.created_at > now() - interval '1 hour')
     and not exists (select 1 from public.blind_sessions y where y.ended_at is null and (y.user_a = q.user_id or y.user_b = q.user_id))
   order by q.queued_at
   limit 1;
  if found then
    aa := public.blind_alias(); bb := public.blind_alias();
    while bb = aa loop bb := public.blind_alias(); end loop;
    insert into public.blind_sessions (user_a, user_b, alias_a, alias_b, identity_a, identity_b)
    values (me, c.user_id, aa, bb, p.identity, c.identity) returning * into s;
    delete from public.blind_queue where user_id in (me, c.user_id);
    return public.blind_view(s, me);
  end if;
  insert into public.blind_queue (user_id, identity, looking) values (me, p.identity, p.looking)
  on conflict (user_id) do update set pinged_at = now(), identity = excluded.identity, looking = excluded.looking;
  return null;
end $$;

create or replace function public.blind_cancel() returns void
language sql security definer set search_path = public as $$
  delete from public.blind_queue where user_id = auth.uid();
$$;

-- my chat that is still going (to pick it up again after a refresh), or null
create or replace function public.blind_mine() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); s public.blind_sessions;
begin
  if me is null then return null; end if;
  select * into s from public.blind_sessions where ended_at is null and (user_a = me or user_b = me) and last_at >= now() - interval '2 hours' limit 1;
  if not found then return null; end if;
  return public.blind_view(s, me);
end $$;

-- one session by id (also after it ended: that is how the app finds out the other student left)
create or replace function public.blind_session(_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); s public.blind_sessions;
begin
  select * into s from public.blind_sessions x where x.id = _id and (x.user_a = me or x.user_b = me);
  if not found then return null; end if;
  return public.blind_view(s, me);
end $$;

create or replace function public.blind_messages_get(_session uuid, _after timestamptz default null)
returns table (id uuid, mine boolean, body text, created_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if not exists (select 1 from public.blind_sessions s where s.id = _session and (s.user_a = me or s.user_b = me)) then raise exception 'This is not your chat'; end if;
  return query select m.id, m.sender_id = me, m.body, m.created_at from public.blind_messages m
    where m.session_id = _session and (_after is null or m.created_at > _after) order by m.created_at limit 200;
end $$;

create or replace function public.blind_send(_session uuid, _body text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); s public.blind_sessions; peer uuid; t text := btrim(coalesce(_body, '')); m public.blind_messages;
begin
  if me is null then raise exception 'Not signed in'; end if;
  if public.is_banned() then raise exception 'Your account cannot send messages'; end if;
  select * into s from public.blind_sessions x where x.id = _session and (x.user_a = me or x.user_b = me);
  if not found then raise exception 'This is not your chat'; end if;
  if s.ended_at is not null then raise exception 'This chat has ended'; end if;
  peer := case when s.user_a = me then s.user_b else s.user_a end;
  if public.chat_is_blocked(me, peer) then raise exception 'This chat has ended'; end if;
  if t = '' then raise exception 'Write something first'; end if;
  if char_length(t) > 1000 then raise exception 'That message is too long'; end if;
  if (select count(*) from public.blind_messages x where x.sender_id = me and x.created_at > now() - interval '1 minute') >= 20 then
    raise exception 'You are sending messages too fast. Wait a moment.';
  end if;
  insert into public.blind_messages (session_id, sender_id, body) values (_session, me, t) returning * into m;
  update public.blind_sessions set last_at = m.created_at where id = _session;
  return jsonb_build_object('id', m.id, 'mine', true, 'body', m.body, 'created_at', m.created_at);
end $$;

create or replace function public.blind_end(_session uuid) returns void
language sql security definer set search_path = public as $$
  update public.blind_sessions set ended_at = now(), ended_by = auth.uid()
   where id = _session and ended_at is null and (user_a = auth.uid() or user_b = auth.uid());
$$;

-- Reveal: both students have to press it. Until then neither learns who the other is.
create or replace function public.blind_reveal(_session uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); s public.blind_sessions;
begin
  select * into s from public.blind_sessions x where x.id = _session and (x.user_a = me or x.user_b = me);
  if not found then raise exception 'This is not your chat'; end if;
  if s.ended_at is not null then raise exception 'This chat has ended'; end if;
  if s.user_a = me then update public.blind_sessions set reveal_a = true where id = _session; else update public.blind_sessions set reveal_b = true where id = _session; end if;
  update public.blind_sessions set revealed_at = now() where id = _session and reveal_a and reveal_b and revealed_at is null;
  select * into s from public.blind_sessions where id = _session;
  return public.blind_view(s, me);
end $$;

-- the other student's id, only after BOTH revealed (this is the one place an id is ever given out)
create or replace function public.blind_peer(_session uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); s public.blind_sessions;
begin
  select * into s from public.blind_sessions x where x.id = _session and (x.user_a = me or x.user_b = me);
  if not found or s.revealed_at is null then return null; end if;
  return case when s.user_a = me then s.user_b else s.user_a end;
end $$;

-- block the other student (they never appear in my blind chats again, and cannot message me); ends the chat. Stored in blind_blocks, not chat_blocks (see above).
create or replace function public.blind_block(_session uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); s public.blind_sessions; peer uuid;
begin
  select * into s from public.blind_sessions x where x.id = _session and (x.user_a = me or x.user_b = me);
  if not found then return; end if;
  peer := case when s.user_a = me then s.user_b else s.user_a end;
  insert into public.blind_blocks (blocker, blocked) values (me, peer) on conflict do nothing;
  update public.blind_sessions set ended_at = coalesce(ended_at, now()), ended_by = coalesce(ended_by, me) where id = _session;
end $$;

-- report a message the other student sent me; admins see it in Moderation > Chat reports with the few messages before it (and the real ids, which only admins can read)
create or replace function public.blind_report(_message uuid, _reason text, _block boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); m public.blind_messages; s public.blind_sessions; ctx jsonb;
begin
  if me is null then raise exception 'Not signed in'; end if;
  select * into m from public.blind_messages where id = _message;
  if not found then raise exception 'That message does not exist'; end if;
  select * into s from public.blind_sessions x where x.id = m.session_id and (x.user_a = me or x.user_b = me);
  if not found or m.sender_id = me then raise exception 'You can only report messages sent to you'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('sender', x.sender_id, 'body', x.body, 'reviewer', null, 'at', x.created_at) order by x.created_at), '[]'::jsonb)
    into ctx from (select * from public.blind_messages where session_id = m.session_id and created_at <= m.created_at order by created_at desc limit 6) x;
  insert into public.chat_reports (reporter, reported, conversation_id, message_id, reason, context, blind_session_id)
  values (me, m.sender_id, null, m.id, _reason, ctx, s.id)
  on conflict (reporter, message_id) do nothing;
  if found then
    insert into public.notifications (user_id, kind, text, ref, actor_id)
    select a.user_id, 'task_chat_report', 'A chat message was reported. Review it in Moderation > Chat reports.', null, null
      from public.admins a join public.profiles p on p.user_id = a.user_id;
  end if;
  if _block then perform public.blind_block(s.id); end if;
end $$;

revoke all on function public.blind_find(), public.blind_cancel(), public.blind_mine(), public.blind_session(uuid), public.blind_messages_get(uuid, timestamptz),
  public.blind_send(uuid, text), public.blind_end(uuid), public.blind_reveal(uuid), public.blind_peer(uuid), public.blind_block(uuid), public.blind_report(uuid, text, boolean) from public, anon;
grant execute on function public.blind_find(), public.blind_cancel(), public.blind_mine(), public.blind_session(uuid), public.blind_messages_get(uuid, timestamptz),
  public.blind_send(uuid, text), public.blind_end(uuid), public.blind_reveal(uuid), public.blind_peer(uuid), public.blind_block(uuid), public.blind_report(uuid, text, boolean) to authenticated;
revoke all on function public.blind_view(public.blind_sessions, uuid), public.blind_alias() from public, anon, authenticated;

do $$ begin alter publication supabase_realtime add table public.messages; exception when others then null; end $$;

-- =====================================================================
-- ===== v98: replies, reactions, and open (anyone-with-anyone) blind chat
-- =====================================================================
-- (1) Replies: a message can quote an earlier one. The quoted line is copied (reply_preview) so it still reads right when the original
--     is older than the loaded page. The before-insert trigger fills the copy from the real row, so nobody can fake a quote.
-- (2) Reactions: one emoji per student per message (the quick row: 👍 ❤️ 😂 😮 😢 😡). Tapping the same emoji again removes it.
-- (3) Blind chat has no identifier any more: every student can be matched with every other student. Old blind_prefs rows are left alone
--     but nothing reads or writes them now. The anonymous chat also gets replies + reactions.

alter table public.messages add column if not exists reply_to uuid references public.messages(id) on delete set null;
alter table public.messages add column if not exists reply_preview text;
alter table public.messages add column if not exists reply_sender uuid references public.profiles(user_id) on delete set null;

-- v98: re-create the send trigger with the quote rules. (It also still enforces v97 message requests and the rate limit.)
create or replace function public.chat_before_send() returns trigger
language plpgsql security definer set search_path = public as $$
declare c public.conversations; r public.messages;
begin
  if (select count(*) from public.messages where sender_id = new.sender_id and created_at > now() - interval '1 minute') >= 30 then
    raise exception 'You are sending messages too fast. Wait a moment.';
  end if;
  -- v98 replies: the quoted message must be in the same conversation; keep our own copy of its text and author
  if new.reply_to is not null then
    select * into r from public.messages where id = new.reply_to and conversation_id = new.conversation_id;
    if not found then raise exception 'That message is not in this chat'; end if;
    new.reply_preview := left(coalesce(nullif(btrim(r.body), ''), 'Message'), 140);
    new.reply_sender := r.sender_id;
  else
    new.reply_preview := null;
    new.reply_sender := null;
  end if;
  -- v97 message requests: a chat is open when the students follow each other or the other student accepted
  select * into c from public.conversations where id = new.conversation_id;
  if c.status <> 'accepted' then
    if public.chat_is_mutual(new.sender_id, new.recipient_id) then
      update public.conversations set status = 'accepted' where id = c.id;
    elsif c.requester is distinct from new.sender_id then
      update public.conversations set status = 'accepted' where id = c.id;     -- the student who got the request answers it: that accepts it
    elsif c.status = 'declined' or exists (select 1 from public.messages where conversation_id = c.id and sender_id = new.sender_id) then
      raise exception 'Your message request is waiting. You can send more once they accept.';
    end if;
  end if;
  return new;
end $$;

create table if not exists public.message_reactions (
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  emoji text not null check (emoji in ('👍','❤️','😂','😮','😢','😡')),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id)
);
alter table public.message_reactions enable row level security;
alter table public.message_reactions replica identity full;    -- DELETE events carry message_id + user_id

drop policy if exists "mreact read" on public.message_reactions;
drop policy if exists "mreact add" on public.message_reactions;
drop policy if exists "mreact change" on public.message_reactions;
drop policy if exists "mreact remove" on public.message_reactions;
create policy "mreact read" on public.message_reactions for select to authenticated
  using (exists (select 1 from public.messages m
                  where m.id = message_id and (m.sender_id = auth.uid() or m.recipient_id = auth.uid())));
create policy "mreact add" on public.message_reactions for insert to authenticated
  with check (user_id = auth.uid() and exists (select 1 from public.messages m
                where m.id = message_id and m.deleted_at is null and (m.sender_id = auth.uid() or m.recipient_id = auth.uid())));
create policy "mreact change" on public.message_reactions for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "mreact remove" on public.message_reactions for delete to authenticated
  using (user_id = auth.uid());

do $$ begin alter publication supabase_realtime add table public.message_reactions; exception when others then null; end $$;

-- ----- blind chat: open to everyone -------------------------------------------------
alter table public.blind_messages add column if not exists reply_to uuid references public.blind_messages(id) on delete set null;
alter table public.blind_messages add column if not exists reply_mine boolean;   -- was the quoted message written by the reply's author?
alter table public.blind_messages add column if not exists reply_preview text;

create table if not exists public.blind_reactions (
  message_id uuid not null references public.blind_messages(id) on delete cascade,
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  emoji text not null check (emoji in ('👍','❤️','😂','😮','😢','😡')),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id)
);
alter table public.blind_reactions enable row level security;   -- no policies: only the functions below read or write it

-- Find a peer. No identifier or preference is needed: anybody can be matched with anybody.
-- Old blind_prefs rows are ignored. Safe to call every few seconds while waiting; returns my session or null.
create or replace function public.blind_find() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); s public.blind_sessions; c public.blind_queue; aa text; bb text;
begin
  if me is null then raise exception 'Not signed in'; end if;
  if public.is_banned() then raise exception 'Your account cannot use blind chat'; end if;
  perform pg_advisory_xact_lock(hashtext('aralab_blind_find'));      -- one match at a time: nobody can be paired twice
  update public.blind_sessions set ended_at = now() where ended_at is null and (user_a = me or user_b = me) and last_at < now() - interval '2 hours';
  delete from public.blind_queue where pinged_at < now() - interval '1 minute';
  select * into s from public.blind_sessions where ended_at is null and (user_a = me or user_b = me) limit 1;
  if found then
    delete from public.blind_queue where user_id = me;
    return public.blind_view(s, me);
  end if;
  -- v98: no gender / "who to meet" filter. Any waiting student is a possible buddy. (10-minute cooldown so a small, new community
  -- can still meet again soon; it only stops the exact same pair being rematched instantly.)
  select q.* into c from public.blind_queue q
   where q.user_id <> me
     and q.pinged_at > now() - interval '12 seconds'
     and not public.chat_is_blocked(me, q.user_id)
     and not exists (select 1 from public.blind_sessions x
                      where ((x.user_a = me and x.user_b = q.user_id) or (x.user_a = q.user_id and x.user_b = me)) and x.created_at > now() - interval '10 minutes')
     and not exists (select 1 from public.blind_sessions y where y.ended_at is null and (y.user_a = q.user_id or y.user_b = q.user_id))
   order by q.queued_at
   limit 1;
  if found then
    aa := public.blind_alias(); bb := public.blind_alias();
    while bb = aa loop bb := public.blind_alias(); end loop;
    insert into public.blind_sessions (user_a, user_b, alias_a, alias_b, identity_a, identity_b)
    values (me, c.user_id, aa, bb, 'any', 'any') returning * into s;
    delete from public.blind_queue where user_id in (me, c.user_id);
    return public.blind_view(s, me);
  end if;
  insert into public.blind_queue (user_id, identity, looking) values (me, 'any', 'any')
  on conflict (user_id) do update set pinged_at = now();
  return null;
end $$;

-- the anonymous message list: no ids of people, just "mine" and the reply snapshot from the viewer's point of view
drop function if exists public.blind_messages_get(uuid, timestamptz);
create or replace function public.blind_messages_get(_session uuid, _after timestamptz default null)
returns table (id uuid, mine boolean, body text, created_at timestamptz, reply_to uuid, reply_mine boolean, reply_preview text)
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if not exists (select 1 from public.blind_sessions s where s.id = _session and (s.user_a = me or s.user_b = me)) then raise exception 'This is not your chat'; end if;
  return query
    select m.id, m.sender_id = me, m.body, m.created_at, m.reply_to,
           case when m.reply_to is null then null
                when m.sender_id = me then m.reply_mine
                else not m.reply_mine end,
           m.reply_preview
      from public.blind_messages m
     where m.session_id = _session and (_after is null or m.created_at > _after)
     order by m.created_at limit 200;
end $$;

drop function if exists public.blind_send(uuid, text);
create or replace function public.blind_send(_session uuid, _body text, _reply uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); s public.blind_sessions; peer uuid; t text := btrim(coalesce(_body, ''));
        m public.blind_messages; r public.blind_messages; rm boolean; rp text;
begin
  if me is null then raise exception 'Not signed in'; end if;
  if public.is_banned() then raise exception 'Your account cannot send messages'; end if;
  select * into s from public.blind_sessions x where x.id = _session and (x.user_a = me or x.user_b = me);
  if not found then raise exception 'This is not your chat'; end if;
  if s.ended_at is not null then raise exception 'This chat has ended'; end if;
  peer := case when s.user_a = me then s.user_b else s.user_a end;
  if public.chat_is_blocked(me, peer) then raise exception 'This chat has ended'; end if;
  if t = '' then raise exception 'Write something first'; end if;
  if char_length(t) > 1000 then raise exception 'That message is too long'; end if;
  if (select count(*) from public.blind_messages x where x.sender_id = me and x.created_at > now() - interval '1 minute') >= 20 then
    raise exception 'You are sending messages too fast. Wait a moment.';
  end if;
  if _reply is not null then
    select * into r from public.blind_messages where id = _reply and session_id = _session;
    if not found then raise exception 'That message is not in this chat'; end if;
    rm := r.sender_id = me;
    rp := left(coalesce(nullif(btrim(r.body), ''), 'Message'), 140);
  end if;
  insert into public.blind_messages (session_id, sender_id, body, reply_to, reply_mine, reply_preview)
  values (_session, me, t, _reply, rm, rp) returning * into m;
  update public.blind_sessions set last_at = m.created_at where id = _session;
  return jsonb_build_object('id', m.id, 'mine', true, 'body', m.body, 'created_at', m.created_at,
                            'reply_to', m.reply_to, 'reply_mine', m.reply_mine, 'reply_preview', m.reply_preview);
end $$;

-- reactions in the anonymous chat: same toggle + one-per-student rule, but the app only learns "mine: true/false"
create or replace function public.blind_react(_message uuid, _emoji text) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); m public.blind_messages; s public.blind_sessions; cur text;
begin
  if me is null then raise exception 'Not signed in'; end if;
  if _emoji not in ('👍','❤️','😂','😮','😢','😡') then raise exception 'Unknown reaction'; end if;
  select * into m from public.blind_messages where id = _message;
  if not found then raise exception 'That message does not exist'; end if;
  select * into s from public.blind_sessions x where x.id = m.session_id and (x.user_a = me or x.user_b = me);
  if not found then raise exception 'This is not your chat'; end if;
  if s.ended_at is not null then raise exception 'This chat has ended'; end if;
  select emoji into cur from public.blind_reactions where message_id = _message and user_id = me;
  if cur is not distinct from _emoji then
    delete from public.blind_reactions where message_id = _message and user_id = me;
  else
    insert into public.blind_reactions (message_id, user_id, emoji) values (_message, me, _emoji)
    on conflict (message_id, user_id) do update set emoji = excluded.emoji, created_at = now();
  end if;
end $$;

create or replace function public.blind_reactions_get(_session uuid)
returns table (message_id uuid, emoji text, mine boolean)
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if not exists (select 1 from public.blind_sessions s where s.id = _session and (s.user_a = me or s.user_b = me)) then raise exception 'This is not your chat'; end if;
  return query
    select r.message_id, r.emoji, r.user_id = me
      from public.blind_reactions r join public.blind_messages m on m.id = r.message_id
     where m.session_id = _session
     order by r.created_at;
end $$;

revoke all on function public.blind_messages_get(uuid, timestamptz), public.blind_send(uuid, text, uuid),
  public.blind_react(uuid, text), public.blind_reactions_get(uuid) from public, anon;
grant execute on function public.blind_messages_get(uuid, timestamptz), public.blind_send(uuid, text, uuid),
  public.blind_react(uuid, text), public.blind_reactions_get(uuid) to authenticated;

-- =====================================================================
-- ===== v98: "Delivered" comes before "Seen" ==========================
-- =====================================================================
-- A message is "Seen" when the other student opens the chat (read_at). It is "Delivered" when their app has received it but they have
-- not opened the chat yet. The app marks everything delivered on start, and each new message when it arrives.
alter table public.messages add column if not exists delivered_at timestamptz;

create or replace function public.chat_mark_read(_conv uuid) returns void
language sql security definer set search_path = public as $$
  update public.messages
     set delivered_at = coalesce(delivered_at, now()), read_at = now()
   where conversation_id = _conv and recipient_id = auth.uid() and read_at is null;
$$;

create or replace function public.chat_mark_delivered(_conv uuid) returns void
language sql security definer set search_path = public as $$
  update public.messages set delivered_at = now()
   where conversation_id = _conv and recipient_id = auth.uid() and delivered_at is null;
$$;

create or replace function public.chat_mark_delivered_all() returns void
language sql security definer set search_path = public as $$
  update public.messages set delivered_at = now()
   where recipient_id = auth.uid() and delivered_at is null;
$$;

revoke all on function public.chat_mark_delivered(uuid), public.chat_mark_delivered_all() from public, anon;
grant execute on function public.chat_mark_delivered(uuid), public.chat_mark_delivered_all() to authenticated;

-- =====================================================================
-- ===== v98: delete a chat from your inbox ============================
-- =====================================================================
-- Like Messenger: "Delete chat" hides the conversation for YOU only. The other student still has it. A new message (either side)
-- brings it back for both. Nothing is permanently erased, so reports and moderation still work.
alter table public.conversations add column if not exists hidden_a_at timestamptz;
alter table public.conversations add column if not exists hidden_b_at timestamptz;

create or replace function public.chat_after_send() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.conversations
     set last_at = new.created_at,
         last_sender = new.sender_id,
         last_text = case when btrim(new.body) <> '' then left(new.body, 80) else 'Shared a reviewer' end,
         hidden_a_at = null, hidden_b_at = null          -- v98: a new message brings a deleted chat back
   where id = new.conversation_id;
  return new;
end $$;

create or replace function public.chat_open(_other uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); a uuid; b uuid; cid uuid;
begin
  if me is null then raise exception 'Not signed in'; end if;
  if _other is null or _other = me then raise exception 'Pick another student'; end if;
  if public.is_banned() then raise exception 'Your account cannot send messages'; end if;
  if public.chat_is_blocked(me, _other) then raise exception 'You cannot message this student.'; end if;
  if not exists (select 1 from public.profiles where user_id = _other) then raise exception 'That student does not exist'; end if;
  if me < _other then a := me; b := _other; else a := _other; b := me; end if;
  select id into cid from public.conversations where user_a = a and user_b = b;
  if cid is null then
    -- v97: students who follow each other chat straight away; anyone else starts a message request
    insert into public.conversations (user_a, user_b, status, requester)
    values (a, b, case when public.chat_is_mutual(me, _other) then 'accepted' else 'request' end, me)
    on conflict (user_a, user_b) do nothing;
    select id into cid from public.conversations where user_a = a and user_b = b;
  end if;
  -- v98: opening a chat you deleted brings it back to your inbox
  update public.conversations
     set hidden_a_at = case when user_a = me then null else hidden_a_at end,
         hidden_b_at = case when user_b = me then null else hidden_b_at end
   where id = cid;
  return cid;
end $$;

create or replace function public.chat_delete_conversation(_conv uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); c public.conversations;
begin
  if me is null then raise exception 'Not signed in'; end if;
  select * into c from public.conversations where id = _conv and (user_a = me or user_b = me);
  if not found then return; end if;
  if c.user_a = me then
    update public.conversations set hidden_a_at = now() where id = _conv;
  else
    update public.conversations set hidden_b_at = now() where id = _conv;
  end if;
end $$;

revoke all on function public.chat_delete_conversation(uuid) from public, anon;
grant execute on function public.chat_delete_conversation(uuid) to authenticated;
