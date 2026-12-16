import { useState, useMemo, useRef, useEffect } from 'react'
import { MESES, corta } from '../lib/fechas'
import { mesDe } from '../lib/ccResumen'
import { lineaTiempo } from '../lib/ccSerie'
import { NAVY, AZUL, GRIS, VERDE, AMBAR, ROJO, BORDE, card } from './ccUi'

// Gráfica armable del Resumen de producción. Empieza vacía: vas agregando medidas
// (cada una se dibuja al instante en la MISMA gráfica) y eliges si comparar piscinas
// entre sí o verlas en el tiempo. Trabaja con las piscinas que dejan pasar los
// filtros de arriba (+ Filtrar) y los de este panel.

const nd = (n, d) => n.toLocaleString('es-EC', { minimumFractionDigits: d, maximumFractionDigits: d })
const num = v => (v == null || v === '' || isNaN(Number(v)) ? null : Number(v))

const ESTADOS = [
  ['verde', 'En ritmo', VERDE], ['amarillo', 'Vigilar', AMBAR], ['rojo', 'Atrasada', ROJO], ['gris', 'Sin datos', '#9fb0bf'],
]
const colorEstado = e => (ESTADOS.find(x => x[0] === e) || ESTADOS[3])[2]
const PALETA = [AZUL, '#2E9C8A', '#C98A2B']
const PALETA_ENT = [AZUL, '#2E9C8A', '#C98A2B', '#8A5BB5', '#C2476B', '#4C7A34', '#D0652B', '#5B6B7C']
const RAYAS = ['', '7 4', '2 3']
const MAX_MEDIDAS = 3

// Qué se puede medir al comparar piscinas. get(r) → número o null.
export const MEDIDAS = [
  { id: 'peso', txt: 'Peso actual (g)', d: 1, u: ' g', get: r => num(r.p.peso), agg: 'prom' },
  { id: 'teo', txt: 'Peso teórico (g)', d: 1, u: ' g', get: r => num(r.f.teorico), agg: 'prom' },
  { id: 'teodif', txt: 'Peso − teórico (g)', d: 1, u: ' g', signo: true, get: r => num(r.f.teoDif), agg: 'prom' },
  { id: 'desv', txt: 'Peso vs curva (g)', d: 1, u: ' g', signo: true, get: r => num(r.p.desv_g), agg: 'prom' },
  { id: 'desvpct', txt: 'Peso vs curva (%)', d: 0, u: '%', signo: true, get: r => (num(r.p.desv_pct) != null ? num(r.p.desv_pct) * 100 : null), agg: 'prom' },
  { id: 'desemp', txt: 'Desempeño (% de lo esperado)', d: 0, u: '%', get: r => (num(r.p.desemp) != null ? num(r.p.desemp) * 100 : null), agg: 'prom' },
  { id: 'ultsem', txt: 'Crec. sem (g/sem, última semana)', d: 1, u: ' g', get: r => num(r.crec?.ultSem), agg: 'prom' },
  { id: 'isp2', txt: 'ISP 2 sem (g/sem)', d: 1, u: ' g', get: r => num(r.crec?.isp2), agg: 'prom' },
  { id: 'isp', txt: 'ISP prom. (g/sem, todo el cultivo)', d: 1, u: ' g', get: r => num(r.crec?.isp), agg: 'prom' },
  { id: 'diario', txt: 'Crec. diario (g/día)', d: 2, u: ' g', get: r => num(r.crec?.diario), agg: 'prom' },
  { id: 'dias', txt: 'Días de cultivo', d: 0, u: ' d', get: r => num(r.p.dias), agg: 'prom' },
  { id: 'bio', txt: 'Biomasa estimada (lb)', d: 0, u: ' lb', get: r => num(r.f.bio), agg: 'suma' },
  { id: 'lbha', txt: 'Libras por hectárea', d: 0, u: ' lb/ha', get: r => num(r.f.lbHa), agg: 'prom' },
  { id: 'fca', txt: 'FCA estimado', d: 2, u: '', get: r => num(r.f.fca), agg: 'prom' },
  { id: 'dens', txt: 'Densidad inicial (animales/ha)', d: 0, u: '', get: r => num(r.f.densHa), agg: 'prom' },
  { id: 'cons7', txt: 'Consumo de 7 días (lb)', d: 0, u: ' lb', get: r => num(r.f.cons7), agg: 'suma' },
  { id: 'lbdia', txt: 'Consumo por ha y día (lb)', d: 1, u: ' lb', get: r => num(r.f.lbHaDia), agg: 'prom' },
  { id: 'tolva', txt: 'Libras por tolva y día', d: 0, u: ' lb', get: r => num(r.f.lbTolva), agg: 'prom' },
  { id: 'ha', txt: 'Hectáreas', d: 1, u: ' ha', get: r => num(r.p.hectareas), agg: 'suma' },
  { id: 'n', txt: 'Número de piscinas', d: 0, u: '', get: () => 1, agg: 'suma', soloSuma: true },
]
// Qué se puede ver en el tiempo (semana a semana, solo pesos de domingo).
export const MEDIDAS_TIEMPO = [
  { id: 'peso', txt: 'Peso real (g)', d: 1, u: ' g' },
  { id: 'teo', txt: 'Peso teórico (g)', d: 1, u: ' g' },
  { id: 'difteo', txt: 'Peso − teórico (g)', d: 1, u: ' g', signo: true },
  { id: 'crec', txt: 'Crecimiento semanal (g/sem)', d: 1, u: ' g' },
  { id: 'isp', txt: 'ISP acumulado (g/sem)', d: 1, u: ' g' },
  { id: 'diario', txt: 'Crec. diario acumulado (g/día)', d: 2, u: ' g' },
]
// Medidas de la misma familia comparten eje; las demás van al eje derecho.
const FAM = { ultsem: 'g/sem', isp2: 'g/sem', isp: 'g/sem', crec: 'g/sem', diario: 'g/día', lbdia: 'lb/ha/día', tolva: 'lb/tolva', fca: 'fca', dens: 'dens', n: 'n' }
const famDe = m => FAM[m.id] || (m.u.trim() || m.id)

const GRUPOS = [
  ['finca', 'Finca', r => r.p.finca],
  ['piscina', 'Piscina (una por una)', r => `${r.p.finca} · ${r.p.piscina}`],
  ['lab', 'Laboratorio', r => r.lab || 'Sin laboratorio'],
  ['mes', 'Mes de entrada', r => mesDe(r.p.entrada) || 'Sin fecha'],
  ['alimento', 'Alimento', r => r.x?.producto || 'Sin alimento'],
  ['zona', 'Zona', r => (r.x?.zona === 'puna' ? 'Puná' : r.x?.zona === 'jambeli' ? 'Jambelí' : r.x?.zona || 'Sin zona')],
  ['estado', 'Estado', r => (ESTADOS.find(e => e[0] === r.p.estado) || ESTADOS[3])[1]],
]
const nombreMes = k => (/^\d{4}-\d{2}$/.test(k) ? `${MESES[Number(k.slice(5, 7)) - 1].slice(0, 3)} ${k.slice(2, 4)}` : k)

const AGG = { prom: 'Promedio', suma: 'Suma', max: 'Máximo', min: 'Mínimo' }
function agrega(vals, modo) {
  const v = vals.filter(x => x != null)
  if (!v.length) return null
  if (modo === 'suma') return v.reduce((a, b) => a + b, 0)
  if (modo === 'max') return Math.max(...v)
  if (modo === 'min') return Math.min(...v)
  return v.reduce((a, b) => a + b, 0) / v.length
}
const fmt = (m, v) => (v == null ? '—' : (m.signo && v > 0 ? '+' : '') + nd(v, m.d) + m.u)

const sel = { padding: '8px 11px', fontSize: '13px', fontFamily: 'inherit', border: '0.5px solid ' + BORDE, borderRadius: '9px', background: 'white', color: NAVY }
const lbl = { fontSize: '11.5px', color: GRIS, marginBottom: '4px' }
const Campo = ({ t, children }) => <div><div style={lbl}>{t}</div>{children}</div>

function Opciones({ valor, onCambio, opciones }) {
  return (
    <span style={{ display: 'inline-flex', border: '0.5px solid ' + BORDE, borderRadius: '9px', overflow: 'hidden', background: 'white' }}>
      {opciones.map(([id, txt]) => (
        <button key={id} onClick={() => onCambio(id)} style={{ padding: '8px 13px', fontSize: '13px', fontFamily: 'inherit', border: 'none', cursor: 'pointer', background: valor === id ? NAVY : 'white', color: valor === id ? 'white' : GRIS }}>{txt}</button>
      ))}
    </span>
  )
}

// Cierra un desplegable al hacer clic fuera.
function useFuera(abierto, cerrar) {
  const ref = useRef(null)
  useEffect(() => {
    if (!abierto) return
    const fuera = e => { if (ref.current && !ref.current.contains(e.target)) cerrar() }
    document.addEventListener('mousedown', fuera)
    return () => document.removeEventListener('mousedown', fuera)
  }, [abierto])
  return ref
}

// Desplegable con casillas (vacío = todas).
function Multi({ todas, opciones, valor, onCambio }) {
  const [abierto, setAbierto] = useState(false)
  const ref = useFuera(abierto, () => setAbierto(false))
  const s = new Set(valor)
  const txt = !valor.length ? todas : valor.length <= 2 ? opciones.filter(o => s.has(o.id)).map(o => o.nombre).join(', ') : `${valor.length} elegidas`
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button type="button" onClick={() => setAbierto(a => !a)} style={{ ...sel, cursor: 'pointer' }}>{txt} <span style={{ fontSize: '10px', color: GRIS }}>▾</span></button>
      {abierto && (
        <div style={{ position: 'absolute', top: '100%', left: 0, marginTop: '4px', zIndex: 20, background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '10px', boxShadow: '0 6px 18px rgba(12,39,66,.12)', minWidth: '200px', maxHeight: '320px', overflowY: 'auto', padding: '6px' }}>
          <button type="button" onClick={() => onCambio([])} style={{ display: 'block', width: '100%', textAlign: 'left', border: 'none', background: !valor.length ? '#eef5fb' : 'none', padding: '7px 9px', borderRadius: '7px', fontFamily: 'inherit', fontSize: '13px', color: NAVY, cursor: 'pointer', fontWeight: 600 }}>{todas}</button>
          {opciones.map(o => (
            <label key={o.id} style={{ display: 'flex', alignItems: 'center', gap: '9px', padding: '7px 9px', fontSize: '13px', color: NAVY, cursor: 'pointer' }}>
              <input type="checkbox" checked={s.has(o.id)} onChange={() => onCambio(s.has(o.id) ? valor.filter(x => x !== o.id) : [...valor, o.id])} /> {o.nombre}
            </label>
          ))}
        </div>
      )}
    </div>
  )
}

// Botón "+ Agregar medida" con la lista de lo que se puede agregar.
function AgregarMedida({ opciones, usadas, lleno, onAgregar, destacado }) {
  const [abierto, setAbierto] = useState(false)
  const ref = useFuera(abierto, () => setAbierto(false))
  return (
    <div ref={ref} style={{ position: 'relative', display: 'inline-block' }}>
      <button type="button" disabled={lleno} onClick={() => setAbierto(a => !a)}
        style={{ ...sel, cursor: lleno ? 'default' : 'pointer', opacity: lleno ? 0.5 : 1, color: destacado ? 'white' : AZUL, background: destacado ? AZUL : 'white', borderColor: AZUL, borderStyle: destacado ? 'solid' : 'dashed', fontWeight: 500 }}>
        + Agregar medida
      </button>
      {abierto && (
        <div style={{ position: 'absolute', top: '100%', left: 0, marginTop: '4px', zIndex: 20, background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '10px', boxShadow: '0 6px 18px rgba(12,39,66,.12)', minWidth: '290px', maxHeight: '340px', overflowY: 'auto', padding: '6px' }}>
          {opciones.map(o => (
            <button key={o.id} type="button" disabled={usadas.includes(o.id)} onClick={() => { onAgregar(o.id); setAbierto(false) }}
              style={{ display: 'block', width: '100%', textAlign: 'left', border: 'none', background: 'none', padding: '8px 10px', borderRadius: '7px', fontFamily: 'inherit', fontSize: '13px', color: usadas.includes(o.id) ? '#b5c2ce' : NAVY, cursor: usadas.includes(o.id) ? 'default' : 'pointer' }}>
              {o.txt}{usadas.includes(o.id) ? ' ✓' : ''}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// Cada medida agregada: un chip con su color, el eje (izq./der.) y la x para quitarla.
function Chip({ color, txt, eje, puedeEje, onEje, onQuitar }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '6px 6px 6px 11px', border: '1px solid ' + color, background: color + '14', borderRadius: '999px', fontSize: '13px', color: NAVY }}>
      <i style={{ width: '10px', height: '10px', borderRadius: '50%', background: color, display: 'inline-block' }} />
      {txt}
      {puedeEje && <button type="button" onClick={onEje} title="Cambiar de eje: cada eje tiene su propia escala" style={{ border: '0.5px solid ' + BORDE, background: 'white', borderRadius: '999px', padding: '1px 8px', fontSize: '11px', color: GRIS, cursor: 'pointer', fontFamily: 'inherit' }}>eje {eje === 'R' ? 'der.' : 'izq.'}</button>}
      <button type="button" onClick={onQuitar} title="Quitar" style={{ border: 'none', background: 'none', color: GRIS, cursor: 'pointer', fontSize: '16px', lineHeight: 1, padding: '0 6px 0 2px' }}>×</button>
    </span>
  )
}

// Escala "bonita" para los ejes.
function escala(min, max, n = 5) {
  if (!(max > min)) max = min + 1
  const paso0 = (max - min) / n, mag = Math.pow(10, Math.floor(Math.log10(paso0)))
  const paso = [1, 2, 2.5, 5, 10].map(k => k * mag).find(p => p >= paso0) || mag * 10
  const a = Math.floor(min / paso) * paso, b = Math.ceil(max / paso) * paso
  const ticks = []
  for (let t = a; t <= b + paso / 2; t += paso) ticks.push(Math.round(t * 1e6) / 1e6)
  return { a, b, ticks }
}
const tk = (v, m) => nd(v, Math.abs(v) < 10 && m.d ? 1 : 0)

// Rango de cada eje (izq. / der.) con lo que se va a dibujar.
function ejes(series, valoresDe, n) {
  const out = {}
  for (const lado of ['L', 'R']) {
    const ss = series.filter(s => s.eje === lado)
    if (!ss.length) continue
    const vals = ss.flatMap(valoresDe)
    if (!vals.length) continue
    out[lado] = { ...escala(Math.min(0, ...vals), Math.max(0, ...vals), n), m: ss[0].m, color: ss.length === 1 || lado === 'R' ? ss[0].color : NAVY }
  }
  return out
}

function Leyenda({ items }) {
  return (
    <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', marginBottom: '8px', fontSize: '12.5px', color: NAVY }}>
      {items.map((it, i) => (
        <span key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          <svg width="22" height="10"><line x1="0" x2="22" y1="5" y2="5" stroke={it.color} strokeWidth="3" strokeDasharray={it.raya || ''} strokeLinecap="round" /></svg>{it.txt}
        </span>
      ))}
    </div>
  )
}

// Barras horizontales: una fila por grupo, una barra por medida en la misma fila.
function Barras({ filas, series }) {
  const W = 940, izq = 200, der = 90, top = 24
  const ns = series.length, alto = Math.max(28, ns * 17 + 10)
  const H = filas.length * alto + top + 34
  const ex = ejes(series, s => filas.map(f => f.v[s.i]).filter(v => v != null), 5)
  const X = (lado, v) => izq + (v - ex[lado].a) / (ex[lado].b - ex[lado].a) * (W - izq - der)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }} role="img">
      {ex.L && ex.L.ticks.map(t => (
        <g key={'l' + t}>
          <line x1={X('L', t)} x2={X('L', t)} y1={top} y2={H - 28} stroke={t === 0 ? '#b9c6d2' : '#eef3f7'} />
          <text x={X('L', t)} y={H - 12} textAnchor="middle" fontSize="11" fill={ex.L.color}>{tk(t, ex.L.m)}</text>
        </g>
      ))}
      {ex.R && ex.R.ticks.map(t => (
        <text key={'r' + t} x={X('R', t)} y={top - 8} textAnchor="middle" fontSize="11" fill={ex.R.color}>{tk(t, ex.R.m)}</text>
      ))}
      {!ex.L && ex.R && ex.R.ticks.map(t => <line key={'rl' + t} x1={X('R', t)} x2={X('R', t)} y1={top} y2={H - 28} stroke={t === 0 ? '#b9c6d2' : '#eef3f7'} />)}
      {filas.map((d, i) => {
        const y0 = top + i * alto
        return (
          <g key={d.k}>
            <text x={izq - 10} y={y0 + alto / 2 + 4} textAnchor="end" fontSize="12.5" fill={NAVY}>{d.nombre.length > 28 ? d.nombre.slice(0, 27) + '…' : d.nombre}</text>
            {series.map(s => {
              const v = d.v[s.i], y = y0 + 5 + s.i * 17
              if (v == null || !ex[s.eje]) return <text key={s.i} x={izq + 6} y={y + 12} fontSize="12" fill="#c9d3dc">—</text>
              const xa = X(s.eje, Math.min(0, v)), xb = X(s.eje, Math.max(0, v))
              const color = ns === 1 && d.estado ? colorEstado(d.estado) : s.color
              return (
                <g key={s.i}>
                  <title>{`${d.nombre} · ${s.m.txt}: ${fmt(s.m, v)} · ${d.n} ${d.n === 1 ? 'piscina' : 'piscinas'}`}</title>
                  <rect x={xa} y={y} width={Math.max(2, xb - xa)} height={14} rx={4} fill={color} />
                  <text x={xb + 6} y={y + 11} fontSize="11.5" fill={NAVY} fontWeight="500">{fmt(s.m, v)}{ns === 1 && d.n > 1 ? <tspan fill={GRIS} fontWeight="400" fontSize="10.5"> · {d.n}</tspan> : null}</text>
                </g>
              )
            })}
          </g>
        )
      })}
    </svg>
  )
}

// Puntos: la 1.ª medida va vertical y la 2.ª horizontal.
function Puntos({ datos, mx, my }) {
  const W = 940, H = 440, L = 64, R = 24, T = 16, B = 52
  const ex = escala(Math.min(...datos.map(d => d.x)), Math.max(...datos.map(d => d.x)), 6)
  const ey = escala(Math.min(...datos.map(d => d.y)), Math.max(...datos.map(d => d.y)), 6)
  const X = v => L + (v - ex.a) / (ex.b - ex.a) * (W - L - R)
  const Y = v => H - B - (v - ey.a) / (ey.b - ey.a) * (H - T - B)
  const [on, setOn] = useState(null)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }} role="img">
      {ey.ticks.map(t => (<g key={'y' + t}><line x1={L} x2={W - R} y1={Y(t)} y2={Y(t)} stroke="#eef3f7" /><text x={L - 8} y={Y(t) + 4} textAnchor="end" fontSize="11" fill={GRIS}>{tk(t, my)}</text></g>))}
      {ex.ticks.map(t => (<g key={'x' + t}><line x1={X(t)} x2={X(t)} y1={T} y2={H - B} stroke="#f4f7fa" /><text x={X(t)} y={H - B + 18} textAnchor="middle" fontSize="11" fill={GRIS}>{tk(t, mx)}</text></g>))}
      <text x={(L + W - R) / 2} y={H - 8} textAnchor="middle" fontSize="12" fill={GRIS}>{mx.txt}</text>
      <text transform={`translate(14 ${(T + H - B) / 2}) rotate(-90)`} textAnchor="middle" fontSize="12" fill={GRIS}>{my.txt}</text>
      {datos.map(d => (
        <g key={d.k} onMouseEnter={() => setOn(d.k)} onMouseLeave={() => setOn(null)}>
          <title>{`${d.nombre}\n${mx.txt}: ${fmt(mx, d.x)}\n${my.txt}: ${fmt(my, d.y)}`}</title>
          <circle cx={X(d.x)} cy={Y(d.y)} r={on === d.k ? 9 : 7} fill={d.color} fillOpacity={0.8} stroke="white" strokeWidth="1.5" />
          {on === d.k && <text x={X(d.x)} y={Y(d.y) - 13} textAnchor="middle" fontSize="12" fill={NAVY} fontWeight="500">{d.nombre}</text>}
        </g>
      ))}
    </svg>
  )
}

// Líneas en el tiempo: cada línea = una medida de un grupo de piscinas.
function Lineas({ lineas, ejeX, series }) {
  const W = 940, H = 440, L = 62, R = 62, T = 22, B = 50
  const tiempoDe = x => (ejeX === 'sem' ? x : new Date(x + 'T12:00:00').getTime())
  const xs = lineas.flatMap(l => l.pts.map(p => tiempoDe(p.x)))
  const xmin = Math.min(...xs), xmax = Math.max(...xs)
  const px = v => L + (xmax > xmin ? (v - xmin) / (xmax - xmin) : 0.5) * (W - L - R)
  const ex = ejes(series, s => lineas.filter(l => l.serie === s.i).flatMap(l => l.pts.map(p => p.y)), 6)
  const Y = (lado, v) => H - B - (v - ex[lado].a) / (ex[lado].b - ex[lado].a) * (H - T - B)
  const lado0 = ex.L ? 'L' : 'R'
  const marcas = useMemo(() => {
    if (ejeX === 'sem') { const paso = xmax - xmin > 14 ? 2 : 1; const o = []; for (let s = Math.ceil(xmin); s <= xmax; s += paso) o.push({ v: s, t: 'Sem ' + s }); return o }
    const fechas = [...new Set(lineas.flatMap(l => l.pts.map(p => p.x)))].sort()
    const cada = Math.max(1, Math.ceil(fechas.length / 8))
    return fechas.filter((_, i) => i % cada === 0).map(f => ({ v: tiempoDe(f), t: corta(f).slice(0, 5) }))
  }, [lineas, ejeX])
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }} role="img">
      {ex[lado0].ticks.map(t => (<g key={'a' + t}><line x1={L} x2={W - R} y1={Y(lado0, t)} y2={Y(lado0, t)} stroke={t === 0 ? '#b9c6d2' : '#eef3f7'} /><text x={L - 8} y={Y(lado0, t) + 4} textAnchor="end" fontSize="11" fill={ex[lado0].color}>{tk(t, ex[lado0].m)}</text></g>))}
      {ex.L && ex.R && ex.R.ticks.map(t => (<text key={'b' + t} x={W - R + 8} y={Y('R', t) + 4} textAnchor="start" fontSize="11" fill={ex.R.color}>{tk(t, ex.R.m)}</text>))}
      {marcas.map(m => (<g key={m.v}><line x1={px(m.v)} x2={px(m.v)} y1={T} y2={H - B} stroke="#f4f7fa" /><text x={px(m.v)} y={H - B + 18} textAnchor="middle" fontSize="11" fill={GRIS}>{m.t}</text></g>))}
      <text x={(L + W - R) / 2} y={H - 8} textAnchor="middle" fontSize="12" fill={GRIS}>{ejeX === 'sem' ? 'Semana de cultivo' : 'Fecha (domingos)'}</text>
      {lineas.map((l, i) => {
        const pts = l.pts.map(p => [px(tiempoDe(p.x)), Y(l.eje, p.y), p])
        return (
          <g key={i}>
            <polyline points={pts.map(q => q[0] + ',' + q[1]).join(' ')} fill="none" stroke={l.color} strokeWidth="2.5" strokeDasharray={l.raya} strokeLinejoin="round" strokeLinecap="round" />
            {pts.map((q, j) => (
              <circle key={j} cx={q[0]} cy={q[1]} r="3.6" fill={l.color} stroke="white" strokeWidth="1">
                <title>{`${l.nombre} · ${l.m.txt}\n${ejeX === 'sem' ? 'Semana ' + q[2].x : corta(q[2].x)}: ${fmt(l.m, q[2].y)}${q[2].n > 1 ? ` (promedio de ${q[2].n} piscinas)` : ''}`}</title>
              </circle>
            ))}
          </g>
        )
      })}
    </svg>
  )
}

const Vacio = ({ children }) => (
  <div style={{ border: '1.5px dashed ' + BORDE, borderRadius: '12px', color: GRIS, fontSize: '14px', padding: '56px 20px', textAlign: 'center', lineHeight: 1.6 }}>{children}</div>
)

export default function GraficaResumen({ filas, puntos = [] }) {
  const [modo, setModo] = useState('comparar')            // 'comparar' | 'tiempo'
  const [tipo, setTipo] = useState('barras')
  const [ysC, setYsC] = useState([])                      // medidas al comparar: [{ id, eje }]
  const [ysT, setYsT] = useState([])                      // medidas en el tiempo
  const [grupo, setGrupo] = useState('finca')
  const [agg, setAgg] = useState('prom')
  const [orden, setOrden] = useState('valor')
  const [fincasSel, setFincasSel] = useState([])
  const [estadosSel, setEstadosSel] = useState([])
  const [lineasPor, setLineasPor] = useState('total')     // 'total' | 'finca' | 'piscina'
  const [entSel, setEntSel] = useState([])
  const [ejeX, setEjeX] = useState('sem')                 // 'sem' | 'fecha'

  const fincas = useMemo(() => [...new Map(filas.map(r => [r.p.finca_id, { id: r.p.finca_id, nombre: r.p.finca }])).values()].sort((a, b) => a.nombre.localeCompare(b.nombre)), [filas])
  const rs = useMemo(() => filas.filter(r => (!fincasSel.length || fincasSel.includes(r.p.finca_id)) && (!estadosSel.length || estadosSel.includes(r.p.estado || 'gris'))), [filas, fincasSel, estadosSel])

  const tiempo = modo === 'tiempo'
  const ys = tiempo ? ysT : ysC, setYs = tiempo ? setYsT : setYsC
  const catalogo = tiempo ? MEDIDAS_TIEMPO : MEDIDAS
  const medidaDe = id => catalogo.find(m => m.id === id)
  const series = ys.map((y, i) => {
    const m = medidaDe(y.id), prim = medidaDe(ys[0].id)
    return { i, m, color: PALETA[i % 3], eje: y.eje || (famDe(m) === famDe(prim) ? 'L' : 'R') }
  })
  const agregar = id => setYs(a => [...a, { id, eje: null }])
  const quitar = i => setYs(a => a.filter((_, k) => k !== i))
  const cambiarEje = i => setYs(a => a.map((y, k) => (k === i ? { ...y, eje: series[i].eje === 'R' ? 'L' : 'R' } : y)))
  const clave = ys.map(y => y.id + (y.eje || '')).join(',')

  // ---------- Comparar piscinas ----------
  const gdef = GRUPOS.find(g => g[0] === grupo)
  const grupos = useMemo(() => {
    if (tiempo || !series.length) return []
    const m = new Map()
    for (const r of rs) { const k = gdef[2](r); if (!m.has(k)) m.set(k, []); m.get(k).push(r) }
    return [...m.entries()].map(([k, g]) => ({
      k, nombre: grupo === 'mes' ? nombreMes(k) : k, n: g.length,
      v: series.map(s => agrega(g.map(s.m.get), s.m.soloSuma ? 'suma' : agg)),
      estado: g.length === 1 ? (g[0].p.estado || 'gris') : null,
    }))
  }, [rs, grupo, agg, tiempo, clave])
  const barras = useMemo(() => grupos.filter(g => g.v.some(v => v != null)).sort((a, b) =>
    grupo === 'mes' ? a.k.localeCompare(b.k) : orden === 'nombre' ? a.nombre.localeCompare(b.nombre, 'es', { numeric: true }) : (b.v[0] ?? -Infinity) - (a.v[0] ?? -Infinity)), [grupos, grupo, orden])
  const datosPuntos = useMemo(() => (series.length > 1 ? grupos.filter(g => g.v[0] != null && g.v[1] != null).map(g => ({ k: g.k, nombre: g.nombre, y: g.v[0], x: g.v[1], color: g.estado ? colorEstado(g.estado) : AZUL })) : []), [grupos])

  // ---------- Ver en el tiempo ----------
  const opcionesEnt = useMemo(() => lineasPor === 'finca' ? fincas
    : rs.map(r => ({ id: r.p.ciclo_id, nombre: `${r.p.finca} · ${r.p.piscina}` })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { numeric: true })), [lineasPor, fincas, rs])
  const entidades = useMemo(() => {
    if (lineasPor === 'total') return [{ id: 't', nombre: rs.length === filas.length ? 'Todas las piscinas (promedio)' : 'Piscinas elegidas (promedio)', ciclos: rs.map(r => r.p.ciclo_id) }]
    const elegidas = entSel.length ? entSel : null
    if (lineasPor === 'finca') return fincas.filter(f => rs.some(r => r.p.finca_id === f.id) && (!elegidas || elegidas.includes(f.id))).map(f => ({ id: f.id, nombre: f.nombre, ciclos: rs.filter(r => r.p.finca_id === f.id).map(r => r.p.ciclo_id) }))
    return rs.filter(r => !elegidas || elegidas.includes(r.p.ciclo_id)).map(r => ({ id: r.p.ciclo_id, nombre: `${r.p.finca} · ${r.p.piscina}`, ciclos: [r.p.ciclo_id] }))
  }, [lineasPor, entSel, rs, fincas, filas.length])
  const nLineas = entidades.length * series.length
  const lineas = useMemo(() => {
    if (!tiempo || !series.length || nLineas > 8) return []
    const out = []
    entidades.forEach((e, ei) => series.forEach(s => {
      const pts = lineaTiempo(puntos, e.ciclos, s.m.id, ejeX)
      if (pts.length) out.push({ nombre: e.nombre, m: s.m, eje: s.eje, pts, color: entidades.length > 1 ? PALETA_ENT[ei % 8] : s.color, raya: entidades.length > 1 ? RAYAS[s.i % 3] : '', serie: s.i })
    }))
    return out
  }, [tiempo, entidades, clave, ejeX, puntos, nLineas])

  const porQue = gdef[1].toLowerCase().replace(' (una por una)', '')
  const titulo = !series.length ? '' : tiempo
    ? `${series.map(s => s.m.txt).join(' · ')} — ${ejeX === 'sem' ? 'por semana de cultivo' : 'por fecha'}`
    : tipo === 'puntos' ? (series.length > 1 ? `${series[0].m.txt} contra ${series[1].m.txt.toLowerCase()}` : series[0].m.txt)
      : `${series.map(s => s.m.txt).join(' · ')} por ${porQue}`

  return (
    <div>
      <div style={{ ...card, padding: '16px 18px', marginBottom: '14px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px 20px', alignItems: 'flex-end' }}>
          <Campo t="¿Qué quieres ver?"><Opciones valor={modo} onCambio={setModo} opciones={[['comparar', 'Comparar piscinas'], ['tiempo', 'Ver en el tiempo']]} /></Campo>
          {!tiempo && <Campo t="Tipo de gráfica"><Opciones valor={tipo} onCambio={setTipo} opciones={[['barras', 'Barras'], ['puntos', 'Puntos']]} /></Campo>}
          {!tiempo && (
            <Campo t={tipo === 'barras' ? 'Agrupar por' : 'Un punto por'}>
              <select value={grupo} onChange={e => setGrupo(e.target.value)} style={sel}>{GRUPOS.map(g => <option key={g[0]} value={g[0]}>{g[1]}</option>)}</select>
            </Campo>
          )}
          {!tiempo && grupo !== 'piscina' && series.some(s => !s.m.soloSuma) && (
            <Campo t="Cómo juntar"><select value={agg} onChange={e => setAgg(e.target.value)} style={sel}>{Object.entries(AGG).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Campo>
          )}
          {!tiempo && tipo === 'barras' && grupo !== 'mes' && (
            <Campo t="Orden"><Opciones valor={orden} onCambio={setOrden} opciones={[['valor', 'Mayor a menor'], ['nombre', 'Por nombre']]} /></Campo>
          )}
          {tiempo && (
            <>
              <Campo t="Una línea por"><Opciones valor={lineasPor} onCambio={v => { setLineasPor(v); setEntSel([]) }} opciones={[['total', 'Total'], ['finca', 'Finca'], ['piscina', 'Piscina']]} /></Campo>
              {lineasPor !== 'total' && (
                <Campo t={lineasPor === 'finca' ? 'Cuáles fincas' : 'Cuáles piscinas'}><Multi todas={lineasPor === 'finca' ? 'Todas las fincas' : 'Elige piscinas'} opciones={opcionesEnt} valor={entSel} onCambio={setEntSel} /></Campo>
              )}
              <Campo t="Eje horizontal"><Opciones valor={ejeX} onCambio={setEjeX} opciones={[['sem', 'Semana de cultivo'], ['fecha', 'Fecha']]} /></Campo>
            </>
          )}
        </div>

        {/* Lo que se va agregando */}
        <div style={{ marginTop: '14px', paddingTop: '14px', borderTop: '0.5px solid #eef3f7' }}>
          <div style={lbl}>Lo que va en la gráfica{tipo === 'puntos' && !tiempo ? ' · la 1.ª medida va vertical y la 2.ª horizontal' : ''}</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
            {series.map(s => <Chip key={s.i} color={s.color} txt={s.m.txt} eje={s.eje} puedeEje={series.length > 1 && !(tipo === 'puntos' && !tiempo)} onEje={() => cambiarEje(s.i)} onQuitar={() => quitar(s.i)} />)}
            <AgregarMedida opciones={catalogo} usadas={ys.map(y => y.id)} lleno={ys.length >= MAX_MEDIDAS} onAgregar={agregar} destacado={!ys.length} />
            {ys.length >= MAX_MEDIDAS && <span style={{ fontSize: '12px', color: GRIS }}>Máximo {MAX_MEDIDAS} medidas</span>}
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px 18px', alignItems: 'flex-end', marginTop: '14px', paddingTop: '14px', borderTop: '0.5px solid #eef3f7' }}>
          <Campo t="Fincas"><Multi todas="Todas las fincas" opciones={fincas} valor={fincasSel} onCambio={setFincasSel} /></Campo>
          <Campo t="Estado"><Multi todas="Todos los estados" opciones={ESTADOS.map(e => ({ id: e[0], nombre: e[1] }))} valor={estadosSel} onCambio={setEstadosSel} /></Campo>
          <div style={{ fontSize: '12px', color: GRIS, marginLeft: 'auto', maxWidth: '420px', lineHeight: 1.4 }}>
            Usa también los filtros de arriba (<b style={{ fontWeight: 500 }}>+ Filtrar</b>): días, gramaje, mes de entrada, alimento, zona.
          </div>
        </div>
      </div>

      <div style={{ ...card, padding: '18px 20px' }}>
        {!series.length ? (
          <Vacio>
            <b style={{ color: NAVY, fontWeight: 500, fontSize: '15px' }}>Tu gráfica está vacía</b><br />
            Toca <b style={{ fontWeight: 500 }}>+ Agregar medida</b> y elige lo que quieres ver. Cada medida que sumes se dibuja al instante aquí.<br />
            {tiempo ? 'Por ejemplo: peso real y peso teórico, semana a semana.' : 'Por ejemplo: peso actual y peso teórico por finca.'}
          </Vacio>
        ) : (
          <>
            <div style={{ fontSize: '15px', fontWeight: 500, color: NAVY, marginBottom: '2px' }}>{titulo[0].toUpperCase() + titulo.slice(1)}</div>
            <div style={{ fontSize: '12px', color: GRIS, marginBottom: '12px' }}>
              {rs.length} {rs.length === 1 ? 'piscina' : 'piscinas'}
              {!tiempo && tipo === 'barras' && series.some(s => s.eje === 'R') && ' · hay dos escalas: la de abajo y la de arriba (eje der.)'}
              {tiempo && series.some(s => s.eje === 'R') && ' · hay dos escalas: izquierda y derecha (eje der.)'}
              {!tiempo && tipo === 'barras' && grupo === 'piscina' && series.length === 1 && ' · el color es el estado de la piscina'}
            </div>
            {!tiempo && tipo === 'barras' && (
              <>
                {series.length > 1 && <Leyenda items={series.map(s => ({ color: s.color, txt: s.m.txt + (s.eje === 'R' ? ' (eje der.)' : '') }))} />}
                {barras.length ? <Barras filas={barras} series={series} /> : <Vacio>No hay datos de esta medida con lo que filtraste.</Vacio>}
              </>
            )}
            {!tiempo && tipo === 'puntos' && (series.length < 2
              ? <Vacio>Para los puntos agrega una <b style={{ fontWeight: 500 }}>segunda medida</b>: la primera va vertical y la segunda horizontal.</Vacio>
              : datosPuntos.length ? (
                <>
                  <Puntos datos={datosPuntos} mx={series[1].m} my={series[0].m} />
                  <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', marginTop: '10px', fontSize: '12px', color: GRIS }}>
                    {ESTADOS.map(e => <span key={e[0]} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}><i style={{ width: '9px', height: '9px', borderRadius: '50%', background: e[2], display: 'inline-block' }} />{e[1]}</span>)}
                  </div>
                </>
              ) : <Vacio>No hay datos de estas dos medidas con lo que filtraste.</Vacio>)}
            {tiempo && (nLineas > 8
              ? <Vacio>Son {nLineas} líneas y se vuelve ilegible. Elige menos {lineasPor === 'finca' ? 'fincas' : 'piscinas'} o quita alguna medida (máximo 8 líneas).</Vacio>
              : lineas.length ? (
                <>
                  <Leyenda items={entidades.length > 1
                    ? entidades.map((e, i) => ({ color: PALETA_ENT[i % 8], txt: e.nombre })).concat(series.length > 1 ? series.map(s => ({ color: GRIS, raya: RAYAS[s.i % 3], txt: s.m.txt + (s.eje === 'R' ? ' (eje der.)' : '') })) : [])
                    : series.map(s => ({ color: s.color, txt: s.m.txt + (s.eje === 'R' ? ' (eje der.)' : '') }))} />
                  <Lineas lineas={lineas} ejeX={ejeX} series={series} />
                  <div style={{ fontSize: '11.5px', color: GRIS, marginTop: '6px' }}>Solo cuentan los pesos de domingo. El teórico sale de lo que se escribe en Gramaje.</div>
                </>
              ) : <Vacio>No hay pesos de domingo para esto con lo que filtraste.</Vacio>)}
          </>
        )}
      </div>
    </div>
  )
}
