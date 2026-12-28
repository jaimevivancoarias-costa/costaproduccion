// Pruebas del Resumen de producción: filtros, chips, fila y orden.
import { aplicarFiltros, chipsDe, filaPiscina, ordenar, pesoSiembra, mesDe, sumaPorCiclo, nivelTolva, larvaViva, crecimientosPorCiclo } from './ccResumen.js'

let fallos = 0
const ok = (cond, msg) => { if (cond) console.log('✓', msg); else { fallos++; console.error('✗', msg) } }

const ps = [
  { ciclo_id: 'a', finca_id: 'F1', dias: 20, peso: 8, peso_entrada: 1.2, entrada: '2026-11-10' },
  { ciclo_id: 'b', finca_id: 'F1', dias: 45, peso: 15, peso_entrada: 200, entrada: '2026-10-20' },
  { ciclo_id: 'c', finca_id: 'F2', dias: 60, peso: 25, peso_entrada: 2, ancla_muestreo: true, entrada: '2026-10-05' },
  { ciclo_id: 'd', finca_id: 'F2', dias: 35, peso: null, peso_entrada: 3, entrada: '2026-11-01' },
]
const x = { a: { producto: 'AQ 0.8', zona: 'puna' }, b: { producto: 'Max Ext 2.0', zona: 'puna' }, c: { producto: 'Max Ext 2.0', zona: 'jambeli' } }
const ids = r => r.map(p => p.ciclo_id).join('')

ok(ids(aplicarFiltros(ps, {})) === 'abcd', 'sin filtros → todas')
ok(ids(aplicarFiltros(ps, { diasDesde: '30', diasHasta: '60' })) === 'bcd', 'días 30–60 (se escriben)')
ok(ids(aplicarFiltros(ps, { gDesde: '10' })) === 'bc', 'gramaje solo desde; sin peso queda fuera')
ok(ids(aplicarFiltros(ps, { gHasta: '15' })) === 'ab', 'gramaje solo hasta')
ok(ids(aplicarFiltros(ps, { siembraHasta: '2' })) === 'a', 'peso de siembra: ignora larvas/gramo y anclas')
ok(ids(aplicarFiltros(ps, { mes: '2026-11' })) === 'ad', 'mes de entrada')
ok(ids(aplicarFiltros(ps, { alimento: 'Max Ext 2.0' }, x)) === 'bc', 'alimento')
ok(ids(aplicarFiltros(ps, { zona: 'puna' }, x)) === 'ab', 'zona')
ok(ids(aplicarFiltros(ps, { finca: 'F2', diasDesde: '40' }, x)) === 'c', 'finca + días combinados')
ok(pesoSiembra(ps[1]) === null && mesDe('2026-11-10') === '2026-11', 'helpers')

const ch = chipsDe({ diasDesde: '30', diasHasta: '60', gDesde: '10', zona: 'puna', finca: 'F1' }, { finca: { F1: 'Langisa' } })
ok(ch.map(c => c.txt).join(' | ') === 'Días 30–60 | Gramaje desde 10 g | Puná | Langisa', 'chips legibles')

// Fila
const p = { finca: 'LANGISA', dias: 58, peso: 18.17, hectareas: 12.8, crec_sem: 2.65, teorico: 27.74, teorico_dif: -9.57, densidad_ini: 264149 }
const d = { dias_ciclo: 58, larva: 3381104, pl: 0.6, cons14_lb: 36300, alim_lb: 104940, g_ini: 11.68, dias_ini: 43 }
const f = filaPiscina({ p, d, x: { cons7_lb: 18150, producto: 'Max Ext 2.0', tolvas: 24, raleo_lb: 1000 }, pl: { bio: 78000 } })
ok(Math.abs(f.lbHa - 78000 / 12.8) < 1e-6 && Math.abs(f.lbHaRaleo - 79000 / 12.8) < 1e-6, 'lb/ha y lb/ha con raleo')
ok(Math.abs(f.fca - 104940 / 79000) < 1e-9, 'FCA = alimento ÷ (biomasa + raleos)')
ok(f.bio90 === 70200 && f.bio80 === 62400, 'biomasa al 90 y 80%')
ok(Math.abs(f.densM2 - 26.4149) < 1e-9 && Math.abs(f.lbTolva - 18150 / 7 / 24) < 1e-9, 'densidad por m² y lb por tolva')
ok(f.debe && f.debe.min < f.debe.med && f.debe.med < f.debe.max, 'debe comer: mín < medio < máx')
ok(Math.abs(f.fca90 - 104940 / (78000 * 0.9 + 1000)) < 1e-9 && f.fca80 > f.fca90, 'FCA al 90 y 80%')
ok(filaPiscina({ p, d, x: null, pl: null }).bio === null, 'sin plata → sin biomasa')
ok(Math.abs(f.lbHaDia - 18150 / 12.8 / 7) < 1e-9, 'lb/ha/día = semana ÷ ha ÷ 7')
const ft = filaPiscina({ p, d, x: { cons14h_lb: 36300, tolvas: 24 }, pl: { bio: 78000 } })
ok(ft.bioT > 0 && ft.bioT !== 78000 && Math.abs(ft.bioTolva - ft.bioT / 24) < 1e-9 && Math.abs(ft.bioTolva80 - ft.bioT * 0.8 / 24) < 1e-9, 'por tolva: siempre con la de 14 días, no la guardada')
ok(filaPiscina({ p, d, x: { tolvas: 24 }, pl: { bio: 78000 } }).bioTolva === null, 'sin lectura de los 14 días → sin biomasa por tolva')
ok(filaPiscina({ p, d, x: { cons7_lb: null, tolvas: 24 }, pl: null }).lbHaDia === null, 'sin lectura de la semana → sin lb/ha/día')
ok(sumaPorCiclo([{ ciclo_id: 'a', libras: '5' }, { ciclo_id: 'a', libras: 7 }, { ciclo_id: 'b', libras: 1 }]).a === 12, 'suma por ciclo')

const o = ordenar([{ p: { piscina: 'P10' }, f: { peso: null } }, { p: { piscina: 'P2' }, f: { peso: 20 } }, { p: { piscina: 'P1' }, f: { peso: 10 } }], 'peso')
ok(o.map(r => r.p.piscina).join(',') === 'P1,P2,P10', 'ordenar: vacíos al final')
ok(ordenar([{ p: { piscina: 'P10' }, f: {} }, { p: { piscina: 'P2' }, f: {} }], 'piscina').map(r => r.p.piscina).join(',') === 'P2,P10', 'ordenar texto con números')

ok([9900, 9960, 11940, 11960, 15000].map(nivelTolva).join(',') === 'verde,amarillo,amarillo,rojo,rojo', 'semáforo por tolva: 10.000 amarillo, 12.000 rojo')

ok(Math.abs(f.lbHa90 - 78000 * 0.9 / 12.8) < 1e-9 && Math.abs(f.lbHaRaleo80 - (78000 * 0.8 + 1000) / 12.8) < 1e-9, 'lb/ha al 90 y 80%, el raleo se suma completo')

const sal = [{ tipo: 'transferencia', fecha: '2026-12-09', cantidad: 1330030 }, { tipo: 'raleo', fecha: '2026-12-01', cantidad: 0 }]
ok(larvaViva(2557750, sal, '2026-12-06') === 2557750, 'sin peso posterior a la transferencia no se descuenta')
ok(larvaViva(2557750, sal, '2026-12-13') === 1227720, 'con peso posterior se descuenta lo que salió')
ok(larvaViva(2557750, sal, null) === 2557750 && larvaViva(1000, [{ tipo: 'transferencia', fecha: '2026-12-01', cantidad: 5000 }], '2026-12-06') === 1000, 'sin peso o salida imposible: queda el total')

const mu = (fecha, peso) => ({ ciclo_id: 'c1', piscina_id: 'p1', fecha, peso_gramos: peso })
const cr = crecimientosPorCiclo([mu('2026-11-22', 10), mu('2026-11-29', 13), mu('2026-12-06', 17), mu('2026-12-09', 18.5), mu('2026-12-13', 20)],
  [{ ciclo_id: 'c1', piscina_id: 'p1', entrada: '2026-11-01', peso_entrada: 0.5, ancla_muestreo: false }]).c1
ok(Math.abs(cr.ultSem - 3) < 1e-9 && Math.abs(cr.isp2 - 3.5) < 1e-9 && Math.abs(cr.isp - 10 / 3) < 1e-9, 'ISP: última semana, 2 últimas y promedio, solo con domingos')
ok(Math.abs(cr.diario - 19.5 / 42) < 1e-9, 'crecimiento diario = (último peso − peso de entrada) ÷ días')
ok(crecimientosPorCiclo([mu('2026-12-09', 18)], [{ ciclo_id: 'c1', piscina_id: 'p1', entrada: '2026-11-01' }]).c1.isp == null, 'sin dos domingos no hay ISP')

import { puntosSemanales, lineaTiempo } from './ccSerie.js'
const pt = puntosSemanales(
  [mu('2026-11-22', 10), mu('2026-11-29', 13), mu('2026-12-06', 17)],
  [{ piscina_id: 'p1', fecha: '2026-11-29', peso_teorico: 12 }],
  [{ ciclo_id: 'c1', piscina_id: 'p1', finca_id: 'F', entrada: '2026-11-01', peso_entrada: 0.5, ancla_muestreo: false }])
ok(pt.length === 3 && pt[1].crec === 3 && pt[1].teo === 12 && pt[1].difteo === 1 && pt[2].isp === 3.5, 'serie semanal: crecimiento, teórico, diferencia e ISP acumulado')
ok(pt[0].sem === 3 && lineaTiempo(pt, ['c1'], 'peso', 'sem').length === 3 && lineaTiempo(pt, ['otro'], 'peso', 'fecha').length === 0, 'línea de tiempo por semana de cultivo y por piscinas elegidas')

if (fallos) { console.error(`\n${fallos} prueba(s) fallaron`); process.exit(1) }
console.log('\nResumen de producción: todas las pruebas pasan')
