import assert from 'node:assert/strict'
import { claveRubro, etiquetasRubros, armarDatos, resumirPeriodo, valorSubgrupo } from './cuadroDashboard.js'

// nombres repetidos por escritura
assert.equal(claveRubro('Servicio de cuadrilla pesca y  estibas'), claveRubro('Servicio de cuadrilla estibas y pescas'))
assert.notEqual(claveRubro('Servicio de cuadrilla pescas'), claveRubro('Servicio de cuadrilla estibas y pescas'))
assert.equal(claveRubro('Gastos médicos planta'), claveRubro('Gastos medicos planta'))
assert.equal(claveRubro('Inventarior inicial'), claveRubro('Inventario inicial'))
assert.equal(claveRubro('Mejoras · transporte', 'Mejoras'), claveRubro('Transporte', 'Mejoras'))
assert.notEqual(claveRubro('Inventario inicial'), claveRubro('Inventario inicial diesel'))
assert.deepEqual(Object.values(etiquetasRubros(['Gastos medicos planta', 'Gastos médicos planta'])), ['Gastos médicos planta'])
assert.deepEqual(Object.values(etiquetasRubros(['Inventarior inicial', 'Inventario inicial'])), ['Inventario inicial'])

const cm = (id, finca_id, mes, ha, ht) => ({ id, finca_id, mes, hectareas: ha, dias: 10, hadia_total: ht, hadia_real: ht / 2 })
const v = (cuadro_mes_id, rubro_id, nombre, valor) => ({ cuadro_mes_id, rubro_id, valor, rubro: { grupo: 'INDIRECTOS', nombre } })
const datos = armarDatos(
  [cm(1, 'a', 1, 10, 40), cm(2, 'a', 2, 10, 60), cm(3, 'b', 1, 30, 20)],
  [v(1, 'r1', 'Transporte', 100), v(2, 'r1', 'Transporte', 300), v(3, 'r1', 'Transporte', 500),
    v(1, 'r2', 'Gastos medicos planta', 10), v(1, 'r3', 'Gastos médicos planta', 5), v(1, 'r4', 'Muellaje', 999)],
  new Set(['a:r4']), () => 'Indirectos')

assert.deepEqual(datos.meses, [1, 2])
assert.equal(datos.porFinca.a[1].sub.INDIRECTOS['Gastos médicos planta'], 15)
assert.equal(datos.porFinca.a[1].sub.INDIRECTOS.Muellaje, undefined) // "solo se ve" no suma

// promedio de los meses elegidos; la finca sin un mes promedia solo lo que tiene
const r = resumirPeriodo(datos, ['a', 'b'], [1, 2])
assert.deepEqual(r.porFinca.map(f => [f.id, f.total, f.n]), [['a', 50, 2], ['b', 20, 1]])
assert.equal(r.sub.INDIRECTOS.Transporte, 200 + 500)
assert.equal(resumirPeriodo(datos, ['a'], [2]).porFinca[0].total, 60)

// subgrupo sumando fincas
assert.equal(valorSubgrupo(datos, ['a', 'b'], 1, 'INDIRECTOS', 'Transporte', 'total'), 600)
assert.equal(valorSubgrupo(datos, ['a', 'b'], 1, 'INDIRECTOS', 'Transporte', 'hectarea'), 15)
assert.equal(valorSubgrupo(datos, ['a', 'b'], 1, 'INDIRECTOS', 'Transporte', 'hadia'), 1.5)
assert.equal(valorSubgrupo(datos, ['b'], 2, 'INDIRECTOS', 'Transporte', 'total'), null)

console.log('cuadroDashboard: ok')
