# Gera o APK do app Motoboys Blumenau.
# Uso: powershell -ExecutionPolicy Bypass -File _android\build-apk.ps1
# Requer as ferramentas em D:\dev-tools (jdk17, android-sdk, gradle).
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$tools = 'D:\dev-tools'
$work = "$tools\build\android"   # caminho sem acentos (o Android Gradle não aceita "á")

$env:JAVA_HOME = "$tools\jdk17"
$env:ANDROID_HOME = "$tools\android-sdk"
$env:Path = "$env:JAVA_HOME\bin;$env:Path"

Write-Output '1/3 Gerando telas do app (Vite)...'
Push-Location -LiteralPath "$repo\_source"
try { npm run build:app | Out-Null; if ($LASTEXITCODE) { throw 'falha no build web' } } finally { Pop-Location }

Write-Output '2/3 Copiando projeto Android...'
robocopy "$repo\_android" $work /MIR /XD build .gradle /XF *.apk build-apk.ps1 /NFL /NDL /NJH /NJS /NP | Out-Null
Set-Content -LiteralPath "$work\local.properties" -Value ("sdk.dir=" + ($env:ANDROID_HOME -replace '\\', '\\\\')) -Encoding ascii

Write-Output '3/3 Compilando APK (Gradle)...'
# Apaga o APK anterior: a montagem incremental do Android deixa espaço morto e o arquivo cresce à toa.
$apk = "$work\app\build\outputs\apk\debug\app-debug.apk"
Remove-Item -LiteralPath $apk -Force -ErrorAction SilentlyContinue
& "$tools\gradle\bin\gradle.bat" -p $work assembleDebug --no-daemon -q --rerun-tasks
if ($LASTEXITCODE) { throw "Gradle falhou ($LASTEXITCODE)" }

$out = "$repo\_android\Motoboys-Blumenau.apk"
Copy-Item -LiteralPath $apk -Destination $out -Force
Write-Output ("APK pronto: $out (" + [math]::Round((Get-Item -LiteralPath $out).Length / 1MB, 1) + ' MB)')
