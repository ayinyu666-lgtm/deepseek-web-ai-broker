#!/usr/bin/env node

const http = require("http");
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const PORT = Number(process.env.MOCK_WEB_AI_PORT || 4010);
const HTML_PATH = path.join(ROOT, "mock-web-ai.html");

const server = http.createServer((req, res) => {
  if (req.url !== "/" && req.url !== "/mock-web-ai.html") {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("not found");
    return;
  }
  const html = fs.readFileSync(HTML_PATH, "utf8");
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(html);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`mock-web-ai-server listening on http://127.0.0.1:${PORT}/mock-web-ai.html`);
});
