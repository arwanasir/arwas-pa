# Starts the assistant automatically when you log in to Windows, and restarts it if it crashes.
# NOT tested by the author: read it, then run it yourself from the project folder:
#   powershell -ExecutionPolicy Bypass -File deploy\windows-task.ps1
# Remove it later with:  Unregister-ScheduledTask -TaskName ArwaAssistant -Confirm:$false
$project = (Resolve-Path "$PSScriptRoot\..").Path
$node = (Get-Command node).Source
if (-not (Test-Path "$project\dist\index.js")) { throw "Run 'npm run build' first." }
if (-not (Test-Path "$project\.env")) { throw "Create your .env file first." }
$action = New-ScheduledTaskAction -Execute $node -Argument "dist\index.js" -WorkingDirectory $project
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName "ArwaAssistant" -Action $action -Trigger $trigger -Settings $settings `
  -Description "Arwa's personal Telegram assistant" -Force | Out-Null
Write-Host "Done. It starts at your next login. Start it now with:  Start-ScheduledTask -TaskName ArwaAssistant"
