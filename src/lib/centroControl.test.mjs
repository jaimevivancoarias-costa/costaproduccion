// Pruebas de las reglas del Centro de Control (acciones, resumen por finca, FCA).
import { accionDe, resumenFinca, accionPrincipal, fraseDia, bandeja, fcaPorFinca, mediana,
  columnaDias, alertasDensidad, pesoEntradaTipico, ventana, diasAMeta, mensajePiscina, ritmoPropio } from './centroControl.js'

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
ok(Math.abs(fca.A.fca - 450 / 350) < 1e-9 && fca.A.n === 2, 'FCA = Σalimento ÷ Σlibras, sin restar entrada, sin raros')

// Pantalla Finca
ok([0, 30, 31, 45, 46, 60, 61].map(columnaDias).join('') === '0011223', 'columnas por días de engorde')
const al = alertasDensidad([{ ciclo_id: 'a', densidad_ini: 100 }, { ciclo_id: 'b', densidad_ini: 100 }, { ciclo_id: 'c', densidad_ini: 140 }, { ciclo_id: 'd', densidad_ini: 60 }])
ok(!al.a && al.c && al.d && Object.keys(al).length === 2, 'densidad fuera de ±30% de la mediana')
ok(pesoEntradaTipico([{ peso_entrada: 2 }, { peso_entrada: 200 }, { peso_entrada: 1, ancla_muestreo: true }]) === 2, 'peso de entrada típico ignora larvas/gramo y anclas')
ok(pesoEntradaTipico([]) === 1.5, 'sin datos → 1,5 g')

// Pantalla Piscina
const proy = Array.from({ length: 36 }, (_, i) => ({ lo: 20 + i * 0.3, med: 20 + i * 0.5, hi: 20 + i * 0.7 }))
ok(ventana(proy, 7).med === 23.5 && ventana(proy, 99) === null, 'ventana a N días')
const dm = diasAMeta(proy)
ok(dm.med === 20 && dm.rapido === 15 && dm.lento === 34, 'días a 30 g: normal, rápido y lento')
ok(mensajePiscina({ estado: 'verde', peso: 27 }, proy).includes('lista para cosechar'), 'mensaje: lista para cosechar')
ok(mensajePiscina({ estado: 'amarillo', peso: 20 }, proy).includes('~20 días (entre 15 y 34)'), 'mensaje: días a la meta con rango')
ok(mensajePiscina({ estado: 'gris', motivo: 'Sin peso hace 12 días' }, proy).includes('muestrear'), 'mensaje: sin peso → muestrear')
ok(mensajePiscina({ estado: 'rojo', peso: 10 }, proy.map(r => ({ lo: 10, med: 10, hi: 10 }))).includes('no llega'), 'mensaje: no llega en 5 semanas')

ok(ritmoPropio(proy, 20, 0.5)[20].med === 25, 'ritmo propio: gana la mitad de lo esperado')
ok(mensajePiscina({ estado: 'rojo', peso: 20, desemp: 0.66 }, proy).startsWith('Crece al 66% de lo normal: a ese ritmo llega a 30 g en ~31 días; a ritmo normal, en ~20'), 'mensaje: manda el ritmo propio si crece lento')
ok(mensajePiscina({ estado: 'rojo', peso: 20, desemp: 0.4 }, proy).includes('no llega'), 'mensaje: ritmo muy lento no llega')

if (fallos) { console.error(`\n${fallos} prueba(s) fallaron`); process.exit(1) }
console.log('\nCentro de Control: todas las pruebas pasan')
