param(
  [Parameter(Mandatory=$true)][string]$PagesOrigin,
  [Parameter(Mandatory=$true)][string]$WorkerOrigin,
  [Parameter(Mandatory=$true)][string]$KvId,
  [Parameter(Mandatory=$true)][string]$Email
)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$PagesOrigin = $PagesOrigin.TrimEnd('/')
$WorkerOrigin = $WorkerOrigin.TrimEnd('/')
if ($PagesOrigin -notmatch '^https://[a-z0-9-]+\.github\.io$') {throw 'Expected https://LOGIN.github.io'}
if ($WorkerOrigin -notmatch '^https://svitlyachok-web-push\.[a-z0-9-]+\.workers\.dev$') {throw 'Expected the HTTPS origin of svitlyachok-web-push on workers.dev'}
if ($KvId -notmatch '^[a-f0-9]{32}$') {throw 'Invalid KV id'}
if ($Email -notmatch '^[^\s@]+@[^\s@]+\.[^\s@]+$') {throw 'Invalid contact email'}
$utf8 = New-Object System.Text.UTF8Encoding($false)
$cfg = Get-Content wrangler.jsonc -Raw | ConvertFrom-Json
$privateDir = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Svitlyachok'
[IO.Directory]::CreateDirectory($privateDir) | Out-Null
$keyfile = Join-Path $privateDir 'vapid.private.json'
if (Test-Path $keyfile) {
  $keys = Get-Content $keyfile -Raw | ConvertFrom-Json
} else {
  if ($cfg.vars.VAPID_PUBLIC) {throw 'Restore the existing VAPID key backup before running setup.'}
  $keyJson = & npx.cmd --yes web-push@3.6.7 generate-vapid-keys --json
  if ($LASTEXITCODE -ne 0) {throw 'VAPID generation failed'}
  $keys = ($keyJson -join "`n") | ConvertFrom-Json
  if (!$keys.privateKey -or !$keys.publicKey) {throw 'Invalid key pair'}
  [IO.File]::WriteAllText($keyfile,($keys | ConvertTo-Json),$utf8)
}
if ($cfg.vars.VAPID_PUBLIC -and $cfg.vars.VAPID_PUBLIC -ne $keys.publicKey) {throw 'Key mismatch: restore your original keys'}
$cfg.vars.PAGES_ORIGIN = $PagesOrigin
$cfg.vars.VAPID_SUBJECT = 'mailto:' + $Email
$cfg.vars.VAPID_PUBLIC = $keys.publicKey
$cfg.kv_namespaces[0].id = $KvId
[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'wrangler.jsonc'),($cfg | ConvertTo-Json -Depth 8),$utf8)
$client = "export const workerOrigin = '$WorkerOrigin';`nexport const vapidPublic = '$($keys.publicKey)';`n"
[IO.File]::WriteAllText((Join-Path $PSScriptRoot '../docs/config.js'),$client,$utf8)
& npx.cmd --yes wrangler@4 deploy
if ($LASTEXITCODE -ne 0) {throw 'Deploy failed. Keep the key backup and retry.'}
$keys.privateKey | & npx.cmd --yes wrangler@4 secret put VAPID_PRIVATE
if ($LASTEXITCODE -ne 0) {throw 'Secret upload failed. Run setup again with the same settings.'}
Write-Host "Worker configured. Back up $keyfile privately. Publish docs/ to GitHub Pages."
