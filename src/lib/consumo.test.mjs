import assert from 'node:assert/strict'
import { finConsumo, ventana14, ventanaFlat, diasSinRegistro } from './consumo.js'

// Limonver · Piscina 10 (datos reales): falta el sábado 05/12 y hoy 07/12.
const lb = { '11-23': 2750, '11-24': 1650, '11-25': 1925, '11-26': 2475, '11-27': 2090, '11-28': 2640, '11-29': 2475,
  '11-30': 2585, '12-01': 1650, '12-02': 1320, '12-03': 2200, '12-04': 2915, '12-06': 3300 }
const rows = Object.entries(lb).map(([f, v]) => ({ fecha: '2026-' + f, lb: v, ayuno: false }))

const fin = finConsumo('2026-12-07', '2026-12-07')
assert.equal(fin, '2026-12-06')                                    // hoy nunca cuenta
assert.equal(finConsumo('2026-11-29', '2026-12-07'), '2026-11-29') // semana pasada: su corte
// aunque ya haya algo registrado hoy, las tres ventanas terminan ayer
const conHoy = [...rows, { fecha: '2026-12-07', lb: 500, ayuno: false }]
assert.equal(ventanaFlat(conHoy, fin)[7].sum, 13970)
assert.equal(ventanaFlat(conHoy, fin)[14].sum, ventanaFlat(rows, fin)[14].sum)
assert.equal(ventanaFlat(rows, fin)[7].sum, 13970)
assert.ok(ventana14(rows, fin).valido)

// cargar cada dos días no bloquea
const cada2 = ['11-23', '11-25', '11-27', '11-30', '12-02', '12-04', '12-06'].map(f => ({ fecha: '2026-' + f, lb: 4000, ayuno: false }))
const v = ventana14(cada2, fin)
assert.ok(v.valido)
assert.equal(ventanaFlat(cada2, fin)[7].sum, 16000)
assert.ok(Math.abs(v.tend - (16000 / 12000 - 1)) < 1e-9)                 // tendencia por totales

// recién empezó a comer, semana casi vacía o sin datos: no estima
assert.equal(ventana14(rows.filter(r => r.fecha >= '2026-12-02'), fin).valido, false)
assert.equal(ventana14(rows.filter(r => r.fecha < '2026-12-02'), fin).valido, false)
assert.equal(ventana14([], fin).valido, false)

// días sin llenar: solo los posteriores a la siembra
assert.deepEqual(diasSinRegistro(rows, fin, 7), ['2026-12-05'])
assert.deepEqual(diasSinRegistro(cada2, fin, 4), ['2026-12-03', '2026-12-05'])
assert.deepEqual(diasSinRegistro([], fin, 7, '2026-12-04'), ['2026-12-05', '2026-12-06'])

console.log('consumo: ok')
