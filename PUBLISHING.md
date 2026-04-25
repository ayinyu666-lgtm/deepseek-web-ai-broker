# 发布检查清单

这个文件是给维护者看的，不是给最终用户看的。

## 建议仓库名

- `deepseek-web-ai-broker`

## 建议 GitHub 页面文案

仓库简介 description 可直接用：

`Visible-browser DeepSeek automation broker built on Playwright + CDP for session-based high-context offload workflows.`

建议 topics：

- `deepseek`
- `playwright`
- `browser-automation`
- `cdp`
- `prompt-automation`
- `wsl`
- `session-reuse`

## 发布前必须检查

1. `README.md`、`README.zh-CN.md`、`README.en.md` 已更新
2. `LICENSE` 已存在，且 `package.json` 的 `license` 字段与之匹配
3. `web-ai-broker.config.example.json` 不包含个人路径
4. `.gitignore` 已忽略：
   - `node_modules/`
   - `.web-ai-broker/`
   - `web-ai-broker.config.json`
   - 日志文件
5. 没有把以下内容打进仓库：
   - 真实登录态 profile
   - 运行日志
   - 私有 prompt
   - 私有分析稿
   - 账号信息
   - Token
6. `npm install` 后可通过：

```powershell
node --check .\web-ai-broker.js
powershell -NoProfile -Command "[void][scriptblock]::Create((Get-Content -Raw .\deepseek-batch-run.ps1)); 'OK'"
```

## GitHub 发布步骤

```powershell
git init
git add -A
git commit -m "feat: initial public release"
```

第一次提交前，先确认公开身份：

```powershell
git config user.name
git config user.email
```

如果你不想把个人邮箱带进公开提交记录，先改成你准备用于公开仓库的身份，或者使用 GitHub 的 no-reply 邮箱。

如果你使用 `gh`：

```powershell
gh repo create deepseek-web-ai-broker --public --source . --remote origin --push
```

如果你手动建仓库：

```powershell
git remote add origin https://github.com/<your-name>/deepseek-web-ai-broker.git
git branch -M main
git push -u origin main
```

## 发布后建议

- 在仓库首页截图展示：
  - `doctor` 输出
  - 打开 DeepSeek 页面
  - 使用 `--session-title` 切固定会话
  - 2 路批处理示例
- 如果后续支持更多 provider，再单独开版本，不要在当前 README 里提前宣称“已支持”
