// Pruebas de las reglas del Centro de Control (acciones, resumen por finca, FCA).
import { accionDe, resumenFinca, accionPrincipal, fraseDia, bandeja, fcaPorFinca, mediana } from './centroControl.js'

let fallos = 0
const ok = (cond, msg) => { if (cond) console.log('✓', msg); else { fallos++; console.error('✗', msg) } }

// Acciones
ok(accionDe({ estado: 'verde', peso: 27 }) === 'cosechar', 'verde a 27 g → cosechar pronto')
ok(accionDe({ estado: 'rojo', peso: 15 }) === 'revisar', 'rojo a 15 g → revisar')
ok(accionDe({ estado: 'amarillo', motivo: 'Se está frenando', peso: 12 }) === 'frenando', 'frenándose → frenando')
ok(accionDe({ estado: 'amarillo', motivo: 'Recuperándose', peso: 12 }) === null, 'recuperándose → sin acción')
ok(accionDe({ estado: 'gris', motivo: 'Sin peso hace 12 días', peso: 20 }) === 'muestrear', 'sin peso reciente → muestrear')
ok(accionDe({ estado: 'gris', motivo: 'Lotes mezclados (entró larva nueva el 18/11)' }) === 'datos', 'lotes mezclados → corregir datos')
ok(accionDe({ estado: 'gris', motivo: 'Recién entró' }) === null, 'recién entró → sin acción')
ok(accionDe({ estado: 'gris', motivo: 'Sin peso hace 14 días', peso: 28 }) === 'muestrear', 'gris pesado: primero muestrear, no cosechar a ciegas')

// Mediana
ok(mediana([1, 3, 2]) === 2 && mediana([1, 2, 3, 4]) === 2.5 && mediana([]) === null, 'mediana')

// Resumen por finca
const ps = [
  { estado: 'verde', desemp: 1.1, peso: 20 },
  { estado: 'verde', desemp: 0.9, peso: 27 },
  { estado: 'rojo', desemp: 0.6, peso: 15 },
  { estado: 'gris', motivo: 'Recién entró' },
  { estado: 'gris', motivo: 'Sin peso hace 11 días', desemp: 2 },
]
const r = resumenFinca(ps)
ok(r.total === 5 && r.enRitmo === 2, 'total y en ritmo')
ok(r.desempMed === 0.9, 'desempeño mediano solo de evaluables (gris fuera)')
ok(Math.abs(r.cobertura - 3 / 4) < 1e-9, 'cobertura excluye recién entradas (3 de 4)')
ok(accionPrincipal(r.acciones).tipo === 'cosechar', 'acción principal: cosechar primero')
ok(accionPrincipal({}).txt === 'Al día', 'sin acciones → Al día')

// Frase y bandeja
const f = fraseDia([...ps, { estado: 'amarillo', tendencia: 'empeora', peso: 10 }])
ok(f.cosechar === 1 && f.sinDatos === 1 && f.atrasadas === 1 && f.empeorando === 1, 'frase del día')
const b = bandeja([
  { estado: 'gris', motivo: 'Sin muestreo' },
  { estado: 'rojo', peso: 10, desv_pct: -0.25 },
  { estado: 'rojo', peso: 12, desv_pct: -0.40 },
  { estado: 'verde', peso: 26 },
  { estado: 'verde', peso: 29 },
])
ok(b.map(x => x.a).join(',') === 'cosechar,cosechar,revisar,revisar,datos', 'bandeja ordenada por urgencia')
ok(b[0].p.peso === 29 && b[2].p.desv_pct === -0.40, 'cosechar: más pesada primero; revisar: más atrasada primero')

// FCA ponderado por finca, sin raros
const fca = fcaPorFinca([
  { finca_id: 'A', tipo: 'real', alimento_lb: 150, cosecha_lb: 100, raleo_lb: 0, salida_lb: 0, entrada_lb: 0 },
  { finca_id: 'A', tipo: 'real', alimento_lb: 300, cosecha_lb: 250, raleo_lb: 0, salida_lb: 0, entrada_lb: 50 },
  { finca_id: 'A', tipo: 'raro', alimento_lb: 9999, cosecha_lb: 1 },
])
ok(Math.abs(fca.A.fca - 450 / 300) < 1e-9 && fca.A.n === 2, 'FCA = Σalimento ÷ Σbiomasa producida, sin raros')

if (fallos) { console.error(`\n${fallos} prueba(s) fallaron`); process.exit(1) }
console.log('\nCentro de Control: todas las pruebas pasan')
