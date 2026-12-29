// Cloudflare Worker: sirve la web (ficheros estáticos) y el MCP público, de solo consulta, en /mcp.
// Así cualquiera puede conectar su asistente (ChatGPT, Claude…) a https://<dominio>/mcp.
// La administración (escribir) no se publica aquí: sigue siendo local (mcp/servidor.mjs --admin).
import { parsear, crearPublicas, INSTRUCCIONES_PUBLICAS, responder } from './mcp/nucleo.mjs';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version' };

let cache = null;   // los CSV se leen una vez por instancia
async function datos(env, url) {
  if (cache) return cache;
  const leer = async (f) => parsear(await (await env.ASSETS.fetch(new URL(`/data/${f}`, url))).text());
  const [sitios, etiquetas, fuentes] = await Promise.all(['restaurantes.csv', 'etiquetas.csv', 'fuentes.csv'].map(leer));
  return (cache = { activos: sitios.filter((r) => !r.estado), etiquetas, fuentes });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname !== '/mcp') return env.ASSETS.fetch(req);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (req.method !== 'POST') return new Response('Servidor MCP de «Dónde comer». Conéctalo desde tu asistente con esta dirección.', { status: 405, headers: { ...CORS, Allow: 'POST' } });

    const d = await datos(env, url);
    const publicas = crearPublicas({ activos: () => d.activos, etiquetas: () => d.etiquetas, fuentes: () => d.fuentes });
    const ctx = { herramientas: publicas, publicas, instrucciones: INSTRUCCIONES_PUBLICAS, nombre: 'donde-comer' };
    let cuerpo;
    try { cuerpo = await req.json(); } catch { return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON no válido' } }, { status: 400, headers: CORS }); }
    const respuestas = (await Promise.all([].concat(cuerpo).map((m) => responder(m, ctx)))).filter(Boolean);
    if (!respuestas.length) return new Response(null, { status: 202, headers: CORS });
    return Response.json(Array.isArray(cuerpo) ? respuestas : respuestas[0], { headers: CORS });
  },
};
