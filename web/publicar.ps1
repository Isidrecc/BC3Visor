# Prescal · publica la pantalla en Cloudflare.
#
# Uso, desde la raíz del proyecto:
#   powershell -ExecutionPolicy Bypass -File web/publicar.ps1
#
# Lo que hace:
#   1. Copia a dist/ (fuera de git) solo los archivos de la pantalla:
#      prescal.html e index.html. Nada más: ni motor.js, ni tests/, ni docs/.
#   2. Comprueba que la pantalla no carga motor.js: el motor calcula en
#      Scaleway y no tiene que viajar con la página.
#   3. Lo publica con la herramienta de Cloudflare (wrangler), con la cuenta
#      que tenga conectada (wrangler login).
#
# La pantalla llama al motor de Scaleway: si cambia motor.js, súbelo también
# con servidor/desplegar.ps1.

$ErrorActionPreference = 'Stop'
$raiz = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $raiz 'dist'
$web = @('prescal.html', 'index.html')

# 1. La copia, siempre desde cero.
Write-Host '1. Copiando la pantalla a dist/...'
if (Test-Path $dist) { Remove-Item $dist -Recurse -Force }
New-Item -ItemType Directory $dist | Out-Null
foreach ($f in $web) { Copy-Item (Join-Path $raiz $f) (Join-Path $dist $f) }

# 2. Que no se cuele el motor.
if (Select-String -Path (Join-Path $dist 'prescal.html') -Pattern '<script[^>]+src=["'']?motor\.js' -Quiet) {
  throw 'prescal.html carga motor.js: no se publica.'
}

# 3. La publicación.
Write-Host '2. Publicando en Cloudflare...'
$env:WRANGLER_HIDE_BANNER = 'true'
& npx.cmd --yes wrangler@4 deploy --config (Join-Path $PSScriptRoot 'wrangler.jsonc')
if ($LASTEXITCODE -ne 0) { throw 'La publicación en Cloudflare ha fallado.' }
