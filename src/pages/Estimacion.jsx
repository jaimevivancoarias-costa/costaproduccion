import { useState, useEffect, useMemo, useCallback, useRef, Fragment } from 'react'
import { supabase } from '../lib/supabase'
import { traerTodo } from '../lib/traerTodo'
import { finConsumo, ventana14, ventanaFlat, diasSinRegistro, DIAS_MINIMOS } from '../lib/consumo'
import { hoyISO, corta, cortita, lunesDe, sumarDias, miles, dinero } from '../lib/fechas'
import { estimar, cfgFinca, PARAM, sobrevDe, proyectarAMeta } from '../lib/estimacion'
import { TABLA_CRECIMIENTO } from '../lib/estimacionTabla'
import { construirDias, nivelCambio as nivelCambioDe, planVsEjecutado } from '../lib/calendario'
import { diasAMeta, ritmoPropio } from '../lib/centroControl'
import { plataPiscina } from '../lib/ccPlata'
import { larvaViva } from '../lib/ccResumen'
import { TablaCosecha } from './CentroControlPiscina'
import EstimacionPrecios from './EstimacionPrecios'
import { precioPorGramaje, ENT_TALLAS, COLA_TALLAS, ENT_LISTA_DEF, COLA_LISTA_DEF, REND_ENTERO_DEF, REND_COLA_DEF, CV_DEF } from '../lib/precios'

const NAVY = '#022847', AZUL = '#0D6CB0', BORDE = '#dce6ef', GRIS = '#7d8fa0'
const VERDE = '#0F6E56', AMBAR = '#854F0B', ROJO = '#8A2F2E'
const num1 = n => Number(n || 0).toLocaleString('es-EC', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const num2 = n => Number(n || 0).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const num3 = n => Number(n || 0).toLocaleString('es-EC', { minimumFractionDigits: 3, maximumFractionDigits: 3 })
// Semáforo de cumplimiento: 90–110% verde · 80–90 o 110–120 ámbar · <80 o >120 rojo.
const cumColor = r => r == null ? GRIS : (r >= 0.90 && r <= 1.10) ? VERDE : (r >= 0.80 && r <= 1.20) ? AMBAR : ROJO
const pct0 = n => Math.round(Number(n || 0) * 100) + '%'
const diasEntre = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000)
const domingoDe = iso => sumarDias(lunesDe(iso), 6)
const sg1 = n => (Number(n) >= 0 ? '+' : '−') + num1(Math.abs(Number(n)))
// Estado contra la curva real de las fincas (el mismo del Resumen de producción).
const TONO_CC = { verde: 'ok', amarillo: 'alerta', rojo: 'malo' }

const SOB_CREIBLE = 0.95   // sobre esto, la biomasa de esa columna no se cree

// Nivel de confianza según la diferencia entre biomasa por consumo y densidad.
function nivelBiomasa(difPct) {
  if (difPct <= 0.15) return { nivel: 'consistente', confianza: 'alta', bloquea: false, color: VERDE }
  if (difPct <= 0.25) return { nivel: 'precaución', confianza: 'media', bloquea: false, color: AMBAR }
  if (difPct <= 0.50) return { nivel: 'validación requerida', confianza: 'baja', bloquea: true, color: AMBAR }
  return { nivel: 'conflicto crítico', confianza: 'baja', bloquea: true, color: ROJO }
}

// Capacidad de biomasa por tolva (fija): cada tolva soporta 10.000 lb de biomasa.
const CAP_TOLVA_LB = 10000
const motivoInsuf = v => !v.semanaCompleta ? 'aún no completa una semana comiendo' : `solo ${v.fed7} día(s) con balanceado en la semana`
// Estado de confiabilidad a partir de la ventana. Separa la ESTIMACIÓN (si se
// puede calcular biomasa) del PLAN (si esa dosis se puede aplicar): los ayunos
// no bloquean el cálculo, pero sí condicionan aplicar la dosis.
//   0-2 ayunos: aplicable si lo demás pasa · 3-4: confirmar motivo antes de aplicar
//   5+: solo simulación, revisión obligatoria · sin semana completa o con muy pocas cargas: no estima.
function confiabilidadDe(v) {
  if (!v.valido) return { txt: cap(motivoInsuf(v)), color: ROJO, plan: 'bloqueado' }
  const avisos = []
  let plan = 'aplicable'
  if (v.ayuno >= 5) { avisos.push(`simulación · revisión obligatoria (${v.ayuno} ayunos)`); plan = 'simulacion' }
  else if (v.ayuno >= 3) { avisos.push(`confirmar motivo de ayunos (${v.ayuno})`); plan = 'confirmar' }
  if (v.tend != null && (v.tend > 0.20 || v.tend < -0.15)) avisos.push(`revisar tendencia ${(v.tend >= 0 ? '+' : '') + Math.round(v.tend * 100)}%`)
  if (v.conflicto) avisos.push('conflicto alimentó+ayuno')
  if (v.duplicado) avisos.push('posible duplicado')
  if (!avisos.length) return { txt: 'Consumo confiable', color: VERDE, plan }
  return { txt: avisos.map(cap).join(' · '), color: plan === 'simulacion' || v.conflicto ? ROJO : AMBAR, plan }
}
const difBio = e => { const mx = Math.max(e.biomasaConsumo, e.biomasaDensidad), mn = Math.min(e.biomasaConsumo, e.biomasaDensidad); return mx > 0 ? (mx - mn) / mx : 0 }

// Vigencia de una validación manual de biomasa. Vence al ocurrir lo PRIMERO de:
// un muestreo nuevo posterior a fecha_ref, 7 días desde fecha_ref, o que la biomasa
// ponderada nueva difiera >10% de la validada. (El cambio de ciclo se maneja solo:
// otra validación tiene otro ciclo_id.)
function vigenciaDe(vald, fila, biomasaPonder, hasta) {
  const ref = vald.fecha_ref || (vald.validada_en ? vald.validada_en.slice(0, 10) : hasta)
  const dias = diasEntre(ref, hasta)
  const difPond = vald.valor_lb > 0 ? Math.abs(biomasaPonder - base100(vald)) / base100(vald) : 0
  const motivos = []
  if (fila.ultMuestreo && fila.ultMuestreo > ref) motivos.push('hay un muestreo nuevo')
  if (dias >= 7) motivos.push(`pasaron ${dias} días`)
  if (difPond > 0.10) motivos.push(`el consumo cambió ${Math.round(difPond * 100)}%`)
  const vigente = motivos.length === 0
  // Próxima a vencer: a un día de los 7, o diferencia de consumo entre 7% y 10%.
  const porVencer = vigente && (dias >= 6 || difPond > 0.07)
  return { vigente, porVencer, motivos, dias, difPond }
}

// valor_lb es la cifra elegida (p. ej. 80%). Su equivalente al 100% es la biomasa oficial
// sobre la que se calculan los supuestos. Las validaciones antiguas no traen porcentaje.
const base100 = vald => vald.valor_lb * 100 / (vald.supuesto_pct || 100)

// Estado del plan. Precedencia estricta: bloqueado → simulación → confirmar → aplicable.
//   sin cobertura/muestra o biomasa en conflicto (sin validar) → bloqueado
//   5+ ayunos → simulación · 3-4 ayunos / tendencia anormal / validación por vencer → confirmar
function planEstadoDe({ est, v, bm, bloqueado, vig }) {
  if (!est || !v) return { k: 'bloqueado', txt: 'Sin datos', detalle: '', color: ROJO }
  if (bloqueado) {
    const motivo = !v.valido ? motivoInsuf(v) : 'biomasa en conflicto'
    return { k: 'bloqueado', txt: 'Bloqueado · valida la biomasa', detalle: cap(motivo), color: ROJO }
  }
  if (v.ayuno >= 5) return { k: 'simulacion', txt: 'Simulación · revisión obligatoria', detalle: `${v.ayuno} ayunos en la ventana`, color: ROJO }
  const motivos = []
  if (v.ayuno >= 3) motivos.push(`${v.ayuno} ayunos`)
  if (v.tend != null && (v.tend > 0.20 || v.tend < -0.15)) motivos.push(`tendencia ${(v.tend >= 0 ? '+' : '') + Math.round(v.tend * 100)}%`)
  if (vig && vig.porVencer) motivos.push('validación por vencer')
  if (motivos.length) return { k: 'confirmar', txt: 'Confirmar antes de aplicar', detalle: motivos.map(cap).join(' · '), color: AMBAR }
  return { k: 'aplicable', txt: 'Aplicable', detalle: '', color: VERDE }
}

// Resumen de una piscina para el tablero: corre el motor, estado, recomendado,
// aplicado, Δ vs semana anterior (aplicado-vs-aplicado), plan vs ejecutado y alertas.
function resumenPiscina(f, ctx) {
  const { meta, cfg, valida, aplicado, aplicadoPrev, planSemana, patFinca, patPisc, hasta, hoy, semFechas, precioOpts } = ctx
  const est = estimar({ area: f.area, dias: f.dias, pl: f.pl, gramajeHoy: f.gramaje, consumoAcum: f.consumoAcum, larva: f.larva, gInicio: f.gIni, diasInicio: f.diasIni, consumoVentana: f.consumoVentana, meta, finca: cfg })
  const bc = est.biomasaConsumo, bd = est.biomasaDensidad
  const mayor = Math.max(bc, bd), menor = Math.min(bc, bd)
  const difPct = mayor > 0 ? (mayor - menor) / mayor : 0
  const nb = nivelBiomasa(difPct)
  const vald = valida[f.cicloId]
  // La vigencia se mide contra la misma ventana con la que se guardó.
  const wv = vald && vald.ventana_dias && f.fl ? f.fl[vald.ventana_dias] : null
  const bcVald = wv ? estimar({ area: f.area, dias: f.dias, pl: f.pl, gramajeHoy: f.gramaje, consumoAcum: f.consumoAcum, larva: f.larva, gInicio: f.gIni, diasInicio: f.diasIni, consumoVentana: wv.dia * 7, meta, finca: cfg }).biomasaConsumo : bc
  const vig = vald ? vigenciaDe(vald, f, bcVald, hasta) : null
  const valdOk = !!(vald && (!vig || vig.vigente))
  const biomasaSel = valdOk ? vald.valor_lb : bc
  const v = f.ventana
  const consumoInsuf = v ? !v.valido : false
  const bloqueado = !!((nb.bloquea || consumoInsuf) && !valdOk)
  const estadoPlan = planEstadoDe({ est, v, bm: null, bloqueado, vig })
  const recoInten = est.escenario
  const ap = aplicado[f.cicloId] || null
  const prev = aplicadoPrev[f.cicloId] || null
  const confirmado = !!(planSemana[f.cicloId] && planSemana[f.cicloId].confirmada)
  const dias = construirDias(f, semFechas, hoy, patFinca, patPisc, planSemana[f.cicloId], null)
  const diasAlim = dias.filter(d => d.alimenta).length
  const recoSacosCalc = biomasaSel * est.plan[recoInten].tasaDia / 100 * diasAlim / PARAM.pesoSaco
  const recoSacos = Math.ceil(recoSacosCalc)
  let deltaEstado, delta = null
  if (!ap) deltaEstado = 'pendiente'
  else if (!prev) deltaEstado = 'sin-comparable'
  else { delta = Number(prev.lb_dia) > 0 ? (Number(ap.lb_dia) - Number(prev.lb_dia)) / Number(prev.lb_dia) : null; deltaEstado = 'ok' }
  const vigenteDesde = ap ? String(ap.aplicado_en).slice(0, 10) : null
  const pve = (ap && confirmado) ? planVsEjecutado({ calDias: dias, planDias: planSemana[f.cicloId].dias, lbDia: Number(ap.lb_dia), vigenteDesde }) : null
  const cumplimiento = (pve && pve.planLb > 0) ? pve.ejecLb / pve.planLb : null
  const muDias = f.ultMuestreo ? Math.round((new Date(hasta) - new Date(f.ultMuestreo)) / 86400000) : null
  const alertas = []
  if (bloqueado) alertas.push(nb.bloquea && !consumoInsuf ? `Validar biomasa ${Math.round(difPct * 100)}%` : 'Datos insuficientes · validar')
  if (pve && pve.sinReg > 0) alertas.push(`${pve.sinReg} día(s) sin registro`)
  if (estadoPlan.k === 'simulacion') alertas.push(estadoPlan.detalle || 'Simulación')
  if (delta != null && Math.abs(delta) > 0.20) alertas.push(`Cambio ${delta >= 0 ? '+' : ''}${Math.round(delta * 100)}%`)
  if (estadoPlan.k === 'confirmar' && estadoPlan.detalle) alertas.push(estadoPlan.detalle)
  if (delta != null && Math.abs(delta) > 0.10 && Math.abs(delta) <= 0.20) alertas.push(`Cambio ${delta >= 0 ? '+' : ''}${Math.round(delta * 100)}%`)
  if (muDias != null && muDias > 14) alertas.push(`Muestreo hace ${muDias} d`)
  const precioAplicado = ap && Number(ap.sacos_calc) > 0 ? Number(ap.costo_usd) / Number(ap.sacos_calc) : est.alimento.usdSaco
  // Rentabilidad: valor de continuar (cosechar hoy vs esperar a meta). Se calcula
  // aunque la biomasa no esté validada (referencial); no se oculta por bloqueo.
  let rent = null
  const bajoComercial = f.gramaje < G_MIN_COMERCIAL
  if (biomasaSel > 0) {
    const pHoy = precioPorGramaje(f.gramaje, precioOpts)
    const ingresoHoy = biomasaSel * pHoy.mejor
    const pr = proyectarAMeta({ gHoy: f.gramaje, meta, biomasaActual: biomasaSel, finca: cfg, desempeno: est.desempeno })
    if (!pr) rent = { listo: true, ingresoHoy, conviene: pHoy.conviene, valor: 0, referencial: bloqueado, bajoComercial }
    else {
      const pMeta = precioPorGramaje(pr.metaUsa, precioOpts)
      const costoAlim = pr.alimentoLb / PARAM.pesoSaco * est.alimento.usdSaco
      const costoOper = (cfg.costoHaDia || 0) * f.area * pr.dias
      const netoMeta = pr.biomasaMeta * pMeta.mejor - costoAlim - costoOper
      const valor = netoMeta - ingresoHoy
      rent = { listo: false, ingresoHoy, netoMeta, valor, valorDia: pr.dias > 0 ? valor / pr.dias : 0, conviene: pMeta.conviene, diasRest: pr.dias, referencial: bloqueado, bajoComercial }
    }
  }
  return { f, est, biomasaSel, bloqueado, estadoPlan, recoInten, ap, confirmado, diasAlim, recoSacos, sacosShow: ap ? Number(ap.sacos_operativos) : (bloqueado ? null : recoSacos), sugerido: !ap, delta, deltaEstado, pve, cumplimiento, muDias, alertas, difPct, precioAplicado, usdSaco: est.alimento.usdSaco, rent }
}

// Estimación por piscina. Toma gramaje (muestreo), consumo de balanceado y los
// datos del ciclo, corre el motor y aplica el control de calidad de biomasa.
export default function Estimacion({ finca, esJefe, nombre }) {
  const [hasta, setHasta] = useState(() => { const d = domingoDe(hoyISO()); return d > hoyISO() ? hoyISO() : d })
  const cfg = useMemo(() => cfgFinca(finca.nombre), [finca.nombre])
  // Meta de cosecha: una sola para todos (tabla meta_finca); la lee también el Resumen de producción.
  const [meta, setMeta] = useState(cfg.meta)
  const metaGuardada = useRef(null)
  const [ciclos, setCiclos] = useState([])
  const [sel, setSel] = useState('')
  const [valida, setValida] = useState({})     // cicloId -> { fuente, valor_lb }
  const [aplicado, setAplicado] = useState({}) // cicloId -> registro de escenario_aplicado (activo, de esta semana)
  const [fincaRac, setFincaRac] = useState(null) // raciones/día configuradas en la finca (null = sin confirmar)
  const [patFinca, setPatFinca] = useState({}) // dia(1-7) -> alimenta (patrón de la finca)
  const [patPisc, setPatPisc] = useState({})   // piscinaId -> { dia -> alimenta } (override)
  const [planSemana, setPlanSemana] = useState({}) // cicloId -> { confirmada, dias:{fecha:alimenta}, ... }
  const [aplicadoPrev, setAplicadoPrev] = useState({}) // cicloId -> aplicado de la semana anterior (para Δ)
  const [productos, setProductos] = useState({})       // producto_id -> nombre
  const [inventario, setInventario] = useState({})     // producto_id -> saldo_final (sacos)
  const [transito, setTransito] = useState({})         // producto_id -> pendiente (sacos)
  const [precioProd, setPrecioProd] = useState({})     // producto_id -> { precio, fecha } (precio vigente)
  const [invCorte, setInvCorte] = useState(null)       // fecha/hora del corte de inventario
  const [reservaDias, setReservaDias] = useState(2)    // parámetro: días alimentados de reserva
  const [precioOpts, setPrecioOpts] = useState({})     // lista de precios + rendimientos + cv (desde la base)
  const [cuadroHaDia, setCuadroHaDia] = useState(null) // { total, real, anio, mes } del último mes del Cuadro presupuestal
  const [baseCosto, setBaseCosto] = useState(() => { try { return localStorage.getItem('baseCosto|' + finca.id) || 'real' } catch { return 'real' } }) // 'real' | 'total'
  const [mesesProm, setMesesProm] = useState(() => { try { return Number(localStorage.getItem('mesesProm|' + finca.id)) || 2 } catch { return 2 } }) // meses a promediar si no hay Cuadro del mes
  const [fijoTotal, setFijoTotal] = useState(() => { try { return JSON.parse(localStorage.getItem('fijoHaDia|' + finca.id) || '{}').total || '' } catch { return '' } }) // ha·día fijo manual (sin Cuadro)
  const [fijoReal, setFijoReal] = useState(() => { try { return JSON.parse(localStorage.getItem('fijoHaDia|' + finca.id) || '{}').real || '' } catch { return '' } })
  const [editPrecio, setEditPrecio] = useState(false)  // editor de precios de venta
  const [precioTmp, setPrecioTmp] = useState(null)     // edición en curso del editor de precios
  const [vista, setVista] = useState('piscina')        // 'piscina' | 'tablero'
  const [desdeTablero, setDesdeTablero] = useState(false)
  const [cal, setCal] = useState(null)         // overrides de días futuros: { fecha -> alimenta } (null = propuesta)
  const [celda, setCelda] = useState(null)     // vista previa: { fila, inten } (null = usa la recomendada/aplicada)
  const [motivoTxt, setMotivoTxt] = useState('')
  const [motivoCod, setMotivoCod] = useState('')
  const [pidiendoMotivo, setPidiendoMotivo] = useState(false)
  const [cargando, setCargando] = useState(true)
  const [userId, setUserId] = useState(null)
  const [aviso, setAviso] = useState(null)
  // Selector de biomasa (edición)
  const [fuenteSel, setFuenteSel] = useState('consumo')
  const [aprobTxt, setAprobTxt] = useState('')
  // Tolvas
  // Si se guardan desde el Resumen de producción, esta pestaña abierta se actualiza.
  useEffect(() => {
    const fn = e => setCiclos(cs => cs.map(c => c.piscinaId === e.detail.piscinaId ? { ...c, tolvas: e.detail.tolvas } : c))
    window.addEventListener('produccion-tolvas', fn)
    return () => window.removeEventListener('produccion-tolvas', fn)
  }, [])
  const [editTolvas, setEditTolvas] = useState(false)
  const [tolvasTxt, setTolvasTxt] = useState('')
  // Modo diagnóstico de la ventana de consumo (solo lectura)
  const [diag, setDiag] = useState(false)
  const [ccDe, setCcDe] = useState({})    // cicloId -> fila de fn_cc_piscinas (curva real, igual que el Resumen)
  const [ccDet, setCcDet] = useState(null) // detalle de la piscina elegida: curva y proyección
  const [ccPlata, setCcPlata] = useState({}) // cicloId -> fila de fn_cc_plata (para la tabla Hoy/7/14/21, igual que el Resumen)
  const [pest, setPest] = useState('biomasa') // pestaña de la vista por piscina: biomasa (+ plan) | rentabilidad
  const [rentDet, setRentDet] = useState(false) // detalle grande de rentabilidad (colapsado)
  const [ventanaDias, setVentanaDias] = useState(7) // ventana de consumo oficial: semanal (14 y 21 solo para comparar)
  const [pendiente, setPendiente] = useState({}) // cicloId -> solicitud pendiente de aprobación (esta semana)
  const [bandeja, setBandeja] = useState(false)   // panel de aprobaciones pendientes
  const [herrOpen, setHerrOpen] = useState(false) // menú Herramientas del encabezado
  const [verMatriz, setVerMatriz] = useState(false) // expandir la matriz completa de supuestos
  const semRef = useRef(null)                     // date input oculto del selector de semana
  const [rechazando, setRechazando] = useState(null) // id de solicitud en rechazo
  const [rechCod, setRechCod] = useState(''); const [rechTxt, setRechTxt] = useState('')

  useEffect(() => {
    let vivo = true
    metaGuardada.current = null
    supabase.schema('produccion').from('meta_finca').select('meta_g').eq('finca_id', finca.id).maybeSingle()
      .then(({ data }) => { if (!vivo) return; const m = Number(data?.meta_g) || cfg.meta; metaGuardada.current = m; setMeta(m) })
    return () => { vivo = false }
  }, [finca.id, cfg.meta])
  // Guardar la meta cuando alguien la cambia (espera a que termine de escribir).
  useEffect(() => {
    if (metaGuardada.current == null || Number(meta) === metaGuardada.current || !(Number(meta) > 0 && Number(meta) < 100)) return
    const t = setTimeout(() => {
      supabase.schema('produccion').from('meta_finca').upsert({ finca_id: finca.id, meta_g: Number(meta), actualizado_en: new Date().toISOString() })
        .then(({ error }) => { if (!error) { metaGuardada.current = Number(meta); window.dispatchEvent(new CustomEvent('produccion-datos-cambiaron')) } })
    }, 900)
    return () => clearTimeout(t)
  }, [meta, finca.id])
  useEffect(() => { supabase.auth.getUser().then(({ data }) => setUserId(data?.user?.id || null)) }, [])
  useEffect(() => { try { localStorage.setItem('baseCosto|' + finca.id, baseCosto) } catch { /* sin storage */ } }, [baseCosto, finca.id])
  useEffect(() => { try { localStorage.setItem('mesesProm|' + finca.id, String(mesesProm)) } catch { /* sin storage */ } }, [mesesProm, finca.id])
  useEffect(() => { try { localStorage.setItem('fijoHaDia|' + finca.id, JSON.stringify({ total: fijoTotal, real: fijoReal })) } catch { /* sin storage */ } }, [fijoTotal, fijoReal, finca.id])
  // Estado contra la curva real (fn_cc_piscinas) y detalle de la piscina elegida.
  useEffect(() => {
    let vivo = true
    supabase.schema('produccion').rpc('fn_cc_piscinas', { p_finca: finca.id })
      .then(({ data }) => { if (vivo) { const m = {}; for (const r of (data || [])) m[r.ciclo_id] = r; setCcDe(m) } })
    supabase.schema('produccion').rpc('fn_cc_plata', { p_finca: finca.id })
      .then(({ data }) => { if (vivo) { const m = {}; for (const r of (data || [])) m[r.ciclo_id] = r; setCcPlata(m) } })
    return () => { vivo = false }
  }, [finca.id])
  useEffect(() => {
    if (!sel) { setCcDet(null); return }
    let vivo = true
    supabase.schema('produccion').rpc('fn_cc_piscina_detalle', { p_ciclo: sel })
      .then(({ data }) => { if (vivo) setCcDet(data || []) })
    return () => { vivo = false }
  }, [sel])
  // Costo ha·día del Cuadro presupuestal. Si el mes actual ya tiene Cuadro, usa
  // ese; si no, promedia los N meses más recientes disponibles (N = mesesProm).
  useEffect(() => {
    let vivo = true
    supabase.schema('produccion').from('cuadro_mes')
      .select('anio, mes, hadia_total, hadia_real').eq('finca_id', finca.id)
      .order('anio', { ascending: false }).order('mes', { ascending: false }).limit(mesesProm + 1)
      .then(({ data }) => {
        if (!vivo) return
        const rows = (data || []).filter(r => Number(r.hadia_total) || Number(r.hadia_real))
        if (!rows.length) { setCuadroHaDia(null); return }
        const now = new Date(), cy = now.getFullYear(), cm = now.getMonth() + 1
        const actual = rows.find(r => r.anio === cy && r.mes === cm)
        const usar = actual ? [actual] : rows.slice(0, mesesProm)
        const n = usar.length
        const prom = cmp => usar.reduce((s, r) => s + Number(r[cmp] || 0), 0) / n
        setCuadroHaDia({ total: prom('hadia_total'), real: prom('hadia_real'), promedio: !actual && n > 1, meses: usar.map(r => ({ anio: r.anio, mes: r.mes })), anio: usar[0].anio, mes: usar[0].mes })
      })
    return () => { vivo = false }
  }, [finca.id, mesesProm])
  // ha·día que alimenta el costo operativo: del Cuadro (según selector) o el de respaldo.
  const pNfijo = s => { const v = Number(String(s ?? '').replace(',', '.')); return isFinite(v) ? v : 0 }
  const selFijo = baseCosto === 'total' ? fijoTotal : fijoReal   // el campo del lado elegido
  const fijoAct = !cuadroHaDia && String(selFijo ?? '').trim() !== ''   // vacío = respaldo; "0" = cero real
  const costoHaDiaUsar = cuadroHaDia
    ? (baseCosto === 'total' ? cuadroHaDia.total : cuadroHaDia.real)
    : fijoAct ? pNfijo(selFijo) : (cfg.costoHaDia || 0)
  const cfgCosto = useMemo(() => ({ ...cfg, costoHaDia: costoHaDiaUsar }), [cfg, costoHaDiaUsar])

  const cargar = useCallback(async () => {
    setCargando(true); setAviso(null)
    const { data: cic } = await supabase.schema('produccion').from('ciclo')
      .select('id, fecha_siembra, fecha_ocupacion, fecha_cierre, cantidad_larva, gramaje_precria, piscina:piscina_origen_id (id, nombre, hectareas, tolvas, raciones)')
      .eq('finca_id', finca.id).is('fecha_cierre', null).lte('fecha_siembra', hasta)
    const lista = (cic || []).filter(c => c.piscina)
    const ids = lista.map(c => c.id)
    const piscIds = lista.map(c => c.piscina.id)
    if (!ids.length) { setCiclos([]); setSel(''); setCargando(false); return }
    const [{ data: mu }, { data: al, error: eAl }, { data: bv }, { data: ap }, { data: fr }, { data: pf }, { data: pp }, { data: sp }, { data: apPrev }, { data: prod }, { data: inv }, { data: tran }, { data: par }, { data: pc }, { data: gtq }, { data: entr }, { data: sal }] = await Promise.all([
      supabase.schema('produccion').from('muestreo').select('ciclo_id, fecha, peso_gramos').in('ciclo_id', ids).lte('fecha', hasta).order('fecha'),
      traerTodo(() => supabase.schema('produccion').from('alimentacion').select('ciclo_id, fecha, libras, sin_alimentacion, precio_saco, producto_id').in('ciclo_id', ids).lte('fecha', hasta).order('id')),
      supabase.schema('produccion').from('biomasa_validada').select('ciclo_id, fuente, valor_lb, ventana_dias, supuesto_pct, fecha_ref, validada_por, validada_en').in('ciclo_id', ids).lte('fecha_ref', hasta).order('validada_en', { ascending: false }),
      supabase.schema('produccion').from('escenario_aplicado').select('*').in('ciclo_id', ids).eq('semana_ref', hasta).in('estado', ['activo', 'pendiente']),
      supabase.schema('produccion').from('finca').select('raciones').eq('id', finca.id).maybeSingle(),
      supabase.schema('produccion').from('finca_patron_dia').select('dia, alimenta, actualizado_por, actualizado_en').eq('finca_id', finca.id),
      supabase.schema('produccion').from('piscina_patron_dia').select('piscina_id, dia, alimenta').in('piscina_id', piscIds),
      supabase.schema('produccion').from('semana_plan').select('ciclo_id, confirmada, confirmada_en, confirmada_por, dias:semana_plan_dia(fecha, alimenta)').in('ciclo_id', ids).eq('semana_ref', hasta),
      supabase.schema('produccion').from('escenario_aplicado').select('ciclo_id, lb_dia, fila_pct, intensidad').in('ciclo_id', ids).eq('semana_ref', sumarDias(hasta, -7)).eq('estado', 'activo'),
      supabase.schema('produccion').from('producto').select('id, nombre, nombre_corto'),
      supabase.schema('produccion').from('vw_inventario').select('producto_id, anio, semana, saldo_final, actualizado_en').eq('finca_id', finca.id),
      supabase.schema('produccion').from('vw_pedido_balanceado_pendiente').select('producto_id, pendiente').eq('finca_id', finca.id),
      supabase.schema('produccion').from('parametro').select('clave, valor'),
      supabase.schema('produccion').from('precio_camaron').select('tipo, orden, etiqueta, precio').order('orden'),
      // Gramaje teórico escrito los domingos (pantalla Gramaje).
      supabase.schema('produccion').from('gramaje_teorico').select('ciclo_id, fecha, peso_teorico').in('ciclo_id', ids).lte('fecha', hasta).order('fecha'),
      // Peso con que llegó por transferencia (para piscinas sin gramaje de precría).
      supabase.schema('produccion').from('evento_destino').select('ciclo_destino_id, evento:evento_id(gramaje)').in('ciclo_destino_id', ids),
      // Lo que ya salió a otras piscinas (se descuenta de la población).
      supabase.schema('produccion').from('evento').select('ciclo_id, fecha, tipo, destinos:evento_destino (cantidad)').in('ciclo_id', ids).eq('tipo', 'transferencia').lte('fecha', hasta).order('fecha'),
    ])
    const salDe = {}; (sal || []).forEach(e => { (salDe[e.ciclo_id] ||= []).push({ tipo: e.tipo, fecha: e.fecha, cantidad: (e.destinos || []).reduce((t, d) => t + (Number(d.cantidad) || 0), 0) }) })
    if (eAl) setAviso({ tipo: 'error', texto: msgError(eAl, 'leer el balanceado') })
    const gEntDe = {}; (entr || []).forEach(t => { if (Number(t.evento?.gramaje) > 0) gEntDe[t.ciclo_destino_id] = Number(t.evento.gramaje) })
    const teoDe = {}; (gtq || []).forEach(t => { (teoDe[t.ciclo_id] ||= []).push({ fecha: t.fecha, g: Number(t.peso_teorico) }) })
    const muDe = {}; (mu || []).forEach(m => { (muDe[m.ciclo_id] ||= []).push({ fecha: m.fecha, peso: Number(m.peso_gramos) }) })
    // El peso es siempre el del domingo. Una piscina recién entrada que aún no
    // tiene domingo usa lo que haya, para no desaparecer de la lista.
    for (const id in muDe) {
      const dom = muDe[id].filter(m => new Date(m.fecha + 'T12:00:00').getDay() === 0 && m.peso > 0)
      if (dom.length) muDe[id] = dom
    }
    const alDe = {}; (al || []).forEach(r => { if (!r.sin_alimentacion) (alDe[r.ciclo_id] ||= []).push({ fecha: r.fecha, lb: Number(r.libras) || 0 }) })
    const alRawDe = {}; (al || []).forEach(r => { (alRawDe[r.ciclo_id] ||= []).push({ fecha: r.fecha, lb: Number(r.libras) || 0, ayuno: !!r.sin_alimentacion, precio: Number(r.precio_saco) || 0 }) })
    const bvDe = {}; (bv || []).forEach(r => { if (!bvDe[r.ciclo_id]) bvDe[r.ciclo_id] = { fuente: r.fuente, valor_lb: Number(r.valor_lb), ventana_dias: r.ventana_dias, supuesto_pct: r.supuesto_pct, fecha_ref: r.fecha_ref, validada_en: r.validada_en, validada_por: r.validada_por } })
    const apDe = {}, pendDe = {}; (ap || []).forEach(r => { if (r.estado === 'pendiente') pendDe[r.ciclo_id] = r; else apDe[r.ciclo_id] = r })
    // Patrón de finca + su auditoría (quién lo editó por última vez y cuándo).
    const patF = {}; let patPor = null, patEn = null
    ;(pf || []).forEach(r => { patF[r.dia] = r.alimenta; if (r.actualizado_en && (!patEn || r.actualizado_en > patEn)) { patEn = r.actualizado_en; patPor = r.actualizado_por } })
    // Nombres (quién aplicó escenarios + quién editó el patrón), de public.usuarios.
    const quienes = [...new Set([...(ap || []).map(r => r.aplicado_por), patPor, ...Object.values(bvDe).map(r => r.validada_por)].filter(Boolean))]
    const nomDe = {}
    if (quienes.length) {
      const { data: us } = await supabase.from('usuarios').select('id, nombre').in('id', quienes)
      ;(us || []).forEach(u => { nomDe[u.id] = u.nombre })
      Object.values(apDe).forEach(r => { r.aplicado_nombre = nomDe[r.aplicado_por] || null })
      Object.values(pendDe).forEach(r => { r.aplicado_nombre = nomDe[r.aplicado_por] || null })
      Object.values(bvDe).forEach(r => { r.validada_nombre = nomDe[r.validada_por] || null })
    }
    const patP = {}; (pp || []).forEach(r => { (patP[r.piscina_id] ||= {})[r.dia] = r.alimenta })
    const planDe = {}; (sp || []).forEach(r => {
      const dias = {}; (r.dias || []).forEach(d => { dias[d.fecha] = d.alimenta })
      planDe[r.ciclo_id] = { confirmada: r.confirmada, confirmada_en: r.confirmada_en, confirmada_por: r.confirmada_por, dias }
    })
    setValida(bvDe); setAplicado(apDe); setPendiente(pendDe); setFincaRac(fr && fr.raciones != null ? Number(fr.raciones) : null)
    setPatFinca(patF); setPatPisc(patP); setPlanSemana(planDe)
    const apPrevDe = {}; (apPrev || []).forEach(r => { apPrevDe[r.ciclo_id] = r })
    setAplicadoPrev(apPrevDe)
    // Producto por piscina (el de la alimentación más reciente), inventario y tránsito.
    const prodNom = {}; (prod || []).forEach(p => { prodNom[p.id] = p.nombre_corto || p.nombre })
    const prodCic = {}; (al || []).forEach(r => { if (r.sin_alimentacion || !r.producto_id) return; const c = prodCic[r.ciclo_id]; if (!c || r.fecha > c.fecha) prodCic[r.ciclo_id] = { fecha: r.fecha, pid: r.producto_id } })
    const invMap = {}, invSeen = {}
    ;(inv || []).slice().sort((a, b) => (b.anio - a.anio) || (b.semana - a.semana)).forEach(r => { if (invSeen[r.producto_id]) return; invSeen[r.producto_id] = 1; invMap[r.producto_id] = Number(r.saldo_final) || 0 })
    const tranMap = {}; (tran || []).forEach(r => { tranMap[r.producto_id] = (tranMap[r.producto_id] || 0) + (Number(r.pendiente) || 0) })
    // Corte del inventario (máx actualizado_en) y precio vigente por producto (último precio_saco registrado).
    let corte = null; (inv || []).forEach(r => { if (r.actualizado_en && (!corte || r.actualizado_en > corte)) corte = r.actualizado_en })
    const precioMap = {}; (al || []).forEach(r => { if (!r.producto_id || !(Number(r.precio_saco) > 0)) return; const c = precioMap[r.producto_id]; if (!c || r.fecha > c.fecha) precioMap[r.producto_id] = { precio: Number(r.precio_saco), fecha: r.fecha } })
    const paramMap = {}; (par || []).forEach(p => { paramMap[p.clave] = Number(p.valor) })
    setProductos(prodNom); setInventario(invMap); setTransito(tranMap)
    setPrecioProd(precioMap); setInvCorte(corte); setReservaDias(paramMap.reserva_dias_balanceado != null ? paramMap.reserva_dias_balanceado : 2)
    // Lista de precios de venta (editable) + rendimientos/dispersión; si falta, usa los del motor.
    const entL = [], colL = [], etq = { entero: [], cola: [] }
    ;(pc || []).forEach(r => { (r.tipo === 'entero' ? entL : colL)[r.orden] = Number(r.precio); etq[r.tipo][r.orden] = r.etiqueta })
    const po = {}
    if (entL.length) po.enteroLista = entL
    if (colL.length) po.colaLista = colL
    if (paramMap.rend_entero != null) po.rendEntero = paramMap.rend_entero
    if (paramMap.rend_cola != null) po.rendCola = paramMap.rend_cola
    if (paramMap.cv_talla != null) po.cv = paramMap.cv_talla
    setPrecioOpts(po)
    const ini14 = sumarDias(hasta, -14)
    const filas = lista.map(c => {
      const ms = muDe[c.id] || []
      const gramaje = ms.length ? ms[ms.length - 1].peso : 0
      const prev = [...ms].reverse().find(m => m.fecha <= ini14)
      const siembra = c.fecha_ocupacion || c.fecha_siembra
      // Peso de entrada a la piscina: gramaje de precría/siembra o, si llegó por
      // transferencia, el gramaje de la transferencia. Antes las transferidas
      // quedaban con 0,5 g y sin punto de partida → 0,00 g/día y "117 días atrasado".
      const gEntrada = Number(c.gramaje_precria) > 0 ? Number(c.gramaje_precria) : (gEntDe[c.id] || null)
      const als = alDe[c.id] || []
      const finCons = finConsumo(hasta, hoyISO())
      const v = ventana14(alRawDe[c.id] || [], finCons)
      const fl = ventanaFlat(alRawDe[c.id] || [], finCons)
      return {
        cicloId: c.id, piscinaId: c.piscina.id, nombre: c.piscina.nombre,
        area: Number(c.piscina.hectareas) || 0, tolvas: c.piscina.tolvas != null ? Number(c.piscina.tolvas) : null,
        raciones: c.piscina.raciones != null ? Number(c.piscina.raciones) : null,
        productoId: (prodCic[c.id] || {}).pid || null,
        larva: larvaViva(c.cantidad_larva, salDe[c.id], ms.length ? ms[ms.length - 1].fecha : null),
        larvaTotal: Number(c.cantidad_larva) || 0, salidas: salDe[c.id] || [], pl: gEntrada || 0.5, siembra,
        gramaje, ultMuestreo: ms.length ? ms[ms.length - 1].fecha : null,
        muestreos: ms.map(m => ({ dia: diasEntre(siembra, m.fecha), g: m.peso, fecha: m.fecha })).filter(p => p.dia >= 0 && p.g > 0),
        // Teórico del domingo: serie para la curva + el último con su real y diferencia.
        teoricos: (teoDe[c.id] || []).map(t => ({ dia: diasEntre(siembra, t.fecha), g: t.g, fecha: t.fecha })).filter(p => p.dia >= 0),
        teoUlt: (() => {
          const tl = teoDe[c.id] || []; if (!tl.length) return null
          const t = tl[tl.length - 1]; const real = ms.find(m => m.fecha === t.fecha)
          return { fecha: t.fecha, g: t.g, real: real ? real.peso : null, dif: real ? real.peso - t.g : null }
        })(),
        // Si no hay muestreo de hace 14+ días (piscina recién llenada), se mide
        // desde que entró a la piscina con su peso de entrada.
        gIni: prev ? prev.peso : (gEntrada || 0), diasIni: prev ? diasEntre(siembra, prev.fecha) : 0,
        consumoAcum: als.reduce((t, r) => t + r.lb, 0),
        // Consumo oficial (lb/semana) = lo cargado en los últimos 7 días. consVentDe()
        // lo recalcula si se elige otra ventana. Sin semana completa o con muy pocas
        // cargas, el plan queda bloqueado (obliga validar a mano).
        consumoVentana: fl[7] ? fl[7].sum : 0, finCons,
        ventana: v, fl,
        alsRaw: alRawDe[c.id] || [],
        dias: diasEntre(siembra, hasta),
      }
    }).filter(f => f.gramaje > 0).sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es', { numeric: true }))
    setCiclos(filas)
    // Si vino desde el Resumen de producción con una piscina elegida, abrir esa.
    let pedida = null
    try { pedida = sessionStorage.getItem('estimacionAbrir'); if (pedida) sessionStorage.removeItem('estimacionAbrir') } catch { /* sin storage */ }
    if (pedida && filas.some(f => f.cicloId === pedida)) { setSel(pedida); setVista('piscina') }
    else setSel(s => (s && filas.some(f => f.cicloId === s)) ? s : (filas[0]?.cicloId || ''))
    setCargando(false)
  }, [finca.id, hasta])

  useEffect(() => { cargar() }, [cargar])
  // Si Estimación ya estaba abierta y el Resumen de producción pide una piscina, cambiar a esa.
  useEffect(() => {
    const abrir = e => {
      if (!ciclos.some(c => c.cicloId === e.detail)) return
      try { sessionStorage.removeItem('estimacionAbrir') } catch { /* sin storage */ }
      setSel(e.detail); setVista('piscina')
    }
    window.addEventListener('estimacion-abrir', abrir)
    return () => window.removeEventListener('estimacion-abrir', abrir)
  }, [ciclos])
  // Al cambiar de piscina o semana: restaura la selección guardada de esa piscina/semana
  // (persiste en recargas y al salir/entrar); si no hay, usa recomendada/aplicada.
  useEffect(() => {
    setPidiendoMotivo(false); setMotivoTxt(''); setMotivoCod(''); setCal(null); setEditTolvas(false)
    let saved = null
    try { const r = localStorage.getItem(`escSel|${sel}|${hasta}`); if (r) saved = JSON.parse(r) } catch { /* sin storage */ }
    setCelda(saved && typeof saved.fila === 'number' && saved.inten ? saved : null)
  }, [sel, hasta])

  const fila = ciclos.find(c => c.cicloId === sel)
  // Consumo oficial (lb/semana) de la ventana elegida: plano, incluye ayunos.
  const consVentDe = f => ((f && f.fl && f.fl[ventanaDias]) ? f.fl[ventanaDias].dia : 0) * 7
  const est = useMemo(() => fila ? estimar({
    area: fila.area, dias: fila.dias, pl: fila.pl, gramajeHoy: fila.gramaje,
    consumoAcum: fila.consumoAcum, larva: fila.larva, gInicio: fila.gIni,
    diasInicio: fila.diasIni, consumoVentana: consVentDe(fila), meta, finca: cfg,
  }) : null, [fila, meta, cfg, ventanaDias])

  // Diferencia entre métodos y nivel de confianza.
  const bm = useMemo(() => {
    if (!est) return null
    const bc = est.biomasaConsumo, bd = est.biomasaDensidad
    const mayor = Math.max(bc, bd), menor = Math.min(bc, bd)
    const difPct = mayor > 0 ? (mayor - menor) / mayor : 0
    return { bc, bd, difPct, menorQue: bc < bd, relacion: menor > 0 ? mayor / menor : 0, ...nivelBiomasa(difPct) }
  }, [est])

  // Biomasa por consumo a 7 / 14 / 21 días (plano, incluye ayunos), para comparar
  // escenarios lado a lado. La columna elegida (ventanaDias) es la oficial.
  const ventanas = useMemo(() => {
    if (!fila || !fila.fl) return []
    return [7, 14, 21].map(n => {
      const w = fila.fl[n] || { dia: 0, ayuno: 0, falt: 0 }
      const e = estimar({
        area: fila.area, dias: fila.dias, pl: fila.pl, gramajeHoy: fila.gramaje,
        consumoAcum: fila.consumoAcum, larva: fila.larva, gInicio: fila.gIni,
        diasInicio: fila.diasIni, consumoVentana: w.dia * 7, meta, finca: cfg,
      })
      return { n, dia: w.dia, ayuno: w.ayuno, falt: w.falt, bio: e.biomasaConsumo, sobrev: e.sobrevConsumo }
    })
  }, [fila, meta, cfg])

  // Diagnóstico de la ventana de consumo: compara el promedio plano actual con
  // el ponderado nuevo para cada piscina, y el efecto en la biomasa. Solo lectura.
  const diagnostico = useMemo(() => {
    if (!diag) return []
    return ciclos.map(f => {
      const v = ventana14(f.alsRaw, f.finCons)
      const base = {
        area: f.area, dias: f.dias, pl: f.pl, gramajeHoy: f.gramaje, consumoAcum: f.consumoAcum,
        larva: f.larva, gInicio: f.gIni, diasInicio: f.diasIni, meta, finca: cfg,
      }
      const eA = estimar({ ...base, consumoVentana: v.simple * 7 })
      const eB = estimar({ ...base, consumoVentana: v.ponder * 7 })
      const difA = difBio(eA), difB = difBio(eB)
      const nb = nivelBiomasa(difB)
      const conf = confiabilidadDe(v)
      return { f, v, bA: eA.biomasaConsumo, bB: eB.biomasaConsumo, difA, difB, nb, conf }
    })
  }, [diag, ciclos, hasta, meta, cfg])

  // Tablero: resumen de todas las piscinas de la finca para la semana.
  const tablero = useMemo(() => {
    if (vista !== 'tablero' || !ciclos.length) return []
    const hoy = hoyISO()
    const semFechas = Array.from({ length: 7 }, (_, i) => sumarDias(lunesDe(hasta), i))
    const ctx = { meta, cfg: cfgCosto, valida, aplicado, aplicadoPrev, planSemana, patFinca, patPisc, hasta, hoy, semFechas, precioOpts }
    return ciclos.map(f => resumenPiscina({ ...f, consumoVentana: consVentDe(f) }, ctx))
  }, [vista, ciclos, hasta, meta, cfgCosto, valida, aplicado, aplicadoPrev, planSemana, patFinca, patPisc, precioOpts, ventanaDias])

  // Totales en dos niveles: plan confirmado (aplicado + calendario confirmado) y
  // proyección completa (+ recomendaciones pendientes).
  const totales = useMemo(() => {
    let bioConf = 0, sacCalc = 0, sacOper = 0, costoCons = 0, desembolso = 0, cob = 0, nConf = 0
    let extraSacos = 0, extraCosto = 0, bloq = 0, sinEsc = 0, desv = 0, valorCont = 0, esperarN = 0, cosecharN = 0, sinCalc = 0
    for (const r of tablero) {
      if (r.rent && !r.rent.listo && !r.rent.noComercial) { valorCont += r.rent.valor; if (r.rent.valor >= 0) esperarN++; else cosecharN++ } else sinCalc++
      if (r.ap) cob++
      if (r.ap && r.confirmado) {
        nConf++
        bioConf += Number(r.ap.biomasa_lb) || 0
        sacCalc += Number(r.ap.sacos_calc) || 0
        sacOper += Number(r.ap.sacos_operativos) || 0
        costoCons += Number(r.ap.costo_usd) || 0
        desembolso += (Number(r.ap.sacos_operativos) || 0) * r.precioAplicado
      } else if (!r.bloqueado) {
        extraSacos += r.recoSacos
        extraCosto += r.recoSacos * r.usdSaco
      }
      if (r.bloqueado) bloq++
      if (!r.ap) sinEsc++
      if (r.delta != null && Math.abs(r.delta) > 0.10) desv++
    }
    return { bioConf, sacCalc, sacOper, costoCons, desembolso, cob, nConf, total: tablero.length, extraSacos, extraCosto, bloq, sinEsc, desv, valorCont, esperarN, cosecharN, sinCalc }
  }, [tablero])

  // Pedido neto por producto = requerimiento (sacos operativos del plan confirmado)
  // − inventario − en tránsito + reserva. Agrupa las piscinas por su producto reciente.
  const pedidoNeto = useMemo(() => {
    if (vista !== 'tablero') return []
    // 1) Sumar el requerimiento de TODAS las piscinas por producto (y el consumo
    //    diario, para la reserva). 2) Descontar inventario/tránsito una sola vez.
    const porProd = {}
    for (const r of tablero) {
      if (!(r.ap && r.confirmado)) continue
      const pid = r.f.productoId || 'sin'
      const o = (porProd[pid] ||= { req: 0, dia: 0, piscinas: [] })
      const sac = Number(r.ap.sacos_operativos) || 0
      o.req += sac
      if (r.diasAlim > 0) o.dia += sac / r.diasAlim          // consumo diario del producto
      o.piscinas.push({ nombre: r.f.nombre, sacos: sac })
    }
    return Object.entries(porProd).map(([pid, o]) => {
      const inv = inventario[pid]                            // undefined = sin dato de stock
      const invN = inv || 0
      const tr = transito[pid] || 0                          // "a tiempo": hoy sin fecha de llegada → 0
      const reserva = o.dia * reservaDias                    // 2 días alimentados por defecto
      const neto = Math.max(0, Math.ceil(o.req - invN - tr + reserva))
      const pv = precioProd[pid]
      const faltaDato = pid === 'sin' || inv === undefined || !pv
      const estado = faltaDato ? 'falta' : neto > 0 ? 'pedir' : 'cubierto'
      return { pid, nombre: pid === 'sin' ? 'Sin producto reciente' : (productos[pid] || 'Producto'), req: o.req, inv: invN, invFalta: inv === undefined, tr, reserva, neto, estado, precio: pv, desembolso: pv ? neto * pv.precio : 0, piscinas: o.piscinas.sort((a, b) => b.sacos - a.sacos) }
    }).sort((a, b) => b.neto - a.neto)
  }, [vista, tablero, inventario, transito, productos, precioProd, reservaDias])

  // Biomasa seleccionada: la validada (si existe y sigue VIGENTE), si no la de consumo.
  const vald = valida[sel]
  const v = fila ? fila.ventana : null
  const vig = (vald && est && fila) ? vigenciaDe(vald, fila, (ventanas.find(w => w.n === vald.ventana_dias) || { bio: est.biomasaConsumo }).bio, hasta) : null
  const valdOk = !!(vald && (!vig || vig.vigente))     // validación vigente
  const biomasaSel = valdOk ? base100(vald) : (est ? est.biomasaConsumo : 0)
  const fuenteUsada = valdOk ? 'validada manualmente' : 'por consumo'
  // Etiqueta de procedencia: validada (usuario + fecha) o el nivel de confianza por consumo.
  const notaBio = valdOk
    ? `Validada manualmente · ${vald.fecha_ref ? corta(vald.fecha_ref) : (vald.validada_en ? corta(vald.validada_en) : '—')}`
    : `Por consumo · confianza ${bm ? bm.confianza : 'alta'}`
  const confianza = valdOk ? 'alta' : (bm ? bm.confianza : 'alta')
  // Consumo insuficiente: la ventana no cumple cobertura/muestra → no hay biomasa
  // oficial, obliga validar a mano.
  const consumoInsuf = v ? !v.valido : false
  const bloqueado = !!(est && ((bm && bm.bloquea) || consumoInsuf) && !valdOk)
  // Aunque esté validada, si consumo y densidad siguen difiriendo >25% hay que avisar
  // (una validación no vuelve "consistente" una diferencia grande).
  const difGrande = bm && bm.difPct > 0.25
  // Supuestos de biomasa (100/90/80/70 % de la oficial, que en el caso normal es la
  // de consumo). Por cada supuesto, los indicadores biológicos resultantes. El 100%
  // es la oficial; los demás son recortes conservadores. Enlaza con la matriz de dosis.
  const G_LB = 453.592
  const supuestos = (est && fila) ? [100, 90, 80, 70].map(p => {
    const bio = biomasaSel * p / 100
    const sob = (fila.gramaje > 0 && fila.larva > 0) ? bio * G_LB / (fila.gramaje * fila.larva) : 0
    return { p, bio, sob, ha: fila.area > 0 ? bio / fila.area : 0, fcr: bio > 0 ? est.consumoAcum / bio : 0 }
  }) : []
  // Los mismos porcentajes partiendo de la biomasa por densidad (solo para comparar).
  const supuestosDens = (est && fila) ? [100, 90, 80, 70].map(p => {
    const bio = est.biomasaDensidad * p / 100
    const sob = (fila.gramaje > 0 && fila.larva > 0) ? bio * G_LB / (fila.gramaje * fila.larva) : 0
    return { p, bio, sob, ha: fila.area > 0 ? bio / fila.area : 0, fcr: bio > 0 ? est.consumoAcum / bio : 0 }
  }) : []
  // Lo que se recomienda: la columna más alta con una sobrevivencia creíble (<95%).
  const recomendado = supuestos.find(s => s.sob > 0 && s.sob < SOB_CREIBLE)?.p

  async function validarBiomasa(fuenteArg) {
    const fuente = fuenteArg || fuenteSel
    let valor = fuente === 'consumo' ? est.biomasaConsumo : fuente === 'densidad' ? est.biomasaDensidad : Number(String(aprobTxt).replace(',', '.'))
    // Por consumo se guarda el escenario elegido: la ventana (7/14/21) y el % (100 a 70).
    const esc = fuente === 'consumo' ? { ventana_dias: ventanaDias, supuesto_pct: celdaAct.fila } : { ventana_dias: null, supuesto_pct: null }
    if (esc.supuesto_pct) valor = valor * esc.supuesto_pct / 100
    if (!(valor > 0)) { setAviso({ tipo: 'error', texto: 'Pon un valor de biomasa válido.' }); return }
    const { error } = await supabase.schema('produccion').from('biomasa_validada')
      .insert({ ciclo_id: sel, fecha_ref: hasta, fuente, valor_lb: valor, ...esc, validada_por: userId })
    if (error) { setAviso({ tipo: 'error', texto: msgError(error, 'validar la biomasa') }); return }
    setValida(v => ({ ...v, [sel]: { fuente, valor_lb: valor, ...esc, fecha_ref: hasta, validada_en: new Date().toISOString(), validada_por: userId, validada_nombre: nombre || null } }))
    setAviso({ tipo: 'ok', texto: 'Biomasa validada.' })
  }
  async function quitarValidacion() {
    await supabase.schema('produccion').from('biomasa_validada').delete().eq('ciclo_id', sel)
    setValida(v => { const n = { ...v }; delete n[sel]; return n })
  }
  async function guardarTolvas() {
    const n = parseInt(tolvasTxt, 10)
    if (!isFinite(n) || n < 0) { setEditTolvas(false); return }
    // La tabla piscina no se edita directo (RLS): fn_guardar_tolvas valida jefe + finca
    // y devuelve lo que quedó guardado. Con eso refrescamos la pantalla.
    const { data, error } = await supabase.schema('produccion').rpc('fn_guardar_tolvas', { p_piscina: fila.piscinaId, p_tolvas: n })
    if (error) { setAviso({ tipo: 'error', texto: msgError(error, 'guardar las tolvas') }); return }
    const guardadas = data != null ? Number(data) : null
    setCiclos(cs => cs.map(c => c.piscinaId === fila.piscinaId ? { ...c, tolvas: guardadas } : c))
    setEditTolvas(false)
    setAviso({ tipo: 'ok', texto: `Tolvas guardadas: ${guardadas}. Ya salen en el Resumen de producción.` })
    window.dispatchEvent(new CustomEvent('produccion-datos-cambiaron'))   // el Resumen (pestaña abierta) se recarga solo
  }
  // Aplica la celda activa vía la función aplicar_escenario (una sola transacción:
  // valida rol+finca+motivo, marca el activo como reemplazado e inserta el nuevo).
  async function aplicarEscenario() {
    if (!est || !fila || !aplicarOk) return
    if (faltaMotivo) { setPidiendoMotivo(true); return }
    const datos = {
      gramaje: fila.gramaje, dias: fila.dias, biomasaOficial: biomasaSel, fuente: fuenteUsada,
      escenarioMotor: est.escenario, tasaProx: est.planReco.tasaProx, factorProx: est.factorProx,
      usdSaco: est.alimento.usdSaco, alimento: est.alimento.nombre, pesoSaco: PARAM.pesoSaco,
      tolvas: fila.tolvas, sacosProxPedir, diasAlim, costoCompra,
      dosisAnterior, sacosAnterior, deltaDia, deltaSem, cambioFuerte: nivelCambio === 'fuerte',
      calendario: calDias.map(d => ({ fecha: d.fecha, alimenta: d.alimenta, cerrado: d.cerrado, tipo: d.tipo })),
      ventana: fila.ventana ? { ponder: fila.ventana.ponder, ayuno: fila.ventana.ayuno, falt: fila.ventana.falt, valido: fila.ventana.valido, ventanaDias, consDia: consVentDe(fila) / 7 } : null,
    }
    datos.deltaDia = deltaDia; datos.deltaSem = deltaSem; datos.baseTipo = baseTipo
    const { data, error } = await supabase.schema('produccion').rpc('aplicar_escenario', {
      p_ciclo_id: sel, p_semana_ref: hasta, p_fila_pct: celdaAct.fila, p_intensidad: celdaAct.inten,
      p_biomasa_lb: biomasaAsumida, p_tasa_pct: tasaApl, p_lb_dia: lbDiaSel,
      p_sacos_calc: sacosSemCalc, p_sacos_operativos: pedir, p_costo_usd: usdSemSel,
      p_raciones: null, p_es_recomendada: esReco,
      p_motivo: requiereMotivo ? (motivoTxt.trim() || null) : null, p_motivo_codigo: requiereMotivo ? motivoCod : null, p_datos: datos,
      p_requiere_aprobacion: requiereAprobacion, p_base_activo_id: apRec ? apRec.id : null, p_base_cal_en: planSel ? planSel.confirmada_en : null,
      p_base_mu_fecha: fila.ultMuestreo || null, p_base_bio_lb: biomasaSel,
    })
    if (error) { setAviso({ tipo: 'error', texto: msgError(error, 'aplicar el escenario') }); return }
    const reg = Array.isArray(data) ? data[0] : data
    reg.aplicado_nombre = nombre || null
    // Guarda el calendario como plan de la semana (acta plan vs ejecutado), sin paso
    // manual aparte. No bloquea el aplicar si falla o si hay días sin registro.
    if (!haySinRegistro && !semanaConfirmada) {
      try {
        const ds = calDias.map(d => ({ fecha: d.fecha, alimenta: d.alimenta }))
        const { data: cs } = await supabase.schema('produccion').rpc('confirmar_semana', { p_ciclo_id: sel, p_semana_ref: hasta, p_dias: ds })
        const dm = {}; ds.forEach(d => { dm[d.fecha] = d.alimenta })
        setPlanSemana(p => ({ ...p, [sel]: { confirmada: true, confirmada_en: (cs && cs.confirmada_en) || new Date().toISOString(), confirmada_por: userId, dias: dm } }))
        setCal(null)
      } catch { /* el acta es secundaria: no interrumpe el aplicar */ }
    }
    setPidiendoMotivo(false); setMotivoTxt(''); setMotivoCod(''); setCelda(null)
    try { localStorage.removeItem(`escSel|${sel}|${hasta}`) } catch { /* sin storage */ }
    if (requiereAprobacion) {
      setPendiente(p => ({ ...p, [sel]: reg }))
      setAviso({ tipo: 'ok', texto: 'Enviado a aprobación de un segundo jefe. El plan anterior sigue vigente.' })
    } else {
      setAplicado(a => ({ ...a, [sel]: reg }))
      setAviso({ tipo: 'ok', texto: esReco ? 'Escenario recomendado aplicado.' : 'Escenario aplicado con motivo.' })
    }
  }
  // Aprobar / rechazar una solicitud pendiente (segundo jefe).
  async function aprobarPendiente(reg) {
    const { data, error } = await supabase.schema('produccion').rpc('aprobar_escenario', { p_id: reg.id })
    if (error) { setAviso({ tipo: 'error', texto: msgError(error, 'aprobar la solicitud') }); return }
    const row = Array.isArray(data) ? data[0] : data
    setAplicado(a => ({ ...a, [reg.ciclo_id]: { ...row, aplicado_nombre: reg.aplicado_nombre } }))
    setPendiente(p => { const n = { ...p }; delete n[reg.ciclo_id]; return n })
    setAviso({ tipo: 'ok', texto: 'Escenario aprobado y activado.' })
  }
  async function rechazarPendiente(reg) {
    if (!rechCod) { setAviso({ tipo: 'error', texto: 'Elige el motivo del rechazo.' }); return }
    const { error } = await supabase.schema('produccion').rpc('rechazar_escenario', { p_id: reg.id, p_codigo: rechCod, p_motivo: rechTxt.trim() || null })
    if (error) { setAviso({ tipo: 'error', texto: msgError(error, 'rechazar la solicitud') }); return }
    setPendiente(p => { const n = { ...p }; delete n[reg.ciclo_id]; return n })
    setRechazando(null); setRechCod(''); setRechTxt('')
    setAviso({ tipo: 'ok', texto: 'Solicitud rechazada.' })
  }
  // Fecha y hora legible de la aplicación.
  const fechaHora = iso => { try { return new Date(iso).toLocaleString('es-EC', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) } catch { return corta(iso) } }
  // Selecciona una celda del escenario y la guarda (persiste en recargas / salir).
  function elegirCelda(fila, inten) {
    const c = { fila, inten }
    setCelda(c)
    try { localStorage.setItem(`escSel|${sel}|${hasta}`, JSON.stringify(c)) } catch { /* sin storage */ }
  }
  // Marca/desmarca un día FUTURO del calendario (vista previa local). Los días
  // cerrados no se tocan (reflejan la ejecución real).
  function toggleDia(fecha, actual) {
    if (!calEditable) return
    setCal({ ...(cal || {}), [fecha]: !actual })
  }
  // Confirma la semana: congela las 7 fechas vía la función confirmar_semana.
  // Los días transcurridos van con su ejecución real; solo se planifica el futuro.
  async function confirmarSemana() {
    if (!calEditable || haySinRegistro) return
    const dias = calDias.map(d => ({ fecha: d.fecha, alimenta: d.alimenta }))
    const { data, error } = await supabase.schema('produccion').rpc('confirmar_semana', { p_ciclo_id: sel, p_semana_ref: hasta, p_dias: dias })
    if (error) { setAviso({ tipo: 'error', texto: msgError(error, 'confirmar la semana') }); return }
    const diasMap = {}; dias.forEach(d => { diasMap[d.fecha] = d.alimenta })
    setPlanSemana(p => ({ ...p, [sel]: { confirmada: true, confirmada_en: (data && data.confirmada_en) || new Date().toISOString(), confirmada_por: userId, dias: diasMap } }))
    setCal(null)
    setAviso({ tipo: 'ok', texto: 'Semana confirmada.' })
  }
  // Editor de precios de venta (lista entero/cola + rendimientos + dispersión).
  function abrirPrecios() {
    setPrecioTmp({
      enteroLista: ENT_TALLAS.map((_, i) => precioOpts.enteroLista?.[i] ?? ENT_LISTA_DEF[i]),
      colaLista: COLA_TALLAS.map((_, i) => precioOpts.colaLista?.[i] ?? COLA_LISTA_DEF[i]),
      rendEntero: precioOpts.rendEntero ?? REND_ENTERO_DEF,
      rendCola: precioOpts.rendCola ?? REND_COLA_DEF,
      cv: precioOpts.cv ?? CV_DEF,
    })
    setEditPrecio(true)
  }
  async function guardarPrecios() {
    const t = precioTmp, ahora = new Date().toISOString()
    const filas = [
      ...ENT_TALLAS.map((et, i) => ({ tipo: 'entero', orden: i, etiqueta: et, precio: Number(t.enteroLista[i]) || 0, actualizado_por: userId, actualizado_en: ahora })),
      ...COLA_TALLAS.map((et, i) => ({ tipo: 'cola', orden: i, etiqueta: et, precio: Number(t.colaLista[i]) || 0, actualizado_por: userId, actualizado_en: ahora })),
    ]
    const { error } = await supabase.schema('produccion').from('precio_camaron').upsert(filas, { onConflict: 'tipo,orden' })
    if (error) { setAviso({ tipo: 'error', texto: msgError(error, 'guardar los precios') }); return false }
    for (const [clave, valor] of [['rend_entero', t.rendEntero], ['rend_cola', t.rendCola], ['cv_talla', t.cv]]) {
      await supabase.schema('produccion').from('parametro').update({ valor: Number(valor), actualizado_en: ahora }).eq('clave', clave)
    }
    setPrecioOpts({ enteroLista: t.enteroLista.map(Number), colaLista: t.colaLista.map(Number), rendEntero: Number(t.rendEntero), rendCola: Number(t.rendCola), cv: Number(t.cv) })
    setAviso({ tipo: 'ok', texto: 'Precios de venta actualizados. El cambio quedó en el historial.' })
    window.dispatchEvent(new CustomEvent('produccion-datos-cambiaron'))
    return true
  }
  // Curva real: estado, días a la meta (a su ritmo si crece lento) y curva esperada.
  const cc = fila ? ccDe[fila.cicloId] : null
  const ccEval = cc && cc.estado !== 'gris' ? cc : null
  const ccProy = (ccDet || []).filter(r => r.tipo === 'proy').sort((a, b) => a.fecha < b.fecha ? -1 : 1)
  const ccCurva = (ccDet || []).filter(r => r.tipo === 'curva').map(r => ({ dia: r.dia, g: Number(r.med) }))
  const ccDias = ccEval && ccProy.length
    ? (cc.desemp != null && Number(cc.desemp) < 0.9 ? diasAMeta(ritmoPropio(ccProy, cc.peso, cc.desemp), meta).med : diasAMeta(ccProy, meta).med)
    : null
  const diasRest = ccDias != null ? ccDias : est ? Math.max(0, est.diasProyectados - fila.dias) : 0
  const diaLlega = fila ? fila.dias + diasRest : 0
  const desempCC = ccEval && cc.desemp != null ? Number(cc.desemp) : null
  const plCC = cc && fila && ccPlata[fila.cicloId] ? plataPiscina({ p: { ...cc, meta }, d: ccPlata[fila.cicloId], nombreFinca: finca.nombre, precioOpts, hoy: hoyISO(), haDiaCuadro: { valor: costoHaDiaUsar, etiqueta: '' } }) : null
  const esperadoDia = ccEval && cc.crec_sem != null && Number(cc.desemp) > 0 ? Number(cc.crec_sem) / Number(cc.desemp) / 7 : null
  const estadoPlan = planEstadoDe({ est, v, bm, bloqueado, vig })
  // Matriz de escenarios: filas = supuesto de biomasa (% de la oficial), columnas
  // = intensidad. La recomendada es siempre 100% × escenario del motor (no baja
  // sola); bajar a 90/80/70 exige motivo. La celda activa es la vista previa, o la
  // aplicada de esta semana, o la recomendada.
  const recoInten = est ? est.escenario : 'MEDIO'
  const recoFila = 100
  const hayReco = !bloqueado
  const apRec = aplicado[sel] || null
  const celdaAct = celda || (apRec ? { fila: apRec.fila_pct, inten: apRec.intensidad } : { fila: (valdOk && vald.supuesto_pct) || recoFila, inten: recoInten })
  // Van aquí porque dependen de celdaAct.
  const sacosDia = bio => bio * est.plan[celdaAct.inten].tasaDia / 100 / PARAM.pesoSaco
  const filasSupuesto = est ? [['Biomasa (lb)', s => miles(s.bio)], ['Sobrevivencia', s => pct0(s.sob)], ['Lb / Hectárea', s => miles(s.ha)], ['FCR parcial', s => s.fcr > 0 ? num2(s.fcr) : '—'], [`Sacos/día · intensidad ${intenLbl(celdaAct.inten)}`, s => num1(sacosDia(s.bio))]] : []
  const esReco = hayReco && celdaAct.fila === recoFila && celdaAct.inten === recoInten
  // Intensidad que se recomienda, aun sin guardar la biomasa: en ese caso se mira el
  // FCR de la columna recomendada (si pasa del máximo, baja).
  const supReco = supuestos.find(s => s.p === recomendado)
  const intenReco = !est ? null : !bloqueado ? recoInten : !supReco ? null : supReco.fcr > est.fcrMax ? 'BAJO' : recoInten
  // Calendario de la semana (L–D). Los días CERRADOS (anteriores a hoy) son solo
  // lectura y reflejan la ejecución real (alimentó / ayuno / sin registro); solo
  // los días de hoy en adelante se planifican. La propuesta futura sale del plan
  // confirmado → override de piscina → patrón de finca → todos.
  const hoy = hoyISO()
  const semFechas = Array.from({ length: 7 }, (_, i) => sumarDias(lunesDe(hasta), i))
  const planSel = planSemana[sel] || null
  const calDias = fila ? construirDias(fila, semFechas, hoy, patFinca, patPisc, planSel, cal) : []
  const diasAlim = calDias.filter(d => d.alimenta).length
  const haySinRegistro = calDias.some(d => d.tipo === 'sin')
  const hayEdit = !!(cal && Object.keys(cal).length)
  const semanaPasada = domingoDe(hasta) < domingoDe(hoy)
  const semanaConfirmada = !!(planSel && planSel.confirmada) && !hayEdit
  const calEditable = !semanaPasada && finca.rol === 'jefe'
  // Días de alimentación del PATRÓN efectivo (para la proyección de próxima semana).
  let patDiasAlim = 0
  for (let d = 1; d <= 7; d++) {
    const a = (fila && patPisc[fila.piscinaId] && patPisc[fila.piscinaId][d] !== undefined) ? patPisc[fila.piscinaId][d] : (patFinca[d] !== undefined ? patFinca[d] : true)
    if (a) patDiasAlim++
  }

  // RACIÓN de la celda activa: una sola biomasa fuente × tasa a la talla de HOY.
  // biomasaAsumida = oficial × supuesto%. lbDía = biomasaAsumida × tasa (cierre exacto).
  const biomasaAsumida = biomasaSel * celdaAct.fila / 100
  const tasaApl = est ? est.plan[celdaAct.inten].tasaDia : 0
  const tasaBase = est ? est.plan.MEDIO.tasaDia : 0           // base = Medio a talla de hoy
  const ajusteInt = tasaBase > 0 ? tasaApl / tasaBase - 1 : 0
  const lbDiaSel = biomasaAsumida * tasaApl / 100
  const sacosDiaSel = lbDiaSel / PARAM.pesoSaco
  // La semana = dosis por día alimentado × días ALIMENTADOS (no ×7: el ponderado
  // ya excluye ayunos). Redondeo solo al comprar.
  const sacosSemCalc = lbDiaSel * diasAlim / PARAM.pesoSaco   // consumo estimado de la semana (sin redondear)
  // Ajuste a media semana: lo ya alimentado (días cerrados) no se vuelve a pedir;
  // "por pedir" cuenta solo los días que faltan a la dosis elegida.
  const diasAlimPend = calDias.filter(d => !d.cerrado && d.alimenta).length
  const diasDados = calDias.filter(d => d.cerrado && d.tipo === 'fed').length
  const lbYaAlim = calDias.reduce((t, d) => t + (d.cerrado && d.tipo === 'fed' ? d.lb : 0), 0)
  const lbFaltan = lbDiaSel * diasAlimPend
  const pedir = Math.ceil(lbFaltan / PARAM.pesoSaco)          // requerimiento operativo = solo los días que faltan
  const costoConsumo = sacosSemCalc * (est ? est.alimento.usdSaco : 0)  // consumo estimado × precio (semana)
  const costoCompra = pedir * (est ? est.alimento.usdSaco : 0)          // desembolso de compra (lo que falta)
  const usdSemSel = costoConsumo
  // PEDIDO para la próxima semana: proyección aparte, sobre la biomasa oficial,
  // con los días de alimentación del patrón (estimación, no pedido operativo).
  const lbDiaProx = est ? biomasaSel * est.factorProx * est.planReco.tasaProx / 100 : 0
  const sacosProxPedir = Math.ceil(lbDiaProx * patDiasAlim / PARAM.pesoSaco)
  // Tolvas · capacidad: la biomasa escogida ÷ 10.000 lb por tolva dice cuántas tolvas
  // se necesitan (para agregar o quitar). Cada tolva soporta 10.000 lb de biomasa.
  const tolvasNec = biomasaAsumida > 0 ? Math.ceil(biomasaAsumida / CAP_TOLVA_LB) : 0
  const tolvasGuardadas = (fila && fila.tolvas != null) ? fila.tolvas : null
  // Mientras se escribe otro número se ve el resultado, sin guardar.
  const probandoTolvas = editTolvas && parseInt(tolvasTxt, 10) > 0 && parseInt(tolvasTxt, 10) !== tolvasGuardadas
  const tolvasAct = probandoTolvas ? parseInt(tolvasTxt, 10) : tolvasGuardadas
  const bioPorTolva = (tolvasAct > 0) ? biomasaAsumida / tolvasAct : null
  const faltanTolvas = tolvasAct != null ? tolvasNec - tolvasAct : null
  // Aplicar: solo jefe; deshabilitado en simulación/bloqueado; motivo obligatorio si no es la recomendada.
  const puedeAplicar = finca.rol === 'jefe'
  const aplicarOk = !!(puedeAplicar && estadoPlan && (estadoPlan.k === 'aplicable' || estadoPlan.k === 'confirmar'))
  const yaAplicada = !!(apRec && apRec.fila_pct === celdaAct.fila && apRec.intensidad === celdaAct.inten)
  // Alerta de cambio vs el escenario activo: por DÍA (dosis) y por SEMANA (sacos, que
  // captura también cambios de calendario). El nivel sale del cambio mayor. ≤10% normal
  // · 10–20% confirmar · >20% fuerte. Los deltas quedan en el snapshot.
  // Base de comparación: el plan ACTIVO si existe; si no, la recomendación oficial del motor.
  const recoLbDia = est ? biomasaSel * est.planReco.tasaDia / 100 : 0
  const recoSacosCalc = est ? recoLbDia * diasAlim / PARAM.pesoSaco : 0
  const baseTipo = apRec ? 'plan anterior' : 'recomendación'
  const dosisAnterior = apRec ? Number(apRec.lb_dia) : recoLbDia
  const sacosAnterior = apRec ? Number(apRec.sacos_calc) : recoSacosCalc
  const deltaDia = (dosisAnterior > 0) ? (lbDiaSel - dosisAnterior) / dosisAnterior : null
  const deltaSem = (sacosAnterior > 0) ? (sacosSemCalc - sacosAnterior) / sacosAnterior : null
  const deltaDosis = [deltaDia, deltaSem].filter(d => d != null).reduce((a, b) => (a == null || Math.abs(b) > Math.abs(a) ? b : a), null)
  const nivelCambio = nivelCambioDe(deltaDosis)
  const requiereAprobacion = nivelCambio === 'fuerte'     // >20% → doble aprobación (5.6)
  // El motivo solo se pide cuando el desvío es FUERTE (>20%); los desvíos chicos aplican directo.
  const requiereMotivo = nivelCambio === 'fuerte'
  const faltaMotivo = requiereMotivo && (!motivoCod || (motivoCod === 'otro' && !motivoTxt.trim()))
  const pendSel = pendiente[sel] || null                  // solicitud pendiente de esta piscina/semana
  const soyRemitente = pendSel && pendSel.aplicado_por === userId
  // Planificado vs ejecutado: solo días cerrados y desde que el plan rige (vigenteDesde
  // = fecha de aplicación). Separa ayuno planificado / no planificado / sin registro.
  const planConfirmado = !!(planSel && planSel.confirmada)
  const vigenteDesde = apRec ? String(apRec.aplicado_en).slice(0, 10) : null
  const pve = (apRec && planConfirmado) ? planVsEjecutado({ calDias, planDias: planSel.dias, lbDia: Number(apRec.lb_dia), vigenteDesde }) : null
  const cumplimiento = (pve && pve.planLb > 0) ? pve.ejecLb / pve.planLb : null
  const difSacosPvE = pve ? (pve.ejecLb - pve.planLb) / PARAM.pesoSaco : null
  // Costo REAL ejecutado = Σ(libras × precio_saco de cada registro) / peso — respeta
  // cambios de producto. Planificado = sacos planificados × precio del plan aplicado.
  const plannedPrice = apRec ? (Number(apRec.sacos_calc) > 0 ? Number(apRec.costo_usd) / Number(apRec.sacos_calc) : (est ? est.alimento.usdSaco : 0)) : 0
  const ejecCostPvE = pve ? pve.ejecCostBase / PARAM.pesoSaco : 0
  const difCostPvE = pve ? ejecCostPvE - (pve.planLb / PARAM.pesoSaco) * plannedPrice : null
  const semanaCompleta = semFechas.length === 7 && semFechas[6] < hoy
  const mostrarPvE = !!(pve && pve.dias > 0)
  // 5.4 Rentabilidad: cosechar hoy vs esperar a meta (valor de continuar). Larva = costo hundido.
  const rent = (() => {
    // Ya NO se oculta por estar bloqueado (la densidad no se toma en cuenta): se
    // muestra siempre y, si la biomasa no está validada, se marca como referencial.
    if (!est || !fila || !(biomasaSel > 0)) return null
    const gHoy = fila.gramaje
    const area = fila.area
    const consumoAcumLb = est.consumoAcum
    const alertaDatos = est.sobrevConsumo > 1.05 ? Math.round(est.sobrevConsumo * 100) : null
    // Biomasa del ESCENARIO elegido (oficial × supuesto %). Con 100% == oficial.
    const bio = biomasaAsumida > 0 ? biomasaAsumida : biomasaSel
    const supuesto = celdaAct.fila
    // Aunque el gramaje esté por debajo del mínimo comercial, se muestra la
    // comparación con precio referencial (se marca para avisar).
    const bajoComercial = gHoy < G_MIN_COMERCIAL
    const pHoy = precioPorGramaje(gHoy, precioOpts)
    const ingresoHoy = bio * pHoy.mejor
    // Proyección a meta con el ritmo OBSERVADO reciente (si falla, cae a la curva).
    const prO = proyectarAMeta({ gHoy, meta, biomasaActual: bio, finca: cfg, desempeno: desempCC != null ? Math.min(1.5, Math.max(0.3, desempCC)) : est.desempeno })
      || proyectarAMeta({ gHoy, meta, biomasaActual: bio, finca: cfg, desempeno: 1 })
    if (!prO) return { listo: true, gHoy, pHoy, ingresoHoy, bajoComercial }
    // Costos comunes (larva = hundido).
    const costoLarva = (cfg.larvaMillar || 0) * fila.larva / 1000
    // Alimento consumido hasta hoy = Σ(libras × precio_saco REGISTRADO) ÷ 55.
    // Cada día se valora al precio que de verdad se registró; los días sin precio
    // se valoran al precio de referencia de la talla (est.alimento.usdSaco).
    let costoBaseReal = 0, lbSinPrecio = 0
    for (const r of (fila.alsRaw || [])) {
      if (r.ayuno) continue
      if (r.precio > 0) costoBaseReal += r.lb * r.precio
      else lbSinPrecio += r.lb
    }
    const alimConsumido = (costoBaseReal + lbSinPrecio * est.alimento.usdSaco) / PARAM.pesoSaco
    const lbSinPrecioPct = consumoAcumLb > 0 ? lbSinPrecio / consumoAcumLb : 0
    // Una columna de P&L. Raleo = 0 por ahora (100% nadando).
    const col = ({ dias, g, libras, precio, alimFaltaLb, consumoTotalLb }) => {
      const alimFalta = (alimFaltaLb || 0) / PARAM.pesoSaco * est.alimento.usdSaco
      const costoOper = (costoHaDiaUsar || 0) * area * dias
      const costoTotal = costoLarva + costoOper + alimConsumido + alimFalta
      const ingEnt = libras * precio.entero, ingCol = libras * precio.cola, ingRaleo = 0
      const utilEnt = ingEnt + ingRaleo - costoTotal, utilCol = ingCol + ingRaleo - costoTotal
      const mejorUtil = Math.max(utilEnt, utilCol), mejorIng = Math.max(ingEnt, ingCol) + ingRaleo
      return {
        dias, g, libras, lbHa: area > 0 ? libras / area : 0, precio, ingEnt, ingCol, ingRaleo,
        costoLarva, costoOper, alimConsumido, alimFalta, costoTotal,
        costoLb: libras > 0 ? costoTotal / libras : 0, utilEnt, utilCol, mejorUtil,
        conviene: ingCol > ingEnt ? 'cola' : 'entero',
        utilHa: area > 0 ? mejorUtil / area : 0, utilHaDia: (area > 0 && dias > 0) ? mejorUtil / area / dias : 0,
        margen: mejorIng > 0 ? mejorUtil / mejorIng : 0, fcr: libras > 0 ? consumoTotalLb / libras : 0,
      }
    }
    const pMeta = precioPorGramaje(prO.metaUsa, precioOpts)
    const hoyCol = col({ dias: fila.dias, g: gHoy, libras: bio, precio: pHoy, alimFaltaLb: 0, consumoTotalLb: consumoAcumLb })
    const metaCol = col({ dias: fila.dias + prO.dias, g: prO.metaUsa, libras: prO.biomasaMeta, precio: pMeta, alimFaltaLb: prO.alimentoLb, consumoTotalLb: consumoAcumLb + prO.alimentoLb })
    const valor = metaCol.mejorUtil - hoyCol.mejorUtil
    const panel = {
      biomasa: bio, pctNadando: 100, dias: prO.dias, alimLb: prO.alimentoLb,
      alimSacos: Math.ceil(prO.alimentoLb / PARAM.pesoSaco),
      promLbDia: prO.dias > 0 ? prO.alimentoLb / prO.dias : 0,
      promSacosDia: prO.dias > 0 ? prO.alimentoLb / prO.dias / PARAM.pesoSaco : 0,
      costo: metaCol.alimFalta,
    }
    return {
      listo: false, gHoy, metaUsa: prO.metaUsa, subeEscalon: prO.metaUsa !== Number(meta),
      hoy: hoyCol, meta: metaCol, panel, valor, esperar: valor >= 0,
      sMetaRef: prO.sobrevMeta, sHoyRef: prO.sobrevHoy, alertaDatos, supuesto,
      sinPrecioPct: lbSinPrecioPct, bajoComercial,
    }
  })()
  const muestreoDias = (fila && fila.ultMuestreo) ? diasEntre(fila.ultMuestreo, hasta) : null
  const bioTxt = bm ? (bm.difPct <= 0.15 ? `la biomasa es consistente (dif. ${Math.round(bm.difPct * 100)}%)` : `la biomasa difiere ${Math.round(bm.difPct * 100)}% entre consumo y densidad`) : ''
  const porQueTxt = est ? `Está ${est.atrasoProyectado <= 0 ? num1(Math.abs(est.atrasoProyectado)) + ' días adelantada' : num1(est.atrasoProyectado) + ' días atrasada'}, ${bioTxt}, y el FCR ${num2(est.fcrParcial)} ${est.fcrParcial <= est.fcrMax ? 'está por debajo del' : 'supera el'} máximo ${num2(est.fcrMax)}.` : ''

  // Herramientas › Precios: página propia (precios vigentes + historial), no un bloque más.
  if (editPrecio && precioTmp) return (
    <EstimacionPrecios precioTmp={precioTmp} setPrecioTmp={setPrecioTmp} onGuardar={guardarPrecios} aviso={aviso}
      onVolver={() => { setEditPrecio(false); setAviso(null) }} gPrev={(fila && fila.gramaje) || 28} puedeEditar={finca.rol === 'jefe' || esJefe} />
  )

  return (
    <div style={{ fontFamily: 'Inter, system-ui, sans-serif', color: NAVY, padding: '1.4rem', background: '#eef2f6', minHeight: '100%' }}>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', marginBottom: '14px' }}>
        <div>
          <h1 style={{ fontSize: '21px', fontWeight: 500, margin: '0 0 2px' }}>Estimación · {vista === 'tablero' ? 'Tablero' : 'Por piscina'}</h1>
          <div style={{ fontSize: '12.5px', color: GRIS }}>{finca.nombre} · {vista === 'tablero' ? `${totales.cob} de ${totales.total} con escenario aplicado` : `datos registrados hasta el ${corta(hasta)}`}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginTop: '8px' }}>
            <span style={{ fontSize: '12px', color: GRIS }}>Ver la estimación de:</span>
            {[['Hoy', 0], ['Hace 1 semana', 1], ['Hace 2 semanas', 2], ['Hace 3 semanas', 3]].map(([t, n]) => {
              const d = sumarDias(domingoDe(hoyISO()), -7 * n)
              const on = domingoDe(hasta) === d
              return <button key={t} type="button" aria-pressed={on} onClick={() => setHasta(d > hoyISO() ? hoyISO() : d)} style={{ padding: '5px 12px', fontSize: '12.5px', fontFamily: 'inherit', borderRadius: '999px', cursor: 'pointer', border: '0.5px solid ' + BORDE, background: on ? NAVY : 'white', color: on ? 'white' : GRIS }}>{t}</button>
            })}
          </div>
        </div>
        <div style={{ display: 'flex', gap: '9px', alignItems: 'center', flexWrap: 'wrap' }}>
          {ciclos.length > 0 && (
            <span role="tablist" aria-label="Vista" style={{ display: 'inline-flex', border: '0.5px solid ' + BORDE, borderRadius: '9px', overflow: 'hidden' }}>
              {['piscina', 'tablero'].map(x => (
                <button key={x} type="button" role="tab" aria-selected={vista === x} onClick={() => setVista(x)} style={{ padding: '7px 13px', fontSize: '12.5px', fontFamily: 'inherit', border: 'none', cursor: 'pointer', fontWeight: vista === x ? 500 : 400, background: vista === x ? AZUL : 'white', color: vista === x ? 'white' : GRIS }}>{x === 'piscina' ? 'Por piscina' : 'Tablero'}</button>
              ))}
            </span>
          )}
          {vista !== 'tablero' && ciclos.length > 0 && (
            <select value={sel} onChange={e => setSel(e.target.value)} style={inp}>
              {ciclos.map(c => <option key={c.cicloId} value={c.cicloId}>{c.nombre}</option>)}
            </select>
          )}
          <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', color: GRIS }}>
            Meta <input type="number" min="1" value={meta} onChange={e => setMeta(Number(e.target.value) || 1)} style={{ ...inp, width: '58px' }} /> g
          </label>
          <span style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', gap: '4px', background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '9px', padding: '4px 6px', fontSize: '12.5px' }}>
            <button onClick={() => setHasta(h => sumarDias(h, -7))} style={flecha} title="Semana anterior">‹</button>
            <button type="button" onClick={() => { const el = semRef.current; if (el?.showPicker) el.showPicker(); else el?.focus() }} title="Elegir otra semana"
              style={{ border: 'none', background: 'none', fontFamily: 'inherit', fontSize: '12.5px', fontWeight: 500, color: NAVY, cursor: 'pointer', minWidth: '118px', textAlign: 'center' }}>
              {corta(lunesDe(hasta))} – {corta(domingoDe(hasta))}
            </button>
            <input ref={semRef} type="date" value={hasta} max={hoyISO()} tabIndex={-1} aria-hidden="true"
              onChange={e => { if (!e.target.value) return; const d = domingoDe(e.target.value); setHasta(d > hoyISO() ? hoyISO() : d) }}
              style={{ position: 'absolute', left: '40px', bottom: 0, width: '1px', height: '1px', opacity: 0, pointerEvents: 'none' }} />
            <button onClick={() => setHasta(h => { const n = sumarDias(h, 7); return n > hoyISO() ? h : n })} style={{ ...flecha, opacity: domingoDe(hasta) >= hoyISO() ? 0.35 : 1 }} title="Semana siguiente">›</button>
          </span>
          {finca.rol === 'jefe' && ciclos.length > 0 && Object.keys(pendiente).length > 0 &&
            <button onClick={() => setBandeja(b => !b)} style={{ ...inp, cursor: 'pointer', fontWeight: 500, color: bandeja ? AZUL : AMBAR, borderColor: bandeja ? AZUL : '#ecd9b4' }} title="Solicitudes de cambio >20% pendientes de aprobar">Aprobaciones ({Object.keys(pendiente).length})</button>}
          {(finca.rol === 'jefe' || esJefe) && ciclos.length > 0 && (
            <span style={{ position: 'relative' }}>
              <button onClick={() => setHerrOpen(o => !o)} style={{ ...inp, cursor: 'pointer', fontWeight: 500, color: herrOpen ? AZUL : GRIS, borderColor: herrOpen ? AZUL : BORDE, display: 'inline-flex', alignItems: 'center', gap: '5px' }} title="Herramientas de planeación">
                Herramientas <span style={{ fontSize: '9px' }}>▾</span>
              </button>
              {herrOpen && (<>
                <div onClick={() => setHerrOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
                <div style={{ position: 'absolute', top: 'calc(100% + 5px)', right: 0, zIndex: 41, background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '10px', boxShadow: '0 8px 24px rgba(2,40,71,.12)', padding: '5px', minWidth: '184px' }}>
                  {[
                    ...(finca.rol === 'jefe' ? [
                      ['Precios de venta', 'Precios vigentes e historial', () => { setAviso(null); abrirPrecios() }],
                    ] : []),
                    ...(esJefe ? [[diag ? 'Ocultar diagnóstico' : 'Diagnóstico', 'Ventana de consumo actual vs ponderada', () => setDiag(d => !d)]] : []),
                  ].map(([lbl, sub, fn]) => (
                    <button key={lbl} onClick={() => { fn(); setHerrOpen(false) }} style={{ display: 'block', width: '100%', textAlign: 'left', border: 'none', background: 'none', fontFamily: 'inherit', cursor: 'pointer', borderRadius: '7px', padding: '8px 10px' }}
                      onMouseEnter={e => e.currentTarget.style.background = '#f1f6fb'} onMouseLeave={e => e.currentTarget.style.background = 'none'}>
                      <div style={{ fontSize: '12.5px', fontWeight: 500, color: NAVY }}>{lbl}</div>
                      <div style={{ fontSize: '10.5px', color: '#9fb0bf' }}>{sub}</div>
                    </button>
                  ))}
                </div>
              </>)}
            </span>
          )}
        </div>
      </div>

      {aviso && <div style={{ borderRadius: '10px', padding: '11px 14px', fontSize: '13px', marginBottom: '12px', background: aviso.tipo === 'ok' ? '#E1F5EE' : '#FBEAEA', color: aviso.tipo === 'ok' ? '#0F6E56' : '#8A2F2E' }}>{aviso.texto}</div>}



      {bandeja && Object.keys(pendiente).length > 0 && (
        <div style={{ background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '12px', padding: '14px 16px', marginBottom: '12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
            <div style={{ fontSize: '14px', fontWeight: 500 }}>Aprobaciones pendientes · {corta(lunesDe(hasta))} – {corta(domingoDe(hasta))}</div>
            <button onClick={() => setBandeja(false)} style={{ ...inp, cursor: 'pointer', padding: '5px 10px', color: GRIS }}>Cerrar</button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            {ciclos.filter(c => pendiente[c.cicloId]).map(c => {
              const r = pendiente[c.cicloId]; const mio = r.aplicado_por === userId
              return (
                <div key={c.cicloId} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 10px', borderRadius: '8px', background: '#f6f9fb', fontSize: '12px' }}>
                  <span style={{ width: '70px', color: NAVY, fontWeight: 500 }}>{c.nombre}</span>
                  <span style={{ flex: 1, color: GRIS }}>{r.fila_pct}% × {cap(intenLbl(r.intensidad))} · {r.sacos_operativos} sacos{r.datos && r.datos.deltaSem != null ? ` · ${r.datos.deltaSem >= 0 ? '+' : ''}${Math.round(r.datos.deltaSem * 100)}% sem` : ''} · {r.aplicado_nombre || '—'}</span>
                  {mio ? <span style={{ color: '#9fb0bf', fontSize: '11px' }}>enviada por ti</span>
                    : <button onClick={() => aprobarPendiente(r)} style={{ ...btnAzul, background: VERDE, padding: '5px 12px' }}>Aprobar</button>}
                  <button onClick={() => { setSel(c.cicloId); setBandeja(false) }} style={{ ...btnLink, fontSize: '11.5px' }}>Ver</button>
                </div>
              )
            })}
          </div>
          <div style={{ fontSize: '11px', color: '#9fb0bf', marginTop: '9px' }}>Para rechazar con motivo, abre la piscina ("Ver"). No puedes aprobar una solicitud que enviaste tú.</div>
        </div>
      )}

      {cargando ? (
        <Caja><Centro>Cargando…</Centro></Caja>
      ) : vista === 'tablero' ? (
        <TableroView tablero={tablero} ccDe={ccDe} pedidoNeto={pedidoNeto} invCorte={invCorte} reservaDias={reservaDias} finca={finca}
          onVer={id => { setSel(id); setVista('piscina'); setDesdeTablero(true) }} />
      ) : !fila ? (
        <Caja><Centro>No hay piscinas con muestreo de gramaje en esta finca a la fecha.<br />
          <span style={{ fontSize: '12px' }}>Registra el gramaje en el módulo Gramaje para que salga la estimación.</span>
        </Centro></Caja>
      ) : (
      <>
        {desdeTablero && (
          <button onClick={() => setVista('tablero')} style={{ ...inp, cursor: 'pointer', color: AZUL, borderColor: BORDE, marginBottom: '12px' }}>‹ Volver al tablero</button>
        )}
        {vald && !valdOk && vig && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '9px', background: '#FBF5E9', border: '0.5px solid #ecd9b4', borderRadius: '10px', padding: '10px 14px', marginBottom: '10px', fontSize: '12.5px', color: AMBAR }}>
            <span>⏱</span><span>La validación manual venció: <b>{vig.motivos.join(' · ')}</b>. Se usa la biomasa por consumo; vuelve a validar si corresponde.</span>
          </div>
        )}
        {pendSel && (
          <div style={{ background: '#FBF5E9', border: '0.5px solid #ecd9b4', borderRadius: '10px', padding: '11px 14px', marginBottom: '10px' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '9px' }}>
              <span style={{ color: AMBAR, fontSize: '15px', lineHeight: 1.3 }}>⏳</span>
              <div style={{ flex: 1, fontSize: '12.5px', color: '#854F0B', lineHeight: 1.55 }}>
                <b style={{ fontWeight: 500 }}>Solicitud pendiente de aprobación</b> · {pendSel.fila_pct}% × {cap(intenLbl(pendSel.intensidad))} · {miles(Number(pendSel.lb_dia))} lb/día · {pendSel.sacos_operativos} sacos · enviada por {pendSel.aplicado_nombre || '—'} {fechaHora(pendSel.aplicado_en)}.
                {pendSel.datos && (pendSel.datos.deltaDia != null || pendSel.datos.deltaSem != null) && <span> Cambio {pendSel.datos.deltaDia != null ? (pendSel.datos.deltaDia >= 0 ? '+' : '') + Math.round(pendSel.datos.deltaDia * 100) + '% dosis' : ''}{pendSel.datos.deltaSem != null ? ' · ' + (pendSel.datos.deltaSem >= 0 ? '+' : '') + Math.round(pendSel.datos.deltaSem * 100) + '% semana' : ''}.</span>}
                {pendSel.motivo_codigo && <div style={{ color: '#9a7636' }}>Motivo: {cap((MOTIVOS.find(m => m[0] === pendSel.motivo_codigo) || [])[1] || pendSel.motivo_codigo)}{pendSel.motivo_eleccion ? ' · ' + pendSel.motivo_eleccion : ''}</div>}
                {soyRemitente ? (
                  <div style={{ color: '#9fb0bf', marginTop: '4px' }}>Enviada por ti · esperando a un segundo jefe. El plan anterior sigue vigente; los botones de decisión están bloqueados para quien la envió.</div>
                ) : puedeAplicar ? (
                  rechazando === pendSel.id ? (
                    <div style={{ marginTop: '8px' }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '6px' }} role="radiogroup" aria-label="Motivo del rechazo">
                        {MOTIVOS_RECHAZO.map(([c, l]) => <button key={c} type="button" role="radio" aria-checked={rechCod === c} onClick={() => setRechCod(c)} style={{ fontFamily: 'inherit', fontSize: '11px', padding: '4px 9px', borderRadius: '20px', cursor: 'pointer', border: '1px solid ' + (rechCod === c ? ROJO : BORDE), background: rechCod === c ? '#FBEAEA' : 'white', color: rechCod === c ? ROJO : NAVY }}>{l}</button>)}
                      </div>
                      <input value={rechTxt} onChange={e => setRechTxt(e.target.value)} placeholder="Comentario (opcional)" style={{ ...inp, width: '100%', marginBottom: '6px' }} />
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button onClick={() => rechazarPendiente(pendSel)} style={{ ...btnAzul, background: ROJO }}>Confirmar rechazo</button>
                        <button onClick={() => { setRechazando(null); setRechCod('') }} style={{ ...inp, cursor: 'pointer', color: GRIS }}>Cancelar</button>
                      </div>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', gap: '8px', marginTop: '8px' }}>
                      <button onClick={() => aprobarPendiente(pendSel)} style={{ ...btnAzul, background: VERDE }}>Aprobar</button>
                      <button onClick={() => { setRechazando(pendSel.id); setRechCod(''); setRechTxt('') }} style={{ ...inp, cursor: 'pointer', color: ROJO, borderColor: '#e7cccb' }}>Rechazar</button>
                    </div>
                  )
                ) : null}
              </div>
            </div>
          </div>
        )}
        {/* Días sin llenar el balanceado: en el promedio pesan como 0 y bajan la biomasa. */}
        {(() => {
          const faltan = fila ? diasSinRegistro(fila.alsRaw, fila.finCons, ventanaDias, fila.siembra) : []
          if (faltan.length < 2) return null
          return (
            <div role="alert" style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', background: '#FBEAEA', border: '0.5px solid #e7cccb', borderRadius: '12px', padding: '11px 16px', marginBottom: '10px', color: ROJO }}>
              <span style={{ fontSize: '18px', lineHeight: 1.1 }}>⚠</span>
              <div>
                <div style={{ fontSize: '13.5px', fontWeight: 600 }}>Faltan {faltan.length} días de balanceado sin llenar (de los últimos {ventanaDias}): la biomasa puede salir baja</div>
                <div style={{ fontSize: '12px', marginTop: '2px' }}>Sin registro: {faltan.map(cortita).join(', ')}. Complétalos en Registro diario antes de decidir la dosis; si la tolva se cargó para varios días, ignora este aviso.</div>
              </div>
            </div>
          )
        })()}
        {/* Veredicto: verde si datos consistentes; ámbar/rojo si hay que validar la biomasa */}
        {bloqueado ? (
          (bm && bm.bloquea) ? (
          <div style={{ background: bm.color === ROJO ? '#FBEAEA' : '#FBF5E9', border: '0.5px solid ' + (bm.color === ROJO ? '#e7cccb' : '#ecd9b4'), borderRadius: '12px', padding: '14px 16px', marginBottom: '10px' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '11px' }}>
              <span style={{ fontSize: '21px', color: bm.color, lineHeight: 1 }}>⚠</span>
              <div style={{ flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '9px', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '14.5px', fontWeight: 500, color: bm.color }}>{cap(bm.nivel)}</span>
                  <span style={{ fontSize: '10.5px', fontWeight: 500, color: bm.color, background: bm.color + '22', padding: '2px 8px', borderRadius: '20px' }}>Diferencia {Math.round(bm.difPct * 100)}%</span>
                </div>
                <div style={{ fontSize: '12.5px', color: '#9a7636', marginTop: '3px' }}>
                  Por consumo <b>{miles(bm.bc)} lb</b> · por densidad <b>{miles(bm.bd)} lb</b> — consumo <b>{Math.round(bm.difPct * 100)}% {bm.menorQue ? 'menor' : 'mayor'}</b> que densidad · relación <b>1 : {num1(bm.relacion)}</b>
                </div>
                <div style={{ fontSize: '12.5px', color: '#9a7636', marginTop: '3px' }}>
                  Alimento por día con intensidad media:{[['por consumo', bm.bc], ['por densidad', bm.bd]].map(([l, bio], i) => {
                    const lbDia = bio * est.plan.MEDIO.tasaDia / 100
                    return <Fragment key={l}>{i > 0 && ' ·'} {l} <b>{num1(lbDia / PARAM.pesoSaco)} sacos</b> ({miles(lbDia)} lb)</Fragment>
                  })}
                </div>
                <div style={{ background: 'white', border: '0.5px solid #ecd9b4', borderRadius: '9px', padding: '11px 13px', marginTop: '10px', fontSize: '12px', color: '#6b5a3a', lineHeight: 1.6 }}>
                  <b style={{ color: '#8a5410' }}>Todavía no hay recomendación:</b> las dos cifras no cuadran y no se sabe cuál es la real. Si se alimenta con la baja y la real es la alta → <b>subalimentación</b>; si es al revés → <b>sobrealimentación y FCR alto</b>.
                  <div style={{ marginTop: '6px', color: '#9a7636' }}>Revisa: último muestreo · siembra y área · sobrevivencia usada · mortalidades/raleos/transferencias · consumo real (no solo enviado) · fechas o registros duplicados. Luego valida la biomasa abajo.</div>
                </div>
              </div>
            </div>
          </div>
          ) : (
          <div style={{ background: '#FBF5E9', border: '0.5px solid #ecd9b4', borderRadius: '12px', padding: '14px 16px', marginBottom: '10px' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '11px' }}>
              <span style={{ fontSize: '21px', color: AMBAR, lineHeight: 1 }}>⚠</span>
              <div style={{ flex: 1 }}>
                <span style={{ fontSize: '14.5px', fontWeight: 500, color: AMBAR }}>Datos de consumo insuficientes</span>
                <div style={{ fontSize: '12.5px', color: '#9a7636', marginTop: '3px' }}>
                  {v && <>{cap(motivoInsuf(v))}.</>}
                </div>
                <div style={{ background: 'white', border: '0.5px solid #ecd9b4', borderRadius: '9px', padding: '11px 13px', marginTop: '10px', fontSize: '12px', color: '#6b5a3a', lineHeight: 1.6 }}>
                  Con eso no sale un consumo semanal confiable. Completa el Registro diario o <b>valida la biomasa a mano</b> abajo. Mientras tanto, los sacos de abajo son solo <b>simulación</b>.
                </div>
              </div>
            </div>
          </div>
          )
        ) : (() => {
          // Color del estado según el tono de la lectura: ok=verde, alerta=ámbar,
          // malo=rojo. El recuadro verde con ✓ ya no miente cuando dice "muy atrasado".
          const tono = ccEval ? (TONO_CC[cc.estado] || 'ok') : est.lectura.tono
          const txtEstado = ccEval ? `${cc.motivo} · ${sg1(cc.desv_g)} g vs la curva (${sg1(Number(cc.desv_pct) * 100).replace(',0', '')}%)` : est.lectura.txt
          const T = tono === 'malo'
            ? { bg: '#FBEAEA', bd: '#f0d2d0', fuerte: ROJO, suave: '#8a4a48', icono: '!' }
            : tono === 'alerta'
            ? { bg: '#FBF5E9', bd: '#ecd9b4', fuerte: AMBAR, suave: '#8a6a1e', icono: '!' }
            : { bg: '#e7f6ef', bd: '#bfe6d2', fuerte: VERDE, suave: '#3d7a63', icono: '✓' }
          return (
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', background: T.bg, border: '0.5px solid ' + T.bd, borderRadius: '12px', padding: '13px 16px', marginBottom: '14px' }}>
            <span style={{ width: '26px', height: '26px', borderRadius: '50%', background: T.fuerte, color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, flex: '0 0 auto' }}>{T.icono}</span>
            <div>
              <div style={{ fontSize: '14.5px', fontWeight: 500, color: T.fuerte }}>{txtEstado}</div>
              <div style={{ fontSize: '12.5px', color: T.suave }}>
                {ccEval && ccDias == null && ccProy.length ? <>A este ritmo no llega a {num1(meta)} g en 10 semanas</> : <>Llegaría a {num1(ccEval ? meta : est.metaUsa)} g en <b>{num1(diasRest)} días</b> (día {num1(diaLlega)} de cultivo){desempCC != null && desempCC < 0.9 ? ' a su ritmo' : ''}</>}
                {!valdOk && bm && bm.nivel === 'precaución' && <span style={{ color: AMBAR }}> · ojo: biomasa con {Math.round(bm.difPct * 100)}% de diferencia</span>}
              </div>
              {valdOk && <div style={{ fontSize: '12px', color: difGrande ? AMBAR : T.suave, marginTop: '3px' }}>
                Biomasa validada manualmente{difGrande && <> · <b>ojo:</b> consumo y densidad aún difieren {Math.round(bm.difPct * 100)}% — revisa si la validación sigue vigente</>}
              </div>}
            </div>
          </div>
          )
        })()}
        {bloqueado && <div style={{ display: 'flex', alignItems: 'center', gap: '9px', fontSize: '12.5px', color: '#3d7a63', margin: '0 2px 14px' }}>
          <span style={{ color: VERDE }}>✓</span>{ccEval ? <>Crecimiento: {cc.motivo.toLowerCase()} ({sg1(cc.desv_g)} g vs la curva)</> : <>El crecimiento va {est.atrasoProyectado <= 0 ? 'adelantado ' + num1(Math.abs(est.atrasoProyectado)) + ' días' : 'atrasado ' + num1(est.atrasoProyectado) + ' días'}</>} — pero no cambies la dosis hasta confirmar la biomasa.
        </div>}

        {/* KPIs */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '11px', marginBottom: '14px' }}>
          {/* Mismos datos de siembra que el Resumen de producción (fn_cc_piscinas). */}
          <Kpi k="Densidad inicial" v={Number(cc?.densidad_ini) ? miles(Number(cc.densidad_ini)) : '—'} u={Number(cc?.densidad_ini) ? '/ha' : ''} nota={Number(cc?.densidad_ini) ? `${num1(Number(cc.densidad_ini) / 10000)} por m²` : null} />
          <Kpi k="Total sembrado" v={Number(cc?.animales_entrada) ? miles(Number(cc.animales_entrada)) : '—'} nota={Number(cc?.animales_entrada) ? 'animales que entraron a la piscina' : null} />
          <Kpi k="Gramaje hoy" v={num1(fila.gramaje)} u="g" />
          <Kpi k="Días de cultivo" v={String(fila.dias)} />
          <Kpi k="Días restantes" v={ccEval && ccDias == null && ccProy.length ? '70+' : num1(diasRest)} color={AZUL} nota={ccEval && ccDias == null && ccProy.length ? `no llega a ${num1(meta)} g en 10 semanas` : `llegaría en el día ${num1(diaLlega)}`} />
          <Kpi k="Biomasa seleccionada" v={miles(biomasaAsumida)} u="lb" nota={notaBio} notaColor={valdOk ? (difGrande ? AMBAR : AZUL) : (confianza === 'alta' ? VERDE : AMBAR)} />
          <KpiBalanceado fila={fila} hasta={hasta} />
        </div>

        {/* Pestañas: no se quita nada, solo se ordena */}
        <div role="tablist" style={{ display: 'flex', gap: '4px', borderBottom: '0.5px solid ' + BORDE, marginBottom: '14px' }}>
          {[['biomasa', 'Biomasa y plan de alimentación'], ['rentabilidad', 'Rentabilidad']].map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={pest === k} onClick={() => setPest(k)}
              style={{ padding: '9px 14px', fontSize: '13px', fontFamily: 'inherit', background: 'none', border: 'none', borderBottom: '2px solid ' + (pest === k ? AZUL : 'transparent'), color: pest === k ? AZUL : GRIS, fontWeight: pest === k ? 500 : 400, cursor: 'pointer', marginBottom: '-0.5px' }}>{l}</button>
          ))}
        </div>

        {pest === 'biomasa' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', marginBottom: '14px' }}>
          {/* Banda 1 — Velocidad de crecimiento con curva observado vs objetivo */}
          <Caja>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '12px', flexWrap: 'wrap', gap: '6px' }}>
              <Titulo sinMargen>Velocidad de crecimiento</Titulo>
              <span style={{ fontSize: '11px', color: '#9fb0bf' }}>Observado vs {ccCurva.length ? 'curva de las fincas' : 'objetivo'}</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '22px', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', gap: '22px', flex: '0 0 auto' }}>
                <div style={{ minWidth: '74px' }}><div style={{ fontSize: '11px', color: GRIS }}>Observado</div><div style={{ fontSize: '22px', fontWeight: 500, color: NAVY }}>{num2(est.gDiaObs)} <span style={{ fontSize: '11px', color: '#9fb0bf' }}>g/día</span></div></div>
                <div style={{ minWidth: '74px' }}><div style={{ fontSize: '11px', color: GRIS }}>Semanal</div><div style={{ fontSize: '22px', fontWeight: 500, color: NAVY }}>{num1(est.gDiaObs * 7)} <span style={{ fontSize: '11px', color: '#9fb0bf' }}>g/sem</span></div></div>
              </div>
              <div style={{ width: '0.5px', alignSelf: 'stretch', background: BORDE, minHeight: '46px' }} />
              <div style={{ flex: '1 1 54%', minWidth: '200px' }}><Curva puntos={fila.muestreos || []} gramaje={fila.gramaje} teoricos={fila.teoricos || []} pl={fila.pl} curva={ccCurva} /></div>
            </div>
            <div style={{ display: 'flex', gap: '14px', marginTop: '10px', fontSize: '11px', color: GRIS, flexWrap: 'wrap', alignItems: 'center' }}>
              <span><span style={{ display: 'inline-block', width: '14px', borderTop: '2px solid ' + AZUL, marginRight: '5px', verticalAlign: 'middle' }} />Observado</span>
              <span><span style={{ display: 'inline-block', width: '14px', borderTop: '2px dashed #B4B2A9', marginRight: '5px', verticalAlign: 'middle' }} />{ccCurva.length ? 'Curva' : 'Objetivo'}</span>
              {(fila.teoricos || []).length > 0 && <span><span style={{ display: 'inline-block', width: '7px', height: '7px', background: '#BA7517', marginRight: '5px', verticalAlign: 'middle' }} />Teórico (domingo)</span>}
              {ccEval ? (
                <span style={{ marginLeft: 'auto', color: Number(cc.desv_g) >= 0 ? VERDE : AMBAR, fontWeight: 500 }}>
                  {Number(cc.desv_g) >= 0 ? '▲' : '▼'} {sg1(cc.desv_g)} g vs la curva{desempCC != null ? ` · Desempeño ${pct0(desempCC)}` : ''}
                </span>
              ) : (
              <span style={{ marginLeft: 'auto', color: est.atrasoProyectado <= 0 ? VERDE : AMBAR, fontWeight: 500 }}>
                {est.atrasoProyectado <= 0 ? `▲ ${num1(Math.abs(est.atrasoProyectado))} días adelantado` : `▼ ${num1(est.atrasoProyectado)} días atrasado`} · Desempeño {pct0(est.desempeno)}
              </span>
              )}
            </div>
            <div style={{ borderTop: '0.5px solid ' + BORDE, marginTop: '14px', paddingTop: '12px' }}>
              <BarrasSemana puntos={fila.muestreos || []} />
            </div>
            <div style={{ display: 'flex', gap: '9px', marginTop: '14px' }}>
              {[['Lineal desde la entrada', num2(fila.dias > 0 ? Math.max(0, fila.gramaje - (fila.pl || 0)) / fila.dias : 0) + ' g/día', NAVY],
                esperadoDia != null ? ['Esperado a esa talla', num2(esperadoDia) + ' g/día', NAVY] : ['Objetivo', num2(est.gDiaObjetivo) + ' g/día', NAVY],
                desempCC != null ? ['Desempeño (última semana)', pct0(desempCC), desempCC >= 0.9 ? VERDE : AMBAR] : ['Desempeño', pct0(est.desempeno), est.desempeno >= 1 ? VERDE : AMBAR],
                ...(fila.teoUlt ? [[`Teórico ${corta(fila.teoUlt.fecha).slice(0, 5)}`,
                  num1(fila.teoUlt.g) + ' g' + (fila.teoUlt.dif != null ? ` · ${fila.teoUlt.dif >= 0 ? '+' : ''}${num1(fila.teoUlt.dif)}` : ''),
                  fila.teoUlt.dif == null ? NAVY : fila.teoUlt.dif >= 0 ? VERDE : ROJO]] : [])].map(([l, v, c]) => (
                  <div key={l} style={{ background: '#f6f9fb', borderRadius: '8px', padding: '8px 11px', flex: 1 }}>
                    <div style={{ fontSize: '10px', color: GRIS }}>{l}</div>
                    <div style={{ fontSize: '15px', fontWeight: 500, color: c }}>{v}</div>
                  </div>
                ))}
            </div>
          </Caja>

          {/* Banda 2 — Biomasa y sobrevivencia: consumo vs densidad en tiles.
              OCULTA por ahora (pedido Melany, nov 2026): cambiar false→true para volver. */}
          {false && (
          <Caja>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '12px', flexWrap: 'wrap', gap: '6px' }}>
              <Titulo sinMargen>Biomasa y sobrevivencia</Titulo>
              <span style={{ fontSize: '11px', color: '#9fb0bf' }}>Consumo vs densidad</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '10px' }}>
              {[
                { l: 'Biomasa (lb)', a: miles(est.biomasaConsumo), d: 'Dens. ' + miles(est.biomasaDensidad), dif: `${bm.menorQue ? '-' : '+'}${Math.round(bm.difPct * 100)}%`, dc: bm.color },
                { l: 'Sobrevivencia', a: pct0(est.sobrevConsumo), d: 'Dens. ' + pct0(est.sobrevDensidad), dif: `${Math.round((est.sobrevConsumo - est.sobrevDensidad) * 100)}pp`, dc: bm.color },
                { l: 'Lb / Hectárea', a: miles(est.lbHa), d: 'Dens. ' + miles(fila.area > 0 ? est.biomasaDensidad / fila.area : 0), dif: '—', dc: GRIS },
                { l: 'FCR parcial', a: est.fcrParcial > 0 ? num2(est.fcrParcial) : '—', d: 'Dens. ' + (est.biomasaDensidad > 0 ? num2(est.consumoAcum / est.biomasaDensidad) : '—'), dif: '—', dc: GRIS },
              ].map(t => (
                <div key={t.l} style={{ background: '#f6f9fb', borderRadius: '9px', padding: '10px 12px' }}>
                  <div style={{ fontSize: '10.5px', color: GRIS }}>{t.l}</div>
                  <div style={{ fontSize: '18px', fontWeight: 500, color: NAVY }}>{t.a}</div>
                  <div style={{ fontSize: '10.5px', color: '#9fb0bf' }}>{t.d}</div>
                  <div style={{ fontSize: '10.5px', color: t.dc }}>{t.dif}</div>
                </div>
              ))}
            </div>
          </Caja>
          )}

          {/* Banda 3 — Ventana de consumo: 7 / 14 / 21 días, plano (incluye ayunos). */}
          {ventanas.length > 0 && (
            <Caja>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '11px', flexWrap: 'wrap', gap: '6px' }}>
                <Titulo sinMargen fuerte>Ventana de consumo</Titulo>
                <span style={{ fontSize: '11px', color: '#9fb0bf' }}>Total del período ÷ días · la oficial es la semanal</span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1.3fr repeat(3, 1fr)', gap: '0', fontSize: '12px', border: '0.5px solid ' + BORDE, borderRadius: '9px', overflow: 'hidden' }}>
                <span style={{ ...celComp, color: '#9fb0bf', fontSize: '11px', background: '#f6f9fb' }}>Días</span>
                {ventanas.map(w => {
                  const on = w.n === ventanaDias
                  return (
                    <button key={w.n} onClick={() => { if (!celda) elegirCelda(celdaAct.fila, celdaAct.inten); setVentanaDias(w.n) }} title={`Usar la ventana de ${w.n} días como oficial`}
                      style={{ ...celComp, textAlign: 'center', cursor: 'pointer', fontWeight: on ? 600 : 500, color: on ? AZUL : NAVY, background: on ? '#e8f1fb' : '#f6f9fb', border: 'none', borderLeft: '0.5px solid ' + BORDE, fontFamily: 'inherit', fontSize: '12.5px' }}>
                      {w.n}d{on && ' ✓'}
                    </button>
                  )
                })}
                <span style={{ ...celComp, color: GRIS }}>Consumo (lb/día)</span>
                {ventanas.map(w => <span key={w.n} style={{ ...celComp, textAlign: 'center', borderLeft: '0.5px solid #eef3f7', fontWeight: w.n === ventanaDias ? 600 : 400, color: w.n === ventanaDias ? NAVY : GRIS }}>{miles(w.dia)}</span>)}
                <span style={{ ...celComp, color: GRIS }}>Biomasa por consumo</span>
                {ventanas.map(w => <span key={w.n} style={{ ...celComp, textAlign: 'center', borderLeft: '0.5px solid #eef3f7', fontWeight: w.n === ventanaDias ? 600 : 400, color: w.n === ventanaDias ? AZUL : GRIS }}>{miles(w.bio)}</span>)}
                <span style={{ ...celComp, color: GRIS }}>Sobrevivencia</span>
                {ventanas.map(w => <span key={w.n} style={{ ...celComp, textAlign: 'center', borderLeft: '0.5px solid #eef3f7', fontWeight: w.n === ventanaDias ? 600 : 400, color: w.n === ventanaDias ? NAVY : GRIS }}>{pct0(w.sobrev)}</span>)}
                <span style={{ ...celComp, color: '#9fb0bf', fontSize: '10.5px' }}>Ayunos / sin dato</span>
                {ventanas.map(w => <span key={w.n} style={{ ...celComp, textAlign: 'center', borderLeft: '0.5px solid #eef3f7', fontSize: '10.5px', color: '#9fb0bf' }}>{w.ayuno} / {w.falt}</span>)}
              </div>
              <div style={{ marginTop: '8px', fontSize: '11px', color: '#9fb0bf' }}>Un día sin registro no se toma como ayuno: se usa el total cargado en el período.</div>
              {fila.salidas.length > 0 && (
                <div style={{ marginTop: '6px', fontSize: '11.5px', color: AMBAR }}>
                  {fila.salidas.map((s, i) => <div key={i}>El {cortita(s.fecha)} salieron {miles(s.cantidad)} en transferencia.</div>)}
                  {fila.larva < fila.larvaTotal
                    ? <div>La sobrevivencia se calcula con {miles(fila.larva)} (de {miles(fila.larvaTotal)}).</div>
                    : <div>Se descuentan cuando haya un peso de domingo posterior; hasta entonces la sobrevivencia cuenta {miles(fila.larvaTotal)}.</div>}
                </div>
              )}
            </Caja>
          )}

          {/* Banda 4 — Supuesto de biomasa + densidad + fuente + validación */}
          <Caja>
            {supuestos.length > 0 && (<>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '11px', flexWrap: 'wrap', gap: '6px' }}>
                <Titulo sinMargen fuerte>Supuesto de biomasa</Titulo>
                <span style={{ fontSize: '11px', color: '#9fb0bf' }}>% de la oficial · la columna elegida manda en la dosis</span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1.3fr repeat(8, 1fr)', border: '0.5px solid ' + BORDE, borderRadius: '9px', overflow: 'hidden', fontSize: '12px' }}>
                <span style={{ background: '#f6f9fb' }} />
                <span style={{ ...celComp, gridColumn: 'span 4', textAlign: 'center', background: NAVY, color: '#fff', fontWeight: 700, fontSize: '12px', letterSpacing: '.04em' }}>POR CONSUMO</span>
                <span style={{ ...celComp, gridColumn: 'span 4', textAlign: 'center', background: AZUL, color: '#fff', fontWeight: 700, fontSize: '12px', letterSpacing: '.04em' }}>POR DENSIDAD</span>
                <span style={{ ...celComp, background: '#f6f9fb', color: '#9fb0bf', fontSize: '10.5px' }}>Indicador</span>
                {supuestos.map(s => {
                  const on = s.p === celdaAct.fila
                  return (
                    <button key={s.p} onClick={() => elegirCelda(s.p, celdaAct.inten)} title={`Usar el supuesto de ${s.p}% en la dosis`}
                      style={{ ...celComp, textAlign: 'center', cursor: 'pointer', border: 'none', borderLeft: '0.5px solid ' + BORDE, background: on ? '#e8f1fb' : '#f6f9fb', fontFamily: 'inherit' }}>
                      <span style={{ fontWeight: on ? 600 : 500, fontSize: '12.5px', color: on ? AZUL : NAVY }}>{s.p}%</span>
                      <span style={{ display: 'block', fontSize: '10px', color: on ? AZUL : '#9fb0bf' }}>{s.p === 100 ? 'oficial' : 'conservador'}</span>
                      {s.p === recomendado && <span style={{ display: 'block', fontSize: '10px', fontWeight: 600, color: VERDE }}>✓ recomiendo</span>}
                    </button>
                  )
                })}
                {supuestosDens.map((s, j) => (
                  <span key={s.p} title="Biomasa según lo sembrado y la sobrevivencia de tabla para este peso. Solo para comparar: no cambia la dosis" style={{ ...celComp, textAlign: 'center', background: '#e8f1fb', borderLeft: j === 0 ? '2px solid ' + AZUL : '0.5px solid ' + BORDE }}>
                    <span style={{ fontWeight: 600, fontSize: '12.5px', color: AZUL }}>{s.p}%</span>
                    <span style={{ display: 'block', fontSize: '10px', color: AZUL }}>{s.p === 100 ? 'densidad' : 'conservador'}</span>
                  </span>
                ))}
                {filasSupuesto.map(([lbl, fn], i) => (
                  <Fragment key={lbl}>
                    <span style={{ ...celComp, color: GRIS, borderTop: '0.5px solid #eef3f7' }}>{lbl}</span>
                    {supuestos.map(s => {
                      const on = s.p === celdaAct.fila
                      const reco = s.p === recomendado && i === filasSupuesto.length - 1
                      return <span key={s.p} style={{ ...celComp, textAlign: 'center', borderTop: '0.5px solid #eef3f7', borderLeft: '0.5px solid #eef3f7', fontWeight: reco || on ? 600 : 400, color: reco ? VERDE : on ? NAVY : GRIS }}>{fn(s)}</span>
                    })}
                    {supuestosDens.map((s, j) => <span key={s.p} style={{ ...celComp, textAlign: 'center', borderTop: '0.5px solid #dce9f6', borderLeft: j === 0 ? '2px solid ' + AZUL : '0.5px solid #dce9f6', background: '#f4f9ff', color: NAVY }}>{fn(s)}</span>)}
                  </Fragment>
                ))}
              </div>
            </>)}

            <div style={{ borderTop: '0.5px solid #eef3f7', marginTop: '12px', paddingTop: '10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
              <span style={{ fontSize: '12px', color: GRIS }}>FCR máximo para {num1(fila.gramaje)} g: <b style={{ color: NAVY, fontWeight: 500 }}>{num2(est.fcrMax)}</b></span>
              <span style={{ fontSize: '12px', color: GRIS }}>Usando: <b style={{ color: NAVY, fontWeight: 500 }}>{cap(fuenteUsada)}</b></span>
            </div>
            {!bloqueado && bm && (
              <div style={{ fontSize: '11.5px', color: bm.color, marginTop: '8px' }}>
                Confianza {confianza}: diferencia {Math.round(bm.difPct * 100)}%{muestreoDias != null && ` · muestreo de hace ${muestreoDias} día${muestreoDias === 1 ? '' : 's'}`}
              </div>
            )}

            {/* Estado GUARDADO: ya validada → tarjeta verde con quién/cuándo + Editar */}
            {esJefe && valdOk && (
              <div style={{ borderTop: '0.5px solid #eef3f7', marginTop: '13px', paddingTop: '13px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', background: '#e7f6ef', border: '0.5px solid #bfe6d2', borderRadius: '10px', padding: '11px 13px', flexWrap: 'wrap' }}>
                  <span style={{ width: '22px', height: '22px', borderRadius: '50%', background: VERDE, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, flex: '0 0 auto', fontSize: '12px' }}>✓</span>
                  <div style={{ flex: 1, minWidth: '180px' }}>
                    <div style={{ fontSize: '13px', fontWeight: 500, color: '#0F6E56' }}>Guardado · {miles(vald.valor_lb)} lb <span style={{ fontWeight: 400, fontSize: '11px' }}>({vald.supuesto_pct ? `${vald.ventana_dias} días · ${vald.supuesto_pct}%` : 'sin escenario registrado'})</span></div>
                    <div style={{ fontSize: '11px', color: '#3d7a63' }}>Validó {vald.validada_nombre || '—'} · {vald.validada_en ? fechaHora(vald.validada_en) : (vald.fecha_ref ? corta(vald.fecha_ref) : '—')}</div>
                  </div>
                  <button onClick={quitarValidacion} style={{ ...inp, cursor: 'pointer', fontWeight: 500, color: AZUL, borderColor: '#bcd3ec', padding: '6px 14px' }}>Editar</button>
                </div>
              </div>
            )}

            {/* Guardar la biomasa del plan (por consumo). La fuente/supuesto ya se
                elige en la tabla de arriba, así que aquí solo se guarda. */}
            {esJefe && !valdOk && (
              <div style={{ borderTop: '0.5px solid #eef3f7', marginTop: '13px', paddingTop: '13px', display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                <button onClick={() => validarBiomasa('consumo')} style={btnAzul}>Guardar · {miles(biomasaAsumida)} lb ({ventanaDias} días · {celdaAct.fila}%)</button>
                <span style={{ fontSize: '11.5px', color: '#9fb0bf' }}>Se guarda quién la validó y cuándo. Desde ahí se recalculan sacos, FCR, costos y tolvas.</span>
              </div>
            )}
          </Caja>
        </div>
        )}

        {pest === 'biomasa' && (<>
        {/* Plan de alimentación + matriz de escenarios */}
        <Caja>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '14px' }}>
            <Titulo sinMargen>Plan de alimentación · esta semana</Titulo>
            <div style={{ display: 'flex', gap: '7px', alignItems: 'center', flexWrap: 'wrap' }}>
              {apRec && <span style={{ fontSize: '11px', color: AZUL, background: '#e8f1fb', padding: '3px 10px', borderRadius: '20px' }}>Aplicado: {apRec.fila_pct}% · {cap(intenLbl(apRec.intensidad))}</span>}
              {!bloqueado && est && <span style={{ fontSize: '11.5px', fontWeight: 500, color: estadoPlan.color, background: estadoPlan.color + '18', padding: '3px 10px', borderRadius: '20px' }}>{estadoPlan.k === 'aplicable' ? '✓' : estadoPlan.k === 'simulacion' ? '◐' : '⚠'} Plan: {cap(estadoPlan.k === 'simulacion' ? 'simulación' : estadoPlan.k)}</span>}
            </div>
          </div>
          {bloqueado ? intenReco && (
            <div style={{ background: '#f6f9fb', borderRadius: '9px', padding: '10px 13px', marginBottom: '13px' }}>
              <div style={{ fontSize: '12.5px', color: NAVY, lineHeight: 1.45 }}>Recomiendo intensidad <b style={{ fontWeight: 600, color: VERDE }}>{cap(intenLbl(intenReco))}</b> con el supuesto de {recomendado}%</div>
              <div style={{ fontSize: '10.5px', color: '#9fb0bf', marginTop: '3px', lineHeight: 1.5 }}>FCR {num2(supReco.fcr)} (máximo {num2(est.fcrMax)}) y {est.atrasoProyectado <= 0 ? num1(Math.abs(est.atrasoProyectado)) + ' días adelantada' : num1(est.atrasoProyectado) + ' días atrasada'}. Es orientativa hasta guardar la biomasa.</div>
            </div>
          ) : estadoPlan.k !== 'aplicable' ? (
            <div style={{ background: estadoPlan.color + '14', border: '0.5px solid ' + estadoPlan.color + '44', borderRadius: '9px', padding: '10px 13px', marginBottom: '12px', fontSize: '12px', color: estadoPlan.color, lineHeight: 1.5 }}>
              <b>{estadoPlan.txt}.</b> {estadoPlan.detalle}{estadoPlan.k === 'simulacion' ? ' — los sacos son referenciales.' : ''}
            </div>
          ) : (
            <div style={{ background: '#f6f9fb', borderRadius: '9px', padding: '10px 13px', marginBottom: '13px' }}>
              <div style={{ fontSize: '12.5px', color: NAVY, lineHeight: 1.45 }}>Recomendación: <b style={{ fontWeight: 500 }}>{cap(intenLbl(recoInten))}</b></div>
              <div style={{ fontSize: '10.5px', color: '#9fb0bf', marginTop: '3px', lineHeight: 1.5 }}>{porQueTxt}</div>
            </div>
          )}

          <div style={{ fontSize: '11px', color: '#7d8fa0', margin: '0 2px 9px' }}>
            <b style={{ fontWeight: 500, textTransform: 'uppercase', letterSpacing: '.04em', color: '#7d8fa0' }}>1 · Elige la intensidad</b> · Supuesto {celdaAct.fila}% · guardado arriba · <span onClick={() => setVerMatriz(v => !v)} style={{ color: AZUL, cursor: 'pointer' }}>{verMatriz ? 'Ver solo intensidad' : 'Ver otros supuestos'}</span>
          </div>
          {verMatriz ? (<>
            <Matriz oficial={biomasaSel} plan={est.plan} pesoSaco={PARAM.pesoSaco} dias={diasAlim} recoFila={recoFila} recoInten={recoInten} hayReco={hayReco} sel={celdaAct} onSel={(f, k) => elegirCelda(f, k)} />
            <div style={{ fontSize: '11px', color: '#9fb0bf', margin: '9px 2px 14px', lineHeight: 1.5 }}>
              Recomendada {hayReco ? `(100% · ${cap(intenLbl(recoInten))})` : '— sin recomendación hasta validar'} · ● Tu elección · 100% = biomasa oficial, 90/80/70 = supuesto conservador
            </div>
          </>) : (() => {
            // 3 tarjetas de intensidad para el supuesto ya elegido (celdaAct.fila).
            const bio = biomasaSel * celdaAct.fila / 100
            return (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px', marginBottom: '14px' }}>
                {[['BAJO', 'Baja'], ['MEDIO', 'Media'], ['ALTO', 'Alta']].map(([k, lbl]) => {
                  const tasa = est.plan[k] ? est.plan[k].tasaDia : 0
                  const lbDia = bio * tasa / 100
                  const selC = k === celdaAct.inten
                  const recoC = k === intenReco
                  return (
                    <button key={k} type="button" onClick={() => elegirCelda(celdaAct.fila, k)}
                      style={{ textAlign: 'center', fontFamily: 'inherit', cursor: 'pointer', borderRadius: '10px', padding: '11px 10px', background: selC ? '#f4f9ff' : '#fff', border: (selC ? '2px' : '0.5px') + ' solid ' + (selC ? AZUL : BORDE) }}>
                      <div style={{ fontSize: '10px', fontWeight: 500, marginBottom: '3px', color: selC ? AZUL : 'transparent' }}>{selC ? '● Tu elección' : !recoC && '·'}{recoC && <span style={{ color: VERDE }}>{selC ? ' · ' : ''}✓ recomiendo</span>}</div>
                      <div style={{ fontSize: '12px', color: GRIS }}>{lbl}</div>
                      <div style={{ fontSize: '20px', fontWeight: 500, color: NAVY }}>{miles(lbDia)}</div>
                      <div style={{ fontSize: '11px', color: '#9fb0bf' }}>{num1(lbDia / PARAM.pesoSaco)} sacos/día</div>
                    </button>
                  )
                })}
              </div>
            )
          })()}

          <div style={{ display: 'grid', gridTemplateColumns: '1.25fr 1fr', gap: '14px' }}>
            {/* Detalle de la celda activa (cierra exacto: biomasa × tasa = lb/día) */}
            <div style={{ background: '#f6f9fb', borderRadius: '9px', padding: '13px 15px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <div style={{ ...titMini, marginBottom: 0 }}>Detalle · {celdaAct.fila}% × {intenLbl(celdaAct.inten)}</div>
                {esReco && <span style={{ fontSize: '10px', color: VERDE, background: '#e7f6ef', borderRadius: '20px', padding: '2px 9px' }}>✓ Recomendada</span>}
              </div>
              <Row k="Tasa aplicada" v={num3(tasaApl) + '%'} />
              <Row k="Por día" v={`${num1(lbDiaSel / PARAM.pesoSaco)} sacos · ${miles(lbDiaSel)} lb`} />
              <Row k={`Semana · ${diasAlim} días`} v={`${num1(sacosSemCalc)} sacos`} />
              <div style={{ borderTop: '0.5px solid #e3ecf2', marginTop: '8px', paddingTop: '6px' }}>
                <Row k="Por pedir (lo que falta)" v={pedir + ' sacos'} fuerte azul />
                <Row k="Costo de consumo" v={dinero(costoConsumo)} />
                <Row k={`Desembolso de compra (${pedir})`} v={dinero(costoCompra)} />
              </div>
              <div style={{ fontSize: '11px', color: GRIS, marginTop: '9px', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                <span style={{ background: '#eef2f6', borderRadius: '6px', padding: '2px 8px' }}>Próxima semana</span> requerimiento estimado {sacosProxPedir} sacos · patrón de {patDiasAlim} días sin confirmar.
              </div>
            </div>

            {/* Tolvas · capacidad: biomasa escogida ÷ 10.000 lb por tolva → cuántas tolvas */}
            <div style={{ background: '#f6f9fb', borderRadius: '9px', padding: '13px 15px' }}>
              <div style={titMini}>Tolvas · capacidad</div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12.5px', padding: '3px 0' }}>
                <span style={{ color: GRIS }}>Biomasa escogida ({celdaAct.fila}%)</span>
                <b style={{ fontWeight: 500 }}>{miles(biomasaAsumida)} lb</b>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12.5px', padding: '3px 0' }}>
                <span style={{ color: GRIS }}>Capacidad por tolva</span>
                <span>{miles(CAP_TOLVA_LB)} lb</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12.5px', padding: '3px 0' }}>
                <span style={{ color: GRIS }}>{probandoTolvas ? `Probando (guardado: ${tolvasGuardadas ?? '—'})` : 'Tolvas actuales'}</span>
                {editTolvas ? (
                  <span style={{ display: 'inline-flex', gap: '6px', alignItems: 'center' }}>
                    <input autoFocus type="number" min="0" value={tolvasTxt} onChange={e => setTolvasTxt(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') guardarTolvas() }} style={{ ...inp, width: '56px' }} />
                    <button onClick={guardarTolvas} style={btnAzul}>Guardar</button>
                    <span onClick={() => setEditTolvas(false)} style={{ color: GRIS, cursor: 'pointer', fontSize: '11.5px' }}>cancelar</span>
                  </span>
                ) : (
                  <span style={{ display: 'inline-flex', gap: '8px', alignItems: 'center' }}>
                    <b style={{ fontWeight: 500 }}>{tolvasAct != null ? tolvasAct : '—'}</b>
                    {esJefe && <span onClick={() => { setTolvasTxt(tolvasAct != null ? String(tolvasAct) : ''); setEditTolvas(true) }} style={{ color: AZUL, cursor: 'pointer', fontSize: '11.5px' }}>{tolvasAct != null ? 'editar' : 'configurar'}</span>}
                  </span>
                )}
              </div>
              {bloqueado && (
                <div style={{ fontSize: '11px', color: '#9a7636', marginTop: '6px' }}>Orientativo: la biomasa todavía no está validada.</div>
              )}
              {(() => {
                const falta = faltanTolvas != null && faltanTolvas > 0
                const bgc = tolvasAct == null ? '#eef2f6' : falta ? '#FBF5E9' : '#e7f6ef'
                const txtc = tolvasAct == null ? GRIS : falta ? '#854F0B' : '#2f6b55'
                const estado = tolvasAct == null ? 'Configura las tolvas actuales'
                  : falta ? `Agrega ${faltanTolvas} tolva${faltanTolvas > 1 ? 's' : ''}`
                  : faltanTolvas < 0 ? `OK · te sobran ${-faltanTolvas}` : `OK · tienes ${tolvasAct}`
                return (
                  <div style={{ background: bgc, borderRadius: '9px', padding: '12px 13px', textAlign: 'center', marginTop: '8px' }}>
                    {bioPorTolva != null ? (<>
                      <div style={{ fontSize: '11px', color: txtc }}>Carga por tolva</div>
                      <div style={{ fontSize: '26px', fontWeight: 500, color: NAVY }}>{miles(bioPorTolva)} <span style={{ fontSize: '12px', color: GRIS }}>lb</span></div>
                      <div style={{ fontSize: '11.5px', color: txtc, fontWeight: 500 }}>{bioPorTolva > CAP_TOLVA_LB ? 'Sobre' : 'Bajo'} {miles(CAP_TOLVA_LB)} · necesitas {tolvasNec} · {faltanTolvas > 0 ? `agrega ${faltanTolvas}` : faltanTolvas < 0 ? `te sobran ${-faltanTolvas}` : 'OK'}</div>
                    </>) : (<>
                      <div style={{ fontSize: '11px', color: txtc }}>Necesitas</div>
                      <div style={{ fontSize: '24px', fontWeight: 500, color: NAVY }}>{tolvasNec} <span style={{ fontSize: '12px', color: GRIS }}>tolvas</span></div>
                      <div style={{ fontSize: '11.5px', color: txtc, fontWeight: 500 }}>{estado}</div>
                    </>)}
                  </div>
                )
              })()}
            </div>
          </div>

          {/* 2 · Así se alimentaría la semana (libras por día). Lo pasado = ejecución real
              (candado); lo futuro, la dosis elegida. El pedido cuenta solo lo que falta. */}
          <div style={{ background: '#f6f9fb', borderRadius: '9px', padding: '12px 14px', margin: '14px 0 0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: '8px', marginBottom: '10px' }}>
              <div style={{ ...titMini, marginBottom: 0 }}>2 · Así se alimentaría la semana</div>
              <span style={{ fontSize: '11px', color: GRIS }}>{diasAlim} de 7 días · {miles(lbDiaSel)} lb/día{calEditable ? ' · toca un día futuro para ponerlo en ayuno' : ''}</span>
            </div>
            <Calendario dias={calDias} editable={calEditable} onToggle={toggleDia} lbDia={lbDiaSel} hoy={hoy} />
            {haySinRegistro && <div style={{ fontSize: '11.5px', color: ROJO, marginTop: '8px', background: '#FBEAEA', borderRadius: '8px', padding: '7px 10px' }}>Hay días pasados sin registro — resuélvelos en Registro diario.</div>}
            {diasDados > 0 && (
              <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', marginTop: '11px', fontSize: '11.5px', color: GRIS }}>
                <span>Ya alimentado: <b style={{ fontWeight: 500, color: NAVY }}>{miles(lbYaAlim)} lb</b> ({diasDados} día{diasDados === 1 ? '' : 's'})</span>
                <span>Falta: <b style={{ fontWeight: 500, color: NAVY }}>{miles(lbFaltan)} lb</b> ({diasAlimPend} día{diasAlimPend === 1 ? '' : 's'})</span>
                <span>Por pedir: <b style={{ fontWeight: 500, color: AZUL }}>{pedir} sacos</b></span>
              </div>
            )}
            {semanaPasada && <div style={{ fontSize: '11px', color: '#9fb0bf', marginTop: '8px' }}>Semana pasada · solo lectura.</div>}
          </div>

          {/* Escenario aplicado (trazabilidad) o controles para aplicar/reemplazar */}
          {!bloqueado && (yaAplicada && apRec ? (
            <div style={{ borderTop: '0.5px solid #eef3f7', marginTop: '14px', paddingTop: '13px' }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '9px', background: '#e7f6ef', border: '0.5px solid #bfe6d2', borderRadius: '9px', padding: '11px 13px' }}>
                <span style={{ color: VERDE, fontSize: '15px', lineHeight: 1.3 }}>✓</span>
                <div style={{ fontSize: '12px', color: '#2f6b55', lineHeight: 1.55 }}>
                  <b style={{ fontWeight: 500 }}>Aplicado{apRec.aplicado_nombre ? ' por ' + apRec.aplicado_nombre : ''}</b> · {fechaHora(apRec.aplicado_en)} · {apRec.fila_pct}% × {cap(intenLbl(apRec.intensidad))}
                  <div style={{ color: GRIS }}>Motivo: {apRec.motivo_codigo ? cap((MOTIVOS.find(m => m[0] === apRec.motivo_codigo) || [])[1] || apRec.motivo_codigo) + (apRec.motivo_eleccion ? ' · ' + apRec.motivo_eleccion : '') : (apRec.motivo_eleccion || 'combinación recomendada')}</div>
                  {puedeAplicar && <div style={{ color: '#9fb0bf', marginTop: '2px' }}>Elige otra celda para reemplazarlo.</div>}
                </div>
              </div>
            </div>
          ) : puedeAplicar ? (
            <div style={{ borderTop: '0.5px solid #eef3f7', marginTop: '14px', paddingTop: '13px' }}>
              {nivelCambio === 'fuerte' && (
                <div style={{ marginBottom: '10px', background: ROJO + '14', border: '0.5px solid ' + ROJO + '44', borderRadius: '9px', padding: '10px 13px', fontSize: '12px', color: ROJO }}>
                  Cambio mayor al 20%: requiere <b>aprobación de un segundo jefe</b> antes de activarse.
                </div>
              )}
              {requiereMotivo && (() => {
                const otroVacio = motivoCod === 'otro' && !motivoTxt.trim()
                return (
                <div style={{ marginBottom: '10px' }}>
                  <div style={{ fontSize: '11.5px', color: AMBAR, marginBottom: '6px' }}>Elegiste un escenario distinto al recomendado{pidiendoMotivo && faltaMotivo ? ' — elige el motivo para continuar' : ''}. Queda en el historial:</div>
                  <div role="radiogroup" aria-label="Motivo del cambio" style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '8px' }}>
                    {MOTIVOS.map(([cod, lbl]) => (
                      <button key={cod} type="button" role="radio" aria-checked={motivoCod === cod} onClick={() => setMotivoCod(cod)}
                        style={{ fontFamily: 'inherit', fontSize: '11.5px', padding: '5px 10px', borderRadius: '20px', cursor: 'pointer', border: '1px solid ' + (motivoCod === cod ? AZUL : BORDE), background: motivoCod === cod ? '#e8f1fb' : 'white', color: motivoCod === cod ? AZUL : NAVY, fontWeight: motivoCod === cod ? 500 : 400 }}>{lbl}</button>
                    ))}
                  </div>
                  <div style={{ fontSize: '11px', color: motivoCod === 'otro' ? (otroVacio ? ROJO : NAVY) : GRIS, marginBottom: '3px' }}>{motivoCod === 'otro' ? 'Comentario obligatorio' : 'Comentario opcional'}</div>
                  <input value={motivoTxt} onChange={e => setMotivoTxt(e.target.value)} placeholder={motivoCod === 'otro' ? 'Describe el motivo' : 'Comentario o evidencia'} style={{ ...inp, width: '100%', borderColor: otroVacio && pidiendoMotivo ? ROJO : BORDE }} />
                  {otroVacio && pidiendoMotivo && <div style={{ fontSize: '11px', color: ROJO, marginTop: '4px' }}>Escribe el motivo para "Otro".</div>}
                </div>
                )
              })()}
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                <button onClick={aplicarEscenario} disabled={!aplicarOk || faltaMotivo} style={{ ...btnAzul, opacity: (!aplicarOk || faltaMotivo) ? 0.5 : 1, cursor: (!aplicarOk || faltaMotivo) ? 'default' : 'pointer' }}>
                  {requiereAprobacion ? 'Enviar a aprobación' : apRec ? 'Reemplazar escenario aplicado' : 'Aplicar este escenario'}
                </button>
                <span style={{ fontSize: '11.5px', color: '#9fb0bf' }}>
                  {!aplicarOk ? 'No se puede aplicar en simulación o bloqueado.' : faltaMotivo ? 'Elige el motivo del cambio.' : requiereAprobacion ? 'Cambio >20%: lo revisa y aprueba un segundo jefe.' : esReco ? 'Es la combinación recomendada por el sistema.' : ''}
                </span>
              </div>
            </div>
          ) : null)}

          <div style={{ fontSize: '12.5px', color: GRIS, marginTop: '13px' }}>Alimento: <b style={{ color: NAVY, fontWeight: 500 }}>{est.alimento.nombre}</b> · {dinero(est.alimento.usdSaco)} el saco</div>
        </Caja>

        {mostrarPvE && (
          <div style={{ marginTop: '14px' }}><Caja>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
              <Titulo sinMargen>Planificado vs ejecutado{semanaCompleta ? '' : ' · a la fecha'}</Titulo>
              {cumplimiento != null && <span style={{ fontSize: '11.5px', fontWeight: 500, color: cumColor(cumplimiento), background: cumColor(cumplimiento) + '18', borderRadius: '20px', padding: '3px 10px' }}>Cumplimiento {Math.round(cumplimiento * 100)}% · {cumplimiento >= 1 ? 'exceso' : 'déficit'}</span>}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px,1fr))', gap: '11px' }}>
              <Mini k="Planificado a la fecha" v={`${miles(pve.planLb)} lb`} />
              <Mini k="Alimentado a la fecha" v={`${miles(pve.ejecLb)} lb`} />
              <Mini k="Diferencia" v={`${difSacosPvE >= 0 ? '+' : ''}${num1(difSacosPvE)} sacos`} />
              <Mini k="Diferencia costo" v={`${difCostPvE >= 0 ? '+' : ''}${dinero(difCostPvE)}`} />
            </div>
            <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', marginTop: '12px', fontSize: '12px', color: GRIS }}>
              <span>Ayunos no planificados: <b style={{ color: pve.ayNoPlan > 0 ? AMBAR : NAVY, fontWeight: 500 }}>{pve.ayNoPlan}</b></span>
              <span>Días sin registro: <b style={{ color: pve.sinReg > 0 ? ROJO : NAVY, fontWeight: 500 }}>{pve.sinReg}</b></span>
              <span>Alimentó pese a ayuno planificado: <b style={{ color: pve.fedExtra > 0 ? AMBAR : NAVY, fontWeight: 500 }}>{pve.fedExtra}</b></span>
              <span>Ayunos planificados: <b style={{ color: NAVY, fontWeight: 500 }}>{pve.ayPlan}</b></span>
            </div>
            <div style={{ fontSize: '11px', color: '#9fb0bf', marginTop: '10px', lineHeight: 1.5 }}>
              Plan vigente desde {corta(vigenteDesde)}{apRec.aplicado_nombre ? ', aplicado por ' + apRec.aplicado_nombre : ''} · {pve.dias} día(s) comparados. Costo ejecutado real (precio de cada registro, respeta cambios de producto): {dinero(ejecCostPvE)}.
            </div>
          </Caja></div>
        )}
        </>)}

        {pest === 'rentabilidad' && !rent && <Caja><Centro>Sin datos para la rentabilidad de esta piscina.</Centro></Caja>}
        {pest === 'rentabilidad' && rent && (
          <div><Caja>
            <Titulo>Rentabilidad</Titulo>
            {bloqueado && <div style={{ fontSize: '11.5px', color: '#854F0B', background: '#FBF5E9', border: '0.5px solid #ecd9b4', borderRadius: '8px', padding: '8px 11px', marginBottom: '10px' }}>Referencial · la biomasa aún no está validada. Guárdala arriba para confirmar estos números.</div>}
            {!rent.noComercial && rent.supuesto != null && (
              <div style={{ fontSize: '11.5px', color: GRIS, marginBottom: '10px' }}>Sobre el escenario elegido: <b style={{ color: NAVY, fontWeight: 500 }}>{rent.supuesto}% de la biomasa oficial</b>{rent.supuesto === 100 ? ' (oficial)' : ''}{rent.hoy ? ` · ${miles(rent.hoy.libras)} lb` : ''}.</div>
            )}
            {rent.bajoComercial && <div style={{ fontSize: '11.5px', color: '#854F0B', background: '#FBF5E9', border: '0.5px solid #ecd9b4', borderRadius: '8px', padding: '8px 11px', marginBottom: '10px' }}>Gramaje por debajo del mínimo comercial ({num1(rent.gHoy)} g · mín {G_MIN_COMERCIAL} g): el precio de “cosechar hoy” es referencial.</div>}
            {rent.listo ? (
              <div style={{ fontSize: '12.5px', color: '#4a5a67' }}>Ya está en talla de cosecha ({num1(rent.gHoy)} g). Ingreso estimado hoy: <b style={{ color: NAVY, fontWeight: 500 }}>{dinero(rent.ingresoHoy)}</b> ({cap(rent.pHoy.conviene)} a {dinero(rent.pHoy.mejor)}/lb).</div>
            ) : (() => { const h = rent.hoy, m = rent.meta, p = rent.panel; return (<>
              {rent.alertaDatos && <div style={{ fontSize: '11.5px', color: ROJO, background: '#FBEAEA', borderRadius: '8px', padding: '8px 11px', marginBottom: '10px' }}>Sobrevivencia por consumo {rent.alertaDatos}% ({'>'}100%): la biomasa por consumo parece alta. Revisa los datos antes de decidir; esta rentabilidad es referencial.</div>}
              {rent.subeEscalon && <div style={{ fontSize: '11.5px', color: AMBAR, margin: '0 0 10px' }}>Meta de {num1(meta)} g ya alcanzada ({num1(rent.gHoy)} g); se evalúa el siguiente escalón de {num1(rent.metaUsa)} g.</div>}
              <div style={{ background: rent.esperar ? '#e7f6ef' : '#FBF5E9', borderRadius: '9px', padding: '10px 13px', marginBottom: '13px', fontSize: '12.5px', color: rent.esperar ? '#2f6b55' : '#854F0B' }}>
                <b style={{ fontWeight: 500 }}>{rent.esperar ? 'Conviene esperar a la meta' : 'Conviene cosechar hoy'}:</b> {rent.esperar ? '+' : ''}{dinero(rent.valor)} de {rent.esperar ? 'mejor utilidad' : 'diferencia'} ({dinero(rent.esperar ? m.utilHaDia : h.utilHaDia)}/ha·día). Faltan {p.dias} días hasta {num1(rent.metaUsa)} g.
              </div>
              {plCC && cc && <div style={{ marginBottom: '13px' }}><TablaCosecha p={{ ...cc, meta }} pl={plCC} det={ccDet} /></div>}
              <button type="button" onClick={() => setRentDet(x => !x)} style={{ background: 'none', border: 'none', padding: '2px 0', marginBottom: rentDet ? '10px' : 0, fontFamily: 'inherit', fontSize: '12.5px', color: AZUL, cursor: 'pointer', fontWeight: 500 }}>{rentDet ? '▾' : '▸'} Detalle: cosechar hoy vs llegar a la meta</button>
              {rentDet && (<>
              <div style={{ display: 'grid', gridTemplateColumns: '1.6fr 1fr 1fr', fontSize: '12px', border: '0.5px solid ' + BORDE, borderRadius: '9px', overflow: 'hidden' }}>
                <span style={{ padding: '7px 9px', background: '#f6f9fb' }} />
                <span style={{ padding: '7px 9px', textAlign: 'right', fontWeight: 500, color: GRIS, background: '#f6f9fb' }}>Cosechar hoy</span>
                <span style={{ padding: '7px 9px', textAlign: 'right', fontWeight: 500, color: AZUL, background: '#f6f9fb' }}>Llegar a la meta</span>
                <RentRow head k="Producción" />
                <RentRow k="Días de cultivo" a={h.dias} b={m.dias} />
                <RentRow k="Gramaje (g)" a={num2(h.g)} b={num2(m.g)} />
                <RentRow k="Libras a cosechar" a={miles(h.libras)} b={miles(m.libras)} />
                <RentRow k="Libras por hectárea" a={miles(h.lbHa)} b={miles(m.lbHa)} />
                <RentRow head k="Precio y venta" />
                <RentRow k="Precio entero ($/lb)" a={num3(h.precio.entero)} b={num3(m.precio.entero)} />
                <RentRow k="Precio cola equiv. ($/lb)" a={num3(h.precio.cola)} b={num3(m.precio.cola)} />
                <RentRow k="Qué conviene vender" a={cap(h.conviene)} b={cap(m.conviene)} azul />
                <RentRow k="Ingreso vendiendo entero" a={dinero(h.ingEnt)} b={dinero(m.ingEnt)} />
                <RentRow k="Ingreso vendiendo cola" a={dinero(h.ingCol)} b={dinero(m.ingCol)} />
                <RentRow k="Ingreso por raleos" a={dinero(h.ingRaleo)} b={dinero(m.ingRaleo)} />
                <RentRow head k="Costos" />
                <div style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 9px', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '11px', color: GRIS }}>Costo ha·día:</span>
                  <span style={{ display: 'inline-flex', border: '0.5px solid ' + BORDE, borderRadius: '7px', overflow: 'hidden', fontSize: '11px' }}>
                    {[['total', 'Total'], ['real', 'Real']].map(([k, l]) => { const vc = cuadroHaDia ? (k === 'total' ? cuadroHaDia.total : cuadroHaDia.real) : null; return (
                      <button key={k} type="button" onClick={() => setBaseCosto(k)} style={{ padding: '3px 10px', border: 'none', fontFamily: 'inherit', cursor: 'pointer', fontWeight: baseCosto === k ? 500 : 400, background: baseCosto === k ? AZUL : 'white', color: baseCosto === k ? 'white' : GRIS }}>{l}{vc != null ? ' $' + num2(vc) : ''}</button>
                    ) })}
                  </span>
                  {cuadroHaDia ? (<>
                    <span style={{ fontSize: '10.5px', color: '#9fb0bf' }}>{(() => { const M3 = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']; return cuadroHaDia.promedio ? `Cuadro · promedio ${cuadroHaDia.meses.map(x => M3[x.mes - 1]).join('–')} ${cuadroHaDia.meses[cuadroHaDia.meses.length - 1].anio}` : `Cuadro presupuestal · ${M3[cuadroHaDia.mes - 1]} ${cuadroHaDia.anio}` })()}</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '10.5px', color: GRIS }}>· promedio
                      <span style={{ display: 'inline-flex', border: '0.5px solid ' + BORDE, borderRadius: '7px', overflow: 'hidden' }}>
                        {[2, 3, 4].map(nn => <button key={nn} type="button" onClick={() => setMesesProm(nn)} style={{ padding: '2px 8px', border: 'none', fontFamily: 'inherit', fontSize: '10.5px', cursor: 'pointer', background: mesesProm === nn ? AZUL : 'white', color: mesesProm === nn ? 'white' : GRIS, fontWeight: mesesProm === nn ? 500 : 400 }}>{nn}</button>)}
                      </span>meses</span>
                  </>) : (<>
                    <span style={{ fontSize: '10.5px', color: GRIS }}>fijo:</span>
                    <label style={{ fontSize: '10.5px', color: GRIS, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>Total $<input value={fijoTotal} onChange={e => setFijoTotal(e.target.value)} placeholder="0,00" inputMode="decimal" style={{ ...inp, width: '64px', padding: '3px 7px', fontSize: '11px', textAlign: 'right' }} /></label>
                    <label style={{ fontSize: '10.5px', color: GRIS, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>Real $<input value={fijoReal} onChange={e => setFijoReal(e.target.value)} placeholder="0,00" inputMode="decimal" style={{ ...inp, width: '64px', padding: '3px 7px', fontSize: '11px', textAlign: 'right' }} /></label>
                    <span style={{ fontSize: '10px', color: '#9fb0bf' }}>fijo hasta que cargues el Cuadro de esta finca{fijoAct ? '' : ` · si lo dejas vacío usa el respaldo $${num2(cfg.costoHaDia || 0).replace(/,00$/, '')}`}</span>
                  </>)}
                </div>
                <div style={{ gridColumn: '1 / -1', padding: '0 9px 5px', fontSize: '10px', color: '#9fb0bf' }}>Costo operativo = ha·día × {num1(fila.area)} ha × {fila.dias} días desde la ocupación (la secada no cuenta). <b style={{ color: '#7d8fa0', fontWeight: 500 }}>Real</b> descuenta activos, mejoras y admin; <b style={{ color: '#7d8fa0', fontWeight: 500 }}>Total</b> es el costo completo.</div>
                <RentRow k="Costo de la larva" a={dinero(h.costoLarva)} b={dinero(m.costoLarva)} />
                <RentRow k={`Costo operativo ($${num2(costoHaDiaUsar || 0).replace(/,00$/, '')}/ha·día)`} a={dinero(h.costoOper)} b={dinero(m.costoOper)} />
                <RentRow k="Alimento consumido hasta hoy" a={dinero(h.alimConsumido)} b={dinero(m.alimConsumido)} />
                <RentRow k="Alimento que falta hasta meta" a="—" b={dinero(m.alimFalta)} />
                <RentRow fuerte k="Costo total" a={dinero(h.costoTotal)} b={dinero(m.costoTotal)} />
                <RentRow k="Costo por libra ($/lb)" a={num3(h.costoLb)} b={num3(m.costoLb)} />
                <RentRow head k="Resultado" />
                <RentRow k="Utilidad vendiendo entero" a={dinero(h.utilEnt)} b={dinero(m.utilEnt)} />
                <RentRow k="Utilidad vendiendo cola" a={dinero(h.utilCol)} b={dinero(m.utilCol)} />
                <RentRow fuerte bg="#e7f6ef" k="Mejor utilidad" a={dinero(h.mejorUtil)} b={dinero(m.mejorUtil)} />
                <RentRow k="Utilidad por hectárea" a={dinero(h.utilHa)} b={dinero(m.utilHa)} />
                <RentRow k="Utilidad por ha · día" a={dinero(h.utilHaDia)} b={dinero(m.utilHaDia)} />
                <RentRow k="Margen sobre la venta" a={pct0(h.margen)} b={pct0(m.margen)} />
                <RentRow k="FCR del ciclo" a={num2(h.fcr)} b={num2(m.fcr)} />
              </div>
              <div style={{ fontSize: '11px', color: '#9fb0bf', textTransform: 'uppercase', letterSpacing: '.04em', margin: '14px 2px 8px' }}>Alimento que falta hasta la meta</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: '10px' }}>
                <Mini k="Biomasa que queda" v={`${miles(p.biomasa)} lb`} />
                <Mini k="Días que faltan" v={`${p.dias}`} />
                <Mini k="Alimento que falta" v={`${miles(p.alimLb)} lb`} />
                <Mini k="Sacos que faltan" v={`${p.alimSacos}`} />
                <Mini k="Promedio por día" v={`${num1(p.promSacosDia)} sacos`} />
                <Mini k="Costo de ese alimento" v={dinero(p.costo)} />
              </div>
              <div style={{ fontSize: '11px', color: '#9fb0bf', marginTop: '10px', lineHeight: 1.5 }}>Cosechar hoy usa la biomasa, el precio y los costos de hoy. Llegar a la meta proyecta con el <b>ritmo observado reciente</b> hasta {num1(rent.metaUsa)} g, sumando el alimento que faltaría. Biomasa = escenario elegido ({rent.supuesto}% de la oficial · fuente {cap(fuenteUsada)}). Larva = costo hundido. Raleo en 0 (100% nadando). Alimento consumido valorado al <b>precio realmente registrado</b> de cada día{rent.sinPrecioPct > 0.001 ? ` (${num1(rent.sinPrecioPct * 100)}% de las libras sin precio registrado se valoró al de referencia)` : ''}. El alimento que falta usa el precio de referencia de la talla. No incluye variación de precio, mortalidad extraordinaria ni costos de cosecha/transporte.</div>
              </>)}
            </>) })()}
          </Caja></div>
        )}
      </>
      )}

      {diag && !cargando && ciclos.length > 0 && <TablaDiagnostico filas={diagnostico} hasta={hasta} />}
    </div>
  )
}

// Tabla de diagnóstico de la ventana de consumo (solo lectura, no guarda nada).
function TablaDiagnostico({ filas, hasta }) {
  const d7 = v => v.d7 != null ? miles(v.d7) : '—'
  const dp = v => v.dPrev != null ? miles(v.dPrev) : '—'
  const tnd = v => v.tend == null ? '—' : (v.tend >= 0 ? '+' : '') + Math.round(v.tend * 100) + '%'
  const tndCol = v => v.tend == null ? GRIS : (v.tend > 0.20 || v.tend < -0.15) ? (v.tend < -0.15 ? ROJO : AMBAR) : VERDE
  const th = { padding: '9px 7px', fontWeight: 500, textAlign: 'right', whiteSpace: 'nowrap' }
  const td = { padding: '9px 7px', textAlign: 'right', whiteSpace: 'nowrap' }
  return (
    <div style={{ marginTop: '18px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', margin: '0 2px 6px' }}>
        <span style={{ fontSize: '11px', letterSpacing: '0.04em', textTransform: 'uppercase', color: '#9fb0bf' }}>Diagnóstico · ventana de consumo</span>
        <span style={{ background: '#FAEEDA', color: AMBAR, fontSize: '11px', padding: '3px 9px', borderRadius: '6px' }}>Solo lectura · no guarda nada</span>
      </div>
      <div style={{ fontSize: '12px', color: GRIS, margin: '0 2px 10px' }}>
        Ventana analizada: <b style={{ color: NAVY, fontWeight: 500 }}>{corta(sumarDias(hasta, -13))} – {corta(hasta)}</b> · Datos registrados hasta: <b style={{ color: NAVY, fontWeight: 500 }}>{corta(hasta)}</b>
      </div>
      <div style={{ overflowX: 'auto', border: '0.5px solid ' + BORDE, borderRadius: '12px', background: 'white' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px', minWidth: '940px' }}>
          <thead>
            <tr style={{ color: GRIS }}>
              <th style={{ ...th, textAlign: 'left', paddingLeft: '12px' }}>Piscina</th>
              <th style={th}>7d</th>
              <th style={th}>Sem. ant.</th>
              <th style={th}>Tend.</th>
              <th style={th}>14d simple</th>
              <th style={th}>14d ponder.</th>
              <th style={th}>Alim / ayuno / falt.</th>
              <th style={th}>Biomasa (antes→desp.)</th>
              <th style={th}>Dif. vs dens.</th>
              <th style={{ ...th, textAlign: 'left' }}>Biomasa</th>
              <th style={{ ...th, textAlign: 'left', paddingRight: '12px' }}>Confiabilidad</th>
            </tr>
          </thead>
          <tbody>
            {filas.map(({ f, v, bA, bB, difA, difB, nb, conf }) => (
              <tr key={f.cicloId} style={{ borderTop: '0.5px solid ' + BORDE }}>
                <td style={{ ...td, textAlign: 'left', paddingLeft: '12px', color: NAVY }}>{f.nombre}</td>
                <td style={td}>{d7(v)}</td>
                <td style={td}>{dp(v)}</td>
                <td style={{ ...td, color: tndCol(v) }}>{tnd(v)}</td>
                <td style={{ ...td, color: GRIS }}>{miles(v.simple)}</td>
                <td style={{ ...td, color: v.valido ? NAVY : GRIS }} title={v.valido ? '' : 'Simulación — sin semana completa o con muy pocas cargas'}>{miles(v.ponder)}{!v.valido && <span style={{ fontSize: '10px', color: GRIS }}> simul.</span>}</td>
                <td style={{ ...td, color: GRIS }} title={v.multi > 0 ? `${v.multi} día(s) con 2+ registros (se suman)` : ''}>{v.alim} / {v.ayuno} / <span style={{ color: v.falt > 0 ? AMBAR : GRIS }}>{v.falt}</span>{v.multi > 0 && <span style={{ fontSize: '10px', color: AMBAR }}> · {v.multi}×2+</span>}</td>
                <td style={td}>{v.valido ? <><span style={{ color: GRIS }}>{miles(bA)}</span> → {miles(bB)}</> : <span style={{ color: GRIS }}>—</span>}</td>
                <td style={td}>{v.valido ? <><span style={{ color: GRIS }}>{Math.round(difA * 100)}%</span> → {Math.round(difB * 100)}%</> : <span style={{ color: GRIS }}>—</span>}</td>
                <td style={{ ...td, textAlign: 'left', color: v.valido ? nb.color : GRIS }}>{v.valido ? cap(nb.nivel) : '—'}</td>
                <td style={{ ...td, textAlign: 'left', paddingRight: '12px', color: conf.color }}>{conf.txt}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', margin: '12px 2px 0', fontSize: '11.5px', color: GRIS, lineHeight: 1.5 }}>
        <span><b style={{ fontWeight: 500, color: NAVY }}>Ponderado</b> = (2·Σreciente + Σanterior) ÷ (2·n reciente + n anterior) — con sumas y días alimentados, sin proyección por tendencia</span>
        <span><b style={{ fontWeight: 500, color: NAVY }}>Ayuno</b> se excluye del promedio (no cuenta como 0)</span>
        <span><b style={{ fontWeight: 500, color: NAVY }}>Datos suficientes</b>: una semana completa comiendo y al menos {DIAS_MINIMOS} días con balanceado en ella</span>
      </div>
    </div>
  )
}

// Vista Tablero: piscinas ordenadas por urgencia. Las que requieren atención van
// arriba como tarjetas; las que están al día, abajo en tabla compacta. Solo lectura.
function TableroView({ tablero, ccDe = {}, pedidoNeto, invCorte, reservaDias, finca, onVer }) {
  const [verPedido, setVerPedido] = useState(false)
  const [expP, setExpP] = useState(null)
  const netoTotal = pedidoNeto.reduce((t, p) => t + p.neto, 0)
  const desembolsoNeto = pedidoNeto.reduce((t, p) => t + p.desembolso, 0)
  const fechaHoraCorta = iso => { try { return new Date(iso).toLocaleString('es-EC', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) } catch { return corta(iso) } }
  const estProd = { pedir: ['Pedir', AZUL], cubierto: ['Cubierto', VERDE], falta: ['Dato faltante', AMBAR] }
  // Estado de crecimiento a partir de la lectura biológica.
  const tonoInfo = t => t === 'malo' ? ['Muy atrasado', ROJO] : t === 'alerta' ? ['Atrasado', AMBAR] : ['En ritmo', VERDE]
  // Tono de crecimiento: el de la curva real (como el Resumen); si no hay, la lectura de Estimación.
  const tonoDe = r => { const c = ccDe[r.f.cicloId]; return c && c.estado !== 'gris' ? (TONO_CC[c.estado] || 'ok') : (r.est && r.est.lectura && r.est.lectura.tono) }
  const gSemDe = r => (r.est && r.est.gDiaObs > 0) ? r.est.gDiaObs * 7 : null
  // Motivo de atención (orden: cosechar/bloqueada = alta, resto = media). null = al día.
  const atencionDe = r => {
    if (r.bloqueado) return { sev: 3, label: 'Pendiente', txt: 'Validar biomasa para evaluar', col: ROJO, bd: '#e6c9c7' }
    if (r.rent && !r.rent.listo && !r.rent.noComercial && r.rent.valor < 0) return { sev: 3, label: 'Cosecha', txt: `Conviene cosechar · +${dinero(Math.abs(r.rent.valor))}`, col: ROJO, bd: '#e6c9c7' }
    if (!r.ap) return { sev: 2, label: 'Pendiente', txt: 'Falta aplicar escenario', col: AMBAR, bd: '#ecd9b4' }
    if (tonoDe(r) === 'malo') return { sev: 2, label: 'Estado', txt: 'Crecimiento muy atrasado', col: AMBAR, bd: '#ecd9b4' }
    return null
  }
  const conMotivo = tablero.map(r => ({ r, a: atencionDe(r) }))
  const atencion = conMotivo.filter(x => x.a).sort((x, y) => y.a.sev - x.a.sev || (Math.abs((y.r.rent && y.r.rent.valor) || 0) - Math.abs((x.r.rent && x.r.rent.valor) || 0)))
  const alDia = conMotivo.filter(x => !x.a)
  // Veredicto de cosecha para la tabla "al día".
  const cosechaTxt = r => !r.rent ? ['—', '#c9d3dc'] : r.rent.noComercial ? ['aún no', GRIS] : r.rent.listo ? ['listo', NAVY] : r.rent.valor >= 0 ? ['esperar', VERDE] : ['cosechar', ROJO]
  const th = { padding: '8px 6px', fontWeight: 500, textAlign: 'right', color: GRIS }
  return (<>
    {atencion.length > 0 && (<>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '9px' }}>
        <span style={{ fontSize: '12px', fontWeight: 500, color: '#9a7636', textTransform: 'uppercase', letterSpacing: '.04em' }}>Requieren atención · {atencion.length}</span>
        <span style={{ flex: 1, height: '0.5px', background: '#ecd9b4' }} />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '7px', marginBottom: '20px' }}>
        {atencion.map(({ r, a }) => {
          const gs = gSemDe(r); const [gLbl, gCol] = tonoInfo(tonoDe(r))
          return (
            <div key={r.f.cicloId} style={{ display: 'flex', alignItems: 'center', gap: '28px', flexWrap: 'wrap', background: 'white', border: '0.5px solid ' + a.bd, borderLeft: '3px solid ' + a.col, borderRadius: '10px', padding: '11px 18px' }}>
              <div style={{ minWidth: '84px' }}>
                <div style={{ fontWeight: 500, fontSize: '13px', color: NAVY }}>{r.f.nombre}</div>
                <div style={{ fontSize: '10.5px', color: GRIS }}>Día {r.f.dias} · {num1(r.f.gramaje)} g</div>
              </div>
              <div style={{ minWidth: '104px' }}>
                <div style={{ fontSize: '10.5px', color: GRIS }}>Crecimiento</div>
                <div style={{ fontSize: '12px' }}>{gs ? <><span style={{ color: gCol }}>+{num1(gs)} g/sem</span> <span style={{ color: '#9fb0bf' }}>·</span> <span style={{ color: gCol }}>{gLbl}</span></> : <span style={{ color: '#c9d3dc' }}>—</span>}</div>
              </div>
              <div style={{ minWidth: '86px' }}>
                <div style={{ fontSize: '10.5px', color: GRIS }}>Vs teórico</div>
                <div style={{ fontSize: '12px' }}><TeoTxt t={r.f.teoUlt} /></div>
              </div>
              <div style={{ minWidth: '82px' }}>
                <div style={{ fontSize: '10.5px', color: GRIS }}>Biomasa</div>
                <div style={{ fontSize: '12px', fontWeight: 500, color: r.bloqueado ? '#c9d3dc' : NAVY }}>{r.bloqueado ? 'Sin validar' : miles(r.biomasaSel) + ' lb'}</div>
              </div>
              <div style={{ flex: 1, minWidth: '150px' }}>
                <div style={{ fontSize: '10.5px', color: GRIS }}>{a.label}</div>
                <div style={{ fontSize: '12.5px', fontWeight: 500, color: a.col }}>{a.txt}</div>
              </div>
              <button onClick={() => onVer(r.f.cicloId)} style={{ ...btnAzul, padding: '7px 13px' }}>Abrir ›</button>
            </div>
          )
        })}
      </div>
    </>)}
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '9px' }}>
      <span style={{ fontSize: '12px', fontWeight: 500, color: GRIS, textTransform: 'uppercase', letterSpacing: '.04em' }}>Al día · {alDia.length}</span>
      <span style={{ flex: 1, height: '0.5px', background: '#e6edf3' }} />
    </div>
    {alDia.length === 0 ? (
      <div style={{ border: '0.5px solid ' + BORDE, borderRadius: '12px', background: 'white', padding: '18px', textAlign: 'center', fontSize: '12.5px', color: GRIS }}>Todas las piscinas requieren atención.</div>
    ) : (
    <div style={{ border: '0.5px solid ' + BORDE, borderRadius: '12px', background: 'white', overflow: 'hidden' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px' }}>
        <thead><tr style={{ color: GRIS }}>
          <th style={{ ...th, textAlign: 'left', paddingLeft: '14px' }}>Piscina</th>
          <th style={th}>Gramaje</th>
          <th style={th}>Crece</th>
          <th style={th}>Vs teórico</th>
          <th style={th}>Biomasa</th>
          <th style={th}>Sacos</th>
          <th style={{ ...th, textAlign: 'left', paddingLeft: '10px' }}>Cosecha</th>
          <th style={{ ...th, paddingRight: '14px' }}></th>
        </tr></thead>
        <tbody>
          {alDia.map(({ r }) => {
            const gs = gSemDe(r); const [cLbl, cCol] = cosechaTxt(r)
            return (
              <tr key={r.f.cicloId} style={{ borderTop: '0.5px solid #eef3f7' }}>
                <td style={{ padding: '9px 6px 9px 14px', color: NAVY, fontWeight: 500 }}>{r.f.nombre}</td>
                <td style={{ padding: '9px 6px', textAlign: 'right', color: GRIS }}>{num1(r.f.gramaje)} g</td>
                <td style={{ padding: '9px 6px', textAlign: 'right', color: gs ? VERDE : '#c9d3dc' }}>{gs ? '+' + num1(gs) : '—'}</td>
                <td style={{ padding: '9px 6px', textAlign: 'right' }}><TeoTxt t={r.f.teoUlt} /></td>
                <td style={{ padding: '9px 6px', textAlign: 'right' }}>{miles(r.biomasaSel)} lb</td>
                <td style={{ padding: '9px 6px', textAlign: 'right', fontWeight: 500 }}>{r.sacosShow == null ? <span style={{ color: '#c9d3dc' }}>—</span> : r.sacosShow}</td>
                <td style={{ padding: '9px 10px', textAlign: 'left', color: cCol }}>{cLbl}</td>
                <td style={{ padding: '9px 14px 9px 6px', textAlign: 'right' }}><button type="button" onClick={() => onVer(r.f.cicloId)} style={{ background: 'none', border: 'none', fontFamily: 'inherit', fontSize: '11.5px', color: AZUL, cursor: 'pointer', padding: '2px 4px', fontWeight: 500 }}>Ver ›</button></td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
    )}
    {pedidoNeto.length > 0 && (
      <div style={{ marginTop: '14px' }}>
        <button type="button" aria-expanded={verPedido} onClick={() => setVerPedido(v => !v)} style={{ display: 'flex', alignItems: 'center', gap: '7px', background: 'none', border: 'none', fontFamily: 'inherit', fontSize: '12px', color: AZUL, cursor: 'pointer', fontWeight: 500, padding: 0 }}>
          <span style={{ fontSize: '11px' }}>{verPedido ? '▾' : '▸'}</span> Pedido neto por producto <span style={{ color: '#9fb0bf', fontWeight: 400 }}>· {netoTotal} sacos · {dinero(desembolsoNeto)}</span>
        </button>
        {verPedido && (
          <div style={{ background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '12px', padding: '13px 15px', marginTop: '9px' }}>
            <div style={{ fontSize: '10.5px', color: '#9fb0bf', marginBottom: '8px' }}>= requerimiento − inventario − tránsito + reserva ({reservaDias} días) · inventario al corte: {invCorte ? fechaHoraCorta(invCorte) : '—'}</div>
            <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px', minWidth: '560px' }}>
              <thead><tr style={{ color: GRIS }}>
                <th style={{ textAlign: 'left', padding: '6px 6px', fontWeight: 500 }}>Producto</th>
                <th style={{ textAlign: 'right', padding: '6px 6px', fontWeight: 500 }}>Requerim.</th>
                <th style={{ textAlign: 'right', padding: '6px 6px', fontWeight: 500 }}>Inventario</th>
                <th style={{ textAlign: 'right', padding: '6px 6px', fontWeight: 500 }}>Tránsito</th>
                <th style={{ textAlign: 'right', padding: '6px 6px', fontWeight: 500 }}>Reserva</th>
                <th style={{ textAlign: 'right', padding: '6px 6px', fontWeight: 500 }}>Neto</th>
                <th style={{ textAlign: 'left', padding: '6px 6px', fontWeight: 500 }}>Estado</th>
                <th style={{ padding: '6px 6px' }}></th>
              </tr></thead>
              <tbody>
                {pedidoNeto.map(p => {
                  const [et, ec] = estProd[p.estado]
                  const abierto = expP === p.pid
                  return (<Fragment key={p.pid}>
                    <tr style={{ borderTop: '0.5px solid #eef3f7' }}>
                      <td style={{ padding: '7px 6px', color: NAVY }}>{p.nombre}</td>
                      <td style={{ padding: '7px 6px', textAlign: 'right' }}>{p.req}</td>
                      <td style={{ padding: '7px 6px', textAlign: 'right', color: p.invFalta ? AMBAR : GRIS }}>{p.invFalta ? 'sin dato' : '−' + miles(p.inv)}</td>
                      <td style={{ padding: '7px 6px', textAlign: 'right', color: GRIS }}>−{miles(p.tr)}</td>
                      <td style={{ padding: '7px 6px', textAlign: 'right', color: GRIS }}>+{num1(p.reserva)}</td>
                      <td style={{ padding: '7px 6px', textAlign: 'right', fontWeight: 500, color: p.neto > 0 ? AZUL : VERDE }}>{p.neto > 0 ? p.neto : '0'}</td>
                      <td style={{ padding: '7px 6px' }}><span style={{ fontSize: '10px', fontWeight: 500, color: ec, background: ec + '18', padding: '2px 8px', borderRadius: '20px' }}>{et}</span></td>
                      <td style={{ padding: '7px 6px', textAlign: 'right' }}><button type="button" aria-expanded={abierto} onClick={() => setExpP(abierto ? null : p.pid)} style={{ background: 'none', border: 'none', fontFamily: 'inherit', fontSize: '11px', color: AZUL, cursor: 'pointer', fontWeight: 500 }}>{abierto ? 'Ocultar' : 'Ver'}</button></td>
                    </tr>
                    {abierto && <tr style={{ background: '#f6f9fb' }}><td colSpan={8} style={{ padding: '9px 10px', fontSize: '11px', color: GRIS }}>
                      {p.precio ? <span>Precio vigente: <b style={{ color: NAVY, fontWeight: 500 }}>{dinero(p.precio.precio)}/saco</b> · actualizado {corta(p.precio.fecha)}. </span> : <span style={{ color: AMBAR }}>Sin precio registrado. </span>}
                      Piscinas: {p.piscinas.map(x => `${x.nombre} (${x.sacos})`).join(' · ')}
                    </td></tr>}
                  </Fragment>)
                })}
              </tbody>
            </table>
            </div>
            <div style={{ fontSize: '11px', color: '#9fb0bf', marginTop: '9px', lineHeight: 1.5 }}>Reserva = consumo diario × {reservaDias} días alimentados. Inventario y tránsito se descuentan una sola vez; el neto se redondea hacia arriba. Desembolso del neto: <b style={{ color: '#51606c', fontWeight: 500 }}>{dinero(desembolsoNeto)}</b>.</div>
          </div>
        )}
      </div>
    )}
  </>)
}

const inp = { padding: '7px 11px', fontSize: '13px', fontFamily: 'inherit', border: '0.5px solid ' + BORDE, borderRadius: '9px', background: 'white', color: NAVY, boxSizing: 'border-box' }
const flecha = { border: 'none', background: 'none', cursor: 'pointer', color: GRIS, fontSize: '16px', padding: '0 4px', fontFamily: 'inherit', lineHeight: 1 }
const btnAzul = { padding: '7px 14px', fontSize: '12.5px', fontFamily: 'inherit', fontWeight: 500, border: 'none', borderRadius: '8px', background: AZUL, color: 'white', cursor: 'pointer' }
const btnLink = { background: 'none', border: 'none', color: AZUL, fontFamily: 'inherit', fontSize: '12.5px', cursor: 'pointer', padding: 0, fontWeight: 500 }
const cap = s => { const t = String(s || '').toLowerCase(); return t ? t.charAt(0).toUpperCase() + t.slice(1) : t }
// Mensaje de error amable: esconde el detalle técnico de permisos.
function msgError(error, accion) {
  const m = String(error?.message || '')
  if (/row-level security|permission|not authorized|policy/i.test(m)) return `No tienes permiso para ${accion}. Avisa al administrador.`
  return `No se pudo ${accion}. Intenta de nuevo.`
}

function Opc({ on, onClick, children }) {
  return <span onClick={onClick} style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', cursor: 'pointer', border: (on ? '1.5px' : '0.5px') + ' solid ' + (on ? AZUL : BORDE), background: on ? '#e8f1fb' : 'white', color: on ? AZUL : NAVY, borderRadius: '9px', padding: '8px 13px', fontSize: '13px', fontWeight: on ? 500 : 400 }}>{children}</span>
}
function FilaBio({ k, a, b, dif, col }) {
  return (<>
    <span style={{ color: GRIS }}>{k}</span>
    <b style={{ textAlign: 'right', fontWeight: 500 }}>{a}</b>
    <span style={{ textAlign: 'right', color: GRIS }}>{b}</span>
    <span style={{ textAlign: 'right', color: col }}>{dif}</span>
  </>)
}
function Caja({ children }) {
  return <div style={{ background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '12px', padding: '16px 18px' }}>{children}</div>
}
function Centro({ children }) {
  return <div style={{ padding: '30px', textAlign: 'center', color: GRIS, fontSize: '13px', lineHeight: 1.6 }}>{children}</div>
}
function Titulo({ children, sinMargen, fuerte }) {
  return <div style={{ fontSize: fuerte ? '13px' : '11px', fontWeight: fuerte ? 700 : 400, color: fuerte ? NAVY : GRIS, textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: sinMargen ? 0 : '14px' }}>{children}</div>
}
function Kpi({ k, v, u, color, nota, notaColor }) {
  return (
    <div style={{ flex: '1 1 115px', background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '10px', padding: '13px 15px' }}>
      <div style={{ fontSize: '11.5px', color: GRIS }}>{k}</div>
      <div style={{ fontSize: '22px', fontWeight: 500, color: color || NAVY }}>{v}{u && <span style={{ fontSize: '12px', color: GRIS }}> {u}</span>}</div>
      {nota && <div style={{ fontSize: '10px', color: notaColor || '#9fb0bf' }}>{nota}</div>}
    </div>
  )
}
// Balanceado de la piscina en una sola tarjeta, con la misma semana que usa la
// biomasa por consumo.
function KpiBalanceado({ fila, hasta }) {
  const fin = finConsumo(hasta, hoyISO())
  const semana = ventanaFlat(fila.alsRaw, fin)[7].sum
  const haDia = fila.area > 0 ? semana / fila.area / 7 : null
  return (
    <div style={{ flex: '2.4 1 300px', background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '10px', padding: '13px 15px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
        {[['Bal. acumulado', miles(fila.consumoAcum) || '0', 'lb'],
          ['Consumo semanal', miles(semana) || '0', 'lb'],
          ['Lb/ha/día', haDia == null ? '—' : num1(haDia), '']].map(([k, v, u]) => (
          <div key={k}>
            <div style={{ fontSize: '11.5px', color: GRIS }}>{k}</div>
            <div style={{ fontSize: '22px', fontWeight: 500, color: NAVY }}>{v}{u && <span style={{ fontSize: '12px', color: GRIS }}> {u}</span>}</div>
          </div>
        ))}
      </div>
      <div style={{ fontSize: '10px', color: '#9fb0bf' }}>semana: {cortita(sumarDias(fin, -6))} – {cortita(fin)}</div>
    </div>
  )
}
function Mini({ k, v }) {
  return <div style={{ background: '#f6f9fb', borderRadius: '9px', padding: '11px 13px' }}><div style={{ fontSize: '11px', color: GRIS }}>{k}</div><div style={{ fontSize: '19px', fontWeight: 500, color: NAVY }}>{v}</div></div>
}
const titMini = { fontSize: '11px', color: '#9fb0bf', marginBottom: '8px', textTransform: 'uppercase', letterSpacing: '0.04em' }
const celComp = { padding: '7px 10px' }
const intenLbl = k => k === 'BAJO' ? 'baja' : k === 'ALTO' ? 'alta' : 'media'
const G_MIN_COMERCIAL = 10   // gramaje comercial mínimo; por debajo no se evalúa cosechar
const MOTIVOS_RECHAZO = [['riesgo', 'Riesgo biológico'], ['biomasa', 'Biomasa no confiable'], ['excesivo', 'Cambio excesivo'], ['presupuesto', 'Presupuesto/inventario'], ['calendario', 'Calendario incorrecto'], ['otro', 'Otro']]
// Motivos estructurados para apartarse de la recomendación (código + etiqueta).
const MOTIVOS = [
  ['mortalidad', 'Mortalidad'], ['raleo', 'Raleo'], ['transferencia', 'Transferencia'],
  ['muestreo', 'Muestreo'], ['consumo', 'Consumo observado'], ['agua', 'Calidad de agua'],
  ['ayuno', 'Ayuno programado'], ['comercial', 'Decisión comercial'], ['otro', 'Otro'],
]
const DIA_LBL = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']
const DIA_LARGO = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
// Descripción accesible de un día del calendario (para lectores de pantalla).
function diaDescripcion(d) {
  const quien = d.cerrado ? (d.tipo === 'sin' ? 'sin registro' : 'ejecutado') : 'propuesto por patrón'
  const qué = d.tipo === 'fed' ? `alimentó ${miles(d.lb)} lb` : d.tipo === 'sin' ? 'resolver antes de confirmar' : d.alimenta ? 'alimentar' : 'ayuno'
  return `${DIA_LARGO[d.i]} ${Number(d.fecha.slice(8, 10))} · ${quien} · ${qué}`
}
// Calendario semanal: 7 celdas L–D. Días cerrados = ejecución real (solo lectura);
// días futuros = planificables (botón con aria-pressed). Verde alimenta, ámbar ayuno,
// rojo sin registro.
function Calendario({ dias, editable, onToggle, lbDia = 0, hoy = null }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: '6px' }}>
      {dias.map((d, i) => {
        const interactivo = editable && !d.cerrado
        const esHoy = hoy && d.fecha === hoy
        // Libras del día: lo cerrado = ejecución real; lo futuro alimentado = dosis elegida.
        const lbMostrar = d.tipo === 'fed' ? d.lb : (!d.cerrado && d.alimenta ? lbDia : null)
        // Estado con mayúscula inicial: Dado (ya alimentó) · Hoy · Plan · Ayuno · Sin registro.
        const estado = d.tipo === 'sin' ? 'Sin registro'
          : d.cerrado ? (d.tipo === 'fed' ? 'Dado' : 'Ayuno')
          : !d.alimenta ? 'Ayuno' : esHoy ? 'Hoy' : 'Plan'
        // Día ya DADO (cerrado + alimentó) = gris (ya pasó); el resto conserva su color.
        const dado = d.cerrado && d.tipo === 'fed'
        const col = d.tipo === 'sin' ? ROJO : dado ? '#7d8fa0' : (d.alimenta || d.tipo === 'fed') ? '#0F6E56' : '#854F0B'
        const bg = d.tipo === 'sin' ? '#FBEAEA' : dado ? '#f1f3f6' : (d.alimenta || d.tipo === 'fed') ? '#e7f6ef' : '#FBF5E9'
        const bd = esHoy ? AZUL : d.tipo === 'sin' ? '#e7cccb' : dado ? '#e3e7ec' : (d.alimenta || d.tipo === 'fed') ? '#bfe6d2' : '#ecd9b4'
        const base = { textAlign: 'center', padding: '7px 2px', borderRadius: '8px', background: bg, border: (esHoy ? '2px' : '1px') + ' solid ' + bd, width: '100%', fontFamily: 'inherit', boxSizing: 'border-box' }
        const inner = (<>
          <div style={{ fontSize: '10.5px', color: GRIS }}>{DIA_LBL[d.i ?? i]}</div>
          <div style={{ fontSize: '12.5px', fontWeight: 500, color: lbMostrar != null ? (dado ? '#7d8fa0' : NAVY) : col }}>{lbMostrar != null ? miles(lbMostrar) : (d.tipo === 'sin' ? '—' : 'Ayuno')}</div>
          {lbMostrar != null && <div style={{ fontSize: '9px', color: '#9fb0bf' }}>{num1(lbMostrar / PARAM.pesoSaco)} sacos</div>}
          <div style={{ fontSize: '9.5px', color: d.cerrado && d.tipo === 'fed' ? GRIS : col }}>{estado}</div>
        </>)
        return interactivo
          ? <button key={d.fecha} type="button" aria-pressed={d.alimenta} aria-label={diaDescripcion(d)} onClick={() => onToggle(d.fecha, d.alimenta)} style={{ ...base, cursor: 'pointer' }}>{inner}</button>
          : <div key={d.fecha} role="img" aria-label={diaDescripcion(d)} style={{ ...base, opacity: d.cerrado ? 0.92 : 1 }}>{inner}</div>
      })}
    </div>
  )
}
// Matriz de escenarios: filas = supuesto de biomasa (% de la oficial), columnas =
// intensidad. Marca la recomendada (verde ✓) y la elegida (azul ●). Clic = vista previa.
function Matriz({ oficial, plan, pesoSaco, dias, recoFila, recoInten, hayReco, sel, onSel }) {
  const FILAS = [100, 90, 80, 70]
  const COLS = [['BAJO', 'Baja'], ['MEDIO', 'Media'], ['ALTO', 'Alta']]
  return (
    <div style={{ overflowX: 'auto' }}>
      <div style={{ display: 'grid', gridTemplateColumns: '128px repeat(3,1fr)', minWidth: '440px', alignItems: 'center' }}>
        <div style={{ fontSize: '10.5px', color: '#9fb0bf', padding: '10px 0 8px' }}>Supuesto de biomasa</div>
        {COLS.map(([k, lbl]) => (
          <div key={k} style={{ textAlign: 'center', padding: '10px 0 8px' }}><div style={{ fontSize: '12.5px', fontWeight: 500, color: NAVY }}>{lbl}</div><div style={{ fontSize: '10.5px', color: GRIS }}>{num3(plan[k].tasaDia)}%</div></div>
        ))}
        <div style={{ gridColumn: '1 / -1', borderTop: '0.5px solid #e3ecf2' }} />
        {FILAS.map(f => {
          const esOf = f === 100
          return (
            <Fragment key={f}>
              <div style={{ padding: '8px 0' }}>
                <div style={{ fontSize: esOf ? '13px' : '12.5px', fontWeight: esOf ? 500 : 400, color: esOf ? NAVY : '#51606c' }}>{f}% · {esOf ? 'oficial' : 'conservador'}</div>
                <div style={{ fontSize: '10px', color: '#9fb0bf' }}>{miles(oficial * f / 100)} lb</div>
              </div>
              {COLS.map(([k]) => {
                const lb = oficial * f / 100 * plan[k].tasaDia / 100
                const esR = hayReco && f === recoFila && k === recoInten
                const esS = sel.fila === f && sel.inten === k
                // Solo la elección (azul) se resalta; la recomendada va como texto, sin relleno.
                const borde = esS ? '2px solid ' + AZUL : '0.5px solid transparent'
                const bg = esS ? '#e8f1fb' : 'transparent'
                const activa = esOf || esS || esR
                return (
                  <div key={k} onClick={() => onSel(f, k)} style={{ cursor: 'pointer', textAlign: 'center', margin: '3px', padding: '7px 4px', border: borde, borderRadius: '9px', background: bg }}>
                    {(esR || esS) && <div style={{ fontSize: '9px', fontWeight: 500, color: esS ? AZUL : VERDE }}>{esS ? '● Tu elección' : 'Recomendada'}</div>}
                    <div style={{ fontSize: esOf ? '16px' : '14px', fontWeight: 500, color: activa ? NAVY : GRIS }}>{miles(lb)}</div>
                    <div style={{ fontSize: '10px', color: activa ? GRIS : '#9fb0bf' }}>{num1(lb / pesoSaco)} sacos/día</div>
                  </div>
                )
              })}
            </Fragment>
          )
        })}
      </div>
    </div>
  )
}
function Row({ k, v, fuerte, top, azul }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '10px', padding: '3px 0', ...(top ? { borderTop: '0.5px solid #e3ecf2', marginTop: '5px', paddingTop: '7px' } : {}) }}>
      <span style={{ color: GRIS, fontSize: '11.5px' }}>{k}</span>
      <b style={{ fontWeight: fuerte ? 500 : 400, color: azul ? AZUL : NAVY, whiteSpace: 'nowrap' }}>{v}</b>
    </div>
  )
}
function Linea({ k, v, fuerte, color }) {
  return <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: GRIS }}>{k}</span><span style={{ fontWeight: fuerte ? 500 : 400, color: color || NAVY }}>{v}</span></div>
}
// Curva de crecimiento: gramaje observado (muestreos reales) vs curva objetivo (tabla
// calibrada, diaEq). Misma escala; la distancia entre líneas = atraso/adelanto.
// Real vs teórico del último domingo con teórico escrito: "−1,1 g" (rojo/verde).
function TeoTxt({ t }) {
  if (!t) return <span style={{ color: '#c9d3dc' }}>—</span>
  if (t.dif == null) return <span style={{ color: GRIS }} title={`Teórico ${num1(t.g)} g, sin peso ese domingo`}>{num1(t.g)} g</span>
  return <span title={`Real ${num1(t.real)} g · teórico ${num1(t.g)} g (${corta(t.fecha)})`} style={{ color: t.dif >= 0 ? VERDE : ROJO, fontWeight: 500 }}>{t.dif >= 0 ? '+' : ''}{num1(t.dif)} g</span>
}

function Curva({ puntos, gramaje, teoricos = [], pl = 0.5, curva = [] }) {
  const [hi, setHi] = useState(null)
  // Objetivo alineado a los días EN LA PISCINA: arranca en el peso de entrada (pl).
  const T = TABLA_CRECIMIENTO
  let d0 = T[0].diaEq
  for (let i = 1; i < T.length; i++) if (pl <= T[i].g) { const a = T[i - 1], b = T[i]; d0 = a.diaEq + (pl - a.g) / ((b.g - a.g) || 1) * (b.diaEq - a.diaEq); break }
  const obs = [...puntos].sort((a, b) => a.dia - b.dia)
  // Con curva real (la del Resumen) se dibuja esa; si no, el objetivo de la tabla.
  const diaMax = obs.length ? obs[obs.length - 1].dia * 1.1 + 3 : 0
  const obj = curva.length > 1
    ? curva.filter(r => r.dia >= 0 && r.dia <= diaMax)
    : [{ dia: 0, g: Math.max(pl, T[0].g) }, ...T.filter(r => r.g > pl && r.g <= gramaje * 1.08).map(r => ({ dia: r.diaEq - d0, g: r.g }))]
  if (obs.length < 2) return <div style={{ fontSize: '11.5px', color: '#9fb0bf', padding: '18px 0', textAlign: 'center' }}>Aún no hay suficientes muestreos para dibujar la curva.</div>
  const W = 640, H = 150, padL = 10, padR = 14, padT = 20, padB = 20
  const teo = [...teoricos].sort((a, b) => a.dia - b.dia)
  const todos = [...obs, ...obj, ...teo]
  const maxDia = Math.max(...todos.map(p => p.dia), 1)
  const maxG = Math.max(...todos.map(p => p.g), 1)
  const sx = d => padL + (d / maxDia) * (W - padL - padR)
  const sy = g => padT + (1 - g / maxG) * (H - padT - padB)
  const fx = d => (sx(d) / W) * 100
  const fy = g => (sy(g) / H) * 100
  const linea = arr => arr.map((p, i) => `${i ? 'L' : 'M'}${sx(p.dia).toFixed(1)} ${sy(p.g).toFixed(1)}`).join(' ')
  const ult = obs[obs.length - 1]
  const h = hi != null ? obs[hi] : null
  const objEn = d => {
    if (obj.length < 2) return null
    if (d <= obj[0].dia) return obj[0].g
    if (d >= obj[obj.length - 1].dia) return obj[obj.length - 1].g
    for (let i = 1; i < obj.length; i++) {
      if (d <= obj[i].dia) {
        const a = obj[i - 1], b = obj[i]
        return a.g + (d - a.dia) / ((b.dia - a.dia) || 1) * (b.g - a.g)
      }
    }
    return obj[obj.length - 1].g
  }
  const objG = h ? objEn(h.dia) : null
  return (
    <div style={{ position: 'relative' }}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" style={{ display: 'block' }} role="img" aria-label="Curva de crecimiento observado vs objetivo">
        {obj.length > 1 && <path d={linea(obj)} fill="none" stroke="#B4B2A9" strokeWidth="2" strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />}
        {h && <line x1={sx(h.dia)} y1={padT - 2} x2={sx(h.dia)} y2={H - padB} stroke={BORDE} strokeWidth="1" vectorEffect="non-scaling-stroke" />}
        {teo.length > 1 && <path d={linea(teo)} fill="none" stroke="#BA7517" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />}
        {teo.map((p, i) => <rect key={'t' + i} x={sx(p.dia) - 3} y={sy(p.g) - 3} width="6" height="6" fill="#BA7517" />)}
        <path d={linea(obs)} fill="none" stroke={AZUL} strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
        {obs.map((p, i) => <circle key={i} cx={sx(p.dia)} cy={sy(p.g)} r={i === hi ? 4.5 : 2.5} fill={AZUL} />)}
        <circle cx={sx(ult.dia)} cy={sy(ult.g)} r="4" fill={AZUL} />
        {obs.map((p, i) => <circle key={'h' + i} cx={sx(p.dia)} cy={sy(p.g)} r="12" fill="transparent" style={{ cursor: 'pointer' }}
          onMouseEnter={() => setHi(i)} onMouseLeave={() => setHi(null)} />)}
      </svg>
      {/* El peso de cada muestreo, siempre visible. Van alternados arriba y abajo
          para que no se monten; el último queda arriba. */}
      {obs.map((p, i) => {
        const arriba = (obs.length - 1 - i) % 2 === 0
        return (
          <div key={'p' + i} style={{ position: 'absolute', left: `${fx(p.dia)}%`, top: `${fy(p.g)}%`,
            transform: `translate(${fx(p.dia) > 95 ? '-80%' : fx(p.dia) < 5 ? '-20%' : '-50%'}, ${arriba ? 'calc(-100% - 5px)' : '5px'})`,
            fontSize: '10px', lineHeight: 1.2, color: NAVY, fontWeight: i === obs.length - 1 ? 700 : 500, whiteSpace: 'nowrap', pointerEvents: 'none' }}>
            {num1(p.g)}
          </div>
        )
      })}
      {h && (
        <div style={{ position: 'absolute', left: `${fx(h.dia)}%`, top: `${fy(h.g)}%`, transform: `translate(${fx(h.dia) > 70 ? '-100%' : fx(h.dia) < 15 ? '0' : '-50%'}, -125%)`, background: NAVY, color: '#fff', fontSize: '10.5px', fontWeight: 500, padding: '4px 8px', borderRadius: '6px', whiteSpace: 'nowrap', pointerEvents: 'none', zIndex: 2, textAlign: 'center' }}>
          <div>{num1(h.g)} g · {corta(h.fecha)}</div>
          {objG != null && (
            <div style={{ opacity: 0.78, fontSize: '9.5px', marginTop: '1px' }}>
              {curva.length > 1 ? 'Curva' : 'Objetivo'} {num1(objG)} g · {h.g >= objG ? '+' : ''}{num1(h.g - objG)} g
            </div>
          )}
          {(() => { const t = teo.find(x => x.fecha === h.fecha); return t ? (
            <div style={{ opacity: 0.9, fontSize: '9.5px', marginTop: '1px' }}>
              Teórico {num1(t.g)} g · {h.g >= t.g ? '+' : ''}{num1(h.g - t.g)} g
            </div>) : null })()}
        </div>
      )}
    </div>
  )
}

// Mini-gráfica aparte: crecimiento por semana (g ganados). Se agrupa por semana
// (lunes) tomando el último muestreo de cada una; dg = g de esta semana − la
// anterior, desde la 2ª semana. Barras con hover → fechas de la semana + g.
function BarrasSemana({ puntos }) {
  const [hi, setHi] = useState(null)
  const obs = [...puntos].sort((a, b) => a.dia - b.dia)
  const byWeek = new Map()
  for (const p of obs) { if (!p.fecha) continue; const k = lunesDe(p.fecha); const cur = byWeek.get(k); if (!cur || p.dia > cur.dia) byWeek.set(k, p) }
  const semanas = [...byWeek.values()].sort((a, b) => a.dia - b.dia)
  const sem = []
  for (let i = 1; i < semanas.length; i++) sem.push({ lunes: lunesDe(semanas[i].fecha), dg: semanas[i].g - semanas[i - 1].g })
  if (sem.length < 1) return <div style={{ fontSize: '11.5px', color: '#9fb0bf', padding: '10px 0' }}>Aún no hay suficientes semanas para comparar.</div>
  const maxDG = Math.max(0.1, ...sem.map(s => Math.abs(s.dg)))
  // ISP: (peso de esa semana − primer peso) ÷ semanas transcurridas entre los dos.
  sem.forEach((s, i) => { const a = semanas[0], b = semanas[i + 1]; s.isp = (b.g - a.g) / ((b.dia - a.dia) / 7 || 1) })
  const xISP = i => (i + 0.5) / sem.length * 100
  const minISP = Math.min(...sem.map(s => s.isp)), rangoISP = Math.max(...sem.map(s => s.isp)) - minISP
  const yISP = v => rangoISP > 0 ? 40 - (v - minISP) / rangoISP * 20 : 30
  const h = hi != null ? sem[hi] : null
  return (
    <div>
      <div style={{ fontSize: '11px', color: GRIS, marginBottom: '8px' }}>Crecimiento por semana <span style={{ color: '#9fb0bf' }}>(g ganados)</span> <span style={{ color: NAVY, marginLeft: '12px' }}>● ISP</span> <span style={{ color: '#9fb0bf' }}>(incremento semanal promedio)</span></div>
      {/* Línea del ISP, en su propia franja para que no tape las barras. */}
      <div style={{ position: 'relative', height: '48px', marginBottom: '6px' }}>
        <svg viewBox="0 0 100 48" preserveAspectRatio="none" width="100%" height="48" style={{ display: 'block' }} aria-hidden="true">
          <polyline points={sem.map((s, i) => `${xISP(i)},${yISP(s.isp)}`).join(' ')} fill="none" stroke={NAVY} strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </svg>
        {sem.map((s, i) => (
          <Fragment key={i}>
            <span style={{ position: 'absolute', left: `${xISP(i)}%`, top: `${yISP(s.isp)}px`, width: '7px', height: '7px', borderRadius: '50%', background: NAVY, transform: 'translate(-50%,-50%)' }} />
            <span style={{ position: 'absolute', left: `${xISP(i)}%`, top: `${yISP(s.isp) - 7}px`, transform: 'translate(-50%,-100%)', fontSize: '10px', fontWeight: 600, color: NAVY, whiteSpace: 'nowrap' }}>ISP {num1(s.isp)}</span>
          </Fragment>
        ))}
      </div>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: '6px', height: '104px' }}>
        {sem.map((s, i) => {
          const esHoy = i === sem.length - 1
          const neg = s.dg < 0
          const alto = Math.max(3, (Math.abs(s.dg) / maxDG) * 72)
          const activo = i === hi
          return (
            <div key={i} onMouseEnter={() => setHi(i)} onMouseLeave={() => setHi(null)}
              style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', height: '100%', cursor: 'pointer', position: 'relative' }}>
              {activo && (
                <div style={{ position: 'absolute', bottom: '100%', marginBottom: '6px', background: neg ? ROJO : VERDE, color: '#fff', fontSize: '10.5px', fontWeight: 500, padding: '4px 8px', borderRadius: '6px', whiteSpace: 'nowrap', zIndex: 2, textAlign: 'center', pointerEvents: 'none' }}>
                  <div>{s.dg >= 0 ? '+' : ''}{num1(s.dg)} g</div>
                  <div style={{ opacity: 0.85, fontSize: '9.5px', marginTop: '1px' }}>{cortita(s.lunes)} – {cortita(domingoDe(s.lunes))}</div>
                </div>
              )}
              <div style={{ fontSize: '10px', color: neg ? ROJO : VERDE, fontWeight: esHoy ? 700 : 500, marginBottom: '3px', whiteSpace: 'nowrap' }}>{s.dg >= 0 ? '+' : ''}{num1(s.dg)}</div>
              <div style={{ width: '100%', maxWidth: '30px', height: `${alto}px`, background: neg ? ROJO : VERDE, opacity: activo ? 1 : esHoy ? 0.92 : 0.5, borderRadius: '3px 3px 0 0', transition: 'opacity .12s' }} />
              <div style={{ fontSize: '9px', color: esHoy ? NAVY : '#9fb0bf', marginTop: '4px', fontWeight: esHoy ? 500 : 400, whiteSpace: 'nowrap' }}>{esHoy ? 'Hoy' : cortita(s.lunes)}</div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
// Fila de la tabla de rentabilidad (etiqueta + hoy + meta). head = encabezado de sección.
function RentRow({ k, a, b, fuerte, head, bg, azul }) {
  if (head) return <span style={{ gridColumn: '1 / -1', fontSize: '10px', color: '#9fb0bf', background: '#f6f9fb', padding: '5px 9px', textTransform: 'uppercase', letterSpacing: '.04em' }}>{k}</span>
  const base = { padding: fuerte ? '7px 9px' : '5px 9px', ...(bg ? { background: bg } : {}), ...(fuerte ? { fontWeight: 500, borderTop: '0.5px solid #e3ecf2' } : {}) }
  return (<>
    <span style={{ ...base, color: fuerte ? NAVY : GRIS }}>{k}</span>
    <span style={{ ...base, textAlign: 'right', color: azul ? AZUL : NAVY }}>{a}</span>
    <span style={{ ...base, textAlign: 'right', color: azul ? AZUL : NAVY }}>{b}</span>
  </>)
}
