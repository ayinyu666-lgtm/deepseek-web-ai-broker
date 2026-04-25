#!/usr/bin/env node

const fs = require("fs");
const { spawn } = require("child_process");
const path = require("path");
const process = require("process");
const { chromium } = require("playwright");

const ROOT = __dirname;
const DEFAULT_CONFIG_PATH = path.join(ROOT, "web-ai-broker.config.json");
const OUTPUT_DIR = path.join(ROOT, ".web-ai-broker", "runs");

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      args._.push(token);
      continue;
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      args[key] = true;
      continue;
    }
    args[key] = next;
    i += 1;
  }
  return args;
}

function expandEnvTokens(value) {
  return String(value || "")
    .replace(/\$\{([^}]+)\}/g, (match, name) => process.env[name] || match)
    .replace(/%([^%]+)%/g, (match, name) => process.env[name] || match);
}

function resolveCliPath(inputPath) {
  const expanded = expandEnvTokens(inputPath);
  if (path.isAbsolute(expanded)) {
    return expanded;
  }
  return path.resolve(process.cwd(), expanded);
}

function resolveConfigPathValue(configDir, value) {
  const expanded = expandEnvTokens(value);
  if (!expanded) {
    return expanded;
  }
  if (/^[a-zA-Z]+:\/\//.test(expanded)) {
    return expanded;
  }
  if (path.isAbsolute(expanded)) {
    return expanded;
  }
  return path.resolve(configDir, expanded);
}

function loadConfig(configPath) {
  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const configDir = path.dirname(configPath);

  if (config.browser) {
    if (config.browser.executablePath) {
      config.browser.executablePath = resolveConfigPathValue(configDir, config.browser.executablePath);
    }
    if (config.browser.userDataDir) {
      config.browser.userDataDir = resolveConfigPathValue(configDir, config.browser.userDataDir);
    }
    if (config.browser.cdpUrl) {
      config.browser.cdpUrl = expandEnvTokens(config.browser.cdpUrl);
    }
  }

  return config;
}

function readPrompt(args) {
  if (args.prompt) {
    return String(args.prompt);
  }
  if (args["prompt-file"]) {
    return fs.readFileSync(resolveCliPath(args["prompt-file"]), "utf8");
  }
  throw new Error("Missing prompt. Use --prompt or --prompt-file.");
}

function usage() {
  console.log(
    [
      "Usage:",
      "  node web-ai-broker.js run --provider deepseek --mode expert --prompt-file prompt.txt",
      "  node web-ai-broker.js run --provider deepseek --thinking on --search on --prompt-file prompt.txt",
      "  node web-ai-broker.js run --provider deepseek --isolated-page --mode expert --prompt-file prompt.txt",
      "  node web-ai-broker.js run --provider deepseek --reuse-session --prompt \"continue here\"",
      "  node web-ai-broker.js run --provider deepseek --session-title \"旧会话标题\" --prompt \"continue there\"",
      "  node web-ai-broker.js open --provider deepseek",
      "  node web-ai-broker.js inspect --provider deepseek",
      "  node web-ai-broker.js run --config web-ai-broker.mock.config.json --provider mock --prompt \"hello\"",
      "  node web-ai-broker.js doctor",
      "",
      "Commands:",
      "  run     Open provider, optionally switch mode, submit prompt, wait, and save text output.",
      "  open    Open provider in the configured browser and keep it ready for manual login.",
      "  inspect Read visible buttons and text from a provider page for selector tuning.",
      "  doctor  Validate config and browser launch path."
    ].join("\n")
  );
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function timestampId() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const ms = String(now.getMilliseconds()).padStart(3, "0");
  const pid = String(process.pid || "0");
  const nonce = Math.random().toString(36).slice(2, 8);
  return (
    now.getFullYear() +
    pad(now.getMonth() + 1) +
    pad(now.getDate()) +
    "-" +
    pad(now.getHours()) +
    pad(now.getMinutes()) +
    pad(now.getSeconds()) +
    "-" +
    ms +
    "-p" +
    pid +
    "-" +
    nonce
  );
}

function shouldCloseAfterRun(args) {
  return Boolean(args["close-after-run"]);
}

function exitButLeaveBrowserOpen(args) {
  if (!shouldCloseAfterRun(args)) {
    setTimeout(() => process.exit(0), 50);
  }
}

function shouldUseIsolatedPage(args) {
  return Boolean(args["isolated-page"]);
}

async function createBrowser(config) {
  const browserCfg = config.browser;
  if (browserCfg.mode === "cdp") {
    if (!browserCfg.cdpUrl) {
      throw new Error("browser.mode=cdp requires browser.cdpUrl.");
    }
    let browser = null;
    try {
      browser = await chromium.connectOverCDP(browserCfg.cdpUrl);
    } catch (error) {
      if (!browserCfg.autoLaunch) {
        throw error;
      }
      await launchCdpBrowser(browserCfg);
      browser = await connectWithRetry(browserCfg.cdpUrl, Number(browserCfg.launchTimeoutMs || 15000));
    }
    const context = browser.contexts()[0] || (await browser.newContext());
    const page = context.pages()[0] || (await context.newPage());
    return { browser, context, page, close: async () => browser.close() };
  }

  ensureDir(browserCfg.userDataDir);
  const context = await chromium.launchPersistentContext(browserCfg.userDataDir, {
    channel: browserCfg.channel || undefined,
    executablePath: browserCfg.executablePath || undefined,
    headless: Boolean(browserCfg.headless),
    slowMo: Number(browserCfg.slowMoMs || 0)
  });
  context.setDefaultTimeout(Number(browserCfg.defaultTimeoutMs || 30000));
  const page = context.pages()[0] || (await context.newPage());
  return { browser: null, context, page, close: async () => context.close() };
}

async function connectWithRetry(cdpUrl, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      return await chromium.connectOverCDP(cdpUrl);
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw lastError || new Error(`Timed out connecting to ${cdpUrl}`);
}

async function launchCdpBrowser(browserCfg) {
  ensureDir(browserCfg.userDataDir);
  const port = Number(browserCfg.remoteDebuggingPort || 9222);
  const executable = browserCfg.executablePath;
  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${browserCfg.userDataDir}`,
    "--no-first-run",
    "--new-window",
    "about:blank"
  ];
  const child = spawn(executable, args, {
    detached: true,
    stdio: "ignore",
    windowsHide: false
  });
  child.unref();
  await new Promise((resolve) => setTimeout(resolve, 1200));
}

async function waitForPageRestore(context, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const pages = context.pages();
    if (pages.length > 1) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}

function matchesProviderPage(pageUrl, pageTitle, providerCfg) {
  const urlPatterns = providerCfg.pageMatch && providerCfg.pageMatch.urlIncludes || [];
  const titlePatterns = providerCfg.pageMatch && providerCfg.pageMatch.titleIncludes || [];
  const url = String(pageUrl || "");
  const title = String(pageTitle || "");
  return (
    urlPatterns.some((pattern) => url.includes(pattern)) ||
    titlePatterns.some((pattern) => title.includes(pattern))
  );
}

async function resolvePage(runtime, providerCfg, args) {
  const mode = String(args.mode || providerCfg.defaultMode || "default");
  const wantsExistingSession = Boolean(args["reuse-session"]) || Boolean(args["session-title"]);
  const forceNewSession = !wantsExistingSession && (
    Boolean(args["new-session"]) ||
    Boolean(providerCfg.modeRequiresNewSession && mode !== providerCfg.defaultMode) ||
    shouldUseIsolatedPage(args)
  );
  await waitForPageRestore(runtime.context);

  if (shouldUseIsolatedPage(args)) {
    const page = await runtime.context.newPage();
    await page.bringToFront().catch(() => {});
    await page.goto(providerCfg.url, { waitUntil: "domcontentloaded" });
    return { page, reused: false, duplicateCount: 0, forcedNewSession: forceNewSession, isolatedPage: true };
  }

  const matches = [];
  for (const page of runtime.context.pages()) {
    const title = await page.title().catch(() => "");
    if (matchesProviderPage(page.url(), title, providerCfg)) {
      matches.push(page);
    }
  }
  if (matches.length) {
    const page = matches[matches.length - 1];
    await page.bringToFront().catch(() => {});
    return { page, reused: true, duplicateCount: matches.length, forcedNewSession: forceNewSession, isolatedPage: false };
  }

  const pages = runtime.context.pages();
  const page = pages.find((candidate) => ["about:blank", ""].includes(candidate.url())) || pages[0] || (await runtime.context.newPage());
  await page.bringToFront().catch(() => {});
  await page.goto(providerCfg.url, { waitUntil: "domcontentloaded" });
  return { page, reused: false, duplicateCount: 0, forcedNewSession: forceNewSession, isolatedPage: false };
}

async function findFirst(page, selectors) {
  for (const selector of selectors || []) {
    const locator = page.locator(selector).first();
    try {
      await locator.waitFor({ state: "visible", timeout: 2500 });
      return locator;
    } catch (_err) {
      continue;
    }
  }
  return null;
}

async function clickFirstAvailable(page, selectors) {
  const locator = await findFirst(page, selectors);
  if (!locator) {
    return { clicked: false, reason: "not-found" };
  }
  await locator.click();
  await page.waitForTimeout(1000);
  return { clicked: true, reason: "clicked" };
}

async function prepareNewSession(page, providerCfg) {
  const selectors = providerCfg.newSessionSelectors || [];
  if (selectors.length) {
    const firstTry = await clickFirstAvailable(page, selectors);
    if (firstTry.clicked) {
      return firstTry;
    }
  }

  const labels = ["开启新对话", "新对话", "New chat"];
  const candidates = await page.evaluate((wantedLabels) => {
    const normalize = (value) => String(value || "").replace(/\s+/g, " ").trim();
    const wanted = new Set((wantedLabels || []).map((value) => normalize(value)));
    return Array.from(document.querySelectorAll("body *"))
      .map((node) => {
        const text = normalize(node.innerText || node.textContent || "");
        if (!wanted.has(text)) {
          return null;
        }
        const rect = node.getBoundingClientRect();
        const style = window.getComputedStyle(node);
        if (!rect.width || !rect.height || style.visibility === "hidden" || style.display === "none") {
          return null;
        }
        return {
          text,
          tag: node.tagName.toLowerCase(),
          className: String(node.className || "").slice(0, 160),
          rect: {
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height
          }
        };
      })
      .filter(Boolean);
  }, labels);

  if (!candidates.length) {
    return { clicked: false, reason: selectors.length ? "not-found" : "no-selector-configured" };
  }

  const scored = candidates
    .map((candidate) => {
      const center = {
        x: candidate.rect.x + candidate.rect.width / 2,
        y: candidate.rect.y + candidate.rect.height / 2
      };
      const sidebarBonus = center.x < 320 ? -1000 : 0;
      const exactBonus = candidate.text === "开启新对话" || candidate.text === "New chat" ? -500 : 0;
      const hugePenalty = candidate.rect.width > 400 || candidate.rect.height > 80 ? 1200 : 0;
      return { ...candidate, center, score: center.x + center.y / 10 + sidebarBonus + exactBonus + hugePenalty };
    })
    .sort((a, b) => a.score - b.score);

  const target = scored[0];
  await page.mouse.click(target.center.x, target.center.y);
  await page.waitForTimeout(1000);
  return { clicked: true, reason: "clicked-visible-text", target };
}

async function switchSession(page, title) {
  const wanted = String(title || "").trim();
  if (!wanted) {
    return { switched: false, reason: "not-requested" };
  }

  const candidates = await page.evaluate((needle) => {
    const normalize = (value) => String(value || "").replace(/\s+/g, " ").trim();
    return Array.from(document.querySelectorAll("a,button,[role='button'],body *"))
      .map((node) => {
        const text = normalize(node.innerText || node.textContent || "");
        if (!text || !text.includes(needle)) {
          return null;
        }
        const rect = node.getBoundingClientRect();
        const style = window.getComputedStyle(node);
        if (!rect.width || !rect.height || style.visibility === "hidden" || style.display === "none") {
          return null;
        }
        return {
          text,
          tag: node.tagName.toLowerCase(),
          className: String(node.className || "").slice(0, 160),
          rect: {
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height
          }
        };
      })
      .filter(Boolean);
  }, wanted);

  const scored = candidates
    .map((candidate) => {
      const center = {
        x: candidate.rect.x + candidate.rect.width / 2,
        y: candidate.rect.y + candidate.rect.height / 2
      };
      const sidebarBonus = center.x < 280 ? -1000 : 0;
      const exactBonus = candidate.text === wanted ? -500 : 0;
      const hugePenalty = candidate.rect.width > 500 || candidate.rect.height > 80 ? 1500 : 0;
      return { ...candidate, center, score: center.x + center.y / 10 + sidebarBonus + exactBonus + hugePenalty };
    })
    .sort((a, b) => a.score - b.score);

  if (!scored.length) {
    return { switched: false, reason: "session-title-not-found", title: wanted };
  }

  const target = scored[0];
  await page.mouse.click(target.center.x, target.center.y);
  await page.waitForTimeout(1500);
  return { switched: true, reason: "clicked-session-title", title: wanted, target };
}

async function getInputBox(page, providerCfg) {
  const input = await findFirst(page, providerCfg.inputSelectors);
  if (!input) {
    return null;
  }
  return input.boundingBox().catch(() => null);
}

async function clickExactTextNearInput(page, providerCfg, texts, options = {}) {
  const inputBox = await getInputBox(page, providerCfg);
  const candidates = await page.evaluate(({ labels, requireControl }) => {
    const normalize = (value) => String(value || "").replace(/\s+/g, " ").trim();
    const isVisible = (node, rect) => {
      const style = window.getComputedStyle(node);
      return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
    };
    return Array.from(document.querySelectorAll("body *"))
      .map((node) => {
        const text = normalize(node.innerText || node.textContent || "");
        if (!labels.includes(text)) {
          return null;
        }
        const rect = node.getBoundingClientRect();
        if (!isVisible(node, rect)) {
          return null;
        }
        const parent = node.parentElement;
        const role = node.getAttribute("role") || "";
        const parentRole = parent ? parent.getAttribute("role") || "" : "";
        if (requireControl && !["button", "radio"].includes(role) && !["button", "radio", "radiogroup"].includes(parentRole)) {
          return null;
        }
        return {
          text,
          tag: node.tagName.toLowerCase(),
          role,
          parentRole,
          className: String(node.className || "").slice(0, 160),
          ariaPressed: node.getAttribute("aria-pressed") || "",
          ariaChecked: node.getAttribute("aria-checked") || "",
          dataState: node.getAttribute("data-state") || "",
          rect: {
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height
          }
        };
      })
      .filter(Boolean);
  }, { labels: texts, requireControl: Boolean(options.requireControl) });

  if (!candidates.length) {
    return { clicked: false, reason: "exact-text-not-found", candidates: [] };
  }

  const inputCenter = inputBox
    ? { x: inputBox.x + inputBox.width / 2, y: inputBox.y + inputBox.height / 2 }
    : { x: page.viewportSize()?.width || 1200, y: page.viewportSize()?.height || 800 };
  const scored = candidates
    .map((candidate) => {
      const center = {
        x: candidate.rect.x + candidate.rect.width / 2,
        y: candidate.rect.y + candidate.rect.height / 2
      };
      const distance = Math.hypot(center.x - inputCenter.x, center.y - inputCenter.y);
      const sidebarPenalty = center.x < 220 ? 10000 : 0;
      const tooHighPenalty = inputBox && center.y < inputBox.y - 220 ? 3000 : 0;
      const tinyPenalty = candidate.rect.width < 8 || candidate.rect.height < 8 ? 1000 : 0;
      return { ...candidate, center, score: distance + sidebarPenalty + tooHighPenalty + tinyPenalty };
    })
    .sort((a, b) => a.score - b.score);

  const target = scored[0];
  await page.mouse.click(target.center.x, target.center.y);
  await page.waitForTimeout(800);
  return { clicked: true, reason: "clicked-near-input", target, candidates: scored.slice(0, 8) };
}

async function collectResponseCandidates(page, selectors) {
  const candidates = [];
  for (const selector of selectors || []) {
    const nodes = page.locator(selector);
    const count = await nodes.count().catch(() => 0);
    if (!count) {
      continue;
    }
    const start = Math.max(0, count - 5);
    for (let index = start; index < count; index += 1) {
      const text = (await nodes.nth(index).innerText().catch(() => "")) || "";
      const normalized = text.trim();
      if (!normalized) {
        continue;
      }
      candidates.push({
        selector,
        index,
        text: normalized,
        length: normalized.length
      });
    }
  }
  return candidates;
}

async function anyVisible(page, selectors) {
  for (const selector of selectors || []) {
    const locator = page.locator(selector).first();
    try {
      if (await locator.isVisible({ timeout: 500 }).catch(() => false)) {
        return true;
      }
    } catch (_err) {
      continue;
    }
  }
  return false;
}

async function detectGenerationState(page, providerCfg) {
  const statusCfg = providerCfg.statusSelectors || {};
  const running = await anyVisible(page, statusCfg.running);
  const idle = await anyVisible(page, statusCfg.idle);
  const done = await anyVisible(page, statusCfg.done);
  return {
    running,
    idle,
    done,
    hasSignal: Boolean((statusCfg.running || []).length || (statusCfg.idle || []).length || (statusCfg.done || []).length)
  };
}

function normalizeSwitchValue(value) {
  if (value === true) return "on";
  const normalized = String(value || "").trim().toLowerCase();
  if (!normalized) return "";
  if (["on", "true", "1", "yes"].includes(normalized)) return "on";
  if (["off", "false", "0", "no"].includes(normalized)) return "off";
  return "";
}

async function isLocatorActive(locator) {
  return locator.evaluate((node) => {
    const ariaPressed = node.getAttribute("aria-pressed");
    const ariaChecked = node.getAttribute("aria-checked");
    const dataState = node.getAttribute("data-state");
    const className = String(node.className || "");
    return (
      ariaPressed === "true" ||
      ariaChecked === "true" ||
      dataState === "active" ||
      dataState === "on" ||
      /\b(active|selected|checked|enabled|on)\b/i.test(className)
    );
  }).catch(() => false);
}

async function setMode(page, providerCfg, mode) {
  const labels = providerCfg.modeTextLabels && providerCfg.modeTextLabels[mode];
  if (labels && labels.length) {
    const textResult = await clickExactTextNearInput(page, providerCfg, labels, { requireControl: true });
    if (textResult.clicked) {
      return { changed: true, reason: textResult.reason, target: textResult.target };
    }
  }

  const selectors = (providerCfg.modeSelectors && providerCfg.modeSelectors[mode]) || [];
  if (!selectors.length) {
    return { changed: false, reason: "no-mode-selector-configured" };
  }
  const locator = await findFirst(page, selectors);
  if (!locator) {
    return { changed: false, reason: "mode-control-not-found" };
  }
  await locator.click();
  await page.waitForTimeout(800);
  return { changed: true, reason: "clicked" };
}

async function setFeature(page, providerCfg, featureName, desiredValue) {
  const value = normalizeSwitchValue(desiredValue);
  if (!value) {
    return { changed: false, reason: "not-requested" };
  }
  const featureCfg = (providerCfg.featureSelectors && providerCfg.featureSelectors[featureName]) || {};
  const selectors = featureCfg[value] || featureCfg.toggle || [];
  if (!selectors.length) {
    return { changed: false, reason: "no-feature-selector-configured" };
  }
  const locator = await findFirst(page, selectors);
  if (!locator) {
    return { changed: false, reason: "feature-control-not-found" };
  }
  const active = await isLocatorActive(locator);
  if (value === "on" && active) {
    return { changed: false, reason: "already-on" };
  }
  if (value === "off" && !active) {
    return { changed: false, reason: "already-off" };
  }
  await locator.click();
  await page.waitForTimeout(800);
  return { changed: true, reason: "clicked" };
}

function compileFinalAnswerPatterns(providerCfg) {
  return (providerCfg.finalAnswerStartPatterns || []).map((pattern) => new RegExp(pattern, "im"));
}

function bestTextAfterPrompt(rawText, prompt, finalAnswerPatterns = []) {
  const text = String(rawText || "");
  const normalizedPrompt = String(prompt || "").trim();
  if (!normalizedPrompt) {
    return text.trim();
  }
  const candidates = [];
  let searchFrom = 0;
  while (searchFrom < text.length) {
    const idx = text.indexOf(normalizedPrompt, searchFrom);
    if (idx < 0) {
      break;
    }
    const candidate = text.slice(idx + normalizedPrompt.length).trim();
    if (candidate) {
      candidates.push(candidate);
    }
    searchFrom = idx + normalizedPrompt.length;
  }
  if (!candidates.length) {
    return "";
  }
  const matching = candidates.filter((candidate) => finalAnswerPatterns.some((pattern) => pattern.test(candidate)));
  if (matching.length) {
    return matching[matching.length - 1];
  }
  return candidates[candidates.length - 1];
}

async function fillPrompt(locator, prompt) {
  const tagName = await locator.evaluate((node) => node.tagName.toLowerCase());
  if (tagName === "textarea" || tagName === "input") {
    await locator.fill(prompt);
    return;
  }
  await locator.click();
  await locator.evaluate((node, value) => {
    node.focus();
    node.textContent = "";
    document.execCommand("insertText", false, value);
  }, prompt);
}

async function submitPrompt(page, providerCfg, prompt) {
  const input = await findFirst(page, providerCfg.inputSelectors);
  if (!input) {
    throw new Error("Prompt input not found.");
  }
  await fillPrompt(input, prompt);

  const sendButton = await findFirst(page, providerCfg.sendSelectors);
  if (sendButton) {
    await sendButton.click();
    return;
  }

  await input.press("Enter");
}

async function waitForStableText(page, providerCfg, prompt) {
  const selectors = providerCfg.responseSelectors || [];
  const finalAnswerPatterns = compileFinalAnswerPatterns(providerCfg);
  const deadline = Date.now() + 240000;
  let lastMeaningfulText = "";
  let lastMeaningfulSource = "";
  let stableCount = 0;
  let sawRunning = false;
  let lastCandidates = [];

  while (Date.now() < deadline) {
    const state = await detectGenerationState(page, providerCfg);
    if (state.running) {
      sawRunning = true;
    }

    lastCandidates = await collectResponseCandidates(page, selectors);
    let text = "";
    if (lastCandidates.length) {
      const recent = lastCandidates.slice(-3);
      recent.sort((a, b) => b.length - a.length);
      text = recent[0].text;
    }

    if (!text.trim()) {
      const bodyText = await page.locator("body").innerText().catch(() => "");
      text = tailText(bodyText);
    }

    const normalized = text.trim();
    const bodyText = await page.locator("body").innerText().catch(() => "");
    const afterPrompt = bestTextAfterPrompt(bodyText, prompt, finalAnswerPatterns);
    const observed = afterPrompt || normalized;
    const cleanedObserved = cleanOutput(observed, prompt, providerCfg);
    if (cleanedObserved) {
      if (cleanedObserved === lastMeaningfulText) {
        stableCount += 1;
      } else {
        stableCount = 0;
        lastMeaningfulText = cleanedObserved;
        lastMeaningfulSource = afterPrompt ? "after-prompt" : "response-selector";
      }
    }

    if (cleanedObserved && state.hasSignal && (sawRunning || afterPrompt.length > 80) && (state.idle || state.done) && stableCount >= 1) {
      return { text: cleanedObserved, candidates: lastCandidates, source: afterPrompt ? "after-prompt" : "response-selector" };
    }

    if (cleanedObserved && stableCount >= 2) {
      return { text: cleanedObserved, candidates: lastCandidates, source: afterPrompt ? "after-prompt-stable" : "stable-text" };
    }

    await page.waitForTimeout(1000);
  }

  if (lastMeaningfulText) {
    return {
      text: lastMeaningfulText,
      candidates: lastCandidates,
      source: lastMeaningfulSource === "after-prompt" ? "after-prompt-timeout" : "timeout"
    };
  }
  throw new Error("Timed out waiting for provider output.");
}

function tailText(text) {
  const lines = String(text || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.slice(-80).join("\n");
}

function cleanOutput(rawText, prompt, providerCfg) {
  let text = String(rawText || "").trim();
  const normalizedPrompt = String(prompt || "").trim();
  if (normalizedPrompt) {
    const finalAnswerPatternsForPrompt = compileFinalAnswerPatterns(providerCfg);
    const afterPrompt = bestTextAfterPrompt(text, normalizedPrompt, finalAnswerPatternsForPrompt);
    if (afterPrompt) {
      text = afterPrompt;
    }
  }

  const finalAnswerPatterns = compileFinalAnswerPatterns(providerCfg);
  if (finalAnswerPatterns.length) {
    const lines = text.split(/\r?\n/);
    let finalStart = -1;
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index].trim();
      if (finalAnswerPatterns.some((pattern) => pattern.test(line))) {
        finalStart = index;
      }
    }
    if (finalStart >= 0) {
      text = lines.slice(finalStart).join("\n").trim();
    }
  }

  const answerStopPatterns = (providerCfg.answerStopPatterns || []).map((pattern) => new RegExp(pattern, "i"));
  if (answerStopPatterns.length) {
    const lines = text.split(/\r?\n/);
    const stopIndex = lines.findIndex((line) => answerStopPatterns.some((pattern) => pattern.test(line.trim())));
    if (stopIndex >= 0) {
      text = lines.slice(0, stopIndex).join("\n").trim();
    }
  }

  const noisePatterns = (providerCfg.noisePatterns || []).map((pattern) => new RegExp(pattern, "i"));
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !noisePatterns.some((pattern) => pattern.test(line)));

  return lines.join("\n").trim();
}

function fallbackOutputFromBodyTail(bodyTail, prompt, providerCfg) {
  return cleanOutput(bodyTail, prompt, providerCfg);
}

function saveRun(payload) {
  ensureDir(OUTPUT_DIR);
  const id = timestampId();
  const filePath = path.join(OUTPUT_DIR, `${id}-${payload.provider}-${payload.mode}.json`);
  fs.writeFileSync(
    filePath,
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        ...payload
      },
      null,
      2
    ),
    "utf8"
  );
  return filePath;
}

async function runCommand(args) {
  const configPath = args.config ? resolveCliPath(String(args.config)) : DEFAULT_CONFIG_PATH;
  const config = loadConfig(configPath);
  const provider = String(args.provider || "");
  if (!provider) {
    throw new Error("Missing --provider.");
  }
  const providerCfg = config.providers[provider];
  if (!providerCfg) {
    throw new Error(`Unknown provider: ${provider}`);
  }

  const mode = String(args.mode || providerCfg.defaultMode || "default");
  const prompt = readPrompt(args);
  const runtime = await createBrowser(config);

  try {
    const { page, reused, duplicateCount, forcedNewSession, isolatedPage } = await resolvePage(runtime, providerCfg, args);
    runtime.page = page;
    await runtime.page.waitForTimeout(1500);
    const switchSessionResult = await switchSession(runtime.page, args["session-title"]);
    const newSessionResult = forcedNewSession ? await prepareNewSession(runtime.page, providerCfg) : { clicked: false, reason: "not-requested" };
    const modeResult = await setMode(runtime.page, providerCfg, mode);
    const thinkingResult = await setFeature(runtime.page, providerCfg, "thinking", args.thinking);
    const searchResult = await setFeature(runtime.page, providerCfg, "search", args.search);
    await submitPrompt(runtime.page, providerCfg, prompt);
    const waitResult = await waitForStableText(runtime.page, providerCfg, prompt);
    const rawOutput = waitResult.text;
    const output = cleanOutput(rawOutput, prompt, providerCfg);
    const diagnostics = {
      pageTitle: await runtime.page.title().catch(() => ""),
      pageUrl: runtime.page.url(),
      responseCandidates: waitResult.candidates || [],
      responseSource: waitResult.source || "",
      bodyTail: tailText(await runtime.page.locator("body").innerText().catch(() => ""))
    };
    const fallbackOutput = fallbackOutputFromBodyTail(diagnostics.bodyTail, prompt, providerCfg);
    const finalOutput = output || fallbackOutput;
    const saved = saveRun({
      provider,
      mode,
      prompt,
      output: finalOutput,
      rawOutput,
      reusedSession: reused,
      duplicateCount,
      forcedNewSession,
      isolatedPage,
      switchSessionResult,
      newSessionResult,
      modeResult,
      thinkingResult,
      searchResult,
      diagnostics
    });
    console.log(
      JSON.stringify(
        {
          ok: true,
          provider,
          mode,
          reusedSession: reused,
          duplicateCount,
          forcedNewSession,
          isolatedPage,
          switchSessionResult,
          newSessionResult,
          modeResult,
          thinkingResult,
          searchResult,
          output: finalOutput,
          rawOutput,
          saved
        },
        null,
        2
      )
    );
    exitButLeaveBrowserOpen(args);
  } finally {
    if (shouldCloseAfterRun(args)) {
      await runtime.close();
    }
  }
}

async function openCommand(args) {
  const configPath = args.config ? resolveCliPath(String(args.config)) : DEFAULT_CONFIG_PATH;
  const config = loadConfig(configPath);
  const provider = String(args.provider || "");
  if (!provider) {
    throw new Error("Missing --provider.");
  }
  const providerCfg = config.providers[provider];
  if (!providerCfg) {
    throw new Error(`Unknown provider: ${provider}`);
  }
  const runtime = await createBrowser(config);
  const { page, reused, isolatedPage } = await resolvePage(runtime, providerCfg, args);
  runtime.page = page;
  console.log(
    JSON.stringify(
      {
        ok: true,
        provider,
        url: runtime.page.url(),
        reusedSession: reused,
        isolatedPage,
        note: "Browser opened. Log in manually if needed. Close the browser when done."
      },
      null,
      2
    )
  );
  console.log("Press Ctrl+C after login or setup is complete.");
  await new Promise((resolve) => {
    const done = async () => {
      process.off("SIGINT", done);
      process.off("SIGTERM", done);
      try {
        await runtime.close();
      } finally {
        resolve();
      }
    };
    process.on("SIGINT", done);
    process.on("SIGTERM", done);
  });
}

async function inspectCommand(args) {
  const configPath = args.config ? resolveCliPath(String(args.config)) : DEFAULT_CONFIG_PATH;
  const config = loadConfig(configPath);
  const provider = String(args.provider || "");
  if (!provider) {
    throw new Error("Missing --provider.");
  }
  const providerCfg = config.providers[provider];
  if (!providerCfg) {
    throw new Error(`Unknown provider: ${provider}`);
  }
  const runtime = await createBrowser(config);
  try {
    const { page, reused, duplicateCount, isolatedPage } = await resolvePage(runtime, providerCfg, args);
    runtime.page = page;
    await runtime.page.waitForTimeout(2000);
    const snapshot = await runtime.page.evaluate(() => {
      const textOf = (node) => (node.innerText || node.textContent || "").trim().replace(/\s+/g, " ");
      const labels = ["快速模式", "专家模式", "深度思考", "智能搜索", "联网搜索", "开启新对话", "新对话"];
      const labeledElements = Array.from(document.querySelectorAll("body *"))
        .map((node, index) => {
          const text = textOf(node);
          if (!labels.some((label) => text === label || text.includes(label))) {
            return null;
          }
          const rect = node.getBoundingClientRect();
          const style = window.getComputedStyle(node);
          if (!rect.width || !rect.height || style.visibility === "hidden" || style.display === "none") {
            return null;
          }
          const parent = node.parentElement;
          return {
            index,
            tag: node.tagName.toLowerCase(),
            text,
            role: node.getAttribute("role") || "",
            ariaLabel: node.getAttribute("aria-label") || "",
            ariaPressed: node.getAttribute("aria-pressed") || "",
            ariaChecked: node.getAttribute("aria-checked") || "",
            dataState: node.getAttribute("data-state") || "",
            className: String(node.className || "").slice(0, 180),
            parentClassName: parent ? String(parent.className || "").slice(0, 180) : "",
            rect: {
              x: Math.round(rect.x),
              y: Math.round(rect.y),
              width: Math.round(rect.width),
              height: Math.round(rect.height)
            }
          };
        })
        .filter(Boolean)
        .slice(-180);
      const buttons = Array.from(document.querySelectorAll("button,[role='button']"))
        .map((node, index) => ({
          index,
          text: textOf(node),
          ariaLabel: node.getAttribute("aria-label") || "",
          ariaPressed: node.getAttribute("aria-pressed") || "",
          dataState: node.getAttribute("data-state") || "",
          className: String(node.className || "").slice(0, 180)
        }))
        .filter((item) => item.text || item.ariaLabel)
        .slice(-80);
      const bodyLines = textOf(document.body).split(/\s{2,}|[\r\n]+/).filter(Boolean).slice(-120);
      return {
        title: document.title,
        url: location.href,
        buttons,
        labeledElements,
        bodyTail: bodyLines
      };
    });
    console.log(JSON.stringify({ ok: true, provider, reusedSession: reused, duplicateCount, isolatedPage, snapshot }, null, 2));
    exitButLeaveBrowserOpen(args);
  } finally {
    if (shouldCloseAfterRun(args)) {
      await runtime.close();
    }
  }
}

async function doctorCommand(args) {
  const configPath = args.config ? resolveCliPath(String(args.config)) : DEFAULT_CONFIG_PATH;
  const config = loadConfig(configPath);
  const checks = {
    configPath,
    executablePath: config.browser.executablePath,
    executableExists: config.browser.executablePath ? fs.existsSync(config.browser.executablePath) : false,
    userDataDir: config.browser.userDataDir,
    mode: config.browser.mode,
    providers: Object.keys(config.providers)
  };
  console.log(JSON.stringify(checks, null, 2));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const command = args._[0];
  if (!command || command === "help" || args.help) {
    usage();
    return;
  }

  if (command === "run") {
    await runCommand(args);
    return;
  }
  if (command === "open") {
    await openCommand(args);
    return;
  }
  if (command === "inspect") {
    await inspectCommand(args);
    return;
  }
  if (command === "doctor") {
    await doctorCommand(args);
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

main().catch((error) => {
  console.error(
    JSON.stringify(
      {
        ok: false,
        error: error.message
      },
      null,
      2
    )
  );
  process.exit(1);
});
