# Prescal · sube el motor a Scaleway: la función «motor» del espacio «prescal», en París.
#
# Uso, desde la raíz del proyecto:
#   powershell -ExecutionPolicy Bypass -File servidor/desplegar.ps1
#   powershell -ExecutionPolicy Bypass -File servidor/desplegar.ps1 -Memoria 2048
#
# Lo que hace:
#   1. Prueba la puerta en el ordenador (tests/probar-servidor.mjs). Si algo no
#      sale igual, no sube nada.
#   2. Arma el paquete: servidor/handler.js y motor.js (como motor.cjs).
#   3. Lo sube con la herramienta de Scaleway (scw), con la clave que tenga
#      configurada (la aplicación prescal-despliegue).
#   4. Fija los límites cada vez (protección 1 contra abusos, roadmap 1.3):
#      como mucho 1 copia a la vez, la memoria pedida y 30 s por cálculo. En
#      Scaleway el procesador va con la memoria: 1 GB da algo más de media CPU.
#   5. Escribe la dirección del motor. La pantalla la lleva escrita (MOTOR, en
#      prescal.html): si un día cambiara, hay que cambiarla allí y publicar la
#      pantalla con web/publicar.ps1.
param([int]$Memoria = 1024)

$ErrorActionPreference = 'Stop'
$raiz = Split-Path -Parent $PSScriptRoot
$region = 'fr-par'

$scw = (Get-Command scaleway-cli, scw -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (-not $scw) { $scw = "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Scaleway.cli_Microsoft.Winget.Source_8wekyb3d8bbwe\scaleway-cli.exe" }
if (-not (Test-Path $scw)) { throw 'No encuentro la herramienta de Scaleway (scw).' }

function Invoke-Scw {
  $salida = & $scw @args -o json
  if ($LASTEXITCODE -ne 0) { throw "scw $($args -join ' ') ha fallado." }
  if ($salida) { ($salida -join "`n") | ConvertFrom-Json }
}

# 1. La prueba en el ordenador.
Write-Host '1. Probando la puerta en el ordenador...'
& node (Join-Path $raiz 'tests/probar-servidor.mjs') | Select-Object -Last 1
if ($LASTEXITCODE -ne 0) { throw 'La puerta no da lo mismo que el motor: no se sube nada.' }

# 2. El paquete.
Write-Host '2. Armando el paquete...'
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('prescal-motor-' + [Guid]::NewGuid())
New-Item -ItemType Directory $tmp | Out-Null
Copy-Item (Join-Path $raiz 'servidor/handler.js') (Join-Path $tmp 'handler.js')
Copy-Item (Join-Path $raiz 'motor.js') (Join-Path $tmp 'motor.cjs')
$zip = "$tmp.zip"
Compress-Archive -Path (Join-Path $tmp '*') -DestinationPath $zip

try {
  # 3. La subida.
  $ns = @(Invoke-Scw function namespace list name=prescal region=$region) | Where-Object { $_.name -eq 'prescal' }
  if (-not $ns) { throw 'No existe el espacio «prescal» en Scaleway.' }
  $limites = @('min-scale=0', 'max-scale=1', "memory-limit=$Memoria", 'timeout=30s', 'privacy=public',
               'description=Motor de Prescal: calcula y borra', "region=$region")

  $f = @(Invoke-Scw function function list namespace-id=$($ns.id) name=motor region=$region) | Where-Object { $_.name -eq 'motor' }
  if (-not $f) {
    Write-Host '3. Creando la función «motor», ya con los límites...'
    $f = Invoke-Scw function function create name=motor namespace-id=$($ns.id) runtime=node26 handler=handler.handle @limites
  }
  Write-Host '3. Subiendo el código...'
  & $scw function deploy name=motor namespace-id=$($ns.id) runtime=node26 zip-file=$zip region=$region | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'La subida del código ha fallado.' }

  # 4. Los límites, cada vez, por si alguien los cambió en la consola.
  Write-Host "4. Fijando los límites: 1 copia, $Memoria MB, 30 s..."
  Invoke-Scw function function update $f.id runtime=node26 @limites | Out-Null

  # 5. Esperar a que esté lista.
  $limite = (Get-Date).AddMinutes(10)
  do {
    Start-Sleep -Seconds 5
    $f = Invoke-Scw function function get $f.id region=$region
    if ($f.status -eq 'error') { throw "Scaleway no ha podido desplegarla: $($f.error_message) $($f.build_message)" }
  } until ($f.status -eq 'ready' -or (Get-Date) -gt $limite)
  if ($f.status -ne 'ready') { throw "Sigue sin estar lista (estado: $($f.status))." }

  Write-Host "5. Lista: copias $($f.min_scale) a $($f.max_scale), $($f.memory_limit) MB, tiempo máximo $($f.timeout), $($f.runtime)."
  Write-Host "   Dirección: https://$($f.domain_name)"
  Write-Host "   Para probarla: node tests/probar-servidor.mjs https://$($f.domain_name)"
}
finally {
  Remove-Item $tmp -Recurse -Force
  Remove-Item $zip -Force
}
