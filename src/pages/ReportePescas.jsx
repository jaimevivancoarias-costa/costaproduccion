import { useState, useEffect, useMemo, useRef, Fragment } from 'react'
import { supabase } from '../lib/supabase'
import { corta, hoyISO, MESES } from '../lib/fechas'
import { descargarCSV } from '../lib/exportar'
import { Seg } from '../components/controles'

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
const pct = (n, signo) => (signo && n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(Math.round(n * 100)) + '%'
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
  const pendiente = !(r.libras > 0)
  const vale = estimacionVale(r)
  const sobrev = !pendiente && r.g > 0 && r.animales > 0 ? r.libras * G_LB / (r.g * r.animales) : null
  return {
    ...r, pendiente, sobrev,
    lbHa: !pendiente && r.ha > 0 ? r.libras / r.ha : null,
    estimado: vale ? r.est_lb : null,
    dif: !pendiente && vale ? r.libras / r.est_lb - 1 : null,
    // Libras que no cuadran con los animales sembrados y el gramaje: casi siempre un error de digitación.
    sospechosa: sobrev != null && (sobrev > 1.05 || sobrev < 0.3),
  }
}

// Promedios de un grupo de pescas (para los KPI y los laboratorios).
export function resumir(rows) {
  const con = rows.filter(r => !r.pendiente)
  const lib = con.reduce((t, r) => t + r.libras, 0)
  const ha = con.reduce((t, r) => t + (r.ha || 0), 0)
  const cc = con.filter(r => r.costo > 0)
  const libC = cc.reduce((t, r) => t + r.libras, 0)
  const sob = con.filter(r => r.sobrev != null && !r.sospechosa)
  const fca = con.filter(r => r.fca > 0 && r.fca < 3)
  const prom = (a, f) => (a.length ? a.reduce((t, r) => t + f(r), 0) / a.length : null)
  const vs = con.filter(r => r.dif != null)
  const real = vs.reduce((t, r) => t + r.libras, 0)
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

const th = { padding: '8px 8px', fontWeight: 500, fontSize: '11px', color: GRIS, textAlign: 'right', whiteSpace: 'nowrap' }
const td = { padding: '10px 8px', fontSize: '13px', textAlign: 'right', borderTop: '0.5px solid #eef3f7', whiteSpace: 'nowrap', color: NAVY }
const izq = { textAlign: 'left' }
const caja = { background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '12px', overflowX: 'auto' }
const selEst = { padding: '8px 12px', fontSize: '13.5px', fontFamily: 'inherit', border: '1px solid ' + BORDE, borderRadius: '10px', background: 'white', color: NAVY }

function Comparacion({ rows, todasFincas }) {
  const vs = rows.filter(r => r.dif != null).sort((a, b) => a.dif - b.dif)
  if (!vs.length) return null
  const max = Math.max(0.3, ...vs.map(r => Math.abs(r.dif)))
  return (
    <div style={{ ...caja, padding: '16px 18px', marginBottom: '14px', overflowX: 'visible' }}>
      <div style={{ fontSize: '12px', letterSpacing: '.04em', color: GRIS, textTransform: 'uppercase', marginBottom: '4px' }}>Cómo terminó vs la estimación</div>
      <div style={{ fontSize: '12px', color: GRIS, marginBottom: '12px' }}>
        Libras pescadas contra la biomasa que se validó en Estimación antes de pescar. A la izquierda: salió menos de lo esperado.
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
              <span style={{ color: GRIS }}> · {n0(r.libras)} vs {n0(r.estimado)} lb</span>
            </div>
          </div>
        )
      })}
    </div>
  )
}

function Detalle({ r }) {
  const it = (k, v) => v ? <div><div style={{ fontSize: '11px', color: GRIS }}>{k}</div><div style={{ fontSize: '13px', color: NAVY, marginTop: '2px' }}>{v}</div></div> : null
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: '12px 18px', padding: '14px 18px 16px', background: '#f7f9fb' }}>
      {it('Precría', r.precria ? `${r.precria} · sembrada ${corta(r.fecha_siembra_precria)}` : 'Siembra directa')}
      {it('Larva sembrada (precría)', r.larva_precria > 0 ? n0(r.larva_precria) : null)}
      {it('Entró a engorde', r.fecha_entrada ? `${corta(r.fecha_entrada)} · ${r.animales ? n0(r.animales) + ' animales' : ''}` : null)}
      {it('Raleos', r.n_raleos > 0 ? `${r.n_raleos} · ${n0(num(r.libras_raleo))} lb` : null)}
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

function TablaPescas({ rows, todasFincas }) {
  const [abierta, setAbierta] = useState(null)
  return (
    <div style={caja}>
      <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '1280px' }}>
        <thead>
          <tr>
            <th style={{ ...th, ...izq, paddingLeft: '16px' }}>Piscina</th>
            <th style={{ ...th, ...izq }}>Laboratorio</th>
            <th style={th} title="Días en precría y gramaje al pasar a engorde">Precría</th>
            <th style={th} title="Sobrevivencia en precría: animales que pasaron ÷ larva sembrada">Sob. precría</th>
            <th style={th} title="Animales que entraron a engorde por hectárea">Densidad/ha</th>
            <th style={th} title="Días entre la pesca anterior de la piscina y esta siembra">Secado</th>
            <th style={th}>Pesca</th>
            <th style={th}>Días</th>
            <th style={th} title="Peso del último muestreo antes de pescar">Gramaje</th>
            <th style={th}>Libras</th>
            <th style={th}>Lb/ha</th>
            <th style={th} title="Biomasa validada en Estimación antes de pescar">Estimado</th>
            <th style={th}>Real vs est.</th>
            <th style={th} title="Libras pescadas ÷ (gramaje × animales que entraron a engorde)">Sobrev.</th>
            <th style={th} title="Alimento ÷ libras producidas (descuenta lo que entró por transferencia)">FCA</th>
            <th style={{ ...th, paddingRight: '16px' }}>Costo/lb</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <Fragment key={r.ciclo_id}>
              <tr onClick={() => setAbierta(abierta === r.ciclo_id ? null : r.ciclo_id)} style={{ cursor: 'pointer' }}>
                <td style={{ ...td, ...izq, paddingLeft: '16px', fontWeight: 500 }}>
                  <span style={{ display: 'inline-block', width: '14px', color: GRIS, fontSize: '10px' }}>{abierta === r.ciclo_id ? '▾' : '▸'}</span>
                  {r.piscina}{todasFincas && <span style={{ color: GRIS, fontWeight: 400, fontSize: '12px' }}> · {r.finca}</span>}
                </td>
                <td style={{ ...td, ...izq }}>{r.laboratorio || vacio}</td>
                <td style={td}>{r.dias_precria > 0 ? <>{r.dias_precria} d{num(r.gramaje_transf) ? <span style={{ color: GRIS }}> · {num(r.gramaje_transf)} g</span> : null}</> : vacio}</td>
                <td style={td}>{r.sobrevPre > 0 ? pct(r.sobrevPre) : vacio}</td>
                <td style={td}>{num(r.densidad_ha) ? n0(num(r.densidad_ha)) : vacio}</td>
                <td style={td}>{r.dias_secado != null ? r.dias_secado + ' d' : vacio}</td>
                <td style={td}>{corta(r.fecha_cosecha)}</td>
                <td style={td}>{r.dias_engorde ?? vacio}</td>
                <td style={td}>{r.g ? n1(r.g) + ' g' : vacio}</td>
                <td style={td}>{r.pendiente ? <span style={{ color: AMBAR }}>Pendiente</span>
                  : <>{n0(r.libras)}{r.sospechosa && <span style={{ color: ROJO, fontSize: '11px' }} title="Las libras no cuadran con los animales y el gramaje: revisar si están bien digitadas"> · revisar</span>}</>}</td>
                <td style={td}>{r.lbHa != null ? n0(r.lbHa) : vacio}</td>
                <td style={td}>{r.estimado != null ? n0(r.estimado) : vacio}</td>
                <td style={{ ...td, fontWeight: 500, color: r.dif != null ? colorDif(r.dif) : NAVY }}>{r.dif != null ? pct(r.dif, true) : vacio}</td>
                <td style={td}>{r.sobrev != null ? pct(r.sobrev) : vacio}</td>
                <td style={td}>{r.fca > 0 && !r.pendiente ? (r.fca >= 3 ? <span style={{ color: AMBAR }} title="Parece alto: revisar alimento o transferencias">{n2(r.fca)} · revisar</span> : n2(r.fca)) : vacio}</td>
                <td style={{ ...td, paddingRight: '16px' }}>{r.cpl > 0 && !r.pendiente ? usd(r.cpl) : vacio}</td>
              </tr>
              {abierta === r.ciclo_id && <tr><td colSpan={16} style={{ padding: 0 }}><Detalle r={r} /></td></tr>}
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

function Aflojes({ filas, todasFincas }) {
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
                <td style={td}>{a.lb > 0 ? n0(a.lb) : <span style={{ color: AMBAR }}>Pendiente</span>}</td>
                <td style={td}>{a.lb > 0 && a.ha ? n0(a.lb / a.ha) : vacio}</td>
                <td style={td}>{a.g ? n1(a.g) + ' g' : vacio}</td>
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

  // Se pide el rango que cubre los meses elegidos y se filtra acá.
  const ms = [...mesesSel].sort()
  const desde = (ms.length ? ms[0] : meses[meses.length - 1].id) + '-01'
  const hasta = finDeMes(ms.length ? ms[ms.length - 1] : meses[0].id)
  const llave = ms.join(',')

  useEffect(() => {
    let vivo = true
    setPescas(null); setError(null)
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
  }, [fincasSel.length === 1 ? fincasSel[0] : '', desde, hasta])

  const nombresSel = new Set(fincas.filter(f => fincasSel.includes(f.id)).map(f => f.nombre))
  const buenaFinca = x => !nombresSel.size || nombresSel.has(x.finca)
  const buenMes = f => !ms.length || ms.includes(String(f).slice(0, 7))
  const datos = useMemo(() => (pescas || []).filter(r => buenaFinca(r) && buenMes(r.fecha_cosecha)), [pescas, llave, fincasSel.join(',')])
  const aflojesVis = useMemo(() => aflojes.filter(a => buenaFinca(a) && buenMes(a.fecha)), [aflojes, llave, fincasSel.join(',')])
  const unaFinca = nombresSel.size === 1

  const rows = useMemo(() => datos.map(calcular), [datos])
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
      { titulo: 'Lb/ha', valor: r => r.lbHa != null ? Math.round(r.lbHa) : '' },
      { titulo: 'Estimado lb', valor: r => r.estimado != null ? Math.round(r.estimado) : '' },
      { titulo: 'Real vs estimado %', valor: r => r.dif != null ? n1(r.dif * 100) : '' },
      { titulo: 'Sobrevivencia %', valor: r => r.sobrev != null ? n1(r.sobrev * 100) : '' },
      { titulo: 'FCA', valor: r => r.fca }, { titulo: 'Alimento lb', valor: r => r.alimento },
      { titulo: 'Balanceado', valor: r => r.balanceado }, { titulo: 'Costo total', valor: r => r.costo }, { titulo: 'Costo/lb', valor: r => r.cpl },
    ], rows)
  }

  return (
    <div style={{ fontFamily: 'inherit', color: NAVY, maxWidth: '1500px' }}>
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

      {pescas !== null && vista === 'aflojes' && <Aflojes filas={aflojesVis} todasFincas={todasFincas} />}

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
              <TablaPescas rows={rows} todasFincas={todasFincas} />
            </>
          ) : <TablaLabs rows={rows} />}
        </>
      ))}
    </div>
  )
}
