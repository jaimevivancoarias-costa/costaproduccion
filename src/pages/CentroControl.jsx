import { useState, useEffect, useMemo, Fragment } from 'react'
import { supabase } from '../lib/supabase'
import { hoyISO, sumarDias, MESES, lunesDe } from '../lib/fechas'
import { accionDe, resumenFinca, accionPrincipal, bandeja, fcaPorFinca, ACCIONES } from '../lib/centroControl'
import { plataPiscina, precioOptsDe, frasePlata, DIAS_RIESGO } from '../lib/ccPlata'
import { puntosSemanales } from '../lib/ccSerie'
import { aplicarFiltros, filaPiscina, miercolesPorCiclo, crecimientosPorCiclo, movimientosPorCiclo, larvaViva, mesDe, sumaPorCiclo } from '../lib/ccResumen'
import { traerTodo } from '../lib/traerTodo'
import { useAuth } from '../context/AuthContext'
import { NAVY, AZUL, GRIS, VERDE, AMBAR, ROJO, BORDE, num1, num2, pct0, signo, flecha, fcaTono, desTono, card, enlace, Pill, dinero } from '../components/ccUi'
import Filtros, { FILTROS_VACIOS } from '../components/ccFiltros'
import TablaPiscinas from '../components/ccTablaPiscinas'
import GraficaResumen from '../components/ccGrafica'
import CentroControlFinca from './CentroControlFinca'
import { metaFinca, prefsCosto, haDiaCuadro } from '../lib/ajustesFinca'

// Resumen de producción (antes "Centro de control"). Todas las fincas que el usuario ve.
// Arriba: filtros (chips) y 4 tarjetas de alerta. Abajo: cómo va cada finca; la flechita
// despliega sus piscinas como resumen de Estimación y el doble clic abre la Estimación.
// También hay una vista con todas las piscinas juntas. Los cálculos viven en la base
// (fn_cc_piscinas / fn_cc_plata / fn_cc_extra / fn_cc_fca_cerrados).

const ALERTAS = [
  { id: 'cosechar', txt: 'Cosechar pronto', col: VERDE, bg: 'white', borde: BORDE, de: p => accionDe(p) === 'cosechar' },
  { id: 'atrasadas', txt: 'Atrasadas', col: ROJO, bg: '#FCEBEB', borde: '#f2c9c9', de: p => p.estado === 'rojo' },
  { id: 'empeorando', txt: 'Empeorando', col: AMBAR, bg: 'white', borde: BORDE, de: p => p.estado !== 'gris' && p.tendencia === 'empeora' },
  { id: 'sindatos', txt: 'Sin datos', col: GRIS, bg: 'white', borde: BORDE, de: p => ['muestrear', 'datos'].includes(accionDe(p)) },
]
const SUB = {
  cosechar: 'cerca de la meta',
  atrasadas: null,   // se arma con la plata en riesgo
  empeorando: 'crecen menos que antes',
  sindatos: 'falta muestreo o revisar',
}

// Detalle corto de una piscina en la lista de una alerta.
function detalleDe(p) {
  const vs = p.desv_g != null ? `${signo(p.desv_g)} g vs curva (${pct0(p.desv_pct)})` : null
  return p.peso != null
    ? [`${num1(p.peso)} g`, `día ${p.dias}`, vs, p.desemp != null && `crece al ${pct0(p.desemp)}`].filter(Boolean).join(' · ')
    : p.motivo
}

export default function CentroControl({ onAbrirFinca }) {
  const { sinCuadro } = useAuth()
  const [pisc, setPisc] = useState(null)
  const [ciclos, setCiclos] = useState([])
  const [plataRaw, setPlataRaw] = useState([])
  const [extraRaw, setExtraRaw] = useState([])
  const [precioOpts, setPrecioOpts] = useState({})
  const [cuadro, setCuadro] = useState([])
  const [error, setError] = useState(null)
  const [hora, setHora] = useState(null)
  const [f, setF] = useState(FILTROS_VACIOS)
  const [fechaVer, setFechaVer] = useState(null)     // null = hoy; si no, el resumen como estaba ese día
  const [modo, setModo] = useState('finca')          // 'finca' | 'todas' | 'grafica'
  const [alerta, setAlerta] = useState('atrasadas')
  const [abiertas, setAbiertas] = useState({})        // fincas desplegadas
  // Navegación interna: resumen → finca → piscina (se conserva al cambiar de pestaña).
  const [mieDe, setMieDe] = useState({})
  const [serieRaw, setSerieRaw] = useState({ pesos: [], teo: [] })   // para la gráfica en el tiempo
  const [crecDe, setCrecDe] = useState({})   // índices de crecimiento (ISP) por ciclo
  const [movDe, setMovDe] = useState({ mov: {}, origen: {} })
  const [vista, setVista] = useState({ finca: null, ciclo: null })
  // Recarga sin pantalla de carga cuando otra sección guarda algo que se ve aquí
  // (tolvas, meta, precios en Estimación): la pestaña queda abierta y si no, mostraba datos viejos.
  const [recarga, setRecarga] = useState(0)
  useEffect(() => {
    const fn = () => setRecarga(n => n + 1)
    window.addEventListener('produccion-datos-cambiaron', fn)
    return () => window.removeEventListener('produccion-datos-cambiaron', fn)
  }, [])

  useEffect(() => {
    let vivo = true
    ;(async () => {
      const db = supabase.schema('produccion')
      const hoyV = fechaVer || hoyISO()
      const [a, b, c, x, sem, pc, par, cq, mf, mi] = await Promise.all([
        db.rpc('fn_cc_piscinas_al', { p_finca: null, p_fecha: hoyV }),
        db.rpc('fn_cc_fca_cerrados', { p_finca: null, p_desde: sumarDias(hoyISO(), -180) }),
        db.rpc('fn_cc_plata_al', { p_finca: null, p_fecha: hoyV }),
        db.rpc('fn_cc_extra_al', { p_finca: null, p_fecha: hoyV }),
        // Alimento de los 14 días hasta ayer (hoy no cuenta), igual que Estimación.
        traerTodo(() => db.from('alimentacion').select('ciclo_id, fecha, libras').eq('sin_alimentacion', false)
          .gte('fecha', sumarDias(hoyV, -14)).lte('fecha', sumarDias(hoyV, -1)).order('id')),
        db.from('precio_camaron').select('tipo, orden, precio').order('orden'),
        db.from('parametro').select('clave, valor').in('clave', ['rend_entero', 'rend_cola', 'cv_talla']),
        db.from('cuadro_mes').select('finca_id, anio, mes, hadia_total, hadia_real'),
        db.from('meta_finca').select('finca_id, meta_g'),
        // Pesos recientes, para la columna del miércoles.
        traerTodo(() => db.from('muestreo').select('ciclo_id, piscina_id, fecha, peso_gramos')
          .gte('fecha', sumarDias(hoyV, -10)).lte('fecha', hoyV).order('id')),
      ])
      if (!vivo) return
      if (a.error) { setError(a.error.message); setPisc([]); return }
      // Meta de cosecha de cada finca = la que se escribe en Estimación.
      const metas = Object.fromEntries((mf.data || []).map(r => [r.finca_id, r.meta_g]))
      setPisc((a.data || []).map(p => ({ ...p, meta: metaFinca(p.finca_id, p.finca, metas) })))
      setCuadro(cq.data || [])
      setMieDe(miercolesPorCiclo(mi.data, a.data))
      // De dónde vino cada piscina y lo que salió de ella (para el detalle).
      const ids = (a.data || []).map(p => p.ciclo_id)
      const pids = [...new Set((a.data || []).map(p => p.piscina_id))]
      const desdeTeo = (a.data || []).map(p => p.entrada).filter(Boolean).sort()[0] || '2026-01-01'
      const [en, sa, ci, ser, teo] = ids.length ? await Promise.all([
        db.from('evento_destino').select('ciclo_destino_id, cantidad, evento:evento_id (tipo, fecha, gramaje, ciclo:ciclo_id (piscina:piscina_origen_id (nombre)))').in('ciclo_destino_id', ids),
        db.from('evento').select('ciclo_id, tipo, fecha, libras, destinos:evento_destino (cantidad, ciclo:ciclo_destino_id (piscina:piscina_origen_id (nombre)))').in('ciclo_id', ids).in('tipo', ['transferencia', 'raleo']),
        db.from('ciclo').select('id, fecha_siembra, laboratorio:laboratorio_id (nombre)').in('id', ids),
        // Todos los pesos de estos cultivos, para los índices de crecimiento (domingo a domingo).
        traerTodo(() => db.from('muestreo').select('ciclo_id, piscina_id, fecha, peso_gramos').in('ciclo_id', ids).order('id')),
        traerTodo(() => db.from('gramaje_teorico').select('piscina_id, fecha, peso_teorico').in('piscina_id', pids).gte('fecha', desdeTeo).order('fecha')),
      ]) : [{}, {}, {}, {}, {}]
      if (!vivo) return
      // Si se mira un día pasado, solo cuenta lo que ya existía ese día.
      const hasta = f => !fechaVer || !f || f <= fechaVer
      const serV = (ser.data || []).filter(m => hasta(m.fecha)), teoV = (teo.data || []).filter(m => hasta(m.fecha))
      const enV = (en.data || []).filter(d => hasta(d.evento?.fecha)), saV = (sa.data || []).filter(e => hasta(e.fecha))
      setCrecDe(crecimientosPorCiclo(serV, a.data))
      setSerieRaw({ pesos: serV, teo: teoV })
      setMovDe({
        mov: movimientosPorCiclo(enV, saV),
        origen: Object.fromEntries((ci.data || []).map(c => [c.id, { siembra: c.fecha_siembra, lab: c.laboratorio?.nombre || null }])),
      })
      setCiclos(b.data || [])
      setPlataRaw(c.data || [])
      // Si esa lectura falla se muestra "—", no un número calculado de otra forma.
      const semana = sumaPorCiclo((sem.data || []).filter(r => r.fecha >= sumarDias(hoyV, -7)))
      const dos = sumaPorCiclo(sem.data)   // las dos semanas: para las tolvas
      setExtraRaw((x.data || []).map(r => ({ ...r, cons7_lb: sem.error ? null : semana[r.ciclo_id] || 0, cons14h_lb: sem.error ? null : dos[r.ciclo_id] || 0 })))
      setPrecioOpts(precioOptsDe(pc.data, par.data))
      setHora(new Date())
    })()
    return () => { vivo = false }
  }, [recarga, fechaVer])

  const dDe = useMemo(() => {
    const m = {}, peso = Object.fromEntries((pisc || []).map(p => [p.ciclo_id, p.fecha_peso]))
    for (const d of plataRaw) m[d.ciclo_id] = { ...d, larva: larvaViva(d.larva, movDe.mov[d.ciclo_id]?.salio, peso[d.ciclo_id]) }
    return m
  }, [plataRaw, pisc, movDe])
  const xDe = useMemo(() => { const m = {}; for (const x of extraRaw) m[x.ciclo_id] = x; return m }, [extraRaw])
  const fca = useMemo(() => fcaPorFinca(ciclos), [ciclos])
  // Plata por piscina (biomasa por consumo + precios + ha·día REAL), clave = ciclo_id.
  const plata = useMemo(() => {
    const out = {}, hoy = fechaVer || hoyISO(), hd = {}
    // ha·día por finca, igual que Estimación (Cuadro del mes o promedio de meses, real/total).
    const deFinca = fid => hd[fid] !== undefined ? hd[fid] : (hd[fid] = haDiaCuadro(cuadro.filter(r => r.finca_id === fid), prefsCosto(fid)))
    for (const p of (pisc || [])) { const r = plataPiscina({ p, d: dDe[p.ciclo_id], nombreFinca: p.finca, precioOpts, hoy, haDiaCuadro: deFinca(p.finca_id) }); if (r) out[p.ciclo_id] = r }
    return out
  }, [pisc, dDe, precioOpts, cuadro, fechaVer])
  // Fila resumen de Estimación por piscina.
  const filaDe = useMemo(() => {
    const out = {}
    for (const p of (pisc || [])) out[p.ciclo_id] = filaPiscina({ p, d: dDe[p.ciclo_id], x: xDe[p.ciclo_id], pl: plata[p.ciclo_id], mie: mieDe[p.ciclo_id], mov: movDe.mov[p.ciclo_id], origen: movDe.origen[p.ciclo_id] })
    return out
  }, [pisc, dDe, xDe, plata, mieDe, movDe])

  // Opciones de los filtros (salen de los datos).
  const opciones = useMemo(() => {
    const ps = pisc || []
    const meses = [...new Set(ps.map(p => mesDe(p.entrada)).filter(Boolean))].sort().reverse()
    const alimentos = [...new Set(extraRaw.map(x => x.producto).filter(Boolean))].sort()
    const zonas = [...new Set(extraRaw.map(x => x.zona).filter(Boolean))].sort()
    const fincas = [...new Map(ps.map(p => [p.finca_id, { id: p.finca_id, nombre: p.finca }])).values()].sort((a, b) => a.nombre.localeCompare(b.nombre))
    return { meses, alimentos, zonas, fincas }
  }, [pisc, extraRaw])
  const nombres = useMemo(() => ({
    mes: Object.fromEntries(opciones.meses.map(m => [m, `${MESES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`])),
    finca: Object.fromEntries(opciones.fincas.map(x => [x.id, x.nombre])),
  }), [opciones])

  const puntosGraf = useMemo(() => puntosSemanales(serieRaw.pesos, serieRaw.teo, pisc), [serieRaw, pisc])
  const visibles = useMemo(() => aplicarFiltros(pisc, f, xDe), [pisc, f, xDe])
  const porFinca = useMemo(() => {
    const m = new Map()
    for (const p of visibles) {
      if (!m.has(p.finca_id)) m.set(p.finca_id, { id: p.finca_id, nombre: p.finca, ps: [] })
      m.get(p.finca_id).ps.push(p)
    }
    return [...m.values()].map(x => ({ ...x, r: resumenFinca(x.ps) })).sort((a, b) => a.nombre.localeCompare(b.nombre))
  }, [visibles])

  if (pisc == null) return <div style={{ padding: '2rem 1.5rem', color: GRIS, fontSize: '13px' }}>Cargando el resumen de producción…</div>

  const marco = { padding: '1.4rem 1.5rem', background: '#eef2f6', minHeight: 'calc(100vh - 56px)' }
  const irGrupo = () => setVista({ finca: null, ciclo: null })
  const irFinca = fid => setVista({ finca: fid, ciclo: null })
  const irPiscina = p => setVista({ finca: p.finca_id, ciclo: p.ciclo_id })
  const irEstimacion = p => onAbrirFinca && onAbrirFinca(p.finca_id, p.ciclo_id)

  // Pantalla de finca (con la piscina elegida si se llegó desde una piscina).
  const fSel = vista.finca && (() => { const ps = pisc.filter(p => p.finca_id === vista.finca); return ps.length ? { id: vista.finca, nombre: ps[0].finca, ps, r: resumenFinca(ps) } : null })()
  if (fSel) return (
    <div style={marco}>
      <CentroControlFinca finca={fSel} fca={fca[fSel.id]} plata={plata} filas={fSel.ps.map(p => ({ p, f: filaDe[p.ciclo_id] || {} }))} ciclo={vista.ciclo}
        onVolver={irGrupo} onEstimacion={ciclo => onAbrirFinca && onAbrirFinca(fSel.id, ciclo || undefined)} />
    </div>
  )

  // Tarjetas de alerta (sobre lo filtrado).
  const grupos = Object.fromEntries(ALERTAS.map(a => [a.id, visibles.filter(a.de)]))
  const riesgo = visibles.reduce((t, p) => t + (plata[p.ciclo_id]?.riesgo || 0), 0)
  const listaAlerta = alerta ? bandeja(grupos[alerta]).map(x => x.p).concat(grupos[alerta].filter(p => !accionDe(p))) : []
  const filasDe = ps => ps.map(p => ({ p, f: filaDe[p.ciclo_id] || {} }))

  const th = { padding: '8px', fontWeight: 500, fontSize: '11.5px', color: GRIS, textAlign: 'center', whiteSpace: 'nowrap' }
  const td = { padding: '11px 8px', fontSize: '13px', textAlign: 'center', borderTop: '0.5px solid #eef3f7' }

  return (
    <div style={marco}>
      {/* Encabezado + cambio de vista */}
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', marginBottom: '10px' }}>
        <div>
          <h2 style={{ fontSize: '19px', fontWeight: 500, margin: '0 0 2px', color: NAVY }}>Resumen de producción</h2>
          <p style={{ fontSize: '12.5px', color: GRIS, margin: 0 }}>
            {opciones.fincas.length} fincas · {pisc.length} piscinas en engorde{fechaVer ? ` · como estaba el ${fechaVer.slice(8, 10)}/${fechaVer.slice(5, 7)}/${fechaVer.slice(0, 4)}` : hora ? ` · actualizado ${hora.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' })}` : ''}
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginTop: '8px' }}>
            <span style={{ fontSize: '12px', color: GRIS }}>Ver el resumen de:</span>
            {/* Cada botón va al domingo de esa semana, igual que en Estimación. */}
            {[['Hoy', 0], ['Hace 1 semana', 1], ['Hace 2 semanas', 2], ['Hace 3 semanas', 3]].map(([t, n]) => [t, n ? sumarDias(lunesDe(hoyISO()), 6 - 7 * n) : null]).map(([t, v]) => (
              <button key={t} onClick={() => setFechaVer(v)} style={{ padding: '5px 12px', fontSize: '12.5px', fontFamily: 'inherit', borderRadius: '999px', cursor: 'pointer', border: '0.5px solid ' + BORDE, background: fechaVer === v ? NAVY : 'white', color: fechaVer === v ? 'white' : GRIS }}>{t}</button>
            ))}
            <input type="date" value={fechaVer || ''} max={sumarDias(hoyISO(), -1)} onChange={e => setFechaVer(e.target.value || null)} title="Elegir otro día" style={{ padding: '4px 8px', fontSize: '12.5px', fontFamily: 'inherit', border: '0.5px solid ' + BORDE, borderRadius: '8px', color: NAVY, background: 'white' }} />
          </div>
        </div>
        <span role="tablist" style={{ display: 'inline-flex', border: '0.5px solid ' + BORDE, borderRadius: '9px', overflow: 'hidden', background: 'white' }}>
          {[['finca', 'Por finca'], ['todas', 'Todas las piscinas'], ['grafica', 'Gráfica']].map(([id, txt]) => (
            <button key={id} role="tab" aria-selected={modo === id} onClick={() => setModo(id)} style={{ padding: '7px 14px', fontSize: '12.5px', fontFamily: 'inherit', border: 'none', cursor: 'pointer', background: modo === id ? NAVY : 'white', color: modo === id ? 'white' : GRIS }}>{txt}</button>
          ))}
        </span>
      </div>
      {fechaVer && (
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', background: '#EAF2FB', border: '0.5px solid #c5d9ee', borderRadius: '10px', padding: '9px 14px', marginBottom: '12px', fontSize: '12.5px', color: '#1d4a7a', lineHeight: 1.5 }}>
          <span style={{ flex: 1 }}><b style={{ fontWeight: 500 }}>Estás viendo el {fechaVer.slice(8, 10)}/{fechaVer.slice(5, 7)}/{fechaVer.slice(0, 4)}.</b> Es solo para consultar: pesos, alimento, estados y alertas como estaban ese día. Las tolvas, el tipo de alimento por piscina y los precios son los de hoy.</span>
          <button onClick={() => setFechaVer(null)} style={{ padding: '5px 12px', fontSize: '12.5px', fontFamily: 'inherit', borderRadius: '8px', cursor: 'pointer', border: 'none', background: AZUL, color: 'white' }}>Volver a hoy</button>
        </div>
      )}
      {error && <div style={{ ...card, color: ROJO, marginBottom: '12px' }}>No se pudo cargar: {error}</div>}
      {/* Aviso al jefe: piscinas sin tolvas cargadas (sin eso no sale lb por tolva ni capacidad). */}
      {(() => {
        const sin = pisc.filter(p => !(Number(xDe[p.ciclo_id]?.tolvas) > 0))
        if (!pisc.length || !sin.length) return null
        const fincasSin = [...new Set(sin.map(p => p.finca))]
        return (
          <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', background: '#FBF5E9', border: '0.5px solid #ecd9b4', borderRadius: '10px', padding: '10px 14px', marginBottom: '12px', fontSize: '12.5px', color: '#6b5a3a', lineHeight: 1.5 }}>
            <span style={{ color: AMBAR, fontWeight: 600 }}>!</span>
            <span><b style={{ fontWeight: 500, color: AMBAR }}>Faltan tolvas en {sin.length} de {pisc.length} piscinas</b> ({fincasSin.length === opciones.fincas.length ? 'todas las fincas' : fincasSin.join(', ')}). Sin ese dato no sale lb por tolva ni la capacidad. Se cargan en Estimación › Tolvas › configurar.</span>
          </div>
        )
      })()}

      <Filtros f={f} setF={setF} opciones={opciones} nombres={nombres} visibles={visibles.length} total={pisc.length} />

      {/* Alertas: 4 tarjetas; la elegida muestra sus piscinas */}
      {modo !== 'grafica' && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px', marginBottom: '16px' }}>
        {ALERTAS.map(a => {
          const n = grupos[a.id].length, on = alerta === a.id
          const sub = a.id === 'atrasadas' ? (riesgo > 0 ? `~${dinero(riesgo)} en riesgo ${DIAS_RIESGO} días` : 'ninguna en riesgo') : SUB[a.id]
          return (
            <button key={a.id} onClick={() => setAlerta(on ? null : a.id)} style={{
              textAlign: 'left', fontFamily: 'inherit', cursor: 'pointer', background: a.bg, borderRadius: '12px',
              border: on ? `2px solid ${a.col}` : `0.5px solid ${a.borde}`, padding: on ? '11px 13px' : '12px 14px',
            }}>
              <div style={{ fontSize: '12.5px', color: a.col, fontWeight: 500 }}>{a.txt}</div>
              <div style={{ fontSize: '26px', fontWeight: 500, color: n ? (a.id === 'atrasadas' ? ROJO : NAVY) : '#b5c2ce', lineHeight: 1.25 }}>{n}</div>
              <div style={{ fontSize: '11.5px', color: a.id === 'atrasadas' && riesgo > 0 ? ROJO : GRIS }}>{sub}</div>
            </button>
          )
        })}
      </div>}
      {modo !== 'grafica' && alerta && (
        <div style={{ ...card, padding: '10px 16px 8px', marginBottom: '20px' }}>
          <div style={{ fontSize: '12px', fontWeight: 500, color: GRIS, textTransform: 'uppercase', letterSpacing: '.04em', paddingBottom: '4px' }}>{ALERTAS.find(a => a.id === alerta)?.txt} · {listaAlerta.length} {listaAlerta.length === 1 ? 'piscina' : 'piscinas'}</div>
          {listaAlerta.length === 0 && <div style={{ fontSize: '13px', color: GRIS, padding: '8px 0' }}>Ninguna piscina.</div>}
          {listaAlerta.map(p => {
            const pl = plata[p.ciclo_id]
            const extra = alerta === 'cosechar' ? (pl && frasePlata(pl, dinero)) : alerta === 'atrasadas' && pl?.riesgo > 0 ? `en riesgo ~${dinero(pl.riesgo)}` : null
            return (
              <div key={p.ciclo_id} onClick={() => irPiscina(p)} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: '12px', alignItems: 'center', padding: '9px 0', borderTop: '0.5px solid #eef3f7', cursor: 'pointer' }}>
                <span style={{ fontSize: '13px', color: NAVY, minWidth: 0 }}>
                  <b style={{ fontWeight: 500 }}>{p.finca} · {p.piscina}</b>
                  <span style={{ color: GRIS }}> · {detalleDe(p)}</span>
                  {extra && <span style={{ color: alerta === 'cosechar' ? VERDE : ROJO }}> · {extra}</span>}
                </span>
                <span style={{ fontSize: '12px', color: AZUL, fontWeight: 500, whiteSpace: 'nowrap' }}>Ver ›</span>
              </div>
            )
          })}
        </div>
      )}

      {modo === 'grafica' ? (
        <GraficaResumen sinDinero={sinCuadro} puntos={puntosGraf} filas={visibles.map(p => ({ p, f: filaDe[p.ciclo_id] || {}, x: xDe[p.ciclo_id], crec: crecDe[p.ciclo_id] || {}, lab: movDe.origen[p.ciclo_id]?.lab || null }))} />
      ) : modo === 'todas' ? (
        <TablaPiscinas filas={filasDe(visibles)} conFinca onEstimacion={irEstimacion} onPiscina={irPiscina} />
      ) : (
        <div style={{ ...card, padding: '14px 0 6px' }}>
          <div style={{ padding: '0 18px 8px', fontSize: '12px', fontWeight: 500, color: GRIS, textTransform: 'uppercase', letterSpacing: '.04em' }}>Cómo va cada finca</div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '760px' }}>
              <thead><tr>
                <th style={{ ...th, textAlign: 'left', paddingLeft: '18px' }}>Finca</th>
                <th style={th}>Piscinas</th>
                <th style={th}>En ritmo</th>
                <th style={th} title="Crecimiento de la última semana ÷ lo esperado a esa talla (mediana de la finca)">Desempeño</th>
                <th style={th} title="Piscinas con muestreo de los últimos 10 días (sin contar las recién entradas)">Muestreo al día</th>
                <th style={th} title="FCA real de los ciclos cerrados en los últimos 6 meses (alimento ÷ biomasa producida)">FCA cerrados</th>
                <th style={{ ...th, textAlign: 'left' }}>Acción principal</th>
              </tr></thead>
              <tbody>
                {porFinca.map(x => {
                  const ap = accionPrincipal(x.r.acciones)
                  const fc = fca[x.id]
                  const on = !!abiertas[x.id]
                  return (
                    <Fragment key={x.id}>
                      <tr onClick={() => setAbiertas(s => ({ ...s, [x.id]: !on }))} style={{ cursor: 'pointer', background: 'white' }}>
                        <td style={{ ...td, textAlign: 'left', paddingLeft: '18px', fontWeight: 500, color: NAVY }}>
                          <span style={{ display: 'inline-block', width: '14px', color: GRIS, fontSize: '10px' }}>{on ? '▾' : '▸'}</span>{x.nombre}
                        </td>
                        <td style={td}>{x.r.total}</td>
                        <td style={td}>{x.r.enRitmo} <span style={{ color: GRIS }}>de {x.r.total}</span></td>
                        <td style={td}><Pill tono={desTono(x.r.desempMed)}>{pct0(x.r.desempMed)}</Pill></td>
                        <td style={{ ...td, color: x.r.cobertura != null && x.r.cobertura < 0.8 ? AMBAR : NAVY }}>{pct0(x.r.cobertura)}</td>
                        <td style={td}>{fc && fc.fca ? <><Pill tono={fcaTono(fc.fca)}>{num2(fc.fca)}</Pill> <span style={{ color: GRIS, fontSize: '11px' }}>{fc.n} ciclos</span></> : <span style={{ color: '#c9d3dc' }}>—</span>}</td>
                        <td style={{ ...td, textAlign: 'left' }}><Pill tono={ap.tipo ? ACCIONES[ap.tipo].col : 'verde'}>{ap.txt}</Pill></td>
                      </tr>
                      {on && (
                        <tr><td colSpan={7} style={{ padding: '14px 18px 24px', background: '#f1f4f7' }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', marginBottom: '8px' }}>
                            <span style={{ fontSize: '12px', color: GRIS }}>Piscinas de {x.nombre}</span>
                            <span style={{ display: 'flex', gap: '16px' }}>
                              <button onClick={() => setAbiertas(s => ({ ...s, [x.id]: false }))} style={{ ...enlace, color: GRIS }}>× Cerrar</button>
                            </span>
                          </div>
                          <TablaPiscinas filas={filasDe(x.ps)} onEstimacion={irEstimacion} onPiscina={irPiscina} />
                        </td></tr>
                      )}
                    </Fragment>
                  )
                })}
                {porFinca.length === 0 && <tr><td colSpan={7} style={{ ...td, color: GRIS, padding: '18px' }}>Ninguna finca con estos filtros.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

    </div>
  )
}
