import { useState, useEffect, useCallback, useMemo, useRef, Fragment } from 'react'
import { cargarLpsHist, lpsEn } from '../lib/lps'
import { procesarRecosteos } from '../lib/recosteoPendiente'
import { supabase } from '../lib/supabase'
import { confirmarAntesDeConteo } from '../lib/avisoConteo'
import { hoyISO, corta, num, numDec, miles, dinero, dineroExacto, sumarDias, LIBRAS_POR_SACO } from '../lib/fechas'
import PreciosBalanceado from './PreciosBalanceado'
import CampoNumero from '../components/CampoNumero'
import { reporteBodegaPDF, reporteBodegaPDFEsperando, reporteBodegaExcel } from '../lib/exportar'
import BotonDescargar from '../components/BotonDescargar'
import { TabU, Seg, GhostBtn, selChip, BuscadorFiltro } from '../components/controles'
import { FiltroPeriodo, tipoDeRango } from '../components/FlechasPeriodo'
import { cargarAnexoCierre, anexoCierre } from '../lib/cierres'
import TarjetaBajas from '../components/TarjetaBajas'
import TarjetaCierres from '../components/TarjetaCierres'

// Inventario de balanceado · igual que el de insumos, pero en sacos.
//
// El balanceado se compra en sacos y se aplica en libras. El saldo se
// lleva en sacos: baja con lo aplicado en las piscinas (libras ÷ libras_por_saco) y
// sube con los ingresos. Valorado por lotes (FIFO). Los dolares son
// solo para el jefe.

const NAVY = '#022847', AZUL = '#0D6CB0', BORDE = '#dce6ef', GRIS = '#7d8fa0'
const PLAZO_LBL = { 0: 'Contado', 30: '30 días', 60: '60 días', 90: '90 días', 120: '120 días' }
const ROJO = '#8A2F2E', VERDE = '#0F6E56', AMBAR = '#BA7517'
const COL_MOTIVO_BAJA = { Robo: '#B3261E', Merma: '#854F0B', Rotura: '#0D6CB0', 'Daño': '#3f8fce', Otro: '#7d8fa0' }
const colBaja = m => COL_MOTIVO_BAJA[m] || '#9fb0bf'
const primeroDelMes = iso => iso.slice(0, 8) + '01'
const primeroMesPasado = iso => { let y = +iso.slice(0, 4), m = +iso.slice(5, 7) - 1; if (m === 0) { m = 12; y-- }; return `${y}-${String(m).padStart(2, '0')}-01` }
const ddmm = iso => corta(iso).slice(0, 5)
const G_CONTEO = '1.6fr 1fr 130px 250px 120px'
const G_CONTEO_REC = '1.1fr 150px 95px 120px 235px 135px'  // recuento: con columna Equivalente
const G_CONTEO_EDIT = '1.0fr 130px 95px 215px 110px 100px 95px'  // editar: Había antes · Contó · Consumo · Dif · Queda
const MOTIVOS_DESCUADRE = ['Merma', 'Rotura', 'Robo', 'Error de registro', 'Otro']
const G_SALDO_J = '1fr 150px 130px 140px 110px'
const G_SALDO_B = '1fr 140px'
const G_MOV_J = '1.3fr repeat(8, 1fr)'
const G_MOV_B = '1.3fr repeat(7, 1fr)'
const G_DOS = '150px 1fr'

export default function InventarioBalanceado({ finca, esJefe, esJefeGlobal, abrirIngresos, abrirPrecios, onCorreccion }) {
  const [seccion, setSeccion] = useState('bodega')  // 'bodega' | 'ingresos' | 'precios'
  useEffect(() => { if (abrirIngresos) setSeccion('ingresos') }, [abrirIngresos])
  const [vista, setVista] = useState('saldo')       // 'saldo' | 'movimientos'
  const [modoMov, setModoMov] = useState('conteo')  // 'conteo' | 'fechas' — cómo elegir el período en "Qué se movió"
  const [periodoSel, setPeriodoSel] = useState(0)   // índice del período entre conteos
  // Al entrar a "Qué se movió" siempre arranca Por conteo, en el último conteo.
  useEffect(() => { if (vista === 'movimientos') { setModoMov('conteo'); setPeriodoSel(0) } }, [vista])
  const [busq, setBusq] = useState('')
  const [selProd, setSelProd] = useState([])   // varios productos marcados en el filtro
  // Con productos marcados, se ven SOLO esos (el texto solo busca en la lista).
  const coincide = nom => selProd.length ? selProd.includes(nom) : (!busq || String(nom).toLowerCase().includes(busq.toLowerCase()))
  const [alDia, setAlDia] = useState(hoyISO())
  const [desde, setDesde] = useState(primeroDelMes(hoyISO()))
  const [hasta, setHasta] = useState(hoyISO())
  // Borrador de fechas: los inputs escriben acá y recién al tocar "Aplicar" se
  // copian a desde/hasta/alDia (que dispara la carga). Así poner las fechas a mano
  // NO dispara una carga por cada cambio.
  const [fDesde, setFDesde] = useState(primeroDelMes(hoyISO()))
  const [fHasta, setFHasta] = useState(hoyISO())
  const [fAlDia, setFAlDia] = useState(hoyISO())
  // "aplicando" = la carga la pediste vos (Aplicar / preset). Solo entonces se
  // muestra el "Actualizando…" y se apaga la tabla. Las cargas automáticas cargan
  // calladas, sin molestar al cambiar de pantalla o de finca.
  const [aplicando, setAplicando] = useState(false)
  useEffect(() => { setFDesde(desde); setFHasta(hasta) }, [desde, hasta])
  useEffect(() => { setFAlDia(alDia) }, [alDia])
  // En "Cuánto hay", el PDF/Excel se ancla a la fecha "al": usa el mes de esa fecha
  // (01 → al), para que bodega y consumo del reporte cuadren con lo de pantalla.
  useEffect(() => { if (vista === 'saldo' && alDia) { setDesde(primeroDelMes(alDia)); setHasta(alDia) } }, [vista, alDia])
  // El detalle por lote depende de "hasta" y la finca; si cambian, limpiar caché.
  useEffect(() => { setLotesMov({}); setLotesPre({}); setLotesRange({}); setFlujoRango({}); setMovDet(null) }, [desde, hasta, finca.id])

  const [saldos, setSaldos] = useState([])
  const [valorFifo, setValorFifo] = useState({})
  const [valorFifoCierre, setValorFifoCierre] = useState({})  // valor del stock a la fecha de cierre del rango (para el reporte)
  // Hoja final del reporte: "Cierre del mes" (solo si el filtro es un mes completo y es jefe).
  // Se carga aparte, en segundo plano, para no frenar la pantalla.
  const [anexoMes, setAnexoMes] = useState(null)
  useEffect(() => {
    setAnexoMes(null)
    if (!esJefe || !finca?.id || !desde || !hasta || tipoDeRango(desde, hasta) !== 'mes') return
    let vivo = true
    const t = setTimeout(() => {
      cargarAnexoCierre({ fincaId: finca.id, fn: 'fn_cierres_mes_bal', desde }).then(a => { if (vivo) setAnexoMes(a) }).catch(() => {})
    }, 2000)
    return () => { vivo = false; clearTimeout(t) }
  }, [esJefe, finca?.id, desde, hasta])
  const [desglose, setDesglose] = useState({})
  const [abierto, setAbierto] = useState(null)
  const [movs, setMovs] = useState([])
  const [precios, setPrecios] = useState({})
  const [precioInfo, setPrecioInfo] = useState({})   // producto_id -> { aplicado, otros, semaforo, rigeSinPrecio }
  const [tomas, setTomas] = useState([])
  const [cargando, setCargando] = useState(true)
  const [aviso, setAviso] = useState(null)
  // Seguridad: si pediste carga (aplicando) pero no arrancó ninguna (el rango no
  // cambió), suelta el indicador a los 1.5s para que no quede pegado.
  useEffect(() => {
    if (aplicando && !cargando) { const t = setTimeout(() => setAplicando(false), 1500); return () => clearTimeout(t) }
  }, [aplicando, cargando])

  const [contando, setContando] = useState(false)
  // "Revisar bodega" (solo jefe): la misma pantalla de conteo, pero NO guarda nada
  // ni deja historial; solo sirve para ver la diferencia e imprimir la hoja.
  const [soloRevisar, setSoloRevisar] = useState(false)
  // Al salir de la revisión por cualquier lado, se borra lo anotado para que no
  // aparezca precargado en un conteo real.
  useEffect(() => {
    if (!contando && soloRevisar) { setSoloRevisar(false); setContado({}); setSueltas({}); setObs('') }
  }, [contando, soloRevisar])
  const [editToma, setEditToma] = useState(null)
  const [fecha, setFecha] = useState(hoyISO())
  const [obs, setObs] = useState('')
  const [contado, setContado] = useState({})        // sacos completos
  const [contadoExacto, setContadoExacto] = useState({})  // al editar: valor exacto guardado (el input muestra 2 decimales)
  const [sueltas, setSueltas] = useState({})         // libras sueltas
  const [contoDespues, setContoDespues] = useState(false) // conteo hecho DESPUÉS de alimentar ese día
  const [consumoDia, setConsumoDia] = useState({})   // producto_id -> sacos consumidos el día del conteo (editable)
  const [sistemaEdit, setSistemaEdit] = useState({}) // producto_id -> cantidad_sistema GUARDADA (al editar)
  const [consDiaRef, setConsDiaRef] = useState({})   // producto_id -> sacos consumidos REGISTRADOS HOY (referencia)
  const [saldoFecha, setSaldoFecha] = useState({})   // producto_id -> saldo del sistema A LA FECHA del conteo (conteo nuevo con fecha pasada)
  const [motivoDesc, setMotivoDesc] = useState({})   // motivo del descuadre
  const [motivoOtro, setMotivoOtro] = useState({})
  const [lps, setLps] = useState(LIBRAS_POR_SACO)    // libras por saco (del parámetro de la base)
  const [lpsHist, setLpsHist] = useState([])         // conversión por fecha (Marexport 55,1156 hasta oct-2026)
  useEffect(() => { let vivo = true; cargarLpsHist(finca.id).then(h => { if (vivo) setLpsHist(h) }); return () => { vivo = false } }, [finca.id])
  const lpsDia = d => lpsEn(lpsHist, lps, d)
  const [detToma, setDetToma] = useState(null)       // conteo expandido (ver descuadres)
  const [detLineas, setDetLineas] = useState({})
  const [guardando, setGuardando] = useState(false)
  const [nuevos, setNuevos] = useState([])
  const [guardandoNuevos, setGuardandoNuevos] = useState(false)
  const [conteoQuien, setConteoQuien] = useState({})   // producto_id -> {fecha, autor}
  const [iniRango, setIniRango] = useState({})         // producto_id -> {fecha, valor} del inventario inicial DENTRO del rango
  const [descMotivo, setDescMotivo] = useState({})     // producto_id -> motivo del descuadre (para el reporte)
  const [nombresU, setNombresU] = useState({})         // id usuario -> nombre
  const [lineasToma, setLineasToma] = useState({})     // toma_id -> [líneas completas] (resumen Conteos anteriores)
  const [consumoToma, setConsumoToma] = useState({})   // toma_id -> { porProd: {pid: $}, total } consumo del corte
  const [consumoDiaToma, setConsumoDiaToma] = useState({})  // toma_id -> { producto_id -> consumo del día (sacos) } en vivo
  const [corrigiendoDec, setCorrigiendoDec] = useState(null)
  const [sisDet, setSisDet] = useState(null)
  const [corrOpen, setCorrOpen] = useState(null)
  const [motivoEdit, setMotivoEdit] = useState(null)   // { tomaId, productoId } línea editando motivo
  const [motivoSel, setMotivoSel] = useState('')       // opción del dropdown
  const [motivoVal, setMotivoVal] = useState('')       // texto libre cuando es "Otro"
  const [contEdit, setContEdit] = useState(null)       // { tomaId, productoId } línea editando la cantidad contada
  const [contVal, setContVal] = useState('')           // valor físico tecleado
  const [contSaving, setContSaving] = useState(false)
  const [cortesAbiertos, setCortesAbiertos] = useState({})  // toma_id -> abierto/cerrado (resumen colapsable)
  const [conteoDet, setConteoDet] = useState(null)     // producto_id con detalle abierto
  const [lotes, setLotes] = useState({})               // producto_id -> [{fecha, cantidad, costo, valor}] (FIFO, solo jefe)
  const [iniForm, setIniForm] = useState(null)         // { productoId, cantidad, fecha } al cargar inventario inicial de un producto
  const [recosForm, setRecosForm] = useState(null)     // producto_id con la confirmación de recosteo abierta
  const [corrForm, setCorrForm] = useState(null)       // producto_id con el editor de corrección abierto
  const [bajaOpen, setBajaOpen] = useState(false)      // modal "Dar de baja" (robo/merma)
  const [bajas, setBajas] = useState([])               // bajas registradas (ajustes negativos con precio FIFO)
  const [bajasLotes, setBajasLotes] = useState({})     // baja_id -> [{fecha, precio, qty}] desglose FIFO por lote
  const [corrSaldo, setCorrSaldo] = useState('')       // saldo nuevo que se escribe al corregir
  const [corrMotivo, setCorrMotivo] = useState('')
  const [corrFecha, setCorrFecha] = useState('')
  const [corrUnidad, setCorrUnidad] = useState('sacos')  // 'sacos' | 'libras' — en qué unidad se escribe
  const [corrAjustes, setCorrAjustes] = useState([])     // correcciones (ajustes manuales) del producto
  const [guardandoCorr2, setGuardandoCorr2] = useState(false)
  const [recosteando, setRecosteando] = useState(false)
  const [verSinInv, setVerSinInv] = useState(false)    // mostrar también los productos sin inventario
  const [movDet, setMovDet] = useState(null)           // producto_id con el detalle por lote abierto en "Qué se movió"
  const [lotesMov, setLotesMov] = useState({})         // producto_id -> [{fecha, costo_unitario, plazo, entro, consumio, queda, es_conteo}]
  const [lotesPre, setLotesPre] = useState({})         // producto_id -> [{fecha, precio, sacos}] lotes consumidos ANTES del conteo del rango
  const [lotesRange, setLotesRange] = useState({})     // producto_id -> [{precio, sacos}] consumo DEL RANGO por lote (cuando no hay conteo dentro del rango)
  const [movAbierto, setMovAbierto] = useState({})     // 'productoId|entro'|'productoId|aplico' -> true
  const [entroDet, setEntroDet] = useState({})         // producto_id -> [{fecha, cant}] ingresos del rango (sacos)
  const [aplicoDet, setAplicoDet] = useState({})       // producto_id -> [{fecha, cant}] consumos del rango (sacos)
  const [saldoAntes, setSaldoAntes] = useState({})     // producto_id -> saldo víspera del último conteo del rango (Por fechas)
  const [conteosRango, setConteosRango] = useState({}) // producto_id -> [{fecha, conto, antes, dif}] conteos del rango (Por fechas)
  const [flujoRango, setFlujoRango] = useState({})     // producto_id -> {consumo:[{precio,sacos}], queda:[{precio,cant}]} flujo del rango sin conteo
  const [compDet, setCompDet] = useState({})           // 'productoId|fecha' -> {open, lotes} composición de un conteo
  // Carga por adelantado (no al abrir la flecha) los conteos del rango y el
  // saldo la víspera de cada uno, para que el ▸ salga al instante.
  useEffect(() => {
    if (modoMov !== 'fechas') { setConteosRango({}); setSaldoAntes({}); return }
    // Incluye el conteo del PRIMER día del rango: su sobró/faltó es de este período.
    const ts = tomas.filter(t => t.fecha >= desde && t.fecha <= hasta).sort((a, b) => (a.fecha < b.fecha ? -1 : 1))
    if (!ts.length) { setConteosRango({}); setSaldoAntes({}); return }
    let vivo = true
    ;(async () => {
      const { data: lins } = await supabase.schema('produccion').from('toma_balanceado_linea')
        .select('toma_id, producto_id, cantidad_contada, cantidad_sistema, diferencia').in('toma_id', ts.map(t => t.id))
      const antesPorFecha = {}
      await Promise.all(ts.map(t =>
        supabase.schema('produccion').rpc('fn_saldo_balanceado', { p_finca: finca.id, p_hasta: sumarDias(t.fecha, -1) })
          .then(r => { const m = {}; (r.data || []).forEach(x => { m[x.producto_id] = Number(x.saldo) }); antesPorFecha[t.fecha] = m })
      ))
      if (!vivo) return
      const porProd = {}
      ts.forEach(t => (lins || []).filter(l => l.toma_id === t.id).forEach(l => {
        const conto = Number(l.cantidad_contada)
        // Sistema y diferencia GUARDADOS del conteo (lo que el sistema decía ESE día),
        // no un recálculo en vivo con fn_saldo_balanceado (que difiere por movimientos
        // posteriores y mostraba falsos "Sobró/Faltó" en conteos que habían cuadrado).
        const antes = l.cantidad_sistema == null ? null : Number(l.cantidad_sistema)
        const dif = l.diferencia != null ? Number(l.diferencia) : (antes == null ? null : conto - antes)
        ;(porProd[l.producto_id] = porProd[l.producto_id] || []).push({ fecha: t.fecha, conto, antes, dif, esInicial: !!t.es_inicial })
      }))
      setConteosRango(porProd)
      setSaldoAntes(antesPorFecha[ts[ts.length - 1].fecha] || {})
    })()
    return () => { vivo = false }
  }, [modoMov, desde, hasta, finca.id, tomas])
  const [corrige, setCorrige] = useState(null)         // { productoId, fecha, plazo, actual } lote en corrección
  const [corrPrecio, setCorrPrecio] = useState('')     // nuevo precio por saco
  const [corrAdelante, setCorrAdelante] = useState(false)
  const [guardandoCorr, setGuardandoCorr] = useState(false)
  const ultimaCarga = useRef(0)                            // ts de la última carga, para el auto-actualizar al volver
  const cargaSeq = useRef(0)                               // nº de orden de carga: solo la última escribe en pantalla (evita carreras)

  const cargar = useCallback(async () => {
    if (!alDia || !desde || !hasta) { setCargando(false); return }   // fecha vacía: no consultar
    const myId = ++cargaSeq.current
    setCargando(true); setAviso(null)
    try {
      const [{ data: s, error: e }, { data: vf }, { data: m }, { data: p }, { data: t }, { data: dpz }, { data: par }, { data: lt }, { data: pzr }, { data: vfc }, { data: cuR }] = await Promise.all([
        supabase.schema('produccion').rpc('fn_saldo_balanceado', { p_finca: finca.id, p_hasta: alDia }),
        supabase.schema('produccion').rpc('fn_valor_bodega_bal_fifo', { p_finca: finca.id, p_hasta: alDia }),
        supabase.schema('produccion').rpc('fn_movimiento_balanceado', { p_finca: finca.id, p_desde: desde, p_hasta: hasta }),
        supabase.schema('produccion').from('precio_producto')
          .select('producto_id, plazo, precio_saco, vigente_desde').eq('finca_id', finca.id).is('vigente_hasta', null),
        supabase.schema('produccion').from('toma_balanceado')
          .select('id, fecha, observacion, es_inicial, creado_por, conto_despues_ui').eq('finca_id', finca.id).order('fecha', { ascending: false }).limit(12),
        supabase.schema('produccion').rpc('fn_saldo_balanceado_plazo', { p_finca: finca.id, p_hasta: alDia }),
        supabase.schema('produccion').from('finca').select('libras_por_saco').eq('id', finca.id).maybeSingle(),
        // Lotes por precio (FIFO): solo se piden si es jefe/contadora.
        esJefe ? supabase.schema('produccion').rpc('fn_lotes_balanceado', { p_finca: finca.id, p_hasta: alDia }) : Promise.resolve({ data: [] }),
        // Plazo que rige por producto (para verificar QUÉ precio se aplica).
        supabase.schema('produccion').from('plazo_producto')
          .select('producto_id, plazo, vigente_desde').eq('finca_id', finca.id).is('vigente_hasta', null),
        // Valor del stock A LA FECHA DE CIERRE del rango (para el reporte), SIEMPRE
        // a la fecha hasta, así el reporte nunca mezcla el valor de hoy con el saldo
        // del cierre.
        supabase.schema('produccion').rpc('fn_valor_bodega_bal_fifo', { p_finca: finca.id, p_hasta: hasta }),
        // Consumo $ del rango por lote (saldo-diferencia), TODOS los productos en
        // una sola consulta. Cuadra al centavo con el reporte de Consumo.
        esJefe ? supabase.schema('produccion').rpc('fn_consumo_rango_bal', { p_finca: finca.id, p_desde: desde, p_hasta: hasta }) : Promise.resolve({ data: [] }),
      ])
      if (e) throw e
      // Precios por plazo (con su "desde") + plazo que rige. Con esto sabemos
      // QUÉ precio se aplica y avisamos si pusiste precio en otro plazo que no
      // rige (el caso "puse 30,68 pero aplica otro"). precios[pid] = el que se
      // aplica realmente; precioInfo[pid] = detalle para el doble-check.
      const preP = {}
      ;(p || []).forEach(x => { (preP[x.producto_id] = preP[x.producto_id] || {})[Number(x.plazo)] = { precio: Number(x.precio_saco), desde: x.vigente_desde } })
      const rigeP = {}
      ;(pzr || []).forEach(x => { rigeP[x.producto_id] = Number(x.plazo) })
      const pr = {}, pinfo = {}
      Object.keys(preP).forEach(pid => {
        const plazos = preP[pid]
        const rige = rigeP[pid] != null ? rigeP[pid] : 0
        const usaPlazo = plazos[rige] ? rige : (plazos[0] ? 0 : null)
        const row = usaPlazo != null ? plazos[usaPlazo] : null
        const aplicado = row ? { precio: row.precio, plazo: usaPlazo, desde: row.desde } : null
        const otros = Object.keys(plazos).map(Number).filter(pz => pz !== usaPlazo)
          .map(pz => ({ plazo: pz, precio: plazos[pz].precio, desde: plazos[pz].desde }))
          .sort((a, b) => a.plazo - b.plazo)
        const rigeSinPrecio = rigeP[pid] != null && !plazos[rige]
        pr[pid] = aplicado ? aplicado.precio : 0
        // Solo se marca "Revisar" cuando el plazo que rige NO tiene precio (se
        // aplica un respaldo equivocado). Tener precios en varios plazos es
        // normal y NO es un problema.
        pinfo[pid] = { aplicado, otros, semaforo: rigeSinPrecio ? 'warn' : 'ok', rigeSinPrecio }
      })
      const vfm = {}; (vf || []).forEach(x => { vfm[x.producto_id] = Number(x.valor) })
      // Valor del stock a la fecha de cierre del rango (para el reporte). Si el
      // rango termina hoy, es el mismo de arriba (vfc viene null).
      const vfmCierre = {}; (vfc || []).forEach(x => { vfmCierre[x.producto_id] = Number(x.valor) })
      const dgm = {}; (dpz || []).forEach(x => { (dgm[x.producto_id] = dgm[x.producto_id] || []).push({ plazo: Number(x.plazo), cantidad: Number(x.cantidad), valor: Number(x.valor) }) })
      const ltm = {}; (lt || []).forEach(x => { (ltm[x.producto_id] = ltm[x.producto_id] || []).push({ fecha: x.fecha, cantidad: Number(x.cantidad), costo: x.costo_unitario == null ? null : Number(x.costo_unitario), valor: Number(x.valor), plazo: x.plazo == null ? null : Number(x.plazo) }) })
      // Consumo $ del renglón = consumo DEL RANGO por lote (fn_consumo_rango_bal,
      // UNA sola consulta para todos los productos). Cuadra al centavo con el
      // reporte de Consumo. Fallback a lo que trae fn_movimiento_balanceado.
      const cuMap = {}; (cuR || []).forEach(x => { cuMap[x.producto_id] = Number(x.consumo_usd) })
      const movFifo = (m || []).map(x => cuMap[x.producto_id] != null ? { ...x, consumo_dolares: cuMap[x.producto_id] } : x)

      // Autoría del conteo + inventario inicial del rango. Se trae ANTES de pintar
      // para aplicar saldos, movimientos Y la apertura TODO JUNTO en un solo render.
      // Antes se pintaba en dos tiempos (saldos primero, apertura después) y el
      // usuario veía los números "cambiar" al terminar de cargar. Va en su try.
      let cq = {}, dm = {}, iniR = {}, nombreU = {}
      try {
        const [{ data: tomasP }, { data: usuarios }] = await Promise.all([
          supabase.schema('produccion').from('toma_balanceado')
            .select('fecha, creado_por, es_inicial, toma_balanceado_linea(producto_id, consumo_dia, cantidad_contada, motivo_descuadre, diferencia)')
            .eq('finca_id', finca.id).gte('fecha', desde).lte('fecha', hasta)
            .order('fecha', { ascending: true }),
          supabase.schema('produccion').from('vw_usuario').select('id, nombre'),
        ])
        ;(usuarios || []).forEach(u => { nombreU[u.id] = u.nombre })
        ;(tomasP || []).forEach(tt => (tt.toma_balanceado_linea || []).forEach(l => {
          cq[l.producto_id] = { fecha: tt.fecha, autor: nombreU[tt.creado_por] || null, esInicial: !!tt.es_inicial,
            consDia: l.consumo_dia != null ? Number(l.consumo_dia) : null, habia: Number(l.cantidad_contada) }
          if (l.motivo_descuadre && Math.abs(Number(l.diferencia) || 0) > 0.001) dm[l.producto_id] = l.motivo_descuadre
          if (tt.es_inicial && !iniR[l.producto_id]) iniR[l.producto_id] = { fecha: tt.fecha, valor: Number(l.cantidad_contada) }
        }))
      } catch { /* la autoría es opcional: si falla, se pinta sin ella */ }

      // Otra carga más nueva arrancó mientras esperábamos: descartar sin pintar.
      if (myId !== cargaSeq.current) return
      // TODO EN UN SOLO RENDER: React 18 agrupa estos setState (sin await en medio),
      // así que la pantalla pasa al estado nuevo-COMPLETO de una, sin parpadeo.
      setSaldos(s || []); setValorFifo(vfm); setValorFifoCierre(vfmCierre); setPrecios(pr); setTomas(t || []); setDesglose(dgm); setLotes(ltm); setPrecioInfo(pinfo); setMovs(movFifo)
      setLps(Number(par?.libras_por_saco) > 0 ? Number(par.libras_por_saco) : LIBRAS_POR_SACO)
      setConteoQuien(cq); setDescMotivo(dm); setNombresU(nombreU); setIniRango(iniR)

      // Bajas (robo/merma/daño): ajustes NEGATIVOS, van después (no afectan la tabla).
      try {
      const { data: bj } = await supabase.schema('produccion').from('ajuste_balanceado')
        .select('id, fecha, producto_id, cantidad, motivo, precio_unitario, creado_por, creado_en')
        .eq('finca_id', finca.id).lt('cantidad', 0).not('precio_unitario', 'is', null)
        .order('fecha', { ascending: false }).limit(100)
      if (myId !== cargaSeq.current) return   // otra carga más nueva arrancó: descartar
      setBajas((bj || []).map(b => ({ ...b, autor: nombreU[b.creado_por] || null })))
      if (bj && bj.length) {
        const desdeB = bj.reduce((mn, x) => x.fecha < mn ? x.fecha : mn, bj[0].fecha)
        const { data: lt } = await supabase.schema('produccion').rpc('fn_reporte_perdidas_lotes', { p_finca: finca.id, p_desde: desdeB, p_hasta: hoyISO() })
        const d = {}; (lt || []).forEach(x => { (d[x.baja_id] = d[x.baja_id] || []).push({ fecha: x.lote_fecha, precio: Number(x.precio) || 0, qty: Number(x.sacos) || 0 }) })
        setBajasLotes(d)
      } else setBajasLotes({})
      } catch { /* la autoría es opcional: si falla, la tabla igual se muestra */ }
    } catch (err) {
      setAviso({ tipo: 'error', texto: 'No se pudo cargar. ' + (err.message || '') })
    } finally { setCargando(false); setAplicando(false); ultimaCarga.current = Date.now() }
  }, [finca.id, alDia, desde, hasta, esJefe])

  // Debounce: agrupa cambios rápidos (modo → fecha "del" → fecha "al", o al entrar
  // a "Qué se movió") en UNA sola carga con el estado final, en vez de una carga
  // por cada cambio (que dejaba ver números de un rango a medio armar).
  useEffect(() => {
    const t = setTimeout(cargar, 300)
    return () => clearTimeout(t)
  }, [cargar])

  // (Se quitó el auto-actualizar al volver a la pestaña/ventana: molestaba porque
  // recargaba sola. Para datos frescos a propósito está el botón 🔄 de la barra.)

  const primeraVez = tomas.length === 0

  // Consumo (alimentación) registrado EL DÍA del conteo, por producto, en sacos.
  // Sirve para avisar del cruce y para la calculadora "antes/después de alimentar".
  useEffect(() => {
    if (!contando || primeraVez) { setConsumoDia({}); setConsDiaRef({}); return }
    let vivo = true
    ;(async () => {
      const { data } = await supabase.schema('produccion').from('alimentacion')
        .select('producto_id, libras, piscina!inner(finca_id)')
        .eq('piscina.finca_id', finca.id).eq('fecha', fecha).eq('sin_alimentacion', false)
      if (!vivo) return
      const f = lpsEn(lpsHist, lps, fecha)
      const m = {}
      ;(data || []).forEach(r => { if (r.producto_id) m[r.producto_id] = (m[r.producto_id] || 0) + Number(r.libras || 0) / f })
      const sac = {}; Object.entries(m).forEach(([id, v]) => { sac[id] = String(Math.round(v * 1e6) / 1e6) })
      setConsDiaRef(sac)
      // Conteo nuevo: arranca del registrado. Al EDITAR: NO re-leer lo vivo; el
      // consumo del día quedó CONGELADO en editarToma. (Antes se mezclaba el vivo
      // y volvía a sumar los consumos de los productos alimentados ese día.)
      if (!editToma) setConsumoDia(sac)
    })()
    return () => { vivo = false }
  }, [contando, fecha, finca.id, primeraVez, lps, lpsHist, editToma])

  // Saldo del SISTEMA a la fecha del conteo (para conteos con fecha pasada: el
  // sistema debe mostrar lo que había ESE día, no el saldo de hoy). Al editar un
  // conteo se usa el sistema GUARDADO, así que aquí no se recalcula.
  useEffect(() => {
    if (!contando || primeraVez || !fecha || (editToma && editToma.es_inicial)) { setSaldoFecha({}); return }
    let vivo = true
    ;(async () => {
      const hastaSF = editToma ? sumarDias(fecha, -1) : fecha
      const { data } = await supabase.schema('produccion').rpc('fn_saldo_balanceado', { p_finca: finca.id, p_hasta: hastaSF })
      if (!vivo) return
      const m = {}; (data || []).forEach(r => { m[r.producto_id] = Number(r.saldo) })
      setSaldoFecha(m)
    })()
    return () => { vivo = false }
  }, [contando, fecha, finca.id, primeraVez, editToma])

  // Períodos "entre conteos": de cada conteo hasta el siguiente (o hasta hoy).
  const periodos = useMemo(() => {
    const ts = [...tomas].sort((a, b) => (a.fecha < b.fecha ? 1 : -1))  // más reciente primero
    return ts.map((t, i) => ({
      desde: t.fecha,
      hasta: i === 0 ? hoyISO() : sumarDias(ts[i - 1].fecha, -1),
      label: i === 0 ? `Conteo ${corta(t.fecha)} → Hoy` : `Conteo ${corta(t.fecha)} → Conteo ${corta(ts[i - 1].fecha)}`,
    }))
  }, [tomas])
  // En modo "por conteo", el período elegido fija desde/hasta.
  // Solo en "Qué se movió": en "Cuánto hay" el rango lo fija el efecto de alDia.
  useEffect(() => {
    if (vista === 'saldo') return
    if (modoMov !== 'conteo') return
    const p = periodos[periodoSel]
    if (p) { setDesde(p.desde); setHasta(p.hasta) }
  }, [vista, modoMov, periodoSel, periodos])

  // El conteo "fija" el saldo: si el período arranca justo en un conteo (o en el
  // inventario inicial), ese valor contado ES el Saldo Ini. — en todos los modos.
  const anclaInicio = m => {
    if (m.conteo === null) return false
    const c = conteoQuien[m.producto_id]
    // Por fechas: el Saldo Ini. es SIEMPRE el cierre del día anterior (como terminó el
    // mes anterior empieza el siguiente) y un conteo el primer día va en "Ajuste conteo"
    // de ESTE mes (decisión Melany, caso Marexport 01/10). Solo se ancla al inventario
    // INICIAL (antes no había nada). Por conteo: el período arranca en el conteo → se ancla.
    if (modoMov !== 'fechas' && c && c.fecha === desde) return true
    if (c?.esInicial && Math.abs(Number(m.saldo_inicial)) < 0.0001) return true
    return false
  }
  // Si el inventario inicial cae DENTRO del rango y antes no había nada (saldo
  // víspera ≈ 0), ese valor contado ES la apertura (Saldo Ini.), aunque luego
  // haya conteos posteriores. Devuelve el valor de apertura o null.
  const aperturaInicial = m => {
    const ini = iniRango[m.producto_id]
    // iniRango solo tiene inventarios iniciales DENTRO del rango (fecha ≥ desde),
    // así que si existe, ese valor contado ES la apertura del corte.
    if (ini) return ini.valor
    return null
  }
  // La columna "Conteo" solo aparece si hay algún conteo a media vista (no al inicio).
  const hayConteoSuelto = movs.some(m => m.conteo !== null && !anclaInicio(m))
  const ocultaConteo = !hayConteoSuelto
  // En "Por fechas" usamos el Diseño A: Saldo Ini · Ingresos · Consumo ·
  // Ajuste conteo · Último conteo · Saldo hoy (· Consumo $). Sin Devuelto/Ajustes.
  // "Ajuste conteo" = lo que hace cuadrar la fila (sobró/faltó de los conteos),
  // igual que la columna del reporte PDF/Excel.
  const gMov = modoMov === 'fechas'
    ? (esJefe ? '1.6fr repeat(6, 1fr) 1.1fr' : '1.6fr repeat(6, 1fr)')
    : (esJefe ? (ocultaConteo ? '1.3fr repeat(7, 1fr)' : G_MOV_J) : (ocultaConteo ? '1.3fr repeat(6, 1fr)' : G_MOV_B))
  const colFinal = hasta === hoyISO() ? 'Saldo hoy' : 'Saldo al ' + corta(hasta).slice(0, 5)
  const colsMov = modoMov === 'fechas'
    ? ['Balanceado', 'Saldo Ini.', 'Ingresos', 'Consumo', 'Ajuste conteo', 'Último conteo', colFinal, ...(esJefe ? ['Consumo $'] : [])]
    : ['Balanceado', 'Saldo Ini.', 'Ingresos', 'Consumo', 'Devuelto', 'Ajustes', ...(ocultaConteo ? [] : ['Conteo']), 'Saldo Fin.', ...(esJefe ? ['Consumo $'] : [])]

  // Detalle de Ingresos (Entró) y Consumo (Se aplicó) por fecha, para las
  // flechitas de esas columnas en "Qué se movió". Todo en SACOS (como las
  // columnas): ingresos ya vienen en sacos; el consumo (libras) se ÷ por lps.
  useEffect(() => {
    if (vista !== 'movimientos') return
    let vivo = true
    setMovAbierto({})
    ;(async () => {
      const [{ data: ings }, { data: ali }] = await Promise.all([
        supabase.schema('produccion').from('ingreso_balanceado')
          .select('fecha, ingreso_balanceado_linea(producto_id, cantidad)')
          .eq('finca_id', finca.id).gte('fecha', desde).lte('fecha', hasta),
        supabase.schema('produccion').from('alimentacion')
          .select('producto_id, libras, fecha, piscina!inner(finca_id)')
          .eq('piscina.finca_id', finca.id).gte('fecha', desde).lte('fecha', hasta).eq('sin_alimentacion', false),
      ])
      if (!vivo) return
      const eAgg = {}
      ;(ings || []).forEach(g => (g.ingreso_balanceado_linea || []).forEach(l => { if (!l.producto_id) return; const k = l.producto_id + '|' + g.fecha; eAgg[k] = (eAgg[k] || 0) + Number(l.cantidad || 0) }))
      const em = {}
      Object.entries(eAgg).forEach(([k, v]) => { const i = k.indexOf('|'); const id = k.slice(0, i), ff = k.slice(i + 1); (em[id] = em[id] || []).push({ fecha: ff, cant: v }) })
      Object.values(em).forEach(arr => arr.sort((a, b) => (a.fecha < b.fecha ? -1 : 1)))
      setEntroDet(em)
      const aAgg = {}
      ;(ali || []).forEach(r => { if (!r.producto_id || !r.fecha) return; const k = r.producto_id + '|' + r.fecha; aAgg[k] = (aAgg[k] || 0) + Number(r.libras || 0) })
      const am = {}
      Object.entries(aAgg).forEach(([k, v]) => { const i = k.indexOf('|'); const id = k.slice(0, i), ff = k.slice(i + 1); (am[id] = am[id] || []).push({ fecha: ff, cant: v / lpsEn(lpsHist, lps, ff) }) })
      Object.values(am).forEach(arr => arr.sort((a, b) => (a.fecha < b.fecha ? -1 : 1)))
      setAplicoDet(am)
    })()
    return () => { vivo = false }
  }, [vista, desde, hasta, finca.id, lps, lpsHist])

  // Resumen de "Conteos anteriores": todas las líneas de cada conteo + el
  // consumo $ del corte (del conteo al siguiente, o a hoy). Se carga una vez.
  useEffect(() => {
    if (!tomas.length) { setLineasToma({}); setConsumoToma({}); setConsumoDiaToma({}); return }
    let vivo = true
    ;(async () => {
      const ids = tomas.map(t => t.id)
      const { data: lins } = await supabase.schema('produccion').from('toma_balanceado_linea')
        .select('toma_id, producto_id, cantidad_sistema, cantidad_contada, consumo_dia, diferencia, motivo_descuadre, contada_original').in('toma_id', ids)
      if (!vivo) return
      const byToma = {}; (lins || []).forEach(l => { (byToma[l.toma_id] = byToma[l.toma_id] || []).push(l) })
      setLineasToma(byToma)

      // Consumo del día (en vivo) de cada conteo, para mostrarlo también en los viejos.
      const fechas = [...new Set(tomas.map(t => t.fecha))]
      const { data: ali } = await supabase.schema('produccion').from('alimentacion')
        .select('producto_id, libras, fecha, piscina!inner(finca_id)')
        .eq('piscina.finca_id', finca.id).in('fecha', fechas).eq('sin_alimentacion', false)
      if (!vivo) return
      const porFecha = {}
      ;(ali || []).forEach(r => { if (!r.producto_id) return; const k = r.fecha + '|' + r.producto_id; porFecha[k] = (porFecha[k] || 0) + Number(r.libras || 0) })
      const cdm = {}
      tomas.forEach(t => { const mm = {}; (byToma[t.id] || []).forEach(l => { const raw = porFecha[t.fecha + '|' + l.producto_id]; if (raw != null) mm[l.producto_id] = raw / lpsEn(lpsHist, lps, t.fecha) }); cdm[t.id] = mm })
      setConsumoDiaToma(cdm)
      if (!esJefe) return
      // En tandas de 3 (no todas a la vez): pedir una llamada por conteo de golpe
      // saturaba la API en fincas con muchos datos y devolvía 500. Mismos números.
      const tareas = tomas.map((t, i) => ({ t, h: i === 0 ? hoyISO() : sumarDias(tomas[i - 1].fecha, -1) }))
      const res = []
      for (let k = 0; k < tareas.length; k += 3) {
        if (!vivo) return
        const lote = await Promise.all(tareas.slice(k, k + 3).map(({ t, h }) =>
          supabase.schema('produccion').rpc('fn_movimiento_balanceado', { p_finca: finca.id, p_desde: t.fecha, p_hasta: h })
            .then(r => ({ id: t.id, rows: r.data || [] }))))
        res.push(...lote)
      }
      if (!vivo) return
      const cmap = {}
      res.forEach(({ id, rows }) => {
        const porProd = {}, sis = {}; let total = 0
        rows.forEach(r => { const d = Number(r.consumo_dolares) || 0; porProd[r.producto_id] = d; total += d; sis[r.producto_id] = Number(r.saldo_inicial) })
        cmap[id] = { porProd, total, sis }
      })
      setConsumoToma(cmap)
    })()
    return () => { vivo = false }
  }, [tomas, finca.id, esJefe, lps, lpsHist])

  // El Sistema del conteo es el GUARDADO (congelado), no un recálculo en vivo:
  // un conteo cerrado no se mueve solo, y el MISMO número se ve en editar,
  // desglose y descuadres (sin drift). cons se ignora a propósito; se mantiene
  // el parámetro por compatibilidad de llamadas.
  const sisCorte = (l) => Number(l.cantidad_sistema)
  const difCorte = (l, cons) => Number(l.cantidad_contada) - sisCorte(l, cons)
  // Conteo, opción B1 (Melany 19-nov, igual que insumos): cada cantidad también en libras
  // (sacos × libras por saco de la finca). Cantidades chicas con 3 decimales.
  const cantC = n => { const v = Math.abs(Number(n)); return v > 0.0005 && v < 0.1 ? Number(n).toFixed(3).replace(/\.?0+$/, '') : limpio(n) }
  const lbTxt = q => (q == null || !isFinite(Number(q))) ? '' : `${(Math.round(Math.abs(Number(q)) * (lps || LIBRAS_POR_SACO) * 10) / 10).toLocaleString('es-EC', { maximumFractionDigits: 1 })} lb`
  const redondeoTxt = l => { const d = Number(l.contada_original) - Number(l.cantidad_sistema); return `Redondeado (${d >= 0 ? '+' : '−'}${lbTxt(d)})` }
  // "Redondear": diferencia chica (menos de $1 o menos de 0,01 saco) → cuadrada; lo
  // contado de verdad queda en contada_original para poder deshacer.
  const esChica = (l, dif) => Math.abs(dif) > 0.001 && (Math.abs(dif) < 0.01 || Math.abs(dif) * precioFifoDe(l.producto_id) < 1)
  async function redondearB(t, l) {
    const upd = { cantidad_contada: Number(l.cantidad_sistema), diferencia: 0, contada_original: Number(l.cantidad_contada), motivo_descuadre: 'Redondeo' }
    const { error } = await supabase.schema('produccion').from('toma_balanceado_linea').update(upd).eq('toma_id', t.id).eq('producto_id', l.producto_id)
    if (error) { setAviso({ tipo: 'error', texto: 'No se pudo redondear. ' + error.message }); return }
    setLineasToma(m => ({ ...m, [t.id]: (m[t.id] || []).map(x => x.producto_id === l.producto_id ? { ...x, ...upd } : x) }))
  }
  async function deshacerRedondeoB(t, l) {
    const orig = Number(l.contada_original)
    const upd = { cantidad_contada: orig, diferencia: orig - Number(l.cantidad_sistema), contada_original: null, motivo_descuadre: null }
    const { error } = await supabase.schema('produccion').from('toma_balanceado_linea').update(upd).eq('toma_id', t.id).eq('producto_id', l.producto_id)
    if (error) { setAviso({ tipo: 'error', texto: 'No se pudo deshacer. ' + error.message }); return }
    setLineasToma(m => ({ ...m, [t.id]: (m[t.id] || []).map(x => x.producto_id === l.producto_id ? { ...x, ...upd } : x) }))
  }

  function abrirMotivo(tomaId, productoId, actual) {
    setMotivoEdit({ tomaId, productoId })
    if (actual && MOTIVOS_DESCUADRE.includes(actual)) { setMotivoSel(actual); setMotivoVal('') }
    else if (actual) { setMotivoSel('Otro'); setMotivoVal(actual) }
    else { setMotivoSel(''); setMotivoVal('') }
  }
  async function guardarMotivo(tomaId, productoId) {
    const v = motivoSel === 'Otro' ? (motivoVal || '').trim() : motivoSel
    if (!v) { setMotivoEdit(null); return }
    const { error } = await supabase.schema('produccion').from('toma_balanceado_linea')
      .update({ motivo_descuadre: v }).eq('toma_id', tomaId).eq('producto_id', productoId)
    if (error) { setAviso({ tipo: 'error', texto: 'No se pudo guardar el motivo. ' + error.message }); return }
    setLineasToma(m => ({ ...m, [tomaId]: (m[tomaId] || []).map(l => l.producto_id === productoId ? { ...l, motivo_descuadre: v } : l) }))
    setMotivoEdit(null); setMotivoSel(''); setMotivoVal('')
  }

  // Edición PUNTUAL de una línea: corrige lo contado de UN solo producto sin
  // reabrir el conteo (no borra/reinserta las demás). Se teclea lo FÍSICO; se
  // reconstruye el "había" sumando consumo_dia CONGELADO una sola vez (igual que
  // editarToma) y se recalcula la diferencia.
  function abrirContB(t, l) {
    const cons = l.consumo_dia != null ? Number(l.consumo_dia) : 0
    const contada = Number(l.cantidad_contada)
    const fisico = (t.conto_despues_ui && cons > 0.0001) ? contada - cons : contada
    setContEdit({ tomaId: t.id, productoId: l.producto_id })
    setContVal(String(Math.round(fisico * 100) / 100))
  }
  async function guardarContB(t, l) {
    const fisico = Number(String(contVal).replace(',', '.'))
    if (!isFinite(fisico) || fisico < 0) { setAviso({ tipo: 'error', texto: 'Escribe una cantidad válida.' }); return }
    const cons = l.consumo_dia != null ? Number(l.consumo_dia) : 0
    const habia = (t.conto_despues_ui && cons > 0.0001) ? fisico + cons : fisico
    const sistema = Number(l.cantidad_sistema)
    const diferencia = habia - sistema
    setContSaving(true); setAviso(null)
    const { error } = await supabase.schema('produccion').from('toma_balanceado_linea')
      .update({ cantidad_contada: habia, diferencia }).eq('toma_id', t.id).eq('producto_id', l.producto_id)
    setContSaving(false)
    if (error) { setAviso({ tipo: 'error', texto: 'No se pudo guardar. ' + error.message }); return }
    setLineasToma(m => ({ ...m, [t.id]: (m[t.id] || []).map(x => x.producto_id === l.producto_id ? { ...x, cantidad_contada: habia, diferencia } : x) }))
    setContEdit(null); setContVal('')
    setAviso({ tipo: 'ok', texto: `${nombreProducto(l.producto_id)}: corregido a ${limpio(fisico)} contado.` })
  }

  // Acta de un corte para imprimir (PDF), con Sistema en vivo.
  function imprimirCorte(t, idx, lins, cons) {
    const autor = nombresU[t.creado_por]
    const nFalt = lins.filter(l => difCorte(l, cons) < -0.001).length
    const hastaTxt = idx === 0 ? 'hoy' : corta(sumarDias(tomas[idx - 1].fecha, -1))
    const hayConsDia = lins.some(l => l.consumo_dia != null && Number(l.consumo_dia) > 0.0001)
    const columnas = [
      { titulo: 'Balanceado', campo: 'nombre' },
      { titulo: 'Sistema', der: true, campo: 'sistema', sub: 'sistemaLb' },
      { titulo: 'Contó', der: true, campo: 'conto', sub: 'contoLb' },
      ...(hayConsDia ? [{ titulo: 'Consumo del día', der: true, campo: 'consDia' }] : []),
      { titulo: 'Diferencia', der: true, campo: 'dif', sub: 'difLb' },
      { titulo: 'Motivo', campo: 'motivo' },
      ...(esJefe ? [{ titulo: 'Consumo $', der: true, campo: 'consumo' }] : []),
    ]
    const filas = lins.map(l => {
      const dif = difCorte(l, cons)
      const cd = l.consumo_dia != null ? Number(l.consumo_dia) : null
      return {
        nombre: nombreProducto(l.producto_id),
        sistema: t.es_inicial ? '—' : cantC(sisCorte(l, cons)),
        sistemaLb: t.es_inicial ? '' : lbTxt(sisCorte(l, cons)),
        conto: cantC(l.cantidad_contada),
        contoLb: l.contada_original != null ? `Contó ${cantC(l.contada_original)} · ${lbTxt(l.contada_original)}` : lbTxt(l.cantidad_contada),
        consDia: cd != null && cd > 0.0001 ? limpio(cd) : '—',
        dif: t.es_inicial ? 'Inicial' : Math.abs(dif) < 0.001 ? 'Cuadró' : (dif < 0 ? 'Faltó ' : 'Sobró ') + cantC(Math.abs(dif)),
        difLb: l.contada_original != null ? redondeoTxt(l) : (t.es_inicial || Math.abs(dif) < 0.001 ? '' : lbTxt(dif)),
        motivo: l.motivo_descuadre || (t.es_inicial || Math.abs(dif) < 0.001 ? '—' : 'sin motivo'),
        consumo: cons ? dinero(cons.porProd[l.producto_id] || 0) : '—',
      }
    })
    const total = esJefe && cons ? { nombre: 'Total del corte', sistema: '', conto: '', consDia: '', dif: '', motivo: '', consumo: dinero(cons.total) } : null
    return {
      titulo: 'Acta de conteo — Balanceado', finca: finca.nombre, categoria: 'Balanceado',
      subtitulo: `Conteo del ${corta(t.fecha)}${t.es_inicial ? ' (inventario inicial)' : ''}`,
      pie: '<b>Cómo se lee:</b> Sistema = lo que debía haber la mañana del conteo. &nbsp; Contó = lo que había al inicio del día. &nbsp; ' + (hayConsDia ? 'Consumo del día = lo comido ese día (congelado). &nbsp; ' : '') + 'Diferencia = Contó − Sistema. &nbsp; Consumo $ = lo consumido del corte.',
      meta: [
        { k: 'Período', v: idx === 0 ? `${corta(t.fecha)} – hoy` : `${corta(t.fecha)} – ${hastaTxt}` },
        { k: 'Contó', v: autor || '—' },
        { k: 'Faltantes', v: String(nFalt) },
        { k: 'Impreso', v: corta(hoyISO()) },
      ],
      columnas, filas, total,
    }
  }
  // Valor de la bodega = costo REAL de lo que hay (FIFO, lo que se pagó por
  // cada lote). Es la plata parada de verdad, no el precio de catálogo. Así
  // el valor cuadra con el desglose "cuánto queda a cada precio" de abajo.
  const valorBodega = useMemo(() => saldos.reduce((t, s) => t + Number(valorFifo[s.producto_id] || 0), 0), [saldos, valorFifo])
  // Valor al CIERRE del rango (total al pie de "Qué se movió"): suma SOLO los
  // valores al cierre (hasta), tal cual fn_valor_bodega_fifo(hasta). Antes
  // recorría `saldos` (stock de HOY) y caía a valorFifo (hoy) si faltaba, así
  // que el total bailaba con los movimientos del día en el mismo rango.
  const valorBodegaCierre = useMemo(() => Object.values(valorFifoCierre).reduce((t, v) => t + (Number(v) || 0), 0), [valorFifoCierre])
  // Consumo $ del rango (= suma de consumo_dolares de "Qué se movió"), igual que el PDF.
  const consumoRango = useMemo(() => (movs || []).reduce((t, m) => t + Number(m.consumo_dolares || 0), 0), [movs])
  // Precio FIFO real por producto (valor del saldo ÷ saldo) para costear faltantes.
  const precioFifoDe = id => { const sld = Number(saldos.find(s => s.producto_id === id)?.saldo); return sld > 0.0001 ? Number(valorFifo[id] || 0) / sld : (precios[id] || 0) }
  const filas = useMemo(() => saldos.map(s => {
    const txt = contado[s.producto_id]; const hayS = txt !== undefined && txt !== ''
    const lib = sueltas[s.producto_id]; const hayL = lib !== undefined && lib !== '' && Number(lib) !== 0
    // Al editar: si el input sigue mostrando el redondeo del valor exacto guardado
    // (no se tocó), se usa el EXACTO para no perder precisión; si se editó, lo tecleado.
    const exo = editToma ? contadoExacto[s.producto_id] : undefined
    const mainVal = (exo != null && hayS && Math.round(exo * 100) === Math.round(Number(txt) * 100)) ? exo : Number(txt)
    const c = (hayS || hayL) ? (hayS ? mainVal : 0) + (hayL ? Number(String(lib).replace(',', '.')) / lpsDia(fecha) : 0) : null
    // Modelo "había": el conteo guarda lo que había al INICIO del día.
    // s.saldo ya tiene restado el consumo de hoy, así que había = s.saldo + hoy.
    // Si contó DESPUÉS, escribió lo que quedó → se le suma lo de hoy para
    // reconstruir el "había". Si contó ANTES, ya escribió el "había".
    // Para un conteo nuevo con fecha pasada, el sistema es el saldo A ESA FECHA.
    // Al EDITAR se usa el Sistema GUARDADO (cantidad_sistema) del conteo, no un
    // recálculo en vivo de la víspera: así la diferencia reproduce la del acta y
    // re-guardar no la desvía. Fallback a la víspera/saldo para líneas nuevas.
    const sisGuardado = editToma ? sistemaEdit[s.producto_id] : undefined
    // Un conteo con fecha PASADA nunca usa el saldo en vivo (incluiría ingresos
    // posteriores a esa fecha); usa el saldo a la fecha, y 0 si aún no cargó.
    const esPasado = !editToma && fecha < hoyISO()
    const sis = (sisGuardado != null) ? Number(sisGuardado)
      : (saldoFecha[s.producto_id] != null) ? Number(saldoFecha[s.producto_id])
      : esPasado ? 0 : Number(s.saldo)
    const cons = numDec(String(consumoDia[s.producto_id] ?? ''))
    const consRef = numDec(String(consDiaRef[s.producto_id] ?? ''))
    const habiaSistema = editToma ? sis : (cons > 0.0001 ? sis + cons : sis)   // había al inicio del día (al editar, sis ya es la víspera)
    // "El sistema dice" = lo que deberías encontrar EN EL MOMENTO que cuentas:
    //   antes de alimentar  -> el había (todavía no sale lo de hoy)
    //   después de alimentar -> lo de ahora (ya salió lo de hoy) = sis
    const esperado = (contoDespues && cons > 0.0001) ? sis : habiaSistema
    const habiaContado = c === null ? null : ((contoDespues && cons > 0.0001) ? c + cons : c)
    const saldoFinal = habiaContado === null ? null : habiaContado - (cons > 0.0001 ? cons : 0)
    return { ...s, precio: precios[s.producto_id] || 0, contado: c, cons, consRef, esperado, habiaSistema, habiaContado, saldoFinal,
             // Redondeada a 2 decimales: así una diferencia minúscula por la
             // conversión (ej. 0.002) cuenta como "Cuadra", no "Sobran 0".
             diferencia: habiaContado === null ? null : Math.round((habiaContado - habiaSistema) * 100) / 100 }
  }), [saldos, precios, contado, contadoExacto, sueltas, lps, lpsHist, consumoDia, consDiaRef, contoDespues, saldoFecha, editToma, sistemaEdit, fecha])
  const llenadas = filas.filter(f => f.contado !== null).length

  // Hoja de revisión (modo "Revisar bodega"): lo de la pantalla, sin guardar nada.
  // Lo que no se llenó sale en blanco para anotarlo a mano.
  function imprimirRevision() {
    const lista = [...filas].sort((a, b) => {
      const ia = Number(a.esperado) > 0.0001 ? 0 : 1, ib = Number(b.esperado) > 0.0001 ? 0 : 1
      return ia !== ib ? ia - ib : String(a.producto).localeCompare(String(b.producto), 'es')
    })
    const hayCons = lista.some(f => f.cons > 0.0001)
    const nCont = lista.filter(f => f.contado !== null).length
    const ok = reporteBodegaPDF({
      titulo: 'Revisión de bodega — Balanceado', finca: finca.nombre, categoria: 'Balanceado',
      subtitulo: `Revisión del ${corta(fecha)} · no se guardó`,
      pie: '<b>Solo para revisar:</b> esta hoja no se guardó ni modificó el inventario. &nbsp; Sistema = lo que debía haber. &nbsp; Contó = lo anotado en la revisión (en blanco = no revisado). &nbsp; Diferencia = Contó − Sistema.',
      meta: [
        { k: 'Fecha', v: corta(fecha) },
        { k: 'Revisó', v: obs || '—' },
        { k: 'Revisados', v: `${nCont} de ${lista.length}` },
        { k: 'Impreso', v: corta(hoyISO()) },
      ],
      columnas: [
        { titulo: 'Balanceado', campo: 'nombre' },
        { titulo: 'Sistema', der: true, campo: 'sistema', sub: 'sistemaLb' },
        { titulo: 'Contó', der: true, campo: 'conto', sub: 'contoLb' },
        ...(hayCons ? [{ titulo: 'Consumo del día', der: true, campo: 'consDia' }] : []),
        { titulo: 'Diferencia', der: true, campo: 'dif', sub: 'difLb' },
      ],
      filas: lista.map(f => ({
        nombre: f.producto,
        sistema: cantC(f.esperado), sistemaLb: lbTxt(f.esperado),
        conto: f.contado === null ? '' : cantC(f.contado), contoLb: f.contado === null ? '' : lbTxt(f.contado),
        consDia: f.cons > 0.0001 ? limpio(f.cons) : '—',
        dif: f.diferencia === null ? '' : Math.abs(f.diferencia) < 0.001 ? 'Cuadra' : (f.diferencia < 0 ? 'Faltan ' : 'Sobran ') + cantC(Math.abs(f.diferencia)),
        difLb: f.diferencia === null || Math.abs(f.diferencia) < 0.001 ? '' : lbTxt(f.diferencia),
      })),
    })
    if (!ok) setAviso({ tipo: 'error', texto: 'El navegador bloqueó la ventana. Permite las ventanas emergentes para imprimir.' })
  }
  // Editar un inventario inicial: se muestra como la carga inicial (solo las
  // cantidades, sin Sistema ni Diferencia), porque el inicial ES el punto de partida.
  const editaInicial = !!(editToma && editToma.es_inicial)
  const modoIni = primeraVez || editaInicial
  // Guías con fecha POSTERIOR al conteo (ya cargadas): lo que llegó después
  // NO debe contarse (se duplica: sobrante + la guía). Solo avisa.
  const [guiasPost, setGuiasPost] = useState([])
  useEffect(() => {
    if (!contando || primeraVez || !fecha || fecha >= hoyISO() || editaInicial) { setGuiasPost([]); return }
    let vivo = true
    ;(async () => {
      const { data } = await supabase.schema('produccion').from('ingreso_balanceado')
        .select('fecha, numero_guia, ingreso_balanceado_linea(producto_id, cantidad)')
        .eq('finca_id', finca.id).gt('fecha', fecha).lte('fecha', hoyISO()).order('fecha')
      if (!vivo) return
      setGuiasPost((data || []).map(g => ({ fecha: g.fecha, guia: g.numero_guia,
        lineas: (g.ingreso_balanceado_linea || []).filter(l => Number(l.cantidad) > 0) })).filter(g => g.lineas.length))
    })()
    return () => { vivo = false }
  }, [contando, fecha, finca.id, primeraVez, editaInicial])
  const postPorProd = {}
  guiasPost.forEach(g => g.lineas.forEach(l => {
    const x = postPorProd[l.producto_id] || (postPorProd[l.producto_id] = { cant: 0, fecha: g.fecha })
    x.cant += Number(l.cantidad)
  }))
  const negativos = saldos.filter(s => Number(s.saldo) < -0.001).length
  // Productos cuya valorización sale $0: tienen un lote SIN costo (sin precio que
  // cubra la fecha del lote — p. ej. el inventario inicial sin precio cargado).
  const sinPrecioList = esJefe ? saldos.filter(s => {
    const lts = lotes[s.producto_id] || []
    if (lts.length) return lts.some(L => L.costo == null && Number(L.cantidad) > 0.0001)
    return Math.abs(Number(s.saldo)) > 0.0001 && !precios[s.producto_id]
  }) : []
  // Sin inventario: saldo ~0 y sin lotes. Se ocultan por defecto en la bodega.
  const esSinInvFila = f => Math.abs(Number(f.saldo)) < 0.001 && !((lotes[f.producto_id] || []).length)
  const nSinInv = filas.filter(f => coincide(f.producto) && esSinInvFila(f)).length
  // En "Qué se movió": sin inventario = quedó en 0 y sin lotes, y tampoco se movió nada en el rango.
  const esSinInvMov = m => Math.abs(Number(m.saldo_final)) < 0.001 && !((lotes[m.producto_id] || []).length) &&
    !Number(m.ingresos) && !Number(m.consumo) && !Number(m.devuelto) && !Number(m.ajustes) && (m.conteo === null || m.conteo === undefined)
  const nSinInvMov = movs.filter(m => coincide(m.producto) && esSinInvMov(m)).length

  // Reporte de bodega: junta "Cuánto hay" y "Qué se movió" en un solo documento.
  // Cruza saldos (al día) con movimientos (del rango), lotes, precio·vigencia y
  // el conteo con su motivo. Un mismo botón para Excel y PDF.
  function construirReporte(anexoDatos = anexoMes) {
    const mas = n => { const x = numDec(n); return x > 0.001 ? '+' + limpio(x) : '—' }
    const menos = n => { const x = numDec(n); return x > 0.001 ? '−' + limpio(x) : '—' }
    const conSigno = n => { const x = numDec(n); if (Math.abs(x) < 0.001) return '0'; return (x > 0 ? '+' : '−') + limpio(Math.abs(x)) }
    const movById = {}; (movs || []).forEach(m => { movById[m.producto_id] = m })
    const sById = {}; (saldos || []).forEach(s => { sById[s.producto_id] = s })

    // Universo: productos con saldo/lotes o con movimiento en el rango.
    const ids = [...new Set([...(saldos || []).map(s => s.producto_id), ...(movs || []).map(m => m.producto_id)])]
    const filaTieneMov = m => m && (numDec(m.ingresos) || numDec(m.consumo) || numDec(m.devuelto) || numDec(m.ajustes) || m.conteo != null)

    let totIni = 0, totIng = 0, totDev = 0, totCon = 0, totConUsd = 0, totAlaFecha = 0, totValor = 0, totAjuste = 0, totDesc = 0, nDesc = 0
    const filasRep = []
    ids.forEach(id => {
      const s = sById[id]; const m = movById[id]
      const nombre = (s && s.producto) || (m && m.producto) || ''
      if (!coincide(nombre)) return
      const saldoAlDia = s ? Number(s.saldo) : 0
      // "Sin inventario" se mide por el saldo al CIERRE del rango (no el de hoy):
      // un producto con stock al 31/10 pero 0 hoy igual debe salir en el reporte.
      const saldoFinFiltro = m ? Number(m.saldo_final) : saldoAlDia
      const sinInv = Math.abs(saldoFinFiltro) < 0.001 && !((lotes[id] || []).length)
      if (sinInv && !filaTieneMov(m) && !verSinInv) return

      const precio = precios[id] || 0
      // Valor del stock a la fecha de CIERRE del rango (no de hoy), con la función
      // oficial FIFO. Si el rango termina hoy es el mismo valor.
      const valor = Number(valorFifoCierre[id] ?? 0)
      // Si el período arranca en el inventario inicial (o en un conteo), ese
      // valor contado ES el Saldo Ini. — igual que en pantalla.
      const iniEsConteo = anclaInicio(m)
      const apertura = aperturaInicial(m)
      const conteoRaw = m && m.conteo != null ? Number(m.conteo) : null
      const conteo = iniEsConteo ? null : conteoRaw
      const iniVal = apertura != null ? apertura : (iniEsConteo ? conteoRaw : numDec(m?.saldo_inicial))
      const teorico = m ? Number(m.saldo_final) : saldoAlDia
      // El faltante/sobrante se costea al precio FIFO real del saldo (lo que de
      // verdad costó), no al de catálogo. Así el robo/merma sale bien valorado.
      const precioFifo = saldoAlDia > 0.0001 ? Number(valorFifo[id] || 0) / saldoAlDia : precio
      const cq = conteoQuien[id]
      // Lotes en una sola línea (solo si hay más de uno; agrupa "todos al mismo precio").
      const lts = lotes[id] || []
      let lotesLinea = ''
      if (lts.length > 1) {
        const costos = [...new Set(lts.map(L => L.costo == null ? 's/p' : Number(L.costo).toFixed(6)))]
        if (costos.length === 1) {
          const pr = lts[0].costo == null ? 'sin precio' : dineroExacto(lts[0].costo)
          lotesLinea = `Lotes: ${lts.map(L => limpio(L.cantidad)).join(' · ')} sacos (todos a ${pr})`
        } else {
          lotesLinea = 'Lotes: ' + lts.map(L => `${limpio(L.cantidad)} a ${L.costo == null ? 's/p' : dineroExacto(L.costo)}`).join(' · ')
        }
      }

      // Saldo del renglón = saldo al CIERRE del rango (saldo_final), igual que la
      // pantalla "Qué se movió", para que cuadre Inicial+Ingresos−Dev−Consumo = Saldo.
      const saldoCierre = teorico
      // Ajuste (conteo/baja) = lo que hace cuadrar el flujo:
      //   Saldo − (Inicial + Ingresos − Devuelto − Consumo).
      // Captura el sobrante/faltante que dejó un conteo (o una baja) y que antes
      // "aparecía" en el saldo sin una línea que lo respaldara. Valorizado a FIFO.
      const ajuste = saldoCierre - (iniVal + numDec(m?.ingresos) - numDec(m?.devuelto) - numDec(m?.consumo))
      const hayAjuste = Math.abs(ajuste) > 0.0001
      const ajusteUsd = hayAjuste ? ajuste * precioFifo : 0
      totIni += iniVal; totIng += numDec(m?.ingresos); totDev += numDec(m?.devuelto)
      totCon += numDec(m?.consumo); totConUsd += numDec(m?.consumo_dolares); totAlaFecha += saldoCierre; totValor += valor
      totAjuste += ajuste; if (hayAjuste) { totDesc += ajusteUsd; nDesc++ }

      // Precio de la columna = precio(s) REAL(es) del stock (lotes FIFO), NO el de
      // catálogo. Un solo precio si todo está al mismo costo; varios separados por
      // ' · ' cuando hay lotes a distinto precio. Igual que la pantalla y que insumos.
      const costosRep = [...new Set(lts.filter(L => L.costo != null).map(L => Number(L.costo).toFixed(6)))].map(Number).sort((a, b) => a - b)
      const hayLoteSP = lts.some(L => L.costo == null)
      let precioCol
      // Sin lotes: el Valor viene redondeado al centavo (0,5 × $57,81 = $28,91), así que
      // valor ÷ saldo da $57,82. Si el precio del ítem explica el Valor, se muestra ese.
      if (costosRep.length === 0) precioCol = (teorico > 0.0001 && valor > 0)
        ? dineroExacto(precio && Math.abs(precio * teorico - valor) <= 0.0051 ? precio : valor / teorico)
        : (precio ? dineroExacto(precio) : '—')
      else precioCol = costosRep.map(c => dineroExacto(c)).join(' · ') + (hayLoteSP ? ' · s/p' : '')
      const contadoInfo = (!iniEsConteo && cq?.fecha) ? corta(cq.fecha) + (cq.autor ? ' · ' + cq.autor : '') + (cq.esInicial ? ' (inicial)' : '') : ''
      const cd = cq && cq.consDia != null && cq.consDia > 0.0001 ? cq.consDia : null
      const consDia = cd != null ? `${limpio(cd)} sacos · congelado` : ''
      const consDiaCalc = (cd != null && cq.habia != null) ? `contó ${limpio(cq.habia - cd)} + ${limpio(cd)} = ${limpio(cq.habia)} había` : ''
      // Equivalencia en libras debajo de cada cantidad (como el Saldo).
      const eqLb = (q, d) => Math.abs(Number(q) || 0) > 0.0001 ? `= ${limpio(Math.abs(Number(q)) * lpsDia(d))} lb` : ''
      filasRep.push({
        nombre, lotesLinea, viaTop: 'Saco → lb', viaSub: `1 Saco = ${lpsDia(hasta)} lb`,
        iniEq: eqLb(iniVal, desde), ingEq: eqLb(m?.ingresos, hasta), devEq: eqLb(m?.devuelto, hasta), conEq: eqLb(m?.consumo, hasta),
        inicial: limpio(iniVal || 0), ingresos: mas(m?.ingresos), devuelto: menos(m?.devuelto),
        consumo: menos(m?.consumo), consumoUsd: dinero(numDec(m?.consumo_dolares)),
        saldoHoy: `${limpio(saldoCierre)} sacos`, saldoEquiv: `= ${limpio(saldoCierre * lpsDia(hasta))} lb`,
        precio: precioCol, precioDesde: '',
        valor: dinero(valor),
        contado: conteo != null ? limpio(conteo) : '', contadoInfo,
        consDia, consDiaCalc,
        ajuste: hayAjuste ? conSigno(ajuste) : '—',
        ajusteUsd: hayAjuste ? [eqLb(ajuste, hasta), dinero(ajusteUsd)].filter(Boolean).join(' · ') : '',
        motivo: descMotivo[id] || '',
      })
    })
    filasRep.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
    // Solo mostramos las columnas del conteo si hay al menos un producto contado.
    const hayConteo = filasRep.some(f => f.contado !== '')
    const hayConsDiaRep = filasRep.some(f => f.consDia !== '')

    const columnas = [
      { titulo: 'Balanceado', campo: 'nombre', sub: 'lotesLinea' },
      { titulo: 'Llega / aplica', campo: 'viaTop', sub: 'viaSub' },
      { titulo: 'Inicial', der: true, campo: 'inicial', sub: 'iniEq' },
      { titulo: 'Ingresos', der: true, campo: 'ingresos', sub: 'ingEq' },
      { titulo: 'Devuelto', der: true, campo: 'devuelto', sub: 'devEq' },
      { titulo: 'Consumo', der: true, campo: 'consumo', sub: 'conEq' },
      { titulo: 'Ajuste conteo', der: true, campo: 'ajuste', sub: 'ajusteUsd' },
      { titulo: 'Saldo', der: true, campo: 'saldoHoy', sub: 'saldoEquiv', destacar: true },
      { titulo: 'Consumo $', der: true, campo: 'consumoUsd' },
      { titulo: 'Precio', der: true, campo: 'precio' },
      { titulo: 'Valor', der: true, campo: 'valor' },
      ...(hayConteo ? [
        { titulo: 'Contado', der: true, campo: 'contado', sub: 'contadoInfo' },
        ...(hayConsDiaRep ? [{ titulo: 'Consumo del día', der: true, campo: 'consDia', sub: 'consDiaCalc' }] : []),
        { titulo: 'Motivo', campo: 'motivo' },
      ] : []),
    ]
    const total = {
      nombre: 'Total', lotesLinea: '', viaTop: '', viaSub: '', iniEq: '', ingEq: '', devEq: '', conEq: '', inicial: limpio(totIni), ingresos: '+' + limpio(totIng),
      devuelto: totDev ? '−' + limpio(totDev) : '—', consumo: totCon ? '−' + limpio(totCon) : '—',
      saldoHoy: `${limpio(totAlaFecha)} sacos`, saldoEquiv: '', consumoUsd: dinero(totConUsd), precio: '', precioDesde: '',
      valor: dinero(totValor), contado: '', contadoInfo: '', consDia: '', consDiaCalc: '',
      ajuste: Math.abs(totAjuste) < 0.001 ? '—' : (totAjuste > 0 ? '+' : '−') + limpio(Math.abs(totAjuste)),
      ajusteUsd: totDesc ? dinero(totDesc) : '', motivo: '',
    }
    const cards = [
      { k: 'Valor total en bodega', v: dinero(totValor) },
      { k: 'Consumo del rango', v: dinero(totConUsd) },
      { k: 'Descuadre total', v: dinero(totDesc), alerta: Math.abs(totDesc) > 0.001 },
      { k: 'Ítems con descuadre', v: '' + nDesc, alerta: nDesc > 0 },
    ]
    return {
      titulo: `Reporte de Bodega — Balanceado`, finca: finca.nombre, categoria: 'Balanceado',
      meta: [
        { k: 'Rango', v: `${corta(desde)} – ${corta(hasta)}` },
        { k: 'Impreso', v: corta(hoyISO()) },
      ],
      cards, columnas, filas: filasRep, total,
      anexo: anexoDatos && anexoDatos.desde === desde ? anexoCierre({ ...anexoDatos, categoria: 'Balanceado' }) : null,
    }
  }
  // Datos de la hoja final (cierre del mes): si todavía no llegaron, se esperan al descargar.
  async function datosAnexo() {
    if (!esJefe || tipoDeRango(desde, hasta) !== 'mes') return null
    if (anexoMes && anexoMes.desde === desde) return anexoMes
    try { const a = await cargarAnexoCierre({ fincaId: finca.id, fn: 'fn_cierres_mes_bal', desde }); setAnexoMes(a); return a } catch { return null }
  }
  async function exportarExcel() { reporteBodegaExcel(construirReporte(await datosAnexo())) }
  function exportarPDF() {
    if (!reporteBodegaPDFEsperando(datosAnexo().then(a => construirReporte(a)))) setAviso({ tipo: 'error', texto: 'El navegador bloqueó la ventana. Permite las ventanas emergentes para exportar a PDF.' })
  }

  const filaNueva = () => ({ nombre: '', marca: '' })
  const setNuevo = (i, campo, val) => setNuevos(ns => ns.map((n, j) => j === i ? { ...n, [campo]: val } : n))

  async function guardarNuevos() {
    const validos = nuevos.filter(n => n.nombre.trim())
    if (!validos.length) { setNuevos([]); return }
    const rows = validos.map(n => ({ nombre: n.nombre.trim(), marca: n.marca.trim() || null }))
    setGuardandoNuevos(true)
    if (esJefeGlobal) {
      const { error } = await supabase.schema('produccion').from('producto').insert(rows)
      setGuardandoNuevos(false)
      if (error) {
        const dup = /duplicate|unique/i.test(error.message)
        setAviso({ tipo: 'error', texto: dup ? 'Alguno ya existe con ese nombre.' : 'No se pudo agregar. ' + error.message })
        return
      }
      setAviso({ tipo: 'ok', texto: `${rows.length} ${rows.length === 1 ? 'balanceado agregado' : 'balanceados agregados'}.` })
    } else {
      const { data: au } = await supabase.auth.getUser()
      const solis = rows.map(r => ({
        finca_id: finca.id, tabla: 'nuevo_producto', registro_id: crypto.randomUUID(),
        valor_propuesto: r, motivo: 'Balanceado que falta en la lista', solicitado_por: au?.user?.id }))
      const { error } = await supabase.schema('produccion').from('solicitud_correccion').insert(solis)
      setGuardandoNuevos(false)
      if (error) { setAviso({ tipo: 'error', texto: 'No se pudo enviar. ' + error.message }); return }
      setAviso({ tipo: 'ok', texto: 'Pedido enviado al jefe. Lo agregará al catálogo.' })
    }
    setNuevos([])
    await cargar()
  }

  async function editarToma(t) {
    const { data } = await supabase.schema('produccion').from('toma_balanceado_linea')
      .select('producto_id, cantidad_contada, cantidad_sistema, consumo_dia, motivo_descuadre').eq('toma_id', t.id)
    const mapa = {}, mapaExacto = {}, md = {}, mo = {}, cd = {}, sis = {}
    const despues = !!t.conto_despues_ui
    ;(data || []).forEach(l => {
      const contada = Number(l.cantidad_contada)              // lo GUARDADO = el "había" al inicio del día
      const consumo = l.consumo_dia != null ? Number(l.consumo_dia) : 0
      // Mostrar lo que FÍSICAMENTE contó ese día, no el "había" reconstruido:
      //  "después" → quedó = había − consumo del día (solo productos alimentados ese día)
      //  "antes"   → el había tal cual.
      // Las filas vuelven a reconstruir el "había" (quedó + consumo), así que al
      // guardar queda idéntico y ya no hay que corregir producto por producto.
      const valExacto = despues && consumo > 0.0001 ? contada - consumo : contada
      // El input muestra 2 decimales; el EXACTO se guarda aparte (ver filas/contadoExacto).
      mapaExacto[l.producto_id] = valExacto
      mapa[l.producto_id] = String(Math.round(valExacto * 100) / 100)
      if (l.consumo_dia != null) cd[l.producto_id] = String(l.consumo_dia)
      if (l.cantidad_sistema != null) sis[l.producto_id] = Number(l.cantidad_sistema)
      if (l.motivo_descuadre) {
        if (MOTIVOS_DESCUADRE.includes(l.motivo_descuadre)) md[l.producto_id] = l.motivo_descuadre
        else { md[l.producto_id] = 'Otro'; mo[l.producto_id] = l.motivo_descuadre }
      }
    })
    setConsumoDia(cd); setSistemaEdit(sis)
    setContado(mapa); setContadoExacto(mapaExacto); setSueltas({}); setMotivoDesc(md); setMotivoOtro(mo)
    setFecha(t.fecha); setObs(t.observacion || ''); setContoDespues(despues)
    setEditToma(t); setSoloRevisar(false); setContando(true); setAviso(null)
  }

  async function corregirDecision(t, nuevoDespues) {
    if (!!t.conto_despues_ui === nuevoDespues || corrigiendoDec) return
    setCorrigiendoDec(t.id); setAviso(null)
    try {
      const lins = lineasToma[t.id] || []
      const signo = nuevoDespues ? 1 : -1
      for (const l of lins) {
        const cons = l.consumo_dia != null ? Number(l.consumo_dia) : (consumoDiaToma[t.id]?.[l.producto_id] ?? 0)
        if (!(cons > 0.0001)) continue
        const nuevaContada = Number(l.cantidad_contada) + signo * cons
        const upd = { cantidad_contada: nuevaContada, diferencia: nuevaContada - Number(l.cantidad_sistema) }
        if (l.consumo_dia == null) upd.consumo_dia = cons
        const { error } = await supabase.schema('produccion').from('toma_balanceado_linea').update(upd).eq('toma_id', t.id).eq('producto_id', l.producto_id)
        if (error) throw error
      }
      const { error: eT } = await supabase.schema('produccion').from('toma_balanceado').update({ conto_despues_ui: nuevoDespues }).eq('id', t.id)
      if (eT) throw eT
      setAviso({ tipo: 'ok', texto: `Conteo corregido: se contó ${nuevoDespues ? 'después' : 'antes'} de alimentar.` })
      await cargar()
    } catch (err) { setAviso({ tipo: 'error', texto: err.message || 'No se pudo corregir.' }) }
    finally { setCorrigiendoDec(null) }
  }

  async function guardarToma() {
    if (soloRevisar) return  // modo revisión: nunca guarda
    if (!llenadas) { setAviso({ tipo: 'error', texto: 'No has contado ningún producto.' }); return }
    const desc = filas.filter(f => f.diferencia !== null && Math.abs(f.diferencia) > 0.001)
    const txt = editToma
      ? `Vas a guardar los cambios del conteo del ${corta(editToma.fecha)}. ¿Guardar?`
      : primeraVez
      ? `Vas a cargar el inventario inicial de balanceado con ${llenadas} productos.\n¿Guardar?`
      : desc.length ? `${desc.length} productos no cuadran. Las diferencias quedan registradas. ¿Guardar?`
                    : 'Todo cuadra. ¿Guardar el conteo?'
    if (!window.confirm(txt)) return
    setGuardando(true)
    try {
      let tomaId
      if (editToma) {
        const { error: eU } = await supabase.schema('produccion').from('toma_balanceado')
          .update({ fecha, observacion: obs || null, conto_despues_ui: !!editToma.conto_despues_ui }).eq('id', editToma.id)
        if (eU) throw eU
        await supabase.schema('produccion').from('toma_balanceado_linea').delete().eq('toma_id', editToma.id)
        tomaId = editToma.id
      } else {
        // Si ya existe un conteo ese día (restricción única finca+fecha), se
        // reemplaza en vez de fallar por duplicado.
        const { data: ex } = await supabase.schema('produccion').from('toma_balanceado')
          .select('id').eq('finca_id', finca.id).eq('fecha', fecha).maybeSingle()
        if (ex) {
          const { error: eU } = await supabase.schema('produccion').from('toma_balanceado')
            .update({ observacion: obs || null, conto_despues_ui: contoDespues }).eq('id', ex.id)
          if (eU) throw eU
          await supabase.schema('produccion').from('toma_balanceado_linea').delete().eq('toma_id', ex.id)
          tomaId = ex.id
        } else {
          const { data: toma, error } = await supabase.schema('produccion').from('toma_balanceado')
            .insert({ finca_id: finca.id, fecha, observacion: obs || null, conto_despues_ui: contoDespues }).select('id').single()
          if (error) throw error
          tomaId = toma.id
        }
      }
      const lineas = filas.filter(f => f.contado !== null).map(f => {
        const hayDesc = !primeraVez && (editToma || Math.abs(f.diferencia || 0) > 0.001)
        const cat = motivoDesc[f.producto_id]
        const motivoD = hayDesc && cat ? (cat === 'Otro' ? (motivoOtro[f.producto_id]?.trim() || 'Otro') : cat) : null
        // Al editar se conserva el Sistema (había esperado) GUARDADO, no se recalcula.
        const sisGuardado = Number(f.habiaSistema)
        return {
          toma_id: tomaId, producto_id: f.producto_id, cantidad_contada: f.habiaContado,
          cantidad_sistema: sisGuardado, diferencia: Number(f.habiaContado) - sisGuardado, motivo_descuadre: motivoD,
          // Consumo del día CONGELADO (queda fijo aunque luego registren comida de ese día).
          consumo_dia: f.cons > 0.0001 ? f.cons : null,
        }
      })
      const { error: e2 } = await supabase.schema('produccion').from('toma_balanceado_linea').insert(lineas)
      if (e2) throw e2
      setAviso({ tipo: 'ok', texto: editToma ? 'Conteo actualizado.' : primeraVez ? 'Inventario inicial cargado.' : `Conteo guardado. ${lineas.length} productos.` })
      setContando(false); setEditToma(null); setContado({}); setContadoExacto({}); setSueltas({}); setMotivoDesc({}); setMotivoOtro({}); setObs(''); setContoDespues(false); await cargar()
    } catch (err) { setAviso({ tipo: 'error', texto: 'No se pudo guardar. ' + (err.message || '') }) }
    finally { setGuardando(false) }
  }

  const nombreProducto = id => saldos.find(s => s.producto_id === id)?.producto || ''

  async function verDescuadres(t) {
    if (detToma === t.id) { setDetToma(null); return }
    setDetToma(t.id)
    if (!detLineas[t.id]) {
      const { data } = await supabase.schema('produccion').from('toma_balanceado_linea')
        .select('producto_id, cantidad_sistema, cantidad_contada, diferencia, motivo_descuadre').eq('toma_id', t.id)
      const desc = (data || []).filter(l => Math.abs(Number(l.diferencia) || 0) > 0.001)
      setDetLineas(m => ({ ...m, [t.id]: desc }))
    }
  }

  async function borrarToma(t) {
    if (!window.confirm(`¿Borrar el conteo del ${corta(t.fecha)}?\n\nEl saldo vuelve a calcularse desde el conteo anterior (o desde cero). No se puede deshacer.`)) return
    const { error } = await supabase.schema('produccion').from('toma_balanceado').delete().eq('id', t.id)
    if (error) { setAviso({ tipo: 'error', texto: 'No se pudo borrar. ' + error.message }); return }
    setAviso({ tipo: 'ok', texto: 'Conteo borrado.' }); await cargar()
  }

  // Cargar inventario inicial de UN producto (nuevo o sin inventario).
  // Lo registra como CONTEO INICIAL (toma es_inicial), no como ajuste: así el
  // arranque aparece en "Saldo Ini." y la columna "Ajustes" queda solo para
  // correcciones de verdad. Reutiliza el conteo inicial del día si ya existe
  // (para no crear un conteo por cada producto).
  async function guardarInicial() {
    if (!iniForm) return
    const cant = Number(String(iniForm.cantidad).replace(',', '.'))
    if (!isFinite(cant) || cant <= 0) { setAviso({ tipo: 'error', texto: 'Escribe una cantidad válida.' }); return }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iniForm.fecha)) { setAviso({ tipo: 'error', texto: 'Fecha inválida.' }); return }
    try {
      // ¿Ya hay un conteo inicial en esa fecha? Si sí, le agrego la línea.
      const { data: ex } = await supabase.schema('produccion').from('toma_balanceado')
        .select('id').eq('finca_id', finca.id).eq('fecha', iniForm.fecha).eq('es_inicial', true).maybeSingle()
      let tomaId = ex?.id
      if (!tomaId) {
        const { data: toma, error } = await supabase.schema('produccion').from('toma_balanceado')
          .insert({ finca_id: finca.id, fecha: iniForm.fecha, es_inicial: true, observacion: 'Inventario inicial' })
          .select('id').single()
        if (error) throw error
        tomaId = toma.id
      }
      // Reemplazo la línea del producto (por si se vuelve a cargar el mismo día).
      await supabase.schema('produccion').from('toma_balanceado_linea')
        .delete().eq('toma_id', tomaId).eq('producto_id', iniForm.productoId)
      const { error: e2 } = await supabase.schema('produccion').from('toma_balanceado_linea')
        .insert({ toma_id: tomaId, producto_id: iniForm.productoId, cantidad_contada: cant,
                  cantidad_sistema: 0, diferencia: cant, motivo_descuadre: null })
      if (e2) throw e2
      setIniForm(null); setAviso({ tipo: 'ok', texto: 'Inventario inicial cargado como conteo inicial.' }); await cargar()
    } catch (err) { setAviso({ tipo: 'error', texto: 'No se pudo cargar. ' + (err.message || '') }) }
  }

  // Recostear un producto: sus lotes y su consumo pasan al precio que rige
  // (los lotes conservan su fecha de compra; cambia precio y plazo). Manual,
  // por producto: el jefe decide cuándo. No se puede deshacer solo, pero es
  // determinístico (siempre recalcula desde el catálogo actual).
  async function recostear(f) {
    setRecosteando(true)
    const { error } = await supabase.schema('produccion')
      .rpc('fn_recostear_producto_finca', { p_finca: finca.id, p_producto: f.producto_id })
    setRecosteando(false)
    if (error) { setAviso({ tipo: 'error', texto: 'No se pudo recostear. ' + error.message }); return }
    setRecosForm(null)
    setAviso({ tipo: 'ok', texto: `${f.producto} recosteado al precio que rige.` })
    await cargar()
  }

  // Detalle por lote en "Qué se movió": entró / consumió / queda por lote (FIFO).
  async function abrirMov(productoId) {
    if (movDet === productoId) { setMovDet(null); return }
    setMovDet(productoId)
    if (!lotesMov[productoId]) {
      const { data, error } = await supabase.schema('produccion')
        .rpc('fn_lotes_movimiento_bal', { p_finca: finca.id, p_producto: productoId, p_hasta: hasta, p_desde: desde })
      const lotes = error ? [] : (data || [])
      setLotesMov(m => ({ ...m, [productoId]: lotes }))
      // Flujo por precio del rango, SIEMPRE (haya o no conteo en el rango). Tras
      // arreglar el costeo del inicial, fn_reporte_consumo_lotes ya da el consumo real
      // y cuadra con el renglón, así que no hace falta el viejo desglose "antes/después
      // del conteo" (que confundía). Consumió = consumo del rango por lote; Queda =
      // stock al cierre por lote (fn_lotes_balanceado); Entró = Consumió + Queda, así el
      // Total da Inicial+Ingresos / Consumo / Saldo. Los conteos van aparte, en
      // "Conteos en el rango".
      if (desde) {
        const [cpR, qdR] = await Promise.all([
          supabase.schema('produccion').rpc('fn_reporte_consumo_lotes', { p_finca: finca.id, p_producto: productoId, p_desde: desde, p_hasta: hasta }),
          supabase.schema('produccion').rpc('fn_lotes_balanceado', { p_finca: finca.id, p_hasta: hasta }),
        ])
        const consumo = (cpR.data || []).map(x => ({ precio: x.precio == null ? null : Number(x.precio), sacos: Number(x.sacos || 0) }))
        const queda = (qdR.data || [])
          .filter(x => x.producto_id === productoId && Number(x.cantidad) > 0.0001)
          .map(x => ({ precio: x.costo_unitario == null ? null : Number(x.costo_unitario), cant: Number(x.cantidad) }))
        setFlujoRango(m => ({ ...m, [productoId]: { consumo, queda } }))
        setLotesRange(m => ({ ...m, [productoId]: null }))
      } else {
        const { data: rg } = await supabase.schema('produccion')
          .rpc('fn_reporte_consumo_lotes', { p_finca: finca.id, p_producto: productoId, p_desde: desde, p_hasta: hasta })
        setLotesRange(m => ({ ...m, [productoId]: rg || [] }))
      }
      setLotesPre(m => ({ ...m, [productoId]: [] }))
    }
  }

  // "Ver composición" de un conteo: los lotes reales (a su precio) que había a esa
  // fecha. Se pide a demanda a fn_lotes_balanceado (stock al día del conteo).
  async function toggleComp(productoId, fecha) {
    const k = productoId + '|' + fecha
    const cur = compDet[k]
    if (cur?.open) { setCompDet(mm => ({ ...mm, [k]: { ...cur, open: false } })); return }
    if (cur?.lotes) { setCompDet(mm => ({ ...mm, [k]: { ...cur, open: true } })); return }
    setCompDet(mm => ({ ...mm, [k]: { open: true, lotes: null } }))
    const { data } = await supabase.schema('produccion')
      .rpc('fn_lotes_balanceado', { p_finca: finca.id, p_hasta: fecha })
    const lotes = (data || [])
      .filter(x => x.producto_id === productoId && Number(x.cantidad) > 0.0001)
      .map(x => ({ costo_unitario: x.costo_unitario, cantidad: x.cantidad }))
    setCompDet(mm => ({ ...mm, [k]: { open: true, lotes } }))
  }

  async function iniciarCorreccion(productoId, lote) {
    // Carga las GUÍAS (compras) que corresponden a este lote. Si hay VARIAS se
    // elige cuál corregir (cada guía su precio, no se mezclan); si es una sola,
    // va directo. Si no hay guías (base de conteo/inicial sin compras), se corrige
    // el catálogo (comportamiento viejo).
    let q = supabase.schema('produccion').from('ingreso_balanceado_linea')
      .select('id, cantidad, costo_unitario, plazo, ingreso_balanceado!inner(id, fecha, numero_guia, proveedor, finca_id)')
      .eq('producto_id', productoId).eq('ingreso_balanceado.finca_id', finca.id)
    if (lote.es_conteo) q = q.lte('ingreso_balanceado.fecha', lote.fecha)
    else q = q.eq('ingreso_balanceado.fecha', lote.fecha)
    const { data } = await q
    const guias = (data || []).map(r => ({
      lineaId: r.id, cantidad: Number(r.cantidad),
      costo: r.costo_unitario == null ? null : Number(r.costo_unitario),
      plazo: r.plazo == null ? 0 : Number(r.plazo),
      fecha: r.ingreso_balanceado.fecha, numero_guia: r.ingreso_balanceado.numero_guia, proveedor: r.ingreso_balanceado.proveedor,
    })).sort((a, b) => a.fecha < b.fecha ? 1 : (a.fecha > b.fecha ? -1 : 0)).slice(0, 25)

    if (guias.length === 0) {
      // Sin guías: corrección de catálogo (conteo/inicial), como antes.
      let plazo = lote.plazo
      if (lote.es_conteo) {
        const { data: pz } = await supabase.schema('produccion').from('plazo_producto')
          .select('plazo, finca_id, vigente_desde').eq('producto_id', productoId)
          .lte('vigente_desde', lote.fecha).or(`vigente_hasta.is.null,vigente_hasta.gte.${lote.fecha}`)
          .or(`finca_id.is.null,finca_id.eq.${finca.id}`)
        if (pz?.length) { const pick = [...pz].sort((a, b) => (!!a.finca_id !== !!b.finca_id) ? (a.finca_id ? -1 : 1) : (a.vigente_desde < b.vigente_desde ? 1 : -1))[0]; if (pick?.plazo != null) plazo = Number(pick.plazo) }
      }
      setCorrige({ productoId, esConteo: lote.es_conteo, catalogo: true, guias: [], sel: null, fecha: lote.fecha, plazo, actual: lote.costo_unitario })
      setCorrPrecio(lote.costo_unitario != null ? String(lote.costo_unitario) : '')
      setCorrAdelante(false); return
    }
    const sel = guias.length === 1 ? guias[0] : null
    setCorrige({ productoId, esConteo: lote.es_conteo, catalogo: false, guias, sel, plazo: sel ? sel.plazo : 0 })
    setCorrPrecio(sel && sel.costo != null ? String(sel.costo) : '')
    setCorrAdelante(false)
  }
  // Elegir una guía del selector de corrección.
  function elegirGuiaCorr(g) {
    setCorrige(c => ({ ...c, sel: g, plazo: g.plazo }))
    setCorrPrecio(g.costo != null ? String(g.costo) : '')
  }

  // Corregir el precio de un lote: arregla el catálogo del período (o de ahí
  // en adelante) y recostea. Solo recalcula los consumos de este balanceado.
  async function guardarCorreccionPrecio() {
    if (!corrige) return
    const v = numDec(corrPrecio)
    if (!(v > 0)) { setAviso({ tipo: 'error', texto: 'Pon un precio mayor que cero.' }); return }
    const pid = corrige.productoId
    setGuardandoCorr(true)
    setAviso({ tipo: 'ok', texto: 'Corrigiendo y recalculando consumos… puede tardar unos segundos.' })
    let error
    if (corrige.catalogo) {
      // Sin guía (conteo/inicial): catálogo + recosteo, como antes.
      ;({ error } = await supabase.schema('produccion').rpc('fn_corregir_precio_lote_bal', {
        p_finca: finca.id, p_producto: pid, p_fecha: corrige.fecha,
        p_plazo: corrige.plazo, p_nuevo: v, p_adelante: corrAdelante,
      }))
    } else {
      if (!corrige.sel) { setGuardandoCorr(false); return }
      // Corrige SOLO esa guía (no mezcla con otras del mismo día) + recostea.
      ;({ error } = await supabase.schema('produccion').rpc('fn_corregir_precio_guia_bal', {
        p_linea_id: corrige.sel.lineaId, p_nuevo: v, p_plazo: corrige.plazo,
      }))
      // "De ahí en adelante": además deja el catálogo en este precio para las
      // compras NUEVAS desde esta fecha (no toca otras guías ya cargadas).
      if (!error && corrAdelante) {
        ;({ error } = await supabase.schema('produccion').rpc('fn_corregir_precio_lote_bal', {
          p_finca: finca.id, p_producto: pid, p_fecha: corrige.sel.fecha,
          p_plazo: corrige.plazo, p_nuevo: v, p_adelante: true,
        }))
      }
    }
    if (error) { setGuardandoCorr(false); setAviso({ tipo: 'error', texto: 'No se pudo corregir. ' + error.message }); return }
    setCorrige(null); setCompDet({})
    await cargar()
    // Refrescar el detalle por lote en pantalla (sin recargar la página).
    const { data } = await supabase.schema('produccion')
      .rpc('fn_lotes_movimiento_bal', { p_finca: finca.id, p_producto: pid, p_hasta: hasta, p_desde: desde })
    const lotes = data || []
    setLotesMov(m => ({ ...m, [pid]: lotes }))
    const cRow = lotes.find(r => r.es_conteo)
    if (cRow && cRow.fecha && desde && cRow.fecha > desde) {
      const { data: pre } = await supabase.schema('produccion')
        .rpc('fn_reporte_consumo_lotes', { p_finca: finca.id, p_producto: pid, p_desde: desde, p_hasta: sumarDias(cRow.fecha, -1) })
      setLotesPre(m => ({ ...m, [pid]: pre || [] }))
    }
    setGuardandoCorr(false)
    setAviso({ tipo: 'ok', texto: 'Precio corregido y consumos recalculados.' })
  }

  function abrirCorregir(f) {
    setCorrForm(f.producto_id)
    setCorrSaldo(limpio(f.saldo))
    setCorrMotivo('')
    setCorrFecha(alDia)
    setCorrUnidad('sacos')
    setCorrAjustes([])
    setAviso(null)
    // Correcciones (ajustes manuales) de este balanceado, para poder borrarlas.
    supabase.schema('produccion').from('ajuste_balanceado')
      .select('id, fecha, cantidad, motivo').eq('finca_id', finca.id).eq('producto_id', f.producto_id)
      .order('fecha', { ascending: false }).limit(20)
      .then(({ data }) => setCorrAjustes((data || []).filter(a => !/inicial/i.test(a.motivo || ''))))
  }

  async function guardarCorreccion(f) {
    let nuevo = Number(String(corrSaldo).replace(',', '.'))
    if (!isFinite(nuevo)) { setAviso({ tipo: 'error', texto: 'El saldo nuevo no es un número.' }); return }
    // Si se escribió en libras, se convierte a sacos (÷ libras por saco de la finca).
    if (corrUnidad === 'libras' && lps) nuevo = nuevo / lps
    const delta = nuevo - Number(f.saldo)
    if (Math.abs(delta) < 0.001) { setCorrForm(null); return }
    if (!corrMotivo.trim()) { setAviso({ tipo: 'error', texto: 'La corrección necesita un motivo.' }); return }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(corrFecha || '')) { setAviso({ tipo: 'error', texto: 'Pon la fecha del descuadre (AAAA-MM-DD).' }); return }
    setGuardandoCorr2(true)
    const { error } = await supabase.schema('produccion').from('ajuste_balanceado')
      .insert({ finca_id: finca.id, fecha: corrFecha, producto_id: f.producto_id, cantidad: delta, motivo: corrMotivo.trim() })
    setGuardandoCorr2(false)
    if (error) { setAviso({ tipo: 'error', texto: error.message }); return }
    setCorrForm(null); setAviso({ tipo: 'ok', texto: `${f.producto} corregido.` }); await cargar()
  }

  async function borrarCorreccion(id) {
    if (!window.confirm('¿Borrar esta corrección? El saldo se recalcula sin ella.')) return
    const { error } = await supabase.schema('produccion').from('ajuste_balanceado').delete().eq('id', id)
    if (error) { setAviso({ tipo: 'error', texto: 'No se pudo borrar. ' + error.message }); return }
    setCorrAjustes(a => a.filter(x => x.id !== id))
    setAviso({ tipo: 'ok', texto: 'Corrección borrada.' })
    await cargar()
  }

  return (
    <div style={{ padding: '1.4rem 1.5rem', maxWidth: '1180px' }}>
      <div style={{ display: 'flex', gap: '22px', marginBottom: '18px', flexWrap: 'wrap', alignItems: 'center' }}>
        <TabU on={seccion === 'bodega'} onClick={() => setSeccion('bodega')}>Bodega</TabU>
        <TabU on={seccion === 'ingresos'} onClick={() => { setSeccion('ingresos'); setContando(false) }}>Ingresos</TabU>
        {seccion === 'bodega' && !contando && (
          <div style={{ marginLeft: 'auto', display: 'flex', gap: '9px', alignItems: 'center' }}>
            {esJefe && <BotonDescargar cargando={cargando} onPDF={exportarPDF} onExcel={exportarExcel} />}
            {esJefe && <button onClick={() => setBajaOpen(true)} style={{ ...btn, color: ROJO, borderColor: '#e7cccb' }}>Dar de baja</button>}
            {esJefe && !primeraVez && (
              <button onClick={() => { setContoDespues(false); setEditToma(null); setFecha(hoyISO()); setContado({}); setSueltas({}); setObs(''); setSoloRevisar(true); setContando(true); setAviso(null) }} style={btn}>
                Revisar bodega
              </button>
            )}
            <button onClick={() => { setContoDespues(false); setSoloRevisar(false); setContando(true) }} style={{ ...btn, background: AZUL, color: 'white', borderColor: AZUL }}>
              {primeraVez ? 'Cargar inventario inicial' : 'Contar la bodega'}
            </button>
          </div>
        )}
      </div>

      {aviso && (
        <div style={{ borderRadius: '10px', padding: '11px 13px', fontSize: '13px', marginBottom: '12px',
          background: aviso.tipo === 'error' ? '#FBEAEA' : '#E1F5EE',
          color: aviso.tipo === 'error' ? ROJO : VERDE }}>{aviso.texto}</div>
      )}

      {esJefe && bajaOpen && (
        <ModalBajaBal finca={finca} productos={filas.filter(f => Number(f.saldo) > 0.001)}
          precioFifoDe={precioFifoDe}
          onCerrar={() => setBajaOpen(false)}
          onHecho={async m => { setBajaOpen(false); setAviso({ tipo: 'ok', texto: m }); await cargar() }} />
      )}

      {seccion === 'ingresos' ? (
        <IngresosBalanceado finca={finca} esJefe={esJefe} onCambio={() => { cargar(); procesarRecosteos(cargar) }} onCorreccion={onCorreccion} />
      ) : contando ? (
        <Caja>
          {soloRevisar && (
            <div style={{ padding: '11px 16px', background: '#E6F1FB', color: AZUL, fontSize: '13px', borderBottom: '0.5px solid ' + BORDE }}>
              <b style={{ fontWeight: 600 }}>Solo para revisar:</b> nada de esto se guarda ni queda en el historial. Llena lo que quieras e imprime.
            </div>
          )}
          {editToma && (
            <div style={{ padding: '11px 16px', background: '#E6F1FB', color: AZUL, fontSize: '13px', borderBottom: '0.5px solid ' + BORDE }}>
              Editando el conteo del {corta(editToma.fecha)}. Cambia las cantidades y guarda.
            </div>
          )}
          <div style={{ padding: '15px 16px', borderBottom: '0.5px solid ' + BORDE, display: 'flex',
                        gap: '16px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <Campo label={soloRevisar ? 'Fecha' : 'Fecha del conteo'}>
              <input type="date" value={fecha} max={hoyISO()} onChange={e => setFecha(e.target.value)} style={inp} />
            </Campo>
            <div style={{ flex: 1, minWidth: '220px' }}>
              <Campo label="Observación">
                <input value={obs} placeholder={soloRevisar ? 'Quién revisó' : 'Quién contó'} onChange={e => setObs(e.target.value)} style={{ ...inp, width: '100%' }} />
              </Campo>
            </div>
          </div>

          {!modoIni && guiasPost.length > 0 && (() => {
            const nom = {}; filas.forEach(f => { nom[f.producto_id] = f.producto })
            return (
              <div style={{ padding: '12px 16px', borderBottom: '0.5px solid ' + BORDE, background: '#FDF3DF' }}>
                <div style={{ fontSize: '13px', fontWeight: 600, color: '#6b4e12', marginBottom: '4px' }}>
                  ⚠ Ojo: estás contando el {ddmm(fecha)}, pero después llegaron estas guías
                </div>
                {guiasPost.map((g, i) => (
                  <div key={i} style={{ fontSize: '12.5px', color: '#7a5410', lineHeight: 1.6 }}>
                    Guía {g.guia || 's/n'} · {ddmm(g.fecha)} — {g.lineas.map(l => `${nom[l.producto_id] || 'balanceado'} ${limpio(Number(l.cantidad))} sacos`).join(', ')}
                  </div>
                ))}
                <div style={{ fontSize: '12.5px', color: '#7a5410', marginTop: '4px', fontWeight: 600 }}>
                  No los cuentes: anota solo lo que había el {ddmm(fecha)}.
                </div>
              </div>
            )
          })()}

          {/* Si ese día ya hay consumos, preguntar si contó antes o después de
              alimentar (el default "Antes" = como funciona hoy). */}
          {!modoIni && Object.values(consumoDia).some(v => v > 0.0001) && (
            <div style={{ padding: '13px 16px', borderBottom: '0.5px solid ' + BORDE, background: '#FDF3DF',
                          display: 'flex', gap: '14px', alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '13px', color: '#6b4e12', fontWeight: 600, flex: 1, minWidth: '240px' }}>
                Ese día ya hay consumos registrados. ¿Contaste antes o después de alimentar?
              </span>
              <Seg valor={contoDespues ? 'despues' : 'antes'}
                   onCambio={v => setContoDespues(v === 'despues')}
                   opciones={[['antes', 'Conté antes de alimentar'], ['despues', 'Conté después']]} />
            </div>
          )}

          {(() => {
          const esRecuento = !(primeraVez || editToma)
          const gtcC = modoIni ? G_CONTEO : G_CONTEO_EDIT
          const base = esRecuento ? filas.filter(f => coincide(f.producto)) : filas
          const lista = esRecuento
            ? [...base].sort((a, b) => {
                const ia = Number(a.esperado) > 0.0001 ? 0 : 1, ib = Number(b.esperado) > 0.0001 ? 0 : 1
                return ia !== ib ? ia - ib : String(a.producto).localeCompare(String(b.producto), 'es')
              })
            : base
          const primeraSin = esRecuento ? lista.findIndex(f => !(Number(f.esperado) > 0.0001)) : -1
          return (<>
          <Encabezado gtc={gtcC} centrar cols={modoIni
            ? ['Balanceado', 'Llega / se aplica', '', 'Inventario inicial', '']
            : ['Balanceado', 'Llega / se aplica', editToma ? 'Había antes' : 'Sistema', 'Contó', 'Consumo del día', 'Diferencia', 'Queda']} />
          {lista.map((f, idx) => (
            <Fragment key={f.producto_id}>
            {esRecuento && primeraSin > 0 && idx === primeraSin && (
              <div style={{ padding: '9px 14px', background: '#fbfcfe', borderTop: '1px solid ' + BORDE, borderBottom: '0.5px solid ' + BORDE, fontSize: '11px', fontWeight: 600, color: GRIS, textTransform: 'uppercase', letterSpacing: '.03em' }}>Sin inventario</div>
            )}
            <Fila gtc={gtcC}>
              <Cel>{f.producto}{!modoIni && postPorProd[f.producto_id] && (
                <span style={{ display: 'block', marginTop: '3px' }}><span style={{ fontSize: '10.5px', background: '#FDF3DF', color: '#7a5410', border: '0.5px solid #eedcb0', borderRadius: '6px', padding: '1px 6px' }}>
                  llegaron {limpio(postPorProd[f.producto_id].cant)} el {ddmm(postPorProd[f.producto_id].fecha)}
                </span></span>
              )}</Cel>
              <Cel centro gris><span style={{ color: NAVY, fontWeight: 500 }}>Saco</span> → Libras<div style={{ fontSize: '10px', color: GRIS }}>1 saco = {lpsDia(fecha)} lb</div></Cel>
              {modoIni ? (<>
                <Cel centro gris></Cel>
                <div style={{ padding: '5px 10px' }}>
                  <CampoNumero maxDec={2} value={contado[f.producto_id] ?? ''} placeholder="Sacos" onChange={v => setContado(c => ({ ...c, [f.producto_id]: v }))} style={{ ...inp, width: '100%', textAlign: 'right' }} />
                </div>
                <Cel></Cel>
              </>) : (<>
                {/* Sistema / Había antes (recalculado a la fecha del conteo) */}
                <Cel centro gris>
                  <><span style={{ fontWeight: 600 }}>{limpio(f.esperado)}</span><div style={{ fontSize: '10px', color: '#aab8c6' }}>Sacos</div><div style={{ fontSize: '10px', color: GRIS }}>= {lbTxt(f.esperado)}</div></>
                </Cel>
                {/* Contó */}
                <div style={{ padding: '5px 10px' }}>
                  <div style={{ display: 'flex', gap: '6px', alignItems: 'flex-end', justifyContent: 'center' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      <span style={{ fontSize: '10px', color: GRIS }}>Sacos</span>
                      <CampoNumero maxDec={2} value={contado[f.producto_id] ?? ''} placeholder="0" onChange={v => setContado(c => ({ ...c, [f.producto_id]: v }))} style={{ ...inp, width: '70px', textAlign: 'right' }} />
                    </div>
                    <span style={{ color: '#c3d0db', paddingBottom: '8px' }}>+</span>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      <span style={{ fontSize: '10px', color: GRIS }}>Libras</span>
                      <CampoNumero maxDec={2} value={sueltas[f.producto_id] ?? ''} placeholder="0" onChange={v => setSueltas(c => ({ ...c, [f.producto_id]: v }))} style={{ ...inp, width: '70px', textAlign: 'right' }} />
                    </div>
                  </div>
                  {f.contado !== null && <div style={{ fontSize: '9.5px', color: GRIS, marginTop: '4px', textAlign: 'center' }}>= {limpio(f.contado)} sacos · {limpio(f.contado * lpsDia(fecha))} lb</div>}
                </div>
                {/* Consumo del día */}
                <Cel centro>
                  {f.cons > 0.0001
                    ? <span style={{ display: 'inline-block', background: '#FDF3DF', border: '0.5px solid #eedcb0', borderRadius: '8px', padding: '5px 9px' }}><b style={{ color: '#7a5410', fontSize: '13px' }}>{limpio(f.cons)}</b><span style={{ display: 'block', fontSize: '9px', color: '#BA7517' }}>{editToma ? 'del ' + ddmm(fecha) : 'hoy'}</span></span>
                    : <span style={{ color: '#c3d0db' }}>—</span>}
                </Cel>
                {/* Diferencia (Contó − Sistema recalculado) */}
                <Cel centro color={f.diferencia === null ? '#c3d0db' : f.diferencia < 0 ? ROJO : f.diferencia > 0 ? AMBAR : VERDE}>
                  {f.diferencia === null ? '—' : Math.abs(f.diferencia) < 0.001 ? 'Cuadra' : (f.diferencia < 0 ? 'Faltan ' : 'Sobran ') + limpio(Math.abs(f.diferencia))}
                  {f.diferencia !== null && Math.abs(f.diferencia) >= 0.001 && <div style={{ fontSize: '10px', color: GRIS, fontWeight: 400 }}>= {lbTxt(f.diferencia)}</div>}
                </Cel>
                {/* Queda (si no has contado, el esperado = Sistema − Consumo) */}
                <Cel centro fuerte color={NAVY}>
                  {f.contado !== null
                    ? <><span style={{ fontWeight: 700 }}>{limpio(f.saldoFinal)}</span><div style={{ fontSize: '10px', color: GRIS }}>Sacos</div><div style={{ fontSize: '10px', color: GRIS, fontWeight: 400 }}>= {lbTxt(f.saldoFinal)}</div></>
                    : <><span style={{ fontWeight: 600, color: GRIS }}>{limpio(Number(f.saldo))}</span><div style={{ fontSize: '10px', color: '#aab8c6' }}>Sacos</div><div style={{ fontSize: '10px', color: '#aab8c6', fontWeight: 400 }}>= {lbTxt(f.saldo)}</div></>}
                </Cel>
              </>)}
              {!modoIni && f.contado !== null && postPorProd[f.producto_id] && f.diferencia > 0.001
                && Math.abs(f.diferencia - postPorProd[f.producto_id].cant) <= Math.max(0.05 * postPorProd[f.producto_id].cant, 0.01) && (
                <div style={{ gridColumn: '1 / -1', padding: '0 12px 8px', fontSize: '12px', color: ROJO, fontWeight: 600 }}>
                  ⓘ Contaste {limpio(f.diferencia)} de más, justo lo que llegó el {ddmm(postPorProd[f.producto_id].fecha)}. ¿Seguro que ya estaban el {ddmm(fecha)}?
                </div>
              )}
              {!modoIni && !soloRevisar && f.contado !== null && Math.abs(f.diferencia || 0) > 0.001 && (
                <div style={{ gridColumn: '1 / -1', padding: '0 12px 11px', display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', borderBottom: '0.5px solid #f1f6f9', marginTop: '-2px' }}>
                  <span style={{ fontSize: '11px', color: GRIS }}>{f.diferencia < 0 ? '¿Por qué faltan?' : '¿Por qué sobran?'}</span>
                  <select value={motivoDesc[f.producto_id] || ''} onChange={e => setMotivoDesc(m => ({ ...m, [f.producto_id]: e.target.value }))} style={{ ...inp, width: '180px', padding: '5px 8px' }}>
                    <option value="">Elegir motivo</option>
                    {MOTIVOS_DESCUADRE.map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                  {motivoDesc[f.producto_id] === 'Otro' && (
                    <input value={motivoOtro[f.producto_id] || ''} placeholder="Especifica el motivo"
                      onChange={e => setMotivoOtro(m => ({ ...m, [f.producto_id]: e.target.value }))} style={{ ...inp, flex: 1, minWidth: '160px', padding: '5px 8px' }} />
                  )}
                </div>
              )}
            </Fila>
            </Fragment>
          ))}
          </>)
          })()}
          <div style={{ padding: '13px 16px', borderTop: '0.5px solid ' + BORDE, background: '#fafcfd',
                        display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
            <button onClick={() => { setContando(false); setContado({}); setContadoExacto({}); setSueltas({}); setMotivoDesc({}); setMotivoOtro({}); setEditToma(null); setContoDespues(false); setSoloRevisar(false); setObs('') }} style={btn}>{soloRevisar ? 'Cerrar' : 'Cancelar'}</button>
            {soloRevisar ? (
              <button onClick={imprimirRevision} style={{ ...btn, background: AZUL, color: 'white', borderColor: AZUL }}>Imprimir</button>
            ) : (
            <button onClick={guardarToma} disabled={guardando || !llenadas}
              style={{ ...btn, background: AZUL, color: 'white', borderColor: AZUL,
                       opacity: (guardando || !llenadas) ? 0.5 : 1 }}>
              {guardando ? 'Guardando...' : editToma ? 'Guardar cambios' : primeraVez ? 'Cargar inventario' : 'Guardar conteo'}
            </button>
            )}
          </div>
        </Caja>
      ) : cargando && !saldos.length ? (
        <Caja><div style={{ padding: '30px', textAlign: 'center', color: GRIS, fontSize: '13px' }}>Cargando...</div></Caja>
      ) : (
        <>
          <div style={{ display: 'flex', gap: '10px', marginBottom: '18px', flexWrap: 'wrap', alignItems: 'center' }}>
            <Seg valor={vista} onCambio={setVista} opciones={[['saldo', 'Cuánto hay'], ['movimientos', 'Qué se movió']]} />
            {vista === 'saldo' && (nSinInv > 0 || selProd.length > 0) && (
              <GhostBtn on={verSinInv} onClick={() => setVerSinInv(v => !v)}>
                {verSinInv ? 'Ocultar sin inventario' : `Sin inventario (${nSinInv})`}
              </GhostBtn>
            )}
            {vista === 'movimientos' && (nSinInvMov > 0 || selProd.length > 0) && (
              <GhostBtn on={verSinInv} onClick={() => setVerSinInv(v => !v)}>
                {verSinInv ? 'Ocultar sin inventario' : `Sin inventario (${nSinInvMov})`}
              </GhostBtn>
            )}
            <BuscadorFiltro value={busq} onChange={setBusq} seleccion={selProd} onSeleccion={setSelProd}
              opciones={[...new Set(saldos.map(s => s.producto))].sort()}
              placeholder="Buscar balanceado…" />
            {vista === 'saldo' ? (
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: GRIS }}>
                al <input type="date" value={fAlDia} max={hoyISO()} onChange={e => setFAlDia(e.target.value)} style={inp} />
                <button onClick={() => { if (fAlDia) { setAplicando(true); setAlDia(fAlDia) } }}
                  style={(fAlDia !== alDia) ? { ...btn, background: AZUL, color: 'white', borderColor: AZUL } : btn}>Aplicar</button>
                {alDia !== hoyISO() && (
                  <button onClick={() => { setAplicando(true); setAlDia(hoyISO()) }}
                    style={{ background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontSize: '12px', color: AZUL }}>volver a hoy</button>
                )}
              </label>
            ) : (
              <>
                <FiltroPeriodo desde={desde} hasta={hasta}
                  onCambiar={(d, h) => { setAplicando(true); setModoMov('fechas'); setDesde(d); setHasta(h) }}
                  conteo={{ activo: modoMov === 'conteo', onActivar: () => { setAplicando(true); setModoMov('conteo') }, nav: (
                  periodos.length ? (
                    <span style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                      <button onClick={() => { setAplicando(true); setPeriodoSel(i => Math.min(i + 1, periodos.length - 1)) }} disabled={periodoSel >= periodos.length - 1}
                        style={{ ...btn, padding: '7px 10px', opacity: periodoSel >= periodos.length - 1 ? 0.4 : 1 }}>‹</button>
                      <select value={periodoSel} onChange={e => { setAplicando(true); setPeriodoSel(Number(e.target.value)) }} style={{ ...selChip, minWidth: '250px' }}>
                        {periodos.map((p, i) => <option key={i} value={i}>{p.label}</option>)}
                      </select>
                      <button onClick={() => { setAplicando(true); setPeriodoSel(i => Math.max(i - 1, 0)) }} disabled={periodoSel <= 0}
                        style={{ ...btn, padding: '7px 10px', opacity: periodoSel <= 0 ? 0.4 : 1 }}>›</button>
                    </span>
                  ) : <span style={{ fontSize: '13px', color: GRIS }}>Aún no hay conteos.</span>
                  ) }} />
              </>
            )}
            {aplicando && saldos.length > 0 && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', padding: '5px 12px',
                             background: '#E6F1FB', color: AZUL, borderRadius: '999px', fontSize: '12.5px', fontWeight: 500 }}>
                <span className="cp-spin" style={{ width: '12px', height: '12px', border: '2px solid ' + AZUL,
                                                   borderTopColor: 'transparent', borderRadius: '50%', display: 'inline-block' }} />
                Actualizando…
              </span>
            )}
          </div>

          {/* Mientras recarga (con datos en pantalla), se apaga el contenido. */}
          <div style={{ opacity: (aplicando && saldos.length > 0) ? 0.45 : 1, transition: 'opacity .15s' }}>
          {vista === 'saldo' ? (
            <>
              {esJefe && (
                <div style={{ display: 'flex', gap: '11px', marginBottom: '12px', flexWrap: 'wrap' }}>
                  <Kpi k="Valor de la bodega" v={dinero(valorBodega)} />
                  <Kpi k="Con problema" v={negativos ? `${negativos} en negativo` : 'Ninguno'} alerta={negativos > 0} />
                </div>
              )}
              {primeraVez && (
                filas.some(f => Number(f.saldo) !== 0) ? (
                  <Nota color={AMBAR} bg="#FAEEDA">
                    Aún no has hecho un conteo físico de esta finca. El saldo de arriba viene de los ingresos registrados. Cuando cuentes la bodega con “Cargar inventario inicial”, ese conteo fija el punto de partida.
                  </Nota>
                ) : (
                  <Nota color={AMBAR} bg="#FAEEDA">
                    Todavía no se ha contado el balanceado de esta finca. Carga el inventario inicial y de ahí el saldo se lleva solo.
                  </Nota>
                )
              )}
              <Caja>
                <Encabezado gtc={esJefe ? G_SALDO_J : G_SALDO_B} cols={esJefe ? ['Balanceado', 'Saldo', 'Precio saco', 'Valor', ''] : ['Balanceado', 'Saldo']} />
                {filas.filter(f => coincide(f.producto) && (verSinInv || !esSinInvFila(f)))
                      .sort((a, b) => (esSinInvFila(a) ? 1 : 0) - (esSinInvFila(b) ? 1 : 0))
                      .map(f => {
                  const dg = desglose[f.producto_id] || []
                  const pi = precioInfo[f.producto_id]
                  const warn = esJefe && pi?.semaforo === 'warn'
                  // Recosteable: hay algún lote SIN precio, o a un precio distinto
                  // al que rige. Los lotes sin precio son los que más lo necesitan.
                  const ruling = Number(f.precio) || 0
                  const recostable = esJefeGlobal && ruling > 0 &&
                    (lotes[f.producto_id] || []).some(L => L.costo == null || Math.abs(Number(L.costo) - ruling) > 0.005)
                  const varios = dg.length > 1 || (dg.length === 1 && dg[0].plazo !== 0) || warn || recostable
                  const ab = abierto === f.producto_id
                  const sinInv = Math.abs(Number(f.saldo)) < 0.001 && !((lotes[f.producto_id] || []).length)
                  return (
                  <div key={f.producto_id}>
                  <Fila gtc={esJefe ? G_SALDO_J : G_SALDO_B}>
                    <Cel>
                      {varios ? (
                        <button onClick={() => setAbierto(ab ? null : f.producto_id)} style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: '13px', color: NAVY, textAlign: 'left' }}>
                          <span style={{ color: GRIS, marginRight: '5px' }}>{ab ? '▾' : '▸'}</span>{f.producto}
                        </button>
                      ) : f.producto}
                    </Cel>
                    <Cel der fuerte color={Number(f.saldo) < 0 ? ROJO : NAVY}>{corrForm === f.producto_id
                      ? <CampoNumero autoFocus maxDec={2} value={corrSaldo} onChange={setCorrSaldo} style={{ ...inp, width: '100%', textAlign: 'right', fontVariantNumeric: 'tabular-nums', borderColor: '#9cc4e8' }} />
                      : sinInv ? <span style={{ fontSize: '12px', color: AMBAR, fontWeight: 400 }}>Sin inventario</span> : <>{limpio(f.saldo)} <span style={{ fontSize: '11px', color: GRIS }}>sacos</span></>}</Cel>
                    {esJefe && <Cel der>{f.precio ? <><span style={{ fontSize: '15px', fontWeight: 500, color: NAVY }}>{dineroExacto(f.precio)}</span><span style={{ display: 'block', fontSize: '10px', color: '#a7b4c1', fontWeight: 400 }}>
                      {pi?.aplicado ? `${PLAZO_LBL[pi.aplicado.plazo] || 'catálogo'}${pi.aplicado.desde ? ' · desde ' + corta(pi.aplicado.desde) : ''}` : 'catálogo'}
                      {warn && <span style={{ color: AMBAR }}> · Revisar</span>}
                    </span></> : <span style={{ color: GRIS }}>Sin precio</span>}</Cel>}
                    {esJefe && <Cel der><span style={{ fontSize: '15px', fontWeight: 500, color: NAVY }}>{dinero(Number(valorFifo[f.producto_id] || 0))}</span></Cel>}
                    {esJefe && <div style={{ padding: '6px 10px', textAlign: 'right' }}>
                      {esJefeGlobal && (sinInv
                        ? <button onClick={() => setIniForm({ productoId: f.producto_id, cantidad: '', fecha: hoyISO() })} style={{ background: '#fff', border: '0.5px solid #9cc4e8', color: AZUL, borderRadius: '8px', padding: '5px 11px', fontSize: '12px', fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' }}>Cargar inicial</button>
                        : <button onClick={() => (corrForm === f.producto_id ? setCorrForm(null) : abrirCorregir(f))} style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: '11px', color: GRIS, textDecoration: 'underline' }}>{corrForm === f.producto_id ? 'Cerrar' : 'Corregir'}</button>)}
                    </div>}
                  </Fila>
                  {esJefeGlobal && corrForm === f.producto_id && (
                    <div style={{ padding: '10px 14px', background: '#f6f9fb', borderBottom: '0.5px solid #f1f6f9' }}>
                      <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                        <label style={{ fontSize: '12px', color: GRIS, display: 'flex', alignItems: 'center', gap: '6px' }}>
                          Ingresar en
                          <Seg valor={corrUnidad} onCambio={u => {
                            const v = Number(String(corrSaldo).replace(',', '.')) || 0
                            const enSacos = corrUnidad === 'libras' ? v / (lps || 1) : v
                            setCorrSaldo(limpio(u === 'libras' ? enSacos * (lps || 1) : enSacos))
                            setCorrUnidad(u)
                          }} opciones={[['sacos', 'Sacos'], ['libras', 'Libras']]} />
                        </label>
                        <span style={{ fontSize: '12px', color: GRIS }}>Motivo:</span>
                        <input value={corrMotivo} placeholder="Por qué se corrige — queda en la bitácora"
                          onChange={e => setCorrMotivo(e.target.value)}
                          onKeyDown={e => e.key === 'Enter' && guardarCorreccion(f)}
                          style={{ ...inp, flex: 1, minWidth: '220px' }} />
                        <label style={{ fontSize: '12px', color: GRIS, display: 'flex', alignItems: 'center', gap: '6px' }}>
                          Fecha
                          <input type="date" value={corrFecha} max={hoyISO()}
                            onChange={e => setCorrFecha(e.target.value)} style={{ ...inp, width: '150px' }} />
                        </label>
                        <Btn onClick={() => setCorrForm(null)}>Cancelar</Btn>
                        <Btn primario onClick={() => guardarCorreccion(f)} disabled={guardandoCorr2}>
                          {guardandoCorr2 ? 'Guardando...' : 'Guardar corrección'}
                        </Btn>
                      </div>
                      {corrAjustes.length > 0 && (
                        <div style={{ marginTop: '11px', fontSize: '12px', color: GRIS }}>
                          <div style={{ marginBottom: '4px' }}>Correcciones de este balanceado (bórralas si fueron un error):</div>
                          {corrAjustes.map(a => (
                            <div key={a.id} style={{ display: 'flex', alignItems: 'baseline', gap: '8px', padding: '3px 0' }}>
                              <span>{corta(a.fecha)} · {Number(a.cantidad) > 0 ? '+' : ''}{limpio(a.cantidad)} sacos{a.motivo ? ` · ${a.motivo}` : ''}</span>
                              <button onClick={() => borrarCorreccion(a.id)} style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: '11.5px', color: ROJO }}>borrar</button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {recosForm === f.producto_id && (
                    <div style={{ background: '#f6f9fb', padding: '13px 16px', borderBottom: '0.5px solid #f1f6f9' }}>
                      <div style={{ fontSize: '13px', color: NAVY, marginBottom: '6px' }}>
                        Recostear <b>{f.producto}</b> al precio que rige: <b>{dineroExacto(ruling)}</b>{pi?.aplicado ? ` · ${PLAZO_LBL[pi.aplicado.plazo]}` : ''}.
                      </div>
                      <div style={{ fontSize: '12px', color: GRIS, marginBottom: '11px', lineHeight: 1.5 }}>
                        Los lotes a otro precio pasan a {dineroExacto(ruling)} (mantienen su fecha de compra; cambia precio y plazo) y se recostea el consumo de este balanceado. Es re-ejecutable, pero no se deshace solo.
                      </div>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button onClick={() => recostear(f)} disabled={recosteando}
                          style={{ ...btn, background: AZUL, color: '#fff', borderColor: AZUL, opacity: recosteando ? 0.5 : 1 }}>
                          {recosteando ? 'Recosteando...' : `Recostear a ${dineroExacto(ruling)}`}
                        </button>
                        <button onClick={() => setRecosForm(null)} style={btn}>Mantener</button>
                      </div>
                    </div>
                  )}
                  {iniForm?.productoId === f.producto_id && (
                    <div style={{ background: '#f6f9fb', padding: '12px 16px', borderBottom: '0.5px solid #f1f6f9', display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                      <div><div style={{ fontSize: '11px', color: GRIS, marginBottom: '4px' }}>Cantidad (sacos)</div><CampoNumero maxDec={2} autoFocus value={iniForm.cantidad} onChange={v => setIniForm(x => ({ ...x, cantidad: v }))} style={{ padding: '8px 9px', fontSize: '13px', fontFamily: 'inherit', border: '0.5px solid ' + BORDE, borderRadius: '8px', width: '100px', textAlign: 'right' }} /></div>
                      <div><div style={{ fontSize: '11px', color: GRIS, marginBottom: '4px' }}>Fecha</div><input type="date" value={iniForm.fecha} max={hoyISO()} onChange={e => setIniForm(x => ({ ...x, fecha: e.target.value }))} style={{ padding: '8px 9px', fontSize: '13px', fontFamily: 'inherit', border: '0.5px solid ' + BORDE, borderRadius: '8px' }} /></div>
                      <button onClick={guardarInicial} style={{ ...btn, background: AZUL, color: '#fff', borderColor: AZUL }}>Guardar inicial</button>
                      <button onClick={() => setIniForm(null)} style={btn}>Cancelar</button>
                    </div>
                  )}
                  {ab && (
                    <div style={{ padding: '10px 14px 12px', background: '#f6f9fb', borderBottom: '0.5px solid #f1f6f9' }}>
                      {esJefe && warn && pi && (
                        <div style={{ marginBottom: '12px', background: '#fff', border: '0.5px solid #e8d5b0', borderRadius: '12px', padding: '12px 14px' }}>
                          <div style={{ fontSize: '11px', fontWeight: 500, color: AMBAR, marginBottom: '9px', textTransform: 'uppercase', letterSpacing: '.03em' }}>Verificación de precio</div>
                          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '10px' }}>
                            <div style={{ background: '#f6f9fb', borderRadius: '10px', padding: '8px 12px' }}>
                              <div style={{ fontSize: '10px', color: GRIS }}>Se aplica</div>
                              <div style={{ fontSize: '16px', fontWeight: 600 }}>{pi.aplicado ? dineroExacto(pi.aplicado.precio) : 'sin precio'}</div>
                              <div style={{ fontSize: '11px', color: GRIS }}>{pi.aplicado ? `${PLAZO_LBL[pi.aplicado.plazo]}${pi.aplicado.desde ? ' · desde ' + corta(pi.aplicado.desde) : ''}` : 'el plazo que rige no tiene precio'}</div>
                            </div>
                            {pi.otros.map((o, i) => (
                              <div key={i} style={{ background: '#FAEEDA', borderRadius: '10px', padding: '8px 12px' }}>
                                <div style={{ fontSize: '10px', color: AMBAR }}>También pusiste</div>
                                <div style={{ fontSize: '16px', fontWeight: 600, color: AMBAR }}>{dineroExacto(o.precio)}</div>
                                <div style={{ fontSize: '11px', color: AMBAR }}>{PLAZO_LBL[o.plazo]}{o.desde ? ' · desde ' + corta(o.desde) : ''} · no rige</div>
                              </div>
                            ))}
                          </div>
                          <div style={{ fontSize: '12px', color: NAVY, lineHeight: 1.5 }}>
                            {pi.rigeSinPrecio
                              ? 'El plazo que rige no tiene precio puesto, por eso se usa un respaldo. Pon el precio en ese plazo o cambia el plazo que rige.'
                              : 'Se costea con el plazo que rige. Si querías otro precio, cambia el plazo que rige o pon ese valor en el plazo correcto.'}
                            {abrirPrecios && <>{' '}<button onClick={() => abrirPrecios()} style={{ background: 'none', border: 'none', padding: 0, color: AZUL, cursor: 'pointer', fontFamily: 'inherit', fontSize: '12px', textDecoration: 'underline' }}>Ir a precios</button></>}
                          </div>
                        </div>
                      )}
                      {esJefe && (lotes[f.producto_id] || []).length > 0 && (
                        <div style={{ marginBottom: dg.length ? '12px' : 0 }}>
                          <div style={{ fontSize: '11px', color: GRIS, textTransform: 'uppercase', marginBottom: '10px' }}>Cuánto queda a cada precio</div>
                          <div style={{ position: 'relative', paddingLeft: '20px' }}>
                            <div style={{ position: 'absolute', left: '4px', top: '8px', bottom: '8px', width: '1.5px', background: BORDE }} />
                            {[...(lotes[f.producto_id] || [])].sort((a, b) => ((a.fecha || '0') !== (b.fecha || '0') ? ((a.fecha || '0') < (b.fecha || '0') ? -1 : 1) : (a.es_conteo === b.es_conteo ? 0 : a.es_conteo ? -1 : 1))).map((L, i) => {
                              const distinto = ruling > 0 && (L.costo == null || Math.abs(Number(L.costo) - ruling) > 0.005)
                              return (
                              <div key={i} style={{ position: 'relative', padding: '7px 0' }}>
                                <div style={{ position: 'absolute', left: '-20px', top: '12px', width: '9px', height: '9px', borderRadius: '50%', background: distinto ? '#FAEEDA' : '#fff', border: '1.5px solid ' + (distinto ? '#d9a441' : AZUL) }} />
                                <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', flexWrap: 'wrap' }}>
                                  <span style={{ fontWeight: 600, fontSize: '13.5px', fontVariantNumeric: 'tabular-nums' }}>{limpio(L.cantidad)} sacos</span>
                                  <span style={{ fontSize: '11.5px', color: distinto ? AMBAR : GRIS }}>{L.costo == null ? 'sin precio' : dineroExacto(L.costo)}{L.fecha && L.plazo != null ? ' · ' + (PLAZO_LBL[L.plazo] || 'contado') : ''} · {L.fecha ? 'compra ' + corta(L.fecha) : 'del conteo físico'}{distinto && L.costo != null ? ' · no es el que rige' : ''}</span>
                                  {i === 0 && <span style={{ fontSize: '10px', fontWeight: 600, padding: '1px 8px', borderRadius: '20px', background: '#eaf6f0', color: '#0f6e56' }}>se gasta primero</span>}
                                </div>
                                {distinto && esJefeGlobal && (
                                  <button onClick={() => setRecosForm(recosForm === f.producto_id ? null : f.producto_id)}
                                    style={{ marginTop: '6px', fontSize: '12px', padding: '4px 10px', background: '#F5D9A6', color: '#6b3f08', border: 'none', borderRadius: '8px', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 500 }}>
                                    Recostear a {dineroExacto(ruling)}
                                  </button>
                                )}
                              </div>
                            )})}
                          </div>
                        </div>
                      )}
                      {dg.length > 0 && (
                        <div style={{ fontSize: '12px', color: GRIS }}>
                          <span style={{ textTransform: 'uppercase', fontSize: '11px', letterSpacing: '.03em' }}>Por plazo de pago: </span>
                          {dg.map((d, i) => <span key={i}>{i ? ' · ' : ''}{PLAZO_LBL[d.plazo]} {limpio(d.cantidad)}</span>)}
                          <span> sacos</span>
                        </div>
                      )}
                    </div>
                  )}
                  </div>
                )})}
              </Caja>
            </>
          ) : (
            <Caja>
              <Encabezado gtc={gMov} cols={colsMov} />
              {movs.filter(m => coincide(m.producto) && (verSinInv || !esSinInvMov(m)))
                    .sort((a, b) => (esSinInvMov(a) ? 1 : 0) - (esSinInvMov(b) ? 1 : 0)).map(m => {
                const cq = conteoQuien[m.producto_id]
                // Si el período arranca en un conteo (o en el inventario inicial),
                // ese valor contado ES el Saldo Ini. — no se repite en "Conteo".
                const iniEsConteo = anclaInicio(m)
                const apertura = aperturaInicial(m)
                const usaApertura = apertura != null
                const contInicial = usaApertura || (iniEsConteo && cq?.esInicial)
                const iniMostrar = usaApertura ? apertura : (iniEsConteo ? m.conteo : m.saldo_inicial)
                const iniEsAncla = usaApertura || iniEsConteo
                const conteoMostrar = iniEsConteo ? null : m.conteo
                const fechaConteoIni = iniRango[m.producto_id]?.fecha || cq?.fecha || desde
                const detalle = cq && (
                  <>
                    <button onClick={() => setConteoDet(conteoDet === m.producto_id ? null : m.producto_id)}
                      title="Ver quién contó y cuándo"
                      style={{ border: 'none', background: 'none', cursor: 'pointer', color: AZUL, fontSize: '10px', padding: '0 0 0 5px', lineHeight: 1 }}>
                      {conteoDet === m.producto_id ? '▾' : '▸'}</button>
                    {conteoDet === m.producto_id && (
                      <div style={{ fontSize: '9.5px', color: GRIS, marginTop: '2px', fontWeight: 400 }}>
                        {cq.autor || 'desconocido'} · {corta(cq.fecha)}
                      </div>
                    )}
                  </>
                )
                const keyE = m.producto_id + '|entro', keyA = m.producto_id + '|aplico'
                const entroList = entroDet[m.producto_id] || [], aplicoList = aplicoDet[m.producto_id] || []
                const openE = !!movAbierto[keyE] && entroList.length > 0
                const openA = !!movAbierto[keyA] && aplicoList.length > 0
                // Desglose del saldo: cómo se arma (inicial + ingresos − consumo,
                // más/menos el ajuste del conteo físico). Solo en "Por fechas".
                const keyS = m.producto_id + '|saldo'
                const openS = modoMov === 'fechas' && !!movAbierto[keyS]
                // Bajas (robo/merma/daño) del producto dentro del período, para
                // la flechita de la columna Ajustes (solo en "Por conteo").
                const keyAj = m.producto_id + '|ajuste'
                const bajasProd = bajas.filter(b => b.producto_id === m.producto_id && b.fecha >= desde && b.fecha <= hasta)
                const openAj = modoMov === 'conteo' && !!movAbierto[keyAj] && bajasProd.length > 0
                const sIni = Number(iniMostrar) || 0, sIng = Number(m.ingresos) || 0, sCon = Number(m.consumo) || 0
                const sResta = sIni + sIng - sCon
                const sFin = Number(m.saldo_final) || 0
                const sAjuste = sFin - sResta
                const listaMov = (list, signo, color) => {
                  const suma = list.reduce((t, x) => t + Number(x.cant || 0), 0)
                  return (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', fontVariantNumeric: 'tabular-nums' }}>
                      {list.map((it, i) => (
                        <div key={i} style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', fontSize: '11.5px' }}>
                          <span style={{ color: '#aab8c6' }}>{ddmm(it.fecha)}</span>
                          <span style={{ color, minWidth: '40px' }}>{signo}{limpio(it.cant)}</span>
                        </div>
                      ))}
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', fontSize: '11.5px', fontWeight: 700, color: NAVY, borderTop: '1px solid ' + BORDE, marginTop: '2px', paddingTop: '2px' }}>
                        <span style={{ fontWeight: 600, color: GRIS }}>Total</span>
                        <span style={{ minWidth: '40px' }}>{signo}{limpio(suma)}</span>
                      </div>
                    </div>
                  )
                }
                return (
                <div key={m.producto_id}>
                <Fila gtc={gMov}>
                  <Cel>
                    <button onClick={() => abrirMov(m.producto_id)} style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: '13px', color: NAVY, textAlign: 'left' }}>
                      <span style={{ color: GRIS, marginRight: '7px', fontSize: '11px' }}>{movDet === m.producto_id ? '▾' : '▸'}</span>{m.producto}
                    </button>
                  </Cel>
                  <Cel der gris={!iniEsAncla} fuerte={iniEsAncla}>
                    <div>{limpio(iniMostrar)}</div>
                    {contInicial && <>
                      <span style={badgeIni}>Inicial</span>
                      {usaApertura
                        ? <span style={{ display: 'block', fontSize: '9.5px', color: GRIS }}>{corta(fechaConteoIni)}</span>
                        : detalle}
                    </>}
                    {iniEsConteo && !contInicial && (
                      <span style={badgeIni}>Conteo {ddmm(fechaConteoIni)}</span>
                    )}
                  </Cel>
                  <Cel der color={Number(m.ingresos) ? VERDE : '#c3d0db'}>{Number(m.ingresos) ? (entroList.length > 0
                    ? <button onClick={() => setMovAbierto(x => ({ ...x, [keyE]: !x[keyE] }))} style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: '13px', color: VERDE, fontVariantNumeric: 'tabular-nums' }}>+{limpio(m.ingresos)} <span style={{ color: AZUL, fontSize: '9px' }}>{openE ? '▾' : '▸'}</span></button>
                    : '+' + limpio(m.ingresos)) : '—'}</Cel>
                  <Cel der>{Number(m.consumo) ? (aplicoList.length > 0
                    ? <button onClick={() => setMovAbierto(x => ({ ...x, [keyA]: !x[keyA] }))} style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: '13px', color: ROJO, fontVariantNumeric: 'tabular-nums' }}>-{limpio(m.consumo)} <span style={{ color: AZUL, fontSize: '9px' }}>{openA ? '▾' : '▸'}</span></button>
                    : '-' + limpio(m.consumo)) : '—'}</Cel>
                  {modoMov === 'fechas' ? (() => {
                    const hayCont = m.conteo !== null && m.conteo !== undefined
                    const cont = Number(m.conteo)
                    // "Sobró/Faltó" del último conteo = diferencia GUARDADA del conteo (no un
                    // recálculo en vivo, que daba falsos sobrantes).
                    const csP = conteosRango[m.producto_id] || []
                    const ultC = csP[csP.length - 1]
                    const dif = (hayCont && ultC && !ultC.esInicial && ultC.dif != null) ? Number(ultC.dif) : null
                    // Ajuste conteo = lo que faltó/sobró en los conteos (y bajas) SIN la devolución
                    // al proveedor, que se muestra aparte ("Devuelto") en la misma celda.
                    const dev = Number(m.devuelto) || 0
                    const ajC = sAjuste + dev
                    const hayAj = Math.abs(ajC) >= 0.001
                    const hayDev = dev >= 0.001
                    return (
                      <>
                        <Cel der color={hayAj ? (ajC < 0 ? ROJO : AMBAR) : '#c3d0db'}>
                          {!hayAj && !hayDev ? '—' : <>
                            <div>{hayAj ? (ajC > 0 ? '+' : '−') + limpio(Math.abs(ajC)) : '—'}</div>
                            {esJefe && hayAj && <span style={{ display: 'block', fontSize: '10px', fontWeight: 400, color: GRIS }}>{dinero(ajC * precioFifoDe(m.producto_id))}</span>}
                            {hayDev && <span style={{ display: 'block', fontSize: '10px', fontWeight: 400, color: ROJO }}>Devuelto {limpio(dev)}</span>}
                          </>}
                        </Cel>
                        <Cel der fuerte={hayCont} color={hayCont ? AZUL : '#c3d0db'}>
                          {!hayCont ? '—' : <>
                            <div>{limpio(cont)}{detalle}</div>
                            {dif !== null && Math.abs(dif) >= 0.001 && (
                              <span style={{ display: 'block', fontSize: '10px', fontWeight: 400, color: dif < 0 ? ROJO : AMBAR }}>{dif < 0 ? 'Faltó ' : 'Sobró '}{limpio(Math.abs(dif))}</span>
                            )}
                          </>}
                        </Cel>
                        <Cel der fuerte color={Number(m.saldo_final) < 0 ? ROJO : NAVY}>
                          <button onClick={() => setMovAbierto(x => ({ ...x, [keyS]: !x[keyS] }))}
                            style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: '13px', fontWeight: 'inherit', color: 'inherit', fontVariantNumeric: 'tabular-nums' }}>
                            {limpio(m.saldo_final)} <span style={{ color: AZUL, fontSize: '9px' }}>{openS ? '▾' : '▸'}</span>
                          </button>
                        </Cel>
                        {esJefe && <Cel der>{dinero(Number(m.consumo_dolares))}</Cel>}
                      </>
                    )
                  })() : (
                    <>
                      <Cel der color={Number(m.devuelto) ? ROJO : '#c3d0db'}>{Number(m.devuelto) ? '−' + limpio(m.devuelto) : '—'}</Cel>
                      <Cel der color={Number(m.ajustes) ? AMBAR : '#c3d0db'}>{Number(m.ajustes)
                        ? (bajasProd.length > 0
                            ? <button onClick={() => setMovAbierto(x => ({ ...x, [keyAj]: !x[keyAj] }))} style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: '13px', color: AMBAR, fontVariantNumeric: 'tabular-nums' }}>{(Number(m.ajustes) > 0 ? '+' : '') + limpio(m.ajustes)} <span style={{ color: AZUL, fontSize: '9px' }}>{openAj ? '▾' : '▸'}</span></button>
                            : (Number(m.ajustes) > 0 ? '+' : '') + limpio(m.ajustes))
                        : '—'}</Cel>
                      {!ocultaConteo && (
                        <Cel der color={conteoMostrar === null ? '#c3d0db' : AZUL}>
                          {conteoMostrar === null ? '—' : <>{limpio(conteoMostrar)}{detalle}</>}
                        </Cel>
                      )}
                      <Cel der fuerte color={Number(m.saldo_final) < 0 ? ROJO : NAVY}>{limpio(m.saldo_final)}</Cel>
                      {esJefe && <Cel der>{dinero(Number(m.consumo_dolares))}</Cel>}
                    </>
                  )}
                </Fila>
                {(openE || openA) && (
                  <div style={{ display: 'grid', gridTemplateColumns: gMov, background: '#f8fafc', borderBottom: '0.5px solid #f1f6f9' }}>
                    {colsMov.map((_, ci) => (
                      <div key={ci} style={{ padding: '6px 18px 12px' }}>
                        {ci === 2 && openE ? listaMov(entroList, '+', VERDE)
                          : ci === 3 && openA ? listaMov(aplicoList, '−', ROJO)
                          : null}
                      </div>
                    ))}
                  </div>
                )}
                {openAj && (
                  <div style={{ background: '#f8fafc', borderBottom: '0.5px solid #f1f6f9', padding: '10px 20px 12px 42px' }}>
                    <div style={{ fontSize: '10.5px', color: GRIS, textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: '6px' }}>Bajas del período</div>
                    {bajasProd.map(b => {
                      const c = Math.abs(Number(b.cantidad) || 0)
                      return (
                        <div key={b.id} style={{ display: 'flex', gap: '12px', alignItems: 'baseline', padding: '5px 0', flexWrap: 'wrap', fontSize: '12.5px' }}>
                          <span style={{ fontSize: '11.5px', fontWeight: 500, color: colBaja(b.motivo), background: colBaja(b.motivo) + '18', padding: '2px 8px', borderRadius: '20px' }}>{b.motivo || 'Otro'}</span>
                          <span style={{ color: GRIS }}>{corta(b.fecha)}</span>
                          {b.autor && <span style={{ color: '#a7b4c1' }}>· {b.autor}</span>}
                          <span style={{ color: ROJO, fontVariantNumeric: 'tabular-nums' }}>−{limpio(c)} sacos</span>
                          {esJefe && <span style={{ marginLeft: 'auto', fontWeight: 500, fontVariantNumeric: 'tabular-nums' }}>{dinero(c * (Number(b.precio_unitario) || 0))}</span>}
                        </div>
                      )
                    })}
                  </div>
                )}
                {openS && (
                  <div style={{ background: '#f8fafc', borderBottom: '0.5px solid #f1f6f9', padding: '9px 20px 12px 42px', fontSize: '12.5px', color: NAVY, lineHeight: 1.7, fontVariantNumeric: 'tabular-nums' }}>
                    Cómo se arma el saldo:{' '}
                    <b style={{ fontWeight: 600 }}>{limpio(sIni)}</b> inicial
                    {sIng > 0.001 && <> · <span style={{ color: VERDE }}>+{limpio(sIng)}</span> ingresos</>}
                    {sCon > 0.001 && <> · <span style={{ color: ROJO }}>−{limpio(sCon)}</span> consumo</>}
                    {' = '}<b style={{ fontWeight: 600 }}>{limpio(sResta)}</b>
                    {Math.abs(sAjuste) > 0.001
                      ? <> · el conteo <span style={{ color: sAjuste > 0 ? AMBAR : ROJO }}>{sAjuste > 0 ? 'sobró ' : 'faltó '}{limpio(Math.abs(sAjuste))}</span> · = <b style={{ fontWeight: 700 }}>{limpio(sFin)}</b>
                          <div style={{ fontSize: '11px', color: GRIS, marginTop: '3px', lineHeight: 1.5 }}>El saldo sigue el conteo físico (lo que de verdad había), por eso no da la pura resta.</div></>
                      : <span style={{ color: GRIS }}> (sin ajuste de conteo)</span>}
                  </div>
                )}
                {movDet === m.producto_id && (
                  <div style={{ padding: '14px 20px 16px 42px', background: '#f8fafc', borderBottom: '0.5px solid #f1f6f9', display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'flex-start' }}>
                    <div style={{ flex: 1, minWidth: '340px' }}>
                    {(!lotesMov[m.producto_id] || (desde && !flujoRango[m.producto_id])) ? (
                      <div style={{ fontSize: '12px', color: GRIS }}>Cargando lotes...</div>
                    ) : flujoRango[m.producto_id] ? (() => {
                      // No hubo conteo dentro del rango: flujo por precio. Consumió =
                      // consumo del rango por lote (cuadra con el renglón); Queda =
                      // stock al cierre por lote (cuadra con el saldo); Entró =
                      // Consumió + Queda. Así el Total da Inicial+Ingresos / Consumo /
                      // Saldo, sin reconstruir nada a mano.
                      const fl = flujoRango[m.producto_id]
                      const mp = {}
                      const key = p => p == null ? 'sp' : Number(p).toFixed(6)
                      ;(fl.consumo || []).forEach(x => { const k = key(x.precio); (mp[k] = mp[k] || { precio: x.precio, cons: 0, queda: 0 }).cons += Number(x.sacos || 0) })
                      ;(fl.queda || []).forEach(x => { const k = key(x.precio); (mp[k] = mp[k] || { precio: x.precio, cons: 0, queda: 0 }).queda += Number(x.cant || 0) })
                      const filas = Object.values(mp).map(r => ({ ...r, entro: r.cons + r.queda }))
                        .filter(r => r.entro > 0.0001)
                        .sort((a, b) => Number(b.precio || 0) - Number(a.precio || 0))
                      const tEntro = filas.reduce((s, r) => s + r.entro, 0)
                      const tCons = filas.reduce((s, r) => s + r.cons, 0)
                      const tQueda = filas.reduce((s, r) => s + r.queda, 0)
                      const tCosto = filas.reduce((s, r) => s + r.cons * Number(r.precio || 0), 0)
                      // Itemizado por compra: reparte el consumo total (tCons, ya cuadra con el
                      // renglón) FIFO entre el Inicial y cada compra (filas "informativo" de
                      // fn_lotes_movimiento_bal), y agrega una fila "Ajuste de conteos" que absorbe
                      // la diferencia cuando un conteo tuvo sobró/faltó. Así SIEMPRE itemiza en dos
                      // bloques y el Total cuadra. Fallback a por-precio solo si no hay audit.
                      const valorTotal = filas.reduce((s, r) => s + r.queda * Number(r.precio || 0), 0)
                      const audit = (lotesMov[m.producto_id] || []).filter(r => r.informativo)
                        .sort((a, b) => (a.fecha || '0') < (b.fecha || '0') ? -1 : ((a.fecha || '0') > (b.fecha || '0') ? 1 : (a.es_conteo === b.es_conteo ? 0 : a.es_conteo ? -1 : 1)))
                      // Lotes que entraron: Inicial + cada compra + cada conteo que SOBRÓ (en su
                      // fecha). Lo que sobró en un conteo es stock viejo: va en orden cronológico y
                      // se consume FIFO como cualquier lote (no queda "colgado" en bodega).
                      const base = audit.map(r => ({ fecha: r.fecha, precio: r.costo_unitario, esIni: !!r.es_conteo, esAjuste: false, sobro: 0, entro: Number(r.entro || 0), guia: r.numero_guia || null }))
                      ;(conteosRango[m.producto_id] || []).filter(c => !c.esInicial && c.dif != null && c.dif > 0.0001).forEach(c => {
                        const prev = base.filter(x => !x.esAjuste && (x.fecha || '') <= c.fecha).slice(-1)[0] || base[0]
                        base.push({ fecha: c.fecha, precio: prev ? prev.precio : null, esIni: false, esAjuste: true, sobro: Number(c.dif), entro: Number(c.dif), guia: null })
                      })
                      base.sort((a, b) => (a.esIni !== b.esIni) ? (a.esIni ? -1 : 1) : ((a.fecha || '0') < (b.fecha || '0') ? -1 : ((a.fecha || '0') > (b.fecha || '0') ? 1 : (a.esAjuste === b.esAjuste ? 0 : a.esAjuste ? 1 : -1))))
                      let _rem = tCons
                      const items = base.map(r => { const c = Math.max(0, Math.min(_rem, r.entro)); _rem -= c; const pr = Number(r.precio || 0); return { ...r, cons: c, queda: r.entro - c, costo: c * pr, valor: (r.entro - c) * pr } }).filter(r => r.entro > 0.0001)
                      // Residuo = diferencia entre el total real (flujoRango) y lo itemizado (p. ej.
                      // un conteo que FALTÓ). Normalmente queda en cero.
                      const ajE = tEntro - items.reduce((s, r) => s + r.entro, 0)
                      const ajC = tCons - items.reduce((s, r) => s + r.cons, 0)
                      const ajQ = tQueda - items.reduce((s, r) => s + r.queda, 0)
                      const ajCo = tCosto - items.reduce((s, r) => s + r.costo, 0)
                      const ajV = valorTotal - items.reduce((s, r) => s + r.valor, 0)
                      if (Math.abs(ajE) > 0.01 || Math.abs(ajC) > 0.01 || Math.abs(ajQ) > 0.01) {
                        items.push({ fecha: null, precio: null, esIni: false, esAjuste: true, entro: ajE, cons: ajC, queda: ajQ, costo: ajCo, valor: ajV, guia: null })
                      }
                      const usarItems = items.length > 0
                      // Título de la fila (la guía va aparte, en gris chico).
                      const etq = r => r.esAjuste ? (r.fecha ? 'Ajuste conteo ' + corta(r.fecha) : 'Ajuste de conteos') : (r.esIni ? 'Inicial' : ('Compra ' + (r.fecha ? corta(r.fecha) : '')))
                      // Línea gris de detalle: precio · guía, o "sobró N en el conteo".
                      const sub = r => r.esAjuste ? (r.sobro ? 'sobró ' + limpio(r.sobro) + ' en el conteo' : 'diferencia de conteos') : [esJefe && r.precio != null ? dineroExacto(r.precio) + ' /saco' : null, r.guia ? 'Guía ' + r.guia : null].filter(Boolean).join(' · ')
                      const gtc = esJefe ? '2.3fr .8fr .9fr .8fr 1.1fr' : '2.3fr 1fr 1fr 1fr'
                      const cab = { fontSize: '10px', color: GRIS, textTransform: 'uppercase', letterSpacing: '.02em', textAlign: 'right' }
                      const cel = { textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontSize: '12.5px' }
                      const tot = { ...cel, fontWeight: 700, borderTop: '1px solid ' + BORDE, paddingTop: '7px' }
                      const lista = filas.map(r => ({ etiqueta: r.precio == null ? 'Sin precio' : dineroExacto(r.precio) + ' /saco', precio: r.precio, entro: r.entro, cons: r.cons, queda: r.queda, esCompra: false, fecha: null }))
                      const primerQueda = lista.findIndex(r => r.queda > 0.0001)
                      return (
                        <div style={{ background: '#fff', border: '0.5px solid ' + BORDE, borderRadius: '10px', padding: '13px 15px' }}>
                          <div style={{ fontSize: '12.5px', fontWeight: 600, color: NAVY }}>Detalle por lote</div>
                          <div style={{ fontSize: '10.5px', color: GRIS, marginBottom: '13px' }}>Se consume del más viejo primero · en sacos</div>
                          {usarItems ? (<>
                            <div style={{ fontSize: '11.5px', fontWeight: 600, color: NAVY, marginBottom: '8px' }}>Lo que queda en bodega · al {corta(hasta)}</div>
                            <div style={{ display: 'grid', gridTemplateColumns: esJefe ? '2.3fr 1fr 1fr 1.1fr' : '2.3fr 1fr', gap: '12px 18px', alignItems: 'baseline', marginBottom: '20px' }}>
                              <div style={{ ...cab, textAlign: 'left' }}>Lote</div>
                              <div style={cab}>Queda</div>
                              {esJefe && <div style={cab}>Precio</div>}
                              {esJefe && <div style={cab}>Valor</div>}
                              {items.filter(r => r.queda > 0.0001).map((r, i) => (
                                <Fragment key={'q' + i}>
                                  <div style={{ fontSize: '12.5px', textAlign: 'left', lineHeight: 1.45 }}>
                                    <div style={{ fontWeight: 600 }}>{etq(r)}</div>
                                    {r.guia && <div style={{ color: GRIS, fontSize: '11.5px' }}>Guía {r.guia}</div>}
                                  </div>
                                  <div style={{ ...cel, fontWeight: 600 }}>{limpio(r.queda)}</div>
                                  {esJefe && <div style={cel}>{r.precio == null ? '—' : dineroExacto(r.precio)}</div>}
                                  {esJefe && <div style={cel}>{dinero(r.valor)}</div>}
                                </Fragment>
                              ))}
                              <div style={{ ...tot, textAlign: 'left' }}>Total en bodega</div>
                              <div style={tot}>{limpio(tQueda)}</div>
                              {esJefe && <div />}
                              {esJefe && <div style={tot}>{dinero(valorTotal)}</div>}
                            </div>
                            <div style={{ fontSize: '11.5px', fontWeight: 600, color: NAVY, marginBottom: '8px' }}>Entró en el rango · a qué precio</div>
                            <div style={{ display: 'grid', gridTemplateColumns: esJefe ? '2.3fr .9fr 1fr 1.1fr' : '2.3fr 1fr 1fr', gap: '13px 18px', alignItems: 'baseline' }}>
                              <div style={{ ...cab, textAlign: 'left' }}>Origen</div>
                              <div style={cab}>Entró</div>
                              <div style={cab}>Consumió</div>
                              {esJefe && <div style={cab}>Costo consumido</div>}
                              {items.map((r, i) => (
                                <Fragment key={'e' + i}>
                                  <div style={{ fontSize: '12.5px', textAlign: 'left', lineHeight: 1.45 }}>
                                    <div style={{ fontWeight: 600 }}>{etq(r)}</div>
                                    {sub(r) && <div style={{ color: GRIS, fontSize: '11.5px' }}>{sub(r)}</div>}
                                    {esJefe && !r.esIni && !r.esAjuste && (
                                      <button onClick={() => iniciarCorreccion(m.producto_id, { fecha: r.fecha, costo_unitario: r.precio, es_conteo: false })} style={{ marginTop: '3px', display: 'block', background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: '11px', color: AZUL }}>Corregir precio</button>
                                    )}
                                  </div>
                                  <div style={cel}>{limpio(r.entro)}</div>
                                  <div style={{ ...cel, color: r.cons ? ROJO : '#c3d0db' }}>{r.cons ? limpio(r.cons) : '—'}</div>
                                  {esJefe && <div style={cel}>{dinero(r.costo)}</div>}
                                </Fragment>
                              ))}
                              <div style={{ ...tot, textAlign: 'left' }}>Total</div>
                              <div style={tot}>{limpio(tEntro)}</div>
                              <div style={tot}>{limpio(tCons)}</div>
                              {esJefe && <div style={tot}>{dinero(tCosto)}</div>}
                            </div>
                          </>) : (
                            <div style={{ display: 'grid', gridTemplateColumns: gtc, gap: '15px 18px', alignItems: 'baseline' }}>
                              <div style={{ ...cab, textAlign: 'left' }}>Lote</div>
                              <div style={cab}>Entró</div>
                              <div style={cab}>Consumió</div>
                              <div style={cab}>Queda</div>
                              {esJefe && <div style={cab}>Costo consumido</div>}
                              {filas.map((r, i) => (
                                <Fragment key={'fl' + i}>
                                  <div style={{ fontSize: '12.5px', textAlign: 'left', lineHeight: 1.45 }}>
                                    <div style={{ fontWeight: 600 }}>{r.precio == null ? 'Sin precio' : dineroExacto(r.precio) + ' /saco'}</div>
                                    {i === primerQueda && r.queda > 0.0001 && <div style={{ fontSize: '10px', color: GRIS }}>se gasta primero</div>}
                                  </div>
                                  <div style={cel}>{limpio(r.entro)}</div>
                                  <div style={{ ...cel, color: r.cons ? ROJO : '#c3d0db' }}>{r.cons ? limpio(r.cons) : '—'}</div>
                                  <div style={{ ...cel, fontWeight: 600 }}>{limpio(r.queda)}</div>
                                  {esJefe && <div style={cel}>{dinero(r.cons * Number(r.precio || 0))}</div>}
                                </Fragment>
                              ))}
                              <div style={{ ...tot, textAlign: 'left' }}>Total</div>
                              <div style={tot}>{limpio(tEntro)}</div>
                              <div style={tot}>{limpio(tCons)}</div>
                              <div style={tot}>{limpio(tQueda)}</div>
                              {esJefe && <div style={tot}>{dinero(tCosto)}</div>}
                            </div>
                          )}
                          {esJefe && corrige && corrige.productoId === m.producto_id && (
                            <div style={{ marginTop: '14px', maxWidth: '720px', background: '#fff', border: '0.5px solid ' + BORDE, borderRadius: '10px', padding: '13px 15px' }}>
                              {corrige.catalogo ? (
                                <>
                                  <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '2px' }}>Corregir precio · {corrige.esConteo ? 'Conteo' : 'Compra'} {corta(corrige.fecha)}</div>
                                  <div style={{ fontSize: '12px', color: GRIS, marginBottom: '11px' }}>
                                    Actual {corrige.actual != null ? dineroExacto(corrige.actual) : 's/p'} /saco · {PLAZO_LBL[corrige.plazo] || 'contado'}. Se recalculan solo los consumos de este balanceado.
                                  </div>
                                  <div style={{ display: 'flex', gap: '14px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                                    <div>
                                      <div style={{ fontSize: '11px', color: GRIS, marginBottom: '4px' }}>Nuevo precio /saco</div>
                                      <CampoNumero maxDec={6} autoFocus value={corrPrecio} onChange={v => setCorrPrecio(v)} style={{ ...inp, width: '130px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', borderColor: '#9cc4e8' }} />
                                    </div>
                                    <div>
                                      <div style={{ fontSize: '11px', color: GRIS, marginBottom: '4px' }}>Plazo</div>
                                      <Seg valor={corrige.plazo} onCambio={pz => setCorrige(c => ({ ...c, plazo: pz }))} opciones={[0, 30, 60, 90, 120].map(p => [p, PLAZO_LBL[p]])} />
                                    </div>
                                    <div>
                                      <div style={{ fontSize: '11px', color: GRIS, marginBottom: '4px' }}>Aplicar</div>
                                      <Seg valor={corrAdelante ? 'adelante' : 'solo'} onCambio={v => setCorrAdelante(v === 'adelante')} opciones={[['solo', 'Solo este período'], ['adelante', 'De ahí en adelante']]} />
                                    </div>
                                  </div>
                                  <div style={{ fontSize: '11.5px', color: GRIS, margin: '10px 0 12px', lineHeight: 1.5 }}>
                                    {corrAdelante ? 'Cambia el precio del catálogo desde esta fecha en adelante (este plazo). Afecta las compras desde aquí.' : 'Corrige el precio del catálogo del período de esta compra, sin mover fechas. Solo afecta las compras de ese período.'}
                                  </div>
                                  <div style={{ display: 'flex', gap: '9px' }}>
                                    <button onClick={guardarCorreccionPrecio} disabled={guardandoCorr} style={{ ...btn, background: AZUL, color: 'white', borderColor: AZUL, opacity: guardandoCorr ? 0.5 : 1 }}>{guardandoCorr ? 'Guardando...' : 'Guardar corrección'}</button>
                                    <button onClick={() => setCorrige(null)} style={btn}>Cancelar</button>
                                  </div>
                                </>
                              ) : !corrige.sel ? (
                                <>
                                  <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '2px' }}>Corregir precio · elegí la guía</div>
                                  <div style={{ fontSize: '12px', color: GRIS, marginBottom: '11px' }}>Hay varias guías. Elegí cuál corregir — se cambia solo esa (no se mezclan) y se recalculan sus consumos.</div>
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: '7px', marginBottom: '12px' }}>
                                    {corrige.guias.map(g => (
                                      <button key={g.lineaId} onClick={() => elegirGuiaCorr(g)}
                                        style={{ display: 'flex', alignItems: 'center', gap: '10px', border: '0.5px solid ' + BORDE, borderRadius: '10px', padding: '9px 12px', background: '#fff', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left' }}>
                                        <span style={{ flex: 1, fontSize: '13px' }}>{corta(g.fecha)} · {g.numero_guia ? ('Guía ' + g.numero_guia) : 'Sin guía'}{g.proveedor ? (' · ' + g.proveedor) : ''}</span>
                                        <span style={{ fontSize: '13px', color: GRIS }}>{limpio(g.cantidad)} sacos</span>
                                        <span style={{ fontSize: '13px', fontWeight: 500, minWidth: '82px', textAlign: 'right' }}>{g.costo != null ? dineroExacto(g.costo) : 's/p'} /saco</span>
                                      </button>
                                    ))}
                                  </div>
                                  <button onClick={() => setCorrige(null)} style={btn}>Cancelar</button>
                                </>
                              ) : (
                                <>
                                  <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '2px' }}>Corregir precio · {corrige.sel.numero_guia ? ('Guía ' + corrige.sel.numero_guia) : 'Compra'} {corta(corrige.sel.fecha)}</div>
                                  <div style={{ fontSize: '12px', color: GRIS, marginBottom: '11px' }}>{limpio(corrige.sel.cantidad)} sacos · actual {corrige.sel.costo != null ? dineroExacto(corrige.sel.costo) : 's/p'} /saco. Se cambia solo esta guía y se recalculan sus consumos.</div>
                                  <div style={{ display: 'flex', gap: '14px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                                    <div>
                                      <div style={{ fontSize: '11px', color: GRIS, marginBottom: '4px' }}>Nuevo precio /saco</div>
                                      <CampoNumero maxDec={6} autoFocus value={corrPrecio} onChange={v => setCorrPrecio(v)} style={{ ...inp, width: '130px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', borderColor: '#9cc4e8' }} />
                                    </div>
                                    <div>
                                      <div style={{ fontSize: '11px', color: GRIS, marginBottom: '4px' }}>Plazo</div>
                                      <Seg valor={corrige.plazo} onCambio={pz => setCorrige(c => ({ ...c, plazo: pz }))} opciones={[0, 30, 60, 90, 120].map(p => [p, PLAZO_LBL[p]])} />
                                    </div>
                                    <div>
                                      <div style={{ fontSize: '11px', color: GRIS, marginBottom: '4px' }}>Aplicar</div>
                                      <Seg valor={corrAdelante ? 'adelante' : 'solo'} onCambio={v => setCorrAdelante(v === 'adelante')} opciones={[['solo', 'Solo esta guía'], ['adelante', 'De ahí en adelante']]} />
                                    </div>
                                  </div>
                                  <div style={{ fontSize: '11.5px', color: GRIS, margin: '10px 0 0', lineHeight: 1.5 }}>
                                    {corrAdelante ? 'Corrige esta guía Y deja el catálogo en este precio para las compras NUEVAS desde esta fecha. No toca otras guías ya cargadas.' : 'Corrige solo esta guía.'}
                                  </div>
                                  <div style={{ display: 'flex', gap: '9px', marginTop: '12px', alignItems: 'center' }}>
                                    <button onClick={guardarCorreccionPrecio} disabled={guardandoCorr} style={{ ...btn, background: AZUL, color: 'white', borderColor: AZUL, opacity: guardandoCorr ? 0.5 : 1 }}>{guardandoCorr ? 'Guardando...' : 'Guardar corrección'}</button>
                                    <button onClick={() => setCorrige(null)} style={btn}>Cancelar</button>
                                    {corrige.guias.length > 1 && <button onClick={() => { setCorrige(c => ({ ...c, sel: null })); setCorrPrecio('') }} style={{ background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontSize: '12px', color: AZUL }}>← Elegir otra guía</button>}
                                  </div>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      )
                    })() : (Array.isArray(lotesRange[m.producto_id]) && lotesRange[m.producto_id].length > 0) ? (() => {
                      // No hubo conteo dentro del rango: mostramos el consumo DEL MES
                      // por lote/precio (recortado), que cuadra con el renglón.
                      const rows = [...lotesRange[m.producto_id]].sort((a, b) => Number(b.precio) - Number(a.precio))
                      const tSacos = rows.reduce((s, r) => s + Number(r.sacos || 0), 0)
                      const tCosto = rows.reduce((s, r) => s + Number(r.sacos || 0) * Number(r.precio || 0), 0)
                      const gtc = '2.3fr 1fr 1.2fr'
                      const cab = { fontSize: '10px', color: GRIS, textTransform: 'uppercase', letterSpacing: '.02em', textAlign: 'right' }
                      const cel = { textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontSize: '12.5px' }
                      const tot = { ...cel, fontWeight: 700, borderTop: '1px solid ' + BORDE, paddingTop: '7px' }
                      return (
                        <div style={{ background: '#fff', border: '0.5px solid ' + BORDE, borderRadius: '10px', padding: '13px 15px' }}>
                          <div style={{ fontSize: '12.5px', fontWeight: 600, color: NAVY }}>Consumo del rango por lote</div>
                          <div style={{ fontSize: '10.5px', color: GRIS, marginBottom: '11px' }}>
                            Lo consumido entre las fechas elegidas, a su precio FIFO · en sacos
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: gtc, gap: '13px 18px', alignItems: 'baseline' }}>
                            <div style={{ ...cab, textAlign: 'left' }}>Precio del lote</div>
                            <div style={cab}>Sacos</div>
                            {esJefe && <div style={cab}>Costo consumido</div>}
                            {rows.map((r, i) => (
                              <Fragment key={'rg' + i}>
                                <div style={{ textAlign: 'left', fontSize: '12.5px', fontWeight: 600 }}>{dineroExacto(r.precio)} /saco</div>
                                <div style={{ ...cel, color: ROJO }}>{limpio(r.sacos)}</div>
                                {esJefe && <div style={cel}>{dinero(Number(r.sacos) * Number(r.precio || 0))}</div>}
                              </Fragment>
                            ))}
                            <div style={{ ...tot, textAlign: 'left' }}>Total</div>
                            <div style={tot}>{limpio(tSacos)}</div>
                            {esJefe && <div style={tot}>{dinero(tCosto)}</div>}
                          </div>
                        </div>
                      )
                    })() : lotesMov[m.producto_id].length === 0 ? (
                      <div style={{ fontSize: '12px', color: GRIS }}>No hay lotes para mostrar.</div>
                    ) : (() => {
                      // Si estamos en "Por fechas" y no hay conteo dentro del rango, el
                      // detalle correcto es el flujo (arriba); si aún no cargó, esperamos.
                      const _cRango = lotesMov[m.producto_id].find(r => r.es_conteo && !r.informativo && r.fecha && (!desde || r.fecha >= desde))
                      if (!_cRango && desde) return <div style={{ fontSize: '12px', color: GRIS }}>Cargando lotes...</div>
                      const rows = lotesMov[m.producto_id].filter(r => !r.informativo).sort((a, b) => ((a.fecha || '0') !== (b.fecha || '0') ? ((a.fecha || '0') < (b.fecha || '0') ? -1 : 1) : (a.es_conteo === b.es_conteo ? 0 : a.es_conteo ? -1 : 1)))
                      const gtc = esJefe ? '2.3fr .8fr .9fr .8fr 1.1fr' : '2.3fr 1fr 1fr 1fr'
                      const tEntro = rows.reduce((s, r) => s + Number(r.entro || 0), 0)
                      const tCons = rows.reduce((s, r) => s + Number(r.consumio || 0), 0)
                      const tQueda = rows.reduce((s, r) => s + Number(r.queda || 0), 0)
                      const tCosto = rows.reduce((s, r) => s + Number(r.consumio || 0) * Number(r.costo_unitario || 0), 0)
                      const cab = { fontSize: '10px', color: GRIS, textTransform: 'uppercase', letterSpacing: '.02em', textAlign: 'right' }
                      const cel = { textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontSize: '12.5px' }
                      const tot = { ...cel, fontWeight: 700, borderTop: '1px solid ' + BORDE, paddingTop: '7px' }
                      const primerQueda = rows.findIndex(r => Number(r.queda) > 0)
                      // Tramo ANTES del conteo: el detalle arranca en el último
                      // conteo del rango, así que no incluye lo consumido antes.
                      // Se deriva por diferencia con el renglón (consumo del rango),
                      // así el Total siempre cuadra y se auto-corrige con los precios.
                      // Tramo ANTES del conteo: lotes reales consumidos antes del
                      // conteo del rango (fn_reporte_consumo_lotes), cada uno a su
                      // precio. Así el Total cuadra con el consumo del renglón.
                      const conteoRow = rows.find(r => r.es_conteo)
                      // Tramo pre-conteo ITEMIZADO por compra: se reparte el consumo
                      // pre-conteo (preConsTotal, por precio y ya cuadrado con el renglón)
                      // FIFO entre el Inicial y cada compra anterior al conteo (filas
                      // informativo de fn_lotes_movimiento_bal). Si no hay audit, cae al
                      // viejo desglose por precio (fallback).
                      const preByPrice = lotesPre[m.producto_id] || []
                      const preConsTotal = preByPrice.reduce((s, x) => s + Number(x.sacos || 0), 0)
                      const audit = (lotesMov[m.producto_id] || []).filter(r => r.informativo)
                        .sort((a, b) => (a.fecha || '0') < (b.fecha || '0') ? -1 : ((a.fecha || '0') > (b.fecha || '0') ? 1 : (a.es_conteo === b.es_conteo ? 0 : a.es_conteo ? -1 : 1)))
                      const preAudit = audit.filter(r => !conteoRow || !conteoRow.fecha || !r.fecha || r.fecha < conteoRow.fecha)
                      let _preRem = preConsTotal
                      const pre = preAudit.length > 0
                        ? preAudit.map(r => { const ent = Number(r.entro || 0); const c = Math.max(0, Math.min(_preRem, ent)); _preRem -= c; return { fecha: r.es_conteo ? null : r.fecha, precio: r.costo_unitario, sacos: c } }).filter(x => x.sacos > 0.0001)
                        : preByPrice.map(x => ({ fecha: x.fecha || null, precio: x.precio, sacos: Number(x.sacos || 0) }))
                      const preSacos = pre.reduce((s, x) => s + Number(x.sacos || 0), 0)
                      const preCosto = pre.reduce((s, x) => s + Number(x.sacos || 0) * Number(x.precio || 0), 0)
                      const hayPre = pre.length > 0 && preSacos > 0.01
                      const totEntro = tEntro + (hayPre ? preSacos : 0)
                      const totCons = tCons + (hayPre ? preSacos : 0)
                      const totCosto = tCosto + (hayPre ? preCosto : 0)
                      return (
                        <div style={{ background: '#fff', border: '0.5px solid ' + BORDE, borderRadius: '10px', padding: '13px 15px' }}>
                          <div style={{ fontSize: '12.5px', fontWeight: 600, color: NAVY }}>Detalle por lote</div>
                          <div style={{ fontSize: '10.5px', color: GRIS, marginBottom: '11px' }}>
                            Se consume del más viejo primero · en sacos
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: gtc, gap: '15px 18px', alignItems: 'baseline' }}>
                            <div style={{ ...cab, textAlign: 'left' }}>Lote</div>
                            <div style={cab}>Entró</div>
                            <div style={cab}>Consumió</div>
                            <div style={cab}>Queda</div>
                            {esJefe && <div style={cab}>Costo consumido</div>}
                            {hayPre && (
                              <Fragment>
                                <div style={{ gridColumn: '1 / -1', fontSize: '10px', fontWeight: 600, color: VERDE, textTransform: 'uppercase', letterSpacing: '.03em', marginTop: '2px' }}>
                                  Antes del conteo {conteoRow?.fecha ? corta(conteoRow.fecha) : ''}
                                </div>
                                {pre.map((x, k) => (
                                  <Fragment key={'pre' + k}>
                                    <div style={{ textAlign: 'left', lineHeight: 1.45, borderLeft: '2px solid ' + VERDE, borderRadius: 0, paddingLeft: '8px' }}>
                                      <div style={{ fontWeight: 600, fontSize: '12.5px' }}>{x.fecha ? corta(x.fecha) : 'Inicial'}</div>
                                      {esJefe && x.precio != null && <div style={{ color: GRIS, fontSize: '11.5px' }}>{dineroExacto(x.precio)} /saco</div>}
                                    </div>
                                    <div style={{ ...cel, color: GRIS }}>{limpio(x.sacos)}</div>
                                    <div style={{ ...cel, color: ROJO }}>{limpio(x.sacos)}</div>
                                    <div style={cel}>0</div>
                                    {esJefe && <div style={cel}>{dinero(Number(x.sacos) * Number(x.precio || 0))}</div>}
                                  </Fragment>
                                ))}
                              </Fragment>
                            )}
                            {hayPre && conteoRow && (
                              <div style={{ gridColumn: '1 / -1', fontSize: '10px', fontWeight: 600, color: GRIS, textTransform: 'uppercase', letterSpacing: '.03em', marginTop: '6px' }}>
                                Desde el conteo {conteoRow.fecha ? corta(conteoRow.fecha) : ''} · reinicia el FIFO
                              </div>
                            )}
                            {rows.map((r, i) => {
                              const ck = m.producto_id + '|' + r.fecha
                              const cd = r.es_conteo ? compDet[ck] : null
                              // El conteo puede tener VARIOS precios reales (ej. dos guías del
                              // mismo día): el renglón muestra un precio "resumen", pero abajo
                              // se despliega la composición real (cada lote a su precio).
                              const variosPrecios = cd?.lotes && cd.lotes.length > 1
                              return (
                              <Fragment key={i}>
                                <div style={{ fontSize: '12.5px', textAlign: 'left', lineHeight: 1.45 }}>
                                  <div style={{ fontWeight: 600 }}>{r.es_conteo ? 'Conteo' : 'Compra'} {r.fecha ? corta(r.fecha) : '—'}</div>
                                  {esJefe && r.costo_unitario != null && <div style={{ color: GRIS, fontSize: '11.5px' }}>{dineroExacto(r.costo_unitario)} /saco{variosPrecios ? ' (varios)' : ''}</div>}
                                  {i === primerQueda && Number(r.queda) > 0 && <div style={{ fontSize: '10px', color: GRIS }}>se gasta primero</div>}
                                  {esJefe && r.es_conteo && (
                                    <button onClick={() => toggleComp(m.producto_id, r.fecha)} style={{ marginTop: '3px', display: 'block', background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: '11px', color: GRIS }}>
                                      {cd?.open ? '▾ ' : '▸ '}Ver composición
                                    </button>
                                  )}
                                  {esJefe && !r.es_conteo && (
                                    <button onClick={() => iniciarCorreccion(m.producto_id, r)} style={{ marginTop: '3px', display: 'block', background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: '11px', color: AZUL }}>
                                      Corregir precio
                                    </button>
                                  )}
                                </div>
                                <div style={cel}>{limpio(r.entro)}</div>
                                <div style={{ ...cel, color: Number(r.consumio) ? ROJO : '#c3d0db' }}>{Number(r.consumio) ? limpio(r.consumio) : '—'}</div>
                                <div style={{ ...cel, fontWeight: 600 }}>{limpio(r.queda)}</div>
                                {esJefe && <div style={cel}>{dinero(Number(r.consumio) * Number(r.costo_unitario || 0))}</div>}
                                {esJefe && r.es_conteo && cd?.open && (
                                  <div style={{ gridColumn: '1 / -1', background: '#f6f9fb', borderRadius: '8px', padding: '8px 12px', margin: '2px 0 6px' }}>
                                    <div style={{ fontSize: '10.5px', color: GRIS, textTransform: 'uppercase', letterSpacing: '.02em', marginBottom: '5px' }}>Lo que había, a su precio real</div>
                                    {cd.lotes == null ? (
                                      <div style={{ fontSize: '12px', color: GRIS }}>Cargando…</div>
                                    ) : cd.lotes.length === 0 ? (
                                      <div style={{ fontSize: '12px', color: GRIS }}>Sin lotes.</div>
                                    ) : cd.lotes.map((L, j) => (
                                      <div key={j} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12.5px', padding: '2px 0' }}>
                                        <span>{limpio(L.cantidad)} sacos</span>
                                        <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 500 }}>{dineroExacto(L.costo_unitario)} /saco</span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </Fragment>
                              )
                            })}
                            <div style={{ ...tot, textAlign: 'left' }}>Total</div>
                            <div style={tot}>{limpio(totEntro)}</div>
                            <div style={tot}>{limpio(totCons)}</div>
                            <div style={tot}>{limpio(tQueda)}</div>
                            {esJefe && <div style={tot}>{dinero(totCosto)}</div>}
                          </div>
                          {esJefe && corrige && corrige.productoId === m.producto_id && (
                            <div style={{ marginTop: '14px', maxWidth: '720px', background: '#fff', border: '0.5px solid ' + BORDE, borderRadius: '10px', padding: '13px 15px' }}>
                              {corrige.catalogo ? (
                                <>
                                  <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '2px' }}>Corregir precio · {corrige.esConteo ? 'Conteo' : 'Compra'} {corta(corrige.fecha)}</div>
                                  <div style={{ fontSize: '12px', color: GRIS, marginBottom: '11px' }}>
                                    Actual {corrige.actual != null ? dineroExacto(corrige.actual) : 's/p'} /saco · {PLAZO_LBL[corrige.plazo] || 'contado'}. Se recalculan solo los consumos de este balanceado.
                                  </div>
                                  <div style={{ display: 'flex', gap: '14px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                                    <div>
                                      <div style={{ fontSize: '11px', color: GRIS, marginBottom: '4px' }}>Nuevo precio /saco</div>
                                      <CampoNumero maxDec={6} autoFocus value={corrPrecio} onChange={v => setCorrPrecio(v)} style={{ ...inp, width: '130px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', borderColor: '#9cc4e8' }} />
                                    </div>
                                    <div>
                                      <div style={{ fontSize: '11px', color: GRIS, marginBottom: '4px' }}>Plazo</div>
                                      <Seg valor={corrige.plazo} onCambio={pz => setCorrige(c => ({ ...c, plazo: pz }))} opciones={[0, 30, 60, 90, 120].map(p => [p, PLAZO_LBL[p]])} />
                                    </div>
                                    <div>
                                      <div style={{ fontSize: '11px', color: GRIS, marginBottom: '4px' }}>Aplicar</div>
                                      <Seg valor={corrAdelante ? 'adelante' : 'solo'} onCambio={v => setCorrAdelante(v === 'adelante')} opciones={[['solo', 'Solo este período'], ['adelante', 'De ahí en adelante']]} />
                                    </div>
                                  </div>
                                  <div style={{ fontSize: '11.5px', color: GRIS, margin: '10px 0 12px', lineHeight: 1.5 }}>
                                    {corrAdelante ? 'Cambia el precio del catálogo desde esta fecha en adelante (este plazo). Afecta las compras desde aquí.' : 'Corrige el precio del catálogo del período de esta compra, sin mover fechas. Solo afecta las compras de ese período.'}
                                  </div>
                                  <div style={{ display: 'flex', gap: '9px' }}>
                                    <button onClick={guardarCorreccionPrecio} disabled={guardandoCorr} style={{ ...btn, background: AZUL, color: 'white', borderColor: AZUL, opacity: guardandoCorr ? 0.5 : 1 }}>{guardandoCorr ? 'Guardando...' : 'Guardar corrección'}</button>
                                    <button onClick={() => setCorrige(null)} style={btn}>Cancelar</button>
                                  </div>
                                </>
                              ) : !corrige.sel ? (
                                <>
                                  <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '2px' }}>Corregir precio · elegí la guía</div>
                                  <div style={{ fontSize: '12px', color: GRIS, marginBottom: '11px' }}>Hay varias guías. Elegí cuál corregir — se cambia solo esa (no se mezclan) y se recalculan sus consumos.</div>
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: '7px', marginBottom: '12px' }}>
                                    {corrige.guias.map(g => (
                                      <button key={g.lineaId} onClick={() => elegirGuiaCorr(g)}
                                        style={{ display: 'flex', alignItems: 'center', gap: '10px', border: '0.5px solid ' + BORDE, borderRadius: '10px', padding: '9px 12px', background: '#fff', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left' }}>
                                        <span style={{ flex: 1, fontSize: '13px' }}>{corta(g.fecha)} · {g.numero_guia ? ('Guía ' + g.numero_guia) : 'Sin guía'}{g.proveedor ? (' · ' + g.proveedor) : ''}</span>
                                        <span style={{ fontSize: '13px', color: GRIS }}>{limpio(g.cantidad)} sacos</span>
                                        <span style={{ fontSize: '13px', fontWeight: 500, minWidth: '82px', textAlign: 'right' }}>{g.costo != null ? dineroExacto(g.costo) : 's/p'} /saco</span>
                                      </button>
                                    ))}
                                  </div>
                                  <button onClick={() => setCorrige(null)} style={btn}>Cancelar</button>
                                </>
                              ) : (
                                <>
                                  <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '2px' }}>Corregir precio · {corrige.sel.numero_guia ? ('Guía ' + corrige.sel.numero_guia) : 'Compra'} {corta(corrige.sel.fecha)}</div>
                                  <div style={{ fontSize: '12px', color: GRIS, marginBottom: '11px' }}>{limpio(corrige.sel.cantidad)} sacos · actual {corrige.sel.costo != null ? dineroExacto(corrige.sel.costo) : 's/p'} /saco. Se cambia solo esta guía y se recalculan sus consumos.</div>
                                  <div style={{ display: 'flex', gap: '14px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                                    <div>
                                      <div style={{ fontSize: '11px', color: GRIS, marginBottom: '4px' }}>Nuevo precio /saco</div>
                                      <CampoNumero maxDec={6} autoFocus value={corrPrecio} onChange={v => setCorrPrecio(v)} style={{ ...inp, width: '130px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', borderColor: '#9cc4e8' }} />
                                    </div>
                                    <div>
                                      <div style={{ fontSize: '11px', color: GRIS, marginBottom: '4px' }}>Plazo</div>
                                      <Seg valor={corrige.plazo} onCambio={pz => setCorrige(c => ({ ...c, plazo: pz }))} opciones={[0, 30, 60, 90, 120].map(p => [p, PLAZO_LBL[p]])} />
                                    </div>
                                    <div>
                                      <div style={{ fontSize: '11px', color: GRIS, marginBottom: '4px' }}>Aplicar</div>
                                      <Seg valor={corrAdelante ? 'adelante' : 'solo'} onCambio={v => setCorrAdelante(v === 'adelante')} opciones={[['solo', 'Solo esta guía'], ['adelante', 'De ahí en adelante']]} />
                                    </div>
                                  </div>
                                  <div style={{ fontSize: '11.5px', color: GRIS, margin: '10px 0 0', lineHeight: 1.5 }}>
                                    {corrAdelante ? 'Corrige esta guía Y deja el catálogo en este precio para las compras NUEVAS desde esta fecha. No toca otras guías ya cargadas.' : 'Corrige solo esta guía.'}
                                  </div>
                                  <div style={{ display: 'flex', gap: '9px', marginTop: '12px', alignItems: 'center' }}>
                                    <button onClick={guardarCorreccionPrecio} disabled={guardandoCorr} style={{ ...btn, background: AZUL, color: 'white', borderColor: AZUL, opacity: guardandoCorr ? 0.5 : 1 }}>{guardandoCorr ? 'Guardando...' : 'Guardar corrección'}</button>
                                    <button onClick={() => setCorrige(null)} style={btn}>Cancelar</button>
                                    {corrige.guias.length > 1 && <button onClick={() => { setCorrige(c => ({ ...c, sel: null })); setCorrPrecio('') }} style={{ background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontSize: '12px', color: AZUL }}>← Elegir otra guía</button>}
                                  </div>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      )
                    })()}
                    </div>
                    {modoMov === 'fechas' && conteosRango[m.producto_id] && conteosRango[m.producto_id].length > 0 && (() => {
                      const cs = conteosRango[m.producto_id]
                      return (
                        <div style={{ background: '#fff', border: '0.5px solid ' + BORDE, borderRadius: '10px', padding: '13px 15px', minWidth: '300px', maxWidth: '400px' }}>
                          <div style={{ fontSize: '12.5px', fontWeight: 600, color: NAVY }}>Conteos en el rango</div>
                          <div style={{ fontSize: '10.5px', color: GRIS, marginBottom: '10px' }}>Qué pasó en cada conteo · en sacos</div>
                          {cs.map((c, i) => {
                            const ck = m.producto_id + '|' + c.fecha
                            const cd = compDet[ck]
                            return (
                            <div key={i} style={{ padding: '8px 0', borderTop: i ? '0.5px solid #f1f6f9' : 'none' }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '14px', alignItems: 'baseline', fontSize: '12.5px' }}>
                                <span>{corta(c.fecha)} <span style={{ color: GRIS, fontSize: '11.5px' }}>· {c.esInicial ? 'cargó' : (c.antes == null ? 'contó' : `sistema ${limpio(c.antes)} → contó`)} <b style={{ color: NAVY, fontWeight: 700 }}>{limpio(c.conto)}</b></span></span>
                                {c.esInicial ? (
                                  <span style={{ fontWeight: 600, whiteSpace: 'nowrap', fontSize: '11px', color: AZUL, background: '#eaf2fb', borderRadius: '20px', padding: '2px 9px' }}>Inicial</span>
                                ) : c.dif == null ? <span /> : (
                                  <span style={{ fontWeight: 700, whiteSpace: 'nowrap', color: Math.abs(c.dif) < 0.001 ? VERDE : (c.dif < 0 ? ROJO : AMBAR) }}>
                                    {Math.abs(c.dif) < 0.001 ? 'Cuadró' : (c.dif < 0 ? 'Faltó ' : 'Sobró ') + limpio(Math.abs(c.dif))}
                                  </span>
                                )}
                              </div>
                              {esJefe && !c.esInicial && (
                                <button onClick={() => toggleComp(m.producto_id, c.fecha)}
                                  style={{ marginTop: '4px', background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: '11px', color: AZUL }}>
                                  {cd?.open ? '▾ ' : '▸ '}Ver composición
                                </button>
                              )}
                              {esJefe && cd?.open && (
                                <div style={{ marginTop: '6px', paddingLeft: '10px', borderLeft: '2px solid #eef3f8' }}>
                                  {!cd.lotes ? <div style={{ fontSize: '11px', color: GRIS }}>Cargando…</div>
                                   : cd.lotes.length === 0 ? <div style={{ fontSize: '11px', color: GRIS }}>Sin stock a esa fecha.</div>
                                   : <>
                                     <div style={{ fontSize: '10.5px', color: GRIS, marginBottom: '4px' }}>Lo que había, a su precio real:</div>
                                     {(() => {
                                       const g = {}
                                       cd.lotes.forEach(l => { const p = Number(l.costo_unitario); g[p] = (g[p] || 0) + Number(l.cantidad || 0) })
                                       return Object.entries(g).sort((a, b) => Number(b[0]) - Number(a[0])).map(([p, q], j) => (
                                         <div key={j} style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '12px', padding: '2px 0' }}>
                                           <span style={{ fontWeight: 500 }}>{limpio(q)} sacos</span>
                                           <span style={{ color: NAVY }}>{dineroExacto(Number(p))} /saco</span>
                                         </div>
                                       ))
                                     })()}
                                   </>}
                                </div>
                              )}
                            </div>
                            )
                          })}
                        </div>
                      )
                    })()}
                  </div>
                )}
                </div>
                )
              })}
            </Caja>
          )}

          {!contando && vista === 'movimientos' && esJefe && movs.length > 0 && (
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '30px', flexWrap: 'wrap',
                          marginTop: '10px', paddingTop: '11px', borderTop: '1px solid ' + BORDE, fontVariantNumeric: 'tabular-nums' }}>
              <span style={{ fontSize: '13px', color: GRIS }}>Consumo del rango <b style={{ color: NAVY, fontWeight: 700, fontSize: '15px', marginLeft: '7px' }}>{dinero(consumoRango)}</b></span>
              <span style={{ fontSize: '13px', color: GRIS }}>Valor de la bodega <b style={{ color: NAVY, fontWeight: 700, fontSize: '15px', marginLeft: '7px' }}>{dinero(valorBodegaCierre)}</b></span>
            </div>
          )}


          {negativos > 0 && (
            <Nota color={ROJO} bg="#FBEAEA">
              Hay {negativos} {negativos === 1 ? 'producto' : 'productos'} con saldo negativo: {' '}
              <b>{saldos.filter(s => Number(s.saldo) < -0.001).map(s => `${s.producto} (${limpio(s.saldo)})`).join(', ')}</b>.
              {' '}Se aplicó más de lo que entró. Falta cargar un ingreso o contar la bodega.
            </Nota>
          )}

          {sinPrecioList.length > 0 && (
            <Nota color={AMBAR} bg="#FBF5E9">
              Hay {sinPrecioList.length} {sinPrecioList.length === 1 ? 'producto' : 'productos'} sin precio que cubra su lote: {' '}
              <b>{sinPrecioList.map(s => s.producto).join(', ')}</b>.
              {' '}Su saldo y su consumo valen $0 (si es el <b>inventario inicial</b>, carga el precio en <b>Catálogo</b> con vigencia desde la fecha del inicial, o antes).
            </Nota>
          )}

          <TarjetaBajas esJefe={esJefe} rows={bajas.map(b => {
            const s = saldos.find(x => x.producto_id === b.producto_id)
            const cant = Math.abs(Number(b.cantidad) || 0)
            const lotes = bajasLotes[b.id]
            const perdido = lotes && lotes.length ? lotes.reduce((t, l) => t + l.precio * l.qty, 0) : cant * (Number(b.precio_unitario) || 0)
            return { id: b.id, fecha: b.fecha, item: s?.producto || '—', cantTxt: `${miles(cant)} sacos`, unidad: 'sacos',
              motivo: b.motivo || 'Otro', autor: b.autor, lotes,
              perdido, quedaTxt: s ? `${miles(s.saldo)} sacos` : '—' }
          })} />

          <TarjetaCierres fincaId={finca.id} fn="fn_cierres_mes_bal" esJefe={esJefe} />

          {tomas.length > 0 && (
            <div style={{ marginTop: '20px' }}>
              <h3 style={{ fontSize: '15px', fontWeight: 500, margin: '0 0 12px' }}>Conteos anteriores</h3>
              {tomas.map((t, idx) => {
                const grc = `1.7fr .9fr .9fr 1fr 1.3fr${esJefe ? ' .9fr' : ''}`
                const lins = [...(lineasToma[t.id] || [])].sort((a, b) => nombreProducto(a.producto_id).localeCompare(nombreProducto(b.producto_id)))
                const cons = consumoToma[t.id]
                const autor = nombresU[t.creado_por]
                const nFalt = lins.filter(l => !t.es_inicial && difCorte(l, cons) < -0.001).length
                const nSobr = lins.filter(l => !t.es_inicial && difCorte(l, cons) > 0.001).length
                const hastaTxt = idx === 0 ? 'hoy' : corta(sumarDias(tomas[idx - 1].fecha, -1))
                const alSis = ddmm(sumarDias(t.fecha, -1))
                const cabCel = { fontSize: '10px', color: '#9fb0bf', textTransform: 'uppercase', letterSpacing: '.02em', textAlign: 'right' }
                const vacia = { color: '#c3d0db' }
                const abierto = t.id in cortesAbiertos ? cortesAbiertos[t.id] : false
                return (
                  <div key={t.id} style={{ ...cajaS, maxHeight: 'none', overflow: 'visible', marginBottom: '14px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', padding: '14px 16px' }}>
                      <button onClick={() => setCortesAbiertos(a => ({ ...a, [t.id]: !abierto }))}
                        style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left', flex: 1, minWidth: '240px' }}>
                        <div style={{ fontSize: '14.5px', fontWeight: 700, color: NAVY }}>
                          <span style={{ color: GRIS, marginRight: '8px', fontSize: '12px' }}>{abierto ? '▾' : '▸'}</span>
                          Conteo del {corta(t.fecha)}
                          <span style={{ fontSize: '10px', fontWeight: 700, borderRadius: '20px', padding: '2px 9px', marginLeft: '8px',
                            background: idx === 0 ? '#E6F1FB' : '#eef2f6', color: idx === 0 ? AZUL : GRIS }}>
                            {idx === 0 ? 'Corte actual' : t.es_inicial ? 'Inventario inicial' : 'Corte anterior'}</span>
                        </div>
                        <div style={{ color: GRIS, fontSize: '11.5px', marginTop: '3px', marginLeft: '20px' }}>
                          {autor ? `Contó ${autor} · ` : ''}{lins.length} {lins.length === 1 ? 'balanceado' : 'balanceados'} · {(nFalt + nSobr) === 0
                            ? <span style={{ color: VERDE }}>todo cuadró</span>
                            : <>
                                {nFalt > 0 && <b style={{ color: ROJO }}>{nFalt} {nFalt === 1 ? 'faltante' : 'faltantes'}</b>}
                                {nFalt > 0 && nSobr > 0 && ' · '}
                                {nSobr > 0 && <b style={{ color: AMBAR }}>{nSobr} {nSobr === 1 ? 'sobrante' : 'sobrantes'}</b>}
                              </>}
                        </div>
                      </button>
                      <div style={{ display: 'flex', gap: '7px' }}>
                        <button onClick={() => { if (!reporteBodegaPDF(imprimirCorte(t, idx, lins, cons))) setAviso({ tipo: 'error', texto: 'El navegador bloqueó la ventana. Permite las ventanas emergentes para imprimir.' }) }}
                          style={{ ...btn, padding: '6px 12px', fontSize: '12px', background: AZUL, color: '#fff', borderColor: AZUL }}>Imprimir</button>
                        {esJefe && <>
                          <button onClick={() => editarToma(t)} style={{ ...btn, padding: '6px 12px', fontSize: '12px' }}>Editar</button>
                          <button onClick={() => borrarToma(t)} style={{ ...btn, padding: '6px 12px', fontSize: '12px', color: ROJO, borderColor: '#e7cccb' }}>Borrar</button>
                        </>}
                      </div>
                    </div>
                    {abierto && <>
                    {(() => {
                      const hayCons = (lineasToma[t.id] || []).some(l => (l.consumo_dia != null ? Number(l.consumo_dia) : (consumoDiaToma[t.id]?.[l.producto_id] ?? 0)) > 0.0001)
                      if (!t.es_inicial && esJefe && hayCons) return (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '9px', flexWrap: 'wrap', padding: '10px 16px', background: '#f8fbfd', borderTop: '0.5px solid ' + BORDE, fontSize: '12.5px' }}>
                          <span style={{ color: NAVY, fontWeight: 600 }}>Se contó {t.conto_despues_ui ? 'después' : 'antes'} de alimentar.</span>
                          {corrOpen !== t.id
                            ? <button onClick={() => setCorrOpen(t.id)} style={{ border: 'none', background: 'none', color: AZUL, fontWeight: 600, fontFamily: 'inherit', fontSize: '12.5px', cursor: 'pointer', padding: 0 }}>Corregir</button>
                            : <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', background: '#fff', border: '0.5px solid ' + BORDE, borderRadius: '9px', padding: '4px 8px' }}>
                                <span style={{ color: GRIS, fontSize: '12px' }}>¿Se contó…?</span>
                                {[['Antes', false], ['Después', true]].map(([txt, val]) => {
                                  const on = !!t.conto_despues_ui === val
                                  return <button key={txt} disabled={corrigiendoDec === t.id} onClick={() => { if (!on) corregirDecision(t, val); setCorrOpen(null) }}
                                    style={{ border: '0.5px solid ' + (on ? AZUL : '#bcd3ec'), background: on ? AZUL : '#fff', color: on ? '#fff' : AZUL, fontWeight: 600, fontFamily: 'inherit', fontSize: '12px', padding: '4px 11px', borderRadius: '7px', cursor: 'pointer' }}>{txt}</button>
                                })}
                                <button onClick={() => setCorrOpen(null)} style={{ border: 'none', background: 'none', color: GRIS, fontSize: '12px', fontFamily: 'inherit', cursor: 'pointer' }}>✕</button>
                              </span>}
                          {corrigiendoDec === t.id && <span style={{ color: AZUL, fontSize: '11.5px' }}>Corrigiendo…</span>}
                        </div>
                      )
                      return null
                    })()}
                    <div style={{ display: 'grid', gridTemplateColumns: grc, gap: '10px', padding: '8px 16px', background: '#fbfcfe', borderTop: '0.5px solid ' + BORDE, borderBottom: '1px solid ' + BORDE }}>
                      {['Balanceado', 'Sistema', 'Contó', 'Diferencia', 'Motivo / qué pasó', ...(esJefe ? ['Consumo $'] : [])].map((c, i) =>
                        <span key={i} style={{ ...cabCel, textAlign: i === 0 ? 'left' : 'right' }}>{c}</span>)}
                    </div>
                    {!lineasToma[t.id] ? (
                      <div style={{ padding: '12px 16px', fontSize: '12px', color: GRIS }}>Cargando...</div>
                    ) : lins.map((l, i) => {
                      const dif = difCorte(l, cons)
                      const falto = dif < -0.001, sobro = dif > 0.001
                      const cdLine = l.consumo_dia != null ? Number(l.consumo_dia) : (consumoDiaToma[t.id]?.[l.producto_id] ?? 0)
                      const skey = t.id + '|' + l.producto_id
                      const editando = motivoEdit && motivoEdit.tomaId === t.id && motivoEdit.productoId === l.producto_id
                      return (
                        <Fragment key={i}>
                        <div style={{ display: 'grid', gridTemplateColumns: grc, gap: '10px', alignItems: 'baseline', padding: '9px 16px', borderBottom: sisDet === skey ? 'none' : '0.5px solid #f6f9fb', fontSize: '13px' }}>
                          <span>{nombreProducto(l.producto_id)}</span>
                          <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                            {t.es_inicial ? <span style={vacia}>—</span> : <>
                              {cdLine > 0.0001
                                ? <button onClick={() => setSisDet(x => x === skey ? null : skey)} style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: '13px', color: NAVY, fontVariantNumeric: 'tabular-nums' }}>{cantC(sisCorte(l, cons))} <span style={{ color: AZUL, fontSize: '9px' }}>{sisDet === skey ? '▾' : '▸'}</span></button>
                                : cantC(sisCorte(l, cons))}
                              <span style={{ display: 'block', fontSize: '11px', color: GRIS }}>{lbTxt(sisCorte(l, cons))}</span>
                              <span style={{ display: 'block', fontSize: '10px', color: '#9fb0bf' }}>al {alSis}</span>
                            </>}
                          </span>
                          <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                            {(() => {
                              const editC = contEdit && contEdit.tomaId === t.id && contEdit.productoId === l.producto_id
                              if (editC) {
                                const consF = l.consumo_dia != null ? Number(l.consumo_dia) : 0
                                const reconstruye = t.conto_despues_ui && consF > 0.0001
                                const fisNum = Number(String(contVal).replace(',', '.'))
                                return (
                                  <span style={{ display: 'inline-flex', flexDirection: 'column', gap: '3px', alignItems: 'flex-end' }}>
                                    <span style={{ display: 'inline-flex', gap: '4px', alignItems: 'center' }}>
                                      <input autoFocus value={contVal} onChange={e => setContVal(e.target.value)}
                                        onKeyDown={e => { if (e.key === 'Enter') guardarContB(t, l); if (e.key === 'Escape') { setContEdit(null); setContVal('') } }}
                                        style={{ ...inp, padding: '3px 7px', fontSize: '12px', width: '66px', textAlign: 'right' }} />
                                      <button disabled={contSaving} onClick={() => guardarContB(t, l)} style={{ ...btnLink, fontSize: '11.5px' }}>Guardar</button>
                                      <button onClick={() => { setContEdit(null); setContVal('') }} style={{ border: 'none', background: 'none', color: GRIS, fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit' }}>✕</button>
                                    </span>
                                    {reconstruye && isFinite(fisNum) && <span style={{ fontSize: '10px', color: '#9fb0bf', fontWeight: 400 }}>había = {limpio(fisNum)} + {limpio(consF)} = {limpio(fisNum + consF)}</span>}
                                  </span>
                                )
                              }
                              return <>
                                {cantC(l.cantidad_contada)}
                                {esJefe && !t.es_inicial && <button onClick={() => abrirContB(t, l)} title="Corregir lo contado" style={{ border: 'none', background: 'none', padding: 0, marginLeft: '6px', cursor: 'pointer', verticalAlign: 'middle', lineHeight: 0 }}><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke={AZUL} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19 3 20l1-4Z"/></svg></button>}
                                <span style={{ display: 'block', fontSize: '11px', color: GRIS }}>{l.contada_original != null ? `Contó ${cantC(l.contada_original)} · ${lbTxt(l.contada_original)}` : lbTxt(l.cantidad_contada)}</span>
                              </>
                            })()}
                          </span>
                          <span style={{ textAlign: 'right', color: t.es_inicial ? VERDE : falto ? ROJO : sobro ? AMBAR : VERDE }}>
                            {t.es_inicial ? 'Inicial' : falto ? 'Faltó ' + cantC(Math.abs(dif)) : sobro ? 'Sobró ' + cantC(dif) : 'Cuadró'}
                            {l.contada_original != null && <span style={{ display: 'block', fontSize: '11px', color: GRIS }}>{redondeoTxt(l)}</span>}
                            {!t.es_inicial && (falto || sobro) && (
                              <span style={{ display: 'block', fontSize: '11px', fontWeight: 400, color: GRIS }}>
                                {lbTxt(dif)}{esJefe ? ' · ' : ''}
                                {esJefe && <span style={{ color: falto ? ROJO : AMBAR }}>{falto ? '−' : '+'}{dinero(Math.abs(dif) * precioFifoDe(l.producto_id))}</span>}
                              </span>
                            )}
                          </span>
                          <span style={{ textAlign: 'right', fontSize: '11.5px' }}>
                            {t.es_inicial ? <span style={vacia}>—</span>
                              : editando
                                ? <span style={{ display: 'inline-flex', gap: '5px', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                                    <select autoFocus value={motivoSel} onChange={e => setMotivoSel(e.target.value)} style={{ ...inp, padding: '3px 7px', fontSize: '12px' }}>
                                      <option value="">Motivo...</option>
                                      {MOTIVOS_DESCUADRE.map(m => <option key={m} value={m}>{m}</option>)}
                                    </select>
                                    {motivoSel === 'Otro' && (
                                      <input autoFocus value={motivoVal} onChange={e => setMotivoVal(e.target.value)}
                                        onKeyDown={e => { if (e.key === 'Enter') guardarMotivo(t.id, l.producto_id); if (e.key === 'Escape') setMotivoEdit(null) }}
                                        placeholder="Especifica" style={{ ...inp, padding: '3px 7px', fontSize: '12px', width: '100px' }} />
                                    )}
                                    <button onClick={() => guardarMotivo(t.id, l.producto_id)} style={{ ...btnLink, fontSize: '11.5px' }}>Guardar</button>
                                  </span>
                                : l.contada_original != null
                                  ? <span style={{ color: GRIS }}>Redondeo{esJefe && <button onClick={() => deshacerRedondeoB(t, l)} style={{ ...btnLink, fontSize: '10.5px', display: 'block', marginLeft: 'auto' }}>Deshacer</button>}</span>
                                : l.motivo_descuadre ? <span style={{ color: AMBAR }}>{l.motivo_descuadre}{esJefe && (falto || sobro) && <button onClick={() => abrirMotivo(t.id, l.producto_id, l.motivo_descuadre)} style={{ ...btnLink, fontSize: '10.5px', marginLeft: '6px' }}>cambiar</button>}</span>
                                : (falto || sobro)
                                  ? (esJefe
                                    ? <span style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
                                        {esChica(l, dif) && <button onClick={() => redondearB(t, l)} title="Diferencia chica: dejarla cuadrada"
                                          style={{ border: '0.5px solid ' + AZUL, background: '#fff', color: AZUL, borderRadius: '6px', padding: '2px 8px', fontSize: '11px', fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}>Redondear</button>}
                                        <button onClick={() => abrirMotivo(t.id, l.producto_id, null)} style={{ ...btnLink, fontSize: '11.5px' }}>Poner motivo ›</button>
                                      </span>
                                    : <span style={vacia}>—</span>)
                                  : <span style={vacia}>—</span>}
                          </span>
                          {esJefe && <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{cons ? dinero(cons.porProd[l.producto_id] || 0) : '—'}</span>}
                        </div>
                        {sisDet === skey && (() => {
                          const otra = t.conto_despues_ui ? 'antes' : 'después'
                          const altDif = dif + (t.conto_despues_ui ? -cdLine : cdLine)
                          const hayDesc = Math.abs(dif) > 0.001
                          const cuadra = Math.abs(altDif) < 0.001
                          const baja = Math.abs(altDif) < Math.abs(dif) - 0.001
                          const amber = { fontSize: '12px', color: '#8a6a1e', background: '#FDF3DF', border: '0.5px solid #eedcb0', borderRadius: '8px', padding: '8px 12px', marginTop: '8px', maxWidth: '640px', lineHeight: 1.6 }
                          return (
                            <div style={{ padding: '2px 16px 14px 44px', background: '#f8fbfd', borderBottom: '0.5px solid #f6f9fb' }}>
                              <div style={{ fontSize: '12px', color: GRIS, lineHeight: 1.8, maxWidth: '640px' }}>
                                El sistema esperaba <b style={{ color: NAVY }}>{limpio(sisCorte(l, cons))} Sacos</b> y contaste <b style={{ color: NAVY }}>{limpio(Number(l.cantidad_contada))}</b>. Ese día se consumió <b style={{ color: NAVY }}>{limpio(cdLine)} Sacos</b> {t.conto_despues_ui ? 'antes' : 'después'} de contar{l.consumo_dia == null ? ' (estimado)' : ''}.
                              </div>
                              {hayDesc && (cuadra
                                ? <div style={amber}>Si en realidad se contó <b>{otra}</b> de alimentar, este conteo <b style={{ color: VERDE }}>cuadraría</b>. Toca <b>Corregir</b> (arriba) para arreglarlo.</div>
                                : baja
                                  ? <div style={amber}>Si se contó <b>{otra}</b> de alimentar, el descuadre <b>baja de {limpio(Math.abs(dif))} a {limpio(Math.abs(altDif))} Sacos</b>. Revisa con <b>Corregir</b> (arriba).</div>
                                  : <div style={{ fontSize: '12px', color: GRIS, background: '#f1f5f9', borderRadius: '8px', padding: '8px 12px', marginTop: '8px', maxWidth: '640px', lineHeight: 1.6 }}>Este descuadre <b style={{ color: NAVY }}>no viene de la hora del conteo</b> (el consumo del día ya está contado). Revisa el consumo o el registro.</div>)}
                            </div>
                          )
                        })()}
                        </Fragment>
                      )
                    })}
                    {esJefe && cons && (
                      <div style={{ display: 'grid', gridTemplateColumns: grc, gap: '10px', padding: '10px 16px', fontWeight: 700, borderTop: '1.5px solid ' + BORDE, fontSize: '13px' }}>
                        <span>Total del corte</span><span /><span /><span /><span />
                        <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{dinero(cons.total)}</span>
                      </div>
                    )}
                    </>}
                  </div>
                )
              })}
            </div>
          )}
          </div>
        </>
      )}
    </div>
  )
}

// Movimientos de balanceado: Ingresos, Pedidos y Devoluciones (3 modos).
function IngresosBalanceado({ finca, esJefe, onCambio, onCorreccion }) {
  const [modo, setModo] = useState('ingresos')   // 'ingresos' | 'pedidos' | 'devoluciones'
  const [productos, setProductos] = useState([])
  const [lista, setLista] = useState([])         // ingresos
  const [pedidos, setPedidos] = useState([])
  const [pendientes, setPendientes] = useState({})
  const [devoluciones, setDevoluciones] = useState([])
  const [usuarios, setUsuarios] = useState({})
  const [nuevo, setNuevo] = useState(null)       // 'ingreso' | 'pedido' | 'devolucion' | null
  const [fecha, setFecha] = useState(hoyISO())
  const [ultConteoBal, setUltConteoBal] = useState(null)  // último conteo, para avisar si se registra con fecha anterior
  const [guia, setGuia] = useState(''); const [prov, setProv] = useState('')
  const [esperada, setEsperada] = useState(''); const [obs, setObs] = useState('')
  const [lineas, setLineas] = useState([{ productoId: '', cantidad: '' }])
  const [aviso, setAviso] = useState(null)
  const [solicitudes, setSolicitudes] = useState([])
  const [userId, setUserId] = useState(null)
  const [editando, setEditando] = useState(null)
  const [editandoDev, setEditandoDev] = useState(null)   // id de la devolución en edición
  const [desde, setDesde] = useState(primeroDelMes(hoyISO()))
  const [hasta, setHasta] = useState(hoyISO())
  const [filtroProd, setFiltroProd] = useState('')   // filtro por balanceado (nombre)
  // Plazo + precio del catálogo (solo jefe).
  const [plazo, setPlazo] = useState(0)
  const [precioCat, setPrecioCat] = useState({})   // productoId -> {plazo: precio por saco}
  const [plazoAct, setPlazoAct] = useState({})      // productoId -> plazo que rige
  function precioSacoCat(productoId, pz) {
    const m = precioCat[productoId]
    if (!m) return null
    return m[pz] != null ? m[pz] : (m[0] != null ? m[0] : null)
  }
  const fmtPre = n => (n != null ? String(n) : '')
  // Último conteo de la bodega: para avisar si se registra con fecha anterior.
  useEffect(() => {
    if (!finca?.id) { setUltConteoBal(null); return }
    let vivoC = true
    ;(async () => {
      const { data } = await supabase.schema('produccion').from('toma_balanceado')
        .select('fecha').eq('finca_id', finca.id).order('fecha', { ascending: false }).limit(1).maybeSingle()
      if (vivoC) setUltConteoBal(data?.fecha || null)
    })()
    return () => { vivoC = false }
  }, [finca?.id])
  const antesDeConteoBal = !!(ultConteoBal && fecha && fecha < ultConteoBal)
  useEffect(() => {
    let vivo = true
    ;(async () => {
      const [{ data: pr }, { data: pz }] = await Promise.all([
        esJefe
          ? supabase.schema('produccion').from('precio_producto')
              .select('producto_id, plazo, precio_saco').eq('finca_id', finca.id).is('vigente_hasta', null)
          : Promise.resolve({ data: [] }),
        supabase.schema('produccion').from('plazo_producto')
          .select('producto_id, plazo').eq('finca_id', finca.id).is('vigente_hasta', null),
      ])
      if (!vivo) return
      const cat = {}; (pr || []).forEach(x => { (cat[x.producto_id] = cat[x.producto_id] || {})[Number(x.plazo)] = Number(x.precio_saco) })
      setPrecioCat(cat)
      const pa = {}; (pz || []).forEach(x => { pa[x.producto_id] = Number(x.plazo) })
      setPlazoAct(pa)
    })()
    return () => { vivo = false }
  }, [finca.id, esJefe])

  // Datos que NO dependen de las fechas: se cargan una vez por finca. Así los
  // chips de fecha (Hoy, Este mes, Mes pasado) solo recargan lo del rango.
  const cargarFijo = useCallback(async () => {
    const [{ data: pr }, { data: pd }, { data: pend }, { data: sol }, { data: auth }, { data: us }] = await Promise.all([
      supabase.schema('produccion').from('producto').select('id, nombre').eq('activo', true).order('nombre'),
      supabase.schema('produccion').from('pedido_balanceado')
        .select('id, fecha, fecha_esperada, proveedor, estado, creado_por, creado_en, pedido_balanceado_linea(producto_id, cantidad)')
        .eq('finca_id', finca.id).order('fecha', { ascending: false }).limit(40),
      supabase.schema('produccion').from('vw_pedido_balanceado_pendiente')
        .select('pedido_id, producto_id, producto, pedida, recibida, pendiente').eq('finca_id', finca.id),
      supabase.schema('produccion').from('solicitud_correccion')
        .select('id, registro_id, valor_propuesto, motivo, estado')
        .eq('finca_id', finca.id).eq('tabla', 'ingreso_balanceado').eq('estado', 'pendiente'),
      supabase.auth.getUser(),
      supabase.schema('produccion').from('vw_usuario').select('id, nombre'),
    ])
    setProductos(pr || []); setPedidos(pd || []); setSolicitudes(sol || []); setUserId(auth?.user?.id || null)
    const pp = {}; (pend || []).forEach(r => { (pp[r.pedido_id] = pp[r.pedido_id] || []).push(r) }); setPendientes(pp)
    const um = {}; (us || []).forEach(u => { um[u.id] = u.nombre }); setUsuarios(um)
  }, [finca.id])
  // Datos del rango de fechas: ingresos y devoluciones.
  const cargarRango = useCallback(async () => {
    const [{ data: g }, { data: dev }] = await Promise.all([
      supabase.schema('produccion').from('ingreso_balanceado')
        .select('id, fecha, numero_guia, proveedor, creado_por, creado_en, ingreso_balanceado_linea(producto_id, cantidad, plazo, costo_unitario)')
        .eq('finca_id', finca.id).gte('fecha', desde).lte('fecha', hasta).order('fecha', { ascending: false }).limit(200),
      supabase.schema('produccion').from('devolucion_balanceado')
        .select('id, fecha, producto_id, cantidad, motivo, creado_por, creado_en')
        .eq('finca_id', finca.id).gte('fecha', desde).lte('fecha', hasta).order('fecha', { ascending: false }).limit(200),
    ])
    setLista(g || []); setDevoluciones(dev || [])
  }, [finca.id, desde, hasta])
  const cargar = useCallback(async () => { await Promise.all([cargarFijo(), cargarRango()]) }, [cargarFijo, cargarRango])
  useEffect(() => { cargarFijo() }, [cargarFijo])
  useEffect(() => { cargarRango() }, [cargarRango])

  const nombre = id => productos.find(p => p.id === id)?.nombre || ''
  // Filtro por balanceado (por nombre). Afecta la lista y el reporte.
  const listaF = lista.filter(g => !filtroProd || (g.ingreso_balanceado_linea || []).some(l => nombre(l.producto_id) === filtroProd))
  const devolucionesF = devoluciones.filter(d => !filtroProd || nombre(d.producto_id) === filtroProd)

  // Reporte de Ingresos + Devoluciones de balanceado (mismo formato que insumos).
  function construirReporte() {
    const quien = id => (id ? usuarios[id] : '') || ''
    const filasIng = []; let nItems = 0; let totalIng = 0; const provs = new Set()
    ;[...listaF].sort((a, b) => (a.fecha < b.fecha ? -1 : 1)).forEach(g => {
      if (g.proveedor) provs.add(g.proveedor)
      ;(g.ingreso_balanceado_linea || []).forEach((l, i) => {
        nItems++
        filasIng.push({
          fecha: i === 0 ? corta(g.fecha) : '', guia: i === 0 ? (g.numero_guia || 'Sin guía') : '',
          proveedor: i === 0 ? (g.proveedor || '') : '', producto: nombre(l.producto_id),
          cantidad: `${miles(numDec(l.cantidad))} sacos`, registro: i === 0 ? quien(g.creado_por) : '',
          precio: l.costo_unitario != null ? dinero(Number(l.costo_unitario)) : 'sin precio',
          total: l.costo_unitario != null ? dinero(numDec(l.cantidad) * Number(l.costo_unitario)) : '',
        })
        totalIng += numDec(l.cantidad) * (Number(l.costo_unitario) || 0)
      })
    })
    const filasDev = [...devolucionesF].sort((a, b) => (a.fecha < b.fecha ? -1 : 1)).map(d => ({
      fecha: corta(d.fecha), producto: nombre(d.producto_id), cantidad: `${miles(numDec(d.cantidad))} sacos`,
      motivo: d.motivo || '', registro: quien(d.creado_por),
    }))
    const bloques = [
      { titulo: 'Ingresos a bodega',
        columnas: [{ titulo: 'Fecha', campo: 'fecha' }, { titulo: 'Guía', campo: 'guia' }, { titulo: 'Proveedor', campo: 'proveedor' },
          { titulo: 'Balanceado', campo: 'producto' }, { titulo: 'Cantidad', der: true, campo: 'cantidad' },
          ...(esJefe ? [{ titulo: 'Precio saco', der: true, campo: 'precio' }, { titulo: 'Total $', der: true, campo: 'total' }] : []),
          { titulo: 'Registró', campo: 'registro' }],
        filas: filasIng,
        total: { fecha: '', guia: '', proveedor: '', producto: 'Total ingresos', cantidad: `${nItems} ítems`, precio: '', total: esJefe ? dinero(totalIng) : '', registro: '' } },
      { titulo: 'Devoluciones',
        columnas: [{ titulo: 'Fecha', campo: 'fecha' }, { titulo: 'Balanceado', campo: 'producto' },
          { titulo: 'Cantidad', der: true, campo: 'cantidad' }, { titulo: 'Motivo', campo: 'motivo' }, { titulo: 'Registró', campo: 'registro' }],
        filas: filasDev,
        total: { fecha: '', producto: 'Total devoluciones', cantidad: `${filasDev.length}`, motivo: '', registro: '' } },
    ]
    const cards = [
      { k: 'Ingresos (guías)', v: '' + listaF.length }, { k: 'Ítems ingresados', v: '' + nItems },
      { k: 'Devoluciones', v: '' + devolucionesF.length }, { k: 'Proveedores', v: '' + provs.size },
      ...(esJefe ? [{ k: 'Valor ingresado', v: dinero(totalIng) }] : []),
    ]
    return {
      titulo: 'Ingresos y Devoluciones — Balanceado', finca: finca.nombre, subtitulo: '',
      meta: [{ k: 'Rango', v: `${corta(desde)} – ${corta(hasta)}` }, { k: 'Impreso', v: corta(hoyISO()) }],
      cards, bloques,
      pie: 'Los ingresos se listan una fila por balanceado de cada guía. Cantidades en sacos.',
    }
  }
  function exportarExcel() { reporteBodegaExcel(construirReporte()) }
  function exportarPDF() {
    if (!reporteBodegaPDF(construirReporte())) setAviso({ tipo: 'error', texto: 'El navegador bloqueó la ventana. Permite las ventanas emergentes para exportar a PDF.' })
  }
  const validas = lineas.filter(l => l.productoId && numDec(l.cantidad))
  const [revisando, setRevisando] = useState(false)
  const [rev, setRev] = useState([])
  const setRevLinea = (i, campo) => setRev(rs => rs.map((r, j) => j === i ? { ...r, ...campo } : r))
  function abrirRevision() {
    setRev(validas.map(l => {
      const pa = plazoAct[l.productoId] != null ? plazoAct[l.productoId] : 0
      return { productoId: l.productoId, qSacos: numDec(l.cantidad), plazo: pa, precio: fmtPre(precioSacoCat(l.productoId, pa)), scope: 'solo' }
    }))
    setRevisando(true)
  }
  const autoria = row => {
    const n = row?.creado_por ? usuarios[row.creado_por] : null
    const cuando = row?.creado_en ? new Date(row.creado_en).toLocaleString('es-EC', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''
    if (!n && !cuando) return null
    return (n ? 'Registrado por ' + n : 'Registrado') + (cuando ? ' · ' + cuando : '')
  }

  async function borrarJefe(g) {
    if (!window.confirm('¿Borrar este ingreso? Se resta de la bodega.')) return
    const { error } = await supabase.schema('produccion').from('ingreso_balanceado').delete().eq('id', g.id)
    if (error) { setAviso({ tipo: 'error', texto: 'No se pudo borrar. ' + error.message }); return }
    setAviso({ tipo: 'ok', texto: 'Ingreso borrado.' }); await cargar(); onCambio && onCambio()
  }
  async function borrarDevolucion(d) {
    if (!window.confirm('¿Borrar esta devolución? Vuelve a sumar al saldo.')) return
    const { error } = await supabase.schema('produccion').from('devolucion_balanceado').delete().eq('id', d.id)
    if (error) { setAviso({ tipo: 'error', texto: 'No se pudo borrar. ' + error.message }); return }
    setDevoluciones(prev => prev.filter(x => x.id !== d.id))
    setAviso({ tipo: 'ok', texto: 'Devolución borrada.' }); onCambio && onCambio()
  }
  async function cerrarPedido(id) {
    const { error } = await supabase.schema('produccion').from('pedido_balanceado').update({ estado: 'recibido' }).eq('id', id)
    if (error) { setAviso({ tipo: 'error', texto: error.message }); return }
    await cargar()
  }
  // Marca el pedido como entregado: crea el ingreso con lo que falta y suma a bodega.
  async function entregarPedido(p) {
    const pend = (pendientes[p.id] || []).filter(x => Number(x.pendiente) > 0.0001)
    const lineasIng = pend.length
      ? pend.map(x => ({ producto_id: x.producto_id, cantidad: Number(x.pendiente) }))
      : (p.pedido_balanceado_linea || []).map(l => ({ producto_id: l.producto_id, cantidad: numDec(l.cantidad) }))
    if (!lineasIng.length) { setAviso({ tipo: 'error', texto: 'El pedido no tiene líneas.' }); return }
    if (!window.confirm(`Marcar como entregado y sumar a bodega:\n${lineasIng.map(l => `${nombre(l.producto_id)}: ${miles(l.cantidad)} sacos`).join('\n')}\n\n¿Confirmar?`)) return
    try {
      const { data: g, error } = await supabase.schema('produccion').from('ingreso_balanceado')
        .insert({ finca_id: finca.id, fecha: hoyISO(), proveedor: p.proveedor || null, pedido_id: p.id }).select('id').single()
      if (error) throw error
      const { error: e2 } = await supabase.schema('produccion').from('ingreso_balanceado_linea')
        .insert(lineasIng.map(l => ({ ingreso_id: g.id, producto_id: l.producto_id, cantidad: l.cantidad })))
      if (e2) throw e2
      await supabase.schema('produccion').from('pedido_balanceado').update({ estado: 'recibido' }).eq('id', p.id)
      setAviso({ tipo: 'ok', texto: 'Pedido entregado y sumado a bodega.' }); await cargar(); onCambio && onCambio()
    } catch (err) { setAviso({ tipo: 'error', texto: 'No se pudo. ' + (err.message || '') }) }
  }
  async function borrarPedido(p) {
    if (!window.confirm('¿Borrar este pedido? No afecta el saldo (un pedido no suma).')) return
    const { error } = await supabase.schema('produccion').from('pedido_balanceado').delete().eq('id', p.id)
    if (error) { setAviso({ tipo: 'error', texto: 'No se pudo borrar. ' + error.message }); return }
    setPedidos(prev => prev.filter(x => x.id !== p.id))
    setAviso({ tipo: 'ok', texto: 'Pedido borrado.' })
  }
  async function resolver(sol, aprobar) {
    const { error } = await supabase.schema('produccion').rpc('fn_resolver_correccion', { p_id: sol.id, p_aprobar: aprobar })
    if (error) { setAviso({ tipo: 'error', texto: 'No se pudo resolver. ' + error.message }); return }
    setAviso({ tipo: 'ok', texto: aprobar ? 'Corrección aplicada.' : 'Solicitud rechazada.' })
    await cargar(); onCambio && onCambio(); onCorreccion && onCorreccion()
  }

  function limpiarForm() {
    setNuevo(null); setLineas([{ productoId: '', cantidad: '' }])
    setGuia(''); setProv(''); setEsperada(''); setObs('')
  }

  async function guardar() {
    if (!validas.length) { setAviso({ tipo: 'error', texto: 'Agrega al menos una línea.' }); return }
    if (nuevo === 'ingreso' && !(await confirmarAntesDeConteo({ fincaId: finca.id, tipo: 'bal', fechas: [fecha], mismoDia: true }))) return
    try {
      if (nuevo === 'ingreso') {
        const { data: g, error } = await supabase.schema('produccion').from('ingreso_balanceado')
          .insert({ finca_id: finca.id, fecha, numero_guia: guia || null, proveedor: prov || null }).select('id').single()
        if (error) throw error
        const filas = esJefe
          ? rev.map(r => {
              const fila = { ingreso_id: g.id, producto_id: r.productoId, cantidad: r.qSacos, plazo: r.plazo }
              const pu = numDec(r.precio)
              if (pu > 0) fila.costo_unitario = pu
              return fila
            })
          : validas.map(l => {
              const fila = { ingreso_id: g.id, producto_id: l.productoId, cantidad: numDec(l.cantidad) }
              const pa = plazoAct[l.productoId]
              if (pa != null) fila.plazo = pa
              return fila
            })
        const { error: e2 } = await supabase.schema('produccion').from('ingreso_balanceado_linea').insert(filas)
        if (e2) throw e2
        setRevisando(false)
      } else if (nuevo === 'devolucion') {
        const { error } = await supabase.schema('produccion').from('devolucion_balanceado')
          .insert(validas.map(l => ({ finca_id: finca.id, fecha, producto_id: l.productoId, cantidad: numDec(l.cantidad), motivo: obs || null })))
        if (error) throw error
      } else { // pedido
        const { data: p, error } = await supabase.schema('produccion').from('pedido_balanceado')
          .insert({ finca_id: finca.id, fecha, fecha_esperada: esperada || null, proveedor: prov || null }).select('id').single()
        if (error) throw error
        const { error: e2 } = await supabase.schema('produccion').from('pedido_balanceado_linea')
          .insert(validas.map(l => ({ pedido_id: p.id, producto_id: l.productoId, cantidad: numDec(l.cantidad) })))
        if (e2) throw e2
      }
      const msg = nuevo === 'ingreso' ? 'Ingreso registrado.' : nuevo === 'pedido' ? 'Pedido registrado.' : 'Devolución registrada.'
      limpiarForm(); setAviso({ tipo: 'ok', texto: msg }); await cargar(); onCambio && onCambio()
    } catch (err) { setAviso({ tipo: 'error', texto: 'No se pudo guardar. ' + (err.message || '') }) }
  }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '14px' }}>
        <Seg valor={modo} onCambio={m => { setModo(m); setNuevo(null) }}
             opciones={[['ingresos', 'Ingresos a bodega'], ['devoluciones', 'Devoluciones']]} />
        <div style={{ marginLeft: 'auto', display: 'flex', gap: '9px', alignItems: 'center' }}>
          {esJefe && (lista.length > 0 || devoluciones.length > 0) && (
            <BotonDescargar desde={desde} hasta={hasta} setDesde={setDesde} setHasta={setHasta} onPDF={exportarPDF} onExcel={exportarExcel} conRango={false} />
          )}
          {!nuevo && (
            <button onClick={() => setNuevo(modo === 'ingresos' ? 'ingreso' : modo === 'pedidos' ? 'pedido' : 'devolucion')}
              style={{ ...btn, background: AZUL, color: 'white', borderColor: AZUL }}>
              {modo === 'ingresos' ? 'Registrar ingreso' : modo === 'pedidos' ? 'Registrar pedido' : 'Registrar devolución'}
            </button>
          )}
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '14px' }}>
        <FiltroPeriodo desde={desde} hasta={hasta} onCambiar={(d, h) => { setDesde(d); setHasta(h) }} />
        <select value={filtroProd} onChange={e => setFiltroProd(e.target.value)}
                style={{ ...selChip, marginLeft: 'auto', minWidth: '210px' }}>
          <option value="">Todos los balanceados</option>
          {[...productos].map(p => p.nombre).sort().map(n => <option key={n} value={n}>{n}</option>)}
        </select>
      </div>

      {aviso && <div style={{ borderRadius: '10px', padding: '11px 13px', fontSize: '13px', marginBottom: '12px',
        background: aviso.tipo === 'error' ? '#FBEAEA' : '#E1F5EE', color: aviso.tipo === 'error' ? ROJO : VERDE }}>{aviso.texto}</div>}

      {modo === 'ingresos' && solicitudes.length > 0 && (
        <div style={{ background: '#FBF5E9', border: '0.5px solid #ecd9b3', borderRadius: '12px', padding: '14px 16px', marginBottom: '12px' }}>
          <div style={{ fontWeight: 500 }}>{esJefe ? 'Correcciones por autorizar' : 'Correcciones pendientes'} ({solicitudes.length})</div>
          {solicitudes.map(s => {
            const vp = s.valor_propuesto || {}
            return (
              <div key={s.id} style={{ borderTop: '0.5px solid #ecd9b3', paddingTop: '10px', marginTop: '10px' }}>
                <div style={{ fontSize: '13px', fontWeight: 500 }}>{vp.borrar ? 'Pide borrar el ingreso' : 'Propone cambios en el ingreso'}</div>
                {!vp.borrar && (
                  <div style={{ fontSize: '12px', color: GRIS, marginTop: '4px' }}>
                    {corta(vp.fecha)} · {vp.numero_guia ? ('Guía ' + vp.numero_guia) : 'Sin guía'}{vp.proveedor ? (' · ' + vp.proveedor) : ''}
                    <div>{(vp.lineas || []).map((l, i) => <span key={i}>{nombre(l.producto_id)}: {miles(l.cantidad)} sacos{i < vp.lineas.length - 1 ? '  ·  ' : ''}</span>)}</div>
                  </div>
                )}
                <div style={{ fontSize: '12px', color: GRIS, fontStyle: 'italic', marginTop: '4px' }}>Motivo: {s.motivo || '—'}</div>
                {esJefe && (
                  <div style={{ display: 'flex', gap: '8px', marginTop: '9px' }}>
                    <button onClick={() => resolver(s, true)} style={btn}>Aprobar</button>
                    <button onClick={() => resolver(s, false)} style={{ ...btn, color: ROJO, borderColor: '#e7cccb' }}>Rechazar</button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {nuevo && (
        <div style={{ ...cajaS, padding: '18px', marginBottom: '14px', border: '0.5px solid ' + AZUL }}>
          <h3 style={{ fontSize: '15px', fontWeight: 500, margin: '0 0 14px' }}>
            {nuevo === 'ingreso' ? 'Registrar ingreso a bodega' : nuevo === 'pedido' ? 'Registrar pedido' : 'Registrar devolución a CostaMarket'}
          </h3>
          {nuevo !== 'pedido' && antesDeConteoBal && (
            <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', padding: '11px 13px', marginBottom: '14px',
                          background: '#FDF3DF', border: '1px solid #eedcb0', borderRadius: '10px' }}>
              <span style={{ width: '22px', height: '22px', borderRadius: '50%', background: '#BA7517', color: '#fff',
                             display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: '13px', flex: '0 0 auto' }}>!</span>
              <div style={{ fontSize: '13px', color: '#6b4e12' }}>
                Esta fecha (<b>{corta(fecha)}</b>) es <b>anterior al último conteo</b> ({corta(ultConteoBal)}). Si registras aquí, cambia lo que ese conteo debía tener. Revisa que la fecha sea la correcta.
              </div>
            </div>
          )}
          <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', marginBottom: '14px' }}>
            <Campo label="Fecha"><input type="date" value={fecha} max={hoyISO()} onChange={e => setFecha(e.target.value)} style={inp} /></Campo>
            {nuevo === 'ingreso' && <Campo label="Número de guía"><input value={guia} placeholder="Opcional" onChange={e => setGuia(e.target.value)} style={inp} /></Campo>}
            {nuevo === 'pedido' && <Campo label="Fecha esperada"><input type="date" value={esperada} min={fecha} onChange={e => setEsperada(e.target.value)} style={inp} /></Campo>}
            {nuevo === 'devolucion'
              ? <Campo label="Motivo / observación"><input value={obs} placeholder="Por qué se devuelve" onChange={e => setObs(e.target.value)} style={{ ...inp, width: '260px' }} /></Campo>
              : <Campo label="Proveedor"><input value={prov} placeholder="Opcional" onChange={e => setProv(e.target.value)} style={inp} /></Campo>}
          </div>
          <div style={{ fontSize: '12px', color: GRIS, marginBottom: '7px' }}>Balanceados (en sacos)</div>
          {lineas.map((l, i) => (
            <div key={i} style={{ display: 'flex', gap: '8px', marginBottom: '7px', alignItems: 'center', flexWrap: 'wrap' }}>
              <select value={l.productoId} onChange={e => { const v = e.target.value; setLineas(ls => ls.map((x, j) => j === i ? { ...x, productoId: v } : x)) }} style={{ ...inp, flex: 1, minWidth: '180px' }}>
                <option value="">Elegir balanceado</option>
                {productos.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
              </select>
              <CampoNumero maxDec={2} value={l.cantidad} placeholder="Sacos"
                onChange={v => setLineas(ls => ls.map((x, j) => j === i ? { ...x, cantidad: v } : x))} style={{ ...inp, width: '120px' }} />
              {lineas.length > 1 && <button onClick={() => setLineas(ls => ls.filter((_, j) => j !== i))} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#c3d0db', fontSize: '18px' }}>×</button>}
            </div>
          ))}
          <button onClick={() => setLineas(ls => [...ls, { productoId: '', cantidad: '' }])} style={{ border: 'none', background: 'none', cursor: 'pointer', fontFamily: 'inherit', fontSize: '13px', color: AZUL }}>+ Otra línea</button>
          <div style={{ display: 'flex', gap: '9px', justifyContent: 'flex-end', marginTop: '14px' }}>
            <button onClick={limpiarForm} style={btn}>Cancelar</button>
            <button onClick={() => { if (esJefe && nuevo === 'ingreso') abrirRevision(); else guardar() }} disabled={!validas.length} style={{ ...btn, background: AZUL, color: 'white', borderColor: AZUL, opacity: validas.length ? 1 : 0.5 }}>
              {nuevo === 'ingreso' ? (esJefe ? 'Revisar y guardar' : 'Guardar ingreso') : nuevo === 'pedido' ? 'Guardar pedido' : 'Guardar devolución'}
            </button>
          </div>
          {revisando && (
            <div style={{ position: 'fixed', inset: 0, background: 'rgba(2,40,71,.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '18px', zIndex: 50 }}
                 onClick={e => { if (e.target === e.currentTarget) setRevisando(false) }}>
              <div style={{ background: '#fff', borderRadius: '14px', padding: '18px 20px', maxWidth: '680px', width: '100%', maxHeight: '88vh', overflow: 'auto', boxShadow: '0 10px 40px rgba(2,40,71,.25)' }}>
                <div style={{ fontSize: '15px', fontWeight: 600 }}>Revisa los precios antes de guardar</div>
                <div style={{ fontSize: '12px', color: GRIS, marginBottom: '14px' }}>Cada balanceado trae el precio del catálogo. Cambia el plazo o el precio si hace falta.</div>
                {rev.map((r, i) => {
                  const catP = precioSacoCat(r.productoId, r.plazo)
                  const cambiado = catP == null || Math.abs(numDec(r.precio) - catP) > 0.0001
                  return (
                    <div key={i} style={{ padding: '11px 0', borderTop: i ? '0.5px solid #eef3f7' : 'none' }}>
                      <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr 1.1fr', gap: '10px', alignItems: 'center' }}>
                        <span style={{ fontWeight: 600, fontSize: '13px' }}>{nombre(r.productoId)} <span style={{ color: GRIS, fontWeight: 400 }}>· {miles(r.qSacos)} sacos</span></span>
                        <select value={r.plazo} onChange={e => setRevLinea(i, { plazo: Number(e.target.value), precio: fmtPre(precioSacoCat(r.productoId, Number(e.target.value))) })}
                          style={{ ...inp, padding: '6px 8px', fontSize: '12.5px' }}>
                          {[0, 30, 60, 90, 120].map(p => <option key={p} value={p}>{PLAZO_LBL[p]}</option>)}
                        </select>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', justifyContent: 'flex-end' }}>
                          <span style={{ fontSize: '12px', color: GRIS }}>$</span>
                          <CampoNumero maxDec={6} value={r.precio ?? ''} placeholder="precio" onChange={v => setRevLinea(i, { precio: v })}
                            style={{ ...inp, width: '96px', borderColor: '#9cc4e8' }} />
                          <span style={{ fontSize: '11px', color: GRIS }}>/saco</span>
                        </div>
                      </div>
                      <div style={{ fontSize: '11.5px', marginTop: '5px', textAlign: 'right' }}>
                        {catP == null ? <span style={{ color: '#BA7517' }}>sin precio en catálogo</span>
                          : !cambiado ? <span style={{ color: '#0f6e56' }}>= catálogo</span>
                          : <span style={{ color: '#9A6A00' }}>catálogo {dineroExacto(catP)} · solo para este ingreso</span>}
                      </div>
                    </div>
                  )
                })}
                <div style={{ display: 'flex', gap: '9px', justifyContent: 'flex-end', marginTop: '16px' }}>
                  <button onClick={() => setRevisando(false)} style={btn}>Volver</button>
                  <button onClick={guardar} style={{ ...btn, background: AZUL, color: 'white', borderColor: AZUL }}>Guardar ingreso</button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* LISTAS */}
      {modo === 'ingresos' ? (
        listaF.length === 0 ? (
          <Caja><div style={{ padding: '30px', textAlign: 'center', color: GRIS, fontSize: '13px' }}>{filtroProd ? 'No hay ingresos de ese balanceado en el rango.' : 'Todavía no hay ingresos. Cuando llegue balanceado, regístralo con su guía.'}</div></Caja>
        ) : (<>{listaF.map(g => {
          const solPend = solicitudes.find(s => s.registro_id === g.id)
          return (
          <div key={g.id} style={{ ...cajaS, padding: '15px 17px', marginBottom: '10px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontWeight: 500 }}>{corta(g.fecha)}</div>
                <div style={{ fontSize: '12px', color: GRIS }}>{g.numero_guia ? `Guía ${g.numero_guia}` : 'Sin guía'}{g.proveedor ? ` · ${g.proveedor}` : ''}</div>
                {autoria(g) && <div style={{ fontSize: '11px', color: '#9fb0bf', marginTop: '2px' }}>{autoria(g)}</div>}
              </div>
              <div style={{ display: 'flex', gap: '7px', alignItems: 'flex-start' }}>
                {solPend ? (
                  <span style={{ fontSize: '11px', fontWeight: 500, padding: '4px 11px', borderRadius: '20px', background: '#FAEEDA', color: AMBAR, height: 'fit-content' }}>Corrección pendiente</span>
                ) : editando === g.id ? null : esJefe ? (
                  <>
                    <button onClick={() => setEditando(g.id)} style={{ ...btn, padding: '6px 11px', fontSize: '12px' }}>Editar</button>
                    <button onClick={() => borrarJefe(g)} style={{ ...btn, padding: '6px 11px', fontSize: '12px', color: ROJO, borderColor: '#e7cccb' }}>Borrar</button>
                  </>
                ) : (
                  <button onClick={() => setEditando(g.id)} style={{ ...btn, padding: '6px 11px', fontSize: '12px' }}>Solicitar corrección</button>
                )}
              </div>
            </div>
            <div style={{ marginTop: '9px', borderTop: '0.5px solid #f1f6f9', paddingTop: '8px' }}>
              {(g.ingreso_balanceado_linea || []).map((l, i) => {
                const q = numDec(l.cantidad); const pu = Number(l.costo_unitario) || 0
                const sub = [esJefe && pu > 0 ? `${dinero(pu)}/saco` : '', l.plazo != null ? PLAZO_LBL[l.plazo] : ''].filter(Boolean).join(' · ')
                return (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', padding: '4px 0', alignItems: 'baseline', gap: '12px' }}>
                  <span>{nombre(l.producto_id)}</span>
                  <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>+{miles(q)} sacos
                    {sub && <span style={{ display: 'block', fontSize: '11px', color: GRIS }}>{sub}</span>}
                  </span>
                </div>
              )})}
            </div>
            {editando === g.id && (
              <EditorIngBal g={g} productos={productos} esJefe={esJefe} finca={finca} userId={userId}
                onHecho={async (msg) => { setEditando(null); await cargar(); onCambio && onCambio(); setAviso({ tipo: 'ok', texto: msg }) }}
                onCancelar={() => setEditando(null)} setAviso={setAviso} />
            )}
          </div>
          )
        })}
        {(() => {
          const porProd = {}
          listaF.forEach(g => (g.ingreso_balanceado_linea || []).forEach(l => {
            const k = l.producto_id
            if (!porProd[k]) porProd[k] = { n: 0, qty: 0, valor: 0 }
            porProd[k].n += 1
            porProd[k].qty += numDec(l.cantidad)
            porProd[k].valor += numDec(l.cantidad) * (Number(l.costo_unitario) || 0)
          }))
          const filas = Object.entries(porProd).sort((a, b) => b[1].n - a[1].n)
          if (!filas.length) return null
          const totalVal = filas.reduce((s, [, v]) => s + v.valor, 0)
          const gtc = esJefe ? '1fr 100px 120px 120px' : '1fr 110px 120px'
          const cab = { fontSize: '10px', color: '#9fb0bf', textTransform: 'uppercase', letterSpacing: '.02em', textAlign: 'center' }
          return (
            <div style={{ marginTop: '14px', background: '#fff', border: '0.5px solid ' + BORDE, borderRadius: '12px', padding: '14px 16px' }}>
              <div style={{ fontSize: '12px', color: GRIS, textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: '10px' }}>Resumen por balanceado</div>
              <div style={{ display: 'grid', gridTemplateColumns: gtc, gap: '12px', paddingBottom: '6px', borderBottom: '0.5px solid ' + BORDE }}>
                <span style={{ ...cab, textAlign: 'left' }}>Balanceado</span>
                <span style={cab}>Ingresos</span>
                <span style={{ ...cab, textAlign: 'right' }}>Cantidad</span>
                {esJefe && <span style={{ ...cab, textAlign: 'right' }}>Valor</span>}
              </div>
              {filas.map(([k, v]) => (
                <div key={k} style={{ display: 'grid', gridTemplateColumns: gtc, gap: '12px', padding: '7px 0', borderBottom: '0.5px solid #f1f6f9', fontSize: '13px', alignItems: 'baseline' }}>
                  <span>{nombre(k)}</span>
                  <span style={{ textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}><b>{v.n}</b></span>
                  <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: GRIS }}>{miles(Math.round(v.qty * 100) / 100)} sacos</span>
                  {esJefe && <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{dinero(v.valor)}</span>}
                </div>
              ))}
              {esJefe && (
                <div style={{ display: 'grid', gridTemplateColumns: gtc, gap: '12px', padding: '9px 0 0', fontSize: '13px', fontWeight: 700 }}>
                  <span>Total</span><span /><span />
                  <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{dinero(totalVal)}</span>
                </div>
              )}
            </div>
          )
        })()}
        </>)
      ) : modo === 'pedidos' ? (
        pedidos.length === 0 ? (
          <Caja><div style={{ padding: '30px', textAlign: 'center', color: GRIS, fontSize: '13px' }}>Todavía no hay pedidos. Un pedido no suma al saldo: solo sirve para seguir lo que pediste.</div></Caja>
        ) : pedidos.map(p => {
          const pend = pendientes[p.id] || []
          const todoLlego = pend.every(x => Number(x.pendiente) <= 0.0001)
          return (
          <div key={p.id} style={{ ...cajaS, padding: '15px 17px', marginBottom: '10px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontWeight: 500 }}>{corta(p.fecha)}</div>
                <div style={{ fontSize: '12px', color: GRIS }}>{p.proveedor || 'Sin proveedor'}{p.fecha_esperada ? ` · esperado ${corta(p.fecha_esperada)}` : ''}</div>
                {autoria(p) && <div style={{ fontSize: '11px', color: '#9fb0bf', marginTop: '2px' }}>{autoria(p)}</div>}
              </div>
              <span style={{ fontSize: '11px', fontWeight: 500, padding: '4px 11px', borderRadius: '20px', height: 'fit-content',
                             background: p.estado !== 'abierto' ? '#eef3f7' : todoLlego ? '#E1F5EE' : '#FAEEDA',
                             color: p.estado !== 'abierto' ? GRIS : todoLlego ? VERDE : AMBAR }}>
                {p.estado !== 'abierto' ? 'Cerrado' : todoLlego ? 'Llegó todo' : 'Abierto'}
              </span>
            </div>
            <div style={{ marginTop: '9px', borderTop: '0.5px solid #f1f6f9', paddingTop: '8px' }}>
              {(p.pedido_balanceado_linea || []).map((l, i) => {
                const seg = pend.find(x => x.producto_id === l.producto_id)
                const falta = seg ? Number(seg.pendiente) : Number(l.cantidad)
                return (
                  <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: '12px', alignItems: 'center', fontSize: '13px', padding: '3px 0' }}>
                    <span>{nombre(l.producto_id)}</span>
                    <span style={{ color: GRIS, fontVariantNumeric: 'tabular-nums' }}>{miles(numDec(l.cantidad))} sacos</span>
                    <span style={{ minWidth: '110px', textAlign: 'right', color: falta <= 0.0001 ? VERDE : AMBAR }}>{falta <= 0.0001 ? 'llegó todo' : `faltan ${miles(falta)}`}</span>
                  </div>
                )
              })}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '8px', flexWrap: 'wrap' }}>
              {p.estado === 'abierto' && (
                <button onClick={() => entregarPedido(p)} style={{ ...btn, padding: '6px 11px', fontSize: '12px', background: AZUL, color: 'white', borderColor: AZUL }}>Marcar entregado (sumar a bodega)</button>
              )}
              {p.estado === 'abierto' && (
                <button onClick={() => cerrarPedido(p.id)} style={{ ...btn, padding: '6px 11px', fontSize: '12px', color: GRIS }}>Cerrar sin sumar</button>
              )}
              <button onClick={() => borrarPedido(p)} style={{ ...btn, padding: '6px 11px', fontSize: '12px', color: ROJO, borderColor: '#e7cccb' }}>Borrar</button>
            </div>
          </div>
          )
        })
      ) : (
        devolucionesF.length === 0 ? (
          <Caja><div style={{ padding: '30px', textAlign: 'center', color: GRIS, fontSize: '13px' }}>{filtroProd ? 'No hay devoluciones de ese balanceado en el rango.' : 'Todavía no hay devoluciones. Una devolución a CostaMarket resta del saldo.'}</div></Caja>
        ) : devolucionesF.map(d => (
          <div key={d.id} style={{ ...cajaS, padding: '15px 17px', marginBottom: '10px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', alignItems: 'flex-start' }}>
              <div>
                <div style={{ fontWeight: 500 }}>{corta(d.fecha)}</div>
                <div style={{ fontSize: '13px', color: NAVY, marginTop: '3px' }}>{nombre(d.producto_id)}: <b style={{ fontWeight: 600 }}>−{miles(num(d.cantidad))}</b> sacos</div>
                {d.motivo && <div style={{ fontSize: '12px', color: GRIS, fontStyle: 'italic', marginTop: '2px' }}>{d.motivo}</div>}
                {autoria(d) && <div style={{ fontSize: '11px', color: '#9fb0bf', marginTop: '2px' }}>{autoria(d)}</div>}
              </div>
              {esJefe && editandoDev !== d.id && (
                <div style={{ display: 'flex', gap: '7px', flexWrap: 'wrap' }}>
                  <button onClick={() => setEditandoDev(d.id)} style={{ ...btn, padding: '6px 11px', fontSize: '12px' }}>Editar</button>
                  <button onClick={() => borrarDevolucion(d)} style={{ ...btn, padding: '6px 11px', fontSize: '12px', color: ROJO, borderColor: '#e7cccb' }}>Borrar</button>
                </div>
              )}
            </div>
            {esJefe && editandoDev === d.id && (
              <EditorDevBal
                d={d}
                onGuardado={(nueva) => {
                  setDevoluciones(prev => prev.map(x => x.id === d.id ? { ...x, ...nueva } : x))
                  setEditandoDev(null)
                  onCambio && onCambio()
                  setAviso({ tipo: 'ok', texto: 'Devolución actualizada.' })
                }}
                onCancelar={() => setEditandoDev(null)} setAviso={setAviso} />
            )}
          </div>
        ))
      )}
    </div>
  )
}

// Editor de una devolución de balanceado (jefe): corrige fecha, cantidad y motivo.
function EditorDevBal({ d, onGuardado, onCancelar, setAviso }) {
  const [fecha, setFecha] = useState(d.fecha)
  const [cantidad, setCantidad] = useState(String(d.cantidad))
  const [motivo, setMotivo] = useState(d.motivo || '')
  const [enviando, setEnviando] = useState(false)

  async function guardar() {
    if (!numDec(cantidad)) { setAviso({ tipo: 'error', texto: 'Pon una cantidad.' }); return }
    setEnviando(true)
    const { error } = await supabase.schema('produccion').from('devolucion_balanceado')
      .update({ fecha, cantidad: numDec(cantidad), motivo: motivo.trim() || null }).eq('id', d.id)
    setEnviando(false)
    if (error) { setAviso({ tipo: 'error', texto: 'No se pudo guardar. ' + error.message }); return }
    onGuardado({ fecha, cantidad: numDec(cantidad), motivo: motivo.trim() || null })
  }

  return (
    <div style={{ background: '#f6f9fb', borderRadius: '10px', padding: '14px', marginTop: '11px' }}>
      <div style={{ fontSize: '13px', fontWeight: 500, marginBottom: '10px' }}>Editar devolución</div>
      <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginBottom: '10px', alignItems: 'flex-end' }}>
        <Campo label="Fecha"><input type="date" value={fecha} max={hoyISO()} onChange={e => setFecha(e.target.value)} style={inp} /></Campo>
        <Campo label="Cantidad">
          <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
            <CampoNumero maxDec={2} value={cantidad} placeholder="Cantidad" onChange={setCantidad} style={{ ...inp, width: '110px' }} />
            <span style={{ fontSize: '13px', color: GRIS, minWidth: '42px' }}>sacos</span>
          </div>
        </Campo>
      </div>
      <Campo label="Motivo"><input value={motivo} placeholder="Opcional" onChange={e => setMotivo(e.target.value)} style={{ ...inp, width: '100%' }} /></Campo>
      <div style={{ display: 'flex', gap: '9px', justifyContent: 'flex-end', marginTop: '14px', flexWrap: 'wrap' }}>
        <button onClick={onCancelar} style={btn}>Cancelar</button>
        <button onClick={guardar} disabled={enviando} style={{ ...btn, background: AZUL, color: 'white', borderColor: AZUL, opacity: enviando ? 0.6 : 1 }}>{enviando ? 'Guardando...' : 'Guardar cambios'}</button>
      </div>
    </div>
  )
}

// Editor de un ingreso de balanceado: el jefe guarda directo, el bodeguero pide.
function EditorIngBal({ g, productos, esJefe, finca, userId, onHecho, onCancelar, setAviso }) {
  const [fecha, setFecha] = useState(g.fecha)
  const [guia, setGuia] = useState(g.numero_guia || '')
  const [prov, setProv] = useState(g.proveedor || '')
  const [lineas, setLineas] = useState((g.ingreso_balanceado_linea || []).map(l => ({ productoId: l.producto_id, cantidad: String(l.cantidad), precio: l.costo_unitario != null ? String(l.costo_unitario) : '' })))
  const [motivo, setMotivo] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [plazo, setPlazo] = useState(() => { const p = (g.ingreso_balanceado_linea || [])[0]?.plazo; return p != null ? Number(p) : 0 })
  const [precioCat, setPrecioCat] = useState({})
  const setLinea = (i, c, v) => setLineas(ls => ls.map((l, j) => j === i ? { ...l, [c]: v } : l))
  const validas = lineas.filter(l => l.productoId && numDec(l.cantidad))
  const precioSacoCat = (pid, pz) => { const m = precioCat[pid]; return m ? (m[pz] != null ? m[pz] : (m[0] != null ? m[0] : null)) : null }
  const fmtPre = n => (n != null ? String(n) : '')
  useEffect(() => {
    if (!esJefe) return
    let vivo = true
    ;(async () => {
      const { data: pr } = await supabase.schema('produccion').from('precio_producto')
        .select('producto_id, plazo, precio_saco').eq('finca_id', finca.id).is('vigente_hasta', null)
      if (!vivo) return
      const cat = {}; (pr || []).forEach(x => { (cat[x.producto_id] = cat[x.producto_id] || {})[Number(x.plazo)] = Number(x.precio_saco) })
      setPrecioCat(cat)
    })()
    return () => { vivo = false }
  }, [finca.id, esJefe])

  async function guardarJefe() {
    if (!validas.length) { setAviso({ tipo: 'error', texto: 'Deja al menos una línea.' }); return }
    setEnviando(true)
    const { error } = await supabase.schema('produccion').from('ingreso_balanceado')
      .update({ fecha, numero_guia: guia || null, proveedor: prov || null }).eq('id', g.id)
    if (error) { setEnviando(false); setAviso({ tipo: 'error', texto: error.message }); return }
    await supabase.schema('produccion').from('ingreso_balanceado_linea').delete().eq('ingreso_id', g.id)
    const { error: e2 } = await supabase.schema('produccion').from('ingreso_balanceado_linea')
      .insert(validas.map(l => {
        const fila = { ingreso_id: g.id, producto_id: l.productoId, cantidad: numDec(l.cantidad), plazo }
        const pu = numDec(l.precio)
        if (pu > 0) fila.costo_unitario = pu
        return fila
      }))
    setEnviando(false)
    if (e2) { setAviso({ tipo: 'error', texto: e2.message }); return }
    onHecho('Ingreso actualizado.')
  }
  async function enviarSolicitud(borrar) {
    if (!motivo.trim()) { setAviso({ tipo: 'error', texto: 'Escribe el motivo de la corrección.' }); return }
    if (!borrar && !validas.length) { setAviso({ tipo: 'error', texto: 'Deja al menos una línea.' }); return }
    setEnviando(true)
    const anterior = { fecha: g.fecha, numero_guia: g.numero_guia, proveedor: g.proveedor,
      lineas: (g.ingreso_balanceado_linea || []).map(l => ({ producto_id: l.producto_id, cantidad: Number(l.cantidad) })) }
    const propuesto = borrar ? { borrar: true }
      : { borrar: false, fecha, numero_guia: guia || null, proveedor: prov || null,
          lineas: validas.map(l => ({ producto_id: l.productoId, cantidad: numDec(l.cantidad) })) }
    const { error } = await supabase.schema('produccion').from('solicitud_correccion').insert({
      finca_id: finca.id, tabla: 'ingreso_balanceado', registro_id: g.id,
      valor_anterior: anterior, valor_propuesto: propuesto, motivo: motivo.trim(), solicitado_por: userId })
    setEnviando(false)
    if (error) { setAviso({ tipo: 'error', texto: 'No se pudo enviar. ' + error.message }); return }
    onHecho(borrar ? 'Solicitud de borrado enviada.' : 'Solicitud enviada. El jefe la revisará.')
  }

  return (
    <div style={{ background: '#f6f9fb', borderRadius: '10px', padding: '14px', marginTop: '11px' }}>
      <div style={{ fontSize: '13px', fontWeight: 500, marginBottom: '10px' }}>{esJefe ? 'Editar ingreso' : 'Proponer corrección'}</div>
      <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginBottom: '10px' }}>
        <Campo label="Fecha"><input type="date" value={fecha} max={hoyISO()} onChange={e => setFecha(e.target.value)} style={inp} /></Campo>
        <Campo label="Número de guía"><input value={guia} placeholder="Opcional" onChange={e => setGuia(e.target.value)} style={inp} /></Campo>
        <Campo label="Proveedor"><input value={prov} placeholder="Opcional" onChange={e => setProv(e.target.value)} style={inp} /></Campo>
      </div>
      {esJefe && (
        <div style={{ marginBottom: '12px' }}>
          <div style={{ fontSize: '12px', color: GRIS, marginBottom: '6px' }}>Plazo de pago</div>
          <Seg valor={plazo}
               onCambio={pz => { setPlazo(pz); setLineas(ls => ls.map(l => l.productoId ? { ...l, precio: fmtPre(precioSacoCat(l.productoId, pz)) } : l)) }}
               opciones={[0, 30, 60, 90, 120].map(p => [p, PLAZO_LBL[p]])} />
        </div>
      )}
      <div style={{ fontSize: '12px', color: GRIS, marginBottom: '7px' }}>Balanceados (en sacos)</div>
      {lineas.map((l, i) => (
        <div key={i} style={{ display: 'flex', gap: '8px', marginBottom: '7px', alignItems: 'center', flexWrap: 'wrap' }}>
          <select value={l.productoId} onChange={e => { const v = e.target.value; setLinea(i, 'productoId', v); if (esJefe) setLinea(i, 'precio', fmtPre(precioSacoCat(v, plazo))) }} style={{ ...inp, flex: 1, minWidth: '170px' }}>
            <option value="">Elegir balanceado</option>
            {productos.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
          </select>
          <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
            <CampoNumero maxDec={2} value={l.cantidad} placeholder="Cantidad" onChange={v => setLinea(i, 'cantidad', v)} style={{ ...inp, width: '100px' }} />
            <span style={{ fontSize: '13px', color: GRIS, minWidth: '42px' }}>sacos</span>
          </div>
          {esJefe && l.productoId && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }} title="Precio del catálogo según el plazo. Puedes cambiarlo solo para este ingreso.">
              <span style={{ fontSize: '12px', color: GRIS }}>$</span>
              <CampoNumero maxDec={6} value={l.precio ?? ''} placeholder="precio" onChange={v => setLinea(i, 'precio', v)} style={{ ...inp, width: '100px', borderColor: '#9cc4e8' }} />
              <span style={{ fontSize: '11px', color: GRIS }}>/saco</span>
            </div>
          )}
          {lineas.length > 1 && <button onClick={() => setLineas(ls => ls.filter((_, j) => j !== i))} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#c3d0db', fontSize: '18px' }}>×</button>}
        </div>
      ))}
      <button onClick={() => setLineas(ls => [...ls, { productoId: '', cantidad: '' }])} style={{ border: 'none', background: 'none', cursor: 'pointer', fontFamily: 'inherit', fontSize: '13px', color: AZUL }}>+ Otra línea</button>
      {!esJefe && (
        <div style={{ marginTop: '10px' }}>
          <Campo label="Motivo de la corrección"><input value={motivo} placeholder="Por qué se corrige — lo verá el jefe" onChange={e => setMotivo(e.target.value)} style={{ ...inp, width: '100%' }} /></Campo>
        </div>
      )}
      <div style={{ display: 'flex', gap: '9px', justifyContent: 'flex-end', marginTop: '14px', flexWrap: 'wrap' }}>
        <button onClick={onCancelar} style={btn}>Cancelar</button>
        {esJefe ? (
          <button onClick={guardarJefe} disabled={enviando} style={{ ...btn, background: AZUL, color: 'white', borderColor: AZUL, opacity: enviando ? 0.6 : 1 }}>{enviando ? 'Guardando...' : 'Guardar cambios'}</button>
        ) : (
          <>
            <button onClick={() => enviarSolicitud(true)} style={{ ...btn, color: ROJO, borderColor: '#e7cccb' }}>Solicitar borrado</button>
            <button onClick={() => enviarSolicitud(false)} disabled={enviando} style={{ ...btn, background: AZUL, color: 'white', borderColor: AZUL, opacity: enviando ? 0.6 : 1 }}>{enviando ? 'Enviando...' : 'Enviar solicitud'}</button>
          </>
        )}
      </div>
    </div>
  )
}

function limpio(n) { const v = Number(n); if (!isFinite(v)) return '—'; const s = v.toFixed(2).replace(/\.?0+$/, ''); return s === '' || s === '-' ? '0' : s }
function Chip({ children, on, pequeno, onClick }) {
  return <button onClick={onClick} style={{ padding: pequeno ? '7px 12px' : '8px 15px', borderRadius: '20px',
    fontFamily: 'inherit', fontSize: '13px', cursor: 'pointer', border: '0.5px solid ' + (on ? '#9cc4e8' : BORDE),
    background: on ? '#E6F1FB' : 'white', color: on ? AZUL : NAVY, fontWeight: on ? 500 : 400 }}>{children}</button>
}
function Kpi({ k, v, alerta }) {
  return <div style={{ background: '#fbfcfe', border: '1px solid ' + (alerta ? '#e8d5b0' : BORDE), borderRadius: '14px', padding: '15px 18px', minWidth: '190px' }}>
    <div style={{ fontSize: '11.5px', color: GRIS, textTransform: 'uppercase', letterSpacing: '.04em' }}>{k}</div>
    <div style={{ fontSize: '23px', fontWeight: 700, marginTop: '5px', letterSpacing: '-.01em', color: alerta ? AMBAR : NAVY }}>{v}</div>
  </div>
}
function Nota({ children, color, bg }) { return <div style={{ background: bg, color, borderRadius: '10px', padding: '12px 14px', fontSize: '13px', marginTop: '12px', lineHeight: 1.6 }}>{children}</div> }
function Caja({ children }) { return <div style={cajaS}>{children}</div> }
const cajaS = { background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '12px', overflow: 'auto', maxHeight: '68vh' }
function Campo({ label, children }) { return <div><div style={{ fontSize: '12px', color: GRIS, marginBottom: '5px' }}>{label}</div>{children}</div> }
function Encabezado({ cols, gtc, centrar }) {
  return <div style={{ display: 'grid', gridTemplateColumns: gtc, gap: '10px', padding: '12px 14px', fontSize: '11px', fontWeight: 500, letterSpacing: '.02em', textTransform: 'uppercase', color: GRIS, background: '#f6f9fb', borderBottom: '0.5px solid ' + BORDE, position: 'sticky', top: 0, zIndex: 3 }}>
    {cols.map((c, i) => <span key={i} style={{ textAlign: i === 0 ? 'left' : (centrar ? 'center' : 'right') }}>{c}</span>)}
  </div>
}
function Fila({ children, gtc }) {
  return <div style={{ display: 'grid', gridTemplateColumns: gtc, gap: '10px', alignItems: 'center', borderBottom: '0.5px solid #f1f6f9' }}>{children}</div>
}
function Cel({ children, der, centro, gris, fuerte, color }) {
  return <div style={{ padding: '10px 12px', fontSize: '13px', textAlign: centro ? 'center' : der ? 'right' : 'left', color: color || (gris ? GRIS : NAVY), fontWeight: fuerte ? 500 : 400, fontVariantNumeric: (der || centro) ? 'tabular-nums' : 'normal' }}>{children}</div>
}
const badgeIni = { display: 'block', fontSize: '9.5px', fontWeight: 400, color: '#9fb0bf', marginTop: '2px', letterSpacing: '.01em' }
const inp = { padding: '8px 11px', fontSize: '13px', fontFamily: 'inherit', border: '0.5px solid ' + BORDE, borderRadius: '9px', boxSizing: 'border-box', background: 'white' }
const btn = { padding: '9px 15px', fontSize: '13px', fontFamily: 'inherit', fontWeight: 500, border: '0.5px solid ' + BORDE, borderRadius: '9px', background: 'white', color: NAVY, cursor: 'pointer' }
const btnLink = { background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontFamily: 'inherit', fontSize: '13px', color: AZUL, fontWeight: 500 }

// Modal "Dar de baja": registra una pérdida (robo/merma/daño) como un ajuste
// NEGATIVO en ajuste_balanceado (baja el saldo) y muestra el $ perdido FIFO.
function ModalBajaBal({ finca, productos, precioFifoDe, onCerrar, onHecho }) {
  const [filas, setFilas] = useState([{ prod: '', cant: '' }])
  const [motivo, setMotivo] = useState('Robo')
  const [motivoOtro, setMotivoOtro] = useState('')
  const [fecha, setFecha] = useState(hoyISO())
  const [guardando, setGuardando] = useState(false)
  const [err, setErr] = useState('')
  const prodDe = id => productos.find(x => x.producto_id === id)
  const setFila = (i, patch) => setFilas(fs => fs.map((f, k) => k === i ? { ...f, ...patch } : f))
  const addFila = () => setFilas(fs => [...fs, { prod: '', cant: '' }])
  const rmFila = i => setFilas(fs => fs.length > 1 ? fs.filter((_, k) => k !== i) : fs)
  const perdidaDe = f => { const n = numDec(f.cant); return (f.prod && n > 0) ? n * precioFifoDe(f.prod) : 0 }
  const total = filas.reduce((t, f) => t + perdidaDe(f), 0)
  async function guardar() {
    setErr('')
    const validas = filas.filter(f => f.prod && numDec(f.cant) > 0)
    if (!validas.length) { setErr('Agrega al menos un producto con cantidad.'); return }
    for (const f of validas) {
      const p = prodDe(f.prod), n = numDec(f.cant)
      if (p && n > Number(p.saldo) + 0.001) { setErr(`${p.producto}: solo hay ${miles(p.saldo)} sacos.`); return }
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) { setErr('Pon la fecha.'); return }
    const motivoFinal = motivo === 'Otro' ? motivoOtro.trim() : motivo
    if (motivo === 'Otro' && !motivoFinal) { setErr('Escribe el motivo.'); return }
    setGuardando(true)
    const rows = validas.map(f => ({ finca_id: finca.id, fecha, producto_id: f.prod, cantidad: -numDec(f.cant), motivo: motivoFinal, precio_unitario: precioFifoDe(f.prod) }))
    const { error } = await supabase.schema('produccion').from('ajuste_balanceado').insert(rows)
    setGuardando(false)
    if (error) { setErr(error.message); return }
    onHecho(`Baja: ${rows.length} ${rows.length === 1 ? 'producto' : 'productos'} · ${motivoFinal} · ${dinero(total)}`)
  }
  const lbl = { fontSize: '12px', color: GRIS, marginBottom: '4px', display: 'block' }
  return (
    <div onClick={onCerrar} style={{ position: 'fixed', inset: 0, background: 'rgba(2,40,71,.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60, padding: '16px' }}>
      <div onClick={e => e.stopPropagation()} style={{ background: 'white', borderRadius: '14px', padding: '20px 22px', width: '560px', maxWidth: '100%', maxHeight: '90vh', overflow: 'auto', boxShadow: '0 20px 50px rgba(2,40,71,.28)' }}>
        <div style={{ fontSize: '16px', fontWeight: 600, color: NAVY }}>Dar de baja</div>
        <div style={{ fontSize: '12px', color: GRIS, margin: '3px 0 16px' }}>Registra una pérdida (robo, merma, daño) de uno o varios productos. Baja el saldo y se costea FIFO.</div>

        <div style={{ display: 'flex', gap: '12px', marginBottom: '14px' }}>
          <div style={{ flex: 1 }}>
            <label style={lbl}>Motivo</label>
            <select value={motivo} onChange={e => setMotivo(e.target.value)} style={{ ...inp, width: '100%' }}>
              {MOTIVOS_DESCUADRE.filter(m => m !== 'Error de registro').map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
          <div style={{ flex: 1 }}>
            <label style={lbl}>Fecha</label>
            <input type="date" value={fecha} max={hoyISO()} onChange={e => setFecha(e.target.value)} style={{ ...inp, width: '100%' }} />
          </div>
        </div>

        {motivo === 'Otro' && (
          <div style={{ marginBottom: '14px' }}>
            <label style={lbl}>¿Cuál es el motivo?</label>
            <input autoFocus value={motivoOtro} onChange={e => setMotivoOtro(e.target.value)} placeholder="Escribe el motivo de la baja" style={{ ...inp, width: '100%' }} />
          </div>
        )}

        <label style={lbl}>Productos</label>
        {filas.map((f, i) => {
          const usados = new Set(filas.map((x, k) => k !== i ? x.prod : null).filter(Boolean))
          const per = perdidaDe(f)
          return (
            <div key={i} style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '8px' }}>
              <select value={f.prod} onChange={e => setFila(i, { prod: e.target.value })} style={{ ...inp, flex: 2, minWidth: 0 }}>
                <option value="">Elegir producto…</option>
                {productos.filter(x => !usados.has(x.producto_id)).map(x => <option key={x.producto_id} value={x.producto_id}>{x.producto} ({miles(x.saldo)})</option>)}
              </select>
              <CampoNumero maxDec={2} value={f.cant} onChange={v => setFila(i, { cant: v })} placeholder="sacos" style={{ ...inp, width: '90px', textAlign: 'right' }} />
              <span style={{ width: '92px', textAlign: 'right', fontSize: '12.5px', color: per > 0 ? ROJO : '#c3d0db', fontVariantNumeric: 'tabular-nums' }}>{per > 0 ? dinero(per) : '—'}</span>
              <button onClick={() => rmFila(i)} disabled={filas.length === 1} style={{ ...btnLink, color: filas.length === 1 ? '#c3d0db' : ROJO, fontSize: '16px', width: '20px' }}>✕</button>
            </div>
          )
        })}
        <button onClick={addFila} style={{ ...btnLink, fontSize: '12.5px', marginTop: '2px' }}>+ Agregar otro producto</button>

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
