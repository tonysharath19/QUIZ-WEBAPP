// server.js
require('dotenv').config();
const express = require('express');
const bodyParser = require('body-parser');
const session = require('express-session');
const bcrypt = require('bcrypt');
const { Pool } = require('pg');
const path = require('path');

const app = express();
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized:false } });

app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(session({
  secret: process.env.SESSION_SECRET || 'keyboard-cat',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 60 * 60 * 1000 }
}));

function upper(s) { return (s || '').toString().trim().toUpperCase(); }

// ----------------- Student endpoints -----------------

// Register student (prevents duplicate USN)
app.post('/api/register', async (req, res) => {
  try {
    const { name, usn, branch, email, gender } = req.body;
    if (!name || !usn || !branch || !email) return res.status(400).json({ error: 'Missing fields' });

    const emailRegex = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
    if (!emailRegex.test(email)) return res.status(400).json({ error: 'Invalid email' });

    await pool.query(
      `INSERT INTO students (usn, name, branch, email, gender) VALUES ($1,$2,$3,$4,$5)`,
      [upper(usn), name.trim(), branch, email.trim(), gender || null]
    );

    res.json({ ok: true });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'USN already registered' });
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Start quiz: create attempt with randomized questions + Step I-IV
// Start quiz: create attempt with randomized questions and options
app.post('/api/start-quiz', async (req, res) => {
  try {
    const { usn } = req.body;
    if (!usn) return res.status(400).json({ error: 'USN required' });

    // Make sure student exists
    const sRes = await pool.query('SELECT * FROM students WHERE usn = $1', [usn.trim().toUpperCase()]);
    if (sRes.rowCount === 0) {
      return res.status(404).json({ error: 'Student not found' });
    }

    // IMPORTANT: read questions, and use base_text if present, otherwise question_text
    const qRes = await pool.query('SELECT * FROM questions ORDER BY id');
    const allQs = qRes.rows;
    if (allQs.length === 0) {
      return res.status(400).json({ error: 'No questions configured' });
    }

    // Shuffle questions (Step I)
    const shuffled = allQs
      .map(q => ({ q, r: Math.random() }))
      .sort((a, b) => a.r - b.r)
      .map(x => x.q);

    // Create attempt row
    const att = await pool.query(
      'INSERT INTO attempts (student_usn) VALUES ($1) RETURNING id',
      [usn.trim().toUpperCase()]
    );
    const attemptId = att.rows[0].id;

    const attemptQuestions = [];
    const letters = ['A', 'B', 'C', 'D'];

    for (let i = 0; i < shuffled.length; i++) {
      const q = shuffled[i];

      // ✅ Step II: sentence variant
      // Use base_text if present (admin UI uses this),
      // else fall back to question_text (older records)
      let text = q.base_text;
      if (Array.isArray(q.variants) && q.variants.length > 0) {
        const idx = Math.floor(Math.random() * q.variants.length);
        text = q.variants[idx] || text;
      }

      // Fallback safety
      if (!text) text = '(No question text configured)';

      // ✅ Step IV: wrong options randomization
      const wrongs = Array.isArray(q.wrong_options) ? q.wrong_options : [];
      const shuffledWrongs = wrongs
        .map(w => ({ w, r: Math.random() }))
        .sort((a, b) => a.r - b.r)
        .map(x => x.w);
      let chosenWrongs = shuffledWrongs.slice(0, 3);
      while (chosenWrongs.length < 3) chosenWrongs.push('(no option)');

      // List of 4 options: correct + 3 wrongs
      const options = [q.correct_answer, ...chosenWrongs].map(o =>
        o == null ? '(no option)' : o
      );

      // ✅ Step III: randomize correct answer position
      const shuffledOptions = options
        .map(o => ({ o, r: Math.random() }))
        .sort((a, b) => a.r - b.r)
        .map(x => x.o);

      const correctIdx = shuffledOptions.findIndex(opt => opt === q.correct_answer);
      const correctLetter = letters[correctIdx] || 'A';

      // Save concrete instance to attempt_questions
      await pool.query(
        `INSERT INTO attempt_questions
          (attempt_id, original_question_id, question_text, formula,
           option_a, option_b, option_c, option_d,
           correct_option, order_number)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          attemptId,
          q.id,
          text,
          q.formula || null,
          shuffledOptions[0],
          shuffledOptions[1],
          shuffledOptions[2],
          shuffledOptions[3],
          correctLetter,
          i + 1
        ]
      );

      // Send minimal data to frontend
      attemptQuestions.push({
        order_number: i + 1,
        question_text: text,
        formula: q.formula || null,
        options: {
          A: shuffledOptions[0],
          B: shuffledOptions[1],
          C: shuffledOptions[2],
          D: shuffledOptions[3]
        }
      });
    }

    // 1 minute per question, dynamic
    const minutes = shuffled.length;
    res.json({ attemptId, minutes, questions: attemptQuestions });
  } catch (err) {
    console.error('start-quiz error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Submit quiz answers
// Submit quiz answers: store score + user's chosen options
app.post('/api/submit-quiz', async (req, res) => {
  try {
    const { attemptId, answers } = req.body;
    if (!attemptId || !Array.isArray(answers)) {
      return res.status(400).json({ error: 'Missing payload' });
    }

    // Get all questions for this attempt in order
    const aq = await pool.query(
      'SELECT * FROM attempt_questions WHERE attempt_id = $1 ORDER BY order_number',
      [attemptId]
    );
    if (aq.rowCount === 0) {
      return res.status(404).json({ error: 'Attempt not found' });
    }

    const rows = aq.rows;
    let score = 0;
    const detail = [];

    for (const r of rows) {
      const ansObj = answers.find(a => a.order_number === r.order_number) || {};
      const userAns = ansObj.chosen || null;
      const isCorrect = userAns && userAns === r.correct_option;

      if (isCorrect) score += 1;

      // Save the student's chosen option for this question
      await pool.query(
        'UPDATE attempt_questions SET user_choice = $1 WHERE id = $2',
        [userAns, r.id]
      );

      detail.push({
        order_number: r.order_number,
        question_text: r.question_text,
        formula: r.formula,
        options: {
          A: r.option_a,
          B: r.option_b,
          C: r.option_c,
          D: r.option_d
        },
        correct_option: r.correct_option,
        user_choice: userAns,
        isCorrect
      });
    }

    // Save final score
    await pool.query(
      'UPDATE attempts SET score = $1, submitted_at = now() WHERE id = $2',
      [score, attemptId]
    );

    // This keeps the student-side popup exactly like you already have
    res.json({
      score,
      total: rows.length,
      detail
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Result by USN
app.get('/api/result/:usn', async (req, res) => {
  try {
    const usn = upper(req.params.usn);
    const r = await pool.query(
      `SELECT a.id, a.score, a.started_at, a.submitted_at, s.name, s.usn
       FROM attempts a JOIN students s ON s.usn=a.student_usn
       WHERE s.usn=$1 ORDER BY a.submitted_at DESC LIMIT 1`, [usn]
    );
    if (r.rowCount === 0) return res.status(404).json({ error: 'Result not found' });
    res.json(r.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ----------------- Admin endpoints -----------------

app.post('/api/admin/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    const a = await pool.query('SELECT * FROM admins WHERE username=$1', [username]);
    if (a.rowCount === 0) return res.status(401).json({ error: 'Invalid credentials' });
    const admin = a.rows[0];
    const ok = await bcrypt.compare(password, admin.password_hash);
    if (!ok) return res.status(401).json({ error: 'Invalid credentials' });
    req.session.adminId = admin.id;
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

app.post('/api/admin/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

function ensureAdmin(req, res, next) {
  if (!req.session || !req.session.adminId) return res.status(401).json({ error: 'Unauthorized' });
  next();
}

// Admin: get full detail for a specific attempt (with user choices)
app.get('/api/admin/attempt/:id', ensureAdmin, async (req, res) => {
  try {
    const attemptId = parseInt(req.params.id, 10);
    if (Number.isNaN(attemptId)) {
      return res.status(400).json({ error: 'Invalid attempt id' });
    }

    // Attempt + student info
    const attRes = await pool.query(
      `SELECT a.id, a.score, s.name, s.usn
       FROM attempts a
       JOIN students s ON s.usn = a.student_usn
       WHERE a.id = $1`,
      [attemptId]
    );
    if (attRes.rowCount === 0) {
      return res.status(404).json({ error: 'Attempt not found' });
    }
    const att = attRes.rows[0];

    // Per-question detail, including user_choice
    const qRes = await pool.query(
      `SELECT question_text, formula, option_a, option_b, option_c, option_d,
              correct_option, order_number, user_choice
       FROM attempt_questions
       WHERE attempt_id = $1
       ORDER BY order_number`,
      [attemptId]
    );

    const detail = qRes.rows.map(r => ({
      order_number: r.order_number,
      question_text: r.question_text,
      formula: r.formula,
      options: {
        A: r.option_a,
        B: r.option_b,
        C: r.option_c,
        D: r.option_d
      },
      correct_option: r.correct_option,
      user_choice: r.user_choice,
      isCorrect: r.user_choice && r.user_choice === r.correct_option
    }));

    res.json({
      attemptId,
      name: att.name,
      usn: att.usn,
      score: att.score,
      total: qRes.rowCount,
      detail
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});


// get students
app.get('/api/admin/students', ensureAdmin, async (req, res) => {
  const all = await pool.query(`
    SELECT s.usn, s.name, s.branch, s.email, s.gender,
      (SELECT score FROM attempts a WHERE a.student_usn=s.usn AND a.submitted_at IS NOT NULL ORDER BY a.submitted_at DESC LIMIT 1) as latest_score
    FROM students s ORDER BY s.name
  `);
  res.json(all.rows);
});

// get questions
app.get('/api/admin/questions', ensureAdmin, async (req, res) => {
  const r = await pool.query('SELECT * FROM questions ORDER BY id');
  res.json(r.rows);
});

// add question (admin)
app.post('/api/admin/questions', ensureAdmin, async (req, res) => {
  try {
    let { topic, base_text, formula, correct_answer, wrong_options, variants } = req.body;

    // Trim everything
    base_text = base_text ? base_text.trim() : '';
    correct_answer = correct_answer ? correct_answer.trim() : '';
    formula = formula ? formula.trim() : null;
    topic = topic ? topic.trim() : null;

    if (!base_text) {
      return res.status(400).json({ error: 'Question text is required' });
    }
    if (!correct_answer) {
      return res.status(400).json({ error: 'Correct answer is required' });
    }

    if (!Array.isArray(wrong_options)) {
      // if it comes as string from frontend, split here as well
      if (typeof wrong_options === 'string') {
        wrong_options = wrong_options.split(',').map(s => s.trim()).filter(Boolean);
      } else {
        wrong_options = [];
      }
    }

    if (!Array.isArray(variants)) {
      if (typeof variants === 'string') {
        variants = variants
          .split('|')
          .map(s => s.trim())
          .filter(Boolean);
      } else {
        variants = [];
      }
    }

    const q = await pool.query(
      `INSERT INTO questions (topic, base_text, formula, correct_answer, wrong_options, variants)
       VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING *`,
      [topic, base_text, formula, correct_answer, wrong_options, variants.length ? variants : null]
    );

    res.json(q.rows[0]);
  } catch (err) {
    console.error('POST /api/admin/questions error:', err);
    res.status(500).json({ error: 'Server error while adding question' });
  }
});


// update question (admin)
app.put('/api/admin/questions/:id', ensureAdmin, async (req, res) => {
  try {
    const id = req.params.id;
    const { topic, base_text, formula, correct_answer, wrong_options, variants } = req.body;
    const upd = await pool.query(
      `UPDATE questions SET topic=$1, base_text=$2, formula=$3, correct_answer=$4, wrong_options=$5, variants=$6 WHERE id=$7 RETURNING *`,
      [topic || null, base_text, formula || null, correct_answer, wrong_options, variants || null, id]
    );
    res.json(upd.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// delete question
app.delete('/api/admin/questions/:id', ensureAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!id) {
    return res.status(400).json({ error: 'Invalid question id' });
  }

  try {
    // First remove any attempt_questions that reference this question
    await pool.query(
      'DELETE FROM attempt_questions WHERE original_question_id = $1',
      [id]
    );

    // Then delete the question itself
    const result = await pool.query('DELETE FROM questions WHERE id = $1', [id]);

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Question not found' });
    }

    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /api/admin/questions/:id error:', err);
    res.status(500).json({ error: 'Server error while deleting question' });
  }
});

// export students CSV (with latest score)
app.get('/api/admin/export', ensureAdmin, async (req, res) => {
  const r = await pool.query(`
    SELECT s.usn, s.name, s.branch, s.email,
      (SELECT score FROM attempts a WHERE a.student_usn=s.usn AND a.submitted_at IS NOT NULL ORDER BY a.submitted_at DESC LIMIT 1) as latest_score
    FROM students s ORDER BY s.usn
  `);
  const rows = r.rows;
  let csv = 'USN,Name,Branch,Email,LatestScore\n';
  for (const row of rows) csv += `${row.usn},"${row.name}",${row.branch},${row.email},${row.latest_score || ''}\n`;
  res.setHeader('Content-disposition', 'attachment; filename=students.csv');
  res.setHeader('Content-Type', 'text/csv');
  res.send(csv);
});

// list attempts (for admin analysis)
app.get('/api/admin/attempts', ensureAdmin, async (req, res) => {
  const r = await pool.query(`SELECT a.*, s.name, a.student_usn FROM attempts a LEFT JOIN students s ON s.usn=a.student_usn ORDER BY a.submitted_at DESC NULLS LAST LIMIT 200`);
  res.json(r.rows);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server started on ${PORT}`));

// Get detailed questions for a specific attempt (for Admin -> Analyse)
app.get('/api/admin/attempt/:id', ensureAdmin, async (req, res) => {
  try {
    const attemptId = req.params.id;

    const result = await pool.query(
      `SELECT
         id,
         attempt_id,
         question_text,
         formula,
         option_a,
         option_b,
         option_c,
         option_d,
         correct_option,
         order_number
       FROM attempt_questions
       WHERE attempt_id = $1
       ORDER BY order_number`,
      [attemptId]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'No questions found for this attempt' });
    }

    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

app.delete('/api/admin/students/:usn', ensureAdmin, async (req, res) => {
  try {
    const usn = req.params.usn.toUpperCase();
    await pool.query('DELETE FROM students WHERE usn = $1', [usn]);
    // attempts table should already have ON DELETE CASCADE on student_usn
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});
