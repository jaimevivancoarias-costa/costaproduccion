import { useState } from 'react'
import { NAVY, GRIS, num1 } from './ccUi'

// Gráfico días de engorde vs peso (SVG simple, sin librerías).
//  banda:  [{ x, lo, med, hi }]  → zona p25–p75 + mediana punteada
//  lineas: [{ pts: [{x,y}], color, dash, ancho }]
//  puntos: [{ x, y, color, forma: 'circulo'|'rombo'|'aro', label, title, onClick }]
//  meta:   peso objetivo (línea horizontal); hoyX: marca vertical "hoy"
export default function GraficoCrecimiento({ banda = [], lineas = [], puntos = [], meta, hoyX, alto = 300, etiquetas = true }) {
  const [hover, setHover] = useState(null)
  const W = 760, H = alto, m = { l: 38, r: 14, t: 12, b: 30 }
  const xs = [...banda.map(b => b.x), ...lineas.flatMap(l => l.pts.map(p => p.x)), ...puntos.map(p => p.x), hoyX ?? 0]
  const ys = [...banda.map(b => b.hi), ...lineas.flatMap(l => l.pts.map(p => p.y)), ...puntos.map(p => p.y), meta ?? 0]
  const xMax = Math.max(10, Math.ceil(Math.max(...xs.filter(Number.isFinite)) / 10) * 10)
  const yMax = Math.max(5, Math.ceil(Math.max(...ys.filter(Number.isFinite)) / 5) * 5)
  const X = x => m.l + (x / xMax) * (W - m.l - m.r)
  const Y = y => H - m.b - (y / yMax) * (H - m.t - m.b)
  const camino = pts => pts.filter(p => Number.isFinite(p.y)).map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join(' ')
  const area = banda.length
    ? `M${banda.map(b => `${X(b.x).toFixed(1)},${Y(b.hi).toFixed(1)}`).join(' L')} L${[...banda].reverse().map(b => `${X(b.x).toFixed(1)},${Y(b.lo).toFixed(1)}`).join(' L')} Z`
    : null
  const pasoX = xMax > 60 ? 10 : 5, pasoY = yMax > 30 ? 10 : 5

  return (
    <div style={{ position: 'relative' }}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }} role="img" aria-label="Crecimiento: días de engorde contra peso">
        {/* rejilla */}
        {Array.from({ length: Math.floor(yMax / pasoY) + 1 }, (_, i) => i * pasoY).map(y => (
          <g key={'y' + y}>
            <line x1={m.l} x2={W - m.r} y1={Y(y)} y2={Y(y)} stroke="#eef3f7" />
            <text x={m.l - 6} y={Y(y) + 3.5} fontSize="10.5" fill={GRIS} textAnchor="end">{y} g</text>
          </g>
        ))}
        {Array.from({ length: Math.floor(xMax / pasoX) + 1 }, (_, i) => i * pasoX).map(x => (
          <text key={'x' + x} x={X(x)} y={H - m.b + 15} fontSize="10.5" fill={GRIS} textAnchor="middle">{x}</text>
        ))}
        <text x={W - m.r} y={H - 3} fontSize="10.5" fill={GRIS} textAnchor="end">días de engorde</text>

        {area && <path d={area} fill="#dbe9f5" opacity="0.7" />}
        {banda.length > 0 && <path d={camino(banda.map(b => ({ x: b.x, y: b.med })))} fill="none" stroke="#7fa7c9" strokeWidth="1.5" strokeDasharray="5 4" />}
        {meta != null && <>
          <line x1={m.l} x2={W - m.r} y1={Y(meta)} y2={Y(meta)} stroke="#9fb3c4" strokeDasharray="2 3" />
          <text x={m.l + 4} y={Y(meta) - 4} fontSize="10.5" fill={GRIS}>meta {meta} g</text>
        </>}
        {hoyX != null && <>
          <line x1={X(hoyX)} x2={X(hoyX)} y1={m.t} y2={H - m.b} stroke="#c3d0dc" strokeDasharray="3 3" />
          <text x={X(hoyX) + 4} y={m.t + 10} fontSize="10.5" fill={GRIS}>hoy</text>
        </>}
        {lineas.map((l, i) => <path key={'l' + i} d={camino(l.pts)} fill="none" stroke={l.color || NAVY} strokeWidth={l.ancho || 2} strokeDasharray={l.dash || undefined} />)}

        {puntos.map((p, i) => {
          const cx = X(p.x), cy = Y(p.y)
          const ev = { onMouseEnter: () => setHover(i), onMouseLeave: () => setHover(null), onClick: p.onClick, style: { cursor: p.onClick ? 'pointer' : 'default' } }
          return (
            <g key={'p' + i} {...ev}>
              {p.forma === 'rombo'
                ? <path d={`M${cx},${cy - 6} L${cx + 6},${cy} L${cx},${cy + 6} L${cx - 6},${cy} Z`} fill="white" stroke={p.color || NAVY} strokeWidth="1.6" />
                : p.forma === 'aro'
                  ? <circle cx={cx} cy={cy} r="4.5" fill="white" stroke={p.color || NAVY} strokeWidth="1.8" />
                  : <circle cx={cx} cy={cy} r={hover === i ? 7 : 5.5} fill={p.color || NAVY} stroke="white" strokeWidth="1.5" />}
              {etiquetas && p.label && <text x={cx + 8} y={cy + 3.5} fontSize="10.5" fill={NAVY}>{p.label}</text>}
            </g>
          )
        })}
      </svg>
      {hover != null && puntos[hover] && (
        <div style={{ position: 'absolute', left: `${(X(puntos[hover].x) / W) * 100}%`, top: `${(Y(puntos[hover].y) / H) * 100}%`, transform: 'translate(-50%, -130%)', background: NAVY, color: 'white', fontSize: '11.5px', padding: '4px 8px', borderRadius: '6px', pointerEvents: 'none', whiteSpace: 'nowrap' }}>
          {puntos[hover].title || `${num1(puntos[hover].y)} g · día ${puntos[hover].x}`}
        </div>
      )}
    </div>
  )
}
