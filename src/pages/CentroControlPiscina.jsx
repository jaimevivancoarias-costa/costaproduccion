import { cortita } from '../lib/fechas'
import { ventana, mensajePiscina, ritmoPropio } from '../lib/centroControl'
import { NAVY, GRIS, VERDE, ROJO, TONO, num1, num2, num0, pct0, signo, flecha, card, titulo, enlace, Pill, dinero } from '../components/ccUi'
import { frasePlata, MIN_RECOMENDAR_G } from '../lib/ccPlata'

const VENTANAS = [0, 7, 14, 21]
const k = n => n == null ? '—' : n >= 10000 ? Math.round(n / 1000) + 'k' : (Math.round(n / 100) / 10).toLocaleString('es-EC') + 'k'

// Panel de una piscina dentro de la pantalla de finca (Resumen de producción).
// Decisión + crecimiento + biomasa y FCA al 100/90/80 · tabla Hoy/7/14/21 · plata · muestreos.
// El gráfico lo dibuja la pantalla de finca (arriba); aquí llegan sus datos ya cargados (det).
export default function PanelPiscina({ p, pl, f = {}, det, onEstimacion }) {
  const proy = (det || []).filter(r => r.tipo === 'proy').sort((a, b) => a.fecha < b.fecha ? -1 : 1)
  const muestreos = (det || []).filter(r => r.tipo === 'muestreo').sort((a, b) => a.fecha < b.fecha ? -1 : 1)
  const teoricos = (det || []).filter(r => r.tipo === 'teorico')
  const t = TONO[p.estado] || TONO.gris
  const [fl, fc] = flecha(p.tendencia)
  const msg = det ? mensajePiscina(p, proy) : ''
  const msgPlata = pl ? frasePlata(pl, dinero) : null

  // Datos de crecimiento que solo se muestran si existen.
  const extras = [
    p.crec_sem != null && `Creció ${num1(p.crec_sem)} g la última semana${p.desemp != null ? ` (${pct0(p.desemp)} de lo esperado)` : ''}`,
    fl && <span style={{ color: fc }}>{fl} {p.tendencia}{p.desemp_prev != null ? ` (antes ${pct0(p.desemp_prev)})` : ''}</span>,
    p.teorico_dif != null && <span>Vs teórico <span style={{ color: p.teorico_dif >= 0 ? VERDE : ROJO }}>{signo(p.teorico_dif)} g</span> ({cortita(p.teorico_fecha)})</span>,
  ].filter(Boolean)

  const tabla = muestreos.map((m, i) => {
    const prev = muestreos[i - 1]
    const crec = prev && m.dia > prev.dia ? (Number(m.peso) - Number(prev.peso)) / (m.dia - prev.dia) * 7 : null
    const teo = teoricos.find(x => x.fecha === m.fecha)
    return { ...m, crec, teo: teo ? Number(teo.peso) : null }
  }).reverse()

  const lbl = { fontSize: '12px', color: GRIS }
  const val = { fontSize: '20px', fontWeight: 500, color: NAVY, lineHeight: 1.3 }
  const sub = { fontSize: '11.5px', color: GRIS }
  const tdm = { padding: '7px 8px', fontSize: '12.5px', borderTop: '0.5px solid #eef3f7', textAlign: 'center' }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      {/* Decisión + crecimiento + biomasa/FCA */}
      <div style={{ ...card, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '14px', alignItems: 'start' }}>
        <div style={{ gridColumn: 'span 2', minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '15px', fontWeight: 500, color: NAVY }}>{p.piscina}</span>
            <Pill tono={p.estado}>{p.motivo}</Pill>
          </div>
          <div style={{ ...sub, marginTop: '3px' }}>
            Día {p.dias} · entró {cortita(p.entrada)}{p.peso_entrada && !p.ancla_muestreo ? ` a ${num1(p.peso_entrada)} g` : ''}{p.hectareas ? ` · ${num1(p.hectareas)} ha` : ''}{f.densM2 >= 1 ? ` · ${num1(f.densM2)} cam/m²` : ''}{p.meta ? ` · meta ${num1(p.meta)} g` : ''}
          </div>
          {msg && <div style={{ fontSize: '13.5px', color: NAVY, marginTop: '8px', lineHeight: 1.45 }}>{msg}</div>}
          {msgPlata && <div style={{ fontSize: '13px', color: VERDE, marginTop: '2px' }}>{msgPlata}</div>}
        </div>
        <div>
          <div style={lbl}>Peso</div>
          <div style={val}>{p.peso != null ? `${num1(p.peso)} g` : '—'}</div>
          <div style={sub}>{p.fecha_peso ? cortita(p.fecha_peso) : 'sin muestreo'}{pl?.gHoy && p.peso != null && Math.abs(pl.gHoy - Number(p.peso)) >= 0.1 ? ` · ~${num1(pl.gHoy)} g hoy` : ''}</div>
        </div>
        <div>
          <div style={lbl}>Vs curva</div>
          <div style={{ ...val, color: p.desv_g == null ? GRIS : p.desv_g >= 0 ? VERDE : t.col }}>{p.desv_g != null ? `${signo(p.desv_g)} g` : '—'}</div>
          <div style={sub}>{p.esperado != null ? `esperado ${num1(p.esperado)} g` : ''}</div>
        </div>
        <div>
          <div style={lbl}>Biomasa 100 · 90 · 80%</div>
          <div style={{ ...val, fontSize: '16px' }}>{f.bio ? `${k(f.bio)} · ${k(f.bio90)} · ${k(f.bio80)}` : '—'}</div>
          <div style={sub}>{pl?.fuente === 'validada' ? 'lb, validada en Estimación' : 'lb, por consumo'}</div>
        </div>
        <div>
          <div style={lbl}>FCA 100 · 90 · 80%</div>
          <div style={{ ...val, fontSize: '16px' }}>{f.fca ? `${num2(f.fca)} · ${num2(f.fca90)} · ${num2(f.fca80)}` : '—'}</div>
          <div style={sub}>{f.consAcum != null ? `${num0(f.consAcum)} lb comidas` : ''}</div>
        </div>
        {extras.length > 0 && (
          <div style={{ gridColumn: '1 / -1', display: 'flex', flexWrap: 'wrap', gap: '6px 18px', fontSize: '12.5px', color: GRIS, borderTop: '0.5px solid #eef3f7', paddingTop: '10px' }}>
            {extras.map((x, i) => <span key={i}>{x}</span>)}
          </div>
        )}
      </div>

      {/* Si cosecha en… */}
      {pl && proy.length > 0 && <div style={card}><TablaCosecha p={p} pl={pl} det={det} /></div>}

      {/* Plata de hoy */}
      {pl && (
        <div style={{ ...card, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '14px' }}>
          <div><div style={lbl}>Costo hasta hoy</div><div style={val}>{dinero(pl.costo)}</div><div style={sub}>larva + alimento + ha·día ${num2(pl.haDia)}{pl.haDiaMes ? ` (Cuadro ${pl.haDiaMes})` : ''}</div></div>
          <div><div style={lbl}>Valor si cosecha hoy</div><div style={val}>{dinero(pl.ingHoy)}</div><div style={sub}>{num0(pl.bio)} lb a ${num2(pl.precio.mejor)}/lb ({pl.precio.conviene})</div></div>
          <div><div style={lbl}>Utilidad si cosecha hoy</div><div style={{ ...val, color: pl.utilidadHoy >= 0 ? VERDE : ROJO }}>{dinero(pl.utilidadHoy)}</div></div>
        </div>
      )}

      {/* Muestreos */}
      {tabla.length > 0 && (
        <div style={{ ...card, padding: '14px 0 6px' }}>
          <div style={{ ...titulo, padding: '0 18px 8px' }}>Muestreos</div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '460px' }}>
              <thead><tr>
                {['Fecha', 'Día', 'Peso', 'Crece', 'Teórico'].map((h, i) => <th key={h} style={{ padding: '6px 8px', fontWeight: 500, fontSize: '11.5px', color: GRIS, textAlign: i ? 'center' : 'left', paddingLeft: i ? undefined : '18px' }}>{h}</th>)}
              </tr></thead>
              <tbody>
                {tabla.map(m => (
                  <tr key={m.fecha}>
                    <td style={{ ...tdm, textAlign: 'left', paddingLeft: '18px', color: NAVY }}>{cortita(m.fecha)}</td>
                    <td style={tdm}>{m.dia}</td>
                    <td style={{ ...tdm, fontWeight: 500 }}>{num1(m.peso)} g</td>
                    <td style={{ ...tdm, color: GRIS }}>{m.crec != null ? `${num1(m.crec)} g/sem` : '—'}</td>
                    <td style={tdm}>
                      {m.teo != null ? <>{num1(m.teo)} g <span style={{ color: Number(m.peso) - m.teo >= 0 ? VERDE : ROJO, fontSize: '11.5px' }}>({signo(Number(m.peso) - m.teo)})</span></> : <span style={{ color: '#c9d3dc' }}>—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <button onClick={onEstimacion} style={{ ...enlace, alignSelf: 'flex-start' }}>Abrir {p.piscina} en Estimación ›</button>
    </div>
  )
}

// Tabla "Si cosecha en… Hoy / 7 / 14 / 21 días" (la usan el Resumen y Estimación).
// p: fila de fn_cc_piscinas (+ meta) · pl: plataPiscina() · det: fn_cc_piscina_detalle.
export function TablaCosecha({ p, pl, det }) {
  const proy = (det || []).filter(r => r.tipo === 'proy').sort((a, b) => a.fecha < b.fecha ? -1 : 1)
  if (!pl || !proy.length) return null
  const lento = p.desemp != null && Number(p.desemp) < 0.9 && p.peso != null
  const proyUsada = lento ? ritmoPropio(proy, p.peso, p.desemp) : proy
  const esperas = pl.propio || pl.ventanas
  const cols = VENTANAS.map(n => {
    const v = ventana(proyUsada, n)
    const e = n > 0 && esperas ? esperas[n] : null
    return { n, peso: n === 0 ? (pl.gHoy ?? (v ? Number(v.med) : null)) : (e?.gN ?? (v ? Number(v.med) : null)), fecha: v?.fecha, venta: n === 0 ? pl.ingHoy : e?.ingN, alimento: e?.alimento, operativo: e?.operativo, neto: e?.neto }
  })
  const mejor = !(pl.gHoy >= MIN_RECOMENDAR_G) ? null : cols.filter(c => c.neto != null && c.neto > 0).sort((a, b) => b.neto - a.neto)[0]
  const th = { padding: '7px 10px', fontWeight: 400, fontSize: '12px', color: GRIS, textAlign: 'right' }
  const td = { padding: '7px 10px', fontSize: '13px', textAlign: 'right', borderTop: '0.5px solid #eef3f7', color: NAVY }
  return (
    <>
      <div style={{ ...titulo, marginBottom: '6px' }}>Si cosecha en…{pl.propio ? <span style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 400, color: ROJO }}> · a su ritmo ({pct0(p.desemp)} de lo normal)</span> : null}</div>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '520px' }}>
          <thead><tr>
            <th style={{ ...th, textAlign: 'left' }} />
            {cols.map(c => <th key={c.n} style={{ ...th, color: c === mejor ? VERDE : GRIS, fontWeight: c === mejor ? 500 : 400 }}>{c.n === 0 ? 'Hoy' : `${c.n} días`}</th>)}
          </tr></thead>
          <tbody>
            <tr><td style={{ ...td, textAlign: 'left', color: GRIS }}>Peso</td>{cols.map(c => <td key={c.n} style={td}>{c.peso ? `${num1(c.peso)} g` : '—'}{c.fecha && c.n > 0 && <div style={{ fontSize: '11px', color: GRIS }}>{cortita(c.fecha)}</div>}</td>)}</tr>
            <tr><td style={{ ...td, textAlign: 'left', color: GRIS }}>Venta</td>{cols.map(c => <td key={c.n} style={td}>{c.venta != null ? dinero(c.venta) : '—'}</td>)}</tr>
            <tr><td style={{ ...td, textAlign: 'left', color: GRIS }}>Alimento extra</td>{cols.map(c => <td key={c.n} style={td}>{c.alimento != null ? dinero(c.alimento) : '—'}</td>)}</tr>
            <tr><td style={{ ...td, textAlign: 'left', color: GRIS }}>Costo operativo</td>{cols.map(c => <td key={c.n} style={td}>{c.operativo != null ? dinero(c.operativo) : '—'}</td>)}</tr>
            <tr><td style={{ ...td, textAlign: 'left', fontWeight: 500 }}>Suma vs hoy</td>{cols.map(c => <td key={c.n} style={{ ...td, fontWeight: 500, color: c.neto == null ? GRIS : c.neto >= 0 ? VERDE : ROJO }}>{c.neto != null ? `${c.neto >= 0 ? '+' : '−'}${dinero(Math.abs(c.neto))}` : '—'}</td>)}</tr>
          </tbody>
        </table>
      </div>
    </>
  )
}
