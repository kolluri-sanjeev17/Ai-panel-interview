// Minimal local proxy: keeps your Gemini API key out of the browser, and
// translates the app's Anthropic-shaped requests into Gemini's API format
// (so src/App.jsx doesn't need to change at all).
// Run with: npm run server   (needs GEMINI_API_KEY set)
import http from "node:http";

const PORT = 8787;
const API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = "gemini-2.0-flash";

if (!API_KEY) {
  console.error(
    "\nERROR: GEMINI_API_KEY is not set.\n" +
      "Get a FREE key from https://aistudio.google.com/app/apikey and run:\n\n" +
      "  GEMINI_API_KEY=your-key-here npm run server\n"
  );
  process.exit(1);
}

const server = http.createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/api/claude") {
    res.writeHead(404);
    res.end("Not found");
    return;
  }

  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", async () => {
    try {
      const { system, messages } = JSON.parse(body);
      // App only ever sends a single user message — pull its text out.
      const userText = (messages || [])
        .map((m) => (typeof m.content === "string" ? m.content : ""))
        .join("\n");

      const geminiBody = {
        systemInstruction: system ? { parts: [{ text: system }] } : undefined,
        contents: [{ role: "user", parts: [{ text: userText }] }],
      };

      const upstream = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${API_KEY}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(geminiBody),
        }
      );

      const data = await upstream.json();

      if (!upstream.ok) {
        res.writeHead(upstream.status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(data));
        return;
      }

      const text =
        data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";

      // Re-shape into the Anthropic-style response App.jsx already expects:
      // { content: [{ type: "text", text: "..." }] }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ content: [{ type: "text", text }] }));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: String(err) }));
    }
  });
});

server.listen(PORT, () => {
  console.log(`Proxy server listening on http://localhost:${PORT}`);
});
