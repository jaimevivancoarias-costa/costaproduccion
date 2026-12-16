import { pesoSiembra } from './ccResumen.js'

// Historia semana a semana de cada piscina (un peso de domingo por semana), para
// la gráfica "Ver en el tiempo" del Resumen de producción.
// series    = muestreo (ciclo_id, piscina_id, fecha, peso_gramos)
// teoricos  = gramaje_teorico (piscina_id, fecha, peso_teorico)
// piscinas  = filas de fn_cc_piscinas
const dia = iso => new Date(iso + 'T12:00:00')
function claveSemana(iso) {
  const d = dia(iso), t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  const n = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - n)
  const ini = new Date(Date.UTC(t.getUTCFullYear(), 0, 1))
  return t.getUTCFullYear() + '-' + String(Math.ceil(((t - ini) / 86400000 + 1) / 7)).padStart(2, '0')
}

export function puntosSemanales(series, teoricos, piscinas) {
  const pesos = {}
  for (const m of series || []) if (Number(m.peso_gramos) > 0) (pesos[m.ciclo_id] ||= []).push({ fecha: m.fecha, peso: Number(m.peso_gramos), piscina: m.piscina_id })
  const teo = {}
  for (const t of teoricos || []) if (Number(t.peso_teorico) > 0) teo[t.piscina_id + '|' + t.fecha] = Number(t.peso_teorico)
  const out = []
  for (const p of piscinas || []) {
    if (!p.entrada) continue
    const todos = (pesos[p.ciclo_id] || []).filter(m => m.piscina === p.piscina_id).sort((a, b) => (a.fecha < b.fecha ? -1 : 1))
    if (!todos.length) continue
    const byW = {}
    todos.forEach(m => { if (dia(m.fecha).getDay() === 0) byW[claveSemana(m.fecha)] = m })
    const dom = Object.keys(byW).sort().map(k => byW[k])
    const base = pesoSiembra(p) != null ? pesoSiembra(p) : (todos.length > 1 ? todos[0].peso : null)
    const incs = []
    dom.forEach((m, i) => {
      const dias = Math.round((dia(m.fecha) - dia(p.entrada)) / 86400000)
      if (dias < 0) return
      let crec = null
      if (i > 0) {
        const d = Math.round((dia(m.fecha) - dia(dom[i - 1].fecha)) / 86400000)
        if (d > 0) { crec = (m.peso - dom[i - 1].peso) / d * 7; incs.push(crec) }
      }
      const t = teo[p.piscina_id + '|' + m.fecha] ?? null
      out.push({
        ciclo_id: p.ciclo_id, finca_id: p.finca_id, fecha: m.fecha, dias, sem: Math.floor(dias / 7),
        peso: m.peso, teo: t, difteo: t != null ? m.peso - t : null, crec,
        isp: incs.length ? incs.reduce((a, b) => a + b, 0) / incs.length : null,
        diario: base != null && dias > 0 ? (m.peso - base) / dias : null,
      })
    })
  }
  return out
}

// Una línea: promedio de una medida entre las piscinas de `ciclos`, por fecha o por semana de cultivo.
export function lineaTiempo(puntos, ciclos, medida, eje) {
  const set = new Set(ciclos), por = {}
  for (const q of puntos) {
    if (!set.has(q.ciclo_id) || q[medida] == null) continue
    const x = eje === 'sem' ? q.sem : q.fecha
    ;(por[x] ||= []).push(q[medida])
  }
  return Object.keys(por).map(x => ({ x: eje === 'sem' ? Number(x) : x, y: por[x].reduce((a, b) => a + b, 0) / por[x].length, n: por[x].length }))
    .sort((a, b) => (a.x < b.x ? -1 : a.x > b.x ? 1 : 0))
}
