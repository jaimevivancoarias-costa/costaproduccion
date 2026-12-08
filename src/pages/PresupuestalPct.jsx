// Presupuestal sin dólares, para quien no puede ver valores: peso de cada gasto
// en el mes y cuánto subió o bajó. La base solo entrega porcentajes
// (fn_cuadro_pct); aquí nunca llega un monto.
import { useState, useEffect, Fragment } from 'react'
import { supabase } from '../lib/supabase'

const NAVY = '#022847', AZUL = '#0D6CB0', BORDE = '#dce6ef', GRIS = '#7d8fa0', VERDE = '#0F6E56', ROJO = '#8A2F2E'
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']
const GRUPOS = [
  ['BALANCEADO_LARVA', 'Balanceado y larva'],
  ['MATERIA_PRIMA', 'Materia prima · insumos'],
  ['MANO_OBRA', 'Mano de obra'],
  ['INDIRECTOS', 'Indirectos'],
  ['OTROS_ADMIN', 'Otros administrativos'],
  ['ACTIVOS', 'Activos fijos'],
  ['MEJORAS', 'Mejoras'],
]

const caja = { background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '12px', overflow: 'auto', marginBottom: '14px' }
const th = { padding: '9px 12px', fontSize: '11px', fontWeight: 500, color: GRIS, textAlign: 'right', whiteSpace: 'nowrap' }
const td = { padding: '8px 12px', fontSize: '12.5px', textAlign: 'right', borderTop: '0.5px solid ' + BORDE, whiteSpace: 'nowrap' }
const pct = n => (n == null ? '—' : Number(n).toLocaleString('es-EC', { maximumFractionDigits: 1 }) + '%')

function Cambio({ v, chico }) {
  const n = v == null ? null : Number(v)
  const color = n == null || n === 0 ? GRIS : n > 0 ? ROJO : VERDE
  const texto = n == null ? '—' : n === 0 ? 'igual' : `${n > 0 ? '▲' : '▼'} ${pct(Math.abs(n))}`
  return <span style={{ color, fontSize: chico ? '10.5px' : undefined }}>{texto}</span>
}

function useCuadroPct() {
  const [anio, setAnio] = useState(() => new Date().getFullYear())
  const [mes, setMes] = useState(null)   // null = el último mes cargado
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => {
    let vivo = true
    setData(null); setError(null)
    supabase.schema('produccion').rpc('fn_cuadro_pct', { p_anio: anio, p_mes: mes })
      .then(({ data, error }) => {
        if (!vivo) return
        if (error) setError('No se pudo cargar el presupuestal. ' + error.message)
        else setData(data)
      })
    return () => { vivo = false }
  }, [anio, mes])
  const cambiarAnio = d => { setAnio(a => a + d); setMes(null) }
  return { anio, cambiarAnio, setMes, data, error }
}

function Encabezado({ titulo, sub, q }) {
  const chip = on => ({ padding: '5px 10px', fontSize: '11.5px', fontFamily: 'inherit', cursor: 'pointer', borderRadius: '8px',
    border: '0.5px solid ' + (on ? AZUL : BORDE), background: on ? AZUL : 'white', color: on ? 'white' : NAVY })
  const flecha = { border: 'none', background: 'none', cursor: 'pointer', color: GRIS, fontSize: '15px', fontFamily: 'inherit' }
  return (<>
    <h1 style={{ fontSize: '21px', fontWeight: 500, margin: '0 0 2px' }}>{titulo}</h1>
    <div style={{ fontSize: '12.5px', color: GRIS, marginBottom: '12px' }}>{sub}</div>
    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '14px' }}>
      <span style={{ display: 'inline-flex', alignItems: 'center', border: '0.5px solid ' + BORDE, borderRadius: '9px', background: 'white', padding: '2px 4px' }}>
        <button aria-label="Año anterior" style={flecha} onClick={() => q.cambiarAnio(-1)}>‹</button>
        <b style={{ fontWeight: 500, fontSize: '12px', minWidth: '40px', textAlign: 'center' }}>{q.anio}</b>
        <button aria-label="Año siguiente" style={flecha} onClick={() => q.cambiarAnio(1)}>›</button>
      </span>
      {(q.data?.meses || []).map(m => (
        <button key={m} aria-pressed={q.data.mes === m} style={chip(q.data.mes === m)} onClick={() => q.setMes(m)}>{MESES[m - 1].slice(0, 3)}</button>
      ))}
    </div>
  </>)
}

const marco = { fontFamily: 'Inter, system-ui, sans-serif', color: NAVY, padding: '1.4rem', background: '#eef2f6', minHeight: '100%' }
const mensaje = t => <div style={{ ...caja, padding: '28px', textAlign: 'center', color: GRIS, fontSize: '13px' }}>{t}</div>
const estado = q => q.error ? mensaje(q.error) : !q.data ? mensaje('Cargando…') : !q.data.meses.length ? mensaje('No hay datos en ' + q.anio + '.') : null
const periodo = q => q.data?.meses.length ? `${MESES[q.data.mes - 1]} ${q.anio}` : String(q.anio)

export function CuadroPct({ finca }) {
  const q = useCuadroPct()
  const [abierto, setAbierto] = useState({})
  const filas = (q.data?.filas || []).filter(f => f.finca_id === finca.id)
  const hadia = (q.data?.hadia || []).find(h => h.finca_id === finca.id)

  return (
    <div style={marco}>
      <Encabezado q={q} titulo="Cuadro presupuestal" sub={`${finca.nombre} · ${periodo(q)} · en porcentajes`} />
      {estado(q) || (!filas.length ? mensaje('Esta finca no tiene datos en ese mes.') : (<>
        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginBottom: '14px' }}>
          {[['Costo ha·día real', hadia?.real], ['Costo ha·día total', hadia?.total]].map(([t, v]) => (
            <div key={t} style={{ ...caja, marginBottom: 0, padding: '12px 16px', flex: '1 1 200px' }}>
              <div style={{ fontSize: '11px', color: GRIS }}>{t} · vs mes anterior</div>
              <div style={{ fontSize: '21px', fontWeight: 500 }}><Cambio v={v} /></div>
            </div>
          ))}
        </div>
        <div style={caja}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '520px' }}>
            <thead><tr><th style={{ ...th, textAlign: 'left' }}>Gasto</th><th style={{ ...th, textAlign: 'left', width: '36%' }}>Peso en el mes</th><th style={th}>Vs mes anterior</th></tr></thead>
            <tbody>
              {GRUPOS.map(([k, nombre]) => {
                const g = filas.find(f => f.grupo === k && f.rubro == null)
                if (!g) return null
                const hijos = filas.filter(f => f.grupo === k && f.rubro != null).sort((a, b) => b.peso - a.peso)
                return (<Fragment key={k}>
                  <tr onClick={() => setAbierto(a => ({ ...a, [k]: !a[k] }))} style={{ cursor: 'pointer' }}>
                    <td style={{ ...td, textAlign: 'left', fontWeight: 500 }}>{abierto[k] ? '▾' : '▸'} {nombre}</td>
                    <td style={{ ...td, textAlign: 'left' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <div style={{ flex: 1, height: '8px', background: '#eef2f6', borderRadius: '4px' }}>
                          <div style={{ width: Math.max(0, Math.min(100, g.peso)) + '%', height: '8px', background: AZUL, borderRadius: '4px' }} />
                        </div>
                        <span style={{ width: '48px', textAlign: 'right' }}>{pct(g.peso)}</span>
                      </div>
                    </td>
                    <td style={td}><Cambio v={g.cambio} /></td>
                  </tr>
                  {abierto[k] && hijos.map(h => (
                    <tr key={h.rubro} style={{ background: '#fafcfe' }}>
                      <td style={{ ...td, textAlign: 'left', paddingLeft: '32px', color: '#51606c' }}>{h.rubro}</td>
                      <td style={{ ...td, color: '#51606c' }}>{pct(h.peso)}</td>
                      <td style={td}><Cambio v={h.cambio} /></td>
                    </tr>
                  ))}
                </Fragment>)
              })}
            </tbody>
          </table>
        </div>
      </>))}
    </div>
  )
}

export function DashboardPct({ fincas }) {
  const q = useCuadroPct()
  const filas = q.data?.filas || []
  const conDato = fincas.filter(f => filas.some(x => x.finca_id === f.id))

  return (
    <div style={marco}>
      <Encabezado q={q} titulo="Dashboard presupuestal" sub={`${periodo(q)} · peso de cada gasto por finca y cambio vs mes anterior`} />
      {estado(q) || (!conDato.length ? mensaje('Ninguna finca tiene datos en ese mes.') : (
        <div style={caja}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '860px' }}>
            <thead><tr>
              <th style={{ ...th, textAlign: 'left' }}>Finca</th>
              <th style={th}>Ha·día real</th><th style={th}>Ha·día total</th>
              {GRUPOS.map(([k, n]) => <th key={k} style={th}>{n.split(' · ')[0]}</th>)}
            </tr></thead>
            <tbody>
              {conDato.map(f => {
                const h = (q.data.hadia || []).find(x => x.finca_id === f.id)
                return (
                  <tr key={f.id}>
                    <td style={{ ...td, textAlign: 'left', fontWeight: 500 }}>{f.nombre}</td>
                    <td style={td}><Cambio v={h?.real} /></td>
                    <td style={td}><Cambio v={h?.total} /></td>
                    {GRUPOS.map(([k]) => {
                      const g = filas.find(x => x.finca_id === f.id && x.grupo === k && x.rubro == null)
                      return <td key={k} style={td}>{g ? <><div>{pct(g.peso)}</div><Cambio v={g.cambio} chico /></> : '—'}</td>
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  )
}
