# DeepSeek Web AI Broker

This project turns the DeepSeek web app into a visible-browser offload tool that an agent can call. It opens a real Edge window, keeps a normal logged-in session, lets Codex, OpenClaw, or similar workflows switch chats or modes, submit prompts, wait for the answer, and return the final text output.

If you already use DeepSeek in the browser and mainly want to remove repetitive clicks, this is the problem it is trying to solve.

## Good Fit

- Reading long material and getting a first summary back
- First-pass triage across multiple files
- Keeping a few pinned chats for analysis, review, or search
- Workflows where the browser stays visible and login stays manual
- WSL-to-Windows setups where the browser still runs on Windows

## What It Can Do Today

- Open DeepSeek in a visible browser
- Start a new session, reuse the current session, or switch by saved session title
- Toggle expert mode / fast mode
- Toggle deep thinking / web search
- Submit prompts automatically
- Wait for a stable final answer and extract text output
- Run up to 2 parallel DeepSeek lanes via PowerShell

## Limits To Know Up Front

- Automated provider support is currently `deepseek` only
- First login is still manual
- Selectors may need updates if the site UI changes
- The main workflow currently extracts text output only
- The project is intentionally designed around a 2-lane cap

## File Layout

- `web-ai-broker.js`: main broker
- `deepseek-batch-run.ps1`: Windows 2-lane batch runner
- `web-ai-broker.config.example.json`: starter config
- `web-ai-broker.mock.config.example.json`: mock config starter
- `prompt.example.txt`: minimal prompt template
- `mock-web-ai-server.js` / `mock-web-ai.html`: local mock page
- `PUBLISHING.md`: generic publishing checklist

## Requirements

- Windows 10/11
- Node.js 18 or newer
- Microsoft Edge
- A DeepSeek web account that you can log into manually

## Typical Flow

1. Install dependencies and copy the example config
2. Open DeepSeek once and log in manually
3. Use `run` to submit a prompt
4. Reuse a saved session title when you want stable chat roles
5. Use the batch script when you want two lanes at once

## Install

```powershell
npm install
Copy-Item .\web-ai-broker.config.example.json .\web-ai-broker.config.json
```

Then edit `web-ai-broker.config.json`:

- `browser.executablePath`: Edge executable path
- `browser.userDataDir`: dedicated automation profile directory
- `browser.cdpUrl`: usually `http://127.0.0.1:9222`
- `browser.remoteDebuggingPort`: usually `9222`

Run a quick check:

```powershell
npm run doctor
```

If that succeeds, your browser path and basic startup wiring are usually in good shape.

## First Login

```powershell
npm run open:deepseek
```

Log into DeepSeek manually in the visible browser, then stop the keep-open process with `Ctrl + C`.

## Common Commands

Doctor:

```powershell
node .\web-ai-broker.js doctor --config .\web-ai-broker.config.json
```

Open DeepSeek:

```powershell
node .\web-ai-broker.js open --config .\web-ai-broker.config.json --provider deepseek
```

Run in a new expert session:

```powershell
node .\web-ai-broker.js run --config .\web-ai-broker.config.json --provider deepseek --new-session --mode expert --thinking on --search off --prompt-file .\prompt.example.txt
```

Reuse the current session:

```powershell
node .\web-ai-broker.js run --config .\web-ai-broker.config.json --provider deepseek --reuse-session --prompt-file .\prompt.example.txt
```

Switch by saved session title:

```powershell
node .\web-ai-broker.js run --config .\web-ai-broker.config.json --provider deepseek --session-title "【DS-PRO-01】深度分析" --prompt-file .\prompt.example.txt
```

For a first smoke test, the easiest path is:

1. `npm run open:deepseek`
2. Log in
3. Run a short prompt through `run`:

```powershell
node .\web-ai-broker.js run --config .\web-ai-broker.config.json --provider deepseek --reuse-session --prompt "hello"
```

## Recommended Fixed Session Pool

- `【DS-PRO-01】深度分析`
- `【DS-PRO-02】审核验收`
- `【DS-PRO-03】联网搜索`
- `【DS-FLASH-01】快速提取`
- `【DS-FLASH-02】批量摘要`

These names are examples, not a requirement. You can rename them to match your own workflow as long as you pass the actual saved title when switching sessions.

Suggested usage:

- `【DS-PRO-01】深度分析`: deep analysis and planning
- `【DS-PRO-02】审核验收`: review and acceptance
- `【DS-PRO-03】联网搜索`: current facts, public docs, source discovery; usually with `search on`
- `【DS-FLASH-01】快速提取`: quick extraction and triage
- `【DS-FLASH-02】批量摘要`: batch condensation and routine summaries

## 2-Lane Batch Mode

```powershell
.\deepseek-batch-run.ps1 .\prompt-a.txt .\prompt-b.txt -Mode1 expert -Mode2 fast
```

Behavior:

- Adds `--isolated-page` per lane
- Uses `thinking on` by default
- Writes each lane to its own result file
- Rejects a third lane by design

This is meant as a practical helper script, not a general job scheduler.

## WSL to Windows Guidance

The simplest public setup is not to move the browser chain fully into WSL.

Recommended pattern:

1. Keep the browser and `web-ai-broker.js` on Windows
2. If WSL must submit prompts, copy the prompt file into a Windows-accessible path first, or use a tiny wrapper that stages it into `/mnt/c/...`
3. Invoke Windows Node and this repository's `web-ai-broker.js` from WSL

Practical notes:

- Keep the repository on a Windows drive
- Access it from WSL through `/mnt/c/...` or `/mnt/e/...`
- If WSL cannot see `127.0.0.1:9222`, first confirm that Edge is actually listening there
- In uncommon environments, replace `127.0.0.1` with the Windows host IP or add an explicit port-forward

## Privacy and Release Notes

- Do not commit your real `web-ai-broker.config.json`
- Do not commit `.web-ai-broker/`
- Do not commit a logged-in browser profile
- Do not put private usernames, local machine paths, account info, or tokens into docs or example configs

## Current Status

- This public package was cleaned up from a real day-to-day workflow
- The current selectors and flow match the DeepSeek web UI this project was tuned against
- Future site changes may require small selector updates

## License

This release is prepared with the [MIT License](./LICENSE).

In simple terms:

- other people may use, modify, and redistribute the code
- they must keep the license text
- the software is provided without warranty

## Suggested Pre-Release Check

1. Make sure both `README.zh-CN.md` and `README.en.md` are readable
2. Make sure the example config contains no personal paths
3. Make sure `node --check .\web-ai-broker.js` passes after `npm install`
4. Make sure `deepseek-batch-run.ps1` does not require your personal Codex runtime path to work
5. Make sure `.web-ai-broker`, logs, and real configs are excluded
