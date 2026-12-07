// La base entrega un máximo de filas por consulta (1.000 por defecto en Supabase)
// y corta el resto sin avisar. Esto trae todas. Si la primera respuesta no viene
// llena no se pide nada más: cuesta lo mismo que una consulta normal.
//
// consulta() debe devolver una consulta nueva con un orden fijo, para que las
// partes no se pisen.
export const TOPE = 1000

export async function traerTodo(consulta) {
  const data = []
  for (let desde = 0; ; desde += TOPE) {
    const r = await consulta().range(desde, desde + TOPE - 1)
    // si una parte falla no se devuelve un resultado a medias
    if (r.error) return { data: null, error: r.error }
    data.push(...r.data)
    if (r.data.length < TOPE) return { data, error: null }
  }
}
