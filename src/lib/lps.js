import { supabase } from './supabase'
import { LIBRAS_POR_SACO } from './fechas'

// Libras por saco POR FECHA (tabla finca_lps_historial, igual que lps_finca(finca, fecha)
// en la base). Marexport: 55,1156 hasta 31/10/2026 y 55 desde 1/11/2026. Sin historial
// (las demás fincas) siempre da la conversión actual de la finca.
export async function cargarLpsHist(fincaId) {
  const { data } = await supabase.schema('produccion').from('finca_lps_historial')
    .select('hasta, lps').eq('finca_id', fincaId).order('hasta')
  return (data || []).map(h => ({ hasta: h.hasta, lps: Number(h.lps) }))
}

// Conversión que rige en `fecha` (YYYY-MM-DD).
export function lpsEn(hist, actual, fecha) {
  const base = Number(actual) > 0 ? Number(actual) : LIBRAS_POR_SACO
  if (!fecha || !hist?.length) return base
  const h = hist.find(x => fecha <= x.hasta)
  return h ? h.lps : base
}

// Conversión única de un rango; null si el rango cruza un cambio de conversión.
export function lpsRango(hist, actual, desde, hasta) {
  const a = lpsEn(hist, actual, desde), b = lpsEn(hist, actual, hasta)
  return a === b ? a : null
}
