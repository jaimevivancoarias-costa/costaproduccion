import { useState, useMemo, useRef, useEffect } from 'react'
import { MESES } from '../lib/fechas'
import { mesDe } from '../lib/ccResumen'
import { NAVY, AZUL, GRIS, VERDE, AMBAR, ROJO, BORDE, card } from './ccUi'

// Gráfica armable del Resumen de producción: eliges QUÉ medir, cómo AGRUPAR y el tipo.
// Trabaja con las piscinas que dejan pasar los filtros de arriba (+ Filtrar).

const n0 = n => Math.round(n).toLocaleString('es-EC')
const nd = (n, d) => n.toLocaleString('es-EC', { minimumFractionDigits: d, maximumFractionDigits: d })
const num = v => (v == null || v === '' || isNaN(Number(v)) ? null : Number(v))

const ESTADOS = [
  ['verde', 'En ritmo', VERDE], ['amarillo', 'Vigilar', AMBAR], ['rojo', 'Atrasada', ROJO], ['gris', 'Sin datos', '#9fb0bf'],
]
const colorEstado = e => (ESTADOS.find(x => x[0] === e) || ESTADOS[3])[2]

// Qué se puede medir. get(r) → número o null. agg por defecto: 'prom' o 'suma'.
export const MEDIDAS = [
  { id: 'peso', txt: 'Peso actual (g)', d: 1, u: ' g', get: r => num(r.p.peso), agg: 'prom' },
  { id: 'desv', txt: 'Peso vs curva (g)', d: 1, u: ' g', signo: true, get: r => num(r.p.desv_g), agg: 'prom' },
  { id: 'desvpct', txt: 'Peso vs curva (%)', d: 0, u: '%', signo: true, get: r => (num(r.p.desv_pct) != null ? num(r.p.desv_pct) * 100 : null), agg: 'prom' },
  { id: 'desemp', txt: 'Desempeño (% de lo esperado)', d: 0, u: '%', get: r => (num(r.p.desemp) != null ? num(r.p.desemp) * 100 : null), agg: 'prom' },
  { id: 'crec', txt: 'Crecimiento semanal (g)', d: 1, u: ' g', get: r => num(r.f.incSem), agg: 'prom' },
  { id: 'ultsem', txt: 'Crec. sem (g/sem, última semana)', d: 1, u: ' g', get: r => num(r.crec?.ultSem), agg: 'prom' },
  { id: 'isp2', txt: 'ISP 2 sem (g/sem)', d: 1, u: ' g', get: r => num(r.crec?.isp2), agg: 'prom' },
  { id: 'isp', txt: 'ISP prom. (g/sem, todo el cultivo)', d: 1, u: ' g', get: r => num(r.crec?.isp), agg: 'prom' },
  { id: 'diario', txt: 'Crec. diario (g/día)', d: 2, u: ' g', get: r => num(r.crec?.diario), agg: 'prom' },
  { id: 'teo', txt: 'Peso teórico (g)', d: 1, u: ' g', get: r => num(r.f.teorico), agg: 'prom' },
  { id: 'teodif', txt: 'Peso − teórico (g)', d: 1, u: ' g', signo: true, get: r => num(r.f.teoDif), agg: 'prom' },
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
const medida = id => MEDIDAS.find(m => m.id === id)

// Cómo se puede agrupar.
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

function Campo({ t, children }) { return <div><div style={lbl}>{t}</div>{children}</div> }

function Opciones({ valor, onCambio, opciones }) {
  return (
    <span style={{ display: 'inline-flex', border: '0.5px solid ' + BORDE, borderRadius: '9px', overflow: 'hidden', background: 'white' }}>
      {opciones.map(([id, txt]) => (
        <button key={id} onClick={() => onCambio(id)} style={{ padding: '8px 13px', fontSize: '13px', fontFamily: 'inherit', border: 'none', cursor: 'pointer', background: valor === id ? NAVY : 'white', color: valor === id ? 'white' : GRIS }}>{txt}</button>
      ))}
    </span>
  )
}

// Casillas desplegables (vacío = todas).
function Multi({ todas, opciones, valor, onCambio }) {
  const [abierto, setAbierto] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!abierto) return
    const fuera = e => { if (ref.current && !ref.current.contains(e.target)) setAbierto(false) }
    document.addEventListener('mousedown', fuera)
    return () => document.removeEventListener('mousedown', fuera)
  }, [abierto])
  const s = new Set(valor)
  const txt = !valor.length ? todas : valor.length <= 2 ? opciones.filter(o => s.has(o.id)).map(o => o.nombre).join(', ') : `${valor.length} elegidas`
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button type="button" onClick={() => setAbierto(a => !a)} style={{ ...sel, cursor: 'pointer' }}>{txt} <span style={{ fontSize: '10px', color: GRIS }}>▾</span></button>
      {abierto && (
        <div style={{ position: 'absolute', top: '100%', left: 0, marginTop: '4px', zIndex: 20, background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '10px', boxShadow: '0 6px 18px rgba(12,39,66,.12)', minWidth: '190px', maxHeight: '320px', overflowY: 'auto', padding: '6px' }}>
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

// Escala "bonita" para los ejes.
function escala(min, max, n = 5) {
  if (!(max > min)) { max = min + 1 }
  const paso0 = (max - min) / n, mag = Math.pow(10, Math.floor(Math.log10(paso0)))
  const paso = [1, 2, 2.5, 5, 10].map(k => k * mag).find(p => p >= paso0) || mag * 10
  const a = Math.floor(min / paso) * paso, b = Math.ceil(max / paso) * paso
  const ticks = []
  for (let t = a; t <= b + paso / 2; t += paso) ticks.push(Math.round(t * 1e6) / 1e6)
  return { a, b, ticks }
}

const PALETA = [AZUL, '#2E9C8A', '#C98A2B']

// Una columna de barras por cada medida (cada una con su propia escala), una fila por grupo.
function Barras({ filas, ms, colorDe }) {
  const W = 940, izq = 200, alto = 30, enc = ms.length > 1 ? 26 : 0
  const H = filas.length * alto + 34 + enc
  const ancho = (W - izq) / ms.length
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }} role="img">
      {filas.map((d, i) => (
        <text key={'n' + d.k} x={izq - 10} y={enc + i * alto + 19} textAnchor="end" fontSize="12.5" fill={NAVY}>{d.nombre.length > 28 ? d.nombre.slice(0, 27) + '…' : d.nombre}</text>
      ))}
      {ms.map((m, j) => {
        const x0 = izq + j * ancho, aw = ancho - (ms.length > 1 ? 56 : 112)
        const vals = filas.map(d => d.v[j]).filter(v => v != null)
        const { a, b, ticks } = escala(Math.min(0, ...vals), Math.max(0, ...vals), ms.length > 2 ? 3 : 5)
        const X = v => x0 + (v - a) / (b - a) * aw
        return (
          <g key={m.id}>
            {ms.length > 1 && <text x={x0} y={14} fontSize="12" fontWeight="600" fill={PALETA[j % 3]}>{m.txt.length > 30 ? m.txt.slice(0, 29) + '…' : m.txt}</text>}
            {ticks.map(t => (
              <g key={t}>
                <line x1={X(t)} x2={X(t)} y1={enc} y2={H - 26} stroke={t === 0 ? '#b9c6d2' : '#eef3f7'} />
                <text x={X(t)} y={H - 10} textAnchor="middle" fontSize="11" fill={GRIS}>{nd(t, Math.abs(t) < 10 && m.d ? 1 : 0)}</text>
              </g>
            ))}
            {filas.map((d, i) => {
              const v = d.v[j], y = enc + i * alto + 5
              if (v == null) return <text key={d.k} x={X(0) + 6} y={y + 14} fontSize="12" fill="#c9d3dc">—</text>
              const xa = X(Math.min(0, v)), xb = X(Math.max(0, v))
              return (
                <g key={d.k}>
                  <title>{`${d.nombre} · ${m.txt}: ${fmt(m, v)} · ${d.n} ${d.n === 1 ? 'piscina' : 'piscinas'}`}</title>
                  <rect x={xa} y={y} width={Math.max(2, xb - xa)} height={20} rx={5} fill={ms.length > 1 ? PALETA[j % 3] : colorDe(d)} />
                  <text x={xb + 7} y={y + 14} fontSize="12" fill={NAVY} fontWeight="500">{fmt(m, v)}{j === 0 && d.n > 1 && ms.length === 1 ? <tspan fill={GRIS} fontWeight="400" fontSize="11"> · {d.n}</tspan> : null}</text>
                </g>
              )
            })}
          </g>
        )
      })}
    </svg>
  )
}

function Puntos({ datos, mx, my }) {
  const W = 940, H = 440, L = 64, R = 24, T = 16, B = 52
  const ex = escala(Math.min(...datos.map(d => d.x)), Math.max(...datos.map(d => d.x)), 6)
  const ey = escala(Math.min(...datos.map(d => d.y)), Math.max(...datos.map(d => d.y)), 6)
  const X = v => L + (v - ex.a) / (ex.b - ex.a) * (W - L - R)
  const Y = v => H - B - (v - ey.a) / (ey.b - ey.a) * (H - T - B)
  const [on, setOn] = useState(null)
  const tk = (v, m) => nd(v, m.d > 1 ? 1 : Math.abs(v) < 10 && m.d ? 1 : 0)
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

export default function GraficaResumen({ filas }) {
  const [tipo, setTipo] = useState('barras')
  const [ys, setYs] = useState(['peso'])
  const [xm, setXm] = useState('dias')
  const [grupo, setGrupo] = useState('finca')
  const [agg, setAgg] = useState('prom')
  const [fincasSel, setFincasSel] = useState([])
  const [estadosSel, setEstadosSel] = useState([])
  const [orden, setOrden] = useState('valor')

  const fincas = useMemo(() => [...new Map(filas.map(r => [r.p.finca_id, { id: r.p.finca_id, nombre: r.p.finca }])).values()].sort((a, b) => a.nombre.localeCompare(b.nombre)), [filas])
  const rs = useMemo(() => filas.filter(r => (!fincasSel.length || fincasSel.includes(r.p.finca_id)) && (!estadosSel.length || estadosSel.includes(r.p.estado || 'gris'))), [filas, fincasSel, estadosSel])

  const y = ys[0]
  const mss = ys.map(medida)
  const my = mss[0], mx = medida(xm)
  const gdef = GRUPOS.find(g => g[0] === grupo)

  // Una fila del gráfico por grupo; v = un valor por cada medida elegida.
  const aggDe = m => (m.soloSuma ? 'suma' : agg)
  const grupos = useMemo(() => {
    const m = new Map()
    for (const r of rs) { const k = gdef[2](r); if (!m.has(k)) m.set(k, []); m.get(k).push(r) }
    return [...m.entries()].map(([k, g]) => ({
      k, nombre: grupo === 'mes' ? nombreMes(k) : k, n: g.length,
      v: mss.map(me => agrega(g.map(me.get), aggDe(me))),
      x: agrega(g.map(mx.get), mx.soloSuma ? 'suma' : agg),
      estado: g.length === 1 ? (g[0].p.estado || 'gris') : null,
    }))
  }, [rs, grupo, ys.join(','), xm, agg])

  const barras = useMemo(() => {
    const d = grupos.filter(g => g.v.some(v => v != null))
    return d.sort((a, b) => grupo === 'mes' ? a.k.localeCompare(b.k) : orden === 'nombre' ? a.nombre.localeCompare(b.nombre, 'es', { numeric: true }) : (b.v[0] ?? -Infinity) - (a.v[0] ?? -Infinity))
  }, [grupos, grupo, orden])
  const puntos = useMemo(() => grupos.filter(g => g.v[0] != null && g.x != null).map(g => ({ k: g.k, nombre: g.nombre, x: g.x, y: g.v[0], color: g.estado ? colorEstado(g.estado) : AZUL })), [grupos])

  const porQue = gdef[1].toLowerCase().replace(' (una por una)', '')
  const titulo = tipo === 'barras'
    ? (mss.length > 1 ? `${mss.map(m => m.txt).join(' · ')} por ${porQue}` : `${my.soloSuma ? 'Número de piscinas' : `${AGG[aggDe(my)]} de ${my.txt.toLowerCase()}`} por ${porQue}`)
    : `${my.txt} contra ${mx.txt.toLowerCase()}`

  return (
    <div>
      <div style={{ ...card, padding: '16px 18px', marginBottom: '14px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px 18px', alignItems: 'flex-end' }}>
          <Campo t="Tipo de gráfica"><Opciones valor={tipo} onCambio={setTipo} opciones={[['barras', 'Barras'], ['puntos', 'Puntos']]} /></Campo>
          <Campo t={tipo === 'barras' ? 'Qué medir' : 'Eje vertical'}>
            <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
              {(tipo === 'barras' ? ys : ys.slice(0, 1)).map((id, i) => (
                <span key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <select value={id} onChange={e => setYs(a => a.map((v, k) => (k === i ? e.target.value : v)))} style={sel}>{MEDIDAS.map(m => <option key={m.id} value={m.id}>{m.txt}</option>)}</select>
                  {tipo === 'barras' && ys.length > 1 && <button type="button" title="Quitar esta medida" onClick={() => setYs(a => a.filter((_, k) => k !== i))} style={{ border: 'none', background: 'none', color: GRIS, cursor: 'pointer', fontSize: '16px', padding: '0 2px' }}>×</button>}
                </span>
              ))}
              {tipo === 'barras' && ys.length < 3 && (
                <button type="button" onClick={() => setYs(a => [...a, MEDIDAS.find(m => !a.includes(m.id)).id])} style={{ ...sel, cursor: 'pointer', color: AZUL, borderStyle: 'dashed' }}>+ Agregar otra medida</button>
              )}
            </div>
          </Campo>
          {tipo === 'puntos' && (
            <Campo t="Eje horizontal">
              <select value={xm} onChange={e => setXm(e.target.value)} style={sel}>{MEDIDAS.filter(m => !m.soloSuma).map(m => <option key={m.id} value={m.id}>{m.txt}</option>)}</select>
            </Campo>
          )}
          <Campo t={tipo === 'barras' ? 'Agrupar por' : 'Un punto por'}>
            <select value={grupo} onChange={e => setGrupo(e.target.value)} style={sel}>{GRUPOS.map(g => <option key={g[0]} value={g[0]}>{g[1]}</option>)}</select>
          </Campo>
          {grupo !== 'piscina' && mss.some(m => !m.soloSuma) && (
            <Campo t="Cómo juntar"><select value={agg} onChange={e => setAgg(e.target.value)} style={sel}>{Object.entries(AGG).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Campo>
          )}
          {tipo === 'barras' && grupo !== 'mes' && (
            <Campo t="Orden"><Opciones valor={orden} onCambio={setOrden} opciones={[['valor', 'Mayor a menor'], ['nombre', 'Por nombre']]} /></Campo>
          )}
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
        <div style={{ fontSize: '15px', fontWeight: 500, color: NAVY, marginBottom: '2px' }}>{titulo[0].toUpperCase() + titulo.slice(1)}</div>
        <div style={{ fontSize: '12px', color: GRIS, marginBottom: '14px' }}>
          {rs.length} {rs.length === 1 ? 'piscina' : 'piscinas'}
          {tipo === 'puntos' && ' · el color del punto es el estado de la piscina cuando es una sola'}
          {tipo === 'barras' && grupo === 'piscina' && mss.length === 1 && ' · el color es el estado de la piscina'}
          {tipo === 'barras' && mss.length > 1 && ' · cada medida tiene su propia escala'}
        </div>
        {tipo === 'barras' && (barras.length
          ? <Barras filas={barras} ms={mss} colorDe={d => (d.estado ? colorEstado(d.estado) : AZUL)} />
          : <div style={{ color: GRIS, fontSize: '13px', padding: '30px 0', textAlign: 'center' }}>No hay datos de esta medida con lo que filtraste.</div>)}
        {tipo === 'puntos' && (puntos.length
          ? <Puntos datos={puntos} mx={mx} my={my} />
          : <div style={{ color: GRIS, fontSize: '13px', padding: '30px 0', textAlign: 'center' }}>No hay datos de estas dos medidas con lo que filtraste.</div>)}
        {tipo === 'puntos' && (
          <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', marginTop: '10px', fontSize: '12px', color: GRIS }}>
            {ESTADOS.map(e => <span key={e[0]} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}><i style={{ width: '9px', height: '9px', borderRadius: '50%', background: e[2], display: 'inline-block' }} />{e[1]}</span>)}
          </div>
        )}
      </div>
    </div>
  )
}
