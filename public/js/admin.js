// admin.js - admin login, dashboard, students view, manage questions with edit
document.addEventListener('DOMContentLoaded', () => {
  const loginSection = document.getElementById('admin-login-section');
  const dashboardSection = document.getElementById('admin-dashboard');
  const loginForm = document.getElementById('admin-login-form');
  const viewStudentsBtn = document.getElementById('view-students');
  const manageQuestionsBtn = document.getElementById('manage-questions');
  const logoutBtn = document.getElementById('logout-admin');
  const adminContent = document.getElementById('admin-content');
  const adminPopup = document.getElementById('admin-popup');
  const adminPopupContent = document.getElementById('admin-popup-content');
  const closeAdminPopup = document.getElementById('close-admin-popup');

  function showError(msg) { alert(msg); }

  // ----- LOGIN -----
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = document.getElementById('admin-username').value.trim();
    const password = document.getElementById('admin-password').value;
    if (!username || !password) return showError('Enter username and password');
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: {'Content-Type':'application/json'},
        credentials: 'same-origin',
        body: JSON.stringify({ username, password })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Login failed');
      loginSection.style.display = 'none';
      dashboardSection.style.display = 'block';
      loadStudents();
    } catch (err) { showError(err.message || 'Login error'); }
  });

  // ----- LOGOUT -----
  logoutBtn.addEventListener('click', async () => {
    try { await fetch('/api/admin/logout', { method: 'POST', credentials: 'same-origin' }); } catch (e) {}
    location.reload();
  });

  // ----- STUDENT LIST -----
  viewStudentsBtn.addEventListener('click', loadStudents);

  async function loadStudents() {
    try {
      const res = await fetch('/api/admin/students', { credentials: 'same-origin' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not load students');
      renderStudentsTable(data);
    } catch (err) { showError(err.message || 'Error loading students'); }
  }

  function renderStudentsTable(rows) {
    adminContent.innerHTML = '';
    const div = document.createElement('div');
    const exportBtn = document.createElement('a');
    exportBtn.href = '/api/admin/export';
    exportBtn.className = 'btn';
    exportBtn.textContent = 'Export CSV';
    exportBtn.style.display = 'inline-block';
    exportBtn.style.marginBottom = '12px';
    div.appendChild(exportBtn);

    const table = document.createElement('table');
    table.className = 'table';
    const thead = document.createElement('thead');
    thead.innerHTML = `<tr><th>USN</th><th>Name</th><th>Branch</th><th>Email</th><th>Gender</th><th>Latest Score</th><th>Actions</th></tr>`;
    table.appendChild(thead);
    const tbody = document.createElement('tbody');

    rows.forEach(r => {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td>${escapeHtml(r.usn)}</td>
                      <td>${escapeHtml(r.name)}</td>
                      <td>${escapeHtml(r.branch)}</td>
                      <td>${escapeHtml(r.email)}</td>
                      <td>${escapeHtml(r.gender || '')}</td>
                      <td>${r.latest_score !== null ? r.latest_score : ''}</td>
                      <td></td>`;
      const actionsTd = tr.querySelector('td:last-child');

      const analyseBtn = document.createElement('button');
      analyseBtn.className = 'btn ghost';
      analyseBtn.textContent = 'Analyse';
      analyseBtn.addEventListener('click', () => analyseStudent(r.usn, r.name));

      const deleteBtn = document.createElement('button');
      deleteBtn.className = 'btn ghost';
      deleteBtn.style.marginLeft = '6px';
      deleteBtn.textContent = 'Delete';
      deleteBtn.addEventListener('click', () => deleteStudent(r.usn));

      actionsTd.appendChild(analyseBtn);
      actionsTd.appendChild(deleteBtn);

      tbody.appendChild(tr);
    });

    table.appendChild(tbody);
    div.appendChild(table);
    adminContent.appendChild(div);
  }

  // ----- ANALYSE STUDENT ATTEMPT -----
  async function analyseStudent(usn, name) {
    try {
      // get attempts list
      const attemptsRes = await fetch('/api/admin/attempts', { credentials: 'same-origin' });
      const attempts = await attemptsRes.json();
      if (!attemptsRes.ok) throw new Error('Could not load attempts');

      const studentAttempts = attempts.filter(a => a.student_usn === usn && a.submitted_at !== null);
      if (!studentAttempts.length) return showError('No submitted attempts found for this student');
      studentAttempts.sort((a,b) => new Date(b.submitted_at) - new Date(a.submitted_at));
      const attemptId = studentAttempts[0].id;

      // get full detail for this attempt
      const detailRes = await fetch(`/api/admin/attempt/${attemptId}`, { credentials: 'same-origin' });
      const report = await detailRes.json();
      if (!detailRes.ok) throw new Error(report.error || 'Could not load attempt detail');

      adminPopupContent.innerHTML = '';

      // Header: Name, USN, Attempt ID, Score
      const header = document.createElement('div');
      header.style.marginBottom = '8px';
      header.innerHTML =
        `<p><strong>Name:</strong> ${escapeHtml(report.name || name)}&nbsp;&nbsp;` +
        `<strong>USN:</strong> ${escapeHtml(report.usn || usn)}&nbsp;&nbsp;` +
        `<strong>Attempt ID:</strong> ${attemptId}&nbsp;&nbsp;` +
        `<strong>Score:</strong> ${report.score} / ${report.total}</p>`;
      adminPopupContent.appendChild(header);

      // Questions
      (report.detail || []).forEach(item => {
        const block = document.createElement('div');
        block.style.borderTop = '1px solid #e6e9ef';
        block.style.padding = '10px 0';

        const title = document.createElement('div');
        title.style.marginBottom = '4px';
        title.innerHTML = `<strong>Q${item.order_number}.</strong> ${escapeHtml(item.question_text)}`;
        block.appendChild(title);

        if (item.formula) {
          const f = document.createElement('div');
          f.className = 'small';
          f.style.marginBottom = '4px';
          f.textContent = `Formula: ${item.formula}`;
          block.appendChild(f);
        }

        // Options A-D with colouring like student popup
        ['A','B','C','D'].forEach(letter => {
          const opt = item.options && item.options[letter];
          if (!opt) return;

          const isCorrect = item.correct_option === letter;
          const picked = item.user_choice === letter;

          const line = document.createElement('div');
          line.style.marginTop = '4px';
          line.style.padding = '4px 6px';
          line.innerHTML = `<strong>${letter})</strong> ${escapeHtml(opt)}` +
                           (isCorrect ? ' <span class="small">(correct answer)</span>' : '');

          if (isCorrect) {
            line.style.background = 'rgba(16,185,129,0.08)';
            line.style.borderLeft = '4px solid #16a34a';
          }
          if (picked && !isCorrect) {
            line.style.background = 'rgba(239,68,68,0.06)';
            line.style.borderLeft = '4px solid #ef4444';
          }

          block.appendChild(line);
        });

        // Summary line for the question
        const status = document.createElement('div');
        status.className = 'small';
        status.style.marginTop = '6px';
        if (!item.user_choice) {
          status.textContent = `Not answered. Correct answer: ${item.correct_option}.`;
        } else if (item.user_choice === item.correct_option) {
          status.textContent = `Answered correctly with option ${item.user_choice}.`;
        } else {
          status.textContent = `Answered with ${item.user_choice}. Correct answer: ${item.correct_option}.`;
        }
        block.appendChild(status);

        adminPopupContent.appendChild(block);
      });

      adminPopup.style.display = 'flex';
    } catch (err) {
      showError(err.message || 'Analyse error');
    }
  }

  // ----- DELETE STUDENT -----
  async function deleteStudent(usn) {
    if (!confirm('Delete student ' + usn + '? This will remove their attempts too.')) return;
    try {
      const res = await fetch(`/api/admin/students/${encodeURIComponent(usn)}`, {
        method: 'DELETE',
        credentials: 'same-origin'
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Delete failed');
      alert('Deleted ' + usn);
      loadStudents();
    } catch (err) { showError(err.message || 'Delete error'); }
  }

  // ----- MANAGE QUESTIONS -----
  manageQuestionsBtn.addEventListener('click', loadQuestions);

  async function loadQuestions() {
    try {
      const res = await fetch('/api/admin/questions', { credentials: 'same-origin' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not load questions');
      renderQuestions(data);
    } catch (err) { showError(err.message || 'Load questions error'); }
  }

  function renderQuestions(list) {
    adminContent.innerHTML = '';
    const wrap = document.createElement('div');

    const addForm = document.createElement('form');
    addForm.innerHTML = `
      <h3>Add Question</h3>
      <div class="field"><label>Topic</label><input class="input" name="topic" style="width:100%;padding:8px;border:1px solid #e6e9ef;border-radius:8px"></div>
      <div class="field"><label>Question Text</label><textarea class="input" name="base_text" style="width:100%;padding:8px;border:1px solid #e6e9ef;border-radius:8px"></textarea></div>
      <div class="field"><label>Formula (optional)</label><input class="input" name="formula" style="width:100%;padding:8px;border:1px solid #e6e9ef;border-radius:8px"></div>
      <div class="field"><label>Correct Answer</label><input class="input" name="correct_answer" style="width:100%;padding:8px;border:1px solid #e6e9ef;border-radius:8px"></div>
      <div class="field"><label>Wrong Options (comma separated)</label><input class="input" name="wrong_options" style="width:100%;padding:8px;border:1px solid #e6e9ef;border-radius:8px"></div>
      <div class="field"><label>Variants (pipe | separated)</label><input class="input" name="variants" style="width:100%;padding:8px;border:1px solid #e6e9ef;border-radius:8px"></div>
      <button class="btn" type="submit">Add</button>
    `;
    addForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(addForm);
      const payload = {
        topic: fd.get('topic') || null,
        base_text: fd.get('base_text'),
        formula: fd.get('formula') || null,
        correct_answer: fd.get('correct_answer'),
        wrong_options: (fd.get('wrong_options') || '').split(',').map(s=>s.trim()).filter(Boolean),
        variants: (fd.get('variants') || '').split('|').map(s=>s.trim()).filter(Boolean)
      };
      try {
        const res = await fetch('/api/admin/questions', {
          method: 'POST',
          headers: {'Content-Type':'application/json'},
          credentials: 'same-origin',
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Add failed');
        alert('Question added');
        loadQuestions();
      } catch (err) { showError(err.message || 'Add question error'); }
    });
    wrap.appendChild(addForm);

    const table = document.createElement('table');
    table.className = 'table';
    const thead = document.createElement('thead');
    thead.innerHTML = `<tr><th>ID</th><th>Topic</th><th>Question</th><th>Correct</th><th>Actions</th></tr>`;
    table.appendChild(thead);
    const tbody = document.createElement('tbody');

    list.forEach(q => {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td>${q.id}</td><td>${escapeHtml(q.topic||'')}</td><td>${escapeHtml(q.base_text)}</td><td>${escapeHtml(q.correct_answer)}</td><td></td>`;
      const actionsTd = tr.querySelector('td:last-child');

      const editBtn = document.createElement('button');
      editBtn.className = 'btn ghost';
      editBtn.textContent = 'Edit';
      editBtn.style.marginRight = '6px';
      editBtn.addEventListener('click', () => { openEditQuestion(q); });

      const delBtn = document.createElement('button');
      delBtn.className = 'btn ghost';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', async () => {
        if (!confirm('Delete question ID ' + q.id + '?')) return;
        try {
          const res = await fetch('/api/admin/questions/' + q.id, {
            method: 'DELETE',
            credentials: 'same-origin'
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Delete failed');
          alert('Deleted');
          loadQuestions();
        } catch (err) {
          showError(err.message || 'Delete question error');
        }
      });
      

      actionsTd.appendChild(editBtn);
      actionsTd.appendChild(delBtn);
      tbody.appendChild(tr);
    });

    table.appendChild(tbody);
    wrap.appendChild(table);
    adminContent.appendChild(wrap);
  }

  function openEditQuestion(q) {
    adminPopupContent.innerHTML = '';
    const form = document.createElement('form');
    form.innerHTML = `
      <h3>Edit Question ID ${q.id}</h3>
      <div style="margin-bottom:8px"><label>Topic</label><input class="input" name="topic" value="${q.topic||''}" style="width:100%;padding:8px;border:1px solid #e6e9ef;border-radius:8px"></div>
      <div style="margin-bottom:8px"><label>Question Text</label><textarea class="input" name="base_text" style="width:100%;padding:8px;border:1px solid #e6e9ef;border-radius:8px">${q.base_text}</textarea></div>
      <div style="margin-bottom:8px"><label>Formula (optional)</label><input class="input" name="formula" value="${q.formula||''}" style="width:100%;padding:8px;border:1px solid #e6e9ef;border-radius:8px"></div>
      <div style="margin-bottom:8px"><label>Correct Answer</label><input class="input" name="correct_answer" value="${q.correct_answer||''}" style="width:100%;padding:8px;border:1px solid #e6e9ef;border-radius:8px"></div>
      <div style="margin-bottom:8px"><label>Wrong Options (comma separated)</label><input class="input" name="wrong_options" value="${(q.wrong_options||[]).join(',')}" style="width:100%;padding:8px;border:1px solid #e6e9ef;border-radius:8px"></div>
      <div style="margin-bottom:8px"><label>Variants (pipe | separated)</label><input class="input" name="variants" value="${(q.variants||[]).join('|')}" style="width:100%;padding:8px;border:1px solid #e6e9ef;border-radius:8px"></div>
      <button class="btn" type="submit">Save</button>
    `;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const payload = {
        topic: fd.get('topic') || null,
        base_text: fd.get('base_text'),
        formula: fd.get('formula') || null,
        correct_answer: fd.get('correct_answer'),
        wrong_options: (fd.get('wrong_options') || '').split(',').map(s=>s.trim()).filter(Boolean),
        variants: (fd.get('variants') || '').split('|').map(s=>s.trim()).filter(Boolean)
      };
      try {
        const res = await fetch('/api/admin/questions/' + q.id, {
          method: 'PUT',
          headers: {'Content-Type':'application/json'},
          credentials: 'same-origin',
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Update failed');
        alert('Updated');
        adminPopup.style.display = 'none';
        loadQuestions();
      } catch (err) { showError(err.message || 'Update error'); }
    });
    adminPopupContent.appendChild(form);
    adminPopup.style.display = 'flex';
  }

  // Close popup
  closeAdminPopup.addEventListener('click', () => {
    adminPopup.style.display = 'none';
    adminPopupContent.innerHTML = '';
  });

  function escapeHtml(s){ if(!s) return ''; return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#039;'); }
});
