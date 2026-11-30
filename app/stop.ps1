# 停止智汇人事服务（按端口 5180 定位，不影响其他 node 进程）
$port = 5180
$busy = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
if (-not $busy) {
  Write-Host "端口 $port 没有在监听，服务应已停止。" -ForegroundColor Yellow
  exit 0
}
$ids = $busy | Select-Object -ExpandProperty OwningProcess -Unique
foreach ($id in $ids) {
  $proc = Get-Process -Id $id -ErrorAction SilentlyContinue
  Stop-Process -Id $id -Force -ErrorAction SilentlyContinue
  Write-Host "已停止 PID $id（$($proc.ProcessName)）" -ForegroundColor Green
}