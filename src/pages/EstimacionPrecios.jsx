import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { dinero } from '../lib/fechas'
import { precioPorGramaje, ENT_TALLAS, COLA_TALLAS } from '../lib/precios'

// Estimación › Herramientas › Precios de venta.
// Página propia: arriba los precios vigentes (editables por el jefe) y abajo el historial
// de cambios. El historial lo llena el trigger trg_precio_camaron_historial cada vez que
// cambia un precio (solo guarda los que cambiaron).
const NAVY = '#022847', AZUL = '#0D6CB0', BORDE = '#dce6ef', GRIS = '#7d8fa0'
const num1 = n => Number(n || 0).toLocaleString('es-EC', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const precio2 = n => '$' + Number(n || 0).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fechaHora = iso => new Date(iso).toLocaleString('es-EC', { timeZone: 'America/Guayaquil', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const inp = { padding: '5px 8px', fontSize: '12px', fontFamily: 'inherit', border: '0.5px solid ' + BORDE, borderRadius: '8px', background: 'white', color: NAVY, width: '78px', boxSizing: 'border-box' }
const card = { background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '12px', padding: '16px 18px', marginBottom: '14px' }
const titMini = { fontSize: '11px', color: '#9fb0bf', marginBottom: '8px', textTransform: 'uppercase', letterSpacing: '0.04em' }

// Agrupa el historial por guardado (misma fecha al minuto + misma persona) y calcula
// el precio anterior de cada talla para mostrar "antes → ahora".
export function agruparHistorial(rows, nombres = {}) {
  const asc = [...rows].sort((a, b) => a.vigente_desde < b.vigente_desde ? -1 : a.vigente_desde > b.vigente_desde ? 1 : a.id - b.id)
  const ultimo = {}
  const grupos = []
  for (const r of asc) {
    const k = `${r.tipo}|${r.orden}`
    const clave = String(r.vigente_desde).slice(0, 16) + '|' + (r.registrado_por || '')
    let g = grupos[grupos.length - 1]
    if (!g || g.clave !== clave) { g = { clave, fecha: r.vigente_desde, quien: nombres[r.registrado_por] || null, cambios: [] }; grupos.push(g) }
    g.cambios.push({ tipo: r.tipo, orden: r.orden, etiqueta: r.etiqueta, antes: ultimo[k] ?? null, ahora: Number(r.precio) })
    ultimo[k] = Number(r.precio)
  }
  for (const g of grupos) g.cambios.sort((a, b) => a.tipo === b.tipo ? a.orden - b.orden : a.tipo === 'entero' ? -1 : 1)
  return grupos.reverse()
}

export default function EstimacionPrecios({ precioTmp, setPrecioTmp, onGuardar, onVolver, gPrev = 28, puedeEditar = true }) {
  const [hist, setHist] = useState(null)
  const [verTodo, setVerTodo] = useState(false)
  const [guardando, setGuardando] = useState(false)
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
    if (ok) setRecarga(n => n + 1)   // vuelve a leer el historial con el cambio nuevo
  }
  const grupos = hist ? (verTodo ? hist : hist.slice(0, 8)) : []

  return (
    <div>
      <div style={{ fontSize: '12.5px', color: GRIS, marginBottom: '6px' }}>
        <button onClick={onVolver} style={{ background: 'none', border: 'none', padding: 0, color: AZUL, cursor: 'pointer', fontFamily: 'inherit', fontSize: '12.5px' }}>Estimación</button> › Precios de venta
      </div>
      <h2 style={{ fontSize: '19px', fontWeight: 500, margin: '0 0 14px', color: NAVY }}>Precios de venta</h2>

      {/* Precios vigentes */}
      <div style={card}>
        <div style={{ fontSize: '14px', fontWeight: 500, color: NAVY, marginBottom: '12px' }}>Precios vigentes</div>
        <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', marginBottom: '14px' }}>
          {[['rendEntero', 'Rend. entero'], ['rendCola', 'Rend. cola'], ['cv', 'Dispersión (CV)']].map(([k, l]) => (
            <label key={k} style={{ fontSize: '12px', color: GRIS, display: 'inline-flex', alignItems: 'center', gap: '6px' }}>{l} <input type="number" step="0.01" disabled={!puedeEditar} value={precioTmp[k]} onChange={e => setPrecioTmp(p => ({ ...p, [k]: e.target.value }))} style={inp} /></label>
          ))}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 240px))', gap: '20px 56px' }}>
          {[['enteroLista', ENT_TALLAS, 'Entero · $/kg por pz/kg', 'entero', 'kg'], ['colaLista', COLA_TALLAS, 'Cola · $/lb por pz/lb', 'cola', 'libra']].map(([campo, tallas, tit, tipo, u]) => (
            <div key={campo}>
              <div style={titMini}>{tit}</div>
              {tallas.map((et, i) => (
                <div key={et} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '3px 0', fontSize: '12px' }}>
                  <span style={{ color: GRIS }}>{et}</span>
                  <input type="number" step="0.01" disabled={!puedeEditar} aria-label={`Precio ${tipo} ${et} en dólares por ${u}`} value={precioTmp[campo][i]} onChange={e => setArr(campo, i, e.target.value)} style={inp} />
                </div>
              ))}
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '14px', flexWrap: 'wrap' }}>
          {puedeEditar && <button onClick={guardar} disabled={guardando} style={{ padding: '7px 14px', fontSize: '12.5px', fontFamily: 'inherit', fontWeight: 500, border: 'none', borderRadius: '8px', background: AZUL, color: 'white', cursor: 'pointer', opacity: guardando ? 0.6 : 1 }}>{guardando ? 'Guardando…' : 'Guardar precios'}</button>}
          <span style={{ fontSize: '11.5px', color: '#9fb0bf' }}>A {num1(gPrev)} g: entero <b style={{ color: NAVY, fontWeight: 500 }}>{dinero(pv.entero)}/lb</b> · cola <b style={{ color: NAVY, fontWeight: 500 }}>{dinero(pv.cola)}/lb</b> · conviene <b style={{ color: NAVY, fontWeight: 500 }}>{pv.conviene}</b></span>
        </div>
      </div>

      {/* Historial */}
      <div style={card}>
        <div style={{ fontSize: '14px', fontWeight: 500, color: NAVY, marginBottom: '10px' }}>Historial de cambios</div>
        {hist == null ? <div style={{ fontSize: '12.5px', color: GRIS }}>Cargando…</div>
          : hist.length === 0 ? <div style={{ fontSize: '12.5px', color: GRIS }}>Todavía no hay cambios guardados.</div>
          : <>
            {grupos.map((g, gi) => (
              <div key={g.clave} style={{ padding: '10px 0', borderTop: gi ? '0.5px solid #eef3f7' : 'none' }}>
                <div style={{ fontSize: '12.5px', color: NAVY, fontWeight: 500, marginBottom: '6px' }}>
                  {fechaHora(g.fecha)} <span style={{ color: GRIS, fontWeight: 400 }}>· {g.quien || 'sin nombre'} · {g.cambios.length} {g.cambios.length === 1 ? 'precio' : 'precios'}</span>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 18px' }}>
                  {g.cambios.map(c => (
                    <span key={c.tipo + c.orden} style={{ fontSize: '12px', color: GRIS, minWidth: '170px' }}>
                      {c.tipo === 'entero' ? 'Entero' : 'Cola'} {c.etiqueta}: {c.antes != null && <>{precio2(c.antes)} → </>}<b style={{ color: NAVY, fontWeight: 500 }}>{precio2(c.ahora)}</b>
                    </span>
                  ))}
                </div>
              </div>
            ))}
            {hist.length > 8 && <button onClick={() => setVerTodo(v => !v)} style={{ background: 'none', border: 'none', padding: '6px 0 0', color: AZUL, cursor: 'pointer', fontFamily: 'inherit', fontSize: '12.5px' }}>{verTodo ? 'Ver menos' : `Ver todo (${hist.length})`}</button>}
          </>}
      </div>
    </div>
  )
}
