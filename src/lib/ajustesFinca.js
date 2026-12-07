// Ajustes por finca que comparten Estimación y Resumen de producción, para que las
// dos pantallas digan lo mismo: meta de cosecha y costo ha·día del Cuadro.
// La meta es una sola para todos (tabla meta_finca); las preferencias de costo, de este navegador.
import { cfgFinca } from './estimacion.js'

const leer = k => { try { return localStorage.getItem(k) } catch { return null } }

// Meta de cosecha (g): la que se escribió en Estimación (metas = { finca_id: meta_g }); si no hay, la de la finca.
export const metaFinca = (fincaId, nombre, metas = {}) => Number(metas[fincaId]) || cfgFinca(nombre).meta

// Preferencias de costo de Estimación: base 'real' | 'total' y meses a promediar.
export const prefsCosto = fincaId => ({
  base: leer('baseCosto|' + fincaId) || 'real',
  meses: Number(leer('mesesProm|' + fincaId)) || 2,
})

// ha·día del Cuadro presupuestal, igual que Estimación: si el mes actual ya tiene
// Cuadro usa ese; si no, promedia los N meses más recientes con datos.
// rows: [{ anio, mes, hadia_total, hadia_real }] de UNA finca.
export function haDiaCuadro(rows, { meses = 2, base = 'real', hoy = new Date() } = {}) {
  const r = (rows || []).filter(x => Number(x.hadia_total) || Number(x.hadia_real))
    .sort((a, b) => b.anio - a.anio || b.mes - a.mes)
  if (!r.length) return null
  const cy = hoy.getFullYear(), cm = hoy.getMonth() + 1
  const actual = r.find(x => x.anio === cy && x.mes === cm)
  const usar = actual ? [actual] : r.slice(0, meses)
  const prom = k => usar.reduce((s, x) => s + Number(x[k] || 0), 0) / usar.length
  const total = prom('hadia_total'), real = prom('hadia_real')
  const meses_ = usar.map(x => `${x.mes}/${x.anio}`)
  return {
    total, real, valor: base === 'total' ? total : real, base,
    etiqueta: usar.length > 1 ? `prom. ${meses_[meses_.length - 1]}–${meses_[0]}` : meses_[0],
  }
}
