# Astro Report — Deploy Guide

## What this is
A personal astrology web app that generates natal + transit readings and
downloadable PDFs. Powered by Claude. One HTML file + one serverless function.

---

## Cost breakdown
- **Vercel hosting**: Free (hobby tier, no credit card required)
- **Anthropic API**: ~$0.02–0.04 per report generated
  - Set a monthly spending cap at dashboard.anthropic.com → Settings → Limits

---

## Step 1 — Get your Anthropic API key
1. Go to console.anthropic.com
2. Sign in (or create an account)
3. Click **API Keys** → **Create Key**
4. Copy the key (starts with `sk-ant-...`) — you won't see it again

---

## Step 2 — Deploy to Vercel (free, ~5 minutes)

### Option A: GitHub (recommended for updates)
1. Create a free account at github.com
2. Create a new repository called `astro-report`
3. Upload this entire folder (drag the files into the GitHub web UI)
4. Go to vercel.com → **Add New Project** → import your GitHub repo
5. Click **Deploy** — Vercel auto-detects the config

### Option B: Vercel CLI (fastest)
```bash
# Install Vercel CLI (requires Node.js)
npm install -g vercel

# From inside this folder:
vercel

# Follow the prompts — accept all defaults
# Your app will be live at a *.vercel.app URL
```

---

## Step 3 — Add your API key to Vercel
1. In your Vercel dashboard, open your project
2. Go to **Settings** → **Environment Variables**
3. Add:
   - **Name**: `ANTHROPIC_API_KEY`
   - **Value**: your `sk-ant-...` key
   - **Environment**: select all three (Production, Preview, Development)
4. Click **Save**
5. Go to **Deployments** → click the three dots on your latest deploy → **Redeploy**

That's it — your app is live at `your-project.vercel.app`

---

## File structure
```
astro-app/
├── api/
│   └── astro.js        ← serverless function (holds your API key)
├── public/
│   └── index.html      ← the entire frontend
├── vercel.json         ← routing config
└── README.md           ← this file
```

---

## Updating the app
If you used GitHub: edit `public/index.html`, commit, and Vercel auto-redeploys.
If you used CLI: make your changes and run `vercel --prod` again.

---

## Optional: set a spending cap
At console.anthropic.com → **Settings** → **Limits** → set a monthly max (e.g. $5).
You'll never be surprised by a bill.
