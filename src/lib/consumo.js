// Consumo de balanceado para la Estimación (sin React ni Supabase).
// rows: [{ fecha, lb, ayuno }]
import { sumarDias } from './fechas.js'

export const DIAS_MINIMOS = 3   // cargas en la semana (cada 2 días da 3 o 4)

// Último día que se cuenta. Hoy nunca entra: el balanceado a veces se registra en
// la tarde y el día quedaría en cero o a medias. Una semana pasada usa su corte.
export function finConsumo(hasta, hoy) {
  return hasta >= hoy ? sumarDias(hoy, -1) : hasta
}

// Ventana de consumo de 14 días. Separa últimos 7 y 7 anteriores, EXCLUYE los
// ayunos del promedio (no son 0 de biomasa) y cuenta los días faltantes (sin
// registro). Devuelve el promedio plano actual (simple) y el ponderado nuevo.
export function ventana14(rows, hasta) {
  const desde = sumarDias(hasta, -13)
  // Agrupa por día: suma libras de registros múltiples del mismo ciclo+fecha,
  // y marca conflicto (alimentó + ayuno el mismo día) y posible duplicado (dos
  // cifras idénticas). No deduplica: cada fila es un registro.
  const porDia = {}
  for (const r of (rows || [])) {
    if (r.fecha < desde || r.fecha > hasta) continue
    const d = (porDia[r.fecha] ||= { lb: 0, fed: false, ayuno: false, n: 0, vals: [] })
    d.n++
    if (r.ayuno) d.ayuno = true
    else { d.lb += r.lb; d.fed = true; d.vals.push(r.lb) }
  }
  let sum7 = 0, fed7 = 0, sumP = 0, fedP = 0, alim = 0, ayuno = 0, falt = 0
  let doc7 = 0, docP = 0, conflicto = 0, duplicado = 0, multi = 0
  for (let i = 0; i < 14; i++) {
    const d = porDia[sumarDias(hasta, -i)]
    const rec = i < 7
    if (!d) { falt++; continue }             // sin fila = faltante
    if (d.n > 1) multi++
    if (d.fed && d.ayuno) conflicto++
    if (d.vals.length > 1 && new Set(d.vals).size < d.vals.length) duplicado++
    if (d.fed) { alim++; if (rec) { sum7 += d.lb; fed7++; doc7++ } else { sumP += d.lb; fedP++; docP++ } }
    else if (d.ayuno) { ayuno++; if (rec) doc7++; else docP++ }
  }
  const d7 = fed7 > 0 ? sum7 / fed7 : null
  const dPrev = fedP > 0 ? sumP / fedP : null
  // Se comparan totales de semana contra semana: un día sin registro suele ser
  // tolva cargada para dos días, no que la piscina no comió.
  const tend = (fed7 >= DIAS_MINIMOS && fedP >= DIAS_MINIMOS && sumP > 0) ? sum7 / sumP - 1 : null
  const simple = (sum7 + sumP) / 14   // método actual: faltantes y ayunos cuentan como 0
  // Ponderado = suma reciente doble peso sobre suma anterior, dividido por los
  // días ALIMENTADOS ponderados (NO el atajo /3, que falla si las semanas tienen
  // distinto número de días válidos).
  const denom = 2 * fed7 + fedP
  const ponder = denom > 0 ? (2 * sum7 + sumP) / denom : 0
  const documentados = doc7 + docP
  // La biomasa sale del consumo SEMANAL, así que los días sueltos sin registro no
  // la invalidan. Se exige una semana completa desde que empezó a comer y al
  // menos DIAS_MINIMOS cargas en ella.
  const primero = (rows || []).reduce((m, r) => !r.ayuno && (!m || r.fecha < m) ? r.fecha : m, null)
  const semanaCompleta = !!primero && primero <= sumarDias(hasta, -6)
  const valido = semanaCompleta && fed7 >= DIAS_MINIMOS
  return { d7, dPrev, tend, simple, ponder, alim, ayuno, falt, documentados, doc7,
    fed7, conflicto, duplicado, multi, semanaCompleta, valido }
}
// Días de la ventana (los n hasta `hasta`) sin nada anotado: ni libras ni ayuno.
// Solo cuentan los posteriores a `siembra`; antes de eso no había qué llenar.
export function diasSinRegistro(rows, hasta, n, siembra) {
  const con = new Set((rows || []).map(r => r.fecha))
  const out = []
  for (let i = n - 1; i >= 0; i--) {
    const f = sumarDias(hasta, -i)
    if (!con.has(f) && (!siembra || f > siembra)) out.push(f)
  }
  return out
}

// Consumo como en el Excel: suma de libras de los últimos n días dividida entre n.
// Lo cargado en las tolvas se reparte entre todos los días, tengan registro o no.
// Devuelve las ventanas de 7, 14 y 21 días; la oficial es la semanal (7).
export function ventanaFlat(rows, hasta) {
  const porDia = {}
  for (const r of (rows || [])) {
    const d = (porDia[r.fecha] ||= { lb: 0, fed: false, ayuno: false })
    if (r.ayuno) d.ayuno = true
    else { d.lb += r.lb; d.fed = true }
  }
  const quiere = new Set([7, 14, 21])
  const out = {}
  let sum = 0, alim = 0, ayuno = 0, doc = 0, falt = 0
  for (let i = 0; i < 21; i++) {
    const d = porDia[sumarDias(hasta, -i)]
    if (d) { if (d.fed) { sum += d.lb; alim++; doc++ } else if (d.ayuno) { ayuno++; doc++ } }
    else falt++
    const n = i + 1
    if (quiere.has(n)) out[n] = { n, dia: sum / n, sum, alim, ayuno, doc, falt }
  }
  return out
}
