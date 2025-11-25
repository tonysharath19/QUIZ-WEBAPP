// student.js - updated result display: show "score (correct) / total questions"
document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('student-form');
  const quizSection = document.getElementById('quiz-section');
  const registerSection = document.getElementById('register-section');
  const quizForm = document.getElementById('quiz-form');
  const timerEl = document.getElementById('timer');
  const submitBtn = document.getElementById('submit-quiz');
  const popup = document.getElementById('quiz-popup');
  const quizSummary = document.getElementById('quiz-summary');
  const closePopup = document.getElementById('close-popup');
  const resultForm = document.getElementById('result-check-form');
  const resultUsn = document.getElementById('result-usn');

  // message modal elements (must exist in student.html)
  const msgModal = document.getElementById('message-modal');
  const msgBody = document.getElementById('message-modal-body');
  const msgClose = document.getElementById('message-modal-close');

  let attemptId = null;
  let countdownInterval = null;
  let secondsLeft = 0;

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/i;

  function showMessage(msg, title = 'Notice') {
    if (msgModal && msgBody) {
      const titleEl = document.getElementById('message-modal-title');
      if (titleEl) titleEl.textContent = title;
      msgBody.textContent = msg;
      msgModal.style.display = 'flex';
    } else {
      alert(msg);
    }
  }

  if (msgClose && msgModal) {
    msgClose.addEventListener('click', () => { msgModal.style.display = 'none'; });
  }

  // Register & Start Quiz
  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = document.getElementById('name').value.trim();
      const usn = document.getElementById('usn').value.trim();
      const branch = document.getElementById('branch').value;
      const email = document.getElementById('email').value.trim();
      const gender = document.getElementById('gender').value;

      if (!name) return showMessage('Please enter your name.');
      if (!usn) return showMessage('Please enter your USN.');
      if (!branch) return showMessage('Please select branch.');
      if (!email || !emailRegex.test(email)) return showMessage('Please enter a valid email.');
      if (!gender) return showMessage('Please select gender.');

      try {
        const res = await fetch('/api/register', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({ name, usn, branch, email, gender })
        });
        const data = await res.json();
        if (!res.ok) {
          if (data && data.error) showMessage(data.error, 'Registration');
          else throw new Error('Registration failed');
          return;
        }
        startQuiz(usn);
      } catch (err) {
        showMessage(err.message || 'Registration error', 'Registration');
      }
    });
  }

  async function startQuiz(usn) {
    try {
      const res = await fetch('/api/start-quiz', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ usn })
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not start quiz');
      }
      attemptId = data.attemptId;
      const minutes = data.minutes || 0;
      const questions = data.questions || [];

      renderQuiz(questions);
      if (registerSection) registerSection.style.display = 'none';
      if (quizSection) quizSection.style.display = 'block';

      secondsLeft = minutes * 60;
      updateTimerDisplay();
      countdownInterval = setInterval(() => {
        secondsLeft -= 1;
        if (secondsLeft <= 0) {
          clearInterval(countdownInterval);
          autoSubmitQuiz();
        }
        updateTimerDisplay();
      }, 1000);
    } catch (err) {
      showMessage(err.message || 'Start quiz error', 'Start Quiz');
    }
  }

  function updateTimerDisplay() {
    if (!timerEl) return;
    const m = Math.floor(secondsLeft / 60).toString().padStart(2,'0');
    const s = (secondsLeft % 60).toString().padStart(2,'0');
    timerEl.textContent = `${m}:${s}`;
  }

  function renderQuiz(questions) {
    if (!quizForm) return;
    quizForm.innerHTML = '';
    questions.forEach(q => {
      const wrapper = document.createElement('div');
      wrapper.className = 'field';
      const qTitle = document.createElement('div');
      qTitle.innerHTML = `<label style="font-weight:700">Q${q.order_number}. ${escapeHtml(q.question_text)}</label>`;
      wrapper.appendChild(qTitle);
      if (q.formula) {
        const formula = document.createElement('div');
        formula.className = 'small';
        formula.style.marginBottom = '8px';
        formula.textContent = `Formula: ${q.formula}`;
        wrapper.appendChild(formula);
      }
      ['A','B','C','D'].forEach(letter => {
        const optText = q.options[letter];
        if (typeof optText === 'undefined') return;
        const id = `q${q.order_number}_${letter}`;
        const label = document.createElement('label');
        label.style.display = 'block';
        label.style.marginBottom = '6px';
        label.innerHTML = `<input type="radio" name="q${q.order_number}" value="${letter}" id="${id}"> <strong>${letter})</strong> ${escapeHtml(optText)}`;
        wrapper.appendChild(label);
      });
      quizForm.appendChild(wrapper);
    });
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#039;');
  }

  async function autoSubmitQuiz() {
    submitBtn.disabled = true;
    await submitQuiz(true);
  }

  if (submitBtn) {
    submitBtn.addEventListener('click', async () => {
      submitBtn.disabled = true;
      clearInterval(countdownInterval);
      await submitQuiz(false);
    });
  }

  async function submitQuiz(isAuto=false) {
    try {
      if (!attemptId) throw new Error('No attempt in progress');
      const answers = [];
      const qFields = quizForm.querySelectorAll('.field');
      qFields.forEach((field, idx) => {
        const order = idx + 1;
        const chosen = (field.querySelector('input[type="radio"]:checked') || {}).value || null;
        if (chosen) answers.push({ order_number: order, chosen });
        else answers.push({ order_number: order, chosen: null });
      });

      const res = await fetch('/api/submit-quiz', {
        method: 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ attemptId, answers })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Submit failed');

      // SHOW summary using correct/total logic
      showQuizSummary(data);
    } catch (err) {
      showMessage(err.message || 'Submit error', 'Submit Quiz');
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  function showQuizSummary(data) {
    if (!quizSummary) return;
    quizSummary.innerHTML = '';

    // determine total questions robustly:
    const total = (data && (data.total || (Array.isArray(data.detail) && data.detail.length))) || 0;
    const score = (data && typeof data.score === 'number') ? data.score : 0;

    // Display score as: score (correct answers) / total questions
    const scoreEl = document.createElement('div');
    scoreEl.innerHTML = `<p><strong>Score: ${score} (${score} correct) / ${total} question${total===1?'':'s'}</strong></p>`;
    quizSummary.appendChild(scoreEl);

    // detailed items (if any)
    if (data && Array.isArray(data.detail)) {
      data.detail.forEach(item => {
        const block = document.createElement('div');
        block.style.borderTop = '1px solid #e6e9ef';
        block.style.paddingTop = '8px';
        const qh = document.createElement('div');
        qh.innerHTML = `<strong>Q${item.order_number}:</strong> ${escapeHtml(item.question_text)}`;
        block.appendChild(qh);
        if (item.formula) {
          const f = document.createElement('div');
          f.className = 'small';
          f.textContent = `Formula: ${item.formula}`;
          block.appendChild(f);
        }
        const ol = document.createElement('div');
        ['A','B','C','D'].forEach(letter => {
          const opt = item.options[letter];
          if (opt === undefined) return;
          const isCorrect = item.correct_option === letter;
          const userPicked = item.user_choice === letter;
          const line = document.createElement('div');
          line.style.marginTop = '6px';
          line.innerHTML = `<strong>${letter})</strong> ${escapeHtml(opt)}`;
          if (isCorrect) {
            line.style.background = 'rgba(16,185,129,0.08)';
            line.style.borderLeft = '4px solid #10b981';
          }
          if (userPicked && !isCorrect) {
            line.style.background = 'rgba(239,68,68,0.06)';
            line.style.borderLeft = '4px solid #ef4444';
          }
          ol.appendChild(line);
        });
        block.appendChild(ol);
        const rt = document.createElement('div');
        rt.className = 'small';
        rt.style.marginTop = '8px';
        rt.textContent = item.isCorrect ? 'Correct' : `Incorrect - Correct: ${item.correct_option}`;
        block.appendChild(rt);
        quizSummary.appendChild(block);
      });
    }

    popup.style.display = 'flex';
  }

  if (closePopup) {
    closePopup.addEventListener('click', () => {
      popup.style.display = 'none';
      window.location.href = 'index.html';
    });
  }

// View result by USN (student view)
if (resultForm) {
  resultForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const usn = resultUsn.value.trim();
    if (!usn) return showMessage('Please enter USN', 'View Result');
    try {
      const res = await fetch(`/api/result/${encodeURIComponent(usn)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Result not found');

      // FIXED: always show "score / totalQuestions" (e.g. 7/10)
      const score = (data && typeof data.score === 'number') ? data.score : 0;
      const total = 10; // <-- put your total number of quiz questions here

      quizSummary.innerHTML = `
        <p><strong>Name:</strong> ${escapeHtml(data.name)}</p>
        <p><strong>USN:</strong> ${escapeHtml(data.usn)}</p>
        <p><strong>Score:</strong> ${score} / ${total}</p>
      `;

      popup.style.display = 'flex';
    } catch (err) {
      showMessage(err.message || 'Could not fetch result', 'View Result');
    }
  });
}


});
