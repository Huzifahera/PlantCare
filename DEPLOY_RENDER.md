# Deploying PlantCare on Render (100% Free Tier)

PlantCare is configured as a single **Render Web Service** (free tier) that serves both the **Django REST + AI Backend** and the **Frontend SPA** (`index.html`, `css/`, `js/`, `assets/`) from the same HTTPS origin.

---

## Option A: One-Click Blueprint Deploy (`render.yaml`)

1. Push your latest code to GitHub (`git add . && git commit -m "chore: configure Render free deployment" && git push`).
2. Go to [Render Dashboard](https://dashboard.render.com/) → **New +** → **Blueprint**.
3. Connect your `PlantCare` GitHub repository.
4. Render will automatically read [`render.yaml`](render.yaml).
5. When prompted for **`HF_TOKEN`**, paste your free Groq API key (starts with `gsk_...`).
6. Click **Apply** and wait ~2–3 minutes for the build to complete.

---

## Option B: Manual Web Service Setup

1. Go to [Render Dashboard](https://dashboard.render.com/) → **New +** → **Web Service**.
2. Connect your GitHub repository and select:
   - **Runtime:** `Python 3`
   - **Branch:** `main`
   - **Build Command:** `chmod +x build.sh && ./build.sh`
   - **Start Command:** `cd backend && gunicorn config.wsgi:application --bind 0.0.0.0:$PORT --workers 2 --timeout 120`
   - **Instance Type:** `Free`
3. Add **Environment Variables**:
   - `PYTHON_VERSION` = `3.12.7`
   - `DEBUG` = `False`
   - `SECRET_KEY` = *(any long random string)*
   - `HF_ROUTER_URL` = `https://api.groq.com/openai/v1/chat/completions`
   - `HF_VISION_MODEL` = `qwen/qwen3.8-27b`
   - `HF_CHAT_MODEL` = `qwen/qwen3.8-27b`
   - `HF_TOKEN` = `your_groq_api_key`
4. Click **Create Web Service**.

---

## What Works on Render Free Tier
- **HTTPS Origin:** Enables live device camera capture in **AI Scanner** and secure JWT auth.
- **Same-Origin Frontend + API:** `js/api.js` automatically detects `window.location.origin` in production (while keeping `http://127.0.0.1:8000` for local development).
- **Health Check:** `/api/health/` reports server and AI token readiness.
- **Note on Free Tier Sleep:** Render's free Web Service spins down after 15 minutes of inactivity (~30–50s cold start on first request) and resets ephemeral local disk on redeploy/restart (use **Settings → Export Backup** to download a JSON backup anytime).
