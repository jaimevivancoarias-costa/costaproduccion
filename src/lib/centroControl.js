// Centro de Control: reglas de acción y resúmenes a partir de fn_cc_piscinas.
// Cada fila trae estado (verde/amarillo/rojo/gris), motivo, peso, desv_g,
// desemp (crecimiento de la última semana ÷ esperado a esa talla) y tendencia.

export const META_G = 30          // respaldo si la piscina no trae su meta (p.meta = la de Estimación)
export const CERCA_META_G = 4     // a partir de meta − 4 g se considera candidata a cosecha
const metaDe = p => Number(p?.meta) > 0 ? Number(p.meta) : META_G

// Orden de urgencia de las acciones (menor = primero).
export const ACCIONES = {
  cosechar: { orden: 1, txt: 'Cosechar pronto', col: 'verde' },
  revisar: { orden: 2, txt: 'Revisar piscina', col: 'rojo' },
  frenando: { orden: 3, txt: 'Se está frenando', col: 'ambar' },
  muestrear: { orden: 4, txt: 'Muestrear', col: 'ambar' },
  datos: { orden: 5, txt: 'Corregir datos', col: 'gris' },
}

const recienEntro = p => p.estado === 'gris' && String(p.motivo || '').startsWith('Recién entró')

// Acción sugerida para una piscina (null = sin acción urgente).
export function accionDe(p) {
  if (!p) return null
  const motivo = String(p.motivo || '')
  if (p.estado === 'gris') {
    if (recienEntro(p)) return null
    if (motivo.startsWith('Sin peso')) return 'muestrear'
    return 'datos'
  }
  if (Number(p.peso) >= metaDe(p) - CERCA_META_G) return 'cosechar'
  if (p.estado === 'rojo') return 'revisar'
  if (motivo === 'Se está frenando') return 'frenando'
  return null
}

export const mediana = arr => {
  const v = arr.filter(x => x != null && Number.isFinite(Number(x))).map(Number).sort((a, b) => a - b)
  if (!v.length) return null
  const m = Math.floor(v.length / 2)
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2
}

// Resumen de una finca: en ritmo, desempeño mediano y cobertura de datos.
// Las recién entradas no cuentan en la cobertura (todavía no se espera peso).
export function resumenFinca(piscinas) {
  const ps = piscinas || []
  const evaluables = ps.filter(p => p.estado !== 'gris')
  const base = ps.filter(p => !recienEntro(p))
  const acciones = {}
  for (const p of ps) { const a = accionDe(p); if (a) acciones[a] = (acciones[a] || 0) + 1 }
  return {
    total: ps.length,
    enRitmo: ps.filter(p => p.estado === 'verde').length,
    evaluables: evaluables.length,
    desempMed: mediana(evaluables.map(p => p.desemp)),
    cobertura: base.length ? evaluables.length / base.length : null,
    acciones,
  }
}

// Texto corto de la acción principal de una finca.
export function accionPrincipal(acciones) {
  const n = k => acciones[k] || 0
  if (n('cosechar')) return { tipo: 'cosechar', txt: `${n('cosechar')} para cosechar` }
  if (n('revisar')) return { tipo: 'revisar', txt: `${n('revisar')} ${n('revisar') === 1 ? 'atrasada' : 'atrasadas'}` }
  if (n('frenando')) return { tipo: 'frenando', txt: `${n('frenando')} frenándose` }
  if (n('muestrear') || n('datos')) return { tipo: 'datos', txt: `${n('muestrear') + n('datos')} sin datos` }
  return { tipo: null, txt: 'Al día' }
}

// Números de la frase del día.
export function fraseDia(piscinas) {
  const ps = piscinas || []
  let cosechar = 0, empeorando = 0, sinDatos = 0, atrasadas = 0
  for (const p of ps) {
    const a = accionDe(p)
    if (a === 'cosechar') cosechar++
    if (a === 'muestrear' || a === 'datos') sinDatos++
    if (p.estado === 'rojo') atrasadas++
    if (p.estado !== 'gris' && p.tendencia === 'empeora') empeorando++
  }
  return { cosechar, empeorando, sinDatos, atrasadas, total: ps.length }
}

// Bandeja de acciones: todas las piscinas con acción, ordenadas por urgencia.
// Dentro de cosechar, las más pesadas primero; en el resto, las más atrasadas.
export function bandeja(piscinas) {
  return (piscinas || [])
    .map(p => ({ p, a: accionDe(p) }))
    .filter(x => x.a)
    .sort((x, y) => ACCIONES[x.a].orden - ACCIONES[y.a].orden
      || (x.a === 'cosechar' ? Number(y.p.peso) - Number(x.p.peso) : Number(x.p.desv_pct ?? 0) - Number(y.p.desv_pct ?? 0)))
}

// FCA de ciclos cerrados por finca: suma de alimento ÷ suma de libras (ponderado, no
// promedio de FCAs), sin restar el peso de entrada. Fuera los que dan menos de 0,8 o
// más de 3: ahí falta un dato.
export function fcaPorFinca(ciclos) {
  const acc = {}
  for (const c of (ciclos || [])) {
    const alim = Number(c.alimento_lb) || 0
    const lb = (Number(c.cosecha_lb) || 0) + (Number(c.raleo_lb) || 0) + (Number(c.salida_lb) || 0)
    if (!(lb > 0) || alim / lb < 0.8 || alim / lb > 3) continue
    const a = (acc[c.finca_id] ||= { alim: 0, prod: 0, n: 0 })
    a.alim += alim
    a.prod += lb
    a.n++
  }
  const r = {}
  for (const [k, a] of Object.entries(acc)) r[k] = { fca: a.prod > 0 ? a.alim / a.prod : null, n: a.n }
  return r
}

// ── Pantalla Finca ────────────────────────────────────────────────────────────

// Columnas por días de engorde.
export const COLUMNAS_DIAS = ['0–30 días', '31–45 días', '46–60 días', 'Más de 60']
export const columnaDias = d => d == null ? null : d <= 30 ? 0 : d <= 45 ? 1 : d <= 60 ? 2 : 3

// Densidad inicial muy distinta a la mediana de la finca (±30%): no comparar a ciegas.
// Devuelve { [ciclo_id]: ratio } solo para las que se salen.
export function alertasDensidad(piscinas, tolerancia = 0.3) {
  const ps = piscinas || []
  const med = mediana(ps.map(p => Number(p.densidad_ini)).filter(x => x > 0))
  const r = {}
  if (!med) return r
  for (const p of ps) {
    const d = Number(p.densidad_ini)
    if (d > 0 && Math.abs(d / med - 1) > tolerancia) r[p.ciclo_id] = d / med
  }
  return r
}

// Peso de entrada típico de la finca para dibujar la banda (solo entradas creíbles).
export function pesoEntradaTipico(piscinas) {
  const v = (piscinas || []).filter(p => !p.ancla_muestreo && Number(p.peso_entrada) > 0 && Number(p.peso_entrada) < 15).map(p => Number(p.peso_entrada))
  return mediana(v) ?? 1.5
}

// ── Pantalla Piscina ─────────────────────────────────────────────────────────

// proy: filas diarias desde hoy (índice 0 = hoy) con lo/med/hi.
export const ventana = (proy, n) => (proy || [])[n] || null

// Días desde hoy hasta la meta: med = ritmo normal, rapido = p75, lento = p25.
export function diasAMeta(proy, meta = META_G) {
  const primero = k => { const i = (proy || []).findIndex(r => Number(r[k]) >= meta); return i < 0 ? null : i }
  return { med: primero('med'), rapido: primero('hi'), lento: primero('lo') }
}

// Proyección a SU ritmo: lo que la curva espera ganar × su desempeño reciente (acotado 0,3–1,5).
export function ritmoPropio(proy, peso, desemp) {
  const k = Math.min(1.5, Math.max(0.3, Number(desemp)))
  const w = Number(peso)
  return (proy || []).map(r => ({ ...r, med: w + (Number(r.med) - w) * k }))
}

// Mensaje simple para el jefe: qué hacer con esta piscina.
export function mensajePiscina(p, proy) {
  if (!p) return ''
  if (p.estado === 'gris') {
    const m = String(p.motivo || '')
    if (m.startsWith('Recién entró')) return 'Recién entró: todavía no se evalúa.'
    if (m.startsWith('Sin peso') || m === 'Sin muestreo') return `${m}: hay que muestrear para saber cómo va.`
    return `${m}: revisar los datos antes de decidir.`
  }
  const peso = Number(p.peso)
  const META = metaDe(p)
  if (peso >= META - CERCA_META_G) return `Está en ${fmt1(peso)} g: lista para cosechar entre hoy y 7 días.`
  const d = diasAMeta(proy, META)
  // Si viene creciendo por debajo de lo normal, manda su ritmo real (no prometer la curva).
  if (p.desemp != null && Number(p.desemp) < 0.9) {
    const propio = diasAMeta(ritmoPropio(proy, peso, p.desemp), META).med
    const normal = d.med != null ? `; a ritmo normal, en ~${d.med}` : ''
    const pct = Math.round(Number(p.desemp) * 100)
    return propio == null
      ? `Crece al ${pct}% de lo normal: a ese ritmo no llega a ${META} g en 10 semanas${normal}.`
      : `Crece al ${pct}% de lo normal: a ese ritmo llega a ${META} g en ~${propio} días${normal}.`
  }
  if (d.med == null) return `A ritmo normal no llega a ${META} g en las próximas 10 semanas.`
  const rango = d.rapido != null && d.lento != null && d.rapido !== d.lento ? ` (entre ${d.rapido} y ${d.lento})` : ''
  return `A ritmo normal llega a ${META} g en ~${d.med} días${rango}.`
}
const fmt1 = n => Number(n).toLocaleString('es-EC', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
