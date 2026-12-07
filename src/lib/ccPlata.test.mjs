// Pruebas de la plata del Centro de Control.
import { biomasaHoy, pesoEn, esperar, plataPiscina, mejorVentana, frasePlata, pesoHoy, aHoy } from './ccPlata.js'
import { estimar, cfgFinca } from './estimacion.js'

let fallos = 0
const ok = (cond, msg) => { if (cond) console.log('✓', msg); else { fallos++; console.error('✗', msg) } }
const cerca = (a, b, tol = 0.01) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b))

const HOY = '2026-12-06'
const p = { peso: 20, hectareas: 10, desemp: 1, estado: 'verde' }
const d = { dias_ciclo: 60, larva: 2000000, pl: 1.5, cons14_lb: 14000, alim_lb: 60000, alim_costo: 30000, precio_saco_ult: 30,
  g_ini: 14, dias_ini: 46, hadia_real: 50, hadia_mes: '10/2026', g_hoy: 21, g7: 24, g14: 27, g21: 30 }

// Biomasa = la misma de Estimación (consumo, ventana 14 plana)
const b = biomasaHoy(p, d, 'LANGISA', HOY)
const ref = estimar({ area: 10, dias: 60, pl: 1.5, gramajeHoy: 20, consumoAcum: 60000, larva: 2000000, gInicio: 14, diasInicio: 46, consumoVentana: 7000, finca: cfgFinca('LANGISA') })
ok(b.fuente === 'consumo' && cerca(b.lb, ref.biomasaConsumo), 'biomasa por consumo igual a Estimación')
ok(biomasaHoy(p, { ...d, bio_validada: 12345, bio_validada_fecha: '2026-12-01' }, 'LANGISA', HOY).lb === 12345, 'validada reciente manda')
ok(biomasaHoy(p, { ...d, bio_validada: 12345, bio_validada_fecha: '2026-11-01' }, 'LANGISA', HOY).fuente === 'consumo', 'validada vieja no manda')
ok(biomasaHoy({ ...p, peso: null }, d, 'LANGISA', HOY) === null, 'sin peso → sin biomasa')

// Peso a N días
ok(pesoHoy(p, d) === 21 && pesoHoy(p, {}) === 20, 'peso de hoy = proyectado desde el muestreo')
ok(pesoEn(p, d, 14) === 27 && pesoEn({ ...p, desemp: 0.5 }, d, 14, true) === 24, 'peso a 14 días normal y a su ritmo (desde hoy)')
ok(Math.abs(pesoEn({ ...p, desemp: 0.1 }, d, 14, true) - (21 + 6 * 0.3)) < 1e-9, 'ritmo propio acotado a 0,3')
ok(aHoy(1000, 20, 20) === 1000 && aHoy(1000, 20, 21) > 1000, 'biomasa llevada a hoy')

// Esperar: costos
const e = esperar({ p, d, bio: 10000, n: 14, precioOpts: {}, haDia: 50 })
ok(e.operativo === 50 * 10 * 14, 'costo operativo = ha·día × ha × días')
ok(cerca(e.alimento, Math.max(0, e.bioN - 10000) * 1.5 / 55 * 30), 'alimento extra = biomasa ganada × FCA 1,5 al precio del saco')
ok(cerca(e.neto, e.ingN - e.ingHoy - e.alimento - e.operativo), 'neto = ingreso extra − costos')

// Plata completa
const pl = plataPiscina({ p, d, nombreFinca: 'LANGISA', precioOpts: {}, hoy: HOY })
ok(pl.haDia === 50 && pl.riesgo === 0 && pl.propio === null, 'en ritmo: sin riesgo, ha·día del Cuadro')
ok(cerca(pl.costo, 3 * 2000000 / 1000 + 30000 + 50 * 10 * 60), 'costo acumulado = larva + alimento FIFO + ha·día × ha × días')
const lenta = plataPiscina({ p: { ...p, desemp: 0.6, estado: 'rojo' }, d, nombreFinca: 'LANGISA', precioOpts: {}, hoy: HOY })
ok(lenta.riesgo > 0 && lenta.propio, 'lenta: margen en riesgo > 0')
const chica = plataPiscina({ p: { ...p, peso: 7, desemp: 0.5, estado: 'rojo' }, d: { ...d, g_hoy: 7.5, g7: 11, g14: 14.5, g21: 18.5 }, nombreFinca: 'LANGISA', precioOpts: {}, hoy: HOY })
ok(Math.abs(chica.riesgo - 14 * 0.5 * 50 * 10) < 1e-6, 'chica (<15 g): riesgo = días de atraso × ha·día × ha')
ok(plataPiscina({ p, d: { ...d, hadia_real: null }, nombreFinca: 'LANGISA', precioOpts: {}, hoy: HOY }).haDia === 60, 'sin Cuadro → ha·día de respaldo de la finca')

// Mejor ventana y frase
ok(frasePlata({ gHoy: 10, ventanas: { 14: { neto: -5 } } }) === null, 'piscina chica: no sugiere cosechar')
ok(frasePlata({ gHoy: 17, ventanas: { 14: { neto: -5 } } }) === null, 'menos de 20 g: no recomienda cosechar')
const fake = { gHoy: 25, ventanas: { 7: { neto: -100 }, 14: { neto: -500 }, 21: { neto: -900 } }, propio: null }
ok(mejorVentana(fake).n === 0 && frasePlata(fake).includes('te cuesta ~$500'), 'cosechar ya: esperar 14 cuesta')
ok(mejorVentana({ ventanas: { 7: { neto: 300 }, 14: { neto: 800 }, 21: { neto: 600 } } }).n === 14, 'mejor ventana = mayor neto')

if (fallos) { console.error(`\n${fallos} prueba(s) fallaron`); process.exit(1) }
console.log('\nPlata del Centro de Control: todas las pruebas pasan')
