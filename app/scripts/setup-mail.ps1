# 智汇人事 · 邮箱通道一键配置
# 用法（在 app 目录）：
#   powershell -ExecutionPolicy Bypass -File .\scripts\setup-mail.ps1
#
# 说明：安全策略不允许助手直接读写 .env，此脚本由你在本机运行；
# 授权码只在本机输入并写入 .env，不会出现在聊天或日志中。

$ErrorActionPreference = 'Stop'
$appDir = Split-Path -Parent $PSScriptRoot
Set-Location $appDir

Write-Host ''
Write-Host '  智汇人事 · 邮箱通道配置' -ForegroundColor Cyan
Write-Host '  ----------------------------------------' -ForegroundColor DarkGray

$email = Read-Host 'QQ 邮箱地址（直接回车使用 3696957322@qq.com）'
if ([string]::IsNullOrWhiteSpace($email)) { $email = '3696957322@qq.com' }
$email = $email.Trim()

$secure = Read-Host '粘贴 16 位 SMTP 授权码（输入不回显）' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $code = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}
if ([string]::IsNullOrWhiteSpace($code)) {
  Write-Host '授权码为空，已取消。' -ForegroundColor Red
  exit 1
}

$envPath = Join-Path $appDir '.env'
if (Test-Path -LiteralPath $envPath) {
  $answer = Read-Host '.env 已存在，是否覆盖？(y/N)'
  if ($answer -notmatch '^(y|yes)$') {
    Write-Host '已取消。' -ForegroundColor Yellow
    exit 0
  }
}

$content = @"
# 智汇人事 · 本地配置（不要提交到版本库）
PORT=5180
HOST=127.0.0.1
AUTH_DEV_MODE=1

# 运营人员二级密码（上线前请修改）
OPERATOR_PASS=Ops@2026

# 邮箱通道
SMTP_HOST=smtp.qq.com
SMTP_PORT=465
SMTP_SECURE=1
SMTP_USER=$email
SMTP_PASS=$code
MAIL_FROM="智汇人事 <$email>"
"@

[System.IO.File]::WriteAllText($envPath, $content, (New-Object System.Text.UTF8Encoding($false)))
Write-Host ''
Write-Host "已写入 $envPath" -ForegroundColor Green
Write-Host '正在连接 SMTP 并发送测试邮件...' -ForegroundColor DarkGray
Write-Host ''

node scripts/send-test-mail.js $email
$sent = ($LASTEXITCODE -eq 0)

if ($sent) {
  Write-Host ''
  $live = Read-Host '测试邮件已发送。切换为正式模式（页面不再显示验证码）？(Y/n)'
  if ($live -notmatch '^(n|no)$') {
    $text = [System.IO.File]::ReadAllText($envPath)
    $text = $text -replace 'AUTH_DEV_MODE=1', 'AUTH_DEV_MODE=0'
    [System.IO.File]::WriteAllText($envPath, $text, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host '已切换 AUTH_DEV_MODE=0。' -ForegroundColor Green
  } else {
    Write-Host '保持演示模式（验证码仍显示在页面，同时也会发邮件）。' -ForegroundColor Yellow
  }
  Write-Host ''
  Write-Host '下一步：回到对话告诉我「配置好了」，我会重启服务并验证真实发信。' -ForegroundColor Cyan
} else {
  Write-Host ''
  Write-Host '发送失败。常见原因：授权码错误、邮箱未开启 SMTP 服务、网络拦截 465 端口。' -ForegroundColor Red
  Write-Host '可重新运行本脚本，或把报错信息发给我。' -ForegroundColor Yellow
  exit 1
}
