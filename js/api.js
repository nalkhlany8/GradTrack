/* GradTrack AI - api.js
   غلاف Fetch موحّد لنقاط الـAPI في app.py مع إدارة الجلسة (Token) */
(function () {
  'use strict';

  var TOKEN_KEY = 'gradtrack_token';
  var USER_KEY = 'gradtrack_user';

  function getToken() {
    try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; }
  }
  function getUser() {
    try {
      var raw = localStorage.getItem(USER_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function setSession(token, user) {
    try {
      localStorage.setItem(TOKEN_KEY, token);
      localStorage.setItem(USER_KEY, JSON.stringify(user));
    } catch (e) { /* ignore */ }
  }
  function clearSession() {
    try {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
    } catch (e) { /* ignore */ }
  }

  function request(method, path, body) {
    var opts = { method: method, headers: {} };
    var token = getToken();
    if (token) opts.headers['Authorization'] = 'Bearer ' + token;
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch(path, opts).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) {
          var err = new Error((data && data.error) || ('فشل الطلب (' + res.status + ')'));
          err.status = res.status;
          err.data = data;
          throw err;
        }
        return data;
      }, function () {
        if (!res.ok) {
          var err = new Error('فشل الطلب (' + res.status + ')');
          err.status = res.status;
          throw err;
        }
        return {};
      });
    });
  }

  var api = {
    getToken: getToken,
    getUser: getUser,
    setSession: setSession,
    clearSession: clearSession,
    get: function (p) { return request('GET', p); },
    post: function (p, b) { return request('POST', p, b || {}); },

    health: function () { return request('GET', '/api/health'); },
    login: function (email, password) { return request('POST', '/api/auth/login', { email: email, password: password }); },
    logout: function () { return request('POST', '/api/auth/logout', {}); },
    me: function () { return request('GET', '/api/me'); },

    studentDashboard: function (studentId) {
      var q = studentId ? ('?student_id=' + encodeURIComponent(studentId)) : '';
      return request('GET', '/api/student/dashboard' + q);
    },
    supervisorStudents: function () { return request('GET', '/api/supervisor/students'); },
    adminOverview: function () { return request('GET', '/api/admin/overview'); },

    updateTaskStatus: function (taskId, status) {
      return request('POST', '/api/tasks/status', { task_id: taskId, status: status });
    },
    addNote: function (projectId, note, rating) {
      return request('POST', '/api/supervisor/notes', { project_id: projectId, note: note, rating: rating });
    },
    chatbot: function (message, projectId) {
      return request('POST', '/api/chatbot', { message: message, project_id: projectId || null });
    },

    browserTree: function () { return request('GET', '/api/browser/tree'); },
    browserFile: function (path) {
      return request('GET', '/api/browser/file?path=' + encodeURIComponent(path));
    },
    createFile: function (folder, filename, content) {
      return request('POST', '/api/browser/create', { folder: folder, filename: filename, content: content });
    },

    createUser: function (payload) { return request('POST', '/api/admin/users', payload); },
    deleteUser: function (userId) { return request('POST', '/api/admin/users/delete', { user_id: userId }); },
    createProject: function (payload) { return request('POST', '/api/admin/projects', payload); },
    createTask: function (payload) { return request('POST', '/api/admin/tasks', payload); }
  };

  window.GT_API = api;
  window.api = api;
})();
