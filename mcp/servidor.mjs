#!/usr/bin/env node
// Servidor MCP sin dependencias para usar el mapa desde Claude, ChatGPT o cualquier cliente MCP.
// Habla JSON-RPC por stdin/stdout. Tiene dos modos:
//
//   node mcp/servidor.mjs           Público, solo lectura: cualquiera pregunta dónde comer y recibe
//                                   recomendaciones de la selección de Pablo.
//   node mcp/servidor.mjs --admin   Administración (solo Pablo): además añade, corrige, escribe
//                                   reseñas y edita las fuentes de confianza.
//
// En local lee y escribe en data/. Desplegado, worker.mjs sirve las mismas herramientas por HTTP: el modo
// público en /mcp y el de administración en /admin/<clave>, guardando cada cambio como commit en GitHub.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { responder } from './nucleo.mjs';
import { crearHerramientas } from './herramientas.mjs';

const ruta = (f) => fileURLToPath(new URL(`../data/${f}`, import.meta.url));
const almacen = { leer: (f) => readFileSync(ruta(f), 'utf8'), escribir: (f, txt) => writeFileSync(ruta(f), txt),
  leerJSON: async (f) => JSON.parse(readFileSync(ruta(f), 'utf8')) };
const admin = process.argv.includes('--admin');

// ---------- Protocolo MCP (JSON-RPC 2.0, una línea por mensaje) ----------
const enviar = (m) => m && process.stdout.write(JSON.stringify(m) + '\n');
// Cada mensaje crea las herramientas de nuevo: así siempre se lee el CSV actual (por si se editó a mano).
const atender = async (msg) => enviar(await responder(msg, crearHerramientas(almacen, { admin })));

// Los mensajes se atienden de uno en uno para que dos cambios no pisen el CSV.
let cola = Promise.resolve();
createInterface({ input: process.stdin }).on('line', (l) => {
  if (!l.trim()) return;
  let msg; try { msg = JSON.parse(l); } catch { return; }
  cola = cola.then(() => atender(msg)).catch((e) => msg.id !== undefined && enviar({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: e.message } }));
});
