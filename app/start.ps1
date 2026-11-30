# 启动智汇人事服务（启动后与本窗口无关，关闭窗口不影响服务）
# 用法：右键“使用 PowerShell 运行”，或在终端执行  .\start.ps1

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

$port = 5180
$busy = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
if ($busy) {
  $pid0 = ($busy | Select-Object -First 1).OwningProcess
  $proc = Get-Process -Id $pid0 -ErrorAction SilentlyContinue
  Write-Host "端口 $port 已被占用（PID $pid0 / $($proc.ProcessName)）。" -ForegroundColor Yellow
  Write-Host "如需重启，先运行 .\stop.ps1，再运行本脚本。" -ForegroundColor Yellow
  exit 1
}

if (-not (Test-Path 'data')) { New-Item -ItemType Directory -Path 'data' | Out-Null }

$node = (Get-Command node).Source
$proc = Start-Process -FilePath $node `
  -ArgumentList 'server/index.js' `
  -WorkingDirectory $root `
  -WindowStyle Hidden `
  -RedirectStandardOutput (Join-Path $root 'data\server.out.log') `
  -RedirectStandardError (Join-Path $root 'data\server.err.log') `
  -PassThru

Start-Sleep -Seconds 2

$ok = $false
try {
  $meta = Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/meta" -TimeoutSec 5
  $ok = [bool]$meta.ok
} catch { $ok = $false }

if ($ok) {
  Write-Host "智汇人事已启动：http://127.0.0.1:$port/login" -ForegroundColor Green
  Write-Host "进程 PID $($proc.Id)；日志 data\server.out.log、data\server.err.log"
  Write-Host "演示账号：chen / manager / hr / admin / gm，密码 Admin@123（admin、gm 另需二级密码 Ops@2026）"
} else {
  Write-Host "启动失败，请查看 data\server.err.log" -ForegroundColor Red
  exit 1
}