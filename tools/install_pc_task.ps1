# يضيف مهمة بـ «جدولة المهام» بويندوز: كل 15 دقيقة تطلب من GitHub يسحب أسعار شكد الصرف،
# بس إذا GitHub ما سحب بنفسه آخر 12 دقيقة. احتياط فقط — GitHub هو اللي يسحب.
# تشتغل بـ pythonw.exe بدون أي نافذة، وبس لما الحاسبة شغالة.
# التشغيل:  powershell -ExecutionPolicy Bypass -File F:\my_app\shkad_alsarf_data\tools\install_pc_task.ps1
# الإلغاء:  powershell -Command "Unregister-ScheduledTask -TaskName 'ShkadAlsarf Fetch' -Confirm:$false"
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
$script = Join-Path $PSScriptRoot "trigger_fetch_pc.pyw"
if (-not (Test-Path $script)) { throw "ما لگيت $script" }

$pythonw = $null
foreach ($p in @("C:\Python314\pythonw.exe", "C:\Python313\pythonw.exe", "C:\Python312\pythonw.exe")) {
    if (Test-Path $p) { $pythonw = $p; break }
}
if (-not $pythonw) { throw "ما لگيت pythonw.exe" }

$action = New-ScheduledTaskAction -Execute $pythonw -Argument "`"$script`"" -WorkingDirectory $repo
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 15)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 3) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName "ShkadAlsarf Fetch" -Action $action -Trigger $trigger `
    -Settings $settings -Description "احتياط: يطلب من GitHub يسحب أسعار شكد الصرف كل 15 دقيقة" -Force | Out-Null

Write-Host "✓ انضافت المهمة 'ShkadAlsarf Fetch' — كل 15 دقيقة (بدون نافذة)"
Write-Host "  السجل: $(Join-Path $repo 'logs\trigger.log')"
