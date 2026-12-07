import { useState, useEffect, useMemo } from 'react'
import { supabase } from '../lib/supabase'
import { cortita } from '../lib/fechas'
import { accionDe, accionPrincipal, ACCIONES, META_G, COLUMNAS_DIAS, columnaDias, alertasDensidad, pesoEntradaTipico, mediana } from '../lib/centroControl'
import GraficoCrecimiento from '../components/GraficoCrecimiento'
import { NAVY, GRIS, VERDE, AMBAR, ROJO, BORDE, TONO, num1, num2, num0, pct0, signo, flecha, fcaTono, desTono, card, titulo, enlace, Pill, Kpi, Migas, dinero } from '../components/ccUi'
import { DIAS_RIESGO } from '../lib/ccPlata'

// Centro de Control · pantalla Finca (jefe de finca).
// Gráfico días vs peso con la banda de la curva + piscinas en columnas por días de engorde,
// ordenadas por desviación (las más atrasadas arriba). Clic en una piscina → su detalle.
export default function CentroControlFinca({ finca, fca, plata = {}, onPiscina, onVolver, onEstimacion }) {
  const { ps, r } = finca
  const [banda, setBanda] = useState([])
  const w0 = useMemo(() => pesoEntradaTipico(ps), [ps])
  const densidad = useMemo(() => alertasDensidad(ps), [ps])
  const densMed = useMemo(() => mediana(ps.map(p => Number(p.densidad_ini)).filter(x => x > 0)), [ps])
  const ap = accionPrincipal(r.acciones)
  const valor = ps.reduce((t, p) => t + (plata[p.ciclo_id]?.ingHoy || 0), 0)
  const riesgo = ps.reduce((t, p) => t + (plata[p.ciclo_id]?.riesgo || 0), 0)
  // La banda llega un poco más allá de la piscina más vieja (mín. 40, máx. 90 días).
  const diasBanda = Math.min(90, Math.max(40, Math.max(0, ...ps.map(p => Number(p.dias) || 0)) + 10))

  useEffect(() => {
    let vivo = true
    supabase.schema('produccion').rpc('fn_cc_banda', { p_finca: finca.id, p_w0: w0, p_dias: diasBanda })
      .then(({ data }) => { if (vivo) setBanda((data || []).map(b => ({ x: b.dia, lo: Number(b.lo), med: Number(b.med), hi: Number(b.hi) }))) })
    return () => { vivo = false }
  }, [finca.id, w0, diasBanda])

  // Piscinas con peso → puntos del gráfico (color por estado).
  const puntos = ps.filter(p => p.peso != null && p.dias_peso != null).map(p => ({
    x: p.dias_peso, y: Number(p.peso), color: TONO[p.estado]?.punto, label: p.piscina.replace(/^Piscina\s*/i, 'P'),
    title: `${p.piscina} · ${num1(p.peso)} g · día ${p.dias_peso}${p.desv_g != null ? ` · ${signo(p.desv_g)} g vs curva` : ''}`,
    onClick: () => onPiscina(p),
  }))

  // Columnas por días de engorde, ordenadas por desviación (gris al final).
  const columnas = COLUMNAS_DIAS.map(() => [])
  for (const p of ps) { const c = columnaDias(p.dias); if (c != null) columnas[c].push(p) }
  for (const col of columnas) col.sort((a, b) => (a.estado === 'gris') - (b.estado === 'gris') || Number(a.desv_pct ?? 0) - Number(b.desv_pct ?? 0))

  return (
    <div>
      <Migas items={[{ txt: 'Centro de control', onClick: onVolver }, { txt: finca.nombre }]} />
      <div style={{ display: 'flex', alignItems: 'baseline', gap: '12px', flexWrap: 'wrap', marginBottom: '12px' }}>
        <h2 style={{ fontSize: '19px', fontWeight: 500, margin: 0, color: NAVY }}>{finca.nombre}</h2>
        <Pill tono={ap.tipo ? ACCIONES[ap.tipo].col : 'verde'}>{ap.txt}</Pill>
        <button onClick={onEstimacion} style={{ ...enlace, marginLeft: 'auto' }}>Abrir en Estimación ›</button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px', marginBottom: '14px' }}>
        <Kpi label="En ritmo" valor={<>{r.enRitmo} <span style={{ fontSize: '14px', color: GRIS }}>de {r.total}</span></>} />
        <Kpi label="Desempeño mediano" valor={pct0(r.desempMed)} color={TONO[desTono(r.desempMed)].col} sub="crece vs lo esperado" />
        <Kpi label="Cobertura de datos" valor={pct0(r.cobertura)} color={r.cobertura != null && r.cobertura < 0.8 ? AMBAR : NAVY} sub="con peso de ≤10 días" />
        <Kpi label="FCA cerrados" valor={fca?.fca ? num2(fca.fca) : '—'} color={fca?.fca ? TONO[fcaTono(fca.fca)].col : GRIS} sub={fca?.n ? `${fca.n} ciclos · 6 meses` : 'sin ciclos cerrados'} />
        <Kpi label="Densidad inicial" valor={densMed ? num0(densMed) : '—'} sub="animales/ha (mediana)" />
        <Kpi label="Valor en agua" valor={valor > 0 ? dinero(valor) : '—'} sub="si se cosechara todo hoy" />
        <Kpi label={`En riesgo ${DIAS_RIESGO} días`} valor={riesgo > 0 ? dinero(riesgo) : '$0'} color={riesgo > 0 ? ROJO : VERDE} sub="si las lentas siguen a su ritmo" />
      </div>

      {/* Gráfico días vs peso */}
      <div style={{ ...card, marginBottom: '14px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '6px' }}>
          <span style={titulo}>Días vs peso</span>
          <span style={{ fontSize: '11.5px', color: GRIS }}>
            Zona azul: rango normal de la curva (entrando a {num1(w0)} g) · <span style={{ color: TONO.verde.punto }}>●</span> en ritmo <span style={{ color: TONO.amarillo.punto }}>●</span> atención <span style={{ color: TONO.rojo.punto }}>●</span> atrasada <span style={{ color: TONO.gris.punto }}>●</span> sin evaluar
          </span>
        </div>
        <GraficoCrecimiento banda={banda} puntos={puntos} meta={META_G} />
        <p style={{ fontSize: '11px', color: GRIS, margin: '4px 0 0' }}>Cada piscina se evalúa contra su propia entrada; la zona es una referencia visual. Toca un punto para ver la piscina.</p>
      </div>

      {/* Columnas por días de engorde */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '10px', marginBottom: '14px' }}>
        {columnas.map((col, i) => (
          <div key={i} style={{ background: '#f6f9fc', border: '0.5px solid ' + BORDE, borderRadius: '12px', padding: '10px' }}>
            <div style={{ ...titulo, display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
              <span>{COLUMNAS_DIAS[i]}</span><span>{col.length}</span>
            </div>
            {col.length === 0 && <div style={{ fontSize: '12px', color: '#b5c2ce', padding: '6px 2px' }}>Sin piscinas</div>}
            {col.map(p => <TarjetaPiscina key={p.ciclo_id} p={p} pl={plata[p.ciclo_id]} dens={densidad[p.ciclo_id]} onClick={() => onPiscina(p)} />)}
          </div>
        ))}
      </div>
    </div>
  )
}

function TarjetaPiscina({ p, pl, dens, onClick }) {
  const t = TONO[p.estado] || TONO.gris
  const [fl, fc] = flecha(p.tendencia)
  const a = accionDe(p)
  return (
    <button onClick={onClick} style={{ display: 'block', width: '100%', textAlign: 'left', fontFamily: 'inherit', background: 'white', border: '0.5px solid ' + BORDE, borderLeft: `3px solid ${t.punto}`, borderRadius: '8px', padding: '8px 10px', marginBottom: '6px', cursor: 'pointer' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '6px' }}>
        <b style={{ fontWeight: 500, fontSize: '13px', color: NAVY }}>{p.piscina}</b>
        <span style={{ fontSize: '11.5px', color: GRIS }}>día {p.dias}</span>
      </div>
      <div style={{ fontSize: '12.5px', color: NAVY, marginTop: '2px' }}>
        {p.peso != null ? `${num1(p.peso)} g` : 'sin peso'}
        {p.desv_g != null && <span style={{ color: p.desv_g >= 0 ? VERDE : t.col }}> · {signo(p.desv_g)} g ({pct0(p.desv_pct)})</span>}
        {fl && <span style={{ color: fc }}> {fl}</span>}
      </div>
      <div style={{ fontSize: '11px', color: t.col, marginTop: '3px' }}>
        {p.motivo}{a && ACCIONES[a].txt !== p.motivo ? ` · ${ACCIONES[a].txt}` : ''}
        {p.fecha_peso && <span style={{ color: GRIS }}> · peso {cortita(p.fecha_peso)}</span>}
      </div>
      {pl && <div style={{ fontSize: '11px', color: GRIS, marginTop: '3px' }}>
        {num0(pl.bio)} lb · {dinero(pl.ingHoy)}{pl.riesgo > 0 && <span style={{ color: ROJO }}> · en riesgo {dinero(pl.riesgo)}</span>}
      </div>}
      {dens && <div style={{ fontSize: '11px', color: AMBAR, marginTop: '3px' }}>Densidad {dens > 1 ? 'alta' : 'baja'}: {num0(p.densidad_ini)}/ha ({dens > 1 ? '+' : '−'}{Math.round(Math.abs(dens - 1) * 100)}% vs la finca)</div>}
    </button>
  )
}
