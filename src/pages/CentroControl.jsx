import { useState, useEffect, useMemo, Fragment } from 'react'
import { supabase } from '../lib/supabase'
import { hoyISO, sumarDias, cortita } from '../lib/fechas'
import { accionDe, resumenFinca, accionPrincipal, fraseDia, bandeja, fcaPorFinca, ACCIONES } from '../lib/centroControl'

// Centro de Control · vista Grupo (gerente). Todas las fincas que el usuario ve.
// Arriba lo urgente (frase del día + bandeja de acciones); abajo cómo va cada finca.
// Los cálculos viven en la base (fn_cc_piscinas / fn_cc_fca_cerrados): la curva
// es el crecimiento REAL por talla de las fincas (o la propia si tiene datos).

const NAVY = '#022847', AZUL = '#0D6CB0', BORDE = '#dce6ef', GRIS = '#7d8fa0'
const VERDE = '#0F6E56', AMBAR = '#854F0B', ROJO = '#8A2F2E'
const TONO = {
  verde: { col: VERDE, bg: '#E1F5EE' },
  amarillo: { col: AMBAR, bg: '#FAEEDA' },
  ambar: { col: AMBAR, bg: '#FAEEDA' },
  rojo: { col: ROJO, bg: '#FCEBEB' },
  gris: { col: GRIS, bg: '#eef2f6' },
}
const num1 = n => Number(n || 0).toLocaleString('es-EC', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const num2 = n => Number(n || 0).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const pct0 = n => n == null ? '—' : Math.round(Number(n) * 100) + '%'
const signo = n => (Number(n) > 0 ? '+' : Number(n) < 0 ? '−' : '') + num1(Math.abs(Number(n)))
const flecha = t => t === 'mejora' ? ['↑', VERDE] : t === 'empeora' ? ['↓', ROJO] : t === 'estable' ? ['→', GRIS] : ['', GRIS]

function Pill({ tono, children }) {
  const t = TONO[tono] || TONO.gris
  return <span style={{ display: 'inline-block', padding: '2px 9px', borderRadius: '6px', fontSize: '11.5px', fontWeight: 500, background: t.bg, color: t.col, whiteSpace: 'nowrap' }}>{children}</span>
}

// Detalle corto de una piscina para la bandeja.
function detalleDe(p, a) {
  const vs = p.desv_g != null ? `${signo(p.desv_g)} g vs curva` : null
  const [fl] = flecha(p.tendencia)
  if (a === 'cosechar') return [`${num1(p.peso)} g`, `día ${p.dias}`, vs, fl && `${fl} ${p.tendencia}`].filter(Boolean).join(' · ')
  if (a === 'revisar' || a === 'frenando') return [`${num1(p.peso)} g · día ${p.dias}`, vs && `${vs} (${pct0(p.desv_pct)})`, p.desemp != null && `crece al ${pct0(p.desemp)} de lo esperado`].filter(Boolean).join(' · ')
  return p.motivo
}

export default function CentroControl({ fincas, onAbrirFinca }) {
  const [pisc, setPisc] = useState(null)
  const [ciclos, setCiclos] = useState([])
  const [error, setError] = useState(null)
  const [hora, setHora] = useState(null)
  const [verTodas, setVerTodas] = useState(false)
  const [abierta, setAbierta] = useState(null)

  useEffect(() => {
    let vivo = true
    ;(async () => {
      const [a, b] = await Promise.all([
        supabase.schema('produccion').rpc('fn_cc_piscinas', { p_finca: null }),
        supabase.schema('produccion').rpc('fn_cc_fca_cerrados', { p_finca: null, p_desde: sumarDias(hoyISO(), -180) }),
      ])
      if (!vivo) return
      if (a.error) { setError(a.error.message); setPisc([]); return }
      setPisc(a.data || [])
      setCiclos(b.data || [])
      setHora(new Date())
    })()
    return () => { vivo = false }
  }, [])

  const porFinca = useMemo(() => {
    const m = new Map()
    for (const p of (pisc || [])) {
      if (!m.has(p.finca_id)) m.set(p.finca_id, { id: p.finca_id, nombre: p.finca, ps: [] })
      m.get(p.finca_id).ps.push(p)
    }
    return [...m.values()].map(f => ({ ...f, r: resumenFinca(f.ps) }))
  }, [pisc])
  const fca = useMemo(() => fcaPorFinca(ciclos), [ciclos])
  const frase = useMemo(() => fraseDia(pisc), [pisc])
  const acciones = useMemo(() => bandeja(pisc), [pisc])

  if (pisc == null) return <div style={{ padding: '2rem 1.5rem', color: GRIS, fontSize: '13px' }}>Cargando el centro de control…</div>

  const card = { background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '12px', padding: '16px 18px' }
  const th = { padding: '8px 8px', fontWeight: 500, fontSize: '11.5px', color: GRIS, textAlign: 'center', whiteSpace: 'nowrap' }
  const td = { padding: '10px 8px', fontSize: '13px', textAlign: 'center', borderTop: '0.5px solid #eef3f7' }
  const visibles = verTodas ? acciones : acciones.slice(0, 8)
  const fcaTono = v => v == null ? 'gris' : v <= 1.5 ? 'verde' : v <= 1.7 ? 'amarillo' : 'rojo'
  const desTono = v => v == null ? 'gris' : v >= 0.9 ? 'verde' : v >= 0.75 ? 'amarillo' : 'rojo'

  return (
    <div style={{ padding: '1.4rem 1.5rem', maxWidth: '1180px', background: '#eef2f6', minHeight: 'calc(100vh - 56px)' }}>
      <h2 style={{ fontSize: '19px', fontWeight: 500, margin: '0 0 2px', color: NAVY }}>Centro de control</h2>
      <p style={{ fontSize: '12.5px', color: GRIS, margin: '0 0 14px' }}>
        {porFinca.length} fincas · {frase.total} piscinas en engorde{hora ? ` · actualizado ${hora.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' })}` : ''}
      </p>
      {error && <div style={{ ...card, color: ROJO, marginBottom: '12px' }}>No se pudo cargar: {error}</div>}

      {/* Frase del día + bandeja de acciones */}
      <div style={{ ...card, marginBottom: '14px' }}>
        <p style={{ margin: '0 0 12px', fontSize: '16px', lineHeight: 1.5, color: NAVY }}>
          Hoy: <b style={{ fontWeight: 500, color: VERDE }}>{frase.cosechar} para cosechar pronto</b>,{' '}
          <b style={{ fontWeight: 500, color: ROJO }}>{frase.atrasadas} {frase.atrasadas === 1 ? 'atrasada' : 'atrasadas'}</b>,{' '}
          {frase.empeorando} {frase.empeorando === 1 ? 'empeorando' : 'empeorando'} y{' '}
          <span style={{ color: GRIS }}>{frase.sinDatos} sin datos confiables</span>.
        </p>
        {acciones.length === 0 ? (
          <div style={{ fontSize: '13px', color: GRIS }}>Sin acciones urgentes.</div>
        ) : (
          <div>
            {visibles.map(({ p, a }) => {
              const A = ACCIONES[a]
              return (
                <div key={p.ciclo_id} style={{ display: 'grid', gridTemplateColumns: 'minmax(130px, 150px) minmax(0, 1fr) auto', gap: '12px', alignItems: 'center', padding: '8px 0', borderTop: '0.5px solid #eef3f7' }}>
                  <span><Pill tono={A.col}>{A.txt}</Pill></span>
                  <span style={{ fontSize: '13px', color: NAVY, minWidth: 0 }}>
                    <b style={{ fontWeight: 500 }}>{p.finca} · {p.piscina}</b>
                    <span style={{ color: GRIS }}> · {detalleDe(p, a)}</span>
                  </span>
                  <button onClick={() => onAbrirFinca && onAbrirFinca(p.finca_id)} style={{ background: 'none', border: 'none', fontFamily: 'inherit', fontSize: '12px', color: AZUL, cursor: 'pointer', fontWeight: 500, whiteSpace: 'nowrap' }}>Abrir ›</button>
                </div>
              )
            })}
            {acciones.length > 8 && (
              <button onClick={() => setVerTodas(v => !v)} style={{ marginTop: '6px', background: 'none', border: 'none', fontFamily: 'inherit', fontSize: '12.5px', color: AZUL, cursor: 'pointer', padding: 0 }}>
                {verTodas ? 'Ver menos' : `Ver las ${acciones.length} acciones`}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Cómo va cada finca */}
      <div style={{ ...card, padding: '14px 0 6px' }}>
        <div style={{ padding: '0 18px 8px', fontSize: '12px', fontWeight: 500, color: GRIS, textTransform: 'uppercase', letterSpacing: '.04em' }}>Cómo va cada finca</div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '720px' }}>
            <thead><tr>
              <th style={{ ...th, textAlign: 'left', paddingLeft: '18px' }}>Finca</th>
              <th style={th}>Piscinas</th>
              <th style={th}>En ritmo</th>
              <th style={th} title="Crecimiento de la última semana ÷ lo esperado a esa talla (mediana de la finca)">Desempeño</th>
              <th style={th} title="Piscinas con peso de los últimos 10 días (sin contar las recién entradas)">Cobertura</th>
              <th style={th} title="FCA real de los ciclos cerrados en los últimos 6 meses (alimento ÷ biomasa producida)">FCA cerrados</th>
              <th style={{ ...th, textAlign: 'left' }}>Acción principal</th>
            </tr></thead>
            <tbody>
              {porFinca.map(f => {
                const ap = accionPrincipal(f.r.acciones)
                const fc = fca[f.id]
                const on = abierta === f.id
                return (
                  <Fragment key={f.id}>
                    <tr onClick={() => setAbierta(on ? null : f.id)} style={{ cursor: 'pointer', background: on ? '#f6f9fc' : 'white' }}>
                      <td style={{ ...td, textAlign: 'left', paddingLeft: '18px', fontWeight: 500, color: NAVY }}>
                        <span style={{ color: GRIS, fontSize: '10px', marginRight: '6px' }}>{on ? '▾' : '▸'}</span>{f.nombre}
                      </td>
                      <td style={td}>{f.r.total}</td>
                      <td style={td}>{f.r.enRitmo} <span style={{ color: GRIS }}>de {f.r.total}</span></td>
                      <td style={td}><Pill tono={desTono(f.r.desempMed)}>{pct0(f.r.desempMed)}</Pill></td>
                      <td style={{ ...td, color: f.r.cobertura != null && f.r.cobertura < 0.8 ? AMBAR : NAVY }}>{pct0(f.r.cobertura)}</td>
                      <td style={td}>{fc && fc.fca ? <><Pill tono={fcaTono(fc.fca)}>{num2(fc.fca)}</Pill> <span style={{ color: GRIS, fontSize: '11px' }}>{fc.n} ciclos</span></> : <span style={{ color: '#c9d3dc' }}>—</span>}</td>
                      <td style={{ ...td, textAlign: 'left' }}><Pill tono={ap.tipo ? ACCIONES[ap.tipo === 'datos' ? 'datos' : ap.tipo].col : 'verde'}>{ap.txt}</Pill></td>
                    </tr>
                    {on && (
                      <tr><td colSpan={7} style={{ padding: '4px 18px 14px', background: '#f6f9fc' }}>
                        <PiscinasFinca ps={f.ps} />
                        <button onClick={() => onAbrirFinca && onAbrirFinca(f.id)} style={{ marginTop: '8px', background: 'none', border: 'none', fontFamily: 'inherit', fontSize: '12.5px', color: AZUL, cursor: 'pointer', fontWeight: 500, padding: 0 }}>Abrir {f.nombre} en Estimación ›</button>
                      </td></tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
      <p style={{ fontSize: '11.5px', color: GRIS, margin: '10px 2px 0', lineHeight: 1.6 }}>
        La curva es el crecimiento real de sus fincas según la talla (la propia de la finca cuando tiene datos suficientes); llega a ~30 g a los 60 días de engorde.
        Semáforo: verde hasta 10% bajo la curva, amarillo 10–20%, rojo más de 20%; gris = faltan datos (no se evalúa).
        FCA solo de ciclos cerrados: el de piscinas en agua se infiere del consumo y no se compara.
      </p>
    </div>
  )
}

// Piscinas de una finca (vista rápida; la pantalla por finca viene en la parte 3).
function PiscinasFinca({ ps }) {
  const orden = { rojo: 0, amarillo: 1, verde: 2, gris: 3 }
  const lista = [...ps].sort((a, b) => orden[a.estado] - orden[b.estado] || Number(a.desv_pct ?? 0) - Number(b.desv_pct ?? 0))
  const th = { padding: '6px 6px', fontWeight: 500, fontSize: '11px', color: GRIS, textAlign: 'center', whiteSpace: 'nowrap' }
  const td = { padding: '7px 6px', fontSize: '12.5px', textAlign: 'center', borderTop: '0.5px solid #e6edf3' }
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', background: 'white', borderRadius: '8px' }}>
      <thead><tr>
        <th style={{ ...th, textAlign: 'left', paddingLeft: '10px' }}>Piscina</th>
        <th style={th}>Días</th><th style={th}>Peso</th><th style={th}>Vs curva</th>
        <th style={th}>Crece</th><th style={th}>Tendencia</th><th style={th}>Vs teórico</th>
        <th style={{ ...th, textAlign: 'left' }}>Estado</th><th style={{ ...th, textAlign: 'left' }}>Acción</th>
      </tr></thead>
      <tbody>
        {lista.map(p => {
          const [fl, fc] = flecha(p.tendencia)
          const a = accionDe(p)
          return (
            <tr key={p.ciclo_id}>
              <td style={{ ...td, textAlign: 'left', paddingLeft: '10px', fontWeight: 500, color: NAVY }}>{p.piscina}</td>
              <td style={td}>{p.dias}</td>
              <td style={td}>{p.peso != null ? `${num1(p.peso)} g` : '—'}{p.fecha_peso && <div style={{ fontSize: '10.5px', color: GRIS }}>{cortita(p.fecha_peso)}</div>}</td>
              <td style={{ ...td, color: p.desv_g == null ? '#c9d3dc' : p.desv_g >= 0 ? VERDE : NAVY }}>{p.desv_g != null ? <>{signo(p.desv_g)} g <span style={{ color: GRIS, fontSize: '11px' }}>({pct0(p.desv_pct)})</span></> : '—'}</td>
              <td style={td}>{p.desemp != null ? pct0(p.desemp) : '—'}</td>
              <td style={{ ...td, color: fc }}>{fl ? `${fl} ${p.tendencia}` : '—'}</td>
              <td style={td}>{p.teorico_dif != null ? `${signo(p.teorico_dif)} g` : '—'}</td>
              <td style={{ ...td, textAlign: 'left' }}><Pill tono={p.estado}>{p.motivo}</Pill></td>
              <td style={{ ...td, textAlign: 'left', color: GRIS }}>{a ? ACCIONES[a].txt : '—'}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
