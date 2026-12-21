import { useState, useMemo, useRef, useEffect } from 'react'
import { MESES, corta } from '../lib/fechas'
import { mesDe } from '../lib/ccResumen'
import { PARAM } from '../lib/estimacion'
import { NAVY, AZUL, GRIS, VERDE, AMBAR, ROJO, BORDE, card } from './ccUi'

// Gráfica del Resumen de producción armada como una TABLA DINÁMICA:
//   Filas   = lo que quieres comparar (finca, piscina, laboratorio, semana de cultivo…)
//   Series  = (opcional) un segundo campo que parte cada fila en colores
//   Valores = lo que quieres medir (todas las columnas del resumen + índices de crecimiento)
// La gráfica se dibuja sola con lo que vas poniendo. Trabaja con las piscinas que dejan
// pasar los filtros de arriba (+ Filtrar) y los de este panel.

const nd = (n, d) => n.toLocaleString('es-EC', { minimumFractionDigits: d, maximumFractionDigits: d })
const num = v => (v == null || v === '' || isNaN(Number(v)) ? null : Number(v))
const sacos = n => (n == null ? null : n / PARAM.pesoSaco)   // mismo saco que Estimación

const ESTADOS = [
  ['verde', 'En ritmo', VERDE], ['amarillo', 'Vigilar', AMBAR], ['rojo', 'Atrasada', ROJO], ['gris', 'Sin datos', '#9fb0bf'],
]
const colorEstado = e => (ESTADOS.find(x => x[0] === e) || ESTADOS[3])[2]
const PALETA = [AZUL, '#2E9C8A', '#C98A2B']
const BASE_SER = [AZUL, '#2E9C8A', '#C98A2B', '#8A5BB5', '#C2476B', '#4C7A34', '#D0652B', '#5B6B7C']
const RAYAS = [null, '7 4', '2 4']
const MAX_VALORES = 3, MAX_SERIES = 30
// Después de los 8 colores fijos se generan más, repartidos en el círculo de tonos.
const PALETA_SER = Array.from({ length: MAX_SERIES }, (_, i) => (i < BASE_SER.length ? BASE_SER[i] : `hsl(${Math.round(((i - BASE_SER.length) * 137.5 + 20) % 360)}, 55%, ${i % 2 ? 42 : 52}%)`))

// ---------------------------------------------------------------- Campos para las FILAS y SERIES
const rango = (v, paso, u) => (v == null ? 'Sin dato' : `${Math.floor(v / paso) * paso}–${Math.floor(v / paso) * paso + paso - 1}${u}`)
export const DIMENSIONES = [
  { id: 'finca', txt: 'Finca', grupo: 'Dónde', get: r => r.p.finca },
  { id: 'piscina', txt: 'Piscina (una por una)', grupo: 'Dónde', get: r => `${r.p.finca} · ${r.p.piscina}` },
  { id: 'zona', txt: 'Zona', grupo: 'Dónde', get: r => (r.x?.zona === 'puna' ? 'Puná' : r.x?.zona === 'jambeli' ? 'Jambelí' : r.x?.zona || 'Sin zona') },
  { id: 'lab', txt: 'Laboratorio', grupo: 'Siembra', get: r => r.lab || 'Sin laboratorio' },
  { id: 'vino', txt: 'Cómo entró (siembra directa / transferencia)', grupo: 'Siembra', get: r => (r.f.vino?.length ? 'Transferencia' : 'Siembra directa') },
  { id: 'mes', txt: 'Mes de entrada', grupo: 'Siembra', get: r => mesDe(r.p.entrada) || 'Sin fecha' },
  { id: 'alimento', txt: 'Tipo de alimento', grupo: 'Alimento', get: r => r.x?.producto || 'Sin alimento' },
  { id: 'estado', txt: 'Estado (en ritmo, vigilar, atrasada…)', grupo: 'Situación', get: r => (ESTADOS.find(e => e[0] === r.p.estado) || ESTADOS[3])[1] },
  { id: 'tendencia', txt: 'Tendencia (empeorando o no)', grupo: 'Situación', get: r => (r.p.tendencia === 'empeora' ? 'Empeorando' : r.p.estado === 'gris' ? 'Sin datos' : 'Sin empeorar') },
  { id: 'rdias', txt: 'Rango de días de cultivo', grupo: 'Rangos', get: r => rango(num(r.p.dias), 10, ' d') },
  { id: 'rpeso', txt: 'Rango de peso actual', grupo: 'Rangos', get: r => rango(num(r.p.peso), 5, ' g') },
  { id: 'sem', txt: 'Semana de cultivo (historial de pesos)', grupo: 'En el tiempo', tiempo: true, getQ: q => 'Sem ' + String(q.sem).padStart(2, '0') },
  { id: 'fecha', txt: 'Fecha del domingo (historial de pesos)', grupo: 'En el tiempo', tiempo: true, getQ: q => q.fecha },
]
const ORDENADAS = new Set(['mes', 'rdias', 'rpeso', 'sem', 'fecha'])
const dimDe = id => DIMENSIONES.find(d => d.id === id)
const nombreClave = (dim, k) => (dim === 'mes' && /^\d{4}-\d{2}$/.test(k) ? `${MESES[Number(k.slice(5, 7)) - 1].slice(0, 3)} ${k.slice(2, 4)}` : dim === 'fecha' ? corta(k).slice(0, 5) : k)

// ---------------------------------------------------------------- Campos para los VALORES
// get(r): por piscina (hoy). q: llave en el historial semanal (si existe, también se puede ver en el tiempo).
const fE = (id, txt, grupo, d, u, get, extra = {}) => ({ id, txt, grupo, d, u, get, agg: 'prom', ...extra })
const x3 = (id, txt, grupo, d, u, key, mult = [1, 0.9, 0.8]) => ['100%', '90%', '80%'].map((p, i) => fE(id + i, `${txt} al ${p}`, grupo, d, u, r => {
  const v = r.f[key]; return v == null ? null : i === 0 ? v : r.f[key + (i === 1 ? '90' : '80')] ?? v * mult[i]
}))
export const VALORES = [
  // Crecimiento
  fE('dias', 'Días de cultivo', 'Crecimiento', 0, ' d', r => num(r.p.dias)),
  fE('peso', 'Peso (g, domingo)', 'Crecimiento', 1, ' g', r => num(r.p.peso), { q: 'peso' }),
  fE('pesoMie', 'Peso del miércoles (g)', 'Crecimiento', 1, ' g', r => num(r.f.pesoMie)),
  fE('teo', 'Peso teórico (g)', 'Crecimiento', 1, ' g', r => num(r.f.teorico), { q: 'teo' }),
  fE('teodif', 'Peso − teórico (g)', 'Crecimiento', 1, ' g', r => num(r.f.teoDif), { q: 'difteo', signo: true }),
  fE('incsem', 'Inc/sem (g, última semana)', 'Crecimiento', 1, ' g', r => num(r.f.incSem)),
  fE('ultsem', 'Crec. sem (g/sem)', 'Crecimiento', 1, ' g', r => num(r.crec?.ultSem), { q: 'crec', fam: 'g/sem' }),
  fE('isp2', 'ISP 2 sem (g/sem)', 'Crecimiento', 1, ' g', r => num(r.crec?.isp2), { fam: 'g/sem' }),
  fE('isp', 'ISP prom. (g/sem)', 'Crecimiento', 1, ' g', r => num(r.crec?.isp), { q: 'isp', fam: 'g/sem' }),
  fE('diario', 'Crec. diario (g/día)', 'Crecimiento', 2, ' g', r => num(r.crec?.diario), { q: 'diario', fam: 'g/día' }),
  fE('desv', 'Peso vs curva (g)', 'Crecimiento', 1, ' g', r => num(r.p.desv_g), { signo: true }),
  fE('desvpct', 'Peso vs curva (%)', 'Crecimiento', 0, '%', r => (num(r.p.desv_pct) != null ? num(r.p.desv_pct) * 100 : null), { signo: true }),
  fE('desemp', 'Desempeño (% de lo esperado)', 'Crecimiento', 0, '%', r => (num(r.p.desemp) != null ? num(r.p.desemp) * 100 : null)),
  // Siembra
  fE('densm2', 'Cam/m² sembrados', 'Siembra', 1, '', r => num(r.f.densM2), { fam: 'm2' }),
  fE('densha', 'Densidad inicial (animales/ha)', 'Siembra', 0, '', r => num(r.f.densHa), { fam: 'dens' }),
  fE('sembrado', 'Animales que entraron', 'Siembra', 0, '', r => num(r.f.sembrado), { agg: 'suma', fam: 'dens' }),
  fE('quedan', 'Animales que quedan (tras transferir)', 'Siembra', 0, '', r => num(r.f.quedan), { agg: 'suma', fam: 'dens' }),
  fE('quedanm2', 'Cam/m² que quedan', 'Siembra', 1, '', r => num(r.f.quedanM2), { fam: 'm2' }),
  fE('ha', 'Hectáreas', 'Siembra', 1, ' ha', r => num(r.p.hectareas), { agg: 'suma' }),
  fE('n', 'Número de piscinas', 'Siembra', 0, '', () => 1, { agg: 'suma', soloSuma: true, fam: 'n' }),
  // Alimento
  fE('lbhadia', 'Lb/ha/día', 'Alimento', 1, ' lb', r => num(r.f.lbHaDia), { fam: 'lb/ha/día' }),
  fE('sacosdia', 'Come (sacos/día)', 'Alimento', 1, '', r => sacos(num(r.f.cons7) != null ? r.f.cons7 / 7 : null), { fam: 'sacos' }),
  ...['100%', '90%', '80%'].map((p, i) => fE('debe' + i, `Debe comer (sacos/día) al ${p}`, 'Alimento', 1, '', r => (r.f.debe ? sacos(r.f.debe.med * [1, 0.9, 0.8][i]) : null), { fam: 'sacos' })),
  fE('cons7', 'Consumo de 7 días (lb)', 'Alimento', 0, ' lb', r => num(r.f.cons7), { agg: 'suma' }),
  fE('consacum', 'Consumo acumulado (lb)', 'Alimento', 0, ' lb', r => num(r.f.consAcum), { agg: 'suma' }),
  // Biomasa
  ...x3('lbha', 'Lb/ha', 'Biomasa', 0, ' lb/ha', 'lbHa'),
  ...x3('lbharal', 'Lb/ha con raleo', 'Biomasa', 0, ' lb/ha', 'lbHaRaleo'),
  ...['100%', '90%', '80%'].map((p, i) => fE('bio' + i, `Biomasa total al ${p} (lb)`, 'Biomasa', 0, ' lb', r => (r.f.bio ? r.f.bio * [1, 0.9, 0.8][i] : null), { agg: 'suma' })),
  // FCA
  ...x3('fca', 'FCA', 'FCA', 2, '', 'fca').map(m => ({ ...m, fam: 'fca' })),
  // Sobrevivencia y costo
  ...['100%', '90%', '80%'].map((p, i) => fE('sob' + i, `Sobrevivencia al ${p} (%)`, 'Sobrevivencia', 0, '%', r => (r.f.sob != null ? r.f.sob * [1, 0.9, 0.8][i] * 100 : null))),
  ...['100%', '90%', '80%'].map((p, i) => fE('costolb' + i, `Costo por libra al ${p} ($/lb)`, 'Costo', 2, '', r => num(r.f[['costoLb', 'costoLb90', 'costoLb80'][i]]), { fam: '$', dinero: true })),
  // Tolvas
  fE('tolvas', 'N° de tolvas', 'Tolvas', 0, '', r => num(r.f.tolvas), { agg: 'suma' }),
  ...['100%', '90%', '80%'].map((p, i) => fE('biotolva' + i, `Biomasa por tolva al ${p} (lb)`, 'Tolvas', 0, ' lb', r => num(r.f[['bioTolva', 'bioTolva90', 'bioTolva80'][i]]))),
  fE('lbtolva', 'Libras por tolva y día', 'Tolvas', 0, ' lb', r => num(r.f.lbTolva)),
]
const FAM_UNIDAD = u => u.trim() || 'n'
const famDe = m => m.fam || FAM_UNIDAD(m.u)
const valorDe = id => VALORES.find(v => v.id === id)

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

// ---------------------------------------------------------------- Piezas de pantalla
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
        <div style={{ position: 'absolute', top: '100%', left: 0, marginTop: '4px', zIndex: 30, background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '10px', boxShadow: '0 6px 18px rgba(12,39,66,.12)', minWidth: '200px', maxHeight: '320px', overflowY: 'auto', padding: '6px' }}>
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

// Lista de campos con buscador, agrupada. items: [{ id, txt, grupo, apagado, nota }]
function Menu({ etiqueta, items, onElegir, destacado, deshabilitado, placeholder }) {
  const [abierto, setAbierto] = useState(false)
  const [q, setQ] = useState('')
  const ref = useFuera(abierto, () => setAbierto(false))
  const vis = items.filter(i => !q.trim() || i.txt.toLowerCase().includes(q.trim().toLowerCase()))
  const grupos = [...new Set(vis.map(i => i.grupo))]
  return (
    <div ref={ref} style={{ position: 'relative', display: 'inline-block' }}>
      <button type="button" disabled={deshabilitado} onClick={() => { setAbierto(a => !a); setQ('') }}
        style={{ ...sel, cursor: deshabilitado ? 'default' : 'pointer', opacity: deshabilitado ? 0.5 : 1, color: destacado ? 'white' : AZUL, background: destacado ? AZUL : 'white', borderColor: AZUL, borderStyle: destacado ? 'solid' : 'dashed', fontWeight: 500 }}>
        {etiqueta}
      </button>
      {abierto && (
        <div style={{ position: 'absolute', top: '100%', left: 0, marginTop: '4px', zIndex: 30, background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '10px', boxShadow: '0 8px 24px rgba(12,39,66,.14)', width: '330px', maxHeight: '420px', overflowY: 'auto', padding: '8px' }}>
          <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder={placeholder || 'Buscar…'} style={{ ...sel, width: '100%', boxSizing: 'border-box', marginBottom: '6px' }} />
          {!vis.length && <div style={{ padding: '10px', fontSize: '13px', color: GRIS }}>No hay nada con ese nombre.</div>}
          {grupos.map(g => (
            <div key={g}>
              <div style={{ fontSize: '11px', color: GRIS, textTransform: 'uppercase', letterSpacing: '.04em', padding: '8px 8px 3px' }}>{g}</div>
              {vis.filter(i => i.grupo === g).map(i => (
                <button key={i.id} type="button" disabled={i.apagado} onClick={() => { onElegir(i.id); setAbierto(false) }}
                  style={{ display: 'block', width: '100%', textAlign: 'left', border: 'none', background: 'none', padding: '7px 9px', borderRadius: '7px', fontFamily: 'inherit', fontSize: '13px', color: i.apagado ? '#b5c2ce' : NAVY, cursor: i.apagado ? 'default' : 'pointer' }}>
                  {i.txt}{i.nota ? <span style={{ fontSize: '11px', color: GRIS }}> · {i.nota}</span> : null}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// Un campo puesto en la tabla dinámica (fila o serie): chip con la x.
function ChipCampo({ txt, color, onQuitar }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '6px 6px 6px 12px', border: '1px solid ' + color, background: color + '14', borderRadius: '999px', fontSize: '13px', color: NAVY }}>
      {txt}
      {onQuitar && <button type="button" onClick={onQuitar} title="Quitar" style={{ border: 'none', background: 'none', color: GRIS, cursor: 'pointer', fontSize: '16px', lineHeight: 1, padding: '0 6px 0 2px' }}>×</button>}
    </span>
  )
}

// Un valor puesto en la tabla dinámica: color, nombre, cómo juntar, eje y la x.
function ChipValor({ color, txt, agg, soloSuma, eje, puedeEje, ignorado, onAgg, onEje, onQuitar }) {
  return (
    <span title={ignorado ? 'Esta medida no se puede ver por semana ni por fecha' : ''} style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', padding: '5px 6px 5px 11px', border: '1px solid ' + (ignorado ? '#d5dde5' : color), background: ignorado ? '#f4f6f8' : color + '14', borderRadius: '999px', fontSize: '13px', color: ignorado ? GRIS : NAVY, textDecoration: ignorado ? 'line-through' : 'none' }}>
      <i style={{ width: '10px', height: '10px', borderRadius: '50%', background: ignorado ? '#c9d3dc' : color, display: 'inline-block' }} />
      {txt}
      {!soloSuma && <select value={agg} onChange={e => onAgg(e.target.value)} title="Cómo se juntan las piscinas de cada grupo" style={{ border: '0.5px solid ' + BORDE, background: 'white', borderRadius: '999px', padding: '1px 4px', fontSize: '11px', color: GRIS, fontFamily: 'inherit' }}>
        {Object.entries(AGG).map(([k, t]) => <option key={k} value={k}>{t.toLowerCase()}</option>)}
      </select>}
      {puedeEje && <button type="button" onClick={onEje} title="Cambiar de eje: cada eje tiene su propia escala" style={{ border: '0.5px solid ' + BORDE, background: 'white', borderRadius: '999px', padding: '1px 8px', fontSize: '11px', color: GRIS, cursor: 'pointer', fontFamily: 'inherit' }}>eje {eje === 'R' ? 'der.' : 'izq.'}</button>}
      <button type="button" onClick={onQuitar} title="Quitar" style={{ border: 'none', background: 'none', color: GRIS, cursor: 'pointer', fontSize: '16px', lineHeight: 1, padding: '0 6px 0 2px' }}>×</button>
    </span>
  )
}

const Zona = ({ titulo, ayuda, children }) => (
  <div style={{ flex: '1 1 260px', minWidth: 0, border: '0.5px solid ' + BORDE, borderRadius: '12px', padding: '11px 13px', background: '#fbfcfe' }}>
    <div style={{ fontSize: '12px', fontWeight: 600, color: NAVY, letterSpacing: '.03em', textTransform: 'uppercase' }}>{titulo}</div>
    <div style={{ fontSize: '11.5px', color: GRIS, margin: '1px 0 9px' }}>{ayuda}</div>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>{children}</div>
  </div>
)

// ---------------------------------------------------------------- Dibujo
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

function ejes(series, valoresDe, n, desdeCero = true) {
  const out = {}
  for (const lado of ['L', 'R']) {
    const ss = series.filter(s => s.eje === lado)
    if (!ss.length) continue
    const vals = ss.flatMap(valoresDe)
    if (!vals.length) continue
    const minV = Math.min(...vals), maxV = Math.max(...vals)
    out[lado] = { ...escala(desdeCero ? Math.min(0, minV) : minV, Math.max(0, maxV), n), m: ss[0].m, color: ss.length === 1 || lado === 'R' ? ss[0].color : NAVY }
  }
  return out
}

function Leyenda({ items }) {
  return (
    <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', marginBottom: '8px', fontSize: '12.5px', color: NAVY }}>
      {items.map((it, i) => (
        <span key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          <svg width="26" height="10"><line x1="1" x2="25" y1="5" y2="5" stroke={it.color} strokeWidth="3" strokeLinecap="round" strokeDasharray={RAYAS[it.dash] || undefined} /></svg>{it.txt}
        </span>
      ))}
    </div>
  )
}

// Barras horizontales: una fila por grupo, una barra por serie.
function Barras({ filas, series }) {
  const W = 940, izq = 200, der = 90, top = 24
  const ns = series.length, bh = ns > 8 ? 10 : 14, paso = bh + 3, alto = Math.max(28, ns * paso + 10)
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
      {ex.R && ex.R.ticks.map(t => (<text key={'r' + t} x={X('R', t)} y={top - 8} textAnchor="middle" fontSize="11" fill={ex.R.color}>{tk(t, ex.R.m)}</text>))}
      {!ex.L && ex.R && ex.R.ticks.map(t => <line key={'rl' + t} x1={X('R', t)} x2={X('R', t)} y1={top} y2={H - 28} stroke={t === 0 ? '#b9c6d2' : '#eef3f7'} />)}
      {filas.map((d, i) => {
        const y0 = top + i * alto
        return (
          <g key={d.k}>
            <text x={izq - 10} y={y0 + alto / 2 + 4} textAnchor="end" fontSize="12.5" fill={NAVY}>{d.nombre.length > 28 ? d.nombre.slice(0, 27) + '…' : d.nombre}</text>
            {series.map(s => {
              const v = d.v[s.i], y = y0 + 5 + s.i * paso
              if (v == null || !ex[s.eje]) return null
              const xa = X(s.eje, Math.min(0, v)), xb = X(s.eje, Math.max(0, v))
              const color = ns === 1 && d.estado ? colorEstado(d.estado) : s.color
              return (
                <g key={s.i}>
                  <title>{`${d.nombre} · ${s.label}: ${fmt(s.m, v)} · ${d.n} ${d.n === 1 ? 'dato' : 'datos'}`}</title>
                  <rect x={xa} y={y} width={Math.max(2, xb - xa)} height={bh} rx={Math.min(4, bh / 3)} fill={color} />
                  <text x={xb + 6} y={y + bh - 3} fontSize={bh < 14 ? '10.5' : '11.5'} fill={NAVY} fontWeight="500">{fmt(s.m, v)}</text>
                </g>
              )
            })}
          </g>
        )
      })}
    </svg>
  )
}

// Puntos: el 1.º valor va vertical y el 2.º horizontal; un punto por cada fila (y serie).
function Puntos({ datos, mx, my, etiquetas }) {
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
          {(on === d.k || etiquetas) && <text x={X(d.x)} y={Y(d.y) - 12} textAnchor="middle" fontSize={on === d.k ? '12' : '10.5'} fill={NAVY} fontWeight={on === d.k ? '600' : '400'}>{d.nombre}</text>}
        </g>
      ))}
    </svg>
  )
}

// Líneas: las filas van en el eje horizontal y cada serie es una línea.
function Lineas({ claves, lineas, series, etiquetas }) {
  const W = 940, H = 440, L = 62, R = 62, T = 22, B = 58
  const px = i => L + (claves.length > 1 ? i / (claves.length - 1) : 0.5) * (W - L - R)
  const ex = ejes(series, s => lineas.filter(l => l.serie === s.i).flatMap(l => l.pts.map(p => p.y)), 6, false)
  const Y = (lado, v) => H - B - (v - ex[lado].a) / (ex[lado].b - ex[lado].a) * (H - T - B)
  const lado0 = ex.L ? 'L' : 'R'
  const cada = Math.max(1, Math.ceil(claves.length / 12))
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }} role="img">
      {ex[lado0].ticks.map(t => (<g key={'a' + t}><line x1={L} x2={W - R} y1={Y(lado0, t)} y2={Y(lado0, t)} stroke={t === 0 ? '#b9c6d2' : '#eef3f7'} /><text x={L - 8} y={Y(lado0, t) + 4} textAnchor="end" fontSize="11" fill={ex[lado0].color}>{tk(t, ex[lado0].m)}</text></g>))}
      {ex.L && ex.R && ex.R.ticks.map(t => (<text key={'b' + t} x={W - R + 8} y={Y('R', t) + 4} textAnchor="start" fontSize="11" fill={ex.R.color}>{tk(t, ex.R.m)}</text>))}
      {claves.map((c, i) => (
        <g key={c.k}>
          <line x1={px(i)} x2={px(i)} y1={T} y2={H - B} stroke="#f4f7fa" />
          {i % cada === 0 && <text x={px(i)} y={H - B + 16} textAnchor="end" fontSize="11" fill={GRIS} transform={claves.length > 8 ? `rotate(-35 ${px(i)} ${H - B + 16})` : undefined} {...(claves.length > 8 ? {} : { textAnchor: 'middle' })}>{c.nombre.length > 16 ? c.nombre.slice(0, 15) + '…' : c.nombre}</text>}
        </g>
      ))}
      {lineas.map((l, li) => {
        const pts = l.pts.map(p => [px(p.i), Y(l.eje, p.y), p])
        return (
          <g key={li}>
            <polyline points={pts.map(q => q[0] + ',' + q[1]).join(' ')} fill="none" stroke={l.color} strokeWidth="2.5" strokeDasharray={RAYAS[l.dash] || undefined} strokeLinejoin="round" strokeLinecap="round" />
            {pts.map((q, j) => (
              <circle key={j} cx={q[0]} cy={q[1]} r="3.6" fill={l.color} stroke="white" strokeWidth="1">
                <title>{`${l.label}\n${q[2].nombre}: ${fmt(l.m, q[2].y)}${q[2].n > 1 ? ` (${q[2].n} datos)` : ''}`}</title>
              </circle>
            ))}
            {etiquetas && pts.map((q, j) => (
              <text key={'t' + j} x={q[0]} y={l.dash ? q[1] + 17 : q[1] - 9} textAnchor="middle" fontSize="10" fontWeight="500" fill={l.color} stroke="white" strokeWidth="3" paintOrder="stroke">{nd(q[2].y, l.m.d)}</text>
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

// ---------------------------------------------------------------- Componente
export default function GraficaResumen({ filas, puntos = [], sinDinero = false }) {
  const [filaDim, setFilaDim] = useState('finca')
  const [serieDim, setSerieDim] = useState(null)
  const [vals, setVals] = useState([])                    // [{ id, agg, eje }]
  const [tipo, setTipo] = useState('barras')
  const [orden, setOrden] = useState('valor')
  const [fincasSel, setFincasSel] = useState([])
  const [estadosSel, setEstadosSel] = useState([])
  const [serieSel, setSerieSel] = useState([])     // cuáles series dibujar (vacío = todas)
  const [filaSel, setFilaSel] = useState([])       // cuáles filas dibujar (vacío = todas)
  const [etiquetas, setEtiquetas] = useState(true) // valores escritos sobre los datos

  const fincas = useMemo(() => [...new Map(filas.map(r => [r.p.finca_id, { id: r.p.finca_id, nombre: r.p.finca }])).values()].sort((a, b) => a.nombre.localeCompare(b.nombre)), [filas])
  const rs = useMemo(() => filas.filter(r => (!fincasSel.length || fincasSel.includes(r.p.finca_id)) && (!estadosSel.length || estadosSel.includes(r.p.estado || 'gris'))), [filas, fincasSel, estadosSel])

  const dFila = filaDim ? dimDe(filaDim) : null, dSerie = serieDim ? dimDe(serieDim) : null
  const tiempo = !!(dFila?.tiempo || dSerie?.tiempo)      // se usa el historial semanal en vez de la foto de hoy

  // Cada valor puesto, con color, eje y si se puede usar en este modo.
  const primero = vals.length ? valorDe(vals[0].id) : null
  const valoresUso = vals.map((v, i) => {
    const m = valorDe(v.id)
    const agg = v.agg || m.agg
    return { i, id: v.id, m, agg, color: PALETA[i % 3], eje: v.eje || (famDe(m) === famDe(primero) ? 'L' : 'R'), ok: !tiempo || !!m.q }
  })
  const usables = valoresUso.filter(v => v.ok)
  const conSerie = !!dSerie
  const hechos = useMemo(() => {
    if (!tiempo) return rs.map(r => ({ r }))
    const por = new Map(rs.map(r => [r.p.ciclo_id, r]))
    return puntos.filter(q => por.has(q.ciclo_id)).map(q => ({ r: por.get(q.ciclo_id), q }))
  }, [tiempo, rs, puntos])
  const claveDe = (d, h) => (d.tiempo ? (h.q ? d.getQ(h.q) : null) : d.get(h.r))
  const leer = (m, h) => (tiempo ? (m.q ? num(h.q[m.q]) : null) : m.get(h.r))

  // Tabla dinámica: fila × serie → hechos.
  const tabla = useMemo(() => {
    if (!dFila || !usables.length) return null
    const filasM = new Map(), filasTodas = new Set()
    for (const h of hechos) {
      const kf = claveDe(dFila, h); if (kf == null) continue
      filasTodas.add(kf)
      if (filaSel.length && !filaSel.includes(kf)) continue
      const ks = dSerie ? claveDe(dSerie, h) : '_'; if (ks == null) continue
      if (serieSel.length && !serieSel.includes(ks)) continue
      if (!filasM.has(kf)) filasM.set(kf, new Map())
      const c = filasM.get(kf); if (!c.has(ks)) c.set(ks, []); c.get(ks).push(h)
    }
    const orden = (a, b) => String(a).localeCompare(String(b), 'es', { numeric: true })
    const todasSerie = dSerie ? [...new Set(hechos.map(h => claveDe(dSerie, h)).filter(k => k != null))].sort(orden) : ['_']
    const seriesKeys = serieSel.length ? todasSerie.filter(k => serieSel.includes(k)) : todasSerie
    return { filasM, seriesKeys, todasSerie, filasTodas: [...filasTodas].sort(orden) }
  }, [hechos, filaDim, serieDim, filaSel, serieSel, usables.map(v => v.id + v.agg).join(',')])

  // Series dibujadas: o una por cada valor, o (si hay campo de serie) una por cada valor del campo.
  const recortadas = conSerie && tabla && tabla.seriesKeys.length * usables.length > MAX_SERIES ? tabla.seriesKeys.length : 0
  const series = useMemo(() => {
    if (!tabla) return []
    if (conSerie) {
      // Cada grupo de la serie × cada valor = una línea (el color es del grupo; el trazo, del valor).
      const out = []
      tabla.seriesKeys.forEach((k, ki) => usables.forEach((u, vi) => {
        if (out.length >= MAX_SERIES) return
        out.push({ i: out.length, key: k, m: u.m, agg: u.agg, eje: usables.length > 1 ? u.eje : 'L', color: PALETA_SER[tabla.todasSerie.indexOf(k) % PALETA_SER.length], dash: vi, vi,
          label: nombreClave(serieDim, k) + (usables.length > 1 ? ' · ' + u.m.txt : '') })
      }))
      return out
    }
    return usables.map((u, i) => ({ i, key: '_', m: u.m, agg: u.agg, eje: u.eje, color: u.color, label: u.m.txt + (u.eje === 'R' ? ' (eje der.)' : '') }))
  }, [tabla, conSerie, serieDim, usables.map(v => v.id + v.agg + v.eje).join(',')])

  const datos = useMemo(() => {
    if (!tabla || !series.length) return []
    const cuerpo = [...tabla.filasM.entries()].map(([k, cel]) => {
      const todos = [...cel.values()].flat()
      return {
        k, nombre: nombreClave(filaDim, k), n: todos.length,
        v: series.map(s => agrega((cel.get(s.key) || []).map(h => leer(s.m, h)), s.m.soloSuma ? 'suma' : s.agg)),
        // si la fila es una sola piscina, se pinta con su estado
        estado: filaDim === 'piscina' && todos.length === 1 ? (todos[0].r.p.estado || 'gris') : null,
      }
    }).filter(d => d.v.some(v => v != null))
    if (ORDENADAS.has(filaDim)) return cuerpo.sort((a, b) => String(a.k).localeCompare(String(b.k), 'es', { numeric: true }))
    return cuerpo.sort((a, b) => orden === 'nombre' ? a.nombre.localeCompare(b.nombre, 'es', { numeric: true }) : (b.v[0] ?? -Infinity) - (a.v[0] ?? -Infinity))
  }, [tabla, series, filaDim, orden, tiempo])

  const puntosXY = useMemo(() => {
    if (tipo !== 'puntos' || !tabla) return []
    const my = usables[0], mx = usables[1]
    if (!my || !mx) return []
    const out = []
    for (const [k, cel] of tabla.filasM) for (const [ks, hs] of cel) {
      const y = agrega(hs.map(h => leer(my.m, h)), my.m.soloSuma ? 'suma' : my.agg), x = agrega(hs.map(h => leer(mx.m, h)), mx.m.soloSuma ? 'suma' : mx.agg)
      if (y == null || x == null) continue
      const i = tabla.todasSerie.indexOf(ks)
      out.push({ k: k + '|' + ks, nombre: nombreClave(filaDim, k) + (conSerie ? ' · ' + nombreClave(serieDim, ks) : ''), x, y,
        color: conSerie ? PALETA_SER[i % 8] : (filaDim === 'piscina' && hs.length === 1 ? colorEstado(hs[0].r.p.estado || 'gris') : AZUL) })
    }
    return out
  }, [tipo, tabla, filaDim, serieDim, usables.map(v => v.id + v.agg).join(',')])

  const lineas = useMemo(() => series.map(s => ({
    serie: s.i, label: s.label, m: s.m, eje: s.eje, color: s.color, dash: s.dash || 0,
    pts: datos.map((d, i) => (d.v[s.i] != null ? { i, y: d.v[s.i], nombre: d.nombre, n: d.n } : null)).filter(Boolean),
  })).filter(l => l.pts.length), [datos, series])

  // ---- cambios con coherencia
  const ponerFila = id => {
    setFilaDim(id); setFilaSel([])
    const t = dimDe(id)?.tiempo
    if (t) setTipo('lineas'); else if (tipo === 'lineas' && !ORDENADAS.has(id)) setTipo('barras')
    if (serieDim === id) setSerieDim(null)
  }
  // Las líneas cuentan una evolución: si las filas no tienen orden (finca, piscina…), se pasan a las series
  // y las filas pasan a ser la semana de cultivo.
  const ponerTipo = t => {
    setTipo(t)
    if (t === 'lineas' && filaDim && !ORDENADAS.has(filaDim)) {
      if (!serieDim) { setSerieDim(filaDim); setSerieSel(filaSel) }
      setFilaDim('sem'); setFilaSel([])
    }
  }
  const ponerSerie = id => { setSerieDim(id); setSerieSel([]); if (id && dimDe(id).tiempo && tipo === 'barras') setTipo('lineas') }
  const agregarValor = id => setVals(a => [...a, { id, agg: null, eje: null }])
  const cambiar = (i, cambio) => setVals(a => a.map((v, k) => (k === i ? { ...v, ...cambio } : v)))

  const itemsFila = DIMENSIONES.map(d => ({ id: d.id, txt: d.txt, grupo: d.grupo, apagado: d.id === serieDim }))
  const itemsSerie = DIMENSIONES.filter(d => d.id !== filaDim).map(d => ({ id: d.id, txt: d.txt, grupo: d.grupo }))
  const itemsValor = VALORES.filter(m => !(sinDinero && m.dinero)).map(m => ({ id: m.id, txt: m.txt, grupo: m.grupo, apagado: vals.some(v => v.id === m.id), nota: tiempo && !m.q ? 'sin historial semanal' : null }))

  const titulo = !tabla || !series.length ? '' : conSerie
    ? `${usables.map(u => u.m.txt).join(' · ')} por ${dFila.txt.toLowerCase()} y ${dSerie.txt.toLowerCase()}`
    : tipo === 'puntos' && usables[1] ? `${usables[0].m.txt} contra ${usables[1].m.txt.toLowerCase()}, por ${dFila.txt.toLowerCase()}`
      : `${usables.map(u => u.m.txt).join(' · ')} por ${dFila.txt.toLowerCase()}`

  return (
    <div>
      <div style={{ ...card, padding: '16px 18px', marginBottom: '14px' }}>
        <div style={{ fontSize: '13px', color: GRIS, marginBottom: '12px', lineHeight: 1.5 }}>
          Arma tu gráfica como una tabla dinámica: pon <b style={{ fontWeight: 500, color: NAVY }}>qué comparar</b> en las filas y <b style={{ fontWeight: 500, color: NAVY }}>qué medir</b> en los valores. Se dibuja sola.
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
          <Zona titulo="Filas" ayuda="¿Qué quieres comparar?">
            {dFila && <ChipCampo txt={dFila.txt} color={NAVY} onQuitar={() => { setFilaDim(null); setFilaSel([]) }} />}
            <Menu etiqueta={dFila ? 'Cambiar' : '+ Elegir'} items={itemsFila} onElegir={ponerFila} destacado={!dFila} placeholder="Buscar: finca, laboratorio, semana…" />
          </Zona>
          <Zona titulo="Series (opcional)" ayuda="Parte cada fila en colores">
            {dSerie && <ChipCampo txt={dSerie.txt} color={'#8A5BB5'} onQuitar={() => { setSerieDim(null); setSerieSel([]) }} />}
            <Menu etiqueta={dSerie ? 'Cambiar' : '+ Agregar'} items={itemsSerie} onElegir={ponerSerie} placeholder="Buscar…" />
          </Zona>
          <Zona titulo="Valores" ayuda={`¿Qué quieres medir? (hasta ${MAX_VALORES})`}>
            {valoresUso.map(v => (
              <ChipValor key={v.i} color={v.color} txt={v.m.txt} agg={v.agg} soloSuma={v.m.soloSuma} eje={v.eje}
                puedeEje={vals.length > 1 && tipo !== 'puntos'} ignorado={!v.ok}
                onAgg={a => cambiar(v.i, { agg: a })} onEje={() => cambiar(v.i, { eje: v.eje === 'R' ? 'L' : 'R' })} onQuitar={() => setVals(a => a.filter((_, k) => k !== v.i))} />
            ))}
            <Menu etiqueta="+ Agregar valor" items={itemsValor} onElegir={agregarValor} destacado={!vals.length} deshabilitado={vals.length >= MAX_VALORES} placeholder="Buscar: peso, FCA, biomasa, ISP…" />
          </Zona>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px 18px', alignItems: 'flex-end', marginTop: '14px', paddingTop: '14px', borderTop: '0.5px solid #eef3f7' }}>
          <Campo t="Tipo de gráfica"><Opciones valor={tipo} onCambio={ponerTipo} opciones={[['barras', 'Barras'], ['lineas', 'Líneas'], ['puntos', 'Puntos']]} /></Campo>
          {tipo === 'barras' && dFila && !ORDENADAS.has(filaDim) && (
            <Campo t="Orden"><Opciones valor={orden} onCambio={setOrden} opciones={[['valor', 'Mayor a menor'], ['nombre', 'Por nombre']]} /></Campo>
          )}
          {dFila && tabla && <Campo t="Mostrar solo (filas)"><Multi todas="Todas" opciones={tabla.filasTodas.map(k => ({ id: k, nombre: nombreClave(filaDim, k) }))} valor={filaSel} onCambio={setFilaSel} /></Campo>}
          {dSerie && tabla && <Campo t={'Mostrar solo: ' + dSerie.txt.split(' (')[0].toLowerCase()}><Multi todas="Todas" opciones={tabla.todasSerie.map(k => ({ id: k, nombre: nombreClave(serieDim, k) }))} valor={serieSel} onCambio={setSerieSel} /></Campo>}
          {tipo !== 'barras' && <Campo t="Etiquetas"><Opciones valor={etiquetas ? 'si' : 'no'} onCambio={v => setEtiquetas(v === 'si')} opciones={[['si', 'Con valores'], ['no', 'Sin valores']]} /></Campo>}
          <Campo t="Fincas"><Multi todas="Todas las fincas" opciones={fincas} valor={fincasSel} onCambio={setFincasSel} /></Campo>
          <Campo t="Estado"><Multi todas="Todos los estados" opciones={ESTADOS.map(e => ({ id: e[0], nombre: e[1] }))} valor={estadosSel} onCambio={setEstadosSel} /></Campo>
          <div style={{ fontSize: '12px', color: GRIS, marginLeft: 'auto', maxWidth: '380px', lineHeight: 1.4 }}>
            Usa también los filtros de arriba (<b style={{ fontWeight: 500 }}>+ Filtrar</b>): días, gramaje, mes de entrada, alimento, zona.
          </div>
        </div>
      </div>

      <div style={{ ...card, padding: '18px 20px' }}>
        {!dFila ? (
          <Vacio><b style={{ color: NAVY, fontWeight: 500, fontSize: '15px' }}>Falta elegir las filas</b><br />Arriba, en <b style={{ fontWeight: 500 }}>Filas</b>, elige qué quieres comparar: finca, piscina, laboratorio, semana de cultivo…</Vacio>
        ) : !vals.length ? (
          <Vacio><b style={{ color: NAVY, fontWeight: 500, fontSize: '15px' }}>Tu gráfica está vacía</b><br />Toca <b style={{ fontWeight: 500 }}>+ Agregar valor</b> y elige lo que quieres medir. Se dibuja al instante.<br />Por ejemplo: peso y peso teórico, o FCA al 100%.</Vacio>
        ) : !usables.length ? (
          <Vacio>Con filas por semana o fecha solo se ven pesos, teórico, crecimiento e ISP. Agrega uno de esos como valor.</Vacio>
        ) : (
          <>
            <div style={{ fontSize: '15px', fontWeight: 500, color: NAVY, marginBottom: '2px' }}>{titulo[0].toUpperCase() + titulo.slice(1)}</div>
            <div style={{ fontSize: '12px', color: GRIS, marginBottom: '12px' }}>
              {rs.length} {rs.length === 1 ? 'piscina' : 'piscinas'}
              {tiempo && ' · pesos de domingo, semana a semana'}
              {tipo !== 'puntos' && series.some(s => s.eje === 'R') && ' · hay dos escalas (eje der.)'}
              {recortadas > 0 && ` · hay ${recortadas} series y solo se dibujan ${MAX_SERIES}: usa «Cuáles» para elegir las que quieres ver`}
              {conSerie && vals.length > 1 && tipo === 'lineas' && ' · línea continua = 1.er valor, rayas = los siguientes'}
              {tipo === 'barras' && filaDim === 'piscina' && series.length === 1 && ' · el color es el estado de la piscina'}
            </div>
            {tipo === 'puntos' ? (
              usables.length < 2 ? <Vacio>Para los puntos agrega un <b style={{ fontWeight: 500 }}>segundo valor</b>: el primero va vertical y el segundo horizontal.</Vacio>
                : puntosXY.length ? (
                  <>
                    {conSerie && <Leyenda items={tabla.seriesKeys.slice(0, MAX_SERIES).map(k => ({ color: PALETA_SER[tabla.todasSerie.indexOf(k) % PALETA_SER.length], txt: nombreClave(serieDim, k) }))} />}
                    <Puntos datos={puntosXY} mx={usables[1].m} my={usables[0].m} etiquetas={etiquetas} />
                    {!conSerie && filaDim === 'piscina' && (
                      <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', marginTop: '10px', fontSize: '12px', color: GRIS }}>
                        {ESTADOS.map(e => <span key={e[0]} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}><i style={{ width: '9px', height: '9px', borderRadius: '50%', background: e[2], display: 'inline-block' }} />{e[1]}</span>)}
                      </div>
                    )}
                  </>
                ) : <Vacio>No hay datos de estos dos valores con lo que filtraste.</Vacio>
            ) : !datos.length ? <Vacio>No hay datos de esto con lo que filtraste.</Vacio> : (
              <>
                {(series.length > 1 || conSerie) && <Leyenda items={series.map(s => ({ color: s.color, txt: s.label, dash: tipo === 'lineas' ? s.dash : 0 }))} />}
                {tipo === 'barras' ? <Barras filas={datos} series={series} /> : <Lineas claves={datos} lineas={lineas} series={series} etiquetas={etiquetas} />}
              </>
            )}
            {tiempo && <div style={{ fontSize: '11.5px', color: GRIS, marginTop: '6px' }}>El teórico sale de lo que se escribe en Gramaje.</div>}
          </>
        )}
      </div>
    </div>
  )
}
