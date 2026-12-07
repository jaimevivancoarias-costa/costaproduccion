import { useState, useEffect, useMemo } from 'react'
import { supabase } from '../lib/supabase'
import { cortita } from '../lib/fechas'
import { accionDe, ACCIONES, META_G, ventana, mensajePiscina, ritmoPropio } from '../lib/centroControl'
import GraficoCrecimiento from '../components/GraficoCrecimiento'
import { NAVY, AZUL, GRIS, VERDE, ROJO, BORDE, TONO, num1, num2, num0, pct0, signo, flecha, card, titulo, Pill, Kpi, Migas, dinero } from '../components/ccUi'
import { frasePlata } from '../lib/ccPlata'

const VENTANAS = [{ n: 0, txt: 'Hoy' }, { n: 7, txt: '7 días' }, { n: 14, txt: '14 días' }, { n: 21, txt: '21 días' }]

// Centro de Control · pantalla Piscina.
// Cuánto va adelantada/atrasada (g y %), cómo crece la última semana, teórico dominical,
// y a cuánto llega si se espera 7/14/21 días (proyección con la curva desde el último peso).
export default function CentroControlPiscina({ p, plata: pl, onGrupo, onFinca }) {
  const [det, setDet] = useState(null)
  const [vent, setVent] = useState(7)

  useEffect(() => {
    let vivo = true
    setDet(null)
    supabase.schema('produccion').rpc('fn_cc_piscina_detalle', { p_ciclo: p.ciclo_id })
      .then(({ data }) => { if (vivo) setDet(data || []) })
    return () => { vivo = false }
  }, [p.ciclo_id])

  const { muestreos, teoricos, curva, proy } = useMemo(() => {
    const f = t => (det || []).filter(r => r.tipo === t).sort((a, b) => a.fecha < b.fecha ? -1 : 1)
    return { muestreos: f('muestreo'), teoricos: f('teorico'), curva: f('curva'), proy: f('proy') }
  }, [det])

  const t = TONO[p.estado] || TONO.gris
  const a = accionDe(p)
  const [fl, fc] = flecha(p.tendencia)
  const v = ventana(proy, vent)
  const lento = p.desemp != null && Number(p.desemp) < 0.9 && p.peso != null
  const vPropio = lento ? ventana(ritmoPropio(proy, p.peso, p.desemp), vent) : null
  const msg = det ? mensajePiscina(p, proy) : ''
  const msgPlata = pl ? frasePlata(pl, dinero) : null
  const vPlata = pl && vent > 0 ? (pl.propio || pl.ventanas)[vent] : null

  // Crecimiento semanal entre muestreos consecutivos.
  const tabla = muestreos.map((m, i) => {
    const prev = muestreos[i - 1]
    const crec = prev && m.dia > prev.dia ? (Number(m.peso) - Number(prev.peso)) / (m.dia - prev.dia) * 7 : null
    const teo = teoricos.find(x => x.fecha === m.fecha)
    return { ...m, crec, teo: teo ? Number(teo.peso) : null }
  }).reverse()

  return (
    <div>
      <Migas items={[{ txt: 'Centro de control', onClick: onGrupo }, { txt: p.finca, onClick: onFinca }, { txt: p.piscina }]} />
      <div style={{ display: 'flex', alignItems: 'baseline', gap: '10px', flexWrap: 'wrap', marginBottom: '4px' }}>
        <h2 style={{ fontSize: '19px', fontWeight: 500, margin: 0, color: NAVY }}>{p.finca} · {p.piscina}</h2>
        <Pill tono={p.estado}>{p.motivo}</Pill>
        {a && ACCIONES[a].txt !== p.motivo && <Pill tono={ACCIONES[a].col}>{ACCIONES[a].txt}</Pill>}
      </div>
      <p style={{ fontSize: '12.5px', color: GRIS, margin: '0 0 12px' }}>
        Día {p.dias} de engorde · entró {cortita(p.entrada)}{p.peso_entrada && !p.ancla_muestreo ? ` a ${num1(p.peso_entrada)} g` : ''}
        {p.hectareas ? ` · ${num1(p.hectareas)} ha` : ''}{p.densidad_ini ? ` · ${num0(p.densidad_ini)} animales/ha` : ''}
        {p.fuente_curva === 'general' ? ' · curva general' : ' · curva de la finca'}
      </p>

      {/* Mensaje simple */}
      {msg && <div style={{ ...card, borderLeft: `3px solid ${t.punto}`, fontSize: '15px', color: NAVY, marginBottom: '12px', lineHeight: 1.5 }}>
        {msg}{msgPlata && <div style={{ fontSize: '14px', marginTop: '4px', color: VERDE }}>{msgPlata}</div>}
      </div>}

      {/* Plata de hoy */}
      {pl && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px', marginBottom: '14px' }}>
          <Kpi label="Biomasa hoy" valor={`${num0(pl.bio)} lb`} sub={pl.fuente === 'validada' ? 'validada en Estimación' : `por consumo · a ${num1(pl.gHoy)} g estimado hoy`} />
          <Kpi label="Precio a su talla" valor={`$${num2(pl.precio.mejor)}/lb`} sub={`conviene ${pl.precio.conviene} · entero $${num2(pl.precio.entero)} · cola $${num2(pl.precio.cola)}`} />
          <Kpi label="Valor si cosecha hoy" valor={dinero(pl.ingHoy)} />
          <Kpi label="Costo hasta hoy" valor={dinero(pl.costo)} sub={`larva + alimento + ha·día $${num2(pl.haDia)}${pl.haDiaMes ? ` (Cuadro ${pl.haDiaMes})` : ' (respaldo)'}`} />
          <Kpi label="Utilidad si cosecha hoy" valor={dinero(pl.utilidadHoy)} color={pl.utilidadHoy >= 0 ? VERDE : ROJO} />
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px', marginBottom: '14px' }}>
        <Kpi label="Peso actual" valor={p.peso != null ? `${num1(p.peso)} g` : '—'} sub={p.fecha_peso ? `muestreo ${cortita(p.fecha_peso)}` : 'sin muestreo'} />
        <Kpi label="Vs curva" valor={p.desv_g != null ? `${signo(p.desv_g)} g` : '—'} color={p.desv_g == null ? GRIS : p.desv_g >= 0 ? VERDE : t.col}
          sub={p.esperado != null ? `${pct0(p.desv_pct)} · esperado ${num1(p.esperado)} g` : null} />
        <Kpi label="Crece la última semana" valor={p.crec_sem != null ? `${num1(p.crec_sem)} g/sem` : '—'} sub={p.desemp != null ? `${pct0(p.desemp)} de lo esperado a esa talla` : null} />
        <Kpi label="Tendencia" valor={fl ? `${fl} ${p.tendencia}` : '—'} color={fc} sub={p.desemp_prev != null ? `antes ${pct0(p.desemp_prev)} → ahora ${pct0(p.desemp)}` : 'faltan muestreos'} />
        <Kpi label="Vs teórico (domingo)" valor={p.teorico_dif != null ? `${signo(p.teorico_dif)} g` : '—'} color={p.teorico_dif == null ? GRIS : p.teorico_dif >= 0 ? VERDE : ROJO}
          sub={p.teorico != null ? `teórico ${num1(p.teorico)} g · ${cortita(p.teorico_fecha)}` : 'sin teórico cargado'} />
      </div>

      {/* Ventana: si se espera N días */}
      {proy.length > 0 && (
        <div style={{ ...card, marginBottom: '14px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '10px' }}>
            <span style={titulo}>Si cosecha en</span>
            <div style={{ display: 'inline-flex', border: '0.5px solid ' + BORDE, borderRadius: '8px', overflow: 'hidden' }}>
              {VENTANAS.map(w => (
                <button key={w.n} onClick={() => setVent(w.n)} style={{ border: 'none', fontFamily: 'inherit', fontSize: '12.5px', padding: '6px 12px', cursor: 'pointer', background: vent === w.n ? NAVY : 'white', color: vent === w.n ? 'white' : NAVY }}>{w.txt}</button>
              ))}
            </div>
          </div>
          {v && (
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '14px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '26px', fontWeight: 500, color: NAVY }}>{num1(v.med)} g</span>
              <span style={{ fontSize: '13px', color: GRIS }}>entre {num1(v.lo)} y {num1(v.hi)} g · {cortita(v.fecha)} · día {v.dia}</span>
              {vent > 0 && p.peso != null && <span style={{ fontSize: '13px', color: VERDE }}>+{num1(v.med - Number(p.peso))} g desde el último peso</span>}
            </div>
          )}
          {vPlata && (
            <div style={{ fontSize: '13px', color: NAVY, marginTop: '8px', padding: '8px 10px', background: '#f6f9fc', borderRadius: '8px' }}>
              Esperar {vent} días{pl.propio ? ' (a su ritmo)' : ''}: <b style={{ fontWeight: 500, color: vPlata.neto >= 0 ? VERDE : ROJO }}>{vPlata.neto >= 0 ? 'suma' : 'cuesta'} {dinero(Math.abs(vPlata.neto))}</b>
              <span style={{ color: GRIS }}> · vende {dinero(vPlata.ingN)} ({num0(vPlata.bioN)} lb a {num1(vPlata.gN)} g) vs {dinero(vPlata.ingHoy)} hoy · alimento {dinero(vPlata.alimento)} · operativo {dinero(vPlata.operativo)}</span>
            </div>
          )}
          {v && vPropio && vent > 0 && (
            <div style={{ fontSize: '13px', color: ROJO, marginTop: '4px' }}>A su ritmo actual ({pct0(p.desemp)} de lo normal): {num1(vPropio.med)} g</div>
          )}
          <p style={{ fontSize: '11px', color: GRIS, margin: '6px 0 0' }}>Número grande: ritmo normal de la curva desde el último peso; el rango va de lento a rápido.</p>
        </div>
      )}

      {/* Gráfico */}
      <div style={{ ...card, marginBottom: '14px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '6px' }}>
          <span style={titulo}>Crecimiento</span>
          <span style={{ fontSize: '11.5px', color: GRIS }}>
            <span style={{ color: NAVY }}>●</span> muestreos · <span style={{ color: AZUL }}>◇</span> teórico · <span style={{ color: '#7fa7c9' }}>- -</span> curva esperada · <span style={{ color: VERDE }}>- -</span> proyección{lento && <> · <span style={{ color: ROJO }}>- -</span> a su ritmo</>}
          </span>
        </div>
        {det == null ? <div style={{ fontSize: '13px', color: GRIS, padding: '30px 0' }}>Cargando…</div> : (
          <GraficoCrecimiento
            banda={curva.map(c => ({ x: c.dia, lo: Number(c.lo), med: Number(c.med), hi: Number(c.hi) }))}
            lineas={[
              { pts: muestreos.map(m => ({ x: m.dia, y: Number(m.peso) })), color: NAVY },
              ...(proy.length && p.peso != null ? [{ pts: [{ x: p.dias_peso, y: Number(p.peso) }, ...proy.map(r => ({ x: r.dia, y: Number(r.med) }))], color: VERDE, dash: '6 4' }] : []),
              ...(lento && proy.length ? [{ pts: [{ x: p.dias_peso, y: Number(p.peso) }, ...ritmoPropio(proy, p.peso, p.desemp).map(r => ({ x: r.dia, y: Number(r.med) }))], color: ROJO, dash: '3 4', ancho: 1.6 }] : []),
            ]}
            puntos={[
              ...muestreos.map(m => ({ x: m.dia, y: Number(m.peso), color: NAVY, title: `${num1(m.peso)} g · ${cortita(m.fecha)} · día ${m.dia}` })),
              ...teoricos.map(x => ({ x: x.dia, y: Number(x.peso), color: AZUL, forma: 'rombo', title: `Teórico ${num1(x.peso)} g · ${cortita(x.fecha)}` })),
              ...(v && vent > 0 ? [{ x: v.dia, y: Number(v.med), color: VERDE, forma: 'aro', title: `En ${vent} días: ${num1(v.med)} g` }] : []),
            ]}
            meta={META_G} hoyX={p.dias} etiquetas={false}
          />
        )}
      </div>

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
                    <td style={{ padding: '7px 8px 7px 18px', fontSize: '12.5px', borderTop: '0.5px solid #eef3f7', color: NAVY }}>{cortita(m.fecha)}</td>
                    <td style={{ padding: '7px 8px', fontSize: '12.5px', borderTop: '0.5px solid #eef3f7', textAlign: 'center' }}>{m.dia}</td>
                    <td style={{ padding: '7px 8px', fontSize: '12.5px', borderTop: '0.5px solid #eef3f7', textAlign: 'center', fontWeight: 500 }}>{num1(m.peso)} g</td>
                    <td style={{ padding: '7px 8px', fontSize: '12.5px', borderTop: '0.5px solid #eef3f7', textAlign: 'center', color: GRIS }}>{m.crec != null ? `${num1(m.crec)} g/sem` : '—'}</td>
                    <td style={{ padding: '7px 8px', fontSize: '12.5px', borderTop: '0.5px solid #eef3f7', textAlign: 'center' }}>
                      {m.teo != null ? <>{num1(m.teo)} g <span style={{ color: Number(m.peso) - m.teo >= 0 ? VERDE : ROJO, fontSize: '11.5px' }}>({signo(Number(m.peso) - m.teo)})</span></> : <span style={{ color: '#c9d3dc' }}>—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
