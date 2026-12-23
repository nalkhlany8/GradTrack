/* GradTrack AI - app.js
   المنطق الرئيسي للواجهة: تسجيل الدخول، لوحات الطالب/المشرف/الأدمن،
   مركز الوكيل الذكي، متصفح المشروع، الشات بوت — مربوط بنقاط الـAPI في app.py */
(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }
  var api = window.GT_API;

  var currentUser = null;
  var currentView = 'student';
  var selectedStudentId = null;
  var currentProjectId = null;
  var lastStudentData = null;
  var lastSupervisorData = null;
  var lastAdminData = null;
  var countdownTimer = null;
  var toastTimer = null;
  var chatWelcomed = false;

  var VIEW_IDS = {
    student: 'viewStudentDashboard',
    supervisor: 'viewSupervisorDashboard',
    admin: 'viewAdminDashboard',
    ai: 'viewAIAgent',
    browser: 'viewProjectBrowser'
  };

  /* ---------- أدوات مساعدة ---------- */

  function esc(v) {
    return String(v === undefined || v === null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function num(v) { var n = Number(v); return isNaN(n) ? 0 : n; }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function fmtDate(s) { return s ? String(s).slice(0, 16).replace('T', ' ') : '—'; }
  function fmtBytes(bytes) {
    var b = num(bytes);
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
    return (b / (1024 * 1024)).toFixed(1) + ' MB';
  }
  function roleLabel(role) {
    return { student: 'طالب', supervisor: 'مشرف', admin: 'أدمن' }[role] || role || '—';
  }
  function statusMeta(status) {
    return {
      completed: { label: 'منجزة', cls: 'badge-success' },
      in_progress: { label: 'قيد التنفيذ', cls: 'badge-info' },
      pending: { label: 'قيد الانتظار', cls: 'badge-warning' }
    }[status] || { label: status || '—', cls: 'badge-info' };
  }
  function priorityMeta(p) {
    return {
      high: { label: 'عالية', cls: 'badge-critical' },
      medium: { label: 'متوسطة', cls: 'badge-warning' },
      low: { label: 'منخفضة', cls: 'badge-info' }
    }[p] || { label: p || 'متوسطة', cls: 'badge-warning' };
  }
  function healthMeta(code) {
    return {
      critical: { cls: 'badge-critical' },
      warning: { cls: 'badge-warning' },
      excellent: { cls: 'badge-success' },
      good: { cls: 'badge-info' }
    }[code] || { cls: 'badge-info' };
  }
  function badge(text, cls) { return '<span class="badge ' + esc(cls) + '">' + esc(text) + '</span>'; }
  function riskColor(score) { return score >= 75 ? '#f43f5e' : score >= 50 ? '#f59e0b' : '#10b981'; }
  function statusOptions(current) {
    var opts = [['pending', 'قيد الانتظار'], ['in_progress', 'قيد التنفيذ'], ['completed', 'منجزة']];
    return opts.map(function (o) {
      return '<option value="' + o[0] + '"' + (o[0] === current ? ' selected' : '') + '>' + o[1] + '</option>';
    }).join('');
  }
  function progressTrack(pct, color) {
    var p = Math.max(0, Math.min(100, num(pct)));
    return '<div class="progress-track"><div class="progress-fill" data-pct="' + p + '" style="width:0' +
      (color ? ';background:' + color : '') + '"></div></div>';
  }

  function showToast(msg, isError) {
    var t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.style.borderColor = isError ? '#f43f5e' : '';
    t.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.add('hidden'); }, 3400);
  }

  function setLoading(sectionId) {
    var sec = $(sectionId);
    if (sec) sec.innerHTML = '<div class="card">جاري تحميل البيانات...</div>';
  }
  function setError(sectionId, err) {
    var sec = $(sectionId);
    if (!sec || sectionId === 'viewProjectBrowser') return;
    sec.innerHTML = '<div class="card"><div class="card-header"><h3>تعذر تحميل البيانات</h3></div>' +
      '<p style="color:var(--text-muted);margin-bottom:12px">' + esc(err && err.message ? err.message : 'حدث خطأ غير متوقع') + '</p>' +
      '<button type="button" class="btn btn-primary btn-sm" data-goto-view="' + currentView + '">🔄 إعادة المحاولة</button></div>';
  }
  function handleUnauthorized(err) {
    if (err && err.status === 401 && api.getToken()) {
      showToast('انتهت جلستك، يرجى تسجيل الدخول من جديد 🔒', true);
      exitApp();
      return true;
    }
    return false;
  }

  /* ---------- العدّاد التنازلي ---------- */

  function stopCountdown() {
    if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
  }
  function renderCountdownUnits(totalSec) {
    var sec = Math.max(0, Math.floor(num(totalSec)));
    var days = Math.floor(sec / 86400);
    var hours = Math.floor((sec % 86400) / 3600);
    var mins = Math.floor((sec % 3600) / 60);
    var secs = sec % 60;
    var root = $('viewStudentDashboard');
    if (!root) return;
    var map = { days: days, hours: hours, mins: mins, secs: secs };
    Object.keys(map).forEach(function (k) {
      var el = root.querySelector('.cd-num[data-unit="' + k + '"]');
      if (el) el.textContent = pad2(map[k]);
    });
  }
  function startCountdown(seconds) {
    stopCountdown();
    var remaining = Math.max(0, Math.floor(num(seconds)));
    renderCountdownUnits(remaining);
    if (remaining <= 0) return;
    countdownTimer = setInterval(function () {
      remaining -= 1;
      if (remaining <= 0) {
        renderCountdownUnits(0);
        stopCountdown();
        return;
      }
      renderCountdownUnits(remaining);
    }, 1000);
  }

  /* ---------- التنقل ---------- */

  function navItems() {
    var items = [];
    var role = currentUser ? currentUser.role : '';
    if (role === 'supervisor') items.push({ view: 'supervisor', label: '👨‍🏫 متابعة الطلاب' });
    if (role === 'admin') {
      items.push({ view: 'admin', label: '🛡️ لوحة الأدمن' });
      items.push({ view: 'supervisor', label: '👥 الطلاب والمشاريع' });
    }
    if (selectedStudentId && role !== 'student') {
      items.push({ view: 'student', label: '🎓 لوحة الطالب المحدد' });
    }
    if (role === 'student' || !selectedStudentId) {
      if (role === 'student') items.push({ view: 'student', label: '🎓 لوحة بياناتي' });
    }
    items.push({ view: 'ai', label: '🤖 وكيل الذكاء الاصطناعي' });
    items.push({ view: 'browser', label: '🗂️ متصفح المشروع والـ Shader' });
    return items;
  }

  function renderNav() {
    var nav = $('navMenu');
    if (!nav) return;
    nav.innerHTML = navItems().map(function (it) {
      return '<button type="button" class="nav-item' + (it.view === currentView ? ' active' : '') +
        '" data-view="' + it.view + '">' + esc(it.label) + '</button>';
    }).join('');
  }

  function pageTitleFor(view) {
    var titles = {
      student: ['🎓 لوحة بيانات المشروع', 'متابعة الإنجاز والمهام وملاحظات المشرف'],
      supervisor: ['👨‍🏫 لوحة متابعة المشرف', 'طلابك ومشاريعهم ومؤشرات الخطر والوتيرة'],
      admin: ['🛡️ لوحة تحكم الأدمن', 'إدارة المستخدمين والمشاريع والمهام وسجل النشاط'],
      ai: ['🤖 مركز وكيل الذكاء الاصطناعي', 'تحليل تلقائي للحالة والخطوة التالية والتنبيهات'],
      browser: ['🗂️ متصفح المشروع ومختبر الـ Shader', 'استعرض الملفات وأنشئ مخرجات وجرّب مؤثر WebGL الحي']
    };
    return titles[view] || titles.student;
  }

  async function switchView(view) {
    currentView = view;
    Object.keys(VIEW_IDS).forEach(function (k) {
      $(VIEW_IDS[k]).classList.toggle('hidden', k !== view);
    });
    document.querySelectorAll('#navMenu .nav-item').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-view') === view);
    });
    var t = pageTitleFor(view);
    $('pageTitle').textContent = t[0];
    $('pageSubtitle').textContent = t[1];

    try {
      if (view === 'student') { setLoading(VIEW_IDS.student); await loadStudentFlow(); }
      else if (view === 'supervisor') { setLoading(VIEW_IDS.supervisor); await loadSupervisorFlow(); }
      else if (view === 'admin') { setLoading(VIEW_IDS.admin); await loadAdminFlow(); }
      else if (view === 'ai') { setLoading(VIEW_IDS.ai); await loadAIFlow(); }
      else if (view === 'browser') { await loadTree(); }
    } catch (err) {
      if (handleUnauthorized(err)) return;
      showToast((err && err.message) || 'تعذر تحميل البيانات', true);
      if (view !== 'browser') setError(VIEW_IDS[view], err);
      else $('fileTreeContainer').textContent = 'تعذر تحميل شجرة الملفات.';
    }
  }

  /* ---------- الجلسة والدخول ---------- */

  function enterApp(user) {
    currentUser = user;
    selectedStudentId = null;
    lastStudentData = null;
    lastSupervisorData = null;
    lastAdminData = null;
    currentProjectId = null;
    chatWelcomed = false;

    $('sidebarUserName').textContent = user.full_name || '—';
    $('sidebarUserDept').textContent = user.department || '—';
    var roleEl = $('sidebarUserRole');
    roleEl.textContent = roleLabel(user.role);
    roleEl.className = 'role-badge role-' + user.role;

    $('loginView').classList.add('hidden');
    $('appShell').classList.remove('hidden');
    $('chatFab').classList.remove('hidden');
    if (window.GTShader) window.GTShader.setProgress(0);

    renderNav();
    var landing = user.role === 'supervisor' ? 'supervisor' : user.role === 'admin' ? 'admin' : 'student';
    switchView(landing);
    showToast('مرحباً بك، ' + (user.full_name || '') + ' 👋');
  }

  function exitApp() {
    stopCountdown();
    api.clearSession();
    currentUser = null;
    selectedStudentId = null;
    lastStudentData = null;
    lastSupervisorData = null;
    lastAdminData = null;
    currentProjectId = null;
    $('appShell').classList.add('hidden');
    $('chatFab').classList.add('hidden');
    $('chatDrawer').classList.add('hidden');
    $('chatMessages').innerHTML = '';
    $('chatSuggestions').innerHTML = '';
    chatWelcomed = false;
    $('loginView').classList.remove('hidden');
    $('loginError').classList.add('hidden');
  }

  function showLoginError(msg) {
    var box = $('loginError');
    box.textContent = msg;
    box.classList.remove('hidden');
  }

  async function performLogin(email, password) {
    var data = await api.login(email, password);
    api.setSession(data.token, data.user);
    enterApp(data.user);
  }

  /* ---------- لوحة الطالب ---------- */

  async function loadStudentFlow() {
    var sid = null;
    if (currentUser && currentUser.role !== 'student') {
      if (selectedStudentId) {
        sid = selectedStudentId;
      } else {
        if (!lastSupervisorData) lastSupervisorData = await api.supervisorStudents();
        var first = (lastSupervisorData.students || [])[0];
        if (first && first.project) {
          sid = first.project.student_id;
          selectedStudentId = sid;
          renderNav();
        }
      }
    }
    var data = await api.studentDashboard(sid || undefined);
    lastStudentData = data;
    renderStudent(data);
  }

  function renderStudent(data) {
    var sec = $('viewStudentDashboard');
    var student = data.student || currentUser || {};
    var project = data.project;
    var tasks = data.tasks || [];
    var notes = data.notes || [];
    var metrics = data.metrics;
    var aiAgent = data.ai_agent;

    $('pageSubtitle').textContent = 'الطالب: ' + (student.full_name || '—') +
      (student.email ? ' • ' + student.email : '') +
      (project ? ' • ' + project.title : '');

    if (!project) {
      stopCountdown();
      currentProjectId = null;
      if (window.GTShader) window.GTShader.setProgress(0);
      sec.innerHTML = '<div class="card"><div class="card-header"><h3>لا يوجد مشروع مرتبط بعد</h3></div>' +
        '<p style="color:var(--text-muted)">لم يُنشأ مشروع تخرج مرتبط بحساب ' + esc(student.full_name || '') + ' حتى الآن. ' +
        (currentUser && currentUser.role === 'admin' ? 'يمكنك إنشاء مشروع جديد له من لوحة الأدمن.' : 'تواصل مع المشرف أو الأدمن لإنشاء المشروع.') +
        '</p></div>';
      return;
    }

    currentProjectId = project.id;
    var pct = num(metrics && metrics.progress_pct);
    var achieved = !!(metrics && metrics.has_achieved);
    var canEditTasks = currentUser && (currentUser.role === 'supervisor' || currentUser.role === 'admin');

    var countdownHTML =
      '<div class="countdown-box">' +
      '<div class="cd-unit"><span class="num cd-num" data-unit="days">00</span><span class="lbl">يوم</span></div>' +
      '<div class="cd-unit"><span class="num cd-num" data-unit="hours">00</span><span class="lbl">ساعة</span></div>' +
      '<div class="cd-unit"><span class="num cd-num" data-unit="mins">00</span><span class="lbl">دقيقة</span></div>' +
      '<div class="cd-unit"><span class="num cd-num" data-unit="secs">00</span><span class="lbl">ثانية</span></div>' +
      '</div>';

    var bannerHTML =
      '<div class="achievement-banner ' + (achieved ? 'yes' : 'no') + '">' +
      '<div>' +
      '<div style="font-size:1.05rem;font-weight:800">' + (achieved ? '✅ نعم، أُنجز جزء من المشروع' : '⚠️ لا، لم يُنجز أي شيء بعد') + '</div>' +
      '<div style="color:var(--text-muted);font-size:.9rem;margin-top:4px">' + esc(metrics && metrics.achievement_label ? metrics.achievement_label : '') + '</div>' +
      (metrics && metrics.is_overdue ? '<div style="margin-top:6px">' + badge('تجاوز الموعد النهائي!', 'badge-critical') + '</div>' : '') +
      '</div>' + countdownHTML + '</div>';

    var kpisHTML = '<div class="grid-4">' +
      '<div class="kpi-card"><div class="label">🎯 نسبة الإنجاز</div><div class="value">' + pct + '%</div><div class="sub">' + num(metrics && metrics.completed_tasks) + ' من ' + num(metrics && metrics.total_tasks) + ' مهام</div></div>' +
      '<div class="kpi-card"><div class="label">✅ مهام منجزة</div><div class="value">' + num(metrics && metrics.completed_tasks) + '</div><div class="sub">اكتملت واعتُمدت</div></div>' +
      '<div class="kpi-card"><div class="label">🔄 قيد التنفيذ</div><div class="value">' + num(metrics && metrics.in_progress_tasks) + '</div><div class="sub">يعمل عليها الآن</div></div>' +
      '<div class="kpi-card"><div class="label">⏳ مهام متبقية</div><div class="value">' + num(metrics && metrics.remaining_tasks) + '</div><div class="sub">' + num(metrics && metrics.pending_tasks) + ' بانتظار البدء • متبقي ' + num(metrics && metrics.remaining_days) + ' يوم</div></div>' +
      '</div>';

    var stages = (metrics && metrics.stage_breakdown) || [];
    var stagesHTML = stages.length ? stages.map(function (s) {
      return '<div style="margin-bottom:10px">' +
        '<div style="display:flex;justify-content:space-between;font-size:.86rem"><span>' + esc(s.stage) + '</span>' +
        '<span style="color:var(--text-muted)">' + num(s.completed) + '/' + num(s.total) + ' • ' + num(s.percent) + '%</span></div>' +
        progressTrack(s.percent) +
        '</div>';
    }).join('') : '<p style="color:var(--text-muted)">لا توجد مراحل بعد.</p>';

    var gradeHTML = (project.grade !== null && project.grade !== undefined && project.grade !== '')
      ? '<p><strong>تقييم المشروع:</strong> ' + badge(project.grade + ' / 100', 'badge-success') + '</p>' : '';

    var projectCardHTML =
      '<div class="card">' +
      '<div class="card-header"><h3>📌 بيانات المشروع</h3>' + badge(project.status === 'active' ? 'نشط' : (project.status || '—'), project.status === 'active' ? 'badge-info' : 'badge-warning') + '</div>' +
      '<h4 style="margin-bottom:8px">' + esc(project.title) + '</h4>' +
      '<p style="color:var(--text-muted);font-size:.9rem;margin-bottom:12px">' + esc(project.description || '') + '</p>' +
      '<p><strong>الطالب:</strong> ' + esc(student.full_name || '—') + (student.email ? ' (<span dir="ltr">' + esc(student.email) + '</span>)' : '') + '</p>' +
      (project.supervisor_name ? '<p><strong>المشرف:</strong> ' + esc(project.supervisor_name) + (project.supervisor_email ? ' (<span dir="ltr">' + esc(project.supervisor_email) + '</span>)' : '') + (project.supervisor_department ? ' • ' + esc(project.supervisor_department) : '') + '</p>' : '') +
      '<p><strong>موعد التسليم:</strong> ' + esc(fmtDate(project.deadline)) + '</p>' +
      (project.section_number ? '<p><strong>الشعبة / القسم:</strong> ' + esc(project.section_number) + '</p>' : '') +
      gradeHTML +
      '<div style="display:flex;gap:18px;align-items:center;flex-wrap:wrap;margin-top:16px">' +
      '<canvas id="studentProgressDonut" width="170" height="170"></canvas>' +
      '<div style="flex:1;min-width:230px">' +
      '<div style="display:flex;justify-content:space-between;font-size:.88rem"><span>التقدم العام</span><strong>' + pct + '%</strong></div>' +
      progressTrack(pct) + stagesHTML +
      '</div></div></div>';

    var tasksHTML = tasks.length ? tasks.map(function (t) {
      var sm = statusMeta(t.status);
      var pm = priorityMeta(t.priority);
      var editHTML = canEditTasks ?
        '<div style="margin-top:8px"><label style="font-size:.82rem;color:var(--text-muted)">تغيير الحالة (للمشرف/الأدمن):</label> ' +
        '<select class="task-status-select" data-task-id="' + t.id + '" data-current-status="' + esc(t.status) + '" style="max-width:220px;display:inline-block">' +
        statusOptions(t.status) + '</select></div>' : '';
      return '<div style="border:1px solid var(--border);border-radius:12px;padding:12px 14px;margin-bottom:10px;background:rgba(7,11,20,.45)">' +
        '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center">' +
        '<strong>' + esc(t.title) + '</strong>' + badge(sm.label, sm.cls) + '</div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;margin:8px 0">' + badge(t.stage || '', 'badge-info') + badge('أولوية ' + pm.label, pm.cls) + '</div>' +
        (t.description ? '<p style="color:var(--text-muted);font-size:.88rem">' + esc(t.description) + '</p>' : '') +
        '<p style="font-size:.84rem;color:var(--text-muted);margin-top:6px">المخرج المطلوب: ' + esc(t.deliverable || '—') +
        (t.completed_at ? ' • أُنجزت: ' + esc(fmtDate(t.completed_at)) : '') +
        (t.due_date ? ' • موعد المهمة: ' + esc(fmtDate(t.due_date)) : '') + '</p>' +
        editHTML + '</div>';
    }).join('') : '<p style="color:var(--text-muted)">لا توجد مهام مسجلة لهذا المشروع بعد.</p>';

    var tasksCardHTML =
      '<div class="card">' +
      '<div class="card-header"><h3>📋 مهام المشروع (' + tasks.length + ')</h3>' + badge(num(metrics && metrics.completed_tasks) + '/' + num(metrics && metrics.total_tasks) + ' منجزة', 'badge-success') + '</div>' +
      tasksHTML + '</div>';

    var notesHTML = notes.length ? notes.map(function (n) {
      return '<div class="alert-item">' +
        '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
        '<strong>' + esc(n.supervisor_name || 'المشرف') + '</strong>' +
        '<small style="color:var(--text-muted)">' + esc(fmtDate(n.created_at)) + '</small></div>' +
        '<p style="margin-top:6px;font-size:.92rem">' + esc(n.note) + '</p>' +
        ((n.rating !== null && n.rating !== undefined) ? '<div style="margin-top:6px">' + badge('🏅 التقييم: ' + n.rating + ' / 100', 'badge-success') + '</div>' : '') +
        '</div>';
    }).join('') : '<p style="color:var(--text-muted)">لا توجد ملاحظات من المشرف بعد.</p>';

    var noteFormHTML = canEditTasks ?
      '<form class="supervisor-note-form" data-project-id="' + project.id + '" style="margin-top:14px">' +
      '<div class="form-group"><label>إضافة ملاحظة / تقييم جديد</label>' +
      '<textarea class="note-text" rows="3" required placeholder="اكتب ملاحظتك للطالب هنا..."></textarea></div>' +
      '<div class="form-group"><label>التقييم من 100 (اختياري)</label>' +
      '<input type="number" class="note-rating" min="0" max="100" placeholder="مثال: 85"></div>' +
      '<button type="submit" class="btn btn-primary btn-sm">➕ إضافة الملاحظة</button></form>' : '';

    var notesCardHTML =
      '<div class="card">' +
      '<div class="card-header"><h3>📝 ملاحظات المشرف</h3>' + badge(notes.length + ' ملاحظة', 'badge-info') + '</div>' +
      notesHTML + noteFormHTML + '</div>';

    var aiMiniHTML = '<div class="card"><div class="card-header"><h3>🤖 ملخص الوكيل الذكي</h3>' +
      (aiAgent ? badge(aiAgent.health_status || '', healthMeta(aiAgent.health_code).cls) : '') + '</div>' +
      (aiAgent ?
        '<p style="font-size:.92rem;margin-bottom:10px">' + esc(aiAgent.supervisor_summary || '') + '</p>' +
        '<div style="display:flex;justify-content:space-between;font-size:.86rem"><span>مؤشر الخطر</span><strong>' + num(aiAgent.risk_score) + ' / 100</strong></div>' +
        progressTrack(aiAgent.risk_score, riskColor(num(aiAgent.risk_score))) +
        '<p style="font-size:.88rem;color:var(--text-muted)">الوتيرة المطلوبة: ' + esc(aiAgent.required_pace || '—') + '</p>' +
        '<div style="margin-top:12px"><button type="button" class="btn btn-ghost btn-sm" data-goto-view="ai">فتح مركز الوكيل الذكي ←</button></div>'
        : '<p style="color:var(--text-muted)">لا يوجد تحليل ذكي متاح حالياً.</p>') +
      '</div>';

    sec.innerHTML = bannerHTML + kpisHTML +
      '<div class="grid-2">' + projectCardHTML + tasksCardHTML + '</div>' +
      '<div class="grid-2">' + notesCardHTML + aiMiniHTML + '</div>';

    /* ما بعد الإدراج: الرسوم والعدّاد والـShader */
    if (window.GTCharts) {
      window.GTCharts.donut($('studentProgressDonut'), pct);
      window.GTCharts.animateBars(sec);
    }
    if (window.GTShader) window.GTShader.setProgress(pct);
    startCountdown(metrics ? metrics.remaining_seconds : 0);
  }

  /* ---------- لوحة المشرف ---------- */

  async function loadSupervisorFlow() {
    lastSupervisorData = await api.supervisorStudents();
    renderSupervisor(lastSupervisorData);
  }

  function renderSupervisor(data) {
    var sec = $('viewSupervisorDashboard');
    var students = data.students || [];
    var sum = data.cohort_summary || {};
    var avg = num(sum.avg_progress);

    var kpisHTML = '<div class="grid-4">' +
      '<div class="kpi-card"><div class="label">👥 إجمالي الطلاب</div><div class="value">' + num(sum.total_students) + '</div><div class="sub">تحت إشرافك</div></div>' +
      '<div class="kpi-card"><div class="label">📈 متوسط الإنجاز</div><div class="value">' + avg + '%</div><div class="sub">لجميع الطلاب</div></div>' +
      '<div class="kpi-card"><div class="label">✅ أنجزوا شيئاً</div><div class="value">' + num(sum.achieved_students) + '</div><div class="sub">لديهم مهام منجزة</div></div>' +
      '<div class="kpi-card"><div class="label">⚠️ لم يبدأوا بعد</div><div class="value">' + num(sum.not_started_students) + '</div><div class="sub">يحتاجون متابعة</div></div>' +
      '<div class="kpi-card"><div class="label">🚨 معرّضون للخطر</div><div class="value">' + num(sum.at_risk_count !== undefined ? sum.at_risk_count : sum.at_risk_students) + '</div><div class="sub">مؤشر خطر 65 فأعلى</div></div>' +
      '</div>';

    var rows = students.map(function (e) {
      var p = e.project || {};
      var m = e.metrics || {};
      var a = e.ai_agent || {};
      var pct = num(m.progress_pct);
      var risk = num(a.risk_score);
      var sid = p.student_id;
      return '<tr>' +
        '<td><strong>' + esc(p.student_name || '—') + '</strong><br><small style="color:var(--text-muted)"><span dir="ltr">' + esc(p.student_email || '') + '</span>' +
        (p.student_department ? '<br>' + esc(p.student_department) : '') +
        (e.student_login_count !== undefined ? '<br>سجّل الدخول ' + num(e.student_login_count) + ' مرة' : '') + '</small></td>' +
        '<td>' + esc(p.title || '—') + (p.supervisor_name ? '<br><small style="color:var(--text-muted)">المشرف: ' + esc(p.supervisor_name) + '</small>' : '') + '</td>' +
        '<td style="min-width:130px">' + progressTrack(pct) + '<small>' + pct + '%</small></td>' +
        '<td>' + num(m.completed_tasks) + '/' + num(m.total_tasks) + '<br><small style="color:var(--text-muted)">' + num(m.remaining_tasks) + ' متبقية</small></td>' +
        '<td>' + (m.is_overdue ? badge('متأخر عن التسليم', 'badge-critical') : esc(num(m.remaining_days) + ' يوم')) + '</td>' +
        '<td>' + badge((a.health_status || '—') + ' (' + risk + ')', healthMeta(a.health_code).cls) + '</td>' +
        '<td>' + (sid ? '<button type="button" class="btn btn-primary btn-sm view-student-btn" data-student-id="' + sid + '">عرض ومتابعة</button>' : '') + '</td>' +
        '</tr>';
    }).join('');

    var tableHTML = students.length ?
      '<div class="table-wrap"><table><thead><tr>' +
      '<th>الطالب</th><th>المشروع</th><th>الإنجاز</th><th>المهام</th><th>الوقت المتبقي</th><th>حالة الوكيل الذكي</th><th></th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table></div>'
      : '<p style="color:var(--text-muted)">لا يوجد طلاب مرتبطون بحسابك حتى الآن.</p>';

    sec.innerHTML = kpisHTML +
      '<div class="card"><div class="card-header"><h3>👨‍🏫 الطلاب ومشاريعهم</h3>' + badge(students.length + ' طالب', 'badge-info') + '</div>' +
      '<p style="color:var(--text-muted);font-size:.88rem;margin-bottom:12px">اضغط «عرض ومتابعة» لفتح لوحة الطالب كاملة: مهامه، ملاحظاتك، وتقييمه.</p>' +
      tableHTML + '</div>';

    if (window.GTCharts) window.GTCharts.animateBars(sec);
    if (window.GTShader) window.GTShader.setProgress(avg);
  }

  /* ---------- مركز الوكيل الذكي ---------- */

  async function loadAIFlow() {
    if (!lastStudentData || !lastStudentData.ai_agent) {
      await loadStudentFlow();
    }
    renderAI(lastStudentData);
  }

  function renderAI(data) {
    var sec = $('viewAIAgent');
    var ai = data && data.ai_agent;
    var metrics = data && data.metrics;
    var project = data && data.project;

    if (!ai || !project) {
      sec.innerHTML = '<div class="card"><div class="card-header"><h3>🤖 مركز وكيل الذكاء الاصطناعي</h3></div>' +
        '<p style="color:var(--text-muted);margin-bottom:12px">لا توجد بيانات مشروع متاحة للتحليل بعد. افتح لوحة الطالب أولاً ثم عُد إلى هنا.</p>' +
        '<button type="button" class="btn btn-primary btn-sm" data-goto-view="student">فتح لوحة الطالب</button></div>';
      return;
    }

    var risk = num(ai.risk_score);
    var alertsHTML = (ai.alerts || []).length ? ai.alerts.map(function (al) {
      return '<div class="alert-item ' + esc(al.level) + '">' +
        '<strong>' + esc(al.title) + '</strong>' +
        '<p style="font-size:.9rem;color:var(--text-muted);margin-top:4px">' + esc(al.message) + '</p></div>';
    }).join('') : '<div class="alert-item success"><strong>لا توجد تنبيهات</strong><p style="font-size:.9rem;color:var(--text-muted)">كل شيء يسير بانتظام.</p></div>';

    var ns = ai.next_step || {};
    var pm = priorityMeta(ns.priority);
    var planHTML = (ns.action_plan || []).map(function (step) { return '<li>' + esc(step) + '</li>'; }).join('');

    sec.innerHTML =
      '<div class="grid-4">' +
      '<div class="kpi-card"><div class="label">🚦 مؤشر الخطر</div><div class="value">' + risk + ' / 100</div><div class="sub">' + esc(ai.health_status || '') + '</div>' +
      progressTrack(risk, riskColor(risk)) + '</div>' +
      '<div class="kpi-card"><div class="label">🎯 نسبة الإنجاز</div><div class="value">' + num(metrics && metrics.progress_pct) + '%</div><div class="sub">' + num(metrics && metrics.completed_tasks) + ' من ' + num(metrics && metrics.total_tasks) + ' مهام</div></div>' +
      '<div class="kpi-card"><div class="label">⏳ الوقت المتبقي</div><div class="value">' + num(metrics && metrics.remaining_days) + ' يوم</div><div class="sub">' + (metrics && metrics.is_overdue ? 'تجاوز الموعد النهائي!' : 'حتى موعد التسليم') + '</div></div>' +
      '<div class="kpi-card"><div class="label">📅 الوتيرة المطلوبة</div><div class="value" style="font-size:1.05rem;padding-top:8px">' + esc(ai.required_pace || '—') + '</div><div class="sub">وفق حساب الوكيل</div></div>' +
      '</div>' +
      '<div class="grid-2">' +
      '<div class="card"><div class="card-header"><h3>🚨 تنبيهات الوكيل</h3>' + badge(ai.health_status || '', healthMeta(ai.health_code).cls) + '</div>' + alertsHTML + '</div>' +
      '<div class="card"><div class="card-header"><h3>🎯 الخطوة التالية المقترحة</h3>' + badge('أولوية ' + pm.label, pm.cls) + '</div>' +
      '<h4 style="margin-bottom:8px">' + esc(ns.task_title || '—') + '</h4>' +
      '<p style="font-size:.9rem"><strong>المرحلة:</strong> ' + esc(ns.stage || '—') + '</p>' +
      '<p style="font-size:.9rem"><strong>المخرج المطلوب:</strong> ' + esc(ns.deliverable || '—') + '</p>' +
      '<p style="font-size:.9rem"><strong>النافذة الموصى بها:</strong> ' + esc(ns.recommended_window || '—') + '</p>' +
      '<p style="font-weight:700;margin:12px 0 6px">خطة العمل:</p><ol style="margin-right:18px;font-size:.9rem;color:var(--text-muted)">' + planHTML + '</ol>' +
      '</div></div>' +
      '<div class="card"><div class="card-header"><h3>📋 ملخص تنفيذي للمشرف</h3><small style="color:var(--text-muted)">' + esc(ai.generated_at || '') + '</small></div>' +
      '<p style="font-size:.94rem;line-height:1.9">' + esc(ai.supervisor_summary || '') + '</p></div>';

    if (window.GTCharts) window.GTCharts.animateBars(sec);
    if (window.GTShader && metrics) window.GTShader.setProgress(num(metrics.progress_pct));
  }

  /* ---------- لوحة الأدمن ---------- */

  async function loadAdminFlow() {
    lastAdminData = await api.adminOverview();
    renderAdmin(lastAdminData);
  }

  function optionList(list, valueKey, labelFn, placeholder) {
    var h = placeholder ? '<option value="">' + esc(placeholder) + '</option>' : '';
    h += (list || []).map(function (it) {
      return '<option value="' + esc(it[valueKey]) + '">' + esc(labelFn(it)) + '</option>';
    }).join('');
    return h;
  }

  function renderAdmin(data) {
    var sec = $('viewAdminDashboard');
    var stats = data.stats || {};
    var users = data.users || [];
    var projects = data.projects || [];
    var logs = data.logs || [];

    var studentsUsers = users.filter(function (u) { return u.role === 'student'; });
    var supervisorsUsers = users.filter(function (u) { return u.role === 'supervisor' || u.role === 'admin'; });

    var stageSet = {};
    projects.forEach(function (p) {
      (p.tasks || []).forEach(function (t) { if (t.stage) stageSet[t.stage] = true; });
    });
    ['المقترح', 'التصميم', 'التنفيذ', 'التوثيق والاختبار', 'التسليم النهائي'].forEach(function (s) { stageSet[s] = true; });
    var stageOptions = Object.keys(stageSet).map(function (s) {
      return '<option value="' + esc(s) + '">' + esc(s) + '</option>';
    }).join('');

    var kpisHTML = '<div class="grid-4">' +
      '<div class="kpi-card"><div class="label">👥 إجمالي المستخدمين</div><div class="value">' + num(stats.total_users) + '</div><div class="sub">' + num(stats.students_count) + ' طالب • ' + num(stats.supervisors_count) + ' مشرف • ' + num(stats.admins_count) + ' أدمن</div></div>' +
      '<div class="kpi-card"><div class="label">📌 إجمالي المشاريع</div><div class="value">' + num(stats.total_projects) + '</div><div class="sub">مشاريع تخرج مسجلة</div></div>' +
      '<div class="kpi-card"><div class="label">📋 المهام</div><div class="value">' + num(stats.total_tasks) + '</div><div class="sub">' + num(stats.completed_tasks) + ' منجزة</div></div>' +
      '<div class="kpi-card"><div class="label">🟢 حالة النظام</div><div class="value" style="font-size:1rem;padding-top:8px">' + esc(stats.system_status || 'نشط') + '</div><div class="sub">SQLite + Python Engine</div></div>' +
      '</div>';

    var userFormHTML =
      '<div class="card"><div class="card-header"><h3>➕ إنشاء حساب جديد</h3></div>' +
      '<form id="adminUserForm">' +
      '<div class="form-group"><label>الاسم الكامل</label><input type="text" name="full_name" required placeholder="الاسم الثلاثي"></div>' +
      '<div class="form-group"><label>البريد الإلكتروني</label><input type="email" name="email" required placeholder="name@gradtrack.edu"></div>' +
      '<div class="form-group"><label>كلمة المرور (اتركها فارغة للافتراضي 123456)</label><input type="text" name="password" placeholder="••••••"></div>' +
      '<div class="grid-2" style="margin-bottom:0">' +
      '<div class="form-group"><label>الدور</label><select name="role"><option value="student">طالب</option><option value="supervisor">مشرف</option><option value="admin">أدمن</option></select></div>' +
      '<div class="form-group"><label>القسم</label><input type="text" name="department" placeholder="علوم الحاسوب"></div>' +
      '</div>' +
      '<button type="submit" class="btn btn-primary btn-sm">💾 إنشاء الحساب</button></form></div>';

    var projectFormHTML =
      '<div class="card"><div class="card-header"><h3>📌 إنشاء مشروع جديد</h3></div>' +
      '<form id="adminProjectForm">' +
      '<div class="form-group"><label>عنوان المشروع</label><input type="text" name="title" required placeholder="عنوان مشروع التخرج"></div>' +
      '<div class="form-group"><label>وصف المشروع</label><textarea name="description" rows="2" placeholder="نبذة مختصرة عن المشروع"></textarea></div>' +
      '<div class="grid-2">' +
      '<div class="form-group"><label>الطالب</label><select name="student_id" required>' + optionList(studentsUsers, 'id', function (u) { return u.full_name + ' — ' + u.email; }, 'اختر الطالب...') + '</select></div>' +
      '<div class="form-group"><label>المشرف (اختياري)</label><select name="supervisor_id">' + optionList(supervisorsUsers, 'id', function (u) { return u.full_name + ' — ' + roleLabel(u.role); }, 'بدون مشرف محدد') + '</select></div>' +
      '</div>' +
      '<div class="grid-2">' +
      '<div class="form-group"><label>موعد التسليم</label><input type="date" name="deadline" required></div>' +
      '<div class="form-group"><label>الشعبة / القسم</label><input type="text" name="section_number" placeholder="مثال: شعبة 1"></div>' +
      '</div>' +
      '<button type="submit" class="btn btn-primary btn-sm">💾 إنشاء المشروع</button></form></div>';

    var taskFormHTML =
      '<div class="card"><div class="card-header"><h3>📋 إضافة مهمة لمشروع</h3></div>' +
      '<form id="adminTaskForm">' +
      '<div class="form-group"><label>المشروع</label><select name="project_id" required>' + optionList(projects, 'id', function (p) { return p.title; }, 'اختر المشروع...') + '</select></div>' +
      '<div class="form-group"><label>عنوان المهمة</label><input type="text" name="title" required placeholder="عنوان المهمة"></div>' +
      '<div class="grid-2">' +
      '<div class="form-group"><label>المرحلة</label><select name="stage">' + stageOptions + '</select></div>' +
      '<div class="form-group"><label>الأولوية</label><select name="priority"><option value="medium">متوسطة</option><option value="high">عالية</option><option value="low">منخفضة</option></select></div>' +
      '</div>' +
      '<div class="form-group"><label>المخرج المطلوب</label><input type="text" name="deliverable" placeholder="ملف التوثيق أو الكود أو العرض..."></div>' +
      '<button type="submit" class="btn btn-primary btn-sm">💾 إضافة المهمة</button></form></div>';

    var logsHTML = logs.length ? logs.slice(0, 10).map(function (l) {
      return '<div class="alert-item" style="padding:9px 12px">' +
        '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:.86rem">' +
        '<span><strong>' + esc(l.user_name) + '</strong> ' + badge(roleLabel(l.role), 'badge-info') + '</span>' +
        '<small style="color:var(--text-muted)">' + esc(fmtDate(l.created_at)) + '</small></div>' +
        '<p style="font-size:.88rem;color:var(--text-muted);margin-top:4px">' + esc(l.action) + '</p></div>';
    }).join('') : '<p style="color:var(--text-muted)">لا يوجد نشاط مسجل بعد.</p>';

    var logsCardHTML = '<div class="card"><div class="card-header"><h3>🕵️ أحدث سجل النشاط</h3></div>' + logsHTML + '</div>';

    var usersRows = users.map(function (u) {
      var isMe = currentUser && u.id === currentUser.id;
      return '<tr>' +
        '<td><strong>' + esc(u.full_name) + '</strong></td>' +
        '<td><span dir="ltr">' + esc(u.email) + '</span></td>' +
        '<td>' + badge(roleLabel(u.role), 'badge-' + (u.role === 'admin' ? 'success' : u.role === 'supervisor' ? 'warning' : 'info')) + '</td>' +
        '<td>' + esc(u.department || '—') + '</td>' +
        '<td>' + esc(fmtDate(u.created_at)) + '</td>' +
        '<td><button type="button" class="btn btn-danger btn-sm delete-user-btn" data-user-id="' + u.id + '"' +
        (isMe ? ' disabled title="لا يمكنك حذف حسابك الحالي"' : '') + '>🗑️ حذف</button></td></tr>';
    }).join('');

    var usersHTML = users.length ?
      '<div class="table-wrap"><table><thead><tr><th>الاسم</th><th>البريد الإلكتروني</th><th>الدور</th><th>القسم</th><th>تاريخ الإنشاء</th><th></th></tr></thead><tbody>' + usersRows + '</tbody></table></div>'
      : '<p style="color:var(--text-muted)">لا يوجد مستخدمون بعد.</p>';

    var projectsRows = projects.map(function (p) {
      var m = p.metrics || {};
      var pct = num(m.progress_pct);
      return '<tr>' +
        '<td><strong>' + esc(p.title) + '</strong>' + (p.grade !== null && p.grade !== undefined ? '<br>' + badge('التقييم: ' + p.grade + ' / 100', 'badge-success') : '') + '</td>' +
        '<td>' + esc(p.student_name || '—') + '<br><small style="color:var(--text-muted)"><span dir="ltr">' + esc(p.student_email || '') + '</span></small></td>' +
        '<td>' + esc(p.supervisor_name || 'بدون مشرف') + '</td>' +
        '<td style="min-width:120px">' + progressTrack(pct) + '<small>' + pct + '% (' + num(m.completed_tasks) + '/' + num(m.total_tasks) + ')</small></td>' +
        '<td>' + esc(fmtDate(p.deadline)) + '</td>' +
        '<td>' + badge(p.status === 'active' ? 'نشط' : (p.status || '—'), p.status === 'active' ? 'badge-info' : 'badge-warning') + '</td></tr>';
    }).join('');

    var projectsHTML = projects.length ?
      '<div class="table-wrap"><table><thead><tr><th>المشروع</th><th>الطالب</th><th>المشرف</th><th>الإنجاز</th><th>التسليم</th><th>الحالة</th></tr></thead><tbody>' + projectsRows + '</tbody></table></div>'
      : '<p style="color:var(--text-muted)">لا توجد مشاريع بعد. أنشئ أول مشروع من النموذج أعلاه.</p>';

    sec.innerHTML = kpisHTML +
      '<div class="grid-2">' + userFormHTML + projectFormHTML + '</div>' +
      '<div class="grid-2">' + taskFormHTML + logsCardHTML + '</div>' +
      '<div class="card" style="margin-bottom:18px"><div class="card-header"><h3>👥 جميع المستخدمين</h3>' + badge(users.length + ' مستخدم', 'badge-info') + '</div>' + usersHTML + '</div>' +
      '<div class="card"><div class="card-header"><h3>📌 جميع المشاريع</h3>' + badge(projects.length + ' مشروع', 'badge-info') + '</div>' + projectsHTML + '</div>';

    if (window.GTCharts) window.GTCharts.animateBars(sec);
  }

  /* ---------- متصفح المشروع ---------- */

  function renderTree(nodes) {
    if (!nodes || !nodes.length) {
      return '<div style="color:var(--text-muted);padding:8px">لا توجد ملفات بعد في متصفح المشروع (sample_project_files). أنشئ أول ملف مخرج من الزر بالأعلى وسيظهر هنا.</div>';
    }
    return nodes.map(function (n) {
      if (n.type === 'folder') {
        return '<div class="tree-folder">📁 ' + esc(n.name) + '</div>' +
          '<div style="padding-right:16px">' + renderTree(n.children || []) + '</div>';
      }
      return '<div class="tree-file" data-path="' + esc(n.path) + '" title="' + esc(n.path) + '">' +
        '<span>📄 ' + esc(n.name) + '</span>' +
        '<small style="color:var(--text-muted)">' + (n.size !== undefined ? fmtBytes(n.size) : esc(n.ext || '')) + '</small></div>';
    }).join('');
  }

  async function loadTree() {
    var container = $('fileTreeContainer');
    var data = await api.browserTree();
    container.innerHTML = renderTree(data.tree || []);
  }

  async function openFile(path) {
    document.querySelectorAll('.tree-file').forEach(function (el) {
      el.classList.toggle('active', el.getAttribute('data-path') === path);
    });
    $('activeFileName').textContent = path;
    $('activeFileSize').textContent = '';
    var viewer = $('fileContentViewer');
    viewer.textContent = 'جاري تحميل الملف...';
    try {
      var d = await api.browserFile(path);
      $('activeFileName').textContent = d.path;
      $('activeFileSize').textContent = fmtBytes(d.size);
      viewer.textContent = d.content || '(ملف فارغ)';
    } catch (err) {
      viewer.textContent = 'تعذر تحميل الملف: ' + ((err && err.message) || 'خطأ غير متوقع');
      if (!handleUnauthorized(err)) showToast((err && err.message) || 'تعذر تحميل الملف', true);
    }
  }

  /* ---------- الشات بوت ---------- */

  function formatBotText(text) {
    return esc(text).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  }
  function appendChat(who, text, isHTML) {
    var box = $('chatMessages');
    var div = document.createElement('div');
    div.className = 'chat-msg ' + (who === 'user' ? 'user' : 'bot');
    if (isHTML) div.innerHTML = text; else div.textContent = text;
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
    return div;
  }
  function renderSuggestions(list) {
    var box = $('chatSuggestions');
    box.innerHTML = (list || []).map(function (s) {
      return '<button type="button" class="chip-btn" data-suggestion="' + esc(s) + '">' + esc(s) + '</button>';
    }).join('');
  }
  function openChat() {
    $('chatDrawer').classList.remove('hidden');
    if (!chatWelcomed) {
      chatWelcomed = true;
      appendChat('bot', 'أهلاً بك 👋 أنا شات بوت GradTrack الذكي، مرتبط مباشرة ببيانات مشروعك. اسألني عن نسبة الإنجاز، الوقت المتبقي، الخطوة التالية، أو اطلب أي مساعدة.');
      renderSuggestions(['كم أنجزت من المشروع؟', 'كم باقي من الوقت؟', 'ما هي الخطوة التالية؟', 'ما هي ملاحظات المشرف؟']);
    }
    var input = $('chatInput');
    if (input) input.focus();
  }

  async function sendChat(text) {
    var msg = (text || '').trim();
    if (!msg) return;
    appendChat('user', msg);
    var typing = appendChat('bot', '🤖 جاري التفكير في بيانات مشروعك...');
    try {
      var data = await api.chatbot(msg, currentProjectId);
      typing.innerHTML = formatBotText(data.reply || 'لا يوجد رد حالياً.');
      renderSuggestions(data.suggestions || []);
    } catch (err) {
      typing.textContent = 'عذراً، حدث خطأ أثناء الاتصال بالمساعد. حاول مرة أخرى.';
      if (!handleUnauthorized(err)) showToast((err && err.message) || 'فشل إرسال الرسالة', true);
    }
    var box = $('chatMessages');
    box.scrollTop = box.scrollHeight;
  }

  /* ---------- التهيئة وربط الأحداث ---------- */

  function init() {
    if (!api) {
      showLoginError('تعذر تحميل وحدة الاتصال بالخادم (api.js).');
      return;
    }

    /* أزرار الدخول السريع التجريبية */
    document.querySelectorAll('.demo-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var email = btn.getAttribute('data-email');
        var pass = btn.getAttribute('data-pass');
        $('loginEmail').value = email || '';
        $('loginPassword').value = pass || '';
        $('loginError').classList.add('hidden');
        performLogin(email, pass).catch(function (err) { showLoginError(err.message || 'فشل تسجيل الدخول'); });
      });
    });

    $('loginForm').addEventListener('submit', function (e) {
      e.preventDefault();
      $('loginError').classList.add('hidden');
      performLogin($('loginEmail').value.trim(), $('loginPassword').value)
        .catch(function (err) { showLoginError(err.message || 'فشل تسجيل الدخول'); });
    });

    $('logoutBtn').addEventListener('click', function () {
      api.logout().catch(function () { /* الخروج يتم محليا على أي حال */ }).then(function () { exitApp(); });
      showToast('تم تسجيل الخروج. إلى اللقاء 👋');
    });

    $('refreshBtn').addEventListener('click', function () { switchView(currentView); });
    $('openChatTopBtn').addEventListener('click', openChat);
    $('chatFab').addEventListener('click', function () {
      var drawer = $('chatDrawer');
      if (drawer.classList.contains('hidden')) openChat();
      else drawer.classList.add('hidden');
    });
    $('closeChatBtn').addEventListener('click', function () { $('chatDrawer').classList.add('hidden'); });

    $('chatSuggestions').addEventListener('click', function (e) {
      var chip = e.target.closest('[data-suggestion]');
      if (chip) sendChat(chip.getAttribute('data-suggestion'));
    });
    $('chatForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var input = $('chatInput');
      var text = input.value;
      input.value = '';
      sendChat(text);
    });

    /* تنقل عام (زر إعادة المحاولة / الانتقالات) */
    document.addEventListener('click', function (e) {
      var go = e.target.closest('[data-goto-view]');
      if (go) switchView(go.getAttribute('data-goto-view'));
    });

    $('navMenu').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-view]');
      if (btn) switchView(btn.getAttribute('data-view'));
    });

    /* أحداث لوحة الطالب: تغيير حالة المهمة + نموذج الملاحظة (تفويض) */
    $('viewStudentDashboard').addEventListener('change', async function (e) {
      var sel = e.target.closest('.task-status-select');
      if (!sel) return;
      var taskId = parseInt(sel.getAttribute('data-task-id'), 10);
      try {
        await api.updateTaskStatus(taskId, sel.value);
        showToast('تم تحديث حالة المهمة بنجاح ✅');
        await loadStudentFlow();
      } catch (err) {
        if (handleUnauthorized(err)) return;
        sel.value = sel.getAttribute('data-current-status') || sel.value;
        showToast((err && err.message) || 'تعذر تحديث حالة المهمة', true);
      }
    });
    $('viewStudentDashboard').addEventListener('submit', async function (e) {
      var form = e.target.closest('.supervisor-note-form');
      if (!form) return;
      e.preventDefault();
      var note = form.querySelector('.note-text').value.trim();
      var ratingRaw = form.querySelector('.note-rating').value;
      var rating = ratingRaw === '' ? null : parseInt(ratingRaw, 10);
      try {
        await api.addNote(parseInt(form.getAttribute('data-project-id'), 10), note, rating);
        showToast('تمت إضافة الملاحظة بنجاح ✅');
        await loadStudentFlow();
      } catch (err) {
        if (!handleUnauthorized(err)) showToast((err && err.message) || 'تعذر إضافة الملاحظة', true);
      }
    });

    /* أحداث لوحة المشرف: عرض طالب محدد */
    $('viewSupervisorDashboard').addEventListener('click', function (e) {
      var btn = e.target.closest('.view-student-btn');
      if (!btn) return;
      selectedStudentId = parseInt(btn.getAttribute('data-student-id'), 10);
      renderNav();
      switchView('student');
    });

    /* أحداث لوحة الأدمن: حذف مستخدم + نماذج الإنشاء (تفويض) */
    $('viewAdminDashboard').addEventListener('click', async function (e) {
      var btn = e.target.closest('.delete-user-btn');
      if (!btn || btn.disabled) return;
      if (!window.confirm('هل أنت متأكد من حذف هذا المستخدم نهائياً؟')) return;
      try {
        await api.deleteUser(parseInt(btn.getAttribute('data-user-id'), 10));
        showToast('تم حذف المستخدم ✅');
        await loadAdminFlow();
      } catch (err) {
        if (!handleUnauthorized(err)) showToast((err && err.message) || 'تعذر حذف المستخدم', true);
      }
    });
    $('viewAdminDashboard').addEventListener('submit', async function (e) {
      var form = e.target.closest('form');
      if (!form) return;
      e.preventDefault();
      var fd = new FormData(form);
      var d = {};
      fd.forEach(function (v, k) { d[k] = v; });
      try {
        if (form.id === 'adminUserForm') {
          await api.createUser({
            full_name: d.full_name, email: d.email, password: d.password,
            role: d.role, department: d.department
          });
          showToast('تم إنشاء الحساب بنجاح ✅');
        } else if (form.id === 'adminProjectForm') {
          await api.createProject({
            title: d.title, description: d.description,
            student_id: parseInt(d.student_id, 10),
            supervisor_id: d.supervisor_id ? parseInt(d.supervisor_id, 10) : null,
            deadline: d.deadline, section_number: d.section_number
          });
          showToast('تم إنشاء المشروع بنجاح ✅');
        } else if (form.id === 'adminTaskForm') {
          await api.createTask({
            project_id: parseInt(d.project_id, 10), title: d.title,
            stage: d.stage, priority: d.priority, deliverable: d.deliverable
          });
          showToast('تمت إضافة المهمة بنجاح ✅');
        } else {
          return;
        }
        await loadAdminFlow();
      } catch (err) {
        if (!handleUnauthorized(err)) showToast((err && err.message) || 'تعذر تنفيذ العملية', true);
      }
    });

    /* متصفح المشروع */
    $('toggleNewFileBtn').addEventListener('click', function () {
      $('newFileForm').classList.toggle('hidden');
    });
    $('newFileForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        var data = await api.createFile(
          $('newFileFolder').value,
          $('newFileName').value.trim(),
          $('newFileContent').value
        );
        showToast('تم حفظ الملف: ' + data.path + ' ✅');
        $('newFileForm').classList.add('hidden');
        e.target.reset();
        await loadTree();
        openFile(data.path);
      } catch (err) {
        if (!handleUnauthorized(err)) showToast((err && err.message) || 'تعذر حفظ الملف', true);
      }
    });
    $('fileTreeContainer').addEventListener('click', function (e) {
      var el = e.target.closest('.tree-file');
      if (el) openFile(el.getAttribute('data-path'));
    });

    /* استعادة الجلسة إن وجد Token */
    if (api.getToken()) {
      api.me().then(function (r) { enterApp(r.user); })
        .catch(function () { api.clearSession(); });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
