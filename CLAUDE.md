# CLAUDE.md

## Índice

1. [Qué es](#qué-es)
2. [Reglas que no se negocian](#reglas-que-no-se-negocian)
3. [Cómo trabajar con el usuario](#cómo-trabajar-con-el-usuario)
4. [Reglas de la documentación](#reglas-de-la-documentación)
5. [Dónde está cada cosa](#dónde-está-cada-cosa)
6. [Mapa del código](#mapa-del-código)
7. [Probar un cambio](#probar-un-cambio)

## Qué es

Prescal lee presupuestos BC3 (formato FIEBDC-3) en el navegador, los recalcula
y enseña lo que no cuadra. Es la base de un producto más grande: primero un
visor que no falle, después un gestor de presupuestos. Dónde estamos y qué
viene: `docs/roadmap.md`.

Hoy son dos archivos sin dependencias: el motor, `motor.js` (lee y calcula),
que corre en Scaleway (`servidor/`), y la pantalla, `prescal.html` (pinta lo
que calcula el motor), publicada en Cloudflare (`web/`). La pantalla manda el
`.bc3` al motor y pinta lo que le devuelve; `motor.js` no viaja con la página.

## Reglas que no se negocian

1. **No hardcodear.** Decimales, coeficientes y redondeos salen del `~K` del
   propio archivo, leído como dice la norma FIEBDC-3. Ni constantes en el
   código ni reglas inventadas para que cuadre un archivo.
   - No se cambia el cálculo de todos los archivos por uno que no cuadra: ese
     archivo sale en rojo, y es lo correcto.
   - Las excepciones por programa que hay hoy están en `docs/formato-bc3.md`
     (capítulo 14, «Las excepciones de Prescal»), con sus pruebas. No se añade ninguna sin
     comprobarla en varios archivos y sin el OK del usuario. Hoy son seis, y
     cada una rompe esta regla a sabiendas:
     - **Presto, líneas `%`:** como cantidad sobre el precio del `%`, no como
       base × porcentaje.
     - **Presto, suma de costes directos:** con DUO (precio de partida), no con
       DI. Suposición: así cuadran Torrent Gros y Alqueria, los únicos Presto
       donde DI y DUO no coinciden (decidido el 02-12-2026).
     - **Presto, unidades de medición (DN):** no se redondean, aunque el campo 3
       diga 2. Lo dice el manual de Presto («el campo N… se aplica sin
       redondear») y lo confirman 3 Presto. Menfis 8 sí las redondea, así que no
       es una regla general (decidido el 02-12-2026).
     - **Presto, subtotales de medición (tipo 1 o 2) con números:** se suman
       como una línea normal; la norma dice que se ignoran. Comprobado con
       Presto 8.8 y `tests/casos/subtotales.bc3` (decidido el 05-12-2026).
     - **Presto, fórmulas de medición (tipo 3):** valen solo para su línea, no
       para las líneas normales de debajo como dice la norma. Comprobado con
       Presto 8.8 (caso 10 de `tests/casos/casos-clasificacion-v2.bc3`); no
       comprobado con un Presto moderno. Hoy no cambia ningún resultado
       (decidido el 06-12-2026).
     - **TCQ 5, `~C` de una partida:** es el precio con CI, no el coste directo.
   - En todo lo demás, el `~K` se lee así: manda el campo 3; si su casilla está
     vacía, el campo 1; si las dos están vacías, el defecto de la norma, salvo
     DN, que entonces no se redondea. DD (dimensiones) va aparte: solo se
     redondea si los dos campos dicen lo mismo.
2. **Declarado y calculado no se mezclan.** Lo declarado es lo que pone el
   archivo: se guarda como cadena cruda (campos `*Raw`) y se enseña letra a
   letra, solo con la puntuación cambiada (`fmtNum()`). Lo calculado lo obtiene
   el visor, y tiene que verse que lo es. Si no cuadran, se enseña en rojo: el
   visor no arregla presupuestos, los delata.
3. **El visor no escribe**: ni al `.bc3`, ni a disco, ni a un servidor. El
   `.bc3` va al motor solo para calcularlo: el motor calcula y borra, sin
   guardar nada. El gestor sí escribirá; cuándo y cómo se decide en el roadmap.
4. **Sin dependencias ni CDN**, mientras no se decida otra cosa (decisión D7
   del roadmap). El motor (`motor.js`) lee y calcula, y no toca la página; la
   pantalla (`prescal.html`) solo pinta su resultado, sin calcular nada. Lo que
   decide si algo cuadra (el veredicto) va en el motor.
5. **Los presupuestos de prueba no se suben a GitHub**: viven en
   `tests/presupuestos/`, fuera de git. Fuera de eso no hay restricción: se pueden
   enviar al servidor del motor o a cualquier otro servicio.
6. **`../BC3manager` es solo lectura, y no es fuente de verdad** (leía mal el
   `~K`). La fuente de verdad es la norma (`docs/referencias/FIEBDC/`) y los
   propios archivos.

## Cómo trabajar con el usuario

- **Respuestas cortas, un tema cada vez.** No inundarle de información: no
  tiene el contexto que tiene Claude.
- Cada sigla o término se explica cuando aparece, con un ejemplo: una línea del
  BC3 anotada.
- Lo que es una suposición se dice como suposición. Si no se sabe, «no lo
  sabemos».
- Antes de un cambio grande, explicarlo y esperar el OK.

## Reglas de la documentación

- **Cada cosa en un solo sitio.** Solo se repite si es para otro lector.
- **Todo `.md` lleva un índice arriba**, y se actualiza cada vez que cambia el
  archivo.
- **Al empezar una conversación, leer «Ahora mismo» en `docs/roadmap.md`.** Al
  terminar cada paso, actualizarlo.
- **En el roadmap no se borra nada**: lo hecho se tacha.
- **Lo que se aprende del formato va a `docs/formato-bc3.md`**, explicado para
  el usuario, con una línea en su historial.
- Sin historia en los documentos: lo que ya no vale se quita. El historial está
  en git.

## Dónde está cada cosa

| | |
|---|---|
| `motor.js` | el motor: lee el `.bc3` y lo calcula; una sola puerta, `Motor.calcular()` |
| `prescal.html` | la pantalla: pinta lo que devuelve el motor |
| `index.html` | redirige a `prescal.html` (la web sirve la raíz); conserva `?file=` |
| `web/publicar.ps1`, `web/wrangler.jsonc` | publican la pantalla en Cloudflare (`prescal.html` e `index.html`, nada más) |
| `servidor/handler.js` | la puerta del motor en Scaleway: recibe el `.bc3`, devuelve lo que da `Motor.calcular()` y no guarda nada |
| `servidor/desplegar.ps1` | sube el motor a Scaleway, con los límites contra abusos |
| `README.md` | qué es y cómo se usa, para quien llega al proyecto |
| `docs/roadmap.md` | dónde estamos, qué falta y qué viene (producto) |
| `docs/formato-bc3.md` | cómo funciona el BC3 y lo comprobado, para el usuario |
| `docs/negocio/` | marketing y negocio, aparte del producto |
| `docs/referencias/` | norma FIEBDC (2016, 2020, 2024 y su ejemplo calculado del `~K`) y páginas de otros visores |
| `tests/README.md` | cómo se prueba un cambio, y qué cubre cada presupuesto de prueba |
| `tests/comprobar.mjs` | el banco de pruebas |
| `tests/probar-servidor.mjs` | comprueba que la puerta del servidor da lo mismo que el motor |
| `tests/casos/` | BC3 inventados para pasar por Presto |
| `tests/presupuestos/` | los presupuestos reales de prueba, su informe y su línea base |

**Fuera de git siempre:** `tests/presupuestos/` (presupuestos de prueba) y
`docs/referencias/` (copyright y código ajeno). **Fuera de git mientras el
repositorio sea público:** `docs/roadmap.md`, `docs/formato-bc3.md` y
`docs/negocio/`. Mientras sea público, no se sube nada de `docs/` sin preguntar.

## Mapa del código

Las funciones principales del motor, `motor.js`, y en qué capítulo de
`docs/formato-bc3.md` está explicada cada cosa. Al final de `motor.js`,
«El resultado» explica qué devuelve `calcular()`:

| Función | Qué hace | Capítulo de `docs/formato-bc3.md` |
|---|---|---|
| `decodificar()` | Elige el juego de caracteres por el `~V` | 3. Los registros |
| `parsearBC3()` y `regV/regK/regC/regD/regM/regT` | Lee los registros | 3. Los registros |
| `regK()` | Lee los decimales y coeficientes de los campos 1, 2 y 3 | 6. Los decimales: el registro `~K` |
| `resolverAliasHash()` | Une un código con y sin `#` (`C12`, `C12#`) | 4. Los códigos |
| `clasificarTipos()` | Decide si algo es capítulo, partida o recurso | 5. Tipos de concepto |
| `parcialesMedicion()`, `totalMedicion()`, `evaluarFormula()` | Medición recalculada | 8. La medición |
| `cantidadImporte()`, `importeCalculado()` | Cantidad declarada e importe | 9. La cantidad de una partida y 11. El importe en el capítulo |
| `calcularPrecios()` | Coste directo de cada partida | 10. El precio de una partida |
| `precioConCI()` | Precio con costes indirectos | 10. El precio de una partida |
| `CADENAS`, `K.cadena`, `K.cPartida` | Las excepciones por programa | 14. Las excepciones de Prescal |
| `calcular()`, `armarResultado()` | La puerta del motor: todo lo que enseña la pantalla, con su veredicto | — |

## Probar un cambio

- Antes de subir un cambio de `motor.js`: `node tests/comprobar.mjs`, con
  el protocolo de `tests/README.md`. Nada que salga `PEOR` se sube sin
  entender por qué y sin decírselo al usuario.
- Un cambio de `motor.js` o de `servidor/` no llega a la web hasta que se sube
  a Scaleway, con `servidor/desplegar.ps1` (`tests/README.md`, sección 6). Un
  cambio de `prescal.html` no llega hasta que se publica en Cloudflare, con
  `web/publicar.ps1`. El `git push` no publica en Cloudflare (mientras el
  repositorio sea público, sí publica la copia de GitHub Pages).
- El banco no mira la pantalla: un cambio de `prescal.html` se prueba en el
  navegador. Con `python -m http.server 8741 --bind 127.0.0.1`, abrir
  `http://127.0.0.1:8741/prescal.html?file=tests/presupuestos/<archivo>`: la
  página calcula con el motor de Scaleway. Con `&motor=local`, con el
  `motor.js` de la carpeta, para ver un cambio del motor antes de subirlo.
  Recargar forzando, porque el servidor guarda en caché la versión anterior.
- Un valor declarado se comprueba contra el archivo crudo, con grep.
