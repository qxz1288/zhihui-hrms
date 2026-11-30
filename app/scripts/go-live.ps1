# 智汇人事 · 切换正式模式
# 用法（在 app 目录）：
#   powershell -ExecutionPolicy Bypass -File .\scripts\go-live.ps1
#
# 作用：把 .env 里的 AUTH_DEV_MODE 改为 0，之后验证码只通过邮件发送，
# 页面与接口都不再返回验证码。不会读取或打印授权码。

$ErrorActionPreference = 'Stop'
$appDir = Split-Path -Parent $PSScriptRoot
$envPath = Join-Path $appDir '.env'

if (-not (Test-Path -LiteralPath $envPath)) {
  Write-Host '.env 不存在，请先运行 setup-mail.ps1。' -ForegroundColor Red
  exit 1
}

$text = [System.IO.File]::ReadAllText($envPath)
if ($text -match 'AUTH_DEV_MODE=0') {
  Write-Host '当前已经是正式模式（AUTH_DEV_MODE=0），无需修改。' -ForegroundColor Yellow
  exit 0
}

$text = $text -replace 'AUTH_DEV_MODE=1', 'AUTH_DEV_MODE=0'
[System.IO.File]::WriteAllText($envPath, $text, (New-Object System.Text.UTF8Encoding($false)))

Write-Host ''
Write-Host '已切换为正式模式：' -ForegroundColor Green
Write-Host '  · 验证码只发送到邮箱，页面不再显示' -ForegroundColor Gray
Write-Host '  · 邮箱发送失败时登录会直接报错，不再回退到演示码' -ForegroundColor Gray
Write-Host ''
Write-Host '回到对话告诉我「已切正式」，我会重启服务并做最后验证。' -ForegroundColor Cyan
