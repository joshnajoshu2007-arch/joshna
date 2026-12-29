# Kolagani Joshna — Personal Portfolio

A dynamic, maintainable, zero-dependency full-stack personal portfolio built with **Python 3.10+**, **SQLite**, and persistent server-side file storage.

## Key Features

- **Public Portfolio (`/`)**
  - Clean, responsive editorial design with Light & Dark mode support
  - Personalized details for **Kolagani Joshna** (`B.Tech Student | Aspiring Software Tester`)
  - Education timeline (B.Tech, Intermediate, 10th Standard)
  - Dynamic Technical Skills, Projects, Certifications (with inline PDF/image viewer), and conditional Resume button
  - Direct **Contact Me** button opening **Gmail compose** with `joshujoshna4@gmail.com` pre-populated (never sends emails automatically)
  - Mobile number is **private by default** and stripped from public API responses unless explicitly enabled by the owner
  - **Zero admin links or controls** exposed to ordinary visitors

- **Private Owner Dashboard (`/admin`)**
  - Protected by salted PBKDF2-SHA256 authentication, HTTP-only session cookies, CSRF tokens, and login rate limiting
  - First-time owner setup flow (or headless setup via `ADMIN_USERNAME` / `ADMIN_PASSWORD` env vars)
  - **Profile Photograph Manager**: Upload (PNG/JPG/WebP), live preview, drag-to-pan, zoom, rotate 90°, save cropped image to persistent server storage, cancel changes, replace photo, or reset to default monogram avatar
  - Full CRUD without editing source code for:
    - Profile information & mobile number privacy toggle
    - Education timeline entries
    - Technical skills categories (starts empty — add whenever ready)
    - Projects (with GitHub repository & live deployment links)
    - Certifications (with PDF & image file upload, preview, replace, and delete)
    - Resume (PDF upload, preview, replace, delete)
  - Export full JSON backup anytime

## Running Locally

No `pip install` or Node.js required — uses Python's built-in standard library only:

```powershell
python server.py
```

- Public website: `http://127.0.0.1:8000/`
- Private owner dashboard: `http://127.0.0.1:8000/admin`

On your first visit to `/admin`, create your owner username and strong password (minimum 8 characters).

## Environment Variables (Production)

| Variable | Description | Default |
|---|---|---|
| `HOST` | Bind address (`0.0.0.0` in cloud/Docker) | `127.0.0.1` |
| `PORT` | HTTP server port | `8000` |
| `DATA_DIR` | Directory for SQLite database (`portfolio.db`) | `./data` |
| `UPLOAD_DIR` | Directory for persistent uploads (photos, PDFs, images) | `./uploads` |
| `SESSION_SECRET` | Random secret (≥24 chars) for session stability | Auto-generated |
| `SECURE_COOKIES` | Set to `1` when served over HTTPS | Auto-detected via `X-Forwarded-Proto` |
| `ADMIN_USERNAME` | Optional initial owner username (if DB has no owner yet) | `joshna` |
| `ADMIN_PASSWORD` | Optional initial owner password (≥8 chars) | unset (uses first-time setup UI) |

## Deploying with Persistent Storage

### Render (Recommended)
1. Push this folder to a GitHub repository.
2. Create a new **Blueprint** on Render using `render.yaml` (which mounts a persistent disk at `/var/data` so your SQLite database, profile photo, certificates, and resume survive redeploys).
3. Set `ADMIN_PASSWORD` in Render's environment variables.

### Docker / VPS
```bash
docker build -t joshna-portfolio .
docker run -d -p 8000:8000 \
  -v $(pwd)/persistent-data:/var/data \
  -e SESSION_SECRET="replace-with-long-random-secret" \
  -e ADMIN_USERNAME="joshna" \
  -e ADMIN_PASSWORD="replace-with-strong-password" \
  joshna-portfolio
```
