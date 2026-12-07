import { useState, useEffect, useMemo } from 'react'
import { supabase } from '../lib/supabase'
import { cortita } from '../lib/fechas'
import { accionPrincipal, ACCIONES, pesoEntradaTipico, mediana, ritmoPropio } from '../lib/centroControl'
import GraficoCrecimiento from '../components/GraficoCrecimiento'
import TablaPiscinas from '../components/ccTablaPiscinas'
import PanelPiscina from './CentroControlPiscina'
import { NAVY, AZUL, GRIS, VERDE, AMBAR, ROJO, BORDE, TONO, num1, num2, num0, pct0, signo, fcaTono, desTono, card, titulo, enlace, Pill, Kpi, Migas, dinero } from '../components/ccUi'
import { DIAS_RIESGO } from '../lib/ccPlata'

// Resumen de producción · pantalla de finca (une "gráfico de la finca" y "crecimiento y plata").
// Arriba: botones Todas / cada piscina y el gráfico con todas las piscinas contra la curva.
// Con "Todas": indicadores de la finca + tabla de piscinas. Con una piscina: se resalta en el
// gráfico (sus muestreos, proyección y su curva) y abajo sale su panel (decisión, FCA, plata).
export default function CentroControlFinca({ finca, fca, plata = {}, filas = [], ciclo = null, onVolver, onEstimacion }) {
  const { ps, r } = finca
  const [sel, setSel] = useState(ciclo)
  const [banda, setBanda] = useState([])
  const [det, setDet] = useState(null)
  useEffect(() => { setSel(ciclo) }, [ciclo])

  const orden = useMemo(() => [...ps].sort((a, b) => String(a.piscina).localeCompare(String(b.piscina), 'es', { numeric: true })), [ps])
  const p = sel ? ps.find(x => x.ciclo_id === sel) : null
  const w0 = useMemo(() => pesoEntradaTipico(ps), [ps])
  const densMed = useMemo(() => mediana(ps.map(x => Number(x.densidad_ini)).filter(x => x > 0)), [ps])
  const ap = accionPrincipal(r.acciones)
  const riesgo = ps.reduce((t, x) => t + (plata[x.ciclo_id]?.riesgo || 0), 0)
  const diasBanda = Math.min(90, Math.max(40, Math.max(0, ...ps.map(x => Number(x.dias) || 0)) + 10))
  const filaDe = Object.fromEntries(filas.map(x => [x.p.ciclo_id, x.f]))

  // Curva de la finca (para "Todas").
  useEffect(() => {
    let vivo = true
    supabase.schema('produccion').rpc('fn_cc_banda', { p_finca: finca.id, p_w0: w0, p_dias: diasBanda })
      .then(({ data }) => { if (vivo) setBanda((data || []).map(b => ({ x: b.dia, lo: Number(b.lo), med: Number(b.med), hi: Number(b.hi) }))) })
    return () => { vivo = false }
  }, [finca.id, w0, diasBanda])

  // Detalle de la piscina elegida (muestreos, teóricos, su curva y proyección).
  useEffect(() => {
    if (!sel) { setDet(null); return }
    let vivo = true
    setDet(null)
    supabase.schema('produccion').rpc('fn_cc_piscina_detalle', { p_ciclo: sel })
      .then(({ data }) => { if (vivo) setDet(data || []) })
    return () => { vivo = false }
  }, [sel])

  const de = t => (det || []).filter(x => x.tipo === t).sort((a, b) => a.fecha < b.fecha ? -1 : 1)
  const muestreos = de('muestreo'), teoricos = de('teorico'), curva = de('curva'), proy = de('proy')
  const meta = Number((p || ps[0])?.meta) || 30
  // La proyección se dibuja hasta pasar la meta (no los 70 días completos).
  const hastaMeta = arr => { const i = arr.findIndex(x => Number(x.med) >= meta); return i < 0 ? arr : arr.slice(0, i + 1) }
  const lento = p && p.desemp != null && Number(p.desemp) < 0.9 && p.peso != null

  // Las demás piscinas: su último peso (tenue cuando hay una elegida; clic = elegirla).
  const otros = ps.filter(x => x.peso != null && x.dias_peso != null && x.ciclo_id !== sel).map(x => ({
    x: x.dias_peso, y: Number(x.peso), color: p ? '#c3ced8' : TONO[x.estado]?.punto, label: x.piscina.replace(/^Piscina\s*/i, 'P'),
    title: `${x.piscina} · ${num1(x.peso)} g · día ${x.dias_peso}${x.desv_g != null ? ` · ${signo(x.desv_g)} g vs curva` : ''}`,
    onClick: () => setSel(x.ciclo_id),
  }))
  const lineas = p && det ? [
    { pts: muestreos.map(m => ({ x: m.dia, y: Number(m.peso) })), color: NAVY },
    ...(proy.length && p.peso != null ? [{ pts: [{ x: p.dias_peso, y: Number(p.peso) }, ...hastaMeta(proy).map(x => ({ x: x.dia, y: Number(x.med) }))], color: VERDE, dash: '6 4' }] : []),
    ...(lento && proy.length ? [{ pts: [{ x: p.dias_peso, y: Number(p.peso) }, ...hastaMeta(ritmoPropio(proy, p.peso, p.desemp)).map(x => ({ x: x.dia, y: Number(x.med) }))], color: ROJO, dash: '3 4', ancho: 1.6 }] : []),
  ] : []
  const puntosSel = p && det ? [
    ...muestreos.map(m => ({ x: m.dia, y: Number(m.peso), color: NAVY, title: `${p.piscina} · ${num1(m.peso)} g · ${cortita(m.fecha)} · día ${m.dia}` })),
    ...teoricos.map(x => ({ x: x.dia, y: Number(x.peso), color: AZUL, forma: 'rombo', title: `Teórico ${num1(x.peso)} g · ${cortita(x.fecha)}` })),
  ] : []
  const bandaVer = p && curva.length ? curva.map(c => ({ x: c.dia, lo: Number(c.lo), med: Number(c.med), hi: Number(c.hi) })) : banda

  const chip = on => ({ fontSize: '12.5px', padding: '5px 12px', borderRadius: '999px', fontFamily: 'inherit', cursor: 'pointer', border: '0.5px solid ' + (on ? NAVY : BORDE), background: on ? NAVY : 'white', color: on ? 'white' : NAVY })

  return (
    <div>
      <Migas items={[{ txt: 'Resumen de producción', onClick: onVolver }, { txt: finca.nombre }]} />
      <div style={{ display: 'flex', alignItems: 'baseline', gap: '12px', flexWrap: 'wrap', marginBottom: '10px' }}>
        <h2 style={{ fontSize: '19px', fontWeight: 500, margin: 0, color: NAVY }}>{finca.nombre}</h2>
        <Pill tono={ap.tipo ? ACCIONES[ap.tipo].col : 'verde'}>{ap.txt}</Pill>
        <button onClick={() => onEstimacion(p ? p.ciclo_id : null)} style={{ ...enlace, marginLeft: 'auto' }}>Abrir en Estimación ›</button>
      </div>

      {/* Elegir piscina */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '12px' }}>
        <button onClick={() => setSel(null)} style={chip(!sel)}>Todas</button>
        {orden.map(x => (
          <button key={x.ciclo_id} onClick={() => setSel(x.ciclo_id)} style={chip(sel === x.ciclo_id)}>
            <span style={{ display: 'inline-block', width: '6px', height: '6px', borderRadius: '50%', marginRight: '6px', verticalAlign: '1px', background: sel === x.ciclo_id ? 'white' : (TONO[x.estado]?.punto || '#a9b6c2') }} />
            {x.piscina}
          </button>
        ))}
      </div>

      {/* Gráfico con todas las piscinas */}
      <div style={{ ...card, marginBottom: '14px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '6px' }}>
          <span style={titulo}>Crecimiento vs curva</span>
          <span style={{ fontSize: '11.5px', color: GRIS }}>
            {p ? <>
              <span style={{ color: NAVY }}>●</span> {p.piscina} · <span style={{ color: AZUL }}>◇</span> teórico · <span style={{ color: VERDE }}>- -</span> proyección{lento && <> · <span style={{ color: ROJO }}>- -</span> a su ritmo</>} · <span style={{ color: '#c3ced8' }}>●</span> otras piscinas (clic para ver)
            </> : <>
              <span style={{ color: TONO.verde.punto }}>●</span> en ritmo <span style={{ color: TONO.amarillo.punto }}>●</span> atención <span style={{ color: TONO.rojo.punto }}>●</span> atrasada <span style={{ color: TONO.gris.punto }}>●</span> sin evaluar · clic en una para verla
            </>}
          </span>
        </div>
        <GraficoCrecimiento banda={bandaVer} lineas={lineas} puntos={[...otros, ...puntosSel]} meta={meta} hoyX={p ? p.dias : undefined} />
      </div>

      {p ? (
        <PanelPiscina p={p} pl={plata[p.ciclo_id]} f={filaDe[p.ciclo_id]} det={det} onEstimacion={() => onEstimacion(p.ciclo_id)} />
      ) : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px', marginBottom: '14px' }}>
            <Kpi label="En ritmo" valor={<>{r.enRitmo} <span style={{ fontSize: '14px', color: GRIS }}>de {r.total}</span></>} />
            <Kpi label="Desempeño mediano" valor={pct0(r.desempMed)} color={TONO[desTono(r.desempMed)].col} sub="crece vs lo esperado" />
            <Kpi label="Muestreo al día" valor={pct0(r.cobertura)} color={r.cobertura != null && r.cobertura < 0.8 ? AMBAR : NAVY} sub="con peso de ≤10 días" />
            <Kpi label="FCA cerrados" valor={fca?.fca ? num2(fca.fca) : '—'} color={fca?.fca ? TONO[fcaTono(fca.fca)].col : GRIS} sub={fca?.n ? `${fca.n} ciclos · 6 meses` : 'sin ciclos cerrados'} />
            <Kpi label="Densidad inicial" valor={densMed ? num0(densMed) : '—'} sub="animales/ha (mediana)" />
            <Kpi label={`En riesgo ${DIAS_RIESGO} días`} valor={riesgo > 0 ? dinero(riesgo) : '$0'} color={riesgo > 0 ? ROJO : VERDE} sub="si las lentas siguen a su ritmo" />
          </div>
          <TablaPiscinas filas={filas} onEstimacion={x => onEstimacion(x.ciclo_id)} onPiscina={x => setSel(x.ciclo_id)} />
        </>
      )}
    </div>
  )
}
