/**
 * People engagement — company wall (posts, kudos, polls), anonymous
 * suggestion box, and short surveys.
 *
 *   WALL         GET  /wall                    feed (newest first, ?before=ISO for older)
 *                POST /wall                    {kind:'post'|'kudos'|'poll', body, kudosTo?, badge?, options?[], endsAt?}
 *                DELETE /wall/:id              author or HR
 *                POST /wall/:id/like           toggle
 *                GET/POST /wall/:id/comments   list / add
 *                DELETE /wall/comments/:id     author or HR
 *                POST /wall/:id/vote           {optionId}
 *                GET  /wall/kudos/leaderboard  most kudos received this month
 *   SUGGESTIONS  POST /suggestions             {body, category, anonymous}
 *                GET  /suggestions/mine        the ones I signed
 *                GET  /suggestions             HR: all  ·  PATCH /suggestions/:id {status,hrNote}
 *   SURVEYS      GET  /surveys                 open ones for me (+ everything for HR)
 *                POST /surveys                 HR: create with questions
 *                GET  /surveys/:id             questions
 *                POST /surveys/:id/respond     {answers:[{questionId, num?, text?}]}
 *                GET  /surveys/:id/results     HR: totals, never who said what when anonymous
 *                PATCH /surveys/:id            HR: {status}
 */
const express = require('express');
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { isFullAccess } = require('../utils/roles');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');

const router = express.Router();
router.use(protect);

const HR = ['admin', 'director', 'hr_admin'];
const bad = (res, message, code = 400) => res.status(code).json({ success: false, message });
const clean = (v, max = 2000) => { const t = String(v ?? '').trim(); return t ? t.slice(0, max) : null; };
const BADGES = ['thanks', 'teamwork', 'above_beyond', 'innovation', 'helping_hand', 'customer_first'];

const person = (alias) => `json_build_object('_id', ${alias}.id, 'firstName', ${alias}.first_name, 'lastName', ${alias}.last_name,
  'designation', ${alias}.designation, 'photoUrl', ${alias}.photo_url)`;

/* ───────────────────────── WALL ───────────────────────── */
async function loadPosts(where, params, me) {
  const rows = (await pool.query(
    `SELECT p.id AS "_id", p.kind, p.body, p.badge, p.created_at AS "createdAt", p.poll_ends_at AS "pollEndsAt",
            ${person('a')} AS author,
            CASE WHEN k.id IS NULL THEN NULL ELSE ${person('k')} END AS "kudosTo",
            (SELECT COUNT(*)::int FROM wall_likes l WHERE l.post_id=p.id) AS likes,
            EXISTS (SELECT 1 FROM wall_likes l WHERE l.post_id=p.id AND l.employee_id=$1) AS "likedByMe",
            (SELECT COUNT(*)::int FROM wall_comments c WHERE c.post_id=p.id) AS comments
       FROM wall_posts p
       JOIN employees a ON a.id=p.author_id
       LEFT JOIN employees k ON k.id=p.kudos_to
      WHERE p.deleted_at IS NULL ${where}
      ORDER BY p.created_at DESC LIMIT 20`, [me, ...params])).rows;
  const polls = rows.filter(r => r.kind === 'poll').map(r => r._id);
  if (polls.length) {
    const opts = (await pool.query(
      `SELECT o.id AS "_id", o.post_id, o.label,
              (SELECT COUNT(*)::int FROM wall_poll_votes v WHERE v.option_id=o.id) AS votes
         FROM wall_poll_options o WHERE o.post_id = ANY($1::uuid[]) ORDER BY o.sort_order`, [polls])).rows;
    const mine = (await pool.query(`SELECT post_id, option_id FROM wall_poll_votes WHERE employee_id=$1 AND post_id = ANY($2::uuid[])`, [me, polls])).rows;
    for (const r of rows.filter(x => x.kind === 'poll')) {
      r.options = opts.filter(o => o.post_id === r._id).map(({ post_id, ...o }) => o);
      r.myVote = mine.find(m => m.post_id === r._id)?.option_id || null;
      r.totalVotes = r.options.reduce((n, o) => n + o.votes, 0);
      r.closed = !!(r.pollEndsAt && new Date(r.pollEndsAt) < new Date());
    }
  }
  return rows;
}

router.get('/wall/kudos/leaderboard', async (_req, res) => {
  try {
    const r = await pool.query(
      `SELECT ${person('e')} AS employee, COUNT(*)::int AS kudos
         FROM wall_posts p JOIN employees e ON e.id=p.kudos_to
        WHERE p.kind='kudos' AND p.deleted_at IS NULL AND p.created_at >= date_trunc('month', NOW())
        GROUP BY e.id ORDER BY kudos DESC, e.first_name LIMIT 5`);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.get('/wall', async (req, res) => {
  try {
    const before = req.query.before && !Number.isNaN(Date.parse(req.query.before)) ? req.query.before : null;
    const rows = await loadPosts(before ? 'AND p.created_at < $2' : '', before ? [before] : [], req.user._id);
    res.json({ success: true, data: rows, hasMore: rows.length === 20 });
  } catch (err) { serverError(res, err); }
});

router.post('/wall', async (req, res) => {
  const client = await pool.connect();
  try {
    const kind = String(req.body?.kind || 'post');
    const body = clean(req.body?.body, 1500);
    if (!['post', 'kudos', 'poll'].includes(kind)) return bad(res, 'Invalid post type');
    if (!body) return bad(res, kind === 'poll' ? 'Ask a question' : 'Write something first');
    let kudosTo = null, badge = null, options = [], endsAt = null;
    if (kind === 'kudos') {
      kudosTo = String(req.body?.kudosTo || '');
      if (!kudosTo) return bad(res, 'Choose who you are thanking');
      if (kudosTo === String(req.user._id)) return bad(res, 'You can’t send kudos to yourself');
      const exists = (await pool.query(`SELECT 1 FROM employees WHERE id=$1 AND deleted_at IS NULL`, [kudosTo])).rows.length;
      if (!exists) return bad(res, 'Employee not found', 404);
      badge = BADGES.includes(req.body?.badge) ? req.body.badge : 'thanks';
    }
    if (kind === 'poll') {
      options = [...new Set((Array.isArray(req.body?.options) ? req.body.options : []).map(o => clean(o, 120)).filter(Boolean))];
      if (options.length < 2 || options.length > 6) return bad(res, 'A poll needs 2 to 6 different options');
      if (req.body?.endsAt) { const d = new Date(req.body.endsAt); if (Number.isNaN(d.getTime()) || d < new Date()) return bad(res, 'Pick an end time in the future'); endsAt = d.toISOString(); }
    }
    await client.query('BEGIN');
    const p = (await client.query(
      `INSERT INTO wall_posts (author_id,kind,body,kudos_to,badge,poll_ends_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [req.user._id, kind, body, kudosTo, badge, endsAt])).rows[0];
    for (let i = 0; i < options.length; i++)
      await client.query(`INSERT INTO wall_poll_options (post_id,label,sort_order) VALUES ($1,$2,$3)`, [p.id, options[i], i]);
    await client.query('COMMIT');
    const [post] = await loadPosts('AND p.id=$2', [p.id], req.user._id);
    res.status(201).json({ success: true, data: post });
  } catch (err) { await client.query('ROLLBACK').catch(() => {}); serverError(res, err); } finally { client.release(); }
});

router.delete('/wall/comments/:id', async (req, res) => {
  try {
    const c = (await pool.query(`SELECT author_id FROM wall_comments WHERE id=$1`, [req.params.id])).rows[0];
    if (!c) return bad(res, 'Comment not found', 404);
    if (String(c.author_id) !== String(req.user._id) && !isFullAccess(req.user.role)) return bad(res, 'You can only remove your own comment', 403);
    await pool.query(`DELETE FROM wall_comments WHERE id=$1`, [req.params.id]);
    res.json({ success: true });
  } catch (err) { serverError(res, err); }
});

router.delete('/wall/:id', async (req, res) => {
  try {
    const p = (await pool.query(`SELECT author_id FROM wall_posts WHERE id=$1 AND deleted_at IS NULL`, [req.params.id])).rows[0];
    if (!p) return bad(res, 'Post not found', 404);
    const mine = String(p.author_id) === String(req.user._id);
    if (!mine && !isFullAccess(req.user.role)) return bad(res, 'You can only remove your own post', 403);
    await pool.query(`UPDATE wall_posts SET deleted_at=NOW() WHERE id=$1`, [req.params.id]);
    if (!mine) await logAudit(req, { action: 'DELETE', resource: 'Wall post', resourceId: req.params.id, changes: { removedBy: 'hr' } });
    res.json({ success: true, message: 'Post removed' });
  } catch (err) { serverError(res, err); }
});

router.post('/wall/:id/like', async (req, res) => {
  try {
    const ok = (await pool.query(`SELECT 1 FROM wall_posts WHERE id=$1 AND deleted_at IS NULL`, [req.params.id])).rows.length;
    if (!ok) return bad(res, 'Post not found', 404);
    const del = await pool.query(`DELETE FROM wall_likes WHERE post_id=$1 AND employee_id=$2`, [req.params.id, req.user._id]);
    if (!del.rowCount) await pool.query(`INSERT INTO wall_likes (post_id,employee_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [req.params.id, req.user._id]);
    const n = (await pool.query(`SELECT COUNT(*)::int n FROM wall_likes WHERE post_id=$1`, [req.params.id])).rows[0].n;
    res.json({ success: true, data: { liked: !del.rowCount, likes: n } });
  } catch (err) { serverError(res, err); }
});

router.get('/wall/:id/comments', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT c.id AS "_id", c.body, c.created_at AS "createdAt", ${person('a')} AS author
         FROM wall_comments c JOIN employees a ON a.id=c.author_id WHERE c.post_id=$1 ORDER BY c.created_at`, [req.params.id]);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.post('/wall/:id/comments', async (req, res) => {
  try {
    const body = clean(req.body?.body, 800);
    if (!body) return bad(res, 'Write a comment first');
    const ok = (await pool.query(`SELECT 1 FROM wall_posts WHERE id=$1 AND deleted_at IS NULL`, [req.params.id])).rows.length;
    if (!ok) return bad(res, 'Post not found', 404);
    const c = (await pool.query(`INSERT INTO wall_comments (post_id,author_id,body) VALUES ($1,$2,$3) RETURNING id`, [req.params.id, req.user._id, body])).rows[0];
    const row = (await pool.query(
      `SELECT c.id AS "_id", c.body, c.created_at AS "createdAt", ${person('a')} AS author FROM wall_comments c JOIN employees a ON a.id=c.author_id WHERE c.id=$1`, [c.id])).rows[0];
    res.status(201).json({ success: true, data: row });
  } catch (err) { serverError(res, err); }
});

router.post('/wall/:id/vote', async (req, res) => {
  try {
    const p = (await pool.query(`SELECT poll_ends_at FROM wall_posts WHERE id=$1 AND kind='poll' AND deleted_at IS NULL`, [req.params.id])).rows[0];
    if (!p) return bad(res, 'Poll not found', 404);
    if (p.poll_ends_at && new Date(p.poll_ends_at) < new Date()) return bad(res, 'This poll has closed', 409);
    const opt = (await pool.query(`SELECT 1 FROM wall_poll_options WHERE id=$1 AND post_id=$2`, [req.body?.optionId, req.params.id])).rows.length;
    if (!opt) return bad(res, 'Pick one of the options');
    // One vote each; voting again changes your answer.
    await pool.query(
      `INSERT INTO wall_poll_votes (post_id,employee_id,option_id) VALUES ($1,$2,$3)
       ON CONFLICT (post_id,employee_id) DO UPDATE SET option_id=EXCLUDED.option_id, voted_at=NOW()`, [req.params.id, req.user._id, req.body.optionId]);
    const [post] = await loadPosts('AND p.id=$2', [req.params.id], req.user._id);
    res.json({ success: true, data: post });
  } catch (err) {
    if (err.code === '22P02') return bad(res, 'Pick one of the options');
    serverError(res, err);
  }
});

/* ───────────────────── SUGGESTIONS ───────────────────── */
const CATS = ['idea', 'concern', 'praise', 'other'];
const SUG_STATUS = ['new', 'seen', 'actioned', 'closed'];

router.post('/suggestions', async (req, res) => {
  try {
    const body = clean(req.body?.body, 2000);
    const category = CATS.includes(req.body?.category) ? req.body.category : 'idea';
    if (!body || body.length < 5) return bad(res, 'Tell us a little more');
    const anonymous = req.body?.anonymous !== false; // anonymous unless the person chooses to sign
    // An anonymous suggestion never records who sent it.
    await pool.query(`INSERT INTO suggestions (author_id,category,body) VALUES ($1,$2,$3)`, [anonymous ? null : req.user._id, category, body]);
    res.status(201).json({ success: true, message: anonymous ? 'Sent anonymously. Thank you for speaking up.' : 'Sent. Thank you!' });
  } catch (err) { serverError(res, err); }
});

router.get('/suggestions/mine', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT id AS "_id", category, body, status, hr_note AS "hrNote", created_at AS "createdAt" FROM suggestions WHERE author_id=$1 ORDER BY created_at DESC`, [req.user._id]);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.get('/suggestions', authorize(...HR), async (_req, res) => {
  try {
    const r = await pool.query(
      `SELECT s.id AS "_id", s.category, s.body, s.status, s.hr_note AS "hrNote", s.created_at AS "createdAt",
              CASE WHEN e.id IS NULL THEN NULL ELSE ${person('e')} END AS author
         FROM suggestions s LEFT JOIN employees e ON e.id=s.author_id ORDER BY (s.status='new') DESC, s.created_at DESC`);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.patch('/suggestions/:id', authorize(...HR), async (req, res) => {
  try {
    if (req.body?.status && !SUG_STATUS.includes(req.body.status)) return bad(res, 'Invalid status');
    const r = await pool.query(
      `UPDATE suggestions SET status=COALESCE($1,status), hr_note=CASE WHEN $2::text IS NULL THEN hr_note ELSE NULLIF($2::text,'') END, updated_at=NOW() WHERE id=$3 RETURNING id`,
      [req.body?.status || null, req.body?.hrNote === undefined ? null : String(req.body.hrNote).slice(0, 1000), req.params.id]);
    if (!r.rows.length) return bad(res, 'Not found', 404);
    res.json({ success: true, message: 'Updated' });
  } catch (err) { serverError(res, err); }
});

/* ─────────────────────── SURVEYS ─────────────────────── */
const closed = (s) => s.status === 'closed' || (s.closes_at && new Date(s.closes_at) < new Date());

router.get('/surveys', async (req, res) => {
  try {
    const hr = isFullAccess(req.user.role);
    const r = await pool.query(
      `SELECT s.id AS "_id", s.title, s.description, s.anonymous, s.status, s.closes_at AS "closesAt", s.created_at AS "createdAt",
              (SELECT COUNT(*)::int FROM survey_questions q WHERE q.survey_id=s.id) AS "questionCount",
              (SELECT COUNT(*)::int FROM survey_participants p WHERE p.survey_id=s.id) AS "responseCount",
              EXISTS (SELECT 1 FROM survey_participants p WHERE p.survey_id=s.id AND p.employee_id=$1) AS "answered"
         FROM surveys s
        WHERE ${hr ? 'TRUE' : `s.status IN ('open','closed')`}
        ORDER BY s.created_at DESC`, [req.user._id]);
    res.json({ success: true, data: r.rows.map(s => ({ ...s, isClosed: closed({ status: s.status, closes_at: s.closesAt }) })) });
  } catch (err) { serverError(res, err); }
});

router.post('/surveys', authorize(...HR), async (req, res) => {
  const client = await pool.connect();
  try {
    const title = clean(req.body?.title, 160);
    const qs = Array.isArray(req.body?.questions) ? req.body.questions : [];
    if (!title) return bad(res, 'Give the survey a title');
    if (!qs.length || qs.length > 20) return bad(res, 'Add between 1 and 20 questions');
    const questions = [];
    for (const q of qs) {
      const prompt = clean(q?.prompt, 300), kind = q?.kind;
      if (!prompt || !['rating', 'text', 'choice'].includes(kind)) return bad(res, 'Every question needs wording and a type');
      const options = kind === 'choice' ? [...new Set((q.options || []).map(o => clean(o, 120)).filter(Boolean))] : [];
      if (kind === 'choice' && (options.length < 2 || options.length > 8)) return bad(res, 'A multiple-choice question needs 2 to 8 options');
      questions.push({ prompt, kind, options });
    }
    let closesAt = null;
    if (req.body?.closesAt) { const d = new Date(req.body.closesAt); if (Number.isNaN(d.getTime())) return bad(res, 'Invalid closing date'); closesAt = d.toISOString(); }
    await client.query('BEGIN');
    const s = (await client.query(
      `INSERT INTO surveys (title,description,anonymous,closes_at,created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [title, clean(req.body?.description, 500), req.body?.anonymous !== false, closesAt, req.user._id])).rows[0];
    for (let i = 0; i < questions.length; i++)
      await client.query(`INSERT INTO survey_questions (survey_id,kind,prompt,options,sort_order) VALUES ($1,$2,$3,$4::jsonb,$5)`,
        [s.id, questions[i].kind, questions[i].prompt, JSON.stringify(questions[i].options), i]);
    await client.query('COMMIT');
    await logAudit(req, { action: 'CREATE', resource: 'Survey', resourceId: s.id, changes: { title } });
    res.status(201).json({ success: true, data: { _id: s.id }, message: 'Survey published' });
  } catch (err) { await client.query('ROLLBACK').catch(() => {}); serverError(res, err); } finally { client.release(); }
});

router.get('/surveys/:id', async (req, res) => {
  try {
    const s = (await pool.query(
      `SELECT id AS "_id", title, description, anonymous, status, closes_at AS "closesAt",
              EXISTS (SELECT 1 FROM survey_participants p WHERE p.survey_id=surveys.id AND p.employee_id=$2) AS answered
         FROM surveys WHERE id=$1`, [req.params.id, req.user._id])).rows[0];
    if (!s) return bad(res, 'Survey not found', 404);
    s.isClosed = closed({ status: s.status, closes_at: s.closesAt });
    s.questions = (await pool.query(`SELECT id AS "_id", kind, prompt, options FROM survey_questions WHERE survey_id=$1 ORDER BY sort_order`, [req.params.id])).rows;
    res.json({ success: true, data: s });
  } catch (err) { if (err.code === '22P02') return bad(res, 'Survey not found', 404); serverError(res, err); }
});

router.post('/surveys/:id/respond', async (req, res) => {
  const client = await pool.connect();
  try {
    const s = (await pool.query(`SELECT id, anonymous, status, closes_at FROM surveys WHERE id=$1`, [req.params.id])).rows[0];
    if (!s) return bad(res, 'Survey not found', 404);
    if (s.status === 'draft' || closed(s)) return bad(res, 'This survey is closed', 409);
    const qs = (await pool.query(`SELECT id, kind, options FROM survey_questions WHERE survey_id=$1`, [s.id])).rows;
    const given = new Map((Array.isArray(req.body?.answers) ? req.body.answers : []).map(a => [String(a.questionId), a]));
    const rows = [];
    for (const q of qs) {
      const a = given.get(String(q.id));
      if (!a) continue;
      if (q.kind === 'rating') { const n = Number(a.num); if (!(n >= 1 && n <= 5)) return bad(res, 'Ratings are from 1 to 5'); rows.push([q.id, n, null]); }
      else if (q.kind === 'choice') { const t = String(a.text ?? ''); if (!q.options.includes(t)) return bad(res, 'Pick one of the options'); rows.push([q.id, null, t]); }
      else { const t = clean(a.text, 1500); if (t) rows.push([q.id, null, t]); }
    }
    if (!rows.length) return bad(res, 'Answer at least one question');
    await client.query('BEGIN');
    const first = await client.query(`INSERT INTO survey_participants (survey_id,employee_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING 1`, [s.id, req.user._id]);
    if (!first.rowCount) { await client.query('ROLLBACK'); return bad(res, 'You have already answered this survey', 409); }
    const resp = (await client.query(`INSERT INTO survey_responses (survey_id,employee_id) VALUES ($1,$2) RETURNING id`, [s.id, s.anonymous ? null : req.user._id])).rows[0];
    for (const [qid, num, text] of rows)
      await client.query(`INSERT INTO survey_answers (response_id,question_id,value_num,value_text) VALUES ($1,$2,$3,$4)`, [resp.id, qid, num, text]);
    await client.query('COMMIT');
    res.status(201).json({ success: true, message: 'Thank you — your answers are in.' });
  } catch (err) { await client.query('ROLLBACK').catch(() => {}); serverError(res, err); } finally { client.release(); }
});

router.get('/surveys/:id/results', authorize(...HR), async (req, res) => {
  try {
    const s = (await pool.query(`SELECT id AS "_id", title, anonymous, status FROM surveys WHERE id=$1`, [req.params.id])).rows[0];
    if (!s) return bad(res, 'Survey not found', 404);
    const total = (await pool.query(`SELECT COUNT(*)::int n FROM survey_responses WHERE survey_id=$1`, [s._id])).rows[0].n;
    const eligible = (await pool.query(`SELECT COUNT(*)::int n FROM employees WHERE deleted_at IS NULL AND status='active'`)).rows[0].n;
    const qs = (await pool.query(`SELECT id AS "_id", kind, prompt, options FROM survey_questions WHERE survey_id=$1 ORDER BY sort_order`, [s._id])).rows;
    for (const q of qs) {
      if (q.kind === 'rating') {
        const a = (await pool.query(`SELECT value_num::int v, COUNT(*)::int n FROM survey_answers WHERE question_id=$1 GROUP BY 1 ORDER BY 1`, [q._id])).rows;
        q.counts = [1, 2, 3, 4, 5].map(v => a.find(x => x.v === v)?.n || 0);
        const n = q.counts.reduce((x, y) => x + y, 0);
        q.average = n ? Math.round((q.counts.reduce((sum, c, i) => sum + c * (i + 1), 0) / n) * 10) / 10 : null;
        q.answered = n;
      } else if (q.kind === 'choice') {
        const a = (await pool.query(`SELECT value_text t, COUNT(*)::int n FROM survey_answers WHERE question_id=$1 GROUP BY 1`, [q._id])).rows;
        q.counts = q.options.map(o => ({ option: o, count: a.find(x => x.t === o)?.n || 0 }));
        q.answered = q.counts.reduce((x, c) => x + c.count, 0);
      } else {
        // Shuffled so the order of answers can't hint at who wrote them.
        q.texts = (await pool.query(`SELECT value_text t FROM survey_answers WHERE question_id=$1 ORDER BY random()`, [q._id])).rows.map(r => r.t);
        q.answered = q.texts.length;
      }
    }
    res.json({ success: true, data: { ...s, responses: total, eligible, questions: qs } });
  } catch (err) { serverError(res, err); }
});

router.patch('/surveys/:id', authorize(...HR), async (req, res) => {
  try {
    if (!['draft', 'open', 'closed'].includes(req.body?.status)) return bad(res, 'Invalid status');
    const r = await pool.query(`UPDATE surveys SET status=$1 WHERE id=$2 RETURNING id`, [req.body.status, req.params.id]);
    if (!r.rows.length) return bad(res, 'Survey not found', 404);
    res.json({ success: true, message: req.body.status === 'closed' ? 'Survey closed' : 'Survey updated' });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
