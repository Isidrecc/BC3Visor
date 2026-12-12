// Prescal · prueba de la puerta del motor (servidor/handler.js).
//
// Para cada .bc3 de tests/casos y de tests/presupuestos: lo comprime, se lo
// manda a la puerta, descomprime la respuesta y la compara con lo que da
// Motor.calcular() en el ordenador. Tienen que salir idénticas, letra a letra.
//
// Uso:
//   node tests/probar-servidor.mjs          la puerta en el ordenador (sin red)
//   node tests/probar-servidor.mjs <url>    el motor ya subido a Scaleway
//
// Con <url>, cada archivo se manda dos veces: la primera puede despertar al
// motor (arranque en frío) y la segunda mide el tiempo normal. «motor» es lo
// que tarda el cálculo allí, sin la red (cabecera Server-Timing).
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { gzipSync, gunzipSync } from 'node:zlib';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const Motor = createRequire(import.meta.url)(join(RAIZ, 'motor.js'));
const url = process.argv[2];
const { handle } = url ? {} : await import('../servidor/handler.js');

const archivos = [];
for (const carpeta of ['tests/casos', 'tests/presupuestos']) {
  const dir = join(RAIZ, carpeta);
  if (!existsSync(dir)) continue;
  for (const f of readdirSync(dir).sort()) if (/\.bc3$/i.test(f)) archivos.push(join(dir, f));
}

// La puerta en el ordenador: se le pasa el mismo evento que le pasa Scaleway.
function local(gz) {
  const t0 = performance.now();
  const r = handle({ httpMethod: 'POST', isBase64Encoded: true, body: gz.toString('base64'), headers: {} });
  const total = performance.now() - t0;
  if (r.statusCode !== 200) return { estado: r.statusCode, texto: r.body, total };
  const motor = Number(/dur=(\d+)/.exec(r.headers['Server-Timing'])?.[1]);
  return { estado: 200, texto: gunzipSync(Buffer.from(r.body, 'base64')).toString('utf8'), total, motor };
}

// El motor en Scaleway. fetch() descomprime solo la respuesta (Content-Encoding: gzip).
async function remoto(gz) {
  const t0 = performance.now();
  const r = await fetch(url, { method: 'POST', body: gz, headers: { 'Content-Type': 'application/octet-stream' } });
  const texto = await r.text();
  const total = performance.now() - t0;
  const motor = Number(/dur=(\d+)/.exec(r.headers.get('server-timing') || '')?.[1]);
  return { estado: r.status, texto, total, motor };
}

const ms = v => Number.isFinite(v) ? `${Math.round(v)} ms` : '—';
let iguales = 0, distintos = 0, fallos = 0;
console.log(url ? `Motor en ${url}\n` : 'Puerta en el ordenador (servidor/handler.js)\n');

for (const ruta of archivos) {
  const nombre = ruta.slice(RAIZ.length + 1).replace(/\\/g, '/');
  const crudo = readFileSync(ruta);
  const gz = gzipSync(crudo);
  const esperado = JSON.stringify(Motor.calcular(crudo));
  try {
    let r = url ? await remoto(gz) : local(gz);
    const primera = r.total;
    if (url && r.estado === 200) r = await remoto(gz);
    const tiempos = url ? `primera ${ms(primera)}, segunda ${ms(r.total)}, motor ${ms(r.motor)}` : `motor ${ms(r.motor)}`;
    if (r.estado !== 200) {
      fallos++;
      console.log(`FALLO  ${nombre}: HTTP ${r.estado} ${r.texto.slice(0, 200)}`);
    } else if (r.texto === esperado) {
      iguales++;
      console.log(`igual  ${nombre}  (${(gz.length / 1048576).toFixed(2)} MB enviados; ${tiempos})`);
    } else {
      distintos++;
      console.log(`DISTINTO  ${nombre}: ${r.texto.length} caracteres; en local, ${esperado.length}`);
    }
  } catch (e) {
    fallos++;
    console.log(`FALLO  ${nombre}: ${e.message}`);
  }
}

console.log(`\nResumen: ${iguales} iguales · ${distintos} distintos · ${fallos} con fallo, de ${archivos.length}`);
process.exitCode = distintos || fallos ? 1 : 0;
