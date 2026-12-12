# Prescal · Visor de archivos BC3

## Índice

1. [Qué es](#qué-es)
2. [Cómo se usa](#cómo-se-usa)
3. [Qué enseña](#qué-enseña)
4. [Cómo calcula](#cómo-calcula)
5. [Para desarrollar](#para-desarrollar)
6. [Licencia](#licencia)

## Qué es

Un visor de presupuestos BC3 (formato FIEBDC-3) que se abre en el navegador.
Para calcularlo, el archivo se envía a nuestro servidor, en París (Scaleway),
se calcula y se borra: no se guarda ni el archivo ni el resultado.

Es la primera parte de un proyecto más grande: primero un visor que no falle,
después un gestor de presupuestos.

## Cómo se usa

Entra en <https://prescal.3-isor.workers.dev> y arrastra encima un archivo
`.bc3`, o usa «Abrir BC3». No necesita instalación, pero sí internet.

Son dos partes: la pantalla, `prescal.html`, que se publica en Cloudflare, y
el motor, `motor.js`, que lee y calcula en Scaleway. La pantalla le manda el
archivo al motor y pinta lo que le devuelve.

## Qué enseña

El presupuesto tal como lo escribió su autor: capítulos, partidas,
descripciones, descomposiciones y mediciones. Los números del archivo se
enseñan exactamente como están; solo cambia la puntuación (`1234.56` →
`1.234,56`).

Al lado, el visor **recalcula** el presupuesto y lo compara con lo que declara
el archivo:

- **Precio calculado** de cada partida, sumando su descomposición.
- **Medición calculada**, sumando las líneas de medición.
- **Importe** de cada partida y de cada capítulo.
- **PEM calculado** de toda la obra.

En verde lo que cuadra y en rojo lo que no. El visor no corrige nada: si algo
no cuadra, lo enseña.

## Cómo calcula

Con los decimales y coeficientes que declara el propio archivo en su registro
`~K`, leídos como dice la norma FIEBDC-3, y sin tolerancias: o cuadra al último
decimal o sale en rojo.

## Para desarrollar

Para abrir un BC3 sin arrastrarlo en cada recarga, sirve la carpeta desde el
ordenador:

```bash
python -m http.server 8741 --bind 127.0.0.1
```

y abre `http://127.0.0.1:8741/prescal.html?file=ruta/al/archivo.bc3`. Calcula
con el motor de Scaleway; añadiendo `&motor=local`, con el `motor.js` de la
carpeta, para probar un cambio del motor antes de subirlo.

Para publicar, en PowerShell: `servidor/desplegar.ps1` sube el motor a Scaleway
y `web/publicar.ps1` publica la pantalla en Cloudflare.

- **`--bind 127.0.0.1` es obligatorio**: sin él, la carpeta queda a la vista de
  cualquiera en la misma red.
- **Con doble clic no funciona**: el navegador no deja a una página del disco
  leer otros archivos del disco.

Cada cambio se prueba con un banco de pruebas sobre presupuestos reales de
varios programas (Presto, TCQ, Arquímedes, Menfis, Istram): ver
[`tests/README.md`](tests/README.md). Los presupuestos no están en el
repositorio.

## Licencia

MIT.
