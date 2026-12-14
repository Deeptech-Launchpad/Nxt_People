import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { createPortal } from 'react-dom';
import {
  Heart, MessageCircle, Trash2, Send, Loader2, Search, X, Award, BarChart3, Megaphone, Sparkles, Lightbulb, ShieldQuestion,
  ThumbsUp, Plus, Check, Star, ClipboardList, EyeOff, Lock, Users, Trophy, Rocket, HeartHandshake, Zap, Smile,
} from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { isFullAccess } from '../../utils/roles';
import '../onboarding/onboarding.css';
import { Page, PageHeader, Panel, Empty, Avatar, btnPrimary, btnGhost, seg } from '../../components/page/Kit';
import { askConfirm } from '../../utils/confirm';

/* ─────────────────────────────────────────────────────────────────────────
 *  Wall — posts, kudos and polls; a suggestion box that can be anonymous;
 *  short surveys. One place for how the company feels, in both directions.
 * ──────────────────────────────────────────────────────────────────────── */

const E = '/engagement';
const nm = (p) => `${p?.firstName || ''} ${p?.lastName || ''}`.trim();
const errMsg = (e, f) => e?.response?.data?.message || f;
const inputCls = 'w-full h-10 px-3 rounded-xl border border-[#e2e2ea] text-[13.5px] bg-white outline-none focus:border-[#5b3fd0] focus:ring-4 focus:ring-[#5b3fd0]/10';
const areaCls = 'w-full p-3 rounded-xl border border-[#e2e2ea] text-[13.5px] bg-white outline-none focus:border-[#5b3fd0] focus:ring-4 focus:ring-[#5b3fd0]/10 resize-none';

const ago = (d) => {
  const s = Math.max(0, (Date.now() - new Date(d).getTime()) / 1000);
  if (s < 60) return 'just now'; if (s < 3600) return `${Math.floor(s / 60)} min ago`; if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 604800) return `${Math.floor(s / 86400)} d ago`;
  return new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};

const BADGES = {
  thanks: ['Thank you', Heart, '#fdeeee', '#b84a4a'], teamwork: ['Teamwork', Users, '#e6f6fc', '#1b7fa6'],
  above_beyond: ['Above & beyond', Rocket, '#f4eefb', '#6b4ba8'], innovation: ['Innovation', Zap, '#fdf4e3', '#a06a0a'],
  helping_hand: ['Helping hand', HeartHandshake, '#e8f5ec', '#2f8f4e'], customer_first: ['Customer first', Smile, '#ecebf6', '#2a2260'],
};

function BadgeChip({ k }) {
  const [label, I, bg, fg] = BADGES[k] || BADGES.thanks;
  return <span className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-[12px] font-semibold" style={{ background: bg, color: fg }}><I size={13} />{label}</span>;
}

function Modal({ title, sub, onClose, children, footer, wide }) {
  useEffect(() => { const h = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[9000] bg-[#17113d]/40 backdrop-blur-[2px] flex items-center justify-center p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`w-full ${wide ? 'max-w-[640px]' : 'max-w-[500px]'} max-h-[90vh] flex flex-col bg-white rounded-3xl shadow-2xl overflow-hidden`} onClick={e => e.stopPropagation()}>
        <div className="px-6 pt-5 pb-3 flex items-start gap-3">
          <div className="mr-auto"><h2 className="text-[18px] font-semibold text-[#17113d]">{title}</h2>{sub && <p className="text-[12.5px] text-[#8a8a98] mt-0.5">{sub}</p>}</div>
          <button onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-full hover:bg-[#f4f4f8] flex items-center justify-center text-[#6b6b7b]"><X size={16} /></button>
        </div>
        <div className="px-6 pb-3 space-y-3 overflow-y-auto">{children}</div>
        {footer && <div className="px-6 py-4 flex justify-end gap-2 border-t border-[#efeff4]">{footer}</div>}
      </div>
    </div>, document.body);
}

function PersonPicker({ value, onChange, excludeId }) {
  const [people, setPeople] = useState([]); const [q, setQ] = useState('');
  useEffect(() => { api.get('/employees?limit=1000&status=active').then(r => setPeople(r.data.data || [])).catch(() => {}); }, []);
  const shown = useMemo(() => { const t = q.trim().toLowerCase(); return people.filter(p => String(p._id || p.id) !== String(excludeId)).filter(p => !t || `${p.firstName} ${p.lastName} ${p.employeeId}`.toLowerCase().includes(t)).slice(0, 25); }, [people, q, excludeId]);
  if (value) return (
    <div className="flex items-center gap-3 p-2.5 rounded-xl bg-[#f6f7fa] border border-[#ececf2]">
      <Avatar first={value.firstName} last={value.lastName} photo={value.photoUrl} size={32} />
      <span className="mr-auto text-[13.5px] font-semibold text-[#17113d]">{nm(value)}</span>
      <button type="button" onClick={() => onChange(null)} className="text-[12px] font-semibold text-[#5b3fd0]">Change</button>
    </div>
  );
  return (
    <div>
      <div className="relative"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9a9aa8]" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Who do you want to thank?" className={`${inputCls} pl-9`} /></div>
      <ul className="mt-1 max-h-[170px] overflow-y-auto">
        {shown.map(p => <li key={p._id || p.id}><button type="button" onClick={() => onChange(p)} className="w-full flex items-center gap-2.5 px-2 py-1.5 rounded-xl hover:bg-[#f4f4f8] text-left"><Avatar first={p.firstName} last={p.lastName} photo={p.photoUrl} size={28} /><span className="text-[13px] text-[#17113d] truncate">{nm(p)} <small className="text-[#9a9aa8]">{p.designation || ''}</small></span></button></li>)}
      </ul>
    </div>
  );
}

/* ───────────────────────── WALL ───────────────────────── */
function Composer({ onPosted, me }) {
  const [mode, setMode] = useState('post');
  const [body, setBody] = useState(''); const [to, setTo] = useState(null); const [badge, setBadge] = useState('thanks');
  const [opts, setOpts] = useState(['', '']); const [busy, setBusy] = useState(false);
  const reset = () => { setBody(''); setTo(null); setOpts(['', '']); setBadge('thanks'); };
  const submit = async () => {
    setBusy(true);
    try {
      const payload = { kind: mode, body, ...(mode === 'kudos' ? { kudosTo: to?._id || to?.id, badge } : {}), ...(mode === 'poll' ? { options: opts.filter(o => o.trim()) } : {}) };
      const r = await api.post(`${E}/wall`, payload);
      onPosted(r.data.data); reset(); toast.success(mode === 'kudos' ? 'Kudos sent 🎉' : mode === 'poll' ? 'Poll is live' : 'Posted');
    } catch (e) { toast.error(errMsg(e, 'Could not post')); } finally { setBusy(false); }
  };
  const modes = [['post', 'Post', Megaphone], ['kudos', 'Kudos', Award], ['poll', 'Poll', BarChart3]];
  return (
    <section className="bg-white rounded-2xl border border-[#ececf2] p-4 shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)]">
      <div className="flex items-start gap-3">
        <Avatar first={me?.firstName} last={me?.lastName} photo={me?.photoUrl} size={40} />
        <div className="flex-1 min-w-0 space-y-3">
          <div className="inline-flex p-1 rounded-xl bg-[#f1f1f6]">{modes.map(([k, l, I]) => <button key={k} type="button" className={seg(mode === k)} onClick={() => setMode(k)}><I size={13} />{l}</button>)}</div>
          {mode === 'kudos' && <>
            <PersonPicker value={to} onChange={setTo} excludeId={me?._id} />
            <div className="flex flex-wrap gap-1.5">{Object.entries(BADGES).map(([k, [l, I, bg, fg]]) => (
              <button key={k} type="button" onClick={() => setBadge(k)} aria-pressed={badge === k} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[12px] font-semibold border transition-all"
                style={badge === k ? { background: bg, color: fg, borderColor: fg } : { background: '#fff', color: '#6b6b7b', borderColor: '#e2e2ea' }}><I size={13} />{l}</button>))}</div>
          </>}
          <textarea value={body} onChange={e => setBody(e.target.value)} rows={mode === 'post' ? 3 : 2} maxLength={1500} aria-label="Write here" className={areaCls}
            placeholder={mode === 'kudos' ? 'Say what they did and why it mattered…' : mode === 'poll' ? 'Ask your question…' : 'Share an update, a win or a thought with everyone…'} />
          {mode === 'poll' && (
            <div className="space-y-2">
              {opts.map((o, i) => <div key={i} className="flex gap-2"><input value={o} maxLength={120} onChange={e => setOpts(opts.map((x, j) => j === i ? e.target.value : x))} placeholder={`Option ${i + 1}`} className={inputCls} />{opts.length > 2 && <button type="button" aria-label="Remove option" onClick={() => setOpts(opts.filter((_, j) => j !== i))} className="w-10 h-10 rounded-xl border border-[#e2e2ea] text-[#9a9aa8] hover:text-[#c43b3b] flex items-center justify-center"><X size={14} /></button>}</div>)}
              {opts.length < 6 && <button type="button" onClick={() => setOpts([...opts, ''])} className="text-[12.5px] font-semibold text-[#5b3fd0] flex items-center gap-1"><Plus size={13} /> Add option</button>}
            </div>
          )}
          <div className="flex justify-end"><button type="button" onClick={submit} disabled={busy || !body.trim() || (mode === 'kudos' && !to) || (mode === 'poll' && opts.filter(o => o.trim()).length < 2)} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}{mode === 'kudos' ? 'Send kudos' : mode === 'poll' ? 'Start poll' : 'Post'}</button></div>
        </div>
      </div>
    </section>
  );
}

function PostCard({ post, me, hr, onChange, onRemoved, index }) {
  const [open, setOpen] = useState(false); const [comments, setComments] = useState(null); const [text, setText] = useState('');
  const mine = String(post.author._id) === String(me?._id);
  const patch = (x) => onChange({ ...post, ...x });
  const like = async () => {
    patch({ likedByMe: !post.likedByMe, likes: post.likes + (post.likedByMe ? -1 : 1) });
    try { const r = await api.post(`${E}/wall/${post._id}/like`); patch({ likedByMe: r.data.data.liked, likes: r.data.data.likes }); } catch { patch({ likedByMe: post.likedByMe, likes: post.likes }); toast.error('Could not like'); }
  };
  const toggle = async () => {
    const next = !open; setOpen(next);
    if (next && !comments) { try { setComments((await api.get(`${E}/wall/${post._id}/comments`)).data.data); } catch { setComments([]); toast.error('Could not load comments'); } }
  };
  const send = async () => {
    if (!text.trim()) return;
    try { const r = await api.post(`${E}/wall/${post._id}/comments`, { body: text }); setComments([...(comments || []), r.data.data]); patch({ comments: post.comments + 1 }); setText(''); }
    catch (e) { toast.error(errMsg(e, 'Could not comment')); }
  };
  const delComment = async (c) => { try { await api.delete(`${E}/wall/comments/${c._id}`); setComments(comments.filter(x => x._id !== c._id)); patch({ comments: post.comments - 1 }); } catch (e) { toast.error(errMsg(e, 'Could not remove')); } };
  const del = async () => { if (!await askConfirm('Remove this post?')) return; try { await api.delete(`${E}/wall/${post._id}`); onRemoved(post._id); toast.success('Post removed'); } catch (e) { toast.error(errMsg(e, 'Could not remove')); } };
  const vote = async (o) => { try { const r = await api.post(`${E}/wall/${post._id}/vote`, { optionId: o._id }); onChange(r.data.data); } catch (e) { toast.error(errMsg(e, 'Could not vote')); } };

  return (
    <article className="bg-white rounded-2xl border border-[#ececf2] p-4 shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)]" style={{ animation: `obUp .45s ${Math.min(index, 8) * 45}ms cubic-bezier(.2,.8,.2,1) both` }}>
      <header className="flex items-center gap-3">
        <Avatar first={post.author.firstName} last={post.author.lastName} photo={post.author.photoUrl} size={40} />
        <div className="mr-auto min-w-0"><p className="text-[13.5px] font-semibold text-[#17113d] truncate">{nm(post.author)}</p><p className="text-[11.5px] text-[#9a9aa8] truncate">{post.author.designation ? `${post.author.designation} · ` : ''}{ago(post.createdAt)}</p></div>
        {(mine || hr) && <button onClick={del} aria-label="Remove post" title="Remove post" className="w-8 h-8 rounded-lg text-[#b4b4c0] hover:text-[#c43b3b] hover:bg-[#fdeeee] flex items-center justify-center"><Trash2 size={14} /></button>}
      </header>

      {post.kind === 'kudos' && post.kudosTo && (
        <div className="mt-3 p-3.5 rounded-2xl flex items-center gap-3" style={{ background: (BADGES[post.badge] || BADGES.thanks)[2] }}>
          <Avatar first={post.kudosTo.firstName} last={post.kudosTo.lastName} photo={post.kudosTo.photoUrl} size={44} />
          <div className="min-w-0 mr-auto"><p className="text-[11px] font-bold uppercase tracking-wider" style={{ color: (BADGES[post.badge] || BADGES.thanks)[3] }}>Kudos to</p><p className="text-[15px] font-semibold text-[#17113d] truncate">{nm(post.kudosTo)}</p></div>
          <BadgeChip k={post.badge} />
        </div>
      )}
      <p className="text-[14px] text-[#2d2a45] leading-relaxed mt-3 whitespace-pre-wrap break-words">{post.body}</p>

      {post.kind === 'poll' && (
        <div className="mt-3 space-y-2">
          {post.options.map(o => {
            const pct = post.totalVotes ? Math.round((o.votes / post.totalVotes) * 100) : 0; const mineV = post.myVote === o._id; const show = post.myVote || post.closed;
            return (
              <button key={o._id} type="button" disabled={post.closed} onClick={() => vote(o)} aria-pressed={mineV}
                className={`relative w-full text-left h-11 rounded-xl border overflow-hidden transition-colors ${mineV ? 'border-[#5b3fd0]' : 'border-[#e2e2ea] hover:border-[#bfb6ea]'} disabled:cursor-default`}>
                {show && <i className="absolute inset-y-0 left-0" style={{ width: `${pct}%`, background: mineV ? '#e5defa' : '#f1f1f6', transition: 'width .7s cubic-bezier(.2,.8,.2,1)' }} />}
                <span className="relative flex items-center gap-2 px-3.5 h-full text-[13.5px] text-[#17113d]">{mineV && <Check size={14} className="text-[#5b3fd0]" />}<span className="mr-auto">{o.label}</span>{show && <b className="text-[12.5px] tabular-nums text-[#4a4a5a]">{pct}%</b>}</span>
              </button>
            );
          })}
          <p className="text-[11.5px] text-[#9a9aa8]">{post.totalVotes} {post.totalVotes === 1 ? 'vote' : 'votes'}{post.closed ? ' · closed' : post.myVote ? ' · tap another option to change your vote' : ''}</p>
        </div>
      )}

      <footer className="mt-3 pt-3 border-t border-[#f0f0f5] flex items-center gap-1.5">
        <button onClick={like} aria-pressed={post.likedByMe} className={`h-9 px-3 rounded-xl text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors ${post.likedByMe ? 'bg-[#fdeeee] text-[#c43b3b]' : 'text-[#6b6b7b] hover:bg-[#f4f4f8]'}`}>
          <Heart size={15} className={post.likedByMe ? 'fill-current' : ''} />{post.likes > 0 ? post.likes : 'Like'}</button>
        <button onClick={toggle} aria-expanded={open} className="h-9 px-3 rounded-xl text-[13px] font-semibold text-[#6b6b7b] hover:bg-[#f4f4f8] inline-flex items-center gap-1.5"><MessageCircle size={15} />{post.comments > 0 ? post.comments : 'Comment'}</button>
      </footer>

      {open && (
        <div className="mt-2 space-y-2.5">
          {!comments ? <Loader2 size={16} className="animate-spin text-[#9a9aa8]" /> : comments.map(c => (
            <div key={c._id} className="flex gap-2.5 group">
              <Avatar first={c.author.firstName} last={c.author.lastName} photo={c.author.photoUrl} size={28} />
              <div className="flex-1 min-w-0 bg-[#f6f7fa] rounded-2xl px-3.5 py-2"><p className="text-[12px] font-semibold text-[#17113d]">{nm(c.author)} <span className="font-normal text-[#9a9aa8]">· {ago(c.createdAt)}</span></p><p className="text-[13px] text-[#2d2a45] whitespace-pre-wrap break-words">{c.body}</p></div>
              {(String(c.author._id) === String(me?._id) || hr) && <button onClick={() => delComment(c)} aria-label="Remove comment" className="self-center opacity-0 group-hover:opacity-100 focus:opacity-100 text-[#b4b4c0] hover:text-[#c43b3b]"><Trash2 size={13} /></button>}
            </div>
          ))}
          <div className="flex gap-2"><input value={text} onChange={e => setText(e.target.value)} onKeyDown={e => e.key === 'Enter' && send()} maxLength={800} placeholder="Write a comment…" aria-label="Write a comment" className={inputCls} /><button onClick={send} disabled={!text.trim()} aria-label="Send comment" className={`${btnPrimary} !px-3`}><Send size={14} /></button></div>
        </div>
      )}
    </article>
  );
}

function WallTab() {
  const { user } = useAuth(); const hr = isFullAccess(user);
  const [posts, setPosts] = useState(null); const [more, setMore] = useState(false); const [loadingMore, setLM] = useState(false); const [board, setBoard] = useState([]);
  const load = useCallback(() => api.get(`${E}/wall`).then(r => { setPosts(r.data.data); setMore(r.data.hasMore); }).catch(() => { setPosts([]); toast.error('Could not load the wall'); }), []);
  useEffect(() => { load(); api.get(`${E}/wall/kudos/leaderboard`).then(r => setBoard(r.data.data || [])).catch(() => {}); }, [load]);
  const loadMore = async () => {
    setLM(true);
    try { const r = await api.get(`${E}/wall`, { params: { before: posts[posts.length - 1].createdAt } }); setPosts([...posts, ...r.data.data]); setMore(r.data.hasMore); } catch { toast.error('Could not load more'); } finally { setLM(false); }
  };
  return (
    <div className="grid lg:grid-cols-[minmax(0,1fr)_300px] gap-4 items-start">
      <div className="space-y-4 min-w-0">
        <Composer me={user} onPosted={(p) => setPosts([p, ...(posts || [])])} />
        {posts === null ? <div className="p-12 flex justify-center"><Loader2 className="animate-spin text-[#9a9aa8]" /></div>
          : posts.length === 0 ? <Panel><Empty icon={Sparkles} title="Be the first to post" text="Share a win, thank a colleague with kudos, or ask the team a quick poll." /></Panel>
          : <>
            {posts.map((p, i) => <PostCard key={p._id} post={p} me={user} hr={hr} index={i} onChange={(np) => setPosts(posts.map(x => x._id === np._id ? np : x))} onRemoved={(id) => setPosts(posts.filter(x => x._id !== id))} />)}
            {more && <div className="text-center"><button onClick={loadMore} disabled={loadingMore} className={btnGhost}>{loadingMore ? <Loader2 size={14} className="animate-spin" /> : null} Show older posts</button></div>}
          </>}
      </div>
      <aside className="space-y-4 lg:sticky lg:top-3">
        <Panel title="Kudos this month" subtitle="Most thanked colleagues">
          {board.length ? <ol className="p-3 space-y-1">{board.map((b, i) => (
            <li key={b.employee._id} className="flex items-center gap-3 px-2 py-2 rounded-xl"><span className={`w-6 text-center text-[13px] font-bold ${i === 0 ? 'text-[#f2a516]' : 'text-[#9a9aa8]'}`}>{i === 0 ? <Trophy size={16} className="mx-auto" /> : i + 1}</span>
              <Avatar first={b.employee.firstName} last={b.employee.lastName} photo={b.employee.photoUrl} size={32} /><span className="mr-auto text-[13px] font-medium text-[#17113d] truncate">{nm(b.employee)}</span><span className="text-[12px] font-semibold text-[#6b4ba8] bg-[#f4eefb] rounded-full px-2 py-0.5 tabular-nums">{b.kudos}</span></li>))}</ol>
            : <p className="p-5 text-[12.5px] text-[#8a8a98]">No kudos yet this month. Say thanks to someone — it takes ten seconds.</p>}
        </Panel>
      </aside>
    </div>
  );
}

/* ───────────────────── SUGGESTIONS ───────────────────── */
const SUG_CATS = { idea: ['Idea', Lightbulb], concern: ['Concern', ShieldQuestion], praise: ['Praise', ThumbsUp], other: ['Other', MessageCircle] };
const SUG_STATUS = { new: ['New', 'bg-[#fdf4e3] text-[#a06a0a]'], seen: ['Seen', 'bg-[#e6f6fc] text-[#1b7fa6]'], actioned: ['Acted on', 'bg-[#e8f5ec] text-[#2f8f4e]'], closed: ['Closed', 'bg-[#eeeef4] text-[#6b6b7b]'] };

function SuggestionsTab() {
  const { user } = useAuth(); const hr = isFullAccess(user);
  const [cat, setCat] = useState('idea'); const [body, setBody] = useState(''); const [anon, setAnon] = useState(true); const [busy, setBusy] = useState(false);
  const [mine, setMine] = useState([]); const [all, setAll] = useState(null); const [view, setView] = useState('send');
  const loadMine = useCallback(() => api.get(`${E}/suggestions/mine`).then(r => setMine(r.data.data || [])).catch(() => {}), []);
  const loadAll = useCallback(() => hr && api.get(`${E}/suggestions`).then(r => setAll(r.data.data || [])).catch(() => setAll([])), [hr]);
  useEffect(() => { loadMine(); loadAll(); }, [loadMine, loadAll]);
  const send = async () => {
    setBusy(true);
    try { const r = await api.post(`${E}/suggestions`, { body, category: cat, anonymous: anon }); toast.success(r.data.message); setBody(''); loadMine(); loadAll(); }
    catch (e) { toast.error(errMsg(e, 'Could not send')); } finally { setBusy(false); }
  };
  const update = async (s, patch) => { try { await api.patch(`${E}/suggestions/${s._id}`, patch); loadAll(); } catch (e) { toast.error(errMsg(e, 'Could not update')); } };
  return (
    <div className="space-y-4 max-w-[860px]">
      {hr && <div className="inline-flex p-1 rounded-xl bg-[#f1f1f6]"><button className={seg(view === 'send')} onClick={() => setView('send')}>Send one</button><button className={seg(view === 'inbox')} onClick={() => setView('inbox')}>Inbox{all?.filter(a => a.status === 'new').length ? <span className="ml-1 text-[11px] bg-[#c43b3b] text-white rounded-full px-1.5">{all.filter(a => a.status === 'new').length}</span> : null}</button></div>}
      {view === 'send' || !hr ? (
        <>
          <Panel title="Suggestion box" subtitle="Ideas, concerns or a thank-you — to the people who can act on them.">
            <div className="p-5 space-y-4">
              <div className="flex flex-wrap gap-2">{Object.entries(SUG_CATS).map(([k, [l, I]]) => <button key={k} type="button" onClick={() => setCat(k)} aria-pressed={cat === k} className={`h-9 px-3.5 rounded-xl text-[13px] font-semibold inline-flex items-center gap-1.5 border transition-colors ${cat === k ? 'bg-[#2a2260] text-white border-[#2a2260]' : 'bg-white text-[#4a4a5a] border-[#e2e2ea] hover:bg-[#f4f4f8]'}`}><I size={14} />{l}</button>)}</div>
              <textarea value={body} onChange={e => setBody(e.target.value)} rows={5} maxLength={2000} aria-label="Your suggestion" placeholder="What’s on your mind?" className={areaCls} />
              <label className={`flex items-start gap-3 p-3.5 rounded-2xl border cursor-pointer transition-colors ${anon ? 'bg-[#f4eefb] border-[#d9c9f2]' : 'bg-white border-[#e2e2ea]'}`}>
                <input type="checkbox" checked={anon} onChange={e => setAnon(e.target.checked)} className="mt-1 w-4 h-4 accent-[#6b4ba8]" />
                <span><b className="flex items-center gap-1.5 text-[13.5px] text-[#17113d]">{anon ? <EyeOff size={14} className="text-[#6b4ba8]" /> : null} Send anonymously</b>
                  <small className="block text-[12px] text-[#6b6b7b] mt-0.5">{anon ? 'Your name is not saved with this. Nobody — not even HR — can see who sent it.' : 'HR will see your name next to this suggestion.'}</small></span>
              </label>
              <div className="flex justify-end"><button onClick={send} disabled={busy || body.trim().length < 5} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Send</button></div>
            </div>
          </Panel>
          {mine.length > 0 && <Panel title="Ones you signed" subtitle="Anonymous suggestions can’t be traced back to you, so they don’t appear here.">
            <ul className="divide-y divide-[#f0f0f5]">{mine.map(s => <li key={s._id} className="px-5 py-3.5"><div className="flex items-center gap-2"><span className="text-[12px] font-semibold text-[#6b6b7b]">{SUG_CATS[s.category][0]}</span><span className="text-[11.5px] text-[#9a9aa8] mr-auto">{ago(s.createdAt)}</span><span className={`h-6 px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center ${SUG_STATUS[s.status][1]}`}>{SUG_STATUS[s.status][0]}</span></div><p className="text-[13.5px] text-[#2d2a45] mt-1.5 whitespace-pre-wrap">{s.body}</p>{s.hrNote && <p className="text-[12.5px] text-[#4a4a5a] mt-2 p-2.5 rounded-xl bg-[#f6f7fa]"><b>HR replied:</b> {s.hrNote}</p>}</li>)}</ul>
          </Panel>}
        </>
      ) : (
        <Panel title="Suggestion inbox" subtitle="Everything people have sent. Anonymous ones show no name.">
          {all === null ? <div className="p-10 flex justify-center"><Loader2 className="animate-spin text-[#9a9aa8]" /></div> : all.length === 0 ? <Empty icon={Lightbulb} title="Nothing in the box yet" text="Suggestions will land here." /> : (
            <ul className="divide-y divide-[#f0f0f5]">{all.map(s => <SuggestionRow key={s._id} s={s} onUpdate={update} />)}</ul>
          )}
        </Panel>
      )}
    </div>
  );
}

function SuggestionRow({ s, onUpdate }) {
  const [note, setNote] = useState(s.hrNote || '');
  return (
    <li className="px-5 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="h-6 px-2.5 rounded-full bg-[#f1f1f6] text-[11px] font-semibold text-[#4a4a5a] inline-flex items-center">{SUG_CATS[s.category][0]}</span>
        <span className="text-[12px] text-[#8a8a98] mr-auto">{s.author ? `from ${nm(s.author)}` : 'Anonymous'} · {ago(s.createdAt)}</span>
        <select value={s.status} onChange={e => onUpdate(s, { status: e.target.value })} aria-label="Status" className="h-8 rounded-lg border border-[#e2e2ea] text-[12px] font-semibold px-2 bg-white">{Object.entries(SUG_STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
      </div>
      <p className="text-[13.5px] text-[#2d2a45] mt-2 whitespace-pre-wrap">{s.body}</p>
      <div className="flex gap-2 mt-2.5"><input value={note} onChange={e => setNote(e.target.value)} placeholder="Add a note or reply (visible to the sender if signed)" className={inputCls} /><button onClick={() => onUpdate(s, { hrNote: note })} disabled={note === (s.hrNote || '')} className={btnGhost}>Save</button></div>
    </li>
  );
}

/* ─────────────────────── SURVEYS ─────────────────────── */
function Stars({ value, onChange }) {
  return <div className="flex items-center gap-1" role="radiogroup">{[1, 2, 3, 4, 5].map(n => <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n} of 5`} onClick={() => onChange(n)}><Star size={28} className={n <= (value || 0) ? 'fill-[#f2a516] text-[#f2a516]' : 'text-[#d4d4de] hover:text-[#f2a516]'} /></button>)}</div>;
}

function TakeSurvey({ id, onClose, onDone }) {
  const [s, setS] = useState(null); const [ans, setAns] = useState({}); const [busy, setBusy] = useState(false);
  useEffect(() => { api.get(`${E}/surveys/${id}`).then(r => setS(r.data.data)).catch(() => { toast.error('Could not open the survey'); onClose(); }); }, [id]); // eslint-disable-line
  const submit = async () => {
    setBusy(true);
    try {
      const answers = s.questions.filter(q => ans[q._id] !== undefined && ans[q._id] !== '').map(q => ({ questionId: q._id, ...(q.kind === 'rating' ? { num: ans[q._id] } : { text: ans[q._id] }) }));
      const r = await api.post(`${E}/surveys/${id}/respond`, { answers }); toast.success(r.data.message); onDone();
    } catch (e) { toast.error(errMsg(e, 'Could not submit')); } finally { setBusy(false); }
  };
  if (!s) return null;
  return (
    <Modal wide title={s.title} sub={s.description || (s.anonymous ? 'Anonymous — your name is not saved with your answers.' : 'Your name is saved with your answers.')} onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={submit} disabled={busy || !Object.keys(ans).length} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Submit</button></>}>
      {s.anonymous && <p className="flex items-center gap-2 text-[12.5px] text-[#6b4ba8] bg-[#f4eefb] rounded-xl px-3 py-2"><Lock size={13} /> Anonymous. We only record that you took part, never what you said.</p>}
      {s.questions.map((q, i) => (
        <div key={q._id} className="p-4 rounded-2xl border border-[#ececf2]">
          <p className="text-[13.5px] font-semibold text-[#17113d]"><span className="text-[#9a9aa8] mr-1.5">{i + 1}.</span>{q.prompt}</p>
          <div className="mt-2.5">
            {q.kind === 'rating' && <Stars value={ans[q._id]} onChange={v => setAns({ ...ans, [q._id]: v })} />}
            {q.kind === 'choice' && <div className="space-y-1.5">{q.options.map(o => <label key={o} className={`flex items-center gap-2.5 px-3 h-10 rounded-xl border cursor-pointer text-[13.5px] ${ans[q._id] === o ? 'border-[#5b3fd0] bg-[#f4f1fd]' : 'border-[#e2e2ea] hover:bg-[#f9f9fc]'}`}><input type="radio" name={q._id} checked={ans[q._id] === o} onChange={() => setAns({ ...ans, [q._id]: o })} className="accent-[#5b3fd0]" />{o}</label>)}</div>}
            {q.kind === 'text' && <textarea rows={3} maxLength={1500} value={ans[q._id] || ''} onChange={e => setAns({ ...ans, [q._id]: e.target.value })} aria-label={q.prompt} className={areaCls} placeholder="Your answer (optional)" />}
          </div>
        </div>
      ))}
    </Modal>
  );
}

function BuildSurvey({ onClose, onDone }) {
  const [f, setF] = useState({ title: '', description: '', anonymous: true, closesAt: '' });
  const [qs, setQs] = useState([{ kind: 'rating', prompt: '', options: ['', ''] }]); const [busy, setBusy] = useState(false);
  const setQ = (i, p) => setQs(qs.map((q, j) => j === i ? { ...q, ...p } : q));
  const save = async () => {
    setBusy(true);
    try {
      await api.post(`${E}/surveys`, { ...f, closesAt: f.closesAt ? new Date(`${f.closesAt}T23:59:59`).toISOString() : undefined, questions: qs.map(q => ({ kind: q.kind, prompt: q.prompt, options: q.kind === 'choice' ? q.options.filter(o => o.trim()) : undefined })) });
      toast.success('Survey published'); onDone();
    } catch (e) { toast.error(errMsg(e, 'Could not publish')); } finally { setBusy(false); }
  };
  return (
    <Modal wide title="New survey" sub="Keep it short — five questions get far more answers than twenty." onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={save} disabled={busy || !f.title.trim() || qs.some(q => !q.prompt.trim())} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Publish</button></>}>
      <input value={f.title} onChange={e => setF({ ...f, title: e.target.value })} placeholder="Survey title" aria-label="Survey title" className={inputCls} />
      <input value={f.description} onChange={e => setF({ ...f, description: e.target.value })} placeholder="A line of context (optional)" aria-label="Description" className={inputCls} />
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-[13px] text-[#4a4a5a]"><input type="checkbox" checked={f.anonymous} onChange={e => setF({ ...f, anonymous: e.target.checked })} className="w-4 h-4 accent-[#6b4ba8]" /> Anonymous</label>
        <label className="flex items-center gap-2 text-[13px] text-[#4a4a5a]">Closes on <input type="date" value={f.closesAt} onChange={e => setF({ ...f, closesAt: e.target.value })} className="h-9 px-2 rounded-lg border border-[#e2e2ea] text-[13px]" /></label>
      </div>
      {qs.map((q, i) => (
        <div key={i} className="p-3.5 rounded-2xl border border-[#ececf2] space-y-2">
          <div className="flex gap-2"><select value={q.kind} onChange={e => setQ(i, { kind: e.target.value })} aria-label="Question type" className="h-10 rounded-xl border border-[#e2e2ea] text-[13px] px-2 bg-white"><option value="rating">Rating 1–5</option><option value="choice">Multiple choice</option><option value="text">Free text</option></select>
            <input value={q.prompt} onChange={e => setQ(i, { prompt: e.target.value })} placeholder={`Question ${i + 1}`} aria-label={`Question ${i + 1}`} className={inputCls} />
            {qs.length > 1 && <button type="button" aria-label="Remove question" onClick={() => setQs(qs.filter((_, j) => j !== i))} className="w-10 h-10 shrink-0 rounded-xl border border-[#e2e2ea] text-[#9a9aa8] hover:text-[#c43b3b] flex items-center justify-center"><Trash2 size={14} /></button>}</div>
          {q.kind === 'choice' && <div className="space-y-1.5 pl-1">{q.options.map((o, k) => <input key={k} value={o} onChange={e => setQ(i, { options: q.options.map((x, m) => m === k ? e.target.value : x) })} placeholder={`Option ${k + 1}`} className={inputCls} />)}
            {q.options.length < 8 && <button type="button" onClick={() => setQ(i, { options: [...q.options, ''] })} className="text-[12.5px] font-semibold text-[#5b3fd0] flex items-center gap-1"><Plus size={13} /> Add option</button>}</div>}
        </div>
      ))}
      {qs.length < 20 && <button type="button" onClick={() => setQs([...qs, { kind: 'rating', prompt: '', options: ['', ''] }])} className={btnGhost}><Plus size={14} /> Add question</button>}
    </Modal>
  );
}

function Results({ id, onClose }) {
  const [d, setD] = useState(null);
  useEffect(() => { api.get(`${E}/surveys/${id}/results`).then(r => setD(r.data.data)).catch(() => { toast.error('Could not load results'); onClose(); }); }, [id]); // eslint-disable-line
  if (!d) return null;
  return (
    <Modal wide title={d.title} sub={`${d.responses} of ${d.eligible} people answered${d.anonymous ? ' · anonymous' : ''}`} onClose={onClose}>
      {d.questions.map((q, i) => (
        <div key={q._id} className="p-4 rounded-2xl border border-[#ececf2]">
          <p className="text-[13.5px] font-semibold text-[#17113d]"><span className="text-[#9a9aa8] mr-1.5">{i + 1}.</span>{q.prompt} <span className="text-[11.5px] font-normal text-[#9a9aa8]">· {q.answered} answered</span></p>
          {q.kind === 'rating' && <div className="mt-3"><p className="text-[26px] font-bold text-[#17113d] leading-none">{q.average ?? '—'}<small className="text-[13px] font-medium text-[#9a9aa8]"> / 5</small></p>
            <div className="mt-3 space-y-1.5">{[5, 4, 3, 2, 1].map(n => { const c = q.counts[n - 1]; const pct = q.answered ? (c / q.answered) * 100 : 0; return <div key={n} className="flex items-center gap-2 text-[12px]"><span className="w-6 text-[#6b6b7b] flex items-center gap-0.5">{n}<Star size={10} className="fill-[#f2a516] text-[#f2a516]" /></span><span className="flex-1 h-2.5 rounded-full bg-[#f1f1f6] overflow-hidden"><i className="block h-full rounded-full bg-[#5b3fd0]" style={{ width: `${pct}%` }} /></span><span className="w-6 text-right tabular-nums text-[#6b6b7b]">{c}</span></div>; })}</div></div>}
          {q.kind === 'choice' && <div className="mt-3 space-y-1.5">{q.counts.map(c => { const pct = q.answered ? (c.count / q.answered) * 100 : 0; return <div key={c.option}><div className="flex justify-between text-[12.5px] text-[#4a4a5a]"><span>{c.option}</span><span className="tabular-nums">{c.count} · {Math.round(pct)}%</span></div><span className="block h-2.5 rounded-full bg-[#f1f1f6] overflow-hidden mt-1"><i className="block h-full rounded-full bg-[#2f8f4e]" style={{ width: `${pct}%` }} /></span></div>; })}</div>}
          {q.kind === 'text' && (q.texts.length ? <ul className="mt-3 space-y-1.5">{q.texts.map((t, k) => <li key={k} className="text-[13px] text-[#2d2a45] bg-[#f6f7fa] rounded-xl px-3 py-2 whitespace-pre-wrap">{t}</li>)}</ul> : <p className="mt-2 text-[12.5px] text-[#9a9aa8]">No written answers.</p>)}
        </div>
      ))}
    </Modal>
  );
}

function SurveysTab() {
  const { user } = useAuth(); const hr = isFullAccess(user);
  const [rows, setRows] = useState(null); const [modal, setModal] = useState(null);
  const load = useCallback(() => api.get(`${E}/surveys`).then(r => setRows(r.data.data || [])).catch(() => { setRows([]); toast.error('Could not load surveys'); }), []);
  useEffect(() => { load(); }, [load]);
  const close = async (s) => { try { await api.patch(`${E}/surveys/${s._id}`, { status: 'closed' }); toast.success('Survey closed'); load(); } catch (e) { toast.error(errMsg(e, 'Could not close')); } };
  if (rows === null) return <div className="p-12 flex justify-center"><Loader2 className="animate-spin text-[#9a9aa8]" /></div>;
  return (
    <div className="space-y-4 max-w-[860px]">
      {hr && <div className="flex justify-end"><button onClick={() => setModal({ t: 'build' })} className={btnPrimary}><Plus size={15} /> New survey</button></div>}
      {rows.length === 0 ? <Panel><Empty icon={ClipboardList} title={hr ? 'No surveys yet' : 'No surveys right now'} text={hr ? 'Ask the team how they are doing with a short pulse survey.' : 'When HR opens a survey, it will show up here.'} action={hr && <button onClick={() => setModal({ t: 'build' })} className={btnPrimary}><Plus size={15} /> Create a survey</button>} /></Panel> : (
        <ul className="space-y-3">{rows.map((s, i) => (
          <li key={s._id} className="bg-white rounded-2xl border border-[#ececf2] p-4 flex flex-wrap items-center gap-4" style={{ animation: `obUp .45s ${i * 45}ms cubic-bezier(.2,.8,.2,1) both` }}>
            <span className="w-11 h-11 rounded-xl bg-[#ecebf6] text-[#2a2260] flex items-center justify-center shrink-0"><ClipboardList size={20} /></span>
            <div className="mr-auto min-w-0 basis-[240px]"><p className="text-[14.5px] font-semibold text-[#17113d]">{s.title}</p>
              <p className="text-[12px] text-[#8a8a98] mt-0.5">{s.questionCount} questions · {s.anonymous ? 'anonymous' : 'named'} · {s.responseCount} {s.responseCount === 1 ? 'answer' : 'answers'}{s.closesAt ? ` · closes ${new Date(s.closesAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : ''}</p></div>
            {s.isClosed ? <span className="h-6 px-2.5 rounded-full bg-[#eeeef4] text-[#6b6b7b] text-[11px] font-semibold inline-flex items-center">Closed</span>
              : s.answered ? <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#2f8f4e]"><Check size={14} /> You answered</span>
              : <button onClick={() => setModal({ t: 'take', id: s._id })} className={btnPrimary}>Take survey</button>}
            {hr && <><button onClick={() => setModal({ t: 'results', id: s._id })} className={btnGhost}><BarChart3 size={14} /> Results</button>{!s.isClosed && <button onClick={() => close(s)} className={btnGhost}>Close</button>}</>}
          </li>))}</ul>
      )}
      {modal?.t === 'build' && <BuildSurvey onClose={() => setModal(null)} onDone={() => { setModal(null); load(); }} />}
      {modal?.t === 'take' && <TakeSurvey id={modal.id} onClose={() => setModal(null)} onDone={() => { setModal(null); load(); }} />}
      {modal?.t === 'results' && <Results id={modal.id} onClose={() => setModal(null)} />}
    </div>
  );
}

/* ── Page ──────────────────────────────────────────────────────────────── */
export default function Wall() {
  const [params, setParams] = useSearchParams();
  const tab = ['wall', 'suggestions', 'surveys'].includes(params.get('tab')) ? params.get('tab') : 'wall';
  const tabs = [['wall', 'Wall', Megaphone], ['suggestions', 'Suggestion box', Lightbulb], ['surveys', 'Surveys', ClipboardList]];
  return (
    <Page>
      <PageHeader eyebrow="People" title="Company wall" subtitle="Share wins, say thanks, ask the team — and tell us what needs to change."
        actions={<div className="inline-flex p-1 rounded-xl bg-[#f1f1f6]" role="tablist">{tabs.map(([k, l, I]) => <button key={k} role="tab" aria-selected={tab === k} className={seg(tab === k)} onClick={() => setParams({ tab: k })}><I size={13} />{l}</button>)}</div>} />
      {tab === 'wall' && <WallTab />}
      {tab === 'suggestions' && <SuggestionsTab />}
      {tab === 'surveys' && <SurveysTab />}
    </Page>
  );
}
