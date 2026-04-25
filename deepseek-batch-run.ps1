<#
.SYNOPSIS
DeepSeek 2 路并发批处理启动器。

.DESCRIPTION
固定调用同目录下的 web-ai-broker.js。
- 默认 provider: deepseek
- 默认 thinking: on
- 并发时每一路自动加 --isolated-page
- 每一路把最终文本结果写入单独文件

.EXAMPLE
.\deepseek-batch-run.ps1 .\prompt-a.txt .\prompt-b.txt -Mode1 expert -Mode2 fast

.EXAMPLE
.\deepseek-batch-run.ps1 .\p1.txt .\p2.txt -OutputDir .\batch-results\demo
#>
[CmdletBinding()]
param(
  [Parameter(Position = 0)]
  [string]$PromptFile1,

  [Parameter(Position = 1)]
  [string]$PromptFile2,

  [ValidateSet("expert", "fast")]
  [string]$Mode1 = "fast",

  [ValidateSet("expert", "fast")]
  [string]$Mode2 = "fast",

  [ValidateSet("on", "off")]
  [string]$Thinking = "on",

  [ValidateSet("on", "off")]
  [string]$Search,

  [string]$OutputDir,
  [string]$OutputFile1,
  [string]$OutputFile2,

  [string]$Provider = "deepseek",
  [string]$ConfigPath,
  [string]$NodeExe
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

function Get-UsageText {
  return @"
用法：
  .\deepseek-batch-run.ps1 <prompt1> <prompt2> [-Mode1 expert|fast] [-Mode2 expert|fast]

示例：
  .\deepseek-batch-run.ps1 .\prompt-a.txt .\prompt-b.txt -Mode1 expert -Mode2 fast
"@
}

function Resolve-AbsolutePath {
  param(
    [Parameter(Mandatory = $true)]
    [string]$PathValue
  )

  if ([System.IO.Path]::IsPathRooted($PathValue)) {
    return [System.IO.Path]::GetFullPath($PathValue)
  }

  return [System.IO.Path]::GetFullPath((Join-Path -Path (Get-Location).Path -ChildPath $PathValue))
}

function Resolve-ExistingFile {
  param(
    [Parameter(Mandatory = $true)]
    [string]$PathValue,

    [Parameter(Mandatory = $true)]
    [string]$Label
  )

  if ([string]::IsNullOrWhiteSpace($PathValue)) {
    throw "$Label 不能为空。`n$(Get-UsageText)"
  }

  $fullPath = Resolve-AbsolutePath -PathValue $PathValue
  if (-not (Test-Path -LiteralPath $fullPath -PathType Leaf)) {
    throw "$Label 不存在：$fullPath"
  }

  return $fullPath
}

function Resolve-TargetFilePath {
  param(
    [string]$ExplicitPath,
    [string]$BaseDir,
    [Parameter(Mandatory = $true)]
    [string]$DefaultFileName
  )

  if (-not [string]::IsNullOrWhiteSpace($ExplicitPath)) {
    return Resolve-AbsolutePath -PathValue $ExplicitPath
  }

  return [System.IO.Path]::GetFullPath((Join-Path -Path $BaseDir -ChildPath $DefaultFileName))
}

function Resolve-NodeRuntime {
  param(
    [string]$RequestedNodeExe
  )

  $localAppData = [Environment]::GetFolderPath("LocalApplicationData")
  $runtimeNodeExe = Join-Path $localAppData "codex-runtimes\\codex-primary-runtime\\dependencies\\node\\bin\\node.exe"
  $runtimeNodeModules = Join-Path $localAppData "codex-runtimes\\codex-primary-runtime\\dependencies\\node\\node_modules"
  $projectNodeModules = Join-Path $PSScriptRoot "node_modules"

  $candidateExe = $null
  if (-not [string]::IsNullOrWhiteSpace($RequestedNodeExe)) {
    $candidateExe = Resolve-ExistingFile -PathValue $RequestedNodeExe -Label "Node 可执行文件"
  } else {
    $nodeCmd = Get-Command node -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($null -ne $nodeCmd) {
      $candidateExe = $nodeCmd.Source
    } elseif (Test-Path -LiteralPath $runtimeNodeExe -PathType Leaf) {
      $candidateExe = $runtimeNodeExe
    }
  }

  if ([string]::IsNullOrWhiteSpace($candidateExe)) {
    throw "找不到可用的 Node 运行时。可手动传入 -NodeExe，或确认 codex runtime Node 已安装。"
  }

  $nodePathValue = $env:NODE_PATH
  if ([string]::IsNullOrWhiteSpace($nodePathValue) -and (Test-Path -LiteralPath $projectNodeModules -PathType Container)) {
    $nodePathValue = $projectNodeModules
  }
  if ([string]::IsNullOrWhiteSpace($nodePathValue) -and (Test-Path -LiteralPath $runtimeNodeModules -PathType Container)) {
    $nodePathValue = $runtimeNodeModules
  }

  return [PSCustomObject]@{
    NodeExe   = $candidateExe
    NodePath  = $nodePathValue
  }
}

function New-BatchOutputRoot {
  param(
    [string]$RequestedOutputDir
  )

  if (-not [string]::IsNullOrWhiteSpace($RequestedOutputDir)) {
    $resolved = Resolve-AbsolutePath -PathValue $RequestedOutputDir
    [System.IO.Directory]::CreateDirectory($resolved) | Out-Null
    return $resolved
  }

  $timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
  $defaultDir = Join-Path -Path $PSScriptRoot -ChildPath ".web-ai-broker\batch-runs\$timestamp"
  $resolvedDefault = [System.IO.Path]::GetFullPath($defaultDir)
  [System.IO.Directory]::CreateDirectory($resolvedDefault) | Out-Null
  return $resolvedDefault
}

function New-LaneSpec {
  param(
    [int]$Index,
    [string]$PromptPath,
    [string]$Mode,
    [string]$OutputPath
  )

  return [PSCustomObject]@{
    Index          = $Index
    Name           = "第$Index 路"
    PromptPath     = $PromptPath
    Mode           = $Mode
    OutputPath     = $OutputPath
    OutputText     = ""
    BrokerSaved    = ""
    ExitCode       = $null
    Stdout         = ""
    Stderr         = ""
    Process        = $null
    StdoutTask     = $null
    StderrTask     = $null
  }
}

function Parse-BrokerJson {
  param(
    [Parameter(Mandatory = $true)]
    [string]$StdoutText,

    [Parameter(Mandatory = $true)]
    [string]$LaneName
  )

  $trimmed = $StdoutText.Trim()
  if ([string]::IsNullOrWhiteSpace($trimmed)) {
    throw "$LaneName 没有返回任何标准输出，无法解析 broker 结果。"
  }

  try {
    return $trimmed | ConvertFrom-Json -ErrorAction Stop
  } catch {
    $snippet = $trimmed
    if ($snippet.Length -gt 500) {
      $snippet = $snippet.Substring(0, 500) + "..."
    }
    throw "$LaneName 返回内容不是有效 JSON。输出片段：$snippet"
  }
}

function Format-ProcessArgument {
  param(
    [AllowEmptyString()]
    [string]$Value
  )

  if ($null -eq $Value) {
    return '""'
  }

  if ($Value -notmatch '[\s"]') {
    return $Value
  }

  return '"' + ($Value -replace '"', '\"') + '"'
}

function Start-BrokerLane {
  param(
    [Parameter(Mandatory = $true)]
    [pscustomobject]$Lane,

    [Parameter(Mandatory = $true)]
    [string]$NodeExePath,

    [string]$NodePathValue,

    [Parameter(Mandatory = $true)]
    [string]$BrokerScriptPath,

    [string]$ResolvedConfigPath,

    [Parameter(Mandatory = $true)]
    [string]$ProviderName,

    [Parameter(Mandatory = $true)]
    [string]$ThinkingValue,

    [string]$SearchValue
  )

  $startInfo = [System.Diagnostics.ProcessStartInfo]::new()
  $startInfo.FileName = $NodeExePath
  $startInfo.WorkingDirectory = $PSScriptRoot
  $startInfo.UseShellExecute = $false
  $startInfo.CreateNoWindow = $true
  $startInfo.RedirectStandardOutput = $true
  $startInfo.RedirectStandardError = $true

  $arguments = [System.Collections.Generic.List[string]]::new()
  $arguments.Add($BrokerScriptPath)
  $arguments.Add("run")
  if (-not [string]::IsNullOrWhiteSpace($ResolvedConfigPath)) {
    $arguments.Add("--config")
    $arguments.Add($ResolvedConfigPath)
  }
  $arguments.Add("--provider")
  $arguments.Add($ProviderName)
  $arguments.Add("--isolated-page")
  $arguments.Add("--thinking")
  $arguments.Add($ThinkingValue)
  $arguments.Add("--mode")
  $arguments.Add($Lane.Mode)
  if (-not [string]::IsNullOrWhiteSpace($SearchValue)) {
    $arguments.Add("--search")
    $arguments.Add($SearchValue)
  }
  $arguments.Add("--prompt-file")
  $arguments.Add($Lane.PromptPath)

  $startInfo.Arguments = (($arguments | ForEach-Object { Format-ProcessArgument -Value $_ }) -join " ")

  if (-not [string]::IsNullOrWhiteSpace($NodePathValue)) {
    $startInfo.Environment["NODE_PATH"] = $NodePathValue
  }

  try {
    $process = [System.Diagnostics.Process]::Start($startInfo)
  } catch {
    throw "$($Lane.Name) 启动子进程失败：$($_.Exception.Message)"
  }

  $Lane.Process = $process
  $Lane.StdoutTask = $process.StandardOutput.ReadToEndAsync()
  $Lane.StderrTask = $process.StandardError.ReadToEndAsync()
}

if ([string]::IsNullOrWhiteSpace($PromptFile1) -or [string]::IsNullOrWhiteSpace($PromptFile2)) {
  throw "必须提供 2 个 prompt 文件路径。`n$(Get-UsageText)"
}

if ($PSBoundParameters.ContainsKey("PromptFile3")) {
  throw "当前已限制最多 2 路并发，不接受第 3 个 prompt 文件。"
}

$brokerScriptPath = Resolve-ExistingFile -PathValue (Join-Path -Path $PSScriptRoot -ChildPath "web-ai-broker.js") -Label "web-ai-broker.js"
$runtime = Resolve-NodeRuntime -RequestedNodeExe $NodeExe
$resolvedConfigPath = $null
if (-not [string]::IsNullOrWhiteSpace($ConfigPath)) {
  $resolvedConfigPath = Resolve-ExistingFile -PathValue $ConfigPath -Label "配置文件"
}

$resolvedPrompt1 = Resolve-ExistingFile -PathValue $PromptFile1 -Label "第 1 个 prompt 文件"
$resolvedPrompt2 = Resolve-ExistingFile -PathValue $PromptFile2 -Label "第 2 个 prompt 文件"

$batchOutputRoot = New-BatchOutputRoot -RequestedOutputDir $OutputDir

$lanes = [System.Collections.Generic.List[object]]::new()
$lane1Output = Resolve-TargetFilePath -ExplicitPath $OutputFile1 -BaseDir $batchOutputRoot -DefaultFileName "lane1-$Mode1.txt"
$lane2Output = Resolve-TargetFilePath -ExplicitPath $OutputFile2 -BaseDir $batchOutputRoot -DefaultFileName "lane2-$Mode2.txt"
$lanes.Add((New-LaneSpec -Index 1 -PromptPath $resolvedPrompt1 -Mode $Mode1 -OutputPath $lane1Output))
$lanes.Add((New-LaneSpec -Index 2 -PromptPath $resolvedPrompt2 -Mode $Mode2 -OutputPath $lane2Output))

foreach ($lane in $lanes) {
  $outputParent = Split-Path -Parent $lane.OutputPath
  if (-not [string]::IsNullOrWhiteSpace($outputParent)) {
    [System.IO.Directory]::CreateDirectory($outputParent) | Out-Null
  }
}

foreach ($lane in $lanes) {
  Start-BrokerLane `
    -Lane $lane `
    -NodeExePath $runtime.NodeExe `
    -NodePathValue $runtime.NodePath `
    -BrokerScriptPath $brokerScriptPath `
    -ResolvedConfigPath $resolvedConfigPath `
    -ProviderName $Provider `
    -ThinkingValue $Thinking `
    -SearchValue $Search
}

$errors = [System.Collections.Generic.List[string]]::new()

foreach ($lane in $lanes) {
  $lane.Process.WaitForExit()
  $lane.ExitCode = $lane.Process.ExitCode
  $lane.Stdout = $lane.StdoutTask.GetAwaiter().GetResult()
  $lane.Stderr = $lane.StderrTask.GetAwaiter().GetResult()

  if ($lane.ExitCode -ne 0) {
    $stderrText = $lane.Stderr.Trim()
    if ([string]::IsNullOrWhiteSpace($stderrText)) {
      $stderrText = "无标准错误输出。"
    }
    $errors.Add("$($lane.Name) 执行失败，退出码 $($lane.ExitCode)。`nPrompt: $($lane.PromptPath)`n错误输出：$stderrText")
    continue
  }

  try {
    $payload = Parse-BrokerJson -StdoutText $lane.Stdout -LaneName $lane.Name
  } catch {
    $errors.Add($_.Exception.Message)
    continue
  }

  if (-not $payload.ok) {
    $message = [string]$payload.error
    if ([string]::IsNullOrWhiteSpace($message)) {
      $message = "broker 返回 ok=false，但没有给出 error 字段。"
    }
    $errors.Add("$($lane.Name) broker 执行失败：$message")
    continue
  }

  $lane.OutputText = [string]$payload.output
  $lane.BrokerSaved = [string]$payload.saved
  [System.IO.File]::WriteAllText($lane.OutputPath, $lane.OutputText, [System.Text.Encoding]::UTF8)
}

if ($errors.Count -gt 0) {
  $message = ($errors -join "`n`n")
  throw "并发批处理未全部成功。`n$message"
}

$summary = foreach ($lane in $lanes) {
  [PSCustomObject]@{
    lane       = $lane.Index
    mode       = $lane.Mode
    promptFile = $lane.PromptPath
    resultFile = $lane.OutputPath
    brokerJson = $lane.BrokerSaved
  }
}

$summary | Format-Table -AutoSize | Out-String | Write-Output
