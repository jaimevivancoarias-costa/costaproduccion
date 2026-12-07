// Piezas visuales compartidas del Centro de Control (colores, pills, formatos).

export const NAVY = '#022847', AZUL = '#0D6CB0', BORDE = '#dce6ef', GRIS = '#7d8fa0'
export const VERDE = '#0F6E56', AMBAR = '#854F0B', ROJO = '#8A2F2E'
export const TONO = {
  verde: { col: VERDE, bg: '#E1F5EE', punto: '#1D9E75' },
  amarillo: { col: AMBAR, bg: '#FAEEDA', punto: '#D99A2B' },
  ambar: { col: AMBAR, bg: '#FAEEDA', punto: '#D99A2B' },
  rojo: { col: ROJO, bg: '#FCEBEB', punto: '#C94A48' },
  gris: { col: GRIS, bg: '#eef2f6', punto: '#a9b6c2' },
}

export const num1 = n => Number(n || 0).toLocaleString('es-EC', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
export const num2 = n => Number(n || 0).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const num0 = n => Math.round(Number(n || 0)).toLocaleString('es-EC')
export const dinero = n => (Number(n) < 0 ? '−' : '') + '$' + Math.round(Math.abs(Number(n) || 0)).toLocaleString('es-EC')
export const pct0 = n => n == null ? '—' : Math.round(Number(n) * 100) + '%'
export const signo = n => (Number(n) > 0 ? '+' : Number(n) < 0 ? '−' : '') + num1(Math.abs(Number(n)))
export const flecha = t => t === 'mejora' ? ['↑', VERDE] : t === 'empeora' ? ['↓', ROJO] : t === 'estable' ? ['→', GRIS] : ['', GRIS]
export const fcaTono = v => v == null ? 'gris' : v <= 1.5 ? 'verde' : v <= 1.7 ? 'amarillo' : 'rojo'
export const desTono = v => v == null ? 'gris' : v >= 0.9 ? 'verde' : v >= 0.75 ? 'amarillo' : 'rojo'

export const card = { background: 'white', border: '0.5px solid ' + BORDE, borderRadius: '12px', padding: '16px 18px' }
export const titulo = { fontSize: '12px', fontWeight: 500, color: GRIS, textTransform: 'uppercase', letterSpacing: '.04em' }
export const enlace = { background: 'none', border: 'none', fontFamily: 'inherit', fontSize: '12.5px', color: AZUL, cursor: 'pointer', fontWeight: 500, padding: 0 }

export function Pill({ tono, children, title }) {
  const t = TONO[tono] || TONO.gris
  return <span title={title} style={{ display: 'inline-block', padding: '2px 9px', borderRadius: '6px', fontSize: '11.5px', fontWeight: 500, background: t.bg, color: t.col, whiteSpace: 'nowrap' }}>{children}</span>
}

// Número grande con etiqueta (fila de indicadores).
export function Kpi({ label, valor, sub, color }) {
  return (
    <div style={{ ...card, padding: '12px 14px', minWidth: 0 }}>
      <div style={{ fontSize: '11.5px', color: GRIS, marginBottom: '4px' }}>{label}</div>
      <div style={{ fontSize: '20px', fontWeight: 500, color: color || NAVY, lineHeight: 1.2 }}>{valor}</div>
      {sub && <div style={{ fontSize: '11.5px', color: GRIS, marginTop: '3px' }}>{sub}</div>}
    </div>
  )
}

// Migas: Centro de control › Finca › Piscina
export function Migas({ items }) {
  return (
    <div style={{ fontSize: '12.5px', color: GRIS, marginBottom: '6px' }}>
      {items.map((it, i) => (
        <span key={i}>
          {i > 0 && <span style={{ margin: '0 6px' }}>›</span>}
          {it.onClick ? <button onClick={it.onClick} style={{ ...enlace, fontWeight: 400 }}>{it.txt}</button> : <span style={{ color: NAVY }}>{it.txt}</span>}
        </span>
      ))}
    </div>
  )
}
