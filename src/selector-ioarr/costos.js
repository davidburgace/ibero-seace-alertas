// ============================================================================
// src/selector-ioarr/costos.js — Estructura de costos del expediente IOARR
//
// Función pura: la usan la API (pantalla), el Excel y los documentos, así dan lo mismo.
//
// Metrado por local y tipo de bien (sale de calc() de calculo.js, según el escenario):
//   Solo Malo (base) · Malo + % de Regular · Por capacidad (solo para comparar)
//   En «Malo + % de Regular», un local con ficha de verificación con antigüedad usa el Regular
//   con vida útil cumplida (antigüedad ≥ umbral) de las aulas contadas, en lugar del %.
//   Faltante = MAX(0, Requerido − Existente), por aula: brecha de dotación, no reposición.
// Solo la reposición entra al costo. El faltante se valoriza aparte, como referencia.
//
// Tallas (TALLAS en calculo.js): mesa y silla se costean por talla según el grado del aula.
//
// Kit (mesa + silla del estudiante), opcional:
//   Kits por aula = MIN(matrícula del aula, MAX(mesas, sillas)) del escenario; el local suma
//   sus aulas (no se toma el mayor de los totales). Con inventario verificado (por local),
//   MIN(matrícula del local, MAX del local). «Por capacidad» no se limita a la matrícula.
//   En Primaria los kits se reparten entre 1.°-2.°, 3.°-4.° y 5.°-6.° con una distribución
//   editable (por defecto, partes iguales); los demás niveles, según el grado del aula.
//
// Material de la propuesta (opcional; sin él se usan los precios de antes, «valores antiguos»):
//   Cada tipo de mueble tiene material (Madera, Metal/Madera, Metal/Polipropileno; por defecto, el
//   de la propuesta) y sus precios unitarios se guardan por material (estructura.precios_material).
//   Precio de una clave = el escrito para ese material → la mediana del catálogo de precios
//   referenciales de ese material (mesa, silla y armario) → sin precio de referencia. Los precios
//   antiguos (sin material) solo se muestran: con material no se usan.
//   «Incluir en la propuesta» (estructura.incluir) quita un tipo del costo, del kit, de las
//   cantidades y de los documentos (como si no estuviera en los criterios); su monto se ve aparte.
//   El kit (mesa + silla del estudiante, del mismo material) puede apagarse por nivel (kit_niveles).
//
// Estructura referencial de adquisición de bienes (sin utilidad ni gastos generales):
//   Bienes          = Σ cantidad × precio unitario de mercado (sin IGV), por línea
//   Transporte      = piezas × transporte por pieza (kit = 2 piezas)
//   Costo directo   = bienes + transporte
//   IGV             = costo directo × 18 %
//   Doc. equivalente= costo directo × 3 %      (parámetro)
//   Supervisión     = costo directo × 5 %      (parámetro)
//   Liquidación     = monto fijo (15,000 por defecto)
//   Control concurrente (Ley 31358) = % × (lo anterior), solo si corresponde (parámetro: sí / no, o
//                     según un umbral de monto; el % y el umbral los fija la entidad: vacíos por defecto)
// Desglose de la Tabla 3.7 de los Lineamientos IOARR:
//   A. Costo directo = bienes + transporte + IGV (el costo de los activos, metas del 07-C)
//   B. Otros costos de inversión = documento equivalente + supervisión + liquidación + control concurrente
//   C = A + B: costo de inversión (monto de inversión)
//   Monto de inversión = (costo directo + IGV) + documento equivalente + supervisión + liquidación (+ control concurrente)
// Los porcentajes dependen de la entidad convocante. La liquidación se reparte entre los
// locales (y entre las IOARR por nivel) según su costo directo.
// ============================================================================

import { ITEMS, TALLAS, TIPOS_TALLA, LINEAS, CLAVES_PRECIO, tallasDeAula, ESCENARIOS, regularAReponer } from './calculo.js';
export { TALLAS, LINEAS, CLAVES_PRECIO };

export const TIPOS = ITEMS.map(x => x.k);                       // ['mesa', 'silla', 'esc', 'sdoc', 'arm']
export const FUENTES_PRECIO = { cotizacion: 'Cotización', seace: 'SEACE', historico: 'Histórico propio' };
// Archivos de sustento del inventario verificado (src/selector-ioarr/archivos.js)
export const TIPOS_ARCHIVO = {
  acta: 'Acta de verificación', foto: 'Foto', inventario_patrimonial: 'Inventario patrimonial',
  baja: 'Resolución o trámite de baja', otro: 'Otro'
};
export const LIMITE_UIT = 75;
// Nota del faltante en todos los documentos
export const NOTA_FALTANTE = 'corresponde a ampliación marginal, no a reposición.';   // registro completo del Formato 07-C si la inversión supera 75 UIT

// ─── Estructura de costos del 07-C ──────────────────────────────────────────
// Precios de referencia (sin IGV) que se precargan si no hay otro: mesa y silla de Primaria
// por grupo de grado, y el transporte por pieza. Son de una convocatoria de Loreto (2026).
export const PRECIOS_REFERENCIA = { mesa_p12: 385, mesa_p34: 393, mesa_p56: 398, silla_p12: 188, silla_p34: 193, silla_p56: 198 };
export const TRANSPORTE_REFERENCIA = 19.5;
// Lo que sale en los exportables: sin el nombre de la convocatoria de donde vienen (otro proyecto)
export const LEYENDA_REFERENCIA = 'Precio de referencia precargado; reemplázalo por tus cotizaciones';
export const NOTA_PORCENTAJES = 'Los porcentajes (IGV, documento equivalente, supervisión) y la liquidación dependen de la entidad convocante: revísalos con sus bases.';
// Grupos de grado de Primaria para repartir los kits
export const GRUPOS_PRIMARIA = TALLAS.filter(z => z.nivel === 'P').map(z => z.k);   // ['p12', 'p34', 'p56']
export const ESTRUCTURA_DEF = { igv: 18, doc_pct: 3, sup_pct: 5, liquidacion: 15000, transporte_pieza: TRANSPORTE_REFERENCIA, kit: false, kit_dist: [1, 1, 1], precios: {},
  cc_aplica: '', cc_pct: null, cc_umbral: null, liq_modo: 'monto', liq_pct: 1,
  material_propuesta: '', materiales: {}, incluir: {}, kit_niveles: {}, precios_material: {}, origen_precio: 'catalogo' };
// Origen del precio del expediente: con el catálogo (o precios escritos) el 07-C es una estimación preliminar;
// con cotizaciones, el precio de cada ítem es el promedio sin IGV de las vigentes (origen-precio.js)
export const ORIGENES_PRECIO = { catalogo: 'Catálogo de precios referenciales', cotizaciones: 'Cotizaciones' };
export const ROTULO_CC = 'Control concurrente (Ley 31358)';
// Registro del Formato 07-C: una inversión masiva (varias UP) va siempre con registro completo
export const REGISTRO_MASIVA = 'Registro completo (masiva)';
// Materiales del mobiliario (las mismas claves que el catálogo de precios referenciales)
export const MATERIALES = { madera: 'Madera', 'metal-madera': 'Metal/Madera', 'metal-polipropileno': 'Metal/Polipropileno' };
export const NIVELES_KIT = ['I', 'P', 'S', 'E'];
// Líneas del kit: una por talla (precio = mesa + silla de esa talla)
export const LINEAS_KIT = TALLAS.map((z, j) => ({ k: `kit_${z.k}`, tipo: 'kit', t: null, talla: z.k, j, n: `Kit de mobiliario (mesa + silla del estudiante) – ${z.n}`, u: 'kits' }));

const num = (v, mn, mx, def) => { if (v === '' || v == null) return def; const n = Number(v); return Number.isFinite(n) ? Math.min(mx, Math.max(mn, n)) : def; };
// Parámetros válidos de la estructura (lo desconocido se descarta)
export function limpiarEstructura(e) {
  const x = e && typeof e === 'object' ? e : {}, D = ESTRUCTURA_DEF;
  const dist = Array.isArray(x.kit_dist) && x.kit_dist.length === 3 ? x.kit_dist.map(v => num(v, 0, 1000, 0)) : D.kit_dist;
  const precios = {};
  for (const k of CLAVES_PRECIO) {
    const v = x.precios?.[k];
    if (v === '' || v == null) continue;
    const n = Number(v);
    if (Number.isFinite(n) && n >= 0 && n <= 1e9) precios[k] = Math.round(n * 100) / 100;
  }
  return {
    igv: num(x.igv, 0, 100, D.igv), doc_pct: num(x.doc_pct, 0, 100, D.doc_pct), sup_pct: num(x.sup_pct, 0, 100, D.sup_pct),
    liquidacion: Math.round(num(x.liquidacion, 0, 1e10, D.liquidacion) * 100) / 100,
    // Liquidación: monto fijo (por defecto) o % del costo directo sin IGV
    liq_modo: x.liq_modo === 'pct' ? 'pct' : 'monto', liq_pct: num(x.liq_pct, 0, 100, D.liq_pct),
    transporte_pieza: Math.round(num(x.transporte_pieza, 0, 1e6, D.transporte_pieza) * 100) / 100,
    kit: x.kit === true, kit_dist: dist.some(v => v > 0) ? dist : D.kit_dist, precios,
    // Control concurrente: '' = según el umbral (si lo hay) o pendiente; 'si' / 'no' a mano
    cc_aplica: ['si', 'no'].includes(x.cc_aplica) ? x.cc_aplica : '',
    cc_pct: x.cc_pct === '' || x.cc_pct == null ? null : num(x.cc_pct, 0, 100, null),
    cc_umbral: x.cc_umbral === '' || x.cc_umbral == null ? null : num(x.cc_umbral, 0, 1e12, null),
    // Material de la propuesta ('' = sin material: precios antiguos), material por tipo, muebles incluidos,
    // kit por nivel y precios por material (sin IGV)
    material_propuesta: MATERIALES[x.material_propuesta] ? x.material_propuesta : '',
    materiales: Object.fromEntries(TIPOS.filter(t => MATERIALES[x.materiales?.[t]]).map(t => [t, x.materiales[t]])),
    incluir: Object.fromEntries(TIPOS.filter(t => typeof x.incluir?.[t] === 'boolean').map(t => [t, x.incluir[t]])),
    kit_niveles: Object.fromEntries(NIVELES_KIT.filter(n => typeof x.kit_niveles?.[n] === 'boolean').map(n => [n, x.kit_niveles[n]])),
    precios_material: Object.fromEntries(Object.keys(MATERIALES).map(m => [m, limpiarPrecios(x.precios_material?.[m])]).filter(([, v]) => Object.keys(v).length)),
    origen_precio: ORIGENES_PRECIO[x.origen_precio] ? x.origen_precio : D.origen_precio
  };
}
function limpiarPrecios(o) {
  const out = {};
  for (const k of [...CLAVES_PRECIO, 'kit']) {   // 'kit': precio por kit del material (mesa + silla)
    const v = o?.[k];
    if (v === '' || v == null) continue;
    const n = Number(v);
    if (Number.isFinite(n) && n >= 0 && n <= 1e9) out[k] = Math.round(n * 100) / 100;
  }
  return out;
}

// ─── Material y propuesta ───────────────────────────────────────────────────
const tipoDe = k => k.split('_')[0];
/** Material de un tipo: el propio o el de la propuesta (null sin material) */
export const materialDe = (E, t) => E.materiales?.[t] || E.material_propuesta || null;
/** El tipo entra a la propuesta (por defecto sí: lo que dicen los criterios del proyecto) */
export const incluido = (E, t) => E.incluir?.[t] !== false;
/** Tipos de la propuesta: los de los criterios del proyecto que no se excluyeron */
export const tiposPropuesta = (E, muebles = TIPOS) => muebles.filter(t => incluido(E, t));

/**
 * Precios de un material: escrito → catálogo referencial (el tipo, o la talla si la fuente tiene grado) → sin precio.
 * Del catálogo: igv dice si la fuente lo traía con IGV ('con', convertido a sin IGV), sin IGV o mixto.
 * @param catalogo preciosUnitarios() de catalogo-ref.js: { [material]: { [clave]: { precio, n, fuente, igv, niveles } } }
 */
export function preciosDeMaterial(E, material, catalogo = {}) {
  const out = {}, man = E.precios_material?.[material] || {}, cat = catalogo[material] || {};
  for (const k of CLAVES_PRECIO) {
    if (man[k] != null) out[k] = { precio: man[k], origen: 'manual', material };
    else if (cat[k]?.precio != null) out[k] = { precio: cat[k].precio, origen: 'catalogo_ref', fuente: cat[k].fuente, n: cat[k].n, igv: cat[k].igv || null, niveles: cat[k].niveles || null, material };
    else out[k] = { precio: null, origen: null, material };
  }
  // Precio por kit: el escrito → mesa + silla de la talla (si las dos tienen precio) → el kit del catálogo
  const conPrecio = t => out[t].precio != null || CLAVES_PRECIO.some(k => k.startsWith(t + '_') && out[k].precio != null);
  if (man.kit != null) out.kit = { precio: man.kit, origen: 'manual', material };
  else if (conPrecio('mesa') && conPrecio('silla')) out.kit = { precio: null, origen: 'mesa_silla', material };
  else if (cat.kit?.precio != null) out.kit = { precio: cat.kit.precio, origen: 'catalogo_ref', fuente: cat.kit.fuente, n: cat.kit.n, material };
  else out.kit = { precio: null, origen: null, material };
  if (!out.kit.precio && cat.kit?.pendientes?.length && out.kit.origen !== 'mesa_silla') out.kit.pendientes = cat.kit.pendientes;
  return out;
}
/**
 * Precios de la propuesta: cada clave con el material de su tipo. Lleva el valor antiguo
 * (sin material) solo para mostrarlo: no se usa.
 */
export function preciosPropuesta(E, catalogo = {}, antiguos = {}) {
  const porMat = Object.fromEntries(Object.keys(MATERIALES).map(m => [m, preciosDeMaterial(E, m, catalogo)]));
  return Object.fromEntries([...CLAVES_PRECIO, 'kit'].map(k => {
    const m = materialDe(E, k === 'kit' ? 'mesa' : tipoDe(k));
    const x = m ? porMat[m][k] : { precio: null, origen: null, material: null };
    return [k, { ...x, antiguo: antiguos[k]?.precio != null ? { precio: antiguos[k].precio, origen: antiguos[k].origen } : null }];
  }));
}
/**
 * Un tipo tiene precio: el suyo o, mesa y silla, el de todas las tallas de los niveles del proyecto,
 * o el precio por kit si todos los niveles van con kit (entonces mesa y silla no se costean sueltas).
 */
export function tienePrecio(precios, t, niveles = [], E = null) {
  if (precios[t]?.precio != null) return true;
  if (!TIPOS_TALLA.includes(t)) return false;
  if (E?.kit && precios.kit?.precio != null && niveles.length && niveles.every(n => E.kit_niveles?.[n] !== false)) return true;
  const tallas = TALLAS.filter(z => niveles.includes(z.nivel));
  return tallas.length > 0 && tallas.every(z => precios[`${t}_${z.k}`]?.precio != null);
}
/**
 * Validación de la propuesta (bloquea el guardado): al menos un mueble incluido; cada mueble
 * incluido con material y precio; el kit, mesa y silla del mismo material.
 * @param muebles tipos de los criterios del proyecto; niveles: los de la IOARR (I, P, S, E)
 */
export function validarPropuesta(E, { catalogo = {}, muebles = TIPOS, niveles = [] } = {}) {
  if (!E.material_propuesta) return [];
  const errores = [], incl = tiposPropuesta(E, muebles), P = preciosPropuesta(E, catalogo), nombre = t => ITEMS.find(x => x.k === t).n;
  if (!incl.length) errores.push('Incluye al menos un mueble en la propuesta.');
  for (const t of incl) {
    const m = materialDe(E, t);
    if (!m) errores.push(`Elige el material de: ${nombre(t)}.`);
    else if (!tienePrecio(P, t, niveles, E)) errores.push(`${nombre(t)} (${MATERIALES[m]}): sin precio. Escríbelo en la tabla de materiales o carga una fuente en «Precios referenciales».`);
  }
  if (E.kit && incl.includes('mesa') && incl.includes('silla') && materialDe(E, 'mesa') !== materialDe(E, 'silla'))
    errores.push('El kit es mesa + silla del estudiante del mismo material: elige el mismo material para las dos (o quita el kit).');
  return errores;
}
/** La suma de los componentes iguala el total (costo directo + IGV + documento + supervisión + liquidación + control) */
export function cuadraTotales(T) {
  const suma = T.cd + T.igv + T.doc + T.sup + T.liq + (T.cc || 0);
  return Math.abs(suma - T.total) < 0.011;
}

/**
 * Precio unitario de cada clave (tipo y talla), con su origen:
 *   editado (en la tabla del proyecto) → catálogo (fijado en el proyecto o vigente) →
 *   referencia (PRECIOS_REFERENCIA) → sin precio. Una talla sin precio usa el de su tipo (costear).
 * @param detalle { [clave]: { precio, origen } } del catálogo (expediente.js)
 */
export function preciosEfectivos(estructura, detalle = {}) {
  const E = limpiarEstructura(estructura), out = {};
  for (const k of CLAVES_PRECIO) {
    const cat = detalle[k]?.precio != null ? Number(detalle[k].precio) : null;
    if (E.precios[k] != null) out[k] = { precio: E.precios[k], origen: 'editado' };
    else if (cat != null) out[k] = { precio: cat, origen: 'catalogo', catalogo: detalle[k].origen };
    else if (PRECIOS_REFERENCIA[k] != null) out[k] = { precio: PRECIOS_REFERENCIA[k], origen: 'referencia' };
    else out[k] = { precio: null, origen: null };
  }
  return out;
}

// Propone el tipo de bien a partir de la descripción (al copiar un precio de Radar IOARR).
// Devuelve null si no se reconoce: el usuario lo elige a mano.
export function tipoDesdeDescripcion(desc) {
  const t = String(desc || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const docente = /docente|profesor|maestr/.test(t);
  if (/armario|estante|anaquel|repisa|locker|casillero/.test(t)) return 'arm';
  if (/escritorio/.test(t) || (/mesa/.test(t) && docente)) return 'esc';
  if (/silla|asiento/.test(t)) return docente ? 'sdoc' : 'silla';
  if (/mesa|carpeta|pupitre/.test(t)) return 'mesa';
  return null;
}

// Factor por zona de un local (en fracción): distrito o, si no hay, provincia; + rural del departamento
export function factorZona(ubigeo, rural, idx) {
  const u = String(ubigeo || '');
  const z = idx.distrito.get(u) || idx.provincia.get(u.slice(0, 4)) || { f: 0, i: 0 };
  const r = rural ? idx.rural.get(u.slice(0, 2)) || { f: 0, i: 0 } : { f: 0, i: 0 };
  return { flete: (z.f + r.f) / 100, instalacion: (z.i + r.i) / 100 };
}
export function indiceFactores(factores) {
  const idx = { provincia: new Map(), distrito: new Map(), rural: new Map() };
  for (const x of factores || []) {
    if (!idx[x.ambito]) continue;
    idx[x.ambito].set(String(x.codigo), { f: Number(x.pct_flete) || 0, i: Number(x.pct_instalacion) || 0 });
  }
  return idx;
}

// Reparte un entero (total) según pesos, en enteros que suman total (mayor resto).
// Sin pesos (todos 0) devuelve todo 0; quien llama decide otro reparto.
export function repartir(total, pesos) {
  const s = pesos.reduce((a, b) => a + b, 0), out = pesos.map(() => 0);
  const T = Math.round(total);
  if (!s || !T) return out;
  const ex = pesos.map(w => T * w / s);
  let resto = T;
  ex.forEach((v, j) => { out[j] = Math.floor(v); resto -= out[j]; });
  const orden = ex.map((v, j) => [v - Math.floor(v), j]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let q = 0; q < resto; q++) out[orden[q % orden.length][1]]++;
  return out;
}

// Pesos por talla de mesa (0) y silla (1) en el local i, sumando sus aulas del censo:
// { b, r, m, rep, req, fal, est, aul } → arreglos del largo de TALLAS. Un aula multigrado
// suma en partes iguales a las tallas de su nivel. 'niv' marca las tallas de los
// niveles del local (último recurso para repartir). W.kit: kits por talla, con
// MAX(mesas, sillas) a reponer en cada aula; W.kits: el total de kits del local.
export function pesosTalla(D, C, i) {
  const nT = TALLAS.length, vacio = () => new Array(nT).fill(0);
  const W = [0, 1].map(() => ({ b: vacio(), r: vacio(), m: vacio(), rep: vacio(), req: vacio(), fal: vacio(), est: vacio(), aul: vacio(), niv: vacio() }));
  W.kit = vacio(); W.kits = 0;
  for (const si of D.locSvc[i]) for (const w of W) TALLAS.forEach((z, j) => { if (z.nivel === D.svcs[si][2]) w.niv[j] = 1; });
  const tope = C.escenario !== 'capacidad';   // el kit no pasa de la matrícula del aula
  for (const ai of D.locAul[i]) {
    const a = D.aulas[ai], js = tallasDeAula(D.svcs[a[1]][2], a[5]), parte = 1 / js.length;
    const mayor = Math.max(C.A.rep[0][ai], C.A.rep[1][ai]), kit = tope ? Math.min(a[8], mayor) : mayor;
    W.kits += kit;
    for (const j of js) W.kit[j] += kit * parte;
    for (const t of [0, 1]) {
      const w = W[t];
      for (const j of js) {
        w.b[j] += C.A.b[t][ai] * parte; w.r[j] += C.A.r[t][ai] * parte; w.m[j] += C.A.m[t][ai] * parte; w.rep[j] += C.A.rep[t][ai] * parte;
        w.req[j] += C.A.req[t][ai] * parte; w.fal[j] += C.A.fal[t][ai] * parte;
        w.est[j] += a[8] * parte; w.aul[j] += parte;
      }
    }
  }
  return W;
}
// Reparte total con el primer peso que no sea todo 0
export const repartirCon = (total, ...pesos) => {
  for (const w of pesos) if (w.some(x => x > 0)) return repartir(total, w);
  return repartir(total, pesos[pesos.length - 1].map(() => 1));
};

// Mobiliario que el censo reporta en el local i: { mesa: { b, r, m, req }, ... }
export function censoLocal(C, i) {
  return Object.fromEntries(TIPOS.map((k, t) => { const o = t * C.nL + i; return [k, { b: C.L.b[o], r: C.L.r[o], m: C.L.m[o], req: C.L.req[o] }]; }));
}

// Valida el inventario verificado en campo: { mesa: { b, r, m }, ... }, solo tipos conocidos
export function limpiarInventario(bienes) {
  const out = {};
  for (const k of TIPOS) {
    const x = bienes?.[k];
    if (!x || typeof x !== 'object') continue;
    const v = ['b', 'r', 'm'].map(c => Number(x[c] ?? 0));
    if (v.some(n => !Number.isInteger(n) || n < 0 || n > 1e6)) throw Object.assign(new Error('Cantidades no válidas: usa enteros de 0 o más'), { status: 400 });
    out[k] = { b: v[0], r: v[1], m: v[2] };
  }
  return out;
}

// Año de adquisición por tipo de bien: { mesa: 2008 }. Solo años entre 1950 y anioMax.
export function limpiarAdquisicion(obj, anioMax) {
  const out = {};
  for (const k of TIPOS) {
    const v = obj?.[k];
    if (v === '' || v == null) continue;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1950 || n > anioMax) throw Object.assign(new Error(`Año de adquisición no válido: usa un año entre 1950 y ${anioMax}`), { status: 400 });
    out[k] = n;
  }
  return out;
}

/**
 * Regular de un tipo de bien en un local con ficha de verificación, aula por aula
 * (solo las aulas de la vista D, es decir, del nivel de la IOARR):
 *   aula contada, filas con antigüedad → Regular con vida útil cumplida (antigüedad ≥ umbral): dato
 *   aula contada, filas sin antigüedad → redondeo hacia arriba de Regular × % (estimación)
 *   aula no contada                    → el censo × % (estimación)
 * @returns { rep, repVerif, conocido, vida, cubierto, conR, conDato }
 *   rep       Regular a reponer del tipo en el local
 *   repVerif  la parte de rep que sale de aulas contadas en campo
 *   conocido  Regular contado con antigüedad; vida: de eso, con vida útil cumplida
 *   cubierto  todo el Regular del tipo tiene antigüedad verificada
 */
export function regularFicha(D, C, i, ficha, t, k, umbral) {
  const base = D.base || D, enVista = new Set(D.locAul[i]);
  const out = { rep: 0, repVerif: 0, conocido: 0, vida: 0, cubierto: true, conR: 0, conDato: 0 };
  const contada = (filas, pct) => {
    let sinAnt = 0, dato = 0, r = 0;
    for (const f of filas) {
      r += f.r;
      if (f.antig == null) { sinAnt += f.r; continue; }
      out.conocido += f.r;
      if (f.antig >= umbral) { out.vida += f.r; dato += f.r; }
    }
    const est = regularAReponer(sinAnt, pct);
    out.rep += dato + est; out.repVerif += dato + est;
    if (r > 0) { out.conR++; if (!sinAnt) out.conDato++; }
    if (sinAnt > 0) out.cubierto = false;
  };
  base.locAul[i].forEach((ai, j) => {
    if (!enVista.has(ai)) return;
    const pct = C.pctNiv?.[D.svcs[D.aulas[ai][1]][2]] ?? C.pctRegular ?? 100;
    const filas = (ficha?.aulas?.[j]?.filas || []).filter(f => f.k === k && f.b != null);
    if (filas.length) { contada(filas, pct); return; }
    const r = C.A.r[t][ai];
    out.rep += regularAReponer(r, pct);
    if (r > 0) { out.cubierto = false; out.conR++; }
  });
  // Aulas que no figuran en el censo (agregadas en la ficha), del nivel de la vista
  for (const a of aulasExtra(ficha, D.nivel)) {
    const filas = a.filas.filter(f => f.k === k && f.b != null);
    if (filas.length) contada(filas, C.pctNiv?.[a.nivel] ?? C.pctRegular ?? 100);
  }
  return out;
}

/** Aulas de la ficha que no figuran en el censo (las agregó el supervisor), de un nivel o de todos. */
export const aulasExtra = (ficha, nivel = null) => Object.entries(ficha?.aulas || {})
  .filter(([, a]) => a.extra && (!nivel || a.nivel === nivel)).map(([j, a]) => ({ j: Number(j), ...a }));

/**
 * Estructura de costos.
 * @param {object} p
 *   D, C, list   datos de la región (prep), cálculo (calc, con el escenario) e índices de los locales
 *   precios      { [clave]: number | null } precio unitario sin IGV por tipo y talla (preciosEfectivos)
 *   estructura   limpiarEstructura(): kit, distribución de kits, transporte por pieza, %, liquidación
 *   uit          { anio, valor } | null
 *   inventario   { [codLocal]: { bienes: { mesa: { b, r, m } }, fecha_visita, observacion } } verificado en campo
 *   ajustes      { [codLocal]: { kit, mesa, silla, esc, sdoc, arm } } entregas previas a descontar (lineamientos.js)
 *   capacidades  { [codLocal]: estudiantes } capacidad de diseño del colegio en el nivel (tope junto con la matrícula)
 *   grupos       opcional: [{ clave, D, C, list, inventario, ajustes }] varias IOARR que se costean juntas
 *                (una por nivel, ver niveles.js). Reemplaza a D, C, list e inventario.
 *
 * Con inventario verificado, en ese local y tipo se reemplaza el censo:
 *   Faltante = MAX(0, Requerido − (B + R + M)); A reponer = M (Solo Malo) o M + Regular a reponer
 *   (Malo + % de Regular: con ficha, aula por aula según la antigüedad, ver regularFicha; corregido
 *   a mano, redondeo hacia arriba de R × % del nivel).
 *   Por capacidad no usa el estado del mobiliario: lo verificado solo cambia el diagnóstico.
 * repVerif es la parte de lo que se repone verificada en campo, para el porcentaje del 07-C.
 *
 * Con grupos, los % se aplican igual en cada IOARR y la liquidación se reparte entre
 * todos los locales de todas, según su costo directo: la suma de las IOARR es el total.
 */
// Precio por línea, por tipo y por kit (talla) de una tabla de precios { [clave]: number | null }
function tablaPrecios(precios) {
  const val = k => precios?.[k] != null && Number(precios[k]) >= 0 ? Number(precios[k]) : null;
  // Precio por línea: el de la talla o, si no tiene, el de su tipo
  const pu = LINEAS.map(x => (x.talla ? val(x.k) : null) ?? val(x.tipo));
  const puGeneral = TIPOS.map(val);
  const propio = LINEAS.map(x => !!x.talla && val(x.k) != null);   // la talla tiene precio propio
  // Kit por talla = mesa + silla de esa talla (null si falta alguno)
  // Precio por kit: el del kit (precios.kit, por material) o mesa + silla de esa talla
  const kitPrecio = val('kit');
  const puKit = TALLAS.map(z => {
    if (kitPrecio != null) return kitPrecio;
    const m = pu[LINEAS.findIndex(x => x.k === `mesa_${z.k}`)], s = pu[LINEAS.findIndex(x => x.k === `silla_${z.k}`)];
    return m == null || s == null ? null : m + s;
  });
  return { pu, puGeneral, propio, puKit };
}

export function costear({ D, C, list, precios, estructura, uit, inventario, ajustes, capacidades, grupos }) {
  const E = limpiarEstructura(estructura);
  // Con grupos, cada IOARR puede traer sus precios (g.precios: los de sus cotizaciones); si no, los comunes
  const T0 = tablaPrecios(precios), tablaDe = g => g.precios ? tablaPrecios(g.precios) : T0;
  const { pu, puGeneral, propio, puKit } = T0;
  const fuentes = grupos || [{ clave: null, D, C, list, inventario, ajustes, capacidades }];
  // Muebles que entran: cada IOARR (nivel) tiene su composición; en el total, los de alguna
  const inclDe = g => g.C?.incl || TIPOS.map(() => true);
  const incl = TIPOS.map((_, t) => fuentes.some(g => inclDe(g)[t]));
  const escenario = fuentes[0]?.C?.escenario || 'malo';

  // ── Por local: metrado, kits y costo directo ──────────────────────────────
  // El kit necesita mesa y silla en la composición del nivel (de la IOARR)
  const locales = [];
  for (const g of fuentes) {
    const kitG = E.kit && inclDe(g)[0] && inclDe(g)[1] && (g.clave == null || E.kit_niveles[g.clave] !== false);
    const ls = g.list.map(i => localDe(g, i));
    if (kitG) repartirPrimaria(ls, E.kit_dist);
    const Tg = tablaDe(g);
    for (const l of ls) { l.kit = kitG; costoLocal(l, { kit: kitG, pu: Tg.pu, puKit: Tg.puKit, E }); }
    locales.push(...ls);
  }
  const kit = locales.length ? locales.some(l => l.kit) : E.kit && incl[0] && incl[1];
  // IGV, documento equivalente, supervisión y liquidación por local (la liquidación, según el CD)
  const cdTodos = locales.reduce((a, l) => a + l.cd, 0), n = locales.length;
  for (const l of locales) {
    l.igv = l.cd * E.igv / 100; l.doc = l.cd * E.doc_pct / 100; l.sup = l.cd * E.sup_pct / 100;
    l.liq = E.liq_modo === 'pct' ? l.cd * E.liq_pct / 100 : cdTodos ? E.liquidacion * l.cd / cdTodos : E.liquidacion / (n || 1);
    l.total = l.cd + l.igv + l.doc + l.sup + l.liq;
  }
  // Control concurrente (Ley 31358): por IOARR, si corresponde (a mano o porque supera el umbral)
  const cc = {};
  for (const g of fuentes) {
    const ls = locales.filter(l => l.grupo === g.clave), base = ls.reduce((a, l) => a + l.total, 0);
    const aplica = E.cc_aplica === 'si' || (E.cc_aplica === '' && E.cc_umbral != null && base > E.cc_umbral);
    cc[g.clave] = { aplica, pendiente: E.cc_aplica === '' && E.cc_umbral == null, sinPct: aplica && E.cc_pct == null };
    for (const l of ls) { l.cc = aplica && E.cc_pct != null ? l.total * E.cc_pct / 100 : 0; l.total += l.cc; }
  }

  const C0 = fuentes[0]?.C || {};
  const P = { pu, puGeneral, propio, incl, puKit, kit, E, escenario, pctRegular: C0.pctRegular ?? 100, umbralVida: C0.umbralVida ?? 10 };
  const ccTodos = { aplica: Object.values(cc).some(x => x.aplica), pendiente: Object.values(cc).some(x => x.pendiente), sinPct: Object.values(cc).some(x => x.sinPct) };
  const res = resumir(locales, { ...P, cc: ccTodos }, uit);
  if (grupos) res.grupos = Object.fromEntries(grupos.map(g => {
    const ls = locales.filter(l => l.grupo === g.clave), ig = inclDe(g);
    return [g.clave, resumir(ls, { ...P, ...tablaDe(g), incl: ig, kit: ls.length ? ls.some(l => l.kit) : E.kit && ig[0] && ig[1], cc: cc[g.clave] }, uit)];
  }));
  return res;
}

function localDe(g, i) {
  const { D, C, inventario } = g, nL = C.nL, incl = C.incl || TIPOS.map(() => true), esc = C.escenario || 'malo';
  const l = D.locs[i], d = D.dists[l[1]];
  const rep = TIPOS.map((_, t) => C.L.rep[t * nL + i]);
  const fal = TIPOS.map((_, t) => C.L.fal[t * nL + i]);
  // Diagnóstico (bueno, regular, malo) y requerido: se muestran siempre
  const diag = TIPOS.map((_, t) => ({ b: C.L.b[t * nL + i], r: C.L.r[t * nL + i], m: C.L.m[t * nL + i], req: C.L.req[t * nL + i] }));
  const inv = inventario?.[l[0]];
  // Parte de lo que se repone que está verificada en campo (el resto sale del censo)
  const repVerif = TIPOS.map(() => 0);
  let verificado = null, kitLocal = false;
  // Regular por dato verificado (ficha con antigüedad) o por estimación (%), y la muestra para el % observado
  const umbral = C.umbralVida ?? 10;
  const nivLoc = [...new Set(D.locSvc[i].map(si => D.svcs[si][2]))];
  const pctLocal = C.pctNiv?.[D.nivel || (nivLoc.length === 1 ? nivLoc[0] : '')] ?? C.pctRegular ?? 100;
  const regular = { origen: 'estimacion', pct: pctLocal, conocido: 0, vida: 0, conR: 0, conDato: 0, cubierto: false };
  let hayDato = false, todoCubierto = true;
  if (inv) {
    const tipos = [];
    TIPOS.forEach((k, t) => {
      if (!incl[t]) return;   // mueble que no entra a la IOARR
      const x = inv.bienes?.[k];
      // Requerido con los estudiantes verificados en la ficha (solo mesas y sillas; cambia el faltante)
      const req = inv.req?.[k] ?? null;
      if (req != null) diag[t] = { ...diag[t], req };
      if (!x) {
        if (req != null) fal[t] = Math.max(0, req - (diag[t].b + diag[t].r + diag[t].m));
        return;
      }
      fal[t] = Math.max(0, (req ?? C.L.req[t * nL + i]) - (x.b + x.r + x.m));
      diag[t] = { ...diag[t], b: x.b, r: x.r, m: x.m };
      tipos.push(k);
      // Con ficha, aula por aula; corregido a mano, todo el tipo
      const v = inv.verif?.[k];
      const fc = v && inv.ficha?.aulas ? regularFicha(D, C, i, inv.ficha, t, k, umbral) : null;
      if (fc) {
        regular.conocido += fc.conocido; regular.vida += fc.vida; regular.conR += fc.conR; regular.conDato += fc.conDato;
        if (fc.conocido > 0 || fc.conDato > 0) hayDato = true;
        if (!fc.cubierto) todoCubierto = false;
      } else if (x.r > 0) todoCubierto = false;
      if (esc === 'capacidad') return;   // por capacidad no usa el estado del mobiliario
      rep[t] = esc === 'malo_regular' ? x.m + (fc ? fc.rep : regularAReponer(x.r, pctLocal)) : x.m;
      if (t < 2) kitLocal = true;
      // Con ficha, solo las aulas contadas (Malo verificado frente al Malo del censo); corregido a mano, todo el tipo
      repVerif[t] = !v ? rep[t] : esc === 'malo_regular' ? v.mv + (fc ? fc.repVerif : 0) : v.mv;
    });
    // Visita registrada: puede corregir cantidades (tipos) o solo traer el año de adquisición
    verificado = { tipos, adquisicion: inv.adquisicion || {}, adq_estimada: inv.adq_estimada || [], fecha_visita: inv.fecha_visita, responsable: inv.responsable || null, observacion: inv.observacion,
      ficha: inv.ficha ? { archivo: inv.ficha.archivo, importado_en: inv.ficha.importado_en, verificador: inv.ficha.verificador } : null };
  }
  // No aumentar capacidad (Lineamientos 2.4.C.c): mesas y sillas a reponer no pasan de la matrícula del
  // padrón (por mesas y sillas por estudiante) ni de la capacidad de diseño del colegio, si se cargó.
  // Por capacidad (solo para comparar) no se limita. Mobiliario existente > matrícula = inconsistencia del censo.
  const matricula = D.locEst[i], capacidad = g.capacidades?.[l[0]] ?? null;
  const topeEst = capacidad != null ? Math.min(matricula, capacidad) : matricula;
  const ratio = [C.mesaEst ?? 1, C.sillaEst ?? 1];
  const tope = { matricula, capacidad, estudiantes: topeEst, antes: [rep[0], rep[1]], recorte: [0, 0], kits: 0,
    existente: [0, 1].map(t => diag[t].b + diag[t].r + diag[t].m), inconsistente: false };
  tope.inconsistente = [0, 1].some(t => incl[t] && tope.existente[t] > Math.round(matricula * ratio[t]));
  if (esc !== 'capacidad') [0, 1].forEach(t => {
    if (!incl[t]) return;
    const max = Math.round(topeEst * ratio[t]);
    if (rep[t] > max) { tope.recorte[t] = rep[t] - max; rep[t] = max; repVerif[t] = Math.min(repVerif[t], max); }
  });
  // Entregas previas de los últimos 3 años marcadas «restar» (lineamientos.js): se descuentan de lo que se
  // repone. El kit descuenta mesa y silla; mesa y silla sueltas, cada una lo suyo.
  const aj = g.ajustes?.[l[0]], descuento = { tipos: TIPOS.map(() => 0), kits: 0 };
  if (aj) TIPOS.forEach((k, t) => {
    if (!incl[t]) return;
    const d = t === 0 ? aj.kit + aj.mesa : t === 1 ? aj.kit + aj.silla : aj[k] || 0, q = Math.min(rep[t], d);
    rep[t] -= q; descuento.tipos[t] = q; repVerif[t] = Math.min(repVerif[t], rep[t]);
  });
  // Tipos sin inventario verificado: su Regular sale del censo (estimación), salvo que no haya
  if (todoCubierto) TIPOS.forEach((k, t) => { if (incl[t] && !verificado?.tipos.includes(k) && C.L.r[t * nL + i] > 0) todoCubierto = false; });
  regular.cubierto = hayDato && todoCubierto;
  regular.origen = regular.cubierto ? 'dato' : 'estimacion';
  regular.parcial = hayDato && !todoCubierto;
  // Por línea (talla): mesa y silla repartidas según las aulas del censo
  const W = pesosTalla(D, C, i);
  const lin = { rep: [], fal: [], b: [], r: [], m: [], req: [] };
  const porTalla = {};
  TIPOS_TALLA.forEach(k => {
    const t = TIPOS.indexOf(k), w = W[t], dg = diag[t];
    porTalla[k] = {
      rep: repartirCon(rep[t], w.rep, w.m, w.est, w.aul, w.niv), fal: repartirCon(fal[t], w.fal, w.req, w.est, w.aul, w.niv),
      b: repartirCon(dg.b, w.b, w.est, w.aul, w.niv), r: repartirCon(dg.r, w.r, w.est, w.aul, w.niv), m: repartirCon(dg.m, w.m, w.est, w.aul, w.niv),
      req: repartirCon(dg.req, w.req, w.est, w.aul, w.niv)
    };
  });
  for (const x of LINEAS) {
    const pt = x.talla ? porTalla[x.tipo] : null;
    for (const c of ['rep', 'fal']) lin[c].push(pt ? pt[c][x.j] : (c === 'rep' ? rep : fal)[x.t]);
    for (const c of ['b', 'r', 'm', 'req']) lin[c].push(pt ? pt[c][x.j] : diag[x.t][c]);
  }
  // Kits: MAX(mesas, sillas) por aula, sumado en el local. Con inventario verificado de mesa
  // o silla (que es por local), MAX del local, repartido entre tallas como los kits del censo.
  const mat = D.locAul[i].reduce((a, ai) => a + D.aulas[ai][8], 0);
  let kits = !incl[0] || !incl[1] ? 0 : kitLocal ? (esc === 'capacidad' ? Math.max(rep[0], rep[1]) : Math.min(mat, Math.max(rep[0], rep[1]))) : W.kits;
  // Los kits tampoco pasan de la matrícula ni de la capacidad de diseño
  if (esc !== 'capacidad' && kits > topeEst) { tope.kits = kits - topeEst; kits = topeEst; }
  // Kits entregados (o mesa y silla entregadas juntas) se descuentan de los kits
  if (aj && !kitLocal) { const q = Math.min(kits, aj.kit + Math.min(aj.mesa, aj.silla)); kits -= q; descuento.kits = q; }
  else if (aj && kits) {   // con inventario por local, los kits ya salen de mesa y silla descontadas
    const antes = esc === 'capacidad' ? Math.max(rep[0] + descuento.tipos[0], rep[1] + descuento.tipos[1]) : Math.min(mat, topeEst, Math.max(rep[0] + descuento.tipos[0], rep[1] + descuento.tipos[1]));
    descuento.kits = Math.max(0, antes - kits);
  }
  const w0 = W[0];
  const kitTalla = repartirCon(kits, W.kit, w0.est, w0.aul, w0.niv);
  return {
    i, grupo: g.clave, cod: l[0], nom: D.locName[i], dist: d[0], prov: D.provs[d[2]], ubigeo: d[1], rural: !!l[4],
    est: D.locEst[i], aul: D.locAul[i].length, rep, repVerif, fal, diag, verificado, lin, kits, kitTalla, kitPorLocal: kitLocal, regular, descuento, tope
  };
}

// Kits de Primaria: el total del grupo (IOARR) se reparte entre 1.°-2.°, 3.°-4.° y 5.°-6.°
// según la distribución (por defecto, partes iguales). Después se asigna a cada local en
// enteros: las filas suman los kits de Primaria del local y las columnas, lo del grupo.
function repartirPrimaria(locales, dist) {
  const js = GRUPOS_PRIMARIA.map(k => TALLAS.findIndex(z => z.k === k));
  const deLocal = locales.map(l => js.reduce((a, j) => a + l.kitTalla[j], 0));
  const K = deLocal.reduce((a, b) => a + b, 0);
  if (!K) return;
  const rem = repartir(K, dist);
  locales.forEach((l, q) => {
    const x = deLocal[q] ? repartir(deLocal[q], rem) : js.map(() => 0);
    js.forEach((j, c) => { l.kitTalla[j] = x[c]; rem[c] -= x[c]; });
  });
}

// Costo directo del local: líneas (kit por talla o mesa y silla por talla, y los demás),
// piezas y transporte
function costoLocal(l, { kit, pu, puKit, E }) {
  const cdLinea = l.lin.rep.map((q, j) => q * (pu[j] ?? 0));
  const piezasLinea = LINEAS.map((x, j) => kit && x.talla ? 0 : l.lin.rep[j]);
  const cdKit = l.kitTalla.map((q, j) => kit ? q * (puKit[j] ?? 0) : 0);
  l.cdLinea = cdLinea; l.cdKit = cdKit;
  l.piezas = (kit ? 2 * l.kits : 0) + piezasLinea.reduce((a, b) => a + b, 0);
  // Bienes por tipo (sin transporte); con kit, mesa y silla van en el kit
  l.cdTipo = TIPOS.map((_, t) => kit && t < 2 ? 0 : LINEAS.reduce((a, x, j) => a + (x.t === t ? cdLinea[j] : 0), 0));
  l.bienesKit = cdKit.reduce((a, b) => a + b, 0);
  l.bienes = l.cdTipo.reduce((a, b) => a + b, 0) + l.bienesKit;
  l.transporte = l.piezas * E.transporte_pieza;
  l.cd = l.bienes + l.transporte;
  l.falValor = l.lin.fal.reduce((a, q, j) => a + q * (pu[j] ?? 0), 0);
}

const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;

// Totales, partidas, metas, distritos, UIT y avisos de un conjunto de locales ya costeados
function resumir(locales, { pu, puGeneral, propio, incl, puKit, kit, E, escenario, pctRegular, umbralVida, cc = {} }, uit) {
  const n = locales.length;
  const sum = f => locales.reduce((a, loc) => a + f(loc), 0);
  const T = {
    locales: n, est: sum(l => l.est), aul: sum(l => l.aul),
    bienes: sum(l => l.bienes), piezas: sum(l => l.piezas), cd: sum(l => l.cd),
    rep: sum(l => l.rep.reduce((a, b) => a + b, 0)), repVerif: sum(l => l.repVerif.reduce((a, b) => a + b, 0)), fal: sum(l => l.fal.reduce((a, b) => a + b, 0)), falValor: sum(l => l.falValor),
    kits: sum(l => l.kits),
    // Descontado por entregas previas de los últimos 3 años (no entra a lo que se repone)
    descontado: sum(l => l.descuento?.tipos.reduce((a, b) => a + b, 0) || 0), kitsDescontados: sum(l => l.descuento?.kits || 0),
    // No aumentar capacidad: lo recortado por el tope de matrícula o capacidad y los colegios con mobiliario > matrícula
    recortado: sum(l => (l.tope?.recorte[0] || 0) + (l.tope?.recorte[1] || 0)), kitsRecortados: sum(l => l.tope?.kits || 0),
    inconsistentes: locales.filter(l => l.tope?.inconsistente).length
  };
  T.transporte = r2(T.piezas * E.transporte_pieza);
  T.bienes = r2(T.bienes); T.cd = r2(T.bienes + T.transporte);
  T.igv = r2(T.cd * E.igv / 100); T.doc = r2(T.cd * E.doc_pct / 100); T.sup = r2(T.cd * E.sup_pct / 100); T.liq = r2(sum(l => l.liq));
  T.cdIgv = r2(T.cd + T.igv);
  T.cc = cc.aplica && E.cc_pct != null ? r2((T.cdIgv + T.doc + T.sup + T.liq) * E.cc_pct / 100) : 0;
  // Tabla 3.7: A = costo directo (con IGV); B = otros costos de inversión; C = A + B
  T.a = T.cdIgv; T.b = r2(T.doc + T.sup + T.liq + T.cc);
  T.total = r2(T.a + T.b);
  T.porEstudiante = T.est ? T.total / T.est : null;

  // Líneas de mesa y silla por talla y de los demás (diagnóstico y, sin kit, costo)
  // Con kit, el costo de mesa y silla va en el kit: su línea solo cuesta en los locales sin kit
  const cuesta = (l, x) => !l.kit || x.t >= 2;
  const lineasTalla = LINEAS.map((x, j) => {
    const [rep, fal, b, r, m, req] = ['rep', 'fal', 'b', 'r', 'm', 'req'].map(c => sum(l => l.lin[c][j]));
    return { k: x.k, ix: j, tipo: x.tipo, t: x.t, talla: x.talla, n: x.n, u: x.u, b, r, m, ex: b + r + m, req, rep, fal,
      pu: pu[j], pu_propio: propio[j], parcial: sum(l => cuesta(l, x) ? l.cdLinea[j] : 0), falValor: fal * (pu[j] ?? 0) };
  }).filter(x => incl[x.t] && (!x.talla || x.rep || x.fal || x.ex || x.req));
  // Kits por talla (solo las que tienen kits)
  const lineasKit = LINEAS_KIT.map((x, j) => ({ ...x, ix: j, rep: sum(l => l.kitTalla[j]), pu: puKit[j], parcial: sum(l => l.cdKit[j]) })).filter(x => x.rep > 0);
  // Líneas de costo: con kit, los kits y luego escritorio, silla docente y armario
  const lineas = kit ? [...lineasKit, ...lineasTalla.filter(x => x.t >= 2 || locales.some(l => !l.kit))] : lineasTalla;
  // Partidas por tipo de bien (suma de sus tallas). pu: null si a alguna talla que se repone
  // le falta precio; si las tallas tienen precios distintos, el promedio (pu_varia)
  const partidas = ITEMS.map((x, t) => {
    const rep = sum(l => l.rep[t]), fal = sum(l => l.fal[t]), repVerif = sum(l => l.repVerif[t]);
    const [b, r, m, req] = ['b', 'r', 'm', 'req'].map(k => sum(l => l.diag[t][k]));
    const ls = lineasTalla.filter(y => y.t === t), conRep = ls.filter(y => y.rep > 0);
    const parcial = ls.reduce((a, y) => a + y.parcial, 0), falValor = ls.reduce((a, y) => a + y.falValor, 0);
    const precios = [...new Set(conRep.map(y => y.pu))];
    const p = !conRep.length ? (ls.length === 1 && !ls[0].talla ? ls[0].pu : puGeneral[t])
      : precios.includes(null) ? null : precios.length === 1 ? precios[0] : parcial / rep;
    return { k: x.k, n: x.n, u: x.u, b, r, m, ex: b + r + m, req, rep, repVerif, fal, pu: p, pu_varia: precios.length > 1 && !precios.includes(null), pu_general: puGeneral[t],
      parcial, falValor, excluido: !incl[t], tallas: ls.filter(y => y.talla) };
  });

  // Metas del 07-C: el kit (o mesa y silla) y los demás, con su costo directo (bienes + transporte)
  const tp = E.transporte_pieza;
  const metas = [];
  if (kit && T.kits > 0) {
    const bienes = lineasKit.reduce((a, y) => a + y.parcial, 0);
    metas.push({ k: 'kit', n: 'Kit de mobiliario (mesa + silla del estudiante)', u: 'Kit de mobiliario', cantidad: T.kits, piezas: 2 * T.kits, bienes, transporte: 2 * T.kits * tp,
      porTalla: lineasKit.map(y => ({ talla: y.talla, n: TALLAS.find(z => z.k === y.talla).n, cantidad: y.rep })) });
  }
  partidas.forEach((p, t) => {
    if (p.excluido || !p.rep || (kit && t < 2)) return;
    metas.push({ k: p.k, n: p.n, u: p.u, cantidad: p.rep, piezas: p.rep, bienes: p.parcial, transporte: p.rep * tp,
      porTalla: p.tallas.filter(y => y.rep > 0).map(y => ({ talla: y.talla, n: TALLAS.find(z => z.k === y.talla).n, cantidad: y.rep })) });
  });
  for (const m of metas) m.cd = m.bienes + m.transporte;

  const ccTexto = cc.aplica ? (E.cc_pct != null ? `${ROTULO_CC}: ${E.cc_pct} % de lo anterior` : `${ROTULO_CC}: PENDIENTE el %`)
    : cc.pendiente ? `${ROTULO_CC}: PENDIENTE indicar si corresponde` : `${ROTULO_CC}: no corresponde`;
  const estructura = {
    kit, escenario, params: { igv: E.igv, doc_pct: E.doc_pct, sup_pct: E.sup_pct, liquidacion: E.liquidacion, liq_modo: E.liq_modo, liq_pct: E.liq_pct, transporte_pieza: E.transporte_pieza, kit_dist: E.kit_dist,
      cc_aplica: E.cc_aplica, cc_pct: E.cc_pct, cc_umbral: E.cc_umbral, cc_corresponde: !!cc.aplica,
      // Material de la propuesta (lo leen las bases, la oferta y el documento equivalente)
      material: E.material_propuesta || null, materiales: Object.fromEntries(TIPOS.map(t => [t, materialDe(E, t)])) },
    filas: [
      { clave: 'bienes', nombre: 'Bienes (cantidad × precio unitario sin IGV)', monto: T.bienes },
      { clave: 'transporte', nombre: `Transporte (${T.piezas.toLocaleString('es-PE')} piezas × S/ ${tp.toFixed(2)})`, monto: T.transporte },
      { clave: 'cd', nombre: 'Costo directo sin IGV (bienes + transporte)', monto: T.cd },
      { clave: 'igv', nombre: `IGV (${E.igv} %)`, monto: T.igv },
      { clave: 'cdIgv', nombre: 'A. ADQUISICIÓN DE MOBILIARIO (costo directo con IGV)', monto: T.cdIgv, fuerte: true },
      { clave: 'doc', nombre: `Expediente técnico o documento equivalente (${E.doc_pct} % del costo directo sin IGV)`, monto: T.doc },
      { clave: 'sup', nombre: `Supervisión (${E.sup_pct} % del costo directo sin IGV)`, monto: T.sup },
      { clave: 'liq', nombre: E.liq_modo === 'pct' ? `Liquidación (${E.liq_pct} % del costo directo sin IGV)` : 'Liquidación (monto fijo)', monto: T.liq },
      { clave: 'cc', nombre: ccTexto, monto: T.cc },
      { clave: 'b', nombre: 'B. OTROS COSTOS DE INVERSIÓN', monto: T.b, fuerte: true },
      { clave: 'total', nombre: 'C = A + B. COSTO DE INVERSIÓN (MONTO DE INVERSIÓN)', monto: T.total, total: true }]
  };

  // ── Por distrito ──────────────────────────────────────────────────────────
  const porDist = new Map();
  for (const l of locales) {
    const o = porDist.get(l.ubigeo) || { ubigeo: l.ubigeo, nom: l.dist, prov: l.prov, n: 0, est: 0, rep: 0, kits: 0, fal: 0, falValor: 0, cd: 0, total: 0 };
    o.n++; o.est += l.est; o.rep += l.rep.reduce((a, b) => a + b, 0); o.kits += l.kits; o.fal += l.fal.reduce((a, b) => a + b, 0); o.falValor += l.falValor; o.cd += l.cd; o.total += l.total;
    porDist.set(l.ubigeo, o);
  }
  const distritos = [...porDist.values()].map(o => ({ ...o, porEstudiante: o.est ? o.total / o.est : null }))
    .sort((a, b) => b.total - a.total || a.nom.localeCompare(b.nom, 'es'));

  // ── UIT y avisos ──────────────────────────────────────────────────────────
  const valorUit = Number(uit?.valor) > 0 ? Number(uit.valor) : null;
  const U = { anio: uit?.anio ?? null, valor: valorUit, limite: valorUit ? LIMITE_UIT * valorUit : null };
  U.supera = U.limite != null ? T.total > U.limite : null;
  U.enUit = valorUit ? T.total / valorUit : null;
  // Inversión masiva (más de una UP con bienes a reponer): siempre registro completo
  U.masiva = locales.filter(l => l.rep.some(q => q > 0)).length > 1;
  U.registro = U.masiva ? 'completo' : U.supera == null ? null : U.supera ? 'completo' : 'abreviado';
  U.rotulo = U.masiva ? REGISTRO_MASIVA : U.registro === 'completo' ? 'Registro completo (supera 75 UIT)' : U.registro === 'abreviado' ? 'Registro abreviado (hasta 75 UIT)' : 'Registro: falta la UIT';

  // Muestra de campo: Regular contado con antigüedad y, de eso, con vida útil cumplida
  const conDato = locales.filter(l => l.regular?.conocido > 0);
  const conocido = conDato.reduce((a, l) => a + l.regular.conocido, 0), vida = conDato.reduce((a, l) => a + l.regular.vida, 0);
  const regularCampo = {
    umbral: umbralVida, pct: pctRegular, locales: n,
    conDato: conDato.length, completos: locales.filter(l => l.regular?.origen === 'dato').length,
    conocido, vida, observado: conocido ? Math.round(vida / conocido * 1000) / 10 : null
  };

  const avisos = [];
  if (escenario === 'capacidad') avisos.push({ tipo: 'escenario', alerta: true, texto: 'Escenario «Por capacidad (método de convocatoria)»: solo para comparar con una convocatoria ya publicada; no es sustento de reposición. Las cantidades no usan el estado del mobiliario.' });
  else if (escenario === 'malo_regular') avisos.push({ tipo: 'escenario', texto: `Escenario «Malo + % de Regular» (${pctRegular} % del Regular${pctRegular === 100 ? ', cota superior' : ''}). El mobiliario regular todavía se puede usar: la cantidad es una estimación hasta completar la verificación en campo${regularCampo.completos ? `; ${regularCampo.completos === 1 ? '1 local usa' : regularCampo.completos + ' locales usan'} el Regular con vida útil cumplida verificado` : ''}.` });
  // Sin precio: las líneas con algo que reponer
  const sinPrecio = lineas.filter(y => y.rep > 0 && y.pu == null).map(y => y.n);
  if (sinPrecio.length) avisos.push({ tipo: 'precio', texto: `Falta el precio unitario de: ${sinPrecio.join(', ')}. Se calcula con 0 hasta que lo cargues.` });
  if (E.kit && !kit) avisos.push({ tipo: 'kit', texto: 'Para presentar como kit, la mesa y la silla del estudiante deben entrar a la IOARR (criterios del Selector).' });
  if (T.fal > 0) avisos.push({ tipo: 'faltante', texto: `El faltante (matrícula − mobiliario existente: ${T.fal.toLocaleString('es-PE')}) ${NOTA_FALTANTE} Es solo informativo: no entra a lo que se repone, al costo de inversión ni al Formato 07-C, porque amplía la capacidad de la UP (Lineamientos IOARR del MEF, 2.4.C.c). Se muestra valorizado aparte, como referencia.` });
  const recortados = locales.filter(l => l.tope?.recorte.some(q => q > 0) || l.tope?.kits > 0);
  if (recortados.length) avisos.push({ tipo: 'tope', texto: `En ${recortados.length === 1 ? '1 colegio' : recortados.length + ' colegios'} lo que se repone se limitó a la matrícula o a la capacidad de diseño (${(T.recortado + T.kitsRecortados).toLocaleString('es-PE')} bienes menos): la reposición no aumenta la capacidad (${recortados.slice(0, 15).map(l => l.cod).join(', ')}${recortados.length > 15 ? '…' : ''}).` });
  if (T.inconsistentes) avisos.push({ tipo: 'censo', alerta: true, texto: `${T.inconsistentes === 1 ? '1 colegio tiene' : T.inconsistentes + ' colegios tienen'} datos inconsistentes del censo: más mesas o sillas que matrícula (${locales.filter(l => l.tope?.inconsistente).slice(0, 15).map(l => l.cod).join(', ')}). Verifícalo en campo.` });
  if (!valorUit) avisos.push({ tipo: 'uit', texto: U.masiva ? `Carga el valor de la UIT${U.anio ? ' de ' + U.anio : ''} para expresar el monto en UIT (${REGISTRO_MASIVA}).` : `Carga el valor de la UIT${U.anio ? ' de ' + U.anio : ''} para saber si el registro del Formato 07-C es abreviado o completo.` });
  else if (U.masiva) avisos.push({ tipo: 'uit75', texto: `${REGISTRO_MASIVA}: el Formato 07-C de una inversión masiva lleva las secciones D, E y F. Monto: ${(T.total / valorUit).toLocaleString('es-PE', { maximumFractionDigits: 2 })} UIT (UIT ${U.anio}).` });
  else if (U.supera) avisos.push({ tipo: 'uit75', texto: `El monto de inversión supera las ${LIMITE_UIT} UIT (UIT ${U.anio}): corresponde el registro completo del Formato 07-C (secciones D, E y F).` });
  if (cc.pendiente) avisos.push({ tipo: 'control_concurrente', texto: `Indica si corresponde el ${ROTULO_CC.toLowerCase()} (sí / no, o un umbral de monto) y su %. Por ahora no se incluye en B. Otros costos de inversión.` });
  else if (cc.sinPct) avisos.push({ tipo: 'control_concurrente', alerta: true, texto: `Corresponde el ${ROTULO_CC.toLowerCase()}, pero falta su %: se calcula con 0 hasta que lo cargues.` });
  const conDesc = locales.filter(l => l.descuento?.tipos.some(q => q > 0) || l.descuento?.kits > 0);
  if (conDesc.length) avisos.push({ tipo: 'duplicacion', texto: `Se ${T.descontado === 1 ? 'descuenta' : 'descuentan'} ${T.descontado.toLocaleString('es-PE')} ${T.descontado === 1 ? 'bien' : 'bienes'}${T.kitsDescontados ? ` (${T.kitsDescontados.toLocaleString('es-PE')} kits)` : ''} por entregas previas de mobiliario de los últimos 3 años en ${conDesc.length === 1 ? '1 colegio' : conDesc.length + ' colegios'} (${conDesc.slice(0, 15).map(l => l.cod).join(', ')}${conDesc.length > 15 ? '…' : ''}).` });
  const verif = locales.filter(l => l.verificado?.tipos.length);
  if (verif.length) avisos.push({ tipo: 'inventario', texto: `${verif.length === 1 ? '1 local usa' : verif.length + ' locales usan'} inventario verificado en campo en lugar del Censo Educativo (${verif.map(l => l.cod).join(', ')}). Adjunta al expediente el sustento de la visita (acta, fotos, firma del director).` });

  // Precio por línea (con el respaldo del tipo) y del kit por talla, para el Excel
  const preciosLinea = Object.fromEntries([...LINEAS.map((x, j) => [x.k, { pu: pu[j], propio: propio[j] }]), ...LINEAS_KIT.map((x, j) => [x.k, { pu: puKit[j] }])]);
  return { partidas, lineas, lineasTalla, lineasKit, metas, estructura, totales: T, locales, distritos, uit: U, avisos, escenario, kit, preciosLinea, regularCampo };
}

// Nombre corto del escenario
export const nombreEscenario = k => (ESCENARIOS.find(x => x.k === k) || ESCENARIOS[0]).n;
