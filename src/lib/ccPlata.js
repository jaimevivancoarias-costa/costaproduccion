// Centro de Control · plata por piscina.
// Biomasa = la misma de Estimación (validada si es reciente; si no, por consumo con
// la ventana plana de 14 días). Precios = lista general de precio_camaron (entero/cola,
// lo que más convenga). Costo de esperar = ha·día REAL del Cuadro × ha × días +
// alimento extra (biomasa ganada × FCA esperado 1,5 al último precio del saco).
import { estimar, cfgFinca, sobrevDe, PARAM } from './estimacion.js'
import { precioPorGramaje } from './precios.js'

export const FCA_ESPERADO = 1.5
export const MIN_COSECHA_G = 15   // corte del cálculo de riesgo (cosechable pronto vs chica)
export const MIN_RECOMENDAR_G = 20   // por debajo no se recomienda cuándo cosechar (decisión Mel 6-dic)
export const DIAS_RIESGO = 14
const SACO_DEF = 30.68
const VALIDADA_VIGENTE_DIAS = 14

const diasDesde = (iso, hoy) => Math.round((new Date(hoy + 'T12:00:00') - new Date(iso + 'T12:00:00')) / 86400000)

// Biomasa de hoy (lb) y de dónde sale.
export function biomasaHoy(p, d, nombreFinca, hoy) {
  if (!p || !d || !(Number(p.peso) > 0)) return null
  if (Number(d.bio_validada) > 0 && d.bio_validada_fecha && diasDesde(d.bio_validada_fecha, hoy) <= VALIDADA_VIGENTE_DIAS) {
    return { lb: Number(d.bio_validada), fuente: 'validada' }
  }
  const pl = Number(d.pl) > 0 && Number(d.pl) < 15 ? Number(d.pl) : 0.5
  const e = estimar({
    area: Number(p.hectareas) || 0, dias: d.dias_ciclo, pl, gramajeHoy: Number(p.peso),
    consumoAcum: Number(d.alim_lb) || 0, larva: Number(d.larva) || 0,
    gInicio: d.g_ini != null ? Number(d.g_ini) : pl, diasInicio: d.dias_ini ?? 0,
    consumoVentana: (Number(d.cons14_lb) || 0) / 14 * 7, finca: cfgFinca(nombreFinca),
  })
  return e.biomasaConsumo > 0 ? { lb: e.biomasaConsumo, fuente: 'consumo' } : null
}

// Peso estimado HOY (el último muestreo puede tener unos días; se avanza con la curva).
export const pesoHoy = (p, d) => Number(d?.g_hoy) > 0 ? Number(d.g_hoy) : Number(p.peso)

// Peso a N días desde hoy: a ritmo normal (curva) o a su ritmo (desempeño acotado 0,3–1,5).
export function pesoEn(p, d, n, propio = false) {
  const gN = Number(n === 0 ? d.g_hoy : n === 7 ? d.g7 : n === 14 ? d.g14 : d.g21)
  const w = pesoHoy(p, d)
  if (!(gN > 0) || !(w > 0)) return null
  if (!propio || p.desemp == null) return gN
  const k = Math.min(1.5, Math.max(0.3, Number(p.desemp)))
  return w + (gN - w) * k
}

// Biomasa llevada del día del muestreo a hoy (mismos animales, crecen y algo de mortalidad).
export function aHoy(bioMuestreo, gMuestreo, gHoy) {
  const s0 = sobrevDe(gMuestreo), s1 = sobrevDe(gHoy)
  return bioMuestreo * (gHoy / gMuestreo) * (s0 > 0 ? s1 / s0 : 1)
}

// Qué pasa con la plata si se espera N días en vez de cosechar hoy.
export function esperar({ p, d, bio, n, propio = false, precioOpts, haDia }) {
  const g0 = pesoHoy(p, d), gN = pesoEn(p, d, n, propio)
  if (!(gN > 0) || !bio) return null
  const s0 = sobrevDe(g0), sN = sobrevDe(gN)
  const bioN = bio * (gN / g0) * (s0 > 0 ? sN / s0 : 1)
  const ingHoy = bio * precioPorGramaje(g0, precioOpts).mejor
  const ingN = bioN * precioPorGramaje(gN, precioOpts).mejor
  const saco = Number(d.precio_saco_ult) > 0 ? Number(d.precio_saco_ult) : SACO_DEF
  const alimento = Math.max(0, bioN - bio) * FCA_ESPERADO / PARAM.pesoSaco * saco
  const operativo = (Number(haDia) || 0) * (Number(p.hectareas) || 0) * n
  return { n, gN, bioN, ingHoy, ingN, alimento, operativo, neto: ingN - ingHoy - alimento - operativo }
}

// Todo lo de plata de una piscina.
export function plataPiscina({ p, d, nombreFinca, precioOpts, hoy, haDiaCuadro = null }) {
  if (!p || !d) return null
  const b = biomasaHoy(p, d, nombreFinca, hoy)
  if (!b) return null
  const cfg = cfgFinca(nombreFinca)
  // ha·día: el mismo de Estimación (Cuadro, promedio de meses) si llega; si no, el último mes; si no, respaldo.
  const haDia = haDiaCuadro && Number(haDiaCuadro.valor) > 0 ? Number(haDiaCuadro.valor) : Number(d.hadia_real) > 0 ? Number(d.hadia_real) : cfg.costoHaDia
  const ha = Number(p.hectareas) || 0
  const gHoy = pesoHoy(p, d)
  const bio = b.fuente === 'validada' ? b.lb : aHoy(b.lb, Number(p.peso), gHoy)
  const precio = precioPorGramaje(gHoy, precioOpts)
  const ingHoy = bio * precio.mejor
  const costo = (cfg.larvaMillar || 0) * (Number(d.larva) || 0) / 1000 + (Number(d.alim_costo) || 0) + haDia * ha * (Number(d.dias_ciclo) || 0)
  const ventanas = {}
  for (const n of [7, 14, 21]) ventanas[n] = esperar({ p, d, bio, n, precioOpts, haDia })
  const lento = p.desemp != null && Number(p.desemp) < 0.9 && p.estado !== 'gris'
  const propio = {}
  if (lento) for (const n of [7, 14, 21]) propio[n] = esperar({ p, d, bio, n, propio: true, precioOpts, haDia })
  // Margen en riesgo a 14 días si sigue creciendo a su ritmo:
  //  · ≥15 g (cosechable pronto): lo que se deja de ganar vs crecer normal.
  //  · <15 g: días de atraso × costo diario de la piscina (ha·día × ha); su precio
  //    a esa talla no es una venta real en 14 días.
  let riesgo = 0
  if (lento && gHoy >= MIN_COSECHA_G && ventanas[DIAS_RIESGO] && propio[DIAS_RIESGO]) {
    riesgo = Math.max(0, ventanas[DIAS_RIESGO].neto - propio[DIAS_RIESGO].neto)
  } else if (lento) {
    const k = Math.min(1, Math.max(0.3, Number(p.desemp)))
    riesgo = DIAS_RIESGO * (1 - k) * haDia * ha
  }
  return {
    bio, bioEst: b.lb, gHoy, fuente: b.fuente, haDia, haDiaMes: haDiaCuadro ? haDiaCuadro.etiqueta : d.hadia_mes, precio, ingHoy, costo, utilidadHoy: ingHoy - costo,
    ventanas, propio: lento ? propio : null, riesgo,
  }
}

// Mejor día para cosechar entre hoy/7/14/21 (el de mayor ganancia neta, a su ritmo si va lento).
export function mejorVentana(pl) {
  if (!pl) return null
  const v = pl.propio || pl.ventanas
  let mejor = { n: 0, neto: 0 }
  for (const n of [7, 14, 21]) if (v[n] && v[n].neto > mejor.neto) mejor = { n, neto: v[n].neto }
  return mejor
}

// Frase de plata: "Cosecha entre hoy y 7 días; esperar 14 te cuesta ~$X" o "esperar 14 suma ~$X".
export function frasePlata(pl, fmt = n => '$' + Math.round(n).toLocaleString('es-EC')) {
  if (!pl || !(pl.gHoy >= MIN_RECOMENDAR_G)) return null
  const v = pl.propio || pl.ventanas
  const m = mejorVentana(pl)
  const v14 = v[14]
  if (!v14) return null
  if (m.n === 0) return `Conviene cosechar entre hoy y 7 días: esperar 14 días te cuesta ~${fmt(-v14.neto)}.`
  if (m.n === 7) return `Conviene cosechar en ~7 días (+${fmt(m.neto)}); esperar 14 ${v14.neto >= m.neto ? 'suma un poco más' : `deja ~${fmt(m.neto - v14.neto)} menos`}.`
  return `Conviene esperar: en ${m.n} días suma ~${fmt(m.neto)}.`
}

// Opciones de precio desde la base (igual que Estimación): lista editable + rendimientos/CV.
export function precioOptsDe(precios, parametros) {
  const entL = [], colL = [], po = {}
  for (const r of (precios || [])) (r.tipo === 'entero' ? entL : colL)[r.orden] = Number(r.precio)
  if (entL.length) po.enteroLista = entL
  if (colL.length) po.colaLista = colL
  const par = {}; for (const x of (parametros || [])) par[x.clave] = Number(x.valor)
  if (par.rend_entero != null) po.rendEntero = par.rend_entero
  if (par.rend_cola != null) po.rendCola = par.rend_cola
  if (par.cv_talla != null) po.cv = par.cv_talla
  return po
}
