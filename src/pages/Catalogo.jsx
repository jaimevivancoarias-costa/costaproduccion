import { useState, useEffect, useCallback, useRef, Fragment } from 'react'
import { supabase } from '../lib/supabase'
import { hoyISO, corta, numDec, dinero, dineroExacto } from '../lib/fechas'
import CatalogoDiesel from './CatalogoDiesel'
import CampoNumero from '../components/CampoNumero'

// Catálogo · maestro de productos + detalle por finca.
//
// Lista todos los insumos/balanceados (compartidos). Cada uno se expande
// y muestra, por finca: cómo entra (presentación), en qué se cuenta
// (unidad) y el precio, con su historial (ícono de reloj).
//
// Jefe global: crea/edita/quita productos y define presentación y unidad
// por finca. Precio: jefe (todas sus fincas) y contadora (las suyas).

const NAVY = '#022847', AZUL = '#0D6CB0', BORDE = '#dce6ef', GRIS = '#7d8fa0', ROJO = '#8A2F2E', VERDE = '#0F6E56', AMBAR = '#9a6a12'
const UNIDAD = { sacos: 'Sacos', litros: 'L', ml: 'mL', cl: 'cL', m3: 'm³', gal: 'gal', floz: 'fl oz',
                 gramos: 'g', mg: 'mg', kg: 'kg', t: 't', libras: 'lb', unidad: 'unidad' }
const UNIDADES = ['sacos', 'litros', 'ml', 'gramos', 'libras', 'kg', 'unidad']
// Unidades de aplicación (se cuenta/consume), por familia. Sacos NO va aquí: eso es presentación.
const UNIDADES_APP = ['mg', 'gramos', 'kg', 't', 'libras', 'ml', 'cl', 'litros', 'm3', 'gal', 'floz', 'unidad']
const U_POR = { mg: 0.001, gramos: 1, kg: 1000, t: 1000000, libras: 453.592,
                ml: 1, cl: 10, litros: 1000, m3: 1000000, gal: 3785.41, floz: 29.5735, unidad: 1, sacos: 1 }
const U_FAMILIA = u => ['mg', 'gramos', 'kg', 't', 'libras'].includes(u) ? 'masa'
                     : ['ml', 'cl', 'litros', 'm3', 'gal', 'floz'].includes(u) ? 'liquido' : 'conteo'
const U_LABEL = { mg: 'Miligramos (mg)', gramos: 'Gramos (g)', kg: 'Kilos (kg)', t: 'Toneladas (t)', libras: 'Libras (lb)',
                  ml: 'Mililitros (mL)', cl: 'Centilitros (cL)', litros: 'Litros (L)', m3: 'Metros cúbicos (m³)',
                  gal: 'Galones (gal)', floz: 'Onzas líquidas (fl oz)', unidad: 'Unidades' }
// ¿El par contenido/aplicación cruza masa<->líquido? (necesita densidad)
const cruzaFamilia = (uCont, uApp) => {
  const a = U_FAMILIA(uCont), b = U_FAMILIA(uApp)
  return a !== b && a !== 'conteo' && b !== 'conteo'
}
// Densidad interna (kg/L = g/mL) a partir del ratio que escribe el jefe:
// r = cuántas uApp hay en 1 uCont. Sirve para cualquier par masa/líquido.
const densInterna = (r, uCont, uApp) => {
  if (!(r > 0)) return null
  return U_FAMILIA(uCont) === 'masa'
    ? U_POR[uCont] / (r * U_POR[uApp])       // 1 uCont(g) = r·uApp(mL)  -> g/mL
    : (r * U_POR[uApp]) / U_POR[uCont]       // 1 uCont(mL) = r·uApp(g)  -> g/mL
}
// Ratio para mostrar (uApp por 1 uCont) desde la densidad guardada.
const rDesdeDens = (d, uCont, uApp) => {
  if (!(d > 0)) return null
  return U_FAMILIA(uCont) === 'masa'
    ? U_POR[uCont] / (d * U_POR[uApp])
    : (d * U_POR[uCont]) / U_POR[uApp]
}
// Factor: cuánto trae 1 presentación, expresado en la unidad de aplicación.
// densidad (kg/L) solo se usa cuando el par cruza masa<->líquido.
const factorDe = (contenido, uCont, uApp, densidad) => {
  const c = numDec(String(contenido))
  if (!(c > 0)) return null
  const fc = U_FAMILIA(uCont), fa = U_FAMILIA(uApp)
  if (fc === fa) return c * (U_POR[uCont] / U_POR[uApp])
  if (fc === 'conteo' || fa === 'conteo') return null
  const d = Number(densidad)
  if (!(d > 0)) return null
  let base = c * U_POR[uCont]                 // g si masa, mL si líquido
  base = fc === 'masa' ? base / d : base * d  // -> mL o -> g
  return base / U_POR[uApp]
}
const PLAZOS = [0, 30, 60, 90, 120]
const PLAZO_LBL = { 0: 'Contado', 30: '30 días', 60: '60 días', 90: '90 días', 120: '120 días' }
const k = (a, b) => a + '|' + b
const sumarDias = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10) }

export default function Catalogo({ esJefe, esJefeGlobal, fincas, tabInicial }) {
  const [tab, setTab] = useState(tabInicial === 'balanceados' ? 'balanceados' : 'insumos')
  const [insumos, setInsumos] = useState([])
  const [productos, setProductos] = useState([])
  const [over, setOver] = useState({})        // insumo_id|finca_id -> {unidad, unidad_compra, factor}
  const [overB, setOverB] = useState({})      // producto_id|finca_id -> {stock_minimo, stock_objetivo}
  const [editMinB, setEditMinB] = useState(null)  // clave en edición de mínimo/objetivo (balanceado)
  const [preIns, setPreIns] = useState({})     // insumo_id|finca_id -> [rows precio]
  const [preInsGen, setPreInsGen] = useState({}) // insumo_id -> {plazo: precio general vigente}
  const [preBal, setPreBal] = useState({})     // producto_id|finca_id -> [rows precio]
  const [preBalGen, setPreBalGen] = useState({}) // producto_id -> {plazo: precio general vigente}
  const [plz, setPlz] = useState({})           // prod|finca -> {plazo, vigente_desde} vigente
  const [editPz, setEditPz] = useState(null)   // clave de plazo en edición
  const [solIns, setSolIns] = useState([])
  const [solBal, setSolBal] = useState([])
  const [cargando, setCargando] = useState(true)
  const [aviso, setAviso] = useState(null)
  const [abierto, setAbierto] = useState(null)     // producto expandido
  const [hist, setHist] = useState(null)           // clave de historial abierto
  const [histRows, setHistRows] = useState([])     // filas del historial (se traen al abrir)

  // Trae el historial completo de precios de un producto/finca solo cuando
  // se abre el reloj (para no cargar miles de filas viejas al inicio).
  async function abrirHist(prodId, fincaId, claveP) {
    if (hist === claveP) { setHist(null); return }
    setEditP(null); setHist(claveP); setHistRows([])
    const tabla = tab === 'insumos' ? 'precio_insumo' : 'precio_producto'
    const colId = tab === 'insumos' ? 'insumo_id' : 'producto_id'
    const { data } = await supabase.schema('produccion').from(tabla)
      .select('*').eq(colId, prodId).eq('finca_id', fincaId)
    setHistRows(data || [])
  }
  const [editP, setEditP] = useState(null)         // clave de precio en edición
  const [editU, setEditU] = useState(null)         // clave de unidad en edición
  const [nuevo, setNuevo] = useState(false)
  const [editProd, setEditProd] = useState(null)   // id de producto en edición (nombre)
  const [editConfig, setEditConfig] = useState(null)  // id de insumo en "Configurar todo de una"
  const [presentaciones, setPresentaciones] = useState([])
  const [busqCat, setBusqCat] = useState('')   // filtro por nombre en el catálogo
  const [catFiltro, setCatFiltro] = useState('') // filtro por categoría (insumos): '' = todas, 'SIN' = sin categoría
  const [busqFoco, setBusqFoco] = useState(false)  // muestra la lista desplegable al escribir
  const [recostModal, setRecostModal] = useState(null)  // { prodId, nombre, esIns, fincas:[{id,nombre,consumos}] }
  const [recostChoice, setRecostChoice] = useState({})  // fincaId -> 'recostear' | 'mantener'
  const [aplicandoRecost, setAplicandoRecost] = useState(false)

  const fincaIds = (fincas || []).map(f => f.id)

  const cargar = useCallback(async () => {
    setCargando(true); setAviso(null)
    const fIds = fincaIds.length ? fincaIds : ['00000000-0000-0000-0000-000000000000']
    // Trae TODOS los precios vigentes por tandas de 1000 (PostgREST corta en
    // 1000 por consulta; sin esto, insumos con muchas fincas no cargaban).
    const allVigente = async (tabla, cols) => {
      const out = []; const size = 1000
      for (let from = 0; ; from += size) {
        const { data, error } = await supabase.schema('produccion').from(tabla)
          .select(cols).is('vigente_hasta', null).in('finca_id', fIds).range(from, from + size - 1)
        if (error || !data) break
        out.push(...data)
        if (data.length < size) break
      }
      return { data: out }
    }
    const [{ data: ins }, { data: prod }, { data: ov }, { data: pi }, { data: pb }, { data: si }, { data: sb }, { data: pres }] = await Promise.all([
      supabase.schema('produccion').from('insumo').select('id, nombre, unidad, unidad_compra, factor, proveedor, densidad, categoria_presupuesto').eq('activo', true).order('nombre'),
      supabase.schema('produccion').from('producto').select('id, nombre, nombre_corto, marca, proveedor').eq('activo', true).order('nombre'),
      supabase.schema('produccion').from('insumo_finca').select('insumo_id, finca_id, unidad, unidad_compra, factor, contenido, unidad_contenido, stock_minimo, stock_objetivo').in('finca_id', fincaIds.length ? fincaIds : ['00000000-0000-0000-0000-000000000000']),
      allVigente('precio_insumo', 'id, insumo_id, finca_id, precio_unitario, plazo, vigente_desde, vigente_hasta'),
      allVigente('precio_producto', 'id, producto_id, finca_id, precio_saco, plazo, vigente_desde, vigente_hasta'),
      esJefeGlobal ? supabase.schema('produccion').from('solicitud_correccion').select('id, valor_propuesto, finca:finca_id (nombre)').eq('tabla', 'nuevo_insumo').eq('estado', 'pendiente') : Promise.resolve({ data: [] }),
      esJefeGlobal ? supabase.schema('produccion').from('solicitud_correccion').select('id, valor_propuesto, finca:finca_id (nombre)').eq('tabla', 'nuevo_producto').eq('estado', 'pendiente') : Promise.resolve({ data: [] }),
      supabase.schema('produccion').from('presentacion').select('nombre').eq('activo', true).order('nombre'),
    ])
    setPresentaciones((pres || []).map(x => x.nombre))
    // Precios generales (finca nula) vigentes, por plazo, como respaldo.
    const [{ data: pg }, { data: pgb }] = await Promise.all([
      supabase.schema('produccion').from('precio_insumo')
        .select('insumo_id, precio_unitario, plazo').is('finca_id', null).is('vigente_hasta', null),
      supabase.schema('produccion').from('precio_producto')
        .select('producto_id, precio_saco, plazo').is('finca_id', null).is('vigente_hasta', null),
    ])
    const pig2 = {}; (pg || []).forEach(x => { (pig2[x.insumo_id] = pig2[x.insumo_id] || {})[x.plazo] = Number(x.precio_unitario) })
    setPreInsGen(pig2)
    const pbg2 = {}; (pgb || []).forEach(x => { (pbg2[x.producto_id] = pbg2[x.producto_id] || {})[x.plazo] = Number(x.precio_saco) })
    setPreBalGen(pbg2)
    // Plazo de compra vigente por producto y finca.
    const tablaPz = tab === 'insumos' ? 'plazo_insumo' : 'plazo_producto'
    const colPz = tab === 'insumos' ? 'insumo_id' : 'producto_id'
    const { data: pz } = await supabase.schema('produccion').from(tablaPz)
      .select(`${colPz}, finca_id, plazo, vigente_desde`).is('vigente_hasta', null)
      .in('finca_id', fincaIds.length ? fincaIds : ['00000000-0000-0000-0000-000000000000'])
    const pzm = {}; (pz || []).forEach(x => { pzm[k(x[colPz], x.finca_id)] = { plazo: Number(x.plazo), vigente_desde: x.vigente_desde } })
    setPlz(pzm)
    setInsumos(ins || []); setProductos(prod || [])
    const om = {}; (ov || []).forEach(x => { om[k(x.insumo_id, x.finca_id)] = x }); setOver(om)
    const pim = {}
    ;(pi || []).forEach(x => { if (x.finca_id) { (pim[k(x.insumo_id, x.finca_id)] = pim[k(x.insumo_id, x.finca_id)] || []).push(x) } })
    setPreIns(pim)
    const pbm = {}; (pb || []).forEach(x => { (pbm[k(x.producto_id, x.finca_id)] = pbm[k(x.producto_id, x.finca_id)] || []).push(x) }); setPreBal(pbm)
    setSolIns(si || []); setSolBal(sb || [])
    // Mínimo/objetivo por producto/finca (balanceado). Si la tabla aún no
    // existe (falta correr su SQL), no rompemos el catálogo.
    try {
      const { data: ovb, error: eovb } = await supabase.schema('produccion').from('producto_finca')
        .select('producto_id, finca_id, stock_minimo, stock_objetivo')
        .in('finca_id', fincaIds.length ? fincaIds : ['00000000-0000-0000-0000-000000000000'])
      if (!eovb) { const obm = {}; (ovb || []).forEach(x => { obm[k(x.producto_id, x.finca_id)] = x }); setOverB(obm) }
    } catch { /* tabla producto_finca aún no creada */ }
    setCargando(false)
  }, [esJefeGlobal, tab, JSON.stringify(fincaIds)])
  useEffect(() => { cargar() }, [cargar])

  // Vigente para un plazo dado (uno por plazo puede estar abierto).
  const vigente = (map, prodId, fincaId, plazo = 0) => (map[k(prodId, fincaId)] || []).find(x => x.vigente_hasta == null && Number(x.plazo) === plazo)
  const historial = (map, prodId, fincaId, plazo = 0) => (map[k(prodId, fincaId)] || []).filter(x => Number(x.plazo) === plazo).slice().sort((a, b) => (a.vigente_desde < b.vigente_desde ? 1 : -1))

  async function resolver(sol, aprobar) {
    const { error } = await supabase.schema('produccion').rpc('fn_resolver_correccion', { p_id: sol.id, p_aprobar: aprobar })
    if (error) { setAviso({ tipo: 'error', texto: 'No se pudo resolver. ' + error.message }); return }
    setAviso({ tipo: 'ok', texto: aprobar ? 'Agregado al catálogo.' : 'Pedido rechazado.' }); await cargar()
  }

  // Guardar precios por plazo para una o varias fincas.
  // valores: { plazo: numeroDigitado } en la unidad `entrada` ('conteo'|'compra').
  // Para insumos, si entrada='compra' se convierte a precio por unidad de conteo (÷ factor de la finca).
  async function guardarPrecio({ tabla, col, prodCol, prodId, fincaIds, valores, entrada, desde, factorBase }) {
    const plazosConValor = PLAZOS.filter(pz => valores[pz] != null && valores[pz] > 0)
    if (!plazosConValor.length) { setAviso({ tipo: 'error', texto: 'Pon al menos un precio.' }); return }
    for (const fid of fincaIds) {
      const factor = tabla === 'precio_insumo' ? (Number(over[k(prodId, fid)]?.factor) || factorBase || 1) : 1
      for (const pz of plazosConValor) {
        const bruto = valores[pz]
        const guardado = (tabla === 'precio_insumo' && entrada === 'compra') ? bruto / factor : bruto
        await supabase.schema('produccion').from(tabla).delete().eq(prodCol, prodId).eq('finca_id', fid).eq('plazo', pz).gte('vigente_desde', desde)
        await supabase.schema('produccion').from(tabla).update({ vigente_hasta: sumarDias(desde, -1) })
          .eq(prodCol, prodId).eq('finca_id', fid).eq('plazo', pz).lt('vigente_desde', desde).or('vigente_hasta.is.null,vigente_hasta.gte.' + desde)
        const { error } = await supabase.schema('produccion').from(tabla).insert({ [prodCol]: prodId, finca_id: fid, plazo: pz, [col]: guardado, vigente_desde: desde })
        if (error) { setAviso({ tipo: 'error', texto: 'No se pudo guardar el precio. ' + error.message }); return }
      }
    }
    setEditP(null); setAviso({ tipo: 'ok', texto: fincaIds.length === 1 ? 'Precios actualizados.' : `Precios aplicados a ${fincaIds.length} fincas.` }); await cargar()
    await ofrecerRecosteo(prodId, fincaIds, desde)
  }

  // Guardar el plazo de compra vigente para una o varias fincas, desde una fecha.
  async function guardarPlazo({ prodId, fincaIds, plazo, desde }) {
    const tablaPz = tab === 'insumos' ? 'plazo_insumo' : 'plazo_producto'
    const colPz = tab === 'insumos' ? 'insumo_id' : 'producto_id'
    for (const fid of fincaIds) {
      await supabase.schema('produccion').from(tablaPz).delete().eq(colPz, prodId).eq('finca_id', fid).gte('vigente_desde', desde)
      await supabase.schema('produccion').from(tablaPz).update({ vigente_hasta: sumarDias(desde, -1) })
        .eq(colPz, prodId).eq('finca_id', fid).lt('vigente_desde', desde).or('vigente_hasta.is.null,vigente_hasta.gte.' + desde)
      const { error } = await supabase.schema('produccion').from(tablaPz).insert({ [colPz]: prodId, finca_id: fid, plazo, vigente_desde: desde })
      if (error) { setAviso({ tipo: 'error', texto: 'No se pudo guardar el plazo. ' + error.message }); return }
    }
    setEditPz(null); setAviso({ tipo: 'ok', texto: fincaIds.length === 1 ? 'Plazo actualizado.' : `Plazo aplicado a ${fincaIds.length} fincas.` }); await cargar()
    await ofrecerRecosteo(prodId, fincaIds, desde)
  }

  // Tras cambiar un precio/plazo con fecha PASADA, detecta qué fincas tienen
  // consumo del producto afectado y ofrece recostear cada una (pop-up). El
  // recosteo pasa lotes y consumo al precio que rige.
  async function ofrecerRecosteo(prodId, fincaIds, desde) {
    if (!desde || desde >= hoyISO()) return   // solo si es hacia atrás
    const esIns = tab === 'insumos'
    const tablaC = esIns ? 'consumo_insumo' : 'alimentacion'
    const colC = esIns ? 'insumo_id' : 'producto_id'
    const tablaG = esIns ? 'ingreso_insumo' : 'ingreso_balanceado'
    const lineaG = esIns ? 'ingreso_insumo_linea' : 'ingreso_balanceado_linea'
    const nombre = (esIns ? insumos : productos).find(p => p.id === prodId)?.nombre || ''
    const afectadas = []
    for (const fid of [...new Set(fincaIds)]) {
      const { data: pis } = await supabase.schema('produccion').from('piscina').select('id').eq('finca_id', fid)
      const ids = (pis || []).map(p => p.id)
      let consumos = 0
      if (ids.length) {
        let q = supabase.schema('produccion').from(tablaC).select('id', { count: 'exact', head: true })
          .eq(colC, prodId).in('piscina_id', ids).gte('fecha', desde)
        if (!esIns) q = q.eq('sin_alimentacion', false).gt('libras', 0)
        const { count } = await q; consumos = count || 0
      }
      // Compras (lotes) del producto en esa finca desde la fecha.
      const { data: comp } = await supabase.schema('produccion').from(tablaG)
        .select(`id, ${lineaG}!inner(${colC})`).eq('finca_id', fid).gte('fecha', desde).eq(`${lineaG}.${colC}`, prodId)
      const compras = (comp || []).length
      if (consumos > 0 || compras > 0) {
        afectadas.push({ id: fid, nombre: (fincas.find(f => f.id === fid)?.nombre) || '', consumos, compras })
      }
    }
    if (!afectadas.length) return
    // Por defecto NO se reprecia el pasado: el precio nuevo rige de la fecha
    // en adelante. Recostear es opcional (corrección), elegido por el jefe.
    const ch = {}; afectadas.forEach(a => { ch[a.id] = 'mantener' })
    setRecostChoice(ch)
    setRecostModal({ prodId, nombre, esIns, fincas: afectadas })
  }

  async function aplicarRecosteo() {
    if (!recostModal) return
    setAplicandoRecost(true)
    const fn = recostModal.esIns ? 'fn_recostear_producto_finca_insumo' : 'fn_recostear_producto_finca'
    const arg = recostModal.esIns ? 'p_insumo' : 'p_producto'
    let n = 0
    for (const f of recostModal.fincas) {
      if (recostChoice[f.id] === 'recostear') {
        const { error } = await supabase.schema('produccion').rpc(fn, { p_finca: f.id, [arg]: recostModal.prodId })
        if (!error) n++
      }
    }
    setAplicandoRecost(false); setRecostModal(null)
    setAviso({ tipo: 'ok', texto: n ? `Recosteado en ${n} ${n === 1 ? 'finca' : 'fincas'}.` : 'No se recosteó ninguna finca.' })
    await cargar()
  }

  async function quitar(tabla, id, nombre) {
    if (!window.confirm(`¿Quitar "${nombre}" del catálogo?\n\nDeja de aparecer para cargar; el historial se conserva.`)) return
    const { error } = await supabase.schema('produccion').from(tabla).update({ activo: false }).eq('id', id)
    if (error) { setAviso({ tipo: 'error', texto: error.message }); return }
    setAviso({ tipo: 'ok', texto: 'Quitado.' }); await cargar()
  }

  if (!esJefe) return <div style={{ padding: '2rem', color: GRIS }}>El catálogo lo administran el jefe y las contadoras.</div>

  const solActual = tab === 'insumos' ? solIns : solBal
  const pasaCat = p => tab !== 'insumos' || !catFiltro || (catFiltro === 'SIN' ? !p.categoria_presupuesto : p.categoria_presupuesto === catFiltro)
  const lista = (tab === 'insumos' ? insumos : productos)
    .filter(p => !busqCat.trim() || p.nombre.toLowerCase().includes(busqCat.trim().toLowerCase()))
    .filter(pasaCat)

  return (
    <div style={{ padding: '1.4rem 1.5rem', maxWidth: '1040px', color: NAVY, fontFamily: 'Inter, system-ui, sans-serif' }}>
      <h1 style={{ fontSize: '22px', fontWeight: 500, margin: '0 0 4px' }}>Catálogo</h1>
      <p style={{ fontSize: '13px', color: GRIS, margin: '0 0 16px', maxWidth: '660px' }}>
        Todos los productos. Toca uno para ver, por finca, cómo entra, en qué se cuenta y su precio.
      </p>

      {recostModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(2,40,71,.4)', display: 'flex',
                      alignItems: 'center', justifyContent: 'center', padding: '1rem', zIndex: 80 }}>
          <div style={{ background: 'white', borderRadius: '14px', padding: '20px 22px', width: '100%', maxWidth: '480px', maxHeight: '90vh', overflowY: 'auto' }}>
            <div style={{ fontSize: '16px', fontWeight: 500, marginBottom: '4px' }}>Precio guardado con fecha pasada</div>
            <div style={{ fontSize: '13px', color: GRIS, marginBottom: '14px' }}>
              {recostModal.esIns ? 'Insumo' : 'Balanceado'} · {recostModal.nombre}
            </div>
            <div style={{ fontSize: '13px', color: NAVY, marginBottom: '6px' }}>
              El precio nuevo <b style={{ fontWeight: 600 }}>rige de esa fecha en adelante</b>. Lo ya registrado se mantiene con su precio.
            </div>
            <div style={{ fontSize: '12.5px', color: GRIS, marginBottom: '11px' }}>
              Solo si necesitas <b style={{ fontWeight: 600, color: NAVY }}>corregir el pasado</b>, puedes recostear estas fincas (opcional). Por defecto queda en "Mantener".
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '6px', marginBottom: '9px', fontSize: '11px', color: GRIS, alignItems: 'center' }}>
              Todas:
              <button onClick={() => setRecostChoice(Object.fromEntries(recostModal.fincas.map(f => [f.id, 'recostear'])))} style={{ ...btn, padding: '3px 9px', fontSize: '11px' }}>Recostear</button>
              <button onClick={() => setRecostChoice(Object.fromEntries(recostModal.fincas.map(f => [f.id, 'mantener'])))} style={{ ...btn, padding: '3px 9px', fontSize: '11px' }}>Mantener</button>
            </div>
            <div style={{ border: '0.5px solid ' + BORDE, borderRadius: '11px', overflow: 'hidden', marginBottom: '16px' }}>
              {recostModal.fincas.map((f, i) => (
                <div key={f.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '11px 13px',
                        borderBottom: i < recostModal.fincas.length - 1 ? '0.5px solid ' + BORDE : 'none' }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: '14px', fontWeight: 500 }}>{f.nombre}</div>
                    <div style={{ fontSize: '11px', color: GRIS }}>{[f.consumos ? `${f.consumos} ${f.consumos === 1 ? 'día' : 'días'} de consumo` : '', f.compras ? `${f.compras} ${f.compras === 1 ? 'compra' : 'compras'}` : ''].filter(Boolean).join(' · ') || 'sin movimientos'}</div>
                  </div>
                  <div style={{ display: 'inline-flex', background: '#f6f9fb', borderRadius: '8px', padding: '2px' }}>
                    {['recostear', 'mantener'].map(op => (
                      <button key={op} onClick={() => setRecostChoice(c => ({ ...c, [f.id]: op }))}
                        style={{ fontSize: '12px', padding: '5px 11px', borderRadius: '6px', border: 'none', cursor: 'pointer', fontFamily: 'inherit',
                                 background: recostChoice[f.id] === op ? (op === 'recostear' ? '#E6F1FB' : 'white') : 'transparent',
                                 color: recostChoice[f.id] === op ? (op === 'recostear' ? AZUL : NAVY) : '#8fa2b3',
                                 fontWeight: recostChoice[f.id] === op ? 500 : 400,
                                 boxShadow: recostChoice[f.id] === op && op === 'mantener' ? 'inset 0 0 0 0.5px ' + BORDE : 'none' }}>
                        {op === 'recostear' ? 'Recostear' : 'Mantener'}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
              <span style={{ fontSize: '12px', color: GRIS }}>
                Recostear {recostModal.fincas.filter(f => recostChoice[f.id] === 'recostear').length} · mantener {recostModal.fincas.filter(f => recostChoice[f.id] !== 'recostear').length}
              </span>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button onClick={() => setRecostModal(null)} style={btn}>Ahora no</button>
                <button onClick={aplicarRecosteo} disabled={aplicandoRecost}
                  style={{ ...btn, background: AZUL, color: 'white', borderColor: AZUL, opacity: aplicandoRecost ? 0.5 : 1 }}>
                  {aplicandoRecost ? 'Aplicando...' : 'Aplicar'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <div style={{ display: 'flex', gap: '8px', marginBottom: '16px', flexWrap: 'wrap' }}>
        {[['insumos', 'Insumos'], ['balanceados', 'Balanceados'], ['diesel', 'Diesel']].map(([id, txt]) => (
          <button key={id} onClick={() => { setTab(id); setAbierto(null); setNuevo(false); setBusqCat(''); setCatFiltro('') }} style={{
            padding: '8px 16px', borderRadius: '20px', fontFamily: 'inherit', fontSize: '13px', cursor: 'pointer',
            border: '0.5px solid ' + (tab === id ? '#9cc4e8' : BORDE), background: tab === id ? '#E6F1FB' : 'white',
            color: tab === id ? AZUL : NAVY, fontWeight: tab === id ? 500 : 400 }}>{txt}</button>
        ))}
        {tab !== 'diesel' && (() => {
          const todos = (tab === 'insumos' ? insumos : productos)
          const sugeridos = todos.filter(p => !busqCat.trim() || p.nombre.toLowerCase().includes(busqCat.trim().toLowerCase())).filter(pasaCat)
          const nCat = c => insumos.filter(p => (c === 'SIN' ? !p.categoria_presupuesto : p.categoria_presupuesto === c)).length
          return (<>
          {tab === 'insumos' && (
            <select value={catFiltro} onChange={e => setCatFiltro(e.target.value)} title="Filtrar por categoría"
              style={{ padding: '8px 10px', fontSize: '13px', fontFamily: 'inherit', border: '0.5px solid ' + (catFiltro ? '#9cc4e8' : BORDE), borderRadius: '9px',
                       background: catFiltro ? '#E6F1FB' : 'white', color: catFiltro ? AZUL : NAVY, marginLeft: esJefeGlobal ? '0' : 'auto', cursor: 'pointer' }}>
              <option value="">Todas las categorías ({insumos.length})</option>
              {CATS_INS.map(([c, l]) => <option key={c} value={c}>{l} ({nCat(c)})</option>)}
              <option value="SIN">Sin categoría ({nCat('SIN')})</option>
            </select>
          )}
          <div style={{ position: 'relative', marginLeft: esJefeGlobal || tab === 'insumos' ? '0' : 'auto' }}>
            <input type="text" value={busqCat} onChange={e => setBusqCat(e.target.value)}
                   onFocus={() => setBusqFoco(true)} onBlur={() => setTimeout(() => setBusqFoco(false), 150)}
                   placeholder={`Buscar ${tab === 'insumos' ? 'insumo' : 'balanceado'}…`}
                   style={{ padding: '8px 30px 8px 12px', fontSize: '13px', fontFamily: 'inherit', border: '0.5px solid ' + BORDE,
                            borderRadius: '9px', background: 'white', minWidth: '220px', color: NAVY }} />
            {busqCat && (
              <button onMouseDown={e => e.preventDefault()} onClick={() => setBusqCat('')} title="Limpiar"
                      style={{ position: 'absolute', right: '8px', top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'none', cursor: 'pointer', color: '#c3d0db', fontSize: '15px', padding: 0, lineHeight: 1 }}>✕</button>
            )}
            {busqFoco && sugeridos.length > 0 && (
              <div style={{ position: 'absolute', top: '40px', left: 0, zIndex: 30, background: '#fff', border: '0.5px solid ' + BORDE,
                            borderRadius: '10px', boxShadow: '0 10px 30px rgba(11,42,68,.15)', padding: '5px', minWidth: '220px', width: '100%', maxHeight: '280px', overflow: 'auto' }}>
                {sugeridos.map(p => (
                  <button key={p.id} onMouseDown={e => e.preventDefault()} onClick={() => { setBusqCat(p.nombre); setBusqFoco(false) }}
                          style={{ display: 'block', width: '100%', textAlign: 'left', border: 'none', background: p.nombre === busqCat ? '#E6F1FB' : 'none',
                                   cursor: 'pointer', fontFamily: 'inherit', fontSize: '13px', color: NAVY, padding: '8px 10px', borderRadius: '7px' }}>
                    {p.nombre}
                  </button>
                ))}
              </div>
            )}
          </div>
          </>)
        })()}
        {esJefeGlobal && tab !== 'diesel' && (
          <button onClick={() => { setNuevo(true); setAviso(null) }} style={{ ...btn, marginLeft: 'auto' }}>
            + Agregar {tab === 'insumos' ? 'Insumo' : 'Balanceado'}
          </button>
        )}
      </div>

      {tab === 'diesel' ? (
        <CatalogoDiesel fincas={fincas} />
      ) : (<>

      {aviso && (
        <div style={{ borderRadius: '9px', padding: '10px 13px', fontSize: '13px', marginBottom: '12px',
                      background: aviso.tipo === 'error' ? '#FBEAEA' : '#E1F5EE', color: aviso.tipo === 'error' ? ROJO : VERDE }}>{aviso.texto}</div>
      )}

      {esJefeGlobal && solActual.length > 0 && (
        <div style={{ background: '#FBF5E9', border: '0.5px solid #ecd9b3', borderRadius: '10px', padding: '13px 15px', marginBottom: '14px' }}>
          <div style={{ fontWeight: 500, fontSize: '14px', marginBottom: '4px' }}>Pedidos de bodega por aprobar ({solActual.length})</div>
          {solActual.map(s => {
            const vp = s.valor_propuesto || {}
            return (
              <div key={s.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px',
                    flexWrap: 'wrap', borderTop: '0.5px solid #ecd9b3', paddingTop: '9px', marginTop: '9px' }}>
                <div style={{ fontSize: '13px' }}>
                  <b style={{ fontWeight: 500 }}>{vp.nombre}</b>
                  {tab === 'insumos'
                    ? <> · {UNIDAD[vp.unidad] || vp.unidad}{vp.unidad_compra && vp.unidad_compra !== vp.unidad ? ` · compra por ${vp.unidad_compra} (${vp.factor})` : ''}</>
                    : <>{vp.marca ? ` · ${vp.marca}` : ''}</>}
                  <div style={{ fontSize: '11px', color: GRIS }}>Pedido por {s.finca?.nombre}</div>
                </div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button onClick={() => resolver(s, true)} style={btn}>Aprobar</button>
                  <button onClick={() => resolver(s, false)} style={{ ...btn, color: ROJO, borderColor: '#e7cccb' }}>Rechazar</button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Insumos sin precio: su consumo y su saldo valen $0 hasta cargarlo. */}
      {!cargando && tab === 'insumos' && (() => {
        const sp = insumos.filter(p => {
          const gen = preInsGen[p.id]
          const tieneGen = gen && Object.values(gen).some(v => Number(v) > 0)
          if (tieneGen) return false
          return !fincas.some(f => (preIns[k(p.id, f.id)] || []).length > 0)
        })
        if (!sp.length) return null
        return (
          <div style={{ background: '#FBF5E9', border: '0.5px solid #ecd9b3', borderRadius: '10px',
                        padding: '13px 15px', marginBottom: '14px' }}>
            <div style={{ fontWeight: 500, fontSize: '14px', marginBottom: '2px' }}>
              {sp.length} {sp.length === 1 ? 'insumo sin precio' : 'insumos sin precio'}
            </div>
            <div style={{ fontSize: '12px', color: GRIS, marginBottom: '9px' }}>
              Sin precio, su consumo y su saldo valen $0 en los reportes. Toca uno para cargarlo.
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '7px' }}>
              {sp.map(p => (
                <button key={p.id}
                  onClick={() => { setAbierto(p.id); setHist(null); setEditP(null); setEditU(null) }}
                  style={{ fontSize: '12px', background: 'white', border: '0.5px solid #ecd9b3',
                           borderRadius: '8px', padding: '4px 10px', cursor: 'pointer',
                           fontFamily: 'inherit', color: NAVY }}>
                  {p.nombre}
                </button>
              ))}
            </div>
          </div>
        )
      })()}

      {nuevo && (tab === 'insumos'
        ? <FormaInsumo onGuardar={async p => { const ok = await crearInsumo(p, setAviso); if (ok) { setNuevo(false); await cargar() } }} onCancelar={() => setNuevo(false)} />
        : <FormaProducto onGuardar={async p => { const ok = await crearProducto(p, setAviso); if (ok) { setNuevo(false); await cargar() } }} onCancelar={() => setNuevo(false)} />)}

      {cargando ? <div style={{ fontSize: '13px', color: GRIS, padding: '14px 0' }}>Cargando...</div> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {lista.map(p => {
            const ab = abierto === p.id
            // Badges de "pendiente" (solo insumos).
            const tienePrecio = tab === 'insumos'
              ? ((preInsGen[p.id] && Object.values(preInsGen[p.id]).some(v => Number(v) > 0)) ||
                 (fincas || []).some(f => (preIns[k(p.id, f.id)] || []).length > 0))
              : true
            const tieneMin = tab === 'insumos'
              ? (fincas || []).some(f => over[k(p.id, f.id)]?.stock_minimo != null)
              : true
            return (
              <div key={p.id} style={{ background: 'white', border: '1px solid #e6edf3', borderRadius: '14px',
                                       boxShadow: '0 1px 2px rgba(16,40,71,0.04)', overflow: 'hidden' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px',
                              padding: '15px 20px', borderBottom: ab ? '1px solid #f0f4f8' : 'none', cursor: 'pointer' }}
                     onClick={() => { setAbierto(ab ? null : p.id); setHist(null); setEditP(null); setEditU(null) }}>
                  <span style={{ fontSize: '15px', fontWeight: 600 }}>
                    <span style={{ display: 'inline-block', width: '14px', color: GRIS, fontSize: '12px' }}>{ab ? '▾' : '▸'}</span>
                    {p.nombre}
                    {tab === 'insumos' && (p.categoria_presupuesto
                      ? <Insignia color="#185FA5" bg="#e8f1fb">{catLabel(p.categoria_presupuesto)}</Insignia>
                      : <Insignia color="#854F0B" bg="#FDF8EE">Sin clasificar</Insignia>)}
                  </span>
                  {esJefe && (
                    <span style={{ display: 'flex', gap: '14px' }} onClick={e => e.stopPropagation()}>
                      <button onClick={() => { setAbierto(p.id); setEditConfig(editConfig === p.id ? null : p.id) }} style={linkAccion(VERDE)}>{editConfig === p.id ? 'Cerrar' : 'Configurar'}</button>
                      {esJefeGlobal && <button onClick={() => setEditProd(editProd === p.id ? null : p.id)} style={linkAccion(AZUL)}>{editProd === p.id ? 'Cancelar' : 'Editar'}</button>}
                      {esJefeGlobal && <button onClick={() => quitar(tab === 'insumos' ? 'insumo' : 'producto', p.id, p.nombre)} style={linkAccion(ROJO)}>Quitar</button>}
                    </span>
                  )}
                </div>

                {editProd === p.id && (
                  <div style={{ padding: '0 15px 12px', background: ab ? '#f6f9fb' : 'white', borderBottom: '0.5px solid #f1f6f9' }}>
                    {tab === 'insumos'
                      ? <FormaInsumo actual={p} onGuardar={async d => { const ok = await editarInsumo(p, d, setAviso); if (ok) { setEditProd(null); await cargar() } }} onCancelar={() => setEditProd(null)} />
                      : <FormaProducto actual={p} onGuardar={async d => { const ok = await editarProducto(p, d, setAviso); if (ok) { setEditProd(null); await cargar() } }} onCancelar={() => setEditProd(null)} />}
                  </div>
                )}

                {editConfig === p.id && tab === 'insumos' && (() => {
                  // Precarga: config y precios actuales de una finca representativa.
                  const f0 = (fincas || []).find(f => String(f.nombre).toUpperCase() !== 'PRUEBA')?.id || (fincas || [])[0]?.id
                  const o = over[k(p.id, f0)]
                  const preciosAct = {}
                  let desdeAct = null
                  PLAZOS.forEach(pz => {
                    const vg = vigente(preIns, p.id, f0, pz)
                    preciosAct[pz] = vg ? Number(vg.precio_unitario) : (preInsGen[p.id]?.[pz] ?? null)
                    if (vg && !desdeAct) desdeAct = vg.vigente_desde
                  })
                  const pzAct = plz[k(p.id, f0)]?.plazo ?? 0
                  const vgAct = vigente(preIns, p.id, f0, pzAct)
                  if (vgAct?.vigente_desde) desdeAct = vgAct.vigente_desde
                  // Historial de excepciones ya guardadas: qué finca aplica
                  // distinto (unidad y/o precios por plazo) frente al estándar (f0).
                  const stdU = o?.unidad || p.unidad
                  const excIni = []
                  ;(fincas || []).forEach(f => {
                    if (f.id === f0) return
                    const of = over[k(p.id, f.id)]
                    let unidadExc = ''
                    if (of?.unidad && of.unidad !== stdU) {
                      const isComp = of.unidad === 'unidad' && of.unidad_contenido && of.unidad_contenido !== 'unidad'
                      unidadExc = isComp ? '__completo' : of.unidad
                    }
                    // Precios propios por plazo (los que difieren del estándar).
                    const facF = Number(of?.factor) || 1
                    const precios = {}
                    let hayPrecio = false, desdeExc = ''
                    PLAZOS.forEach(pz => {
                      const vgF = vigente(preIns, p.id, f.id, pz)
                      const vg0 = vigente(preIns, p.id, f0, pz)
                      if (vgF && (!vg0 || Number(vgF.precio_unitario) !== Number(vg0.precio_unitario))) {
                        precios[pz] = String(Math.round(Number(vgF.precio_unitario) * facF * 10000) / 10000)
                        hayPrecio = true
                        if (!desdeExc) desdeExc = vgF.vigente_desde || ''
                      }
                    })
                    const pzF = plz[k(p.id, f.id)]?.plazo ?? null
                    const plazoRige = (hayPrecio || (pzF != null && pzF !== pzAct)) ? (pzF ?? 0) : null
                    if (unidadExc || hayPrecio) excIni.push({ fincaId: f.id, unidad: unidadExc, desde: desdeExc, precios, plazoRige, abierto: hayPrecio })
                  })
                  // --- Datos para el editor de PRECIOS nuevo ---
                  const factorStd = Number(o?.factor) || Number(p.factor) || 1
                  const presLabel = o?.unidad_compra || p.unidad_compra || 'Saco'
                  const uApp = o?.unidad || p.unidad
                  const uAppLabel = ({ libras: 'lb', kilos: 'kg', gramos: 'g', miligramos: 'mg', litros: 'L', mililitros: 'ml' }[uApp]) || (UNIDAD[uApp] || uApp || '').toLowerCase()
                  const facFinca = {}; (fincas || []).forEach(f => { facFinca[f.id] = Number(over[k(p.id, f.id)]?.factor) || Number(p.factor) || 1 })
                  const initStd = { precios: Object.fromEntries(PLAZOS.map(pz => [pz, preciosAct[pz] != null ? Math.round(preciosAct[pz] * factorStd * 10000) / 10000 : null])), plazoRige: pzAct, desde: desdeAct || hoyISO() }
                  const grpMap = {}
                  excIni.forEach(e => {
                    if (!e.precios || !Object.keys(e.precios).length) return
                    const pn = {}; PLAZOS.forEach(pz => { if (e.precios[pz] != null && e.precios[pz] !== '') pn[pz] = numDec(e.precios[pz]) })
                    const key = JSON.stringify({ p: PLAZOS.map(pz => pn[pz] ?? null), r: e.plazoRige ?? 0, d: e.desde || '' })
                    if (!grpMap[key]) grpMap[key] = { fincaIds: [], precios: pn, plazoRige: e.plazoRige ?? 0, desde: e.desde || desdeAct || hoyISO() }
                    grpMap[key].fincaIds.push(e.fincaId)
                  })
                  const initGrupos = Object.values(grpMap)
                  // --- Datos para MÍNIMOS ---
                  const minUnitLabel = (!uApp || uApp === 'unidad') ? String(presLabel).toLowerCase() : uAppLabel
                  const minStd = { min: o?.stock_minimo ?? null, obj: o?.stock_objetivo ?? null }
                  const mgrp = {}
                  ;(fincas || []).forEach(f => {
                    if (f.id === f0) return
                    const ov = over[k(p.id, f.id)]
                    const mMin = ov?.stock_minimo ?? null, mObj = ov?.stock_objetivo ?? null
                    if ((mMin ?? null) === (minStd.min ?? null) && (mObj ?? null) === (minStd.obj ?? null)) return
                    const key = JSON.stringify({ m: mMin, o: mObj })
                    if (!mgrp[key]) mgrp[key] = { fincaIds: [], min: mMin, obj: mObj }
                    mgrp[key].fincaIds.push(f.id)
                  })
                  const minGrupos = Object.values(mgrp)
                  return (
                    <ConfigInsumoTabs insumo={p} fincas={fincas} presentaciones={presentaciones} excIni={excIni} soloPrecios={!esJefeGlobal}
                      actual={{ ...(o || {}), precios: preciosAct, plazoActivo: pzAct, desde: desdeAct }}
                      facFinca={facFinca} factorStd={factorStd} presLabel={presLabel} uAppLabel={uAppLabel}
                      minUnitLabel={minUnitLabel} minStd={minStd} minGrupos={minGrupos}
                      initStd={initStd} initGrupos={initGrupos}
                      onHecho={async (msg) => { setEditConfig(null); await cargar(); setAviso({ tipo: 'ok', texto: msg }) }}
                      onHechoPrecios={() => {}}
                      onError={t => setAviso({ tipo: 'error', texto: t })}
                      onRecosteo={ofrecerRecosteo}
                      onCancelar={async () => { setEditConfig(null); await cargar() }} />
                  )
                })()}

                {editConfig === p.id && tab === 'balanceados' && (() => {
                  // PRUEBA habilitada: entra como una finca más (para ponerle precio
                  // distinto). La finca representativa del general sigue siendo una real.
                  const activasList = (fincas || [])
                  const f0 = activasList.find(f => String(f.nombre).toUpperCase() !== 'PRUEBA')?.id || activasList[0]?.id
                  // General = precio MÁS COMÚN por plazo (entre fincas que tienen precio).
                  const preciosAct = {}
                  PLAZOS.forEach(pz => {
                    const counts = {}
                    for (const f of activasList) { const vg = vigente(preBal, p.id, f.id, pz); if (vg) { const v = Number(vg.precio_saco); counts[v] = (counts[v] || 0) + 1 } }
                    const es = Object.entries(counts).sort((x, y) => y[1] - x[1])
                    preciosAct[pz] = es.length ? Number(es[0][0]) : (preBalGen[p.id]?.[pz] ?? null)
                  })
                  // Distintas: una fila por finca (con sus plazos) si algún plazo != general.
                  // fincasGen: fincas con precio que SÍ usan el general (no distintas).
                  const excIni = []; const fincasGen = []
                  let desdeAct = null
                  for (const f of activasList) {
                    const preciosF = {}; let tiene = false, distinta = false, desdeF = null
                    for (const pz of PLAZOS) {
                      const vg = vigente(preBal, p.id, f.id, pz)
                      if (vg) { tiene = true; const v = Number(vg.precio_saco); preciosF[pz] = String(v); if (!desdeF) desdeF = vg.vigente_desde; if (v !== preciosAct[pz]) distinta = true }
                    }
                    // Sin precio todavía: igual entra en "todas" y recibe el general.
                    if (!tiene) { fincasGen.push(f.id); continue }
                    if (distinta) { excIni.push({ fincaId: f.id, precios: preciosF, desde: desdeF, plazoRige: plz[k(p.id, f.id)]?.plazo ?? 0 }); if (!desdeAct) desdeAct = desdeF }
                    else { fincasGen.push(f.id); if (!desdeAct) desdeAct = desdeF }
                  }
                  let pzAct = 0
                  for (const f of activasList) { const pv = plz[k(p.id, f.id)]?.plazo; if (pv != null) { pzAct = pv; break } }
                  // --- Datos para el editor de PRECIOS nuevo (por saco) ---
                  const initStd = { precios: { ...preciosAct }, plazoRige: pzAct, desde: desdeAct || hoyISO() }
                  const grpMap = {}
                  excIni.forEach(e => {
                    if (!e.precios || !Object.keys(e.precios).length) return
                    const pn = {}; PLAZOS.forEach(pz => { if (e.precios[pz] != null && e.precios[pz] !== '') pn[pz] = numDec(e.precios[pz]) })
                    const key = JSON.stringify({ p: PLAZOS.map(pz => pn[pz] ?? null), r: e.plazoRige ?? 0, d: e.desde || '' })
                    if (!grpMap[key]) grpMap[key] = { fincaIds: [], precios: pn, plazoRige: e.plazoRige ?? 0, desde: e.desde || desdeAct || hoyISO() }
                    grpMap[key].fincaIds.push(e.fincaId)
                  })
                  const initGrupos = Object.values(grpMap)
                  // --- Datos para MÍNIMOS (producto_finca) ---
                  const mo0 = overB[k(p.id, f0)]
                  const minStd = { min: mo0?.stock_minimo ?? null, obj: mo0?.stock_objetivo ?? null }
                  const mgrp = {}
                  ;(fincas || []).forEach(f => {
                    if (f.id === f0) return
                    const ov = overB[k(p.id, f.id)]
                    const mMin = ov?.stock_minimo ?? null, mObj = ov?.stock_objetivo ?? null
                    if ((mMin ?? null) === (minStd.min ?? null) && (mObj ?? null) === (minStd.obj ?? null)) return
                    const key = JSON.stringify({ m: mMin, o: mObj })
                    if (!mgrp[key]) mgrp[key] = { fincaIds: [], min: mMin, obj: mObj }
                    mgrp[key].fincaIds.push(f.id)
                  })
                  const minGrupos = Object.values(mgrp)
                  return (
                    <ConfigBalTabs producto={p} fincas={fincas} soloPrecios={!esJefeGlobal}
                      initStd={initStd} initGrupos={initGrupos} minStd={minStd} minGrupos={minGrupos}
                      onHechoPrecios={() => {}}
                      onError={t => setAviso({ tipo: 'error', texto: t })}
                      onRecosteo={ofrecerRecosteo}
                      onCancelar={async () => { setEditConfig(null); await cargar() }} />
                  )
                })()}

                {ab && (
                  <div style={{ background: 'white', padding: '0 20px 8px' }}>
                    {esJefe && (
                      <div style={{ fontSize: '11.5px', color: GRIS, padding: '8px 0 2px' }}>
                        Para cambiar {tab === 'insumos' ? 'unidades, precios' : 'precios'}, mínimo o cantidad deseable, usa <b style={{ color: VERDE }}>Configurar</b> (arriba). El reloj muestra el historial de precios.
                      </div>
                    )}
                    <div style={{ display: 'grid', gridTemplateColumns: tab === 'insumos' ? '1fr 1.4fr 0.8fr 0.8fr 0.8fr 0.8fr 150px' : '1.3fr 0.7fr 0.8fr 0.8fr 0.9fr 150px',
                                  padding: '10px 0', fontSize: '10.5px', color: GRIS, textTransform: 'uppercase', letterSpacing: '.05em', borderBottom: '1px solid #f0f4f8' }}>
                      <span>Finca</span>
                      {tab === 'insumos' && <span>Llega En</span>}
                      {tab === 'insumos' && <span style={{ textAlign: 'center' }}>Se Aplica En</span>}
                      {tab === 'insumos' && <span>Mínimo Alerta</span>}
                      {tab === 'insumos' && <span>Objetivo</span>}
                      {tab === 'balanceados' && <span>Unidad</span>}
                      {tab === 'balanceados' && <span>Mínimo</span>}
                      {tab === 'balanceados' && <span>Objetivo</span>}
                      <span>Plazo Activo</span>
                      <span style={{ textAlign: 'right' }}>Precio</span>
                    </div>
                    {(() => {
                    const filaDetalle = f => {
                      const o = tab === 'insumos' ? over[k(p.id, f.id)] : null
                      const uCons = tab === 'insumos' ? (o?.unidad || p.unidad) : 'sacos'
                      const uCompra = tab === 'insumos' ? (o?.unidad_compra || p.unidad_compra) : 'sacos'
                      const factor = tab === 'insumos' ? Number(o?.factor ?? p.factor) : 1
                      const contenido = o?.contenido != null ? Number(o.contenido) : factor
                      const uCont = o?.unidad_contenido || uCons
                      const minimo = o?.stock_minimo != null ? Number(o.stock_minimo) : null
                      const objetivo = o?.stock_objetivo != null ? Number(o.stock_objetivo) : null
                      const map = tab === 'insumos' ? preIns : preBal
                      const prodCol = tab === 'insumos' ? 'insumo_id' : 'producto_id'
                      const col = tab === 'insumos' ? 'precio_unitario' : 'precio_saco'
                      const tabla = tab === 'insumos' ? 'precio_insumo' : 'precio_producto'
                      const genMap = tab === 'insumos' ? preInsGen[p.id] : preBalGen[p.id]  // {plazo: num} en unidad de conteo (insumo) o saco (bal)
                      // Precio por plazo, con respaldo al general. Devuelve el valor en unidad de conteo (insumo) o saco (bal).
                      const precioPlazo = (pz) => {
                        const vg = vigente(map, p.id, f.id, pz)
                        if (vg) return { val: Number(vg[col]), heredado: false }
                        const g = genMap && genMap[pz] != null ? genMap[pz] : null
                        return { val: g, heredado: g != null }
                      }
                      // Para mostrar, el insumo se ve por unidad de compra (saco): valor × factor.
                      const aCompra = (v) => v == null ? null : (tab === 'insumos' ? v * factor : v)
                      const contado = precioPlazo(0)
                      const otros = PLAZOS.filter(pz => pz !== 0).map(pz => ({ pz, ...precioPlazo(pz) })).filter(x => x.val != null)
                      const claveP = k(p.id, f.id)
                      // Plazo a mostrar: el que rige; si ese no tiene precio,
                      // el primer plazo que sí tenga (para no decir "Sin precio"
                      // cuando en realidad hay precio en otro plazo).
                      const pzRige = plz[claveP]?.plazo ?? 0
                      const pzMostrar = precioPlazo(pzRige).val != null ? pzRige : (PLAZOS.find(pz => precioPlazo(pz).val != null) ?? pzRige)
                      return (
                        <Fragment key={f.id}>
                          <div style={{ display: 'grid', gridTemplateColumns: tab === 'insumos' ? '1fr 1.4fr 0.8fr 0.8fr 0.8fr 0.8fr 150px' : '1.3fr 0.7fr 0.8fr 0.8fr 0.9fr 150px',
                                        alignItems: 'center', padding: '10px 0', fontSize: '13px', borderBottom: '0.5px solid #eef3f7' }}>
                            <span style={{ fontWeight: 500 }}>{String(f.nombre).toUpperCase()}</span>
                            {tab === 'insumos' && (
                              <span style={{ color: NAVY }}>
                                {cap1(uCompra)} <span style={{ color: GRIS, fontSize: '11.5px' }}>(1 = {contenido} {UNIDAD[uCont] || uCont})</span>
                              </span>
                            )}
                            {tab === 'insumos' && (
                              <span style={{ color: GRIS, textAlign: 'center', fontWeight: 500 }}>{(uCons === 'unidad' ? cap1(uCompra) : (UNIDAD[uCons] || uCons)).toUpperCase()}</span>
                            )}
                            {tab === 'insumos' && (
                              <span style={{ color: minimo != null ? '#BA7517' : '#c3d0db' }}>{minimo != null ? `${minimo} ${UNIDAD[uCons] || uCons}` : '—'}</span>
                            )}
                            {tab === 'insumos' && (
                              <span style={{ color: objetivo != null ? VERDE : '#c3d0db' }}>{objetivo != null ? `${objetivo} ${UNIDAD[uCons] || uCons}` : '—'}</span>
                            )}
                            {tab === 'balanceados' && <span style={{ color: GRIS }}>Sacos</span>}
                            {tab === 'balanceados' && (() => {
                              const ob = overB[claveP]
                              const mn = ob?.stock_minimo != null ? Number(ob.stock_minimo) : null
                              const oj = ob?.stock_objetivo != null ? Number(ob.stock_objetivo) : null
                              return <>
                                <span style={{ color: mn != null ? '#BA7517' : '#c3d0db' }}>
                                  {mn != null ? `${mn} sacos` : '—'}
                                </span>
                                <span style={{ color: oj != null ? VERDE : '#c3d0db' }}>{oj != null ? `${oj} sacos` : '—'}</span>
                              </>
                            })()}
                            <span style={{ color: GRIS }}>
                              <span style={{ fontSize: '11px', background: '#E6F1FB', color: AZUL, borderRadius: '7px', padding: '3px 9px' }}>{PLAZO_LBL[pzMostrar]}</span>
                            </span>
                            <span style={{ textAlign: 'right', display: 'flex', gap: '7px', justifyContent: 'flex-end', alignItems: 'center' }}>
                              {(() => {
                                const activo = precioPlazo(pzMostrar)   // precio del plazo que rige (o el que tenga precio)
                                const conv2 = tab === 'insumos' && factor && factor !== 1 && uCons !== uCompra
                                const contenidoP = activo.val == null
                                  ? 'Sin precio'
                                  : <>{dineroExacto(aCompra(activo.val))}
                                      <span style={{ display: 'block', fontSize: '10px', color: GRIS, fontWeight: 400 }}>/{cap1(uCompra)}{activo.heredado ? ' · general' : ''}</span>
                                      {conv2 && <span style={{ display: 'block', fontSize: '10px', color: '#a7b4c1', fontWeight: 400 }}>= {dineroPrec(activo.val)} /{UNIDAD[uCons] || uCons}</span>}
                                    </>
                                const estilo = { border: '0.5px solid ' + BORDE, borderRadius: '6px', padding: '5px 11px', background: 'white', fontFamily: 'inherit', fontSize: '14px', fontWeight: 500, fontVariantNumeric: 'tabular-nums', textAlign: 'right', color: activo.val == null ? '#BA7517' : NAVY, minWidth: '96px' }
                                // Solo lectura (se edita en Configurar) para insumos y balanceados.
                                return <span style={{ ...estilo, display: 'inline-block' }}>{contenidoP}</span>
                              })()}
                              <button onClick={() => abrirHist(p.id, f.id, claveP)} title="Historial de precios"
                                style={{ border: 'none', background: 'none', cursor: 'pointer', color: AZUL, padding: 0, lineHeight: 1 }}>
                                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
                              </button>
                            </span>
                          </div>

                          {editP === claveP && (
                            <EditorPrecioPlazo tab={tab} fincas={fincas} fincaActual={f} uCons={uCons} uCompra={uCompra} factor={factor}
                              plazoActivo={plz[claveP]?.plazo ?? 0}
                              actuales={Object.fromEntries(PLAZOS.map(pz => [pz, precioPlazo(pz).val]))}
                              aCompra={aCompra}
                              onGuardarPlazo={(plazo, desde, fincaIds) => guardarPlazo({ prodId: p.id, fincaIds, plazo, desde })}
                              onGuardarPrecio={(valores, entrada, desde, fincaIds) => guardarPrecio({ tabla, col, prodCol, prodId: p.id, fincaIds, valores, entrada, desde, factorBase: Number(p.factor) })}
                              onCancelar={() => setEditP(null)} />
                          )}
                          {hist === claveP && (
                            <div style={{ padding: '6px 0 10px 10px', fontSize: '12px', color: GRIS, borderBottom: '0.5px solid #eef3f7' }}>
                              {PLAZOS.map(pz => {
                                const h = histRows.filter(x => Number(x.plazo) === pz).slice().sort((a, b) => (a.vigente_desde < b.vigente_desde ? 1 : -1))
                                if (!h.length) return null
                                return (
                                  <div key={pz} style={{ marginBottom: '4px' }}>
                                    <b style={{ fontWeight: 500, color: NAVY }}>{PLAZO_LBL[pz]}:</b>{' '}
                                    {h.map((x, i) => `${dinero(aCompra(Number(x[col])))} desde ${corta(x.vigente_desde)}${x.vigente_hasta ? ` a ${corta(x.vigente_hasta)}` : ' (hoy)'}`).join(' · ')}
                                  </div>
                                )
                              })}
                              {histRows.length === 0 && 'Sin historial.'}
                            </div>
                          )}
                          {editU === claveP && tab === 'insumos' && (
                            <EditorUnidadFinca insumo={p} finca={f} fincas={fincas} presentaciones={presentaciones}
                              actual={{ unidad: uCons, unidad_compra: uCompra, factor, contenido, unidad_contenido: uCont, stock_minimo: minimo, stock_objetivo: objetivo }}
                              onNuevaPresentacion={async (nom) => { await supabase.schema('produccion').from('presentacion').insert({ nombre: nom }); setPresentaciones(ps => [...new Set([...ps, nom])].sort()) }}
                              onHecho={async (msg) => { setEditU(null); await cargar(); setAviso({ tipo: 'ok', texto: msg }) }}
                              onError={t => setAviso({ tipo: 'error', texto: t })} onCancelar={() => setEditU(null)} />
                          )}
                          {editMinB === claveP && tab === 'balanceados' && (
                            <EditorMinBal producto={p} finca={f} fincas={fincas} actual={overB[claveP]}
                              onHecho={async (msg) => { setEditMinB(null); await cargar(); setAviso({ tipo: 'ok', texto: msg }) }}
                              onError={t => setAviso({ tipo: 'error', texto: t })} onCancelar={() => setEditMinB(null)} />
                          )}
                        </Fragment>
                      )
                    }
                    const fs = fincas || []
                    const banda = label => (
                      <div style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '.07em', textTransform: 'uppercase', color: GRIS, padding: '16px 0 6px' }}>{label}</div>
                    )
                    const jam = fs.filter(f => f.zona === 'jambeli')
                    const pun = fs.filter(f => f.zona === 'puna')
                    const otras = fs.filter(f => f.zona !== 'jambeli' && f.zona !== 'puna')
                    return (<>
                      {jam.length > 0 && <Fragment key="z-jambeli">{banda('Jambelí')}{jam.map(filaDetalle)}</Fragment>}
                      {pun.length > 0 && <Fragment key="z-puna">{banda('Puná')}{pun.map(filaDetalle)}</Fragment>}
                      {otras.map(filaDetalle)}
                    </>)
                    })()}
                    {tab === 'insumos' && (
                      <div style={{ fontSize: '11px', color: GRIS, marginTop: '8px' }}>
                        Presentación y unidad las define el jefe. El precio lo editan jefe y contadora (sus fincas).
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
          {lista.length === 0 && <div style={{ padding: '18px', textAlign: 'center', color: GRIS, fontSize: '13px' }}>{busqCat.trim() || catFiltro ? 'Ningún insumo con ese filtro.' : 'Nada en el catálogo todavía.'}</div>}
        </div>
      )}
      </>)}
    </div>
  )
}

const cap = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s
const cap1 = s => s ? String(s).charAt(0).toUpperCase() + String(s).slice(1).toLowerCase() : s
// Dinero con precisión para valores chicos (ej. $0,0050 por mL).
const dineroPrec = v => {
  const n = Number(v) || 0
  const dec = Math.abs(n) > 0 && Math.abs(n) < 1 ? 4 : 2
  return '$' + n.toLocaleString('es-EC', { minimumFractionDigits: dec, maximumFractionDigits: 4 })
}

// Categorías presupuestales del insumo (para el Cuadro presupuestal).
const CATS_INS = [['ANTIBIOTICOS', 'Antibióticos'], ['ANTIPARASITARIO', 'Antiparasitario'], ['BACTERIAS', 'Bacterias'], ['DESINFECTANTES', 'Desinfectantes'], ['FERTILIZANTES', 'Fertilizantes'], ['VITAMINAS', 'Vitaminas'], ['PRESERVANTES', 'Preservantes'], ['NO_APLICA', 'No aplica']]
const catLabel = v => (CATS_INS.find(c => c[0] === v) || [])[1] || null

async function crearInsumo({ nombre, unidad, unidadCompra, factor, proveedor, categoria }, setAviso) {
  const { error } = await supabase.schema('produccion').from('insumo').insert({ nombre: nombre.trim(), unidad, unidad_compra: (unidadCompra || unidad).trim(), factor: factor || 1, proveedor: (proveedor || '').trim() || null, categoria_presupuesto: categoria || null })
  if (error) { setAviso({ tipo: 'error', texto: /duplicate|unique/i.test(error.message) ? 'Ya existe un insumo con ese nombre.' : error.message }); return false }
  setAviso({ tipo: 'ok', texto: 'Insumo agregado.' }); return true
}
async function editarInsumo(actual, { nombre, proveedor, categoria }, setAviso) {
  const { error } = await supabase.schema('produccion').from('insumo').update({ nombre: nombre.trim(), proveedor: (proveedor || '').trim() || null, categoria_presupuesto: categoria || null }).eq('id', actual.id)
  if (error) { setAviso({ tipo: 'error', texto: /duplicate|unique/i.test(error.message) ? 'Ya existe un insumo con ese nombre.' : error.message }); return false }
  setAviso({ tipo: 'ok', texto: 'Insumo actualizado.' }); return true
}
async function crearProducto({ nombre, nombreCorto, marca, proveedor }, setAviso) {
  const { error } = await supabase.schema('produccion').from('producto').insert({ nombre: nombre.trim(), nombre_corto: ((nombreCorto || '').trim() || nombre.trim()), marca: (marca || '').trim() || null, proveedor: (proveedor || '').trim() || null })
  if (error) { setAviso({ tipo: 'error', texto: /duplicate|unique/i.test(error.message) ? 'Ya existe un balanceado con ese nombre.' : error.message }); return false }
  setAviso({ tipo: 'ok', texto: 'Balanceado agregado.' }); return true
}
async function editarProducto(actual, { nombre, nombreCorto, marca, proveedor }, setAviso) {
  const { error } = await supabase.schema('produccion').from('producto').update({ nombre: nombre.trim(), nombre_corto: ((nombreCorto || '').trim() || nombre.trim()), marca: (marca || '').trim() || null, proveedor: (proveedor || '').trim() || null }).eq('id', actual.id)
  if (error) { setAviso({ tipo: 'error', texto: error.message }); return false }
  setAviso({ tipo: 'ok', texto: 'Balanceado actualizado.' }); return true
}

function EditorPrecio({ tab, fincas, fincaActual, uCons, uCompra, factor, actuales, onGuardar, onCancelar }) {
  const esInsumo = tab === 'insumos'
  const hayCompra = esInsumo && uCompra && uCompra !== uCons   // ¿se compra en presentación distinta? (saco)
  // entrada: 'compra' (saco) o 'conteo' (kilo/unidad de cuenta). Balanceado siempre por saco.
  const [entrada, setEntrada] = useState(hayCompra ? 'compra' : 'conteo')
  // Prefill: actuales vienen en unidad de conteo (insumo) o saco (bal). Mostrar en la unidad de entrada.
  const prefill = (pz) => {
    const a = actuales[pz]
    if (a == null) return ''
    const enCompra = esInsumo && entrada === 'compra' ? a * factor : a
    return String(Math.round(enCompra * 10000) / 10000)
  }
  const [plazoSel, setPlazoSel] = useState(0)
  const [v, setV] = useState(() => prefill(0))
  const [desde, setDesde] = useState(hoyISO())
  const [enviando, setEnviando] = useState(false)
  const [sel, setSel] = useState([fincaActual.id])
  const otras = (fincas || []).filter(f => f.id !== fincaActual.id)
  const toggle = id => setSel(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id])
  // Al cambiar de plazo, precargar el precio vigente de ese plazo.
  const cambiarPlazo = (pz) => { setPlazoSel(pz); setV(prefillCon(actuales[pz], entrada)) }
  // Al cambiar la unidad de entrada, reconvertir lo escrito.
  const cambiarEntrada = (nueva) => {
    if (nueva === entrada) return
    const n = numDec(v)
    if (n > 0) setV(String(Math.round((nueva === 'compra' ? n * factor : n / factor) * 10000) / 10000))
    setEntrada(nueva)
  }
  function prefillCon(a, ent) {
    if (a == null) return ''
    const enUnidad = esInsumo && ent === 'compra' ? a * factor : a
    return String(Math.round(enUnidad * 10000) / 10000)
  }
  const unidadTxt = entrada === 'compra' ? (UNIDAD[uCompra] || cap(uCompra)) : (UNIDAD[uCons] || cap(uCons))
  const val = numDec(v)
  const equiv = esInsumo && val > 0 ? (entrada === 'compra' ? val / factor : val * factor) : null
  const guardar = async () => {
    setEnviando(true)
    await onGuardar({ [plazoSel]: val }, entrada, desde, sel)
    setEnviando(false)
  }
  return (
    <div style={{ background: '#eef3f7', padding: '12px', borderBottom: '0.5px solid #eef3f7' }}>
      {hayCompra && (
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '10px' }}>
          <span style={{ fontSize: '12px', color: GRIS }}>Ingresar precio por:</span>
          {[['compra', UNIDAD[uCompra] || cap(uCompra)], ['conteo', UNIDAD[uCons] || cap(uCons)]].map(([id, txt]) => (
            <button key={id} onClick={() => cambiarEntrada(id)} style={{
              fontSize: '12px', borderRadius: '20px', padding: '5px 12px', cursor: 'pointer', fontFamily: 'inherit',
              border: '0.5px solid ' + (entrada === id ? '#9cc4e8' : BORDE), background: entrada === id ? '#E6F1FB' : 'white',
              color: entrada === id ? AZUL : NAVY, fontWeight: entrada === id ? 500 : 400 }}>{txt}</button>
          ))}
          <span style={{ fontSize: '11px', color: GRIS, marginLeft: 'auto' }}>1 {cap(uCompra)} = {factor} {UNIDAD[uCons] || uCons}</span>
        </div>
      )}
      <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <Campo label="Este precio es de">
          <select value={plazoSel} onChange={e => cambiarPlazo(Number(e.target.value))} style={{ ...inp, width: '130px' }}>
            {PLAZOS.map(pz => <option key={pz} value={pz}>{PLAZO_LBL[pz]}</option>)}
          </select>
        </Campo>
        <Campo label={`Precio por ${unidadTxt}`}>
          <CampoNumero maxDec={6} autoFocus value={v} onChange={val => setV(val)}
            placeholder="—" style={{ ...inp, width: '120px', textAlign: 'right' }} />
          {equiv != null && <div style={{ fontSize: '10px', color: GRIS, marginTop: '3px', textAlign: 'right' }}>
            = {dinero(equiv)}/{entrada === 'compra' ? (UNIDAD[uCons] || uCons) : (UNIDAD[uCompra] || uCompra)}</div>}
        </Campo>
        <Campo label="Rige desde"><input type="date" value={desde} onChange={e => setDesde(e.target.value)} style={inp} /></Campo>
        <button disabled={!(val > 0) || sel.length === 0 || enviando} onClick={guardar}
          style={{ ...btnPri, opacity: (!(val > 0) || sel.length === 0 || enviando) ? 0.5 : 1 }}>{enviando ? 'Guardando...' : 'Aplicar'}</button>
        <button onClick={onCancelar} style={btn}>Cancelar</button>
      </div>
      {otras.length > 0 && (
        <div style={{ marginTop: '10px' }}>
          <div style={{ fontSize: '12px', color: GRIS, marginBottom: '6px' }}>Aplicar este precio a:</div>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '12px', background: '#dbe6f0', borderRadius: '20px', padding: '5px 11px' }}>{String(fincaActual.nombre).toUpperCase()} (esta)</span>
            {otras.map(f => {
              const on = sel.includes(f.id)
              return (
                <button key={f.id} onClick={() => toggle(f.id)} style={{
                  fontSize: '12px', borderRadius: '20px', padding: '5px 11px', cursor: 'pointer', fontFamily: 'inherit',
                  border: '0.5px solid ' + (on ? '#9cc4e8' : BORDE), background: on ? '#E6F1FB' : 'white', color: on ? AZUL : NAVY, fontWeight: on ? 500 : 400 }}>
                  {on ? '✓ ' : ''}{String(f.nombre).toUpperCase()}
                </button>
              )
            })}
            {otras.length > 1 && (
              <button onClick={() => setSel([fincaActual.id, ...otras.map(f => f.id)])} style={miniLink}>Todas</button>
            )}
          </div>
          {esInsumo && hayCompra && <div style={{ fontSize: '11px', color: GRIS, marginTop: '6px' }}>Si otra finca tiene distinto peso por {cap(uCompra)}, el precio por {UNIDAD[uCons] || uCons} se ajusta a su factor.</div>}
        </div>
      )}
    </div>
  )
}

// Editor unificado: plazo activo arriba, precios guardados + edición abajo.
function EditorPrecioPlazo({ tab, fincas, fincaActual, uCons, uCompra, factor, plazoActivo, actuales, aCompra, onGuardarPlazo, onGuardarPrecio, onCancelar }) {
  const esInsumo = tab === 'insumos'
  const hayCompra = esInsumo && uCompra && uCompra !== uCons
  const otras = (fincas || []).filter(f => f.id !== fincaActual.id)
  // --- Plazo activo ---
  const [plazoSel, setPlazoSel] = useState(plazoActivo ?? 0)
  const [desdePz, setDesdePz] = useState(hoyISO())
  const [selPz, setSelPz] = useState([fincaActual.id])
  const [envPz, setEnvPz] = useState(false)
  // --- Precios ---
  const [editar, setEditar] = useState(false)
  const [plazoP, setPlazoP] = useState(plazoActivo ?? 0)
  const [entrada, setEntrada] = useState(hayCompra ? 'compra' : 'conteo')
  const prefill = (pz, ent) => { const a = actuales[pz]; if (a == null) return ''; const v = esInsumo && ent === 'compra' ? a * factor : a; return String(Math.round(v * 10000) / 10000) }
  const [v, setV] = useState(prefill(plazoActivo ?? 0, hayCompra ? 'compra' : 'conteo'))
  const [desdeP, setDesdeP] = useState(hoyISO())
  const [selP, setSelP] = useState([fincaActual.id])
  const [envP, setEnvP] = useState(false)
  const val = numDec(v)
  const equiv = esInsumo && val > 0 ? (entrada === 'compra' ? val / factor : val * factor) : null
  const cambiarPlazoP = pz => { setPlazoP(pz); setV(prefill(pz, entrada)) }
  const cambiarEntrada = ne => { if (ne === entrada) return; const n = numDec(v); if (n > 0) setV(String(Math.round((ne === 'compra' ? n * factor : n / factor) * 10000) / 10000)); setEntrada(ne) }
  const toggle = (setF) => id => setF(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id])
  const chips = (sel, setF) => otras.length > 0 && (
    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '6px' }}>
      <span style={{ fontSize: '12px', background: '#dbe6f0', borderRadius: '20px', padding: '5px 11px' }}>{String(fincaActual.nombre).toUpperCase()} (esta)</span>
      {otras.map(f => { const on = sel.includes(f.id); return (
        <button key={f.id} onClick={() => toggle(setF)(f.id)} style={{ fontSize: '12px', borderRadius: '20px', padding: '5px 11px', cursor: 'pointer', fontFamily: 'inherit', border: '0.5px solid ' + (on ? '#9cc4e8' : BORDE), background: on ? '#E6F1FB' : 'white', color: on ? AZUL : NAVY, fontWeight: on ? 500 : 400 }}>{on ? '✓ ' : ''}{String(f.nombre).toUpperCase()}</button>
      )})}
      {otras.length > 1 && <button onClick={() => setF([fincaActual.id, ...otras.map(f => f.id)])} style={miniLink}>Todas</button>}
    </div>
  )
  return (
    <div style={{ background: '#eef3f7', padding: '14px 16px', borderBottom: '0.5px solid #eef3f7' }}>
      {/* Precios guardados */}
      <div style={{ fontSize: '11px', fontWeight: 600, letterSpacing: '.05em', textTransform: 'uppercase', color: AZUL, marginBottom: '8px' }}>Precios guardados (por {cap(uCompra)})</div>
      <div style={{ display: 'flex', gap: '7px', flexWrap: 'wrap', alignItems: 'center' }}>
        {PLAZOS.map(pz => {
          const val0 = actuales[pz]; const act = pz === (plazoActivo ?? 0)
          return (
            <span key={pz} style={{ fontSize: '12px', borderRadius: '7px', padding: '4px 10px',
              background: act ? '#E6F1FB' : '#eef2f6', color: act ? AZUL : NAVY, fontWeight: act ? 500 : 400 }}>
              {PLAZO_LBL[pz].replace(' días', 'd')} {val0 == null ? '—' : dinero(aCompra(val0))}{act ? ' · activo' : ''}
            </span>
          )
        })}
        <button onClick={() => setEditar(e => !e)} style={miniLink}>{editar ? 'cerrar' : 'editar precios'}</button>
      </div>

      {editar && (
        <div style={{ marginTop: '12px', background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '10px', padding: '12px' }}>
          {hayCompra && (
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '10px' }}>
              <span style={{ fontSize: '12px', color: GRIS }}>Ingresar precio por:</span>
              {[['compra', UNIDAD[uCompra] || cap(uCompra)], ['conteo', UNIDAD[uCons] || cap(uCons)]].map(([id, txt]) => (
                <button key={id} onClick={() => cambiarEntrada(id)} style={{ fontSize: '12px', borderRadius: '20px', padding: '5px 12px', cursor: 'pointer', fontFamily: 'inherit', border: '0.5px solid ' + (entrada === id ? '#9cc4e8' : BORDE), background: entrada === id ? '#E6F1FB' : 'white', color: entrada === id ? AZUL : NAVY, fontWeight: entrada === id ? 500 : 400 }}>{txt}</button>
              ))}
              <span style={{ fontSize: '11px', color: GRIS, marginLeft: 'auto' }}>1 {cap(uCompra)} = {factor} {UNIDAD[uCons] || uCons}</span>
            </div>
          )}
          <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <Campo label="Este precio es de"><select value={plazoP} onChange={e => cambiarPlazoP(Number(e.target.value))} style={{ ...inp, width: '130px' }}>{PLAZOS.map(pz => <option key={pz} value={pz}>{PLAZO_LBL[pz]}</option>)}</select></Campo>
            <Campo label={`Precio por ${entrada === 'compra' ? (UNIDAD[uCompra] || cap(uCompra)) : (UNIDAD[uCons] || cap(uCons))}`}>
              <CampoNumero maxDec={6} autoFocus value={v} onChange={val => setV(val)} placeholder="—" style={{ ...inp, width: '120px', textAlign: 'right' }} />
              {equiv != null && <div style={{ fontSize: '10px', color: GRIS, marginTop: '3px', textAlign: 'right' }}>= {dinero(equiv)}/{entrada === 'compra' ? (UNIDAD[uCons] || uCons) : (UNIDAD[uCompra] || uCompra)}</div>}
            </Campo>
            <Campo label="Rige desde"><input type="date" value={desdeP} onChange={e => setDesdeP(e.target.value)} style={inp} /></Campo>
            <button disabled={!(val > 0) || selP.length === 0 || envP} onClick={async () => { setEnvP(true); await onGuardarPrecio({ [plazoP]: val }, entrada, desdeP, selP); setEnvP(false) }} style={{ ...btnPri, opacity: (!(val > 0) || selP.length === 0 || envP) ? 0.5 : 1 }}>{envP ? 'Guardando...' : 'Aplicar precio'}</button>
          </div>
          {chips(selP, setSelP)}
        </div>
      )}

      <div style={{ marginTop: '12px' }}><button onClick={onCancelar} style={btn}>Cerrar</button></div>
    </div>
  )
}

function EditorPlazo({ fincas, fincaActual, actual, onGuardar, onCancelar }) {
  const [plazo, setPlazo] = useState(actual ?? 0)
  const [desde, setDesde] = useState(hoyISO())
  const [enviando, setEnviando] = useState(false)
  const [sel, setSel] = useState([fincaActual.id])
  const otras = (fincas || []).filter(f => f.id !== fincaActual.id)
  const toggle = id => setSel(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id])
  return (
    <div style={{ background: '#eef3f7', padding: '12px', borderBottom: '0.5px solid #eef3f7' }}>
      <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <Campo label="Se compra a">
          <select value={plazo} onChange={e => setPlazo(Number(e.target.value))} style={{ ...inp, width: '130px' }}>
            {PLAZOS.map(pz => <option key={pz} value={pz}>{PLAZO_LBL[pz]}</option>)}
          </select>
        </Campo>
        <Campo label="Rige desde"><input type="date" value={desde} onChange={e => setDesde(e.target.value)} style={inp} /></Campo>
        <button disabled={sel.length === 0 || enviando} onClick={async () => { setEnviando(true); await onGuardar(plazo, desde, sel); setEnviando(false) }}
          style={{ ...btnPri, opacity: (sel.length === 0 || enviando) ? 0.5 : 1 }}>{enviando ? 'Guardando...' : 'Aplicar'}</button>
        <button onClick={onCancelar} style={btn}>Cancelar</button>
      </div>
      <div style={{ fontSize: '11px', color: GRIS, marginTop: '6px' }}>Desde esa fecha, todo lo que ingrese de este producto en la finca se costea a ese plazo. El bodeguero no lo ve.</div>
      {otras.length > 0 && (
        <div style={{ marginTop: '10px' }}>
          <div style={{ fontSize: '12px', color: GRIS, marginBottom: '6px' }}>Aplicar este plazo a:</div>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '12px', background: '#dbe6f0', borderRadius: '20px', padding: '5px 11px' }}>{String(fincaActual.nombre).toUpperCase()} (esta)</span>
            {otras.map(f => {
              const on = sel.includes(f.id)
              return (
                <button key={f.id} onClick={() => toggle(f.id)} style={{
                  fontSize: '12px', borderRadius: '20px', padding: '5px 11px', cursor: 'pointer', fontFamily: 'inherit',
                  border: '0.5px solid ' + (on ? '#9cc4e8' : BORDE), background: on ? '#E6F1FB' : 'white', color: on ? AZUL : NAVY, fontWeight: on ? 500 : 400 }}>
                  {on ? '✓ ' : ''}{String(f.nombre).toUpperCase()}
                </button>
              )
            })}
            {otras.length > 1 && (
              <button onClick={() => setSel([fincaActual.id, ...otras.map(f => f.id)])} style={miniLink}>Todas</button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function EditorUnidadFinca({ insumo, finca, fincas, presentaciones, actual, onNuevaPresentacion, onHecho, onError, onCancelar }) {
  const [presentacion, setPresentacion] = useState(actual.unidad_compra || 'Saco')
  const [contenido, setContenido] = useState(actual.contenido != null ? String(actual.contenido) : (actual.factor != null ? String(actual.factor) : ''))
  const [unidad, setUnidad] = useState(actual.unidad)           // se aplica en
  const [uCont, setUCont] = useState(actual.unidad_contenido || actual.unidad)  // unidad del contenido
  const [minimo, setMinimo] = useState(actual.stock_minimo != null ? String(actual.stock_minimo) : '')
  const [objetivo, setObjetivo] = useState(actual.stock_objetivo != null ? String(actual.stock_objetivo) : '')
  // Densidad: ratio "uApp por 1 uCont" que escribe el jefe. Solo se usa al cruzar familias.
  const uc0 = actual.unidad_contenido || actual.unidad
  const dInit = (insumo?.densidad != null && cruzaFamilia(uc0, actual.unidad))
    ? rDesdeDens(Number(insumo.densidad), uc0, actual.unidad) : null
  const [dens, setDens] = useState(dInit != null ? String(Math.round(dInit * 10000) / 10000) : '')
  const [enviando, setEnviando] = useState(false)
  const [sel, setSel] = useState([finca.id])
  const otras = (fincas || []).filter(f => f.id !== finca.id)
  const toggle = id => setSel(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id])

  // Conteo no cruza; masa<->líquido sí (con densidad). Solo se realinea
  // cuando uno de los dos lados es conteo.
  const cambiarUnidad = (u) => {
    setUnidad(u)
    const fu = U_FAMILIA(u), fc = U_FAMILIA(uCont)
    if (fu !== fc && (fu === 'conteo' || fc === 'conteo')) setUCont(u)
  }
  const cambiarUCont = (u) => {
    setUCont(u)
    const fu = U_FAMILIA(unidad), fc = U_FAMILIA(u)
    if (fu !== fc && (fu === 'conteo' || fc === 'conteo')) setUnidad(u)
  }
  // "Completo": aplicar por envase entero (1 = 1). Se cuenta en unidades.
  const cambiarAplica = (v) => {
    if (v === '__completo') { setUnidad('unidad'); setContenido('1'); setUCont('unidad') }
    else cambiarUnidad(v)
  }
  // ¿Está en modo "completo"? (se aplica en unidad, 1 por envase)
  const esCompleto = unidad === 'unidad' && numDec(contenido) === 1 && uCont === 'unidad'
  const cruza = cruzaFamilia(uCont, unidad)
  // densidad interna (kg/L = g/mL) desde el ratio escrito.
  const densD = cruza ? densInterna(numDec(dens), uCont, unidad) : null
  const factor = factorDe(contenido, uCont, unidad, densD)
  const listo = sel.length > 0 && presentacion.trim() && factor != null && factor > 0
                && (!cruza || (densD != null && densD > 0))

  async function aplicarUna(fid) {
    // 1) Si cambió la unidad de aplicación, convierte el histórico de esa finca.
    //    Cuando cruza masa<->líquido, p_por lleva la densidad (kg/L).
    if (unidad !== actual.unidad) {
      const { error } = await supabase.schema('produccion').rpc('fn_cambiar_unidad_insumo_finca',
        { p_insumo: insumo.id, p_finca: fid, p_nueva: unidad, ...(cruza && densD ? { p_por: densD } : {}) })
      if (error) return error
    }
    // 2) Guarda presentación, contenido, unidad y mínimo (factor calculado).
    const { error } = await supabase.schema('produccion').from('insumo_finca')
      .upsert({ insumo_id: insumo.id, finca_id: fid, unidad, unidad_compra: presentacion.trim(),
                contenido: numDec(contenido), unidad_contenido: uCont, factor,
                stock_minimo: numDec(minimo) > 0 ? numDec(minimo) : null,
                stock_objetivo: numDec(objetivo) > 0 ? numDec(objetivo) : null }, { onConflict: 'insumo_id,finca_id' })
    return error
  }

  async function guardar() {
    if (!listo) return
    setEnviando(true)
    for (const fid of sel) {
      const err = await aplicarUna(fid)
      if (err) { setEnviando(false); onError(err.message.replace(/^.*?:\s*/, '')); return }
    }
    setEnviando(false)
    const n = sel.length
    onHecho(n === 1 ? 'Actualizado para ' + String(finca.nombre).toUpperCase() + '.' : `Actualizado en ${n} fincas.`)
  }

  async function crearPresentacion() {
    const nom = window.prompt('Nueva presentación (ej. Galonera):')
    if (!nom || !nom.trim()) return
    const limpio = nom.trim().charAt(0).toUpperCase() + nom.trim().slice(1)
    await onNuevaPresentacion(limpio)
    setPresentacion(limpio)
  }

  return (
    <div style={{ background: '#eef3f7', padding: '12px', borderBottom: '0.5px solid #eef3f7' }}>
      <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <Campo label="Llega en">
          <select value={presentacion} onChange={e => e.target.value === '__nueva' ? crearPresentacion() : setPresentacion(e.target.value)} style={{ ...inp, width: '150px' }}>
            {[...new Set([presentacion, ...(presentaciones || [])])].filter(Boolean).map(pn => <option key={pn} value={pn}>{pn}</option>)}
            <option value="__nueva">+ crear presentación…</option>
          </select>
        </Campo>
        <Campo label="Cada una trae">
          <CampoNumero maxDec={6} value={contenido} onChange={v => setContenido(v)} placeholder="ej. 25" style={{ ...inp, width: '90px', textAlign: 'right' }} />
        </Campo>
        <Campo label="Unidad del contenido">
          <select value={uCont} onChange={e => cambiarUCont(e.target.value)} style={{ ...inp, width: '190px' }}>
            <optgroup label="Masa">{UNIDADES_APP.filter(u => U_FAMILIA(u) === 'masa').map(u => <option key={u} value={u}>{U_LABEL[u]}</option>)}</optgroup>
            <optgroup label="Líquido">{UNIDADES_APP.filter(u => U_FAMILIA(u) === 'liquido').map(u => <option key={u} value={u}>{U_LABEL[u]}</option>)}</optgroup>
            <optgroup label="Conteo">{UNIDADES_APP.filter(u => U_FAMILIA(u) === 'conteo').map(u => <option key={u} value={u}>{U_LABEL[u]}</option>)}</optgroup>
          </select>
        </Campo>
        <Campo label="Se aplica en">
          <select value={esCompleto ? '__completo' : unidad} onChange={e => cambiarAplica(e.target.value)} style={{ ...inp, width: '190px' }}>
            <optgroup label="Completo (envase entero)"><option value="__completo">{cap(presentacion || 'Envase')} completo</option></optgroup>
            <optgroup label="Masa">{UNIDADES_APP.filter(u => U_FAMILIA(u) === 'masa').map(u => <option key={u} value={u}>{U_LABEL[u]}</option>)}</optgroup>
            <optgroup label="Líquido">{UNIDADES_APP.filter(u => U_FAMILIA(u) === 'liquido').map(u => <option key={u} value={u}>{U_LABEL[u]}</option>)}</optgroup>
            <optgroup label="Conteo">{UNIDADES_APP.filter(u => U_FAMILIA(u) === 'conteo').map(u => <option key={u} value={u}>{U_LABEL[u]}</option>)}</optgroup>
          </select>
        </Campo>
      </div>

      {/* Densidad: aparece SOLO cuando cruza masa<->líquido. La etiqueta
          sigue la dirección elegida: "1 kg = ___ litros" o al revés. */}
      {cruza && (
        <div style={{ marginTop: '10px', background: '#FFF7E8', border: '0.5px solid #f0dcae',
                      borderRadius: '9px', padding: '10px 12px' }}>
          <div style={{ fontSize: '12px', color: '#8a5a12', marginBottom: '7px' }}>
            Este producto pasa de {U_FAMILIA(uCont) === 'masa' ? 'peso' : 'volumen'} a {U_FAMILIA(unidad) === 'masa' ? 'peso' : 'volumen'}.
            Dinos cuánto rinde para poder convertir:
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px' }}>
            <span>1 {UNIDAD[uCont] || uCont} =</span>
            <CampoNumero maxDec={6} value={dens} onChange={v => setDens(v)}
              placeholder="ej. 0.71" style={{ ...inp, width: '90px', textAlign: 'right' }} />
            <span>{UNIDAD[unidad] || unidad}</span>
          </div>
        </div>
      )}

      {factor != null && contenido && (
        <div style={{ fontSize: '12.5px', color: VERDE, background: '#E1F5EE', border: '0.5px solid #cfe9df', borderRadius: '9px', padding: '8px 11px', marginTop: '10px', display: 'inline-block' }}>
          {cruza ? 'Conversión' : 'Conversión automática'}: 1 {cap(presentacion)} = {contenido} {UNIDAD[uCont] || uCont} = <b>{Math.round(factor * 10000) / 10000} {UNIDAD[unidad] || unidad}</b>
        </div>
      )}

      <div style={{ marginTop: '10px', display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
        <Campo label={`Mínimo para alerta (${UNIDAD[unidad] || unidad})`}>
          <CampoNumero maxDec={2} value={minimo} onChange={v => setMinimo(v)} placeholder="opcional" style={{ ...inp, width: '150px', textAlign: 'right' }} />
        </Campo>
        <Campo label={`Objetivo / inventario ideal (${UNIDAD[unidad] || unidad})`}>
          <CampoNumero maxDec={2} value={objetivo} onChange={v => setObjetivo(v)} placeholder="opcional" style={{ ...inp, width: '150px', textAlign: 'right' }} />
        </Campo>
      </div>
      {numDec(minimo) > 0 && numDec(objetivo) > 0 && numDec(objetivo) < numDec(minimo) && (
        <div style={{ fontSize: '11px', color: ROJO, marginTop: '6px' }}>El objetivo debería ser mayor o igual que el mínimo.</div>
      )}

      {otras.length > 0 && (
        <div style={{ marginTop: '10px' }}>
          <div style={{ fontSize: '12px', color: GRIS, marginBottom: '6px' }}>Aplicar lo mismo a:</div>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '12px', background: '#dbe6f0', borderRadius: '20px', padding: '5px 11px' }}>{String(finca.nombre).toUpperCase()} (esta)</span>
            {otras.map(f => {
              const on = sel.includes(f.id)
              return (
                <button key={f.id} onClick={() => toggle(f.id)} style={{
                  fontSize: '12px', borderRadius: '20px', padding: '5px 11px', cursor: 'pointer', fontFamily: 'inherit',
                  border: '0.5px solid ' + (on ? '#9cc4e8' : BORDE), background: on ? '#E6F1FB' : 'white', color: on ? AZUL : NAVY, fontWeight: on ? 500 : 400 }}>
                  {on ? '✓ ' : ''}{String(f.nombre).toUpperCase()}
                </button>
              )
            })}
            {otras.length > 1 && (
              <button onClick={() => setSel([finca.id, ...otras.map(f => f.id)])} style={miniLink}>Todas</button>
            )}
          </div>
        </div>
      )}
      <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
        <button disabled={!listo || enviando} onClick={guardar} style={{ ...btnPri, opacity: (!listo || enviando) ? 0.5 : 1 }}>{enviando ? 'Guardando...' : 'Guardar'}</button>
        <button onClick={onCancelar} style={btn}>Cancelar</button>
      </div>
      {contenido && factor == null && <div style={{ fontSize: '11px', color: ROJO, marginTop: '6px' }}>El contenido debe estar en la misma familia que la unidad de aplicación.</div>}
    </div>
  )
}

// Editor de mínimo/objetivo por producto/finca (balanceado), en sacos.
function EditorMinBal({ producto, finca, fincas, actual, onHecho, onError, onCancelar }) {
  const [minimo, setMinimo] = useState(actual?.stock_minimo != null ? String(actual.stock_minimo) : '')
  const [objetivo, setObjetivo] = useState(actual?.stock_objetivo != null ? String(actual.stock_objetivo) : '')
  const [sel, setSel] = useState([finca.id])
  const [enviando, setEnviando] = useState(false)
  const otras = (fincas || []).filter(f => f.id !== finca.id)
  const toggle = id => setSel(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id])

  async function guardar() {
    setEnviando(true)
    const rows = sel.map(fid => ({
      producto_id: producto.id, finca_id: fid,
      stock_minimo: numDec(minimo) > 0 ? numDec(minimo) : null,
      stock_objetivo: numDec(objetivo) > 0 ? numDec(objetivo) : null,
    }))
    const { error } = await supabase.schema('produccion').from('producto_finca')
      .upsert(rows, { onConflict: 'producto_id,finca_id' })
    setEnviando(false)
    if (error) { onError(error.message); return }
    onHecho(sel.length === 1 ? 'Mínimo/objetivo guardado.' : `Aplicado a ${sel.length} fincas.`)
  }

  return (
    <div style={{ background: '#eef3f7', padding: '12px', borderBottom: '0.5px solid #eef3f7' }}>
      <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <Campo label="Mínimo para alerta (sacos)">
          <CampoNumero maxDec={2} value={minimo} onChange={v => setMinimo(v)} placeholder="opcional" style={{ ...inp, width: '150px', textAlign: 'right' }} />
        </Campo>
        <Campo label="Objetivo / inventario ideal (sacos)">
          <CampoNumero maxDec={2} value={objetivo} onChange={v => setObjetivo(v)} placeholder="opcional" style={{ ...inp, width: '150px', textAlign: 'right' }} />
        </Campo>
      </div>
      {numDec(minimo) > 0 && numDec(objetivo) > 0 && numDec(objetivo) < numDec(minimo) && (
        <div style={{ fontSize: '11px', color: ROJO, marginTop: '6px' }}>El objetivo debería ser mayor o igual que el mínimo.</div>
      )}
      {otras.length > 0 && (
        <div style={{ marginTop: '10px' }}>
          <div style={{ fontSize: '12px', color: GRIS, marginBottom: '6px' }}>Aplicar lo mismo a:</div>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '12px', background: '#dbe6f0', borderRadius: '20px', padding: '5px 11px' }}>{String(finca.nombre).toUpperCase()} (esta)</span>
            {otras.map(f => {
              const on = sel.includes(f.id)
              return <button key={f.id} onClick={() => toggle(f.id)} style={{ fontSize: '12px', borderRadius: '20px', padding: '5px 11px', cursor: 'pointer', fontFamily: 'inherit', border: '0.5px solid ' + (on ? '#9cc4e8' : BORDE), background: on ? '#E6F1FB' : 'white', color: on ? AZUL : NAVY, fontWeight: on ? 500 : 400 }}>{on ? '✓ ' : ''}{String(f.nombre).toUpperCase()}</button>
            })}
          </div>
        </div>
      )}
      <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
        <button disabled={enviando} onClick={guardar} style={{ ...btnPri, opacity: enviando ? 0.5 : 1 }}>{enviando ? 'Guardando...' : 'Guardar'}</button>
        <button onClick={onCancelar} style={btn}>Cancelar</button>
      </div>
    </div>
  )
}

// Configurar TODO de una: presentación, unidad, factor, mínimo, cantidad
// deseable y precio. Se aplica a TODAS las fincas activas; las excepciones
// ajustan la unidad de las que difieren (el factor se calcula solo).
const APP_UNIDADES = ['masa','liquido','conteo']
const famLbl = fam => fam === 'masa' ? 'Masa' : fam === 'liquido' ? 'Líquido' : 'Conteo'

// Popover "Copiar a otras fincas" — sirve para unidad y para precio.
function PopCopia({ tipo, origen, valor, otras, copia, setCopia, onAplicar, yaTiene }) {
  const esU = tipo === 'unidad'
  const acento = esU ? '#9a6a1b' : '#3f7d4e'
  const fondoTag = esU ? '#f6eddb' : '#eaf3ee'
  const bordeTag = esU ? '#e6d5ac' : '#cfe6d6'
  const sel = copia.sel || {}
  const marcadas = otras.filter(f => sel[f.id])
  const chocan = marcadas.filter(f => yaTiene(f.id))
  const toggle = fid => setCopia(c => ({ ...c, sel: { ...c.sel, [fid]: !c.sel[fid] } }))
  return (
    <div style={{ position: 'absolute', zIndex: 20, top: esU ? '66px' : '40px', [esU ? 'left' : 'right']: 0,
      minWidth: '240px', background: 'white', border: '0.5px solid #dfe7ee', borderRadius: '12px',
      boxShadow: '0 12px 32px rgba(20,50,75,.15)', padding: '13px 14px' }}>
      <span style={{ display: 'inline-block', fontSize: '10.5px', fontWeight: 700, color: acento,
        background: fondoTag, border: '0.5px solid ' + bordeTag, borderRadius: '6px', padding: '2px 7px', marginBottom: '9px' }}>
        {esU ? '◆ Unidad' : '● Precio'}
      </span>
      <div style={{ fontSize: '11.5px', color: '#7c8a97', margin: '0 0 9px' }}>
        Copiar {esU ? <>la unidad <b>{valor}</b></> : <>los precios de <b>{origen}</b></>} a:
      </div>
      <div style={{ maxHeight: '190px', overflowY: 'auto' }}>
        {otras.filter(f => f.id).map(f => (
          <label key={f.id} style={{ display: 'flex', alignItems: 'center', gap: '9px', fontSize: '13.5px', padding: '5px 2px', cursor: 'pointer', color: '#173a55' }}>
            <input type="checkbox" checked={!!sel[f.id]} onChange={() => toggle(f.id)} /> {f.nombre}
          </label>
        ))}
      </div>
      {chocan.length > 0 && (
        <div style={{ fontSize: '11.5px', color: '#b5462f', marginTop: '6px' }}>
          {chocan.length === 1
            ? `${chocan[0].nombre} ya tiene ${esU ? 'unidad' : 'precio'}, ¿Reemplazar?`
            : `${chocan.map(f => f.nombre).join(', ')} ya tienen ${esU ? 'unidad' : 'precio'}, ¿Reemplazar?`}
        </div>
      )}
      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginTop: '11px', borderTop: '0.5px solid #eef3f7', paddingTop: '11px' }}>
        <button disabled={marcadas.length === 0} onClick={onAplicar}
          style={{ background: marcadas.length ? '#173a55' : '#c3d0db', color: 'white', border: 'none', borderRadius: '8px', padding: '7px 14px', fontSize: '12.5px', fontFamily: 'inherit', cursor: marcadas.length ? 'pointer' : 'default' }}>
          Copiar {esU ? 'unidad' : 'precio'} a {marcadas.length}
        </button>
        <button onClick={() => setCopia(null)} style={{ background: 'none', border: 'none', color: '#7c8a97', fontSize: '12.5px', fontFamily: 'inherit', cursor: 'pointer' }}>Cancelar</button>
      </div>
    </div>
  )
}

// ── Editor de PRECIOS (rediseño) ────────────────────────────────────────────
// Bloque Estándar (todas) + bloques "Precio distinto" con selector de fincas.
// Guarda SOLO precios (nunca toca unidades). Solo re-guarda/recostea lo que
// realmente cambió, para no ensuciar el historial.
function EditorPrecios({ insumo, fincas, facFinca, presLabel, uAppLabel, factorStd, initStd, initGrupos, onHecho, onError, onRecosteo, onCancelar, onCambiarPresentacion,
  tablaPrecio = 'precio_insumo', tablaPlazo = 'plazo_insumo', colId = 'insumo_id', colPrecio = 'precio_unitario', conversion = true }) {
  const activas = fincas || []
  const sPrecios = src => Object.fromEntries(PLAZOS.map(pz => [pz, (src && src[pz] != null) ? String(src[pz]) : '']))
  const [std, setStd] = useState(() => ({ precios: sPrecios(initStd?.precios), plazoRige: initStd?.plazoRige ?? 0, desde: initStd?.desde || hoyISO() }))
  const [grupos, setGrupos] = useState(() => (initGrupos || []).map((g, i) => ({ id: 'g' + i, fincaIds: [...(g.fincaIds || [])], precios: sPrecios(g.precios), plazoRige: g.plazoRige ?? 0, desde: g.desde || hoyISO() })))
  const [enviando, setEnviando] = useState(false)
  const [toast, setToast] = useState(null)
  const [pickFor, setPickFor] = useState(null)
  const iniRef = useRef(null)
  useEffect(() => { iniRef.current = JSON.parse(JSON.stringify({ std, grupos })) }, [])   // eslint-disable-line

  const fincaNom = id => activas.find(f => f.id === id)?.nombre || ''
  const enGrupos = new Set(grupos.flatMap(g => g.fincaIds))
  const stdFincaIds = activas.filter(f => !enGrupos.has(f.id)).map(f => f.id)
  const facDe = fid => Number(facFinca?.[fid]) || Number(insumo.factor) || 1
  const convDisp = raw => { const r = numDec(raw); return (r > 0 && factorStd) ? (r / factorStd) : null }

  function perFinca(snap) {
    const m = {}; const us = new Set((snap.grupos || []).flatMap(g => g.fincaIds))
    activas.forEach(f => { if (!us.has(f.id)) m[f.id] = { precios: snap.std.precios, rige: snap.std.plazoRige, desde: snap.std.desde } })
    ;(snap.grupos || []).forEach(g => g.fincaIds.forEach(fid => m[fid] = { precios: g.precios, rige: g.plazoRige, desde: g.desde }))
    return m
  }
  const eq = (a, b) => Math.abs((numDec(String(a ?? '')) || 0) - (numDec(String(b ?? '')) || 0)) < 0.00001

  async function cerrarYAbrir(fincaIds, pz, rows, dfecha) {
    if (!fincaIds.length) return
    await supabase.schema('produccion').from(tablaPrecio).delete().eq(colId, insumo.id).eq('plazo', pz).in('finca_id', fincaIds).gte('vigente_desde', dfecha)
    await supabase.schema('produccion').from(tablaPrecio).update({ vigente_hasta: sumarDias(dfecha, -1) }).eq(colId, insumo.id).eq('plazo', pz).in('finca_id', fincaIds).lt('vigente_desde', dfecha).or('vigente_hasta.is.null,vigente_hasta.gte.' + dfecha)
    if (rows.length) { const { error } = await supabase.schema('produccion').from(tablaPrecio).insert(rows); if (error) throw error }
  }
  async function setRige(fincaIds, pz, dfecha) {
    if (!fincaIds.length) return
    await supabase.schema('produccion').from(tablaPlazo).delete().eq(colId, insumo.id).in('finca_id', fincaIds).gte('vigente_desde', dfecha)
    await supabase.schema('produccion').from(tablaPlazo).update({ vigente_hasta: sumarDias(dfecha, -1) }).eq(colId, insumo.id).in('finca_id', fincaIds).lt('vigente_desde', dfecha).or('vigente_hasta.is.null,vigente_hasta.gte.' + dfecha)
    const { error } = await supabase.schema('produccion').from(tablaPlazo).insert(fincaIds.map(fid => ({ [colId]: insumo.id, finca_id: fid, plazo: pz, vigente_desde: dfecha })))
    if (error) throw error
  }

  async function guardar() {
    for (const g of grupos) if (!g.fincaIds.length) { onError && onError('Un bloque de "precio distinto" no tiene fincas. Elige fincas o quítalo.'); return }
    setEnviando(true); setToast(null)
    try {
      const iniPF = perFinca(iniRef.current || { std, grupos })
      const bloques = [{ fincaIds: stdFincaIds, precios: std.precios, plazoRige: std.plazoRige, desde: std.desde }, ...grupos.map(g => ({ fincaIds: g.fincaIds, precios: g.precios, plazoRige: g.plazoRige, desde: g.desde }))]
      const recost = new Set(); const touchedAll = new Set(); let minDesde = null
      // Bloques (estándar + grupos) tocan fincas distintas, y cada plazo/rige es
      // independiente: se lanzan EN PARALELO para que guardar sea mucho más rápido.
      const resultados = await Promise.all(bloques.map(async b => {
        const dfe = b.desde || hoyISO()
        const touched = new Set()
        const ops = []
        for (const pz of PLAZOS) {
          const raw = numDec(b.precios?.[pz] || '')
          // SOLO las fincas de este bloque cuyo precio de ESTE plazo cambió de
          // verdad (valor distinto, o misma fecha movida). Un plazo vacío que
          // ya estaba vacío NO se toca → nunca borra un precio que no editaste.
          const chg = b.fincaIds.filter(fid => {
            const iniV = numDec(iniPF[fid]?.precios?.[pz] || '')
            return !eq(raw, iniV) || (raw > 0 && dfe !== (iniPF[fid]?.desde || ''))
          })
          if (!chg.length) continue
          chg.forEach(fid => touched.add(fid))
          if (raw > 0) ops.push(cerrarYAbrir(chg, pz, chg.map(fid => ({ [colId]: insumo.id, finca_id: fid, plazo: pz, [colPrecio]: raw / facDe(fid), vigente_desde: dfe })), dfe))
          else ops.push(supabase.schema('produccion').from(tablaPrecio).delete().eq(colId, insumo.id).eq('plazo', pz).in('finca_id', chg).is('vigente_hasta', null).then(({ error }) => { if (error) throw error }))
        }
        // Plazo que rige: solo las fincas cuyo "rige" cambió.
        let rige = b.plazoRige
        if (rige != null && !(numDec(b.precios?.[rige] || '') > 0)) { const c = PLAZOS.find(pz => numDec(b.precios?.[pz] || '') > 0); if (c != null) rige = c }
        const rigeChg = b.fincaIds.filter(fid => (b.plazoRige ?? 0) !== (iniPF[fid]?.rige ?? 0))
        if (rige != null && rigeChg.length) { rigeChg.forEach(fid => touched.add(fid)); ops.push(setRige(rigeChg, rige, dfe)) }
        await Promise.all(ops)
        return { dfe, touched }
      }))
      for (const { dfe, touched } of resultados) {
        if (touched.size) { if (dfe < hoyISO()) touched.forEach(fid => recost.add(fid)); if (!minDesde || dfe < minDesde) minDesde = dfe; touched.forEach(fid => touchedAll.add(fid)) }
      }
      if (onRecosteo && recost.size && minDesde) await onRecosteo(insumo.id, [...recost], minDesde)
      const nF = touchedAll.size
      iniRef.current = JSON.parse(JSON.stringify({ std, grupos }))
      setToast(nF ? `✓ Guardado · ${nF} finca${nF === 1 ? '' : 's'} actualizada${nF === 1 ? '' : 's'}` : '✓ Sin cambios que guardar')
      onHecho && onHecho()
    } catch (err) { onError && onError(err.message || 'No se pudo guardar.') }
    finally { setEnviando(false) }
  }

  // estilos
  const C = { azul: AZUL, ambar: '#b9801b', gris: GRIS, borde: '#e6edf3', navy: NAVY }
  const inpP = { border: '1px solid ' + C.borde, borderRadius: '9px', padding: '9px 10px', fontSize: '14px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontFamily: 'inherit', width: '100%', color: C.navy, background: '#fff' }
  const dateP = { border: '1px solid ' + C.borde, borderRadius: '9px', padding: '8px 10px', fontSize: '13px', fontFamily: 'inherit', color: C.navy }
  function PlzGrid({ obj, onP, onRige }) {
    return (
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: '9px' }}>
        {PLAZOS.map(pz => {
          const on = obj.plazoRige === pz
          return (
            <div key={pz} style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
              <span style={{ fontSize: '11px', color: C.gris, textAlign: 'center', fontWeight: 600 }}>{PLAZO_LBL[pz]}</span>
              <CampoNumero maxDec={6} value={obj.precios[pz] ?? ''} placeholder="—" onChange={v => onP(pz, v)}
                style={{ ...inpP, borderColor: on ? '#9cc4e8' : C.borde, boxShadow: on ? '0 0 0 2px rgba(13,108,176,.08)' : 'none' }} />
              <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px', fontSize: '10.5px', color: on ? C.azul : C.gris, fontWeight: on ? 600 : 400, cursor: 'pointer' }}>
                <input type="radio" checked={on} onChange={() => onRige(pz)} /> Rige
              </label>
            </div>
          )
        })}
      </div>
    )
  }

  return (
    <div style={{ padding: '14px 2px 4px' }}>
      {conversion ? (
      <div style={{ display: 'flex', alignItems: 'center', gap: '9px', flexWrap: 'wrap', fontSize: '12.5px', color: C.gris, marginBottom: '14px' }}>
        <span>Precios <b style={{ color: C.navy }}>por {cap1(presLabel)}</b></span><span style={{ color: '#aab8c6' }}>·</span>
        <span>1 {cap1(presLabel)} = <b style={{ color: C.navy }}>{Math.round((factorStd || 1) * 10000) / 10000} {uAppLabel}</b></span>
        {onCambiarPresentacion && <><span style={{ color: '#aab8c6' }}>·</span>
        <button onClick={onCambiarPresentacion} style={{ background: 'none', border: 'none', color: C.azul, cursor: 'pointer', fontFamily: 'inherit', fontWeight: 600, padding: 0, fontSize: '12px' }}>Cambiar</button></>}
      </div>
      ) : (
      <div style={{ fontSize: '12.5px', color: C.gris, marginBottom: '14px' }}>Precios <b style={{ color: C.navy }}>por {cap1(presLabel)}</b></div>
      )}

      {/* Estándar */}
      <div style={{ border: '1px solid #d5e3f2', borderRadius: '14px', marginBottom: '14px', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '12px 15px', background: '#f3f8fe', borderBottom: '1px solid #d5e3f2' }}>
          <span style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', padding: '3px 9px', borderRadius: '20px', background: '#e8f1fb', color: C.azul }}>Estándar</span>
          <span style={{ fontSize: '12.5px', fontWeight: 600 }}>Aplica a todas las fincas (menos las que elijas abajo)</span>
        </div>
        <div style={{ padding: '15px' }}>
          {PlzGrid({ obj: std, onP: (pz, v) => setStd(s => ({ ...s, precios: { ...s.precios, [pz]: v }, plazoRige: (s.plazoRige == null && numDec(v) > 0) ? pz : s.plazoRige })), onRige: pz => setStd(s => ({ ...s, plazoRige: pz })) })}
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '13px' }}>
            <label style={{ fontSize: '11px', color: C.gris }}>Rige desde</label>
            <input type="date" value={std.desde} max={hoyISO()} onChange={e => setStd(s => ({ ...s, desde: e.target.value }))} style={dateP} />
          </div>
        </div>
      </div>

      {/* Grupos de precio distinto */}
      {grupos.map(g => (
        <div key={g.id} style={{ border: '1px solid #e4d8c2', borderRadius: '14px', marginBottom: '14px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '12px 15px', background: '#fdf7ec', borderBottom: '1px solid #e4d8c2', borderTopLeftRadius: '13px', borderTopRightRadius: '13px' }}>
            <span style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', padding: '3px 9px', borderRadius: '20px', background: '#fdf4e3', color: C.ambar }}>Precio distinto</span>
            <span style={{ fontSize: '12.5px', fontWeight: 600 }}>Para las fincas que elijas</span>
            <button onClick={() => setGrupos(gs => gs.filter(x => x.id !== g.id))} style={{ marginLeft: 'auto', color: '#aab8c6', cursor: 'pointer', border: 'none', background: 'none', fontSize: '15px' }}>✕</button>
          </div>
          <div style={{ padding: '15px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '5px', position: 'relative' }}>
              <span style={{ fontSize: '12.5px', fontWeight: 600 }}>Fincas:</span>
              {g.fincaIds.map(fid => (
                <span key={fid} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: '#fdf4e3', border: '1px solid #ecd9b4', color: '#7a5410', fontSize: '12.5px', fontWeight: 600, borderRadius: '20px', padding: '5px 11px' }}>
                  {fincaNom(fid)}<span onClick={() => setGrupos(gs => gs.map(x => x.id !== g.id ? x : { ...x, fincaIds: x.fincaIds.filter(y => y !== fid) }))} style={{ cursor: 'pointer', color: '#b79a63', fontWeight: 700 }}>✕</span>
                </span>
              ))}
              <button onClick={() => setPickFor(pickFor === g.id ? null : g.id)} style={{ fontSize: '12.5px', color: C.azul, background: '#fff', border: '1px solid #bcd3ec', borderRadius: '20px', padding: '6px 13px', cursor: 'pointer', fontWeight: 600 }}>+ Elegir fincas ▾</button>
              {pickFor === g.id && (<>
                <div onClick={() => setPickFor(null)} style={{ position: 'fixed', inset: 0, zIndex: 19 }} />
                <div style={{ position: 'absolute', top: '36px', left: 0, zIndex: 20, background: '#fff', border: '1px solid ' + C.borde, borderRadius: '12px', boxShadow: '0 10px 30px rgba(11,42,68,.15)', padding: '8px', width: '230px', maxHeight: '260px', overflow: 'auto' }}>
                  {activas.map(f => {
                    const enOtro = enGrupos.has(f.id) && !g.fincaIds.includes(f.id)
                    const on = g.fincaIds.includes(f.id)
                    return (
                      <label key={f.id} style={{ display: 'flex', alignItems: 'center', gap: '9px', padding: '7px 9px', borderRadius: '8px', fontSize: '13px', cursor: enOtro ? 'default' : 'pointer', opacity: enOtro ? 0.4 : 1 }}>
                        <input type="checkbox" checked={on} disabled={enOtro} onChange={() => setGrupos(gs => gs.map(x => x.id !== g.id ? x : { ...x, fincaIds: on ? x.fincaIds.filter(y => y !== f.id) : [...x.fincaIds, f.id] }))} />
                        {f.nombre}{enOtro ? ' (en otro bloque)' : ''}
                      </label>
                    )
                  })}
                </div>
              </>)}
            </div>
            <div style={{ fontSize: '11px', color: C.gris, margin: '4px 0 14px' }}>Elige <b>una o varias</b> · todas tendrán este mismo precio.</div>
            {PlzGrid({ obj: g, onP: (pz, v) => setGrupos(gs => gs.map(x => x.id !== g.id ? x : { ...x, precios: { ...x.precios, [pz]: v }, plazoRige: (x.plazoRige == null && numDec(v) > 0) ? pz : x.plazoRige })), onRige: pz => setGrupos(gs => gs.map(x => x.id !== g.id ? x : { ...x, plazoRige: pz })) })}
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '13px' }}>
              <label style={{ fontSize: '11px', color: C.gris }}>Rige desde</label>
              <input type="date" value={g.desde} max={hoyISO()} onChange={e => setGrupos(gs => gs.map(x => x.id !== g.id ? x : { ...x, desde: e.target.value }))} style={dateP} />
            </div>
          </div>
        </div>
      ))}

      <button onClick={() => setGrupos(gs => [...gs, { id: 'g' + Date.now(), fincaIds: [], precios: sPrecios(null), plazoRige: 0, desde: hoyISO() }])}
        style={{ width: '100%', border: '1px dashed #cdd8e2', background: '#fafcfe', borderRadius: '12px', padding: '13px', color: C.ambar, fontWeight: 600, fontSize: '13.5px', cursor: 'pointer', marginBottom: '14px', fontFamily: 'inherit' }}>
        + Agregar otro precio distinto (para otras fincas)
      </button>

      <div style={{ display: 'flex', alignItems: 'center', gap: '13px', flexWrap: 'wrap' }}>
        <button disabled={enviando} onClick={guardar} style={{ background: C.azul, color: '#fff', border: 'none', borderRadius: '11px', padding: '12px 24px', fontSize: '14px', fontWeight: 650, cursor: enviando ? 'default' : 'pointer', fontFamily: 'inherit', opacity: enviando ? 0.6 : 1 }}>{enviando ? 'Guardando...' : 'Guardar precios'}</button>
        <button onClick={onCancelar} style={{ background: 'none', border: 'none', color: C.gris, fontSize: '13px', fontFamily: 'inherit', cursor: 'pointer' }}>Cerrar</button>
        {toast && <span style={{ display: 'flex', alignItems: 'center', gap: '8px', background: '#e7f6ef', border: '1px solid #bfe6d2', color: '#0F8A5F', borderRadius: '11px', padding: '9px 14px', fontSize: '13px', fontWeight: 600 }}>{toast}</span>}
      </div>
    </div>
  )
}

// ── Editor de MÍNIMOS (rediseño) ────────────────────────────────────────────
// Estándar (todas) + bloques "Mínimo distinto" con selector de fincas.
// Guarda SOLO stock_minimo / stock_objetivo (no toca unidad ni precio).
function EditorMinimos({ insumo, fincas, unitLabel, initStd, initGrupos, onError, onCancelar, tabla = 'insumo_finca', colId = 'insumo_id', upsertKey }) {
  const activas = fincas || []
  const [std, setStd] = useState(() => ({ min: initStd?.min != null ? String(initStd.min) : '', obj: initStd?.obj != null ? String(initStd.obj) : '' }))
  const [grupos, setGrupos] = useState(() => (initGrupos || []).map((g, i) => ({ id: 'g' + i, fincaIds: [...(g.fincaIds || [])], min: g.min != null ? String(g.min) : '', obj: g.obj != null ? String(g.obj) : '' })))
  const [enviando, setEnviando] = useState(false)
  const [toast, setToast] = useState(null)
  const [pickFor, setPickFor] = useState(null)
  const iniRef = useRef(null)
  useEffect(() => { iniRef.current = JSON.parse(JSON.stringify({ std, grupos })) }, [])   // eslint-disable-line

  const fincaNom = id => activas.find(f => f.id === id)?.nombre || ''
  const enGrupos = new Set(grupos.flatMap(g => g.fincaIds))
  const stdFincaIds = activas.filter(f => !enGrupos.has(f.id)).map(f => f.id)
  const perFinca = snap => { const m = {}; const us = new Set((snap.grupos || []).flatMap(g => g.fincaIds)); activas.forEach(f => { if (!us.has(f.id)) m[f.id] = { min: snap.std.min, obj: snap.std.obj } }); (snap.grupos || []).forEach(g => g.fincaIds.forEach(fid => m[fid] = { min: g.min, obj: g.obj })); return m }
  const nn = v => { const s = String(v ?? '').trim(); return s === '' ? null : (numDec(s) > 0 ? numDec(s) : null) }
  const eqN = (a, b) => (nn(a) ?? -1) === (nn(b) ?? -1)

  async function guardar() {
    for (const g of grupos) if (!g.fincaIds.length) { onError && onError('Un bloque de "mínimo distinto" no tiene fincas. Elige fincas o quítalo.'); return }
    setEnviando(true); setToast(null)
    try {
      const iniPF = perFinca(iniRef.current || { std, grupos })
      const bloques = [{ fincaIds: stdFincaIds, min: std.min, obj: std.obj }, ...grupos.map(g => ({ fincaIds: g.fincaIds, min: g.min, obj: g.obj }))]
      const touched = new Set()
      for (const b of bloques) {
        const chg = b.fincaIds.filter(fid => !eqN(b.min, iniPF[fid]?.min) || !eqN(b.obj, iniPF[fid]?.obj))
        if (!chg.length) continue
        if (upsertKey) {
          const { error } = await supabase.schema('produccion').from(tabla)
            .upsert(chg.map(fid => ({ [colId]: insumo.id, finca_id: fid, stock_minimo: nn(b.min), stock_objetivo: nn(b.obj) })), { onConflict: upsertKey })
          if (error) throw error
        } else {
          const { error } = await supabase.schema('produccion').from(tabla)
            .update({ stock_minimo: nn(b.min), stock_objetivo: nn(b.obj) })
            .eq(colId, insumo.id).in('finca_id', chg)
          if (error) throw error
        }
        chg.forEach(fid => touched.add(fid))
      }
      iniRef.current = JSON.parse(JSON.stringify({ std, grupos }))
      setToast(touched.size ? `✓ Guardado · ${touched.size} finca${touched.size === 1 ? '' : 's'}` : '✓ Sin cambios que guardar')
    } catch (err) { onError && onError(err.message || 'No se pudo guardar.') }
    finally { setEnviando(false) }
  }

  const inpN = { border: '1px solid #e6edf3', borderRadius: '9px', padding: '9px 10px', fontSize: '14px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontFamily: 'inherit', width: '90px', color: NAVY, background: '#fff' }
  function Campos({ obj, on }) {
    return (
      <>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '12px', flexWrap: 'wrap' }}>
          <div style={{ width: '230px' }}><div style={{ fontSize: '13px', fontWeight: 600 }}>Mínimo para reponer</div><div style={{ fontSize: '11px', color: GRIS, marginTop: '2px' }}>si baja de aquí, avisa "Por reponer"</div></div>
          <CampoNumero maxDec={2} value={obj.min ?? ''} placeholder="—" onChange={v => on('min', v)} style={inpN} /><span style={{ fontSize: '13px', color: GRIS }}>{unitLabel}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <div style={{ width: '230px' }}><div style={{ fontSize: '13px', fontWeight: 600 }}>Objetivo <span style={{ color: '#aab8c6', fontWeight: 400 }}>(opcional)</span></div><div style={{ fontSize: '11px', color: GRIS, marginTop: '2px' }}>cuánto querrías tener</div></div>
          <CampoNumero maxDec={2} value={obj.obj ?? ''} placeholder="—" onChange={v => on('obj', v)} style={inpN} /><span style={{ fontSize: '13px', color: GRIS }}>{unitLabel}</span>
        </div>
      </>
    )
  }

  return (
    <div style={{ padding: '14px 2px 4px' }}>
      <div style={{ border: '1px solid #d5e3f2', borderRadius: '14px', marginBottom: '14px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '12px 15px', background: '#f3f8fe', borderBottom: '1px solid #d5e3f2', borderTopLeftRadius: '13px', borderTopRightRadius: '13px' }}>
          <span style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', padding: '3px 9px', borderRadius: '20px', background: '#e8f1fb', color: AZUL }}>Estándar</span>
          <span style={{ fontSize: '12.5px', fontWeight: 600 }}>Aplica a todas las fincas (menos las que elijas abajo)</span>
        </div>
        <div style={{ padding: '15px' }}>{Campos({ obj: std, on: (k, v) => setStd(s => ({ ...s, [k]: v })) })}</div>
      </div>

      {grupos.map(g => (
        <div key={g.id} style={{ border: '1px solid #e4d8c2', borderRadius: '14px', marginBottom: '14px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '12px 15px', background: '#fdf7ec', borderBottom: '1px solid #e4d8c2', borderTopLeftRadius: '13px', borderTopRightRadius: '13px' }}>
            <span style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', padding: '3px 9px', borderRadius: '20px', background: '#fdf4e3', color: '#b9801b' }}>Mínimo distinto</span>
            <span style={{ fontSize: '12.5px', fontWeight: 600 }}>Para las fincas que elijas</span>
            <button onClick={() => setGrupos(gs => gs.filter(x => x.id !== g.id))} style={{ marginLeft: 'auto', color: '#aab8c6', cursor: 'pointer', border: 'none', background: 'none', fontSize: '15px' }}>✕</button>
          </div>
          <div style={{ padding: '15px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '14px', position: 'relative' }}>
              <span style={{ fontSize: '12.5px', fontWeight: 600 }}>Fincas:</span>
              {g.fincaIds.map(fid => (
                <span key={fid} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: '#fdf4e3', border: '1px solid #ecd9b4', color: '#7a5410', fontSize: '12.5px', fontWeight: 600, borderRadius: '20px', padding: '5px 11px' }}>
                  {fincaNom(fid)}<span onClick={() => setGrupos(gs => gs.map(x => x.id !== g.id ? x : { ...x, fincaIds: x.fincaIds.filter(y => y !== fid) }))} style={{ cursor: 'pointer', color: '#b79a63', fontWeight: 700 }}>✕</span>
                </span>
              ))}
              <button onClick={() => setPickFor(pickFor === g.id ? null : g.id)} style={{ fontSize: '12.5px', color: AZUL, background: '#fff', border: '1px solid #bcd3ec', borderRadius: '20px', padding: '6px 13px', cursor: 'pointer', fontWeight: 600 }}>+ Elegir fincas ▾</button>
              {pickFor === g.id && (<>
                <div onClick={() => setPickFor(null)} style={{ position: 'fixed', inset: 0, zIndex: 19 }} />
                <div style={{ position: 'absolute', top: '36px', left: 0, zIndex: 20, background: '#fff', border: '1px solid #e6edf3', borderRadius: '12px', boxShadow: '0 10px 30px rgba(11,42,68,.15)', padding: '8px', width: '230px', maxHeight: '260px', overflow: 'auto' }}>
                  {activas.map(f => { const enOtro = enGrupos.has(f.id) && !g.fincaIds.includes(f.id); const on = g.fincaIds.includes(f.id); return (
                    <label key={f.id} style={{ display: 'flex', alignItems: 'center', gap: '9px', padding: '7px 9px', borderRadius: '8px', fontSize: '13px', cursor: enOtro ? 'default' : 'pointer', opacity: enOtro ? 0.4 : 1 }}>
                      <input type="checkbox" checked={on} disabled={enOtro} onChange={() => setGrupos(gs => gs.map(x => x.id !== g.id ? x : { ...x, fincaIds: on ? x.fincaIds.filter(y => y !== f.id) : [...x.fincaIds, f.id] }))} />
                      {f.nombre}{enOtro ? ' (en otro bloque)' : ''}
                    </label>) })}
                </div>
              </>)}
            </div>
            {Campos({ obj: g, on: (k, v) => setGrupos(gs => gs.map(x => x.id !== g.id ? x : { ...x, [k]: v })) })}
          </div>
        </div>
      ))}

      <button onClick={() => setGrupos(gs => [...gs, { id: 'g' + Date.now(), fincaIds: [], min: '', obj: '' }])}
        style={{ width: '100%', border: '1px dashed #cdd8e2', background: '#fafcfe', borderRadius: '12px', padding: '13px', color: '#b9801b', fontWeight: 600, fontSize: '13.5px', cursor: 'pointer', marginBottom: '14px', fontFamily: 'inherit' }}>
        + Agregar otro mínimo distinto (para otras fincas)
      </button>

      <div style={{ display: 'flex', alignItems: 'center', gap: '13px', flexWrap: 'wrap' }}>
        <button disabled={enviando} onClick={guardar} style={{ background: AZUL, color: '#fff', border: 'none', borderRadius: '11px', padding: '12px 24px', fontSize: '14px', fontWeight: 650, cursor: enviando ? 'default' : 'pointer', fontFamily: 'inherit', opacity: enviando ? 0.6 : 1 }}>{enviando ? 'Guardando...' : 'Guardar mínimos'}</button>
        <button onClick={onCancelar} style={{ background: 'none', border: 'none', color: GRIS, fontSize: '13px', fontFamily: 'inherit', cursor: 'pointer' }}>Cerrar</button>
        {toast && <span style={{ display: 'flex', alignItems: 'center', gap: '8px', background: '#e7f6ef', border: '1px solid #bfe6d2', color: '#0F8A5F', borderRadius: '11px', padding: '9px 14px', fontSize: '13px', fontWeight: 600 }}>{toast}</span>}
      </div>
    </div>
  )
}

// Contenedor con pestañas: Precios (nuevo) + Unidad (editor actual sin precio) + Mínimos.
// Contenedor con pestañas para BALANCEADOS: Precios + Mínimos (sin Unidad,
// porque el balanceado siempre se compra y consume por saco).
function ConfigBalTabs(p) {
  const [tab, setTab] = useState('precios')
  const tb = (id, txt) => (
    <button onClick={() => setTab(id)} style={{ border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontSize: '14px',
      fontWeight: tab === id ? 650 : 500, padding: '10px 18px 12px', background: 'none', color: tab === id ? NAVY : GRIS,
      borderBottom: '2px solid ' + (tab === id ? AZUL : 'transparent'), marginBottom: '-1px' }}>{txt}</button>
  )
  return (
    <div style={{ background: '#fff', borderBottom: '0.5px solid #e6edf3' }}>
      <div style={{ display: 'flex', gap: '4px', borderBottom: '1px solid ' + BORDE, padding: '12px 18px 0' }}>
        {tb('precios', 'Precios')}{!p.soloPrecios && tb('minimos', 'Mínimos')}
      </div>
      <div style={{ padding: '2px 18px 14px' }}>
        {tab === 'precios' || p.soloPrecios
          ? <EditorPrecios insumo={p.producto} fincas={p.fincas} presLabel="saco" conversion={false}
              factorStd={1} initStd={p.initStd} initGrupos={p.initGrupos}
              tablaPrecio="precio_producto" tablaPlazo="plazo_producto" colId="producto_id" colPrecio="precio_saco"
              onHecho={p.onHechoPrecios} onError={p.onError} onRecosteo={p.onRecosteo} onCancelar={p.onCancelar} />
          : <EditorMinimos insumo={p.producto} fincas={p.fincas} unitLabel="sacos"
              initStd={p.minStd} initGrupos={p.minGrupos}
              tabla="producto_finca" colId="producto_id" upsertKey="producto_id,finca_id"
              onError={p.onError} onCancelar={p.onCancelar} />}
      </div>
    </div>
  )
}

function ConfigInsumoTabs(p) {
  const [tab, setTab] = useState('precios')
  const tb = (id, txt) => (
    <button onClick={() => setTab(id)} style={{ border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontSize: '14px',
      fontWeight: tab === id ? 650 : 500, padding: '10px 18px 12px', background: 'none', color: tab === id ? NAVY : GRIS,
      borderBottom: '2px solid ' + (tab === id ? AZUL : 'transparent'), marginBottom: '-1px' }}>{txt}</button>
  )
  return (
    <div style={{ background: '#fff', borderBottom: '0.5px solid #e6edf3' }}>
      <div style={{ display: 'flex', gap: '4px', borderBottom: '1px solid ' + BORDE, padding: '12px 18px 0' }}>
        {tb('precios', 'Precios')}{!p.soloPrecios && tb('config', 'Unidad')}{!p.soloPrecios && tb('minimos', 'Mínimos')}
      </div>
      {tab === 'precios' || p.soloPrecios
        ? <div style={{ padding: '2px 18px 14px' }}>
            <EditorPrecios insumo={p.insumo} fincas={p.fincas} facFinca={p.facFinca} presLabel={p.presLabel} uAppLabel={p.uAppLabel}
              factorStd={p.factorStd} initStd={p.initStd} initGrupos={p.initGrupos}
              onHecho={p.onHechoPrecios} onError={p.onError} onRecosteo={p.onRecosteo} onCancelar={p.onCancelar}
              onCambiarPresentacion={p.soloPrecios ? undefined : () => setTab('config')} />
          </div>
        : tab === 'minimos'
        ? <div style={{ padding: '2px 18px 14px' }}>
            <EditorMinimos insumo={p.insumo} fincas={p.fincas} unitLabel={p.minUnitLabel}
              initStd={p.minStd} initGrupos={p.minGrupos} onError={p.onError} onCancelar={p.onCancelar} />
          </div>
        : <div style={{ padding: '2px 18px 14px' }}>
            <EditorConfigTodo insumo={p.insumo} fincas={p.fincas} presentaciones={p.presentaciones} actual={p.actual}
              excIni={p.excIni} sinPrecio onHecho={p.onHecho} onError={p.onError} onRecosteo={p.onRecosteo} onCancelar={p.onCancelar} />
          </div>}
    </div>
  )
}

function EditorConfigTodo({ insumo, fincas, presentaciones, actual, excIni, sinPrecio, onHecho, onError, onCancelar, onRecosteo }) {
  const a = actual || {}
  const activas = (fincas || [])
  const [presentacion, setPresentacion] = useState(cap1(a.unidad_compra || insumo.unidad_compra) || 'Saco')
  const [presLista, setPresLista] = useState([...new Set((presentaciones || []).map(cap1))])
  const [contenido, setContenido] = useState(
    a.contenido != null ? String(a.contenido) : (a.factor != null ? String(a.factor) : (insumo.factor != null ? String(insumo.factor) : '')))
  // Solo aceptamos unidades de aplicación válidas; si la guardada es una
  // presentación (ej. "sacos"), dejamos en blanco para que elija bien.
  const uIni = a.unidad || insumo.unidad
  const uContIni = a.unidad_contenido || a.unidad || insumo.unidad
  const [uCont, setUCont] = useState(UNIDADES_APP.includes(uContIni) ? uContIni : 'kg')
  // "Envase entero" si la unidad no es de aplicación, o si es 'unidad' pero
  // con un peso de referencia en otra unidad (ej. 1 saco = 45 kg).
  const compIni = !UNIDADES_APP.includes(uIni) || (uIni === 'unidad' && uContIni && uContIni !== 'unidad')
  const [unidad, setUnidad] = useState(compIni ? '__completo' : uIni)   // '__completo' = envase entero
  // Precarga las excepciones ya guardadas (qué finca aplica distinto), para
  // que al abrir Configurar veas lo que pusiste antes.
  // Cada fila lleva un "grp": las fincas con la misma unidad se muestran juntas
  // en un bloque "Unidad distinta" (multi-selección, como en Precios/Mínimos).
  const [exc, setExc] = useState(() => {
    const byU = {}
    return (excIni || []).map(e => {
      const u = e.unidad || ''
      if (!byU[u]) byU[u] = 'g' + Object.keys(byU).length
      return { grp: byU[u], fincaId: e.fincaId, unidad: u, desde: e.desde || '',
        precios: e.precios || {}, plazoRige: e.plazoRige ?? null, abierto: !!e.abierto }
    })
  })
  // Popover de copiar: { tipo:'unidad'|'precio', idx, sel:{fincaId:true} }
  const [copia, setCopia] = useState(null)
  // Panel "Aplicar a varias fincas" a la vez.
  const bulkVacio = { open: false, fincas: {}, usarUnidad: false, unidad: '', usarPrecio: false, precios: {}, plazoRige: null, desde: '' }
  const [bulk, setBulk] = useState(bulkVacio)
  const [minimo, setMinimo] = useState(a.stock_minimo != null ? String(a.stock_minimo) : '')
  const [deseable, setDeseable] = useState(a.stock_objetivo != null ? String(a.stock_objetivo) : '')
  // Los precios guardados están por unidad de aplicación. Los precargamos
  // POR ENVASE (× factor), que es como los ingresaste, para que veas el
  // mismo número que pusiste.
  const facPre = Number(a.factor) || factorDe(
    a.contenido != null ? a.contenido : (a.factor != null ? a.factor : insumo.factor),
    a.unidad_contenido || a.unidad || insumo.unidad, a.unidad || insumo.unidad) || 1
  const [precios, setPrecios] = useState(() => {
    const p = {}; PLAZOS.forEach(pz => { const v = a.precios?.[pz]; if (v != null) p[pz] = String(Math.round(v * facPre * 10000) / 10000) }); return p
  })
  const [precioPor, setPrecioPor] = useState('presentacion')
  const [plazoActivo, setPlazoActivo] = useState(a.plazoActivo ?? 0)   // qué plazo rige ahora
  const [desde, setDesde] = useState(a.desde || hoyISO())   // precarga la fecha del precio actual
  const [enviando, setEnviando] = useState(false)
  // Snapshot de lo cargado al abrir, para recostear solo las fincas que cambiaron.
  const iniRef = useRef(null)
  if (iniRef.current === null) iniRef.current = { precios: { ...precios }, plazoActivo,
    exc: (exc || []).map(e => ({ fincaId: e.fincaId, plazoRige: e.plazoRige, precios: { ...(e.precios || {}) } })) }

  // Densidad del producto (kg/L). Se usa cuando alguna finca aplica en una
  // familia distinta (peso<->volumen). Global al producto.
  const [densD, setDensD] = useState(insumo?.densidad != null ? Number(insumo.densidad) : null)
  const [densTxt, setDensTxt] = useState('')  // texto que se está escribiendo
  const [eqTxt, setEqTxt] = useState({})      // grp -> equivalencia editable "1 envase = X unidad"

  const esComp = unidad === '__completo'
  // En "envase entero" se cuenta por la presentación. Se guarda como
  // 'unidad' (enum válido) y factor 1; la presentación se muestra aparte.
  const uStd = esComp ? 'unidad' : unidad
  const factor = esComp ? 1 : factorDe(contenido, uCont, unidad, densD)
  const listo = presentacion.trim() && factor != null && factor > 0
  const factorFinca = u => u === '__completo' ? 1 : factorDe(contenido, uCont, u, densD)

  // --- helpers de la sección "aplica distinto" ---
  const setRow = (i, campo, valor) => setExc(x => x.map((r, j) => j === i ? { ...r, [campo]: valor } : r))
  const setRowPrecio = (i, pz, valor) => setExc(x => x.map((r, j) => {
    if (j !== i) return r
    // El primer precio que escribe marca ese plazo como "el que rige".
    const plazoRige = (r.plazoRige == null && numDec(valor) > 0) ? pz : r.plazoRige
    return { ...r, precios: { ...r.precios, [pz]: valor }, plazoRige }
  }))
  const addExc = () => setExc(x => [...x, { fincaId: '', unidad: '', desde: '', precios: {}, plazoRige: null, abierto: false }])
  const rmExc = i => setExc(x => x.filter((_, j) => j !== i))
  const fincaNom = id => (activas.find(f => f.id === id)?.nombre) || 'esa finca'
  const rowTienePrecio = r => PLAZOS.some(pz => numDec(r.precios?.[pz] || '') > 0)
  // Abre el popover de copiar (unidad o precio) preseleccionando ninguna.
  const abrirCopia = (tipo, idx) => setCopia({ tipo, idx, sel: {} })
  // Aplica la copia: pega la unidad o los precios de la fila origen a las
  // fincas destino, creando su fila si no existe.
  const aplicarCopia = () => {
    if (!copia) return
    const origen = exc[copia.idx]; if (!origen) return
    const destinos = Object.keys(copia.sel).filter(fid => copia.sel[fid])
    setExc(x => {
      const arr = [...x]
      destinos.forEach(fid => {
        let j = arr.findIndex(r => r.fincaId === fid)
        if (j === -1) { arr.push({ fincaId: fid, unidad: '', desde: '', precios: {}, plazoRige: null, abierto: false }); j = arr.length - 1 }
        if (copia.tipo === 'unidad') arr[j] = { ...arr[j], unidad: origen.unidad }
        else arr[j] = { ...arr[j], precios: { ...origen.precios }, plazoRige: origen.plazoRige, desde: origen.desde || arr[j].desde, abierto: true }
      })
      return arr
    })
    setCopia(null)
  }

  // Aplica el cambio a TODAS las fincas marcadas de una sola vez.
  const bulkFincas = () => Object.keys(bulk.fincas).filter(id => bulk.fincas[id])
  const bulkPuede = bulkFincas().length > 0 && (bulk.usarUnidad || bulk.usarPrecio)
  function aplicarBulk() {
    const destinos = bulkFincas()
    if (!destinos.length) return
    setExc(x => {
      const arr = [...x]
      destinos.forEach(fid => {
        let j = arr.findIndex(r => r.fincaId === fid)
        if (j === -1) { arr.push({ fincaId: fid, unidad: '', desde: '', precios: {}, plazoRige: null, abierto: false }); j = arr.length - 1 }
        const upd = { ...arr[j] }
        if (bulk.usarUnidad) upd.unidad = bulk.unidad
        if (bulk.usarPrecio) { upd.precios = { ...bulk.precios }; upd.plazoRige = bulk.plazoRige; upd.abierto = true }
        if (bulk.desde) upd.desde = bulk.desde
        arr[j] = upd
      })
      return arr
    })
    setBulk(bulkVacio)
  }

  // --- Bloques "Unidad distinta" (multi-selección de fincas por bloque) ---
  const [pickFor, setPickFor] = useState(null)
  const zonaLbl = { jambeli: 'Jambelí', puna: 'Puná' }
  const zonasDisp = [...new Set(activas.map(f => f.zona))].filter(Boolean)
  const gruposU = () => {
    const order = [], map = {}
    exc.forEach(r => { if (!map[r.grp]) { map[r.grp] = { grp: r.grp, unidad: r.unidad || '', fincaIds: [] }; order.push(r.grp) } if (r.fincaId) map[r.grp].fincaIds.push(r.fincaId) })
    return order.map(g => map[g])
  }
  const enAlgunGrupo = new Set(exc.map(r => r.fincaId).filter(Boolean))
  const nuevoGrpId = () => 'g' + Date.now() + Math.random().toString(36).slice(2, 5)
  const addGrupoU = () => { const grp = nuevoGrpId(); setExc(x => [...x, { grp, fincaId: '', unidad: '', desde: '', precios: {}, plazoRige: null, abierto: false }]); setPickFor(grp) }
  const rmGrupoU = grp => setExc(x => x.filter(r => r.grp !== grp))
  const setUnidadGrupo = (grp, u) => setExc(x => x.map(r => r.grp === grp ? { ...r, unidad: u } : r))
  const quitarFincaGrupo = (grp, fid) => setExc(x => {
    let arr = x.filter(r => !(r.grp === grp && r.fincaId === fid))
    if (!arr.some(r => r.grp === grp)) { const u = (x.find(r => r.grp === grp)?.unidad) || ''; arr = [...arr, { grp, fincaId: '', unidad: u, desde: '', precios: {}, plazoRige: null, abierto: false }] }
    return arr
  })
  const agregarFincaGrupo = (grp, fid) => setExc(x => {
    if (x.some(r => r.grp === grp && r.fincaId === fid)) return x
    const u = (x.find(r => r.grp === grp)?.unidad) || ''
    const ph = x.findIndex(r => r.grp === grp && !r.fincaId)
    if (ph >= 0) { const arr = [...x]; arr[ph] = { ...arr[ph], fincaId: fid }; return arr }
    return [...x, { grp, fincaId: fid, unidad: u, desde: '', precios: {}, plazoRige: null, abierto: false }]
  })
  const toggleFincaGrupo = (grp, fid) => (exc.some(r => r.grp === grp && r.fincaId === fid) ? quitarFincaGrupo(grp, fid) : agregarFincaGrupo(grp, fid))
  const agregarZonaGrupo = (grp, zona) => setExc(x => {
    const yaUsadas = new Set(x.map(r => r.fincaId).filter(Boolean))
    const nuevas = activas.filter(f => f.zona === zona && !yaUsadas.has(f.id)).map(f => f.id)
    if (!nuevas.length) return x
    const u = (x.find(r => r.grp === grp)?.unidad) || ''
    let arr = [...x]
    nuevas.forEach(fid => {
      const ph = arr.findIndex(r => r.grp === grp && !r.fincaId)
      if (ph >= 0) arr[ph] = { ...arr[ph], fincaId: fid }
      else arr = [...arr, { grp, fincaId: fid, unidad: u, desde: '', precios: {}, plazoRige: null, abierto: false }]
    })
    return arr
  })

  async function crearPresentacion() {
    const nom = window.prompt('Nueva presentación (ej. Galonera):')
    if (!nom || !nom.trim()) return
    const limpio = cap1(nom.trim())
    await supabase.schema('produccion').from('presentacion').insert({ nombre: limpio })
    setPresLista(ps => [...new Set([...ps, limpio])].sort())
    setPresentacion(limpio)
  }

  // Precio por aplicación para un plazo dado y el factor de la finca.
  function precioAppDe(pz, fac) {
    const raw = numDec(precios[pz] || '')
    if (!(raw > 0) || !fac) return null
    return precioPor === 'presentacion' ? raw / fac : raw
  }
  const hayAlgunPrecio = PLAZOS.some(pz => numDec(precios[pz] || '') > 0)

  async function guardar() {
    if (!listo) { onError('Revisa la presentación y el contenido (factor).'); return }
    setEnviando(true)
    try {
      // Unidad/factor ACTUAL por finca: para NO reconvertir las que no cambian.
      // (Antes toda finca sin excepción se forzaba al estándar y, si su unidad
      // difería, intentaba convertir → error "No hay conversión..." al editar
      // SOLO el precio. Ahora una finca sin excepción conserva su unidad.)
      const { data: ufAct } = await supabase.schema('produccion').from('insumo_finca')
        .select('finca_id, unidad, factor, stock_minimo, stock_objetivo').eq('insumo_id', insumo.id)
      const uActual = {}, facActual = {}, minAct = {}, objAct = {}
      ;(ufAct || []).forEach(r => { uActual[r.finca_id] = r.unidad; facActual[r.finca_id] = Number(r.factor); minAct[r.finca_id] = r.stock_minimo; objAct[r.finca_id] = r.stock_objetivo })

      const excUnit = {}; exc.forEach(e => { if (e.fincaId && e.unidad) excUnit[e.fincaId] = e.unidad })
      const facMap = {}; const ids = []; const filas = []
      for (const f of activas) {
        // '__completo' es "envase entero": se guarda como 'unidad' (enum
        // válido) con factor 1, igual que el estándar.
        // Sin excepción: conserva su unidad actual (si la tiene); las fincas
        // NUEVAS heredan el estándar. Con excepción: la unidad elegida.
        const tieneExc = !!excUnit[f.id]
        // Sin excepción: hereda el estándar (uStd). Si el estándar NO cambió,
        // uStd === su unidad actual → no se convierte (abajo se salta). Si el
        // estándar cambió, se propaga (y las que no se puedan convertir se saltan).
        const uFinca = tieneExc ? (excUnit[f.id] === '__completo' ? 'unidad' : excUnit[f.id]) : uStd
        const facFinca = tieneExc ? factorFinca(excUnit[f.id]) : factor
        if (facFinca == null || facFinca <= 0) { onError(`Conversión inválida para ${f.nombre} (unidad de otra familia).`); setEnviando(false); return }
        facMap[f.id] = facFinca; ids.push(f.id)
        filas.push({ insumo_id: insumo.id, finca_id: f.id, unidad: uFinca, unidad_compra: presentacion.trim(),
          contenido: numDec(contenido) > 0 ? numDec(contenido) : 1, unidad_contenido: uCont, factor: facFinca,
          // Los mínimos se gestionan en su pestaña; aquí se CONSERVA el actual.
          stock_minimo: minAct[f.id] ?? null, stock_objetivo: objAct[f.id] ?? null })
      }
      // Toda finca a la que le cambió la unidad se convierte AQUÍ mismo con la
      // misma función que usa "Ajustar unidad". La equivalencia que necesita
      // (cuánto trae un saco, o la densidad) YA la tiene la app: se toma sola
      // del factor/densidad configurados. Solo se pregunta si de verdad falta.
      const convertidas = new Set()
      const fallaron = []      // fincas que no se pudieron convertir (se saltan, no abortan)
      const porCache = {}
      for (const fila of filas) {
        const antes = uActual[fila.finca_id] || insumo.unidad
        if (fila.unidad === antes) continue   // esa finca no cambia de unidad
        const nom = activas.find(f => f.id === fila.finca_id)?.nombre || 'esa finca'
        const famOld = U_FAMILIA(antes), famNew = U_FAMILIA(fila.unidad)
        // p_por sólo aplica a cambios "fuertes": hacia/desde conteo (usa el
        // factor = cuánto trae el envase) o peso<->volumen (usa la densidad).
        // lado medible del cambio (el que NO es conteo)
        const medible = famOld === 'conteo' ? fila.unidad : antes
        let pPor = null
        if (famOld === 'conteo' || famNew === 'conteo') {
          // "cuánto trae el envase": primero lo que acabas de escribir en el
          // form (cada envase trae X), si no, el factor ya guardado.
          if (numDec(contenido) > 0 && uCont === medible) pPor = numDec(contenido)
          else { const fv = facActual[fila.finca_id]; if (fv > 0 && fv !== 1) pPor = fv }
        } else if (famOld !== famNew) {
          pPor = numDec(densTxt) > 0 ? numDec(densTxt) : (Number(insumo.densidad) > 0 ? Number(insumo.densidad) : null)
        }
        const llamar = (por) => supabase.schema('produccion').rpc('fn_cambiar_unidad_insumo_finca',
          por != null ? { p_insumo: insumo.id, p_finca: fila.finca_id, p_nueva: fila.unidad, p_por: por }
                      : { p_insumo: insumo.id, p_finca: fila.finca_id, p_nueva: fila.unidad })
        let { error: eU } = await llamar(pPor)
        // Sólo si la app NO tenía el dato, se pregunta una vez por tipo de cambio.
        if (eU && /FALTA_POR|FALTA_DENSIDAD/.test(eU.message)) {
          const esDens = /FALTA_DENSIDAD/.test(eU.message)
          const clave = antes + '->' + fila.unidad
          let por = porCache[clave]
          if (por == null) {
            let resp
            if (esDens) {
              resp = window.prompt(`¿Cuántos kg pesa 1 litro de "${insumo.nombre}"?\n(densidad, para convertir peso ↔ volumen)`)
            } else {
              const conteoUnit = famOld === 'conteo' ? antes : fila.unidad
              const singular = { sacos: 'saco', unidad: 'envase' }[conteoUnit] || 'envase'
              resp = window.prompt(`¿Cuántos ${UNIDAD[medible] || medible} trae un ${singular} de "${insumo.nombre}"?\n(para convertir el histórico que ya tiene)`)
            }
            if (resp === null) { setEnviando(false); return }
            por = numDec(resp)
            if (!(por > 0)) { onError('Pon un número mayor que cero.'); setEnviando(false); return }
            porCache[clave] = por
          }
          ;({ error: eU } = await llamar(por))
        }
        // Si una finca no se puede convertir (ej. PRUEBA sin equivalencia), se
        // SALTA (conserva su unidad) y se avisa al final — ya no aborta todo.
        if (eU) { fallaron.push({ id: fila.finca_id, nom }); continue }
        convertidas.add(fila.finca_id)
      }
      const fallaronIds = new Set(fallaron.map(x => x.id))

      // 1) Unidades/mínimos. Las fincas que se acaban de convertir arriba ya
      //    tienen su unidad/factor correctos por la función: a esas NO se les
      //    reescribe la fila (para no pisar la conversión ni mandar unidad
      //    nula), solo se les actualiza el mínimo/objetivo aparte.
      // No se crea/pisa config de unidad para fincas que solo reciben precio y
      // no tienen fila propia (ej. PRUEBA): se les deja su config global. Solo
      // se escribe la fila si la finca cambió explícitamente o ya tenía una.
      const filasUpsert = filas.filter(fl => !convertidas.has(fl.finca_id) && !fallaronIds.has(fl.finca_id) && (excUnit[fl.finca_id] || uActual[fl.finca_id] != null))
      if (filasUpsert.length) {
        const { error: e1 } = await supabase.schema('produccion').from('insumo_finca').upsert(filasUpsert, { onConflict: 'insumo_id,finca_id' })
        if (e1) throw e1
      }
      for (const fl of filas) {
        if (!convertidas.has(fl.finca_id)) continue
        const { error: eS } = await supabase.schema('produccion').from('insumo_finca')
          .update({ stock_minimo: fl.stock_minimo, stock_objetivo: fl.stock_objetivo })
          .eq('insumo_id', fl.insumo_id).eq('finca_id', fl.finca_id)
        if (eS) throw eS
      }

      // 1b) Densidad del producto (para el puente peso<->volumen). Global.
      if (densD != null && densD > 0 && densD !== Number(insumo.densidad)) {
        const { error: eD } = await supabase.schema('produccion').from('insumo').update({ densidad: densD }).eq('id', insumo.id)
        if (eD) throw eD
      }

      // Cierra el precio anterior y abre el nuevo (con su fecha de vigencia).
      const cerrarYAbrir = async (fincaIds, pz, rows, dfecha) => {
        if (!fincaIds.length) return
        await supabase.schema('produccion').from('precio_insumo').delete()
          .eq('insumo_id', insumo.id).eq('plazo', pz).in('finca_id', fincaIds).gte('vigente_desde', dfecha)
        await supabase.schema('produccion').from('precio_insumo').update({ vigente_hasta: sumarDias(dfecha, -1) })
          .eq('insumo_id', insumo.id).eq('plazo', pz).in('finca_id', fincaIds).lt('vigente_desde', dfecha).or('vigente_hasta.is.null,vigente_hasta.gte.' + dfecha)
        const { error } = await supabase.schema('produccion').from('precio_insumo').insert(rows)
        if (error) throw error
      }

      // El precio se aplica desde la fecha elegida. Si es hacia atrás, el
      // pop-up de recosteo (por finca) se ofrece al terminar de guardar.
      const desdeGen = desde

      if (!sinPrecio) {
      // 2) Precios estándar por plazo. Si el plazo tiene precio, se abre;
      //    si quedó vacío/0, se BORRA el precio vigente de ese plazo.
      for (const pz of PLAZOS) {
        const raw = numDec(precios[pz] || '')
        if (raw > 0) {
          const rows = ids.map(fid => ({ insumo_id: insumo.id, finca_id: fid, plazo: pz,
            precio_unitario: precioPor === 'presentacion' ? raw / facMap[fid] : raw, vigente_desde: desdeGen }))
          await cerrarYAbrir(ids, pz, rows, desdeGen)
        } else {
          const { error: eDel } = await supabase.schema('produccion').from('precio_insumo').delete()
            .eq('insumo_id', insumo.id).eq('plazo', pz).in('finca_id', ids).is('vigente_hasta', null)
          if (eDel) throw eDel
        }
      }

      // 3) Excepciones de precio por finca (pisan el estándar). Cada finca
      //    puede tener precio propio en varios plazos, con su fecha.
      for (const e of exc) {
        if (!e.fincaId) continue
        const fac = facMap[e.fincaId]; if (!fac) continue
        const dfe = e.desde || desde
        for (const pz of PLAZOS) {
          const raw = numDec(e.precios?.[pz] || ''); if (!(raw > 0)) continue
          const precioApp = precioPor === 'presentacion' ? raw / fac : raw
          await cerrarYAbrir([e.fincaId], pz, [{ insumo_id: insumo.id, finca_id: e.fincaId, plazo: pz, precio_unitario: precioApp, vigente_desde: dfe }], dfe)
        }
      }

      // 4) Plazo que rige ahora. Estándar para todas; luego cada excepción
      //    con su propio "rige" pisa a su finca.
      // Si el plazo elegido para regir no tiene precio pero otro sí, se apunta
      // al primero con precio (así el catálogo muestra precio y el costeo funciona).
      let rigeStd = plazoActivo
      if (rigeStd != null && !(numDec(precios[rigeStd] || '') > 0)) {
        const conP = PLAZOS.find(pz => numDec(precios[pz] || '') > 0)
        if (conP != null) rigeStd = conP
      }
      const plazoRigeFinca = {}   // fincaId -> plazo, con su fecha
      exc.forEach(e => { if (e.fincaId && e.plazoRige != null) plazoRigeFinca[e.fincaId] = { pz: e.plazoRige, dfe: e.desde || desde } })
      if (rigeStd != null) {
        const stdIds = ids.filter(fid => !(fid in plazoRigeFinca))
        if (stdIds.length) {
          await supabase.schema('produccion').from('plazo_insumo').delete()
            .eq('insumo_id', insumo.id).in('finca_id', stdIds).gte('vigente_desde', desdeGen)
          await supabase.schema('produccion').from('plazo_insumo').update({ vigente_hasta: sumarDias(desdeGen, -1) })
            .eq('insumo_id', insumo.id).in('finca_id', stdIds).lt('vigente_desde', desdeGen).or('vigente_hasta.is.null,vigente_hasta.gte.' + desdeGen)
          const { error: e4 } = await supabase.schema('produccion').from('plazo_insumo')
            .insert(stdIds.map(fid => ({ insumo_id: insumo.id, finca_id: fid, plazo: rigeStd, vigente_desde: desdeGen })))
          if (e4) throw e4
        }
      }
      for (const [fid, { pz, dfe }] of Object.entries(plazoRigeFinca)) {
        await supabase.schema('produccion').from('plazo_insumo').delete()
          .eq('insumo_id', insumo.id).eq('finca_id', fid).gte('vigente_desde', dfe)
        await supabase.schema('produccion').from('plazo_insumo').update({ vigente_hasta: sumarDias(dfe, -1) })
          .eq('insumo_id', insumo.id).eq('finca_id', fid).lt('vigente_desde', dfe).or('vigente_hasta.is.null,vigente_hasta.gte.' + dfe)
        const { error: e5 } = await supabase.schema('produccion').from('plazo_insumo')
          .insert([{ insumo_id: insumo.id, finca_id: fid, plazo: pz, vigente_desde: dfe }])
        if (e5) throw e5
      }
      } // fin if (!sinPrecio)
      // Mensaje honesto: dice qué UNIDAD cambió (no el total de fincas tocadas).
      const nomUnid = [...convertidas].map(fid => activas.find(f => f.id === fid)?.nombre).filter(Boolean)
      let msgUnid = nomUnid.length ? `Unidad actualizada en ${nomUnid.length === 1 ? nomUnid[0] : nomUnid.length + ' fincas'}.` : 'Guardado.'
      if (fallaron.length) msgUnid += ` No se pudo convertir ${fallaron.map(x => x.nom).join(', ')} (falta la equivalencia) — se dejó su unidad.`
      await onHecho(sinPrecio ? msgUnid : (nomUnid.length || fallaron.length ? msgUnid : `Guardado en ${activas.length} fincas.`))
      // Recosteo: solo las fincas cuyo precio realmente cambió.
      if (!sinPrecio && onRecosteo && desde < hoyISO()) {
        const ini = iniRef.current || {}
        const numEq = (x, y) => Math.abs((numDec(String(x ?? '')) || 0) - (numDec(String(y ?? '')) || 0)) < 0.0001
        const excFincaIds = exc.filter(e => e.fincaId).map(e => e.fincaId)
        const generalIds = ids.filter(id => !excFincaIds.includes(id))
        const cambioGen = (plazoActivo ?? 0) !== (ini.plazoActivo ?? 0) || PLAZOS.some(pz => !numEq(precios[pz], ini.precios?.[pz]))
        const cambiadas = new Set()
        if (cambioGen) generalIds.forEach(id => cambiadas.add(id))
        exc.filter(e => e.fincaId).forEach(e => {
          const prev = (ini.exc || []).find(x => x.fincaId === e.fincaId)
          if (!prev || (e.plazoRige ?? 0) !== (prev.plazoRige ?? 0) || PLAZOS.some(pz => !numEq(e.precios?.[pz], prev.precios?.[pz]))) cambiadas.add(e.fincaId)
        })
        if (bulk.open) bulkFincas().forEach(id => cambiadas.add(id))
        if (cambiadas.size) await onRecosteo(insumo.id, [...cambiadas], desde)
      }
    } catch (err) { onError(err.message || 'No se pudo guardar.') }
    finally { setEnviando(false) }
  }

  const seccion = { background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '12px', padding: '15px 16px', marginBottom: '12px' }
  const tit = { fontSize: '11px', letterSpacing: '.05em', textTransform: 'uppercase', color: GRIS, margin: '0 0 13px', fontWeight: 600 }
  const usados = [...new Set([presentacion, ...presLista])].filter(Boolean)

  const filaU = { display: 'flex', alignItems: 'center', gap: '14px', marginBottom: '16px' }
  const etqU = { width: '210px', flexShrink: 0 }
  const kU = { fontSize: '13px', fontWeight: 600 }
  const dU = { fontSize: '11px', color: GRIS, marginTop: '2px' }
  const ctrlU = { flex: 1, display: 'flex', alignItems: 'center', gap: '10px' }
  // Mismo padding/estilo que Precios y Mínimos (no estirado: deja aire a los lados)
  const selBig = { ...inp, width: '230px', padding: '9px 11px', fontSize: '14px' }
  const resumenU = { background: '#f3f8fe', border: '1px solid #d5e3f2', borderRadius: '11px', padding: '12px 15px', fontSize: '13px', color: NAVY, marginTop: '16px' }
  return (
    <div style={{ padding: '14px 2px 4px' }}>
      <div style={{ fontSize: '12.5px', color: GRIS, marginBottom: '14px' }}>Cómo se compra el producto, cuánto trae y cómo se usa en la piscina.</div>

      {/* Estándar: unidad / presentación */}
      <div style={{ border: '1px solid #d5e3f2', borderRadius: '14px', marginBottom: '14px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '12px 15px', background: '#f3f8fe', borderBottom: '1px solid #d5e3f2', borderTopLeftRadius: '13px', borderTopRightRadius: '13px' }}>
          <span style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', padding: '3px 9px', borderRadius: '20px', background: '#e8f1fb', color: AZUL }}>Estándar</span>
          <span style={{ fontSize: '12.5px', fontWeight: 600 }}>Aplica a todas las fincas (menos las que elijas abajo)</span>
        </div>
        <div style={{ padding: '16px' }}>
          <div style={filaU}>
            <div style={etqU}><div style={kU}>1 · Cómo se compra</div><div style={dU}>el envase / presentación</div></div>
            <div style={ctrlU}>
              <select value={presentacion} onChange={e => e.target.value === '__nueva' ? crearPresentacion() : setPresentacion(e.target.value)} style={selBig}>
                {usados.map(pn => <option key={pn} value={pn}>{pn}</option>)}
                <option value="__nueva">＋ Agregar presentación…</option>
              </select>
            </div>
          </div>
          <div style={filaU}>
            <div style={etqU}><div style={kU}>{esComp ? '2 · Peso de referencia' : '2 · Cuánto trae'}</div><div style={dU}>{esComp ? 'peso de un envase' : 'contenido de un envase'}</div></div>
            <div style={ctrlU}>
              <CampoNumero maxDec={6} value={contenido} onChange={v => setContenido(v)} placeholder="ej. 45" style={{ ...inp, width: '110px', padding: '9px 11px', fontSize: '14px', textAlign: 'right' }} />
              <select value={uCont} onChange={e => { setUCont(e.target.value); if (!esComp && U_FAMILIA(e.target.value) !== U_FAMILIA(unidad)) setUnidad(e.target.value) }} style={selBig}>
                {APP_UNIDADES.map(fam => <optgroup key={fam} label={famLbl(fam)}>{UNIDADES_APP.filter(u => U_FAMILIA(u) === fam).map(u => <option key={u} value={u}>{U_LABEL[u]}</option>)}</optgroup>)}
              </select>
            </div>
          </div>
          <div style={{ ...filaU, marginBottom: 0 }}>
            <div style={etqU}><div style={kU}>3 · Cómo se usa</div><div style={dU}>unidad en que se aplica en piscina</div></div>
            <div style={ctrlU}>
              <select value={unidad} onChange={e => { const v = e.target.value; setUnidad(v); if (v && v !== '__completo' && U_FAMILIA(uCont) !== U_FAMILIA(v)) setUCont(v) }} style={{ ...selBig, borderColor: unidad ? BORDE : '#e0b64a' }}>
                <option value="">Elige la unidad…</option>
                <optgroup label="Por envase entero"><option value="__completo">Envase completo ({cap1(presentacion)})</option></optgroup>
                {APP_UNIDADES.map(fam => <optgroup key={fam} label={famLbl(fam)}>{UNIDADES_APP.filter(u => U_FAMILIA(u) === fam).map(u => <option key={u} value={u}>{U_LABEL[u]}</option>)}</optgroup>)}
              </select>
            </div>
          </div>
          {esComp ? (
            <div style={resumenU}>Se compra por <b>{cap1(presentacion)}</b> · se usa por <b>envase entero</b>{numDec(contenido) > 0 ? <> · 1 {cap1(presentacion)} = {contenido} {UNIDAD[uCont] || uCont}</> : null}</div>
          ) : factor != null && contenido ? (
            <div style={resumenU}>Se compra por <b>{cap1(presentacion)} de {contenido} {UNIDAD[uCont] || uCont}</b> · se aplica en <b>{UNIDAD[uStd] || uStd}</b> → <b>1 {cap1(presentacion)} = {Math.round(factor * 10000) / 10000} {UNIDAD[uStd] || uStd}</b></div>
          ) : null}
          {contenido && !esComp && factor == null && <div style={{ fontSize: '11px', color: ROJO, marginTop: '8px' }}>El contenido debe estar en la misma familia que la unidad de aplicación.</div>}
        </div>
      </div>

      {/* 2. Unidad distinta por finca — bloques con multi-selección (como Precios) */}
      {gruposU().map(g => {
        const facF = g.unidad && g.unidad !== '__completo' ? factorFinca(g.unidad) : null
        return (
        <div key={g.grp} style={{ border: '1px solid #e4d8c2', borderRadius: '14px', marginBottom: '14px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '12px 15px', background: '#fdf7ec', borderBottom: '1px solid #e4d8c2', borderTopLeftRadius: '13px', borderTopRightRadius: '13px' }}>
            <span style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', padding: '3px 9px', borderRadius: '20px', background: '#fdf4e3', color: AMBAR }}>Unidad distinta</span>
            <span style={{ fontSize: '12.5px', fontWeight: 600 }}>Para las fincas que elijas</span>
            <button onClick={() => rmGrupoU(g.grp)} style={{ marginLeft: 'auto', color: '#aab8c6', cursor: 'pointer', border: 'none', background: 'none', fontSize: '15px' }}>✕</button>
          </div>
          <div style={{ padding: '15px' }}>
            {/* Fincas: multi-selección + zona */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '5px', position: 'relative' }}>
              <span style={{ fontSize: '12.5px', fontWeight: 600 }}>Fincas:</span>
              {g.fincaIds.map(fid => (
                <span key={fid} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: '#fdf4e3', border: '1px solid #ecd9b4', color: '#7a5410', fontSize: '12.5px', fontWeight: 600, borderRadius: '20px', padding: '5px 11px' }}>
                  {fincaNom(fid)}<span onClick={() => quitarFincaGrupo(g.grp, fid)} style={{ cursor: 'pointer', color: '#b79a63', fontWeight: 700 }}>✕</span>
                </span>
              ))}
              <button onClick={() => setPickFor(pickFor === g.grp ? null : g.grp)} style={{ fontSize: '12.5px', color: AZUL, background: '#fff', border: '1px solid #bcd3ec', borderRadius: '20px', padding: '6px 13px', cursor: 'pointer', fontWeight: 600 }}>+ Elegir fincas ▾</button>
              {pickFor === g.grp && (<>
                <div onClick={() => setPickFor(null)} style={{ position: 'fixed', inset: 0, zIndex: 19 }} />
                <div style={{ position: 'absolute', top: '36px', left: 0, zIndex: 20, background: '#fff', border: '1px solid ' + BORDE, borderRadius: '12px', boxShadow: '0 10px 30px rgba(11,42,68,.15)', padding: '8px', width: '240px', maxHeight: '300px', overflow: 'auto' }}>
                  {zonasDisp.length > 1 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', paddingBottom: '8px', marginBottom: '6px', borderBottom: '1px solid ' + BORDE }}>
                      {zonasDisp.map(z => (
                        <button key={z} onClick={() => agregarZonaGrupo(g.grp, z)} style={{ textAlign: 'left', fontSize: '12.5px', color: AMBAR, fontWeight: 600, background: '#fdf7ec', border: '1px solid #ecd9b4', borderRadius: '8px', padding: '7px 10px', cursor: 'pointer', fontFamily: 'inherit' }}>+ Toda la zona {zonaLbl[z] || cap1(z)}</button>
                      ))}
                    </div>
                  )}
                  {activas.map(f => {
                    const enOtro = enAlgunGrupo.has(f.id) && !g.fincaIds.includes(f.id)
                    const on = g.fincaIds.includes(f.id)
                    return (
                      <label key={f.id} style={{ display: 'flex', alignItems: 'center', gap: '9px', padding: '7px 9px', borderRadius: '8px', fontSize: '13px', cursor: enOtro ? 'default' : 'pointer', opacity: enOtro ? 0.4 : 1 }}>
                        <input type="checkbox" checked={on} disabled={enOtro} onChange={() => toggleFincaGrupo(g.grp, f.id)} />
                        {f.nombre}{enOtro ? ' (en otro bloque)' : ''}
                      </label>
                    )
                  })}
                </div>
              </>)}
            </div>
            <div style={{ fontSize: '11px', color: GRIS, margin: '4px 0 16px' }}>Elige <b>una o varias</b> · todas se aplican en esta unidad.</div>

            {/* Cómo se usa */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
              <div style={{ width: '210px', flexShrink: 0 }}><div style={{ fontSize: '13px', fontWeight: 600 }}>Cómo se usa</div><div style={{ fontSize: '11px', color: GRIS, marginTop: '2px' }}>unidad en que se aplica</div></div>
              <select value={g.unidad} onChange={ev => setUnidadGrupo(g.grp, ev.target.value)} style={{ ...inp, width: '230px', padding: '9px 11px', fontSize: '14px' }}>
                <option value="">(igual al estándar)</option>
                <optgroup label="Por envase entero"><option value="__completo">Envase entero ({cap1(presentacion)})</option></optgroup>
                {APP_UNIDADES.map(fam => <optgroup key={fam} label={famLbl(fam)}>{UNIDADES_APP.filter(u => U_FAMILIA(u) === fam).map(u => <option key={u} value={u}>{U_LABEL[u]}</option>)}</optgroup>)}
              </select>
            </div>

            {g.unidad && (g.unidad === '__completo' ? (
              <div style={{ background: '#fdf7ec', border: '1px solid #e4d8c2', borderRadius: '11px', padding: '11px 14px', fontSize: '13px', color: '#7a5410', marginTop: '14px' }}>Se cuenta por <b>{cap1(presentacion)}</b> entero (envase completo).</div>
            ) : facF ? (
              cruzaFamilia(uCont, g.unidad) ? (
                <div style={{ background: '#fdf7ec', border: '1px solid #e4d8c2', borderRadius: '11px', padding: '11px 14px', fontSize: '13px', color: '#7a5410', marginTop: '14px', display: 'flex', alignItems: 'center', gap: '7px', flexWrap: 'wrap' }}>
                  1 {cap1(presentacion)} =
                  <CampoNumero maxDec={6} value={eqTxt[g.grp] != null ? eqTxt[g.grp] : String(Math.round(facF * 100) / 100)}
                    onChange={v => { setEqTxt(t => ({ ...t, [g.grp]: v })); const E = numDec(v), C = numDec(contenido); if (E > 0 && C > 0) { const r = E / C; setDensTxt(String(r)); setDensD(densInterna(r, uCont, g.unidad)) } }}
                    style={{ ...inp, width: '82px', textAlign: 'right', fontSize: '13px' }} />
                  <b>{UNIDAD[g.unidad] || g.unidad}</b>
                  <span style={{ color: '#9a7a3a', fontSize: '12px' }}>— cuánto rinde la {cap1(presentacion)} (editable)</span>
                </div>
              ) : (
                <div style={{ background: '#fdf7ec', border: '1px solid #e4d8c2', borderRadius: '11px', padding: '11px 14px', fontSize: '13px', color: '#7a5410', marginTop: '14px' }}>1 {cap1(presentacion)} = <b>{Math.round(facF * 100) / 100} {UNIDAD[g.unidad] || g.unidad}</b> (misma cantidad, otra unidad)</div>
              )
            ) : cruzaFamilia(uCont, g.unidad) ? (
              <div style={{ marginTop: '14px', background: '#FFF7E8', border: '1px solid #f0dcae', borderRadius: '11px', padding: '11px 13px' }}>
                <div style={{ fontSize: '12px', color: '#8a5a12', marginBottom: '6px' }}>
                  Pasa de {U_FAMILIA(uCont) === 'masa' ? 'peso' : 'volumen'} a {U_FAMILIA(g.unidad) === 'masa' ? 'peso' : 'volumen'}. Dinos cuánto rinde:
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '12.5px' }}>
                  <span>1 {UNIDAD[uCont] || uCont} =</span>
                  <CampoNumero maxDec={6} value={densTxt}
                    onChange={val => { setDensTxt(val); setDensD(densInterna(numDec(val), uCont, g.unidad)) }}
                    placeholder="ej. 0.71" style={{ ...inp, width: '80px', textAlign: 'right' }} />
                  <span>{UNIDAD[g.unidad] || g.unidad}</span>
                </div>
              </div>
            ) : (
              <div style={{ fontSize: '12px', color: ROJO, marginTop: '14px' }}>Esa unidad es de otra familia — no se puede convertir.</div>
            ))}

            <div style={{ marginTop: '12px', display: 'flex', gap: '9px', background: '#fdf7ec', border: '1px solid #e4d8c2', borderRadius: '10px', padding: '9px 12px', fontSize: '11.5px', color: '#7a5410', lineHeight: 1.5 }}>
              <span>⚠️</span><div>Cambiar la unidad de una finca con movimientos <b>convierte su histórico</b> para que no se descuadre. Si falta la equivalencia, te la pregunta una sola vez.</div>
            </div>
          </div>
        </div>
        )
      })}

      <button onClick={addGrupoU}
        style={{ width: '100%', border: '1px dashed #cdd8e2', background: '#fafcfe', borderRadius: '12px', padding: '13px', color: AMBAR, fontWeight: 600, fontSize: '13.5px', cursor: 'pointer', marginBottom: '14px', fontFamily: 'inherit' }}>
        + Agregar otra unidad distinta (para otras fincas)
      </button>

      {/* 3. Precio (oculto cuando este editor es solo unidad+mínimos) */}
      {!sinPrecio && (
      <div style={seccion}>
        <div style={tit}>3 · Precio</div>
        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: '12px' }}>
          <Campo label="¿El precio es por…?">
            <select value={precioPor} onChange={e => setPrecioPor(e.target.value)} style={{ ...inp, width: '210px' }}>
              <option value="presentacion">Envase entero ({cap1(presentacion)})</option>
              <option value="aplicacion">Unidad menor ({UNIDAD[uStd] || uStd})</option>
            </select>
          </Campo>
          <Campo label="Plazo que rige ahora">
            <select value={plazoActivo} onChange={e => setPlazoActivo(Number(e.target.value))} style={{ ...inp, width: '140px' }}>
              {PLAZOS.map(pz => <option key={pz} value={pz}>{PLAZO_LBL[pz]}</option>)}
            </select>
          </Campo>
          <Campo label="Desde cuándo rige">
            <input type="date" value={desde} max={hoyISO()} onChange={e => setDesde(e.target.value)} style={inp} />
          </Campo>
        </div>
        <div style={{ fontSize: '11px', color: GRIS, marginBottom: '6px' }}>Precio por plazo (llena solo los que apliquen):</div>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          {PLAZOS.map(pz => (
            <Campo key={pz} label={PLAZO_LBL[pz]}>
              <CampoNumero maxDec={6} value={precios[pz] ?? ''} placeholder="—"
                onChange={val => setPrecios(p => ({ ...p, [pz]: val }))}
                style={{ ...inp, width: '95px', textAlign: 'right' }} />
            </Campo>
          ))}
        </div>
        {hayAlgunPrecio && factor && (
          <div style={{ fontSize: '11.5px', color: GRIS, marginTop: '8px' }}>
            Se guarda convertido a precio por unidad menor. El precio anterior de cada plazo queda en el histórico; el nuevo rige desde la fecha (puede ser pasada).
          </div>
        )}
      </div>
      )}

      {/* Los mínimos se gestionan en la pestaña "Mínimos" (sección movida). */}

      <div style={{ display: 'flex', gap: '8px', marginTop: '4px', alignItems: 'center', flexWrap: 'wrap' }}>
        <button disabled={!listo || enviando} onClick={guardar} style={{ ...btnPri, opacity: (!listo || enviando) ? 0.5 : 1 }}>{enviando ? 'Guardando...' : 'Guardar'}</button>
        <button onClick={onCancelar} style={btn}>Cancelar</button>
        <span style={{ fontSize: '12px', color: GRIS, marginLeft: 'auto' }}>Se guardará en las {activas.length} fincas activas</span>
      </div>
    </div>
  )
}

// Configurar balanceado: precio por plazo (por saco), plazo activo,
// mínimo y objetivo. A todas las fincas de un golpe (con excepciones).
function EditorConfigBal({ producto, fincas, actual, onHecho, onError, onCancelar, onRecosteo }) {
  const a = actual || {}
  const activas = (fincas || [])
  const [precios, setPrecios] = useState(() => {
    const p = {}; PLAZOS.forEach(pz => { const v = a.precios?.[pz]; if (v != null) p[pz] = String(Math.round(v * 10000) / 10000) }); return p
  })
  const [plazoActivo, setPlazoActivo] = useState(a.plazoActivo ?? 0)
  const [desde, setDesde] = useState(a.desde || hoyISO())
  const [minimo, setMinimo] = useState(a.stock_minimo != null ? String(a.stock_minimo) : '')
  const [deseable, setDeseable] = useState(a.stock_objetivo != null ? String(a.stock_objetivo) : '')
  const [exc, setExc] = useState(() => (a.exc || []))   // [{fincaId, precio, plazo, desde}]
  const [enviando, setEnviando] = useState(false)
  // Snapshot de lo que se cargó al abrir, para saber QUÉ cambió (y recostear
  // solo esas fincas, no todas las que reciben el general).
  const iniRef = useRef(null)
  if (iniRef.current === null) iniRef.current = { precios: { ...precios }, plazoActivo,
    exc: exc.map(e => ({ fincaId: e.fincaId, plazoRige: e.plazoRige, precios: { ...(e.precios || {}) } })) }
  // Panel "Aplicar a varias fincas" (precio por saco a las fincas elegidas).
  const bulkVacio = { open: false, fincas: {}, precios: {}, plazoRige: 0, desde: '' }
  const [bulk, setBulk] = useState(bulkVacio)
  const bulkFincas = () => Object.keys(bulk.fincas).filter(id => bulk.fincas[id])
  const bulkPuede = bulkFincas().length > 0 && PLAZOS.some(pz => numDec(bulk.precios[pz] || '') > 0)

  async function cerrarYAbrirBal(fincaIds, pz, rows, dfe) {
    if (!fincaIds.length) return
    await supabase.schema('produccion').from('precio_producto').delete()
      .eq('producto_id', producto.id).eq('plazo', pz).in('finca_id', fincaIds).gte('vigente_desde', dfe)
    await supabase.schema('produccion').from('precio_producto').update({ vigente_hasta: sumarDias(dfe, -1) })
      .eq('producto_id', producto.id).eq('plazo', pz).in('finca_id', fincaIds).lt('vigente_desde', dfe).or('vigente_hasta.is.null,vigente_hasta.gte.' + dfe)
    const { error } = await supabase.schema('produccion').from('precio_producto').insert(rows)
    if (error) throw error
  }

  // "Agregar varias fincas": no guarda en la base; agrega/reemplaza filas en la
  // lista de abajo (se guarda todo junto al dar Guardar).
  function aplicarBulk() {
    const destinos = bulkFincas()
    if (!destinos.length) return
    const precios = {}
    PLAZOS.forEach(pz => { const v = bulk.precios[pz]; if (v != null && String(v).trim() !== '') precios[pz] = String(v) })
    let rige = bulk.plazoRige
    if (rige == null) { const c = PLAZOS.find(pz => numDec(bulk.precios[pz] || '') > 0); rige = c != null ? c : 0 }
    const nuevas = destinos.map(fid => ({ fincaId: fid, precios: { ...precios }, desde: bulk.desde || '', plazoRige: rige }))
    setExc(x => [...x.filter(r => !destinos.includes(r.fincaId)), ...nuevas])
    setBulk(bulkVacio)
  }

  async function guardar() {
    setEnviando(true)
    try {
      const ids = activas.map(f => f.id)
      // Fincas a las que aplica el precio GENERAL: TODAS las activas, incluidas
      // las que hoy no tienen precio. Las únicas que se excluyen del general
      // son las que el usuario puso abajo como distintas.
      const excFincaIds = exc.map(e => e.fincaId).filter(Boolean)
      const baseGen = (a.fincasGen && a.fincasGen.length) ? a.fincasGen
        : ((a.exc && a.exc.length) ? [] : ids)
      const idsGen = baseGen.filter(id => !excFincaIds.includes(id))

      // El precio se aplica desde la fecha elegida. Si es hacia atrás, el
      // pop-up de recosteo (por finca) se ofrece al terminar de guardar.
      const desdeGen = desde
      const idsConf = [...new Set([...idsGen, ...excFincaIds])]

      const cerrarYAbrir = async (fincaIds, pz, rows, dfe) => {
        if (!fincaIds.length) return
        await supabase.schema('produccion').from('precio_producto').delete()
          .eq('producto_id', producto.id).eq('plazo', pz).in('finca_id', fincaIds).gte('vigente_desde', dfe)
        await supabase.schema('produccion').from('precio_producto').update({ vigente_hasta: sumarDias(dfe, -1) })
          .eq('producto_id', producto.id).eq('plazo', pz).in('finca_id', fincaIds).lt('vigente_desde', dfe).or('vigente_hasta.is.null,vigente_hasta.gte.' + dfe)
        const { error } = await supabase.schema('produccion').from('precio_producto').insert(rows)
        if (error) throw error
      }
      const borrarAbierto = async (fincaIds, pz) => {
        if (!fincaIds.length) return
        const { error } = await supabase.schema('produccion').from('precio_producto').delete()
          .eq('producto_id', producto.id).eq('plazo', pz).in('finca_id', fincaIds).is('vigente_hasta', null)
        if (error) throw error
      }

      // 1) Mínimo/objetivo (independiente; si falta la tabla, no rompe).
      const pMin = supabase.schema('produccion').from('producto_finca').upsert(
        ids.map(fid => ({ producto_id: producto.id, finca_id: fid,
          stock_minimo: numDec(minimo) > 0 ? numDec(minimo) : null,
          stock_objetivo: numDec(deseable) > 0 ? numDec(deseable) : null })), { onConflict: 'producto_id,finca_id' })
        .then(() => {}, () => {})

      // 2) Precio GENERAL por plazo, solo a las fincas del general, en paralelo.
      const pPrecios = Promise.all(PLAZOS.map(async pz => {
        if (!idsGen.length) return
        const raw = numDec(precios[pz] || '')
        if (raw > 0) {
          await cerrarYAbrir(idsGen, pz, idsGen.map(fid => ({ producto_id: producto.id, finca_id: fid, plazo: pz, precio_saco: raw, vigente_desde: desdeGen })), desdeGen)
        } else {
          await borrarAbierto(idsGen, pz)
        }
      }))

      // 4) Plazo que rige. El general va a las fincas del general; cada finca
      //    distinta usa SU propio plazo que rige.
      let rigeStd = plazoActivo
      if (rigeStd != null && !(numDec(precios[rigeStd] || '') > 0)) {
        const conP = PLAZOS.find(pz => numDec(precios[pz] || '') > 0)
        if (conP != null) rigeStd = conP
      }
      const cerrarAbrirPlazo = async (fincaIds, plazoVal, dfe) => {
        if (!fincaIds.length) return
        await supabase.schema('produccion').from('plazo_producto').delete()
          .eq('producto_id', producto.id).in('finca_id', fincaIds).gte('vigente_desde', dfe)
        await supabase.schema('produccion').from('plazo_producto').update({ vigente_hasta: sumarDias(dfe, -1) })
          .eq('producto_id', producto.id).in('finca_id', fincaIds).lt('vigente_desde', dfe).or('vigente_hasta.is.null,vigente_hasta.gte.' + dfe)
        const { error } = await supabase.schema('produccion').from('plazo_producto')
          .insert(fincaIds.map(fid => ({ producto_id: producto.id, finca_id: fid, plazo: plazoVal, vigente_desde: dfe })))
        if (error) throw error
      }
      const pPlazo = cerrarAbrirPlazo(idsGen, rigeStd, desdeGen)

      await Promise.all([pMin, pPrecios, pPlazo])

      // 3) Distintas: EN PARALELO (cada finca y cada plazo son independientes).
      await Promise.all(exc.filter(e => e.fincaId).map(async e => {
        const dfe = e.desde || desde
        await Promise.all([
          ...PLAZOS.map(async pz => {
            const raw = numDec(e.precios?.[pz] || '')
            if (raw > 0) {
              await cerrarYAbrir([e.fincaId], pz, [{ producto_id: producto.id, finca_id: e.fincaId, plazo: pz, precio_saco: raw, vigente_desde: dfe }], dfe)
            } else {
              await borrarAbierto([e.fincaId], pz)
            }
          }),
          cerrarAbrirPlazo([e.fincaId], e.plazoRige ?? 0, dfe),
        ])
      }))

      await onHecho(`Configurado en ${idsConf.length} fincas.`)
      // Recosteo: solo se ofrece para las fincas cuyo precio REALMENTE cambió
      // (no todas las que reciben el general sin cambio).
      if (onRecosteo && desde < hoyISO()) {
        const ini = iniRef.current || {}
        const numEq = (x, y) => Math.abs((numDec(String(x ?? '')) || 0) - (numDec(String(y ?? '')) || 0)) < 0.0001
        const cambioGen = (plazoActivo ?? 0) !== (ini.plazoActivo ?? 0) || PLAZOS.some(pz => !numEq(precios[pz], ini.precios?.[pz]))
        const cambiadas = new Set()
        if (cambioGen) idsGen.forEach(id => cambiadas.add(id))
        exc.filter(e => e.fincaId).forEach(e => {
          const prev = (ini.exc || []).find(x => x.fincaId === e.fincaId)
          if (!prev || (e.plazoRige ?? 0) !== (prev.plazoRige ?? 0) || PLAZOS.some(pz => !numEq(e.precios?.[pz], prev.precios?.[pz]))) cambiadas.add(e.fincaId)
        })
        if (bulk.open) bulkFincas().forEach(id => cambiadas.add(id))
        if (cambiadas.size) await onRecosteo(producto.id, [...cambiadas], desde)
      }
    } catch (err) { onError(err.message || 'No se pudo guardar.') }
    finally { setEnviando(false) }
  }

  const seccion = { background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '12px', padding: '15px 16px', marginBottom: '12px' }
  const tit = { fontSize: '11px', letterSpacing: '.05em', textTransform: 'uppercase', color: GRIS, margin: '0 0 13px', fontWeight: 600 }

  return (
    <div style={{ background: '#f0f6f2', padding: '16px 18px', borderBottom: '0.5px solid #e6edf3' }}>
      <div style={{ fontSize: '14px', fontWeight: 600, color: VERDE, marginBottom: '14px' }}>Configurar {producto.nombre} <span style={{ fontWeight: 400, color: GRIS, fontSize: '12px' }}>· se compra y consume en sacos</span></div>

      {/* Precio */}
      <div style={seccion}>
        <div style={tit}>1 · Precio (por saco)</div>
        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: '12px' }}>
          <Campo label="Plazo que rige ahora">
            <select value={plazoActivo} onChange={e => setPlazoActivo(Number(e.target.value))} style={{ ...inp, width: '140px' }}>
              {PLAZOS.map(pz => <option key={pz} value={pz}>{PLAZO_LBL[pz]}</option>)}
            </select>
          </Campo>
          <Campo label="Desde cuándo rige">
            <input type="date" value={desde} max={hoyISO()} onChange={e => setDesde(e.target.value)} style={inp} />
          </Campo>
        </div>
        <div style={{ fontSize: '11px', color: GRIS, marginBottom: '6px' }}>Precio por saco, por plazo (llena solo los que apliquen):</div>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          {PLAZOS.map(pz => (
            <Campo key={pz} label={PLAZO_LBL[pz]}>
              <CampoNumero maxDec={6} value={precios[pz] ?? ''} placeholder="—"
                onChange={val => setPrecios(p => ({ ...p, [pz]: val }))} style={{ ...inp, width: '95px', textAlign: 'right' }} />
            </Campo>
          ))}
        </div>
      </div>

      {/* Excepciones */}
      <div style={{ ...seccion, borderColor: '#e8d9b8', background: '#FBF7EE' }}>
        <div style={{ ...tit, color: AMBAR }}>2 · ¿Alguna finca con precio distinto?</div>
        <div style={{ fontSize: '11.5px', color: GRIS, marginBottom: '13px' }}>Elige las fincas y su precio; se agregan a la lista de abajo (editable). Lo que dejes vacío usa el general. Todo se guarda al dar Guardar.</div>

        {/* Agregar fincas distintas (elige fincas + precio + cuál rige) */}
        {!bulk.open ? (
          <button onClick={() => setBulk({ ...bulkVacio, open: true })}
            style={{ border: '0.5px solid #d8c48f', background: '#fdf8ec', color: '#8a5a12', borderRadius: '9px',
                     padding: '9px 14px', fontFamily: 'inherit', fontSize: '13px', cursor: 'pointer', marginBottom: '14px' }}>
            ＋ Agregar fincas con precio distinto
          </button>
        ) : (
          <div style={{ border: '0.5px solid #d8c48f', background: '#fffdf7', borderRadius: '12px', padding: '15px 16px', marginBottom: '14px' }}>
            <div style={{ fontSize: '12px', fontWeight: 600, color: AMBAR, marginBottom: '10px' }}>Elige las fincas, su precio y cuál plazo rige</div>
            <label style={{ display: 'block', fontSize: '10px', letterSpacing: '.05em', color: GRIS, margin: '0 0 6px' }}>Fincas</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '7px', marginBottom: '14px' }}>
              {activas.map(f => {
                const on = !!bulk.fincas[f.id]
                return (
                  <button key={f.id} onClick={() => setBulk(b => ({ ...b, fincas: { ...b.fincas, [f.id]: !b.fincas[f.id] } }))}
                    style={{ border: '0.5px solid ' + (on ? NAVY : BORDE), background: on ? NAVY : 'white', color: on ? 'white' : NAVY,
                             borderRadius: '999px', padding: '6px 13px', fontFamily: 'inherit', fontSize: '13px', cursor: 'pointer' }}>
                    {f.nombre}{on ? ' ✓' : ''}
                  </button>
                )
              })}
            </div>
            <div style={{ fontSize: '11px', color: GRIS, marginBottom: '7px' }}>Precio por saco, por plazo — llena los que apliquen y marca cuál rige</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '8px', marginBottom: '14px' }}>
              {PLAZOS.map(pz => {
                const on = bulk.plazoRige === pz
                return (
                  <div key={pz} style={{ textAlign: 'center', border: '0.5px solid ' + (on ? '#e0cd9a' : 'transparent'), background: on ? '#fdf9ee' : 'transparent', borderRadius: '9px', padding: '6px 5px' }}>
                    <div style={{ fontSize: '10.5px', color: on ? AMBAR : GRIS, fontWeight: on ? 700 : 400, marginBottom: '4px' }}>{PLAZO_LBL[pz]}</div>
                    <CampoNumero maxDec={6} value={bulk.precios[pz] ?? ''} placeholder="—"
                      onChange={val => setBulk(b => ({ ...b, precios: { ...b.precios, [pz]: val }, plazoRige: b.plazoRige == null && numDec(val) > 0 ? pz : b.plazoRige }))}
                      style={{ ...inp, textAlign: 'right', padding: '6px' }} />
                    <label style={{ display: 'flex', alignItems: 'center', gap: '4px', justifyContent: 'center', fontSize: '10.5px', color: GRIS, marginTop: '5px', cursor: 'pointer' }}>
                      <input type="radio" name="bulkbal-rige" checked={on} onChange={() => setBulk(b => ({ ...b, plazoRige: pz }))} /> Rige
                    </label>
                  </div>
                )
              })}
            </div>
            <div style={{ display: 'flex', alignItems: 'end', gap: '16px', flexWrap: 'wrap' }}>
              <div>
                <label style={{ display: 'block', fontSize: '10px', letterSpacing: '.05em', color: GRIS, margin: '0 0 5px' }}>Rige desde</label>
                <input type="date" value={bulk.desde || ''} max={hoyISO()} onChange={e => setBulk(b => ({ ...b, desde: e.target.value }))} style={{ ...inp, width: '170px' }} />
              </div>
              <div style={{ display: 'flex', gap: '9px', marginLeft: 'auto' }}>
                <button onClick={() => setBulk(bulkVacio)} style={{ background: 'none', border: 'none', color: GRIS, fontSize: '13px', fontFamily: 'inherit', cursor: 'pointer' }}>Cancelar</button>
                <button onClick={aplicarBulk} disabled={!bulkPuede}
                  style={{ background: bulkPuede ? NAVY : '#c3d0db', color: 'white', border: 'none', borderRadius: '9px', padding: '9px 16px', fontSize: '13px', fontFamily: 'inherit', cursor: bulkPuede ? 'pointer' : 'default' }}>
                  Agregar {bulkFincas().length} finca{bulkFincas().length === 1 ? '' : 's'} a la lista
                </button>
              </div>
            </div>
            <div style={{ fontSize: '11px', color: GRIS, marginTop: '9px' }}>Se agregan a la lista de abajo, donde puedes ajustar cualquiera. Se guarda al dar Guardar.</div>
          </div>
        )}

        {exc.length > 0 && (
          <div style={{ fontSize: '11px', color: GRIS, marginBottom: '8px' }}>Cada columna es un plazo. Llena el precio de los plazos que apliquen; el "que rige" se elige arriba.</div>
        )}
        {exc.length > 0 && (
          <div style={{ overflowX: 'auto', paddingBottom: '4px' }}>
            <div style={{ minWidth: '900px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '150px repeat(5, 88px) 120px 122px 26px', gap: '8px', fontSize: '10px', color: GRIS, padding: '0 2px 5px', textTransform: 'uppercase' }}>
                <span>Finca</span>{PLAZOS.map(pz => <span key={pz} style={{ textAlign: 'right' }}>{PLAZO_LBL[pz]}</span>)}<span>Plazo que rige</span><span>Rige desde</span><span></span>
              </div>
              {exc.map((e, i) => (
                <div key={i} style={{ display: 'grid', gridTemplateColumns: '150px repeat(5, 88px) 120px 122px 26px', gap: '8px', alignItems: 'center', marginBottom: '8px' }}>
                  <select value={e.fincaId} onChange={ev => setExc(x => x.map((r, j) => j === i ? { ...r, fincaId: ev.target.value } : r))} style={inp}>
                    <option value="">Elegir finca</option>
                    {activas.map(f => <option key={f.id} value={f.id}>{f.nombre}</option>)}
                  </select>
                  {PLAZOS.map(pz => (
                    <CampoNumero key={pz} maxDec={6} value={e.precios?.[pz] ?? ''} placeholder="—"
                      onChange={val => setExc(x => x.map((r, j) => j === i ? { ...r, precios: { ...(r.precios || {}), [pz]: val } } : r))}
                      style={{ ...inp, textAlign: 'right', padding: '8px 6px' }} />
                  ))}
                  <select value={e.plazoRige ?? 0} onChange={ev => setExc(x => x.map((r, j) => j === i ? { ...r, plazoRige: Number(ev.target.value) } : r))} style={inp}>
                    {PLAZOS.map(pz => <option key={pz} value={pz}>{PLAZO_LBL[pz]}</option>)}
                  </select>
                  <input type="date" value={e.desde || ''} max={hoyISO()} onChange={ev => setExc(x => x.map((r, j) => j === i ? { ...r, desde: ev.target.value } : r))} style={inp} />
                  <button onClick={() => setExc(x => x.filter((_, j) => j !== i))} style={{ border: 'none', background: 'none', cursor: 'pointer', color: ROJO, fontSize: '16px' }}>✕</button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Alertas */}
      <div style={seccion}>
        <div style={tit}>3 · Alertas de inventario (sacos)</div>
        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <Campo label="Mínimo (sacos)"><CampoNumero maxDec={2} value={minimo} onChange={v => setMinimo(v)} placeholder="opcional" style={{ ...inp, width: '130px', textAlign: 'right' }} /></Campo>
          <Campo label="Cantidad deseable (sacos)"><CampoNumero maxDec={2} value={deseable} onChange={v => setDeseable(v)} placeholder="opcional" style={{ ...inp, width: '160px', textAlign: 'right' }} /></Campo>
        </div>
        <div style={{ fontSize: '11px', color: GRIS, marginTop: '7px' }}>Requiere haber corrido el SQL de balanceado (producto_finca). Si no, el mínimo/objetivo no se guarda (el precio sí).</div>
      </div>

      <div style={{ display: 'flex', gap: '8px', marginTop: '4px', alignItems: 'center', flexWrap: 'wrap' }}>
        <button disabled={enviando} onClick={guardar} style={{ ...btnPri, opacity: enviando ? 0.5 : 1 }}>{enviando ? 'Guardando...' : 'Guardar'}</button>
        <button onClick={onCancelar} style={btn}>Cancelar</button>
        <span style={{ fontSize: '12px', color: GRIS, marginLeft: 'auto' }}>Se guardará en las {activas.length} fincas activas</span>
      </div>
    </div>
  )
}

function Insignia({ children, color, bg }) {
  return <span style={{ fontSize: '10.5px', fontWeight: 600, background: bg, color, borderRadius: '6px', padding: '2px 8px', marginLeft: '8px' }}>{children}</span>
}

function FormaInsumo({ actual, onGuardar, onCancelar }) {
  const [nombre, setNombre] = useState(actual?.nombre || '')
  const [unidad, setUnidad] = useState(actual?.unidad || 'kg')
  const [proveedor, setProveedor] = useState(actual?.proveedor || '')
  const [categoria, setCategoria] = useState(actual?.categoria_presupuesto || '')
  const dist = actual ? (actual.unidad_compra && actual.unidad_compra !== actual.unidad) : false
  const [compraDistinta, setCompraDistinta] = useState(!!dist)
  const [unidadCompra, setUnidadCompra] = useState(dist ? actual.unidad_compra : '')
  const [factor, setFactor] = useState(dist ? String(actual.factor) : '')
  const [enviando, setEnviando] = useState(false)
  const soloNombre = !!actual   // al editar, aquí solo cambia el nombre y el proveedor; la unidad va por finca
  const listo = nombre.trim() && (soloNombre || !compraDistinta || (unidadCompra.trim() && numDec(factor) > 0))
  return (
    <div style={{ background: '#f7fafc', borderRadius: '10px', padding: '14px', marginTop: '10px' }}>
      <div style={{ display: 'flex', gap: '14px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <Campo label="Nombre"><input autoFocus value={nombre} onChange={e => setNombre(e.target.value)} style={{ ...inp, width: '220px' }} placeholder="Ej. Cal agrícola" /></Campo>
        {!soloNombre && <Campo label="Se aplica en (por defecto)"><select value={unidad} onChange={e => setUnidad(e.target.value)} style={{ ...inp, width: '160px' }}>{UNIDADES.map(u => <option key={u} value={u}>{UNIDAD[u]}</option>)}</select></Campo>}
        <Campo label="Proveedor (opcional)"><input value={proveedor} onChange={e => setProveedor(e.target.value)} style={{ ...inp, width: '200px' }} placeholder="Ej. Agripac" /></Campo>
        <Campo label="Categoría (cuadro presupuestal)"><select value={categoria} onChange={e => setCategoria(e.target.value)} style={{ ...inp, width: '180px', borderColor: categoria ? '#dce6ef' : '#e3b765', background: categoria ? 'white' : '#FDF8EE' }}><option value="">Sin clasificar</option>{CATS_INS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Campo>
      </div>
      {!soloNombre && (
        <>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', margin: '12px 0 0', fontSize: '13px', cursor: 'pointer' }}>
            <input type="checkbox" checked={compraDistinta} onChange={e => setCompraDistinta(e.target.checked)} /> Se compra en otra presentación (saco, tambor, botella…)
          </label>
          {compraDistinta && (
            <div style={{ display: 'flex', gap: '14px', alignItems: 'flex-end', flexWrap: 'wrap', marginTop: '10px' }}>
              <Campo label="Se compra por"><input value={unidadCompra} onChange={e => setUnidadCompra(e.target.value)} placeholder="ej. saco" style={{ ...inp, width: '150px' }} /></Campo>
              <Campo label={`Cada uno trae (${UNIDAD[unidad]})`}><CampoNumero maxDec={6} value={factor} onChange={v => setFactor(v)} placeholder="ej. 25" style={{ ...inp, width: '150px', textAlign: 'right' }} /></Campo>
            </div>
          )}
          <div style={{ fontSize: '11px', color: GRIS, marginTop: '6px' }}>Esta es la presentación por defecto. Cada finca puede ajustarla en su fila.</div>
        </>
      )}
      <div style={{ display: 'flex', gap: '9px', marginTop: '14px' }}>
        <button disabled={!listo || enviando} onClick={async () => { setEnviando(true); await onGuardar({ nombre, unidad, unidadCompra: compraDistinta ? unidadCompra : unidad, factor: compraDistinta ? numDec(factor) : 1, proveedor, categoria }); setEnviando(false) }}
          style={{ ...btnPri, opacity: (!listo || enviando) ? 0.5 : 1 }}>{enviando ? 'Guardando...' : 'Guardar'}</button>
        <button onClick={onCancelar} style={btn}>Cancelar</button>
      </div>
    </div>
  )
}

function FormaProducto({ actual, onGuardar, onCancelar }) {
  const [nombre, setNombre] = useState(actual?.nombre || '')
  const [nombreCorto, setNombreCorto] = useState(actual?.nombre_corto || '')
  const [marca, setMarca] = useState(actual?.marca || '')
  const [proveedor, setProveedor] = useState(actual?.proveedor || '')
  const [enviando, setEnviando] = useState(false)
  return (
    <div style={{ background: '#f7fafc', borderRadius: '10px', padding: '14px', marginTop: '10px', display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
      <Campo label="Nombre del balanceado"><input autoFocus value={nombre} onChange={e => setNombre(e.target.value)} placeholder="Ej. Nicovita 35" style={{ ...inp, width: '220px' }} /></Campo>
      <Campo label="Nombre corto (opcional)"><input value={nombreCorto} onChange={e => setNombreCorto(e.target.value)} placeholder="Ej. Nico 35" style={{ ...inp, width: '140px' }} /></Campo>
      <Campo label="Marca (opcional)"><input value={marca} onChange={e => setMarca(e.target.value)} placeholder="Ej. Nicovita" style={{ ...inp, width: '150px' }} /></Campo>
      <Campo label="Proveedor (opcional)"><input value={proveedor} onChange={e => setProveedor(e.target.value)} placeholder="Ej. Vitapro" style={{ ...inp, width: '150px' }} /></Campo>
      <button disabled={!nombre.trim() || enviando} onClick={async () => { setEnviando(true); await onGuardar({ nombre, nombreCorto, marca, proveedor }); setEnviando(false) }}
        style={{ ...btnPri, opacity: (!nombre.trim() || enviando) ? 0.5 : 1 }}>{enviando ? 'Guardando...' : 'Guardar'}</button>
      <button onClick={onCancelar} style={btn}>Cancelar</button>
    </div>
  )
}

function Campo({ label, children }) { return <div><div style={{ fontSize: '12px', color: GRIS, marginBottom: '5px' }}>{label}</div>{children}</div> }
const inp = { padding: '8px 11px', fontSize: '13px', fontFamily: 'inherit', border: '0.5px solid ' + BORDE, borderRadius: '9px', boxSizing: 'border-box', background: 'white' }
const btn = { background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '9px', padding: '7px 13px', fontFamily: 'inherit', fontSize: '13px', color: NAVY, cursor: 'pointer' }
const btnPri = { background: AZUL, color: 'white', border: 'none', borderRadius: '9px', padding: '9px 18px', fontFamily: 'inherit', fontSize: '14px', fontWeight: 500, cursor: 'pointer' }
const miniLink = { background: 'none', border: 'none', padding: '0 0 0 6px', cursor: 'pointer', color: AZUL, fontFamily: 'inherit', fontSize: '11px' }
const linkAccion = color => ({ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color, fontFamily: 'inherit', fontSize: '13px' })

// Informe de "doble precio": lista los productos (balanceado e insumos) que
// tienen precio puesto en un plazo que NO rige, o cuyo plazo que rige no
// tiene precio (se costea con un respaldo). Es el mapa para recostear: el
// caso LIMONVERDE, pero de todas las fincas de un vistazo. Solo lectura.
const PLAZO_LBL_DP = { 0: 'Contado', 30: '30 días', 60: '60 días', 90: '90 días', 120: '120 días' }

function InformeDoblePrecio({ fincas }) {
  const [abierto, setAbierto] = useState(false)
  const [casos, setCasos] = useState(null)   // null = no cargado todavía
  const [cargando, setCargando] = useState(false)
  const fincaIds = (fincas || []).map(f => f.id)
  const nombreFinca = id => (fincas || []).find(f => f.id === id)?.nombre || ''

  // Perezoso: no carga nada hasta que se abre (así no demora el Catálogo).
  function abrir() {
    setAbierto(v => !v)
    if (casos === null && !cargando) cargarCasos()
  }

  async function cargarCasos() {
      if (!fincaIds.length) { setCasos([]); return }
      setCargando(true)
      const [{ data: pp }, { data: zp }, { data: pi }, { data: zi }, { data: prods }, { data: insu }] = await Promise.all([
        supabase.schema('produccion').from('precio_producto').select('producto_id, finca_id, plazo, precio_saco, vigente_desde').in('finca_id', fincaIds).is('vigente_hasta', null),
        supabase.schema('produccion').from('plazo_producto').select('producto_id, finca_id, plazo').in('finca_id', fincaIds).is('vigente_hasta', null),
        supabase.schema('produccion').from('precio_insumo').select('insumo_id, finca_id, plazo, precio_unitario, vigente_desde').in('finca_id', fincaIds).is('vigente_hasta', null),
        supabase.schema('produccion').from('plazo_insumo').select('insumo_id, finca_id, plazo').in('finca_id', fincaIds).is('vigente_hasta', null),
        supabase.schema('produccion').from('producto').select('id, nombre'),
        supabase.schema('produccion').from('insumo').select('id, nombre'),
      ])
      const nomProd = {}; (prods || []).forEach(p => { nomProd[p.id] = p.nombre })
      const nomIns = {}; (insu || []).forEach(p => { nomIns[p.id] = p.nombre })

      const detecta = (precios, rigeRows, idCol, precioCol, nombres, tipo) => {
        const preP = {}
        ;(precios || []).forEach(x => {
          const k = x[idCol] + '|' + x.finca_id
          ;(preP[k] = preP[k] || {})[Number(x.plazo)] = { precio: Number(x[precioCol]), desde: x.vigente_desde }
        })
        const rigeP = {}
        ;(rigeRows || []).forEach(x => { rigeP[x[idCol] + '|' + x.finca_id] = Number(x.plazo) })
        const out = []
        Object.keys(preP).forEach(k => {
          const [itemId, fincaId] = k.split('|')
          const plazos = preP[k]
          if (!Object.keys(plazos).length) return
          const rige = rigeP[k] != null ? rigeP[k] : 0
          const usaPlazo = plazos[rige] ? rige : (plazos[0] ? 0 : null)
          const otros = Object.keys(plazos).map(Number).filter(pz => pz !== usaPlazo)
          const rigeSinPrecio = rigeP[k] != null && !plazos[rige]
          // Solo es problema cuando el plazo que rige NO tiene precio (se
          // costea con un respaldo). Tener precios en varios plazos es normal.
          if (rigeSinPrecio) {
            const ap = usaPlazo != null ? plazos[usaPlazo] : null
            out.push({
              tipo, fincaId, nombre: nombres[itemId] || '—',
              aplica: ap ? { precio: ap.precio, plazo: usaPlazo, desde: ap.desde } : null,
              otros: otros.sort((a, b) => a - b).map(pz => ({ plazo: pz, precio: plazos[pz].precio, desde: plazos[pz].desde })),
              rigeSinPrecio,
            })
          }
        })
        return out
      }
      const res = [
        ...detecta(pp, zp, 'producto_id', 'precio_saco', nomProd, 'Balanceado'),
        ...detecta(pi, zi, 'insumo_id', 'precio_unitario', nomIns, 'Insumo'),
      ]
      setCasos(res); setCargando(false)
  }

  const n = casos ? casos.length : null
  const porFinca = {}
  ;(casos || []).forEach(c => { (porFinca[c.fincaId] = porFinca[c.fincaId] || []).push(c) })
  return (
    <div style={{ border: '0.5px solid ' + (n ? '#ecd9b3' : BORDE), background: n ? '#FBF5E9' : 'white', borderRadius: '10px', margin: '0 0 14px', overflow: 'hidden' }}>
      <button onClick={abrir} style={{ width: '100%', textAlign: 'left', background: 'none', border: 'none', cursor: 'pointer', padding: '12px 15px', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
        <span style={{ color: n ? AMBAR : NAVY, fontWeight: 500, fontSize: '14px' }}>{abierto ? '▾' : '▸'} Revisar precios{n != null ? ` (${n})` : ''}</span>
        <span style={{ fontSize: '12px', color: GRIS }}>{cargando ? 'revisando…' : n === 0 ? 'todos cuadran con el plazo que rige' : n > 0 ? 'el plazo que rige no tiene precio — se costea con un respaldo' : 'clic para revisar'}</span>
      </button>
      {abierto && casos && casos.length > 0 && (
        <div style={{ padding: '0 15px 12px' }}>
          {Object.keys(porFinca).map(fid => (
            <div key={fid} style={{ marginBottom: '8px' }}>
              <div style={{ fontSize: '12px', fontWeight: 500, color: NAVY, margin: '6px 0 4px' }}>{nombreFinca(fid)}</div>
              {porFinca[fid].map((c, i) => (
                <div key={i} style={{ fontSize: '12.5px', color: NAVY, padding: '5px 0', borderTop: i ? '0.5px solid #ecd9b3' : 'none', display: 'flex', flexWrap: 'wrap', gap: '3px 10px' }}>
                  <span style={{ minWidth: '220px' }}><span style={{ color: GRIS, fontSize: '11px' }}>{c.tipo}</span> {c.nombre}</span>
                  <span>aplica <b style={{ fontWeight: 500 }}>{c.aplica ? dineroExacto(c.aplica.precio) : 'sin precio'}</b>{c.aplica ? ` (${PLAZO_LBL_DP[c.aplica.plazo]})` : ''}</span>
                  <span style={{ color: AMBAR }}>{c.rigeSinPrecio ? 'el plazo que rige no tiene precio' : 'también: ' + c.otros.map(o => `${dineroExacto(o.precio)} (${PLAZO_LBL_DP[o.plazo]})`).join(', ')}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      {abierto && casos && casos.length === 0 && (
        <div style={{ padding: '0 15px 12px', fontSize: '12.5px', color: VERDE }}>✓ Todos los precios cuadran con el plazo que rige.</div>
      )}
    </div>
  )
}
