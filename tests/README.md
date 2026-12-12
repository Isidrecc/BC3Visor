# Protocolo de pruebas

Cada cambio en el motor (`motor.js`, lee y calcula) puede arreglar un
presupuesto y romper otro sin que se note. Y cada `git push` se publica en GitHub Pages en unos 30 segundos.
Este protocolo dice cómo comprobar un cambio contra todos los presupuestos de
prueba **antes** de subirlo, y qué hacer con lo que salga.

En una frase: **se ejecuta el script, se lee el informe, y nada que empeore
respecto a la última vez se sube sin entender por qué.**

---

## 1. El juego de pruebas

### Dónde está

En `tests/presupuestos/`. Son presupuestos reales, y la carpeta **no está en
git** (el `.gitignore` la excluye entera): vive en Dropbox y no se sube al
repositorio. Sí se pueden enviar a otros servidores, como el del motor.

### Cómo se nombran los archivos

`Programa+versión - nombre original`, por ejemplo `Presto21 - …` o `TCQ6 - …`.
La versión es solo la mayor, salvo Presto 8.8, que se conoce así. El programa se
lee del registro `~V` del propio archivo, no se supone.

### Qué cubre

Cada archivo está porque cubre algo que los demás no. Si dos cubren lo mismo,
sobra uno.

| Archivo (prefijo · obra) | Qué cubre |
|---|---|
| **Presto** | |
| Presto8.8 · Depósito Porreres | FIEBDC-2002, `~K` sin campo 3, alias `#` omitido en `~D`/`~M`, capítulos con precio precalculado |
| Presto8.8 · Camí de Santa Rita (Costitx) | Lo mismo, más tres casos documentados en el CLAUDE.md: capítulos afectados por `CalcIndAlz`, la medición `211.0020` y la partida `999.0016C`, que no se pinta |
| Presto8.8 · Impulsión París-Palmanova | **Robustez**: lleva datos binarios incrustados, con trozos que empiezan por `~` |
| Presto11 · Lote 0 Rafal Vell | Presto 11, la versión más frecuente en el archivo general |
| Presto11 · Anexo 66.03.01 | **Volumen de mediciones**: 50.523 |
| Presto14 · Porto Pi | FIEBDC-2012 |
| Presto18 · Paisajismo 2017 | **Banco de precios paramétrico** (3.592 registros `~P`), 12.517 conceptos |
| Presto20 · Variant Alqueria Blanca | FIEBDC-2016, `~K` con campo 3 completo, precios de partida a 4 decimales |
| Presto21 · Nova EBAR Peguera | Volumen; medición con dimensiones de 3 decimales |
| Presto21 · Bulevar Peguera | CI 5 %; partidas con mediciones dentro de su propia descomposición |
| Presto22 · Torrent Gros | FIEBDC-2020, con registros `~F`, `~G` y `~X` |
| Presto24 · Portocolom | Código raíz con alias (`0##\0`) |
| Presto24 · Portocristo | Varios precios alternativos en el `~C` |
| Presto24 · Nuevo Acceso TACC | Presto 24 |
| Presto25 · Andratx v4 | La versión de Presto más nueva |
| **La norma** | |
| FIEBDC2007 · Presupuesto ejemplo RegistroK | El **ejemplo oficial** de FIEBDC, calculado a mano con decimales distintos en cada casilla del `~K`. Es la referencia de la cadena de redondeo de la norma: tiene que cuadrar entero (PEM 30.499,89). Copiado de `docs/referencias/FIEBDC/2024/Documentos-complementarios/RegistroK_ejemplo/`; tiene copyright de FIEBDC, por eso está con los privados |
| **Otros programas** | |
| Arquimedes · EDAR Es Mercadal | Arquímedes (CYPE), presupuesto, FIEBDC-2016 |
| Arquimedes · Metro UIB Parcbit | Arquímedes, presupuesto, FIEBDC-2004 |
| Arquimedes · Palma47 2025 | **Banco de precios** discreto: libro de precios del Colegio de Aparejadores de Mallorca |
| ARQ+CC · Palma29 | **Robustez**: 16.606 registros `~$`, que no existen en la norma |
| Istram10 · istram | Programa de otro tipo (diseño de carreteras); archivo mínimo |
| Menfis5 · Moll Vell | Codificación **cp850 (MS-DOS)** y formato **FIEBDC-3/95**, el más antiguo |
| Menfis6 · Presupuesto T3 | **Volumen de conceptos**: el más pesado, 6,6 MB |
| Menfis8 · Puerto de Castellón | Menfis reciente, FIEBDC-2007 |
| TCQ5 · PE_ND_SAN | TCQ 5.2, FIEBDC-2012 |
| TCQ5 · Llar d'infants | TCQ 5.5, edificación, CI 10 % |
| TCQ6 · Av. Tarragona | **CI 0 %** |
| TCQ6 · C. Parlament | TCQ 6.1 |
| TCQ6 · Pere Alegret (URB) | CI 6 %, muchos registros `~X` |
| TCQ6 · 48 viviendas Girona | **TCQ 6.2, la versión actual**; el TCQ más grande, CI 10 % |

**Huecos conocidos:** ningún archivo usa el formato FIEBDC-3/2024. Ni Presto 25
ni TCQ 6.2 lo exportan todavía.

### Reglas para tocar el juego

- **Añadir** un archivo solo cuando cubre algo que falta: un programa, una
  versión, un formato, una codificación o un caso raro. No por tener más.
  Antes, leer su `~V` para el prefijo y comprobar que no está repetido. Después,
  guardar su línea base: `node tests/comprobar.mjs --guardar <parte del nombre>`.
- **Quitar** un archivo solo apuntando por qué en esta tabla. Si lo cita el
  CLAUDE.md, actualizar también la cita.

---

## 2. Qué se mide

El script `tests/comprobar.mjs` carga **el motor real, `motor.js`**, sin
copias ni reescrituras, y lo ejecuta sobre cada presupuesto con su única puerta,
`Motor.calcular()`. Los veredictos son los del propio motor: el mismo verde,
rojo o ámbar que pinta la pantalla. Lo que se prueba es exactamente lo que se
publica.

La pantalla (`prescal.html`) no calcula nada, y el banco no la prueba: un cambio
en ella se mira en el navegador.

### Las dos preguntas que contesta

| Pregunta | Dónde está la respuesta |
|---|---|
| **¿Qué falla ahora?** | En el **informe**, `tests/presupuestos/_informe.html`, que se reescribe en cada ejecución y se abre con doble clic en el navegador. Es una fila por presupuesto con un ✓ verde o una ✗ roja en cada columna (lectura, precios, capítulos, PEM, mediciones, árbol), o un ⚠ ámbar en precios, capítulos, PEM y mediciones (ver «Los precios explicados», «Los capítulos explicados» y «Las mediciones explicadas», abajo). Pasando el ratón por un icono se ven las cifras. Con un clic en la fila se despliega qué falla: el PEM y las tablas de precios de partida, capítulos y mediciones que no cuadran, con código, descripción, valor del archivo, valor calculado y diferencia, de mayor a menor, y los conceptos que no se pintan |
| **¿Qué ha cambiado desde la última vez?** | En la **comparación con la línea base**, al final de la pantalla y en el informe. La línea base es una **foto** de los resultados que se guardó la última vez que se dio un cambio por bueno. No dice qué está bien: dice qué es distinto de entonces. Así se ve si un cambio arregla o rompe algo |

### Las columnas

En pantalla, cada presupuesto sale en una línea:

| Columna | Qué es | Cuándo es mejor |
|---|---|---|
| `precios` | Partidas con descomposición cuyo precio calculado cuadra con el `~C` (cuadran / total). Cada partida cuenta una vez. Si sale `+N ámbar`, son las **explicadas** porque el archivo declara el precio sin sus líneas `%` (ver abajo). No cuentan ni como buenas ni como malas | Más alto |
| `capítulos` | Capítulos cuyo importe calculado cuadra con el `~C`. Si sale `+N ámbar`, son los **explicados** por la opción `CalcIndAlz` de Presto (ver abajo). No cuentan ni como buenos ni como malos | Más alto |
| `PEM` | Veredicto del PEM: `ok`, `mal`, `ámbar` si lo explica `CalcIndAlz`, o `solo` si el archivo no declara con qué compararlo | `ok` |
| `medición` | Mediciones con líneas cuya suma reproduce el total de la `~M` redondeando los factores como pide el `~K` (la columna «Medición calculada» del visor). Si sale `+N ámbar`, son las **explicadas**: no cuadran con el `~K`, pero sí redondeando sus líneas con unos decimales propios de la partida (el `RedParc` de Presto, ver abajo). No cuentan ni como buenas ni como malas | Más alto |
| `ocultos` | Hijos que un `~D` nombra y que no existen como concepto: el árbol no los puede pintar | Más bajo |
| `raros` | Caracteres que delatan una codificación mal elegida | 0 |
| `ms` | Lo que tarda en leer y calcular | Orientativo |

**Las mediciones explicadas (ámbar).** En Presto cada partida puede redondear
las dimensiones y la cantidad de sus líneas con sus propios decimales (el campo
`RedParc`), y ese dato no pasa al BC3. Cuando una medición de un Presto no
cuadra con el `~K`, el visor prueba de 0 a 4 decimales para esas líneas. Si
alguno da el total declarado, la medición sale en ámbar, con un triángulo que
lo explica. En el informe salen aparte, con su propia tabla, y el icono de la
columna es un ⚠ ámbar si no falla ninguna medición pero hay alguna explicada.
Ejemplo: `GMTGRF02` de Nova EBAR, que solo cuadra con 3 decimales.

**Los precios explicados (ámbar).** TCQ 6 escribe en el `~C` el precio de la
partida sin sus líneas `%` (medios auxiliares), aunque sus capítulos sí las
suman. Cuando el precio de una partida no cuadra, en cualquier programa, el visor
lo recalcula sin sus líneas `%`. Si da exactamente lo declarado, el precio sale
en ámbar, con un triángulo que lo explica. En el informe salen aparte, con su
propia tabla. Ejemplo: `A1110024` de Av. Tarragona, que declara 58,59 y con su
6 % de medios auxiliares vale 62,1054.

**Los capítulos explicados (ámbar).** Presto tiene una opción, `CalcIndAlz`,
para no sumar el CI (costes indirectos) a las partidas sin descomposición, y el
BC3 no la guarda. Cuando el importe de un capítulo de un Presto no cuadra, el
visor lo recalcula sin sumar el CI a ninguna de esas partidas, tampoco a las de
sus subcapítulos. Si da exactamente lo declarado, el capítulo sale en ámbar, con
un triángulo que lo explica. Un capítulo que contiene otro en ámbar, y el PEM,
se comprueban igual. En el informe salen aparte, con su propia tabla. Ejemplo: los
capítulos `03#` y `04#` de Costitx, y su PEM.

**«Cuadra» no quiere decir «está bien».** Un rojo puede ser culpa del archivo
(lo que el visor tiene que delatar) o culpa nuestra (un cálculo que no replica a
Presto). La línea base no dice qué es correcto: dice **cómo estaba**. Sirve para
saber qué ha cambiado.

---

## 3. El procedimiento

**1. Antes de tocar nada**, ejecutar:

```
node tests/comprobar.mjs
```

Todo tiene que salir `igual`. Si no, la línea base está desfasada respecto al
código: averiguar por qué **antes** de empezar, o no se sabrá qué ha cambiado el
cambio nuevo.

**2. Hacer el cambio** en `motor.js`.

**3. Ejecutar otra vez** y leer la columna `estado`:

| Estado | Qué significa | Qué hacer |
|---|---|---|
| `igual` | Nada ha cambiado en ese presupuesto | Nada |
| `MEJORA` | Cuadra más, o se pintan más conceptos | Comprobar que es real: buscar en el informe uno o dos conceptos que ahora cuadran y contrastarlos con el archivo crudo |
| `PEOR` | Cuadra menos, o aparece un error | **No se sube.** Ver en el informe qué conceptos fallan, ir al archivo crudo con grep y entenderlo |
| `REVISAR` | Ha cambiado algo que no es ni mejor ni peor por sí solo: el PEM, el número de partidas, o que se comparen menos conceptos (bajan los que cuadran sin que suban los que no) | Explicarlo antes de aceptarlo |
| `NUEVO` | El archivo no estaba en la línea base | Revisarlo y guardar su línea base |
| `ERROR` | El visor revienta con ese archivo | Igual que `PEOR` |

Una señal de alarma propia: **si el cambio iba dirigido a un caso y se mueven
presupuestos que no tenían nada que ver, algo se ha tocado de más.**

Qué conceptos concretos fallan, y por cuánto, está en el informe,
`tests/presupuestos/_informe.html`: se abre con doble clic en el navegador, y
un clic en la fila de un presupuesto despliega su detalle.

**4. Mirar en el navegador lo que el script no ve.** El script comprueba
números, no la pantalla. Si el cambio toca la interfaz (el árbol, el panel de
detalle, los colores, los textos), abrir al menos tres archivos: uno de Presto
(Alqueria), uno de TCQ (Girona) y el que motivó el cambio. Cómo abrirlos sin
arrastrarlos está en el README.

**5. Aceptar el cambio:**

```
node tests/comprobar.mjs --guardar
```

Y hacer el commit diciendo **qué ha cambiado en la línea base y por qué**. Por
ejemplo: «Bulevar: capítulos que cuadran 22/39 → 39/39, las partidas con
medición interna ya no se toman por capítulos».

**6. Subir.** Con el `git push` se publica. Comprobarlo en
`https://isidrecc.github.io/BC3Visor/` recargando con Ctrl+F5 (GitHub guarda la
página en caché 10 minutos). Si el cambio toca `motor.js`, subirlo también a
Scaleway (sección 6): si no, el motor del servidor se queda con la versión
anterior.

---

## 4. Cuando el cambio toca el cálculo

La línea base dice si algo ha cambiado, no si ahora está bien. Para saberlo:

- **Contra el archivo crudo.** Un valor declarado se comprueba con grep, letra a
  letra. Un valor calculado se compara con lo que el propio archivo declara para
  ese concepto.
- **Contra BC3manager**, que está verificado contra informes reales de Presto
  (cómo, en el CLAUDE.md, «Verificar el cálculo tras tocarlo»).
- **Cuando no cuadra, mirar primero el redondeo** antes de culpar al archivo.

---

## 5. La herramienta

Solo necesita **Node 18 o superior**: sin npm y sin dependencias. No forma parte
del visor publicado ni lo modifica.

```
node tests/comprobar.mjs                      todos los presupuestos: informe y comparación
node tests/comprobar.mjs Costitx TCQ          solo los archivos cuyo nombre contenga esos textos
node tests/comprobar.mjs --guardar            además, guardar el resultado como nueva línea base
node tests/comprobar.mjs --motor=otro.js      probar otra versión del motor sin tocar la buena
```

- El informe (`_informe.html`) y la línea base (`_linea-base.json`) están dentro
  de `tests/presupuestos/`, fuera de git, como los presupuestos.
- Cuando algo empeora, el script acaba con código de salida 1. Eso permitirá, si
  algún día se quiere, que git impida subir un cambio que rompe algo.
- Tarda unos 8 segundos con los 30 presupuestos (29 reales y el ejemplo oficial).

---

## 6. El motor en Scaleway

El motor también corre en Scaleway, detrás de una puerta, `servidor/handler.js`:
recibe el `.bc3` comprimido, llama a `Motor.calcular()` y devuelve el resultado
en JSON comprimido. No guarda nada. La pantalla todavía no lo usa.

`tests/probar-servidor.mjs` manda cada `.bc3` de `tests/casos` y de
`tests/presupuestos` a la puerta y compara la respuesta, letra a letra, con lo
que da `Motor.calcular()` en el ordenador. Todo tiene que salir `igual`.

```
node tests/probar-servidor.mjs          la puerta en el ordenador, sin red
node tests/probar-servidor.mjs <url>    el motor ya subido a Scaleway, con sus tiempos
```

Para subirlo, desde la raíz del proyecto (en PowerShell):

```
powershell -ExecutionPolicy Bypass -File servidor/desplegar.ps1
```

El script prueba antes la puerta en el ordenador y no sube nada si algo no sale
`igual`. Al subir, fija cada vez los límites contra abusos: como mucho 1 copia
del motor a la vez, 1 GB de memoria y 30 s por cálculo. Al final escribe la
dirección del motor, que no se guarda en git.
