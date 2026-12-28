// Resumen de producción: filtros y fila por piscina (resumen de Estimación).
// Usa lo que ya traen fn_cc_piscinas (p), fn_cc_plata (d), fn_cc_extra (x) y la
// plata calculada en ccPlata (pl).
import { estimar, cfgFinca } from './estimacion.js'

// ── Filtros ──────────────────────────────────────────────────────────────────
// f: { diasDesde, diasHasta, gDesde, gHasta, siembraDesde, siembraHasta, mes, alimento, zona, finca }
// Los rangos aceptan solo "desde" o solo "hasta". Vacío = sin filtro.
const num = v => v === '' || v == null ? null : Number(String(v).replace(',', '.'))
const enRango = (v, desde, hasta) => {
  const a = num(desde), b = num(hasta)
  if (a == null && b == null) return true
  if (v == null || !Number.isFinite(Number(v))) return false
  return (a == null || Number(v) >= a) && (b == null || Number(v) <= b)
}
export const mesDe = iso => iso ? String(iso).slice(0, 7) : null   // 'AAAA-MM'
// Peso de siembra creíble (la entrada a engorde; si no es creíble, no hay dato).
export const pesoSiembra = p => !p.ancla_muestreo && Number(p.peso_entrada) > 0 && Number(p.peso_entrada) < 15 ? Number(p.peso_entrada) : null

export function aplicarFiltros(ps, f, extraDe = {}) {
  if (!f) return ps || []
  return (ps || []).filter(p => {
    const x = extraDe[p.ciclo_id] || {}
    return enRango(p.dias, f.diasDesde, f.diasHasta)
      && enRango(p.peso, f.gDesde, f.gHasta)
      && enRango(pesoSiembra(p), f.siembraDesde, f.siembraHasta)
      && (!f.mes || mesDe(p.entrada) === f.mes)
      && (!f.alimento || x.producto === f.alimento)
      && (!f.zona || x.zona === f.zona)
      && (!f.finca || p.finca_id === f.finca)
  })
}

// Chips de los filtros activos: [{ k, txt }] (k = claves a limpiar).
export function chipsDe(f, nombres = {}) {
  if (!f) return []
  const r = []
  const rango = (a, b, u) => num(a) != null && num(b) != null ? `${a}–${b}${u}` : num(a) != null ? `desde ${a}${u}` : `hasta ${b}${u}`
  if (num(f.diasDesde) != null || num(f.diasHasta) != null) r.push({ k: ['diasDesde', 'diasHasta'], txt: `Días ${rango(f.diasDesde, f.diasHasta, '')}` })
  if (num(f.gDesde) != null || num(f.gHasta) != null) r.push({ k: ['gDesde', 'gHasta'], txt: `Gramaje ${rango(f.gDesde, f.gHasta, ' g')}` })
  if (num(f.siembraDesde) != null || num(f.siembraHasta) != null) r.push({ k: ['siembraDesde', 'siembraHasta'], txt: `Siembra ${rango(f.siembraDesde, f.siembraHasta, ' g')}` })
  if (f.mes) r.push({ k: ['mes'], txt: `Entró ${nombres.mes?.[f.mes] || f.mes}` })
  if (f.alimento) r.push({ k: ['alimento'], txt: f.alimento })
  if (f.zona) r.push({ k: ['zona'], txt: f.zona === 'puna' ? 'Puná' : f.zona === 'jambeli' ? 'Jambelí' : f.zona })
  if (f.finca) r.push({ k: ['finca'], txt: nombres.finca?.[f.finca] || 'Finca' })
  return r
}

// Libras por ciclo a partir de las filas de alimentación.
export const sumaPorCiclo = rows => (rows || []).reduce((m, r) => {
  m[r.ciclo_id] = (m[r.ciclo_id] || 0) + (Number(r.libras) || 0)
  return m
}, {})

// Último peso de miércoles de cada ciclo (en su piscina actual).
export function miercolesPorCiclo(muestreos, piscinas) {
  const donde = Object.fromEntries((piscinas || []).map(p => [p.ciclo_id, p.piscina_id]))
  const out = {}
  for (const m of muestreos || []) {
    if (new Date(m.fecha + 'T12:00:00').getDay() !== 3 || !(Number(m.peso_gramos) > 0)) continue
    if (donde[m.ciclo_id] !== m.piscina_id) continue
    if (!out[m.ciclo_id] || m.fecha > out[m.ciclo_id].fecha) out[m.ciclo_id] = { fecha: m.fecha, peso: Number(m.peso_gramos) }
  }
  return out
}

// Índices de crecimiento por ciclo, igual que en Gramaje: un peso de domingo por
// semana ISO; ISP = incremento semanal (g/sem) entre domingos consecutivos.
//   ultSem = la última semana · isp2 = promedio de las 2 últimas · isp = promedio de todas
//   diario = (último peso − peso con que entró) ÷ días en la piscina
// `series` = filas de muestreo (ciclo_id, piscina_id, fecha, peso_gramos); `piscinas` = filas de fn_cc_piscinas.
export function crecimientosPorCiclo(series, piscinas) {
  const dia = iso => new Date(iso + 'T12:00:00')
  const semanaClave = iso => {
    const d = dia(iso), t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
    const n = t.getUTCDay() || 7
    t.setUTCDate(t.getUTCDate() + 4 - n)
    const ini = new Date(Date.UTC(t.getUTCFullYear(), 0, 1))
    return t.getUTCFullYear() + '-' + String(Math.ceil(((t - ini) / 86400000 + 1) / 7)).padStart(2, '0')
  }
  const por = {}
  for (const m of series || []) { if (Number(m.peso_gramos) > 0) (por[m.ciclo_id] ||= []).push({ fecha: m.fecha, peso: Number(m.peso_gramos), piscina: m.piscina_id }) }
  const prom = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null)
  const out = {}
  for (const p of piscinas || []) {
    const todos = (por[p.ciclo_id] || []).filter(m => m.piscina === p.piscina_id).sort((a, b) => (a.fecha < b.fecha ? -1 : 1))
    if (!todos.length) continue
    const byW = {}
    todos.forEach(m => { if (dia(m.fecha).getDay() === 0) byW[semanaClave(m.fecha)] = m })
    const dom = Object.keys(byW).sort().map(k => byW[k])
    const incs = []
    for (let i = 1; i < dom.length; i++) {
      const d = Math.round((dia(dom[i].fecha) - dia(dom[i - 1].fecha)) / 86400000)
      if (d > 0) incs.push((dom[i].peso - dom[i - 1].peso) / d * 7)
    }
    const ult = todos[todos.length - 1]
    const base = pesoSiembra(p) != null ? pesoSiembra(p) : (todos.length > 1 ? todos[0].peso : null)
    const dias = p.entrada ? Math.round((dia(ult.fecha) - dia(p.entrada)) / 86400000) : null
    out[p.ciclo_id] = {
      ultSem: incs.length ? incs[incs.length - 1] : null,
      isp2: prom(incs.slice(-2)), isp: prom(incs),
      diario: base != null && dias > 0 ? (ult.peso - base) / dias : null,
    }
  }
  return out
}

// De dónde vino cada ciclo y qué salió de él. `entradas` son filas de
// evento_destino (transferencias que le llegaron); `salidas`, sus eventos de
// transferencia y raleo.
export function movimientosPorCiclo(entradas, salidas) {
  const out = {}
  const de = id => out[id] || (out[id] = { vino: [], salio: [] })
  for (const r of entradas || []) {
    const e = r.evento
    if (e?.tipo !== 'transferencia') continue
    de(r.ciclo_destino_id).vino.push({
      piscina: e.ciclo?.piscina?.nombre || '—', fecha: e.fecha,
      cantidad: Number(r.cantidad) || 0, gramaje: Number(e.gramaje) || null,
    })
  }
  for (const e of salidas || []) {
    const destinos = e.destinos || []
    de(e.ciclo_id).salio.push({
      tipo: e.tipo, fecha: e.fecha, libras: Number(e.libras) || null,
      cantidad: destinos.reduce((t, d) => t + (Number(d.cantidad) || 0), 0),
      a: destinos.map(d => d.ciclo?.piscina?.nombre).filter(Boolean),
    })
  }
  for (const m of Object.values(out)) {
    m.vino.sort((a, b) => a.fecha.localeCompare(b.fecha))
    m.salio.sort((a, b) => a.fecha.localeCompare(b.fecha))
  }
  return out
}

// Animales que siguen en la piscina para calcular sobrevivencia y plata. Lo que
// salió por transferencia se descuenta solo cuando ya hay un peso de esa fecha o
// posterior: antes, el consumo y el peso todavía son de la población completa.
export function larvaViva(total, salidas, fechaPeso) {
  const t = Number(total) || 0
  const salio = (salidas || [])
    .filter(s => s.tipo === 'transferencia' && fechaPeso && s.fecha <= fechaPeso)
    .reduce((a, s) => a + (Number(s.cantidad) || 0), 0)
  return salio > 0 && salio < t ? t - salio : t
}

// ── Fila por piscina ─────────────────────────────────────────────────────────
// Todo lo que pide la tabla: crecimiento, alimento, biomasa, FCA, densidad, tolvas.
export function filaPiscina({ p, d, x, pl, mie, mov, origen }) {
  const ha = Number(p.hectareas) || 0
  // Lo que pasó a otras piscinas se resta; el raleo se pesa en libras y no
  // tiene cuenta de animales, así que no se resta.
  const entraron = Number(p.animales_entrada) || null
  const salieron = (mov?.salio || []).filter(s => s.tipo === 'transferencia').reduce((t, s) => t + s.cantidad, 0)
  const quedan = entraron && salieron > 0 ? Math.max(0, entraron - salieron) : null
  // Biomasa = la misma de Estimación (al día del muestreo); la plata usa la llevada a hoy.
  const bio = pl?.bioEst || pl?.bio || null
  const raleo = Number(x?.raleo_lb) || 0
  const cons7 = x && x.cons7_lb !== null ? Number(x.cons7_lb) || 0 : null
  const tolvas = Number(x?.tolvas) > 0 ? Number(x.tolvas) : null
  // Cuánto debería comer por día (escenarios bajo/medio/alto de Estimación × biomasa).
  let debe = null
  if (d && bio && Number(p.peso) > 0) {
    const pl0 = Number(d.pl) > 0 && Number(d.pl) < 15 ? Number(d.pl) : 0.5
    const e = estimar({
      area: ha, dias: d.dias_ciclo, pl: pl0, gramajeHoy: Number(p.peso), consumoAcum: Number(d.alim_lb) || 0,
      larva: Number(d.larva) || 0, gInicio: d.g_ini != null ? Number(d.g_ini) : pl0, diasInicio: d.dias_ini ?? 0,
      consumoVentana: (Number(d.cons14_lb) || 0) / 2, finca: cfgFinca(p.finca),
    })
    debe = { min: bio * e.plan.BAJO.tasaDia / 100, med: bio * e.plan.MEDIO.tasaDia / 100, max: bio * e.plan.ALTO.tasaDia / 100 }
  }
  // Tolvas: SIEMPRE la estimación de 14 días (hasta ayer), se haya guardado o no una
  // estimación, para que todas las piscinas se comparen con la misma regla.
  let bioT = null
  if (d && Number(p.peso) > 0 && x?.cons14h_lb != null) {
    const pl0 = Number(d.pl) > 0 && Number(d.pl) < 15 ? Number(d.pl) : 0.5
    bioT = estimar({
      area: ha, gramajeHoy: Number(p.peso), gInicio: d.g_ini != null ? Number(d.g_ini) : pl0,
      consumoVentana: Number(x.cons14h_lb) / 2, meta: p.meta, finca: cfgFinca(p.finca),
    }).biomasaConsumo || null
  }
  const alim = Number(d?.alim_lb) || 0
  // Sobrevivencia por consumo, igual que Estimación: animales que hay en esa biomasa ÷ los sembrados.
  const larva = Number(d?.larva) || 0, gr = Number(p.peso) || 0
  const sob = bio && larva > 0 && gr > 0 ? bio * 453.592 / (gr * larva) : null
  // Costo por libra: larva + alimento + ha·día hasta hoy (pl.costo) ÷ libras (biomasa + raleos).
  const costoA = pct => bio && Number(pl?.costo) > 0 ? pl.costo / (bio * pct + raleo) : null
  // FCA a 100/90/80% de la biomasa.
  const fcaA = pct => bio ? alim / (bio * pct + raleo) : null
  return {
    // El peso es el del domingo. El del miércoles va aparte, solo si es posterior.
    fechaPeso: p.peso != null ? p.fecha_peso || null : null,
    pesoMie: mie && (!p.fecha_peso || mie.fecha > p.fecha_peso) ? Number(mie.peso) : null,
    fechaMie: mie && (!p.fecha_peso || mie.fecha > p.fecha_peso) ? mie.fecha : null,
    dias: p.dias, peso: p.peso != null ? Number(p.peso) : null, incSem: p.crec_sem != null ? Number(p.crec_sem) : null,
    teorico: p.teorico != null ? Number(p.teorico) : null, teoFecha: p.teorico_fecha || null, teoDif: p.teorico_dif != null ? Number(p.teorico_dif) : null,
    producto: x?.producto || null, cons7, consAcum: d ? alim : null, debe,
    bio, bio90: bio ? bio * 0.9 : null, bio80: bio ? bio * 0.8 : null,
    // lb/ha al 100/90/80% de la biomasa; "con raleo" suma completo lo que ya salió.
    lbHa: bio && ha ? bio / ha : null, lbHa90: bio && ha ? bio * 0.9 / ha : null, lbHa80: bio && ha ? bio * 0.8 / ha : null,
    lbHaRaleo: bio && ha ? (bio + raleo) / ha : null,
    lbHaRaleo90: bio && ha ? (bio * 0.9 + raleo) / ha : null, lbHaRaleo80: bio && ha ? (bio * 0.8 + raleo) / ha : null,
    lbHaDia: cons7 != null && ha ? cons7 / ha / 7 : null,
    fca: fcaA(1), fca90: fcaA(0.9), fca80: fcaA(0.8),
    sob, sob90: sob != null ? sob * 0.9 : null, sob80: sob != null ? sob * 0.8 : null,
    costoLb: costoA(1), costoLb90: costoA(0.9), costoLb80: costoA(0.8),
    // Animales que entraron a la piscina: la base de la densidad inicial.
    sembrado: entraron,
    salieron: salieron || null, quedan,
    quedanM2: quedan != null && ha ? quedan / ha / 10000 : null,
    vino: mov?.vino || [], salidas: mov?.salio || [], origen: origen || null,
    densHa: Number(p.densidad_ini) || null, densM2: Number(p.densidad_ini) ? Number(p.densidad_ini) / 10000 : null,
    tolvas, lbTolva: tolvas && cons7 != null ? cons7 / 7 / tolvas : null,
    // Biomasa que le toca a cada tolva (con la de 14 días), al 100/90/80%.
    bioT, bioTolva: bioT && tolvas ? bioT / tolvas : null,
    bioTolva90: bioT && tolvas ? bioT * 0.9 / tolvas : null, bioTolva80: bioT && tolvas ? bioT * 0.8 / tolvas : null,
  }
}

// Semáforo de biomasa por tolva: desde 12.000 lb rojo, desde 10.000 amarillo,
// menos de eso verde. Se redondea a 100 lb, que es lo que se ve en pantalla.
export function nivelTolva(lb) {
  const v = Math.round(lb / 100) * 100
  return v >= 12000 ? 'rojo' : v >= 10000 ? 'amarillo' : 'verde'
}

// Orden de la tabla por una columna (los vacíos siempre al final).
export function ordenar(filas, col, asc = true) {
  return [...filas].sort((a, b) => {
    const va = a.f[col] ?? a.p[col], vb = b.f[col] ?? b.p[col]
    if (va == null && vb == null) return 0
    if (va == null) return 1
    if (vb == null) return -1
    const r = typeof va === 'string' ? va.localeCompare(vb, 'es', { numeric: true }) : va - vb
    return asc ? r : -r
  })
}
