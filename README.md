# DeepSeek Web AI Broker

这是一个把 DeepSeek 网页版包装成可被 agent 调用的可见浏览器外包工具。它会打开真实的 Edge 浏览器，保留登录态，帮 Codex、OpenClaw 或其他脚本化工作流切会话、切模式、提交 prompt、等待回复，再把最后的文字结果回传出来。

This is a visible-browser offload broker that turns the DeepSeek web app into something an agent can call. It opens a real Edge window, keeps a normal logged-in session, lets Codex, OpenClaw, or similar workflows switch chats or modes, submit prompts, wait for the reply, and return the final text.

[中文文档](./README.zh-CN.md) | [English Documentation](./README.en.md)

## What This Project Is

- A Windows-first helper for people already using DeepSeek in the browser
- Built around normal web login, visible pages, and reusable chat sessions
- Meant for practical day-to-day use, not platform-scale automation
- Unofficial and currently focused on DeepSeek web only

## Good Fit

- Reading long material and getting a first summary back
- Sending two prompts in parallel without opening everything by hand
- Keeping a few pinned chats for different jobs such as analysis, review, or search
- Calling the browser workflow from WSL while the browser itself stays on Windows
- Any setup where you want to keep manual control over the logged-in browser

## Not a Good Fit

- API-only workflows
- Headless scraping or background crawling
- High-concurrency jobs
- A drop-in tool for providers other than DeepSeek

## Highlights

- Open DeepSeek and keep the page ready for manual login
- Reuse the current chat or jump to a saved chat title
- Switch expert / fast mode and deep thinking / web search
- Wait for the answer to settle, then save the final text
- Run up to 2 isolated lanes with the bundled PowerShell script
- Keep local config and browser profiles out of the public repo

## Quick Start

```powershell
npm install
Copy-Item .\web-ai-broker.config.example.json .\web-ai-broker.config.json
npm run doctor
npm run open:deepseek
node .\web-ai-broker.js run --config .\web-ai-broker.config.json --provider deepseek --reuse-session --prompt "hello"
```

More setup details:

- Chinese: [README.zh-CN.md](./README.zh-CN.md)
- English: [README.en.md](./README.en.md)

The short version is:

1. Install dependencies
2. Copy the example config and point it to your local Edge
3. Open DeepSeek once and log in manually
4. Start using `run` with a short prompt, a prompt file, or a saved session title

## Included Files

- `web-ai-broker.js`: main broker
- `deepseek-batch-run.ps1`: Windows 2-lane batch runner
- `web-ai-broker.config.example.json`: starter config
- `web-ai-broker.mock.config.example.json`: mock config starter
- `prompt.example.txt`: minimal prompt template
- `mock-web-ai-server.js` / `mock-web-ai.html`: local mock page for selector experiments
- `PUBLISHING.md`: publishing checklist and GitHub release notes

## Privacy And Release Notes

- Do not commit your real `web-ai-broker.config.json`
- Do not commit a logged-in browser profile
- Do not commit tokens, personal prompt archives, or private notes
- Browser concurrency is intentionally capped at 2 lanes

## Current Status

- Cleaned up from a real day-to-day workflow
- Works against the current DeepSeek web flow this project was tuned for
- Selectors may need small updates when the site UI changes

## License

This repository is released under the [MIT License](./LICENSE).
