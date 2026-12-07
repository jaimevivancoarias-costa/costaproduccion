import assert from 'node:assert/strict'
import { traerTodo } from './traerTodo.js'

// Base de mentira que entrega como máximo 1.000 filas por respuesta.
function base(total, fallaDesde = Infinity) {
  const filas = Array.from({ length: total }, (_, i) => i)
  const pedidos = []
  const consulta = () => ({
    range: async (a, b) => {
      pedidos.push(a)
      return a >= fallaDesde ? { data: null, error: { message: 'x' } }
        : { data: filas.slice(a, Math.min(b + 1, a + 1000)), error: null }
    },
  })
  return { consulta, pedidos, filas }
}

for (const [total, consultas] of [[0, 1], [797, 1], [999, 1], [1000, 2], [1001, 2], [3407, 4]]) {
  const b = base(total)
  const r = await traerTodo(b.consulta)
  assert.deepEqual(r.data, b.filas)
  assert.equal(b.pedidos.length, consultas)
}

const r = await traerTodo(base(2500, 2000).consulta)
assert.equal(r.data, null)
assert.ok(r.error)

console.log('traerTodo: ok')
