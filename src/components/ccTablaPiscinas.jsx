import { useState, Fragment } from 'react'
import { ordenar } from '../lib/ccResumen'
import { PARAM } from '../lib/estimacion'
import { NAVY, GRIS, VERDE, ROJO, BORDE, num0, num1, num2, signo, enlace, Pill } from './ccUi'

// Tabla de piscinas del Resumen de producción (resumen de Estimación).
// Columnas agrupadas: Crecimiento · Alimento · Biomasa · FCA. Clic en el encabezado
// ordena; clic en la fila abre el detalle; doble clic abre la Estimación completa.
const k = n => n == null ? '—' : n >= 10000 ? Math.round(n / 1000) + 'k' : (Math.round(n / 100) / 10).toLocaleString('es-EC') + 'k'
const lb = n => n == null ? '—' : num0(n)
const vacio = <span style={{ color: '#c9d3dc' }}>—</span>
const diaMes = iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
const sacos = n => num1(n / PARAM.pesoSaco)   // mismo peso de saco que Estimación

const COLS = [
  { id: 'densM2', txt: 'Cam/m²', grupo: 'Siembra', title: 'Camarones sembrados por m² al inicio del ciclo', v: f => f.densM2 >= 1 ? num1(f.densM2) : f.densM2 ? <span style={{ color: '#B7791F' }} title={`Densidad cargada: ${num0(f.densHa)}/ha — parece incompleta`}>Revisar</span> : vacio },
  { id: 'dias', txt: 'Días', grupo: 'Crecimiento', v: f => f.dias ?? vacio },
  { id: 'peso', txt: 'Peso', grupo: 'Crecimiento', v: f => f.peso != null ? `${num1(f.peso)} g` : vacio },
  { id: 'incSem', txt: 'Inc/sem', grupo: 'Crecimiento', title: 'Gramos que subió en la última semana', v: f => f.incSem != null ? num1(f.incSem) : vacio },
  { id: 'teorico', txt: 'Teórico', grupo: 'Crecimiento', title: 'Peso teórico del último domingo en que se escribió (la fecha va al lado)', v: f => f.teorico != null ? <>{num1(f.teorico)} g{f.teoFecha && <span style={{ fontSize: '10px', color: GRIS }}> {diaMes(f.teoFecha)}</span>}</> : vacio },
  { id: 'teoDif', txt: 'Vs teórico', grupo: 'Crecimiento', title: 'Peso real − teórico del domingo', v: f => f.teoDif != null ? <span style={{ color: f.teoDif >= 0 ? VERDE : ROJO }}>{signo(f.teoDif)}</span> : vacio },
  { id: 'producto', txt: 'Tipo', grupo: 'Alimento', v: f => f.producto || vacio, izq: true },
  { id: 'lbHaDia', txt: 'Lb/ha/día', grupo: 'Alimento', title: 'Alimento de los 7 días hasta ayer ÷ hectáreas ÷ 7', v: f => f.lbHaDia != null ? num1(f.lbHaDia) : vacio },
  { id: 'debeMed', txt: 'Debe comer', grupo: 'Alimento', title: 'Sacos por día según Estimación (escenario medio); mín y máx en el detalle', v: f => f.debe ? `${sacos(f.debe.med)} sacos/día` : vacio },
  { id: 'lbHa', txt: 'Lb/ha', grupo: 'Biomasa', v: f => lb(f.lbHa) },
  { id: 'lbHaRaleo', txt: 'Con raleo', grupo: 'Biomasa', title: 'lb/ha sumando lo que ya salió en raleos', v: f => lb(f.lbHaRaleo) },
  { id: 'bio', txt: '100 · 90 · 80%', grupo: 'Biomasa', title: 'Biomasa por consumo al 100%, 90% y 80%', v: f => f.bio ? `${k(f.bio)} · ${k(f.bio90)} · ${k(f.bio80)}` : vacio },
  { id: 'fca', txt: '100 · 90 · 80%', grupo: 'FCA', title: 'Alimento acumulado ÷ (biomasa al 100/90/80% + raleos)', v: f => f.fca ? `${num2(f.fca)} · ${num2(f.fca90)} · ${num2(f.fca80)}` : vacio },
  { id: 'tolvas', txt: 'N°', grupo: 'Tolvas', title: 'Número de tolvas de la piscina', v: f => f.tolvas ?? vacio },
  { id: 'bioTolva', txt: '100 · 90 · 80%', grupo: 'Tolvas', title: 'Biomasa por tolva (biomasa ÷ número de tolvas) al 100%, 90% y 80%', v: f => f.bioTolva ? `${k(f.bioTolva)} · ${k(f.bioTolva90)} · ${k(f.bioTolva80)}` : vacio },
]
const GRUPOS = ['Siembra', 'Crecimiento', 'Alimento', 'Biomasa', 'FCA', 'Tolvas']

export default function TablaPiscinas({ filas, conFinca = false, onEstimacion, onPiscina }) {
  const [orden, setOrden] = useState({ col: conFinca ? 'finca' : 'piscina', asc: true })
  const [abierta, setAbierta] = useState(null)
  const lista = ordenar(filas.map(r => ({ ...r, f: { ...r.f, debeMed: r.f.debe?.med ?? null, finca: r.p.finca, piscina: r.p.piscina } })), orden.col, orden.asc)
  const porCol = id => setOrden(o => ({ col: id, asc: o.col === id ? !o.asc : true }))
  const flechaOrden = id => orden.col === id ? (orden.asc ? ' ↑' : ' ↓') : ''

  const th = { padding: '6px 5px', fontWeight: 500, fontSize: '11px', color: GRIS, textAlign: 'center', whiteSpace: 'nowrap', cursor: 'pointer', userSelect: 'none' }
  const td = { padding: '8px 5px', fontSize: '12.5px', textAlign: 'center', borderTop: '0.5px solid #eef3f7', whiteSpace: 'nowrap' }
  const sep = { borderLeft: '0.5px solid #e6edf3' }
  const primeraDe = c => COLS.find(x => x.grupo === c.grupo) === c
  const nCols = COLS.length + (conFinca ? 2 : 1)

  return (
    <div style={{ overflowX: 'auto', background: 'white', borderRadius: '10px', border: '0.5px solid ' + BORDE }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: conFinca ? '1100px' : '1000px' }}>
        <thead>
          <tr>
            <th colSpan={conFinca ? 2 : 1} />
            {GRUPOS.map(g => (
              <th key={g} colSpan={COLS.filter(c => c.grupo === g).length} style={{ ...th, cursor: 'default', color: NAVY, borderBottom: '0.5px solid ' + BORDE, ...sep }}>{g}</th>
            ))}
          </tr>
          <tr>
            {conFinca && <th onClick={() => porCol('finca')} style={{ ...th, textAlign: 'left', paddingLeft: '12px' }}>Finca{flechaOrden('finca')}</th>}
            <th onClick={() => porCol('piscina')} style={{ ...th, textAlign: 'left', paddingLeft: conFinca ? '8px' : '12px' }}>Piscina{flechaOrden('piscina')}</th>
            {COLS.map(c => (
              <th key={c.id} title={c.title} onClick={() => porCol(c.id)} style={{ ...th, ...(primeraDe(c) ? sep : {}), textAlign: c.izq ? 'left' : 'center' }}>{c.txt}{flechaOrden(c.id)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lista.map(({ p, f }) => {
            const on = abierta === p.ciclo_id
            return (
              <Fragment key={p.ciclo_id}>
                <tr onClick={() => setAbierta(on ? null : p.ciclo_id)} onDoubleClick={() => onEstimacion && onEstimacion(p)}
                  title="Clic: detalle · Doble clic: Estimación completa" style={{ cursor: 'pointer', background: 'white', fontWeight: on ? 500 : 400 }}>
                  {conFinca && <td style={{ ...td, textAlign: 'left', paddingLeft: '12px', color: GRIS }}>{p.finca}</td>}
                  <td style={{ ...td, textAlign: 'left', paddingLeft: conFinca ? '8px' : '12px', fontWeight: 500, color: NAVY }}>
                    <span style={{ display: 'inline-block', width: '7px', height: '7px', borderRadius: '50%', marginRight: '7px', background: ({ verde: '#1D9E75', amarillo: '#D99A2B', rojo: '#C94A48' })[p.estado] || '#a9b6c2' }} />
                    {p.piscina}
                  </td>
                  {COLS.map(c => <td key={c.id} style={{ ...td, ...(primeraDe(c) ? sep : {}), textAlign: c.izq ? 'left' : 'center' }}>{c.v(f)}</td>)}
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
function Detalle({ p, f }) {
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
      {item('Densidad inicial', f.densHa ? `${num0(f.densHa)}/ha` : '—', f.densM2 ? `${num1(f.densM2)} por m²` : null)}
      {item('Consumo acumulado', f.consAcum != null ? `${num0(f.consAcum)} lb` : '—')}
      {item('Debe comer por día', f.debe ? `${sacos(f.debe.med)} sacos` : '—', f.debe ? `mín ${sacos(f.debe.min)} · máx ${sacos(f.debe.max)}` : null)}
      {item('Alimento de la semana', f.cons7 != null ? `${num0(f.cons7)} lb` : '—', '7 días hasta ayer, total de la piscina')}
      {item('Alimento por tolva', f.lbTolva != null ? `${num0(f.lbTolva)} lb/día` : '—', f.tolvas ? null : 'sin número de tolvas cargado')}
      {item('Teórico (domingo)', f.teorico != null ? `${num1(f.teorico)} g` : '—', f.teoDif != null ? `${signo(f.teoDif)} g vs real` : null)}
    </div>
  )
}

