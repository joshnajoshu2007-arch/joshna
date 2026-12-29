#!/usr/bin/env python3
"""
Kolagani Joshna — Dynamic Personal Portfolio Server
Zero-dependency Python 3.10+ backend using stdlib only (sqlite3, http.server, email.parser).
Provides:
  - Public portfolio page (/) & dynamic read-only API (/api/portfolio)
  - Private owner Admin Dashboard (/admin) & authenticated CRUD/upload API (/api/admin/*)
  - Persistent SQLite database (data/portfolio.db)
  - Persistent file storage (uploads/) for profile photos, certificates (PDF/image), and resumes
"""

from __future__ import annotations

import datetime as dt
import email.parser
import email.policy
import hashlib
import hmac
import json
import mimetypes
import os
import re
import secrets
import sqlite3
import sys
import threading
import time
import urllib.parse
import uuid
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

# ---------------------------------------------------------------------------
# Configuration & Paths
# ---------------------------------------------------------------------------

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
TEMPLATES_DIR = BASE_DIR / "templates"

DATA_DIR = Path(os.environ.get("DATA_DIR", str(BASE_DIR / "data"))).resolve()
UPLOAD_DIR = Path(os.environ.get("UPLOAD_DIR", str(BASE_DIR / "uploads"))).resolve()
DB_PATH = DATA_DIR / "portfolio.db"

PHOTOS_DIR = UPLOAD_DIR / "photos"
CERTS_DIR = UPLOAD_DIR / "certificates"
RESUMES_DIR = UPLOAD_DIR / "resumes"

for directory in (DATA_DIR, UPLOAD_DIR, PHOTOS_DIR, CERTS_DIR, RESUMES_DIR):
    directory.mkdir(parents=True, exist_ok=True)

HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "8000"))
SESSION_COOKIE_NAME = "kj_admin_session"
SESSION_TTL_SECONDS = 60 * 60 * 24 * 7  # 7 days
PBKDF2_ITERATIONS = 200_000
MAX_PHOTO_BYTES = 8 * 1024 * 1024       # 8 MB
MAX_CERT_BYTES = 12 * 1024 * 1024       # 12 MB
MAX_RESUME_BYTES = 12 * 1024 * 1024     # 12 MB
MAX_JSON_BYTES = 1 * 1024 * 1024        # 1 MB

ALLOWED_IMAGE_TYPES = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
}
ALLOWED_CERT_TYPES = {
    **ALLOWED_IMAGE_TYPES,
    ".pdf": "application/pdf",
}
ALLOWED_RESUME_TYPES = {
    ".pdf": "application/pdf",
}

DEFAULT_AVATAR_URL = "/static/img/profile-default.png"

# Seed data — strictly factual information provided by Kolagani Joshna.
# Do NOT invent work experience, achievements, skills, projects, or certifications.
DEFAULT_PROFILE = {
    "full_name": "Kolagani Joshna",
    "professional_title": "B.Tech Student | Aspiring Software Tester",
    "location": "Nellore, Andhra Pradesh, India",
    "email": "joshujoshna4@gmail.com",
    "career_interest": "Software Testing",
    "introduction": (
        "I am Kolagani Joshna, a B.Tech student specializing in Artificial Intelligence "
        "and Data Science. I am interested in software testing and continuously developing "
        "my technical knowledge and problem-solving skills. My goal is to build a career "
        "in the software industry, particularly in software quality assurance and testing."
    ),
    "github_url": "https://github.com/joshnajoshu2007-arch",
    "linkedin_url": "https://lnkd.in/p/gjiuKYMA",
    "mobile": "",
    "show_mobile": 0,
    "photo_url": "",
    "photo_filename": "",
    "resume_url": "",
    "resume_filename": "",
    "resume_original_name": "",
}

DEFAULT_EDUCATION = [
    {
        "level": "B.Tech",
        "institution": "Narayana Engineering College, Nellore",
        "department": "CSE – Artificial Intelligence & Data Science",
        "passing_year": "2nd Year",
        "score_label": "CGPA",
        "score_value": "9.0",
        "is_current": 1,
        "sort_order": 1,
    },
    {
        "level": "Intermediate",
        "institution": "Narayana Junior College, Nellore",
        "department": "",
        "passing_year": "2025",
        "score_label": "Marks",
        "score_value": "957",
        "is_current": 0,
        "sort_order": 2,
    },
    {
        "level": "10th Standard",
        "institution": "RSR High School, Stonehousepet",
        "department": "",
        "passing_year": "2023",
        "score_label": "Marks",
        "score_value": "478",
        "is_current": 0,
        "sort_order": 3,
    },
]

# In-memory login rate limiter
_login_attempts_lock = threading.Lock()
_login_attempts: dict[str, list[float]] = {}
RATE_LIMIT_WINDOW_SEC = 60
RATE_LIMIT_MAX_ATTEMPTS = 8

_db_lock = threading.Lock()


# ---------------------------------------------------------------------------
# Database Utilities
# ---------------------------------------------------------------------------

def get_db() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH), timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def init_db() -> None:
    with _db_lock:
        conn = get_db()
        try:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS app_meta (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS owner_auth (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    username TEXT NOT NULL,
                    password_hash TEXT NOT NULL,
                    password_salt TEXT NOT NULL,
                    iterations INTEGER NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS sessions (
                    token_hash TEXT PRIMARY KEY,
                    username TEXT NOT NULL,
                    csrf_token TEXT NOT NULL,
                    expires_at REAL NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS profile (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    full_name TEXT NOT NULL,
                    professional_title TEXT NOT NULL,
                    location TEXT NOT NULL,
                    email TEXT NOT NULL,
                    career_interest TEXT NOT NULL,
                    introduction TEXT NOT NULL,
                    github_url TEXT NOT NULL,
                    linkedin_url TEXT NOT NULL,
                    mobile TEXT NOT NULL DEFAULT '',
                    show_mobile INTEGER NOT NULL DEFAULT 0,
                    photo_url TEXT NOT NULL DEFAULT '',
                    photo_filename TEXT NOT NULL DEFAULT '',
                    resume_url TEXT NOT NULL DEFAULT '',
                    resume_filename TEXT NOT NULL DEFAULT '',
                    resume_original_name TEXT NOT NULL DEFAULT '',
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS education (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    level TEXT NOT NULL,
                    institution TEXT NOT NULL,
                    department TEXT NOT NULL DEFAULT '',
                    passing_year TEXT NOT NULL DEFAULT '',
                    score_label TEXT NOT NULL DEFAULT '',
                    score_value TEXT NOT NULL DEFAULT '',
                    is_current INTEGER NOT NULL DEFAULT 0,
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS skill_categories (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    skills_json TEXT NOT NULL DEFAULT '[]',
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS projects (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    title TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    category TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'In Progress',
                    tech_stack_json TEXT NOT NULL DEFAULT '[]',
                    github_url TEXT NOT NULL DEFAULT '',
                    live_url TEXT NOT NULL DEFAULT '',
                    featured INTEGER NOT NULL DEFAULT 0,
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS certifications (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    title TEXT NOT NULL,
                    issuer TEXT NOT NULL DEFAULT '',
                    issue_date TEXT NOT NULL DEFAULT '',
                    credential_id TEXT NOT NULL DEFAULT '',
                    credential_url TEXT NOT NULL DEFAULT '',
                    description TEXT NOT NULL DEFAULT '',
                    file_url TEXT NOT NULL DEFAULT '',
                    file_filename TEXT NOT NULL DEFAULT '',
                    file_original_name TEXT NOT NULL DEFAULT '',
                    file_kind TEXT NOT NULL DEFAULT '',
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                """
            )

            now = utc_now_iso()

            # Ensure profile row exists
            existing_profile = conn.execute("SELECT id FROM profile WHERE id = 1").fetchone()
            if not existing_profile:
                conn.execute(
                    """
                    INSERT INTO profile (
                        id, full_name, professional_title, location, email,
                        career_interest, introduction, github_url, linkedin_url,
                        mobile, show_mobile, photo_url, photo_filename,
                        resume_url, resume_filename, resume_original_name, updated_at
                    ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        DEFAULT_PROFILE["full_name"],
                        DEFAULT_PROFILE["professional_title"],
                        DEFAULT_PROFILE["location"],
                        DEFAULT_PROFILE["email"],
                        DEFAULT_PROFILE["career_interest"],
                        DEFAULT_PROFILE["introduction"],
                        DEFAULT_PROFILE["github_url"],
                        DEFAULT_PROFILE["linkedin_url"],
                        DEFAULT_PROFILE["mobile"],
                        DEFAULT_PROFILE["show_mobile"],
                        DEFAULT_PROFILE["photo_url"],
                        DEFAULT_PROFILE["photo_filename"],
                        DEFAULT_PROFILE["resume_url"],
                        DEFAULT_PROFILE["resume_filename"],
                        DEFAULT_PROFILE["resume_original_name"],
                        now,
                    ),
                )

            # Seed education strictly once if table is empty and not yet seeded
            seeded_flag = conn.execute(
                "SELECT value FROM app_meta WHERE key = 'education_seeded'"
            ).fetchone()
            if not seeded_flag:
                count = conn.execute("SELECT COUNT(*) FROM education").fetchone()[0]
                if count == 0:
                    for item in DEFAULT_EDUCATION:
                        conn.execute(
                            """
                            INSERT INTO education (
                                level, institution, department, passing_year,
                                score_label, score_value, is_current, sort_order,
                                created_at, updated_at
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                            """,
                            (
                                item["level"],
                                item["institution"],
                                item["department"],
                                item["passing_year"],
                                item["score_label"],
                                item["score_value"],
                                item["is_current"],
                                item["sort_order"],
                                now,
                                now,
                            ),
                        )
                conn.execute(
                    "INSERT OR REPLACE INTO app_meta (key, value) VALUES ('education_seeded', '1')"
                )

            # Ensure session secret exists
            secret_row = conn.execute(
                "SELECT value FROM app_meta WHERE key = 'session_secret'"
            ).fetchone()
            if not secret_row:
                env_secret = os.environ.get("SESSION_SECRET", "").strip()
                secret_val = env_secret if len(env_secret) >= 24 else secrets.token_hex(32)
                conn.execute(
                    "INSERT INTO app_meta (key, value) VALUES ('session_secret', ?)",
                    (secret_val,),
                )

            # Optional headless owner bootstrap via environment variables
            env_password = os.environ.get("ADMIN_PASSWORD", "")
            env_username = os.environ.get("ADMIN_USERNAME", "joshna").strip() or "joshna"
            owner_row = conn.execute("SELECT id FROM owner_auth WHERE id = 1").fetchone()
            if not owner_row and len(env_password) >= 8:
                pw_hash, pw_salt = hash_password(env_password)
                conn.execute(
                    """
                    INSERT INTO owner_auth (id, username, password_hash, password_salt, iterations, updated_at)
                    VALUES (1, ?, ?, ?, ?, ?)
                    """,
                    (env_username, pw_hash, pw_salt, PBKDF2_ITERATIONS, now),
                )

            # Cleanup expired sessions
            conn.execute("DELETE FROM sessions WHERE expires_at < ?", (time.time(),))
            conn.commit()
        finally:
            conn.close()


# ---------------------------------------------------------------------------
# Security & Validation Helpers
# ---------------------------------------------------------------------------

def utc_now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


def hash_password(password: str, salt_hex: str | None = None, iterations: int = PBKDF2_ITERATIONS) -> tuple[str, str]:
    salt = bytes.fromhex(salt_hex) if salt_hex else secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return dk.hex(), salt.hex()


def verify_password(password: str, expected_hash_hex: str, salt_hex: str, iterations: int) -> bool:
    computed_hex, _ = hash_password(password, salt_hex, iterations)
    return hmac.compare_digest(computed_hex, expected_hash_hex)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def is_safe_url(url: str) -> bool:
    if not url:
        return True
    parsed = urllib.parse.urlparse(url.strip())
    return parsed.scheme in ("http", "https") and bool(parsed.netloc)


def sanitize_url(url: str) -> str:
    cleaned = (url or "").strip()
    if not cleaned:
        return ""
    if not is_safe_url(cleaned):
        raise ValueError("URL must start with http:// or https://")
    return cleaned


def sanitize_email(email_addr: str) -> str:
    cleaned = (email_addr or "").strip()
    if not cleaned or not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", cleaned):
        raise ValueError("Please provide a valid email address.")
    return cleaned


def clean_text(value: Any, max_len: int = 500) -> str:
    if value is None:
        return ""
    return str(value).strip()[:max_len]


def clean_string_list(value: Any, max_items: int = 40, max_len: int = 60) -> list[str]:
    items: list[str] = []
    if isinstance(value, str):
        raw_list = re.split(r"[,\n]", value)
    elif isinstance(value, list):
        raw_list = value
    else:
        return []
    seen = set()
    for item in raw_list:
        text = clean_text(item, max_len)
        key = text.lower()
        if text and key not in seen:
            seen.add(key)
            items.append(text)
            if len(items) >= max_items:
                break
    return items


def safe_filename_display(name: str, fallback: str = "file") -> str:
    base = Path(name or fallback).name
    cleaned = re.sub(r"[^\w.\- ()]", "_", base).strip()
    return cleaned[:120] or fallback


def detect_file_type(data: bytes, original_name: str, allowed_map: dict[str, str]) -> tuple[str, str]:
    """Validate uploaded file using magic bytes (not solely extension)."""
    ext = Path(original_name or "").suffix.lower()

    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        detected_ext, mime = ".png", "image/png"
    elif data.startswith(b"\xff\xd8\xff"):
        detected_ext, mime = ".jpg", "image/jpeg"
    elif len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        detected_ext, mime = ".webp", "image/webp"
    elif data.startswith(b"%PDF-"):
        detected_ext, mime = ".pdf", "application/pdf"
    else:
        raise ValueError("Unsupported or invalid file content. Allowed formats: " + ", ".join(sorted(allowed_map.keys())))

    if detected_ext not in allowed_map:
        raise ValueError("This file type is not allowed here. Allowed: " + ", ".join(sorted(allowed_map.keys())))

    # Keep .jpeg if user uploaded valid JPEG named .jpeg
    if detected_ext == ".jpg" and ext == ".jpeg" and ".jpeg" in allowed_map:
        return ".jpeg", mime
    return detected_ext, mime


def remove_uploaded_file(directory: Path, filename: str) -> None:
    if not filename:
        return
    # Strict single filename check to prevent traversal
    if "/" in filename or "\\" in filename or ".." in filename:
        return
    target = (directory / filename).resolve()
    try:
        target.relative_to(directory.resolve())
    except ValueError:
        return
    if target.is_file():
        try:
            target.unlink()
        except OSError:
            pass


def check_rate_limit(client_ip: str) -> tuple[bool, int]:
    now = time.time()
    with _login_attempts_lock:
        recent = [ts for ts in _login_attempts.get(client_ip, []) if now - ts < RATE_LIMIT_WINDOW_SEC]
        _login_attempts[client_ip] = recent
        if len(recent) >= RATE_LIMIT_MAX_ATTEMPTS:
            retry_after = int(max(1, RATE_LIMIT_WINDOW_SEC - (now - recent[0])))
            return False, retry_after
        return True, 0


def record_failed_login(client_ip: str) -> None:
    now = time.time()
    with _login_attempts_lock:
        recent = [ts for ts in _login_attempts.get(client_ip, []) if now - ts < RATE_LIMIT_WINDOW_SEC]
        recent.append(now)
        _login_attempts[client_ip] = recent


def clear_failed_logins(client_ip: str) -> None:
    with _login_attempts_lock:
        _login_attempts.pop(client_ip, None)


# ---------------------------------------------------------------------------
# Data Access Helpers
# ---------------------------------------------------------------------------

def build_gmail_compose_url(email_addr: str, subject: str = "") -> str:
    params = {"view": "cm", "fs": "1", "to": email_addr}
    if subject:
        params["su"] = subject
    return "https://mail.google.com/mail/?" + urllib.parse.urlencode(params)


def _uploaded_photo_exists(photo_url: str, photo_filename: str) -> bool:
    if not photo_url or not photo_filename:
        return False
    if "/" in photo_filename or "\\" in photo_filename or ".." in photo_filename:
        return False
    if not photo_url.startswith("/uploads/photos/"):
        return False
    target = (PHOTOS_DIR / photo_filename).resolve()
    try:
        target.relative_to(PHOTOS_DIR.resolve())
    except ValueError:
        return False
    return target.is_file()


def fetch_portfolio_data(include_private: bool = False) -> dict[str, Any]:
    conn = get_db()
    try:
        p = conn.execute("SELECT * FROM profile WHERE id = 1").fetchone()
        show_mobile = bool(p["show_mobile"])
        email_addr = p["email"]
        has_custom_photo = _uploaded_photo_exists(p["photo_url"], p["photo_filename"])
        photo_url = p["photo_url"] if has_custom_photo else DEFAULT_AVATAR_URL

        profile_data: dict[str, Any] = {
            "full_name": p["full_name"],
            "professional_title": p["professional_title"],
            "location": p["location"],
            "email": email_addr,
            "gmail_compose_url": build_gmail_compose_url(email_addr),
            "career_interest": p["career_interest"],
            "introduction": p["introduction"],
            "github_url": p["github_url"],
            "linkedin_url": p["linkedin_url"],
            "photo_url": photo_url,
            "has_custom_photo": has_custom_photo,
            "resume_url": p["resume_url"],
            "resume_original_name": p["resume_original_name"] if p["resume_url"] else "",
            "show_mobile": show_mobile,
            "mobile": p["mobile"] if (include_private or show_mobile) else "",
            "updated_at": p["updated_at"],
        }

        education_rows = conn.execute(
            "SELECT * FROM education ORDER BY sort_order ASC, id ASC"
        ).fetchall()
        education = [
            {
                "id": r["id"],
                "level": r["level"],
                "institution": r["institution"],
                "department": r["department"],
                "passing_year": r["passing_year"],
                "score_label": r["score_label"],
                "score_value": r["score_value"],
                "is_current": bool(r["is_current"]),
                "sort_order": r["sort_order"],
            }
            for r in education_rows
        ]

        skill_rows = conn.execute(
            "SELECT * FROM skill_categories ORDER BY sort_order ASC, id ASC"
        ).fetchall()
        skill_categories = [
            {
                "id": r["id"],
                "name": r["name"],
                "skills": json.loads(r["skills_json"] or "[]"),
                "sort_order": r["sort_order"],
            }
            for r in skill_rows
        ]

        project_rows = conn.execute(
            "SELECT * FROM projects ORDER BY featured DESC, sort_order ASC, id DESC"
        ).fetchall()
        projects = [
            {
                "id": r["id"],
                "title": r["title"],
                "description": r["description"],
                "category": r["category"],
                "status": r["status"],
                "tech_stack": json.loads(r["tech_stack_json"] or "[]"),
                "github_url": r["github_url"],
                "live_url": r["live_url"],
                "featured": bool(r["featured"]),
                "sort_order": r["sort_order"],
            }
            for r in project_rows
        ]

        cert_rows = conn.execute(
            "SELECT * FROM certifications ORDER BY sort_order ASC, id DESC"
        ).fetchall()
        certifications = [
            {
                "id": r["id"],
                "title": r["title"],
                "issuer": r["issuer"],
                "issue_date": r["issue_date"],
                "credential_id": r["credential_id"],
                "credential_url": r["credential_url"],
                "description": r["description"],
                "file_url": r["file_url"],
                "file_original_name": r["file_original_name"],
                "file_kind": r["file_kind"],
                "sort_order": r["sort_order"],
            }
            for r in cert_rows
        ]

        return {
            "profile": profile_data,
            "education": education,
            "skill_categories": skill_categories,
            "projects": projects,
            "certifications": certifications,
        }
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Multipart Parser (Python 3.14-safe, zero deprecated cgi dependency)
# ---------------------------------------------------------------------------

def parse_multipart_form(content_type: str, body: bytes) -> tuple[dict[str, str], dict[str, tuple[str, bytes]]]:
    raw_message = (
        f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("latin-1")
        + body
    )
    msg = email.parser.BytesParser(policy=email.policy.default).parsebytes(raw_message)
    if not msg.is_multipart():
        raise ValueError("Invalid multipart request body.")

    fields: dict[str, str] = {}
    files: dict[str, tuple[str, bytes]] = {}
    for part in msg.iter_parts():
        field_name = part.get_param("name", header="content-disposition")
        if not field_name:
            continue
        filename = part.get_filename()
        payload = part.get_payload(decode=True) or b""
        if filename is not None:
            files[field_name] = (filename, payload)
        else:
            charset = part.get_content_charset() or "utf-8"
            fields[field_name] = payload.decode(charset, errors="replace")
    return fields, files


# ---------------------------------------------------------------------------
# HTTP Request Handler
# ---------------------------------------------------------------------------

class PortfolioHandler(BaseHTTPRequestHandler):
    server_version = "PortfolioServer/1.0"

    def log_message(self, fmt: str, *args: Any) -> None:
        # Concise request logging
        sys.stderr.write(f"[{dt.datetime.now().strftime('%H:%M:%S')}] {self.client_address[0]} - {fmt % args}\n")

    # -- Helper Methods -----------------------------------------------------

    def _is_https(self) -> bool:
        if os.environ.get("SECURE_COOKIES", "").lower() in ("1", "true", "yes"):
            return True
        proto = self.headers.get("X-Forwarded-Proto", "")
        return proto.split(",")[0].strip().lower() == "https"

    def _client_ip(self) -> str:
        forwarded = self.headers.get("X-Forwarded-For", "")
        if forwarded:
            return forwarded.split(",")[0].strip()
        return self.client_address[0]

    def _add_security_headers(self, no_store: bool = False, no_index: bool = False) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        if no_store:
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, private")
            self.send_header("Pragma", "no-cache")
        if no_index:
            self.send_header("X-Robots-Tag", "noindex, nofollow")

    def _send_json(self, status: int, data: Any, extra_headers: list[tuple[str, str]] | None = None, no_store: bool = True) -> None:
        payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self._add_security_headers(no_store=no_store)
        if extra_headers:
            for k, v in extra_headers:
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(payload)

    def _send_file(self, file_path: Path, content_type: str | None = None, no_store: bool = False, no_index: bool = False, inline_name: str | None = None) -> None:
        if not file_path.is_file():
            self._send_json(404, {"error": "Not found"})
            return
        data = file_path.read_bytes()
        guessed = content_type or mimetypes.guess_type(str(file_path))[0] or "application/octet-stream"
        if guessed.startswith("text/") or guessed in ("application/javascript", "image/svg+xml"):
            if "charset" not in guessed:
                guessed += "; charset=utf-8"
        self.send_response(200)
        self.send_header("Content-Type", guessed)
        self.send_header("Content-Length", str(len(data)))
        if inline_name:
            self.send_header("Content-Disposition", f'inline; filename="{inline_name}"')
        if not no_store:
            self.send_header("Cache-Control", "public, max-age=3600")
        self._add_security_headers(no_store=no_store, no_index=no_index)
        self.end_headers()
        self.wfile.write(data)

    def _read_body(self, max_bytes: int) -> bytes:
        length_header = self.headers.get("Content-Length")
        if length_header is None:
            return b""
        try:
            length = int(length_header)
        except ValueError:
            raise ValueError("Invalid Content-Length header.")
        if length < 0:
            raise ValueError("Invalid Content-Length.")
        if length > max_bytes:
            raise ValueError(f"Payload too large. Maximum allowed size is {max_bytes // (1024 * 1024)} MB.")
        return self.rfile.read(length) if length > 0 else b""

    def _read_json(self) -> dict[str, Any]:
        raw = self._read_body(MAX_JSON_BYTES)
        if not raw:
            return {}
        try:
            data = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise ValueError("Invalid JSON request body.")
        if not isinstance(data, dict):
            raise ValueError("JSON body must be an object.")
        return data

    def _get_session(self) -> dict[str, Any] | None:
        raw_cookie = self.headers.get("Cookie", "")
        if not raw_cookie:
            return None
        jar = cookies.SimpleCookie()
        try:
            jar.load(raw_cookie)
        except cookies.CookieError:
            return None
        morsel = jar.get(SESSION_COOKIE_NAME)
        if not morsel or not morsel.value:
            return None
        token_hash = hash_token(morsel.value)
        conn = get_db()
        try:
            row = conn.execute(
                "SELECT token_hash, username, csrf_token, expires_at FROM sessions WHERE token_hash = ?",
                (token_hash,),
            ).fetchone()
            if not row:
                return None
            if row["expires_at"] < time.time():
                conn.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))
                conn.commit()
                return None
            return {
                "token_hash": row["token_hash"],
                "username": row["username"],
                "csrf_token": row["csrf_token"],
            }
        finally:
            conn.close()

    def _require_admin(self, require_csrf: bool = False) -> dict[str, Any] | None:
        session = self._get_session()
        if not session:
            self._send_json(401, {"error": "Authentication required."})
            return None
        if require_csrf:
            header_csrf = self.headers.get("X-CSRF-Token", "")
            if not header_csrf or not hmac.compare_digest(header_csrf, session["csrf_token"]):
                self._send_json(403, {"error": "Invalid security token. Please refresh and try again."})
                return None
        return session

    def _session_cookie_header(self, token: str, max_age: int) -> tuple[str, str]:
        parts = [
            f"{SESSION_COOKIE_NAME}={token}",
            "Path=/",
            "HttpOnly",
            "SameSite=Lax",
            f"Max-Age={max_age}",
        ]
        if self._is_https():
            parts.append("Secure")
        return ("Set-Cookie", "; ".join(parts))

    def _is_owner_configured(self) -> bool:
        conn = get_db()
        try:
            return conn.execute("SELECT 1 FROM owner_auth WHERE id = 1").fetchone() is not None
        finally:
            conn.close()

    def _parse_id_from_path(self, path: str, prefix: str) -> int | None:
        if not path.startswith(prefix):
            return None
        rest = path[len(prefix):].strip("/")
        if not rest.isdigit():
            return None
        return int(rest)

    # -- Routing ------------------------------------------------------------

    def do_HEAD(self) -> None:
        self.do_GET()

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        # Pages
        if path in ("/", "/index.html"):
            self._send_file(TEMPLATES_DIR / "index.html", "text/html", no_store=True)
            return

        if path in ("/admin", "/admin/"):
            self._send_file(TEMPLATES_DIR / "admin.html", "text/html", no_store=True, no_index=True)
            return

        if path == "/robots.txt":
            body = b"User-agent: *\nDisallow: /admin\nDisallow: /api/admin/\n"
            self.send_response(200)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self._add_security_headers()
            self.end_headers()
            self.wfile.write(body)
            return

        if path == "/favicon.ico":
            self._send_file(STATIC_DIR / "img" / "profile-default.png", "image/png")
            return

        # Static assets
        if path.startswith("/static/"):
            rel = path[len("/static/"):]
            target = (STATIC_DIR / rel).resolve()
            try:
                target.relative_to(STATIC_DIR.resolve())
            except ValueError:
                self._send_json(403, {"error": "Forbidden"})
                return
            self._send_file(target)
            return

        # Uploaded persistent assets
        if path.startswith("/uploads/"):
            rel = path[len("/uploads/"):]
            target = (UPLOAD_DIR / rel).resolve()
            try:
                target.relative_to(UPLOAD_DIR.resolve())
            except ValueError:
                self._send_json(403, {"error": "Forbidden"})
                return
            inline_name = safe_filename_display(target.name)
            self._send_file(target, no_store=False, inline_name=inline_name if target.suffix.lower() == ".pdf" else None)
            return

        # Public API
        if path == "/api/portfolio":
            self._send_json(200, fetch_portfolio_data(include_private=False), no_store=True)
            return

        if path == "/api/health":
            self._send_json(200, {"status": "ok"})
            return

        # Admin Auth Status
        if path == "/api/admin/status":
            configured = self._is_owner_configured()
            session = self._get_session()
            if session:
                self._send_json(
                    200,
                    {
                        "configured": configured,
                        "authenticated": True,
                        "username": session["username"],
                        "csrf_token": session["csrf_token"],
                    },
                )
            else:
                self._send_json(
                    200,
                    {
                        "configured": configured,
                        "authenticated": False,
                    },
                )
            return

        # Admin Protected GET
        if path == "/api/admin/portfolio":
            if not self._require_admin():
                return
            self._send_json(200, fetch_portfolio_data(include_private=True), no_store=True)
            return

        if path == "/api/admin/export":
            if not self._require_admin():
                return
            export_data = fetch_portfolio_data(include_private=True)
            export_data["exported_at"] = utc_now_iso()
            payload = json.dumps(export_data, indent=2, ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Disposition", 'attachment; filename="kolagani-joshna-portfolio-backup.json"')
            self.send_header("Content-Length", str(len(payload)))
            self._add_security_headers(no_store=True, no_index=True)
            self.end_headers()
            self.wfile.write(payload)
            return

        self._send_json(404, {"error": "Endpoint not found."})

    def do_POST(self) -> None:
        path = urllib.parse.urlparse(self.path).path
        try:
            if path == "/api/admin/setup":
                self._handle_owner_setup()
            elif path == "/api/admin/login":
                self._handle_login()
            elif path == "/api/admin/logout":
                self._handle_logout()
            elif path == "/api/admin/account":
                self._handle_account_update()
            elif path == "/api/admin/photo":
                self._handle_photo_upload()
            elif path == "/api/admin/resume":
                self._handle_resume_upload()
            elif path == "/api/admin/education":
                self._handle_education_create()
            elif path == "/api/admin/skills":
                self._handle_skill_category_create()
            elif path == "/api/admin/projects":
                self._handle_project_create()
            elif path == "/api/admin/certifications":
                self._handle_certification_create()
            elif re.match(r"^/api/admin/certifications/\d+/file$", path):
                cert_id = int(path.split("/")[4])
                self._handle_certification_file_upload(cert_id)
            else:
                self._send_json(404, {"error": "Endpoint not found."})
        except ValueError as exc:
            self._send_json(400, {"error": str(exc)})
        except Exception as exc:
            sys.stderr.write(f"ERROR in POST {path}: {exc!r}\n")
            self._send_json(500, {"error": "Internal server error."})

    def do_PUT(self) -> None:
        path = urllib.parse.urlparse(self.path).path
        try:
            if path == "/api/admin/profile":
                self._handle_profile_update()
            elif path.startswith("/api/admin/education/"):
                item_id = self._parse_id_from_path(path, "/api/admin/education/")
                if item_id is None:
                    self._send_json(400, {"error": "Invalid education ID."})
                    return
                self._handle_education_update(item_id)
            elif path.startswith("/api/admin/skills/"):
                item_id = self._parse_id_from_path(path, "/api/admin/skills/")
                if item_id is None:
                    self._send_json(400, {"error": "Invalid skill category ID."})
                    return
                self._handle_skill_category_update(item_id)
            elif path.startswith("/api/admin/projects/"):
                item_id = self._parse_id_from_path(path, "/api/admin/projects/")
                if item_id is None:
                    self._send_json(400, {"error": "Invalid project ID."})
                    return
                self._handle_project_update(item_id)
            elif path.startswith("/api/admin/certifications/"):
                item_id = self._parse_id_from_path(path, "/api/admin/certifications/")
                if item_id is None:
                    self._send_json(400, {"error": "Invalid certification ID."})
                    return
                self._handle_certification_update(item_id)
            else:
                self._send_json(404, {"error": "Endpoint not found."})
        except ValueError as exc:
            self._send_json(400, {"error": str(exc)})
        except Exception as exc:
            sys.stderr.write(f"ERROR in PUT {path}: {exc!r}\n")
            self._send_json(500, {"error": "Internal server error."})

    def do_DELETE(self) -> None:
        path = urllib.parse.urlparse(self.path).path
        try:
            if path == "/api/admin/photo":
                self._handle_photo_reset()
            elif path == "/api/admin/resume":
                self._handle_resume_delete()
            elif path.startswith("/api/admin/education/"):
                item_id = self._parse_id_from_path(path, "/api/admin/education/")
                if item_id is None:
                    self._send_json(400, {"error": "Invalid education ID."})
                    return
                self._handle_education_delete(item_id)
            elif path.startswith("/api/admin/skills/"):
                item_id = self._parse_id_from_path(path, "/api/admin/skills/")
                if item_id is None:
                    self._send_json(400, {"error": "Invalid skill category ID."})
                    return
                self._handle_skill_category_delete(item_id)
            elif path.startswith("/api/admin/projects/"):
                item_id = self._parse_id_from_path(path, "/api/admin/projects/")
                if item_id is None:
                    self._send_json(400, {"error": "Invalid project ID."})
                    return
                self._handle_project_delete(item_id)
            elif re.match(r"^/api/admin/certifications/\d+/file$", path):
                cert_id = int(path.split("/")[4])
                self._handle_certification_file_delete(cert_id)
            elif path.startswith("/api/admin/certifications/"):
                item_id = self._parse_id_from_path(path, "/api/admin/certifications/")
                if item_id is None:
                    self._send_json(400, {"error": "Invalid certification ID."})
                    return
                self._handle_certification_delete(item_id)
            else:
                self._send_json(404, {"error": "Endpoint not found."})
        except ValueError as exc:
            self._send_json(400, {"error": str(exc)})
        except Exception as exc:
            sys.stderr.write(f"ERROR in DELETE {path}: {exc!r}\n")
            self._send_json(500, {"error": "Internal server error."})

    # -- Auth Handlers ------------------------------------------------------

    def _create_session_for(self, username: str) -> tuple[str, str]:
        raw_token = secrets.token_urlsafe(32)
        csrf_token = secrets.token_urlsafe(24)
        token_hash = hash_token(raw_token)
        expires_at = time.time() + SESSION_TTL_SECONDS
        with _db_lock:
            conn = get_db()
            try:
                conn.execute("DELETE FROM sessions WHERE expires_at < ?", (time.time(),))
                conn.execute(
                    """
                    INSERT INTO sessions (token_hash, username, csrf_token, expires_at, created_at)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (token_hash, username, csrf_token, expires_at, utc_now_iso()),
                )
                conn.commit()
            finally:
                conn.close()
        return raw_token, csrf_token

    def _handle_owner_setup(self) -> None:
        if self._is_owner_configured():
            self._send_json(403, {"error": "Owner account is already configured. Please sign in."})
            return

        setup_token_env = os.environ.get("ADMIN_SETUP_TOKEN", "").strip()
        data = self._read_json()

        if setup_token_env:
            provided = clean_text(data.get("setup_token"), 200)
            if not hmac.compare_digest(provided, setup_token_env):
                self._send_json(403, {"error": "Invalid setup token."})
                return

        username = clean_text(data.get("username"), 64)
        password = str(data.get("password") or "")
        confirm = str(data.get("confirm_password") or "")

        if len(username) < 3:
            raise ValueError("Username must be at least 3 characters.")
        if len(password) < 8:
            raise ValueError("Password must be at least 8 characters long.")
        if password != confirm:
            raise ValueError("Passwords do not match.")

        pw_hash, pw_salt = hash_password(password)
        with _db_lock:
            conn = get_db()
            try:
                existing = conn.execute("SELECT id FROM owner_auth WHERE id = 1").fetchone()
                if existing:
                    self._send_json(403, {"error": "Owner account is already configured."})
                    return
                conn.execute(
                    """
                    INSERT INTO owner_auth (id, username, password_hash, password_salt, iterations, updated_at)
                    VALUES (1, ?, ?, ?, ?, ?)
                    """,
                    (username, pw_hash, pw_salt, PBKDF2_ITERATIONS, utc_now_iso()),
                )
                conn.commit()
            finally:
                conn.close()

        raw_token, csrf_token = self._create_session_for(username)
        self._send_json(
            201,
            {"authenticated": True, "username": username, "csrf_token": csrf_token},
            extra_headers=[self._session_cookie_header(raw_token, SESSION_TTL_SECONDS)],
        )

    def _handle_login(self) -> None:
        client_ip = self._client_ip()
        allowed, retry_after = check_rate_limit(client_ip)
        if not allowed:
            self._send_json(
                429,
                {"error": f"Too many login attempts. Please wait {retry_after} seconds."},
                extra_headers=[("Retry-After", str(retry_after))],
            )
            return

        data = self._read_json()
        username = clean_text(data.get("username"), 64)
        password = str(data.get("password") or "")

        conn = get_db()
        try:
            owner = conn.execute("SELECT * FROM owner_auth WHERE id = 1").fetchone()
        finally:
            conn.close()

        if not owner:
            self._send_json(400, {"error": "Owner account is not set up yet."})
            return

        username_ok = hmac.compare_digest(username.lower(), owner["username"].lower())
        password_ok = verify_password(
            password, owner["password_hash"], owner["password_salt"], owner["iterations"]
        )
        if not (username_ok and password_ok):
            record_failed_login(client_ip)
            self._send_json(401, {"error": "Invalid username or password."})
            return

        clear_failed_logins(client_ip)
        raw_token, csrf_token = self._create_session_for(owner["username"])
        self._send_json(
            200,
            {"authenticated": True, "username": owner["username"], "csrf_token": csrf_token},
            extra_headers=[self._session_cookie_header(raw_token, SESSION_TTL_SECONDS)],
        )

    def _handle_logout(self) -> None:
        session = self._get_session()
        if session:
            with _db_lock:
                conn = get_db()
                try:
                    conn.execute("DELETE FROM sessions WHERE token_hash = ?", (session["token_hash"],))
                    conn.commit()
                finally:
                    conn.close()
        self._send_json(
            200,
            {"authenticated": False},
            extra_headers=[self._session_cookie_header("", 0)],
        )

    def _handle_account_update(self) -> None:
        session = self._require_admin(require_csrf=True)
        if not session:
            return
        data = self._read_json()
        current_password = str(data.get("current_password") or "")
        new_username = clean_text(data.get("new_username"), 64)
        new_password = str(data.get("new_password") or "")
        confirm_password = str(data.get("confirm_password") or "")

        conn = get_db()
        try:
            owner = conn.execute("SELECT * FROM owner_auth WHERE id = 1").fetchone()
        finally:
            conn.close()

        if not verify_password(
            current_password, owner["password_hash"], owner["password_salt"], owner["iterations"]
        ):
            self._send_json(403, {"error": "Current password is incorrect."})
            return

        target_username = new_username if new_username else owner["username"]
        if len(target_username) < 3:
            raise ValueError("Username must be at least 3 characters.")

        pw_hash = owner["password_hash"]
        pw_salt = owner["password_salt"]
        iters = owner["iterations"]
        if new_password:
            if len(new_password) < 8:
                raise ValueError("New password must be at least 8 characters.")
            if new_password != confirm_password:
                raise ValueError("New passwords do not match.")
            pw_hash, pw_salt = hash_password(new_password)
            iters = PBKDF2_ITERATIONS

        with _db_lock:
            conn = get_db()
            try:
                conn.execute(
                    """
                    UPDATE owner_auth
                    SET username = ?, password_hash = ?, password_salt = ?, iterations = ?, updated_at = ?
                    WHERE id = 1
                    """,
                    (target_username, pw_hash, pw_salt, iters, utc_now_iso()),
                )
                conn.execute(
                    "UPDATE sessions SET username = ? WHERE token_hash = ?",
                    (target_username, session["token_hash"]),
                )
                # Invalidate other sessions on password change
                if new_password:
                    conn.execute("DELETE FROM sessions WHERE token_hash != ?", (session["token_hash"],))
                conn.commit()
            finally:
                conn.close()

        self._send_json(200, {"message": "Account credentials updated.", "username": target_username})

    # -- Profile Handlers ---------------------------------------------------

    def _handle_profile_update(self) -> None:
        if not self._require_admin(require_csrf=True):
            return
        data = self._read_json()

        full_name = clean_text(data.get("full_name"), 120)
        if not full_name:
            raise ValueError("Full name is required.")
        professional_title = clean_text(data.get("professional_title"), 160)
        location = clean_text(data.get("location"), 160)
        email_addr = sanitize_email(data.get("email", ""))
        career_interest = clean_text(data.get("career_interest"), 120)
        introduction = clean_text(data.get("introduction"), 2000)
        github_url = sanitize_url(data.get("github_url", ""))
        linkedin_url = sanitize_url(data.get("linkedin_url", ""))
        mobile = clean_text(data.get("mobile"), 40)
        show_mobile = 1 if bool(data.get("show_mobile")) and bool(mobile) else 0

        with _db_lock:
            conn = get_db()
            try:
                conn.execute(
                    """
                    UPDATE profile SET
                        full_name = ?,
                        professional_title = ?,
                        location = ?,
                        email = ?,
                        career_interest = ?,
                        introduction = ?,
                        github_url = ?,
                        linkedin_url = ?,
                        mobile = ?,
                        show_mobile = ?,
                        updated_at = ?
                    WHERE id = 1
                    """,
                    (
                        full_name,
                        professional_title,
                        location,
                        email_addr,
                        career_interest,
                        introduction,
                        github_url,
                        linkedin_url,
                        mobile,
                        show_mobile,
                        utc_now_iso(),
                    ),
                )
                conn.commit()
            finally:
                conn.close()

        self._send_json(200, {"message": "Profile saved.", "data": fetch_portfolio_data(include_private=True)})

    def _handle_photo_upload(self) -> None:
        if not self._require_admin(require_csrf=True):
            return
        content_type = self.headers.get("Content-Type", "")
        if "multipart/form-data" not in content_type.lower():
            raise ValueError("Expected multipart/form-data upload.")

        body = self._read_body(MAX_PHOTO_BYTES + 256 * 1024)
        _, files = parse_multipart_form(content_type, body)
        if "photo" not in files:
            raise ValueError("No photo file provided.")
        orig_name, file_bytes = files["photo"]
        if not file_bytes or len(file_bytes) > MAX_PHOTO_BYTES:
            raise ValueError("Photo must be non-empty and under 8 MB.")

        ext, _ = detect_file_type(file_bytes, orig_name, ALLOWED_IMAGE_TYPES)
        new_filename = f"profile_{uuid.uuid4().hex}{ext}"
        target_path = PHOTOS_DIR / new_filename
        target_path.write_bytes(file_bytes)
        new_url = f"/uploads/photos/{new_filename}"

        old_filename = ""
        with _db_lock:
            conn = get_db()
            try:
                row = conn.execute("SELECT photo_filename FROM profile WHERE id = 1").fetchone()
                if row:
                    old_filename = row["photo_filename"]
                conn.execute(
                    "UPDATE profile SET photo_url = ?, photo_filename = ?, updated_at = ? WHERE id = 1",
                    (new_url, new_filename, utc_now_iso()),
                )
                conn.commit()
            finally:
                conn.close()

        if old_filename and old_filename != new_filename:
            remove_uploaded_file(PHOTOS_DIR, old_filename)

        self._send_json(
            200,
            {
                "message": "Profile photograph updated.",
                "photo_url": new_url,
                "data": fetch_portfolio_data(include_private=True),
            },
        )

    def _handle_photo_reset(self) -> None:
        if not self._require_admin(require_csrf=True):
            return
        old_filename = ""
        with _db_lock:
            conn = get_db()
            try:
                row = conn.execute("SELECT photo_filename FROM profile WHERE id = 1").fetchone()
                if row:
                    old_filename = row["photo_filename"]
                conn.execute(
                    "UPDATE profile SET photo_url = '', photo_filename = '', updated_at = ? WHERE id = 1",
                    (utc_now_iso(),),
                )
                conn.commit()
            finally:
                conn.close()

        if old_filename:
            remove_uploaded_file(PHOTOS_DIR, old_filename)

        self._send_json(
            200,
            {
                "message": "Profile photograph reset to default.",
                "photo_url": DEFAULT_AVATAR_URL,
                "data": fetch_portfolio_data(include_private=True),
            },
        )

    def _handle_resume_upload(self) -> None:
        if not self._require_admin(require_csrf=True):
            return
        content_type = self.headers.get("Content-Type", "")
        if "multipart/form-data" not in content_type.lower():
            raise ValueError("Expected multipart/form-data upload.")

        body = self._read_body(MAX_RESUME_BYTES + 256 * 1024)
        _, files = parse_multipart_form(content_type, body)
        if "resume" not in files:
            raise ValueError("No resume PDF provided.")
        orig_name, file_bytes = files["resume"]
        if not file_bytes or len(file_bytes) > MAX_RESUME_BYTES:
            raise ValueError("Resume PDF must be non-empty and under 12 MB.")

        ext, _ = detect_file_type(file_bytes, orig_name, ALLOWED_RESUME_TYPES)
        new_filename = f"resume_{uuid.uuid4().hex}{ext}"
        (RESUMES_DIR / new_filename).write_bytes(file_bytes)
        new_url = f"/uploads/resumes/{new_filename}"
        display_name = safe_filename_display(orig_name, "Resume.pdf")

        old_filename = ""
        with _db_lock:
            conn = get_db()
            try:
                row = conn.execute("SELECT resume_filename FROM profile WHERE id = 1").fetchone()
                if row:
                    old_filename = row["resume_filename"]
                conn.execute(
                    """
                    UPDATE profile
                    SET resume_url = ?, resume_filename = ?, resume_original_name = ?, updated_at = ?
                    WHERE id = 1
                    """,
                    (new_url, new_filename, display_name, utc_now_iso()),
                )
                conn.commit()
            finally:
                conn.close()

        if old_filename and old_filename != new_filename:
            remove_uploaded_file(RESUMES_DIR, old_filename)

        self._send_json(
            200,
            {
                "message": "Resume uploaded successfully.",
                "resume_url": new_url,
                "data": fetch_portfolio_data(include_private=True),
            },
        )

    def _handle_resume_delete(self) -> None:
        if not self._require_admin(require_csrf=True):
            return
        old_filename = ""
        with _db_lock:
            conn = get_db()
            try:
                row = conn.execute("SELECT resume_filename FROM profile WHERE id = 1").fetchone()
                if row:
                    old_filename = row["resume_filename"]
                conn.execute(
                    """
                    UPDATE profile
                    SET resume_url = '', resume_filename = '', resume_original_name = '', updated_at = ?
                    WHERE id = 1
                    """,
                    (utc_now_iso(),),
                )
                conn.commit()
            finally:
                conn.close()

        if old_filename:
            remove_uploaded_file(RESUMES_DIR, old_filename)

        self._send_json(
            200,
            {"message": "Resume removed.", "data": fetch_portfolio_data(include_private=True)},
        )

    # -- Education CRUD -----------------------------------------------------

    def _validate_education_payload(self, data: dict[str, Any]) -> tuple[Any, ...]:
        level = clean_text(data.get("level"), 100)
        institution = clean_text(data.get("institution"), 200)
        if not level or not institution:
            raise ValueError("Level and institution are required.")
        department = clean_text(data.get("department"), 180)
        passing_year = clean_text(data.get("passing_year"), 40)
        score_label = clean_text(data.get("score_label"), 40)
        score_value = clean_text(data.get("score_value"), 40)
        is_current = 1 if bool(data.get("is_current")) else 0
        try:
            sort_order = int(data.get("sort_order", 0))
        except (TypeError, ValueError):
            sort_order = 0
        return (level, institution, department, passing_year, score_label, score_value, is_current, sort_order)

    def _handle_education_create(self) -> None:
        if not self._require_admin(require_csrf=True):
            return
        vals = self._validate_education_payload(self._read_json())
        now = utc_now_iso()
        with _db_lock:
            conn = get_db()
            try:
                conn.execute(
                    """
                    INSERT INTO education (
                        level, institution, department, passing_year,
                        score_label, score_value, is_current, sort_order,
                        created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (*vals, now, now),
                )
                conn.commit()
            finally:
                conn.close()
        self._send_json(201, {"message": "Education entry added.", "data": fetch_portfolio_data(include_private=True)})

    def _handle_education_update(self, item_id: int) -> None:
        if not self._require_admin(require_csrf=True):
            return
        vals = self._validate_education_payload(self._read_json())
        with _db_lock:
            conn = get_db()
            try:
                cur = conn.execute(
                    """
                    UPDATE education SET
                        level = ?, institution = ?, department = ?, passing_year = ?,
                        score_label = ?, score_value = ?, is_current = ?, sort_order = ?,
                        updated_at = ?
                    WHERE id = ?
                    """,
                    (*vals, utc_now_iso(), item_id),
                )
                conn.commit()
                if cur.rowcount == 0:
                    self._send_json(404, {"error": "Education entry not found."})
                    return
            finally:
                conn.close()
        self._send_json(200, {"message": "Education entry updated.", "data": fetch_portfolio_data(include_private=True)})

    def _handle_education_delete(self, item_id: int) -> None:
        if not self._require_admin(require_csrf=True):
            return
        with _db_lock:
            conn = get_db()
            try:
                conn.execute("DELETE FROM education WHERE id = ?", (item_id,))
                conn.commit()
            finally:
                conn.close()
        self._send_json(200, {"message": "Education entry deleted.", "data": fetch_portfolio_data(include_private=True)})

    # -- Technical Skills CRUD ----------------------------------------------

    def _validate_skill_category_payload(self, data: dict[str, Any]) -> tuple[str, str, int]:
        name = clean_text(data.get("name"), 100)
        if not name:
            raise ValueError("Skill category name is required.")
        skills = clean_string_list(data.get("skills"), max_items=60, max_len=60)
        try:
            sort_order = int(data.get("sort_order", 0))
        except (TypeError, ValueError):
            sort_order = 0
        return name, json.dumps(skills, ensure_ascii=False), sort_order

    def _handle_skill_category_create(self) -> None:
        if not self._require_admin(require_csrf=True):
            return
        name, skills_json, sort_order = self._validate_skill_category_payload(self._read_json())
        now = utc_now_iso()
        with _db_lock:
            conn = get_db()
            try:
                conn.execute(
                    """
                    INSERT INTO skill_categories (name, skills_json, sort_order, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (name, skills_json, sort_order, now, now),
                )
                conn.commit()
            finally:
                conn.close()
        self._send_json(201, {"message": "Skill category added.", "data": fetch_portfolio_data(include_private=True)})

    def _handle_skill_category_update(self, item_id: int) -> None:
        if not self._require_admin(require_csrf=True):
            return
        name, skills_json, sort_order = self._validate_skill_category_payload(self._read_json())
        with _db_lock:
            conn = get_db()
            try:
                cur = conn.execute(
                    """
                    UPDATE skill_categories
                    SET name = ?, skills_json = ?, sort_order = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (name, skills_json, sort_order, utc_now_iso(), item_id),
                )
                conn.commit()
                if cur.rowcount == 0:
                    self._send_json(404, {"error": "Skill category not found."})
                    return
            finally:
                conn.close()
        self._send_json(200, {"message": "Skill category updated.", "data": fetch_portfolio_data(include_private=True)})

    def _handle_skill_category_delete(self, item_id: int) -> None:
        if not self._require_admin(require_csrf=True):
            return
        with _db_lock:
            conn = get_db()
            try:
                conn.execute("DELETE FROM skill_categories WHERE id = ?", (item_id,))
                conn.commit()
            finally:
                conn.close()
        self._send_json(200, {"message": "Skill category deleted.", "data": fetch_portfolio_data(include_private=True)})

    # -- Projects CRUD ------------------------------------------------------

    def _validate_project_payload(self, data: dict[str, Any]) -> tuple[Any, ...]:
        title = clean_text(data.get("title"), 160)
        if not title:
            raise ValueError("Project title is required.")
        description = clean_text(data.get("description"), 2000)
        category = clean_text(data.get("category"), 80)
        status = clean_text(data.get("status"), 50) or "Completed"
        tech_stack = clean_string_list(data.get("tech_stack"), max_items=30, max_len=50)
        github_url = sanitize_url(data.get("github_url", ""))
        live_url = sanitize_url(data.get("live_url", ""))
        featured = 1 if bool(data.get("featured")) else 0
        try:
            sort_order = int(data.get("sort_order", 0))
        except (TypeError, ValueError):
            sort_order = 0
        return (
            title,
            description,
            category,
            status,
            json.dumps(tech_stack, ensure_ascii=False),
            github_url,
            live_url,
            featured,
            sort_order,
        )

    def _handle_project_create(self) -> None:
        if not self._require_admin(require_csrf=True):
            return
        vals = self._validate_project_payload(self._read_json())
        now = utc_now_iso()
        with _db_lock:
            conn = get_db()
            try:
                conn.execute(
                    """
                    INSERT INTO projects (
                        title, description, category, status, tech_stack_json,
                        github_url, live_url, featured, sort_order, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (*vals, now, now),
                )
                conn.commit()
            finally:
                conn.close()
        self._send_json(201, {"message": "Project added.", "data": fetch_portfolio_data(include_private=True)})

    def _handle_project_update(self, item_id: int) -> None:
        if not self._require_admin(require_csrf=True):
            return
        vals = self._validate_project_payload(self._read_json())
        with _db_lock:
            conn = get_db()
            try:
                cur = conn.execute(
                    """
                    UPDATE projects SET
                        title = ?, description = ?, category = ?, status = ?, tech_stack_json = ?,
                        github_url = ?, live_url = ?, featured = ?, sort_order = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (*vals, utc_now_iso(), item_id),
                )
                conn.commit()
                if cur.rowcount == 0:
                    self._send_json(404, {"error": "Project not found."})
                    return
            finally:
                conn.close()
        self._send_json(200, {"message": "Project updated.", "data": fetch_portfolio_data(include_private=True)})

    def _handle_project_delete(self, item_id: int) -> None:
        if not self._require_admin(require_csrf=True):
            return
        with _db_lock:
            conn = get_db()
            try:
                conn.execute("DELETE FROM projects WHERE id = ?", (item_id,))
                conn.commit()
            finally:
                conn.close()
        self._send_json(200, {"message": "Project deleted.", "data": fetch_portfolio_data(include_private=True)})

    # -- Certifications CRUD & File Uploads ---------------------------------

    def _validate_certification_payload(self, data: dict[str, Any]) -> tuple[Any, ...]:
        title = clean_text(data.get("title"), 180)
        if not title:
            raise ValueError("Certification title is required.")
        issuer = clean_text(data.get("issuer"), 160)
        issue_date = clean_text(data.get("issue_date"), 60)
        credential_id = clean_text(data.get("credential_id"), 120)
        credential_url = sanitize_url(data.get("credential_url", ""))
        description = clean_text(data.get("description"), 1500)
        try:
            sort_order = int(data.get("sort_order", 0))
        except (TypeError, ValueError):
            sort_order = 0
        return (title, issuer, issue_date, credential_id, credential_url, description, sort_order)

    def _handle_certification_create(self) -> None:
        if not self._require_admin(require_csrf=True):
            return
        vals = self._validate_certification_payload(self._read_json())
        now = utc_now_iso()
        with _db_lock:
            conn = get_db()
            try:
                cur = conn.execute(
                    """
                    INSERT INTO certifications (
                        title, issuer, issue_date, credential_id, credential_url,
                        description, sort_order, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (*vals, now, now),
                )
                new_id = cur.lastrowid
                conn.commit()
            finally:
                conn.close()
        self._send_json(
            201,
            {
                "message": "Certification added.",
                "id": new_id,
                "data": fetch_portfolio_data(include_private=True),
            },
        )

    def _handle_certification_update(self, item_id: int) -> None:
        if not self._require_admin(require_csrf=True):
            return
        vals = self._validate_certification_payload(self._read_json())
        with _db_lock:
            conn = get_db()
            try:
                cur = conn.execute(
                    """
                    UPDATE certifications SET
                        title = ?, issuer = ?, issue_date = ?, credential_id = ?,
                        credential_url = ?, description = ?, sort_order = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (*vals, utc_now_iso(), item_id),
                )
                conn.commit()
                if cur.rowcount == 0:
                    self._send_json(404, {"error": "Certification not found."})
                    return
            finally:
                conn.close()
        self._send_json(200, {"message": "Certification updated.", "data": fetch_portfolio_data(include_private=True)})

    def _handle_certification_delete(self, item_id: int) -> None:
        if not self._require_admin(require_csrf=True):
            return
        old_filename = ""
        with _db_lock:
            conn = get_db()
            try:
                row = conn.execute(
                    "SELECT file_filename FROM certifications WHERE id = ?", (item_id,)
                ).fetchone()
                if row:
                    old_filename = row["file_filename"]
                conn.execute("DELETE FROM certifications WHERE id = ?", (item_id,))
                conn.commit()
            finally:
                conn.close()
        if old_filename:
            remove_uploaded_file(CERTS_DIR, old_filename)
        self._send_json(200, {"message": "Certification deleted.", "data": fetch_portfolio_data(include_private=True)})

    def _handle_certification_file_upload(self, cert_id: int) -> None:
        if not self._require_admin(require_csrf=True):
            return
        content_type = self.headers.get("Content-Type", "")
        if "multipart/form-data" not in content_type.lower():
            raise ValueError("Expected multipart/form-data upload.")

        body = self._read_body(MAX_CERT_BYTES + 256 * 1024)
        _, files = parse_multipart_form(content_type, body)
        if "file" not in files:
            raise ValueError("No certificate file provided.")
        orig_name, file_bytes = files["file"]
        if not file_bytes or len(file_bytes) > MAX_CERT_BYTES:
            raise ValueError("Certificate file must be non-empty and under 12 MB.")

        ext, _ = detect_file_type(file_bytes, orig_name, ALLOWED_CERT_TYPES)
        file_kind = "pdf" if ext == ".pdf" else "image"
        new_filename = f"cert_{cert_id}_{uuid.uuid4().hex}{ext}"
        (CERTS_DIR / new_filename).write_bytes(file_bytes)
        new_url = f"/uploads/certificates/{new_filename}"
        display_name = safe_filename_display(orig_name, f"certificate{ext}")

        old_filename = ""
        with _db_lock:
            conn = get_db()
            try:
                row = conn.execute(
                    "SELECT file_filename FROM certifications WHERE id = ?", (cert_id,)
                ).fetchone()
                if not row:
                    remove_uploaded_file(CERTS_DIR, new_filename)
                    self._send_json(404, {"error": "Certification not found."})
                    return
                old_filename = row["file_filename"]
                conn.execute(
                    """
                    UPDATE certifications
                    SET file_url = ?, file_filename = ?, file_original_name = ?, file_kind = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (new_url, new_filename, display_name, file_kind, utc_now_iso(), cert_id),
                )
                conn.commit()
            finally:
                conn.close()

        if old_filename and old_filename != new_filename:
            remove_uploaded_file(CERTS_DIR, old_filename)

        self._send_json(
            200,
            {
                "message": "Certificate file uploaded.",
                "file_url": new_url,
                "data": fetch_portfolio_data(include_private=True),
            },
        )

    def _handle_certification_file_delete(self, cert_id: int) -> None:
        if not self._require_admin(require_csrf=True):
            return
        old_filename = ""
        with _db_lock:
            conn = get_db()
            try:
                row = conn.execute(
                    "SELECT file_filename FROM certifications WHERE id = ?", (cert_id,)
                ).fetchone()
                if not row:
                    self._send_json(404, {"error": "Certification not found."})
                    return
                old_filename = row["file_filename"]
                conn.execute(
                    """
                    UPDATE certifications
                    SET file_url = '', file_filename = '', file_original_name = '', file_kind = '', updated_at = ?
                    WHERE id = ?
                    """,
                    (utc_now_iso(), cert_id),
                )
                conn.commit()
            finally:
                conn.close()
        if old_filename:
            remove_uploaded_file(CERTS_DIR, old_filename)
        self._send_json(
            200,
            {"message": "Certificate file removed.", "data": fetch_portfolio_data(include_private=True)},
        )


def run_server() -> None:
    init_db()
    server = ThreadingHTTPServer((HOST, PORT), PortfolioHandler)
    print(f"Portfolio server running at http://{HOST}:{PORT}/")
    print(f"Private admin portal available at http://{HOST}:{PORT}/admin")
    print(f"Persistent database: {DB_PATH}")
    print(f"Persistent uploads:  {UPLOAD_DIR}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down portfolio server...")
    finally:
        server.server_close()


if __name__ == "__main__":
    run_server()
