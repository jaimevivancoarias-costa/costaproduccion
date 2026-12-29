import { useState, useEffect, useMemo, useRef, Fragment } from 'react'
import { supabase } from '../lib/supabase'
import { corta, hoyISO, MESES } from '../lib/fechas'
import { descargarCSV } from '../lib/exportar'
import { Seg } from '../components/controles'
import { cargarHistorial } from '../lib/historialDatos'
import { porFinca, conReal, VENTANAS, SUPUESTOS } from '../lib/historialEstimacion'

// Reporte de pescas: cómo terminó cada cosecha (fases, resultado, costo) y cómo se
// compara con lo que decía la estimación. Tres vistas: Pescas, Aflojes (raleos) y
// Laboratorios. Los datos los arman fn_reporte_pescas y fn_reporte_aflojes.

const NAVY = '#022847', AZUL = '#0D6CB0', BORDE = '#dce6ef', GRIS = '#7d8fa0'
const VERDE = '#0F6E56', AMBAR = '#B7791F', ROJO = '#A32D2D'
const G_LB = 453.592
const n0 = n => Math.round(n).toLocaleString('es-EC')
const n1 = n => n.toLocaleString('es-EC', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const n2 = n => n.toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const usd = n => '$' + n2(n)
const pct = (n, signo) => (Math.round(n * 100) === 0 ? '' : signo && n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(Math.round(n * 100)) + '%'
const vacio = <span style={{ color: '#c9d3dc' }}>—</span>
const num = v => (v == null || v === '' ? null : Number(v))

// Una estimación vale solo si se validó en los 10 días antes de pescar.
const estimacionVale = r => r.est_lb > 0 && r.est_fecha && (new Date(r.fecha_cosecha) - new Date(r.est_fecha)) / 86400000 <= 10
const colorDif = d => Math.abs(d) <= 0.05 ? VERDE : Math.abs(d) <= 0.15 ? AMBAR : ROJO

// Fila de la base → fila con los números ya sacados.
export function calcular(x) {
  const r = {
    ...x,
    ha: num(x.hectareas), libras: num(x.libras) || 0, g: num(x.g_final), animales: num(x.animales_entrada),
    est_lb: num(x.est_lb), fca: num(x.fca_neto), cpl: num(x.costo_por_libra), costo: num(x.costo_total),
    sobrevPre: num(x.sobrev_precria), alimento: num(x.alimento_lb),
  }
  const afloje = num(x.libras_raleo) || 0
  const pendiente = !(num(x.libras_cosecha) > 0)   // falta la pesca final (puede haber aflojes ya cargados)
  const vale = estimacionVale(r)
  const sobrev = !pendiente && r.g > 0 && r.animales > 0 ? r.libras * G_LB / (r.g * r.animales) : null
  return {
    ...r, pendiente, afloje, sobrev,
    lbHa: !pendiente && r.ha > 0 ? r.libras / r.ha : null,
    estimado: vale ? r.est_lb : null,
    dif: !pendiente && vale ? r.libras / r.est_lb - 1 : null,
    // Libras que no cuadran con los animales sembrados y el gramaje: casi siempre un error de digitación.
    sospechosa: sobrev != null && (sobrev > 1.05 || sobrev < 0.3),
  }
}

// Margen en el que "lo liquidado + repaño" se considera igual a lo anotado en finca.
const MARGEN_RECIBIDO = 0.03

// "Lb recibidas" sale igual a las libras totales (menos el repaño) hasta que se escribe lo de
// la liquidación. Desde ahí, TODO (Lb/ha, sobrevivencia, FCA, real vs estimado y costo por
// libra) se calcula con recibidas + repaño. r.libras sigue siendo lo anotado en finca.
export function conRecibidas(r, x) {
  const recibidas = num(x?.liquidadas) || null   // solo lo escrito desde la liquidación
  const repano = num(x?.repano) || 0
  const recVista = recibidas ?? (r.pendiente ? null : Math.max(0, r.libras - repano))
  const lbFinal = recibidas ? recibidas + repano : (r.pendiente ? 0 : r.libras)
  const hay = lbFinal > 0
  const difRec = recibidas && !r.pendiente ? r.libras - recibidas - repano : null
  const sobrev = hay && r.g > 0 && r.animales > 0 ? lbFinal * G_LB / (r.g * r.animales) : null
  // FCA = alimento ÷ libras producidas; "producidas" descuenta lo que entró por transferencia.
  let fca = r.fca
  if (recibidas) {
    const entrada = r.animales > 0 && num(r.gramaje_transf) ? r.animales * num(r.gramaje_transf) / G_LB : 0
    const producidas = r.fca > 0 && !r.pendiente ? r.alimento / r.fca + lbFinal - r.libras : lbFinal - entrada
    fca = r.alimento > 0 && producidas > 0 ? r.alimento / producidas : null
  }
  return {
    ...r, recibidas, recVista, repano, lbFinal, difRec, sobrev, fca,
    revisarRec: difRec != null && Math.abs(difRec) / r.libras > MARGEN_RECIBIDO,
    lbHa: hay && r.ha > 0 ? lbFinal / r.ha : null,
    dif: hay && r.estimado > 0 ? lbFinal / r.estimado - 1 : null,
    cpl: r.costo > 0 && hay ? r.costo / lbFinal : null,
    sospechosa: sobrev != null && (sobrev > 1.05 || sobrev < 0.3),
  }
}

// Promedios de un grupo de pescas (para los KPI y los laboratorios).
export function resumir(rows) {
  const con = rows.filter(r => r.lbFinal > 0)
  const lib = con.reduce((t, r) => t + r.lbFinal, 0)
  const ha = con.reduce((t, r) => t + (r.ha || 0), 0)
  const cc = con.filter(r => r.costo > 0)
  const libC = cc.reduce((t, r) => t + r.lbFinal, 0)
  const sob = con.filter(r => r.sobrev != null && !r.sospechosa)
  const fca = con.filter(r => r.fca > 0 && r.fca < 3)
  const prom = (a, f) => (a.length ? a.reduce((t, r) => t + f(r), 0) / a.length : null)
  const vs = con.filter(r => r.dif != null)
  const real = vs.reduce((t, r) => t + r.lbFinal, 0)
  const est = vs.reduce((t, r) => t + r.estimado, 0)
  return {
    n: rows.length, pend: rows.length - con.length, lib, lbHa: ha > 0 ? lib / ha : null,
    cpl: libC > 0 ? cc.reduce((t, r) => t + r.costo, 0) / libC : null,
    sobrev: prom(sob, r => r.sobrev), fca: prom(fca, r => r.fca),
    dias: prom(con.filter(r => r.dias_engorde > 0), r => r.dias_engorde), g: prom(con.filter(r => r.g > 0), r => r.g),
    nVs: vs.length, difTotal: est > 0 ? real / est - 1 : null,
  }
}

function Kpi({ k, v, nota }) {
  return (
    <div style={{ background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '12px', padding: '12px 16px', minWidth: '130px' }}>
      <div style={{ fontSize: '12px', color: GRIS }}>{k}</div>
      <div style={{ fontSize: '22px', color: NAVY, marginTop: '4px' }}>{v}</div>
      {nota && <div style={{ fontSize: '11px', color: GRIS, marginTop: '2px' }}>{nota}</div>}
    </div>
  )
}

const th = { padding: '8px 4px', fontWeight: 500, fontSize: '11px', color: GRIS, textAlign: 'right', verticalAlign: 'bottom', lineHeight: 1.3 }
const td = { padding: '8px 4px', fontSize: '12px', textAlign: 'right', borderTop: '0.5px solid #eef3f7', whiteSpace: 'nowrap', color: NAVY }
const izq = { textAlign: 'left' }
// Segunda línea dentro de una celda: así entran todos los datos sin desplazarse de lado.
const Sub = ({ children, color = GRIS }) => <div style={{ fontSize: '10.5px', color, fontWeight: 400, marginTop: '1px' }}>{children}</div>
// Número editable en línea: clic → caja → Guardar. vacío = sin dato.
function EditNum({ valor, texto, ph, etiqueta, onGuardar, vacioTxt, ceroVale }) {
  const [abierto, setAbierto] = useState(false)
  const [v, setV] = useState('')
  const [bus, setBus] = useState(false)
  const [err, setErr] = useState(null)
  const abrir = e => { e.stopPropagation(); setV(valor != null ? String(valor) : ''); setErr(null); setAbierto(true) }
  const guardar = async e => {
    e.stopPropagation()
    const n = Number(String(v).replace(/\./g, '').replace(',', '.'))
    if (!(n > 0 || (ceroVale && String(v).trim() === '0'))) { setErr('Pon un número mayor que cero'); return }
    setBus(true); const m = await onGuardar(n); setBus(false)
    if (m) setErr(m); else setAbierto(false)
  }
  if (!abierto) return (
    <span onClick={abrir} title={etiqueta} style={{ cursor: 'pointer' }}>
      {texto != null ? <>{texto} <span style={{ color: '#aab8c6', fontSize: '11px' }}>✎</span></> : <span style={{ color: AZUL, fontWeight: 500 }}>{vacioTxt}</span>}
    </span>
  )
  return (
    <span onClick={e => e.stopPropagation()} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
      <input autoFocus inputMode="decimal" value={v} placeholder={ph} onChange={e => setV(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') guardar(e); if (e.key === 'Escape') setAbierto(false) }}
        style={{ width: '90px', padding: '5px 7px', border: '1px solid ' + BORDE, borderRadius: '7px', fontSize: '13px', fontFamily: 'inherit', color: NAVY }} />
      <button onClick={guardar} disabled={bus} style={{ border: 'none', background: AZUL, color: 'white', borderRadius: '7px', padding: '5px 9px', fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit' }}>{bus ? '…' : 'Guardar'}</button>
      <button onClick={e => { e.stopPropagation(); setAbierto(false) }} style={{ border: 'none', background: 'none', color: GRIS, fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit' }}>Cancelar</button>
      {err && <span style={{ color: ROJO, fontSize: '11px', width: '100%', textAlign: 'right', whiteSpace: 'normal' }}>{err}</span>}
    </span>
  )
}

const caja = { background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '12px', overflowX: 'auto' }
const selEst = { padding: '8px 12px', fontSize: '13.5px', fontFamily: 'inherit', border: '1px solid ' + BORDE, borderRadius: '10px', background: 'white', color: NAVY }

function Plegable({ titulo, nota, children }) {
  const [abierto, setAbierto] = useState(false)
  return (
    <div style={{ ...caja, padding: '14px 18px', marginBottom: '14px', overflowX: 'visible' }}>
      <button type="button" aria-expanded={abierto} onClick={() => setAbierto(a => !a)}
        style={{ display: 'flex', width: '100%', alignItems: 'center', gap: '10px', flexWrap: 'wrap', border: 'none', background: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left' }}>
        <span style={{ fontSize: '12px', letterSpacing: '.04em', color: GRIS, textTransform: 'uppercase' }}>{titulo}</span>
        <span style={{ fontSize: '12px', color: GRIS }}>{nota}</span>
        <span style={{ marginLeft: 'auto', fontSize: '12.5px', color: AZUL, fontWeight: 500 }}>{abierto ? 'Cerrar ▴' : 'Abrir ▾'}</span>
      </button>
      {abierto && <div style={{ marginTop: '12px' }}>{children}</div>}
    </div>
  )
}

const escTxt = c => `${c.n} días · ${c.p}%`

function Aciertos({ rows, historial }) {
  const [abierta, setAbierta] = useState(null)
  if (!historial) return <div style={{ ...caja, padding: '14px 18px', marginBottom: '14px', fontSize: '12px', color: GRIS }}>Calculando qué escenario acierta más…</div>
  const grupos = porFinca(rows.map(r => ({ finca: r.finca, sim: r.sim })))
  if (!grupos.length) return null
  const usadas = grupos.reduce((t, g) => t + g.n, 0)
  return (
    <Plegable titulo="Qué escenario acierta más en cada finca" nota={`${usadas} pescas con datos suficientes`}>
      <div style={{ fontSize: '12px', color: GRIS, marginBottom: '10px', lineHeight: 1.5 }}>
        Recalculado ahora con el balanceado y el gramaje registrados hasta el domingo anterior a cada pesca (mínimo 3 días antes). El error es cuánto se alejaron las libras reales, en promedio. Con pocas pescas, tómalo solo como una pista.
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '560px' }}>
          <thead><tr>
            <th style={{ ...th, ...izq }}>Finca</th><th style={th}>Pescas</th><th style={th}>El que más acierta</th><th style={th}>Su error</th><th style={th}>Error con 7 días · 100%</th>
          </tr></thead>
          <tbody>
            {grupos.map(g => (
              <Fragment key={g.finca}>
                <tr onClick={() => setAbierta(abierta === g.finca ? null : g.finca)} style={{ cursor: 'pointer' }}>
                  <td style={{ ...td, ...izq }}><span style={{ display: 'inline-block', width: '14px', fontSize: '10px', color: GRIS }}>{abierta === g.finca ? '▾' : '▸'}</span>{g.finca}</td>
                  <td style={td}>{g.n}{g.n < 3 && <span style={{ color: AMBAR, fontSize: '11px' }}> · pocas</span>}</td>
                  <td style={{ ...td, fontWeight: 600 }}>{escTxt(g.mejor)}</td>
                  <td style={td}>{pct(g.tabla[g.mejor.k].error)}</td>
                  <td style={{ ...td, color: GRIS }}>{pct(g.tabla['7-100'].error)}</td>
                </tr>
                {abierta === g.finca && (
                  <tr><td colSpan={5} style={{ padding: '10px 14px 14px', background: '#f7f9fb' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '80px repeat(4, minmax(70px, 110px))', gap: '4px', fontSize: '12.5px', textAlign: 'center' }}>
                      <span />
                      {SUPUESTOS.map(p => <span key={p} style={{ color: GRIS }}>{p}%</span>)}
                      {VENTANAS.map(n => (
                        <Fragment key={n}>
                          <span style={{ color: GRIS, textAlign: 'left' }}>{n} días</span>
                          {SUPUESTOS.map(p => {
                            const k = n + '-' + p, on = g.mejor.k === k
                            return <span key={k} title={`En promedio salió ${pct(g.tabla[k].sesgo, true)} frente a lo estimado`} style={{ padding: '4px', borderRadius: '6px', background: on ? '#e7f6ef' : 'white', color: on ? VERDE : NAVY, fontWeight: on ? 600 : 400 }}>{pct(g.tabla[k].error)}</span>
                          })}
                        </Fragment>
                      ))}
                    </div>
                    <div style={{ fontSize: '11px', color: GRIS, marginTop: '8px' }}>Error promedio de cada combinación (menor es mejor).</div>
                  </td></tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </Plegable>
  )
}

function Comparacion({ rows, todasFincas }) {
  const vs = rows.filter(r => r.dif != null).sort((a, b) => a.dif - b.dif)
  if (!vs.length) return null
  const max = Math.max(0.3, ...vs.map(r => Math.abs(r.dif)))
  return (
    <Plegable titulo="Cómo terminó vs la estimación" nota={`${vs.length} ${vs.length === 1 ? 'pesca' : 'pescas'} con estimación`}>
      <div style={{ fontSize: '12px', color: GRIS, marginBottom: '12px' }}>
        Libras recibidas + repaño (o las de finca si aún no hay liquidación) contra la biomasa que se validó en Estimación antes de pescar. A la izquierda: salió menos de lo esperado.
      </div>
      {vs.map(r => {
        const w = Math.abs(r.dif) / max * 50
        const c = colorDif(r.dif)
        return (
          <div key={r.ciclo_id} style={{ display: 'grid', gridTemplateColumns: todasFincas ? '170px 1fr 260px' : '110px 1fr 260px', alignItems: 'center', gap: '10px', padding: '5px 0' }}>
            <div style={{ fontSize: '13px' }}>{r.piscina}{todasFincas && <span style={{ color: GRIS, fontSize: '12px' }}> · {r.finca}</span>}</div>
            <div style={{ position: 'relative', height: '16px', background: '#f3f6f9', borderRadius: '8px' }}>
              <div style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: '1px', background: '#b9c6d2' }} />
              <div style={{ position: 'absolute', top: '2px', bottom: '2px', borderRadius: '6px', background: c, width: w + '%', left: r.dif < 0 ? (50 - w) + '%' : '50%' }} />
            </div>
            <div style={{ fontSize: '12.5px' }}>
              <b style={{ color: c, fontWeight: 600 }}>{pct(r.dif, true)}</b>
              <span style={{ color: GRIS }}> · {n0(r.lbFinal)} vs {n0(r.estimado)} lb</span>
            </div>
          </div>
        )
      })}
    </Plegable>
  )
}

function Detalle({ r, raleos = [] }) {
  const it = (k, v) => v ? <div><div style={{ fontSize: '11px', color: GRIS }}>{k}</div><div style={{ fontSize: '13px', color: NAVY, marginTop: '2px' }}>{v}</div></div> : null
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: '12px 18px', padding: '14px 18px 16px', background: '#f7f9fb' }}>
      {it('Precría', r.precria ? `${r.precria} · sembrada ${corta(r.fecha_siembra_precria)}` : 'Siembra directa')}
      {it('Larva sembrada (precría)', r.larva_precria > 0 ? n0(r.larva_precria) : null)}
      {it('Entró a engorde', r.fecha_entrada ? `${corta(r.fecha_entrada)} · ${r.animales ? n0(r.animales) + ' animales' : ''}` : null)}
      {it('Raleos', raleos.length ? raleos.map(a => `${corta(a.fecha)}: ${num(a.libras) > 0 ? n0(num(a.libras)) + ' lb' : 'sin libras'}${num(a.gramaje) ? ' a ' + n1(num(a.gramaje)) + ' g' : ''}`).join(' · ') : (r.n_raleos > 0 ? `${r.n_raleos} · ${n0(num(r.libras_raleo))} lb` : null))}
      {it('Alimento total', r.alimento ? n0(r.alimento) + ' lb' : null)}
      {it('Balanceado', r.balanceado)}
      {it('Costo balanceado', num(r.costo_balanceado) ? usd(num(r.costo_balanceado)) : null)}
      {it('Costo insumos', num(r.costo_insumos) ? usd(num(r.costo_insumos)) : null)}
      {it('Costo indirectos', num(r.costo_indirectos) ? usd(num(r.costo_indirectos)) + (r.indirectos_estimado ? ' (estimado)' : '') : null)}
      {it('Costo total', r.costo ? usd(r.costo) : null)}
      {r.insumos && <div style={{ gridColumn: '1 / -1' }}>{it('Insumos principales', r.insumos)}</div>}
    </div>
  )
}

// Totales de una finca, en las mismas columnas que sus pescas.
function FilaFinca({ finca, rs, abierta, onClick }) {
  const g = resumir(rs)
  const suma = f => rs.reduce((t, r) => t + (f(r) || 0), 0)
  const totales = suma(r => (r.pendiente ? 0 : r.libras)), recibidas = suma(r => r.recVista), repano = suma(r => r.repano)
  const conDif = rs.filter(r => r.difRec != null), dif = conDif.reduce((t, r) => t + r.difRec, 0)
  const revisar = conDif.filter(r => r.revisarRec).length
  const c = { ...td, fontWeight: 500, background: '#f7f9fb' }
  const hueco = <td style={c} />
  return (
    <tr onClick={onClick} aria-expanded={abierta} style={{ cursor: 'pointer' }}>
      <td style={{ ...c, ...izq, paddingLeft: '10px', fontWeight: 600 }}>
        <span style={{ display: 'inline-block', width: '12px', fontSize: '10px', color: GRIS }}>{abierta ? '▾' : '▸'}</span>{finca}
      </td>
      <td style={{ ...c, ...izq, color: GRIS, fontWeight: 400 }}>{g.n} {g.n === 1 ? 'pesca' : 'pescas'}</td>
      {hueco}{hueco}{hueco}{hueco}{hueco}
      <td style={c}>{g.g != null ? n1(g.g) + ' g' : vacio}</td>
      <td style={c}>{totales ? n0(totales) : vacio}</td>
      <td style={c}>{recibidas ? n0(recibidas) : vacio}</td>
      <td style={c}>{repano ? n0(repano) : vacio}</td>
      <td style={{ ...c, color: revisar ? ROJO : VERDE }}>
        {!conDif.length ? vacio : <>{dif > 0 ? '+' : dif < 0 ? '−' : ''}{n0(Math.abs(dif))}{revisar ? <Sub color={ROJO}>{revisar} por revisar</Sub> : ' ✓'}</>}
      </td>
      <td style={c}>{g.lbHa != null ? n0(g.lbHa) : vacio}</td>
      {hueco}
      <td style={{ ...c, color: g.difTotal != null ? colorDif(g.difTotal) : NAVY }}>{g.difTotal != null ? <>{pct(g.difTotal, true)}<Sub>en {g.nVs}</Sub></> : vacio}</td>
      {hueco}
      <td style={c}>{g.sobrev != null ? pct(g.sobrev) : vacio}</td>
      <td style={c}>{g.fca != null ? n2(g.fca) : vacio}</td>
      <td style={{ ...c, paddingRight: '10px' }}>{g.cpl != null ? usd(g.cpl) : vacio}</td>
    </tr>
  )
}

function TablaPescas({ rows, aflojes, onLibras, onRepano, onRecibidas }) {
  const [abierta, setAbierta] = useState(null)
  const [orden, setOrden] = useState({ k: 'fecha_cosecha', dir: -1 })
  const val = (r, k) => (k === 'finca' || k === 'piscina' || k === 'laboratorio') ? String(r[k] || '').toLowerCase() : (r[k] ?? -Infinity)
  const lista = useMemo(() => [...rows].sort((a, b) => {
    const x = val(a, orden.k), y = val(b, orden.k)
    const c = x < y ? -1 : x > y ? 1 : 0
    return c ? c * orden.dir : String(a.piscina).localeCompare(String(b.piscina), 'es', { numeric: true })
  }), [rows, orden])
  // Una fila por finca, como en el Resumen: clic y se despliegan sus pescas.
  const grupos = useMemo(() => {
    const m = new Map()
    for (const r of lista) { if (!m.has(r.finca)) m.set(r.finca, []); m.get(r.finca).push(r) }
    const dir = orden.k === 'finca' ? orden.dir : 1
    return [...m].sort((a, b) => dir * a[0].localeCompare(b[0], 'es'))
  }, [lista, orden])
  // Con una sola finca ya viene abierta.
  const [cambiadas, setCambiadas] = useState({})
  const estaAbierta = f => cambiadas[f] ?? grupos.length === 1
  const todas = grupos.every(([f]) => estaAbierta(f))
  const H = ({ k, children, t, izquierda, extra }) => (
    <th title={t} onClick={() => setOrden(o => o.k === k ? { k, dir: -o.dir } : { k, dir: (k === 'finca' || k === 'piscina' || k === 'laboratorio') ? 1 : -1 })}
      style={{ ...th, ...(izquierda ? izq : null), ...extra, cursor: 'pointer', userSelect: 'none', color: orden.k === k ? NAVY : GRIS }}>
      {children}{orden.k === k ? (orden.dir > 0 ? ' ↑' : ' ↓') : ''}
    </th>
  )
  return (
    <div style={caja}>
      {grupos.length > 1 && (
        <div style={{ textAlign: 'right', padding: '8px 10px 0' }}>
          <button type="button" onClick={() => setCambiadas(Object.fromEntries(grupos.map(([f]) => [f, !todas])))}
            style={{ border: 'none', background: 'none', padding: 0, color: AZUL, fontSize: '12.5px', fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' }}>{todas ? 'Cerrar todas ▴' : 'Abrir todas ▾'}</button>
        </div>
      )}
      <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '1080px' }}>
        <thead>
          <tr>
            <H k="finca" izquierda extra={{ paddingLeft: '10px' }}>Finca</H>
            <H k="piscina" izquierda>Piscina</H>
            <H k="laboratorio" izquierda>Laboratorio</H>
            <H k="dias_precria" t="Días en precría y gramaje al pasar a engorde. Abajo: sobrevivencia en precría">Precría · sob.</H>
            <H k="densidad_ha" t="Animales que entraron a engorde por hectárea">Densidad /ha</H>
            <H k="dias_secado" t="Días entre la pesca anterior de la piscina y esta siembra">Secado</H>
            <H k="fecha_cosecha" t="Fecha de pesca. Abajo: días de engorde">Pesca · días</H>
            <H k="g" t="Peso del último muestreo antes de pescar">Gramaje</H>
            <H k="libras" t="Libras de la pesca final + las de aflojes (abajo, los aflojes)">Lb totales</H>
            <H k="recVista" t="Igual a las libras totales (menos el repaño) hasta que escribes lo de la liquidación">Lb recibidas</H>
            <H k="repano" t="Libras que no pasan por Costa Logistics: venta local">Repaño</H>
            <H k="difRec" t="Lb totales − recibidas − repaño">Dife&shy;rencia</H>
            <H k="lbHa">Lb/ha</H>
            <H k="estimado" t="Biomasa validada en Estimación antes de pescar. Abajo: con qué escenario se guardó">Estimado</H>
            <H k="dif">Real vs est.</H>
            <th style={th} title="Recalculado ahora: la combinación que más se habría acercado a lo pescado">Más cercano</th>
            <H k="sobrev" t="Recibidas + repaño (o libras de finca) ÷ (gramaje × animales que entraron a engorde)">Sobrev.</H>
            <H k="fca" t="Alimento ÷ libras producidas (descuenta lo que entró por transferencia)">FCA</H>
            <H k="cpl" t="Costo total ÷ (recibidas + repaño); sin liquidación, ÷ libras de finca. Igual Lb/ha, sobrevivencia, FCA y real vs est." extra={{ paddingRight: '10px' }}>Costo/lb</H>
          </tr>
        </thead>
        <tbody>
          {grupos.map(([finca, rs]) => (
            <Fragment key={finca}>
              <FilaFinca finca={finca} rs={rs} abierta={estaAbierta(finca)} onClick={() => setCambiadas(c => ({ ...c, [finca]: !estaAbierta(finca) }))} />
              {estaAbierta(finca) && rs.map(r => (
            <Fragment key={r.ciclo_id}>
              <tr onClick={() => setAbierta(abierta === r.ciclo_id ? null : r.ciclo_id)} style={{ cursor: 'pointer' }}>
                <td style={{ ...td, ...izq, paddingLeft: '10px', color: GRIS }}>
                  <span style={{ display: 'inline-block', width: '12px', fontSize: '10px', marginLeft: '14px' }}>{abierta === r.ciclo_id ? '▾' : '▸'}</span>
                </td>
                <td style={{ ...td, ...izq, fontWeight: 500 }}>{r.piscina}</td>
                <td style={{ ...td, ...izq, whiteSpace: 'normal' }}>{r.laboratorio || vacio}</td>
                <td style={td}>{r.dias_precria > 0 ? <>{r.dias_precria} d{num(r.gramaje_transf) ? <span style={{ color: GRIS }}> · {num(r.gramaje_transf)} g</span> : null}</> : vacio}{r.sobrevPre > 0 && <Sub>sob. {pct(r.sobrevPre)}</Sub>}</td>
                <td style={td}>{num(r.densidad_ha) ? n0(num(r.densidad_ha)) : vacio}</td>
                <td style={td}>{r.dias_secado != null ? r.dias_secado + ' d' : vacio}</td>
                <td style={td}>{corta(r.fecha_cosecha)}{r.dias_engorde != null && <Sub>{r.dias_engorde} días</Sub>}</td>
                <td style={td}>{r.g ? n1(r.g) + ' g' : vacio}</td>
                <td style={td}>
                  <EditNum valor={r.pendiente ? null : r.libras} texto={r.pendiente ? null : n0(r.libras)} ph="Total" vacioTxt="+ Libras"
                    etiqueta="Cargar o corregir las libras totales (pesca + aflojes)" onGuardar={n => onLibras(r.ciclo_id, n, r.afloje)} />
                  {r.afloje > 0 && <Sub>afloje {n0(r.afloje)}</Sub>}
                  {r.sospechosa && !r.recibidas && <Sub color={ROJO}><span title="Las libras no cuadran con los animales y el gramaje: revisar si están bien digitadas">revisar</span></Sub>}
                </td>
                <td style={td}>
                  <span style={{ position: 'relative' }}>
                    <EditNum valor={r.recVista} texto={r.recVista != null ? <span style={{ color: r.recibidas ? NAVY : '#93a3b3' }}>{n0(r.recVista)}</span> : null} ph="Libras" vacioTxt="+ Recibidas" ceroVale
                      etiqueta={r.recibidas ? 'Libras de la liquidación (0 vuelve a las de finca)' : 'Todavía igual a las libras totales: escribe lo de la liquidación'} onGuardar={n => onRecibidas(r.ciclo_id, n)} />
                    {/* Fuera del flujo para que el número quede alineado con los demás. */}
                    {r.recibidas && <span style={{ position: 'absolute', top: '100%', right: 0, marginTop: '1px', fontSize: '7.5px', lineHeight: '10px', color: '#7fae9d', whiteSpace: 'nowrap' }}>✓ liquidado</span>}
                  </span>
                </td>
                <td style={td}>
                  <EditNum valor={r.repano || null} texto={r.repano ? n0(r.repano) : null} ph="Libras" vacioTxt="+ Repaño" ceroVale
                    etiqueta="Cargar o corregir el repaño (0 lo borra)" onGuardar={n => onRepano(r.ciclo_id, n)} />
                </td>
                <td style={{ ...td, color: r.revisarRec ? ROJO : VERDE, fontWeight: r.revisarRec ? 600 : 400 }}>
                  {r.difRec == null ? vacio : <span title={r.revisarRec ? 'No cuadra: revisar guías, repaño o libras de finca' : 'Cuadra'}>{r.difRec > 0 ? '+' : r.difRec < 0 ? '−' : ''}{n0(Math.abs(r.difRec))}{r.revisarRec ? <Sub color={ROJO}>revisar</Sub> : ' ✓'}</span>}
                </td>
                <td style={td}>{r.lbHa != null ? n0(r.lbHa) : vacio}</td>
                <td style={td}>{r.estimado != null ? <>{n0(r.estimado)}<Sub color={r.guardada ? GRIS : '#aab8c6'}>{r.guardada ? escTxt(r.guardada) : <span title="Se guardó antes de que se registrara el escenario">sin escenario</span>}</Sub></> : vacio}</td>
                <td style={{ ...td, fontWeight: 500, color: r.dif != null ? colorDif(r.dif) : NAVY }}>{r.dif != null ? pct(r.dif, true) : vacio}</td>
                <td style={td}>{r.sim && !r.sospechosa ? <span title={`Habría estimado ${n0(r.sim.bio[r.sim.mejor.k])} lb al ${corta(r.sim.corte)}`}>{escTxt(r.sim.mejor)}<Sub color={colorDif(r.sim.dif[r.sim.mejor.k])}>{pct(r.sim.dif[r.sim.mejor.k], true)}</Sub></span> : vacio}</td>
                <td style={td}>{r.sobrev != null ? pct(r.sobrev) : vacio}</td>
                <td style={td}>{r.fca > 0 ? (r.fca >= 3 ? <span style={{ color: AMBAR }} title="Parece alto: revisar alimento o transferencias">{n2(r.fca)}<Sub color={AMBAR}>revisar</Sub></span> : n2(r.fca)) : vacio}</td>
                <td style={{ ...td, paddingRight: '10px' }} title={r.recibidas ? `Calculado con lo recibido${r.repano ? ' + repaño' : ''}: ${n0(r.lbFinal)} lb` : 'Calculado con las libras de finca (todavía sin liquidación)'}>
                  {r.cpl > 0 ? <>{usd(r.cpl)}<Sub color={r.revisarRec ? ROJO : GRIS}>{r.recibidas ? 'recibido' : 'finca'}</Sub></> : vacio}
                </td>
              </tr>
              {abierta === r.ciclo_id && <tr><td colSpan={19} style={{ padding: 0 }}><Detalle r={r} raleos={aflojes.filter(a => a.ciclo_id === r.ciclo_id)} /></td></tr>}
            </Fragment>
              ))}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function TablaLabs({ rows }) {
  const grupos = useMemo(() => {
    const m = {}
    rows.forEach(r => { (m[r.laboratorio || 'Sin laboratorio'] ||= []).push(r) })
    return Object.entries(m).map(([lab, rs]) => ({ lab, ...resumir(rs) })).sort((a, b) => b.lib - a.lib)
  }, [rows])
  return (
    <div style={caja}>
      <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '820px' }}>
        <thead><tr>
          <th style={{ ...th, ...izq, paddingLeft: '16px' }}>Laboratorio</th>
          <th style={th}>Pescas</th><th style={th}>Libras</th><th style={th}>Lb/ha</th>
          <th style={th}>Días</th><th style={th}>Gramaje</th><th style={th}>Sobrev.</th><th style={th}>FCA</th>
          <th style={{ ...th, paddingRight: '16px' }}>Costo/lb</th>
        </tr></thead>
        <tbody>
          {grupos.map(g => (
            <tr key={g.lab}>
              <td style={{ ...td, ...izq, paddingLeft: '16px', fontWeight: 500 }}>{g.lab}</td>
              <td style={td}>{g.n}</td>
              <td style={td}>{n0(g.lib)}</td>
              <td style={td}>{g.lbHa != null ? n0(g.lbHa) : vacio}</td>
              <td style={td}>{g.dias != null ? n0(g.dias) : vacio}</td>
              <td style={td}>{g.g != null ? n1(g.g) + ' g' : vacio}</td>
              <td style={td}>{g.sobrev != null ? pct(g.sobrev) : vacio}</td>
              <td style={td}>{g.fca != null ? n2(g.fca) : vacio}</td>
              <td style={{ ...td, paddingRight: '16px' }}>{g.cpl != null ? usd(g.cpl) : vacio}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Aflojes({ filas, todasFincas, onRaleo }) {
  const rows = filas.map(a => ({ ...a, lb: num(a.libras) || 0, g: num(a.gramaje), ha: num(a.hectareas) }))
  const lb = rows.reduce((t, a) => t + a.lb, 0)
  const pisc = new Set(rows.map(a => a.ciclo_id))
  const ha = [...pisc].reduce((t, id) => t + (rows.find(a => a.ciclo_id === id).ha || 0), 0)
  const conG = rows.filter(a => a.g > 0 && a.lb > 0)
  const gProm = conG.length ? conG.reduce((t, a) => t + a.g * a.lb, 0) / conG.reduce((t, a) => t + a.lb, 0) : null
  return (
    <>
      <div style={{ display: 'flex', gap: '11px', flexWrap: 'wrap', marginBottom: '14px' }}>
        <Kpi k="Aflojes" v={rows.length} nota={`${pisc.size} ${pisc.size === 1 ? 'piscina' : 'piscinas'}`} />
        <Kpi k="Libras" v={n0(lb)} nota={ha ? `${n0(lb / ha)} lb/ha de aflojes` : null} />
        <Kpi k="Gramaje promedio" v={gProm ? n1(gProm) + ' g' : '—'} nota="ponderado por libras" />
      </div>
      <div style={caja}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '720px' }}>
          <thead><tr>
            <th style={{ ...th, ...izq, paddingLeft: '16px' }}>Piscina</th>
            <th style={th}>Fecha</th><th style={th}>Libras</th><th style={th}>Lb/ha</th><th style={th}>Gramaje</th>
            <th style={{ ...th, ...izq }}>Laboratorio</th><th style={{ ...th, ...izq, paddingRight: '16px' }}>Observación</th>
          </tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={7} style={{ ...td, ...izq, color: GRIS, padding: '24px 16px' }}>No hubo aflojes en este período.</td></tr>}
            {rows.map(a => (
              <tr key={a.evento_id}>
                <td style={{ ...td, ...izq, paddingLeft: '16px', fontWeight: 500 }}>{a.piscina}{todasFincas && <span style={{ color: GRIS, fontWeight: 400, fontSize: '12px' }}> · {a.finca}</span>}</td>
                <td style={td}>{corta(a.fecha)}</td>
                <td style={td}><EditNum valor={a.lb > 0 ? a.lb : null} texto={a.lb > 0 ? n0(a.lb) : null} ph="Libras" vacioTxt="+ Agregar libras" etiqueta="Cargar o corregir las libras raleadas" onGuardar={n => onRaleo(a.evento_id, n, a.g)} /></td>
                <td style={td}>{a.lb > 0 && a.ha ? n0(a.lb / a.ha) : vacio}</td>
                <td style={td}><EditNum valor={a.g} texto={a.g ? n1(a.g) + ' g' : null} ph="Gramos" vacioTxt="+ Agregar gramaje" etiqueta="A qué gramaje se raleó" onGuardar={n => onRaleo(a.evento_id, a.lb > 0 ? a.lb : null, n)} /></td>
                <td style={{ ...td, ...izq }}>{a.laboratorio || vacio}</td>
                <td style={{ ...td, ...izq, paddingRight: '16px', whiteSpace: 'normal', color: GRIS }}>{a.observacion || ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

// Desplegable con casillas para elegir varias opciones. vacío = todas.
function Multi({ etiqueta, todas, opciones, valor, onCambio }) {
  const [abierto, setAbierto] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!abierto) return
    const fuera = e => { if (ref.current && !ref.current.contains(e.target)) setAbierto(false) }
    document.addEventListener('mousedown', fuera)
    return () => document.removeEventListener('mousedown', fuera)
  }, [abierto])
  const sel = new Set(valor)
  const txt = valor.length === 0 ? todas : valor.length <= 2 ? opciones.filter(o => sel.has(o.id)).map(o => o.nombre).join(', ') : `${valor.length} ${etiqueta}`
  const alt = id => onCambio(sel.has(id) ? valor.filter(x => x !== id) : [...valor, id])
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button type="button" onClick={() => setAbierto(a => !a)} style={{ ...selEst, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
        {txt} <span style={{ fontSize: '10px', color: GRIS }}>▾</span>
      </button>
      {abierto && (
        <div style={{ position: 'absolute', top: '100%', left: 0, marginTop: '4px', zIndex: 20, background: 'white', border: '1px solid ' + BORDE, borderRadius: '10px', boxShadow: '0 6px 18px rgba(12,39,66,.12)', minWidth: '210px', maxHeight: '340px', overflowY: 'auto', padding: '6px' }}>
          <button type="button" onClick={() => onCambio([])} style={{ display: 'block', width: '100%', textAlign: 'left', border: 'none', background: valor.length === 0 ? '#eef5fb' : 'none', padding: '7px 9px', borderRadius: '7px', fontFamily: 'inherit', fontSize: '13px', color: NAVY, cursor: 'pointer', fontWeight: 600 }}>{todas}</button>
          {opciones.map(o => (
            <label key={o.id} style={{ display: 'flex', alignItems: 'center', gap: '9px', padding: '7px 9px', fontSize: '13px', color: NAVY, cursor: 'pointer', borderRadius: '7px' }}>
              <input type="checkbox" checked={sel.has(o.id)} onChange={() => alt(o.id)} /> {o.nombre}
            </label>
          ))}
        </div>
      )}
    </div>
  )
}

// Últimos 18 meses, del más reciente al más antiguo.
function mesesDisponibles() {
  const h = hoyISO(); let y = Number(h.slice(0, 4)), m = Number(h.slice(5, 7))
  const out = []
  for (let i = 0; i < 18; i++) {
    out.push({ id: `${y}-${String(m).padStart(2, '0')}`, nombre: `${MESES[m - 1]} ${y}` })
    m--; if (m === 0) { m = 12; y-- }
  }
  return out
}
const finDeMes = ym => { const [y, m] = ym.split('-').map(Number); return `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}` }

export default function ReportePescas({ fincas = [] }) {
  const meses = useMemo(mesesDisponibles, [])
  const [mesesSel, setMesesSel] = useState(() => [meses[0].id])
  const [fincasSel, setFincasSel] = useState([])
  const [vista, setVista] = useState('pescas')
  const [pescas, setPescas] = useState(null)
  const [aflojes, setAflojes] = useState([])
  const [error, setError] = useState(null)
  const [recarga, setRecarga] = useState(0)
  const soloRecarga = useRef(false)   // al guardar una libra se recarga sin vaciar la pantalla

  // Se pide el rango que cubre los meses elegidos y se filtra acá.
  const ms = [...mesesSel].sort()
  const desde = (ms.length ? ms[0] : meses[meses.length - 1].id) + '-01'
  const hasta = finDeMes(ms.length ? ms[ms.length - 1] : meses[0].id)
  const llave = ms.join(',')

  useEffect(() => {
    let vivo = true
    if (!soloRecarga.current) setPescas(null)
    soloRecarga.current = false
    setError(null)
    const a = { p_finca: fincasSel.length === 1 ? fincasSel[0] : null, p_desde: desde, p_hasta: hasta }
    Promise.all([
      supabase.schema('produccion').rpc('fn_reporte_pescas', a),
      supabase.schema('produccion').rpc('fn_reporte_aflojes', a),
    ]).then(([p, f]) => {
      if (!vivo) return
      if (p.error) { setError(p.error.message); setPescas([]); return }
      setPescas(p.data || []); setAflojes(f.data || [])
    })
    return () => { vivo = false }
  }, [fincasSel.length === 1 ? fincasSel[0] : '', desde, hasta, recarga])

  // Devuelven un texto de error, o null si salió bien.
  const guardarLibras = async (cicloId, total, afloje) => {
    const libras = total - (afloje || 0)   // la pesca final es el total menos lo que ya salió en aflojes
    if (!(libras > 0)) return `El total tiene que ser mayor que los aflojes (${n0(afloje || 0)} lb).`
    const { error } = await supabase.schema('produccion').rpc('fn_cargar_libras_pesca', { p_ciclo: cicloId, p_libras: libras })
    if (error) return error.message
    soloRecarga.current = true; setRecarga(x => x + 1); return null
  }
  const guardarRepano = async (cicloId, libras) => {
    const { error } = await supabase.schema('produccion').rpc('fn_guardar_repano', { p_ciclo: cicloId, p_libras: libras })
    if (error) return error.message
    soloRecarga.current = true; setRecarga(x => x + 1); return null
  }
  const guardarRecibidas = async (cicloId, libras) => {
    const { error } = await supabase.schema('produccion').rpc('fn_guardar_liquidada', { p_ciclo: cicloId, p_libras: libras })
    if (error) return error.message
    soloRecarga.current = true; setRecarga(x => x + 1); return null
  }
  const guardarRaleo = async (eventoId, libras, gramaje) => {
    const { error } = await supabase.schema('produccion').rpc('fn_corregir_raleo', { p_evento: eventoId, p_libras: libras, p_gramaje: gramaje })
    if (error) return error.message
    soloRecarga.current = true; setRecarga(x => x + 1); return null
  }

  const nombresSel = new Set(fincas.filter(f => fincasSel.includes(f.id)).map(f => f.nombre))
  const buenaFinca = x => !nombresSel.size || nombresSel.has(x.finca)
  const buenMes = f => !ms.length || ms.includes(String(f).slice(0, 7))
  const datos = useMemo(() => (pescas || []).filter(r => buenaFinca(r) && buenMes(r.fecha_cosecha)), [pescas, llave, fincasSel.join(',')])
  const aflojesVis = useMemo(() => aflojes.filter(a => buenaFinca(a) && buenMes(a.fecha)), [aflojes, llave, fincasSel.join(',')])
  const unaFinca = nombresSel.size === 1

  // Historial de escenarios: se lee aparte para no demorar la tabla.
  const [historial, setHistorial] = useState(null)
  useEffect(() => {
    let vivo = true
    setHistorial(null)
    if (!pescas?.length) return
    cargarHistorial(pescas).then(h => { if (vivo) setHistorial(h) }).catch(e => { if (vivo) { setHistorial({}); setError(e.message) } })
    return () => { vivo = false }
  }, [pescas])
  const [recibidas, setRecibidas] = useState({})
  useEffect(() => {
    let vivo = true
    if (!pescas?.length) return
    supabase.schema('produccion').rpc('fn_reporte_libras', { p_ciclos: pescas.map(p => p.ciclo_id) }).then(({ data, error }) => {
      if (!vivo) return
      if (error) { setError(error.message); return }
      setRecibidas(Object.fromEntries((data || []).map(x => [x.ciclo_id, x])))
    })
    return () => { vivo = false }
  }, [pescas])
  const rows = useMemo(() => datos.map(x => {
    const r = calcular(x), h = historial?.[r.ciclo_id]
    const f = conRecibidas({ ...r, guardada: h?.guardada || null }, recibidas[r.ciclo_id])
    // La simulación usa lo mismo que el resto: se le suma la diferencia entre lo recibido y lo de finca.
    const sim = h?.sim && !f.sospechosa ? conReal(h.sim, f.lbFinal - (r.pendiente ? Number(x.libras_cosecha) || 0 : r.libras)) : null
    return { ...f, sim }
  }), [datos, historial, recibidas])
  const s = useMemo(() => resumir(rows), [rows])
  const todasFincas = !unaFinca

  const descargar = () => {
    descargarCSV(`reporte_pescas_${desde}_${hasta}`, [
      { titulo: 'Finca', valor: r => r.finca }, { titulo: 'Piscina', valor: r => r.piscina }, { titulo: 'Has', valor: r => r.ha },
      { titulo: 'Laboratorio', valor: r => r.laboratorio }, { titulo: 'Precría', valor: r => r.precria },
      { titulo: 'Siembra precría', valor: r => r.fecha_siembra_precria }, { titulo: 'Larva precría', valor: r => r.larva_precria },
      { titulo: 'Días precría', valor: r => r.dias_precria }, { titulo: 'PL/g o g transferido', valor: r => r.gramaje_transf },
      { titulo: 'Sobrev. precría', valor: r => r.sobrevPre != null ? n2(r.sobrevPre * 100) : '' },
      { titulo: 'Animales a engorde', valor: r => r.animales }, { titulo: 'Densidad/ha', valor: r => r.densidad_ha },
      { titulo: 'Días de secado', valor: r => r.dias_secado }, { titulo: 'Fecha siembra engorde', valor: r => r.fecha_entrada },
      { titulo: 'Fecha pesca', valor: r => r.fecha_cosecha }, { titulo: 'Días engorde', valor: r => r.dias_engorde },
      { titulo: 'Gramaje', valor: r => r.g }, { titulo: 'Libras cosecha', valor: r => r.libras_cosecha },
      { titulo: 'Libras raleo', valor: r => r.libras_raleo }, { titulo: 'Libras totales', valor: r => r.libras },
      { titulo: 'Lb recibidas', valor: r => r.recVista ?? '' }, { titulo: 'Liquidado', valor: r => r.recibidas ? 'sí' : 'no' }, { titulo: 'Repaño lb', valor: r => r.repano || '' },
      { titulo: 'Diferencia lb', valor: r => r.difRec != null ? Math.round(r.difRec) : '' },
      { titulo: 'Lb/ha', valor: r => r.lbHa != null ? Math.round(r.lbHa) : '' },
      { titulo: 'Estimado lb', valor: r => r.estimado != null ? Math.round(r.estimado) : '' },
      { titulo: 'Escenario guardado', valor: r => r.guardada ? escTxt(r.guardada) : '' },
      { titulo: 'Escenario más cercano', valor: r => r.sim ? escTxt(r.sim.mejor) : '' },
      { titulo: 'Más cercano: real vs estimado %', valor: r => r.sim ? n1(r.sim.dif[r.sim.mejor.k] * 100) : '' },
      { titulo: 'Real vs estimado %', valor: r => r.dif != null ? n1(r.dif * 100) : '' },
      { titulo: 'Sobrevivencia %', valor: r => r.sobrev != null ? n1(r.sobrev * 100) : '' },
      { titulo: 'FCA', valor: r => r.fca != null ? Math.round(r.fca * 1000) / 1000 : '' }, { titulo: 'Alimento lb', valor: r => r.alimento },
      { titulo: 'Balanceado', valor: r => r.balanceado }, { titulo: 'Costo total', valor: r => r.costo }, { titulo: 'Costo/lb', valor: r => r.cpl }, { titulo: 'Libras usadas en los cálculos', valor: r => r.lbFinal || '' },
    ], rows)
  }

  return (
    <div style={{ fontFamily: 'inherit', color: NAVY, width: '100%' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap', marginBottom: '16px' }}>
        <div style={{ fontSize: '20px', fontWeight: 600, marginRight: '8px' }}>Reporte de pescas</div>
        <Multi etiqueta="fincas" todas="Todas las fincas" opciones={fincas.map(f => ({ id: f.id, nombre: f.nombre }))} valor={fincasSel} onCambio={setFincasSel} />
        <Multi etiqueta="meses" todas="Todos los meses" opciones={meses} valor={mesesSel} onCambio={setMesesSel} />
        {vista === 'pescas' && rows.length > 0 && (
          <button onClick={descargar} style={{ ...selEst, cursor: 'pointer', marginLeft: 'auto' }}>Descargar Excel</button>
        )}
      </div>
      <div style={{ marginBottom: '16px' }}>
        <Seg valor={vista} onCambio={setVista} opciones={[['pescas', 'Pescas'], ['aflojes', 'Aflojes'], ['labs', 'Laboratorios']]} />
      </div>

      {error && <div style={{ color: ROJO, fontSize: '13px', marginBottom: '12px' }}>No se pudo cargar el reporte: {error}</div>}
      {pescas === null && <div style={{ color: GRIS, fontSize: '13px', padding: '20px 0' }}>Cargando…</div>}

      {pescas !== null && vista === 'aflojes' && <Aflojes filas={aflojesVis} todasFincas={todasFincas} onRaleo={guardarRaleo} />}

      {pescas !== null && vista !== 'aflojes' && (rows.length === 0 ? (
        <div style={{ ...caja, padding: '30px', textAlign: 'center', color: GRIS, fontSize: '13px' }}>No hubo pescas en este período.</div>
      ) : (
        <>
          <div style={{ display: 'flex', gap: '11px', flexWrap: 'wrap', marginBottom: '14px' }}>
            <Kpi k="Pescas" v={s.n} nota={s.pend ? `${s.pend} sin libras cargadas` : null} />
            <Kpi k="Libras" v={n0(s.lib)} nota={s.lbHa ? `${n0(s.lbHa)} lb/ha` : null} />
            <Kpi k="Costo por libra" v={s.cpl ? usd(s.cpl) : '—'} nota="promedio ponderado" />
            <Kpi k="Sobrevivencia" v={s.sobrev != null ? pct(s.sobrev) : '—'} nota="promedio · con el último gramaje" />
            <Kpi k="FCA" v={s.fca != null ? n2(s.fca) : '—'} nota="sin los que piden revisión" />
            <Kpi k="Real vs estimado" v={s.difTotal != null ? pct(s.difTotal, true) : '—'} nota={s.nVs ? `${s.nVs} pescas con estimación` : 'sin estimaciones'} />
          </div>
          {vista === 'pescas' ? (
            <>
              <Comparacion rows={rows} todasFincas={todasFincas} />
              <Aciertos rows={rows} historial={historial} />
              <TablaPescas rows={rows} aflojes={aflojesVis} onLibras={guardarLibras} onRepano={guardarRepano} onRecibidas={guardarRecibidas} />
            </>
          ) : <TablaLabs rows={rows} />}
        </>
      ))}
    </div>
  )
}
