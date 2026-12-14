import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { Send, Search, MessageCircle, ArrowLeft, Smile, X, Users, Info, CheckCheck, Check } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { useChat } from '../context/ChatContext';
import { useFormat, formatInstantTime } from '../utils/datetime';
import './chat/Chat.css';
import { MediaBubble, VoiceBubble, FileBubble, useRecorder, AttachMenu, PendingFile, Lightbox, EmojiPanel, GifPicker, StickerBubble, Paperclip, Mic, Trash2 } from './chat/ChatParts';

/* ─────────────────────────────────────────────────────────────────────────
 *  Chat — like any workplace messenger: pick anyone in the company and
 *  start typing. No connection requests.
 *    left   search · All / Unread · conversations · everyone else (People)
 *    right  header (presence, role) · messages by day · composer
 * ──────────────────────────────────────────────────────────────────────── */

const fmtTime = (iso, timeFormat) => formatInstantTime(iso, timeFormat);
const fmtDay = (iso) => {
  if (!iso) return '';
  const d = new Date(iso); const today = new Date(); const yest = new Date(); yest.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yest.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
};
const fmtListTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso); const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const diff = (now - d) / 864e5;
  return diff < 7 ? d.toLocaleDateString('en-GB', { weekday: 'short' }) : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};
const nameOf = (p) => `${p?.firstName || ''} ${p?.lastName || ''}`.trim();
const TONES = ['#4b3ca8', '#2f8f4e', '#1b7fa6', '#c26a12', '#c23b5a', '#6a48c9', '#2563c9', '#5d7d17'];
const toneOf = (id) => TONES[[...String(id || '')].reduce((a, c) => a + c.charCodeAt(0), 0) % TONES.length];

function Avatar({ person, online, size = 40 }) {
  const initials = nameOf(person).split(' ').map(p => p[0]).slice(0, 2).join('').toUpperCase();
  return (
    <span className="ch-av" style={{ width: size, height: size, '--c': toneOf(person?.id) }}>
      {person?.photoUrl ? <img src={person.photoUrl} alt="" /> : <span style={{ fontSize: Math.max(11, size * 0.36) }}>{initials || '?'}</span>}
      {online !== undefined && <i className={online ? 'is-on' : ''} />}
    </span>
  );
}

export default function Chat() {
  const { user } = useAuth();
  const { timeFormat } = useFormat();
  const navigate = useNavigate();
  const {
    wsState, contacts, messagesByPeer, loadMessages, sendMessage, sendAttachment, searchGifs, sendGif, markRead, sendTyping,
    presence, typing, searchEmployees, listPeople, getPerson,
  } = useChat();

  const [params, setParams] = useSearchParams();
  const urlPeer = params.get('user');
  const [activePeer, setActivePeer] = useState(null);
  const [draft, setDraft] = useState('');
  const [q, setQ] = useState('');
  const [tab, setTab] = useState('all');
  const [people, setPeople] = useState(null);
  const [results, setResults] = useState(null);
  const [showEmoji, setShowEmoji] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);
  const [showAttach, setShowAttach] = useState(false);
  const [showGif, setShowGif] = useState(false);
  const [pending, setPending] = useState(null);       // File waiting to be sent
  const [uploading, setUploading] = useState(null);   // 0..1 progress
  const [lightbox, setLightbox] = useState(null);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef(null);
  const rec = useRecorder();
  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const typingT = useRef(null);

  useEffect(() => { listPeople().then(setPeople).catch(() => setPeople([])); }, [listPeople]);

  // /chat?user=:id opens that person straight away.
  useEffect(() => {
    if (!urlPeer || activePeer?.id === urlPeer) return;
    const known = contacts.accepted.find(c => c.id === urlPeer) || (people || []).find(p => p.id === urlPeer);
    if (known) { setActivePeer(known); return; }
    getPerson(urlPeer).then(p => { if (p) setActivePeer(p); }).catch(() => {});
  }, [urlPeer, contacts.accepted, people]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!activePeer) return;
    setLoadingThread(true);
    loadMessages(activePeer.id).catch(() => {}).finally(() => setLoadingThread(false));
    markRead(activePeer.id);
    setParams({ user: activePeer.id }, { replace: true });
    setTimeout(() => inputRef.current?.focus(), 50);
  }, [activePeer?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const messages = activePeer ? (messagesByPeer[activePeer.id] || []) : [];
  useEffect(() => { const el = scrollRef.current; if (el) el.scrollTop = el.scrollHeight; }, [messages.length, activePeer?.id]);

  useEffect(() => {
    const s = q.trim();
    if (!s) { setResults(null); return undefined; }
    const t = setTimeout(() => { searchEmployees(s).then(setResults).catch(() => setResults([])); }, 200);
    return () => clearTimeout(t);
  }, [q, searchEmployees]);

  const grouped = useMemo(() => {
    const out = []; let last = '';
    messages.forEach((m, i) => {
      const day = fmtDay(m.createdAt);
      if (day !== last) { out.push({ sep: day, key: `s-${day}-${m.id}` }); last = day; }
      const prev = messages[i - 1], next = messages[i + 1];
      const first = !prev || prev.senderId !== m.senderId || fmtDay(prev.createdAt) !== day;
      const lastInRun = !next || next.senderId !== m.senderId || fmtDay(next.createdAt) !== day;
      out.push({ m, first, lastInRun, key: m.id });
    });
    return out;
  }, [messages]);

  const insertEmoji = (e) => {
    const el = inputRef.current;
    const at = el ? el.selectionStart ?? draft.length : draft.length;
    const end = el ? el.selectionEnd ?? at : at;
    setDraft(d => d.slice(0, at) + e + d.slice(end));
    requestAnimationFrame(() => { if (el) { el.focus(); el.setSelectionRange(at + e.length, at + e.length); } });
  };
  const onGif = async (g) => {
    try { await sendGif(activePeer.id, g.id); }
    catch (err) { toast.error(err.response?.data?.message || 'GIF failed to send'); throw err; }
  };
  const closePickers = (keep) => { if (keep !== 'attach') setShowAttach(false); if (keep !== 'emoji') setShowEmoji(false); if (keep !== 'gif') setShowGif(false); };
  const pickFile = (accept) => { setShowAttach(false); if (fileRef.current) { fileRef.current.accept = accept; fileRef.current.click(); } };
  const takeFile = (f) => {
    if (!f) return;
    if (f.size > 20 * 1024 * 1024) { toast.error('That file is over 20 MB'); return; }
    setPending(f); setTimeout(() => inputRef.current?.focus(), 30);
  };
  const upload = async (file, opts = {}) => {
    setUploading(0);
    try { await sendAttachment(activePeer.id, file, { ...opts, onProgress: setUploading }); }
    catch (err) { toast.error(err.response?.data?.message || 'Could not send that file'); }
    finally { setUploading(null); }
  };
  const sendVoice = async () => {
    const r = await rec.stop();
    if (!r || r.dur < 0.6) { toast('Hold on — that was too short to send', { icon: '🎤' }); return; }
    const ext = (r.blob.type.split('/')[1] || 'webm').split(';')[0];
    upload(new File([r.blob], `voice-${Date.now()}.${ext}`, { type: r.blob.type }), { kind: 'voice', duration: Math.round(r.dur * 10) / 10 });
  };
  const startVoice = async () => {
    try { await rec.start(); } catch { toast.error('Microphone access is blocked. Allow it in your browser to record.'); }
  };

  const send = (e) => {
    e?.preventDefault?.();
    if (activePeer && pending) {
      const f = pending, cap = draft.trim(); setPending(null); setDraft(''); upload(f, { caption: cap }); return;
    }
    if (!activePeer || !draft.trim()) return;
    const text = draft; setDraft(''); setShowEmoji(false);
    sendTyping(activePeer.id, false);
    sendMessage(activePeer.id, text).catch((err) => {
      setDraft(text);
      toast.error(err.response?.data?.message || 'Message failed to send');
    });
  };
  const onDraft = (e) => {
    setDraft(e.target.value);
    if (!activePeer) return;
    sendTyping(activePeer.id, true);
    clearTimeout(typingT.current);
    typingT.current = setTimeout(() => sendTyping(activePeer.id, false), 2500);
  };
  const onKey = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } };

  const convIds = new Set(contacts.accepted.map(c => c.id));
  const convs = contacts.accepted.filter(c => tab === 'unread' ? c.unreadCount > 0 : true);
  const others = (people || []).filter(p => !convIds.has(p.id));
  const unread = contacts.accepted.reduce((n, c) => n + (c.unreadCount || 0), 0);
  const open = (p) => { setActivePeer(p); setQ(''); };

  const Row = ({ p, conv }) => {
    const on = activePeer?.id === p.id;
    const live = presence[p.id] ?? p.online;
    return (
      <button onClick={() => open(p)} className={`ch-row ${on ? 'is-on' : ''}`}>
        <Avatar person={p} online={!!live} size={34} />
        <span className="min-w-0 flex-1 text-left">
          <span className="ch-row-top"><b>{nameOf(p)}</b>{conv && p.lastMessageAt && <em>{fmtListTime(p.lastMessageAt)}</em>}</span>
          <span className="ch-row-sub">
            {typing[p.id] ? <span className="ch-typing-txt">typing…</span>
              : conv ? (p.lastMessage || <span className="opacity-70">Say hello 👋</span>)
              : (p.designation || p.department || 'Colleague')}
          </span>
        </span>
        {conv && p.unreadCount > 0 && !on && <span className="ch-unread">{p.unreadCount}</span>}
      </button>
    );
  };

  return (
    <div className="ch-shell">
      {/* ── list ── */}
      <aside className={`ch-side ${activePeer ? 'hidden md:flex' : 'flex'}`}>
        <div className="ch-side-head">
          <div className="flex items-center gap-2">
            <h2>Messages</h2>
            <span className={`ch-live ch-live-${wsState}`}><i />{wsState === 'open' ? 'Live' : wsState === 'connecting' ? 'Connecting' : 'Offline'}</span>
          </div>
          <div className="ch-search">
            <Search size={15} />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search or start a new chat" aria-label="Search colleagues" />
            {q && <button onClick={() => setQ('')} aria-label="Clear search"><X size={13} /></button>}
          </div>
          {!q && (
            <div className="ch-tabs">
              <button onClick={() => setTab('all')} className={tab === 'all' ? 'is-on' : ''}>All</button>
              <button onClick={() => setTab('unread')} className={tab === 'unread' ? 'is-on' : ''}>Unread{unread ? <i>{unread}</i> : null}</button>
            </div>
          )}
        </div>

        <div className="ch-list">
          {results ? (
            <>
              <p className="ch-sec">{results.length ? 'People' : 'No one found'}</p>
              {results.map(p => <Row key={p.id} p={contacts.accepted.find(c => c.id === p.id) || p} conv={convIds.has(p.id)} />)}
            </>
          ) : (
            <>
              <p className="ch-sec">Chats</p>
              {convs.length === 0 && (
                <p className="ch-hint">{tab === 'unread' ? 'No unread messages.' : 'No chats yet — pick someone below to start.'}</p>
              )}
              {convs.map(c => <Row key={c.id} p={c} conv />)}
              {tab === 'all' && (
                <>
                  <p className="ch-sec flex items-center gap-1.5"><Users size={11} /> People</p>
                  {people === null && [0, 1, 2].map(i => <div key={i} className="ch-sk" />)}
                  {others.map(p => <Row key={p.id} p={p} />)}
                </>
              )}
            </>
          )}
        </div>
      </aside>

      {/* ── conversation ── */}
      <section className={`ch-main ${activePeer ? 'flex' : 'hidden md:flex'}`}>
        {activePeer ? (
          <>
            <header className="ch-head">
              <button type="button" onClick={() => { setActivePeer(null); setParams({}, { replace: true }); }} className="md:hidden ch-icon" aria-label="Back"><ArrowLeft size={18} /></button>
              <Avatar person={activePeer} online={!!(presence[activePeer.id] ?? activePeer.online)} size={34} />
              <div className="min-w-0 flex-1">
                <p className="ch-head-name">{nameOf(activePeer)}</p>
                <p className="ch-head-sub">
                  {typing[activePeer.id] ? <span className="ch-typing-txt">typing…</span>
                    : (presence[activePeer.id] ?? activePeer.online) ? <><i className="ch-dot" />Online</>
                    : (activePeer.designation || 'Offline')}
                </p>
              </div>
              <button onClick={() => navigate(`/employees/${activePeer.id}`)} className="ch-icon" title="View profile" aria-label="View profile"><Info size={17} /></button>
            </header>

            <div ref={scrollRef} className={`ch-msgs ${dragging ? 'is-drag' : ''}`}
              onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
              onDrop={e => { e.preventDefault(); setDragging(false); takeFile(e.dataTransfer.files?.[0]); }}>
              {dragging && <div className="ch-drop">Drop to attach</div>}
              {loadingThread && !messages.length && <div className="ch-loading"><span /><span /><span /></div>}
              {!loadingThread && !messages.length && (
                <div className="ch-start">
                  <Avatar person={activePeer} size={56} />
                  <b>{nameOf(activePeer)}</b>
                  <small>{[activePeer.designation, activePeer.department].filter(Boolean).join(' · ')}</small>
                  <p>This is the start of your chat. Say hi!</p>
                  <div className="ch-start-q">
                    {['Hi! 👋', 'Good morning ☀️', 'Do you have a minute?'].map(t => (
                      <button key={t} onClick={() => { setDraft(t); inputRef.current?.focus(); }}>{t}</button>
                    ))}
                  </div>
                </div>
              )}
              {grouped.map(it => {
                if (it.sep) return <div key={it.key} className="ch-day"><span>{it.sep}</span></div>;
                const m = it.m; const me = m.senderId === user._id;
                const pending = String(m.id || '').startsWith('tmp-');
                return (
                  <div key={it.key} className={`ch-msg ${me ? 'is-me' : ''} ${it.first ? 'is-first' : ''}`}>
                    {!me && <span className="ch-gutter">{it.first && <Avatar person={activePeer} size={28} />}</span>}
                    <div className="ch-col">
                    {it.first && <span className="ch-who">{me ? 'You' : activePeer.firstName} · {fmtTime(m.createdAt, timeFormat)}</span>}
                    <div className={`ch-bubble ${it.lastInRun ? 'has-tail' : ''} ${m.hasFile || m.kind === 'sticker' ? `has-${m.kind}` : ''}`}>
                      {m.hasFile && (m.kind === 'image' || m.kind === 'gif') && <MediaBubble m={m} onOpen={(src) => setLightbox({ src, name: m.fileName })} />}
                      {m.hasFile && m.kind === 'voice' && <VoiceBubble m={m} mine={me} />}
                      {m.hasFile && m.kind === 'file' && <FileBubble m={m} />}
                      {m.kind === 'sticker' && <StickerBubble id={m.content} onOpen={(src) => setLightbox({ src, name: `${m.content}.svg` })} />}
                      {m.content && m.kind !== 'sticker' && <p>{m.content}</p>}
                      <span className="ch-meta">
                        {fmtTime(m.createdAt, timeFormat)}
                        {me && (pending ? ' · sending' : m.readAt ? <CheckCheck size={14} className="ch-read" /> : <Check size={14} />)}
                      </span>
                    </div>
                    </div>
                  </div>
                );
              })}
              {typing[activePeer.id] && <div className="ch-msg"><div className="ch-bubble ch-dots"><span /><span /><span /></div></div>}
            </div>

            {(pending || uploading !== null) && (
              <div className="ch-tray">
                {pending && <PendingFile file={pending} onRemove={() => setPending(null)} />}
                {uploading !== null && <div className="ch-upbar"><span>Sending…</span><i style={{ width: `${Math.round(uploading * 100)}%` }} /></div>}
              </div>
            )}
            <input ref={fileRef} type="file" hidden onChange={e => { takeFile(e.target.files?.[0]); e.target.value = ''; }} />
            {rec.state === 'recording' ? (
              <div className="ch-compose ch-recording">
                <button type="button" onClick={rec.cancel} className="ch-icon" aria-label="Cancel recording"><Trash2 size={17} /></button>
                <span className="ch-rec-dot" />
                <span className="ch-rec-t">{rec.fmt(rec.secs)}</span>
                <span className="ch-rec-wave">{Array.from({ length: 24 }).map((_, i) => <i key={i} style={{ height: `${20 + Math.min(80, rec.level * 100 * (0.5 + Math.abs(Math.sin(i + rec.secs * 6))))}%` }} />)}</span>
                <button type="button" onClick={sendVoice} className="ch-send" aria-label="Send voice message"><Send size={16} /></button>
              </div>
            ) : (
              <form onSubmit={send} className="ch-compose">
                {showEmoji && <EmojiPanel onPick={insertEmoji} onClose={() => setShowEmoji(false)} />}
                {showGif && <GifPicker search={searchGifs} onSend={onGif} onSendBuiltin={(id) => sendMessage(activePeer.id, '', { gif: id }).catch(err => { toast.error(err.response?.data?.message || 'GIF failed to send'); throw err; })} onClose={() => setShowGif(false)}
                  onUpload={() => { setShowGif(false); pickFile('image/gif'); }} />}
                {showAttach && <AttachMenu onPick={pickFile} onClose={() => setShowAttach(false)} />}
                <button type="button" data-picker-toggle onClick={() => { setShowAttach(v => !v); closePickers('attach'); }} className={`ch-icon ${showAttach ? 'is-on' : ''}`} aria-label="Attach"><Paperclip size={17} /></button>
                <button type="button" data-picker-toggle onClick={() => { setShowEmoji(v => !v); closePickers('emoji'); }} className={`ch-icon ${showEmoji ? 'is-on' : ''}`} aria-label="Emoji"><Smile size={17} /></button>
                <button type="button" data-picker-toggle onClick={() => { setShowGif(v => !v); closePickers('gif'); }} className={`ch-icon ch-gifbtn ${showGif ? 'is-on' : ''}`} aria-label="Send a GIF">GIF</button>
                <textarea ref={inputRef} rows={1} value={draft} onChange={onDraft} onKeyDown={onKey}
                  onPaste={e => { const f = [...(e.clipboardData?.files || [])][0]; if (f) { e.preventDefault(); takeFile(f); } }}
                  placeholder={pending ? 'Add a caption (optional)…' : `Message ${activePeer.firstName}…`} aria-label="Message" />
                {draft.trim() || pending
                  ? <button type="submit" className="ch-send" aria-label="Send"><Send size={16} /></button>
                  : <button type="button" onClick={startVoice} className="ch-send ch-mic" aria-label="Record a voice message"><Mic size={16} /></button>}
              </form>
            )}
          </>
        ) : (
          <div className="ch-empty">
            <span className="ch-empty-art"><MessageCircle size={34} /><i /><i /><i /></span>
            <b>Your messages</b>
            <p>Pick a chat on the left, or search anyone in the company to start one.</p>
          </div>
        )}
      </section>
      {lightbox && <Lightbox src={lightbox.src} name={lightbox.name} onClose={() => setLightbox(null)} />}
    </div>
  );
}
