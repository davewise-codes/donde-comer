// Herramientas de precios: las cartas de los sitios (la actual y las de años anteriores) y medianas por plato, zona y año.
// Leen los JSON de data/precios/ (ver DECISIONES.md) a través de `leerJSON(ruta)`, que da el disco en local y los
// ficheros publicados en el Worker. Son precios públicos de terceros: siempre con su fecha y su enlace.
import { slug } from './nucleo.mjs';

export function crearPrecios(leerJSON, activos) {
  const cache = new Map();
  const json = async (ruta) => { if (!cache.has(ruta)) cache.set(ruta, await leerJSON(`precios/${ruta}`).catch(() => null)); return cache.get(ruta); };
  const trozo = (nombre) => (slug(nombre) || '_').slice(0, 2);
  const nombreSitio = (id) => { const r = activos().find((x) => x.id === id); return r ? { id, nombre: r.nombre, lista: r.zona, localidad: r.localidad || undefined } : { id }; };
  const AVISO = 'Precios de las cartas publicadas por cada restaurante (su web o copias de Internet Archive), con la fecha en que se vieron. Pueden haber cambiado: cítalos siempre con su fecha.';

  // Nombres comunes que encajan con un texto: primero los exactos, luego los que lo contienen, por nº de sitios.
  async function encajan(texto, max = 8) {
    const q = slug(texto), lista = (await json('nombres.json')) ?? [];
    return lista.filter(([n]) => slug(n).includes(q)).sort((a, b) => (slug(b[0]) === q) - (slug(a[0]) === q) || b[2] - a[2]).slice(0, max);
  }
  async function resumenDe(nombre) { return (await json(`resumen/${trozo(nombre)}.json`))?.[nombre]; }

  return {
    precios_de_sitio: {
      description: 'La carta con precios de un restaurante de la selección: precio orientativo por persona, menú del día o degustación, y sus platos, vinos y bebidas con precio. Con historico=true, cómo han cambiado los precios por año.',
      inputSchema: { type: 'object', properties: {
        id: { type: 'string', description: 'Id del sitio (de buscar_sitios).' },
        texto: { type: 'string', description: 'Filtra líneas de la carta: "vino", "chuletón", "postre"…' },
        historico: { type: 'boolean', description: 'Devuelve, por plato, el precio en cada año con carta.' },
        max: { type: 'number', description: 'Máximo de líneas (por defecto 60).' },
      }, required: ['id'] },
      async run({ id, texto, historico = false, max = 60 }) {
        const s = await json(`sitio/${id}.json`);
        if (!s) return { ...nombreSitio(id), aviso: 'No hay carta con precios de este sitio.' };
        const q = texto && slug(texto);
        const pasa = (l) => !q || slug(`${l.nombre} ${l.comun} ${l.seccion} ${l.categoria}`).includes(q);
        const actual = s.cartas[0];
        const res = { ...nombreSitio(id), aviso: AVISO, precio_orientativo_por_persona: s.orientativo ? `${s.orientativo[0]}–${s.orientativo[1]} € sin bebida (entrante a medias, principal y postre)` : undefined,
          menu_del_dia: s.menu_dia, menu_degustacion: s.degustacion, anios_con_carta: s.anios,
          carta: { fecha: actual.fecha, origen: actual.origen === 'archivo' ? 'Internet Archive' : 'web del restaurante', url: actual.archivo ?? actual.url,
            lineas: actual.lineas.filter(pasa).slice(0, max).map(({ seccion, nombre, precio, unidad, vino }) => ({ seccion: seccion || undefined, nombre, precio, unidad, vino })) } };
        if (historico) {
          const h = {};
          for (const c of [...s.cartas].reverse()) for (const f of c.fechas) for (const l of c.lineas.filter(pasa)) (h[`${l.comun} (${l.unidad})`] ??= {})[f.slice(0, 4)] = l.precio;
          res.historico = Object.fromEntries(Object.entries(h).filter(([, v]) => Object.keys(v).length > 1).slice(0, max));
        }
        return res;
      },
    },
    buscar_precios: {
      description: 'Busca un plato, vino o bebida en las cartas de todos los sitios de la selección y da la mediana de su precio, por año y por lista (zona). Úsala para "cuánto cuesta…", "cómo ha subido…" o "dónde es más barato…".',
      inputSchema: { type: 'object', properties: {
        texto: { type: 'string', description: 'Plato, vino o bebida: "croquetas", "caña", "menú del día", "tinto ribera del duero".' },
        lista: { type: 'string', description: 'Lista o zona (Madrid, Asturias, Paradas de carretera…). Con lista, también dice en qué sitios y a qué precio.' },
        unidad: { type: 'string', description: 'racion, media, tapa, unidad, kg, copa, botella, persona…' },
      }, required: ['texto'] },
      async run({ texto, lista, unidad }) {
        const nombres = await encajan(texto);
        if (!nombres.length) return { aviso: `No hay "${texto}" en las cartas recogidas.` };
        const zonas = lista ? [...new Set(activos().map((r) => r.zona))].filter((z) => slug(z) === slug(lista) || slug(z).includes(slug(lista))) : [];
        const zona = zonas[0];
        const resultados = [];
        for (const [nombre, categoria, sitios] of nombres) {
          const r = await resumenDe(nombre); if (!r) continue;
          for (const [u, porZona] of Object.entries(r.u)) {
            if (unidad && u !== unidad) continue;
            const serie = (z) => Object.fromEntries(Object.entries(porZona[z] ?? {}).sort().map(([a, [n, m, p25, p75]]) => [a, { sitios: n, mediana: m, p25, p75 }]));
            const item = { nombre, categoria, unidad: u, sitios_con_carta: sitios, por_anio: serie(zona ?? '*') };
            // Las medianas por año mezclan sitios distintos cada año; para «cuánto ha subido», esta: la de los mismos sitios.
            if (r.s?.[u]) { const [pct, n, a0, a1] = r.s[u]; item.subida_en_los_mismos_sitios = { porcentaje_anual: pct, sitios: n, desde: a0, hasta: a1 }; }
            if (!zona) item.por_lista_ultimo_anio = Object.fromEntries(Object.entries(porZona).filter(([z]) => z !== '*').map(([z, a]) => { const k = Object.keys(a).sort().pop(); return [z, { anio: k, sitios: a[k][0], mediana: a[k][1] }]; }));
            else {
              const d = (await json(`zona/${slug(zona)}.json`))?.[nombre] ?? [];
              item.donde = d.filter((x) => x[3] === u).sort((a, b) => a[2] - b[2]).slice(0, 15).map(([id, anio, precio]) => ({ ...nombreSitio(id), precio, anio }));
            }
            if (Object.keys(item.por_anio).length || item.donde?.length) resultados.push(item);
          }
        }
        return { aviso: AVISO, lista: zona, resultados: resultados.slice(0, 10), otros_nombres: nombres.length > 1 ? nombres.map((n) => n[0]) : undefined };
      },
    },
  };
}
