/* People engagement: company wall (posts, kudos, polls, likes, comments),
 * anonymous suggestion box and short surveys. Idempotent, schema-only. */
const pool = require('./db');

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      CREATE TABLE IF NOT EXISTS wall_posts (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        author_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        kind TEXT NOT NULL DEFAULT 'post' CHECK (kind IN ('post','kudos','poll')),
        body TEXT NOT NULL,
        kudos_to UUID REFERENCES employees(id) ON DELETE SET NULL,
        badge TEXT,
        poll_ends_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        deleted_at TIMESTAMPTZ
      )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_wall_posts_created ON wall_posts(created_at DESC) WHERE deleted_at IS NULL`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_wall_posts_kudos_to ON wall_posts(kudos_to) WHERE kind='kudos'`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS wall_poll_options (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        post_id UUID NOT NULL REFERENCES wall_posts(id) ON DELETE CASCADE,
        label TEXT NOT NULL,
        sort_order INT NOT NULL DEFAULT 0
      )`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS wall_poll_votes (
        post_id UUID NOT NULL REFERENCES wall_posts(id) ON DELETE CASCADE,
        employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        option_id UUID NOT NULL REFERENCES wall_poll_options(id) ON DELETE CASCADE,
        voted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (post_id, employee_id)
      )`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS wall_likes (
        post_id UUID NOT NULL REFERENCES wall_posts(id) ON DELETE CASCADE,
        employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (post_id, employee_id)
      )`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS wall_comments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        post_id UUID NOT NULL REFERENCES wall_posts(id) ON DELETE CASCADE,
        author_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        body TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_wall_comments_post ON wall_comments(post_id, created_at)`);

    // author_id stays NULL for anonymous suggestions — the person is never recorded.
    await client.query(`
      CREATE TABLE IF NOT EXISTS suggestions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        author_id UUID REFERENCES employees(id) ON DELETE SET NULL,
        category TEXT NOT NULL DEFAULT 'idea' CHECK (category IN ('idea','concern','praise','other')),
        body TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','seen','actioned','closed')),
        hr_note TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS surveys (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        title TEXT NOT NULL,
        description TEXT,
        anonymous BOOLEAN NOT NULL DEFAULT TRUE,
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('draft','open','closed')),
        closes_at TIMESTAMPTZ,
        created_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS survey_questions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        survey_id UUID NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('rating','text','choice')),
        prompt TEXT NOT NULL,
        options JSONB NOT NULL DEFAULT '[]'::jsonb,
        sort_order INT NOT NULL DEFAULT 0
      )`);
    // Who has answered (so nobody answers twice) is kept apart from what they answered.
    await client.query(`
      CREATE TABLE IF NOT EXISTS survey_participants (
        survey_id UUID NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
        employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        answered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (survey_id, employee_id)
      )`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS survey_responses (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        survey_id UUID NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
        employee_id UUID REFERENCES employees(id) ON DELETE SET NULL,
        submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS survey_answers (
        response_id UUID NOT NULL REFERENCES survey_responses(id) ON DELETE CASCADE,
        question_id UUID NOT NULL REFERENCES survey_questions(id) ON DELETE CASCADE,
        value_num NUMERIC,
        value_text TEXT,
        PRIMARY KEY (response_id, question_id)
      )`);
    await client.query('COMMIT');
    console.log('Engagement schema ready');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Engagement migration failed:', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

migrate();
