-- DROP existing tables (safe for a dev DB)
DROP TABLE IF EXISTS attempt_questions CASCADE;
DROP TABLE IF EXISTS attempts CASCADE;
DROP TABLE IF EXISTS questions CASCADE;
DROP TABLE IF EXISTS students CASCADE;
DROP TABLE IF EXISTS admins CASCADE;

-- Create tables (clean schema)
CREATE TABLE admins (
  id SERIAL PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT now()
);

CREATE TABLE students (
  usn TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  branch TEXT NOT NULL,
  email TEXT NOT NULL,
  gender TEXT,
  created_at TIMESTAMP DEFAULT now()
);

CREATE TABLE questions (
  id SERIAL PRIMARY KEY,
  topic TEXT,
  base_text TEXT NOT NULL,
  formula TEXT,
  correct_answer TEXT NOT NULL,
  wrong_options TEXT[] NOT NULL,
  variants TEXT[],      -- alternate phrasings
  created_at TIMESTAMP DEFAULT now()
);

CREATE TABLE attempts (
  id SERIAL PRIMARY KEY,
  student_usn TEXT REFERENCES students(usn) ON DELETE CASCADE,
  score INTEGER,
  started_at TIMESTAMP DEFAULT now(),
  submitted_at TIMESTAMP
);

CREATE TABLE attempt_questions (
  id SERIAL PRIMARY KEY,
  attempt_id INTEGER REFERENCES attempts(id) ON DELETE CASCADE,
  original_question_id INTEGER REFERENCES questions(id),
  question_text TEXT NOT NULL,
  formula TEXT,
  option_a TEXT,
  option_b TEXT,
  option_c TEXT,
  option_d TEXT,
  correct_option CHAR(1) NOT NULL,
  order_number INTEGER NOT NULL
);
