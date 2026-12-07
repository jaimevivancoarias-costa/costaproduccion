import { useState, useRef, useEffect } from 'react'
import { chipsDe } from '../lib/ccResumen'
import { NAVY, AZUL, GRIS, BORDE } from './ccUi'

// Filtros del Resumen de producción como chips: se ven solo los activos y un
// botón "+ Filtrar" que abre un panel. Días, gramaje y peso de siembra se escriben
// (desde–hasta, se puede dejar uno vacío); mes, alimento, zona y finca se eligen.
export const FILTROS_VACIOS = { diasDesde: '', diasHasta: '', gDesde: '', gHasta: '', siembraDesde: '', siembraHasta: '', mes: '', alimento: '', zona: '', finca: '' }

export default function Filtros({ f, setF, opciones, nombres, visibles, total }) {
  const [abierto, setAbierto] = useState(false)
  const caja = useRef(null)
  const chips = chipsDe(f, nombres)

  // Cerrar el panel al hacer clic fuera.
  useEffect(() => {
    if (!abierto) return
    const fuera = e => { if (caja.current && !caja.current.contains(e.target)) setAbierto(false) }
    document.addEventListener('mousedown', fuera)
    return () => document.removeEventListener('mousedown', fuera)
  }, [abierto])

  const set = (k, v) => setF(x => ({ ...x, [k]: v }))
  const quitar = ks => setF(x => { const y = { ...x }; ks.forEach(k => { y[k] = '' }); return y })
  const chip = { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', padding: '5px 11px', borderRadius: '999px', fontFamily: 'inherit' }
  const inp = { width: '62px', padding: '6px 8px', border: '0.5px solid ' + BORDE, borderRadius: '7px', fontSize: '13px', fontFamily: 'inherit', color: NAVY }
  const sel = { width: '100%', padding: '6px 8px', border: '0.5px solid ' + BORDE, borderRadius: '7px', fontSize: '13px', fontFamily: 'inherit', color: NAVY, background: 'white' }
  const fila = { display: 'grid', gridTemplateColumns: '120px 1fr', alignItems: 'center', gap: '10px', padding: '6px 0' }
  const lbl = { fontSize: '12.5px', color: GRIS }
  const rango = (a, b, u) => (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
      <input inputMode="decimal" placeholder="desde" value={f[a]} onChange={e => set(a, e.target.value)} style={inp} />
      <span style={{ color: GRIS }}>–</span>
      <input inputMode="decimal" placeholder="hasta" value={f[b]} onChange={e => set(b, e.target.value)} style={inp} />
      {u && <span style={{ fontSize: '12px', color: GRIS }}>{u}</span>}
    </span>
  )

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center', padding: '4px 0 12px', borderBottom: '0.5px solid ' + BORDE, marginBottom: '14px' }}>
      {chips.map(c => (
        <span key={c.txt} style={{ ...chip, background: '#e3eef8', color: AZUL }}>
          {c.txt}
          <button onClick={() => quitar(c.k)} aria-label={`Quitar ${c.txt}`} style={{ border: 'none', background: 'none', color: AZUL, cursor: 'pointer', padding: 0, fontSize: '14px', lineHeight: 1 }}>×</button>
        </span>
      ))}
      <span ref={caja} style={{ position: 'relative' }}>
        <button onClick={() => setAbierto(a => !a)} style={{ ...chip, border: '0.5px dashed #9fb3c4', background: abierto ? 'white' : 'transparent', color: NAVY, cursor: 'pointer' }}>+ Filtrar</button>
        {abierto && (
          <div style={{ position: 'absolute', top: 'calc(100% + 6px)', left: 0, zIndex: 20, width: '340px', background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '12px', padding: '10px 14px', boxShadow: '0 8px 24px rgba(2,40,71,.12)' }}>
            <div style={fila}><span style={lbl}>Días de engorde</span>{rango('diasDesde', 'diasHasta')}</div>
            <div style={fila}><span style={lbl}>Gramaje</span>{rango('gDesde', 'gHasta', 'g')}</div>
            <div style={fila}><span style={lbl}>Peso de siembra</span>{rango('siembraDesde', 'siembraHasta', 'g')}</div>
            <div style={fila}><span style={lbl}>Mes de entrada</span>
              <select value={f.mes} onChange={e => set('mes', e.target.value)} style={sel}><option value="">Todos</option>{opciones.meses.map(m => <option key={m} value={m}>{nombres.mes[m]}</option>)}</select></div>
            <div style={fila}><span style={lbl}>Alimento</span>
              <select value={f.alimento} onChange={e => set('alimento', e.target.value)} style={sel}><option value="">Todos</option>{opciones.alimentos.map(a => <option key={a} value={a}>{a}</option>)}</select></div>
            {opciones.zonas.length > 1 && <div style={fila}><span style={lbl}>Zona</span>
              <select value={f.zona} onChange={e => set('zona', e.target.value)} style={sel}><option value="">Todas</option>{opciones.zonas.map(z => <option key={z} value={z}>{z === 'puna' ? 'Puná' : z === 'jambeli' ? 'Jambelí' : z}</option>)}</select></div>}
            <div style={fila}><span style={lbl}>Finca</span>
              <select value={f.finca} onChange={e => set('finca', e.target.value)} style={sel}><option value="">Todas</option>{opciones.fincas.map(x => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select></div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '8px' }}>
              <button onClick={() => setF(FILTROS_VACIOS)} style={{ border: 'none', background: 'none', color: GRIS, cursor: 'pointer', fontFamily: 'inherit', fontSize: '12.5px', padding: 0 }}>Limpiar todo</button>
              <button onClick={() => setAbierto(false)} style={{ border: 'none', background: NAVY, color: 'white', borderRadius: '7px', padding: '6px 14px', cursor: 'pointer', fontFamily: 'inherit', fontSize: '12.5px' }}>Listo</button>
            </div>
          </div>
        )}
      </span>
      <span style={{ marginLeft: 'auto', fontSize: '12px', color: GRIS }}>{visibles === total ? `${total} piscinas` : `${visibles} de ${total} piscinas`}</span>
    </div>
  )
}
