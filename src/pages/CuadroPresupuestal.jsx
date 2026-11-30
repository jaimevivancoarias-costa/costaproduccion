import { useState, useEffect, useMemo, useCallback, useRef, Fragment } from 'react'
import { supabase } from '../lib/supabase'
import { dinero } from '../lib/fechas'

// Cuadro presupuestal · módulo Producción (F1 + F2)
// Hoja mensual por finca: la contadora/jefe carga todos los costos del mes y la
// app calcula el costo por hectárea-día TOTAL y REAL. No se cierra: va
// calculando en vivo. Los rubros marcados "App" (balanceado, insumos por
// categoría, diésel) se PRECARGAN con el consumo real del mes y son editables.
const NAVY = '#022847', AZUL = '#0D6CB0', BORDE = '#dce6ef', GRIS = '#7d8fa0', VERDE = '#0F6E56', ROJO = '#8A2F2E'
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']
const GRUPOS = [
  ['BALANCEADO_LARVA', 'Balanceado y larva'],
  ['MATERIA_PRIMA', 'Materia prima · insumos'],
  ['MANO_OBRA', 'Mano de obra'],
  ['INDIRECTOS', 'Indirectos'],
  ['OTROS_ADMIN', 'Otros administrativos'],
  ['ACTIVOS', 'Activos fijos'],
  ['MEJORAS', 'Mejoras'],
]
const NO_REAL = new Set(['BALANCEADO_LARVA', 'ACTIVOS', 'MEJORAS'])
const diasDelMes = (y, m) => new Date(y, m, 0).getDate()  // m = 1..12
const num2 = n => (Number(n) || 0).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
// color con opacidad a partir de un hex (#RGB o #RRGGBB) — para tintar celdas por intensidad
const hexA = (hex, a) => { const n = String(hex).replace('#', ''); const b = parseInt(n.length === 3 ? n.split('').map(c => c + c).join('') : n, 16); return `rgba(${(b >> 16) & 255},${(b >> 8) & 255},${b & 255},${a.toFixed(3)})` }
// Filas marcadas "Solo se ve" por finca → Set de 'finca_id:rubro_id' (no suman).
async function soloVerDe(fincaIds) {
  if (!fincaIds?.length) return new Set()
  const { data } = await supabase.schema('produccion').from('cuadro_rubro_finca')
    .select('finca_id, rubro_id').in('finca_id', fincaIds).eq('solo_ver', true)
  return new Set((data || []).map(c => c.finca_id + ':' + c.rubro_id))
}
// Parser tolerante: "319.210,80" | "319210.8" | "1,234" -> número.
function parseNum(s) {
  if (s == null || s === '') return 0
  let t = String(s).trim().replace(/[^0-9.,-]/g, '')
  if (t.includes('.') && t.includes(',')) t = t.replace(/\./g, '').replace(',', '.')
  else if (t.includes(',')) t = t.replace(',', '.')
  const v = Number(t); return isFinite(v) ? v : 0
}

const inp = { padding: '7px 11px', fontSize: '13px', fontFamily: 'inherit', border: '0.5px solid ' + BORDE, borderRadius: '9px', background: 'white', color: NAVY, boxSizing: 'border-box' }
const btnAzul = { padding: '8px 15px', fontSize: '12.5px', fontFamily: 'inherit', fontWeight: 500, border: 'none', borderRadius: '8px', background: AZUL, color: 'white', cursor: 'pointer' }

export default function CuadroPresupuestal({ finca, fincas, esJefe }) {
  const [vista, setVista] = useState('finca')   // 'finca' | 'dashboard'
  const hoy = new Date()
  const [anio, setAnio] = useState(hoy.getFullYear())
  const [mes, setMes] = useState(hoy.getMonth() + 1)
  const [rubros, setRubros] = useState([])
  const [catIns, setCatIns] = useState({})      // insumo_id -> categoria_presupuesto
  const [ha, setHa] = useState('')
  const [dias, setDias] = useState(String(diasDelMes(hoy.getFullYear(), hoy.getMonth() + 1)))
  const [haAuto, setHaAuto] = useState('')   // de dónde salieron las hectáreas si no estaban guardadas
  const [dedSueldos, setDedSueldos] = useState('')   // sueldos administrativos (se resta solo del REAL)
  const [dedBenef, setDedBenef] = useState('')       // beneficios sociales de esos sueldos
  const [txt, setTxt] = useState({})            // rubro_id -> string del valor mostrado
  const [appVals, setAppVals] = useState({})    // rubro_id -> valor sugerido por la app
  const [editado, setEditado] = useState(new Set()) // rubros App que el usuario sobrescribió
  const [abierto, setAbierto] = useState({ BALANCEADO_LARVA: true, MATERIA_PRIMA: true })
  const [nuevo, setNuevo] = useState({})
  const [cargando, setCargando] = useState(true)
  const [guardando, setGuardando] = useState(false)
  const [aviso, setAviso] = useState(null)
  const [userId, setUserId] = useState(null)
  const [menuImp, setMenuImp] = useState(false)
  const [modo, setModo] = useState('mes')        // 'mes' (edición) | 'comparar' (meses en columnas)
  const [cmp, setCmp] = useState(null)           // { porMes, meses } datos comparativos del año
  const [cmpCargando, setCmpCargando] = useState(false)
  const [cmpMeses, setCmpMeses] = useState([])   // meses seleccionados a mostrar en la comparativa

  useEffect(() => { supabase.auth.getUser().then(({ data }) => setUserId(data?.user?.id || null)) }, [])

  const cargarRubros = useCallback(async () => {
    const [{ data: rb }, { data: ins }, { data: cfg }, { data: usados }] = await Promise.all([
      supabase.schema('produccion').from('cuadro_rubro')
        .select('id, grupo, nombre, orden, origen, incluye_real, finca_id').eq('activo', true)
        .or(`finca_id.is.null,finca_id.eq.${finca.id}`).order('grupo').order('orden'),
      supabase.schema('produccion').from('insumo').select('id, categoria_presupuesto').eq('activo', true),
      supabase.schema('produccion').from('cuadro_rubro_finca').select('rubro_id, solo_ver').eq('finca_id', finca.id),
      // Rubros con algún valor guardado en esta finca (para saber si usa la plantilla común).
      supabase.schema('produccion').from('cuadro_valor').select('rubro_id, cuadro_mes!inner(finca_id)')
        .eq('cuadro_mes.finca_id', finca.id).neq('valor', 0).limit(5000),
    ])
    const usa = new Set((usados || []).map(u => u.rubro_id))
    // "Solo se ve": la fila se muestra (como en el Excel) pero no suma a nada.
    const sv = new Set((cfg || []).filter(c => c.solo_ver).map(c => c.rubro_id))
    setRubros((rb || []).map(r => ({ ...r, soloVer: sv.has(r.id), usado: usa.has(r.id) })))
    const cm = {}; (ins || []).forEach(i => { cm[i.id] = i.categoria_presupuesto }); setCatIns(cm)
  }, [finca.id])
  useEffect(() => { cargarRubros() }, [cargarRubros])

  // Consumo real del mes desde la app, mapeado a los rubros con `origen`.
  const cargarAppVals = useCallback(async (y, m) => {
    const desde = `${y}-${String(m).padStart(2, '0')}-01`
    const hasta = new Date(y, m, 0).toISOString().slice(0, 10)
    // Insumos y diésel como el Excel / contabilidad: COMPRAS del mes + inventario
    // inicial − inventario final (+ ajuste de conteos) = lo que se gastó. Los
    // inventarios salen del cierre del mes (mismo que la hoja "Cierre del mes").
    const [{ data: cons }, { data: ap }] = await Promise.all([
      supabase.schema('produccion').rpc('fn_reporte_consumo', { p_finca: finca.id, p_desde: desde, p_hasta: hasta }),
      supabase.schema('produccion').rpc('fn_cuadro_app_mes', { p_finca: finca.id, p_anio: y, p_mes: m }),
    ])
    let bal = 0
    for (const f of (cons || [])) if (f.tipo === 'balanceado') bal += Number(f.costo) || 0
    const a = ap || {}
    const nOrNull = v => (v == null ? null : Number(v))
    const neg = v => (v == null ? null : -Number(v))
    const out = {}
    for (const r of rubros) {
      const o = r.origen
      if (!o) continue
      let v
      if (o === 'balanceado') v = bal
      else if (o === 'diesel') v = nOrNull(a.dsl_compras)
      else if (o.startsWith('insumo:')) v = a.compras ? Number(a.compras[o.slice(7)] || 0) : null
      else if (o === 'inv_ini:insumo') v = nOrNull(a.ins_ini)
      else if (o === 'inv_fin:insumo') v = neg(a.ins_fin)
      else if (o === 'ajuste:insumo') v = nOrNull(a.ins_ajuste)
      else if (o === 'inv_ini:diesel') v = nOrNull(a.dsl_ini)
      else if (o === 'inv_fin:diesel') v = neg(a.dsl_fin)
      if (v != null) out[r.id] = v
    }
    return out
  }, [finca.id, rubros, catIns])

  // Carga la hoja del mes (cabecera + valores guardados + precarga de la app).
  useEffect(() => {
    if (!rubros.length) return
    let vivo = true
    ;(async () => {
      setCargando(true)
      const { data: cm } = await supabase.schema('produccion').from('cuadro_mes')
        .select('id, hectareas, dias, deduccion_sueldos, deduccion_beneficios').eq('finca_id', finca.id).eq('anio', anio).eq('mes', mes).maybeSingle()
      const app = await cargarAppVals(anio, mes)
      // Hectáreas por defecto si el mes no las tiene: las del último mes cargado
      // de la finca; si no hay, la suma de las piscinas de engorde.
      let haDef = '', haOrigen = ''
      if (!cm || !(Number(cm.hectareas) > 0)) {
        const { data: prevs } = await supabase.schema('produccion').from('cuadro_mes')
          .select('anio, mes, hectareas').eq('finca_id', finca.id).gt('hectareas', 0)
          .order('anio', { ascending: false }).order('mes', { ascending: false }).limit(1)
        if (prevs && prevs.length) { haDef = num2(prevs[0].hectareas); haOrigen = 'último mes cargado' }
        else {
          const { data: ps } = await supabase.schema('produccion').from('piscina')
            .select('hectareas').eq('finca_id', finca.id).eq('activa', true).eq('tipo', 'engorde').eq('es_reservorio', false)
          const t = (ps || []).reduce((a, p) => a + (Number(p.hectareas) || 0), 0)
          if (t > 0) { haDef = num2(t); haOrigen = 'piscinas de engorde' }
        }
      }
      if (!vivo) return
      setHaAuto(haOrigen)
      const saved = {}
      if (cm) {
        setHa(Number(cm.hectareas) > 0 ? String(cm.hectareas) : haDef); setDias(String(cm.dias || diasDelMes(anio, mes)))
        setDedSueldos(cm.deduccion_sueldos ? num2(cm.deduccion_sueldos) : '')
        setDedBenef(cm.deduccion_beneficios ? num2(cm.deduccion_beneficios) : '')
        const { data: vs } = await supabase.schema('produccion').from('cuadro_valor')
          .select('rubro_id, valor, editado, fuente').eq('cuadro_mes_id', cm.id)
        if (!vivo) return
        ;(vs || []).forEach(v => { saved[v.rubro_id] = { valor: Number(v.valor), editado: v.editado, fuente: v.fuente } })
      } else {
        setHa(haDef); setDias(String(diasDelMes(anio, mes))); setDedSueldos(''); setDedBenef('')
      }
      setAppVals(app)
      const nt = {}; const ed = new Set()
      for (const r of rubros) {
        const s = saved[r.id]
        // Lo que contabilidad ya escribió a mano se respeta; la app solo llena lo vacío.
        if (r.origen && s && (s.editado || (s.fuente === 'manual' && Number(s.valor) !== 0))) { nt[r.id] = num2(s.valor); ed.add(r.id) }
        else if (r.origen && app[r.id] != null) { if (app[r.id]) nt[r.id] = num2(app[r.id]) } // precarga
        else if (s && Number(s.valor)) { nt[r.id] = num2(s.valor) }                        // manual guardado
      }
      setTxt(nt); setEditado(ed); setCargando(false)
    })()
    return () => { vivo = false }
  }, [finca.id, anio, mes, rubros, cargarAppVals])

  // Comparativa: carga TODOS los meses del año de la finca (solo lectura).
  useEffect(() => {
    if (modo !== 'comparar' || !rubros.length) return
    let vivo = true
    ;(async () => {
      setCmpCargando(true)
      const { data: cms } = await supabase.schema('produccion').from('cuadro_mes')
        .select('id, mes, hectareas, dias, deduccion_sueldos, deduccion_beneficios, hadia_total, hadia_real')
        .eq('finca_id', finca.id).eq('anio', anio).order('mes')
      const ids = (cms || []).map(c => c.id)
      let vs = []
      if (ids.length) {
        for (let from = 0; ; from += 1000) {   // paginar por si pasa de 1000 filas
          const r = await supabase.schema('produccion').from('cuadro_valor')
            .select('cuadro_mes_id, rubro_id, valor').in('cuadro_mes_id', ids).range(from, from + 999)
          const chunk = r.data || []
          vs = vs.concat(chunk)
          if (chunk.length < 1000) break
        }
      }
      if (!vivo) return
      const mesDe = {}; (cms || []).forEach(c => { mesDe[c.id] = c.mes })
      const porMes = {}; (cms || []).forEach(c => { porMes[c.mes] = { ...c, valores: {} } })
      vs.forEach(v => { const m = mesDe[v.cuadro_mes_id]; if (m) porMes[m].valores[v.rubro_id] = Number(v.valor) })
      const meses = (cms || []).map(c => c.mes)
      setCmp({ porMes, meses }); setCmpMeses(meses); setCmpCargando(false)
    })()
    return () => { vivo = false }
  }, [modo, finca.id, anio, rubros])

  const val = id => parseNum(txt[id])
  // Rubros visibles de ESTA finca, por grupo:
  //  - si la finca ya usa la plantilla común en ese grupo (tiene valores en ella)
  //    → plantilla común + sus rubros propios agregados (caso Langisa);
  //  - si solo tiene rubros propios → solo los propios (su propio desglose);
  //  - si no tiene propios → la plantilla común.
  // Antes, agregar UN rubro propio escondía toda la plantilla del grupo.
  const rubrosVis = useMemo(() => {
    const byG = {}
    for (const r of rubros) (byG[r.grupo] = byG[r.grupo] || []).push(r)
    const out = []
    for (const [g] of GRUPOS) {
      const arr = byG[g] || []
      const own = arr.filter(r => r.finca_id === finca.id)
      const shared = arr.filter(r => r.finca_id == null)
      if (!own.length) out.push(...shared)
      else if (shared.some(r => r.usado)) out.push(...[...shared, ...own].sort((a, b) => a.orden - b.orden))
      else out.push(...own)
    }
    return out
  }, [rubros, finca.id])
  const totalesGrupo = useMemo(() => {
    const t = {}; for (const [g] of GRUPOS) t[g] = 0
    for (const r of rubrosVis) if (!r.soloVer) t[r.grupo] = (t[r.grupo] || 0) + val(r.id)
    return t
  }, [rubrosVis, txt])
  const { bruto, totOp, real, haDiaTotal, haDiaReal } = useMemo(() => {
    // bruto = todo. El ha·día TOTAL excluye balanceado+larva (ya se cuentan aparte
    // en Rentabilidad); el REAL excluye además activos y mejoras (incluye_real).
    let b = 0, to = 0, rl = 0
    for (const r of rubrosVis) {
      if (r.soloVer) continue            // "Solo se ve": no suma al total ni al ha·día
      const v = val(r.id); b += v
      if (r.grupo !== 'BALANCEADO_LARVA') to += v
      if (r.incluye_real) rl += v
    }
    const h = parseNum(ha), d = Number(dias) || 0
    const div = h > 0 && d > 0 ? h * d : 0
    const dedTotal = parseNum(dedSueldos) + parseNum(dedBenef)
    const rlNeto = Math.max(0, rl - dedTotal)        // REAL = operativo − deducción administrativa
    return { bruto: b, totOp: to, real: rlNeto, haDiaTotal: div ? to / div : 0, haDiaReal: div ? rlNeto / div : 0 }
  }, [rubrosVis, txt, ha, dias, dedSueldos, dedBenef])

  const cambiar = (r, v) => { setTxt(t => ({ ...t, [r.id]: v })); if (r.origen) setEditado(s => { const n = new Set(s); n.add(r.id); return n }) }
  const restaurarApp = r => {
    setTxt(t => ({ ...t, [r.id]: appVals[r.id] ? num2(appVals[r.id]) : '' }))
    setEditado(s => { const n = new Set(s); n.delete(r.id); return n })
  }

  async function guardar() {
    if (!esJefe) return
    setGuardando(true)
    const ahora = new Date().toISOString()
    const { data: cm, error } = await supabase.schema('produccion').from('cuadro_mes')
      .upsert({ finca_id: finca.id, anio, mes, hectareas: parseNum(ha), dias: Number(dias) || diasDelMes(anio, mes), deduccion_sueldos: parseNum(dedSueldos), deduccion_beneficios: parseNum(dedBenef), hadia_total: haDiaTotal, hadia_real: haDiaReal, actualizado_por: userId, actualizado_en: ahora }, { onConflict: 'finca_id,anio,mes' })
      .select('id').single()
    if (error) { setGuardando(false); setAviso({ tipo: 'error', texto: 'No se pudo guardar la cabecera. ' + error.message }); return }
    const filas = rubrosVis.map(r => {
      const esApp = !!r.origen && !editado.has(r.id)
      return { cuadro_mes_id: cm.id, rubro_id: r.id, valor: val(r.id), fuente: esApp ? 'app' : 'manual', editado: !!r.origen && editado.has(r.id) }
    })
    const { error: e2 } = await supabase.schema('produccion').from('cuadro_valor').upsert(filas, { onConflict: 'cuadro_mes_id,rubro_id' })
    setGuardando(false)
    setAviso(e2 ? { tipo: 'error', texto: 'No se pudieron guardar los valores. ' + e2.message } : { tipo: 'ok', texto: `Cuadro de ${MESES[mes - 1]} ${anio} guardado.` })
  }

  // Imprimir / PDF: 'mes' = el mes abierto; 'anio' = todos los meses guardados del año en columnas.
  async function imprimir(tipo) {
    const vis = rubrosVis
    const esLarva = r => r.grupo === 'BALANCEADO_LARVA' && (r.origen === 'larva' || /larva/i.test(r.nombre))
    let cols   // [{ titulo, valores: {rubroId: n}, ha, dias, dedS, dedB, ht, hr }]
    if (tipo === 'mes') {
      const valores = {}; vis.forEach(r => { valores[r.id] = val(r.id) })
      cols = [{ titulo: `${MESES[mes - 1]} ${anio}`, valores, ha: parseNum(ha), dias: Number(dias) || 0, dedS: parseNum(dedSueldos), dedB: parseNum(dedBenef), ht: haDiaTotal, hr: haDiaReal }]
    } else {
      const { data: cms } = await supabase.schema('produccion').from('cuadro_mes')
        .select('id, mes, hectareas, dias, deduccion_sueldos, deduccion_beneficios, hadia_total, hadia_real')
        .eq('finca_id', finca.id).eq('anio', anio).order('mes')
      const ids = (cms || []).map(c => c.id); let vs = []
      for (let from = 0; ids.length; from += 1000) {
        const r = await supabase.schema('produccion').from('cuadro_valor').select('cuadro_mes_id, rubro_id, valor').in('cuadro_mes_id', ids).range(from, from + 999)
        vs = vs.concat(r.data || []); if ((r.data || []).length < 1000) break
      }
      const by = {}; (cms || []).forEach(c => { by[c.id] = { titulo: MESES[c.mes - 1].slice(0, 3), valores: {}, ha: Number(c.hectareas) || 0, dias: c.dias, dedS: Number(c.deduccion_sueldos) || 0, dedB: Number(c.deduccion_beneficios) || 0, ht: Number(c.hadia_total) || 0, hr: Number(c.hadia_real) || 0 } })
      vs.forEach(v => { if (by[v.cuadro_mes_id]) by[v.cuadro_mes_id].valores[v.rubro_id] = Number(v.valor) || 0 })
      cols = (cms || []).map(c => by[c.id])
      if (!cols.length) { setAviso({ tipo: 'error', texto: `No hay meses guardados en ${anio} para imprimir.` }); return }
    }
    const f2 = n => (Number(n) || 0).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    const sumG = (c, g, pred = () => true) => vis.filter(r => r.grupo === g && !r.soloVer && pred(r)).reduce((t, r) => t + (c.valores[r.id] || 0), 0)
    const bruto = c => vis.filter(r => !r.soloVer).reduce((t, r) => t + (c.valores[r.id] || 0), 0)
    const td = (t, cl = '') => `<td class="n ${cl}">${t}</td>`
    let h = ''
    for (const [g, gl] of GRUPOS) {
      const items = vis.filter(r => r.grupo === g && cols.some(c => Math.abs(c.valores[r.id] || 0) > 0.004))
      h += `<tr class="g"><td>${esc(gl)}</td>${cols.map(c => td(f2(sumG(c, g)))).join('')}</tr>`
      for (const r of items) h += `<tr class="${r.soloVer ? 'sv' : ''}"><td class="i">${esc(r.nombre)}${r.soloVer ? ' <small>(no suma)</small>' : ''}</td>${cols.map(c => td(c.valores[r.id] ? f2(c.valores[r.id]) : '')).join('')}</tr>`
    }
    const fila = (lbl, fn, cl = '') => `<tr class="${cl}"><td>${lbl}</td>${cols.map(c => td(fn(c))).join('')}</tr>`
    const noIncl = c => sumG(c, 'BALANCEADO_LARVA') + sumG(c, 'MEJORAS') + sumG(c, 'ACTIVOS') + c.dedS + c.dedB
    h += fila('TOTAL COSTOS BRUTOS', c => f2(bruto(c)), 't')
    h += fila('Hectáreas × días', c => `${f2(c.ha)} × ${c.dias}`, 'm')
    h += fila('COSTO HA·DÍA TOTAL', c => f2(c.ht), 't az')
    h += fila('Larva', c => f2(sumG(c, 'BALANCEADO_LARVA', esLarva)), 'm')
    h += fila('Balanceado', c => f2(sumG(c, 'BALANCEADO_LARVA', r => !esLarva(r))), 'm')
    h += fila('Mejoras (costos de inversión)', c => f2(sumG(c, 'MEJORAS')), 'm')
    h += fila('Activos fijos', c => f2(sumG(c, 'ACTIVOS')), 'm')
    h += fila('Sueldos administrativos', c => f2(c.dedS), 'm')
    h += fila('Beneficios sociales', c => f2(c.dedB), 'm')
    h += fila('TOTAL COSTOS NO INCLUIDOS EN COSTO/HA/DÍA', c => f2(noIncl(c)), 't')
    h += fila('TOTAL COSTOS PARA RESULTADOS DE PISCINAS', c => f2(bruto(c) - noIncl(c)), 't')
    h += fila('COSTO HA·DÍA REAL', c => f2(c.hr), 't ve')
    const titulo = tipo === 'mes' ? `${MESES[mes - 1]} ${anio}` : `Año ${anio} · ${cols.length} meses`
    const doc = `<!doctype html><html><head><meta charset="utf-8"><title>Cuadro presupuestal ${esc(finca.nombre)} ${esc(titulo)}</title><style>
      @page { size: ${tipo === 'mes' ? 'portrait' : 'landscape'}; margin: 12mm }
      body { font-family: Inter, Arial, sans-serif; color: #022847; font-size: ${tipo === 'mes' ? 11 : 9}px }
      h1 { font-size: 15px; margin: 0 } .sub { color: #7d8fa0; margin: 2px 0 10px }
      table { width: 100%; border-collapse: collapse } td { padding: 3px 5px; border-bottom: 0.5px solid #e3eaf1 }
      th { text-align: right; padding: 4px 5px; border-bottom: 1px solid #022847; font-weight: 600 } th:first-child { text-align: left }
      .n { text-align: right; white-space: nowrap } .g td { background: #f3f7fb; font-weight: 600 } .i { padding-left: 14px }
      .sv td { color: #9fb0bf; text-decoration: line-through } .sv small { text-decoration: none }
      .t td { font-weight: 600; border-top: 1px solid #c9d6e2 } .m td { color: #51606c } .m td:first-child { padding-left: 14px }
      .az td { background: #eaf2fb; color: #185FA5 } .ve td { background: #e7f6ef; color: #0F6E56 }
      tr { page-break-inside: avoid } * { -webkit-print-color-adjust: exact; print-color-adjust: exact }
    </style></head><body>
      <h1>${esc(finca.nombre)} · Cuadro presupuestal</h1><div class="sub">${esc(titulo)}${tipo === 'mes' ? ` · ${f2(cols[0].ha)} ha × ${cols[0].dias} días` : ''}</div>
      <table><thead><tr><th>Rubro</th>${cols.map(c => `<th>${esc(c.titulo)}</th>`).join('')}</tr></thead><tbody>${h}</tbody></table>
      <script>window.onload = () => { window.print() }</script></body></html>`
    const w = window.open('', '_blank')
    if (!w) { setAviso({ tipo: 'error', texto: 'El navegador bloqueó la ventana de impresión. Permite ventanas emergentes para esta página.' }); return }
    w.document.open(); w.document.write(doc); w.document.close()
  }

  async function cambiarSoloVer(r, soloVer) {
    setRubros(rs => rs.map(x => x.id === r.id ? { ...x, soloVer } : x))
    // Guarda la opción y ajusta el ha·día ya guardado de TODOS los meses de la finca.
    const { error } = await supabase.schema('produccion').rpc('fn_cuadro_solo_ver', { p_finca: finca.id, p_rubro: r.id, p_solo_ver: soloVer })
    if (error) { setRubros(rs => rs.map(x => x.id === r.id ? { ...x, soloVer: !soloVer } : x)); setAviso({ tipo: 'error', texto: 'No se pudo cambiar la fila. ' + error.message }); return }
    setAviso({ tipo: 'ok', texto: `“${r.nombre}” ahora ${soloVer ? 'solo se ve: no suma' : 'suma'} en todos los meses de ${finca.nombre}. El ha·día de los meses ya guardados se actualizó.` })
  }

  async function agregarRubro(grupo) {
    const nombre = (nuevo[grupo] || '').trim(); if (!nombre) return
    const maxOrden = Math.max(0, ...rubrosVis.filter(r => r.grupo === grupo).map(r => r.orden))
    const incluye_real = !NO_REAL.has(grupo)
    const { error } = await supabase.schema('produccion').from('cuadro_rubro')
      .insert({ grupo, nombre, orden: maxOrden + 10, incluye_real, finca_id: finca.id })
    if (error) { setAviso({ tipo: 'error', texto: 'No se pudo agregar el rubro. ' + error.message }); return }
    setNuevo(n => ({ ...n, [grupo]: '' })); cargarRubros()
  }

  const pasoMes = d => {
    let y = anio, m = mes + d
    if (m < 1) { m = 12; y-- } else if (m > 12) { m = 1; y++ }
    setAnio(y); setMes(m)
  }

  if (vista === 'dashboard') return <Dashboard fincas={fincas || []} esJefe={esJefe} setVista={setVista} />

  return (
    <div style={{ fontFamily: 'Inter, system-ui, sans-serif', color: NAVY, padding: '1.4rem', background: '#eef2f6', minHeight: '100%' }}>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', marginBottom: '14px' }}>
        <div>
          <h1 style={{ fontSize: '21px', fontWeight: 500, margin: '0 0 2px' }}>Cuadro presupuestal</h1>
          <div style={{ fontSize: '12.5px', color: GRIS }}>{finca.nombre} · {MESES[mes - 1]} {anio}</div>
        </div>
        <div style={{ display: 'flex', gap: '9px', alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ position: 'relative' }}>
            <button onClick={() => setMenuImp(v => !v)} style={{ ...inp, cursor: 'pointer', padding: '7px 13px', fontSize: '12.5px', color: AZUL }}>🖨 Imprimir ▾</button>
            {menuImp && (
              <span style={{ position: 'absolute', right: 0, top: '110%', zIndex: 20, background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '9px', boxShadow: '0 6px 18px rgba(2,40,71,.12)', overflow: 'hidden', minWidth: '190px' }}>
                {[['mes', `Este mes (${MESES[mes - 1]})`], ['anio', `Todos los meses de ${anio}`]].map(([k, l]) => (
                  <button key={k} onClick={() => { setMenuImp(false); imprimir(k) }} style={{ display: 'block', width: '100%', textAlign: 'left', padding: '9px 13px', border: 'none', borderBottom: '0.5px solid #f1f5f9', background: 'white', cursor: 'pointer', fontFamily: 'inherit', fontSize: '12.5px', color: NAVY }}>{l}</button>
                ))}
              </span>
            )}
          </span>
          {esJefe && (fincas || []).length > 1 && (
            <span style={{ display: 'inline-flex', border: '0.5px solid ' + BORDE, borderRadius: '9px', overflow: 'hidden', fontSize: '12.5px' }}>
              <button onClick={() => setVista('finca')} style={{ padding: '7px 13px', border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 500, background: AZUL, color: 'white' }}>Por finca</button>
              <button onClick={() => setVista('dashboard')} style={{ padding: '7px 13px', border: 'none', cursor: 'pointer', fontFamily: 'inherit', background: 'white', color: GRIS }}>Dashboard</button>
            </span>
          )}
          <span style={{ display: 'inline-flex', border: '0.5px solid ' + BORDE, borderRadius: '9px', overflow: 'hidden', fontSize: '12.5px' }}>
            {[['mes', 'Mes'], ['comparar', 'Comparar']].map(([k, l]) => (
              <button key={k} onClick={() => setModo(k)} style={{ padding: '7px 13px', border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontWeight: modo === k ? 500 : 400, background: modo === k ? AZUL : 'white', color: modo === k ? 'white' : GRIS }}>{l}</button>
            ))}
          </span>
          {modo === 'mes' ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '9px', padding: '4px 8px', fontSize: '12.5px' }}>
              <button onClick={() => pasoMes(-1)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: GRIS, fontSize: '16px', fontFamily: 'inherit' }}>‹</button>
              <b style={{ fontWeight: 500, minWidth: '128px', textAlign: 'center' }}>{MESES[mes - 1]} {anio}</b>
              <button onClick={() => pasoMes(1)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: GRIS, fontSize: '16px', fontFamily: 'inherit' }}>›</button>
            </span>
          ) : (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '9px', padding: '4px 8px', fontSize: '12.5px' }}>
              <button onClick={() => setAnio(a => a - 1)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: GRIS, fontSize: '16px', fontFamily: 'inherit' }}>‹</button>
              <b style={{ fontWeight: 500, minWidth: '48px', textAlign: 'center' }}>{anio}</b>
              <button onClick={() => setAnio(a => a + 1)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: GRIS, fontSize: '16px', fontFamily: 'inherit' }}>›</button>
            </span>
          )}
        </div>
      </div>

      {aviso && <div style={{ borderRadius: '10px', padding: '11px 14px', fontSize: '13px', marginBottom: '12px', background: aviso.tipo === 'ok' ? '#E1F5EE' : '#FBEAEA', color: aviso.tipo === 'ok' ? VERDE : '#8A2F2E' }}>{aviso.texto}</div>}

      {modo === 'comparar' ? (
        <TablaComparativa finca={finca} anio={anio} cargando={cmpCargando} cmp={cmp}
          rubrosVis={rubrosVis} abierto={abierto} setAbierto={setAbierto} cmpMeses={cmpMeses} setCmpMeses={setCmpMeses} />
      ) : (<>
      <div style={{ display: 'flex', gap: '10px', marginBottom: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
        <label style={{ fontSize: '12.5px', color: GRIS, display: 'inline-flex', alignItems: 'center', gap: '7px' }}>Hectáreas
          <input value={ha} onChange={e => { setHa(e.target.value); setHaAuto('') }} disabled={!esJefe} placeholder="108,24" style={{ ...inp, width: '90px' }} />
          {haAuto && <span style={{ fontSize: '11px', color: '#9fb0bf' }}>del {haAuto} · revisa y Guarda</span>}</label>
        <label style={{ fontSize: '12.5px', color: GRIS, display: 'inline-flex', alignItems: 'center', gap: '7px' }}>Días del mes
          <input value={dias} onChange={e => setDias(e.target.value)} disabled={!esJefe} style={{ ...inp, width: '62px' }} /></label>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: '12px', alignItems: 'center', fontSize: '10.5px', color: GRIS }}>
          <span><span style={{ display: 'inline-block', width: '8px', height: '8px', borderRadius: '2px', background: '#e8f1fb', border: '1px solid #9fc3e8', verticalAlign: '1px' }} /> App (precargado: compras, inventarios del cierre y consumo del mes)</span>
          <span><span style={{ display: 'inline-block', width: '8px', height: '8px', borderRadius: '2px', background: 'white', border: '1px solid ' + BORDE, verticalAlign: '1px' }} /> Manual</span>
          <span><span style={{ display: 'inline-block', width: '8px', height: '8px', borderRadius: '2px', background: '#FBF3E4', border: '1px solid #ecd9b4', verticalAlign: '1px' }} /> <span style={{ textDecoration: 'line-through' }}>Solo se ve</span></span>
        </span>
      </div>
      <div style={{ fontSize: '11.5px', color: GRIS, margin: '-4px 0 10px', lineHeight: 1.5 }}>
        <b style={{ fontWeight: 500, color: '#854F0B' }}>¿Cuándo usar “Solo se ve”?</b> Cuando en el Excel la fila aparece pero <b style={{ fontWeight: 500 }}>no entra en la suma</b> del grupo, por ejemplo: dividendos a socios, pedido de trabajadores / comisariato o amortización de seguros. La fila queda a la vista, tachada, y no cambia los totales. Todo lo demás va en <b style={{ fontWeight: 500 }}>Suma</b>.
      </div>

      {cargando ? (
        <div style={{ background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '12px', padding: '30px', textAlign: 'center', color: GRIS, fontSize: '13px' }}>Cargando…</div>
      ) : (
        <div style={{ border: '0.5px solid ' + BORDE, borderRadius: '12px', background: 'white', overflow: 'hidden' }}>
          {GRUPOS.map(([g, gLabel]) => {
            // Rubros de esta finca para el grupo (propios o plantilla, vía rubrosVis).
            const items = rubrosVis.filter(r => r.grupo === g)
            const open = !!abierto[g]
            const noReal = NO_REAL.has(g)
            return (
              <div key={g}>
                <div onClick={() => setAbierto(a => ({ ...a, [g]: !open }))}
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '11px 14px', cursor: 'pointer', background: noReal ? '#FBF8F0' : '#f3f7fb', borderTop: '0.5px solid ' + (noReal ? '#ecd9b4' : '#e6eef5'), borderBottom: '0.5px solid ' + (noReal ? '#ecd9b4' : '#e6eef5') }}>
                  <div style={{ fontSize: '12.5px', fontWeight: 500, color: noReal ? '#854F0B' : NAVY }}>
                    <span style={{ fontSize: '10px', color: GRIS }}>{open ? '▾' : '▸'}</span> &nbsp;{gLabel}
                    {noReal && <span style={{ fontSize: '10px', color: '#a98a4e', fontWeight: 400 }}> · no cuenta en el ha·día real</span>}
                  </div>
                  <div style={{ fontSize: '12.5px', fontWeight: 500, color: noReal ? '#854F0B' : NAVY }}>{dinero(totalesGrupo[g] || 0)}</div>
                </div>
                {open && (<>
                  {items.map(r => {
                    const esApp = !!r.origen
                    const sobre = esApp && editado.has(r.id)
                    return (
                      <div key={r.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', padding: '7px 14px 7px 30px', borderBottom: '0.5px solid #f1f5f9', fontSize: '12.5px' }}>
                        <span>{r.nombre}
                          {esApp && <span style={{ fontSize: '9.5px', color: '#185FA5', background: '#e8f1fb', borderRadius: '10px', padding: '1px 7px', marginLeft: '6px' }}>App</span>}
                          {sobre && <span onClick={() => restaurarApp(r)} style={{ fontSize: '10px', color: GRIS, marginLeft: '8px', cursor: 'pointer' }} title="Volver al valor de la app">↺ app {dinero(appVals[r.id] || 0)}</span>}
                        </span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                          {esJefe ? (
                            <select value={r.soloVer ? 'ver' : 'suma'} onChange={e => cambiarSoloVer(r, e.target.value === 'ver')}
                              title="Suma: entra al total del mes (lo normal). Solo se ve: se muestra pero no suma, como las filas informativas del Excel."
                              style={{ ...inp, padding: '4px 6px', fontSize: '11.5px', width: '104px', color: r.soloVer ? '#854F0B' : GRIS, background: r.soloVer ? '#FBF3E4' : 'white', borderColor: r.soloVer ? '#ecd9b4' : BORDE }}>
                              <option value="suma">Suma</option>
                              <option value="ver">Solo se ve</option>
                            </select>
                          ) : r.soloVer && <span style={{ fontSize: '10.5px', color: '#854F0B', background: '#FBF3E4', borderRadius: '10px', padding: '1px 8px' }}>Solo se ve</span>}
                          <span style={{ fontSize: '12px', color: GRIS }}>$</span>
                          <input value={txt[r.id] || ''} disabled={!esJefe} placeholder="0,00" inputMode="decimal"
                            onChange={e => cambiar(r, e.target.value)}
                            onFocus={e => e.target.select()}
                            onBlur={e => setTxt(t => ({ ...t, [r.id]: e.target.value.trim() === '' ? '' : num2(parseNum(e.target.value)) }))}
                            style={{ ...inp, width: '118px', textAlign: 'right', padding: '5px 9px', background: esApp && !sobre ? '#f3f9ff' : 'white', ...(r.soloVer ? { textDecoration: 'line-through', color: '#9fb0bf' } : {}) }} />
                        </span>
                      </div>
                    )
                  })}
                  {esJefe && (
                    <div style={{ display: 'flex', gap: '8px', padding: '8px 14px 10px 30px', alignItems: 'center' }}>
                      <input value={nuevo[g] || ''} onChange={e => setNuevo(n => ({ ...n, [g]: e.target.value }))} placeholder="Agregar rubro…"
                        onKeyDown={e => { if (e.key === 'Enter') agregarRubro(g) }} style={{ ...inp, flex: 1, maxWidth: '260px', padding: '5px 9px', fontSize: '12px' }} />
                      <button onClick={() => agregarRubro(g)} style={{ ...inp, cursor: 'pointer', padding: '5px 11px', fontSize: '12px', color: AZUL, borderColor: AZUL }}>+ Agregar</button>
                    </div>
                  )}
                </>)}
              </div>
            )
          })}
        </div>
      )}

      <div style={{ height: '14px' }} />
      <details style={{ marginBottom: '12px', background: '#f8fafc', border: '0.5px solid ' + BORDE, borderRadius: '12px', padding: '10px 15px', fontSize: '12.5px', color: '#51606c', lineHeight: 1.6 }}>
        <summary style={{ cursor: 'pointer', fontWeight: 500, color: NAVY }}>¿Qué es el ha·día TOTAL y el REAL?</summary>
        <div style={{ marginTop: '8px' }}>
          <div>• <b style={{ fontWeight: 500, color: '#185FA5' }}>ha·día TOTAL</b> = todo lo que gastó la finca en el mes (sin balanceado ni larva) ÷ hectáreas ÷ días. Es el gasto completo.</div>
          <div style={{ marginTop: '4px' }}>• <b style={{ fontWeight: 500, color: VERDE }}>ha·día REAL</b> = solo lo que cuesta producir en las piscinas: al TOTAL se le quitan los “costos no incluidos” (mejoras, activos y, si el Excel los tiene, sueldos administrativos y beneficios sociales). Es el que se usa para el costo de cada piscina.</div>
        </div>
      </details>

      {(() => {
        const h = parseNum(ha), d = Number(dias) || 0, div = h > 0 && d > 0 ? h * d : 0
        const pd = v => div ? '$' + num2(v / div) : '—'
        const bl = totalesGrupo['BALANCEADO_LARVA'] || 0, act = totalesGrupo['ACTIVOS'] || 0, mej = totalesGrupo['MEJORAS'] || 0
        const sue = parseNum(dedSueldos), ben = parseNum(dedBenef), dedV = sue + ben
        const larva = rubrosVis.filter(r => r.grupo === 'BALANCEADO_LARVA' && !r.soloVer && (r.origen === 'larva' || /larva/i.test(r.nombre))).reduce((t, r) => t + val(r.id), 0)
        const noIncl = bl + mej + act + dedV
        const C = { th: { padding: '7px 15px', color: '#9fb0bf', fontSize: '10.5px', textTransform: 'uppercase', letterSpacing: '.03em' } }
        const fila = (k, monthly, perHa, opt = {}) => (<>
          <div style={{ padding: (opt.sub ? '3px 15px 3px 30px' : '6px 15px') + '', borderTop: opt.sub ? 'none' : '0.5px solid #f1f5f9', fontSize: opt.sub ? '11px' : '12px', fontWeight: opt.fuerte ? 500 : 400, color: opt.col || (opt.sub ? '#9fb0bf' : (opt.fuerte ? NAVY : '#51606c')), background: opt.bg || 'transparent' }}>{k}</div>
          <div style={{ padding: (opt.sub ? '3px 10px' : '6px 10px') + '', borderTop: opt.sub ? 'none' : '0.5px solid #f1f5f9', fontSize: opt.sub ? '11px' : '12px', textAlign: 'right', color: opt.col || (opt.sub ? '#9fb0bf' : NAVY), background: opt.bg || 'transparent' }}>{monthly}</div>
          <div style={{ padding: (opt.sub ? '3px 15px 3px 10px' : '6px 15px 6px 10px') + '', borderTop: opt.sub ? 'none' : '0.5px solid #f1f5f9', fontSize: opt.sub ? '11px' : (opt.fuerte ? '14px' : '12px'), textAlign: 'right', fontWeight: opt.fuerte ? 500 : 400, color: opt.col || (opt.sub ? '#9fb0bf' : NAVY), background: opt.bg || 'transparent' }}>{perHa}</div>
        </>)
        return (
          <div style={{ marginBottom: '12px', background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '12px', overflow: 'hidden' }}>
            <div style={{ padding: '11px 15px', background: '#f3f7fb', borderBottom: '0.5px solid #e6eef5', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
              <div style={{ fontSize: '12.5px', fontWeight: 500, textTransform: 'uppercase', letterSpacing: '.03em', color: '#51606c' }}>Cuadre del costo por hectárea·día</div>
              <div style={{ fontSize: '11px', color: '#9fb0bf' }}>{div ? `${num2(h)} ha × ${d} días` : 'Falta hectáreas / días'}</div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr auto auto' }}>
              <div style={C.th}>Cómo se forma el ha·día total</div><div style={{ ...C.th, textAlign: 'right' }}>Mensual</div><div style={{ ...C.th, textAlign: 'right' }}>Por ha·día</div>
              {fila('Insumos (materia prima)', dinero(totalesGrupo['MATERIA_PRIMA'] || 0), pd(totalesGrupo['MATERIA_PRIMA'] || 0))}
              {fila('Mano de obra', dinero(totalesGrupo['MANO_OBRA'] || 0), pd(totalesGrupo['MANO_OBRA'] || 0))}
              {fila('Indirectos', dinero(totalesGrupo['INDIRECTOS'] || 0), pd(totalesGrupo['INDIRECTOS'] || 0))}
              {fila('Otros administrativos', dinero(totalesGrupo['OTROS_ADMIN'] || 0), pd(totalesGrupo['OTROS_ADMIN'] || 0))}
              {fila('Mejoras', dinero(mej), pd(mej))}
              {fila('Activos fijos', dinero(act), pd(act))}
              {fila('Costo ha·día TOTAL', dinero(totOp), '$' + num2(haDiaTotal), { fuerte: true, col: '#185FA5', bg: '#eaf2fb' })}
            </div>
            <div style={{ padding: '7px 15px', background: '#fcfdfe', borderTop: '0.5px solid #eef3f7', fontSize: '10.5px', color: '#9fb0bf' }}>Balanceado y larva ({dinero(bl)}) no entran: la Rentabilidad ya los cuenta aparte.</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', borderTop: '0.5px solid #e6eef5' }}>
              <div style={C.th}>Costos no incluidos en el ha·día · como el Excel</div><div style={C.th}></div><div style={C.th}></div>
              {fila('Total costos brutos', dinero(bruto), '', { fuerte: true })}
              {fila('Larva', dinero(larva), '', { sub: true })}
              {fila('Balanceado', dinero(bl - larva), '', { sub: true })}
              {fila('Mejoras (costos de inversión)', dinero(mej), '', { sub: true })}
              {fila('Activos fijos', dinero(act), '', { sub: true })}
              {[['Sueldos administrativos', dedSueldos, setDedSueldos], ['Beneficios sociales', dedBenef, setDedBenef]].map(([lbl, v, set]) => (
                <Fragment key={lbl}>
                  <div style={{ padding: '3px 15px 3px 30px', fontSize: '11px', color: '#9fb0bf', display: 'flex', alignItems: 'center' }}>{lbl}<span style={{ fontSize: '10px', color: '#854F0B', background: '#FBF3E4', borderRadius: '8px', padding: '0 6px', marginLeft: '6px' }} title="Solo si tu Excel los tiene en “Total costos no incluidos en costo/ha/día”. Si no, déjalo en 0.">se tipea si el Excel lo tiene</span></div>
                  <div style={{ padding: '2px 10px', textAlign: 'right' }}>
                    <input value={v} disabled={!esJefe} placeholder="0,00" inputMode="decimal"
                      onChange={e => set(e.target.value)} onFocus={e => e.target.select()}
                      onBlur={e => set(e.target.value.trim() === '' ? '' : num2(parseNum(e.target.value)))}
                      style={{ ...inp, width: '110px', textAlign: 'right', padding: '3px 8px', fontSize: '11.5px' }} />
                  </div>
                  <div />
                </Fragment>
              ))}
              {fila('Total costos no incluidos', dinero(noIncl), '', { col: '#854F0B' })}
              {fila('Total para resultados de piscinas', dinero(bruto - noIncl), '', { fuerte: true })}
              {fila('Costo ha·día REAL', '', '$' + num2(haDiaReal), { fuerte: true, col: VERDE, bg: '#e7f6ef' })}
            </div>
          </div>
        )
      })()}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px' }}>
        <div style={{ background: '#f6f9fb', borderRadius: '10px', padding: '12px 14px' }}>
          <div style={{ fontSize: '11px', color: GRIS }}>Total bruto del mes</div>
          <div style={{ fontSize: '19px', fontWeight: 500 }}>{dinero(bruto)}</div>
        </div>
        <div style={{ background: '#eaf2fb', borderRadius: '10px', padding: '12px 14px' }}>
          <div style={{ fontSize: '11px', color: '#185FA5' }}>ha·día TOTAL</div>
          <div style={{ fontSize: '21px', fontWeight: 500, color: AZUL }}>${num2(haDiaTotal)}</div>
          <div style={{ fontSize: '9.5px', color: '#9fb0bf' }}>incluye activos y mejoras</div>
        </div>
        <div style={{ background: '#e7f6ef', borderRadius: '10px', padding: '12px 14px' }}>
          <div style={{ fontSize: '11px', color: VERDE }}>ha·día REAL</div>
          <div style={{ fontSize: '21px', fontWeight: 500, color: VERDE }}>${num2(haDiaReal)}</div>
          <div style={{ fontSize: '9.5px', color: '#9fb0bf' }}>sin mejoras, activos ni otros no incluidos · → Rentabilidad</div>
        </div>
      </div>

      {esJefe && (
        <div style={{ display: 'flex', gap: '9px', marginTop: '14px', alignItems: 'center', flexWrap: 'wrap' }}>
          <button onClick={guardar} disabled={guardando} style={{ ...btnAzul, opacity: guardando ? 0.6 : 1 }}>{guardando ? 'Guardando…' : 'Guardar'}</button>
          <span style={{ fontSize: '11px', color: '#9fb0bf' }}>Los rubros “App” vienen del consumo real del mes y los puedes editar. Se calcula en vivo; no hay que cerrar el mes.</span>
        </div>
      )}
      </>)}
    </div>
  )
}

// ===== Tabla comparativa · meses en columnas (solo lectura) =====
function TablaComparativa({ finca, anio, cargando, cmp, rubrosVis, abierto, setAbierto, cmpMeses, setCmpMeses }) {
  const [trendH, setTrendH] = useState(null)   // índice de mes resaltado en la tendencia
  const [donaOp, setDonaOp] = useState(true)   // dona: operativo (sin balanceado) vs todo
  const [grupoBar, setGrupoBar] = useState('INDIRECTOS')  // grupo para las barras por mes
  const twRef = useRef(null)
  const [tcw, setTcw] = useState(680)          // ancho real del gráfico de tendencia
  useEffect(() => {
    const el = twRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(es => { for (const e of es) setTcw(e.contentRect.width) })
    ro.observe(el); setTcw(el.clientWidth || 680)
    return () => ro.disconnect()
  }, [cargando, cmpMeses.length])
  if (cargando) return <div style={{ background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '12px', padding: '30px', textAlign: 'center', color: GRIS, fontSize: '13px' }}>Cargando…</div>
  const meses = cmp?.meses || []
  if (!meses.length) return <div style={{ background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '12px', padding: '30px', textAlign: 'center', color: GRIS, fontSize: '13px' }}>No hay meses cargados para {finca.nombre} en {anio}.</div>
  const sel = (cmpMeses.length ? cmpMeses : meses).slice().sort((a, b) => a - b)
  const toggleMes = m => setCmpMeses(cur => {
    const base = cur.length ? cur : meses
    const n = base.includes(m) ? base.filter(x => x !== m) : [...base, m]
    return n.length ? n : base   // nunca dejar 0
  })
  const vOf = (m, rid) => cmp.porMes[m]?.valores[rid] || 0
  const grpItems = g => rubrosVis.filter(r => r.grupo === g)
  const grpTot = (m, g) => grpItems(g).reduce((s, r) => s + (r.soloVer ? 0 : vOf(m, r.id)), 0)
  const hdia = (m, k) => Number(cmp.porMes[m]?.[k]) || 0
  const cab = (m) => cmp.porMes[m] || {}
  const cols = sel.length
  // celda numérica
  const td = (txt, opt = {}) => (
    <td style={{ padding: '6px 12px', textAlign: 'right', fontSize: opt.f ? '12.5px' : '12px', fontWeight: opt.fuerte ? 500 : 400, color: opt.col || NAVY, background: opt.bg || 'transparent', borderBottom: '0.5px solid #f1f5f9', whiteSpace: 'nowrap' }}>{txt}</td>
  )
  const th1 = { position: 'sticky', left: 0, zIndex: 1, background: 'white', borderRight: '0.5px solid ' + BORDE }
  // variación vs el mes anterior (verde = bajó el costo, rojo = subió)
  const deltaTxt = (cur, prev) => {
    if (prev == null || cur == null || !isFinite(prev) || prev === 0) return null
    const d = (cur - prev) / Math.abs(prev)
    if (Math.abs(d) < 0.005) return <span style={{ fontSize: '9.5px', color: '#b8c4ce', marginLeft: '4px' }}>0%</span>
    const up = d > 0
    return <span style={{ fontSize: '9.5px', color: up ? ROJO : VERDE, marginLeft: '4px' }}>{up ? '▲' : '▼'}{Math.abs(Math.round(d * 100))}%</span>
  }
  return (
    <div>
      {/* selector de meses */}
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '10px', alignItems: 'center' }}>
        <span style={{ fontSize: '11px', color: GRIS, marginRight: '2px' }}>Meses:</span>
        {meses.map(m => {
          const on = sel.includes(m)
          return <button key={m} onClick={() => toggleMes(m)} style={{ padding: '4px 10px', fontSize: '11.5px', fontFamily: 'inherit', borderRadius: '8px', cursor: 'pointer', border: '0.5px solid ' + (on ? AZUL : BORDE), background: on ? '#eaf2fb' : 'white', color: on ? '#185FA5' : GRIS, fontWeight: on ? 500 : 400 }}>{MESES[m - 1].slice(0, 3)}</button>
        })}
      </div>
      <div style={{ border: '0.5px solid ' + BORDE, borderRadius: '12px', background: 'white', overflow: 'auto' }}>
        <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: (180 + cols * 96) + 'px' }}>
          <thead>
            <tr>
              <th style={{ ...th1, padding: '9px 14px', textAlign: 'left', fontSize: '11px', color: '#9fb0bf', textTransform: 'uppercase', letterSpacing: '.03em', borderBottom: '0.5px solid ' + BORDE, zIndex: 2 }}>Concepto</th>
              {sel.map(m => <th key={m} style={{ padding: '9px 12px', textAlign: 'right', fontSize: '12px', fontWeight: 500, color: NAVY, borderBottom: '0.5px solid ' + BORDE, borderLeft: '0.5px solid #f1f5f9', whiteSpace: 'nowrap' }}>{MESES[m - 1].slice(0, 3)}</th>)}
            </tr>
          </thead>
          <tbody>
            {/* ha·día destacado */}
            <tr>
              <td style={{ ...th1, padding: '8px 14px', fontSize: '12.5px', fontWeight: 500, color: '#185FA5', background: '#eaf2fb', borderBottom: '0.5px solid #e6eef5' }}>ha·día TOTAL</td>
              {sel.map((m, i) => <td key={m} style={{ padding: '8px 12px', textAlign: 'right', fontSize: '13px', fontWeight: 500, color: '#185FA5', background: '#eaf2fb', borderBottom: '0.5px solid #e6eef5', borderLeft: '0.5px solid #e6eef5', whiteSpace: 'nowrap' }}>${num2(hdia(m, 'hadia_total'))}{i > 0 && deltaTxt(hdia(m, 'hadia_total'), hdia(sel[i - 1], 'hadia_total'))}</td>)}
            </tr>
            <tr>
              <td style={{ ...th1, padding: '8px 14px', fontSize: '12.5px', fontWeight: 500, color: VERDE, background: '#e7f6ef', borderBottom: '0.5px solid ' + BORDE }}>ha·día REAL</td>
              {sel.map((m, i) => <td key={m} style={{ padding: '8px 12px', textAlign: 'right', fontSize: '13px', fontWeight: 500, color: VERDE, background: '#e7f6ef', borderBottom: '0.5px solid ' + BORDE, borderLeft: '0.5px solid #dcefe6', whiteSpace: 'nowrap' }}>${num2(hdia(m, 'hadia_real'))}{i > 0 && deltaTxt(hdia(m, 'hadia_real'), hdia(sel[i - 1], 'hadia_real'))}</td>)}
            </tr>
            {/* hectáreas / días */}
            <tr>
              <td style={{ ...th1, padding: '5px 14px', fontSize: '11px', color: '#9fb0bf' }}>Hectáreas</td>
              {sel.map(m => td(num2(cab(m).hectareas || 0), { col: '#9fb0bf' }))}
            </tr>
            <tr>
              <td style={{ ...th1, padding: '5px 14px', fontSize: '11px', color: '#9fb0bf' }}>Días</td>
              {sel.map(m => td(cab(m).dias || '—', { col: '#9fb0bf' }))}
            </tr>
            {/* grupos */}
            {GRUPOS.map(([g, gLabel]) => {
              const items = grpItems(g)
              const open = !!abierto[g]
              const noReal = NO_REAL.has(g)
              return (
                <Fragment key={g}>
                  <tr onClick={() => setAbierto(a => ({ ...a, [g]: !open }))} style={{ cursor: 'pointer' }}>
                    <td style={{ ...th1, padding: '9px 14px', fontSize: '12.5px', fontWeight: 500, color: noReal ? '#854F0B' : NAVY, background: noReal ? '#FBF8F0' : '#f3f7fb', borderTop: '0.5px solid ' + (noReal ? '#ecd9b4' : '#e6eef5'), borderBottom: '0.5px solid ' + (noReal ? '#ecd9b4' : '#e6eef5') }}>
                      <span style={{ fontSize: '10px', color: GRIS }}>{open ? '▾' : '▸'}</span>&nbsp; {gLabel}
                    </td>
                    {sel.map((m, i) => <td key={m} style={{ padding: '9px 12px', textAlign: 'right', fontSize: '12.5px', fontWeight: 500, color: noReal ? '#854F0B' : NAVY, background: noReal ? '#FBF8F0' : '#f3f7fb', borderTop: '0.5px solid ' + (noReal ? '#ecd9b4' : '#e6eef5'), borderBottom: '0.5px solid ' + (noReal ? '#ecd9b4' : '#e6eef5'), borderLeft: '0.5px solid #eef3f7', whiteSpace: 'nowrap' }}>{dinero(grpTot(m, g))}{i > 0 && deltaTxt(grpTot(m, g), grpTot(sel[i - 1], g))}</td>)}
                  </tr>
                  {open && items.map(r => (
                    <tr key={r.id}>
                      <td style={{ ...th1, padding: '6px 14px 6px 30px', fontSize: '12px', color: '#51606c' }}>{r.nombre}{r.soloVer && <span style={{ fontSize: '10px', color: '#854F0B', marginLeft: '6px' }}>· solo se ve</span>}</td>
                      {sel.map((m) => <td key={m} style={{ padding: '6px 12px', textAlign: 'right', fontSize: '12px', color: r.soloVer ? '#9fb0bf' : '#51606c', textDecoration: r.soloVer ? 'line-through' : 'none', background: 'transparent', borderBottom: '0.5px solid #f1f5f9', whiteSpace: 'nowrap' }}>{dinero(vOf(m, r.id))}</td>)}
                    </tr>
                  ))}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      {/* mini-gráfico de tendencia del ha·día */}
      {sel.length > 1 && (() => {
        const serie = [['hadia_total', '#0D6CB0', 'TOTAL'], ['hadia_real', VERDE, 'REAL']]
        const vals = sel.flatMap(m => [hdia(m, 'hadia_total'), hdia(m, 'hadia_real')]).filter(v => v > 0)
        if (!vals.length) return null
        const lo = Math.min(...vals) * 0.9, hi = Math.max(...vals) * 1.05
        const W = Math.max(360, Math.round(tcw)), H = 160, L = 42, R = 12, T = 14, B = 26, n = sel.length
        const px = i => L + i * (W - L - R) / (n - 1)
        const py = v => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B)
        const onMove = e => { const rc = e.currentTarget.getBoundingClientRect(); const x = (e.clientX - rc.left) / rc.width * W; let b = 0, bd = 1e9; for (let i = 0; i < n; i++) { const d = Math.abs(px(i) - x); if (d < bd) { bd = d; b = i } } setTrendH(b) }
        return (
          <div style={{ border: '0.5px solid ' + BORDE, borderRadius: '12px', background: 'white', padding: '12px 14px', marginTop: '12px' }}>
            <div style={{ fontSize: '10.5px', color: '#9fb0bf', textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: '6px' }}>Tendencia del ha·día</div>
            <div ref={twRef} style={{ position: 'relative' }}>
              <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" style={{ display: 'block' }} onMouseMove={onMove} onMouseLeave={() => setTrendH(null)}>
                {[0, 0.5, 1].map((t, i) => { const v = lo + t * (hi - lo); return <g key={i}><line x1={L} y1={py(v)} x2={W - R} y2={py(v)} stroke="#f1f5f9" /><text x={L - 6} y={py(v) + 3} textAnchor="end" style={{ fontSize: '9.5px', fill: '#9fb0bf' }}>${num2(v)}</text></g> })}
                {sel.map((m, i) => <text key={m} x={px(i)} y={H - 9} textAnchor="middle" style={{ fontSize: '10px', fill: '#7d8fa0' }}>{MESES[m - 1].slice(0, 3)}</text>)}
                {trendH != null && <line x1={px(trendH)} y1={T} x2={px(trendH)} y2={H - B} stroke="#cdd9e5" strokeDasharray="3 3" />}
                {serie.map(([k, c]) => <polyline key={k} points={sel.map((m, i) => `${px(i)},${py(hdia(m, k))}`).join(' ')} fill="none" stroke={c} strokeWidth="2.5" strokeLinejoin="round" />)}
                {serie.map(([k, c]) => sel.map((m, i) => <circle key={k + i} cx={px(i)} cy={py(hdia(m, k))} r={trendH === i ? 4.5 : 2.5} fill={c} />))}
              </svg>
              {trendH != null && (() => { const left = px(trendH) / W * 100, flip = left > 60, m = sel[trendH]; return (
                <div style={{ position: 'absolute', top: '4px', left: flip ? 'auto' : `calc(${left}% + 8px)`, right: flip ? `calc(${100 - left}% + 8px)` : 'auto', background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '8px', boxShadow: '0 6px 18px rgba(2,40,71,.12)', padding: '6px 9px', fontSize: '11px', pointerEvents: 'none', minWidth: '110px' }}>
                  <div style={{ fontWeight: 500, marginBottom: '3px' }}>{MESES[m - 1]} {anio}</div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', color: '#185FA5' }}><span>TOTAL</span><b style={{ fontWeight: 500 }}>${num2(hdia(m, 'hadia_total'))}</b></div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', color: VERDE }}><span>REAL</span><b style={{ fontWeight: 500 }}>${num2(hdia(m, 'hadia_real'))}</b></div>
                </div>
              ) })()}
            </div>
            <div style={{ display: 'flex', gap: '14px', fontSize: '10.5px', color: '#7d8fa0', marginTop: '4px', paddingLeft: '8px' }}>
              <span><span style={{ display: 'inline-block', width: '14px', height: '3px', background: '#0D6CB0', verticalAlign: '3px' }} /> TOTAL</span>
              <span><span style={{ display: 'inline-block', width: '14px', height: '3px', background: VERDE, verticalAlign: '3px' }} /> REAL</span>
            </div>
          </div>
        )
      })()}

      {/* DONA · en qué se va (periodo) + BARRAS de un grupo por mes */}
      {(() => {
        const cardP = { border: '0.5px solid ' + BORDE, borderRadius: '12px', background: 'white', padding: '14px 16px', marginTop: '12px' }
        const tit = { fontSize: '10.5px', color: '#9fb0bf', textTransform: 'uppercase', letterSpacing: '.03em' }
        const grpPer = g => sel.reduce((s, m) => s + grpTot(m, g), 0)
        const segs = GRP.filter(([k]) => donaOp ? k !== 'BALANCEADO_LARVA' : true)
          .map(([k, l, c]) => ({ k, l, c, v: grpPer(k) })).filter(s => s.v > 0.005)
        const tot = segs.reduce((a, s) => a + s.v, 0)
        const Rd = 54, Cc = 2 * Math.PI * Rd
        let acc = 0
        const arcos = segs.map(s => { const len = tot ? (s.v / tot) * Cc : 0; const el = { ...s, len, off: acc, pct: tot ? s.v / tot : 0 }; acc += len; return el })
        // desglose: subgrupos del grupo elegido × mes
        const subItems = grpItems(grupoBar).filter(r => sel.some(m => vOf(m, r.id) > 0.005))
        const bcol = (GRP.find(g => g[0] === grupoBar) || [, , '#0D6CB0'])[2]
        const celdas = subItems.flatMap(r => sel.map(m => vOf(m, r.id))).filter(v => v > 0.005)
        const cmin = celdas.length ? Math.min(...celdas) : 0, cmax = celdas.length ? Math.max(...celdas) : 1
        const maxCol = sel.map(m => Math.max(0, ...subItems.map(r => vOf(m, r.id))))
        const totCol = sel.map(m => grpTot(m, grupoBar))
        const tint = v => { const t = cmax > cmin ? (v - cmin) / (cmax - cmin) : 0; return { bg: hexA(bcol, 0.12 + t * 0.78), fg: t > 0.52 ? 'white' : '#4a5a67', fuerte: t > 0.52 } }
        return (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '12px' }}>
            {/* dona */}
            <div style={cardP}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '6px' }}>
                <span style={tit}>En qué se va · periodo</span>
                <span style={{ display: 'inline-flex', border: '0.5px solid ' + BORDE, borderRadius: '8px', overflow: 'hidden', fontSize: '10.5px' }}>
                  {[['op', 'Operativo', true], ['all', 'Todo', false]].map(([k, l, op]) => <button key={k} onClick={() => setDonaOp(op)} style={{ padding: '3px 9px', border: 'none', cursor: 'pointer', fontFamily: 'inherit', background: donaOp === op ? AZUL : 'white', color: donaOp === op ? 'white' : GRIS }}>{l}</button>)}
                </span>
              </div>
              {tot <= 0 ? <div style={{ fontSize: '12px', color: GRIS, padding: '10px 0' }}>Sin datos en el periodo.</div> : (
                <div style={{ display: 'flex', gap: '16px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <svg width="134" height="134" viewBox="0 0 140 140" style={{ flexShrink: 0 }}>
                    <circle cx="70" cy="70" r={Rd} fill="none" stroke="#eef3f7" strokeWidth="22" />
                    <g transform="rotate(-90 70 70)" fill="none" strokeWidth="22">
                      {arcos.map(a => <circle key={a.k} cx="70" cy="70" r={Rd} stroke={a.c} strokeDasharray={`${a.len} ${Cc - a.len}`} strokeDashoffset={-a.off} />)}
                    </g>
                    <text x="70" y="74" textAnchor="middle" style={{ fontSize: '13px', fontWeight: 500, fill: NAVY }}>{dinero(tot)}</text>
                  </svg>
                  <div style={{ fontSize: '11.5px', display: 'flex', flexDirection: 'column', gap: '5px', flex: 1, minWidth: '150px' }}>
                    {arcos.map(a => (
                      <div key={a.k} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ width: '10px', height: '10px', borderRadius: '2px', background: a.c, flexShrink: 0 }} />
                        <span style={{ flex: 1 }}>{a.l}</span>
                        <b style={{ fontWeight: 500 }}>{Math.round(a.pct * 100)}%</b>
                        <span style={{ color: '#9fb0bf', width: '72px', textAlign: 'right' }}>{dinero(a.v)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
            {/* desglose de un grupo por mes (subgrupo × mes) */}
            <div style={{ ...cardP, overflowX: 'auto' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '6px' }}>
                <span style={tit}>Grupo por mes · desglose</span>
                <select value={grupoBar} onChange={e => setGrupoBar(e.target.value)} style={{ ...inp, padding: '4px 8px', fontSize: '11.5px' }}>
                  {GRUPOS.map(([g, l]) => <option key={g} value={g}>{l}</option>)}
                </select>
              </div>
              {subItems.length === 0 ? (
                <div style={{ fontSize: '12px', color: GRIS, padding: '8px 0' }}>Sin desglose en el periodo.</div>
              ) : (<>
                <table style={{ borderCollapse: 'collapse', fontSize: '11.5px', width: '100%', minWidth: (120 + sel.length * 70) + 'px' }}>
                  <thead>
                    <tr style={{ color: '#9fb0bf' }}>
                      <th style={{ textAlign: 'left', padding: '4px 8px', fontWeight: 500, position: 'sticky', left: 0, background: 'white' }}>Subgrupo</th>
                      {sel.map(m => <th key={m} style={{ padding: '4px 8px', fontWeight: 500, textAlign: 'right' }}>{MESES[m - 1].slice(0, 3)}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {subItems.map(r => (
                      <tr key={r.id}>
                        <td style={{ padding: '3px 8px', whiteSpace: 'nowrap', position: 'sticky', left: 0, background: 'white', color: '#51606c' }}>{r.nombre}</td>
                        {sel.map((m, ci) => {
                          const v = vOf(m, r.id)
                          if (!(v > 0.005)) return <td key={m} style={{ padding: '7px 8px', textAlign: 'right', color: '#cdd9e5', border: '2px solid #fff' }}>—</td>
                          const c = tint(v); const top = Math.abs(v - maxCol[ci]) < 1e-9
                          return <td key={m} title={dinero(v)} style={{ padding: '7px 8px', textAlign: 'right', background: c.bg, color: c.fg, border: '2px solid #fff', borderRadius: '4px', fontWeight: c.fuerte ? 500 : 400, whiteSpace: 'nowrap' }}>{top ? '● ' : ''}{dinero(v)}</td>
                        })}
                      </tr>
                    ))}
                    <tr>
                      <td style={{ padding: '7px 8px', fontWeight: 500, position: 'sticky', left: 0, background: '#f3f7fb', borderTop: '0.5px solid #e6eef5', color: NAVY }}>Total {(GRP.find(g => g[0] === grupoBar) || [, 'grupo'])[1].toLowerCase()}</td>
                      {totCol.map((tv, ci) => (
                        <td key={ci} style={{ padding: '7px 8px', textAlign: 'right', fontWeight: 500, background: '#f3f7fb', borderTop: '0.5px solid #e6eef5', whiteSpace: 'nowrap', color: NAVY }}>{dinero(tv)}{ci > 0 ? deltaTxt(tv, totCol[ci - 1]) : null}</td>
                      ))}
                    </tr>
                  </tbody>
                </table>
                <div style={{ fontSize: '10px', color: '#9fb0bf', marginTop: '8px' }}>Color = cuánto se gastó (más oscuro, más). ● = lo más gastado del mes. Flecha del total = vs mes anterior.</div>
              </>)}
            </div>
          </div>
        )
      })()}

      <div style={{ fontSize: '10.5px', color: '#9fb0bf', marginTop: '8px' }}>Solo lectura. Para editar un mes, vuelve a “Mes”. La columna muestra la variación vs el mes anterior (verde = bajó, rojo = subió).</div>
    </div>
  )
}

// ===== Dashboard · resumen multi-finca del Cuadro presupuestal =====
const GRP = [
  ['BALANCEADO_LARVA', 'Balanceado y larva', '#51606c'],
  ['MATERIA_PRIMA', 'Insumos', '#BA7517'],
  ['MANO_OBRA', 'Mano de obra', '#1D9E75'],
  ['INDIRECTOS', 'Indirectos', '#0D6CB0'],
  ['OTROS_ADMIN', 'Otros administrativos', '#7F77DD'],
  ['ACTIVOS', 'Activos fijos', '#9fb0bf'],
  ['MEJORAS', 'Mejoras', '#D4537E'],
]
const grpInfo = k => GRP.find(g => g[0] === k) || [k, k, '#9fb0bf']
const PERIODOS = [[1, '1 mes'], [2, '2 meses'], [3, '3 meses'], [4, '4 meses']]
const ZONA_LBL = { jambeli: 'Jambelí', 'jambelí': 'Jambelí', puna: 'Puná', 'puná': 'Puná' }
const zlabel = z => ZONA_LBL[String(z || '').toLowerCase()] || (z ? z.charAt(0).toUpperCase() + z.slice(1) : z)

function Dashboard({ fincas, esJefe, setVista }) {
  const activas = useMemo(() => (fincas || []).filter(f => String(f.nombre).toUpperCase() !== 'PRUEBA'), [fincas])
  const zonas = useMemo(() => [...new Set(activas.map(f => f.zona).filter(Boolean))], [activas])
  const [zona, setZona] = useState('')
  const [sel, setSel] = useState(() => new Set(activas.map(f => f.id)))
  const [periodo, setPeriodo] = useState(1)
  const [ancla, setAncla] = useState(() => { const d = new Date(); return { anio: d.getFullYear(), mes: d.getMonth() + 1 } }) // mes de referencia
  const [operativo, setOperativo] = useState(true)
  const [grupoSel, setGrupoSel] = useState(null)
  const [hoverG, setHoverG] = useState(null)
  const [fincasOpen, setFincasOpen] = useState(false)
  const [data, setData] = useState(null)
  const [cargando, setCargando] = useState(true)
  const [modoDash, setModoDash] = useState('resumen')   // 'resumen' | 'comparar'

  const visibles = useMemo(() => activas.filter(f => !zona || f.zona === zona), [activas, zona])
  const idsSel = useMemo(() => visibles.filter(f => sel.has(f.id)).map(f => f.id), [visibles, sel])

  useEffect(() => {
    let vivo = true
    ;(async () => {
      setCargando(true)
      if (!idsSel.length) { if (vivo) { setData({ porFinca: [], grupos: {}, sub: {}, nMeses: 0 }); setCargando(false) } return }
      const { data: cms } = await supabase.schema('produccion').from('cuadro_mes')
        .select('id, finca_id, anio, mes, hadia_total, hadia_real').in('finca_id', idsSel)
        .order('anio', { ascending: false }).order('mes', { ascending: false })
      if (!vivo) return
      const anclaKey = ancla.anio * 12 + ancla.mes
      const porF = {}; (cms || []).forEach(r => { if (r.anio * 12 + r.mes <= anclaKey) (porF[r.finca_id] = porF[r.finca_id] || []).push(r) })
      const mesIds = []
      const porFinca = idsSel.map(fid => {
        const rows = (porF[fid] || []).slice(0, periodo); rows.forEach(r => mesIds.push(r.id))
        const n = rows.length, avg = c => n ? rows.reduce((s, r) => s + Number(r[c] || 0), 0) / n : 0
        const f = visibles.find(x => x.id === fid)
        return { id: fid, nombre: f?.nombre || '', zona: f?.zona, real: avg('hadia_real'), total: avg('hadia_total'), n }
      })
      let grupos = {}, sub = {}
      if (mesIds.length) {
        let vs = []   // paginar: con varias fincas×meses se pasa de 1000 filas
        for (let from = 0; ; from += 1000) {
          const r = await supabase.schema('produccion').from('cuadro_valor')
            .select('cuadro_mes_id, rubro_id, valor, rubro:rubro_id(grupo, nombre)').in('cuadro_mes_id', mesIds).range(from, from + 999)
          const chunk = r.data || []
          vs = vs.concat(chunk)
          if (chunk.length < 1000) break
        }
        if (!vivo) return
        const sv = await soloVerDe(idsSel); if (!vivo) return
        const fincaDe = {}; (cms || []).forEach(c => { fincaDe[c.id] = c.finca_id })
        vs.forEach(v => {
          const g = v.rubro?.grupo; if (!g) return
          if (sv.has(fincaDe[v.cuadro_mes_id] + ':' + v.rubro_id)) return
          grupos[g] = (grupos[g] || 0) + Number(v.valor || 0)
          ;(sub[g] = sub[g] || {})[v.rubro.nombre] = (sub[g][v.rubro.nombre] || 0) + Number(v.valor || 0)
        })
      }
      setData({ porFinca, grupos, sub, nMeses: Math.max(0, ...porFinca.map(x => x.n)) })
      setCargando(false)
    })()
    return () => { vivo = false }
  }, [JSON.stringify(idsSel), periodo, ancla.anio, ancla.mes])

  const toggleFinca = id => setSel(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  const conDato = (data?.porFinca || []).filter(f => f.n > 0)
  const promReal = conDato.length ? conDato.reduce((s, f) => s + f.real, 0) / conDato.length : 0
  const promTotal = conDato.length ? conDato.reduce((s, f) => s + f.total, 0) / conDato.length : 0
  const rango = arr => arr.length ? `$${num2(Math.min(...arr))}–${num2(Math.max(...arr))}` : '—'
  const maxBar = Math.max(1, ...conDato.map(f => f.total))

  // Gasto por grupo (dona): excluye balanceado+larva si operativo.
  const grupos = data?.grupos || {}
  const segs = GRP.filter(([k]) => (operativo ? k !== 'BALANCEADO_LARVA' : true)).map(([k, l, c]) => ({ k, l, c, v: grupos[k] || 0 })).filter(s => s.v > 0.005)
  const totGasto = segs.reduce((s, x) => s + x.v, 0)
  const R = 54, C = 2 * Math.PI * R
  let acc = 0
  const arcos = segs.map(s => { const len = totGasto ? (s.v / totGasto) * C : 0; const el = { ...s, len, off: acc, pct: totGasto ? s.v / totGasto : 0 }; acc += len; return el })
  const centroG = hoverG ? arcos.find(a => a.k === hoverG) : null

  const seldrill = grupoSel ? Object.entries(data?.sub?.[grupoSel] || {}).map(([n, v]) => ({ n, v })).sort((a, b) => b.v - a.v) : null

  return (
    <div style={{ fontFamily: 'Inter, system-ui, sans-serif', color: NAVY, padding: '1.4rem', background: '#eef2f6', minHeight: '100%' }}>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', marginBottom: '12px' }}>
        <div>
          <h1 style={{ fontSize: '21px', fontWeight: 500, margin: '0 0 2px' }}>Cuadro presupuestal · Dashboard</h1>
          <div style={{ fontSize: '12.5px', color: GRIS }}>{conDato.length} de {idsSel.length} fincas con datos{data?.nMeses ? ` · ${PERIODOS.find(p => p[0] === periodo)[1].toLowerCase()}` : ''}</div>
        </div>
        <span style={{ display: 'inline-flex', border: '0.5px solid ' + BORDE, borderRadius: '9px', overflow: 'hidden', fontSize: '12.5px' }}>
          <button onClick={() => setVista('finca')} style={{ padding: '7px 13px', border: 'none', cursor: 'pointer', fontFamily: 'inherit', background: 'white', color: GRIS }}>Por finca</button>
          <button onClick={() => setVista('dashboard')} style={{ padding: '7px 13px', border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 500, background: AZUL, color: 'white' }}>Dashboard</button>
        </span>
      </div>

      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '14px', fontSize: '12.5px' }}>
        <span style={{ display: 'inline-flex', border: '0.5px solid ' + BORDE, borderRadius: '9px', overflow: 'hidden', fontSize: '12px' }}>
          {[['resumen', 'Resumen'], ['comparar', 'Comparar']].map(([k, l]) => (
            <button key={k} onClick={() => setModoDash(k)} style={{ padding: '7px 13px', border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontWeight: modoDash === k ? 500 : 400, background: modoDash === k ? AZUL : 'white', color: modoDash === k ? 'white' : GRIS }}>{l}</button>
          ))}
        </span>
        {zonas.length > 0 && (
          <Dropdown label="Zona" value={zona ? zlabel(zona) : 'Todas'}>
            {[['', 'Todas'], ...zonas.map(z => [z, zlabel(z)])].map(([v, l]) => <DItem key={v} on={zona === v} onClick={() => setZona(v)}>{l}</DItem>)}
          </Dropdown>
        )}
        <span style={{ position: 'relative' }}>
          <button onClick={() => setFincasOpen(o => !o)} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', border: '0.5px solid ' + (fincasOpen ? AZUL : BORDE), borderRadius: '9px', padding: '7px 12px', background: 'white', cursor: 'pointer', fontFamily: 'inherit', color: fincasOpen ? AZUL : NAVY }}><b style={{ fontWeight: 500 }}>{sel.size} {sel.size === 1 ? 'finca' : 'fincas'}</b> <span style={{ color: '#9fb0bf' }}>▾</span></button>
          {fincasOpen && (<>
            <div onClick={() => setFincasOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
            <div style={{ position: 'absolute', top: 'calc(100% + 5px)', left: 0, zIndex: 41, background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '10px', boxShadow: '0 8px 24px rgba(2,40,71,.12)', padding: '8px', minWidth: '180px', maxHeight: '300px', overflowY: 'auto' }}>
              <div style={{ display: 'flex', gap: '6px', marginBottom: '6px' }}>
                <button onClick={() => setSel(new Set(visibles.map(f => f.id)))} style={{ ...inp, cursor: 'pointer', padding: '3px 9px', fontSize: '11px', color: AZUL, borderColor: AZUL }}>Todas</button>
                <button onClick={() => setSel(new Set())} style={{ ...inp, cursor: 'pointer', padding: '3px 9px', fontSize: '11px', color: GRIS }}>Ninguna</button>
              </div>
              {visibles.map(f => { const on = sel.has(f.id); return (
                <label key={f.id} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '5px 6px', fontSize: '12.5px', cursor: 'pointer', borderRadius: '6px' }} onMouseEnter={e => e.currentTarget.style.background = '#f3f7fb'} onMouseLeave={e => e.currentTarget.style.background = 'none'}>
                  <input type="checkbox" checked={on} onChange={() => toggleFinca(f.id)} /> {f.nombre}
                </label>
              ) })}
            </div>
          </>)}
        </span>

        <span style={{ width: '1px', height: '24px', background: '#e6edf3' }} />

        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', border: '0.5px solid ' + BORDE, borderRadius: '9px', padding: '4px 7px', background: 'white' }}>
          <button onClick={() => setAncla(a => { let y = a.anio, m = a.mes - 1; if (m < 1) { m = 12; y-- } return { anio: y, mes: m } })} style={{ border: 'none', background: 'none', cursor: 'pointer', color: GRIS, fontSize: '15px', fontFamily: 'inherit' }}>‹</button>
          <b style={{ fontWeight: 500, minWidth: '78px', textAlign: 'center', fontSize: '12px' }}>{MESES[ancla.mes - 1].slice(0, 3)} {ancla.anio}</b>
          <button onClick={() => setAncla(a => { let y = a.anio, m = a.mes + 1; if (m > 12) { m = 1; y++ } return { anio: y, mes: m } })} style={{ border: 'none', background: 'none', cursor: 'pointer', color: GRIS, fontSize: '15px', fontFamily: 'inherit' }}>›</button>
        </span>
        <Dropdown label="Promedio" value={(PERIODOS.find(p => p[0] === periodo) || PERIODOS[0])[1]}>
          {PERIODOS.map(([v, l]) => <DItem key={v} on={periodo === v} onClick={() => setPeriodo(v)}>{l}</DItem>)}
        </Dropdown>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '14px' }}>
        <div style={{ background: '#e7f6ef', borderRadius: '12px', padding: '13px 16px' }}>
          <div style={{ fontSize: '11px', color: VERDE }}>Ha·día REAL · Promedio</div>
          <div style={{ fontSize: '24px', fontWeight: 500, color: VERDE }}>${num2(promReal)}</div>
          <div style={{ fontSize: '10.5px', color: '#9fb0bf' }}>Va a la Rentabilidad · rango {rango(conDato.map(f => f.real))}</div>
        </div>
        <div style={{ background: '#eaf2fb', borderRadius: '12px', padding: '13px 16px' }}>
          <div style={{ fontSize: '11px', color: '#185FA5' }}>Ha·día COSTO (TOTAL) · Promedio</div>
          <div style={{ fontSize: '24px', fontWeight: 500, color: AZUL }}>${num2(promTotal)}</div>
          <div style={{ fontSize: '10.5px', color: '#9fb0bf' }}>Costo completo · rango {rango(conDato.map(f => f.total))}</div>
        </div>
      </div>

      {modoDash === 'comparar' ? (
        <ComparaFincas visibles={visibles} idsSel={idsSel} anio={ancla.anio} />
      ) : cargando ? (
        <div style={{ background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '12px', padding: '30px', textAlign: 'center', color: GRIS, fontSize: '13px' }}>Cargando…</div>
      ) : (<>
        <div style={{ border: '0.5px solid ' + BORDE, borderRadius: '12px', background: 'white', padding: '14px 16px', marginBottom: '14px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '12px' }}>
            <div style={{ fontSize: '11px', color: '#9fb0bf', textTransform: 'uppercase', letterSpacing: '.04em' }}>Ha·día por finca</div>
            <div style={{ fontSize: '10.5px', color: GRIS }}><span style={{ color: VERDE }}>■</span> Real &nbsp;<span style={{ color: AZUL }}>■</span> Total</div>
          </div>
          {conDato.length === 0 ? <div style={{ fontSize: '12.5px', color: GRIS, padding: '10px 0' }}>Ninguna finca seleccionada tiene Cuadro cargado en este periodo.</div> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '11px' }}>
              {[...conDato].sort((a, b) => b.real - a.real).map(f => (
                <div key={f.id} style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ width: '88px', fontSize: '12px', textAlign: 'right', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.nombre}</span>
                  <span style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '3px' }}>
                    <span style={{ height: '11px', borderRadius: '3px', background: VERDE, width: (100 * f.real / maxBar) + '%', minWidth: '2px' }} />
                    <span style={{ height: '11px', borderRadius: '3px', background: AZUL, width: (100 * f.total / maxBar) + '%', minWidth: '2px' }} />
                  </span>
                  <span style={{ fontSize: '11.5px', width: '118px', textAlign: 'right' }}><b style={{ color: VERDE, fontWeight: 500 }}>${num2(f.real)}</b> <span style={{ color: '#9fb0bf' }}>/ ${num2(f.total)}</span></span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div style={{ border: '0.5px solid ' + BORDE, borderRadius: '12px', background: 'white', padding: '14px 16px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
            <div style={{ fontSize: '11px', color: '#9fb0bf', textTransform: 'uppercase', letterSpacing: '.04em' }}>En qué se va</div>
            <span style={{ display: 'inline-flex', border: '0.5px solid ' + BORDE, borderRadius: '8px', overflow: 'hidden', fontSize: '11px' }}>
              <button onClick={() => setOperativo(true)} style={{ padding: '4px 10px', border: 'none', cursor: 'pointer', fontFamily: 'inherit', background: operativo ? AZUL : 'white', color: operativo ? 'white' : GRIS }}>Operativo</button>
              <button onClick={() => setOperativo(false)} style={{ padding: '4px 10px', border: 'none', cursor: 'pointer', fontFamily: 'inherit', background: !operativo ? AZUL : 'white', color: !operativo ? 'white' : GRIS }}>Todo el bruto</button>
            </span>
          </div>
          {totGasto <= 0 ? <div style={{ fontSize: '12.5px', color: GRIS }}>Sin datos de gasto en el periodo.</div> : (
            <div style={{ display: 'flex', gap: '20px', alignItems: 'center', flexWrap: 'wrap' }}>
              <svg width="150" height="150" viewBox="0 0 140 140" style={{ flexShrink: 0 }}>
                <circle cx="70" cy="70" r={R} fill="none" stroke="#eef3f7" strokeWidth="22" />
                <g transform="rotate(-90 70 70)" fill="none" strokeWidth="22">
                  {arcos.map(a => <circle key={a.k} cx="70" cy="70" r={R} stroke={a.c} strokeDasharray={`${a.len} ${C - a.len}`} strokeDashoffset={-a.off}
                    style={{ cursor: 'pointer', opacity: hoverG && hoverG !== a.k ? 0.4 : 1 }}
                    onMouseEnter={() => setHoverG(a.k)} onMouseLeave={() => setHoverG(null)} onClick={() => setGrupoSel(a.k)} />)}
                </g>
                <text x="70" y={centroG ? 64 : 68} textAnchor="middle" style={{ fontSize: '15px', fontWeight: 500, fill: NAVY }}>{centroG ? dinero(centroG.v) : dinero(totGasto)}</text>
                <text x="70" y={centroG ? 80 : 84} textAnchor="middle" style={{ fontSize: '9px', fill: '#9fb0bf' }}>{centroG ? `${grpInfo(centroG.k)[1]} · ${Math.round(centroG.pct * 100)}%` : (operativo ? 'operativo' : 'bruto')}</text>
              </svg>
              <div style={{ fontSize: '11.5px', display: 'flex', flexDirection: 'column', gap: '6px', flex: 1, minWidth: '180px' }}>
                {arcos.map(a => (
                  <div key={a.k} onMouseEnter={() => setHoverG(a.k)} onMouseLeave={() => setHoverG(null)} onClick={() => setGrupoSel(a.k)}
                    style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', padding: '3px 6px', borderRadius: '6px', background: hoverG === a.k ? '#f3f7fb' : 'transparent' }}>
                    <span style={{ width: '10px', height: '10px', borderRadius: '2px', background: a.c, flexShrink: 0 }} />
                    <span style={{ flex: 1 }}>{a.l}</span>
                    <b style={{ fontWeight: 500 }}>{Math.round(a.pct * 100)}%</b>
                    <span style={{ color: '#9fb0bf', width: '78px', textAlign: 'right' }}>{dinero(a.v)}</span>
                  </div>
                ))}
                <div style={{ fontSize: '10px', color: '#9fb0bf', marginTop: '2px' }}>Pasa el cursor para resaltar · clic para ver el detalle del grupo.</div>
              </div>
            </div>
          )}

          {seldrill && (
            <div style={{ borderTop: '0.5px solid #eef3f7', marginTop: '14px', paddingTop: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                <div style={{ fontSize: '12.5px' }}><b style={{ color: grpInfo(grupoSel)[2], fontWeight: 500 }}>{grpInfo(grupoSel)[1]}</b> <span style={{ color: '#9fb0bf' }}>· detalle</span></div>
                <button onClick={() => setGrupoSel(null)} style={{ ...inp, cursor: 'pointer', padding: '4px 10px', fontSize: '11.5px', color: GRIS }}>Cerrar</button>
              </div>
              {(() => { const mx = Math.max(1, ...seldrill.map(s => s.v)); const tot = seldrill.reduce((a, s) => a + s.v, 0) || 1; const gl = grpInfo(grupoSel)[1]; const clean = n => { const t = String(n).replace(new RegExp('^' + gl + '\\s*·\\s*', 'i'), ''); return t ? t.charAt(0).toUpperCase() + t.slice(1) : t }; return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {seldrill.filter(s => s.v > 0.005).map(s => (
                    <div key={s.n}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', fontSize: '11.5px', marginBottom: '3px' }}>
                        <span>{clean(s.n)}</span><span><b style={{ fontWeight: 500 }}>{Math.round(s.v / tot * 100)}%</b> <span style={{ color: '#9fb0bf' }}>· {dinero(s.v)}</span></span>
                      </div>
                      <div style={{ height: '10px', borderRadius: '3px', background: grpInfo(grupoSel)[2], width: (100 * s.v / mx) + '%', minWidth: '2px' }} />
                    </div>
                  ))}
                </div>
              ) })()}
            </div>
          )}
        </div>
      </>)}
    </div>
  )
}

function Dropdown({ label, value, children }) {
  const [open, setOpen] = useState(false)
  return (
    <span style={{ position: 'relative' }}>
      <button onClick={() => setOpen(o => !o)} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', border: '0.5px solid ' + (open ? AZUL : BORDE), borderRadius: '9px', padding: '7px 12px', fontSize: '12.5px', background: 'white', cursor: 'pointer', fontFamily: 'inherit', color: NAVY }}>
        {label && <span style={{ color: '#9fb0bf' }}>{label}</span>} <b style={{ fontWeight: 500 }}>{value}</b> <span style={{ color: '#9fb0bf' }}>▾</span>
      </button>
      {open && (<>
        <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
        <div onClick={() => setOpen(false)} style={{ position: 'absolute', top: 'calc(100% + 5px)', left: 0, zIndex: 41, background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '10px', boxShadow: '0 8px 24px rgba(2,40,71,.12)', padding: '5px', minWidth: '150px' }}>
          {children}
        </div>
      </>)}
    </span>
  )
}
function DItem({ on, onClick, children }) {
  return <button onClick={onClick} style={{ display: 'block', width: '100%', textAlign: 'left', border: 'none', background: on ? '#f1f6fb' : 'none', fontFamily: 'inherit', cursor: 'pointer', borderRadius: '7px', padding: '7px 10px', fontSize: '12.5px', color: on ? AZUL : NAVY, fontWeight: on ? 500 : 400 }}
    onMouseEnter={e => { if (!on) e.currentTarget.style.background = '#f6f9fb' }} onMouseLeave={e => { if (!on) e.currentTarget.style.background = 'none' }}>{children}</button>
}

// ===== Comparar fincas · líneas interactivas por mes =====
const FINCA_COLORS = ['#0D6CB0', '#BA7517', '#1D9E75', '#D4537E', '#7F77DD', '#378ADD', '#993C1D', '#0F6E56', '#854F0B', '#51606c']
// métricas: ha·día TOTAL/REAL + cada grupo "por ha·día" (comparable entre fincas)
const METRICAS = [['hadia_real', 'ha·día REAL'], ['hadia_total', 'ha·día TOTAL'],
  ...GRP.filter(([k]) => k !== 'BALANCEADO_LARVA').map(([k, l]) => ['g:' + k, l])]
// escala del mapa de calor: verde (barato) → rojo (caro)
const HEAT = [['#E1F5EE', '#0F6E56'], ['#C0DD97', '#27500A'], ['#FAC775', '#854F0B'], ['#F09595', '#A32D2D'], ['#E24B4A', '#ffffff']]
const heatColor = (v, min, max) => HEAT[max > min ? Math.min(4, Math.floor((v - min) / (max - min) * 5)) : 0]

function ComparaFincas({ visibles, idsSel, anio }) {
  const [metrica, setMetrica] = useState('hadia_real')
  const [data, setData] = useState(null)
  const [cargando, setCargando] = useState(true)
  const [mesesSel, setMesesSel] = useState([])
  const [hover, setHover] = useState(null)   // índice de mes resaltado
  const wrapRef = useRef(null)
  const [cw, setCw] = useState(680)          // ancho real del gráfico (alto fijo)
  const [base, setBase] = useState('hadia')  // 'hadia' (÷ ha ÷ días) | 'hectarea' (÷ ha) | 'total' ($ del mes)
  const [subSel, setSubSel] = useState(null)  // subgrupo elegido dentro de un grupo (null = todo el grupo)

  // mide el ancho del contenedor para que el SVG tenga alto fijo (no gigante)
  useEffect(() => {
    const el = wrapRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(es => { for (const e of es) setCw(e.contentRect.width) })
    ro.observe(el); setCw(el.clientWidth || 680)
    return () => ro.disconnect()
  }, [cargando])

  useEffect(() => {
    let vivo = true
    ;(async () => {
      setCargando(true)
      if (!idsSel.length) { if (vivo) { setData({ porFinca: {}, meses: [] }); setCargando(false) } return }
      const { data: cms } = await supabase.schema('produccion').from('cuadro_mes')
        .select('id, finca_id, mes, hectareas, dias, hadia_total, hadia_real').in('finca_id', idsSel).eq('anio', anio)
      const ids = (cms || []).map(c => c.id)
      // paginar: Supabase corta a 1000 filas y cuadro_valor de muchas fincas×meses son miles
      let vs = []
      if (ids.length) {
        for (let from = 0; ; from += 1000) {
          const r = await supabase.schema('produccion').from('cuadro_valor')
            .select('cuadro_mes_id, rubro_id, valor, rubro:rubro_id(grupo, nombre)').in('cuadro_mes_id', ids)
            .range(from, from + 999)
          const chunk = r.data || []
          vs = vs.concat(chunk)
          if (chunk.length < 1000) break
        }
      }
      const sv = await soloVerDe(idsSel)
      if (!vivo) return
      const byId = {}; (cms || []).forEach(c => { byId[c.id] = c })
      const porFinca = {}
      ;(cms || []).forEach(c => {
        (porFinca[c.finca_id] = porFinca[c.finca_id] || {})[c.mes] = {
          ht: Number(c.hadia_total) || 0, hr: Number(c.hadia_real) || 0,
          ha: Number(c.hectareas) || 0, dias: Number(c.dias) || 0,
          div: (Number(c.hectareas) || 0) * (Number(c.dias) || 0), grupos: {}, sub: {},
        }
      })
      vs.forEach(v => {
        const c = byId[v.cuadro_mes_id]; const g = v.rubro?.grupo; if (!c || !g) return
        if (sv.has(c.finca_id + ':' + v.rubro_id)) return
        const node = porFinca[c.finca_id]?.[c.mes]; if (!node) return
        node.grupos[g] = (node.grupos[g] || 0) + Number(v.valor || 0)
        const sn = v.rubro?.nombre; if (sn) (node.sub[g] = node.sub[g] || {})[sn] = (node.sub[g][sn] || 0) + Number(v.valor || 0)
      })
      const meses = [...new Set((cms || []).map(c => c.mes))].sort((a, b) => a - b)
      setData({ porFinca, meses }); setMesesSel(meses); setCargando(false)
    })()
    return () => { vivo = false }
  }, [JSON.stringify(idsSel), anio])

  if (cargando) return <div style={{ background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '12px', padding: '30px', textAlign: 'center', color: GRIS, fontSize: '13px' }}>Cargando…</div>
  const mesesAll = data?.meses || []
  if (!idsSel.length || !mesesAll.length) return <div style={{ background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '12px', padding: '30px', textAlign: 'center', color: GRIS, fontSize: '13px' }}>Elige fincas con Cuadro cargado para comparar.</div>
  const sel = (mesesSel.length ? mesesSel : mesesAll).slice().sort((a, b) => a - b)
  const toggleMes = m => setMesesSel(cur => { const b = cur.length ? cur : mesesAll; const n = b.includes(m) ? b.filter(x => x !== m) : [...b, m]; return n.length ? n : b })
  const esGrupo = metrica.startsWith('g:')
  const grpSel = esGrupo ? metrica.slice(2) : null
  // subgrupos disponibles para el grupo elegido (en las fincas y meses visibles), de mayor a menor gasto
  const subStats = {}
  if (grpSel) idsSel.forEach(fid => sel.forEach(m => { const o = data.porFinca[fid]?.[m]?.sub?.[grpSel]; if (o) Object.entries(o).forEach(([k, v]) => { if (v > 0.005) subStats[k] = (subStats[k] || 0) + v }) }))
  const subsDeGrupo = Object.entries(subStats).sort((a, b) => b[1] - a[1]).map(e => e[0])
  const subActivo = subSel && subsDeGrupo.includes(subSel) ? subSel : null
  const totalM = base === 'total'   // $ del mes (como el Cuadro)
  const porHa = base === 'hectarea' // $/ha del mes
  const fmtV = v => totalM ? dinero(v) : '$' + num2(v)
  const hcell = v => totalM ? (v >= 1000 ? Math.round(v / 1000) + 'k' : String(Math.round(v))) : String(Math.round(v))  // compacto para celdas
  // normaliza un monto ($ del mes) según la base elegida
  const norm = (raw, n) => totalM ? raw : porHa ? (n.ha ? raw / n.ha : null) : (n.div ? raw / n.div : null)
  const valOf = (fid, m) => {
    const n = data.porFinca[fid]?.[m]; if (!n) return null
    if (metrica === 'hadia_total') return totalM ? n.ht * n.div : porHa ? n.ht * n.dias : n.ht
    if (metrica === 'hadia_real') return totalM ? n.hr * n.div : porHa ? n.hr * n.dias : n.hr
    const raw = subActivo ? (n.sub?.[grpSel]?.[subActivo] || 0) : (n.grupos[grpSel] || 0)
    return norm(raw, n)
  }
  const series = idsSel.map((fid, i) => {
    const f = visibles.find(x => x.id === fid)
    return { fid, nombre: f?.nombre || '', color: FINCA_COLORS[i % FINCA_COLORS.length], pts: sel.map(m => valOf(fid, m)) }
  }).filter(s => s.pts.some(v => v != null))
  const todos = series.flatMap(s => s.pts).filter(v => v != null)
  const ymin = todos.length ? Math.min(...todos) : 0, ymax = todos.length ? Math.max(...todos) : 1
  const pad = (ymax - ymin) * 0.15 || 1
  const lo = Math.max(0, ymin - pad), hi = ymax + pad
  const W = Math.max(360, Math.round(cw)), H = 230, L = 48, R = 14, T = 16, B = 34
  const n = sel.length
  const px = i => n <= 1 ? (L + (W - L - R) / 2) : L + i * (W - L - R) / (n - 1)
  const py = v => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B)
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(t => lo + t * (hi - lo))
  const onMove = e => {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = (e.clientX - rect.left) / rect.width * W
    let best = 0, bd = Infinity
    for (let i = 0; i < n; i++) { const d = Math.abs(px(i) - x); if (d < bd) { bd = d; best = i } }
    setHover(best)
  }
  const metLabel = ((METRICAS.find(m => m[0] === metrica) || [])[1] || '') + (subActivo ? ' · ' + subActivo : '')
  // ranking (promedio del periodo, más barata primero) y variación del periodo (último vs primero)
  const ranking = series.map(s => {
    const def = s.pts.filter(v => v != null)
    const avg = def.length ? def.reduce((a, b) => a + b, 0) / def.length : null
    const first = s.pts.find(v => v != null), last = [...s.pts].reverse().find(v => v != null)
    const chg = (first != null && last != null && first !== 0) ? (last - first) / Math.abs(first) : null
    return { ...s, avg, chg }
  }).filter(r => r.avg != null).sort((a, b) => a.avg - b.avg)
  const maxAvg = Math.max(1, ...ranking.map(r => r.avg))
  const cells = series.flatMap(s => s.pts).filter(v => v != null)
  const cmin = cells.length ? Math.min(...cells) : 0, cmax = cells.length ? Math.max(...cells) : 1
  const card = { border: '0.5px solid ' + BORDE, borderRadius: '12px', background: 'white', padding: '14px 16px' }
  const tit = { fontSize: '11px', color: '#9fb0bf', textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: '12px' }
  return (
   <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
    <div style={card}>
      {/* métrica */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '7px', flexWrap: 'wrap', marginBottom: '10px' }}>
        <span style={{ fontSize: '10.5px', color: '#9fb0bf', textTransform: 'uppercase', letterSpacing: '.03em' }}>Métrica</span>
        {METRICAS.map(([k, l]) => {
          const on = metrica === k
          // al elegir métrica, ajusta la base: grupos → $ del mes (miles); ha·día/real → por ha·día
          return <button key={k} onClick={() => { setMetrica(k); setSubSel(null); setBase(k.startsWith('g:') ? 'total' : 'hadia') }} style={{ padding: '4px 10px', fontSize: '11.5px', fontFamily: 'inherit', borderRadius: '8px', cursor: 'pointer', border: '0.5px solid ' + (on ? AZUL : BORDE), background: on ? '#eaf2fb' : 'white', color: on ? '#185FA5' : GRIS, fontWeight: on ? 500 : 400 }}>{l}</button>
        })}
        <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
          <span style={{ display: 'inline-flex', border: '0.5px solid ' + BORDE, borderRadius: '8px', overflow: 'hidden', fontSize: '11px' }}>
            {[['hadia', 'Por ha·día'], ['hectarea', 'Por hectárea'], ['total', '$ del mes']].map(([k, l]) => (
              <button key={k} onClick={() => setBase(k)} style={{ padding: '3px 9px', border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontWeight: base === k ? 500 : 400, background: base === k ? AZUL : 'white', color: base === k ? 'white' : GRIS }}>{l}</button>
            ))}
          </span>
          <span style={{ fontSize: '10.5px', color: '#9fb0bf' }}>{anio}</span>
        </span>
      </div>
      {/* subgrupo (solo cuando la métrica es un grupo) */}
      {esGrupo && subsDeGrupo.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginBottom: '12px', padding: '8px 10px', background: '#f6f9fb', borderRadius: '9px' }}>
          <span style={{ fontSize: '10.5px', color: '#9fb0bf', textTransform: 'uppercase', letterSpacing: '.03em', marginRight: '2px' }}>Subgrupo</span>
          {[[null, 'Todos'], ...subsDeGrupo.map(s => [s, s])].map(([v, l]) => {
            const on = subActivo === v || (v === null && !subActivo)
            return <button key={l} onClick={() => setSubSel(v)} style={{ padding: '3px 9px', fontSize: '11.5px', fontFamily: 'inherit', borderRadius: '7px', cursor: 'pointer', border: '0.5px solid ' + (on ? AZUL : BORDE), background: on ? '#eaf2fb' : 'white', color: on ? '#185FA5' : GRIS, fontWeight: on ? 500 : 400 }}>{l}</button>
          })}
        </div>
      )}
      {/* meses */}
      <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', marginBottom: '12px' }}>
        <span style={{ fontSize: '11px', color: GRIS, alignSelf: 'center', marginRight: '2px' }}>Meses:</span>
        {mesesAll.map(m => { const on = sel.includes(m); return <button key={m} onClick={() => toggleMes(m)} style={{ padding: '3px 9px', fontSize: '11px', fontFamily: 'inherit', borderRadius: '7px', cursor: 'pointer', border: '0.5px solid ' + (on ? AZUL : BORDE), background: on ? '#eaf2fb' : 'white', color: on ? '#185FA5' : GRIS, fontWeight: on ? 500 : 400 }}>{MESES[m - 1].slice(0, 3)}</button> })}
      </div>
      {series.length === 0 ? (
        <div style={{ fontSize: '12.5px', color: GRIS, padding: '20px 0', textAlign: 'center' }}>Las fincas seleccionadas no tienen datos de “{metLabel}” en estos meses.</div>
      ) : (
        <div ref={wrapRef} style={{ position: 'relative' }}>
          <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" style={{ display: 'block' }} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
            {ticks.map((t, i) => (
              <g key={i}>
                <line x1={L} y1={py(t)} x2={W - R} y2={py(t)} stroke="#f1f5f9" />
                <text x={L - 6} y={py(t) + 3} textAnchor="end" style={{ fontSize: '10px', fill: '#9fb0bf' }}>{fmtV(t)}</text>
              </g>
            ))}
            {sel.map((m, i) => <text key={m} x={px(i)} y={H - 12} textAnchor="middle" style={{ fontSize: '11px', fill: '#7d8fa0' }}>{MESES[m - 1].slice(0, 3)}</text>)}
            {hover != null && <line x1={px(hover)} y1={T} x2={px(hover)} y2={H - B} stroke="#cdd9e5" strokeDasharray="3 3" />}
            {series.map(s => {
              const pts = s.pts.map((v, i) => v == null ? null : `${px(i)},${py(v)}`).filter(Boolean).join(' ')
              return <polyline key={s.fid} points={pts} fill="none" stroke={s.color} strokeWidth="2.5" strokeLinejoin="round" />
            })}
            {series.map(s => s.pts.map((v, i) => v == null ? null : (
              <circle key={s.fid + '-' + i} cx={px(i)} cy={py(v)} r={hover === i ? 5 : 3} fill={s.color} />
            )))}
          </svg>
          {hover != null && (() => {
            const left = px(hover) / W * 100
            const flip = left > 60
            return (
              <div style={{ position: 'absolute', top: '6px', left: flip ? 'auto' : `calc(${left}% + 10px)`, right: flip ? `calc(${100 - left}% + 10px)` : 'auto', background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '9px', boxShadow: '0 6px 18px rgba(2,40,71,.12)', padding: '8px 10px', fontSize: '11.5px', pointerEvents: 'none', minWidth: '130px' }}>
                <div style={{ fontWeight: 500, marginBottom: '5px' }}>{MESES[sel[hover] - 1]} {anio}</div>
                {[...series].map(s => ({ s, v: s.pts[hover] })).sort((a, b) => (b.v ?? -1) - (a.v ?? -1)).map(({ s, v }) => (
                  <div key={s.fid} style={{ display: 'flex', alignItems: 'center', gap: '7px', padding: '1.5px 0' }}>
                    <span style={{ width: '9px', height: '9px', borderRadius: '2px', background: s.color, flexShrink: 0 }} />
                    <span style={{ flex: 1, color: '#51606c' }}>{s.nombre}</span>
                    <b style={{ fontWeight: 500 }}>{v == null ? '—' : fmtV(v)}</b>
                  </div>
                ))}
              </div>
            )
          })()}
        </div>
      )}
      {/* leyenda */}
      <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', marginTop: '12px' }}>
        {series.map(s => (
          <span key={s.fid} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '11.5px', color: '#51606c' }}>
            <span style={{ width: '14px', height: '3px', borderRadius: '2px', background: s.color }} /> {s.nombre}
          </span>
        ))}
      </div>
      <div style={{ fontSize: '10.5px', color: '#9fb0bf', marginTop: '10px' }}>Pasa el cursor para ver el valor de cada finca. {totalM ? '“$ del mes” son los montos tal cual el Cuadro.' : porHa ? 'Por hectárea (÷ hectáreas) = gasto por ha del mes, comparable entre fincas de distinto tamaño.' : 'Por ha·día (÷ hectáreas ÷ días) para comparar fincas de distinto tamaño; usa “$ del mes” para cuadrar con el Cuadro.'}</div>
    </div>

    {/* RANKING */}
    {ranking.length > 0 && (
      <div style={card}>
        <div style={tit}>Ranking · {metLabel} · promedio del periodo</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '9px', fontSize: '12.5px' }}>
          {ranking.map((r, i) => {
            const c = heatColor(r.avg, cmin, cmax)
            return (
              <div key={r.fid} style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <span style={{ width: '16px', color: '#9fb0bf', textAlign: 'right', fontSize: '11px' }}>{i + 1}</span>
                <span style={{ width: '96px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.nombre}</span>
                <span style={{ flex: 1, background: '#eef3f7', borderRadius: '5px', height: '15px', position: 'relative', minWidth: '40px' }}>
                  <span style={{ position: 'absolute', left: 0, top: 0, height: '15px', borderRadius: '5px', background: c[0], width: Math.max(3, 100 * r.avg / maxAvg) + '%' }} />
                </span>
                <span style={{ width: '74px', textAlign: 'right', fontWeight: 500 }}>{fmtV(r.avg)}</span>
                <span style={{ width: '48px', textAlign: 'right', fontSize: '11px', color: r.chg == null ? '#b8c4ce' : r.chg > 0.005 ? ROJO : r.chg < -0.005 ? VERDE : '#b8c4ce' }}>
                  {r.chg == null ? '—' : (Math.abs(r.chg) < 0.005 ? '0%' : (r.chg > 0 ? '▲' : '▼') + Math.abs(Math.round(r.chg * 100)) + '%')}
                </span>
              </div>
            )
          })}
        </div>
        <div style={{ fontSize: '10.5px', color: '#9fb0bf', marginTop: '10px' }}>De más barata (verde) a más cara (roja). La flecha = cambio del periodo (último mes vs primero).</div>
      </div>
    )}

    {/* MAPA DE CALOR */}
    {series.length > 0 && sel.length > 0 && (
      <div style={card}>
        <div style={tit}>Mapa de calor · {metLabel} · finca × mes</div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ borderCollapse: 'collapse', fontSize: '11.5px', width: '100%', tableLayout: 'fixed', minWidth: (108 + sel.length * 42) + 'px' }}>
            <thead>
              <tr style={{ color: '#9fb0bf' }}>
                <th style={{ textAlign: 'left', padding: '4px 8px', fontWeight: 500, position: 'sticky', left: 0, background: 'white', width: '108px' }}>Finca</th>
                {sel.map(m => <th key={m} style={{ padding: '4px 6px', fontWeight: 500 }}>{MESES[m - 1].slice(0, 3)}</th>)}
              </tr>
            </thead>
            <tbody>
              {series.map(s => (
                <tr key={s.fid}>
                  <td style={{ padding: '3px 8px', whiteSpace: 'nowrap', position: 'sticky', left: 0, background: 'white' }}>{s.nombre}</td>
                  {s.pts.map((v, i) => {
                    if (v == null) return <td key={i} style={{ padding: '7px 6px', textAlign: 'center', color: '#cdd9e5', border: '2px solid #fff' }}>—</td>
                    const c = heatColor(v, cmin, cmax)
                    return <td key={i} title={fmtV(v)} style={{ padding: '7px 6px', textAlign: 'center', background: c[0], color: c[1], border: '2px solid #fff', borderRadius: '4px', fontWeight: 500, whiteSpace: 'nowrap' }}>{hcell(v)}</td>
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '12px', fontSize: '10.5px', color: '#7d8fa0' }}>
          <span>Más barato</span>
          {HEAT.map((c, i) => <span key={i} style={{ width: '18px', height: '12px', background: c[0], borderRadius: '2px' }} />)}
          <span>Más caro</span>
        </div>
      </div>
    )}

    {/* DESGLOSE finca × subgrupo (cuando la métrica es un grupo) */}
    {esGrupo && subsDeGrupo.length > 0 && series.length > 0 && (() => {
      const subVal = (fid, s) => {
        const vals = sel.map(m => { const n = data.porFinca[fid]?.[m]; if (!n) return null; const raw = n.sub?.[grpSel]?.[s] || 0; return norm(raw, n) }).filter(v => v != null)
        return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null
      }
      const filas = series.map(s => ({ fid: s.fid, nombre: s.nombre, vals: subsDeGrupo.map(sg => subVal(s.fid, sg)) }))
      const todosC = filas.flatMap(f => f.vals).filter(v => v != null)
      const dmin = todosC.length ? Math.min(...todosC) : 0, dmax = todosC.length ? Math.max(...todosC) : 1
      const gl = (GRP.find(g => g[0] === grpSel) || [, 'grupo'])[1].toLowerCase()
      const baseLbl = totalM ? '$ del mes' : porHa ? 'por hectárea' : 'por ha·día'
      return (
        <div style={card}>
          <div style={tit}>Desglose · {gl} · {baseLbl} · finca × subgrupo{data.nMeses || sel.length > 1 ? ' · promedio del periodo' : ''}</div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'collapse', fontSize: '11.5px', width: '100%', minWidth: (120 + subsDeGrupo.length * 72) + 'px' }}>
              <thead>
                <tr style={{ color: '#9fb0bf' }}>
                  <th style={{ textAlign: 'left', padding: '4px 8px', fontWeight: 500, position: 'sticky', left: 0, background: 'white' }}>Finca</th>
                  {subsDeGrupo.map(sg => <th key={sg} style={{ padding: '4px 8px', fontWeight: 500, textAlign: 'right', whiteSpace: 'nowrap' }}>{sg}</th>)}
                </tr>
              </thead>
              <tbody>
                {filas.map(f => (
                  <tr key={f.fid}>
                    <td style={{ padding: '3px 8px', whiteSpace: 'nowrap', position: 'sticky', left: 0, background: 'white' }}>{f.nombre}</td>
                    {f.vals.map((v, i) => {
                      if (v == null) return <td key={i} style={{ padding: '7px 8px', textAlign: 'center', color: '#cdd9e5', border: '2px solid #fff' }}>—</td>
                      const c = heatColor(v, dmin, dmax)
                      return <td key={i} title={fmtV(v)} style={{ padding: '7px 8px', textAlign: 'right', background: c[0], color: c[1], border: '2px solid #fff', borderRadius: '4px', fontWeight: 500, whiteSpace: 'nowrap' }}>{hcell(v)}</td>
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '12px', fontSize: '10.5px', color: '#7d8fa0' }}>
            <span>Más barato</span>
            {HEAT.map((c, i) => <span key={i} style={{ width: '18px', height: '12px', background: c[0], borderRadius: '2px' }} />)}
            <span>Más caro</span>
            <span style={{ marginLeft: '8px' }}>Clic en un subgrupo arriba para verlo en la línea y el ranking.</span>
          </div>
        </div>
      )
    })()}
   </div>
  )
}
