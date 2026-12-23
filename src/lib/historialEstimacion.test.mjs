import assert from 'node:assert/strict'
import { corteAntesDePesca, simular, porFinca, conReal } from './historialEstimacion.js'
import { sumarDias } from './fechas.js'

assert.equal(corteAntesDePesca('2026-12-22'), '2026-12-13')   // martes: el domingo 20 queda a 2 días
assert.equal(corteAntesDePesca('2026-12-23'), '2026-12-20')   // miércoles
const dias = Array.from({ length: 30 }, (_, i) => sumarDias('2026-12-20', -i))
const d = { cosecha: '2026-12-23', librasPesca: 40000, area: 8, siembra: '2026-09-01', gEntrada: 1, finca: 'Reymar', meta: 35,
  muestreos: [{ fecha: '2026-12-06', peso: 20 }, { fecha: '2026-12-20', peso: 24 }],
  alimento: dias.map(f => ({ fecha: f, lb: 1200, ayuno: false })), raleos: [{ fecha: '2026-11-01', lb: 9000 }, { fecha: '2026-12-22', lb: 1000 }] }
const s = simular(d)
assert.equal(s.real, 41000)                                   // solo el afloje posterior al corte
assert.ok(Math.abs(s.bio['7-80'] - s.bio['7-100'] * 0.8) < 1e-6)
assert.ok(Math.abs(s.dif[s.mejor.k]) <= Math.abs(s.dif['7-100']))
assert.equal(simular({ ...d, alimento: [] }), null)
assert.equal(simular({ ...d, muestreos: [{ fecha: '2026-11-01', peso: 20 }] }), null)
assert.equal(porFinca([{ finca: 'Reymar', sim: s }, { finca: 'Reymar', sim: null }])[0].n, 1)

const s2 = conReal(s, -5000)
assert.equal(s2.real, 36000)
assert.ok(Math.abs(s2.dif['7-100'] - (36000 / s.bio['7-100'] - 1)) < 1e-9)
assert.equal(conReal(s, 0), s)

console.log('historialEstimacion: ok')
