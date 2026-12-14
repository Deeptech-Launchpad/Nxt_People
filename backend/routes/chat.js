/**
 * routes/chat.js — REST endpoints backing the real-time chat.
 *
 * Connection model: requester sends → recipient accepts/declines/blocks.
 * Both directions of an accepted connection can send messages. Threads are
 * stored canonically (user_a < user_b sorted) so lookups are unambiguous.
 *
 * Real-time delivery: after a successful DB write, push the same payload to
 * connected sockets via `chatHub.send(...)`. Recipients without an open
 * tab still see the message when they reconnect because the DB is the
 * source of truth.
 */
const express = require('express');
const router = express.Router();
const pool = require('../db');
const { protect } = require('../middleware/auth');
const chatHub = require('../ws-chat');
const { createNotification } = require('./notifications');
const { serverError } = require('../utils/serverError');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');

/* Attachments: images (incl. GIF), voice notes and everyday documents, 20 MB
 * max. Stored under a random name; the original name is kept in the DB. */
const CHAT_DIR = path.join(__dirname, '..', 'uploads', 'chat');
fs.mkdirSync(CHAT_DIR, { recursive: true });
const ALLOWED_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.txt', '.csv', '.zip', '.webm', '.ogg', '.mp3', '.m4a', '.wav', '.mp4']);
const upload = multer({
  storage: multer.diskStorage({
    destination: CHAT_DIR,
    filename: (req, file, cb) => cb(null, `${crypto.randomBytes(16).toString('hex')}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, ALLOWED_EXT.has(path.extname(file.originalname).toLowerCase())),
});
const kindOf = (mime, ext, hint) => {
  if (hint === 'voice') return 'voice';
  if (mime === 'image/gif' || ext === '.gif') return 'gif';
  if (/^image\//.test(mime)) return 'image';
  if (/^audio\//.test(mime) || ['.webm', '.ogg', '.mp3', '.m4a', '.wav'].includes(ext)) return 'voice';
  return 'file';
};
const MSG_COLS = `m.id, m.sender_id AS "senderId", m.content, m.created_at AS "createdAt", m.read_at AS "readAt",
  m.kind, m.attachment_name AS "fileName", m.attachment_mime AS "fileMime", m.attachment_size AS "fileSize", m.duration_sec AS "duration",
  (m.attachment_path IS NOT NULL) AS "hasFile"`;

router.use(protect);

// Built-in animated GIFs shipped with the app (frontend/public/chat-gifs).
const BUILTIN_GIFS = new Set(['thank-you','good-morning','congrats','great-job','on-it','done','welcome','happy-birthday','coffee','lets-connect','brb','good-night','well-done','noted','happy-weekend','haha','teamwork','checking']);

// Helper: get-or-create the canonical thread row for a pair of users.
// Returns the thread id. Uses LEAST/GREATEST so insertion order doesn't matter.
async function getOrCreateThread(client, userA, userB) {
  if (userA === userB) throw new Error('Cannot open a chat with yourself');
  // Sort the pair so user_a_id < user_b_id (CHECK constraint).
  const [a, b] = userA < userB ? [userA, userB] : [userB, userA];
  const existing = await client.query(
    `SELECT id FROM chat_dm_threads WHERE user_a_id = $1 AND user_b_id = $2`,
    [a, b]
  );
  if (existing.rows.length > 0) return existing.rows[0].id;
  const created = await client.query(
    `INSERT INTO chat_dm_threads (user_a_id, user_b_id) VALUES ($1, $2) RETURNING id`,
    [a, b]
  );
  return created.rows[0].id;
}

// Helper: may these two people chat? Like any workplace chat, every active
// colleague can message any other directly — no request/accept step. Only a
// 'blocked' record between the pair, or an inactive/removed account, stops it.
async function areConnected(client, userA, userB) {
  if (!userA || !userB || userA === userB) return false;
  const r = await client.query(
    `SELECT
        EXISTS (SELECT 1 FROM employees WHERE id = $2 AND status = 'active' AND deleted_at IS NULL) AS active,
        EXISTS (SELECT 1 FROM chat_connections
                 WHERE status = 'blocked'
                   AND ((requester_id = $1 AND recipient_id = $2) OR (requester_id = $2 AND recipient_id = $1))) AS blocked`,
    [userA, userB]
  );
  return r.rows[0].active && !r.rows[0].blocked;
}

// ── GET /api/chat/contacts ──────────────────────────────────────────────────
// Returns three buckets: accepted contacts (with online flag + unread count
// + last-message preview), incoming pending requests, outgoing pending
// requests. One query per bucket so each can be paginated independently
// later if the user has many connections.
router.get('/contacts', async (req, res) => {
  try {
    const me = req.user._id;
    const acceptedRes = await pool.query(
      `WITH peers AS (
         SELECT DISTINCT ON (peer_id) peer_id, accepted_at FROM (
           SELECT CASE WHEN cc.requester_id = $1 THEN cc.recipient_id ELSE cc.requester_id END AS peer_id,
                  COALESCE(cc.accepted_at, cc.created_at) AS accepted_at
             FROM chat_connections cc
            WHERE cc.status IN ('accepted', 'pending')
              AND (cc.requester_id = $1 OR cc.recipient_id = $1)
           UNION ALL
           SELECT CASE WHEN t.user_a_id = $1 THEN t.user_b_id ELSE t.user_a_id END, t.created_at
             FROM chat_dm_threads t
            WHERE (t.user_a_id = $1 OR t.user_b_id = $1)
              AND EXISTS (SELECT 1 FROM chat_dm_messages m WHERE m.thread_id = t.id)
         ) x ORDER BY peer_id, accepted_at
       )
       SELECT e.id, e.first_name AS "firstName", e.last_name AS "lastName",
              e.employee_id AS "employeeId", e.email, e.designation, e.department,
              e.photo_url AS "photoUrl",
              p.accepted_at AS "connectedAt",
              (
                SELECT CASE m.kind WHEN 'image' THEN '📷 Photo' WHEN 'gif' THEN 'GIF' WHEN 'sticker' THEN 'GIF' WHEN 'voice' THEN '🎤 Voice message'
                                   WHEN 'file' THEN '📎 ' || COALESCE(m.attachment_name, 'File') ELSE m.content END
                  FROM chat_dm_messages m
                  JOIN chat_dm_threads t ON t.id = m.thread_id
                 WHERE (t.user_a_id = LEAST($1::uuid, e.id) AND t.user_b_id = GREATEST($1::uuid, e.id))
              ORDER BY m.created_at DESC LIMIT 1
              ) AS "lastMessage",
              (
                SELECT m.created_at FROM chat_dm_messages m
                  JOIN chat_dm_threads t ON t.id = m.thread_id
                 WHERE (t.user_a_id = LEAST($1::uuid, e.id) AND t.user_b_id = GREATEST($1::uuid, e.id))
              ORDER BY m.created_at DESC LIMIT 1
              ) AS "lastMessageAt",
              (
                SELECT COUNT(*)::int FROM chat_dm_messages m
                  JOIN chat_dm_threads t ON t.id = m.thread_id
                 WHERE (t.user_a_id = LEAST($1::uuid, e.id) AND t.user_b_id = GREATEST($1::uuid, e.id))
                   AND m.sender_id = e.id
                   AND m.read_at IS NULL
              ) AS "unreadCount"
         FROM peers p JOIN employees e ON e.id = p.peer_id AND e.deleted_at IS NULL
        ORDER BY "lastMessageAt" DESC NULLS LAST, e.first_name ASC`,
      [me]
    );
    // Tag each contact with current online state from the in-memory map.
    const accepted = acceptedRes.rows.map(c => ({
      ...c,
      online: chatHub.isOnline(c.id),
    }));

    const incomingRes = await pool.query(
      `SELECT cc.id AS "requestId", cc.created_at AS "requestedAt",
              e.id, e.first_name AS "firstName", e.last_name AS "lastName",
              e.employee_id AS "employeeId", e.designation, e.department,
              e.photo_url AS "photoUrl"
         FROM chat_connections cc JOIN employees e ON e.id = cc.requester_id
        WHERE cc.recipient_id = $1 AND cc.status = 'pending'
        ORDER BY cc.created_at DESC`,
      [me]
    );

    const outgoingRes = await pool.query(
      `SELECT cc.id AS "requestId", cc.created_at AS "requestedAt",
              e.id, e.first_name AS "firstName", e.last_name AS "lastName",
              e.employee_id AS "employeeId", e.designation, e.department,
              e.photo_url AS "photoUrl"
         FROM chat_connections cc JOIN employees e ON e.id = cc.recipient_id
        WHERE cc.requester_id = $1 AND cc.status = 'pending'
        ORDER BY cc.created_at DESC`,
      [me]
    );

    // Requests no longer gate chat; anything still pending simply shows as a
    // conversation above, so these buckets stay empty for older clients.
    void incomingRes; void outgoingRes;
    res.json({ success: true, data: { accepted, incoming: [], outgoing: [] } });
  } catch (err) {
    serverError(res, err);
  }
});

// ── GET /api/chat/search?q=... ──────────────────────────────────────────────
// Look up colleagues by name / email / employeeId to send a connection
// request to. Excludes the caller and anyone there's already an active
// connection record with (so the UI can show the right button).
router.get('/search', async (req, res) => {
  try {
    const me = req.user._id;
    const q = (req.query.q || '').trim().toLowerCase();
    const sel = `SELECT e.id, e.first_name AS "firstName", e.last_name AS "lastName",
              e.employee_id AS "employeeId", e.email, e.designation, e.department,
              e.photo_url AS "photoUrl", 'accepted' AS "connectionStatus"
         FROM employees e
        WHERE e.status = 'active' AND e.deleted_at IS NULL AND e.id <> $1`;
    if (req.query.id) {
      const one = await pool.query(`${sel} AND e.id = $2`, [me, req.query.id]);
      return res.json({ success: true, data: one.rows.map(x => ({ ...x, online: chatHub.isOnline(x.id) })) });
    }
    if (!q) {
      // Browse: my department first, then everyone, A–Z.
      const all = await pool.query(
        `${sel} ORDER BY (e.department IS NOT DISTINCT FROM (SELECT department FROM employees WHERE id = $1)) DESC, e.first_name ASC LIMIT 200`, [me]);
      return res.json({ success: true, data: all.rows.map(x => ({ ...x, online: chatHub.isOnline(x.id) })) });
    }
    const r = await pool.query(
      `SELECT e.id, e.first_name AS "firstName", e.last_name AS "lastName",
              e.employee_id AS "employeeId", e.email, e.designation, e.department,
              e.photo_url AS "photoUrl",
              'accepted' AS "connectionStatus"
         FROM employees e
        WHERE e.status = 'active' AND e.deleted_at IS NULL AND e.id <> $1
          AND (LOWER(e.first_name) LIKE $2
            OR LOWER(e.last_name)  LIKE $2
            OR LOWER(e.email)      LIKE $2
            OR LOWER(e.employee_id) LIKE $2)
        ORDER BY e.first_name ASC LIMIT 20`,
      [me, `%${q}%`]
    );
    res.json({ success: true, data: r.rows.map(x => ({ ...x, online: chatHub.isOnline(x.id) })) });
  } catch (err) {
    serverError(res, err);
  }
});

// ── POST /api/chat/connect/:userId ──────────────────────────────────────────
// Send a connection request. Idempotent: if a row already exists (pending /
// accepted / declined / blocked), return its current state instead of erroring.
router.post('/connect/:userId', async (req, res) => {
  try {
    const me = req.user._id;
    const peer = req.params.userId;
    if (me === peer) return res.status(400).json({ success: false, message: 'Cannot connect to yourself' });

    // Re-use any existing row in either direction so we don't get duplicate
    // pending requests across the two users.
    const existing = await pool.query(
      `SELECT id, status, requester_id FROM chat_connections
        WHERE (requester_id = $1 AND recipient_id = $2)
           OR (requester_id = $2 AND recipient_id = $1)
        LIMIT 1`,
      [me, peer]
    );
    if (existing.rows.length > 0) {
      return res.json({ success: true, data: existing.rows[0] });
    }
    const r = await pool.query(
      `INSERT INTO chat_connections (requester_id, recipient_id, status)
       VALUES ($1, $2, 'pending') RETURNING id, status`,
      [me, peer]
    );
    // Two channels: a live 'connection-request' so the chat sidebar
    // updates instantly, and a persisted notification so the bell shows
    // it even after the recipient closes the chat tab.
    chatHub.send(peer, {
      type: 'connection-request',
      from: { id: me, firstName: req.user.firstName, lastName: req.user.lastName, employeeId: req.user.employeeId },
    });
    const fromName = `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() || 'A colleague';
    // Await so a DB failure surfaces in logs (was previously a silent
    // fire-and-forget that drifted unread counts when /notifications failed).
    await createNotification(peer, 'chat',
      `${fromName} wants to chat`,
      `${fromName} sent you a connection request.`,
      `/chat`);
    res.json({ success: true, data: r.rows[0] });
  } catch (err) {
    serverError(res, err);
  }
});

// ── POST /api/chat/connect/:userId/accept ───────────────────────────────────
router.post('/connect/:userId/accept', async (req, res) => {
  const client = await pool.connect();
  try {
    const me = req.user._id;
    const peer = req.params.userId;
    await client.query('BEGIN');
    // Only the *recipient* of a pending request can accept it.
    const r = await client.query(
      `UPDATE chat_connections
          SET status = 'accepted', accepted_at = NOW()
        WHERE requester_id = $1 AND recipient_id = $2 AND status = 'pending'
        RETURNING id`,
      [peer, me]
    );
    if (r.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ success: false, message: 'No pending request from this user' });
    }
    // Pre-create the thread so both sides can start messaging immediately.
    await getOrCreateThread(client, me, peer);
    await client.query('COMMIT');

    chatHub.send(peer, { type: 'connection-accepted', by: { id: me, firstName: req.user.firstName, lastName: req.user.lastName } });
    const acceptName = `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() || 'A colleague';
    await createNotification(peer, 'chat',
      `${acceptName} accepted your request`,
      `You can now message ${acceptName}.`,
      `/chat?user=${me}`);
    res.json({ success: true });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    serverError(res, err);
  } finally {
    client.release();
  }
});

// ── POST /api/chat/connect/:userId/decline ──────────────────────────────────
router.post('/connect/:userId/decline', async (req, res) => {
  try {
    const me = req.user._id;
    const peer = req.params.userId;
    const r = await pool.query(
      `UPDATE chat_connections
          SET status = 'declined'
        WHERE requester_id = $1 AND recipient_id = $2 AND status = 'pending'
        RETURNING id`,
      [peer, me]
    );
    if (r.rowCount === 0) return res.status(404).json({ success: false, message: 'No pending request' });
    res.json({ success: true });
  } catch (err) {
    serverError(res, err);
  }
});

// ── DELETE /api/chat/connect/:userId ────────────────────────────────────────
// Withdraw a pending request you sent. Useful "I clicked the wrong person" UX.
router.delete('/connect/:userId', async (req, res) => {
  try {
    const me = req.user._id;
    const peer = req.params.userId;
    const r = await pool.query(
      `DELETE FROM chat_connections
        WHERE requester_id = $1 AND recipient_id = $2 AND status = 'pending'`,
      [me, peer]
    );
    if (r.rowCount === 0) return res.status(404).json({ success: false, message: 'No pending request to cancel' });
    res.json({ success: true });
  } catch (err) {
    serverError(res, err);
  }
});

// ── GET /api/chat/threads/:userId/messages?before=...&limit=50 ──────────────
// Paginated history. `before` is an ISO timestamp; results are returned
// newest-first but should be rendered oldest-first in the UI (it just
// makes the cursor logic simpler — pass the OLDEST returned timestamp
// as `before` on the next page).
router.get('/threads/:userId/messages', async (req, res) => {
  try {
    const me = req.user._id;
    const peer = req.params.userId;
    if (!(await areConnected(pool, me, peer))) {
      return res.status(403).json({ success: false, message: 'You can’t message this person' });
    }
    const limit  = Math.min(Math.max(parseInt(req.query.limit) || 50, 1), 100);
    const before = req.query.before || null;
    const [a, b] = me < peer ? [me, peer] : [peer, me];
    const args = [a, b, limit];
    let cursor = '';
    if (before) { args.push(before); cursor = `AND m.created_at < $${args.length}`; }
    const r = await pool.query(
      `SELECT ${MSG_COLS}
         FROM chat_dm_messages m
         JOIN chat_dm_threads t ON t.id = m.thread_id
        WHERE t.user_a_id = $1 AND t.user_b_id = $2
              ${cursor}
        ORDER BY m.created_at DESC LIMIT $3`,
      args
    );
    res.json({ success: true, data: r.rows });
  } catch (err) {
    serverError(res, err);
  }
});

// ── POST /api/chat/threads/:userId/messages ─────────────────────────────────
router.post('/threads/:userId/messages', async (req, res) => {
  const client = await pool.connect();
  try {
    const me = req.user._id;
    const peer = req.params.userId;
    const gif = req.body?.gif ? String(req.body.gif) : null;
    if (gif && !BUILTIN_GIFS.has(gif)) return res.status(400).json({ success: false, message: 'Unknown GIF' });
    const kind = gif ? 'sticker' : 'text';
    const content = gif || String(req.body?.content || '').trim();
    if (!content) return res.status(400).json({ success: false, message: 'Content required' });
    if (content.length > 4000) return res.status(400).json({ success: false, message: 'Message too long (max 4000 chars)' });
    if (!(await areConnected(client, me, peer))) {
      return res.status(403).json({ success: false, message: 'You can’t message this person' });
    }

    await client.query('BEGIN');
    const threadId = await getOrCreateThread(client, me, peer);
    const ins = await client.query(
      `INSERT INTO chat_dm_messages (thread_id, sender_id, content, kind)
       VALUES ($1, $2, $3, $4) RETURNING id, created_at AS "createdAt"`,
      [threadId, me, content, kind]
    );
    await client.query(`UPDATE chat_dm_threads SET last_message_at = NOW() WHERE id = $1`, [threadId]);
    await client.query('COMMIT');

    const message = {
      id: ins.rows[0].id,
      senderId: me,
      threadId,
      content,
      kind,
      createdAt: ins.rows[0].createdAt,
      readAt: null,
    };
    // Push to the recipient. We do NOT echo to the sender's own sockets —
    // the sender already received the message in the HTTP response and
    // inserts it directly into local state; echoing would just need to be
    // de-duped client-side. (If you add a multi-tab "see my own sends on
    // my other devices" feature later, attach peerId to the payload and
    // bring back chatHub.send(me, ...).)
    chatHub.send(peer, { type: 'message', message, peerId: me });

    // Persisted notification so the bell badge fires even if the recipient
    // doesn't have the chat tab open. We DON'T create a notification when
    // the recipient is currently viewing this conversation (they'll see it
    // live in the chat itself) — that's handled client-side by markRead.
    // For now: always notify; the topbar grouping de-dups so a flurry of
    // messages from one peer doesn't spam the dropdown.
    const senderName = `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() || 'A colleague';
    const preview = content.length > 80 ? content.slice(0, 80) + '…' : content;
    await createNotification(peer, 'chat',
      `New message from ${senderName}`,
      preview,
      `/chat?user=${me}`);
    res.json({ success: true, data: message });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    serverError(res, err);
  } finally {
    client.release();
  }
});

// ── POST /api/chat/threads/:userId/read ─────────────────────────────────────
// Mark every message from `:userId` in this thread as read. The peer gets a
// 'read' event so their UI can update the read receipts immediately.
router.post('/threads/:userId/read', async (req, res) => {
  try {
    const me = req.user._id;
    const peer = req.params.userId;
    const [a, b] = me < peer ? [me, peer] : [peer, me];
    const r = await pool.query(
      `UPDATE chat_dm_messages
          SET read_at = NOW()
        WHERE thread_id = (SELECT id FROM chat_dm_threads WHERE user_a_id = $1 AND user_b_id = $2)
          AND sender_id = $3
          AND read_at IS NULL`,
      [a, b, peer]
    );
    if (r.rowCount > 0) {
      chatHub.send(peer, { type: 'read', by: me, at: new Date().toISOString() });
    }
    res.json({ success: true, updated: r.rowCount });
  } catch (err) {
    serverError(res, err);
  }
});

// ── POST /api/chat/threads/:userId/attachments ───────────────────────────────
// multipart: file (required), caption (optional), kind=voice, duration (s).
router.post('/threads/:userId/attachments', (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, message: err.code === 'LIMIT_FILE_SIZE' ? 'That file is over 20 MB' : 'Could not read that file' });
    next();
  });
}, async (req, res) => {
  const client = await pool.connect();
  try {
    const me = req.user._id;
    const peer = req.params.userId;
    if (!req.file) return res.status(400).json({ success: false, message: 'This file type is not supported' });
    if (!(await areConnected(client, me, peer))) {
      fs.unlink(req.file.path, () => {});
      return res.status(403).json({ success: false, message: 'You can’t message this person' });
    }
    const ext = path.extname(req.file.originalname).toLowerCase();
    const kind = kindOf(req.file.mimetype, ext, req.body?.kind);
    const caption = String(req.body?.caption || '').trim().slice(0, 4000);
    const duration = req.body?.duration ? Math.min(3600, Number(req.body.duration) || 0) : null;
    await client.query('BEGIN');
    const threadId = await getOrCreateThread(client, me, peer);
    const ins = await client.query(
      `INSERT INTO chat_dm_messages (thread_id, sender_id, content, kind, attachment_path, attachment_name, attachment_mime, attachment_size, duration_sec)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, created_at AS "createdAt"`,
      [threadId, me, caption, kind, path.basename(req.file.path), req.file.originalname.slice(0, 255), req.file.mimetype, req.file.size, duration]);
    await client.query(`UPDATE chat_dm_threads SET last_message_at = NOW() WHERE id = $1`, [threadId]);
    await client.query('COMMIT');
    const message = {
      id: ins.rows[0].id, senderId: me, threadId, content: caption, createdAt: ins.rows[0].createdAt, readAt: null,
      kind, fileName: req.file.originalname, fileMime: req.file.mimetype, fileSize: req.file.size, duration, hasFile: true,
    };
    chatHub.send(peer, { type: 'message', message, peerId: me });
    const senderName = `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() || 'A colleague';
    const label = { image: 'sent a photo', gif: 'sent a GIF', voice: 'sent a voice message', file: `sent ${req.file.originalname}` }[kind];
    await createNotification(peer, 'chat', `New message from ${senderName}`, `${senderName} ${label}`, `/chat?user=${me}`);
    res.json({ success: true, data: message });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (req.file) fs.unlink(req.file.path, () => {});
    serverError(res, err);
  } finally { client.release(); }
});

// ── GIF search (Google Tenor) ────────────────────────────────────────────────
// The browser never talks to Tenor for search: the backend holds the key and
// forwards only the search words. Set TENOR_API_KEY to switch it on.
const TENOR = 'https://tenor.googleapis.com/v2';
const tenorKey = () => process.env.TENOR_API_KEY || '';
const pickGif = (r) => {
  const f = r.media_formats || {};
  const prev = f.tinygif || f.nanogif || f.gif;
  const full = f.gif || f.mediumgif || f.tinygif;
  if (!prev || !full) return null;
  return { id: r.id, title: r.content_description || r.title || 'GIF', preview: prev.url, url: full.url,
    w: prev.dims?.[0] || 200, h: prev.dims?.[1] || 150, size: full.size || 0 };
};
const tenorGet = async (endpoint, params) => {
  const qs = new URLSearchParams({ key: tenorKey(), client_key: 'nxt_people_chat', media_filter: 'tinygif,gif,mediumgif',
    contentfilter: 'medium', locale: 'en_IN', ...params });
  const r = await fetch(`${TENOR}/${endpoint}?${qs}`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`Tenor ${r.status}`);
  return r.json();
};

// GET /api/chat/gifs?q=&pos=   (empty q → trending)
router.get('/gifs', async (req, res) => {
  if (!tenorKey()) return res.json({ success: true, enabled: false, items: [] });
  try {
    const q = String(req.query.q || '').trim().slice(0, 80);
    const params = { limit: '24' };
    if (req.query.pos) params.pos = String(req.query.pos).slice(0, 100);
    const data = q ? await tenorGet('search', { q, ...params }) : await tenorGet('featured', params);
    res.json({ success: true, enabled: true, items: (data.results || []).map(pickGif).filter(Boolean), next: data.next || null });
  } catch (err) {
    res.status(502).json({ success: false, enabled: true, message: 'GIF search is not reachable right now' });
  }
});

// POST /api/chat/threads/:userId/gif  { id }
// Looks the GIF up on Tenor by id (never trusts a URL from the browser),
// downloads it and stores it like any other attachment.
router.post('/threads/:userId/gif', async (req, res) => {
  if (!tenorKey()) return res.status(400).json({ success: false, message: 'GIF search is not set up' });
  const id = String(req.body?.id || '');
  if (!/^\d{1,30}$/.test(id)) return res.status(400).json({ success: false, message: 'Pick a GIF' });
  const client = await pool.connect();
  let file = null;
  try {
    const me = req.user._id;
    const peer = req.params.userId;
    if (!(await areConnected(client, me, peer))) return res.status(403).json({ success: false, message: 'You can’t message this person' });
    const data = await tenorGet('posts', { ids: id });
    const g = (data.results || []).map(pickGif).filter(Boolean)[0];
    if (!g) return res.status(404).json({ success: false, message: 'That GIF is no longer available' });
    const src = new URL(g.url);
    if (src.protocol !== 'https:' || !/(^|\.)tenor\.com$/.test(src.hostname)) return res.status(400).json({ success: false, message: 'Bad GIF source' });
    const dl = await fetch(src, { signal: AbortSignal.timeout(15000) });
    if (!dl.ok) throw new Error(`GIF download ${dl.status}`);
    const buf = Buffer.from(await dl.arrayBuffer());
    if (buf.length > 20 * 1024 * 1024 || buf.slice(0, 3).toString() !== 'GIF') return res.status(400).json({ success: false, message: 'That GIF is too large' });
    file = path.join(CHAT_DIR, `${crypto.randomBytes(16).toString('hex')}.gif`);
    fs.writeFileSync(file, buf);
    const name = `${g.title.replace(/[^\w\s-]/g, '').trim().slice(0, 60) || 'GIF'}.gif`;
    await client.query('BEGIN');
    const threadId = await getOrCreateThread(client, me, peer);
    const ins = await client.query(
      `INSERT INTO chat_dm_messages (thread_id, sender_id, content, kind, attachment_path, attachment_name, attachment_mime, attachment_size)
       VALUES ($1,$2,'','gif',$3,$4,'image/gif',$5) RETURNING id, created_at AS "createdAt"`,
      [threadId, me, path.basename(file), name, buf.length]);
    await client.query(`UPDATE chat_dm_threads SET last_message_at = NOW() WHERE id = $1`, [threadId]);
    await client.query('COMMIT');
    const message = { id: ins.rows[0].id, senderId: me, threadId, content: '', createdAt: ins.rows[0].createdAt, readAt: null,
      kind: 'gif', fileName: name, fileMime: 'image/gif', fileSize: buf.length, duration: null, hasFile: true };
    chatHub.send(peer, { type: 'message', message, peerId: me });
    const senderName = `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() || 'A colleague';
    await createNotification(peer, 'chat', `New message from ${senderName}`, `${senderName} sent a GIF`, `/chat?user=${me}`);
    res.json({ success: true, data: message });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (file) fs.unlink(file, () => {});
    serverError(res, err);
  } finally { client.release(); }
});

// ── GET /api/chat/attachments/:messageId ─────────────────────────────────────
// Only the two people in the conversation can open it.
router.get('/attachments/:messageId', async (req, res) => {
  try {
    const me = req.user._id;
    const r = await pool.query(
      `SELECT m.attachment_path AS p, m.attachment_name AS n, m.attachment_mime AS t
         FROM chat_dm_messages m JOIN chat_dm_threads th ON th.id = m.thread_id
        WHERE m.id = $1 AND (th.user_a_id = $2 OR th.user_b_id = $2)`, [req.params.messageId, me]);
    const row = r.rows[0];
    if (!row?.p) return res.status(404).json({ success: false, message: 'Not found' });
    const file = path.join(CHAT_DIR, path.basename(row.p));
    if (!fs.existsSync(file)) return res.status(404).json({ success: false, message: 'File missing' });
    res.setHeader('Content-Type', row.t || 'application/octet-stream');
    res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(row.n || 'file')}`);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    fs.createReadStream(file).pipe(res);
  } catch (err) { serverError(res, err); }
});

// ── GET /api/chat/unread ────────────────────────────────────────────────────
// Total unread count across all threads — for the Topbar badge.
router.get('/unread', async (req, res) => {
  try {
    const me = req.user._id;
    const r = await pool.query(
      `SELECT COUNT(*)::int AS unread
         FROM chat_dm_messages m
         JOIN chat_dm_threads t ON t.id = m.thread_id
        WHERE m.read_at IS NULL
          AND m.sender_id <> $1
          AND (t.user_a_id = $1 OR t.user_b_id = $1)`,
      [me]
    );
    res.json({ success: true, unread: r.rows[0].unread });
  } catch (err) {
    serverError(res, err);
  }
});

module.exports = router;
