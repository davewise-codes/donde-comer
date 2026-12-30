// Cloudflare Worker: sirve la web, sus datos y el servidor MCP por HTTP.
//
//   /                Web (ficheros estáticos).
//   /data/…          Los datos. Se leen de Cloudflare KV, que es donde se guardan los cambios de Pablo.
//   /mcp             MCP público, solo consulta. Cualquiera puede conectar su asistente (ChatGPT, Claude…).
//   /admin/<clave>   MCP de administración, para Pablo: las mismas herramientas que `node mcp/servidor.mjs --admin`.
//                    Cada cambio se guarda en KV al momento, con copia de la versión anterior para poder deshacerlo.
//
// KV es la fuente de verdad de los datos publicados. Los ficheros de data/ del repositorio son una copia:
// scripts/datos.sh bajar | subir los sincroniza. Si KV está vacío, se rellena con los ficheros publicados.
// Secreto del Worker: ADMIN_CLAVE (la parte secreta de la dirección), con `npx wrangler secret put ADMIN_CLAVE`.
import { responder } from './mcp/nucleo.mjs';
import { crearHerramientas } from './mcp/herramientas.mjs';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version' };
const FICHEROS = ['restaurantes.csv', 'etiquetas.csv', 'fuentes.csv', 'voz.md'];
const VERSIONES = 30;   // copias anteriores que se guardan (cada una, ~5 MB; el plan gratuito de KV admite 1 GB)
const TIPOS = { csv: 'text/csv; charset=utf-8', md: 'text/markdown; charset=utf-8' };

// ---------- Datos en KV ----------
async function leerFichero(env, url, f) {
  let t = await env.DATOS.get(`datos:${f}`);
  if (t == null) {   // primera vez: se toma lo publicado con la web
    t = await (await env.ASSETS.fetch(new URL(`/data/${f}`, url))).text();
    await env.DATOS.put(`datos:${f}`, t);
  }
  return t;
}
const leerDatos = async (env, url) => Object.fromEntries(await Promise.all(FICHEROS.map(async (f) => [f, await leerFichero(env, url, f)])));

async function guardarDatos(env, anteriores, cambios, motivo) {
  const marca = new Date().toISOString();
  // Copia de lo que había, para poder deshacer. Una entrada por cambio, con todos los ficheros que se tocan.
  await env.DATOS.put(`version:${marca}`, JSON.stringify({ motivo, ficheros: Object.fromEntries(Object.keys(cambios).map((f) => [f, anteriores[f]])) }));
  await Promise.all(Object.entries(cambios).map(([f, t]) => env.DATOS.put(`datos:${f}`, t)));
  await env.DATOS.put('ultimo-cambio', marca);
  const { keys } = await env.DATOS.list({ prefix: 'version:' });   // en orden de fecha: las más antiguas primero
  await Promise.all(keys.slice(0, Math.max(0, keys.length - VERSIONES)).map((k) => env.DATOS.delete(k.name)));
}

// Herramienta que solo existe en el Worker: deshacer el último cambio guardado desde el asistente.
const deshacer = (env) => ({
  description: 'Deshace el último cambio guardado en el mapa (o los n últimos) y dice cuál era. Úsala solo si Pablo lo pide.',
  inputSchema: { type: 'object', properties: { n: { type: 'number', description: 'Cuántos cambios deshacer (por defecto 1).' } } },
  async run({ n = 1 }) {
    const { keys } = await env.DATOS.list({ prefix: 'version:' });
    const ultimas = keys.slice(-n).reverse();
    if (!ultimas.length) throw new Error('No hay cambios guardados que deshacer.');
    const deshechos = [];
    for (const k of ultimas) {
      const v = JSON.parse(await env.DATOS.get(k.name));
      await Promise.all(Object.entries(v.ficheros).map(([f, t]) => env.DATOS.put(`datos:${f}`, t)));
      await env.DATOS.delete(k.name);
      deshechos.push({ fecha: k.name.slice('version:'.length), motivo: v.motivo });
    }
    await env.DATOS.put('ultimo-cambio', new Date().toISOString());
    return { deshechos };
  },
});

// Precios (data/precios/*.json): ficheros estáticos que solo cambian al desplegar; se guardan en memoria por instancia.
const jsons = new Map();
const leerJSON = (env, url) => async (ruta) => {
  if (!jsons.has(ruta)) jsons.set(ruta, env.ASSETS.fetch(new URL(`/data/${ruta}`, url)).then((r) => (r.ok ? r.json() : null)));
  const v = await jsons.get(ruta); if (v == null) throw new Error(`Sin datos: ${ruta}`); return v;
};

// El MCP público analiza los CSV una vez por instancia y solo los vuelve a leer si ha habido cambios.
let publico = { marca: null, textos: null };
async function almacenPublico(env, url) {
  const marca = (await env.DATOS.get('ultimo-cambio')) ?? 'inicial';
  if (publico.marca !== marca) publico = { marca, textos: await leerDatos(env, url) };
  return { leer: (f) => publico.textos[f], escribir: () => { throw new Error('El servidor público es de solo consulta.'); }, leerJSON: leerJSON(env, url) };
}

// Compara la clave sin revelar por el tiempo de respuesta cuántos caracteres acierta.
async function claveValida(dada, buena) {
  if (!buena || !dada) return false;
  const [a, b] = await Promise.all([dada, buena].map((x) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(x))));
  return crypto.subtle.timingSafeEqual(a, b);
}

const json = (cuerpo, estado = 200) => Response.json(cuerpo, { status: estado, headers: CORS });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);

    // Datos para la web: desde KV, para que los cambios de Pablo se vean sin volver a publicar.
    const f = url.pathname.match(/^\/data\/([\w.-]+)$/)?.[1];
    if (f) {
      if (!FICHEROS.includes(f)) return env.ASSETS.fetch(req);
      const t = await leerFichero(env, url, f);
      return new Response(t, { headers: { 'Content-Type': TIPOS[f.split('.').pop()], 'Cache-Control': 'public, max-age=60' } });
    }

    const admin = url.pathname.startsWith('/admin/');
    if (url.pathname !== '/mcp' && !admin) return env.ASSETS.fetch(req);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (admin && !(await claveValida(url.pathname.slice('/admin/'.length), env.ADMIN_CLAVE))) return new Response('No encontrado', { status: 404 });
    if (req.method !== 'POST') return new Response('Servidor MCP de «Dónde comer». Añade esta dirección como conector en tu asistente.', { status: 405, headers: { ...CORS, Allow: 'POST' } });

    let cuerpo;
    try { cuerpo = await req.json(); } catch { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON no válido' } }, 400); }
    const mensajes = [].concat(cuerpo);
    const respuestas = [];

    if (!admin) {
      const ctx = crearHerramientas(await almacenPublico(env, url));
      for (const m of mensajes) respuestas.push(await responder(m, ctx));
    } else {
      // Se atienden en orden y cada herramienta que escribe se guarda antes de pasar a la siguiente.
      const usaDatos = mensajes.some((m) => m.method === 'tools/call');
      let textos = usaDatos ? await leerDatos(env, url) : {};
      for (const m of mensajes) {
        const cambios = {};
        const almacen = {
          leer: (x) => { if (!(x in textos)) throw new Error(`No se puede leer ${x}`); return cambios[x] ?? textos[x]; },
          escribir: (x, t) => { cambios[x] = t; },
          leerJSON: leerJSON(env, url),
        };
        const ctx = crearHerramientas(almacen, { admin: true });
        ctx.herramientas = { ...ctx.herramientas, deshacer: deshacer(env) };
        let r = await responder(m, ctx);
        if (Object.keys(cambios).length && !r?.result?.isError) {
          try {
            const a = m.params?.arguments ?? {};
            await guardarDatos(env, textos, cambios, [m.params?.name, a.id ?? a.nombre].filter(Boolean).join(' '));
            textos = { ...textos, ...cambios };
          } catch (e) {
            r = { ...r, result: { isError: true, content: [{ type: 'text', text: `No se ha podido guardar el cambio (${e.message}). No se ha cambiado nada; vuelve a intentarlo.` }] } };
          }
        }
        respuestas.push(r);
      }
    }
    const salida = respuestas.filter(Boolean);
    if (!salida.length) return new Response(null, { status: 202, headers: CORS });
    return json(Array.isArray(cuerpo) ? salida : salida[0]);
  },
};
