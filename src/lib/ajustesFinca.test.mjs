import { haDiaCuadro } from './ajustesFinca.js'
let fallas = 0
const ok = (c, m) => { if (c) console.log('✓ ' + m); else { fallas++; console.log('✗ ' + m) } }
const rows = [{ anio: 2026, mes: 10, hadia_total: 60, hadia_real: 50 }, { anio: 2026, mes: 9, hadia_total: 58, hadia_real: 52 }, { anio: 2026, mes: 8, hadia_total: 0, hadia_real: 0 }]
const a = haDiaCuadro(rows, { meses: 2, base: 'real', hoy: new Date(2026, 11, 6) })
ok(a.valor === 51 && a.etiqueta === 'prom. 9/2026–10/2026', 'promedia 2 meses (real)')
const b = haDiaCuadro(rows, { meses: 2, base: 'total', hoy: new Date(2026, 9, 15) })
ok(b.valor === 60 && b.etiqueta === '10/2026', 'si el mes actual tiene Cuadro, usa ese')
ok(haDiaCuadro([], {}) === null, 'sin Cuadro = null')
if (fallas) { console.log(`\n${fallas} pruebas fallaron`); process.exit(1) } else console.log('\nAjustes por finca: todas las pruebas pasan')
