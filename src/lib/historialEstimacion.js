// Historial de escenarios: qué habría dado cada ventana de consumo (7/14/21 días) y cada
// supuesto (100/90/80/70 %) antes de una pesca ya hecha, contra lo que de verdad salió.
// Sin React ni Supabase. Usa el mismo motor que la página de Estimación.
import { estimar, cfgFinca } from './estimacion.js'
import { ventana14, ventanaFlat } from './consumo.js'
import { sumarDias } from './fechas.js'

export const VENTANAS = [7, 14, 21]
export const SUPUESTOS = [100, 90, 80, 70]
export const COMBOS = VENTANAS.flatMap(n => SUPUESTOS.map(p => ({ n, p, k: n + '-' + p })))

const dow = f => new Date(f + 'T12:00:00').getDay()

// Último domingo que queda al menos 3 días antes de la pesca: los ayunos previos a
// cosechar no deben entrar en el consumo.
export function corteAntesDePesca(fechaCosecha) {
  const f = sumarDias(fechaCosecha, -3)
  return sumarDias(f, -dow(f))
}

// d: { cosecha, librasPesca, area, siembra, gEntrada, finca, meta, muestreos:[{fecha,peso}],
//      alimento:[{fecha,lb,ayuno}], raleos:[{fecha,lb}] }
// Devuelve null si no hay datos suficientes para estimar con honestidad.
export function simular(d) {
  if (!d.cosecha || !(d.area > 0) || !d.siembra) return null
  const corte = corteAntesDePesca(d.cosecha)
  let ms = d.muestreos.filter(m => m.fecha <= corte && m.peso > 0).sort((a, b) => a.fecha < b.fecha ? -1 : 1)
  const dom = ms.filter(m => dow(m.fecha) === 0)
  if (dom.length) ms = dom
  const ult = ms[ms.length - 1]
  if (!ult || ult.fecha < sumarDias(corte, -7)) return null
  const als = d.alimento.filter(a => a.fecha <= corte)
  if (!ventana14(als, corte).valido) return null
  // Lo que había por sacar en ese momento: la pesca final y los aflojes posteriores.
  const real = d.librasPesca + d.raleos.filter(r => r.fecha > corte).reduce((t, r) => t + r.lb, 0)
  if (!(d.librasPesca > 0) || !(real > 0)) return null
  const prev = [...ms].reverse().find(m => m.fecha <= sumarDias(corte, -14))
  const fl = ventanaFlat(als, corte)
  const bio = {}
  for (const n of VENTANAS) {
    const e = estimar({ area: d.area, gramajeHoy: ult.peso, gInicio: prev ? prev.peso : (d.gEntrada || 0),
      consumoVentana: fl[n].dia * 7, meta: d.meta, finca: cfgFinca(d.finca) })
    for (const p of SUPUESTOS) bio[n + '-' + p] = e.biomasaConsumo * p / 100
  }
  const dif = {}
  for (const { k } of COMBOS) dif[k] = bio[k] > 0 ? real / bio[k] - 1 : null
  if (COMBOS.some(c => dif[c.k] == null)) return null
  const mejor = COMBOS.reduce((a, c) => Math.abs(dif[c.k]) < Math.abs(dif[a.k]) ? c : a)
  return { corte, real, bio, dif, mejor }
}

// La misma simulación medida contra otra cifra real (las libras recibidas + repaño).
export function conReal(sim, delta) {
  if (!sim || !delta) return sim
  const real = sim.real + delta
  if (!(real > 0)) return null
  const dif = {}
  for (const { k } of COMBOS) dif[k] = real / sim.bio[k] - 1
  const mejor = COMBOS.reduce((a, c) => Math.abs(dif[c.k]) < Math.abs(dif[a.k]) ? c : a)
  return { ...sim, real, dif, mejor }
}

// Por finca: el error promedio de cada combinación y la que menos se equivoca.
export function porFinca(filas) {
  const g = {}
  for (const f of filas) if (f.sim) (g[f.finca] ||= []).push(f.sim)
  return Object.entries(g).map(([finca, sims]) => {
    const tabla = {}
    for (const { k } of COMBOS) {
      tabla[k] = {
        error: sims.reduce((t, s) => t + Math.abs(s.dif[k]), 0) / sims.length,
        sesgo: sims.reduce((t, s) => t + s.dif[k], 0) / sims.length,
      }
    }
    const mejor = COMBOS.reduce((a, c) => tabla[c.k].error < tabla[a.k].error ? c : a)
    return { finca, n: sims.length, tabla, mejor }
  }).sort((a, b) => a.finca.localeCompare(b.finca, 'es'))
}
