import { useState, useEffect, useMemo } from 'react'
import { supabase } from '../lib/supabase'
import { hoyISO, sumarDias } from '../lib/fechas'
import { resumenFinca, accionPrincipal, fraseDia, bandeja, fcaPorFinca, ACCIONES } from '../lib/centroControl'
import { NAVY, AZUL, GRIS, VERDE, AMBAR, ROJO, num1, num2, pct0, signo, flecha, fcaTono, desTono, card, Pill, dinero } from '../components/ccUi'
import { plataPiscina, precioOptsDe, frasePlata, DIAS_RIESGO } from '../lib/ccPlata'
import CentroControlFinca from './CentroControlFinca'
import CentroControlPiscina from './CentroControlPiscina'

// Centro de Control · vista Grupo (gerente). Todas las fincas que el usuario ve.
// Arriba lo urgente (frase del día + bandeja de acciones); abajo cómo va cada finca.
// Clic en una finca → pantalla Finca; clic en una acción o piscina → pantalla Piscina.
// Los cálculos viven en la base (fn_cc_piscinas / fn_cc_fca_cerrados): la curva
// es el crecimiento REAL por talla de las fincas (o la propia si tiene datos).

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
  const [plataRaw, setPlataRaw] = useState([])
  const [precioOpts, setPrecioOpts] = useState({})
  const [error, setError] = useState(null)
  const [hora, setHora] = useState(null)
  const [verTodas, setVerTodas] = useState(false)
  // Navegación interna: grupo → finca → piscina (se conserva al cambiar de pestaña).
  const [vista, setVista] = useState({ finca: null, ciclo: null })

  useEffect(() => {
    let vivo = true
    ;(async () => {
      const db = supabase.schema('produccion')
      const [a, b, c, pc, par] = await Promise.all([
        db.rpc('fn_cc_piscinas', { p_finca: null }),
        db.rpc('fn_cc_fca_cerrados', { p_finca: null, p_desde: sumarDias(hoyISO(), -180) }),
        db.rpc('fn_cc_plata', { p_finca: null }),
        db.from('precio_camaron').select('tipo, orden, precio').order('orden'),
        db.from('parametro').select('clave, valor').in('clave', ['rend_entero', 'rend_cola', 'cv_talla']),
      ])
      if (!vivo) return
      if (a.error) { setError(a.error.message); setPisc([]); return }
      setPisc(a.data || [])
      setCiclos(b.data || [])
      setPlataRaw(c.data || [])
      setPrecioOpts(precioOptsDe(pc.data, par.data))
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
  // Plata por piscina (biomasa por consumo + precios + ha·día REAL), clave = ciclo_id.
  const plata = useMemo(() => {
    const dDe = {}; for (const d of plataRaw) dDe[d.ciclo_id] = d
    const out = {}, hoy = hoyISO()
    for (const p of (pisc || [])) { const x = plataPiscina({ p, d: dDe[p.ciclo_id], nombreFinca: p.finca, precioOpts, hoy }); if (x) out[p.ciclo_id] = x }
    return out
  }, [pisc, plataRaw, precioOpts])
  const riesgoDe = ps => ps.reduce((t, p) => t + (plata[p.ciclo_id]?.riesgo || 0), 0)
  const valorDe = ps => ps.reduce((t, p) => t + (plata[p.ciclo_id]?.ingHoy || 0), 0)
  const frase = useMemo(() => fraseDia(pisc), [pisc])
  const acciones = useMemo(() => bandeja(pisc), [pisc])

  if (pisc == null) return <div style={{ padding: '2rem 1.5rem', color: GRIS, fontSize: '13px' }}>Cargando el centro de control…</div>

  const marco = { padding: '1.4rem 1.5rem', maxWidth: '1180px', background: '#eef2f6', minHeight: 'calc(100vh - 56px)' }
  const irGrupo = () => setVista({ finca: null, ciclo: null })
  const irFinca = fid => setVista({ finca: fid, ciclo: null })
  const irPiscina = p => setVista({ finca: p.finca_id, ciclo: p.ciclo_id })

  const pSel = vista.ciclo && (pisc || []).find(p => p.ciclo_id === vista.ciclo)
  if (pSel) return (
    <div style={marco}><CentroControlPiscina p={pSel} plata={plata[pSel.ciclo_id]} onGrupo={irGrupo} onFinca={() => irFinca(pSel.finca_id)} /></div>
  )
  const fSel = vista.finca && porFinca.find(f => f.id === vista.finca)
  if (fSel) return (
    <div style={marco}>
      <CentroControlFinca finca={fSel} fca={fca[fSel.id]} plata={plata} onPiscina={irPiscina} onVolver={irGrupo} onEstimacion={() => onAbrirFinca && onAbrirFinca(fSel.id)} />
    </div>
  )

  const th = { padding: '8px 8px', fontWeight: 500, fontSize: '11.5px', color: GRIS, textAlign: 'center', whiteSpace: 'nowrap' }
  const td = { padding: '10px 8px', fontSize: '13px', textAlign: 'center', borderTop: '0.5px solid #eef3f7' }
  const visibles = verTodas ? acciones : acciones.slice(0, 8)

  return (
    <div style={marco}>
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
          {riesgoDe(pisc) > 0 && <> Si las lentas siguen así, en {DIAS_RIESGO} días se dejan de ganar <b style={{ fontWeight: 500, color: ROJO }}>~{dinero(riesgoDe(pisc))}</b>.</>}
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
                    {a === 'cosechar' && plata[p.ciclo_id] && <span style={{ color: VERDE }}> · {frasePlata(plata[p.ciclo_id], dinero)}</span>}
                    {a === 'revisar' && plata[p.ciclo_id]?.riesgo > 0 && <span style={{ color: ROJO }}> · en riesgo ~{dinero(plata[p.ciclo_id].riesgo)}</span>}
                  </span>
                  <button onClick={() => irPiscina(p)} style={{ background: 'none', border: 'none', fontFamily: 'inherit', fontSize: '12px', color: AZUL, cursor: 'pointer', fontWeight: 500, whiteSpace: 'nowrap' }}>Abrir ›</button>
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
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '900px' }}>
            <thead><tr>
              <th style={{ ...th, textAlign: 'left', paddingLeft: '18px' }}>Finca</th>
              <th style={th}>Piscinas</th>
              <th style={th}>En ritmo</th>
              <th style={th} title="Crecimiento de la última semana ÷ lo esperado a esa talla (mediana de la finca)">Desempeño</th>
              <th style={th} title="Piscinas con peso de los últimos 10 días (sin contar las recién entradas)">Cobertura</th>
              <th style={th} title="FCA real de los ciclos cerrados en los últimos 6 meses (alimento ÷ biomasa producida)">FCA cerrados</th>
              <th style={th} title="Biomasa de hoy × precio a su talla (lo que valdría cosechar todo hoy)">Valor en agua</th>
              <th style={th} title={`Lo que se deja de ganar en ${DIAS_RIESGO} días si las piscinas lentas siguen a su ritmo`}>En riesgo {DIAS_RIESGO} d</th>
              <th style={{ ...th, textAlign: 'left' }}>Acción principal</th>
            </tr></thead>
            <tbody>
              {porFinca.map(f => {
                const ap = accionPrincipal(f.r.acciones)
                const fc = fca[f.id]
                return (
                    <tr key={f.id} onClick={() => irFinca(f.id)} style={{ cursor: 'pointer' }} title={`Ver ${f.nombre}`}>
                      <td style={{ ...td, textAlign: 'left', paddingLeft: '18px', fontWeight: 500, color: NAVY }}>
                        {f.nombre} <span style={{ color: AZUL, fontSize: '12px', fontWeight: 400 }}>›</span>
                      </td>
                      <td style={td}>{f.r.total}</td>
                      <td style={td}>{f.r.enRitmo} <span style={{ color: GRIS }}>de {f.r.total}</span></td>
                      <td style={td}><Pill tono={desTono(f.r.desempMed)}>{pct0(f.r.desempMed)}</Pill></td>
                      <td style={{ ...td, color: f.r.cobertura != null && f.r.cobertura < 0.8 ? AMBAR : NAVY }}>{pct0(f.r.cobertura)}</td>
                      <td style={td}>{fc && fc.fca ? <><Pill tono={fcaTono(fc.fca)}>{num2(fc.fca)}</Pill> <span style={{ color: GRIS, fontSize: '11px' }}>{fc.n} ciclos</span></> : <span style={{ color: '#c9d3dc' }}>—</span>}</td>
                      <td style={td}>{valorDe(f.ps) > 0 ? dinero(valorDe(f.ps)) : '—'}</td>
                      <td style={{ ...td, color: riesgoDe(f.ps) > 0 ? ROJO : '#c9d3dc' }}>{riesgoDe(f.ps) > 0 ? dinero(riesgoDe(f.ps)) : '—'}</td>
                      <td style={{ ...td, textAlign: 'left' }}><Pill tono={ap.tipo ? ACCIONES[ap.tipo === 'datos' ? 'datos' : ap.tipo].col : 'verde'}>{ap.txt}</Pill></td>
                    </tr>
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
        Plata: biomasa por consumo (la de Estimación, o la validada si es de los últimos 14 días) × precio general a su talla; costo de esperar = ha·día real del Cuadro × ha × días + alimento extra (FCA 1,5). En riesgo = lo que dejan de ganar en 14 días las piscinas que crecen bajo 90% de lo normal (si tienen menos de 15 g, los días que se atrasan × su costo diario).
      </p>
    </div>
  )
}
