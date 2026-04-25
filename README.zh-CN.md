# DeepSeek 网页自动化工具

这是一个把 DeepSeek 网页版包装成可被 agent 调用的可见浏览器外包工具。它不是 API 封装，而是直接打开真实的 Edge 浏览器，保留正常登录态，帮 Codex、OpenClaw 或其他脚本化工作流切会话、切模式、提交 prompt、等待回答，然后把最后的文字结果回传出来。

如果你本来就在网页里用 DeepSeek，只是嫌重复操作太多，这个项目就是在解决这个问题。

## 适用场景

- 长文档先读一轮，再回收压缩结果
- 一批文件先筛一遍，决定后面哪些值得继续看
- 想保留几个固定会话，分别拿来做分析、复核、联网搜索
- 浏览器必须可见，登录必须手动，过程也希望自己能看着
- 浏览器在 Windows，调用方在 WSL，这类混合使用场景

## 它现在能做什么

- 打开 DeepSeek 页面
- 新建会话 / 复用当前会话 / 按标题切旧会话
- 切换专家模式 / 快速模式
- 切换深度思考 / 智能搜索
- 自动提交 prompt
- 等待回答稳定后提取最终文本
- 2 路并发批处理

## 先知道的限制

- 当前自动化目标只支持 `deepseek`
- 第一次登录仍需要人工完成
- 网页改版后，选择器可能需要调整
- 当前主流程只抓文字结果，不做图片结果理解
- 这个项目就是按 2 路并发设计的，不打算往 3 路以上扩

## 目录结构

- `web-ai-broker.js`：主脚本
- `deepseek-batch-run.ps1`：Windows 2 路并发批处理脚本
- `web-ai-broker.config.example.json`：配置模板
- `web-ai-broker.mock.config.example.json`：本地 mock 配置模板
- `prompt.example.txt`：最小 prompt 模板
- `mock-web-ai-server.js` / `mock-web-ai.html`：本地 mock 页面
- `PUBLISHING.md`：通用发布说明

## 环境要求

- Windows 10/11
- Node.js 18 或更高
- Microsoft Edge
- 一个可正常登录的 DeepSeek 网页账号

## 用起来大概是什么流程

1. 安装依赖，复制配置模板
2. 先打开一次 DeepSeek，手动登录
3. 后面用 `run` 命令提交 prompt
4. 如果你有固定用途的会话，可以直接按标题切过去复用
5. 需要同时处理两份材料时，用批处理脚本开 2 路

## 安装步骤

1. 安装 Node.js。
2. 进入项目目录后执行：

```powershell
npm install
```

3. 复制配置模板：

```powershell
Copy-Item .\web-ai-broker.config.example.json .\web-ai-broker.config.json
```

4. 按你的机器实际情况修改 `web-ai-broker.config.json`：

- `browser.executablePath`：Edge 可执行文件路径
- `browser.userDataDir`：专用自动化浏览器 profile 目录
- `browser.cdpUrl`：默认 `http://127.0.0.1:9222`
- `browser.remoteDebuggingPort`：默认 `9222`

5. 先做自检：

```powershell
npm run doctor
```

如果这一步能过，通常说明路径和浏览器启动配置没大问题。

## 首次使用

先打开浏览器并手动登录：

```powershell
npm run open:deepseek
```

登录完成后，按 `Ctrl + C` 结束保持过程即可。

## 常用命令

自检：

```powershell
node .\web-ai-broker.js doctor --config .\web-ai-broker.config.json
```

打开 DeepSeek：

```powershell
node .\web-ai-broker.js open --config .\web-ai-broker.config.json --provider deepseek
```

新会话提交任务：

```powershell
node .\web-ai-broker.js run --config .\web-ai-broker.config.json --provider deepseek --new-session --mode expert --thinking on --search off --prompt-file .\prompt.example.txt
```

复用当前会话：

```powershell
node .\web-ai-broker.js run --config .\web-ai-broker.config.json --provider deepseek --reuse-session --prompt-file .\prompt.example.txt
```

按标题切换旧会话：

```powershell
node .\web-ai-broker.js run --config .\web-ai-broker.config.json --provider deepseek --session-title "【DS-PRO-01】深度分析" --prompt-file .\prompt.example.txt
```

如果你只是第一次试，建议先跑两步：

1. `npm run open:deepseek`
2. 登录完成后，再跑一个最短的 `run` 命令确认链路是通的：

```powershell
node .\web-ai-broker.js run --config .\web-ai-broker.config.json --provider deepseek --reuse-session --prompt "hello"
```

## 固定会话池建议

建议长期保留并置顶这 5 个标题：

- `【DS-PRO-01】深度分析`
- `【DS-PRO-02】审核验收`
- `【DS-PRO-03】联网搜索`
- `【DS-FLASH-01】快速提取`
- `【DS-FLASH-02】批量摘要`

这些标题只是示例，不是硬性要求。你完全可以按自己的习惯改名，只要你后面调用时传的是实际保存下来的标题。

推荐用法：

- `【DS-PRO-01】深度分析`：复杂分析、长推理、方案拆解
- `【DS-PRO-02】审核验收`：复核、挑错、验收
- `【DS-PRO-03】联网搜索`：当前事实、公开资料、来源发现；通常配合 `search on`
- `【DS-FLASH-01】快速提取`：轻量抽取、初筛
- `【DS-FLASH-02】批量摘要`：批量压缩、常规归纳

## 2 路并发批处理

```powershell
.\deepseek-batch-run.ps1 .\prompt-a.txt .\prompt-b.txt -Mode1 expert -Mode2 fast
```

特点：

- 自动给每一路加 `--isolated-page`
- 默认 `thinking on`
- 每一路结果单独输出
- 最多只接受 2 路

这部分更像“省手工”的小工具，而不是调度系统。

## WSL 如何接 Windows

最简单的公开方案不是把整个浏览器链搬进 WSL，而是：

1. 浏览器和 `web-ai-broker.js` 跑在 Windows
2. WSL 侧如果需要调用，就把 prompt 放到 Windows 可访问路径，或者由一个小包装脚本先复制到 `/mnt/c/...`
3. 然后从 WSL 调用 Windows 的 Node 与这个仓库里的 `web-ai-broker.js`

实操建议：

- 仓库直接放在 Windows 盘
- WSL 通过 `/mnt/c/...` 或 `/mnt/e/...` 访问这个仓库
- 如果 WSL 看不到 Windows 的 `127.0.0.1:9222`，优先检查浏览器是否真的用该端口启动
- 个别环境若 `127.0.0.1` 不通，再改用 Windows 主机 IP 或额外端口转发

## 脱敏与发布注意事项

- 不要把你自己的 `web-ai-broker.config.json` 提交到公开仓库
- 不要提交 `.web-ai-broker/` 运行目录
- 不要提交登录态 profile
- 不要把本机用户名、私有路径、账号信息、Token 写进 README 或配置模板

## 当前状态

- 这是从真实日常工作流里整理出来的公开版
- 现在的选择器和流程是按当前 DeepSeek 网页版整理的
- 以后如果网页结构有变化，通常只需要小修选择器，不一定要大改

## 许可证

当前发布版已经补成 [MIT License](./LICENSE)。

它的实际含义可以简单理解为：

- 别人可以使用、修改、分发这份代码
- 但必须保留原许可证文本
- 作者不对使用后果承担担保责任

## 建议的发布前检查

1. 确认 `README.zh-CN.md`、`README.en.md` 都可读
2. 确认示例配置不含个人路径
3. 确认 `npm install` 后可 `node --check .\web-ai-broker.js`
4. 确认 `deepseek-batch-run.ps1` 不依赖你个人的 Codex 运行时路径才能工作
5. 确认没有把 `.web-ai-broker`、日志、真实配置一起打包
