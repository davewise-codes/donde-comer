// Cloudflare Worker: sirve la web (ficheros estáticos) y el servidor MCP por HTTP.
//
//   /mcp             Público, solo consulta. Cualquiera puede conectar su asistente (ChatGPT, Claude…).
//   /admin/<clave>   Administración, para Pablo: las mismas herramientas que `node mcp/servidor.mjs --admin`.
//                    Lee los datos actuales de GitHub y guarda cada cambio como un commit en el repositorio;
//                    la GitHub Action "Publicar" vuelve a desplegar la web con el CSV nuevo (en un minuto o dos).
//
// Secretos del Worker (npx wrangler secret put …): ADMIN_CLAVE (la parte secreta de la dirección) y
// GITHUB_TOKEN (token de GitHub con permiso de escritura solo sobre el contenido de este repositorio).
import { responder } from './mcp/nucleo.mjs';
import { crearHerramientas } from './mcp/herramientas.mjs';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version' };
const FICHEROS = ['restaurantes.csv', 'etiquetas.csv', 'fuentes.csv', 'voz.md'];

// ---------- Datos públicos: los ficheros publicados con la web ----------
let publicos = null;   // se leen una vez por instancia
async function almacenPublico(env, url) {
  if (!publicos) {
    const textos = await Promise.all(FICHEROS.map(async (f) => [f, await (await env.ASSETS.fetch(new URL(`/data/${f}`, url))).text()]));
    publicos = Object.fromEntries(textos);
  }
  return { leer: (f) => publicos[f], escribir: () => { throw new Error('El servidor público es de solo consulta.'); } };
}

// ---------- Datos de administración: GitHub ----------
function github(env) {
  const api = (ruta, opciones = {}) => fetch(`https://api.github.com/repos/${env.REPO}${ruta}`, {
    ...opciones,
    headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, 'User-Agent': 'donde-comer', 'X-GitHub-Api-Version': '2022-11-28',
      Accept: 'application/vnd.github+json', ...opciones.headers },
  }).then(async (r) => {
    if (!r.ok) throw new Error(`GitHub ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return opciones.crudo ? r.text() : r.json();
  });
  return {
    async cargar() {
      const cabeza = (await api(`/git/ref/heads/${env.RAMA}`)).object.sha;
      const textos = await Promise.all(FICHEROS.map(async (f) =>
        [f, await api(`/contents/data/${f}?ref=${cabeza}`, { crudo: true, headers: { Accept: 'application/vnd.github.raw' } })]));
      return { cabeza, textos: Object.fromEntries(textos) };
    },
    // Un commit con todos los ficheros cambiados. Si alguien ha escrito entre medias, falla: se reintenta la petición.
    async guardar(cabeza, cambios, mensaje) {
      const base = (await api(`/git/commits/${cabeza}`)).tree.sha;
      const tree = await Promise.all(Object.entries(cambios).map(async ([f, texto]) => ({
        path: `data/${f}`, mode: '100644', type: 'blob',
        sha: (await api('/git/blobs', { method: 'POST', body: JSON.stringify({ content: texto, encoding: 'utf-8' }) })).sha })));
      const arbol = (await api('/git/trees', { method: 'POST', body: JSON.stringify({ base_tree: base, tree }) })).sha;
      const commit = (await api('/git/commits', { method: 'POST', body: JSON.stringify({ message: mensaje, tree: arbol, parents: [cabeza] }) })).sha;
      await api(`/git/refs/heads/${env.RAMA}`, { method: 'PATCH', body: JSON.stringify({ sha: commit, force: false }) });
      return commit;
    },
  };
}

// Compara la clave sin revelar por el tiempo de respuesta cuántos caracteres acierta.
async function claveValida(dada, buena) {
  if (!buena || !dada) return false;
  const [a, b] = await Promise.all([dada, buena].map((x) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(x))));
  return crypto.subtle.timingSafeEqual(a, b);
}

async function atenderMcp(req, mensajes, ctx) {
  const respuestas = [];
  for (const m of mensajes) respuestas.push(await responder(m, ctx));   // en orden: los cambios no se pisan
  return respuestas;
}

const json = (cuerpo, estado = 200) => Response.json(cuerpo, { status: estado, headers: CORS });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const admin = url.pathname.startsWith('/admin/');
    if (url.pathname !== '/mcp' && !admin) return env.ASSETS.fetch(req);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (admin && !(await claveValida(url.pathname.slice('/admin/'.length), env.ADMIN_CLAVE))) return new Response('No encontrado', { status: 404 });
    if (req.method !== 'POST') return new Response('Servidor MCP de «Dónde comer». Añade esta dirección como conector en tu asistente.', { status: 405, headers: { ...CORS, Allow: 'POST' } });

    let cuerpo;
    try { cuerpo = await req.json(); } catch { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON no válido' } }, 400); }
    const mensajes = [].concat(cuerpo);

    let respuestas;
    if (!admin) {
      respuestas = await atenderMcp(req, mensajes, crearHerramientas(await almacenPublico(env, url)));
    } else {
      // Solo se lee GitHub si hay que usar alguna herramienta (initialize y tools/list no tocan los datos).
      const gh = github(env);
      const usaDatos = mensajes.some((m) => m.method === 'tools/call');
      const estado = usaDatos ? await gh.cargar() : { textos: {} };
      const cambios = {};
      const almacen = {
        leer: (f) => { if (!(f in estado.textos)) throw new Error(`No se puede leer ${f}`); return cambios[f] ?? estado.textos[f]; },
        escribir: (f, texto) => { cambios[f] = texto; },
      };
      respuestas = await atenderMcp(req, mensajes, crearHerramientas(almacen, { admin: true }));
      if (Object.keys(cambios).length) {
        const usadas = mensajes.filter((m) => m.method === 'tools/call').map((m) => [m.params?.name, m.params?.arguments?.id ?? m.params?.arguments?.nombre].filter(Boolean).join(' '));
        try {
          await gh.guardar(estado.cabeza, cambios, `Mapa: ${usadas.join(', ')} (desde el asistente)`);
        } catch (e) {
          // No se ha guardado nada: las herramientas que escribían se marcan como fallidas.
          respuestas = respuestas.map((r) => (r?.result?.content ? { ...r, result: { isError: true, content: [{ type: 'text',
            text: `No se ha podido guardar el cambio (${e.message}). No se ha cambiado nada; vuelve a intentarlo en unos segundos.` }] } } : r));
        }
      }
    }
    respuestas = respuestas.filter(Boolean);
    if (!respuestas.length) return new Response(null, { status: 202, headers: CORS });
    return json(Array.isArray(cuerpo) ? respuestas : respuestas[0]);
  },
};
