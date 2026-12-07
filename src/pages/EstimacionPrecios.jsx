import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { dinero } from '../lib/fechas'
import { precioPorGramaje, ENT_TALLAS, COLA_TALLAS } from '../lib/precios'

// Estimación › Herramientas › Precios de venta.
// Mismo estilo que "Precios de balanceado": tarjeta blanca con la lista de precios
// (solo lectura) y botón "Cambiar precios" para editarlos. Abajo, el historial.
// El historial lo llena el trigger trg_precio_camaron_historial (solo lo que cambió).
const NAVY = '#022847', AZUL = '#0D6CB0', BORDE = '#dce6ef', GRIS = '#7d8fa0'
const VERDE = '#0F6E56', ROJO = '#A32D2D'
const num1 = n => Number(n || 0).toLocaleString('es-EC', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const precio2 = n => '$' + Number(n || 0).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const dec2 = n => Number(n || 0).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const tz = { timeZone: 'America/Guayaquil' }
const fecha = iso => new Date(iso).toLocaleDateString('es-EC', { ...tz, day: '2-digit', month: 'short', year: 'numeric' })
const hora = iso => new Date(iso).toLocaleTimeString('es-EC', { ...tz, hour: '2-digit', minute: '2-digit' })

const card = { background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '12px', padding: '16px 18px', marginBottom: '14px' }
const inp = { padding: '7px 10px', fontSize: '14px', fontFamily: 'inherit', border: '0.5px solid ' + BORDE, borderRadius: '9px', boxSizing: 'border-box', width: '96px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: NAVY }
const botonSec = { background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '9px', padding: '7px 13px', fontFamily: 'inherit', fontSize: '13px', color: NAVY, cursor: 'pointer' }
const botonPri = { background: AZUL, color: 'white', border: 'none', borderRadius: '9px', padding: '9px 18px', fontFamily: 'inherit', fontSize: '14px', fontWeight: 500, cursor: 'pointer' }
const G = '1fr 100px 110px'            // Talla · Precio · Último cambio
const GH = '150px 160px 1fr'           // Historial: Fecha · Quién · Qué cambió

// Agrupa el historial por guardado (mismo minuto + misma persona), con "antes → ahora",
// y devuelve también el último cambio de cada talla.
export function agruparHistorial(rows, nombres = {}) {
  const asc = [...rows].sort((a, b) => a.vigente_desde < b.vigente_desde ? -1 : a.vigente_desde > b.vigente_desde ? 1 : a.id - b.id)
  const ultimo = {}, porTalla = {}
  const grupos = []
  for (const r of asc) {
    const k = `${r.tipo}|${r.orden}`
    const clave = String(r.vigente_desde).slice(0, 16) + '|' + (r.registrado_por || '')
    let g = grupos[grupos.length - 1]
    if (!g || g.clave !== clave) { g = { clave, fecha: r.vigente_desde, quien: nombres[r.registrado_por] || null, cambios: [] }; grupos.push(g) }
    const c = { tipo: r.tipo, orden: r.orden, etiqueta: r.etiqueta, antes: ultimo[k] ?? null, ahora: Number(r.precio) }
    g.cambios.push(c)
    porTalla[k] = { fecha: r.vigente_desde, antes: c.antes }
    ultimo[k] = Number(r.precio)
  }
  for (const g of grupos) g.cambios.sort((a, b) => a.tipo === b.tipo ? a.orden - b.orden : a.tipo === 'entero' ? -1 : 1)
  return { grupos: grupos.reverse(), porTalla }
}

export default function EstimacionPrecios({ precioTmp, setPrecioTmp, onGuardar, onVolver, gPrev = 28, puedeEditar = true, aviso = null }) {
  const [hist, setHist] = useState(null)
  const [verTodo, setVerTodo] = useState(false)
  const [editando, setEditando] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [base, setBase] = useState(precioTmp)    // para "Cancelar"
  const [recarga, setRecarga] = useState(0)

  useEffect(() => {
    let vivo = true
    Promise.all([
      supabase.schema('produccion').from('precio_camaron_historial').select('id, tipo, orden, etiqueta, precio, vigente_desde, registrado_por').order('vigente_desde', { ascending: false }).limit(2000),
      supabase.schema('produccion').from('vw_usuario').select('id, nombre'),
    ]).then(([h, u]) => {
      if (!vivo) return
      const nombres = Object.fromEntries((u.data || []).map(x => [x.id, x.nombre]))
      setHist(agruparHistorial(h.data || [], nombres))
    })
    return () => { vivo = false }
  }, [recarga])

  const setArr = (campo, i, v) => setPrecioTmp(p => { const a = p[campo].slice(); a[i] = v; return { ...p, [campo]: a } })
  const pv = precioPorGramaje(gPrev, { enteroLista: precioTmp.enteroLista.map(Number), colaLista: precioTmp.colaLista.map(Number), rendEntero: Number(precioTmp.rendEntero), rendCola: Number(precioTmp.rendCola), cv: Number(precioTmp.cv) })

  async function guardar() {
    setGuardando(true)
    const ok = await onGuardar()
    setGuardando(false)
    if (ok) { setBase(precioTmp); setEditando(false); setRecarga(n => n + 1) }
  }
  function cancelar() { setPrecioTmp(base); setEditando(false) }

  // Lista de tallas (entero o cola), igual a la de Precios de balanceado.
  // Se llama como función (no como componente) para que los inputs no pierdan el foco.
  const lista = ({ titulo, campo, tallas, tipo, unidad }) => (
    <div style={{ flex: '1 1 320px', maxWidth: '460px', minWidth: 0 }}>
      <div style={{ fontSize: '13px', fontWeight: 500, color: NAVY, marginBottom: '8px' }}>{titulo} <span style={{ fontWeight: 400, color: GRIS, fontSize: '12px' }}>· {unidad}</span></div>
      <div style={{ display: 'grid', gridTemplateColumns: G, gap: '12px', padding: '0 0 8px', fontSize: '11px', color: GRIS, borderBottom: '0.5px solid #eef3f7' }}>
        <div>Talla</div><div style={{ textAlign: 'right' }}>Precio</div><div style={{ textAlign: 'right' }}>Último cambio</div>
      </div>
      {tallas.map((et, i) => {
        const u = hist?.porTalla[`${tipo}|${i}`]
        const v = Number(precioTmp[campo][i]), antes = u?.antes
        return (
          <div key={et} style={{ display: 'grid', gridTemplateColumns: G, gap: '12px', alignItems: 'center', padding: editando ? '5px 0' : '9px 0', borderBottom: '0.5px solid #f1f6f9' }}>
            <span style={{ fontSize: '14px', fontWeight: 500, color: NAVY }}>{et}</span>
            <span style={{ textAlign: 'right' }}>
              {editando
                ? <input type="number" step="0.01" value={precioTmp[campo][i]} onChange={e => setArr(campo, i, e.target.value)} aria-label={`Precio ${tipo} ${et}`} style={inp} />
                : <span style={{ fontSize: '15px', fontWeight: 500, color: NAVY, fontVariantNumeric: 'tabular-nums' }}>{precio2(v)}</span>}
            </span>
            <span style={{ fontSize: '12px', color: GRIS, textAlign: 'right' }}>
              {u ? <>{fecha(u.fecha)}{antes != null && antes !== v && <span style={{ color: v > antes ? VERDE : ROJO }}> {v > antes ? '▲' : '▼'}</span>}</> : '—'}
            </span>
          </div>
        )
      })}
    </div>
  )

  const grupos = hist ? (verTodo ? hist.grupos : hist.grupos.slice(0, 8)) : []

  return (
    <div style={{ padding: '1.4rem 1.5rem', maxWidth: '1280px', background: '#eef2f6', minHeight: 'calc(100vh - 56px)', color: NAVY }}>
      {/* Encabezado como el resto de páginas: migas, título, subtítulo y acción a la derecha */}
      <div style={{ fontSize: '12.5px', color: GRIS, marginBottom: '6px' }}>
        <button onClick={onVolver} style={{ background: 'none', border: 'none', padding: 0, color: AZUL, cursor: 'pointer', fontFamily: 'inherit', fontSize: '12.5px' }}>Estimación</button> › Precios de venta
      </div>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', marginBottom: '16px' }}>
        <div>
          <h2 style={{ fontSize: '19px', fontWeight: 500, margin: '0 0 2px', color: NAVY }}>Precios de venta</h2>
          <p style={{ fontSize: '12.5px', color: GRIS, margin: 0 }}>
            Precio del camarón por talla para la Rentabilidad. {puedeEditar ? 'Cada cambio queda en el historial.' : 'Solo un jefe puede cambiarlos.'}
          </p>
        </div>
        {puedeEditar && !editando && <button onClick={() => setEditando(true)} style={botonSec}>Cambiar precios</button>}
      </div>

      <div style={{ ...card, padding: '20px 24px' }}>
        {aviso && (
          <div style={{ borderRadius: '9px', padding: '10px 13px', fontSize: '13px', marginBottom: '12px', background: aviso.tipo === 'error' ? '#FBEAEA' : '#E1F5EE', color: aviso.tipo === 'error' ? ROJO : VERDE }}>{aviso.texto}</div>
        )}

        {/* Rendimientos y dispersión */}
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '18px' }}>
          {[['rendEntero', 'Rendimiento entero'], ['rendCola', 'Rendimiento cola'], ['cv', 'Dispersión de tallas (CV)']].map(([k, l]) => (
            <div key={k} style={{ background: '#f7fafc', borderRadius: '10px', padding: '10px 14px', minWidth: '150px' }}>
              <div style={{ fontSize: '11px', color: GRIS, marginBottom: '3px' }}>{l}</div>
              {editando
                ? <input type="number" step="0.01" value={precioTmp[k]} onChange={e => setPrecioTmp(p => ({ ...p, [k]: e.target.value }))} style={{ ...inp, textAlign: 'left', background: 'white' }} />
                : <div style={{ fontSize: '16px', fontWeight: 500, color: NAVY, fontVariantNumeric: 'tabular-nums' }}>{dec2(precioTmp[k])}</div>}
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', gap: '28px 64px', flexWrap: 'wrap' }}>
          {lista({ titulo: 'Entero', campo: 'enteroLista', tallas: ENT_TALLAS, tipo: 'entero', unidad: '$/kg, piezas por kg' })}
          {lista({ titulo: 'Cola', campo: 'colaLista', tallas: COLA_TALLAS, tipo: 'cola', unidad: '$/lb, piezas por lb' })}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '16px', flexWrap: 'wrap' }}>
          {editando && <>
            <button onClick={guardar} disabled={guardando} style={{ ...botonPri, opacity: guardando ? 0.5 : 1 }}>{guardando ? 'Guardando...' : 'Guardar precios'}</button>
            <button onClick={cancelar} style={botonSec}>Cancelar</button>
          </>}
          <span style={{ fontSize: '12.5px', color: GRIS }}>A {num1(gPrev)} g: entero <b style={{ color: NAVY, fontWeight: 500 }}>{dinero(pv.entero)}/lb</b> · cola <b style={{ color: NAVY, fontWeight: 500 }}>{dinero(pv.cola)}/lb</b> · conviene <b style={{ color: NAVY, fontWeight: 500 }}>{pv.conviene}</b></span>
        </div>
      </div>

      {/* Historial */}
      <div style={{ ...card, padding: '20px 24px' }}>
        <h3 style={{ fontSize: '15px', fontWeight: 500, margin: '0 0 12px', color: NAVY }}>Historial de cambios</h3>
        <div style={{ display: 'grid', gridTemplateColumns: GH, gap: '12px', padding: '0 0 8px', fontSize: '11px', color: GRIS, borderBottom: '0.5px solid #eef3f7' }}>
          <div>Fecha</div><div>Quién</div><div>Qué cambió</div>
        </div>
        {hist == null ? <div style={{ fontSize: '13px', color: GRIS, padding: '14px 0' }}>Cargando...</div>
          : hist.grupos.length === 0 ? <div style={{ fontSize: '13px', color: GRIS, padding: '14px 0' }}>Todavía no hay cambios guardados.</div>
          : <>
            {grupos.map(g => (
              <div key={g.clave} style={{ display: 'grid', gridTemplateColumns: GH, gap: '12px', padding: '10px 0', borderBottom: '0.5px solid #f1f6f9', alignItems: 'start' }}>
                <div style={{ fontSize: '13px', color: NAVY }}>{fecha(g.fecha)}<div style={{ fontSize: '11px', color: GRIS }}>{hora(g.fecha)}</div></div>
                <div style={{ fontSize: '13px', color: NAVY }}>{g.quien || '—'}</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px' }}>
                  {g.cambios.map(c => (
                    <span key={c.tipo + c.orden} style={{ fontSize: '12.5px', color: GRIS, whiteSpace: 'nowrap' }}>
                      {c.tipo === 'entero' ? 'Entero' : 'Cola'} {c.etiqueta} {c.antes != null && <>{precio2(c.antes)} → </>}<b style={{ color: NAVY, fontWeight: 500 }}>{precio2(c.ahora)}</b>
                    </span>
                  ))}
                </div>
              </div>
            ))}
            {hist.grupos.length > 8 && <button onClick={() => setVerTodo(v => !v)} style={{ background: 'none', border: 'none', padding: '10px 0 0', color: AZUL, cursor: 'pointer', fontFamily: 'inherit', fontSize: '12.5px' }}>{verTodo ? 'Ver menos' : `Ver todo (${hist.grupos.length})`}</button>}
          </>}
      </div>
    </div>
  )
}
