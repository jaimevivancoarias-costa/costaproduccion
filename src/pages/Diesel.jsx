import { useState, useEffect, useCallback, Fragment } from 'react'
import { supabase } from '../lib/supabase'
import { hoyISO, sumarDias, corta, semanaISO, lunesDe, miles, numDec, dinero, MESES } from '../lib/fechas'
import CampoNumero from '../components/CampoNumero'
import { reporteBodegaPDF, reporteBodegaExcel } from '../lib/exportar'
import BotonDescargar from '../components/BotonDescargar'
import { Seg } from '../components/controles'
import { FiltroPeriodo } from '../components/FlechasPeriodo'
import TarjetaBajas from '../components/TarjetaBajas'

// Diesel unificado · dos subsecciones:
//  - Registro: ingresos y consumos (lo del día) con resumen del período y
//    desglose. El bodeguero registra solo galones; el precio lo pone el jefe
//    (pop-up al ingresar) y nunca lo ve el bodeguero.
//  - Bodega: cuánto hay (galones, y para el jefe precio/valor), contar la
//    bodega y los conteos anteriores.
// El filtro de período (Mes / Semana / Elegir fechas, con flechas ‹ ›) manda.

const NAVY = '#022847'
const AZUL = '#0D6CB0'
const BORDE = '#dce6ef'
const GRIS = '#7d8fa0'
const VERDE = '#0F6E56'
const AMBAR = '#BA7517'
const ROJO = '#A32D2D'
const precio6 = n => (n === null || n === undefined || n === '') ? '' :
  '$' + Number(n).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 6 })

// --- Período (semana / mes) ---
const primerDia = (y, m) => `${y}-${String(m).padStart(2, '0')}-01`
const ultimoDia = (y, m) => { const d = new Date(y, m, 0).getDate(); return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` }
const mesDe = iso => ({ y: +iso.slice(0, 4), m: +iso.slice(5, 7) })
function moverAncla(tipo, ancla, dir) {
  if (tipo === 'semana') return sumarDias(lunesDe(ancla), dir * 7)
  const { y, m } = mesDe(ancla); const nm = m + dir
  const ny = y + Math.floor((nm - 1) / 12); const mm = ((nm - 1) % 12 + 12) % 12 + 1
  return primerDia(ny, mm)
}
function rangoDe(per) {
  if (per.tipo === 'custom') return { desde: per.desde, hasta: per.hasta, label: `del ${corta(per.desde)} al ${corta(per.hasta)}` }
  if (per.tipo === 'semana') {
    const l = lunesDe(per.ancla), d = sumarDias(l, 6)
    return { desde: l, hasta: d, label: `Semana ${semanaISO(l).semana} · del ${corta(l)} al ${corta(d)}` }
  }
  const { y, m } = mesDe(per.ancla)
  return { desde: primerDia(y, m), hasta: ultimoDia(y, m), label: `${MESES[m - 1]} ${y}` }
}
function periodoInicial(tipo) {
  const h = hoyISO()
  if (tipo === 'semana') return { tipo, ancla: lunesDe(h) }
  if (tipo === 'mespasado') { const { y, m } = mesDe(h); return { tipo: 'mes', ancla: moverAncla('mes', primerDia(y, m), -1) } }
  const { y, m } = mesDe(h); return { tipo: 'mes', ancla: primerDia(y, m) }
}

export default function Diesel({ finca, esJefe, esJefeGlobal, soloLectura, onCambio }) {
  const [sub, setSub] = useState('registro')           // 'registro' | 'bodega'
  const [per, setPer] = useState(() => periodoInicial('mes'))
  const [vistaBod, setVistaBod] = useState('hay')      // Bodega: 'hay' | 'movio'
  const { desde, hasta, label } = rangoDe(per)
  const hastaSaldo = hasta < hoyISO() ? hasta : hoyISO()

  const [tipos, setTipos] = useState([])
  const [saldos, setSaldos] = useState([])              // fn_saldo_diesel (bodega, a hastaSaldo)
  const [movs, setMovs] = useState([])                  // fn_movimiento_diesel (resumen del período)
  const [pedidos, setPedidos] = useState([])
  const [consumos, setConsumos] = useState([])
  const [solis, setSolis] = useState([])
  const [precios, setPrecios] = useState({})            // precio "sin proveedor" (catálogo anterior) por tipo
  const [provsBase, setProvsBase] = useState([])        // diesel_proveedor activos
  const [preciosProv, setPreciosProv] = useState({})    // `${provId|'SIN'}|${tipoId}` -> { precio, desde } (de esta finca)
  const [userId, setUserId] = useState(null)
  const [cargando, setCargando] = useState(true)
  const [aviso, setAviso] = useState(null)
  const [bajaOpen, setBajaOpen] = useState(false)       // modal "Dar de baja" diesel (robo/merma)
  const [bajas, setBajas] = useState([])                // bajas registradas (ajustes negativos con precio FIFO)
  const [bajasLotes, setBajasLotes] = useState({})      // baja_id -> [{fecha, precio, qty}] desglose FIFO por lote
  const [form, setForm] = useState(null)

  // Bodega / conteo
  const [primeraVez, setPrimeraVez] = useState(false)
  const [inicial, setInicial] = useState(null)
  const [conteo, setConteo] = useState(null)
  const [guardando, setGuardando] = useState(false)
  const [cortes, setCortes] = useState([])              // conteos anteriores con su diferencia
  const [lotes, setLotes] = useState({})                // tipo_id -> [{fecha, galones, queda, precio, rowId, inicial}]
  const [expandido, setExpandido] = useState(null)      // tipo_id del detalle por lote abierto
  const [resExp, setResExp] = useState(null)            // tipo_id del desglose FIFO del consumo (Resumen)
  const [resIngExp, setResIngExp] = useState(null)      // tipo_id del desglose de ingresos (Resumen)
  const [movAbierto, setMovAbierto] = useState({})      // `${tipo_id}|e` / `|c` -> desglose fecha por fecha abierto
  const [corrLote, setCorrLote] = useState(null)        // pop-up corregir precio de un lote
  const [editRow, setEditRow] = useState(null)          // jefe edita un ingreso/consumo (fecha, tipo, galones, guía…)
  const [cortesAbiertos, setCortesAbiertos] = useState({})  // conteo_id -> abierto
  const [nombresU, setNombresU] = useState({})          // id usuario -> nombre
  const [pedExp, setPedExp] = useState(null)            // ingreso expandido (quién registró)

  const puedeRegistrar = !soloLectura

  const cargar = useCallback(async () => {
    setCargando(true); setAviso(null)
    const [{ data: u }, { data: tp }, { data: sal }, { data: mv }, { data: pe }, { data: co }, { data: sc }, { data: pr }, { count }, { data: peAll }, { data: prh }, { data: usuarios }, { data: prv }] = await Promise.all([
      supabase.auth.getUser(),
      supabase.schema('produccion').from('diesel_tipo').select('id, nombre, codigo').eq('activo', true).order('nombre'),
      supabase.schema('produccion').rpc('fn_saldo_diesel', { p_finca: finca.id, p_hasta: hastaSaldo }),
      supabase.schema('produccion').rpc('fn_movimiento_diesel', { p_finca: finca.id, p_desde: desde, p_hasta: hasta }),
      supabase.schema('produccion').from('diesel_pedido')
        .select('id, tipo_id, galones, fecha, estado, solicitado_por, solicitado_en, numero_guia, proveedor, proveedor_id, precio_galon').eq('finca_id', finca.id)
        .gte('fecha', desde).lte('fecha', hasta).order('fecha', { ascending: false }),
      supabase.schema('produccion').from('diesel_consumo')
        .select('id, tipo_id, galones, fecha').eq('finca_id', finca.id)
        .gte('fecha', desde).lte('fecha', hasta).order('fecha', { ascending: false }),
      supabase.schema('produccion').from('solicitud_correccion')
        .select('id, tabla, registro_id, valor_propuesto').eq('finca_id', finca.id)
        .in('tabla', ['diesel_pedido', 'diesel_consumo']).eq('estado', 'pendiente'),
      supabase.schema('produccion').from('diesel_precio')
        .select('proveedor_id, tipo_id, finca_id, precio_galon, vigente_desde').is('vigente_hasta', null)
        .or(`finca_id.is.null,finca_id.eq.${finca.id}`),
      supabase.schema('produccion').from('diesel_conteo')
        .select('id', { count: 'exact', head: true }).eq('finca_id', finca.id),
      // Todos los ingresos (para los lotes FIFO) y el historial de precios.
      supabase.schema('produccion').from('diesel_pedido')
        .select('id, tipo_id, galones, fecha, precio_galon, proveedor_id, proveedor').eq('finca_id', finca.id).eq('estado', 'aprobado').lte('fecha', hastaSaldo),
      supabase.schema('produccion').from('diesel_precio')
        .select('id, tipo_id, finca_id, precio_galon, vigente_desde, vigente_hasta')
        .or(`finca_id.is.null,finca_id.eq.${finca.id}`).order('vigente_desde', { ascending: true }),
      supabase.schema('produccion').from('vw_usuario').select('id, nombre'),
      supabase.schema('produccion').from('diesel_proveedor').select('id, nombre').eq('activo', true).order('nombre'),
    ])
    const nu = {}; (usuarios || []).forEach(x => { nu[x.id] = x.nombre }); setNombresU(nu)
    setUserId(u?.user?.id || null)
    setTipos(tp || [])
    setSaldos(sal || [])
    setMovs(mv || [])
    setPedidos(pe || [])
    setConsumos(co || [])
    setSolis(sc || [])
    setPrimeraVez((count || 0) === 0)
    setProvsBase(prv || [])
    // Dos mapas desde diesel_precio (vigente): el "sin proveedor" por tipo (pm,
    // catálogo anterior) y el de proveedor por tipo para ESTA finca (pp). En los
    // dos, la fila de la finca gana a la general.
    const pm = {}, pmFinca = {}
    const pp = {}, ppFinca = {}
    ;(pr || []).forEach(r => {
      const esFinca = !!r.finca_id
      if (r.proveedor_id == null) {
        if (pmFinca[r.tipo_id] == null && (esFinca || pm[r.tipo_id] == null)) pm[r.tipo_id] = { precio: Number(r.precio_galon), desde: r.vigente_desde }
        if (esFinca) { pm[r.tipo_id] = { precio: Number(r.precio_galon), desde: r.vigente_desde }; pmFinca[r.tipo_id] = true }
      } else {
        const k = `${r.proveedor_id}|${r.tipo_id}`
        if (ppFinca[k] == null && (esFinca || pp[k] == null)) pp[k] = { precio: Number(r.precio_galon), desde: r.vigente_desde }
        if (esFinca) { pp[k] = { precio: Number(r.precio_galon), desde: r.vigente_desde }; ppFinca[k] = true }
      }
    })
    setPrecios(pm)
    setPreciosProv(pp)

    // Bajas (robo/merma/daño): ajustes NEGATIVOS que guardaron un precio FIFO.
    const { data: bj } = await supabase.schema('produccion').from('ajuste_diesel')
      .select('id, fecha, tipo_id, cantidad, motivo, precio_unitario, creado_por, creado_en')
      .eq('finca_id', finca.id).lt('cantidad', 0).not('precio_unitario', 'is', null)
      .order('fecha', { ascending: false }).limit(100)
    setBajas((bj || []).map(b => ({ ...b, autor: nu[b.creado_por] || null })))
    if (bj && bj.length) {
      const desdeB = bj.reduce((mn, x) => x.fecha < mn ? x.fecha : mn, bj[0].fecha)
      const { data: lt } = await supabase.schema('produccion').rpc('fn_reporte_perdidas_diesel_lotes', { p_finca: finca.id, p_desde: desdeB, p_hasta: hoyISO() })
      const d = {}; (lt || []).forEach(x => { (d[x.baja_id] = d[x.baja_id] || []).push({ fecha: x.lote_fecha, precio: Number(x.precio) || 0, qty: Number(x.galones) || 0 }) })
      setBajasLotes(d)
    } else setBajasLotes({})

    // Inventario inicial existente (para editarlo).
    const { data: iniC } = await supabase.schema('produccion').from('diesel_conteo')
      .select('id, fecha').eq('finca_id', finca.id).eq('es_inicial', true)
      .order('fecha', { ascending: true }).limit(1).maybeSingle()
    let iniFecha = null, iniId = null; const iniGal = {}, iniPrecio = {}
    if (iniC) {
      const { data: lin } = await supabase.schema('produccion').from('diesel_conteo_linea')
        .select('tipo_id, galones, precio_galon').eq('conteo_id', iniC.id)
      const vals = {}; (lin || []).forEach(l => { vals[l.tipo_id] = String(Number(l.galones)); iniGal[l.tipo_id] = Number(l.galones); if (l.precio_galon != null) iniPrecio[l.tipo_id] = Number(l.precio_galon) })
      iniFecha = iniC.fecha; iniId = iniC.id
      setInicial({ id: iniC.id, fecha: iniC.fecha, valores: vals })
    } else setInicial(null)

    // Detalle por lote (FIFO): cada lote conserva SU precio (el inicial y cada
    // compra guardan su precio_galon). Se consume del más viejo primero.
    const saldoDe = {}; (sal || []).forEach(r => { saldoDe[r.tipo_id] = Number(r.saldo) })
    // Saldo inicial del período por tipo (de fn_movimiento, = la fila de arriba).
    const movIniDe = {}; (mv || []).forEach(r => { movIniDe[r.tipo_id] = Number(r.saldo_inicial) || 0 })
    const provNombre = {}; (prv || []).forEach(x => { provNombre[x.id] = x.nombre })
    const nombreProvLote = p => p.proveedor_id ? (provNombre[p.proveedor_id] || p.proveedor || null) : (p.proveedor || null)
    const porTipo = {}
    ;(tp || []).forEach(t => {
      const arr = []
      // Cada lote guarda SU precio (congelado): el inicial en diesel_conteo_linea,
      // la compra en diesel_pedido. Corregirlo cambia solo ese lote.
      if (iniFecha && iniGal[t.id] > 0) { arr.push({ fecha: iniFecha, galones: iniGal[t.id], precio: iniPrecio[t.id] != null ? iniPrecio[t.id] : null, inicial: true, conteoId: iniId, pedidoId: null, prov: null }) }
      ;(peAll || []).filter(p => p.tipo_id === t.id).forEach(p => arr.push({ fecha: p.fecha, galones: Number(p.galones), precio: p.precio_galon != null ? Number(p.precio_galon) : null, pedidoId: p.id, prov: nombreProvLote(p) }))
      arr.sort((a, b) => a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0)
      const entrado = arr.reduce((s, l) => s + l.galones, 0)
      let consumo = entrado - (saldoDe[t.id] ?? entrado)      // = inicial + ingresos − saldo (acumulado hasta hoy)
      if (consumo < 0) consumo = 0
      arr.forEach(l => { const take = Math.min(l.galones, consumo); l.entro = l.galones; l.consumio = take; l.queda = l.galones - take; consumo -= take })
      // Movimiento DEL PERÍODO por lote (cuadra con la fila de arriba). El saldo
      // inicial del período (lo que había al empezar el rango) se reparte entre
      // los lotes que YA existían: por FIFO lo que queda es lo más NUEVO, así que
      // se asigna del más nuevo al más viejo. El inventario inicial, solo si el
      // rango arranca en él (o antes), es la apertura base. Lo que llega dentro
      // del rango es "entró". consumió = saldo ini + entró − queda.
      const iniAp = arr.find(l => l.inicial && l.fecha >= desde && l.fecha <= hasta)
      arr.forEach(l => { l.saldoIniP = 0; l.entroP = (l !== iniAp && l.fecha >= desde && l.fecha <= hasta) ? l.galones : 0 })
      let sIni = Number(movIniDe[t.id] || 0)
      for (let i = arr.length - 1; i >= 0 && sIni > 0.0001; i--) {
        const l = arr[i]
        if (l === iniAp || l.fecha < desde) { const take = Math.min(l.galones, sIni); l.saldoIniP = take; sIni -= take }
      }
      arr.forEach(l => { l.consumioP = Math.max(0, l.saldoIniP + l.entroP - l.queda) })
      porTipo[t.id] = arr      // totales (entro/consumio/queda) + movimiento del período (saldoIniP/entroP/consumioP)
    })
    setLotes(porTipo)

    // Conteos anteriores (cortes): los últimos, con su diferencia vs lo que
    // el sistema decía ese día (teórico = fn_saldo_diesel a esa fecha).
    const { data: cts } = await supabase.schema('produccion').from('diesel_conteo')
      .select('id, fecha, es_inicial, diesel_conteo_linea(tipo_id, galones)')
      .eq('finca_id', finca.id).order('fecha', { ascending: false }).limit(6)
    const teos = await Promise.all((cts || []).map(c =>
      supabase.schema('produccion').rpc('fn_saldo_diesel', { p_finca: finca.id, p_hasta: c.fecha })))
    const lista = (cts || []).map((c, i) => {
      const teo = {}; (teos[i]?.data || []).forEach(r => { teo[r.tipo_id] = Number(r.saldo) })
      const lineas = (c.diesel_conteo_linea || []).map(l => {
        const contado = Number(l.galones); const sistema = teo[l.tipo_id] || 0
        return { tipo_id: l.tipo_id, contado, sistema, dif: contado - sistema }
      })
      return { id: c.id, fecha: c.fecha, esInicial: !!c.es_inicial, creadoPor: null, observacion: null, lineas }
    })
    setCortes(lista)
    setCargando(false)
  }, [finca.id, desde, hasta, hastaSaldo])

  useEffect(() => { cargar() }, [cargar])

  const nombreTipo = id => tipos.find(t => t.id === id)?.nombre || '—'
  // --- Proveedores (diesel viene de varios; "Sin proveedor" = uno más) ---
  const proveedoresUI = [{ id: 'SIN', nombre: 'Sin proveedor' }, ...provsBase]
  const nombreProv = id => (id ? (provsBase.find(p => p.id === id)?.nombre || '—') : 'Sin proveedor')
  const nombreProvRow = row => row.proveedor_id ? nombreProv(row.proveedor_id) : (row.proveedor || '—')
  // Proveedores que venden un TIPO en esta finca (según el catálogo) + "Sin
  // proveedor" siempre. Para el dropdown del ingreso (que filtra por tipo).
  // Para el INGRESO: solo proveedores reales que venden ese tipo en la finca.
  // Ya no se permite "Sin proveedor" al registrar (los viejos se quedan así).
  const provsDeTipoFinca = tipoId => {
    const ids = Object.keys(preciosProv).filter(k => k.split('|')[1] === tipoId).map(k => k.split('|')[0])
    return provsBase.filter(p => ids.includes(p.id))
  }
  const precioProvTipo = (provId, tipoId) => {
    if (!provId || !tipoId) return null
    if (provId === 'SIN') { const p = precios[tipoId]; return p ? p.precio : null }
    const p = preciosProv[`${provId}|${tipoId}`]; return p ? p.precio : null
  }
  const movDe = id => movs.find(m => m.tipo_id === id)
  const solDe = (tabla, id) => solis.find(x => x.tabla === tabla && x.registro_id === id)
  // Valor por FIFO: cada lote (ingreso/inicial) al precio que regía en SU fecha,
  // no al precio de hoy. Así cambiar el precio no revaloriza lo viejo.
  const valorFifoDe = id => (lotes[id] || []).reduce((s, l) => s + Number(l.queda || 0) * Number(l.precio || 0), 0)
  // Precio FIFO por galón (valor del saldo ÷ saldo) para costear bajas.
  const precioFifoGal = id => { const s = saldos.find(x => x.tipo_id === id); const sld = Number(s?.saldo); return sld > 0.0001 ? valorFifoDe(id) / sld : 0 }
  // Valor de los ingresos del período: cada ingreso × el precio de su fecha.
  const valIngFifoDe = id => (lotes[id] || [])
    .filter(l => !l.inicial && l.fecha >= desde && l.fecha <= hasta)
    .reduce((s, l) => s + Number(l.entro || 0) * Number(l.precio || 0), 0)
  // Valor del consumo del período: lo consumido de cada lote × su precio (FIFO).
  const valConsumidoDe = id => (lotes[id] || [])
    .reduce((s, l) => s + Number(l.consumioP || 0) * Number(l.precio || 0), 0)
  // Dinero sin ",00" cuando el monto es redondo ($20.000, no $20.000,00).
  const dineroLimpio = v => { const n = Number(v) || 0; return Math.abs(n % 1) < 0.005 ? '$' + Math.round(n).toLocaleString('es-EC') : dinero(n) }

  // Desglose fecha por fecha de Ingresos (pedidos aprobados) y Consumo del
  // período, por tipo de diesel, para las flechitas de "Qué se movió".
  const ddmm = iso => corta(iso).slice(0, 5)
  const aggFechaTipo = (rows, soloAprobados) => {
    const porTipo = {}
    rows.forEach(r => {
      if (soloAprobados && r.estado !== 'aprobado') return
      const g = Number(r.galones) || 0
      if (!g) return
      const byF = (porTipo[r.tipo_id] = porTipo[r.tipo_id] || {})
      byF[r.fecha] = (byF[r.fecha] || 0) + g
    })
    const out = {}
    Object.entries(porTipo).forEach(([tid, byF]) => {
      out[tid] = Object.entries(byF).map(([fecha, cant]) => ({ fecha, cant }))
        .sort((a, b) => (a.fecha < b.fecha ? -1 : 1))
    })
    return out
  }
  const entroDet = aggFechaTipo(pedidos, true)
  const aplicoDet = aggFechaTipo(consumos, false)
  const listaMov = (list, signo, color) => {
    const suma = list.reduce((t, x) => t + Number(x.cant || 0), 0)
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', fontVariantNumeric: 'tabular-nums' }}>
        {list.map((it, i) => (
          <div key={i} style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', fontSize: '11.5px' }}>
            <span style={{ color: '#aab8c6' }}>{ddmm(it.fecha)}</span>
            <span style={{ color, minWidth: '46px' }}>{signo}{miles(it.cant)}</span>
          </div>
        ))}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', fontSize: '11.5px', fontWeight: 700, color: NAVY, borderTop: '1px solid ' + BORDE, marginTop: '2px', paddingTop: '2px' }}>
          <span style={{ fontWeight: 600, color: GRIS }}>Total</span>
          <span style={{ minWidth: '46px' }}>{signo}{miles(suma)}</span>
        </div>
      </div>
    )
  }

  async function refrescar() { await cargar(); onCambio && onCambio() }

  async function guardarForm() {
    const gal = numDec(form.galones)
    if (!(gal > 0)) { setAviso({ tipo: 'error', texto: 'Pon los galones.' }); return }
    if (!form.tipoId) { setAviso({ tipo: 'error', texto: 'Elige el tipo de diesel.' }); return }
    const fecha = form.fecha || hoyISO()
    if (form.modo === 'ingreso') {
      if (!form.proveedorId) { setAviso({ tipo: 'error', texto: 'Elige el proveedor.' }); return }
      const esNuevo = form.proveedorId === '__nuevo'
      if (esNuevo && !(form.nuevoNombre || '').trim()) { setAviso({ tipo: 'error', texto: 'Pon el nombre del proveedor nuevo.' }); return }
      const guia = (form.guia || '').trim() || null
      // Precio: el del catálogo del proveedor para esta finca. El jefe lo puede
      // ajustar en el formulario; se CONGELA en la compra (precio_galon).
      const editado = esJefe && form.precio !== '' && form.precio != null ? numDec(form.precio) : null
      let provId, nombreP
      if (esNuevo) {
        nombreP = form.nuevoNombre.trim()
        const { data, error: ep } = await supabase.schema('produccion').from('diesel_proveedor').insert({ nombre: nombreP }).select('id').single()
        if (ep) { setAviso({ tipo: 'error', texto: 'No se pudo crear el proveedor. ' + ep.message }); return }
        provId = data.id
        // Si el jefe puso precio, lo deja también en el catálogo (así el proveedor ya queda con su precio).
        if (editado != null && editado > 0) {
          await supabase.schema('produccion').from('diesel_precio')
            .insert({ proveedor_id: provId, tipo_id: form.tipoId, finca_id: finca.id, precio_galon: editado, vigente_desde: fecha })
        }
      } else {
        provId = form.proveedorId === 'SIN' ? null : form.proveedorId
        nombreP = provId ? nombreProv(provId) : null
      }
      const pCat = esNuevo ? null : precioProvTipo(form.proveedorId, form.tipoId)
      const precioGal = editado != null ? editado : pCat
      const { error } = await supabase.schema('produccion').from('diesel_pedido')
        .insert({ finca_id: finca.id, tipo_id: form.tipoId, galones: gal, fecha, estado: 'aprobado',
                  aprobado_por: userId, aprobado_en: new Date().toISOString(),
                  numero_guia: guia, proveedor_id: provId, proveedor: nombreP,
                  precio_galon: precioGal != null && precioGal > 0 ? precioGal : null })
      if (error) { setAviso({ tipo: 'error', texto: 'No se pudo registrar. ' + error.message }); return }
      setAviso({ tipo: 'ok', texto: 'Ingreso registrado.' })
      setForm(null); await refrescar(); return
    }
    const { error } = await supabase.schema('produccion').from('diesel_consumo')
      .insert({ finca_id: finca.id, tipo_id: form.tipoId, galones: gal, fecha })
    if (error) { setAviso({ tipo: 'error', texto: 'No se pudo guardar. ' + error.message }); return }
    setAviso({ tipo: 'ok', texto: 'Consumo registrado.' })
    setForm(null); await refrescar()
  }

  // Abrir el form de ingreso: primero el tipo, luego su primer proveedor y precio.
  function formIngresoInicial() {
    const tipoId = tipos[0]?.id || ''
    const provs = provsDeTipoFinca(tipoId); const pv = provs[0]?.id || ''
    const pc = precioProvTipo(pv, tipoId)
    return { modo: 'ingreso', tipoId, proveedorId: pv, galones: '', fecha: hoyISO(), guia: '', precio: pc != null ? String(pc) : '', nuevoNombre: '' }
  }
  function cambiarTipoForm(tipoId) {
    setForm(f => {
      const provs = provsDeTipoFinca(tipoId)
      const pv = provs.some(p => p.id === f.proveedorId) ? f.proveedorId : (provs[0]?.id || '')
      const pc = precioProvTipo(pv, tipoId)
      return { ...f, tipoId, proveedorId: pv, precio: pc != null ? String(pc) : '' }
    })
  }
  function cambiarProvForm(provId) {
    if (provId === '__nuevo') { setForm(f => ({ ...f, proveedorId: '__nuevo', precio: '' })); return }
    setForm(f => { const pc = precioProvTipo(provId, f.tipoId); return { ...f, proveedorId: provId, precio: pc != null ? String(pc) : '' } })
  }

  // --- Jefe edita/borra directo; bodeguero pide permiso ---
  // Mismo diálogo para los dos: el jefe guarda directo, el bodeguero manda una
  // solicitud (pedir:true) que el jefe aprueba. Se edita TODO (tipo, fecha,
  // galones, y en ingresos guía/proveedor).
  function abrirEditar(tabla, row, pedir) {
    setEditRow({
      tabla, id: row.id, pedir,
      tipoId: row.tipo_id,
      fecha: row.fecha,
      galones: String(Number(row.galones)),
      guia: row.numero_guia || '',
      proveedorId: row.proveedor_id || 'SIN',
      precio: row.precio_galon != null ? String(Number(row.precio_galon)) : '',
      orig: { tipo_id: row.tipo_id, fecha: row.fecha, galones: Number(row.galones), numero_guia: row.numero_guia || null, proveedor_id: row.proveedor_id || null },
    })
  }
  // Precio de catálogo para el tipo/proveedor elegido en el diálogo de editar.
  const precioSugerido = (x, cambio) => {
    const tipoId = cambio.tipoId ?? x.tipoId; const provId = cambio.proveedorId ?? x.proveedorId
    if (x.tabla !== 'diesel_pedido') return x.precio
    const pc = precioProvTipo(provId || 'SIN', tipoId)
    return pc != null ? String(pc) : x.precio
  }
  function jefeEditar(tabla, row) { abrirEditar(tabla, row, false) }
  function pedirEditar(tabla, row) { abrirEditar(tabla, row, true) }
  async function guardarEdit() {
    const r = editRow
    const gal = numDec(r.galones)
    if (!(gal > 0)) { setAviso({ tipo: 'error', texto: 'Pon los galones.' }); return }
    if (!r.tipoId) { setAviso({ tipo: 'error', texto: 'Elige el tipo de diesel.' }); return }
    if (!r.fecha) { setAviso({ tipo: 'error', texto: 'Pon la fecha.' }); return }
    const provIdEd = r.proveedorId === 'SIN' ? null : r.proveedorId
    const campos = r.tabla === 'diesel_pedido'
      ? { tipo_id: r.tipoId, fecha: r.fecha, galones: gal, numero_guia: (r.guia || '').trim() || null, proveedor_id: provIdEd, proveedor: provIdEd ? nombreProv(provIdEd) : null }
      : { tipo_id: r.tipoId, fecha: r.fecha, galones: gal }
    // El jefe también corrige el precio del galón del ingreso (al cambiar tipo o
    // proveedor se propone el del catálogo; si no, quedaba el precio viejo).
    if (r.tabla === 'diesel_pedido' && !r.pedir && esJefe) {
      const pr = numDec(r.precio)
      campos.precio_galon = pr > 0 ? pr : null
    }
    if (r.pedir) {
      // Bodeguero: no edita directo, manda la solicitud al jefe.
      const { error } = await supabase.schema('produccion').from('solicitud_correccion').insert({
        finca_id: finca.id, tabla: r.tabla, registro_id: r.id,
        valor_anterior: r.orig, valor_propuesto: campos,
        motivo: 'Corrección de diesel', solicitado_por: userId })
      if (error) { setAviso({ tipo: 'error', texto: 'No se pudo enviar. ' + error.message }); return }
      setEditRow(null); setAviso({ tipo: 'ok', texto: 'Pedido de cambio enviado. El jefe lo revisará.' }); await refrescar(); return
    }
    const { data, error } = await supabase.schema('produccion').from(r.tabla).update(campos).eq('id', r.id).select('id')
    if (error) { setAviso({ tipo: 'error', texto: error.message }); return }
    if (!data || data.length === 0) { setAviso({ tipo: 'error', texto: 'No se corrigió: sin permiso (revisar RLS de diesel).' }); return }
    setEditRow(null); setAviso({ tipo: 'ok', texto: 'Corregido.' }); await refrescar()
  }
  async function jefeBorrar(tabla, row) {
    if (!window.confirm(`¿Borrar este registro de ${miles(Number(row.galones))} gal?`)) return
    const { data, error } = await supabase.schema('produccion').from(tabla).delete().eq('id', row.id).select('id')
    if (error) { setAviso({ tipo: 'error', texto: error.message }); return }
    if (!data || data.length === 0) { setAviso({ tipo: 'error', texto: 'No se borró: sin permiso (revisar RLS de diesel).' }); return }
    setAviso({ tipo: 'ok', texto: 'Borrado.' }); await refrescar()
  }
  async function pedirBorrar(tabla, row) {
    if (!window.confirm('¿Pedir al jefe que borre este registro?')) return
    const { error } = await supabase.schema('produccion').from('solicitud_correccion').insert({
      finca_id: finca.id, tabla, registro_id: row.id,
      valor_anterior: { galones: Number(row.galones) }, valor_propuesto: { borrar: true },
      motivo: 'Borrar diesel', solicitado_por: userId })
    if (error) { setAviso({ tipo: 'error', texto: 'No se pudo enviar. ' + error.message }); return }
    setAviso({ tipo: 'ok', texto: 'Pedido de borrado enviado. El jefe lo revisará.' }); await refrescar()
  }
  async function resolver(sol, aprobar) {
    // fn_resolver_correccion marca el estado de la solicitud y aplica los galones.
    // Lo llamamos PRIMERO (por si valida el valor anterior de la fila). Luego, si
    // se aprobó una corrección (no un borrado), escribimos en el front los campos
    // extra propuestos (tipo, fecha, guía, proveedor) para no depender de SQL nueva.
    const { error } = await supabase.schema('produccion').rpc('fn_resolver_correccion', { p_id: sol.id, p_aprobar: aprobar })
    if (error) { setAviso({ tipo: 'error', texto: 'No se pudo resolver. ' + error.message }); return }
    if (aprobar && !sol.valor_propuesto?.borrar) {
      const vp = sol.valor_propuesto || {}
      const campos = {}
      if (vp.tipo_id != null) campos.tipo_id = vp.tipo_id
      if (vp.fecha != null) campos.fecha = vp.fecha
      if (vp.galones != null) campos.galones = Number(vp.galones)
      if (sol.tabla === 'diesel_pedido') {
        if ('numero_guia' in vp) campos.numero_guia = vp.numero_guia
        if ('proveedor_id' in vp) campos.proveedor_id = vp.proveedor_id
        if ('proveedor' in vp) campos.proveedor = vp.proveedor
      }
      if (Object.keys(campos).length) {
        const { error: eU } = await supabase.schema('produccion').from(sol.tabla).update(campos).eq('id', sol.registro_id)
        if (eU) { setAviso({ tipo: 'error', texto: 'Se aprobó, pero no se pudo aplicar todo. ' + eU.message }); return }
      }
    }
    setAviso({ tipo: 'ok', texto: aprobar ? 'Corrección aplicada.' : 'Corrección rechazada.' }); await refrescar()
  }

  // Corregir el precio de un lote: cada lote guarda su propio precio, así que
  // esto cambia SOLO ese lote (la compra en diesel_pedido, el inicial en
  // diesel_conteo_linea). No toca el catálogo ni otros ingresos.
  async function guardarCorrLote() {
    const r = corrLote; const nuevo = numDec(r.precio)
    if (!(nuevo > 0)) { setAviso({ tipo: 'error', texto: 'Pon el precio del galón.' }); return }
    let error
    if (r.inicial) {
      ({ error } = await supabase.schema('produccion').from('diesel_conteo_linea')
        .update({ precio_galon: nuevo }).eq('conteo_id', r.conteoId).eq('tipo_id', r.tipoId))
    } else if (r.pedidoId) {
      ({ error } = await supabase.schema('produccion').from('diesel_pedido')
        .update({ precio_galon: nuevo }).eq('id', r.pedidoId))
    } else { setAviso({ tipo: 'error', texto: 'No se encontró el lote a corregir.' }); return }
    if (error) { setAviso({ tipo: 'error', texto: 'No se pudo guardar. ' + error.message }); return }
    setAviso({ tipo: 'ok', texto: r.inicial ? 'Precio del inventario inicial guardado.' : 'Precio corregido.' })
    setCorrLote(null); await refrescar()
  }

  // --- Conteo de la bodega ---
  async function guardarConteo() {
    if (conteo?.soloRevisar) return  // modo revisión: nunca guarda
    setGuardando(true); setAviso(null)
    const editId = conteo.editId || conteo.inicialId   // editar un conteo existente (inicial o normal)
    if (editId) {
      const { error: eF } = await supabase.schema('produccion').from('diesel_conteo').update({ fecha: conteo.fecha }).eq('id', editId)
      if (eF) { setGuardando(false); setAviso({ tipo: 'error', texto: 'No se pudo. ' + eF.message }); return }
      await supabase.schema('produccion').from('diesel_conteo_linea').delete().eq('conteo_id', editId)
      const lin = tipos.map(t => ({ conteo_id: editId, tipo_id: t.id, galones: numDec(conteo.valores[t.id] || '') || 0 }))
      const { error: eL } = await supabase.schema('produccion').from('diesel_conteo_linea').insert(lin)
      if (eL) { setGuardando(false); setAviso({ tipo: 'error', texto: 'No se pudieron guardar las líneas. ' + eL.message }); return }
      setGuardando(false); setConteo(null); setAviso({ tipo: 'ok', texto: 'Conteo actualizado.' }); await refrescar(); return
    }
    const { data: cab, error: e1 } = await supabase.schema('produccion').from('diesel_conteo')
      .insert({ finca_id: finca.id, fecha: conteo.fecha, es_inicial: primeraVez }).select('id').single()
    if (e1) { setGuardando(false); setAviso({ tipo: 'error', texto: 'No se pudo guardar. ' + e1.message }); return }
    const lineas = tipos.map(t => ({ conteo_id: cab.id, tipo_id: t.id, galones: numDec(conteo.valores[t.id] || '') || 0 }))
    const { error: e2 } = await supabase.schema('produccion').from('diesel_conteo_linea').insert(lineas)
    if (e2) { setGuardando(false); setAviso({ tipo: 'error', texto: 'No se pudieron guardar las líneas. ' + e2.message }); return }
    setGuardando(false); setConteo(null)
    setAviso({ tipo: 'ok', texto: primeraVez ? 'Inventario inicial cargado.' : 'Conteo guardado.' }); await refrescar()
  }

  // Editar un conteo anterior: carga sus galones en el formulario.
  async function editarCorte(c) {
    const { data: lin } = await supabase.schema('produccion').from('diesel_conteo_linea')
      .select('tipo_id, galones').eq('conteo_id', c.id)
    const vals = {}; (lin || []).forEach(l => { vals[l.tipo_id] = String(Number(l.galones)) })
    setVistaBod('hay'); setConteo({ fecha: c.fecha, valores: vals, editId: c.id, esInicial: c.esInicial })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  async function borrarCorte(c) {
    if (!window.confirm(`¿Borrar el conteo del ${corta(c.fecha)}?`)) return
    await supabase.schema('produccion').from('diesel_conteo_linea').delete().eq('conteo_id', c.id)
    const { error } = await supabase.schema('produccion').from('diesel_conteo').delete().eq('id', c.id)
    if (error) { setAviso({ tipo: 'error', texto: 'No se pudo borrar. ' + error.message }); return }
    setAviso({ tipo: 'ok', texto: 'Conteo borrado.' }); await refrescar()
  }
  // Hoja de revisión ("Revisar bodega", solo jefe): lo de la pantalla, sin guardar
  // nada. Lo que no se llenó sale en blanco para anotarlo a mano.
  function imprimirRevision() {
    const filas = tipos.map(t => {
      const sist = Number(saldos.find(s => s.tipo_id === t.id)?.saldo || 0)
      const v = conteo.valores[t.id]; const hay = v !== undefined && v !== ''
      const dif = hay ? numDec(v) - sist : null
      return { tipo: t.nombre, sistema: miles(sist), contado: hay ? miles(numDec(v)) : '',
               diferencia: dif == null ? '' : Math.abs(dif) < 0.005 ? 'Cuadra' : (dif < 0 ? 'falta ' : 'sobra ') + miles(Math.abs(dif)) }
    }).sort((a, b) => String(a.tipo).localeCompare(String(b.tipo), 'es'))
    const ok = reporteBodegaPDF({
      titulo: 'Revisión de bodega', finca: String(finca.nombre).toUpperCase(), categoria: 'Diesel',
      subtitulo: `Revisión del ${corta(conteo.fecha)} · no se guardó · diesel (galones)`,
      pie: '<b>Solo para revisar:</b> esta hoja no se guardó ni modificó el inventario. Sistema = lo que dice el sistema. Contó = lo anotado en la revisión (en blanco = no revisado).',
      meta: [
        { k: 'Fecha', v: corta(conteo.fecha) },
        { k: 'Impreso', v: corta(hoyISO()) },
      ],
      columnas: [
        { titulo: 'Diesel', campo: 'tipo' },
        { titulo: 'Sistema', campo: 'sistema', der: true },
        { titulo: 'Contó', campo: 'contado', der: true },
        { titulo: 'Diferencia', campo: 'diferencia', der: true },
      ],
      filas,
    })
    if (!ok) setAviso({ tipo: 'error', texto: 'El navegador bloqueó la ventana. Permite las ventanas emergentes para imprimir.' })
  }

  // Imprimir el acta del conteo: por tipo, sistema · contó · diferencia.
  function imprimirCorte(c) {
    const filas = c.lineas.map(l => ({
      tipo: nombreTipo(l.tipo_id), sistema: miles(l.sistema), contado: miles(l.contado),
      diferencia: Math.abs(l.dif) < 0.005 ? 'Cuadró' : (l.dif < 0 ? 'faltó ' : 'sobró ') + miles(Math.abs(l.dif)),
    })).sort((a, b) => String(a.tipo).localeCompare(String(b.tipo), 'es'))
    const ok = reporteBodegaPDF({
      titulo: 'Reporte de conteo de bodega', finca: String(finca.nombre).toUpperCase(), categoria: 'Diesel',
      subtitulo: 'Saldo, conteo y diferencias · diesel (galones)',
      pie: '<b>Cómo se lee:</b> Sistema = lo que decía el sistema. Contó = lo contado físicamente. Diferencia: "faltó" = menos de lo que decía; "sobró" = más; "Cuadró" = igual.',
      meta: [
        { k: 'Fecha del conteo', v: corta(c.fecha) },
        { k: 'Tipo', v: c.esInicial ? 'Inventario inicial' : 'Conteo' },
        ...(nombresU[c.creadoPor] ? [{ k: 'Contó', v: nombresU[c.creadoPor] }] : []),
        ...(c.observacion ? [{ k: 'Observación', v: c.observacion }] : []),
      ],
      columnas: [
        { titulo: 'Diesel', campo: 'tipo' },
        { titulo: 'Sistema', campo: 'sistema', der: true },
        { titulo: 'Contó', campo: 'contado', der: true },
        { titulo: 'Diferencia', campo: 'diferencia', der: true },
      ],
      filas,
    })
    if (!ok) setAviso({ tipo: 'error', texto: 'El navegador bloqueó la ventana. Permite las ventanas emergentes para imprimir.' })
  }

  // --- Reporte de bodega (jefe) ---
  function construirReporte() {
    const gal = v => miles(Number(v) || 0)
    const mas = v => { const x = Number(v) || 0; return x > 0.001 ? '+' + gal(x) : '—' }
    const menos = v => { const x = Number(v) || 0; return x > 0.001 ? '−' + gal(x) : '—' }
    const conSigno = v => { const x = Number(v) || 0; if (Math.abs(x) < 0.001) return '0'; return (x > 0 ? '+' : '−') + gal(Math.abs(x)) }
    const movById = {}; (movs || []).forEach(m => { movById[m.tipo_id] = m })
    const sById = {}; (saldos || []).forEach(s => { sById[s.tipo_id] = s })
    const ultCorte = cortes[0]
    const contById = {}; if (ultCorte) ultCorte.lineas.forEach(l => { contById[l.tipo_id] = l })
    const ids = [...new Set([...(saldos || []).map(s => s.tipo_id), ...(movs || []).map(m => m.tipo_id)])]
    let totIng = 0, totCon = 0, totSaldo = 0, totValor = 0, totDif = 0, nDesc = 0
    const filasRep = []
    ids.forEach(id => {
      const s = sById[id]; const m = movById[id]
      const nombre = (s && s.tipo) || (m && m.tipo) || ''
      const saldoHoy = s ? Number(s.saldo) : (m ? Number(m.saldo_final) : 0)
      const p = precios[id]; const valor = valorFifoDe(id)   // FIFO: stock × precio de su lote
      const ct = contById[id]; const contado = ct ? ct.contado : null; const dif = ct ? ct.dif : null
      totIng += Number(m?.ingresos) || 0; totCon += Number(m?.consumo) || 0; totSaldo += saldoHoy; totValor += valor
      if (dif != null) { totDif += dif; if (Math.abs(dif) > 0.001) nDesc++ }
      filasRep.push({
        nombre, inicial: gal(m?.saldo_inicial || 0), ingresos: mas(m?.ingresos), consumo: menos(m?.consumo),
        saldoHoy: gal(saldoHoy), precio: p ? precio6(p.precio) : '—', precioDesde: p?.desde ? corta(p.desde) : '',
        valor: dinero(valor), contado: contado != null ? gal(contado) : '',
        contadoInfo: ultCorte?.fecha ? corta(ultCorte.fecha) + (ultCorte.esInicial ? ' (inicial)' : '') : '',
        dif: dif != null ? conSigno(dif) : '',
      })
    })
    filasRep.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
    const hayConteo = filasRep.some(f => f.contado !== '')
    const columnas = [
      { titulo: 'Diesel', campo: 'nombre' },
      { titulo: 'Inicial', der: true, campo: 'inicial' },
      { titulo: 'Ingresos', der: true, campo: 'ingresos' },
      { titulo: 'Consumo', der: true, campo: 'consumo' },
      { titulo: 'Saldo (gal)', der: true, campo: 'saldoHoy', destacar: true },
      ...(esJefe ? [{ titulo: 'Precio · desde', der: true, campo: 'precio', sub: 'precioDesde' }, { titulo: 'Valor', der: true, campo: 'valor' }] : []),
      ...(hayConteo ? [{ titulo: 'Contado', der: true, campo: 'contado', sub: 'contadoInfo' }, { titulo: 'Dif.', der: true, campo: 'dif' }] : []),
    ]
    const total = { nombre: 'Total', inicial: '', ingresos: '+' + gal(totIng), consumo: totCon ? '−' + gal(totCon) : '—',
      saldoHoy: gal(totSaldo), precio: '', precioDesde: '', valor: dinero(totValor), contado: '', contadoInfo: '',
      dif: Math.abs(totDif) < 0.001 ? '0' : (totDif > 0 ? '+' : '−') + gal(Math.abs(totDif)) }
    const cards = [
      ...(esJefe ? [{ k: 'Valor del diesel', v: dinero(totValor) }] : [{ k: 'Saldo hoy (gal)', v: gal(totSaldo) }]),
      { k: 'Ingresos del rango', v: gal(totIng) },
      { k: 'Consumo del rango', v: gal(totCon) },
      hayConteo ? { k: 'Con descuadre', v: '' + nDesc, alerta: nDesc > 0 } : { k: 'Saldo hoy (gal)', v: gal(totSaldo) },
    ]
    // Segunda tabla: cada ingreso del rango con su proveedor.
    const ingresos = (pedidos || []).filter(p => p.estado === 'aprobado')
      .slice().sort((a, b) => a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0)
    const ingFilas = ingresos.map(p => {
      const g = Number(p.galones) || 0; const pr = p.precio_galon != null ? Number(p.precio_galon) : null
      return {
        fecha: corta(p.fecha), tipo: nombreTipo(p.tipo_id), proveedor: nombreProvRow(p),
        galones: mas(g), guia: p.numero_guia || '',
        precio: esJefe ? (pr != null ? precio6(pr) : '—') : '',
        valor: esJefe ? (pr != null ? dinero(g * pr) : '—') : '',
      }
    })
    const ingTotGal = ingresos.reduce((s, p) => s + (Number(p.galones) || 0), 0)
    const ingTotVal = ingresos.reduce((s, p) => s + (p.precio_galon != null ? Number(p.galones) * Number(p.precio_galon) : 0), 0)
    const ingCols = [
      { titulo: 'Fecha', campo: 'fecha' },
      { titulo: 'Diesel', campo: 'tipo' },
      { titulo: 'Proveedor', campo: 'proveedor' },
      { titulo: 'Guía', campo: 'guia' },
      { titulo: 'Galones', der: true, campo: 'galones' },
      ...(esJefe ? [{ titulo: 'Precio', der: true, campo: 'precio' }, { titulo: 'Valor', der: true, campo: 'valor' }] : []),
    ]
    const ingTotal = { fecha: 'Total', tipo: '', proveedor: '', guia: '', galones: '+' + gal(ingTotGal), precio: '', valor: esJefe ? dinero(ingTotVal) : '' }
    const bloques = [
      { titulo: 'Resumen por tipo', columnas, filas: filasRep, total },
      ...(ingFilas.length ? [{ titulo: 'Ingresos del rango · por proveedor', columnas: ingCols, filas: ingFilas, total: ingTotal }] : []),
    ]
    return { titulo: 'Reporte de Bodega — Diesel', finca: finca.nombre, categoria: 'Diesel',
      meta: [{ k: 'Rango', v: `${corta(desde)} – ${corta(hasta)}` }, { k: 'Impreso', v: corta(hoyISO()) }],
      cards, bloques }
  }
  function exportarExcel() { reporteBodegaExcel(construirReporte()) }
  function exportarPDF() { if (!reporteBodegaPDF(construirReporte())) setAviso({ tipo: 'error', texto: 'El navegador bloqueó la ventana. Permite las ventanas emergentes para exportar a PDF.' }) }

  function Acciones({ tabla, row }) {
    if (!puedeRegistrar) return null
    if (solDe(tabla, row.id)) return <span style={{ fontSize: '12px', padding: '3px 10px', borderRadius: '20px', background: '#FAEEDA', color: '#854F0B' }}>Cambio enviado</span>
    if (esJefe) return (
      <span style={{ display: 'flex', gap: '6px' }}>
        <button onClick={() => jefeEditar(tabla, row)} style={btnGhost}>Editar</button>
        <button onClick={() => jefeBorrar(tabla, row)} style={btnDel}>Borrar</button>
      </span>
    )
    return (
      <span style={{ display: 'flex', gap: '10px' }}>
        <button onClick={() => pedirEditar(tabla, row)} style={btnLink}>Pedir corregir</button>
        <button onClick={() => pedirBorrar(tabla, row)} style={btnLink}>Pedir borrar</button>
      </span>
    )
  }


  return (
    <div style={{ padding: '1.4rem 1.5rem', maxWidth: '1080px' }}>
      {corrLote && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(2,40,71,.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem', zIndex: 60 }}>
          <div style={{ background: 'white', borderRadius: '14px', padding: '22px 24px', width: '100%', maxWidth: '420px', boxShadow: '0 12px 40px rgba(2,40,71,.18)' }}>
            <div style={{ fontWeight: 600, fontSize: '16px', marginBottom: '3px' }}>{corrLote.inicial ? 'Precio del inventario inicial' : 'Corregir precio del lote'}</div>
            <div style={{ fontSize: '12.5px', color: GRIS, marginBottom: '16px', lineHeight: 1.5 }}>
              {corrLote.inicial
                ? <>{nombreTipo(corrLote.tipoId)} · inventario inicial. Pon el precio del galón con que entró ese inventario; así su consumo deja de valer $0.</>
                : <>{nombreTipo(corrLote.tipoId)} · esta compra. Corrige el precio del galón si se tecleó mal. Cambia <b style={{ fontWeight: 600 }}>solo esta compra</b>, nada más.</>}
            </div>
            <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontSize: '11px', color: GRIS, marginBottom: '4px' }}>Precio por galón</div>
                <CampoNumero maxDec={6} autoFocus value={corrLote.precio} onChange={v => setCorrLote(x => ({ ...x, precio: v }))} style={{ ...inp, width: '140px', textAlign: 'right' }} />
              </div>
              <div style={{ fontSize: '12px', color: GRIS, paddingBottom: '9px' }}>
                {corrLote.precioActual != null ? <>antes {precio6(corrLote.precioActual)}</> : 'sin precio'}
              </div>
            </div>
            <div style={{ display: 'flex', gap: '9px', marginTop: '16px' }}>
              <Btn primario onClick={guardarCorrLote}>Guardar</Btn>
              <Btn onClick={() => setCorrLote(null)}>Cancelar</Btn>
            </div>
          </div>
        </div>
      )}

      {editRow && (() => {
        const esIng = editRow.tabla === 'diesel_pedido'
        return (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(2,40,71,.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem', zIndex: 60 }}>
          <div style={{ background: 'white', borderRadius: '14px', padding: '22px 24px', width: '100%', maxWidth: '440px', boxShadow: '0 12px 40px rgba(2,40,71,.18)' }}>
            <div style={{ fontWeight: 600, fontSize: '16px', marginBottom: '3px' }}>{editRow.pedir ? 'Pedir corrección' : 'Editar'} {esIng ? 'ingreso' : 'consumo'}</div>
            <div style={{ fontSize: '12.5px', color: GRIS, marginBottom: '16px', lineHeight: 1.5 }}>
              {editRow.pedir ? 'Corrige los datos y manda el pedido; el jefe lo revisará.' : 'Corrige los datos de este registro de diesel.'}
            </div>
            <div style={{ display: 'grid', gap: '12px' }}>
              <div>
                <div style={{ fontSize: '11px', color: GRIS, marginBottom: '4px' }}>Tipo de diesel</div>
                <select value={editRow.tipoId} onChange={e => setEditRow(x => ({ ...x, tipoId: e.target.value, precio: precioSugerido(x, { tipoId: e.target.value }) }))} style={{ ...inp, width: '100%' }}>
                  {tipos.map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}
                </select>
              </div>
              <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontSize: '11px', color: GRIS, marginBottom: '4px' }}>Fecha</div>
                  <input type="date" value={editRow.fecha} max={hoyISO()} onChange={e => setEditRow(x => ({ ...x, fecha: e.target.value }))} style={inp} />
                </div>
                <div>
                  <div style={{ fontSize: '11px', color: GRIS, marginBottom: '4px' }}>Galones</div>
                  <CampoNumero value={editRow.galones} onChange={v => setEditRow(x => ({ ...x, galones: v }))} style={{ ...inp, width: '120px', textAlign: 'right' }} />
                </div>
              </div>
              {esIng && (
                <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                  <div style={{ flex: 1, minWidth: '120px' }}>
                    <div style={{ fontSize: '11px', color: GRIS, marginBottom: '4px' }}>Guía (opcional)</div>
                    <input value={editRow.guia} onChange={e => setEditRow(x => ({ ...x, guia: e.target.value }))} style={{ ...inp, width: '100%' }} />
                  </div>
                  <div style={{ flex: 1, minWidth: '120px' }}>
                    <div style={{ fontSize: '11px', color: GRIS, marginBottom: '4px' }}>Proveedor</div>
                    <select value={editRow.proveedorId} onChange={e => setEditRow(x => ({ ...x, proveedorId: e.target.value, precio: precioSugerido(x, { proveedorId: e.target.value }) }))} style={{ ...inp, width: '100%' }}>
                      {proveedoresUI.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                    </select>
                  </div>
                </div>
              )}
              {esIng && esJefe && !editRow.pedir && (
                <div>
                  <div style={{ fontSize: '11px', color: GRIS, marginBottom: '4px' }}>Precio del galón</div>
                  <CampoNumero maxDec={6} value={editRow.precio} onChange={v => setEditRow(x => ({ ...x, precio: v }))} style={{ ...inp, width: '140px', textAlign: 'right' }} />
                  <div style={{ fontSize: '11px', color: GRIS, marginTop: '4px' }}>Al cambiar el tipo o el proveedor se pone el precio del catálogo; puedes ajustarlo.</div>
                </div>
              )}
            </div>
            <div style={{ display: 'flex', gap: '9px', marginTop: '18px' }}>
              <Btn primario onClick={guardarEdit}>{editRow.pedir ? 'Enviar pedido' : 'Guardar'}</Btn>
              <Btn onClick={() => setEditRow(null)}>Cancelar</Btn>
            </div>
          </div>
        </div>
        )
      })()}

      {/* Encabezado: título + filtro de fechas (estilo insumos/balanceado) */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginBottom: '14px' }}>
        <h2 style={{ fontSize: '19px', fontWeight: 500, margin: 0 }}>Diesel</h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginLeft: 'auto' }}>
          <FiltroPeriodo desde={desde} hasta={hasta}
            onCambiar={(d, h, t) => setPer(t === 'mes' || t === 'semana' ? { tipo: t, ancla: d } : { tipo: 'custom', desde: d, hasta: h })} />
        </div>
      </div>

      {/* Sub-pestañas */}
      <div style={{ display: 'flex', gap: '4px', borderBottom: '1px solid ' + BORDE, marginBottom: '18px' }}>
        {[['registro', 'Registro'], ['bodega', 'Bodega']].map(([id, txt]) => (
          <button key={id} onClick={() => setSub(id)} style={{
            border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontSize: '14.5px', fontWeight: sub === id ? 600 : 500,
            padding: '10px 20px 12px', background: 'none', color: sub === id ? NAVY : GRIS,
            borderBottom: '2px solid ' + (sub === id ? AZUL : 'transparent'), marginBottom: '-1px' }}>{txt}</button>
        ))}
      </div>

      {aviso && (
        <div style={{ borderRadius: '10px', padding: '11px 13px', fontSize: '13px', marginBottom: '12px',
                      background: aviso.tipo === 'error' ? '#FBEAEA' : '#E1F5EE', color: aviso.tipo === 'error' ? ROJO : VERDE }}>{aviso.texto}</div>
      )}

      {cargando ? (
        <Caja><div style={{ padding: '30px', textAlign: 'center', color: GRIS, fontSize: '13px' }}>Cargando...</div></Caja>
      ) : sub === 'registro' ? (
        RegistroVista()
      ) : (
        BodegaVista()
      )}
    </div>
  )

  // ====================== REGISTRO ======================
  function RegistroVista() {
    return (
      <>
        {puedeRegistrar && (
          <Caja estilo={{ marginBottom: '14px' }}>
            <div style={{ padding: '14px 16px' }}>
              <div style={{ fontSize: '14px', fontWeight: 600 }}>Registrar</div>
              <div style={{ fontSize: '12.5px', color: GRIS, marginTop: '2px', marginBottom: '12px' }}>
                {esJefe ? 'El diesel que llega o que se consume.' : 'Registra solo los galones. El precio lo pone el jefe.'}
              </div>
              {!form ? (
                <div style={{ display: 'flex', gap: '9px', flexWrap: 'wrap' }}>
                  <Btn primario onClick={() => setForm(formIngresoInicial())}>+ Registrar ingreso</Btn>
                  <Btn onClick={() => setForm({ modo: 'consumo', tipoId: tipos[0]?.id || '', galones: '', fecha: hoyISO() })}>Registrar consumo</Btn>
                </div>
              ) : (
                <div>
                  <div style={{ fontSize: '13.5px', fontWeight: 500, marginBottom: '11px' }}>
                    {form.modo === 'ingreso' ? 'Nuevo ingreso de diesel' : 'Registrar consumo'}
                  </div>
                  <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                    {form.modo === 'ingreso' && (() => {
                      const provs = provsDeTipoFinca(form.tipoId)
                      return (
                        <>
                          <Campo label="Tipo">
                            <select value={form.tipoId} onChange={e => cambiarTipoForm(e.target.value)} style={{ ...inp, width: '150px' }}>
                              {tipos.map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}
                            </select>
                          </Campo>
                          <Campo label="Proveedor">
                            <select value={form.proveedorId} onChange={e => cambiarProvForm(e.target.value)} style={{ ...inp, width: '190px' }}>
                              <option value="">Elegir…</option>
                              {provs.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                              <option value="__nuevo">+ Agregar proveedor</option>
                            </select>
                          </Campo>
                          {form.proveedorId === '__nuevo' && (
                            <Campo label="Nombre del nuevo">
                              <input value={form.nuevoNombre || ''} placeholder="ej. Primax" onChange={e => setForm(f => ({ ...f, nuevoNombre: e.target.value }))} style={{ ...inp, width: '160px' }} autoFocus />
                            </Campo>
                          )}
                        </>
                      )
                    })()}
                    {form.modo === 'consumo' && (
                      <Campo label="Tipo">
                        <select value={form.tipoId} onChange={e => setForm(f => ({ ...f, tipoId: e.target.value }))} style={{ ...inp, width: '170px' }}>
                          {tipos.map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}
                        </select>
                      </Campo>
                    )}
                    <Campo label="Galones">
                      <CampoNumero value={form.galones} placeholder="ej. 200" onChange={v => setForm(f => ({ ...f, galones: v }))} style={{ ...inp, width: '110px', textAlign: 'right' }} />
                    </Campo>
                    {form.modo === 'ingreso' && esJefe && (
                      <Campo label="Precio $/gal">
                        <CampoNumero maxDec={6} value={form.precio || ''} placeholder="auto" onChange={v => setForm(f => ({ ...f, precio: v }))} style={{ ...inp, width: '120px', textAlign: 'right' }} />
                      </Campo>
                    )}
                    <Campo label="Fecha">
                      <input type="date" value={form.fecha} max={hoyISO()} onChange={e => setForm(f => ({ ...f, fecha: e.target.value }))} style={{ ...inp, width: '160px' }} />
                    </Campo>
                    {form.modo === 'ingreso' && (
                      <Campo label="Número de guía">
                        <input type="text" value={form.guia || ''} placeholder="ej. 001-234567" onChange={e => setForm(f => ({ ...f, guia: e.target.value }))} style={{ ...inp, width: '150px' }} />
                      </Campo>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: '9px', marginTop: '14px' }}>
                    <Btn primario onClick={guardarForm}>{form.modo === 'ingreso' ? 'Guardar ingreso' : 'Guardar consumo'}</Btn>
                    <Btn onClick={() => setForm(null)}>Cancelar</Btn>
                  </div>
                  {form.modo === 'ingreso' && esJefe && (
                    <div style={{ fontSize: '11.5px', color: GRIS, marginTop: '10px' }}>El precio sale del catálogo del proveedor; lo podés ajustar aquí y se congela en esta compra. Para cambiarlo a futuro, edítalo en el catálogo.</div>
                  )}
                </div>
              )}
            </div>
          </Caja>
        )}

        {/* Resumen del período */}
        <div style={{ fontSize: '13px', fontWeight: 650, margin: '0 0 10px' }}>Resumen del período</div>
        <Caja>
          <Fila cabecera gtc={esJefe ? GRES_J : GRES} der={esJefe ? [false, true, true, true, true] : [false, true, true]}
            cols={esJefe ? ['Diesel', 'Ingresos (gal)', 'Consumo (gal)', 'Valor ingresos', 'Consumo $'] : ['Diesel', 'Ingresos (gal)', 'Consumo (gal)']} />
          {tipos.map((t, i) => {
            const m = movDe(t.id); const ing = Number(m?.ingresos) || 0; const con = Number(m?.consumo) || 0
            const p = precios[t.id]; const valIng = valIngFifoDe(t.id)   // cada ingreso al precio de su fecha
            const valCon = valConsumidoDe(t.id)
            const lotCon = (lotes[t.id] || []).filter(l => Number(l.consumioP) > 0.0001)
              .sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0))
            const lotIng = (lotes[t.id] || []).filter(l => Number(l.entroP) > 0.0001)
              .sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0))
            const abiertoR = resExp === t.id
            const abiertoI = resIngExp === t.id
            return (
              <Fragment key={t.id}>
              <Fila cebra={i % 2 === 1} gtc={esJefe ? GRES_J : GRES} der={esJefe ? [false, true, true, true, true] : [false, true, true]} cols={[
                <b style={{ fontWeight: 600 }}>{t.nombre}</b>,
                <span style={{ color: ing ? VERDE : '#c3d0db' }}>{ing ? '+' + miles(ing) : '—'}</span>,
                <span style={{ color: con ? ROJO : '#c3d0db' }}>{con ? '−' + miles(con) : '—'}</span>,
                ...(esJefe ? [
                  ing ? (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                      {lotIng.length > 0 && <button onClick={() => setResIngExp(abiertoI ? null : t.id)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#9fb0bf', fontSize: '11px', padding: 0 }}>{abiertoI ? '▾' : '▸'}</button>}
                      {dineroLimpio(valIng)}
                    </span>
                  ) : <span>—</span>,
                  con ? (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                      {lotCon.length > 0 && <button onClick={() => setResExp(abiertoR ? null : t.id)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#9fb0bf', fontSize: '11px', padding: 0 }}>{abiertoR ? '▾' : '▸'}</button>}
                      {dineroLimpio(valCon)}
                    </span>
                  ) : <span>—</span>,
                ] : []),
              ]} />
              {esJefe && abiertoI && lotIng.length > 0 && (
                <div style={{ padding: '2px 16px 12px 42px', background: '#fafcfe', borderBottom: '0.5px solid #f1f6f9' }}>
                  <div style={{ fontSize: '11px', color: '#9fb0bf', margin: '9px 0 7px' }}>{lotIng.length} {lotIng.length === 1 ? 'ingreso' : 'ingresos'} del período · cada uno a su precio</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr auto auto', gap: '5px 14px', fontSize: '12.5px', alignItems: 'center', maxWidth: '620px' }}>
                    {lotIng.flatMap((l, k) => [
                      <span key={k + 'f'} style={{ color: GRIS }}>{corta(l.fecha)}</span>,
                      <span key={k + 'r'} style={{ color: GRIS }}>{l.prov || 'Sin proveedor'}</span>,
                      <span key={k + 'g'} style={{ textAlign: 'right', color: GRIS }}>{miles(l.entroP)} gal · {l.precio == null ? 's/p' : precio6(l.precio)}</span>,
                      <span key={k + 'v'} style={{ textAlign: 'right', fontWeight: 600, color: NAVY }}>{dineroLimpio(Number(l.entroP) * Number(l.precio || 0))}</span>,
                    ])}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', maxWidth: '620px', marginTop: '7px', paddingTop: '7px', borderTop: '0.5px solid ' + BORDE, fontSize: '11.5px', color: '#9fb0bf' }}>
                    <span>{miles(ing)} gal en total{Number(ing) > 0 && <> · precio promedio <b style={{ fontWeight: 600, color: GRIS }}>{'$' + (valIng / ing).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}/gal</b></>}</span>
                    <span style={{ fontWeight: 600, color: GRIS }}>{dineroLimpio(valIng)}</span>
                  </div>
                </div>
              )}
              {esJefe && abiertoR && lotCon.length > 0 && (
                <div style={{ padding: '2px 16px 12px 42px', background: '#fafcfe', borderBottom: '0.5px solid #f1f6f9' }}>
                  <div style={{ fontSize: '11px', color: '#9fb0bf', margin: '9px 0 7px' }}>{lotCon.length} {lotCon.length === 1 ? 'lote' : 'lotes'} · FIFO (lo más viejo se consume primero)</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr auto auto', gap: '5px 14px', fontSize: '12.5px', alignItems: 'center', maxWidth: '560px' }}>
                    {lotCon.flatMap((l, k) => [
                      <span key={k + 'f'} style={{ color: GRIS }}>{l.inicial ? 'Inicial' : corta(l.fecha)}</span>,
                      <span key={k + 'g'} style={{ color: GRIS }}>{miles(l.consumioP)} gal</span>,
                      <span key={k + 'p'} style={{ textAlign: 'right', color: GRIS }}>{precio6(l.precio)}/gal</span>,
                      <span key={k + 'v'} style={{ textAlign: 'right', fontWeight: 600, color: NAVY }}>{dineroLimpio(Number(l.consumioP) * Number(l.precio))}</span>,
                    ])}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', maxWidth: '560px', marginTop: '7px', paddingTop: '7px', borderTop: '0.5px solid ' + BORDE, fontSize: '11.5px', color: '#9fb0bf' }}>
                    <span>{miles(con)} gal en total{Number(con) > 0 && <> · precio promedio <b style={{ fontWeight: 600, color: GRIS }}>{'$' + (valCon / con).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}/gal</b></>}</span>
                    <span style={{ fontWeight: 600, color: GRIS }}>{dineroLimpio(valCon)}</span>
                  </div>
                </div>
              )}
              </Fragment>
            )
          })}
        </Caja>

        {/* Correcciones pendientes · jefe */}
        {esJefe && solis.length > 0 && (
          <div style={{ marginTop: '18px' }}>
            <h3 style={{ fontSize: '15px', fontWeight: 500, margin: '0 0 10px' }}>Correcciones por aprobar</h3>
            <Caja>
              {solis.map(sc => {
                const vp = sc.valor_propuesto || {}
                const borrar = !!vp.borrar
                const resumen = borrar ? 'Borrar' : ('Corregir a ' + [
                  vp.tipo_id != null ? nombreTipo(vp.tipo_id) : null,
                  vp.fecha != null ? corta(vp.fecha).slice(0, 5) : null,
                  vp.galones != null ? miles(Number(vp.galones)) + ' gal' : null,
                ].filter(Boolean).join(' · '))
                return (
                  <div key={sc.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', padding: '12px 16px', borderBottom: '0.5px solid #f1f6f9', fontSize: '14px' }}>
                    <span>
                      <span style={{ fontWeight: 500 }}>{sc.tabla === 'diesel_pedido' ? 'Ingreso' : 'Consumo'}</span>
                      <span style={{ color: GRIS, marginLeft: '8px', fontSize: '13px' }}>{resumen}</span>
                    </span>
                    <span style={{ display: 'flex', gap: '6px' }}>
                      <button onClick={() => resolver(sc, true)} style={btnOk}>Aprobar</button>
                      <button onClick={() => resolver(sc, false)} style={btnNo}>Rechazar</button>
                    </span>
                  </div>
                )
              })}
            </Caja>
          </div>
        )}

        {/* Desglose */}
        <div style={{ fontSize: '13px', fontWeight: 650, margin: '20px 0 10px' }}>Desglose</div>
        <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <div style={{ flex: 1, minWidth: '320px' }}>
            <div style={{ fontSize: '12.5px', fontWeight: 600, color: NAVY, marginBottom: '8px' }}>Ingresos</div>
            {pedidos.length === 0 ? (
              <Caja><div style={{ padding: '18px', textAlign: 'center', color: GRIS, fontSize: '13px' }}>Sin ingresos en el período.</div></Caja>
            ) : (
              <Caja>
                {pedidos.map(p => {
                  const ab = pedExp === p.id
                  const quien = nombresU[p.solicitado_por]
                  return (
                    <div key={p.id} style={{ borderBottom: '0.5px solid #f1f6f9' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', padding: '12px 16px', fontSize: '14px' }}>
                        <span onClick={() => setPedExp(ab ? null : p.id)} style={{ cursor: 'pointer', userSelect: 'none' }}>
                          <span style={{ color: '#aab8c6', fontSize: '11px', marginRight: '7px' }}>{ab ? '▾' : '▸'}</span>
                          <span style={{ fontWeight: 500 }}>{nombreTipo(p.tipo_id)}</span>
                          <span style={{ color: GRIS, marginLeft: '8px', fontSize: '13px' }}>{corta(p.fecha)}{esJefe && p.precio_galon != null ? ` · ${precio6(p.precio_galon)}/gal` : ''}</span>
                        </span>
                        <span style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                          <span style={{ color: VERDE, fontVariantNumeric: 'tabular-nums' }}>+{miles(Number(p.galones))} gal</span>
                          <Acciones tabla="diesel_pedido" row={p} />
                        </span>
                      </div>
                      {ab && (
                        <div style={{ background: '#f8fafc', padding: '10px 16px 12px 33px', fontSize: '12.5px', color: GRIS, lineHeight: 1.6 }}>
                          <div>Ingresó: <b style={{ color: NAVY, fontWeight: 600 }}>{quien || 'No registrado'}</b>{p.solicitado_en ? ` · el ${corta(p.solicitado_en.slice(0, 10))}` : ''}</div>
                          <div>Guía: <b style={{ color: NAVY, fontWeight: 600 }}>{p.numero_guia || '—'}</b> · Proveedor: <b style={{ color: NAVY, fontWeight: 600 }}>{nombreProvRow(p)}</b></div>
                        </div>
                      )}
                    </div>
                  )
                })}
              </Caja>
            )}
          </div>
          <div style={{ flex: 1, minWidth: '320px' }}>
            <div style={{ fontSize: '12.5px', fontWeight: 600, color: NAVY, marginBottom: '8px' }}>Consumos</div>
            {consumos.length === 0 ? (
              <Caja><div style={{ padding: '18px', textAlign: 'center', color: GRIS, fontSize: '13px' }}>Sin consumo en el período.</div></Caja>
            ) : (
              <Caja>
                {consumos.map(c => (
                  <div key={c.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', padding: '12px 16px', borderBottom: '0.5px solid #f1f6f9', fontSize: '14px' }}>
                    <span>
                      <span style={{ fontWeight: 500 }}>{nombreTipo(c.tipo_id)}</span>
                      <span style={{ color: GRIS, marginLeft: '8px', fontSize: '13px' }}>{corta(c.fecha)}</span>
                    </span>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                      <span style={{ color: ROJO, fontVariantNumeric: 'tabular-nums' }}>−{miles(Number(c.galones))} gal</span>
                      <Acciones tabla="diesel_consumo" row={c} />
                    </span>
                  </div>
                ))}
              </Caja>
            )}
          </div>
        </div>
      </>
    )
  }

  // "Cuánto queda a cada precio" (línea de tiempo) · se usa en "Cuánto hay".
  function DetalleQueda({ tipoId }) {
    const ls = (lotes[tipoId] || []).filter(l => l.queda > 0.0001)
    const p = precios[tipoId]
    return (
      <div style={{ background: '#f8fafc', borderBottom: '0.5px solid #f1f6f9', padding: '13px 16px 16px' }}>
        <div style={{ fontSize: '11px', color: GRIS, textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: '11px' }}>Cuánto queda a cada precio</div>
        {ls.length === 0 ? (
          <div style={{ fontSize: '13px', color: GRIS }}>Sin saldo.</div>
        ) : (
          <div style={{ position: 'relative', paddingLeft: '20px' }}>
            <div style={{ position: 'absolute', left: '4px', top: '6px', bottom: '6px', width: '1.5px', background: BORDE }} />
            {ls.map((L, li) => (
              <div key={li} style={{ position: 'relative', padding: '7px 0' }}>
                <div style={{ position: 'absolute', left: '-20px', top: '11px', width: '9px', height: '9px', borderRadius: '50%', background: L.precio == null ? '#FAEEDA' : '#fff', border: '1.5px solid ' + (L.precio == null ? '#d9a441' : AZUL) }} />
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '9px', flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: 650, fontSize: '13.5px', fontVariantNumeric: 'tabular-nums' }}>{miles(L.queda)} gal</span>
                  <span style={{ fontSize: '11.5px', color: L.precio == null ? AMBAR : GRIS }}>
                    {L.precio == null ? 'sin precio' : precio6(L.precio)} · {L.inicial ? 'del conteo físico' : 'compra ' + corta(L.fecha)}{L.prov ? ' · ' + L.prov : ''}
                  </span>
                  {li === 0 && <span style={{ fontSize: '10px', fontWeight: 600, padding: '1px 8px', borderRadius: '20px', background: '#eaf6f0', color: '#0f6e56' }}>se gasta primero</span>}
                  {esJefe && (
                    <button onClick={() => setCorrLote({ tipoId, inicial: !!L.inicial, pedidoId: L.pedidoId, conteoId: L.conteoId, precioActual: L.precio, precio: L.precio != null ? String(L.precio) : "" })}
                      style={{ marginLeft: 'auto', fontSize: '12px', padding: '3px 10px', background: '#eef4fb', color: AZUL, border: 'none', borderRadius: '8px', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 600 }}>
                      {L.inicial && L.precio == null ? 'Poner precio' : 'Corregir precio'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        {p?.desde && <div style={{ fontSize: '11.5px', color: GRIS, marginTop: '11px' }}>Precio que rige desde {corta(p.desde)}</div>}
      </div>
    )
  }

  // Detalle por lote (FIFO) en tabla · se usa en "Qué se movió".
  function DetalleLote({ tipoId }) {
    const ls = lotes[tipoId] || []
    const cab = { fontSize: '10px', color: GRIS, textTransform: 'uppercase', letterSpacing: '.02em', textAlign: 'right' }
    const cel = { textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontSize: '12.5px' }
    const tot = { ...cel, fontWeight: 700, borderTop: '1px solid ' + BORDE, paddingTop: '8px' }
    // Lo que había al empezar el rango (lotes previos) se junta en una sola línea
    // "Saldo anterior"; los lotes que entraron DENTRO del rango se muestran uno
    // por uno. Así se ve "solo el ciclo del filtro" + su saldo de arranque.
    const periodo = ls.filter(l => (l.entroP || 0) > 0.0001)
    const anteriores = ls.filter(l => !((l.entroP || 0) > 0.0001))
    const antSaldoIni = anteriores.reduce((a, l) => a + (l.saldoIniP || 0), 0)
    const antCons = anteriores.reduce((a, l) => a + (l.consumioP || 0), 0)
    const antQueda = anteriores.reduce((a, l) => a + l.queda, 0)
    const antCosto = anteriores.reduce((a, l) => a + (l.consumioP || 0) * (l.precio || 0), 0)
    const hayAnterior = antSaldoIni > 0.0001 || antQueda > 0.0001 || antCons > 0.0001
    const tEntro = periodo.reduce((a, l) => a + (l.entroP || 0), 0)
    const tCons = antCons + periodo.reduce((a, l) => a + (l.consumioP || 0), 0)
    const tQueda = antQueda + periodo.reduce((a, l) => a + l.queda, 0)
    const tCosto = antCosto + periodo.reduce((a, l) => a + (l.consumioP || 0) * (l.precio || 0), 0)
    const primerQuedaPer = periodo.findIndex(l => l.queda > 0.0001)
    // Lote representativo del "Saldo anterior" para mostrar su precio y poder
    // corregirlo (o ponerlo si está sin precio). Prioriza el inventario inicial.
    const antCon = anteriores.filter(l => (l.saldoIniP || 0) > 0.0001 || (l.consumioP || 0) > 0.0001 || l.queda > 0.0001)
    const antLote = antCon.find(l => l.inicial) || antCon[0]
    const antPreciosDistintos = new Set(antCon.map(l => l.precio == null ? 's/p' : Number(l.precio).toFixed(6))).size
    // Lo que QUEDA en bodega (por lote, a su precio real) — como en insumos/balanceado.
    const quedaLotes = ls.filter(l => l.queda > 0.0001)
    const tQuedaGal = quedaLotes.reduce((a, l) => a + l.queda, 0)
    const tQuedaVal = quedaLotes.reduce((a, l) => a + l.queda * (l.precio || 0), 0)
    const gtcQueda = esJefe ? '1.6fr 1fr 1fr 1fr' : '1.6fr 1fr'
    return (
      <div style={{ background: '#f8fafc', borderBottom: '0.5px solid #f1f6f9', padding: '13px 16px 16px' }}>
        <div style={{ fontSize: '12.5px', fontWeight: 600, color: NAVY }}>Detalle por lote</div>
        <div style={{ fontSize: '10.5px', color: GRIS, marginBottom: '12px' }}>Lo que queda en bodega, por lote y a su precio real · en galones</div>
        {quedaLotes.length === 0 ? (
          <div style={{ fontSize: '13px', color: GRIS }}>Sin saldo.</div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: gtcQueda, gap: '13px 18px', alignItems: 'baseline' }}>
            <div style={{ ...cab, textAlign: 'left' }}>Lote</div>
            <div style={cab}>Cantidad</div>
            {esJefe && <div style={cab}>Precio</div>}
            {esJefe && <div style={cab}>Valor</div>}
            {quedaLotes.map((L, li) => (
              <Fragment key={'q' + li}>
                <div style={{ fontSize: '12.5px', textAlign: 'left', lineHeight: 1.45 }}>
                  <div style={{ fontWeight: 600 }}>{L.inicial ? 'Inventario inicial' : 'Compra ' + corta(L.fecha)}</div>
                  {L.prov && <div style={{ color: GRIS, fontSize: '11px' }}>{L.prov}</div>}
                  {esJefe && (
                    <button onClick={() => setCorrLote({ tipoId, inicial: !!L.inicial, pedidoId: L.pedidoId, conteoId: L.conteoId, precioActual: L.precio, precio: L.precio != null ? String(L.precio) : "" })}
                      style={{ marginTop: '3px', background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: '11px', color: AZUL }}>
                      {L.inicial && L.precio == null ? 'Poner precio' : 'Corregir precio'}
                    </button>
                  )}
                </div>
                <div style={{ ...cel, fontWeight: 600 }}>{miles(L.queda)}</div>
                {esJefe && <div style={cel}>{L.precio == null ? '—' : precio6(L.precio)}</div>}
                {esJefe && <div style={cel}>{dinero(Number(L.queda) * Number(L.precio || 0))}</div>}
              </Fragment>
            ))}
            <div style={{ ...tot, textAlign: 'left' }}>Total</div>
            <div style={tot}>{miles(tQuedaGal)}</div>
            {esJefe && <div style={tot} />}
            {esJefe && <div style={tot}>{dinero(tQuedaVal)}</div>}
          </div>
        )}
        {(hayAnterior || periodo.length > 0) && (
          <div style={{ marginTop: '14px', borderTop: '1px dashed ' + BORDE, paddingTop: '12px' }}>
            <div style={{ fontSize: '12.5px', fontWeight: 600, color: NAVY }}>Entró en el rango · a qué precio</div>
            <div style={{ fontSize: '10.5px', color: GRIS, marginBottom: '12px' }}>Movimiento del período · se consume del más viejo primero · en galones</div>
            <div style={{ display: 'grid', gridTemplateColumns: G_LOTE, gap: '13px 18px', alignItems: 'baseline' }}>
            <div style={{ ...cab, textAlign: 'left' }}>Lote</div>
            <div style={cab}>Saldo inicio</div>
            <div style={cab}>Entró</div>
            <div style={cab}>Consumió</div>
            <div style={cab}>Queda</div>
            <div style={cab}>Costo consumido</div>
            {hayAnterior && (
              <Fragment>
                <div style={{ fontSize: '12.5px', textAlign: 'left', lineHeight: 1.45 }}>
                  <div style={{ fontWeight: 600 }}>Saldo anterior</div>
                  <div style={{ color: GRIS, fontSize: '11.5px' }}>{
                    !antLote ? 'lo que había al empezar'
                      : antLote.precio == null ? 'sin precio · su costo es $0'
                      : antPreciosDistintos > 1 ? 'varios precios'
                      : precio6(antLote.precio) + ' /gal'
                  }</div>
                  {antQueda > 0.0001 && <div style={{ fontSize: '10px', color: GRIS }}>se gasta primero</div>}
                  {esJefe && antLote && antPreciosDistintos <= 1 && (
                    <button onClick={() => setCorrLote({ tipoId, inicial: !!antLote.inicial, pedidoId: antLote.pedidoId, conteoId: antLote.conteoId, precioActual: antLote.precio, precio: antLote.precio != null ? String(antLote.precio) : "" })}
                      style={{ marginTop: '3px', background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: '11px', color: AZUL }}>
                      {antLote.precio == null ? 'Poner precio' : 'Corregir precio'}
                    </button>
                  )}
                </div>
                <div style={cel}>{miles(antSaldoIni)}</div>
                <div style={{ ...cel, color: '#c3d0db' }}>—</div>
                <div style={{ ...cel, color: antCons ? ROJO : '#c3d0db' }}>{antCons ? '−' + miles(antCons) : '—'}</div>
                <div style={{ ...cel, fontWeight: 600 }}>{miles(antQueda)}</div>
                <div style={cel}>{dinero(antCosto)}</div>
              </Fragment>
            )}
            {periodo.map((L, li) => (
              <Fragment key={li}>
                <div style={{ fontSize: '12.5px', textAlign: 'left', lineHeight: 1.45 }}>
                  <div style={{ fontWeight: 600 }}>{L.inicial ? 'Inventario inicial' : 'Compra ' + corta(L.fecha)}</div>
                  {L.prov && <div style={{ color: GRIS, fontSize: '11px' }}>{L.prov}</div>}
                  <div style={{ color: GRIS, fontSize: '11.5px' }}>{L.precio == null ? 'sin precio' : precio6(L.precio) + ' /gal'}</div>
                  {!hayAnterior && li === primerQuedaPer && L.queda > 0.0001 && <div style={{ fontSize: '10px', color: GRIS }}>se gasta primero</div>}
                  {esJefe && (
                    <button onClick={() => setCorrLote({ tipoId, inicial: !!L.inicial, pedidoId: L.pedidoId, conteoId: L.conteoId, precioActual: L.precio, precio: L.precio != null ? String(L.precio) : "" })}
                      style={{ marginTop: '3px', background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: '11px', color: AZUL }}>
                      {L.inicial && L.precio == null ? 'Poner precio' : 'Corregir precio'}
                    </button>
                  )}
                </div>
                <div style={{ ...cel, color: '#c3d0db' }}>—</div>
                <div style={{ ...cel, color: L.entroP ? VERDE : '#c3d0db' }}>{L.entroP ? '+' + miles(L.entroP) : '—'}</div>
                <div style={{ ...cel, color: L.consumioP ? ROJO : '#c3d0db' }}>{L.consumioP ? '−' + miles(L.consumioP) : '—'}</div>
                <div style={{ ...cel, fontWeight: 600 }}>{miles(L.queda)}</div>
                <div style={cel}>{dinero((L.consumioP || 0) * (L.precio || 0))}</div>
              </Fragment>
            ))}
            <div style={{ ...tot, textAlign: 'left' }}>Total</div>
            <div style={tot}>{miles(antSaldoIni)}</div>
            <div style={tot}>{tEntro ? '+' + miles(tEntro) : '—'}</div>
            <div style={tot}>{tCons ? '−' + miles(tCons) : '—'}</div>
            <div style={tot}>{miles(tQueda)}</div>
            <div style={tot}>{dinero(tCosto)}</div>
            </div>
          </div>
        )}
      </div>
    )
  }

  // ====================== BODEGA ======================
  function BodegaVista() {
    return (
      <>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '14px' }}>
          <Seg valor={vistaBod} onCambio={setVistaBod} opciones={[['hay', 'Cuánto hay'], ['movio', 'Qué se movió']]} />
          <span style={{ marginLeft: 'auto', display: 'flex', gap: '8px', alignItems: 'center' }}>
            {esJefe && <BotonDescargar conRango={false} desde={desde} hasta={hasta} setDesde={() => {}} setHasta={() => {}} onPDF={exportarPDF} onExcel={exportarExcel} />}
            {esJefe && <button onClick={() => setBajaOpen(true)} style={{ background: 'white', color: ROJO, border: '0.5px solid #e7cccb', borderRadius: '9px', padding: '8px 15px', fontFamily: 'inherit', fontSize: '13px', fontWeight: 500, cursor: 'pointer' }}>Dar de baja</button>}
            {esJefe && !soloLectura && !conteo && !primeraVez && (
              <button onClick={() => { setAviso(null); setConteo({ fecha: hoyISO(), valores: {}, soloRevisar: true }) }} style={{ background: 'white', color: NAVY, border: '0.5px solid ' + BORDE, borderRadius: '9px', padding: '8px 15px', fontFamily: 'inherit', fontSize: '13px', fontWeight: 500, cursor: 'pointer' }}>
                Revisar bodega
              </button>
            )}
            {!soloLectura && !conteo && (
              <button onClick={() => setConteo({ fecha: hoyISO(), valores: {} })} style={{ background: AZUL, color: 'white', border: '0.5px solid ' + AZUL, borderRadius: '9px', padding: '8px 15px', fontFamily: 'inherit', fontSize: '13px', fontWeight: 500, cursor: 'pointer' }}>
                {primeraVez ? 'Cargar inventario inicial' : 'Contar la bodega'}
              </button>
            )}
          </span>
        </div>

        {esJefe && bajaOpen && (
          <ModalBajaDsl finca={finca} tipos={saldos.filter(s => Number(s.saldo) > 0.001)}
            precioFifoGal={precioFifoGal}
            onCerrar={() => setBajaOpen(false)}
            onHecho={async m => { setBajaOpen(false); setAviso({ tipo: 'ok', texto: m }); await cargar() }} />
        )}

        {conteo && (
          <Caja estilo={{ marginBottom: '14px' }}>
            {conteo.soloRevisar && (
              <div style={{ padding: '11px 16px', background: '#E6F1FB', color: AZUL, fontSize: '13px', borderBottom: '0.5px solid ' + BORDE }}>
                <b style={{ fontWeight: 600 }}>Solo para revisar:</b> nada de esto se guarda ni queda en el historial. Llena lo que quieras e imprime.
              </div>
            )}
            <div style={{ padding: '14px 16px' }}>
              <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '12px' }}>
                <span style={{ fontSize: '14px', fontWeight: 500 }}>{conteo.soloRevisar ? 'Revisar bodega' : conteo.editId ? (conteo.esInicial ? 'Editar inventario inicial' : 'Editar conteo') : primeraVez ? 'Inventario inicial de diesel' : 'Contar la bodega'}</span>
                <span style={{ fontSize: '12px', color: GRIS }}>Fecha</span>
                <input type="date" value={conteo.fecha} max={hoyISO()} onChange={e => setConteo(c => ({ ...c, fecha: e.target.value }))} style={inp} />
              </div>
              {tipos.map(t => {
                const sist = Number(saldos.find(s => s.tipo_id === t.id)?.saldo || 0)
                const v = conteo.valores[t.id]; const contado = numDec(v || '')
                const dif = v !== undefined && v !== '' ? contado - sist : null
                return (
                  <div key={t.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', padding: '9px 0', borderBottom: '0.5px solid #f1f6f9', fontSize: '14px' }}>
                    <span style={{ fontWeight: 500 }}>{t.nombre} {esJefe && <span style={{ fontSize: '12px', color: GRIS, fontWeight: 400 }}>· el sistema dice {miles(sist)} gal</span>}</span>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      {dif != null && <span style={{ fontSize: '12px', color: Math.abs(dif) < 0.005 ? VERDE : ROJO }}>{Math.abs(dif) < 0.005 ? 'cuadra' : (dif > 0 ? '+' : '−') + miles(Math.abs(dif)) + ' gal'}</span>}
                      <CampoNumero maxDec={2} placeholder="0" value={conteo.valores[t.id] || ''} onChange={val => setConteo(c => ({ ...c, valores: { ...c.valores, [t.id]: val } }))} style={{ ...inp, width: '100px', textAlign: 'right' }} />
                      <span style={{ color: GRIS, fontSize: '13px' }}>gal</span>
                    </span>
                  </div>
                )
              })}
              <div style={{ display: 'flex', gap: '9px', marginTop: '12px' }}>
                {conteo.soloRevisar ? (
                <button onClick={imprimirRevision} style={{ background: AZUL, color: 'white', border: '0.5px solid ' + AZUL, borderRadius: '9px', padding: '9px 15px', fontFamily: 'inherit', fontSize: '13px', fontWeight: 500, cursor: 'pointer' }}>Imprimir</button>
                ) : (
                <button onClick={guardarConteo} disabled={guardando} style={{ background: AZUL, color: 'white', border: '0.5px solid ' + AZUL, borderRadius: '9px', padding: '9px 15px', fontFamily: 'inherit', fontSize: '13px', fontWeight: 500, cursor: guardando ? 'default' : 'pointer', opacity: guardando ? 0.6 : 1 }}>
                  {guardando ? 'Guardando...' : conteo.editId ? 'Guardar cambios' : primeraVez ? 'Cargar inventario' : 'Guardar conteo'}
                </button>
                )}
                <button onClick={() => setConteo(null)} style={{ background: 'white', color: NAVY, border: '0.5px solid ' + BORDE, borderRadius: '9px', padding: '9px 15px', fontFamily: 'inherit', fontSize: '13px', cursor: 'pointer' }}>{conteo.soloRevisar ? 'Cerrar' : 'Cancelar'}</button>
              </div>
            </div>
          </Caja>
        )}

        {vistaBod === 'movio' ? (
          <>
            {/* Qué se movió en el período */}
            <div style={{ fontSize: '13px', fontWeight: 650, margin: '0 0 10px' }}>Qué se movió <span style={{ fontWeight: 400, color: GRIS }}>· {label}</span></div>
            <Caja>
              <Fila cabecera gtc={G_MOV} cols={['Diesel', 'Saldo inicio', 'Ingresos', 'Consumo', 'Saldo final']} der={[false, true, true, true, true]} />
              {tipos.map((t, i) => {
                const m = movDe(t.id)
                const ini = Number(m?.saldo_inicial) || 0, ing = Number(m?.ingresos) || 0
                const con = Number(m?.consumo) || 0, fin = Number(m?.saldo_final) || 0
                const abierto = expandido === t.id
                const nombreCol = esJefe ? (
                  <span onClick={() => setExpandido(abierto ? null : t.id)} style={{ cursor: 'pointer', userSelect: 'none' }}>
                    <span style={{ color: '#aab8c6', fontSize: '11px', marginRight: '7px' }}>{abierto ? '▾' : '▸'}</span>
                    <b style={{ fontWeight: 500 }}>{t.nombre}</b>
                  </span>
                ) : <b style={{ fontWeight: 500 }}>{t.nombre}</b>
                // Flechitas de desglose fecha por fecha en Ingresos / Consumo.
                const eList = entroDet[t.id] || [], cList = aplicoDet[t.id] || []
                const openE = !!movAbierto[t.id + '|e'] && eList.length > 0
                const openC = !!movAbierto[t.id + '|c'] && cList.length > 0
                const flecha = color => ({ border: 'none', background: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: '13px', color, fontVariantNumeric: 'tabular-nums' })
                return (
                  <div key={t.id}>
                    <Fila gtc={G_MOV} cebra={i % 2 === 1} der={[false, true, true, true, true]} cols={[
                      nombreCol,
                      <span style={{ color: GRIS }}>{miles(ini)}</span>,
                      ing ? (eList.length > 0
                        ? <button onClick={() => setMovAbierto(x => ({ ...x, [t.id + '|e']: !x[t.id + '|e'] }))} style={flecha(VERDE)}>+{miles(ing)} <span style={{ color: AZUL, fontSize: '9px' }}>{openE ? '▾' : '▸'}</span></button>
                        : <span style={{ color: VERDE }}>+{miles(ing)}</span>) : <span style={{ color: '#c3d0db' }}>—</span>,
                      con ? (cList.length > 0
                        ? <button onClick={() => setMovAbierto(x => ({ ...x, [t.id + '|c']: !x[t.id + '|c'] }))} style={flecha(ROJO)}>−{miles(con)} <span style={{ color: AZUL, fontSize: '9px' }}>{openC ? '▾' : '▸'}</span></button>
                        : <span style={{ color: ROJO }}>−{miles(con)}</span>) : <span style={{ color: '#c3d0db' }}>—</span>,
                      <span style={{ fontWeight: 500, color: fin < 0 ? ROJO : NAVY }}>{miles(fin)}</span>,
                    ]} />
                    {(openE || openC) && (
                      <Fila gtc={G_MOV} der={[false, true, true, true, true]} cols={[
                        <span />, <span />,
                        openE ? listaMov(eList, '+', VERDE) : <span />,
                        openC ? listaMov(cList, '−', ROJO) : <span />,
                        <span />,
                      ]} />
                    )}
                    {esJefe && abierto && DetalleLote({ tipoId: t.id })}
                  </div>
                )
              })}
            </Caja>
          </>
        ) : (
          <>
            {/* Lo que hay */}
            <div style={{ fontSize: '13px', fontWeight: 650, margin: '0 0 10px' }}>Lo que hay en bodega</div>
            <Caja>
              {esJefe ? (
                <>
                  <Fila cabecera gtc={G_HAY_J} cols={['Diesel', 'Saldo (gal)', 'Precio/gal · desde', 'Valor']} der={[false, true, true, true]} />
                  {saldos.map((s, i) => {
                    const p = precios[s.tipo_id]
                    const abierto = expandido === s.tipo_id
                    return (
                      <div key={s.tipo_id}>
                        <Fila gtc={G_HAY_J} cebra={i % 2 === 1} der={[false, true, true, true]} cols={[
                          <span onClick={() => setExpandido(abierto ? null : s.tipo_id)} style={{ cursor: 'pointer', userSelect: 'none' }}>
                            <span style={{ color: '#aab8c6', fontSize: '11px', marginRight: '7px' }}>{abierto ? '▾' : '▸'}</span>
                            <b style={{ fontWeight: 600 }}>{s.tipo}</b>
                          </span>,
                          <span style={{ fontWeight: 600, color: Number(s.saldo) < 0 ? ROJO : NAVY }}>{miles(Number(s.saldo))}</span>,
                          p ? <span>{precio6(p.precio)}{p.desde && <span style={{ display: 'block', fontSize: '11px', color: GRIS }}>desde {corta(p.desde)}</span>}</span> : <span style={{ color: GRIS }}>Sin precio</span>,
                          <span style={{ fontWeight: 600 }}>{dinero(valorFifoDe(s.tipo_id))}</span>,
                        ]} />
                        {abierto && DetalleQueda({ tipoId: s.tipo_id })}
                      </div>
                    )
                  })}
                </>
              ) : (
                <>
                  <Fila cabecera gtc={G_HAY} cols={['Diesel', 'Saldo (gal)']} der={[false, true]} />
                  {saldos.map((s, i) => (
                    <Fila key={s.tipo_id} gtc={G_HAY} cebra={i % 2 === 1} der={[false, true]} cols={[
                      <b style={{ fontWeight: 600 }}>{s.tipo}</b>,
                      <span style={{ fontWeight: 600, color: Number(s.saldo) < 0 ? ROJO : NAVY }}>{miles(Number(s.saldo))}</span>,
                    ]} />
                  ))}
                </>
              )}
            </Caja>
          </>
        )}

        <TarjetaBajas esJefe={esJefe} rows={bajas.map(b => {
          const s = saldos.find(x => x.tipo_id === b.tipo_id)
          const cant = Math.abs(Number(b.cantidad) || 0)
          const lotes = bajasLotes[b.id]
          const perdido = lotes && lotes.length ? lotes.reduce((t, l) => t + l.precio * l.qty, 0) : cant * (Number(b.precio_unitario) || 0)
          return { id: b.id, fecha: b.fecha, item: nombreTipo(b.tipo_id), cantTxt: `${miles(cant)} gal`, unidad: 'gal',
            motivo: b.motivo || 'Otro', autor: b.autor, lotes,
            perdido, quedaTxt: s ? `${miles(s.saldo)} gal` : '—' }
        })} />

        {/* Conteos anteriores · se mantiene en ambas vistas (Cuánto hay / Qué se movió) */}
        <div style={{ fontSize: '15px', fontWeight: 500, margin: '22px 0 12px' }}>Conteos anteriores</div>
        {cortes.length > 0 && !cortes.every(c => c.esInicial) && (
          <div style={{ fontSize: '11.5px', color: GRIS, margin: '-6px 0 10px', lineHeight: 1.5 }}>
            El saldo se lleva por <b style={{ fontWeight: 600, color: NAVY }}>ingresos − consumo</b> (el cálculo). El conteo es una <b style={{ fontWeight: 600 }}>verificación</b>: NO ajusta el saldo. Si dice "faltó" o "sobró", revisa — suele faltar registrar un consumo (o hubo una pérdida real).
          </div>
        )}
            {cortes.length === 0 ? (
              <Caja><div style={{ padding: '18px', textAlign: 'center', color: GRIS, fontSize: '13px' }}>Todavía no hay conteos.</div></Caja>
            ) : cortes.map((c, idx) => {
              const abierto = !!cortesAbiertos[c.id]
              const autor = nombresU[c.creadoPor]
              const nFalt = c.esInicial ? 0 : c.lineas.filter(l => l.dif < -0.005).length
              const nSobr = c.esInicial ? 0 : c.lineas.filter(l => l.dif > 0.005).length
              const nTipo = c.lineas.length
              const hastaTxt = idx === 0 ? 'hoy' : corta(sumarDias(cortes[idx - 1].fecha, -1))
              return (
                <div key={c.id} style={{ background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '12px', marginBottom: '14px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', padding: '14px 16px' }}>
                    <button onClick={() => setCortesAbiertos(a => ({ ...a, [c.id]: !abierto }))}
                      style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left', flex: 1, minWidth: '240px' }}>
                      <div style={{ fontSize: '14.5px', fontWeight: 700, color: NAVY }}>
                        <span style={{ color: GRIS, marginRight: '8px', fontSize: '12px' }}>{abierto ? '▾' : '▸'}</span>
                        Conteo del {corta(c.fecha)}
                        <span style={{ fontSize: '10px', fontWeight: 700, borderRadius: '20px', padding: '2px 9px', marginLeft: '8px',
                          background: idx === 0 ? '#E6F1FB' : '#eef2f6', color: idx === 0 ? AZUL : GRIS }}>
                          {idx === 0 ? 'Corte actual' : c.esInicial ? 'Inventario inicial' : 'Corte anterior'}</span>
                      </div>
                      <div style={{ color: GRIS, fontSize: '11.5px', marginTop: '3px', marginLeft: '20px' }}>
                        {idx === 0 ? 'Desde este conteo hasta hoy' : `${corta(c.fecha)} → ${hastaTxt}`}
                        {autor ? ` · contó ${autor}` : ''} · {nTipo} {nTipo === 1 ? 'tipo' : 'tipos'} · {c.esInicial
                          ? <span style={{ color: GRIS }}>inventario inicial</span>
                          : (nFalt + nSobr) === 0
                            ? <span style={{ color: VERDE }}>todo cuadró</span>
                            : <>
                                {nFalt > 0 && <b style={{ color: ROJO }}>{nFalt} {nFalt === 1 ? 'faltante' : 'faltantes'}</b>}
                                {nFalt > 0 && nSobr > 0 && ' · '}
                                {nSobr > 0 && <b style={{ color: AMBAR }}>{nSobr} {nSobr === 1 ? 'sobrante' : 'sobrantes'}</b>}
                              </>}
                      </div>
                    </button>
                    <div style={{ display: 'flex', gap: '7px' }}>
                      <button onClick={() => imprimirCorte(c)}
                        style={{ padding: '6px 12px', fontSize: '12px', fontFamily: 'inherit', border: '0.5px solid ' + AZUL, borderRadius: '8px', background: AZUL, color: '#fff', cursor: 'pointer' }}>Imprimir</button>
                      {esJefe && !soloLectura && <>
                        <button onClick={() => editarCorte(c)} style={{ padding: '6px 12px', fontSize: '12px', fontFamily: 'inherit', border: '0.5px solid ' + BORDE, borderRadius: '8px', background: 'white', color: NAVY, cursor: 'pointer' }}>Editar</button>
                        <button onClick={() => borrarCorte(c)} style={{ padding: '6px 12px', fontSize: '12px', fontFamily: 'inherit', border: '0.5px solid #e7cccb', borderRadius: '8px', background: 'white', color: ROJO, cursor: 'pointer' }}>Borrar</button>
                      </>}
                    </div>
                  </div>
                  {abierto && (
                    <>
                      <Fila cabecera gtc={G_CORTE2} cols={['Diesel', 'Sistema', 'Contó', 'Diferencia']} der={[false, true, true, true]} />
                      {c.lineas.map(l => (
                        <Fila key={l.tipo_id} gtc={G_CORTE2} der={[false, true, true, true]} cols={[
                          nombreTipo(l.tipo_id),
                          c.esInicial ? <span style={{ color: '#c3d0db' }}>—</span> : <span style={{ color: GRIS }}>{miles(l.sistema)}</span>,
                          <span style={{ fontWeight: 500 }}>{miles(l.contado)}</span>,
                          c.esInicial ? <span style={{ color: VERDE }}>Inicial</span>
                            : <span style={{ color: Math.abs(l.dif) < 0.005 ? VERDE : l.dif < 0 ? ROJO : AMBAR }}>{Math.abs(l.dif) < 0.005 ? 'Cuadró' : (l.dif < 0 ? 'Faltó ' : 'Sobró ') + miles(Math.abs(l.dif))}</span>,
                        ]} />
                      ))}
                    </>
                  )}
                </div>
              )
            })}
      </>
    )
  }
}

const GRES = '2fr 1fr 1fr'
const GRES_J = '1.6fr 0.9fr 0.9fr 1.05fr 1.05fr'
const G_HAY = '2fr 1fr'
const G_HAY_J = '1.6fr 1fr 1.2fr 1fr'
const G_CORTE2 = '2fr 1fr 1fr 1.2fr'
const MOTIVOS_BAJA_DSL = ['Robo', 'Merma', 'Daño', 'Otro']

// Modal "Dar de baja" de diesel: pérdida (robo/merma) de uno o varios tipos
// como ajuste NEGATIVO en ajuste_diesel (baja el saldo) + $ FIFO por galón.
function ModalBajaDsl({ finca, tipos, precioFifoGal, onCerrar, onHecho }) {
  const [filas, setFilas] = useState([{ item: '', cant: '' }])
  const [motivo, setMotivo] = useState('Robo')
  const [fecha, setFecha] = useState(hoyISO())
  const [guardando, setGuardando] = useState(false)
  const [err, setErr] = useState('')
  const itemDe = id => tipos.find(x => x.tipo_id === id)
  const setFila = (i, patch) => setFilas(fs => fs.map((f, k) => k === i ? { ...f, ...patch } : f))
  const addFila = () => setFilas(fs => [...fs, { item: '', cant: '' }])
  const rmFila = i => setFilas(fs => fs.length > 1 ? fs.filter((_, k) => k !== i) : fs)
  const perdidaDe = f => { const n = numDec(f.cant); return (f.item && n > 0) ? n * precioFifoGal(f.item) : 0 }
  const total = filas.reduce((t, f) => t + perdidaDe(f), 0)
  async function guardar() {
    setErr('')
    const validas = filas.filter(f => f.item && numDec(f.cant) > 0)
    if (!validas.length) { setErr('Agrega al menos un tipo con galones.'); return }
    for (const f of validas) { const p = itemDe(f.item), n = numDec(f.cant); if (p && n > Number(p.saldo) + 0.001) { setErr(`${p.tipo}: solo hay ${miles(p.saldo)} gal.`); return } }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) { setErr('Pon la fecha.'); return }
    setGuardando(true)
    const rows = validas.map(f => ({ finca_id: finca.id, fecha, tipo_id: f.item, cantidad: -numDec(f.cant), motivo, precio_unitario: precioFifoGal(f.item) }))
    const { error } = await supabase.schema('produccion').from('ajuste_diesel').insert(rows)
    setGuardando(false)
    if (error) { setErr(error.message); return }
    onHecho(`Baja: ${rows.length} ${rows.length === 1 ? 'tipo' : 'tipos'} · ${motivo} · ${dinero(total)}`)
  }
  const inp = { padding: '8px 11px', fontSize: '13px', fontFamily: 'inherit', border: '0.5px solid #dce6ef', borderRadius: '9px', boxSizing: 'border-box', background: 'white' }
  const btn = { padding: '9px 15px', fontSize: '13px', fontFamily: 'inherit', fontWeight: 500, border: '0.5px solid #dce6ef', borderRadius: '9px', background: 'white', color: NAVY, cursor: 'pointer' }
  const lnk = { background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontFamily: 'inherit', fontSize: '12.5px', color: AZUL, fontWeight: 500 }
  const lbl = { fontSize: '12px', color: GRIS, marginBottom: '4px', display: 'block' }
  return (
    <div onClick={onCerrar} style={{ position: 'fixed', inset: 0, background: 'rgba(2,40,71,.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60, padding: '16px' }}>
      <div onClick={e => e.stopPropagation()} style={{ background: 'white', borderRadius: '14px', padding: '20px 22px', width: '540px', maxWidth: '100%', maxHeight: '90vh', overflow: 'auto', boxShadow: '0 20px 50px rgba(2,40,71,.28)' }}>
        <div style={{ fontSize: '16px', fontWeight: 600, color: NAVY }}>Dar de baja</div>
        <div style={{ fontSize: '12px', color: GRIS, margin: '3px 0 16px' }}>Registra una pérdida de diesel (robo, merma). Baja el saldo y se costea FIFO.</div>
        <div style={{ display: 'flex', gap: '12px', marginBottom: '14px' }}>
          <div style={{ flex: 1 }}>
            <label style={lbl}>Motivo</label>
            <select value={motivo} onChange={e => setMotivo(e.target.value)} style={{ ...inp, width: '100%' }}>
              {MOTIVOS_BAJA_DSL.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
          <div style={{ flex: 1 }}>
            <label style={lbl}>Fecha</label>
            <input type="date" value={fecha} max={hoyISO()} onChange={e => setFecha(e.target.value)} style={{ ...inp, width: '100%' }} />
          </div>
        </div>
        <label style={lbl}>Diesel</label>
        {filas.map((f, i) => {
          const usados = new Set(filas.map((x, k) => k !== i ? x.item : null).filter(Boolean))
          const per = perdidaDe(f)
          return (
            <div key={i} style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '8px' }}>
              <select value={f.item} onChange={e => setFila(i, { item: e.target.value })} style={{ ...inp, flex: 2, minWidth: 0 }}>
                <option value="">Elegir tipo…</option>
                {tipos.filter(x => !usados.has(x.tipo_id)).map(x => <option key={x.tipo_id} value={x.tipo_id}>{x.tipo} ({miles(x.saldo)} gal)</option>)}
              </select>
              <CampoNumero maxDec={2} value={f.cant} onChange={v => setFila(i, { cant: v })} placeholder="gal" style={{ ...inp, width: '90px', textAlign: 'right' }} />
              <span style={{ width: '92px', textAlign: 'right', fontSize: '12.5px', color: per > 0 ? ROJO : '#c3d0db', fontVariantNumeric: 'tabular-nums' }}>{per > 0 ? dinero(per) : '—'}</span>
              <button onClick={() => rmFila(i)} disabled={filas.length === 1} style={{ ...lnk, color: filas.length === 1 ? '#c3d0db' : ROJO, fontSize: '16px', width: '20px' }}>✕</button>
            </div>
          )
        })}
        <button onClick={addFila} style={{ ...lnk, marginTop: '2px' }}>+ Agregar otro tipo</button>
        <div style={{ background: '#FBEAEA', border: '1px solid #e7cccb', borderRadius: '10px', padding: '11px 14px', fontSize: '14px', color: ROJO, margin: '16px 0 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>Total de la pérdida</span><b>{dinero(total)}</b>
        </div>
        {err && <div style={{ color: ROJO, fontSize: '12.5px', marginBottom: '10px' }}>{err}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '9px' }}>
          <button onClick={onCerrar} style={{ ...btn }}>Cancelar</button>
          <button onClick={guardar} disabled={guardando} style={{ ...btn, background: ROJO, color: 'white', borderColor: ROJO, opacity: guardando ? 0.6 : 1 }}>{guardando ? 'Guardando…' : 'Dar de baja'}</button>
        </div>
      </div>
    </div>
  )
}
const G_MOV = '1.6fr 1fr 1fr 1fr 1fr'
const G_LOTE = '1.8fr 1fr 1fr 1fr 1fr 1.3fr'

const inp = { padding: '9px 11px', fontSize: '13px', fontFamily: 'inherit', border: '0.5px solid ' + BORDE, borderRadius: '9px', background: 'white', color: NAVY }
const btnOk = { fontSize: '12px', padding: '6px 12px', borderRadius: '8px', border: '0.5px solid #3B6D11', background: '#EAF3DE', color: '#27500A', fontFamily: 'inherit', cursor: 'pointer' }
const btnNo = { fontSize: '12px', padding: '6px 12px', borderRadius: '8px', border: '0.5px solid ' + BORDE, background: 'white', color: GRIS, fontFamily: 'inherit', cursor: 'pointer' }
const btnGhost = { fontSize: '12px', padding: '5px 10px', borderRadius: '8px', border: '0.5px solid ' + BORDE, background: 'white', color: GRIS, fontFamily: 'inherit', cursor: 'pointer' }
const btnDel = { fontSize: '12px', padding: '5px 10px', borderRadius: '8px', border: '0.5px solid #e8c9c9', background: 'white', color: ROJO, fontFamily: 'inherit', cursor: 'pointer' }
const btnLink = { fontSize: '12px', border: 'none', background: 'none', color: AZUL, cursor: 'pointer', fontFamily: 'inherit', padding: 0 }

function Caja({ children, estilo }) {
  return <div style={{ background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '12px', overflow: 'hidden', ...estilo }}>{children}</div>
}
function Campo({ label, children }) {
  return <div><label style={{ display: 'block', fontSize: '11px', color: GRIS, margin: '0 0 5px' }}>{label}</label>{children}</div>
}
function Btn({ children, onClick, primario }) {
  return (
    <button onClick={onClick} style={{ background: primario ? AZUL : 'white', color: primario ? 'white' : NAVY, border: '0.5px solid ' + (primario ? AZUL : BORDE), borderRadius: '9px', padding: '9px 15px', fontFamily: 'inherit', fontSize: '13px', fontWeight: primario ? 500 : 400, cursor: 'pointer' }}>{children}</button>
  )
}
function Fila({ cols, der = [], cabecera, gtc, cebra }) {
  const auto = cols.length === 2 ? '1.6fr 1fr' : cols.length === 3 ? '1.4fr 1fr 1fr' : '1.4fr 1fr 1fr 1fr 1fr'
  return (
    <div style={{ display: 'grid', gridTemplateColumns: gtc || auto, gap: '10px', padding: cabecera ? '11px 16px' : '13px 16px',
                  borderBottom: '0.5px solid ' + (cabecera ? BORDE : '#f1f6f9'), background: cabecera ? '#f6f9fb' : (cebra ? '#fbfcfe' : 'white'),
                  fontSize: cabecera ? '12px' : '14px', color: cabecera ? GRIS : NAVY, alignItems: 'center' }}>
      {cols.map((c, i) => <span key={i} style={{ textAlign: der[i] ? 'right' : 'left', fontVariantNumeric: der[i] ? 'tabular-nums' : 'normal' }}>{c}</span>)}
    </div>
  )
}
