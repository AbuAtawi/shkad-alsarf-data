# يرفع مفاتيح مواقع أسعار العملات كـ Secrets مشفّرة لمستودع الأسعار العام.
# القيم تنقرأ من F:\my_app\change\.env وتنرسل مباشرة لـ GitHub، وما تطلع على الشاشة.
#
# التشغيل:
#   powershell -ExecutionPolicy Bypass -File F:\my_app\shkad_alsarf_data\tools\set_data_secrets.ps1
param(
    [string]$Repo = "AbuAtawi/shkad-alsarf-data",
    [string]$EnvFile = "F:\my_app\change\.env"
)
$ErrorActionPreference = "Stop"
$gh = "C:\Program Files\GitHub CLI\gh.exe"

if (-not (Test-Path $EnvFile)) { throw "ما لكيت $EnvFile" }
$vals = @{}
Get-Content $EnvFile | Where-Object { $_ -match "^\s*([A-Z_]+)\s*=\s*(.*)$" } | ForEach-Object {
    $vals[$Matches[1]] = $Matches[2].Trim()
}

Write-Host "حفظ الـ Secrets بـ $Repo ..."
foreach ($name in "OXR_APP_ID", "EXCHANGE_RATE_API_KEY") {
    $v = $vals[$name]
    if (-not $v) { Write-Host "  - $name مو موجود بـ .env (تخطيته)"; continue }
    & $gh secret set $name --repo $Repo --body $v
    if ($LASTEXITCODE -ne 0) { throw "فشل حفظ $name" }
    Write-Host "  ✓ $name"
}
Write-Host "خلص. الأسماء المحفوظة:"
& $gh secret list --repo $Repo
