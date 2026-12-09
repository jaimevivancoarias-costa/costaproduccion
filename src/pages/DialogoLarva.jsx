import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { hoyISO, num, numDec, miles, cortita } from '../lib/fechas'

// "Agregar larva": larva comprada que entra a una piscina que YA tiene
// camarón (por ejemplo, cuando la transferencia fue corta y se completa con
// larva del laboratorio). Suma al total sembrado de esa piscina.

const NAVY = '#022847'
const AZUL = '#0D6CB0'
const BORDE = '#dce6ef'
const GRIS = '#7d8fa0'
const ROJO = '#A32D2D'

const entrada = { width: '100%', padding: '10px 12px', fontSize: '14px', fontFamily: 'inherit',
                  border: '0.5px solid ' + BORDE, borderRadius: '9px', boxSizing: 'border-box', background: 'white' }
const boton = { padding: '10px 18px', fontSize: '14px', fontFamily: 'inherit', fontWeight: 500,
                border: '0.5px solid ' + BORDE, borderRadius: '9px', cursor: 'pointer' }

function Campo({ label, children }) {
  return (
    <div style={{ marginBottom: '12px' }}>
      <div style={{ fontSize: '12px', color: GRIS, marginBottom: '5px' }}>{label}</div>
      {children}
    </div>
  )
}

// La larva chica se mide en PLs por gramo (200 PLs/g = 0,005 g cada una); la
// grande, en gramos. Se guarda siempre en gramos.
const redondea = n => Math.round(n * 10) / 10
export const textoTamano = g => {
  const v = Number(g)
  if (!(v > 0)) return null
  return v < 0.05 ? `${redondea(1 / v).toLocaleString('es-EC')} PLs/g` : `${v.toLocaleString('es-EC')} g`
}

const rpc = (fn, args) => supabase.schema('produccion').rpc(fn, args)

export async function agregarLarva({ cicloId, fecha, cantidad, laboratorioId, gramaje, observacion }) {
  const { error } = await rpc('fn_agregar_larva', {
    p_ciclo: cicloId, p_fecha: fecha, p_cantidad: cantidad, p_laboratorio: laboratorioId || null,
    p_gramaje: gramaje > 0 ? gramaje : null, p_observacion: observacion || null,
  })
  if (error) throw error
}

export async function corregirLarva(id, { fecha, cantidad, laboratorioId, gramaje, observacion }) {
  const { error } = await rpc('fn_corregir_larva', {
    p_id: id, p_fecha: fecha, p_cantidad: cantidad, p_laboratorio: laboratorioId || null,
    p_gramaje: gramaje > 0 ? gramaje : null, p_observacion: observacion || null,
  })
  if (error) throw error
}

export async function quitarLarva(id) {
  const { error } = await rpc('fn_quitar_larva', { p_id: id })
  if (error) throw error
}

export default function DialogoLarva({ fila, inicial, laboratorios, onCancelar, onGuardar }) {
  const [fecha, setFecha] = useState(inicial?.fecha || hoyISO())
  const [cantidad, setCantidad] = useState(inicial?.cantidad != null ? String(inicial.cantidad) : '')
  const [lab, setLab] = useState(inicial?.laboratorioId || '')
  // PLs por gramo (larva chica) o gramos. Al editar, se muestra como tenga más sentido.
  const g0 = Number(inicial?.gramaje) > 0 ? Number(inicial.gramaje) : null
  const [unidad, setUnidad] = useState(g0 ? (g0 < 0.05 ? 'pl' : 'g') : (fila.tipo === 'precria' ? 'pl' : 'g'))
  const [gramaje, setGramaje] = useState(g0 ? String(g0 < 0.05 ? redondea(1 / g0) : g0) : '')
  const [obs, setObs] = useState(inicial?.observacion || '')
  const [enviando, setEnviando] = useState(false)

  const n = num(cantidad)
  const actual = Number(fila.larva) || 0
  // Al editar, la cantidad vieja ya está dentro del total actual.
  const base = actual - (Number(inicial?.cantidad) || 0)
  const total = base + (n || 0)
  const ha = Number(fila.hectareas) || 0
  const enMiles = n > 0 && n < 10000
  const tam = numDec(gramaje)
  // Siempre en gramos. 0 o vacío = sin dato.
  const gramos = tam > 0 ? (unidad === 'pl' ? 1 / tam : tam) : null
  const cambiaUnidad = u => {
    if (u === unidad) return
    // Pasa el número ya escrito a la otra unidad (200 PLs/g <-> 0,005 g).
    if (tam > 0) setGramaje(String(u === 'pl' ? redondea(1 / tam) : Math.round(1000000 / tam) / 1000000))
    setUnidad(u)
  }
  const listo = fecha && n >= 10000 && !enviando

  async function enviar() {
    setEnviando(true)
    try {
      await onGuardar({ fecha, cantidad: n, laboratorioId: lab || null, gramaje: gramos, observacion: obs.trim() })
    } finally { setEnviando(false) }
  }

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(2,40,71,.4)', display: 'flex',
                  alignItems: 'center', justifyContent: 'center', padding: '1rem', zIndex: 60 }}>
      <div style={{ background: 'white', borderRadius: '14px', padding: '22px', width: '100%', maxWidth: '440px', maxHeight: '92vh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
          <span style={{ fontSize: '11px', fontWeight: 500, padding: '3px 10px', borderRadius: '20px', background: '#E1F5EE', color: '#0F6E56' }}>Agregar larva</span>
          <span style={{ fontSize: '17px', fontWeight: 500 }}>{fila.nombre}</span>
        </div>
        <p style={{ margin: '0 0 16px', fontSize: '13px', color: GRIS }}>
          Larva nueva que entra a una piscina que ya tiene camarón. Se suma al total sembrado; el ciclo sigue igual.
        </p>

        <Campo label="Fecha">
          <input type="date" value={fecha} max={hoyISO()} min={fila.fechaOcupacion || undefined}
                 onChange={e => setFecha(e.target.value)} style={entrada} />
        </Campo>
        <Campo label="Cantidad de larva (animales)">
          <input inputMode="numeric" value={cantidad} placeholder="Por ejemplo 225000"
                 onChange={e => setCantidad(e.target.value)} style={entrada} />
          {enMiles && (
            <div style={{ fontSize: '12px', color: '#854F0B', marginTop: '5px' }}>
              La larva va en animales, no en miles: ¿quisiste poner {miles(n * 1000)}?
            </div>
          )}
        </Campo>
        <Campo label="Laboratorio">
          <select value={lab} onChange={e => setLab(e.target.value)} style={entrada}>
            <option value="">Sin especificar</option>
            {laboratorios.map(l => <option key={l.id} value={l.id}>{l.nombre}</option>)}
          </select>
        </Campo>
        <Campo label="Tamaño de la larva, opcional">
          <div style={{ display: 'flex', gap: '6px', marginBottom: '7px' }}>
            {[['pl', 'PLs por gramo'], ['g', 'Gramos']].map(([u, t]) => (
              <button key={u} type="button" onClick={() => cambiaUnidad(u)}
                style={{ padding: '6px 12px', fontSize: '12.5px', fontFamily: 'inherit', borderRadius: '8px', cursor: 'pointer',
                         border: '0.5px solid ' + (unidad === u ? AZUL : BORDE), background: unidad === u ? '#E6F1FB' : 'white',
                         color: unidad === u ? AZUL : GRIS, fontWeight: unidad === u ? 500 : 400 }}>{t}</button>
            ))}
          </div>
          <input inputMode="decimal" value={gramaje} placeholder={unidad === 'pl' ? 'Por ejemplo 200 (PLs en un gramo)' : 'Por ejemplo 0.17'}
                 onChange={e => setGramaje(e.target.value)} style={entrada} />
          {gramos != null && (
            <div style={{ fontSize: '12px', color: GRIS, marginTop: '5px' }}>
              {unidad === 'pl'
                ? <>Cada larva pesa unos {Number(gramos.toFixed(5)).toLocaleString('es-EC')} g</>
                : <>Son unas {redondea(1 / gramos).toLocaleString('es-EC')} larvas por gramo</>}
            </div>
          )}
        </Campo>
        <Campo label="Observación">
          <input value={obs} placeholder="Opcional" onChange={e => setObs(e.target.value)} style={entrada} />
        </Campo>

        {n >= 10000 && (
          <div style={{ background: '#E1F5EE', borderRadius: '9px', padding: '10px 12px', fontSize: '13px', color: '#0F6E56', marginBottom: '14px' }}>
            Total sembrado: {miles(base)} + {miles(n)} = <b style={{ fontWeight: 500 }}>{miles(total)}</b>
            {ha > 0 && <> · densidad {miles(Math.round(total / ha))}/ha</>}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          <button onClick={onCancelar} style={{ ...boton, background: 'white', color: NAVY }}>Cancelar</button>
          <button onClick={enviar} disabled={!listo}
                  style={{ ...boton, background: AZUL, color: 'white', border: 'none', opacity: listo ? 1 : 0.45, cursor: listo ? 'pointer' : 'default' }}>
            {enviando ? 'Guardando...' : inicial ? 'Guardar cambios' : 'Registrar'}
          </button>
        </div>
      </div>
    </div>
  )
}

// Lista de la larva agregada a este cultivo, con Editar y Deshacer.
export function LarvaAgregada({ cicloId, version, puede, onEditar, onDeshacer }) {
  const [filas, setFilas] = useState([])
  useEffect(() => {
    let vivo = true
    supabase.schema('produccion').from('refuerzo_larva')
      .select('id, fecha, cantidad, gramaje, observacion, laboratorio_id, laboratorio:laboratorio_id (nombre)')
      .eq('ciclo_id', cicloId).order('fecha')
      .then(({ data }) => { if (vivo) setFilas(data || []) })
    return () => { vivo = false }
  }, [cicloId, version])

  if (!filas.length) return null
  const link = color => ({ border: 'none', background: 'none', cursor: 'pointer', fontFamily: 'inherit', fontSize: '12px', color, padding: '0 0 0 8px' })
  return (
    <div style={{ marginTop: '10px', paddingTop: '10px', borderTop: '0.5px solid #eef3f7', display: 'flex', flexDirection: 'column', gap: '6px' }}>
      {filas.map(f => (
        <div key={f.id} style={{ fontSize: '13px', color: NAVY }}>
          <span style={{ color: '#0F6E56', fontWeight: 500 }}>Larva agregada</span> el <b style={{ fontWeight: 500 }}>{cortita(f.fecha)}</b> · {miles(Number(f.cantidad))} animales
          {f.laboratorio?.nombre && <span style={{ color: GRIS }}> · {f.laboratorio.nombre}</span>}
          {Number(f.gramaje) > 0 && <span style={{ color: GRIS }}> · {textoTamano(f.gramaje)}</span>}
          {f.observacion && <span style={{ color: GRIS }}> · {f.observacion}</span>}
          {puede && <button onClick={() => onEditar(f)} style={link(AZUL)}>Editar</button>}
          {puede && <button onClick={() => onDeshacer(f)} style={link(ROJO)}>Deshacer</button>}
        </div>
      ))}
    </div>
  )
}
