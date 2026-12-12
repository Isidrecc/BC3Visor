'use strict';
/* ============================================================================
   Prescal · el motor: lee un archivo BC3 (FIEBDC-3) y lo calcula.

   Una sola puerta: Motor.calcular(bytes) → resultado. El resultado lleva todo
   lo que enseña la pantalla, ya calculado y con su veredicto (ver «El
   resultado», al final). La pantalla (prescal.html) solo lo pinta. El motor no
   escribe nada y no guarda nada: al acabar, olvida el archivo.

   Corre igual en el navegador (<script src="motor.js">), en el banco de
   pruebas (tests/comprobar.mjs) y, más adelante, en el servidor.

   REGLA: cada número es DECLARADO o CALCULADO, y se distinguen siempre.
   - Declarado: cadena tal cual viene del archivo (campos *Raw). La única
     transformación al mostrarlo es de puntuación ("1234.56" → "1.234,56").
   - Calculado: lo produce el motor con los decimales del ~K. Si no cuadra con
     lo declarado se dice; un descuadre se enseña, nunca se corrige por lo bajo.
   ==========================================================================*/
const Motor=(()=>{   // todo lo de dentro es privado: fuera solo se ve calcular()

// ---- Decodificación --------------------------------------------------------
// cp850 (ASCII MS-DOS) no está en el Encoding Standard de los navegadores:
// tabla manual para los bytes 0x80-0xFF. cp1252 sí lo está (windows-1252).
const CP850_ALTOS =
  'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»' +
  '░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀' +
  'ÓßÔÒõÕµþÞÚÛÙýÝ¯´­±‗¾¶§÷¸°¨·¹³²■ ';

function decodificar(buf){
  const bytes = new Uint8Array(buf);
  // Detección como el lector de BC3Manager: mirar la cabecera (registro ~V)
  let cabecera = '';
  for(let i=0;i<Math.min(400,bytes.length);i++) cabecera += String.fromCharCode(bytes[i]);
  cabecera = cabecera.toUpperCase();
  const esDOS = cabecera.includes('ASCII') || cabecera.includes('850') || cabecera.includes('DOS');
  if(!esDOS) return new TextDecoder('windows-1252').decode(bytes);
  let out='';
  for(let i=0;i<bytes.length;i++){
    const b=bytes[i];
    out += b<0x80 ? String.fromCharCode(b) : CP850_ALTOS[b-0x80];
  }
  return out;
}

// ---- Separación en registros lógicos --------------------------------------
// Un registro empieza por '~' a principio de línea física; las líneas que no
// empiezan por '~' son continuación. En los ~T la continuación conserva el
// salto de línea (forma parte del texto); en el resto se une sin más.
function separarRegistros(texto){
  const registros=[]; let actual=null;
  for(const linea of texto.split(/\r?\n/)){
    if(linea.startsWith('~')){
      if(actual) registros.push(actual.join(''));
      actual=[linea];
    }else if(actual){
      actual.push(actual[0].startsWith('~T')?'\n'+linea:linea);
    }
  }
  if(actual) registros.push(actual.join(''));
  return registros;
}

// ---- Modelo ----------------------------------------------------------------
// Todo valor numérico se guarda como cadena cruda del archivo (sufijo Raw).
function nuevoConcepto(codigo){
  return {codigo, unidad:'', resumen:'', precioRaw:'', numPrecios:0, fecha:'',
    tipoF:'', texto:'', hijos:[],          // hijos: [{codigo, factorRaw, rendRaw}]
    mediciones:new Map(),                  // codPadre → {totalRaw, lineas:[...]}
    tipo:'',                               // 'capitulo' | 'partida' | 'unitario'
    precioCalc:null,                       // coste directo calculado (sin CI)
    cdSinPct:null};                        // el mismo, sin sus líneas % (null si no tiene)
}

const P = {   // estado del presupuesto cargado
  conceptos:new Map(), raiz:'', version:'', programa:'', rotulos:[],
  tieneK:false, ciRaw:'', ggRaw:'', biRaw:'', bajaRaw:'', ivaRaw:'', moneda:'',
  avisosK:[],  // casillas del ~K que dicen cosas distintas en el campo 1 y el 3
  registros:{} // cuántos registros hay de cada tipo: {V:1, K:1, C:350, ...}
};

// Decimales y coeficientes de redondeo que declara el ~K. Nada de esto se
// hardcodea: si el archivo no trae ~K, K.activo queda en false y se calcula a
// precisión alta. Los valores de aquí son solo el defecto de la configuración
// habitual del sector, para archivos con un ~K incompleto.
// Valores por defecto de la norma (2 casi en todo, 3 en rendimientos y factores).
const K_DEFECTO = {
  activo:false, ciPct:0,
  decParcial:2,          // DSP — parcial de cada línea de medición
  decCantMed:2,          // DS  — total de una medición
  decCantRend:3,         // DRS — rendimiento de una línea de descomposición
  decFactor:3,           // DFS — factor de una línea de descomposición
  decRendCap:3,          // DRC — rendimiento en el capítulo (la norma no lo usa en su ejemplo)
  decSubtotal:2,         // DI  — importe de cada línea de descomposición
  decSumaCD:2,           // suma de costes directos: DI del campo 3, o DP (casilla 6) del campo 1
  campo3:false,          // el ~K trae campo 3 (entonces el CI se redondea con DI)
  decNatural:2,          // DES — precio de un recurso (mano de obra, material...)
  decCompuesto:2,        // DEC — precio de un compuesto dentro de otro
  decPrecioPartida:2,    // DUO — precio de una partida (con CI)
  decPrecioCapitulo:2,   // DC  — importes de partidas en la obra, capítulos y presupuesto
  decImporte:2,          // = DC
  decNum:null,           // DN — unidades de una línea de medición; null = sin redondear
  decDim:null,           // DD — dimensiones (largo/ancho/alto); null = sin redondear
  cadena:'norma',        // cómo se encadenan los redondeos: ver CADENAS
  cPartida:'cd'          // qué declara el ~C de una partida: 'cd' (coste directo,
                         // Presto y la norma) o 'conCI' (precio con CI, TCQ 5)
};
const K = {...K_DEFECTO};

// Presto y la norma no redondean igual, aunque el ~K diga lo mismo: lo prueban
// el ejemplo oficial de FIEBDC y los presupuestos de Presto (docs/formato-bc3.md,
// apartado 6). Se elige por el programa que declara el ~V.
//   pct     líneas '%': 'presto' (cantidad implícita = base × coef / precio,
//           redondeada a DRS) o 'norma' (base × coef, redondeado a DI)
// En todo lo demás, Presto calcula como la norma: factor y rendimiento
// redondeados por separado, compuestos dentro de otros a DEC y cantidad de la
// partida en su capítulo a DS. En los 30 presupuestos de prueba da lo mismo que
// sin redondear (comprobado el 04-12-2026).
const CADENAS = {
  // unidades: si se redondean las unidades de las líneas de medición con DN.
  // Presto no lo hace aunque su campo 3 diga DN = 2: Alqueria 332.0040 (-3.1415),
  // Portocolom 004333 (-0.006) y Costitx 211.0020 (0.045) solo cuadran sin
  // redondear, y ninguna medición de Presto solo cuadra redondeando. Menfis 8 sí
  // las redondea, como dice su ~K (12 mediciones solo cuadran así).
  // cdDUO: redondear la suma de costes directos con DUO (precio de partida) y no
  // con DI. Suposición que encaja: Torrent Gros (DI 5, DUO 2) pasa de 13 a 368
  // precios que cuadran y Alqueria (DI 4, DUO 2) cuadra entera; en los demás
  // Presto DUO y DI valen lo mismo. Los TCQ y el ejemplo oficial siguen DI.
  // subtotales: si los números de una línea de subtotal (tipo 1 o 2) cuentan. La
  // norma dice que no; Presto los suma como una línea normal: lo hace el Presto 11
  // del Anexo 66.03.01 (47.124 líneas) y lo confirmó Presto 8.8 con
  // tests/casos/subtotales.bc3 (05-12-2026). Los demás Presto los dejan vacíos.
  // formulaHereda: si una fórmula (línea de tipo 3) vale también para las líneas
  // normales de debajo, hasta la siguiente fórmula. La norma dice que sí; Presto
  // 8.8 la aplica solo a su línea (tests/casos/casos-clasificacion-v2.bc3, caso
  // 10: Presto 17, norma 19). Ningún Presto de prueba tiene líneas normales debajo
  // de una fórmula. No comprobado en Presto moderno (06-12-2026).
  presto:{pct:'presto', unidades:false, cdDUO:true,  subtotales:true,  formulaHereda:false,
          nombre:'norma, con las líneas % de Presto'},
  norma: {pct:'norma',  unidades:true,  cdDUO:false, subtotales:false, formulaHereda:true,
          nombre:'norma FIEBDC'}
};
const cadena=()=>CADENAS[K.cadena];

function get(cod){ return P.conceptos.get(cod); }
function getOrCreate(cod){
  let c=get(cod);
  if(!c){ c=nuevoConcepto(cod); P.conceptos.set(cod,c); }
  return c;
}

// ---- Parser ----------------------------------------------------------------
function parsearBC3(texto){
  P.conceptos=new Map(); P.raiz=''; P.version=''; P.programa=''; P.rotulos=[];
  P.tieneK=false; P.ciRaw=''; P.ggRaw=''; P.biRaw=''; P.bajaRaw=''; P.ivaRaw=''; P.moneda='';
  P.avisosK=[]; P.registros={};
  Object.assign(K,K_DEFECTO);
  cacheImporte.clear();

  for(const reg of separarRegistros(texto)){
    const tipo=reg.length>1?reg[1].toUpperCase():'?';
    P.registros[tipo]=(P.registros[tipo]||0)+1;
    if(reg.length<2) continue;
    const campos=reg.slice(2).split('|');
    switch(tipo){
      case 'V': regV(campos); break;
      case 'K': regK(campos); break;
      case 'C': regC(campos); break;
      case 'D': regD(campos); break;
      case 'T': regT(campos); break;
      case 'M': regM(campos); break;
    }
  }
  resolverAliasHash();
  clasificarTipos();
  detectarRaiz();
  K.cadena=/presto/i.test(P.programa)?'presto':'norma';
  if(typeof CADENA_FORZADA!=='undefined') K.cadena=CADENA_FORZADA;   // banco de pruebas
  // TCQ 5 escribe en el ~C de una partida el precio con CI, a DUO: en la Llar
  // d'infants cuadran así 281 de 347 partidas, y 2 contra el coste directo.
  // TCQ 6 no (pendiente 6 del CLAUDE.md).
  K.cPartida=/^TCQ\s*5/i.test(P.programa)?'conCI':'cd';
  calcularPrecios();   // clasificarTipos primero: el redondeo depende del tipo
}

const campo=(c,i)=>(i<c.length?c[i]:'');

function regV(c){
  // ~V | propiedad | VERSION\FECHA | programa | cabecera\ROTULO1\ROTULO2... |
  P.version = campo(c,2).split('\\')[0].trim();
  P.programa = campo(c,3).trim();
  // Campo 4: cabecera + rótulos de los precios alternativos del ~C.
  // Solo interesa saber cuántos hay para avisar de que se ignoran.
  const cab = campo(c,4).split('\\');
  P.rotulos = cab.slice(1).map(s=>s.trim()).filter(Boolean);
}

// ~K | campo 1 | campo 2 | campo 3 | — decimales y coeficientes. Todo lo que
// se lee aquí está explicado para humanos en docs/formato-bc3.md, apartado 5.
//
// Campo 1 (norma FIEBDC-3, idéntico en 2016, 2020 y 2024):
//   DN \ DD \ DS \ DR \ DI \ DP \ DC \ DM \ DIVISA
//   1    2    3    4    5    6    7    8              ← casilla
//   DN unidades de medición · DD dimensiones · DS total (y subtotal) de
//   medición · DR rendimiento y factor · DI importe de línea · DP suma de costes
//   directos · DC precio con CI · DM importe (cantidad × precio).
//   La casilla 6 (DP) se lee como precio de un recurso (DES): el campo 1 no
//   tiene casilla para eso, y en los 9 presupuestos de prueba con los dos campos
//   la 6 coincide siempre con el DES del campo 3.
// Campo 3 (preferente: «leer el campo 3 por ser más completo y en su defecto el
// campo 1»):
//   DRC \ DC \ \ DFS \ DRS \ \ DUO \ DI \ DES \ DN \ DD \ DS \ DSP \ DEC \ DIVISA
//    1     2  3   4     5   6   7     8    9    10   11   12   13    14   ← casilla
//   Las casillas 3 y 6 son huecos: DRO y DFO, suprimidos en FIEBDC-3/2007.
//
// Un valor negativo es un MÁXIMO de decimales (norma); para calcular es lo mismo
// que redondear a ese número, así que se usa su valor absoluto.
function regK(c){
  P.tieneK=true;
  K.activo=true;
  const num=s=>{ const v=(s||'').trim(); return /^-?\d+$/.test(v)?Math.abs(parseInt(v,10)):null; };
  const f1=campo(c,1).split('\\');
  // casilla n (1..) del campo 1, o def si viene vacía
  const c1=(n,def)=>{ const v=num(f1[n-1]); return v===null?def:v; };
  K.decCantMed        = c1(3,K.decCantMed);        // DS
  K.decParcial        = c1(3,K.decParcial);        // DS: «subtotal o total» de medición
  K.decCantRend       = c1(4,K.decCantRend);       // DR
  K.decFactor         = c1(4,K.decFactor);         // DR: «rendimiento y factor»
  K.decSubtotal       = c1(5,K.decSubtotal);       // DI
  K.decNatural        = c1(6,K.decNatural);        // DP, leído como DES (ver arriba)
  K.decSumaCD         = c1(6,K.decSumaCD);         // DP: suma de costes directos
  K.decPrecioPartida  = c1(7,K.decPrecioPartida);  // DC
  K.decCompuesto      = c1(7,K.decCompuesto);      // DC: «precio total del concepto»
  K.decPrecioCapitulo = c1(8,K.decPrecioCapitulo); // DM
  K.decImporte        = K.decPrecioCapitulo;
  // Campo 2 — coeficientes económicos, en %. Solo el CI entra en el PEM.
  const coefs=campo(c,2).split('\\');
  const v=i=>(i<coefs.length?coefs[i].trim():'');
  P.ciRaw=v(0); P.ggRaw=v(1); P.biRaw=v(2); P.bajaRaw=v(3); P.ivaRaw=v(4);
  K.ciPct=toNum(P.ciRaw)/100;
  // Campo 3.
  const c3=campo(c,3);
  let f3=null;
  if(c3){
    f3=c3.split('\\');
    // Hasta la divisa: las casillas numéricas (o vacías).
    let fin=f3.findIndex(t=>t.trim()!=='' && num(t)===null);
    if(fin<0){ fin=f3.length; while(fin>0 && f3[fin-1].trim()==='') fin--; }
    // La propia norma escribe el campo 3 sin los dos huecos en un ejemplo y en
    // su resumen de registros: 12 casillas en lugar de 14. Antes de 2007 también
    // eran 12, pero con DRO y DFO en su sitio, así que solo se reconoce en
    // archivos de 2007 en adelante.
    const anyo=parseInt((P.version.match(/\/(\d{4})/)||[])[1]||'0',10);
    if(fin===12 && anyo>=2007){ f3.splice(2,0,''); f3.splice(5,0,''); }
    const c3n=(n,def)=>{ const x=num(f3[n-1]); return x===null?def:x; };
    K.decRendCap        = c3n(1, K.decRendCap);        // DRC
    K.decPrecioCapitulo = c3n(2, K.decPrecioCapitulo); // DC
    K.decFactor         = c3n(4, K.decFactor);         // DFS
    K.decCantRend       = c3n(5, K.decCantRend);       // DRS
    K.decPrecioPartida  = c3n(7, K.decPrecioPartida);  // DUO
    K.decSubtotal       = c3n(8, K.decSubtotal);       // DI
    K.decSumaCD         = c3n(8, K.decSumaCD);         // DI: también la suma de costes directos y el CI
    K.campo3            = true;
    K.decNatural        = c3n(9, K.decNatural);        // DES
    K.decCantMed        = c3n(12,K.decCantMed);        // DS
    K.decParcial        = c3n(13,K.decParcial);        // DSP
    K.decCompuesto      = c3n(14,K.decCompuesto);      // DEC
    K.decImporte        = K.decPrecioCapitulo;
    // Casillas que dicen cosas distintas en los dos campos: es información sobre
    // el archivo, y se enseña (el campo 3 manda, salvo DN y DD, abajo).
    const pares=[[1,10,'DN','unidades de medición'],[2,11,'DD','dimensiones de medición'],
      [3,12,'DS','total de medición'],[4,5,'DR/DRS','rendimiento de descomposición'],
      [5,8,'DI','importe de cada línea'],
      [7,7,'DC/DUO','precio de partida'],[8,2,'DM/DC','importes']];
    // (La casilla 6 del campo 1, DP, no se compara con DES: en la norma son cosas
    // distintas, y el ejemplo oficial pone DP 2 y DES 5.)
    for(const [a,b,sigla,que] of pares){
      const x=num(f1[a-1]), y=num(f3[b-1]);
      if(x!==y) P.avisosK.push({sigla,que,casilla1:a,casilla3:b,
        campo1:(f1[a-1]||'').trim(), campo3:(f3[b-1]||'').trim()});
    }
  }
  // DN (unidades de una línea de medición): manda el campo 3; si su casilla está
  // vacía, el campo 1; si las dos están vacías, no se redondea. Presto es una
  // excepción: no las redondea nunca (CADENAS.presto.unidades).
  const y=f3?num(f3[9]):null;
  K.decNum=y!==null?y:num(f1[0]);
  // DD (dimensiones): si los dos campos dicen lo mismo, ese valor; si se
  // contradicen o el campo 1 está vacío, no se redondea.
  const d1=num(f1[1]);
  K.decDim=!f3?d1:(d1===num(f3[10])?d1:null);
  for(const tok of f1){
    const t=tok.trim();
    if(t && num(t)===null){ P.moneda=t; break; }
  }
}

function regC(c){
  // ~C | CODIGO | UNIDAD | RESUMEN | PRECIO\PRECIO2... | FECHA | TIPO |
  const codigo=campo(c,1).split('\\')[0].trim();
  if(!codigo) return;
  const con=getOrCreate(codigo);
  const unidad=campo(c,2).trim(), resumen=campo(c,3).trim();
  con.unidad = unidad || con.unidad;
  con.resumen = resumen || con.resumen;
  const precios=campo(c,4).split('\\').map(s=>s.trim()).filter(s=>s!=='');
  // Solo la primera columna de precios (la del presupuesto); el resto son
  // bancos de referencia del autor y se ignoran a propósito.
  if(precios.length){ con.precioRaw=precios[0]; con.numPrecios=precios.length; }
  const fecha=campo(c,5).trim(); if(fecha) con.fecha=fecha;
  const tipoF=campo(c,6).trim(); if(tipoF) con.tipoF=tipoF;
}

function regD(c){
  // ~D | PADRE | HIJO\FACTOR\RENDIMIENTO\HIJO2\... |
  const codPadre=campo(c,1).trim();
  if(!codPadre) return;
  const padre=getOrCreate(codPadre);
  const partes=campo(c,2).split('\\');
  for(let i=0;i<partes.length;i+=3){
    let cod=(partes[i]||'').trim();
    if(!cod) continue;
    // Presto 8.8 omite el # final en las referencias del ~D
    if(!get(cod) && get(cod+'#')) cod=cod+'#';
    padre.hijos.push({codigo:cod,
      factorRaw:(partes[i+1]||'').trim(),
      rendRaw:(partes[i+2]||'').trim()});
    getOrCreate(cod);
  }
}

function regT(c){
  const codigo=campo(c,1).trim();
  if(!codigo) return;
  getOrCreate(codigo).texto=campo(c,2).replace(/^\n+/,'').trimEnd();
}

function regM(c){
  // ~M | PADRE\HIJO | POSICION | TOTAL | TIPO\COMENTARIO\N\LONG\ANCHO\ALTO\... |
  const rel=campo(c,1);
  let codPadre='', codHijo='';
  if(rel.includes('\\')){
    const t=rel.split('\\');
    codPadre=t[0].trim(); codHijo=(t[1]||'').trim();
  }else{
    codHijo=rel.trim();
  }
  if(!codHijo) return;
  const con=getOrCreate(codHijo);
  const med={totalRaw:campo(c,3).trim(), lineas:[]};
  const partes=campo(c,4).split('\\');
  for(let i=0;i<partes.length;i+=6){
    const g=j=>(i+j<partes.length?partes[i+j].trim():'');
    const [tipoRaw,comentario,nRaw,lRaw,aRaw,hRaw]=[g(0),g(1),g(2),g(3),g(4),g(5)];
    if(comentario || [nRaw,lRaw,aRaw,hRaw].some(x=>x!=='' && parseFloat(x.replace(',','.'))!==0))
      med.lineas.push({tipoRaw,comentario,nRaw,lRaw,aRaw,hRaw});
  }
  // POSICIÓN (campo 2): su último número es la línea que ocupa el hijo en el
  // ~D del padre (FIEBDC-3/2024, registro ~M, pág. 21). Distingue las
  // mediciones de una partida que sale dos veces en el mismo capítulo (Menfis 8,
  // OBB020cdc en las líneas 1 y 8 de 2.2.1.2#). Se guarda con la clave
  // «padre\línea» y, para los archivos sin posición, también con la de solo
  // padre, sin que la segunda medición pise a la primera. Ver medicionDe().
  const padre=codPadre||'__sin_padre__';
  const m=/(\d+)[\s\\]*$/.exec(campo(c,2));   // último número: '2\2\1\2\8' → 8
  const linea=m?parseInt(m[1],10):0;
  med.linea=linea>0?linea:null;
  if(med.linea) con.mediciones.set(padre+'\\'+linea, med);
  if(!con.mediciones.has(padre)) con.mediciones.set(padre, med);
}

// ---- Normalizaciones post-lectura (mismas rarezas que trata BC3Manager) ----
function resolverAliasHash(){
  // El padre de un ~D (y de una ~M) puede venir sin la '#' que lleva su ~C: la
  // norma solo la exige en el ~C. ~C|C12#|… y ~D|C12|… son el mismo concepto, y
  // regD() habrá creado un 'C12' sin ficha con los hijos. Se une con su ficha.
  // TCQ escribe así las clasificaciones de residuos (Girona, ZZ18960). Solo si
  // el concepto sin '#' no tiene ficha propia: dos conceptos reales que solo se
  // distinguen por la '#' no se mezclan.
  for(const c of [...P.conceptos.values()]){
    if(c.codigo.endsWith('#') || !c.hijos.length) continue;
    if(c.resumen || c.precioRaw || c.unidad) continue;
    const dest=get(c.codigo+'#')||get(c.codigo+'##');
    if(!dest) continue;
    dest.hijos.push(...c.hijos);
    for(const [k,v] of c.mediciones) if(!dest.mediciones.has(k)) dest.mediciones.set(k,v);
    if(c.texto && !dest.texto) dest.texto=c.texto;
    P.conceptos.delete(c.codigo);
    for(const o of P.conceptos.values())
      for(const h of o.hijos) if(h.codigo===c.codigo) h.codigo=dest.codigo;
  }
  // Presto emite referencias sin el # final aunque el ~C lo lleve.
  const aliased=new Set();
  for(const con of P.conceptos.values()){
    for(const h of con.hijos){
      if(!h.codigo.endsWith('#') && get(h.codigo+'#')){
        const sin=get(h.codigo), conHash=get(h.codigo+'#');
        if(sin && sin.resumen && !conHash.resumen) conHash.resumen=sin.resumen;
        aliased.add(h.codigo);
        h.codigo=h.codigo+'#';
      }
    }
  }
  for(const cod of aliased){
    const c=get(cod);
    if(!c) continue;
    const vacio=!c.hijos.length && !c.mediciones.size && !c.precioRaw && !c.resumen;
    let referenciado=false;
    for(const otro of P.conceptos.values())
      if(otro.hijos.some(h=>h.codigo===cod)){ referenciado=true; break; }
    if(vacio && !referenciado) P.conceptos.delete(cod);
  }
  // Presto 20: las claves de ~M también vienen sin # ('001' por '001#'), con
  // línea ('001\3') o sin ella.
  for(const con of P.conceptos.values()){
    for(const clave of [...con.mediciones.keys()]){
      const [padre,linea]=clave.split('\\');
      if(padre.endsWith('#') || padre==='__sin_padre__') continue;
      if(!get(padre) && get(padre+'#')){
        con.mediciones.set(padre+'#'+(linea?'\\'+linea:''), con.mediciones.get(clave));
        con.mediciones.delete(clave);
      }
    }
  }
}

// Medición de la partida `c` en `padre`, en la línea `n` (desde 1) de su ~D: la
// de esa línea si el archivo da posición; si no, la de solo padre, salvo que
// diga que es de otra línea; si no, la que no dice padre. Ejemplo: en Menfis 6,
// G3030001 sale en las líneas 2 y 29 de Cap3.2.4#, y solo la 29 tiene ~M.
function medicionDe(c,padre,n){
  if(n){ const m=c.mediciones.get(padre+'\\'+n); if(m) return m; }
  const m=c.mediciones.get(padre);
  if(m && !(n && m.linea && m.linea!==n)) return m;
  return c.mediciones.get('__sin_padre__');
}
// Línea del ~D de `padre` que corresponde a la partida `cod`: la `n` (desde 1)
// si es esa partida; si no se sabe la línea, la primera en que sale.
function lineaD(cod,padre,n){
  const p=get(padre);
  if(!p) return undefined;
  const h=n && p.hijos[n-1];
  return h && h.codigo===cod ? h : p.hijos.find(x=>x.codigo===cod);
}

function clasificarTipos(){
  // Capítulo, partida o elemento simple. Primero lo que el archivo DECLARA (el
  // TIPO, la marca #); solo si no declara nada, se DEDUCE de la estructura.
  // Con ejemplos, el porqué de cada paso y lo que puede hacerlo fallar: sección
  // «Clasificación» del CLAUDE.md.
  const simple=c=>['1','2','3','4'].includes(c.tipoF);
  // ¿Marca el archivo sus capítulos con '#'? Los 29 presupuestos de prueba lo
  // hacen, y Presto no toma por capítulo nada que no la lleve.
  const usaMarca=[...P.conceptos.keys()].some(k=>/[^#]#$/.test(k));
  // Lo que cuelga directamente de un capítulo es una unidad de obra.
  const hijosDeCapitulo=new Set();
  for(const c of P.conceptos.values())
    if(!simple(c) && (c.codigo.endsWith('#') || c.tipoF==='5'))
      for(const h of c.hijos) hijosDeCapitulo.add(h.codigo);
  for(const c of P.conceptos.values()){
    // 1. El TIPO del ~C (FIEBDC-3/2024, pág. 8): 1 mano de obra, 2 maquinaria,
    //    3 material, 4 componente adicional de residuo → elemento simple;
    //    5 clasificación de residuo → agrupa. El 6 («partida alzada») no está en
    //    la norma: viene de BC3manager. Lo que no es de la norma (EU, PA…) se ignora.
    //    Un elemento simple que cuelga de un capítulo se pinta igual en el árbol
    //    y lleva CI (filaNodo, importeCalculado): Presto 8.8 exporta como TIPO 3
    //    partidas sin descomposición, como las tasas de Andratx.
    if(simple(c)){ c.tipo='unitario'; continue; }
    if(c.tipoF==='5'){ c.tipo='capitulo'; continue; }
    if(c.tipoF==='6'){ c.tipo='partida'; continue; }
    // 2. La marca del código (pág. 7, obligatoria en el ~C): '##' raíz, '#'
    //    capítulo, con o sin unidad.
    if(c.codigo.endsWith('#')){ c.tipo='capitulo'; continue; }
    // 3. Archivo que marca sus capítulos: sin '#' no hay capítulo, como en
    //    Presto. Lo que cuelga de un capítulo, se mide o se descompone es
    //    partida (incluida una alzada sin descomposición ni medición, como
    //    999.0016C de Costitx); lo demás, elemento simple.
    if(usaMarca){
      c.tipo=(hijosDeCapitulo.has(c.codigo) || c.mediciones.size || c.hijos.length)?'partida':'unitario';
      continue;
    }
    // 4. Archivo sin ninguna marca '#': se deduce de la estructura.
    //    «Medido»: aparece detrás de la barra en una ~M (~M|DÓNDE\QUÉ|).
    //    «Agrega»: alguno de sus hijos se mide dentro de él.
    const medido=c.mediciones.size>0;
    const agrega=c.hijos.some(h=>{
      const hc=get(h.codigo);
      return hc && (hc.mediciones.has(c.codigo) || hc.codigo.endsWith('##'));
    });
    // a. Las dos cosas: decide la unidad. Una partida puede medir un componente
    //    dentro (Bulevar, VIO.2D160\placa) y tiene unidad; un capítulo de Presto
    //    antiguo con una ~M falsa no la tiene.
    if(medido && agrega) c.tipo=c.unidad?'partida':'capitulo';
    else if(medido) c.tipo='partida';                               // b.
    else if(c.hijos.length && agrega) c.tipo='capitulo';            // c.
    else if(c.hijos.length) c.tipo=c.unidad?'partida':'capitulo';   // d.
    else c.tipo='unitario';                                         // e.
  }
}

function detectarRaiz(){
  for(const cod of P.conceptos.keys())
    if(cod.endsWith('##')){ P.raiz=cod; return; }
  // Sin '##' (Presto 8.8): candidatos = conceptos con hijos que no son hijos de nadie
  const todosHijos=new Set();
  for(const c of P.conceptos.values())
    for(const h of c.hijos){
      todosHijos.add(h.codigo);
      todosHijos.add(h.codigo.replace(/#+$/,''));
    }
  const candidatos=[...P.conceptos.values()].filter(c=>
    c.hijos.length && !todosHijos.has(c.codigo) && !todosHijos.has(c.codigo.replace(/#+$/,'')));
  if(!candidatos.length) return;
  if(candidatos.length===1){ P.raiz=candidatos[0].codigo; return; }
  const raiz=nuevoConcepto('OBRA##');
  raiz.resumen='Presupuesto'; raiz.tipo='capitulo';
  for(const c of candidatos) raiz.hijos.push({codigo:c.codigo,factorRaw:'',rendRaw:''});
  P.conceptos.set('OBRA##',raiz);
  P.raiz='OBRA##';
}

/* ============================================================================
   CÁLCULO

   Todo lo de aquí abajo produce valores CALCULADOS, que en la interfaz van
   siempre separados de los declarados. Replica la cadena de redondeo de Presto
   usando los decimales del ~K del propio archivo — verificada en BC3manager
   contra informes reales (ver ../BC3manager/docs/formato-bc3.md).
   ==========================================================================*/

// ---- Aritmética decimal exacta --------------------------------------------
// Presto redondea mitad-arriba sobre valores DECIMALES. Hacerlo con floats
// binarios se equivoca justo en los empates: 0,015 × 27,49 da 0,41234999… y
// bajaría a 0,4123 en vez de subir a 0,4124. Aquí un decimal es {m,e} = m·10^-e
// con m en BigInt, así que el producto es exacto y el empate se ve.
// String(x) de JS da la representación más corta que reconstruye el float —
// el mismo criterio que str(x) en Python, que es lo que usa BC3manager.

function decFrom(x){
  let s = typeof x==='number' ? String(x) : String(x==null?'':x).trim();
  if(s==='') return {m:0n,e:0};
  let neg=false;
  if(s[0]==='+') s=s.slice(1);
  else if(s[0]==='-'){ neg=true; s=s.slice(1); }
  let exp=0;
  const ie=s.search(/[eE]/);
  if(ie>=0){ exp=parseInt(s.slice(ie+1),10)||0; s=s.slice(0,ie); }
  let e=0;
  const pt=s.indexOf('.');
  if(pt>=0){ e=s.length-pt-1; s=s.slice(0,pt)+s.slice(pt+1); }
  if(!/^\d+$/.test(s)) return {m:0n,e:0};
  let m=BigInt(s);
  e-=exp;
  if(e<0){ m*=10n**BigInt(-e); e=0; }
  return {m:neg?-m:m, e};
}
const decMul=(a,b)=>({m:a.m*b.m, e:a.e+b.e});
const DEC_CERO={m:0n,e:0};

// Suma exacta: se igualan los exponentes y se suman los enteros. Sumar con el
// `+` de JS parece inofensivo porque los sumandos ya vienen redondeados, pero
// 0,88 y 1,70 no existen en binario: `2+1,7+1,15+70+6,16+1,98+0,88+0,88` da
// 84,74999999999999 en vez de 84,75, y eso destruye el empate del redondeo
// siguiente. Un empate es siempre un número acabado en 5, o sea justo los que
// el binario no sabe guardar.
function decAdd(a,b){
  if(a.e===b.e) return {m:a.m+b.m, e:a.e};
  const e=a.e>b.e?a.e:b.e;
  return {m:a.m*10n**BigInt(e-a.e)+b.m*10n**BigInt(e-b.e), e};
}
// División con dígitos de guarda. Al contrario que la suma y el producto, aquí
// no siempre hay resultado exacto (84,75 ÷ 7 no se acaba), así que se calcula
// con margen y quien llama redondea después.
function decDiv(a,b,dec){
  if(b.m===0n) return DEC_CERO;
  const e=dec+8;
  let num=a.m, den=b.m;
  const k=b.e-a.e+e;
  if(k>=0) num*=10n**BigInt(k); else den*=10n**BigInt(-k);
  const neg=(num<0n)!==(den<0n);
  const A=num<0n?-num:num, B=den<0n?-den:den;
  let q=A/B;
  if((A%B)*2n>=B) q+=1n;
  return {m:neg?-q:q, e};
}

// Redondeo mitad-arriba: en el empate se aleja del cero (ROUND_HALF_UP).
function decRound(d,dec){
  if(d.e<=dec) return {m:d.m*10n**BigInt(dec-d.e), e:dec};
  const p=10n**BigInt(d.e-dec);
  const neg=d.m<0n, a=neg?-d.m:d.m;
  let q=a/p;
  if((a%p)*2n>=p) q+=1n;
  return {m:neg?-q:q, e:dec};
}
function decNum(d){
  const neg=d.m<0n;
  let s=(neg?-d.m:d.m).toString();
  if(d.e>0){
    s=s.padStart(d.e+1,'0');
    s=s.slice(0,s.length-d.e)+'.'+s.slice(s.length-d.e);
  }
  return (neg?-1:1)*Number(s);
}
const redondea=(x,dec)=>decNum(decRound(decFrom(x),dec));
const multRed=(a,b,dec)=>decNum(decRound(decMul(decFrom(a),decFrom(b)),dec));

// Cadena cruda del archivo → número. Admite coma o punto decimal; vacío → 0.
function toNum(raw){
  if(raw==null) return 0;
  const s=String(raw).trim().replace(',','.');
  if(s==='') return 0;
  const v=parseFloat(s);
  return isFinite(v)?v:0;
}

// ---- Precio de cada concepto (de abajo arriba) -----------------------------
// Un hijo cuyo código empieza por '%' (o cuya unidad es '%') no es
// precio × rendimiento: se aplica sobre el acumulado de las líneas ANTERIORES
// de la misma descomposición. Por eso se recorre en orden con suma corriente.
function esPorcentaje(c){
  if(!c) return false;
  if((c.unidad||'').trim()==='%') return true;
  return /[%&]/.test(c.codigo||'');   // la norma: basta con que el código lo lleve
}
// El prefijo del código de un porcentaje es una MÁSCARA: dice sobre qué líneas
// anteriores se aplica. `%0700` no tiene prefijo y va sobre todas; `A%AUX00250`
// solo sobre las que empiezan por 'A', la mano de obra. Ignorarla hacía que
// Nova EBAR y Bulevar descuadraran en 37 partidas.
function mascaraPct(cod){
  const m=(cod||'').match(/^([^%&]*)[%&]/);
  return m?m[1]:'';
}
// Cantidad de una línea del ~D: factor × rendimiento, y un campo vacío vale 1
// (pero un 0 explícito vale 0 — es una partida que no se mide en ese padre).
const cantidadHijo=h=>
  (h.factorRaw===''?1:toNum(h.factorRaw))*(h.rendRaw===''?1:toNum(h.rendRaw));
// La misma cantidad, redondeada como la norma (en decimal exacto).
// decRend: decimales del rendimiento y del producto (DRS en una descomposición,
// DS en un capítulo). El factor va antes a DFS y el rendimiento a decRend, por
// separado, como anota el ejemplo oficial de FIEBDC.
function cantidadRedondeada(h,decRend){
  const f=decFrom(h.factorRaw===''?1:toNum(h.factorRaw));
  const r=decFrom(h.rendRaw===''?1:toNum(h.rendRaw));
  if(!K.activo) return decMul(f,r);
  return decRound(decMul(decRound(f,K.decFactor),decRound(r,decRend)),decRend);
}
// Decimales del coste directo de una partida o compuesto.
// Decimales de la suma de costes directos, igual para todos los programas: DI si
// hay campo 3 («sumatorio de los costes directos de la unidad de obra»), DP
// (casilla 6) si solo hay campo 1. Presto, con DUO (CADENAS.presto.cdDUO).
const decCD=()=>!K.activo?4:(cadena().cdDUO?K.decPrecioPartida:K.decSumaCD);

function calcularPrecios(){
  const memo=new Map(), enProceso=new Set();
  function precioDe(cod){
    if(memo.has(cod)) return memo.get(cod);
    const c=get(cod);
    if(!c) return 0;
    // Hoja: su precio es dato. Presto guarda los precios de conceptos básicos
    // ya redondeados a DecNat; si el ~C trae más decimales hay que redondear
    // ANTES de multiplicar por el rendimiento o el subtotal arrastra el error.
    if(!c.hijos.length){
      let p=toNum(c.precioRaw);
      if(K.activo && c.tipo==='unitario') p=redondea(p,K.decNatural);
      memo.set(cod,p); c.precioCalc=p;
      return p;
    }
    if(enProceso.has(cod)){          // ciclo en el archivo: cortar por lo sano
      const p=toNum(c.precioRaw);
      memo.set(cod,p);
      return p;
    }
    enProceso.add(cod);
    // El acumulado va en decimal exacto de principio a fin: ver decAdd().
    // Las líneas se guardan una a una porque un porcentaje con máscara no suma
    // el acumulado entero, solo las líneas que casan con su prefijo.
    // sinPct: la misma suma sin las líneas %, solo para el aviso de explicaSinPct().
    let total=DEC_CERO, sinPct=DEC_CERO, hayPct=false;
    const lineas=[];
    for(const h of c.hijos){
      const hc=get(h.codigo);
      // La cantidad se redondea ANTES de multiplicar por el precio, y es la ya
      // redondeada la que multiplica (ejemplo oficial de FIEBDC, nota *3).
      const cant=cantidadRedondeada(h,K.decCantRend);
      let sub;
      if(hc && esPorcentaje(hc)){
        const pref=mascaraPct(h.codigo);
        const base = pref===''
          ? total
          : lineas.reduce((a,l)=>l.codigo.startsWith(pref)?decAdd(a,l.sub):a, DEC_CERO);
        const precioPct=precioDe(h.codigo);
        if(cadena().pct==='presto' && precioPct){
          // Presto lo trata como una cantidad implícita sobre esa base:
          //   cantidad = base × coef / precio_%   (coef 0,07 · precio_% 7)
          const pp=decFrom(precioPct);
          let qty=decDiv(decMul(base,cant),pp,K.activo?K.decCantRend:12);
          if(K.activo) qty=decRound(qty,K.decCantRend);
          sub=decMul(pp,qty);
        }else{
          // La norma: base × coeficiente, y el importe a DI.
          sub=decMul(base,cant);
        }
      }else{
        let ph=decFrom(precioDe(h.codigo));
        // Un compuesto (algo con descomposición) dentro de otro: la norma usa su
        // coste directo redondeado a DEC (el ejemplo oficial: 58,6179 → 58,618).
        if(K.activo && hc && hc.hijos.length)
          ph=decRound(ph,K.decCompuesto);
        sub=decMul(ph,cant);
      }
      if(K.activo) sub=decRound(sub,K.decSubtotal);
      lineas.push({codigo:h.codigo, sub});
      total=decAdd(total,sub);
      if(hc && esPorcentaje(hc)) hayPct=true; else sinPct=decAdd(sinPct,sub);
    }
    enProceso.delete(cod);
    const decTotal=K.activo ? (c.tipo==='capitulo'?K.decPrecioCapitulo:decCD()) : 4;
    const p=decNum(decRound(total,decTotal));
    c.cdSinPct=hayPct?decNum(decRound(sinPct,decTotal)):null;
    memo.set(cod,p); c.precioCalc=p;
    return p;
  }
  for(const cod of P.conceptos.keys()) precioDe(cod);
}

// ---- Mediciones ------------------------------------------------------------
// La medición recalculada desde las líneas NO entra en el importe (que usa la
// cantidad declarada, ver cantidadImporte): es una comprobación, y se enseña al
// lado de la declarada en verde o en rojo. Reglas, comprobadas con Presto 8.8 y
// con los presupuestos de prueba (CLAUDE.md, «Medición recalculada»):
//   · las DIMENSIONES (longitud, anchura, altura) se redondean a DD antes de
//     multiplicar; las UNIDADES no (0,0475 de altura pasa a 0,05; 0,045
//     unidades se quedan así). El parcial va a DSP y el total a DS.
//   · un factor a 0 o vacío es neutro: una línea «5 / 0 / 0 / 0» mide 5, no 0.
//   · las líneas de tipo 1 y 2 son subtotales: se enseñan, no suman.
//   · tipo 3: el comentario es una fórmula con a b c d (las cuatro columnas) y
//     p (pi). Según la norma vale para su línea y las siguientes hasta otra
//     fórmula, y no se multiplica por nada más. TCQ lo hace así (Girona: 9 de 10
//     al milésimo); Presto 8.8 la aplica solo a su línea.

// Evaluador de fórmulas de medición. Propio, sin eval ni Function: un BC3 no
// puede ejecutar código. Gramática: suma := prod (('+'|'-') prod)* ;
// prod := un (('*'|'/') un)* ; un := ('-'|'+') un | pot ; pot := prim ('^' un)? ;
// prim := número | a | b | c | d | p | '(' suma ')'. Devuelve NaN si no es válida.
function evaluarFormula(expr,v){
  const s=String(expr||'').replace(/\s+/g,'').toLowerCase();
  let i=0;
  const fallo=()=>{ throw 0; };
  const prim=()=>{
    const ch=s[i];
    if(ch==='('){ i++; const x=suma(); if(s[i]!==')') fallo(); i++; return x; }
    if('abcd'.includes(ch) && ch){ i++; return v[ch]; }
    if(ch==='p'){ i++; return Math.PI; }
    const m=/^\d+(?:[.,]\d*)?|^[.,]\d+/.exec(s.slice(i));
    if(!m) fallo();
    i+=m[0].length; return parseFloat(m[0].replace(',','.'));
  };
  const un=()=>{
    if(s[i]==='-'){ i++; return -un(); }
    if(s[i]==='+'){ i++; return un(); }
    const b=prim();
    if(s[i]==='^'){ i++; return Math.pow(b,un()); }
    return b;
  };
  const prod=()=>{
    let x=un();
    while(s[i]==='*'||s[i]==='/'){ const o=s[i++]; const y=un(); x=o==='*'?x*y:x/y; }
    return x;
  };
  const suma=()=>{
    let x=prod();
    while(s[i]==='+'||s[i]==='-'){ const o=s[i++]; const y=prod(); x=o==='+'?x+y:x-y; }
    return x;
  };
  if(!s) return NaN;
  try{ const r=suma(); return (i===s.length && isFinite(r))?r:NaN; }
  catch(e){ return NaN; }
}

// Cómo se redondean los factores de una línea antes de multiplicarlos: lo que
// pide el ~K (DN y DD, ver regK). Texto para los tooltips.
function reglaMedicion(){
  if(!K.activo) return 'sin redondear (el archivo no trae ~K)';
  const f=(d,q)=>d==null?`${q} sin redondear`:`${q} a ${d} decimales`;
  return `con el ~K: ${f(K.decDim,'dimensiones')}, ${f(cadena().unidades?K.decNum:null,'unidades')}`;
}

// Valor de cada línea de una ~M, en orden: {valor, formula, heredada, subtotal}.
// valor NaN = fórmula que no se puede evaluar.
// `decLinea` (opcional): redondear las dimensiones y el parcial de cada línea a
// esos decimales en lugar de los del ~K. Solo para probar el RedParc de Presto
// (ver comprobarMedicion); las unidades siguen como siempre.
// Con el ~K se piden varias veces por medición (la fila del árbol, el panel de
// detalle, su comprobación), así que se calculan una vez y se guardan. Cada
// archivo trae mediciones nuevas: las de uno no sirven para otro.
const cacheParciales=new WeakMap();
function parcialesMedicion(med,decLinea){
  const conLinea=decLinea!=null;
  if(!conLinea && cacheParciales.has(med)) return cacheParciales.get(med);
  const out=[];
  let vigente=null;
  const decPar=conLinea?decLinea:K.decParcial;
  const dim=x=>conLinea?redondea(toNum(x),decLinea)
    : K.activo&&K.decDim!=null?redondea(toNum(x),K.decDim):toNum(x);
  const uds=x=>K.activo&&K.decNum!=null&&cadena().unidades?redondea(toNum(x),K.decNum):toNum(x);
  for(const ln of med.lineas){
    const t=ln.tipoRaw;
    // Subtotales (tipo 1 y 2): según la norma valen 0 aunque lleven números. En
    // Presto, si llevan números, cuentan como una línea normal (CADENAS.subtotales).
    const conDatos=[ln.nRaw,ln.lRaw,ln.aRaw,ln.hRaw].some(x=>toNum(x)!==0);
    if((t==='1'||t==='2') && (!conDatos || !cadena().subtotales)){ out.push({valor:0,formula:null,heredada:false,subtotal:true}); continue; }
    if(t==='3' && ln.comentario) vigente=ln.comentario;
    if(vigente!==null && (t==='3' || (t==='' && cadena().formulaHereda))){
      const r=evaluarFormula(vigente,{a:uds(ln.nRaw),b:dim(ln.lRaw),c:dim(ln.aRaw),d:dim(ln.hRaw)});
      out.push({valor:isFinite(r)?(K.activo||conLinea?redondea(r,decPar):r):NaN,
                formula:vigente, heredada:t!=='3'});
      continue;
    }
    // Línea normal: producto exacto de los factores no nulos.
    const fs=[uds(ln.nRaw),dim(ln.lRaw),dim(ln.aRaw),dim(ln.hRaw)].filter(x=>x!==0);
    if(!fs.length){ out.push({valor:0,formula:null,heredada:false}); continue; }
    let acc={m:1n,e:0};
    for(const x of fs) acc=decMul(acc,decFrom(x));
    out.push({valor:K.activo||conLinea?decNum(decRound(acc,decPar)):fs.reduce((a,b)=>a*b,1),
              formula:null, heredada:false});
  }
  if(!conLinea) cacheParciales.set(med,out);
  return out;
}

function totalMedicion(med,decLinea){
  if(!med) return 0;
  // Sin líneas de detalle es una partida alzada: vale el total declarado.
  if(!med.lineas.length) return toNum(med.totalRaw);
  let suma=DEC_CERO;
  for(const p of parcialesMedicion(med,decLinea)){
    if(!isFinite(p.valor)) return NaN;
    suma=decAdd(suma,decFrom(p.valor));
  }
  return K.activo?decNum(decRound(suma,K.decCantMed)):decNum(suma);
}

// Comprueba una medición contra un valor declarado, al último decimal (DS).
// Devuelve {valor, cuadra, redParc}; cuadra null si no hay con qué comparar.
// RedParc: en Presto cada partida puede redondear las dimensiones y la cantidad
// de sus líneas con sus propios decimales (campo «RedParc» del concepto, manual
// de Presto, «Mediciones · Dimensiones»), y el BC3 no tiene sitio para ese dato.
// Si una medición de Presto no cuadra con el ~K, se prueba el mismo número de
// decimales, de 0 a 4, para las dimensiones y la cantidad de cada línea; el
// resto, igual. Si alguno reproduce lo declarado, redParc = esos decimales (el
// menor) y valorRedParc = el total que sale con ellos: la medición no cuadra,
// pero queda explicada. Si no, los dos son null.
// Caso que lo motivó: GMTGRF02 de Nova EBAR, que solo cuadra con 3.
function comprobarMedicion(med,declaradoRaw){
  const dec=K.activo?K.decCantMed:3;
  const decl=String(declaradoRaw||'').trim();
  const valor=totalMedicion(med);
  const r={valor, cuadra:null, redParc:null, valorRedParc:null};
  if(decl==='' || !isFinite(valor)) return r;
  const igual=v=>redondea(v,dec).toFixed(dec)===redondea(toNum(decl),dec).toFixed(dec);
  r.cuadra=igual(valor);
  if(r.cuadra || K.cadena!=='presto' || !med.lineas.length) return r;
  for(let d=0; d<=4; d++){
    const v=totalMedicion(med,d);
    if(isFinite(v) && igual(v)){ r.redParc=d; r.valorRedParc=v; break; }
  }
  return r;
}
function medicionCalculada(cod,padre,n){
  const c=get(cod);
  if(!c) return 0;
  return totalMedicion(medicionDe(c,padre,n));
}

// Cantidad con la que se calcula el importe: la que DECLARA el archivo para
// (cod, padre), en la línea `n` del ~D del padre. Es el rendimiento de esa línea
// (factor × rendimiento), que según la norma debe coincidir con el total de la
// ~M y es lo que Presto toma al importar (en los 29 presupuestos de prueba
// coinciden 59.247 veces de 59.248). Si el padre no lo lista en su ~D, el total
// de la ~M. La medición recalculada desde las líneas no entra en el importe: es
// una comprobación aparte. Una partida que sale dos veces en un capítulo lleva
// en cada línea su cantidad: Menfis 8 2.2.1.2# y Metro UIB 13.1.6.2# solo
// cuadran así.
function cantidadImporte(cod,padre,n){
  const h=lineaD(cod,padre,n);
  // La norma redondea a DS (total de medición) la cantidad de la partida en su
  // capítulo: 1,02 × 94,7332 = 96,6279 en el ejemplo oficial.
  if(h) return K.activo
    ? decNum(cantidadRedondeada(h,K.decCantMed)) : cantidadHijo(h);
  const c=get(cod);
  const med=c && medicionDe(c,padre,n);
  return med && med.totalRaw!=='' ? toNum(med.totalRaw) : 0;
}

// ---- Precio con CI e importes ---------------------------------------------
// El estándar define el precio de una unidad de obra como coste directo +
// coste indirecto, y Presto aplica el % del ~K a todas las partidas por igual.
// Las líneas '%' internas del desglose ya están dentro del CD: son un coste
// más, NO el CI global, así que el CI se aplica igualmente por encima.
// `enCapitulo`: el concepto cuelga directamente de un capítulo. Todo lo que
// cuelga de un capítulo es una unidad de obra y lleva CI, diga lo que diga su
// TIPO (Presto 8.8 exporta como TIPO 3 partidas sin descomposición, como las
// tasas de Andratx, y sigue aplicándoles el CI).
function precioConCI(cod,enCapitulo){
  const c=get(cod);
  if(!c) return 0;
  const cd=c.precioCalc!==null?c.precioCalc:toNum(c.precioRaw);
  if(!(c.tipo==='partida' || enCapitulo)) return cd;
  return sumarCI(cd);
}
// Coste directo + CI, redondeado como el precio de una partida.
function sumarCI(cd){
  if(!K.activo) return K.ciPct?redondea(cd*(1+K.ciPct),2):cd;
  // La norma, igual para todos los programas. Con campo 3, el CI se redondea con
  // DI y el precio con DUO (ejemplo oficial: 98,3980 + 4,4279 = 102,8259 →
  // 102,83). Con solo campo 1, que no dice nada del CI, el precio con CI se
  // redondea con DC (casilla 7). Siempre, también con CI 0.
  if(K.campo3){
    const ci=decRound(decMul(decFrom(cd),decFrom(K.ciPct)),K.decSubtotal);
    return decNum(decRound(decAdd(decFrom(cd),ci),K.decPrecioPartida));
  }
  return multRed(cd,1+K.ciPct,K.decPrecioPartida);
}

const cacheImporte=new Map();
// Importe de `cod` en `padre`, en la línea `n` (desde 1) del ~D del padre. La
// línea solo importa a una partida (su cantidad es la de esa línea); un
// capítulo vale lo mismo en cualquier línea.
// `sinCIAlz`: calcula como la opción CalcIndAlz de Presto, sin sumar el CI a
// las partidas sin descomposición (ver explicaCalcIndAlz). Solo para el aviso.
function importeCalculado(cod,padre,n,sinCIAlz){
  const c=get(cod);
  const esCap=!!(c && c.tipo==='capitulo' && c.hijos.length);
  const clave=(sinCIAlz?'alz:':'')+padre+'>'+cod+(!esCap && n?'\\'+n:'');
  if(cacheImporte.has(clave)) return cacheImporte.get(clave);
  cacheImporte.set(clave,0);            // corta ciclos mientras se resuelve
  let v=0;
  if(c){
    if(esCap){
      // Importe de capítulo = SIEMPRE la suma de los importes de sus hijos.
      let t=0;
      c.hijos.forEach((h,i)=>{ t+=importeCalculado(h.codigo,cod,i+1,sinCIAlz); });
      v=redondea(t,K.activo?K.decImporte:2);
    }else{
      // Partida: precio (con CI) × cantidad declarada en su línea.
      const enCap=!!(get(padre) && get(padre).tipo==='capitulo');
      const q=cantidadImporte(cod,padre,n);
      const precio=sinCIAlz && enCap && !c.hijos.length && c.tipo!=='capitulo'
        ?(c.precioCalc!==null?c.precioCalc:toNum(c.precioRaw))   // sin CI
        : precioConCI(cod,enCap);
      v=K.activo?multRed(precio,q,K.decImporte):redondea(precio*q,2);
    }
  }
  cacheImporte.set(clave,v);
  return v;
}

// ---- CalcIndAlz de Presto ---------------------------------------------------
// Presto tiene una opción, CalcIndAlz, para no sumar el CI a las partidas sin
// descomposición (sin ~D propio), y el .bc3 no la guarda. Ejemplo: en Costitx
// (Presto 8.8) el capítulo 03# lleva 800.0001 a 1.200 € × 1; el archivo
// declara 1.200 € y, sumando el 6 % de CI, sale 1.272 €.
// Si un importe no cuadra sumando el CI a todo, y sí cuadra exactamente
// calculándolo con la opción, queda «explicado»: en ámbar, ni verde ni rojo.
// La opción vale para todo el presupuesto, así que el recálculo la aplica a
// todo lo que cuelga de él: un capítulo que contiene otro explicado hereda la
// explicación solo si, con ella, también cuadra. Solo en archivos de Presto.
// `calcSinCI`: función que da el importe calculado con la opción. Devuelve ese
// importe si lo explica, o null.
function explicaCalcIndAlz(valor,declaradoRaw,calcSinCI){
  if(K.cadena!=='presto') return null;
  const d=String(declaradoRaw||'').trim();
  if(!/^[+-]?\d+(?:[.,]\d+)?$/.test(d)) return null;
  const dec=K.activo?K.decImporte:2;
  const cuadra=v=>redondea(toNum(d),dec).toFixed(dec)===redondea(v,dec).toFixed(dec);
  if(cuadra(valor)) return null;
  const sinCI=calcSinCI();
  return cuadra(sinCI)?sinCI:null;
}

// ---- Lo que se contrasta con lo declarado --------------------------------
// Lo que se contrasta con el ~C de una partida: su coste directo, o su precio
// con CI en los programas que lo declaran así (K.cPartida, TCQ 5). `sinPct` es
// ese mismo número calculado sin las líneas % de la descomposición (null si no
// tiene ninguna).
function precioContrastable(cod,c){
  const conCI=K.cPartida==='conCI' && c.tipo==='partida';
  return {
    conCI,
    valor:  conCI?precioConCI(cod,true):c.precioCalc,
    sinPct: c.cdSinPct===null?null:(conCI?sumarCI(c.cdSinPct):c.cdSinPct),
    dec:    K.activo?(conCI?K.decPrecioPartida:decCD()):2,
  };
}
// Precio de una partida que no cuadra con lo que declara su ~C, pero sí con su
// descomposición sin las líneas % (medios auxiliares). Así escribe TCQ 6 el
// precio, aunque sus capítulos sí suman esas líneas (docs/formato-bc3.md,
// apartado 10.6). No mira el programa ni el código del %: solo se prueba cuando
// el precio no cuadra, y se quitan todas las líneas %. Devuelve el precio sin
// las líneas % si lo explica, o null.
function explicaSinPct(cod,c){
  if(c.tipo!=='partida') return null;
  const pc=precioContrastable(cod,c);
  if(pc.sinPct===null || pc.valor===null) return null;
  const d=String(c.precioRaw||'').trim();
  if(!/^[+-]?\d+(?:[.,]\d+)?$/.test(d)) return null;
  const decl=redondea(toNum(d),pc.dec).toFixed(pc.dec);
  if(decl===pc.valor.toFixed(pc.dec)) return null;
  return decl===pc.sinPct.toFixed(pc.dec)?pc.sinPct:null;
}

// Cantidad que declara el archivo para (cod, padre) en la línea `n` del ~D del
// padre, la misma que usa el importe: el rendimiento de esa línea; si no lo
// lista, el total de la ~M. Ambos son datos declarados y la norma exige que
// coincidan.
function cantidadDeclarada(cod,padre,n){
  const c=get(cod);
  if(!c) return {raw:'',origen:''};
  const h=lineaD(cod,padre,n);
  if(h && h.rendRaw!=='') return {raw:h.rendRaw,origen:'~D'};
  const med=medicionDe(c,padre,n);
  if(med && med.totalRaw!=='') return {raw:med.totalRaw,origen:'~M'};
  return {raw:'',origen:''};
}

/* ============================================================================
   EL RESULTADO

   Todo lo que enseña la pantalla, calculado de una vez y con su veredicto. Es
   un objeto sencillo, sin Map ni funciones, para que pueda viajar como JSON
   desde un servidor. Lo declarado va tal cual (campos *Raw); lo calculado, como
   cadena con sus decimales ya puestos ("1234.50"), para que la pantalla no
   tenga que redondear nada.

   Un valor calculado que se contrasta con lo declarado es un objeto
   {v, txt, ...}, con el veredicto en `v`:
     ok    cuadra al último decimal (verde)
     mal   no cuadra (rojo); `dif`, la diferencia
     solo  el archivo no declara nada con que compararlo (sin color)
     expl  no cuadra, pero lo explica algo que el .bc3 no guarda (ámbar):
           `alz` (CalcIndAlz de Presto), `sinPct` (precio sin sus líneas %) o
           `redParc` y `txtRP` (RedParc de Presto)
     nan   alguna fórmula de medición no se puede evaluar
   Si no hay nada que calcular, en su lugar va null.

   resultado = {
     version, programa, rotulos, tieneK, ciRaw, ggRaw, biRaw, bajaRaw, ivaRaw,
     avisosK, registros (cuántos hay de cada tipo), raiz (su código),
     calculo: {kActivo, cadena, nombre, reglaMedicion},
     pem,                  la suma de los capítulos de primer nivel
     conceptos: [{codigo, resumen, unidad, tipo, tipoF, precioRaw, fecha, texto,
                  hijos: [{codigo, factorRaw, rendRaw, fila}],
                  precio,  su precio calculado (ver precioCalculado)
                  desglose}],          (ver desglosePartida)
     mediciones: [{codigo, padre, totalRaw, lineas, parciales, comprobacion}],
   }
   `fila`, en los hijos de un capítulo y de la raíz: lo que enseña la fila del
   árbol de ese hijo en esa línea (ver filaDe).
   ==========================================================================*/

// Un valor calculado como texto, con sus decimales: 1234.5 → "1234.50".
const txtDec=(v,dec)=>redondea(v,dec).toFixed(dec);

// Contraste de un valor calculado con lo que declara el archivo. Cuadra si el
// declarado, redondeado a los mismos decimales, es idéntico: no hay tolerancia
// arbitraria, o cuadra al último decimal o no cuadra.
function contraste(valor,declaradoRaw,dec){
  if(valor==null || !isFinite(valor)) return null;
  const txt=txtDec(valor,dec);
  const d=String(declaradoRaw||'').trim();
  if(d==='' || !/^[+-]?\d+(?:[.,]\d+)?$/.test(d)) return {v:'solo', txt};
  const decl=redondea(toNum(declaradoRaw),dec);
  if(decl.toFixed(dec)===valor.toFixed(dec)) return {v:'ok', txt};
  return {v:'mal', txt, dif:txtDec(redondea(valor-decl,dec),dec)};
}

// Precio calculado de un concepto, contra el que declara su ~C. Un capítulo no
// tiene precio unitario: lo que declara su ~C es un importe (ver importeDeFila).
// `que`: 'recurso' (su precio es dato, a DES), 'cd' (coste directo: suma de su
// descomposición) o 'conCI' (precio con CI, como lo declara TCQ 5).
function precioCalculado(cod,c){
  if(c.tipo==='capitulo') return null;
  let r;
  if(!c.hijos.length){
    r=contraste(c.precioCalc,c.precioRaw,K.activo?K.decNatural:2);
    if(r) r.que='recurso';
    return r;
  }
  const pc=precioContrastable(cod,c);
  const sinPct=explicaSinPct(cod,c);
  r=sinPct!==null ? {v:'expl', txt:txtDec(pc.valor,pc.dec), sinPct:txtDec(sinPct,pc.dec)}
                  : contraste(pc.valor,c.precioRaw,pc.dec);
  if(r) r.que=pc.conCI?'conCI':'cd';
  return r;
}

// Importe de `cod` en `padre`, en la línea `n` del ~D del padre:
//   capítulo → suma de los importes de sus hijos, contra el total que declara
//              su ~C. Es la comprobación que más descuadres destapa.
//   partida  → precio con CI × cantidad declarada. El archivo no declara
//              importes de partida (guarda precio y cantidad por separado), así
//              que no hay con qué contrastarlo: 'solo'. Lleva `precio`, el
//              precio con CI, y `cero` si sale 0 (el árbol no lo enseña).
function importeDeFila(cod,padre,c,n){
  const dec=K.activo?K.decImporte:2;
  const imp=importeCalculado(cod,padre,n);
  if(c.tipo==='capitulo'){
    const alz=c.hijos.length?explicaCalcIndAlz(imp,c.precioRaw,()=>importeCalculado(cod,padre,n,true)):null;
    return alz!==null ? {v:'expl', txt:txtDec(imp,dec), alz:txtDec(alz,dec)}
                      : contraste(imp,c.precioRaw,dec);
  }
  const enCap=!!(get(padre) && get(padre).tipo==='capitulo');
  return {v:'solo', txt:txtDec(imp,dec), cero:!imp,
          precio:txtDec(precioConCI(cod,enCap),K.activo?K.decPrecioPartida:2)};
}

// Medición recalculada desde sus líneas, contra un valor declarado, con los
// decimales de DS: verde si lo reproduce redondeando como pide el ~K, rojo si
// no; ámbar si no cuadra pero lo explica un RedParc (ver comprobarMedicion).
function contrasteMedicion(med,declaradoRaw){
  const dec=K.activo?K.decCantMed:3;
  const r=comprobarMedicion(med,declaradoRaw);
  if(!isFinite(r.valor)) return {v:'nan'};
  const txt=txtDec(r.valor,dec);
  if(r.cuadra===null) return {v:'solo', txt};
  if(r.redParc!==null) return {v:'expl', txt, redParc:r.redParc, txtRP:txtDec(r.valorRedParc,dec)};
  return {v:r.cuadra?'ok':'mal', txt};
}

// Desglose del precio de una partida, como el informe de Presto:
//   suma la partida (CD) + costes indirectos + redondeo = total partida.
// `ci` y `redondeo` son null si el ~K no declara CI. `contraste`: el ~C contra
// el CD, salvo en TCQ 5, que declara el precio con CI (null si el ~C no declara
// precio); `sinPct` si no cuadra pero sí sin las líneas % (explicaSinPct).
function desglosePartida(cod,c){
  const dp=K.activo?K.decPrecioPartida:2;
  const cd=c.precioCalc!==null?c.precioCalc:0;   // coste directo calculado
  const total=precioConCI(cod,true);             // CD + CI, ya redondeado
  const ciImp=K.activo&&K.campo3                  // importe del CI sobre el CD
    ? redondea(cd*K.ciPct,K.decSubtotal) : cd*K.ciPct;
  const dsum=K.activo?Math.max(decCD(),K.decSubtotal):4;
  const d={suma:txtDec(cd,dsum), ci:null, redondeo:null, total:txtDec(total,dp), contraste:null};
  if(K.ciPct){ d.ci=txtDec(ciImp,dsum); d.redondeo=txtDec(total-cd-ciImp,dsum); }
  const declara=String(c.precioRaw||'').trim();
  if(declara==='') return d;
  const conCI=K.cPartida==='conCI';
  let dec, valor, cuadra;
  if(conCI){
    dec=dp; valor=total;
    cuadra=redondea(toNum(declara),dp).toFixed(dp)===total.toFixed(dp);
  }else{
    dec=K.activo?decCD():2; valor=cd;
    cuadra=redondea(toNum(declara),dec).toFixed(dec)===redondea(cd,dec).toFixed(dec);
  }
  const sinPct=cuadra?null:explicaSinPct(cod,c);
  d.contraste={conCI, cuadra, txt:txtDec(valor,dec), sinPct:sinPct!==null?txtDec(sinPct,dec):null};
  return d;
}

// Fila del árbol: `cod` en la línea `n` (desde 1) del ~D de `padre`. Lleva lo
// que depende de la línea; el precio depende solo del concepto y va en él.
// Una partida puede salir dos veces en el mismo capítulo, y cada fila lleva
// los datos de su línea: cantidad, medición e importe.
function filaDe(cod,padre,n,indiceMed){
  const c=get(cod);
  if(!c) return null;   // un ~D nombra un hijo que no existe: no se pinta
  const cantidad=cantidadDeclarada(cod,padre,n);
  const med=medicionDe(c,padre,n);
  const f={
    cantidad,                                 // {raw, origen: '~D' | '~M' | ''}
    q:cantidadImporte(cod,padre,n),           // la cantidad con la que se calcula el importe
    importe:importeDeFila(cod,padre,c,n),
    // La suma de sus líneas de medición contra la cantidad declarada, la que
    // usa el importe. Solo si tiene líneas de medición en este padre.
    medicion:(med && med.lineas.length && c.tipo!=='capitulo') ? contrasteMedicion(med,cantidad.raw) : null,
    med:med?indiceMed.get(med):null,          // su medición, en resultado.mediciones
    // El ~D del padre y la ~M declaran cantidades distintas (la norma exige
    // que coincidan; el importe usa la del ~D, como Presto).
    cantidadDistinta:!!(med && cantidad.origen==='~D' && med.totalRaw!==''
                        && toNum(cantidad.raw)!==toNum(med.totalRaw)),
    nota:null,
  };
  // Capítulo: el total que declara su ~C contra la suma de sus hijos, para el
  // panel de detalle: si cuadra y, si no, el descuadre.
  const decl=String(c.precioRaw||'').trim();
  if(c.tipo==='capitulo' && c.hijos.length && decl!==''){
    const di=K.activo?K.decImporte:2, imp=importeCalculado(cod,padre,n);
    f.nota={cuadra:redondea(toNum(decl),di).toFixed(di)===imp.toFixed(di),
            descuadre:txtDec(imp-toNum(decl),di)};
  }
  return f;
}

function armarResultado(){
  // Las mediciones, cada una una vez: regM() guarda la misma con la clave
  // «padre\línea» y con la de solo padre.
  const mediciones=[], indiceMed=new Map();
  const dpar=K.activo?K.decParcial:3;
  for(const c of P.conceptos.values())
    for(const [clave,med] of c.mediciones){
      if(indiceMed.has(med)) continue;
      indiceMed.set(med,mediciones.length);
      mediciones.push({
        codigo:c.codigo, padre:clave.split('\\')[0], totalRaw:med.totalRaw,
        lineas:med.lineas,   // declarado: [{tipoRaw, comentario, nRaw, lRaw, aRaw, hRaw}]
        // Calculado, línea a línea: el parcial (null si su fórmula no se puede
        // evaluar), la fórmula que se le aplica y si es un subtotal.
        parciales:parcialesMedicion(med).map(p=>({txt:isFinite(p.valor)?txtDec(p.valor,dpar):null,
          formula:p.formula, heredada:p.heredada, subtotal:!!p.subtotal})),
        // La suma de las líneas contra el total que declara la propia ~M.
        comprobacion:med.lineas.length?contrasteMedicion(med,med.totalRaw):null,
      });
    }

  // El PEM: la suma de los importes de los capítulos de primer nivel. Va antes
  // que las filas, como siempre ha ido en la pantalla.
  const raiz=get(P.raiz);
  let pem=null;
  if(raiz && raiz.hijos.length){
    const dec=K.activo?K.decImporte:2;
    const suma=sinCIAlz=>{
      let s=0;
      raiz.hijos.forEach((h,i)=>{ s+=importeCalculado(h.codigo,P.raiz,i+1,sinCIAlz); });
      return redondea(s,dec);
    };
    const v=suma(false);
    const alz=explicaCalcIndAlz(v,raiz.precioRaw,()=>suma(true));
    pem=alz!==null ? {v:'expl', txt:txtDec(v,dec), alz:txtDec(alz,dec)}
                   : contraste(v,raiz.precioRaw,dec);
  }

  // Los conceptos. Tienen filas los hijos de los capítulos y los de la raíz.
  const conceptos=[];
  for(const c of P.conceptos.values()){
    const conFilas=c.tipo==='capitulo' || c.codigo===P.raiz;
    conceptos.push({
      codigo:c.codigo, resumen:c.resumen, unidad:c.unidad, tipo:c.tipo, tipoF:c.tipoF,
      precioRaw:c.precioRaw, fecha:c.fecha, texto:c.texto,
      hijos:c.hijos.map((h,i)=>({codigo:h.codigo, factorRaw:h.factorRaw, rendRaw:h.rendRaw,
        fila:conFilas?filaDe(h.codigo,c.codigo,i+1,indiceMed):null})),
      precio:precioCalculado(c.codigo,c),
      desglose:c.tipo==='partida' && c.hijos.length?desglosePartida(c.codigo,c):null,
    });
  }

  return {
    version:P.version, programa:P.programa, rotulos:P.rotulos, tieneK:P.tieneK,
    ciRaw:P.ciRaw, ggRaw:P.ggRaw, biRaw:P.biRaw, bajaRaw:P.bajaRaw, ivaRaw:P.ivaRaw,
    avisosK:P.avisosK, registros:P.registros, raiz:P.raiz,
    calculo:{kActivo:K.activo, cadena:K.cadena, nombre:cadena().nombre, reglaMedicion:reglaMedicion()},
    pem, conceptos, mediciones,
  };
}

// La única puerta del motor: los bytes de un archivo .bc3 (ArrayBuffer o
// Uint8Array) → el resultado. No guarda nada: al acabar, olvida el archivo.
function calcular(bytes){
  try{
    parsearBC3(decodificar(bytes));
    return armarResultado();
  }finally{
    P.conceptos=new Map();
    cacheImporte.clear();
  }
}

return {calcular};
})();

// Para cargarlo desde Node con require(). En el navegador no hace nada.
if(typeof module==='object' && module && module.exports) module.exports=Motor;
