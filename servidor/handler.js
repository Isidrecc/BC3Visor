// Prescal · la puerta del motor en Scaleway (Serverless Functions).
//
// Recibe un .bc3 por POST, lo calcula con motor.js y devuelve el mismo
// resultado que Motor.calcular() da en el navegador, en JSON comprimido.
// No guarda nada: ni el archivo, ni el resultado, ni nada de ellos en los
// registros (logs) de Scaleway. Lo que se apunta, si algo falla, es solo el
// tipo de error, nunca el contenido.
//
// Cómo llega el archivo (comprobado con la función de prueba, 10-12-2026):
// Scaleway pasa el cuerpo de la petición como texto en base64
// (isBase64Encoded). El .bc3 puede venir comprimido con gzip o sin comprimir.
// Scaleway no admite más de 6 MiB por envío: sin comprimir, el .bc3 más grande
// de las pruebas (6,8 MB) no pasa; comprimido, ocupa 1,4 MB.
//
// En Scaleway, motor.js va al lado de este archivo con el nombre motor.cjs (lo
// copia desplegar.ps1): Scaleway trata los .js como módulos ESM, y motor.js se
// carga como un script de siempre (CommonJS). En el ordenador, se usa el
// motor.js de la raíz del proyecto.

import { createRequire } from 'node:module';
import { gunzipSync, gzipSync } from 'node:zlib';

export { handle };

const Motor = cargarMotor();

function cargarMotor() {
  const requerir = createRequire(import.meta.url);
  try {
    return requerir('./motor.cjs');
  } catch (e) {
    if (e.code !== 'MODULE_NOT_FOUND') throw e;
    return requerir('../motor.js');
  }
}

// Lo más grande que se acepta una vez descomprimido. Protege la memoria de un
// archivo comprimido hecho para crecer sin fin (una «bomba» de gzip). El .bc3
// más grande de las pruebas pesa 6,8 MB.
const MAX_BC3 = 50 * 1024 * 1024;

// Permiso para que el navegador llame desde otra web (CORS). Hoy, cualquier
// web. Limitarlo a la de Prescal es parte del estudio de abusos (roadmap 1.3).
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Content-Encoding',
};

function error(statusCode, mensaje) {
  return {
    statusCode,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ error: mensaje }),
  };
}

function handle(event) {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };
  if (event.httpMethod !== 'POST') return error(405, 'Envía el .bc3 con POST.');
  if (!event.isBase64Encoded) return error(415, 'Envía el .bc3 como binario (application/octet-stream).');

  let bytes = Buffer.from(event.body || '', 'base64');
  if (!bytes.length) return error(400, 'No ha llegado ningún archivo.');
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    try {
      bytes = gunzipSync(bytes, { maxOutputLength: MAX_BC3 });
    } catch (e) {
      return e.code === 'ERR_BUFFER_TOO_LARGE'
        ? error(413, 'El .bc3 descomprimido pasa de 50 MB.')
        : error(400, 'El archivo comprimido está dañado.');
    }
  } else if (bytes.length > MAX_BC3) {
    return error(413, 'El .bc3 pasa de 50 MB.');
  }

  const t0 = performance.now();
  let json;
  try {
    json = JSON.stringify(Motor.calcular(bytes));
  } catch (e) {
    console.error('Fallo del motor:', e && e.name);   // sin el mensaje: podría llevar texto del archivo
    return error(500, 'El motor no ha podido calcular este archivo.');
  }
  const ms = Math.round(performance.now() - t0);

  return {
    statusCode: 200,
    headers: {
      ...CORS,
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Encoding': 'gzip',
      // Cuánto ha tardado el motor, sin contar la red: para elegir la memoria.
      'Server-Timing': `motor;dur=${ms}`,
      'Access-Control-Expose-Headers': 'Server-Timing',
    },
    body: gzipSync(json).toString('base64'),
    isBase64Encoded: true,
  };
}
