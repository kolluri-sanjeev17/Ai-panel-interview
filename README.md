# AI Interview Panel — running locally in VS Code

This was originally built as a Claude.ai "artifact" component, which runs
inside a special sandbox that gives it free API access and built-in storage.
To run it as a normal standalone local app, it's been switched to use
**Google Gemini**, which has a genuinely free API tier (no payment info
required). Two things were patched:

1. **API calls** go to a tiny local proxy server (`server.js`) which forwards
   them to Gemini and holds your API key server-side (never exposed to the
   browser). `src/App.jsx` itself didn't need to change — it still just calls
   `/api/claude` on the local proxy.
2. **`window.storage`** (Claude.ai-only) falls back to the browser's
   `localStorage` so candidates persist between page reloads.

## Setup

1. Install [Node.js](https://nodejs.org/) 18+ if you don't have it.
2. Open this folder in VS Code, then open a terminal (`` Ctrl+` ``) and run:

   ```bash
   npm install
   ```

3. Get a **free** Gemini API key from https://aistudio.google.com/app/apikey
   (sign in with a Google account, click "Create API key" — no card needed).

## Run it (two terminals)

**Terminal 1 — the proxy server** (holds your API key):

```bash
GEMINI_API_KEY=your-key-here npm run server
```

On Windows (PowerShell):

```powershell
$env:GEMINI_API_KEY="your-key-here"; npm run server
```

**Terminal 2 — the app:**

```bash
npm run dev
```

Then open the URL Vite prints (usually http://localhost:5173).

## Notes

- The PDF text extraction still loads `pdf.js` from a CDN at runtime — no
  install needed, just requires internet access in the browser.
- `.docx` parsing uses the `mammoth` npm package (already in `package.json`).
- Gemini's free tier has rate limits (requests per minute/day). If the panel
  starts erroring mid-debate, you've likely hit one — wait a bit and retry.
- If you'd rather not run a second terminal/server, you could instead deploy
  the proxy logic in `server.js` as a serverless function (Vercel/Netlify/etc.)
  and point the `fetch("/api/claude")` call in `src/App.jsx` at that URL.
