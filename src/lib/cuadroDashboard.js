// Cálculos del Dashboard del Cuadro presupuestal (sin React ni Supabase).

// Formas distintas de escribir un mismo rubro: ortografía, plural u orden de
// palabras. Nombres que dicen cosas distintas NO se unen.
const ERRATAS = [
  [/\binventarior\b/g, 'inventario'],
  [/\byatch\b/g, 'yacht'],
  [/\beqipo\b/g, 'equipo'],
  [/\bcontrucciones\b/g, 'construcciones'],
  [/\bdeducubles\b/g, 'deducibles'],
  [/\bcontrol de pescas\b/g, 'control de pesca'],
  [/\bpedidos de trabajadores\b/g, 'pedido de trabajadores'],
  [/\bcuadrilla pesca y estibas\b/g, 'cuadrilla estibas y pescas'],
]

const sinPrefijo = (nombre, grupoLbl) => {
  const t = String(nombre || '').trim().replace(/\s+/g, ' ')
  const i = t.indexOf('·')
  return i > 0 && t.slice(0, i).trim().toLowerCase() === String(grupoLbl || '').toLowerCase() ? t.slice(i + 1).trim() : t
}
const plano = t => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim()

export const claveRubro = (nombre, grupoLbl) =>
  ERRATAS.reduce((t, [re, bien]) => t.replace(re, bien), plano(sinPrefijo(nombre, grupoLbl)))

// De todas las formas de escribir un mismo rubro elige la que se muestra:
// sin errata, con más tildes y con más mayúsculas (IVA, IESS).
export function etiquetasRubros(nombres, grupoLbl) {
  const mejor = {}
  nombres.forEach(nombre => {
    const t = sinPrefijo(nombre, grupoLbl)
    const k = claveRubro(nombre, grupoLbl)
    const puntos = (plano(t) === k ? 10000 : 0)
      + 100 * (t.normalize('NFD').match(/[̀-ͯ]/g) || []).length
      + (t.match(/[A-ZÁÉÍÓÚÑ]/g) || []).length
    if (!mejor[k] || puntos > mejor[k].puntos || (puntos === mejor[k].puntos && t < mejor[k].t)) mejor[k] = { t, puntos }
  })
  return Object.fromEntries(Object.entries(mejor).map(([k, { t }]) => [k, t.charAt(0).toUpperCase() + t.slice(1)]))
}

// cms: filas de cuadro_mes · valores: filas de cuadro_valor con su rubro.
// Devuelve { porFinca: { finca: { mes: nodo } }, meses: [..] }.
export function armarDatos(cms, valores, soloVer, grupoLbl) {
  const porFinca = {}, porId = {}
  cms.forEach(c => {
    porId[c.id] = c
    const ha = Number(c.hectareas) || 0, dias = Number(c.dias) || 0
    ;(porFinca[c.finca_id] = porFinca[c.finca_id] || {})[c.mes] = {
      ht: Number(c.hadia_total) || 0, hr: Number(c.hadia_real) || 0,
      ha, dias, div: ha * dias, grupos: {}, sub: {},
    }
  })
  const nombres = {}
  valores.forEach(v => {
    const g = v.rubro?.grupo, n = v.rubro?.nombre
    if (g && n) (nombres[g] = nombres[g] || []).push(n)
  })
  const etiquetas = Object.fromEntries(Object.entries(nombres).map(([g, ns]) => [g, etiquetasRubros(ns, grupoLbl(g))]))
  valores.forEach(v => {
    const c = porId[v.cuadro_mes_id], g = v.rubro?.grupo
    if (!c || !g || soloVer.has(c.finca_id + ':' + v.rubro_id)) return
    const nodo = porFinca[c.finca_id][c.mes], monto = Number(v.valor || 0)
    nodo.grupos[g] = (nodo.grupos[g] || 0) + monto
    if (!v.rubro.nombre) return
    const s = etiquetas[g][claveRubro(v.rubro.nombre, grupoLbl(g))]
    ;(nodo.sub[g] = nodo.sub[g] || {})[s] = (nodo.sub[g][s] || 0) + monto
  })
  return { porFinca, meses: [...new Set(cms.map(c => c.mes))].sort((a, b) => a - b) }
}

// Resumen de los meses elegidos. Cada finca promedia solo los meses que tiene
// cargados; los montos por grupo son el gasto de un mes promedio.
export function resumirPeriodo(datos, fincaIds, meses) {
  const grupos = {}, sub = {}
  const porFinca = fincaIds.map(id => {
    const nodos = meses.map(m => datos.porFinca[id]?.[m]).filter(Boolean)
    const n = nodos.length
    nodos.forEach(nodo => {
      Object.entries(nodo.grupos).forEach(([g, v]) => { grupos[g] = (grupos[g] || 0) + v / n })
      Object.entries(nodo.sub).forEach(([g, o]) => Object.entries(o).forEach(([s, v]) => {
        ;(sub[g] = sub[g] || {})[s] = (sub[g][s] || 0) + v / n
      }))
    })
    const prom = c => n ? nodos.reduce((a, x) => a + x[c], 0) / n : 0
    return { id, real: prom('hr'), total: prom('ht'), n }
  })
  return { porFinca, grupos, sub }
}

// Un subgrupo en un mes, sumando varias fincas, en la base elegida:
// 'total' ($) · 'hectarea' ($ ÷ ha) · 'hadia' ($ ÷ ha ÷ días).
export function valorSubgrupo(datos, fincaIds, mes, grupo, sub, base) {
  let monto = 0, divisor = 0, hay = false
  fincaIds.forEach(id => {
    const nodo = datos.porFinca[id]?.[mes]
    if (!nodo) return
    const d = base === 'hectarea' ? nodo.ha : base === 'hadia' ? nodo.div : 1
    if (!d) return
    hay = true
    monto += nodo.sub?.[grupo]?.[sub] || 0
    divisor += d
  })
  if (!hay) return null
  return base === 'total' ? monto : monto / divisor
}
