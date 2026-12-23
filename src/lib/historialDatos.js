// Lee lo necesario para el historial de escenarios del Reporte de pescas.
import { supabase } from './supabase'
import { traerTodo } from './traerTodo'
import { metaFinca } from './ajustesFinca'
import { simular } from './historialEstimacion'
import { sumarDias } from './fechas'

const db = () => supabase.schema('produccion')
const agrupar = (rows, k) => { const o = {}; for (const r of rows) (o[r[k]] ||= []).push(r); return o }

// pescas: filas de fn_reporte_pescas. Devuelve { [ciclo_id]: { sim, guardada } }.
export async function cargarHistorial(pescas) {
  const out = {}
  for (let i = 0; i < pescas.length; i += 50) {
    const lote = pescas.slice(i, i + 50), ids = lote.map(r => r.ciclo_id)
    const res = await Promise.all([
      db().from('ciclo').select('id, finca_id, fecha_siembra, fecha_ocupacion, gramaje_precria, piscina:piscina_origen_id (hectareas)').in('id', ids),
      traerTodo(() => db().from('muestreo').select('ciclo_id, fecha, peso_gramos').in('ciclo_id', ids).order('id')),
      traerTodo(() => db().from('alimentacion').select('ciclo_id, fecha, libras, sin_alimentacion').in('ciclo_id', ids).order('id')),
      db().from('evento').select('ciclo_id, fecha, libras').in('ciclo_id', ids).eq('tipo', 'raleo'),
      db().from('evento_destino').select('ciclo_destino_id, evento:evento_id(gramaje)').in('ciclo_destino_id', ids),
      db().from('biomasa_validada').select('ciclo_id, fecha_ref, ventana_dias, supuesto_pct, validada_en').in('ciclo_id', ids).order('validada_en', { ascending: false }),
      db().from('meta_finca').select('finca_id, meta_g'),
    ])
    const mal = res.find(r => r.error)
    if (mal) throw new Error(mal.error.message)
    const [ci, mu, al, ra, en, bv, me] = res.map(r => r.data || [])
    const cicloDe = Object.fromEntries(ci.map(c => [c.id, c]))
    const muDe = agrupar(mu, 'ciclo_id'), alDe = agrupar(al, 'ciclo_id'), raDe = agrupar(ra, 'ciclo_id'), bvDe = agrupar(bv, 'ciclo_id')
    const gEnt = {}; for (const t of en) if (Number(t.evento?.gramaje) > 0) gEnt[t.ciclo_destino_id] = Number(t.evento.gramaje)
    const metas = Object.fromEntries(me.map(m => [m.finca_id, m.meta_g]))
    for (const p of lote) {
      const c = cicloDe[p.ciclo_id]; if (!c) continue
      // La misma validación que usa el reporte: la última de los 10 días antes de pescar.
      const desde = sumarDias(p.fecha_cosecha, -10)
      const guardada = (bvDe[p.ciclo_id] || []).filter(v => v.fecha_ref <= p.fecha_cosecha && v.fecha_ref >= desde)
        .sort((a, b) => a.fecha_ref === b.fecha_ref ? (a.validada_en < b.validada_en ? 1 : -1) : (a.fecha_ref < b.fecha_ref ? 1 : -1))[0]
      const sim = simular({
        cosecha: p.fecha_cosecha, librasPesca: Number(p.libras_cosecha) || 0, area: Number(c.piscina?.hectareas) || 0,
        siembra: c.fecha_ocupacion || c.fecha_siembra, gEntrada: Number(c.gramaje_precria) || gEnt[p.ciclo_id] || null,
        finca: p.finca, meta: metaFinca(c.finca_id, p.finca, metas),
        muestreos: (muDe[p.ciclo_id] || []).map(m => ({ fecha: m.fecha, peso: Number(m.peso_gramos) })),
        alimento: (alDe[p.ciclo_id] || []).map(a => ({ fecha: a.fecha, lb: a.sin_alimentacion ? 0 : Number(a.libras) || 0, ayuno: !!a.sin_alimentacion })),
        raleos: (raDe[p.ciclo_id] || []).map(r => ({ fecha: r.fecha, lb: Number(r.libras) || 0 })),
      })
      out[p.ciclo_id] = { sim, guardada: guardada && guardada.supuesto_pct ? { n: guardada.ventana_dias, p: guardada.supuesto_pct } : null }
    }
  }
  return out
}
