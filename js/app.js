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
  var lastSettings = null;
  var lastStudentsList = null;
  var lastIdeas = [];
  var lastPlan = null;
  var notifTimer = null;

  var VIEW_IDS = {
    student: 'viewStudentDashboard',
    supervisor: 'viewSupervisorDashboard',
    admin: 'viewAdminDashboard',
    ai: 'viewAIAgent',
    browser: 'viewProjectBrowser',
    notifications: 'viewNotifications'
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
    items.push({ view: 'notifications', label: '🔔 الإشعارات' });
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
      browser: ['🗂️ متصفح المشروع ومختبر الـ Shader', 'استعرض الملفات وأنشئ مخرجات وجرّب مؤثر WebGL الحي'],
      notifications: ['🔔 الإشعارات والمراسلات', 'إفادات التنفيذ وردود المشرف وتقارير الوكيل الذكي']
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
      else if (view === 'notifications') { setLoading(VIEW_IDS.notifications); await loadNotificationsFlow(); }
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
    startNotifPolling();
    showToast('مرحباً بك، ' + (user.full_name || '') + ' 👋');
  }

  function exitApp() {
    stopCountdown();
    stopNotifPolling();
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
    $('notifBadge').classList.add('hidden');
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
    try { var sRes = await api.settings(); lastSettings = sRes.settings || {}; }
    catch (e) { lastSettings = lastSettings || {}; }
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

    var settingsHTML = '';
    if (lastSettings && (lastSettings.final_deadline || lastSettings.discussion_date || lastSettings.semester_end)) {
      settingsHTML = '<div class="card" style="margin-bottom:18px;padding:14px 18px"><strong>📅 مواعيد النظام الأكاديمي:</strong> ' +
        (lastSettings.semester_start ? 'الفصل: ' + esc(lastSettings.semester_start) + ' ← ' + esc(lastSettings.semester_end || '') + ' • ' : '') +
        (lastSettings.final_deadline ? badge('التسليم النهائي: ' + lastSettings.final_deadline, 'badge-warning') + ' ' : '') +
        (lastSettings.discussion_date ? badge('موعد المناقشات: ' + lastSettings.discussion_date, 'badge-info') : '') + '</div>';
    }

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

    var pendingReviews = tasks.filter(function (t) { return t.review_status === 'pending_review'; }).length;

    function workflowBadge(t) {
      if (t.review_status === 'approved' || t.status === 'completed') return badge('✅ تنفيذ معتمد من المشرف', 'badge-success');
      if (t.review_status === 'pending_review' && t.student_response === 'executed') return badge('⏳ بانتظار اعتماد المشرف', 'badge-warning');
      if (t.review_status === 'pending_review') return badge('⏳ بانتظار رد المشرف على إفادتك', 'badge-warning');
      if (t.review_status === 'rejected') return badge('↩️ رُفضت إفادتك — عدّل وأعد الإرسال', 'badge-critical');
      if (t.review_status === 'replied') return badge('💬 ردّ المشرف على إفادتك', 'badge-info');
      if (t.status === 'in_progress') return badge('🔄 قيد التنفيذ', 'badge-info');
      return badge('بانتظار العمل', 'badge-warning');
    }

    var tasksHTML = tasks.length ? tasks.map(function (t) {
      var sm = statusMeta(t.status);
      var pm = priorityMeta(t.priority);
      var isStudentOwner = currentUser && currentUser.role === 'student';
      var canEditTasks = currentUser && (currentUser.role === 'supervisor' || currentUser.role === 'admin');
      var isApproved = t.review_status === 'approved' || t.status === 'completed';

      var studentReportHTML = t.student_response ?
        '<p style="font-size:.86rem;margin-top:8px;color:var(--text-muted)">إفادتك: <strong style="color:#e2e8f0">' +
        (t.student_response === 'executed' ? '✅ نفذت المهمة' : '⚠️ لم تُنفذ بعد') + '</strong>' +
        (t.submitted_at ? ' • ' + esc(fmtDate(t.submitted_at)) : '') +
        (t.execution_note ? '<br>«' + esc(t.execution_note) + '»' : '') +
        (t.submission_link ? '<br>الدليل: <a href="' + esc(t.submission_link) + '" target="_blank" rel="noopener" style="color:var(--primary)">' + esc(t.submission_link) + '</a>' : '') +
        '</p>' : '';

      var feedbackHTML = t.supervisor_feedback ?
        '<div class="alert-item ' + (t.review_status === 'rejected' ? 'critical' : 'success') + '" style="margin-top:10px"><strong>رد المشرف:</strong> ' + esc(t.supervisor_feedback) + '</div>' : '';

      var executeFormHTML = '';
      if (isStudentOwner && !isApproved) {
        executeFormHTML =
          '<form class="task-execute-form" data-task-id="' + t.id + '" style="margin-top:10px;border-top:1px solid var(--border);padding-top:10px">' +
          '<div class="form-group"><label>إفادة التنفيذ — هل نفذت هذه المهمة؟</label>' +
          '<select class="exec-response"><option value="executed">✅ نفذت المهمة</option><option value="not_executed">⚠️ لم أنفذها بعد</option></select></div>' +
          '<div class="form-group"><label>إفادتك (ماذا أنجزت؟ أو سبب عدم التنفيذ)</label>' +
          '<textarea class="exec-note" rows="2" required placeholder="اكتب تفاصيل التنفيذ أو سبب التأخير...">' + esc(t.execution_note || '') + '</textarea></div>' +
          '<div class="form-group"><label>رابط الدليل (اختياري: ملف أو رابط التسليم)</label>' +
          '<input type="text" class="exec-link" placeholder="https://..." value="' + esc(t.submission_link || '') + '"></div>' +
          '<button type="submit" class="btn btn-primary btn-sm">📨 إرسال الإفادة للمشرف</button></form>';
      }

      var reviewHTML = '';
      if (canEditTasks && t.review_status === 'pending_review') {
        reviewHTML =
          '<div style="margin-top:10px;border-top:1px solid var(--border);padding-top:10px">' +
          '<div class="form-group"><label>رد المشرف / سبب الرفض (مطلوب للرفض والرد)</label>' +
          '<input type="text" class="review-feedback" data-task-id="' + t.id + '" placeholder="اكتب ملاحظتك للطالب..."></div>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
          (t.student_response === 'executed'
            ? '<button type="button" class="btn btn-primary btn-sm" data-review-action="approve" data-task-id="' + t.id + '">✅ اعتماد التنفيذ</button>' +
              '<button type="button" class="btn btn-danger btn-sm" data-review-action="reject" data-task-id="' + t.id + '">↩️ رفض الإفادة</button>'
            : '<button type="button" class="btn btn-accent btn-sm" data-review-action="reply" data-task-id="' + t.id + '">💬 إرسال الرد للطالب</button>') +
          '</div></div>';
      }

      return '<div style="border:1px solid var(--border);border-radius:12px;padding:12px 14px;margin-bottom:10px;background:rgba(7,11,20,.45)">' +
        '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center">' +
        '<strong>' + esc(t.title) + '</strong>' + badge(sm.label, sm.cls) + '</div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;margin:8px 0">' + badge(t.stage || '', 'badge-info') + badge('أولوية ' + pm.label, pm.cls) + workflowBadge(t) + '</div>' +
        (t.description ? '<p style="color:var(--text-muted);font-size:.88rem">' + esc(t.description) + '</p>' : '') +
        '<p style="font-size:.84rem;color:var(--text-muted);margin-top:6px">المخرج المطلوب: ' + esc(t.deliverable || '—') +
        (t.completed_at ? ' • أُنجزت: ' + esc(fmtDate(t.completed_at)) : '') +
        (t.due_date ? ' • موعد المهمة: ' + esc(fmtDate(t.due_date)) : '') + '</p>' +
        studentReportHTML + feedbackHTML + executeFormHTML + reviewHTML + '</div>';
    }).join('') : '<p style="color:var(--text-muted)">لا توجد مهام مسندة إليك بعد. ستظهر هنا مهام مشروعك فور إنشائه وربطه بك من المشرف.</p>';

    var tasksCardHTML =
      '<div class="card">' +
      '<div class="card-header"><h3>📋 مهام المشروع (' + tasks.length + ')</h3><span>' + badge(num(metrics && metrics.completed_tasks) + '/' + num(metrics && metrics.total_tasks) + ' منجزة', 'badge-success') + (pendingReviews ? ' ' + badge('⏳ ' + pendingReviews + ' بانتظار اعتماد المشرف', 'badge-warning') : '') + '</span></div>' +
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

    sec.innerHTML = bannerHTML + settingsHTML + kpisHTML +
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
    var results = await Promise.all([
      api.supervisorStudents(),
      api.studentsList().catch(function () { return null; }),
      api.settings().catch(function () { return null; })
    ]);
    lastSupervisorData = results[0];
    if (results[1]) lastStudentsList = results[1];
    if (results[2]) lastSettings = results[2].settings || {};
    renderSupervisor(lastSupervisorData);
  }

  function renderSupervisor(data) {
    var sec = $('viewSupervisorDashboard');
    var students = data.students || [];
    var sum = data.cohort_summary || {};
    var avg = num(sum.avg_progress);

    var pendingItems = [];
    students.forEach(function (e) {
      (e.tasks || []).forEach(function (t) {
        if (t.review_status === 'pending_review') {
          pendingItems.push({ task: t, project: e.project || {} });
        }
      });
    });

    var kpisHTML = '<div class="grid-4">' +
      '<div class="kpi-card"><div class="label">👥 إجمالي الطلاب</div><div class="value">' + num(sum.total_students) + '</div><div class="sub">تحت إشرافك</div></div>' +
      '<div class="kpi-card"><div class="label">📈 متوسط الإنجاز</div><div class="value">' + avg + '%</div><div class="sub">لجميع الطلاب</div></div>' +
      '<div class="kpi-card"><div class="label">✅ أنجزوا شيئاً</div><div class="value">' + num(sum.achieved_students) + '</div><div class="sub">لديهم مهام معتمدة</div></div>' +
      '<div class="kpi-card"><div class="label">⚠️ لم يبدأوا بعد</div><div class="value">' + num(sum.not_started_students) + '</div><div class="sub">يحتاجون متابعة</div></div>' +
      '<div class="kpi-card"><div class="label">🚨 معرّضون للخطر</div><div class="value">' + num(sum.at_risk_count !== undefined ? sum.at_risk_count : sum.at_risk_students) + '</div><div class="sub">مؤشر خطر 65 فأعلى</div></div>' +
      '<div class="kpi-card"><div class="label">📨 بانتظار اعتمادك</div><div class="value">' + pendingItems.length + '</div><div class="sub">إفادات تنفيذ من الطلاب</div></div>' +
      '</div>';

    var settingsHTML = '';
    if (lastSettings && (lastSettings.final_deadline || lastSettings.discussion_date)) {
      settingsHTML = '<div class="card" style="margin-bottom:18px;padding:14px 18px"><strong>📅 مواعيد النظام:</strong> ' +
        (lastSettings.final_deadline ? badge('التسليم النهائي: ' + lastSettings.final_deadline, 'badge-warning') + ' ' : '') +
        (lastSettings.discussion_date ? badge('المناقشات: ' + lastSettings.discussion_date, 'badge-info') : '') + '</div>';
    }

    var studentOptions = ((lastStudentsList && lastStudentsList.students) || []).map(function (u) {
      var label = u.full_name + ' — ' + u.email + (u.project_title ? ' (مشروع قائم: ' + u.project_title + ')' : ' (بدون مشروع بعد)');
      return '<option value="' + u.id + '">' + esc(label) + '</option>';
    }).join('');
    var supervisorSelectHTML = '';
    if (currentUser && currentUser.role === 'admin') {
      var supOptions = ((lastStudentsList && lastStudentsList.supervisors) || []).map(function (u) {
        return '<option value="' + u.id + '">' + esc(u.full_name + ' — ' + roleLabel(u.role)) + '</option>';
      }).join('');
      supervisorSelectHTML = '<div class="form-group"><label>المشرف</label><select name="supervisor_id">' + supOptions + '</select></div>';
    } else {
      supervisorSelectHTML = '<div class="form-group"><label>المشرف</label><input type="text" value="' + esc(currentUser ? currentUser.full_name : '') + '" disabled></div>';
    }

    var createProjectHTML =
      '<div class="card" style="margin-bottom:18px"><div class="card-header"><h3>📌 إنشاء مشروع جديد وربطه بمتدرب</h3></div>' +
      '<form id="supervisorProjectForm">' +
      '<div class="form-group"><label>عنوان المشروع</label><input type="text" name="title" required placeholder="عنوان مشروع التخرج"></div>' +
      '<div class="form-group"><label>وصف / تعريف المشروع</label><textarea name="description" rows="2" placeholder="نبذة تعريفية عن المشروع وأهدافه"></textarea></div>' +
      '<div class="grid-2">' +
      '<div class="form-group"><label>المتدرب / الطالب</label><select name="student_id" required>' + studentOptions + '</select></div>' +
      supervisorSelectHTML +
      '</div>' +
      '<div class="grid-2">' +
      '<div class="form-group"><label>موعد التسليم (اختياري — الافتراضي من إعدادات الفصل)</label><input type="date" name="deadline"></div>' +
      '<div class="form-group"><label>الشعبة / القسم</label><input type="text" name="section_number" placeholder="مثال: شعبة 1"></div>' +
      '</div>' +
      '<div class="form-group"><label>المهام الأولية (اختياري — كل مهمة في سطر بالصيغة: العنوان | المرحلة | الأولوية)</label>' +
      '<textarea name="tasks_text" rows="3" placeholder="تحليل المتطلبات | التحليل والتخطيط | عالية&#10;تطوير النظام | التنفيذ | عالية"></textarea></div>' +
      '<button type="submit" class="btn btn-primary btn-sm">💾 إنشاء المشروع وربطه بالمتدرب</button></form></div>';

    var pendingHTML = '';
    if (pendingItems.length) {
      var items = pendingItems.map(function (it) {
        var t = it.task;
        var pr = it.project || {};
        var actionsHTML = t.student_response === 'executed'
          ? '<button type="button" class="btn btn-primary btn-sm" data-review-action="approve" data-task-id="' + t.id + '">✅ اعتماد التنفيذ</button>' +
            '<button type="button" class="btn btn-danger btn-sm" data-review-action="reject" data-task-id="' + t.id + '">↩️ رفض الإفادة</button>'
          : '<button type="button" class="btn btn-accent btn-sm" data-review-action="reply" data-task-id="' + t.id + '">💬 إرسال الرد للطالب</button>';
        return '<div class="alert-item">' +
          '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><strong>📋 ' + esc(t.title) + '</strong>' +
          badge(t.student_response === 'executed' ? '✅ الطالب: منفذة' : '⚠️ الطالب: لم تُنفذ', t.student_response === 'executed' ? 'badge-success' : 'badge-warning') + '</div>' +
          '<p style="font-size:.88rem;color:var(--text-muted);margin-top:4px">الطالب: ' + esc(pr.student_name || '—') + ' • المشروع: ' + esc(pr.title || '—') +
          (t.submitted_at ? ' • ' + esc(fmtDate(t.submitted_at)) : '') + '</p>' +
          (t.execution_note ? '<p style="font-size:.9rem;margin-top:4px">إفادة الطالب: «' + esc(t.execution_note) + '»</p>' : '') +
          (t.submission_link ? '<p style="font-size:.84rem;margin-top:2px">الدليل: <a href="' + esc(t.submission_link) + '" target="_blank" rel="noopener" style="color:var(--primary)">' + esc(t.submission_link) + '</a></p>' : '') +
          '<div class="form-group" style="margin-top:8px"><input type="text" class="review-feedback" data-task-id="' + t.id + '" placeholder="ردك للطالب / سبب الرفض (مطلوب للرفض والرد)..."></div>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' + actionsHTML +
          (pr.student_id ? '<button type="button" class="btn btn-ghost btn-sm" data-open-student="' + pr.student_id + '">فتح لوحة الطالب ←</button>' : '') +
          '</div></div>';
      }).join('');
      pendingHTML = '<div class="card" style="margin-bottom:18px"><div class="card-header"><h3>📨 إفادات بانتظار اعتمادك / ردّك</h3>' +
        badge(pendingItems.length + ' إفادة', 'badge-warning') + '</div>' + items + '</div>';
    }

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
      : '<p style="color:var(--text-muted)">لا يوجد طلاب مرتبطون بحسابك حتى الآن. أنشئ مشروعاً جديداً من النموذج أعلاه واربطه بمتدرب.</p>';

    sec.innerHTML = kpisHTML + settingsHTML + createProjectHTML + pendingHTML +
      '<div class="card"><div class="card-header"><h3>👨‍🏫 الطلاب ومشاريعهم</h3>' + badge(students.length + ' طالب', 'badge-info') + '</div>' +
      '<p style="color:var(--text-muted);font-size:.88rem;margin-bottom:12px">اضغط «عرض ومتابعة» لفتح لوحة الطالب كاملة: مهامه، إفادات تنفيذه، ملاحظاتك واعتماداتك.</p>' +
      tableHTML + '</div>';

    if (window.GTCharts) window.GTCharts.animateBars(sec);
    if (window.GTShader) window.GTShader.setProgress(avg);
  }

  /* ---------- مركز الوكيل الذكي ---------- */

  async function loadAIFlow() {
    if (currentUser && currentUser.role !== 'student' && !lastSupervisorData) {
      try { lastSupervisorData = await api.supervisorStudents(); } catch (e) { /* ignore */ }
    }
    if (!lastStudentData || !lastStudentData.ai_agent) {
      await loadStudentFlow();
    }
    renderAI(lastStudentData);
  }

  function renderIdeasHTML(ideas) {
    if (!ideas || !ideas.length) {
      return '<p style="color:var(--text-muted);font-size:.88rem">اكتب اهتماماتك أو كلمات مفتاحية ثم اضغط «توليد الأفكار».</p>';
    }
    var canUse = currentUser && (currentUser.role === 'supervisor' || currentUser.role === 'admin');
    return ideas.map(function (idea, idx) {
      var tasksNames = (idea.expected_tasks || []).map(function (t) { return t.title; }).join(' • ');
      var useBtn = canUse ? '<div style="margin-top:8px"><button type="button" class="btn btn-primary btn-sm" data-use-idea="' + idx + '">📌 استخدام الفكرة كمشروع جديد</button></div>' : '';
      return '<div class="alert-item">' +
        '<strong>' + esc(idea.title) + '</strong>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;margin:6px 0">' + badge(idea.category || '', 'badge-info') + badge(idea.technology || '', 'badge-warning') + '</div>' +
        '<p style="font-size:.88rem;color:var(--text-muted)">' + esc(idea.description || '') + '</p>' +
        (tasksNames ? '<p style="font-size:.82rem;color:var(--text-muted);margin-top:6px">مهام مقترحة: ' + esc(tasksNames) + '</p>' : '') +
        useBtn + '</div>';
    }).join('');
  }

  function renderPlanHTML(plan) {
    if (!plan) {
      return '<p style="color:var(--text-muted);font-size:.88rem">اختر المشروع ثم اضغط «توزيع المهام على الأسابيع» لحساب الخطة وحفظ مواعيد استحقاق كل مهمة.</p>';
    }
    var head = '<p style="font-size:.88rem;margin-bottom:10px"><strong>' + esc(plan.project_title || '') + '</strong> • ' +
      plan.total_weeks + ' أسبوع (' + esc(plan.start) + ' ← ' + esc(plan.end) + ')' +
      (plan.is_template ? ' ' + badge('خطة مراحل افتراضية — لا مهام مسجلة بعد', 'badge-warning') : '') + '</p>';
    var items = (plan.weeks || []).map(function (w) {
      var names = (w.tasks || []).map(function (t) { return esc(t.title); }).join(' • ') || 'لا مهام هذا الأسبوع';
      return '<div class="alert-item" style="padding:9px 12px"><strong>الأسبوع ' + w.week_number + '</strong> ' +
        '<small style="color:var(--text-muted)">' + esc(w.from) + ' ← ' + esc(w.to) + '</small>' +
        '<p style="font-size:.88rem;color:var(--text-muted);margin-top:3px">' + names + '</p></div>';
    }).join('');
    return head + items;
  }

  function renderAI(data) {
    var sec = $('viewAIAgent');
    var ai = data && data.ai_agent;
    var metrics = data && data.metrics;
    var project = data && data.project;
    var tasks = (data && data.tasks) || [];

    var planProjects = [];
    if (project) planProjects.push({ id: project.id, title: project.title });
    if (lastSupervisorData && lastSupervisorData.students) {
      lastSupervisorData.students.forEach(function (e) {
        if (e.project && !planProjects.some(function (x) { return x.id === e.project.id; })) {
          planProjects.push({ id: e.project.id, title: e.project.title + ' — ' + (e.project.student_name || '') });
        }
      });
    }
    var planOptions = planProjects.length
      ? planProjects.map(function (pr) { return '<option value="' + pr.id + '">' + esc(pr.title) + '</option>'; }).join('')
      : '<option value="">لا يوجد مشروع متاح بعد</option>';

    var ideasCardHTML =
      '<div class="card"><div class="card-header"><h3>💡 توليد أفكار للمشاريع</h3></div>' +
      '<form id="aiIdeasForm">' +
      '<div class="form-group"><label>اهتمامات / كلمات مفتاحية</label><input type="text" name="keywords" placeholder="مثال: تطبيق حجوزات عيادات، مكتبة رقمية، منصة تعليم..."></div>' +
      '<div class="grid-2">' +
      '<div class="form-group"><label>القسم / المجال</label><input type="text" name="department" value="' + esc(currentUser ? currentUser.department || '' : '') + '" placeholder="علوم الحاسوب"></div>' +
      '<div class="form-group"><label>عدد الأفكار</label><select name="count"><option value="3">3 أفكار</option><option value="5" selected>5 أفكار</option><option value="8">8 أفكار</option></select></div>' +
      '</div>' +
      '<button type="submit" class="btn btn-primary btn-sm">🤖 توليد الأفكار</button></form>' +
      '<div id="aiIdeasResults" style="margin-top:14px">' + renderIdeasHTML(lastIdeas) + '</div></div>';

    var planCardHTML =
      '<div class="card"><div class="card-header"><h3>🗓️ توزيع المهام على الأسابيع</h3></div>' +
      '<form id="aiPlanForm">' +
      '<div class="form-group"><label>المشروع</label><select name="project_id" required>' + planOptions + '</select></div>' +
      '<div class="form-group"><label>عدد الأسابيع (اتركه فارغاً ليُحسب من بداية الفصل إلى التسليم النهائي)</label><input type="number" name="weeks" min="1" max="52" placeholder="تلقائي حسب الفصل"></div>' +
      '<button type="submit" class="btn btn-primary btn-sm">🗓️ توزيع وحفظ مواعيد الاستحقاق</button></form>' +
      '<div id="aiPlanResults" style="margin-top:14px">' + renderPlanHTML(lastPlan) + '</div></div>';

    var notifyCardHTML =
      '<div class="card" style="margin-bottom:18px"><div class="card-header"><h3>📨 مراسلة الطرفين بالإنجازات</h3></div>' +
      '<p style="color:var(--text-muted);font-size:.9rem;margin-bottom:12px">يرسل الوكيل الذكي تقرير إنجاز محدّثاً (نسبة الإنجاز المعتمد، الإفادات بانتظار الاعتماد، الحالة العامة، والخطوة التالية) إلى إشعارات الطالب والمشرف فوراً. كما تصل إشعارات تلقائية عند إفادة الطالب واعتماد/رفض المشرف.</p>' +
      (project
        ? '<button type="button" class="btn btn-primary btn-sm" id="aiNotifyBtn" data-project-id="' + project.id + '">📨 إرسال تقرير الإنجاز الآن إلى المشرف والطالب</button>'
        : '<p style="color:var(--text-muted)">لا يوجد مشروع محدد حالياً لإرسال تقرير عنه.</p>') +
      '</div>';

    if (!ai || !project) {
      sec.innerHTML =
        '<div class="card" style="margin-bottom:18px"><div class="card-header"><h3>🤖 مركز وكيل الذكاء الاصطناعي</h3></div>' +
        '<p style="color:var(--text-muted)">لا توجد بيانات مشروع كافية للتحليل بعد — افتح لوحة الطالب أولاً لتفعيل التحليل والمتابعة، ويمكنك مع ذلك توليد أفكار مشاريع من البطاقة التالية.</p></div>' +
        '<div class="grid-2">' + ideasCardHTML + planCardHTML + '</div>' + notifyCardHTML;
      return;
    }

    var risk = num(ai.risk_score);

    var kpisHTML = '<div class="grid-4">' +
      '<div class="kpi-card"><div class="label">🚦 مؤشر الخطر</div><div class="value">' + risk + ' / 100</div><div class="sub">' + esc(ai.health_status || '') + '</div>' +
      progressTrack(risk, riskColor(risk)) + '</div>' +
      '<div class="kpi-card"><div class="label">🎯 نسبة الإنجاز</div><div class="value">' + num(metrics && metrics.progress_pct) + '%</div><div class="sub">' + num(metrics && metrics.completed_tasks) + ' من ' + num(metrics && metrics.total_tasks) + ' مهام (معتمدة من المشرف)</div></div>' +
      '<div class="kpi-card"><div class="label">⏳ الوقت المتبقي</div><div class="value">' + num(metrics && metrics.remaining_days) + ' يوم</div><div class="sub">' + (metrics && metrics.is_overdue ? 'تجاوز الموعد النهائي!' : 'حتى موعد التسليم') + '</div></div>' +
      '<div class="kpi-card"><div class="label">📅 الوتيرة المطلوبة</div><div class="value" style="font-size:1.05rem;padding-top:8px">' + esc(ai.required_pace || '—') + '</div><div class="sub">وفق حساب الوكيل</div></div>' +
      '</div>';

    var alertsHTML = (ai.alerts || []).length ? ai.alerts.map(function (al) {
      return '<div class="alert-item ' + esc(al.level) + '">' +
        '<strong>' + esc(al.title) + '</strong>' +
        '<p style="font-size:.9rem;color:var(--text-muted);margin-top:4px">' + esc(al.message) + '</p></div>';
    }).join('') : '<div class="alert-item success"><strong>لا توجد تنبيهات</strong><p style="font-size:.9rem;color:var(--text-muted)">كل شيء يسير بانتظام.</p></div>';

    var ns = ai.next_step || {};
    var pm = priorityMeta(ns.priority);
    var planStepsHTML = (ns.action_plan || []).map(function (step) { return '<li>' + esc(step) + '</li>'; }).join('');

    var followHTML = '';
    if (tasks.length) {
      var rows = tasks.map(function (t) {
        var st;
        if (t.review_status === 'approved' || t.status === 'completed') st = badge('✅ معتمد', 'badge-success');
        else if (t.review_status === 'pending_review' && t.student_response === 'executed') st = badge('⏳ بانتظار اعتماد المشرف', 'badge-warning');
        else if (t.review_status === 'pending_review') st = badge('📨 بانتظار رد المشرف', 'badge-warning');
        else if (t.review_status === 'rejected') st = badge('↩️ مرفوضة — بانتظار إعادة الإرسال', 'badge-critical');
        else if (t.review_status === 'replied') st = badge('💬 ردّ المشرف مسجل', 'badge-info');
        else if (t.status === 'in_progress') st = badge('🔄 قيد التنفيذ', 'badge-info');
        else st = badge('⏳ لم تبدأ', 'badge-warning');
        return '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:7px 0;border-bottom:1px solid var(--border)"><span>' + esc(t.title) + '</span>' + st + '</div>';
      }).join('');
      followHTML = '<div class="card" style="margin-bottom:18px"><div class="card-header"><h3>📡 متابعة تنفيذ المهام</h3></div>' + rows + '</div>';
    }

    sec.innerHTML = kpisHTML +
      '<div class="grid-2">' +
      '<div class="card"><div class="card-header"><h3>🚨 تنبيهات الوكيل</h3>' + badge(ai.health_status || '', healthMeta(ai.health_code).cls) + '</div>' + alertsHTML + '</div>' +
      '<div class="card"><div class="card-header"><h3>🎯 الخطوة التالية المقترحة</h3>' + badge('أولوية ' + pm.label, pm.cls) + '</div>' +
      '<h4 style="margin-bottom:8px">' + esc(ns.task_title || '—') + '</h4>' +
      '<p style="font-size:.9rem"><strong>المرحلة:</strong> ' + esc(ns.stage || '—') + '</p>' +
      '<p style="font-size:.9rem"><strong>المخرج المطلوب:</strong> ' + esc(ns.deliverable || '—') + '</p>' +
      '<p style="font-size:.9rem"><strong>النافذة الموصى بها:</strong> ' + esc(ns.recommended_window || '—') + '</p>' +
      '<p style="font-weight:700;margin:12px 0 6px">خطة العمل:</p><ol style="margin-right:18px;font-size:.9rem;color:var(--text-muted)">' + planStepsHTML + '</ol>' +
      '</div></div>' +
      followHTML +
      '<div class="grid-2">' + ideasCardHTML + planCardHTML + '</div>' +
      notifyCardHTML +
      '<div class="card"><div class="card-header"><h3>📋 ملخص تنفيذي للمشرف</h3><small style="color:var(--text-muted)">' + esc(ai.generated_at || '') + '</small></div>' +
      '<p style="font-size:.94rem;line-height:1.9">' + esc(ai.supervisor_summary || '') + '</p></div>';

    if (window.GTCharts) window.GTCharts.animateBars(sec);
    if (window.GTShader && metrics) window.GTShader.setProgress(num(metrics.progress_pct));
  }

  /* ---------- لوحة الأدمن ---------- */

  async function loadAdminFlow() {
    var results = await Promise.all([
      api.adminOverview(),
      api.settings().catch(function () { return null; })
    ]);
    lastAdminData = results[0];
    if (results[1]) lastSettings = results[1].settings || {};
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

    var semSettings = lastSettings || {};
    var semesterFormHTML =
      '<div class="card" style="margin-bottom:18px"><div class="card-header"><h3>📅 تعريف الفصل الدراسي ومواعيد التسليم والمناقشة</h3></div>' +
      '<form id="semesterSettingsForm"><div class="grid-4" style="margin-bottom:12px">' +
      '<div class="form-group"><label>بداية الفصل</label><input type="date" name="semester_start" value="' + esc(semSettings.semester_start || '') + '"></div>' +
      '<div class="form-group"><label>نهاية الفصل</label><input type="date" name="semester_end" value="' + esc(semSettings.semester_end || '') + '"></div>' +
      '<div class="form-group"><label>موعد التسليم النهائي</label><input type="date" name="final_deadline" value="' + esc(semSettings.final_deadline || '') + '"></div>' +
      '<div class="form-group"><label>موعد المناقشات</label><input type="date" name="discussion_date" value="' + esc(semSettings.discussion_date || '') + '"></div>' +
      '</div><button type="submit" class="btn btn-primary btn-sm">💾 حفظ إعدادات الفصل</button></form>' +
      '<p style="color:var(--text-muted);font-size:.84rem;margin-top:10px">تُستخدم هذه التواريخ افتراضياً عند إنشاء المشاريع بدون موعد محدد، ولحساب توزيع المهام على الأسابيع من الوكيل الذكي.</p></div>';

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

    sec.innerHTML = kpisHTML + semesterFormHTML +
      '<div class="grid-2">' + userFormHTML + projectFormHTML + '</div>' +
      '<div class="grid-2">' + taskFormHTML + logsCardHTML + '</div>' +
      '<div class="card" style="margin-bottom:18px"><div class="card-header"><h3>👥 جميع المستخدمين</h3>' + badge(users.length + ' مستخدم', 'badge-info') + '</div>' + usersHTML + '</div>' +
      '<div class="card"><div class="card-header"><h3>📌 جميع المشاريع</h3>' + badge(projects.length + ' مشروع', 'badge-info') + '</div>' + projectsHTML + '</div>';

    if (window.GTCharts) window.GTCharts.animateBars(sec);
  }

  /* ---------- الإشعارات والمراسلات ---------- */

  function updateNotifBadge(count) {
    var b = $('notifBadge');
    if (!b) return;
    if (count > 0) {
      b.textContent = count;
      b.classList.remove('hidden');
    } else {
      b.textContent = '0';
      b.classList.add('hidden');
    }
  }
  async function refreshNotifBadge() {
    if (!currentUser) return;
    try {
      var d = await api.notifications();
      updateNotifBadge(d.unread_count);
    } catch (err) { /* صامت عند التحديث الدوري */ }
  }
  function startNotifPolling() {
    stopNotifPolling();
    refreshNotifBadge();
    notifTimer = setInterval(refreshNotifBadge, 30000);
  }
  function stopNotifPolling() {
    if (notifTimer) { clearInterval(notifTimer); notifTimer = null; }
  }
  function notifTypeLabel(type) {
    return {
      task_submitted: '📋 إفادة تنفيذ',
      task_approved: '✅ اعتماد تنفيذ',
      task_rejected: '↩️ رفض تنفيذ',
      task_replied: '💬 رد المشرف',
      project_assigned: '📌 مشروع جديد',
      ai_achievement: '📨 تقرير الوكيل الذكي'
    }[type] || '🔔 إشعار';
  }
  async function loadNotificationsFlow() {
    var data = await api.notifications();
    updateNotifBadge(data.unread_count);
    renderNotifications(data.notifications || []);
  }
  function renderNotifications(list) {
    var sec = $('viewNotifications');
    if (!list.length) {
      sec.innerHTML = '<div class="card"><div class="card-header"><h3>🔔 الإشعارات والمراسلات</h3></div>' +
        '<p style="color:var(--text-muted)">لا توجد إشعارات بعد. ستظهر هنا إفادات تنفيذ الطالب، وردود واعتمادات المشرف، وتقارير الوكيل الذكي بالإنجازات.</p></div>';
      return;
    }
    var items = list.map(function (n) {
      var cls = n.type === 'task_rejected' ? 'critical' : (n.type === 'task_approved' || n.type === 'ai_achievement') ? 'success' : '';
      return '<div class="alert-item ' + cls + '"' + (n.is_read ? ' style="opacity:.72"' : '') + '>' +
        '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center">' +
        '<strong>' + esc(n.title) + '</strong>' +
        '<small style="color:var(--text-muted)">' + esc(fmtDate(n.created_at)) + '</small></div>' +
        '<p style="font-size:.9rem;color:var(--text-muted);margin-top:4px">' + esc(n.body || '') + '</p>' +
        '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px">' +
        badge(notifTypeLabel(n.type), n.type === 'task_rejected' ? 'badge-critical' : 'badge-info') +
        (n.is_read ? '' : badge('جديد', 'badge-warning') + '<button type="button" class="btn btn-ghost btn-sm" data-notif-read="' + n.id + '">تحديد كمقروء</button>') +
        '</div></div>';
    }).join('');
    sec.innerHTML = '<div class="card"><div class="card-header"><h3>🔔 الإشعارات والمراسلات</h3>' +
      '<button type="button" class="btn btn-ghost btn-sm" id="notifReadAllBtn">تحديد الكل كمقروء</button></div>' +
      '<p style="color:var(--text-muted);font-size:.88rem;margin-bottom:12px">تُرسل إشعارات تلقائياً عند إفادة الطالب بالتنفيذ، واعتماد/رفض المشرف، وربط المشاريع، وتقارير الوكيل الذكي.</p>' +
      items + '</div>';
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

  async function handleReviewClick(btn) {
    var taskId = parseInt(btn.getAttribute('data-task-id'), 10);
    var action = btn.getAttribute('data-review-action');
    var container = btn.closest('.view-section') || document;
    var fbEl = container.querySelector('.review-feedback[data-task-id="' + taskId + '"]');
    var feedback = fbEl ? fbEl.value.trim() : '';
    if ((action === 'reject' || action === 'reply') && !feedback) {
      showToast('اكتب ردك أو سبب الرفض في خانة الرد أولاً', true);
      if (fbEl) fbEl.focus();
      return;
    }
    if (action === 'approve' && !window.confirm('اعتماد تنفيذ هذه المهمة للطالب؟ سيتم احتسابها منجزة في تقدمه.')) return;
    btn.disabled = true;
    try {
      await api.reviewTask(taskId, action, feedback);
      showToast(action === 'approve' ? 'تم اعتماد التنفيذ وإشعار الطالب ✅' : action === 'reject' ? 'تم رفض الإفادة وإشعار الطالب ↩️' : 'تم إرسال ردك إلى الطالب 💬');
      refreshNotifBadge();
      if (currentView === 'supervisor') await loadSupervisorFlow();
      else if (currentView === 'student') await loadStudentFlow();
      else if (currentView === 'ai') await loadAIFlow();
    } catch (err) {
      btn.disabled = false;
      if (!handleUnauthorized(err)) showToast((err && err.message) || 'تعذر تنفيذ المراجعة', true);
    }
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
    $('notifBtn').addEventListener('click', function () { switchView('notifications'); });
    $('viewNotifications').addEventListener('click', async function (e) {
      var allBtn = e.target.closest('#notifReadAllBtn');
      if (allBtn) {
        try {
          var rAll = await api.markAllNotificationsRead();
          updateNotifBadge(rAll.unread_count);
          await loadNotificationsFlow();
        } catch (err) { if (!handleUnauthorized(err)) showToast((err && err.message) || 'تعذر تحديث الإشعارات', true); }
        return;
      }
      var readBtn = e.target.closest('[data-notif-read]');
      if (readBtn) {
        try {
          var rOne = await api.markNotificationRead(parseInt(readBtn.getAttribute('data-notif-read'), 10));
          updateNotifBadge(rOne.unread_count);
          await loadNotificationsFlow();
        } catch (err) { if (!handleUnauthorized(err)) showToast((err && err.message) || 'تعذر تحديث الإشعار', true); }
      }
    });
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
      var execForm = e.target.closest('.task-execute-form');
      if (execForm) {
        e.preventDefault();
        var execTaskId = parseInt(execForm.getAttribute('data-task-id'), 10);
        try {
          await api.executeTask(
            execTaskId,
            execForm.querySelector('.exec-response').value,
            execForm.querySelector('.exec-note').value.trim(),
            execForm.querySelector('.exec-link').value.trim()
          );
          showToast('تم إرسال إفادتك إلى المشرف بنجاح 📨 بانتظار اعتماده');
          refreshNotifBadge();
          await loadStudentFlow();
        } catch (err) {
          if (!handleUnauthorized(err)) showToast((err && err.message) || 'تعذر إرسال الإفادة', true);
        }
        return;
      }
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

    $('viewStudentDashboard').addEventListener('click', function (e) {
      var reviewBtn = e.target.closest('[data-review-action]');
      if (reviewBtn) handleReviewClick(reviewBtn);
    });

    /* أحداث لوحة المشرف: عرض طالب محدد */
    $('viewSupervisorDashboard').addEventListener('click', function (e) {
      var reviewBtn = e.target.closest('[data-review-action]');
      if (reviewBtn) { handleReviewClick(reviewBtn); return; }
      var openBtn = e.target.closest('[data-open-student]');
      if (openBtn) {
        selectedStudentId = parseInt(openBtn.getAttribute('data-open-student'), 10);
        renderNav();
        switchView('student');
        return;
      }
      var btn = e.target.closest('.view-student-btn');
      if (!btn) return;
      selectedStudentId = parseInt(btn.getAttribute('data-student-id'), 10);
      renderNav();
      switchView('student');
    });
    $('viewSupervisorDashboard').addEventListener('submit', async function (e) {
      var form = e.target.closest('#supervisorProjectForm');
      if (!form) return;
      e.preventDefault();
      var fd = new FormData(form);
      var d = {};
      fd.forEach(function (v, k) { d[k] = v; });
      var prMap = { 'عالية': 'high', 'متوسطة': 'medium', 'منخفضة': 'low', 'high': 'high', 'medium': 'medium', 'low': 'low' };
      var initTasks = [];
      String(d.tasks_text || '').split('\n').forEach(function (line) {
        var clean = line.trim();
        if (!clean) return;
        var parts = clean.split('|').map(function (x) { return x.trim(); });
        initTasks.push({
          title: parts[0],
          stage: parts[1] || 'التنفيذ',
          priority: prMap[parts[2]] || 'medium',
          deliverable: parts[3] || ''
        });
      });
      try {
        var res = await api.createSupervisorProject({
          title: d.title, description: d.description,
          student_id: parseInt(d.student_id, 10),
          supervisor_id: d.supervisor_id ? parseInt(d.supervisor_id, 10) : null,
          deadline: d.deadline || '', section_number: d.section_number || '',
          tasks: initTasks
        });
        showToast('تم إنشاء المشروع وربطه بالمتدرب بنجاح ✅');
        refreshNotifBadge();
        await loadSupervisorFlow();
      } catch (err) {
        if (!handleUnauthorized(err)) showToast((err && err.message) || 'تعذر إنشاء المشروع', true);
      }
    });

    /* أحداث مركز الوكيل الذكي: أفكار + توزيع أسابيع + إرسال تقرير */
    $('viewAIAgent').addEventListener('submit', async function (e) {
      var ideasForm = e.target.closest('#aiIdeasForm');
      if (ideasForm) {
        e.preventDefault();
        var fd1 = new FormData(ideasForm);
        try {
          var r1 = await api.aiIdeas(fd1.get('keywords'), fd1.get('department'), parseInt(fd1.get('count'), 10) || 5);
          lastIdeas = r1.ideas || [];
          var box1 = $('aiIdeasResults');
          if (box1) box1.innerHTML = renderIdeasHTML(lastIdeas);
          showToast('تم توليد ' + lastIdeas.length + ' أفكار مشاريع 💡');
        } catch (err) { if (!handleUnauthorized(err)) showToast((err && err.message) || 'تعذر توليد الأفكار', true); }
        return;
      }
      var planForm = e.target.closest('#aiPlanForm');
      if (planForm) {
        e.preventDefault();
        var fd2 = new FormData(planForm);
        var weeksRaw = fd2.get('weeks');
        try {
          var r2 = await api.aiPlanWeeks(parseInt(fd2.get('project_id'), 10), weeksRaw ? parseInt(weeksRaw, 10) : null, null);
          lastPlan = r2.plan || null;
          var box2 = $('aiPlanResults');
          if (box2) box2.innerHTML = renderPlanHTML(lastPlan);
          showToast('تم توزيع المهام على الأسابيع وحفظ مواعيد الاستحقاق 🗓️');
        } catch (err) { if (!handleUnauthorized(err)) showToast((err && err.message) || 'تعذر إنشاء الخطة الأسبوعية', true); }
      }
    });
    $('viewAIAgent').addEventListener('click', async function (e) {
      var useBtn = e.target.closest('[data-use-idea]');
      if (useBtn) {
        var idea = lastIdeas[parseInt(useBtn.getAttribute('data-use-idea'), 10)];
        if (!idea) return;
        var targetView = (currentUser && currentUser.role === 'admin') ? 'admin' : 'supervisor';
        await switchView(targetView);
        setTimeout(function () {
          var form = targetView === 'admin' ? document.querySelector('#adminProjectForm') : document.querySelector('#supervisorProjectForm');
          if (!form) { showToast('افتح نموذج إنشاء المشروع من لوحتك لاستخدام الفكرة', true); return; }
          var tEl = form.querySelector('[name="title"]'); if (tEl) tEl.value = idea.title;
          var dEl = form.querySelector('[name="description"]'); if (dEl) dEl.value = idea.description;
          var ttEl = form.querySelector('[name="tasks_text"]');
          if (ttEl) {
            ttEl.value = (idea.expected_tasks || []).map(function (t) {
              return t.title + ' | ' + t.stage + ' | ' + (t.priority === 'high' ? 'عالية' : t.priority === 'low' ? 'منخفضة' : 'متوسطة');
            }).join('\n');
          }
          form.scrollIntoView({ behavior: 'smooth', block: 'center' });
          showToast('تم تعبئة نموذج المشروع بالفكرة المولدة 💡 أكمل اختيار الطالب ثم احفظ');
        }, 350);
        return;
      }
      var notifyBtn = e.target.closest('#aiNotifyBtn');
      if (notifyBtn) {
        try {
          var planSel = document.querySelector('#aiPlanForm [name="project_id"]');
          var notifyPid = (planSel && planSel.value) ? parseInt(planSel.value, 10) : (parseInt(notifyBtn.getAttribute('data-project-id'), 10) || null);
          await api.aiNotifyAchievements(notifyPid);
          showToast('أرسل الوكيل الذكي تقرير الإنجاز إلى الطالب والمشرف 📨');
          refreshNotifBadge();
        } catch (err) { if (!handleUnauthorized(err)) showToast((err && err.message) || 'تعذر إرسال التقرير', true); }
      }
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
        } else if (form.id === 'semesterSettingsForm') {
          await api.saveSettings({
            semester_start: d.semester_start || '', semester_end: d.semester_end || '',
            final_deadline: d.final_deadline || '', discussion_date: d.discussion_date || ''
          });
          showToast('تم حفظ إعدادات الفصل ومواعيد التسليم والمناقشة بنجاح 📅');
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
