import { useState, Fragment } from 'react'
import { ordenar, nivelTolva } from '../lib/ccResumen'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { PARAM } from '../lib/estimacion'
import { NAVY, GRIS, VERDE, ROJO, BORDE, num0, num1, num2, signo, enlace, Pill } from './ccUi'

// Tabla de piscinas del Resumen de producción (resumen de Estimación).
// Columnas agrupadas: Crecimiento · Alimento · Biomasa · FCA · Tolvas (editable). Clic en el encabezado
// ordena; clic en la fila abre el detalle; doble clic abre la Estimación completa.
const k = n => n == null ? '—' : n >= 10000 ? Math.round(n / 1000) + 'k' : (Math.round(n / 100) / 10).toLocaleString('es-EC') + 'k'
const vacio = <span style={{ color: '#c9d3dc' }}>—</span>
const diaMes = iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
// La fecha va en el encabezado; en la casilla solo cuando esa piscina tiene otra.
const ultima = fechas => fechas.filter(Boolean).sort().pop() || null
const otraFecha = (f, cab) => f && f !== cab ? <span style={{ fontSize: '10px', color: GRIS }}> {diaMes(f)}</span> : null
const sacos = n => num1(n / PARAM.pesoSaco)   // mismo peso de saco que Estimación

const COLS = [
  { id: 'densM2', txt: 'Cam/m²', grupo: 'Siembra', title: 'Camarones sembrados por m² al inicio del ciclo', v: f => f.quedanM2 != null ? <span title={`Quedan ${num0(f.quedan)} de ${num0(f.sembrado)}`}>{num1(f.quedanM2)}<span style={{ fontSize: '10px', color: GRIS }}> quedan</span></span> : f.densM2 >= 1 ? num1(f.densM2) : f.densM2 ? <span style={{ color: '#B7791F' }} title={`Densidad cargada: ${num0(f.densHa)}/ha — parece incompleta`}>Revisar</span> : vacio },
  { id: 'dias', txt: 'Días', grupo: 'Crecimiento', v: f => f.dias ?? vacio },
  { id: 'peso', txt: 'Peso', grupo: 'Crecimiento', title: 'Peso del muestreo del domingo', v: (f, cab) => f.peso != null ? <>{num1(f.peso)} g{otraFecha(f.fechaPeso, cab.peso)}</> : vacio },
  { id: 'incSem', txt: 'Inc/sem', grupo: 'Crecimiento', title: 'Gramos que subió en la última semana', v: f => f.incSem != null ? num1(f.incSem) : vacio },
  { id: 'teorico', txt: 'Teórico', grupo: 'Crecimiento', title: 'Peso teórico del domingo', v: (f, cab) => f.teorico != null ? <>{num1(f.teorico)} g{otraFecha(f.teoFecha, cab.peso)}</> : vacio },
  { id: 'pesoMie', txt: 'Miércoles', grupo: 'Crecimiento', title: 'Peso del miércoles, en las fincas que lo ingresan', v: (f, cab) => f.pesoMie != null ? <>{num1(f.pesoMie)} g{otraFecha(f.fechaMie, cab.pesoMie)}</> : vacio },
  { id: 'teoDif', txt: 'Vs teórico', grupo: 'Crecimiento', title: 'Peso real − teórico del domingo', v: f => f.teoDif != null ? <span style={{ color: f.teoDif >= 0 ? VERDE : ROJO }}>{signo(f.teoDif)}</span> : vacio },
  { id: 'producto', txt: 'Tipo', grupo: 'Alimento', v: f => f.producto || vacio, izq: true },
  { id: 'lbHaDia', txt: 'Lb/ha/día', grupo: 'Alimento', title: 'Alimento de los 7 días hasta ayer ÷ hectáreas ÷ 7', v: f => f.lbHaDia != null ? num1(f.lbHaDia) : vacio },
  { id: 'sacosDia', txt: <>Come<br />sacos/día</>, grupo: 'Alimento', title: 'Sacos por día de toda la piscina: alimento de los 7 días hasta ayer ÷ 7. Para comparar con Debe comer', v: f => f.cons7 != null ? sacos(f.cons7 / 7) : vacio },
  { id: 'debeMed', txt: <>Debe comer<br />sacos/día<br />100 · 90 · 80%</>, grupo: 'Alimento', title: 'Sacos por día según Estimación (escenario medio) si la biomasa es el 100%, 90% o 80%; mín y máx en el detalle', v: f => f.debe ? [1, 0.9, 0.8].map(p => sacos(f.debe.med * p)).join(' · ') : vacio },
  { id: 'lbHa', txt: <>Lb/ha<br />100 · 90 · 80%</>, grupo: 'Biomasa', title: 'Libras por hectárea al 100%, 90% y 80% de la biomasa', v: f => f.lbHa ? `${miles(f.lbHa)} · ${miles(f.lbHa90)} · ${miles(f.lbHa80)}` : vacio },
  { id: 'lbHaRaleo', txt: <>Con raleo<br />100 · 90 · 80%</>, grupo: 'Biomasa', title: 'lb/ha al 100%, 90% y 80%, sumando lo que ya salió en raleos', v: f => f.lbHaRaleo ? `${miles(f.lbHaRaleo)} · ${miles(f.lbHaRaleo90)} · ${miles(f.lbHaRaleo80)}` : vacio },
  { id: 'bio', txt: <>Total<br />100 · 90 · 80%</>, grupo: 'Biomasa', title: 'Biomasa por consumo al 100%, 90% y 80%', v: f => f.bio ? `${k(f.bio)} · ${k(f.bio90)} · ${k(f.bio80)}` : vacio },
  { id: 'sob', txt: '100 · 90 · 80%', grupo: 'Sobrevivencia', title: 'Sobrevivencia estimada por consumo (igual que Estimación), con la biomasa al 100%, 90% y 80%. En amarillo si pasa de 105%: revisar datos', v: f => f.sob != null ? <span style={f.sob > 1.05 ? { color: '#B7791F' } : undefined}>{[f.sob, f.sob90, f.sob80].map(v => Math.round(v * 100) + '%').join(' · ')}</span> : vacio },
  { id: 'fca', txt: '100 · 90 · 80%', grupo: 'FCA', title: 'Alimento acumulado ÷ (biomasa al 100/90/80% + raleos)', v: f => f.fca ? `${num2(f.fca)} · ${num2(f.fca90)} · ${num2(f.fca80)}` : vacio },
  { id: 'tolvas', txt: 'N°', grupo: 'Tolvas', title: 'Número de tolvas. Muévelo para ver cómo cambia la biomasa por tolva; solo se guarda con el botón Guardar' },
  { id: 'bioTolva', txt: <>14 días<br />100 · 90 · 80%</>, grupo: 'Tolvas', title: 'Biomasa por tolva al 100%, 90% y 80%, siempre con la estimación de 14 días (hasta ayer). Verde: menos de 10.000 lb · amarillo: desde 10.000 · rojo: desde 12.000', v: f => <PorTolva f={f} /> },
  { id: 'costoLb', txt: '$/lb 100 · 90 · 80%', grupo: 'Costo', dinero: true, title: 'Costo por libra hasta hoy: larva + alimento + costo por hectárea y día, ÷ biomasa (al 100, 90 y 80%) más los raleos', v: f => f.costoLb != null ? [f.costoLb, f.costoLb90, f.costoLb80].map(v => v.toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 })).join(' · ') : vacio },
]
const GRUPOS = ['Siembra', 'Crecimiento', 'Alimento', 'Biomasa', 'Sobrevivencia', 'FCA', 'Tolvas', 'Costo']

const COLOR_TOLVA = { verde: ['#0F6E56', '#E1F5EE'], amarillo: ['#7A4F04', '#FCF0CF'], rojo: ['#A32D2D', '#FCE3E3'] }
const miles = n => (n / 1000).toLocaleString('es-EC', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + 'k'
function PorTolva({ f }) {
  if (!f.bioTolva) return vacio
  return (
    <span style={{ display: 'inline-flex', gap: '3px' }}>
      {[f.bioTolva, f.bioTolva90, f.bioTolva80].map((v, i) => {
        const [color, fondo] = COLOR_TOLVA[nivelTolva(v)]
        return <span key={i} style={{ color, background: fondo, borderRadius: '5px', padding: '2px 5px' }}>{miles(v)}</span>
      })}
    </span>
  )
}

// La fila con el número de tolvas que se está probando (sin guardar todavía).
function conPrueba(f, txt) {
  if (txt === undefined) return f
  const n = Number(txt) > 0 ? Number(txt) : null
  return {
    ...f, tolvas: n,
    lbTolva: n && f.cons7 != null ? f.cons7 / 7 / n : null,
    bioTolva: n && f.bioT ? f.bioT / n : null, bioTolva90: n && f.bioT ? f.bioT * 0.9 / n : null, bioTolva80: n && f.bioT ? f.bioT * 0.8 / n : null,
  }
}

// − número + ; al cambiarlo aparecen Guardar (si tiene permiso) y Deshacer.
function EditorTolvas({ real, txt, puedeGuardar, estado, onCambiar, onGuardar, onDeshacer }) {
  const valor = txt === undefined ? (real ?? '') : txt
  const cambiado = txt !== undefined && Number(txt) !== Number(real ?? 0)
  const boton = { width: '20px', height: '20px', lineHeight: '17px', padding: 0, border: '0.5px solid ' + BORDE, borderRadius: '5px', background: 'white', color: NAVY, cursor: 'pointer', fontFamily: 'inherit', fontSize: '13px' }
  const mover = d => onCambiar(String(Math.min(500, Math.max(0, (Number(valor) || 0) + d))))
  return (
    // Los clics aquí no abren el detalle ni la Estimación.
    <div onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} style={{ cursor: 'default' }}>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
        <button type="button" aria-label="Quitar una tolva" onClick={() => mover(-1)} style={boton}>−</button>
        <input aria-label="Número de tolvas" inputMode="numeric" value={valor} placeholder="—"
          onChange={e => onCambiar(e.target.value.replace(/\D/g, '').slice(0, 3))}
          onKeyDown={e => { if (e.key === 'Enter' && cambiado && puedeGuardar) onGuardar(); if (e.key === 'Escape') onDeshacer() }}
          style={{ width: '30px', textAlign: 'center', fontFamily: 'inherit', fontSize: '12.5px', color: NAVY, border: '0.5px solid ' + (cambiado ? '#0D6CB0' : 'transparent'), borderRadius: '5px', padding: '1px 0', background: 'transparent' }} />
        <button type="button" aria-label="Agregar una tolva" onClick={() => mover(1)} style={boton}>+</button>
      </span>
      {cambiado && (
        <div style={{ fontSize: '10.5px', marginTop: '3px', display: 'flex', gap: '7px', justifyContent: 'center', alignItems: 'center' }}>
          <span style={{ color: GRIS }}>antes {real ?? '—'}</span>
          {puedeGuardar && <button type="button" disabled={estado === 'guardando' || txt === ''} onClick={onGuardar} style={{ ...enlace, fontSize: '10.5px' }}>{estado === 'guardando' ? 'Guardando…' : 'Guardar'}</button>}
          <button type="button" onClick={onDeshacer} style={{ ...enlace, fontSize: '10.5px', color: GRIS }}>Deshacer</button>
        </div>
      )}
      {estado && estado !== 'guardando' && <div role="alert" style={{ fontSize: '10.5px', color: ROJO, whiteSpace: 'normal', maxWidth: '150px', margin: '2px auto 0' }}>{estado}</div>}
    </div>
  )
}

export default function TablaPiscinas({ filas, conFinca = false, onEstimacion, onPiscina }) {
  const [orden, setOrden] = useState({ col: conFinca ? 'finca' : 'piscina', asc: true })
  const [abierta, setAbierta] = useState(null)
  const { fincas, sinCuadro } = useAuth()
  // Quien no ve dólares no tiene la columna de costo.
  const cols = sinCuadro ? COLS.filter(c => !c.dinero) : COLS
  const grupos = GRUPOS.filter(g => cols.some(c => c.grupo === g))
  const [prueba, setPrueba] = useState({})     // ciclo_id -> número de tolvas que se está probando
  const [estados, setEstados] = useState({})   // ciclo_id -> 'guardando' o el error
  const [guardadas, setGuardadas] = useState({}) // lo recién guardado, hasta que llega la recarga
  const origen = new Map(filas.map(r => [r.p.ciclo_id, r.f]))
  const sin = (o, id) => { const n = { ...o }; delete n[id]; return n }
  const puedeGuardar = fid => { const x = fincas?.find(y => y.id === fid); return x?.rol === 'jefe' || !!x?.puedeTolvas }
  const deshacer = id => { setPrueba(o => sin(o, id)); setEstados(o => sin(o, id)) }
  async function guardar(p) {
    const n = Number(prueba[p.ciclo_id])
    setEstados(o => ({ ...o, [p.ciclo_id]: 'guardando' }))
    const { error } = await supabase.schema('produccion').rpc('fn_guardar_tolvas', { p_piscina: p.piscina_id, p_tolvas: n })
    if (error) { setEstados(o => ({ ...o, [p.ciclo_id]: 'No se guardó: ' + error.message })); return }
    setGuardadas(o => ({ ...o, [p.ciclo_id]: { n, de: origen.get(p.ciclo_id) } }))
    deshacer(p.ciclo_id)
    window.dispatchEvent(new CustomEvent('produccion-tolvas', { detail: { piscinaId: p.piscina_id, tolvas: n } }))
    window.dispatchEvent(new CustomEvent('produccion-datos-cambiaron'))
  }
  const lista = ordenar(filas.map(r => ({ ...r, f: { ...r.f, debeMed: r.f.debe?.med ?? null, sacosDia: r.f.cons7 ?? null, finca: r.p.finca, piscina: r.p.piscina } })), orden.col, orden.asc)
  const cab = { peso: ultima(filas.map(r => r.f.fechaPeso)), pesoMie: ultima(filas.map(r => r.f.fechaMie)) }
  const bajoTitulo = { peso: cab.peso && `dom ${diaMes(cab.peso)}`, pesoMie: cab.pesoMie && `mié ${diaMes(cab.pesoMie)}` }
  const porCol = id => setOrden(o => ({ col: id, asc: o.col === id ? !o.asc : true }))
  const flechaOrden = id => orden.col === id ? (orden.asc ? ' ↑' : ' ↓') : ''

  const th = { padding: '6px 5px', fontWeight: 500, fontSize: '11px', color: GRIS, textAlign: 'center', whiteSpace: 'nowrap', cursor: 'pointer', userSelect: 'none' }
  const td = { padding: '8px 5px', fontSize: '12.5px', textAlign: 'center', borderTop: '0.5px solid #eef3f7', whiteSpace: 'nowrap' }
  const sep = { borderLeft: '0.5px solid #e6edf3' }
  const primeraDe = c => cols.find(x => x.grupo === c.grupo) === c
  const nCols = cols.length + (conFinca ? 2 : 1)

  return (
    <div style={{ overflowX: 'auto', background: 'white', borderRadius: '10px', border: '0.5px solid ' + BORDE }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: conFinca ? '1100px' : '1000px' }}>
        <thead>
          <tr>
            <th colSpan={conFinca ? 2 : 1} />
            {grupos.map(g => (
              <th key={g} colSpan={cols.filter(c => c.grupo === g).length} style={{ ...th, cursor: 'default', color: NAVY, borderBottom: '0.5px solid ' + BORDE, ...sep }}>{g}</th>
            ))}
          </tr>
          <tr>
            {conFinca && <th onClick={() => porCol('finca')} style={{ ...th, textAlign: 'left', paddingLeft: '12px' }}>Finca{flechaOrden('finca')}</th>}
            <th onClick={() => porCol('piscina')} style={{ ...th, textAlign: 'left', paddingLeft: conFinca ? '8px' : '12px' }}>Piscina{flechaOrden('piscina')}</th>
            {cols.map(c => (
              <th key={c.id} title={c.title} onClick={() => porCol(c.id)} style={{ ...th, ...(primeraDe(c) ? sep : {}), textAlign: c.izq ? 'left' : 'center' }}>{c.txt}{flechaOrden(c.id)}{bajoTitulo[c.id] && <div style={{ fontSize: '10px', fontWeight: 400 }}>{bajoTitulo[c.id]}</div>}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lista.map(({ p, f: base }) => {
            const on = abierta === p.ciclo_id
            const g = guardadas[p.ciclo_id]
            const recien = g && g.de === origen.get(p.ciclo_id) ? g.n : undefined   // al recargar manda la base
            const real = recien ?? base.tolvas
            const f = conPrueba(base, prueba[p.ciclo_id] ?? recien)
            return (
              <Fragment key={p.ciclo_id}>
                <tr onClick={() => setAbierta(on ? null : p.ciclo_id)} onDoubleClick={() => onEstimacion && onEstimacion(p)}
                  title="Clic: detalle · Doble clic: Estimación completa" style={{ cursor: 'pointer', background: 'white', fontWeight: on ? 500 : 400 }}>
                  {conFinca && <td style={{ ...td, textAlign: 'left', paddingLeft: '12px', color: GRIS }}>{p.finca}</td>}
                  <td style={{ ...td, textAlign: 'left', paddingLeft: conFinca ? '8px' : '12px', fontWeight: 500, color: NAVY }}>
                    <span style={{ display: 'inline-block', width: '7px', height: '7px', borderRadius: '50%', marginRight: '7px', background: ({ verde: '#1D9E75', amarillo: '#D99A2B', rojo: '#C94A48' })[p.estado] || '#a9b6c2' }} />
                    {p.piscina}
                    {Number(p.hectareas) > 0 && <span style={{ fontWeight: 400, fontSize: '11px', color: GRIS, marginLeft: '6px' }}>{Number(p.hectareas).toLocaleString('es-EC', { maximumFractionDigits: 2 })} ha</span>}
                  </td>
                  {cols.map(c => <td key={c.id} style={{ ...td, ...(primeraDe(c) ? sep : {}), textAlign: c.izq ? 'left' : 'center' }}>{c.id !== 'tolvas' ? c.v(f, cab) : (
                    <EditorTolvas real={real} txt={prueba[p.ciclo_id]} puedeGuardar={puedeGuardar(p.finca_id)} estado={estados[p.ciclo_id]}
                      onCambiar={v => { setPrueba(o => ({ ...o, [p.ciclo_id]: v })); setEstados(o => sin(o, p.ciclo_id)) }}
                      onGuardar={() => guardar(p)} onDeshacer={() => deshacer(p.ciclo_id)} />
                  )}</td>)}
                </tr>
                {on && (
                  <tr><td colSpan={nCols} style={{ padding: '4px 10px 14px', background: 'white' }}>
                    <div style={{ background: 'white', border: '0.5px solid #c9d6e2', borderRadius: '8px', padding: '12px 14px' }}>
                      <Detalle p={p} f={f} />
                      <div style={{ display: 'flex', gap: '16px', marginTop: '10px' }}>
                        <button onClick={() => onPiscina && onPiscina(p)} style={enlace}>Ver gráfico y plata ›</button>
                        <button onClick={() => onEstimacion && onEstimacion(p)} style={enlace}>Abrir Estimación completa ›</button>
                      </div>
                    </div>
                  </td></tr>
                )}
              </Fragment>
            )
          })}
          {lista.length === 0 && <tr><td colSpan={nCols} style={{ ...td, color: GRIS, padding: '18px' }}>Ninguna piscina con estos filtros.</td></tr>}
        </tbody>
      </table>
    </div>
  )
}

// Detalle de la fila: lo que no entra en la tabla.
export function Detalle({ p, f }) {
  const item = (l, v, sub) => (
    <div style={{ minWidth: '130px' }}>
      <div style={{ fontSize: '11px', color: GRIS }}>{l}</div>
      <div style={{ fontSize: '13.5px', color: NAVY, fontWeight: 500 }}>{v}</div>
      {sub && <div style={{ fontSize: '11px', color: GRIS }}>{sub}</div>}
    </div>
  )
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px 26px' }}>
      {item('Estado', <Pill tono={p.estado}>{p.motivo}</Pill>)}
      {item('Vino de', f.vino.length ? [...new Set(f.vino.map(v => v.piscina))].join(' + ') : 'Siembra directa',
        <>
          {f.vino.map((v, i) => <div key={i}>{diaMes(v.fecha)} · {num0(v.cantidad)}{v.gramaje ? ` · ${v.gramaje.toLocaleString('es-EC')} g` : ''}</div>)}
          {f.origen && <div>{f.origen.lab ? `Larva ${f.origen.lab}` : 'Larva'}{f.origen.siembra ? `, sembrada ${diaMes(f.origen.siembra)}` : ''}</div>}
        </>)}
      {item('Densidad inicial', f.densHa ? `${num0(f.densHa)}/ha` : '—', f.densM2 ? `${num1(f.densM2)} por m²` : null)}
      {item('Total sembrado', f.sembrado ? num0(f.sembrado) : '—', f.sembrado ? 'animales que entraron a la piscina' : null)}
      {f.salidas.length > 0 && item('Salió', f.salieron ? num0(f.salieron) : 'Raleo',
        f.salidas.map((s, i) => <div key={i}>{diaMes(s.fecha)} · {s.tipo === 'raleo'
          ? `raleo${s.libras ? ` de ${num0(s.libras)} lb` : ''}`
          : `${num0(s.cantidad)} a ${s.a.join(', ') || '—'}`}</div>))}
      {f.quedan != null && item('Quedan', num0(f.quedan), f.quedanM2 != null ? `${num1(f.quedanM2)} por m²` : null)}
      {item('Consumo acumulado', f.consAcum != null ? `${num0(f.consAcum)} lb` : '—')}
      {item('Debe comer por día', f.debe ? `${sacos(f.debe.med)} sacos` : '—', f.debe ? `mín ${sacos(f.debe.min)} · máx ${sacos(f.debe.max)}` : null)}
      {item('Alimento de la semana', f.cons7 != null ? `${num0(f.cons7)} lb` : '—', '7 días hasta ayer, total de la piscina')}
      {item('Alimento por tolva', f.lbTolva != null ? `${num0(f.lbTolva)} lb/día` : '—', f.tolvas ? null : 'sin número de tolvas cargado')}
      {item('Teórico (domingo)', f.teorico != null ? `${num1(f.teorico)} g` : '—', f.teoDif != null ? `${signo(f.teoDif)} g vs real` : null)}
    </div>
  )
}

