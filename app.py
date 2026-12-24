import json
import mimetypes
import os
import secrets
import sys
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

from database import get_connection, init_db, hash_password, log_activity, get_all_settings, set_setting
from ai_engine import compute_project_metrics, run_ai_agent_analysis, generate_chatbot_reply, generate_project_ideas, build_week_plan

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = BASE_DIR
PROJECT_FILES_DIR = os.path.join(BASE_DIR, "sample_project_files")
PORT = int(os.environ.get("PORT", 8080))


def _row_to_dict(row):
    return dict(row) if row is not None else None


def _notify(conn, user_id, title, body, notif_type="info", project_id=None, task_id=None):
    if not user_id:
        return
    conn.execute(
        "INSERT INTO notifications (user_id, title, body, type, related_project_id, related_task_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        (user_id, title, body, notif_type, project_id, task_id, datetime.now().strftime("%Y-%m-%d %H:%M:%S")),
    )


def _get_settings(conn):
    return get_all_settings(conn)


def _task_with_project(conn, task_id):
    return _row_to_dict(conn.execute(
        """SELECT t.*, p.title AS project_title, p.student_id AS student_id, p.supervisor_id AS supervisor_id,
                  su.full_name AS student_name, sup.full_name AS supervisor_name
           FROM tasks t
           JOIN projects p ON p.id = t.project_id
           LEFT JOIN users su ON su.id = p.student_id
           LEFT JOIN users sup ON sup.id = p.supervisor_id
           WHERE t.id = ?""",
        (task_id,),
    ).fetchone())


def _resolve_project_for_user(conn, user, project_id):
    if project_id:
        row = _row_to_dict(conn.execute("SELECT * FROM projects WHERE id = ?", (int(project_id),)).fetchone())
    elif user["role"] == "student":
        row = _row_to_dict(conn.execute(
            "SELECT * FROM projects WHERE student_id = ? ORDER BY id ASC LIMIT 1", (user["id"],)).fetchone())
    else:
        row = None
    if not row:
        return None, "المشروع غير موجود"
    if user["role"] == "student" and row["student_id"] != user["id"]:
        return None, "غير مصرح لك ببيانات هذا المشروع"
    if user["role"] == "supervisor" and row["supervisor_id"] != user["id"]:
        return None, "غير مصرح لك ببيانات هذا المشروع"
    return row, None


def _build_file_tree(root_dir: str, rel_base: str = ""):
    items = []
    if not os.path.exists(root_dir):
        return items
    for entry in sorted(os.listdir(root_dir)):
        full_path = os.path.join(root_dir, entry)
        rel_path = os.path.join(rel_base, entry).replace("\\", "/")
        if os.path.isdir(full_path):
            items.append({
                "name": entry,
                "path": rel_path,
                "type": "folder",
                "children": _build_file_tree(full_path, rel_path),
            })
        else:
            size_bytes = os.path.getsize(full_path)
            ext = os.path.splitext(entry)[1].lower()
            items.append({
                "name": entry,
                "path": rel_path,
                "type": "file",
                "ext": ext,
                "size": size_bytes,
            })
    return items


class GradTrackHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        sys.stdout.write(f"[{datetime.now().strftime('%H:%M:%S')}] {format % args}\n")
        sys.stdout.flush()

    def _send_json(self, data, status=200):
        payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(payload)

    def _read_json_body(self):
        length = int(self.headers.get("Content-Length", 0))
        if length == 0:
            return {}
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except json.JSONDecodeError:
            return {}

    def _get_current_user(self, conn):
        auth = self.headers.get("Authorization", "")
        token = auth.replace("Bearer ", "").strip()
        if not token:
            return None
        row = conn.execute(
            """SELECT u.id, u.full_name, u.email, u.role, u.department, u.created_at
               FROM sessions s JOIN users u ON s.user_id = u.id
               WHERE s.token = ?""",
            (token,),
        ).fetchone()
        return _row_to_dict(row)

    def _serve_static(self, req_path: str):
        if req_path == "/" or req_path == "":
            req_path = "/index.html"
        safe_rel = os.path.normpath(req_path.lstrip("/"))
        if safe_rel.startswith(".."):
            self.send_error(403, "Forbidden")
            return
        full_path = os.path.join(STATIC_DIR, safe_rel)
        if not os.path.isfile(full_path):
            self.send_error(404, "Not Found")
            return
        mime, _ = mimetypes.guess_type(full_path)
        if not mime:
            mime = "application/octet-stream"
        if mime.startswith("text/") or mime in ("application/javascript", "application/json"):
            mime += "; charset=utf-8"
        with open(full_path, "rb") as f:
            content = f.read()
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    # ---------------- GET ----------------
    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        if path == "/":
            path = "/index.html"
        qs = parse_qs(parsed.query)

        if not path.startswith("/api/"):
            self._serve_static(path)
            return

        conn = get_connection()
        try:
            if path == "/api/health":
                self._send_json({"status": "ok", "server_time": datetime.now().strftime("%Y-%m-%d %H:%M:%S")})
                return

            user = self._get_current_user(conn)
            if not user:
                self._send_json({"error": "يرجى تسجيل الدخول أولاً"}, 401)
                return

            if path == "/api/me":
                self._send_json({"user": user})
                return

            # Student Dashboard (also accessible by supervisor/admin via ?student_id=)
            if path == "/api/student/dashboard":
                target_student_id = user["id"]
                if user["role"] in ("supervisor", "admin") and "student_id" in qs:
                    target_student_id = int(qs["student_id"][0])

                student = _row_to_dict(
                    conn.execute(
                        "SELECT id, full_name, email, role, department FROM users WHERE id = ?",
                        (target_student_id,),
                    ).fetchone()
                )
                project = _row_to_dict(
                    conn.execute(
                        """SELECT p.*, u.full_name AS supervisor_name, u.email AS supervisor_email, u.department AS supervisor_department
                           FROM projects p LEFT JOIN users u ON p.supervisor_id = u.id
                           WHERE p.student_id = ? LIMIT 1""",
                        (target_student_id,),
                    ).fetchone()
                )
                if not project:
                    self._send_json({"student": student, "project": None, "tasks": [], "notes": [], "metrics": None, "ai_agent": None})
                    return

                tasks = [dict(r) for r in conn.execute("SELECT * FROM tasks WHERE project_id = ? ORDER BY id ASC", (project["id"],)).fetchall()]
                notes = [
                    dict(r)
                    for r in conn.execute(
                        """SELECT n.*, u.full_name AS supervisor_name
                           FROM supervisor_notes n JOIN users u ON n.supervisor_id = u.id
                           WHERE n.project_id = ? ORDER BY n.id DESC""",
                        (project["id"],),
                    ).fetchall()
                ]
                metrics = compute_project_metrics(project, tasks)
                ai_agent = run_ai_agent_analysis(student["full_name"], project, tasks, notes)
                self._send_json({
                    "student": {**student, "login_count": int(conn.execute("SELECT COALESCE(login_count,0) FROM users WHERE id = ?", (target_student_id,)).fetchone()[0])},
                    "project": project,
                    "tasks": tasks,
                    "notes": notes,
                    "metrics": metrics,
                    "ai_agent": ai_agent,
                })
                return

            # Supervisor Dashboard
            if path == "/api/supervisor/students":
                if user["role"] not in ("supervisor", "admin"):
                    self._send_json({"error": "غير مصرح لك بالوصول"}, 403)
                    return

                if user["role"] == "admin":
                    projects = [
                        dict(r)
                        for r in conn.execute(
                            """SELECT p.*, s.full_name AS student_name, s.email AS student_email, s.department AS student_department,
                                      sup.full_name AS supervisor_name
                               FROM projects p
                               JOIN users s ON p.student_id = s.id
                               LEFT JOIN users sup ON p.supervisor_id = sup.id
                               ORDER BY p.id ASC"""
                        ).fetchall()
                    ]
                else:
                    projects = [
                        dict(r)
                        for r in conn.execute(
                            """SELECT p.*, s.full_name AS student_name, s.email AS student_email, s.department AS student_department,
                                      sup.full_name AS supervisor_name
                               FROM projects p
                               JOIN users s ON p.student_id = s.id
                               LEFT JOIN users sup ON p.supervisor_id = sup.id
                               WHERE p.supervisor_id = ?
                               ORDER BY p.id ASC""",
                            (user["id"],),
                        ).fetchall()
                    ]

                enriched = []
                for p in projects:
                    tasks = [dict(r) for r in conn.execute("SELECT * FROM tasks WHERE project_id = ? ORDER BY id ASC", (p["id"],)).fetchall()]
                    notes = [
                        dict(r)
                        for r in conn.execute(
                            """SELECT n.*, u.full_name AS supervisor_name
                               FROM supervisor_notes n JOIN users u ON n.supervisor_id = u.id
                               WHERE n.project_id = ? ORDER BY n.id DESC""",
                            (p["id"],),
                        ).fetchall()
                    ]
                    metrics = compute_project_metrics(p, tasks)
                    ai_agent = run_ai_agent_analysis(p["student_name"], p, tasks, notes)
                    p["student_login_count"] = int(conn.execute(
                        "SELECT COALESCE(login_count, 0) FROM users WHERE id = ?", (p["student_id"],)
                    ).fetchone()[0])
                    enriched.append({
                        "project": p,
                        "tasks": tasks,
                        "notes": notes,
                        "metrics": metrics,
                        "ai_agent": ai_agent,
                    })

                at_risk_count = sum(1 for e in enriched if e["ai_agent"]["risk_score"] >= 65)
                achieved_count = sum(1 for e in enriched if e["metrics"]["has_achieved"])
                avg_progress = (
                    round(sum(e["metrics"]["progress_pct"] for e in enriched) / len(enriched), 1)
                    if enriched
                    else 0.0
                )

                self._send_json({
                    "students": enriched,
                    "cohort_summary": {
                        "total_students": len(enriched),
                        "achieved_students": achieved_count,
                        "not_started_students": len(enriched) - achieved_count,
                        "at_risk_students": at_risk_count,
                        "avg_progress": avg_progress,
                    },
                })
                return

            # Admin Overview
            if path == "/api/admin/overview":
                if user["role"] != "admin":
                    self._send_json({"error": "هذه اللوحة مخصصة للأدمن فقط"}, 403)
                    return

                users = [
                    dict(r)
                    for r in conn.execute(
                        "SELECT id, full_name, email, role, department, created_at FROM users ORDER BY id ASC"
                    ).fetchall()
                ]
                projects = [
                    dict(r)
                    for r in conn.execute(
                        """SELECT p.*, s.full_name AS student_name, sup.full_name AS supervisor_name
                           FROM projects p
                           JOIN users s ON p.student_id = s.id
                           LEFT JOIN users sup ON p.supervisor_id = sup.id
                           ORDER BY p.id ASC"""
                    ).fetchall()
                ]
                for p in projects:
                    p_tasks = [dict(r) for r in conn.execute("SELECT * FROM tasks WHERE project_id = ?", (p["id"],)).fetchall()]
                    p["metrics"] = compute_project_metrics(p, p_tasks)
                    p["tasks"] = p_tasks

                logs = [dict(r) for r in conn.execute("SELECT * FROM activity_logs ORDER BY id DESC LIMIT 25").fetchall()]
                total_tasks = conn.execute("SELECT COUNT(*) AS c FROM tasks").fetchone()["c"]
                done_tasks = conn.execute("SELECT COUNT(*) AS c FROM tasks WHERE status = 'completed'").fetchone()["c"]

                self._send_json({
                    "stats": {
                        "total_users": len(users),
                        "students_count": sum(1 for u in users if u["role"] == "student"),
                        "supervisors_count": sum(1 for u in users if u["role"] == "supervisor"),
                        "admins_count": sum(1 for u in users if u["role"] == "admin"),
                        "total_projects": len(projects),
                        "total_tasks": total_tasks,
                        "completed_tasks": done_tasks,
                        "system_status": "نشط ومستقر (SQLite + Python Engine)",
                    },
                    "users": users,
                    "projects": projects,
                    "logs": logs,
                })
                return

            # Project Browser - Tree
            if path == "/api/browser/tree":
                tree = _build_file_tree(PROJECT_FILES_DIR)
                self._send_json({"root": "sample_project_files", "tree": tree})
                return

            # Project Browser - File Content
            if path == "/api/browser/file":
                rel = qs.get("path", [""])[0]
                safe_rel = os.path.normpath(rel.lstrip("/"))
                if not safe_rel or safe_rel.startswith(".."):
                    self._send_json({"error": "مسار غير صالح"}, 400)
                    return
                full_path = os.path.join(PROJECT_FILES_DIR, safe_rel)
                if not os.path.isfile(full_path):
                    self._send_json({"error": "الملف غير موجود"}, 404)
                    return
                with open(full_path, "r", encoding="utf-8", errors="replace") as f:
                    content = f.read()
                self._send_json({
                    "path": safe_rel.replace("\\", "/"),
                    "name": os.path.basename(full_path),
                    "size": os.path.getsize(full_path),
                    "content": content,
                })
                return

            # System Settings (semester start/end, final deadline, discussion date)
            if path == "/api/settings":
                self._send_json({"settings": _get_settings(conn)})
                return

            # Notifications (for current user)
            if path == "/api/notifications":
                rows = conn.execute(
                    "SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50", (user["id"],)).fetchall()
                unread = conn.execute(
                    "SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0", (user["id"],)).fetchone()["c"]
                self._send_json({"notifications": [dict(r) for r in rows], "unread_count": unread})
                return

            # Students & Supervisors Lists (for linking projects)
            if path == "/api/students":
                if user["role"] not in ("supervisor", "admin"):
                    self._send_json({"error": "غير مصرح"}, 403)
                    return
                students = [dict(r) for r in conn.execute(
                    """SELECT u.id, u.full_name, u.email, u.department, u.created_at,
                              p.id AS project_id, p.title AS project_title
                       FROM users u LEFT JOIN projects p ON p.student_id = u.id
                       WHERE u.role = 'student' ORDER BY u.full_name ASC""").fetchall()]
                supervisors = [dict(r) for r in conn.execute(
                    "SELECT id, full_name, email, role, department FROM users WHERE role IN ('supervisor','admin') ORDER BY full_name ASC").fetchall()]
                self._send_json({"students": students, "supervisors": supervisors})
                return

            self._send_json({"error": "نقطة النهاية غير موجودة"}, 404)
        finally:
            conn.close()

    # ---------------- POST ----------------
    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path
        body = self._read_json_body()
        conn = get_connection()
        try:
            # Login
            if path == "/api/auth/login":
                email = (body.get("email") or "").strip().lower()
                password = body.get("password") or ""
                row = conn.execute(
                    "SELECT * FROM users WHERE lower(email) = ?", (email,)
                ).fetchone()
                if not row or row["password_hash"] != hash_password(password):
                    self._send_json({"error": "البريد الإلكتروني أو كلمة المرور غير صحيحة"}, 401)
                    return

                conn.execute("UPDATE users SET login_count = COALESCE(login_count, 0) + 1 WHERE id = ?", (row['id'],))
                token = secrets.token_hex(24)
                conn.execute(
                    "INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)",
                    (token, row["id"], datetime.now().strftime("%Y-%m-%d %H:%M:%S")),
                )
                log_activity(conn, row["full_name"], row["role"], "تسجيل دخول إلى النظام")
                conn.commit()
                self._send_json({
                    "token": token,
                    "user": {
                        "id": row["id"],
                        "full_name": row["full_name"],
                        "email": row["email"],
                        "role": row["role"],
                        "department": row["department"],
                        "login_count": int(row['login_count'] or 0) + 1,
                    },
                })
                return

            user = self._get_current_user(conn)
            if not user:
                self._send_json({"error": "يرجى تسجيل الدخول أولاً"}, 401)
                return

            # Logout
            if path == "/api/auth/logout":
                token = self.headers.get("Authorization", "").replace("Bearer ", "").strip()
                conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
                conn.commit()
                self._send_json({"ok": True})
                return

            # Update Task Status (Student / Supervisor / Admin)
            if path == "/api/tasks/status":
                task_id = int(body.get("task_id", 0))
                new_status = body.get("status", "pending")
                if new_status not in ("pending", "in_progress", "completed"):
                    self._send_json({"error": "حالة غير صالحة"}, 400)
                    return
                if user["role"] not in ("supervisor", "admin"):
                    self._send_json({"error": "تحديد حالة المهام متاح للمشرف فقط"}, 403)
                    return
                task = _row_to_dict(conn.execute(
                    "SELECT t.*, p.supervisor_id FROM tasks t JOIN projects p ON p.id=t.project_id WHERE t.id = ?", (task_id,)
                ).fetchone())
                if not task:
                    self._send_json({"error": "المهمة غير موجودة"}, 404)
                    return
                if user["role"] == "supervisor" and task["supervisor_id"] != user["id"]:
                    self._send_json({"error": "لا يمكنك تعديل مهام طالب غير تابع لإشرافك"}, 403)
                    return
                completed_at = datetime.now().strftime("%Y-%m-%d %H:%M") if new_status == "completed" else None
                conn.execute(
                    "UPDATE tasks SET status = ?, completed_at = ? WHERE id = ?",
                    (new_status, completed_at, task_id),
                )
                status_ar = {"completed": "منجزة", "in_progress": "قيد التنفيذ", "pending": "قيد الانتظار"}[new_status]
                log_activity(conn, user["full_name"], user["role"], f"تحديث حالة المهمة «{task['title']}» إلى ({status_ar})")
                conn.commit()
                self._send_json({"ok": True, "task_id": task_id, "status": new_status})
                return

            # Supervisor Add Note & Rating
            if path == "/api/supervisor/notes":
                if user["role"] not in ("supervisor", "admin"):
                    self._send_json({"error": "غير مصرح لك بإضافة ملاحظات"}, 403)
                    return
                project_id = int(body.get("project_id", 0))
                note_text = (body.get("note") or "").strip()
                rating = body.get("rating")
                if not note_text:
                    self._send_json({"error": "يرجى كتابة نص الملاحظة"}, 400)
                    return
                rating_val = int(rating) if rating not in (None, "") else None
                conn.execute(
                    "INSERT INTO supervisor_notes (project_id, supervisor_id, note, rating, created_at) VALUES (?, ?, ?, ?, ?)",
                    (project_id, user["id"], note_text, rating_val, datetime.now().strftime("%Y-%m-%d %H:%M")),
                )
                if rating_val is not None:
                    conn.execute("UPDATE projects SET grade = ? WHERE id = ?", (rating_val, project_id))
                log_activity(conn, user["full_name"], user["role"], f"أضاف ملاحظة/تقييم للمشروع #{project_id}")
                conn.commit()
                self._send_json({"ok": True})
                return

            # Chatbot
            if path == "/api/chatbot":
                message = body.get("message", "")
                project_id = body.get("project_id")
                project = None
                tasks = []
                notes = []
                if project_id:
                    project = _row_to_dict(conn.execute("SELECT * FROM projects WHERE id = ?", (int(project_id),)).fetchone())
                elif user["role"] == "student":
                    project = _row_to_dict(conn.execute("SELECT * FROM projects WHERE student_id = ? LIMIT 1", (user["id"],)).fetchone())

                if project:
                    tasks = [dict(r) for r in conn.execute("SELECT * FROM tasks WHERE project_id = ?", (project["id"],)).fetchall()]
                    notes = [dict(r) for r in conn.execute("SELECT * FROM supervisor_notes WHERE project_id = ? ORDER BY id DESC", (project["id"],)).fetchall()]

                res = generate_chatbot_reply(message, user, project, tasks, notes)
                self._send_json(res)
                return

            # Project Browser - Create New File
            if path == "/api/browser/create":
                folder = (body.get("folder") or "03_Implementation").strip().strip("/")
                filename = (body.get("filename") or "").strip()
                content = body.get("content") or ""
                if not filename or "/" in filename or "\\" in filename or ".." in filename or ".." in folder:
                    self._send_json({"error": "اسم الملف أو المجلد غير صالح"}, 400)
                    return
                target_dir = os.path.join(PROJECT_FILES_DIR, folder)
                os.makedirs(target_dir, exist_ok=True)
                target_path = os.path.join(target_dir, filename)
                with open(target_path, "w", encoding="utf-8") as f:
                    f.write(content)
                log_activity(conn, user["full_name"], user["role"], f"أنشأ ملفاً جديداً في متصفح المشروع: {folder}/{filename}")
                conn.commit()
                self._send_json({"ok": True, "path": f"{folder}/{filename}"})
                return

            # Admin - Create User
            if path == "/api/admin/users":
                if user["role"] != "admin":
                    self._send_json({"error": "غير مصرح"}, 403)
                    return
                full_name = (body.get("full_name") or "").strip()
                email = (body.get("email") or "").strip().lower()
                password = body.get("password") or "123456"
                role = body.get("role", "student")
                department = (body.get("department") or "علوم الحاسوب").strip()
                if not full_name or not email or role not in ("student", "supervisor", "admin"):
                    self._send_json({"error": "بيانات الحساب غير مكتملة"}, 400)
                    return
                try:
                    conn.execute(
                        "INSERT INTO users (full_name, email, password_hash, role, department, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                        (full_name, email, hash_password(password), role, department, datetime.now().strftime("%Y-%m-%d %H:%M:%S")),
                    )
                    log_activity(conn, user["full_name"], "admin", f"أنشأ حساباً جديداً: {full_name} ({role})")
                    conn.commit()
                    self._send_json({"ok": True})
                except Exception:
                    self._send_json({"error": "البريد الإلكتروني مسجل مسبقاً"}, 409)
                return

            # Admin - Delete User
            if path == "/api/admin/users/delete":
                if user["role"] != "admin":
                    self._send_json({"error": "غير مصرح"}, 403)
                    return
                uid = int(body.get("user_id", 0))
                if uid == user["id"]:
                    self._send_json({"error": "لا يمكنك حذف حسابك الحالي"}, 400)
                    return
                target = _row_to_dict(conn.execute("SELECT full_name FROM users WHERE id = ?", (uid,)).fetchone())
                conn.execute("DELETE FROM users WHERE id = ?", (uid,))
                if target:
                    log_activity(conn, user["full_name"], "admin", f"حذف الحساب: {target['full_name']}")
                conn.commit()
                self._send_json({"ok": True})
                return

            # Admin - Create Project
            if path == "/api/admin/projects":
                if user["role"] != "admin":
                    self._send_json({"error": "غير مصرح"}, 403)
                    return
                title = (body.get("title") or "").strip()
                description = (body.get("description") or "مشروع تخرج").strip()
                student_id = int(body.get("student_id", 0))
                supervisor_id = int(body.get("supervisor_id", 0)) if body.get("supervisor_id") else None
                deadline = (body.get("deadline") or "").strip()
                section_number = (body.get("section_number") or "").strip()
                if not title or not student_id:
                    self._send_json({"error": "يرجى إدخال عنوان المشروع والطالب"}, 400)
                    return
                if not deadline:
                    _settings = _get_settings(conn)
                    deadline = _settings.get("final_deadline") or _settings.get("semester_end") or (datetime.now() + timedelta(days=120)).strftime("%Y-%m-%d")
                if len(deadline) == 10:
                    deadline += " 23:59:00"
                conn.execute(
                    """INSERT INTO projects (title, description, student_id, supervisor_id, deadline, section_number, status, created_at)
                       VALUES (?, ?, ?, ?, ?, ?, 'active', ?)""",
                    (title, description, student_id, supervisor_id, deadline, section_number, datetime.now().strftime("%Y-%m-%d %H:%M:%S")),
                )
                log_activity(conn, user["full_name"], "admin", f"أنشأ مشروعاً جديداً: {title}")
                conn.commit()
                self._send_json({"ok": True})
                return

            # Admin / Supervisor - Add Task
            if path == "/api/admin/tasks":
                if user["role"] not in ("admin", "supervisor"):
                    self._send_json({"error": "غير مصرح"}, 403)
                    return
                project_id = int(body.get("project_id", 0))
                if user["role"] == "supervisor":
                    _proj = conn.execute("SELECT supervisor_id FROM projects WHERE id = ?", (project_id,)).fetchone()
                    if not _proj or _proj["supervisor_id"] != user["id"]:
                        self._send_json({"error": "لا يمكنك إضافة مهام إلا لمشاريع طلابك"}, 403)
                        return
                title = (body.get("title") or "").strip()
                stage = (body.get("stage") or "التنفيذ").strip()
                priority = body.get("priority", "medium")
                deliverable = (body.get("deliverable") or "").strip()
                if not project_id or not title:
                    self._send_json({"error": "يرجى تحديد المشروع وعنوان المهمة"}, 400)
                    return
                conn.execute(
                    """INSERT INTO tasks (project_id, title, stage, description, status, priority, deliverable)
                       VALUES (?, ?, ?, '', 'pending', ?, ?)""",
                    (project_id, title, stage, priority, deliverable),
                )
                log_activity(conn, user["full_name"], user["role"], f"أضاف مهمة جديدة «{title}» للمشروع #{project_id}")
                conn.commit()
                self._send_json({"ok": True})
                return

            # Admin - Semester / Discussion Settings
            if path == "/api/settings":
                if user["role"] != "admin":
                    self._send_json({"error": "إعدادات النظام للأدمن فقط"}, 403)
                    return
                allowed_keys = ("semester_start", "semester_end", "final_deadline", "discussion_date")
                updates = {}
                for key in allowed_keys:
                    if key in body:
                        val = str(body.get(key) or "").strip()
                        if val:
                            try:
                                datetime.strptime(val[:10], "%Y-%m-%d")
                            except Exception:
                                self._send_json({"error": f"تاريخ غير صالح في الحقل {key} (المطلوب YYYY-MM-DD)"}, 400)
                                return
                            val = val[:10]
                        updates[key] = val
                merged = {**_get_settings(conn), **updates}
                if merged.get("semester_start") and merged.get("semester_end") and merged["semester_end"] < merged["semester_start"]:
                    self._send_json({"error": "تاريخ نهاية الفصل قبل تاريخ بدايته"}, 400)
                    return
                for k, v in updates.items():
                    set_setting(conn, k, v)
                log_activity(conn, user["full_name"], "admin", "حدّث إعدادات الفصل الدراسي والمناقشات")
                conn.commit()
                self._send_json({"ok": True, "settings": merged})
                return

            # Notifications - Mark Read
            if path == "/api/notifications/read":
                if body.get("all"):
                    conn.execute("UPDATE notifications SET is_read = 1 WHERE user_id = ?", (user["id"],))
                else:
                    conn.execute(
                        "UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?",
                        (int(body.get("notification_id", 0)), user["id"]),
                    )
                conn.commit()
                unread = conn.execute(
                    "SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0", (user["id"],)).fetchone()["c"]
                self._send_json({"ok": True, "unread_count": unread})
                return

            # Supervisor/Admin - Create Project & Link Student (+ optional initial tasks)
            if path == "/api/supervisor/projects":
                if user["role"] not in ("supervisor", "admin"):
                    self._send_json({"error": "غير مصرح"}, 403)
                    return
                title = (body.get("title") or "").strip()
                description = (body.get("description") or "مشروع تخرج").strip()
                student_id = int(body.get("student_id", 0))
                student = _row_to_dict(conn.execute(
                    "SELECT id, full_name FROM users WHERE id = ? AND role = 'student'", (student_id,)).fetchone())
                if not title or not student:
                    self._send_json({"error": "يرجى إدخال عنوان المشروع واختيار طالب مسجل"}, 400)
                    return
                if user["role"] == "supervisor":
                    supervisor_id = user["id"]
                else:
                    supervisor_id = int(body.get("supervisor_id")) if body.get("supervisor_id") else user["id"]
                    sup_row = _row_to_dict(conn.execute(
                        "SELECT id FROM users WHERE id = ? AND role IN ('supervisor','admin')", (supervisor_id,)).fetchone())
                    if not sup_row:
                        self._send_json({"error": "المشرف المحدد غير موجود"}, 400)
                        return
                deadline = (body.get("deadline") or "").strip()
                if not deadline:
                    _settings = _get_settings(conn)
                    deadline = _settings.get("final_deadline") or _settings.get("semester_end") or (datetime.now() + timedelta(days=120)).strftime("%Y-%m-%d")
                if len(deadline) == 10:
                    deadline += " 23:59:00"
                section_number = (body.get("section_number") or "").strip()
                cur = conn.execute(
                    """INSERT INTO projects (title, description, student_id, supervisor_id, deadline, section_number, status, created_at)
                       VALUES (?, ?, ?, ?, ?, ?, 'active', ?)""",
                    (title, description, student_id, supervisor_id, deadline, section_number, datetime.now().strftime("%Y-%m-%d %H:%M:%S")),
                )
                project_id = cur.lastrowid
                for t in (body.get("tasks") or []):
                    if isinstance(t, dict) and (t.get("title") or "").strip():
                        t_stage = (t.get("stage") or "التنفيذ").strip()
                        t_priority = t.get("priority") if t.get("priority") in ("high", "medium", "low") else "medium"
                        conn.execute(
                            "INSERT INTO tasks (project_id, title, stage, description, status, priority, deliverable) VALUES (?, ?, ?, ?, 'pending', ?, ?)",
                            (project_id, t["title"].strip(), t_stage, (t.get("description") or "").strip(), t_priority, (t.get("deliverable") or "").strip()),
                        )
                _notify(conn, student_id, "تم ربطك بمشروع تخرج جديد 📌",
                        f"أنشأ المشرف مشروع «{title}» وربطك به كمتدرب. تابع مهامك من لوحة بياناتك.", "project_assigned", project_id, None)
                if supervisor_id != user["id"]:
                    _notify(conn, supervisor_id, "مشروع جديد بانتظار إشرافك 📌",
                            f"تم إنشاء مشروع «{title}» وربطه بالطالب {student['full_name']} تحت إشرافك.", "project_assigned", project_id, None)
                log_activity(conn, user["full_name"], user["role"], f"أنشأ مشروعاً جديداً وربطه بمتدرب: {title} ← {student['full_name']}")
                conn.commit()
                self._send_json({"ok": True, "project_id": project_id})
                return

            # Student - Execution Report (إفادة تنفيذ / عدم تنفيذ)
            if path == "/api/tasks/execute":
                if user["role"] != "student":
                    self._send_json({"error": "إفادة التنفيذ متاحة للطالب صاحب المهمة فقط"}, 403)
                    return
                task_id = int(body.get("task_id", 0))
                task = _task_with_project(conn, task_id)
                if not task:
                    self._send_json({"error": "المهمة غير موجودة"}, 404)
                    return
                if task["student_id"] != user["id"]:
                    self._send_json({"error": "هذه المهمة غير مسندة إليك"}, 403)
                    return
                if task["status"] == "completed":
                    self._send_json({"error": "هذه المهمة معتمدة ومكتملة بالفعل ✅"}, 409)
                    return
                response = body.get("response")
                if response not in ("executed", "not_executed"):
                    self._send_json({"error": "حدد ردك: نفذت المهمة أم لم تنفذها بعد"}, 400)
                    return
                note = (body.get("note") or "").strip()
                link = (body.get("link") or "").strip()
                if not note:
                    self._send_json({"error": "اكتب إفادتك: ماذا أنجزت؟ أو سبب عدم التنفيذ"}, 400)
                    return
                new_status = "in_progress" if task["status"] == "pending" else task["status"]
                conn.execute(
                    """UPDATE tasks SET student_response = ?, execution_note = ?, submission_link = ?,
                       submitted_at = ?, review_status = 'pending_review', supervisor_feedback = '',
                       reviewed_by = NULL, reviewed_at = NULL, status = ? WHERE id = ?""",
                    (response, note, link, datetime.now().strftime("%Y-%m-%d %H:%M:%S"), new_status, task_id),
                )
                _notify(conn, task["supervisor_id"], "إفادة تنفيذ جديدة من الطالب 📋",
                        f"أفاد {user['full_name']} بأن المهمة «{task['title']}» {'نُفذت' if response == 'executed' else 'لم تُنفذ بعد'} ضمن مشروع «{task['project_title']}». بانتظار مراجعتك واعتمادك.",
                        "task_submitted", task["project_id"], task_id)
                log_activity(conn, user["full_name"], "student",
                             f"أفاد بتنفيذ المهمة «{task['title']}» ({'منفذة' if response == 'executed' else 'غير منفذة'}) وبانتظار اعتماد المشرف")
                conn.commit()
                self._send_json({"ok": True, "task_id": task_id, "response": response, "review_status": "pending_review"})
                return

            # Supervisor/Admin - Review Student Execution (approve / reject / reply)
            if path == "/api/tasks/review":
                if user["role"] not in ("supervisor", "admin"):
                    self._send_json({"error": "مراجعة التنفيذ للمشرف فقط"}, 403)
                    return
                task_id = int(body.get("task_id", 0))
                task = _task_with_project(conn, task_id)
                if not task:
                    self._send_json({"error": "المهمة غير موجودة"}, 404)
                    return
                if user["role"] == "supervisor" and task["supervisor_id"] != user["id"]:
                    self._send_json({"error": "لا يمكنك مراجعة مهام طالب غير تابع لإشرافك"}, 403)
                    return
                action = body.get("action")
                feedback = (body.get("feedback") or "").strip()
                now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
                if action == "approve":
                    if not (task["student_response"] == "executed" and task["review_status"] == "pending_review"):
                        self._send_json({"error": "لا توجد إفادة تنفيذ (منفذة) بانتظار الاعتماد الآن"}, 409)
                        return
                    conn.execute(
                        "UPDATE tasks SET status = 'completed', completed_at = ?, review_status = 'approved', supervisor_feedback = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?",
                        (now_str, feedback, user["id"], now_str, task_id),
                    )
                    _notify(conn, task["student_id"], "✅ تم اعتماد تنفيذ مهمة",
                            f"اعتمد المشرف تنفيذ المهمة «{task['title']}» في مشروع «{task['project_title']}»." + (f" ملاحظة المشرف: {feedback}" if feedback else ""),
                            "task_approved", task["project_id"], task_id)
                    log_activity(conn, user["full_name"], user["role"], f"اعتمد تنفيذ المهمة «{task['title']}» للطالب {task['student_name']}")
                elif action == "reject":
                    if not feedback:
                        self._send_json({"error": "اكتب سبب الرفض وإرشادك للطالب"}, 400)
                        return
                    if task["review_status"] != "pending_review":
                        self._send_json({"error": "لا توجد إفادة بانتظار المراجعة الآن"}, 409)
                        return
                    conn.execute(
                        "UPDATE tasks SET status = 'in_progress', review_status = 'rejected', supervisor_feedback = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?",
                        (feedback, user["id"], now_str, task_id),
                    )
                    _notify(conn, task["student_id"], "↩️ تم رفض إفادة التنفيذ",
                            f"رفض المشرف إفادة المهمة «{task['title']}». سبب الرفض: {feedback} — عدّل عملك وأعد الإفادة.",
                            "task_rejected", task["project_id"], task_id)
                    log_activity(conn, user["full_name"], user["role"], f"رفض إفادة تنفيذ المهمة «{task['title']}»: {feedback}")
                elif action == "reply":
                    if not feedback:
                        self._send_json({"error": "اكتب ردك على إفادة الطالب"}, 400)
                        return
                    if not task["student_response"]:
                        self._send_json({"error": "الطالب لم يرد على هذه المهمة بعد"}, 409)
                        return
                    conn.execute(
                        "UPDATE tasks SET review_status = 'replied', supervisor_feedback = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?",
                        (feedback, user["id"], now_str, task_id),
                    )
                    _notify(conn, task["student_id"], "💬 رد المشرف على إفادتك",
                            f"رد المشرف على إفادتك بشأن المهمة «{task['title']}»: {feedback}",
                            "task_replied", task["project_id"], task_id)
                    log_activity(conn, user["full_name"], user["role"], f"رد على إفادة الطالب بشأن المهمة «{task['title']}»")
                else:
                    self._send_json({"error": "إجراء غير صالح (approve / reject / reply)"}, 400)
                    return
                conn.commit()
                self._send_json({"ok": True, "task_id": task_id, "action": action})
                return

            # AI Agent - Project Ideas
            if path == "/api/ai/project-ideas":
                try:
                    ideas_count = int(body.get("count", 5))
                except Exception:
                    ideas_count = 5
                ideas = generate_project_ideas(
                    body.get("keywords", ""), body.get("department") or user.get("department", ""), ideas_count)
                self._send_json({"ideas": ideas})
                return

            # AI Agent - Distribute Tasks Over Weeks
            if path == "/api/ai/plan-weeks":
                project, err = _resolve_project_for_user(conn, user, body.get("project_id"))
                if err:
                    self._send_json({"error": err}, 404)
                    return
                project_tasks = [dict(r) for r in conn.execute(
                    "SELECT * FROM tasks WHERE project_id = ? ORDER BY id ASC", (project["id"],)).fetchall()]
                try:
                    weeks_req = int(body.get("weeks")) if body.get("weeks") else None
                except Exception:
                    weeks_req = None
                plan = build_week_plan(project, project_tasks, _get_settings(conn), body.get("start_date"), weeks_req)
                for week in plan["weeks"]:
                    for t in week["tasks"]:
                        if t.get("id"):
                            conn.execute("UPDATE tasks SET due_date = ? WHERE id = ?", (week["to"], t["id"]))
                log_activity(conn, user["full_name"], user["role"],
                             f"وزّع الوكيل الذكي مهام مشروع «{project['title']}» على {plan['total_weeks']} أسابيع")
                conn.commit()
                self._send_json({"ok": True, "plan": plan})
                return

            # AI Agent - Send Achievement Report to Student & Supervisor
            if path == "/api/ai/notify-achievements":
                project, err = _resolve_project_for_user(conn, user, body.get("project_id"))
                if err:
                    self._send_json({"error": err}, 404)
                    return
                named = _row_to_dict(conn.execute(
                    """SELECT p.*, su.full_name AS student_name, sup.full_name AS supervisor_name
                       FROM projects p
                       LEFT JOIN users su ON su.id = p.student_id
                       LEFT JOIN users sup ON sup.id = p.supervisor_id
                       WHERE p.id = ?""", (project["id"],)).fetchone())
                project_tasks = [dict(r) for r in conn.execute(
                    "SELECT * FROM tasks WHERE project_id = ? ORDER BY id ASC", (project["id"],)).fetchall()]
                project_notes = [dict(r) for r in conn.execute(
                    "SELECT * FROM supervisor_notes WHERE project_id = ? ORDER BY id DESC", (project["id"],)).fetchall()]
                m = compute_project_metrics(project, project_tasks)
                ai = run_ai_agent_analysis(named["student_name"] or "الطالب", project, project_tasks, project_notes)
                pending_reviews = sum(1 for t in project_tasks if t.get("review_status") == "pending_review")
                message = (
                    f"تقرير إنجاز الوكيل الذكي: مشروع «{project['title']}» للطالب {named['student_name'] or '—'} "
                    f"بنسبة إنجاز {m['progress_pct']}% ({m['completed_tasks']}/{m['total_tasks']} مهام معتمدة)، "
                    f"وبانتظار اعتماد المشرف: {pending_reviews} إفادة، والحالة العامة: {ai['health_status']} "
                    f"(مؤشر الخطر {ai['risk_score']}/100). الخطوة التالية المقترحة: «{ai['next_step']['task_title']}» ({ai['next_step']['recommended_window']})."
                )
                notified = []
                for uid in dict.fromkeys([named["student_id"], named["supervisor_id"]]):
                    if uid:
                        _notify(conn, uid, "📨 تقرير إنجاز من الوكيل الذكي", message, "ai_achievement", project["id"], None)
                        notified.append(uid)
                log_activity(conn, user["full_name"], user["role"], f"أرسل الوكيل الذكي تقرير إنجاز مشروع «{project['title']}» إلى الطالب والمشرف")
                conn.commit()
                self._send_json({"ok": True, "notified": notified, "message": message})
                return

            self._send_json({"error": "نقطة النهاية غير موجودة"}, 404)
        finally:
            conn.close()


def run_server():
    init_db()
    server = ThreadingHTTPServer(("0.0.0.0", PORT), GradTrackHandler)
    print("=" * 60)
    print(f"  GradTrack AI Server is running on: http://localhost:{PORT}")
    print("  Demo Accounts:")
    print("   - Student   : student@gradtrack.edu / student123")
    print("   - Supervisor: doctor@gradtrack.edu  / doctor123")
    print("   - Admin     : admin@gradtrack.edu   / admin123")
    print("=" * 60)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.")
        server.server_close()


if __name__ == "__main__":
    run_server()
