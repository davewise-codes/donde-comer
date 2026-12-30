// Herramientas del MCP (públicas y de administración), sin dependencias de Node.
// Las usan el servidor local (mcp/servidor.mjs, sobre los ficheros de data/) y el Worker de Cloudflare
// (worker.mjs, que guarda cada cambio como commit en GitHub).
//
// almacen: { leer(nombre) -> texto, escribir(nombre, texto) }, con nombres de data/ ("restaurantes.csv", "voz.md"…).
import { crearPrecios } from './precios.mjs';
import { AUTOR, parsear, slug, km, lista, PUNT, puntuaciones, CRIT, criticas, tuits, enlaces, publico, crearPublicas, INSTRUCCIONES_PUBLICAS } from './nucleo.mjs';

export function crearHerramientas(almacen, { admin = false } = {}) {
  const SITIOS = { fichero: 'restaurantes.csv', columnas: ['id', 'nombre', 'zona', 'grupo', 'localidad', 'lat', 'lng', 'cocina', 'precio', 'imprescindible', 'plato', 'recomienda', 'nota', 'resena', 'direccion', 'maps_url', 'foto', 'anadido', 'estado',
    'descripcion', 'web', 'instagram', 'telefono', 'reservas', 'horario', 'enlaces', 'etiquetas', 'puntuaciones', 'tuits', 'informe', 'criticas'] };
  const FUENTES = { fichero: 'fuentes.csv', columnas: ['nombre', 'tipo', 'ambito', 'url', 'notas'] };
  const ETIQUETAS = { fichero: 'etiquetas.csv', columnas: ['id', 'nombre', 'grupo', 'palabras'] };

  // ---------- CSV ----------
  // Cada fichero se lee y analiza una vez por petición; guardar lo invalida.
  const cache = new Map();
  function leer(t) {
    if (!cache.has(t.fichero)) cache.set(t.fichero, parsear(almacen.leer(t.fichero)));
    return cache.get(t.fichero);
  }
  function guardar(t, rs) {
    const celda = (v) => { v = String(v ?? ''); return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
    const cols = [...new Set([...t.columnas, ...rs.flatMap(Object.keys)])];
    almacen.escribir(t.fichero, [cols.join(','), ...rs.map((r) => cols.map((k) => celda(r[k])).join(','))].join('\n') + '\n');
    cache.delete(t.fichero);
  }

  // ---------- Utilidades ----------
  const hoy = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const activos = () => leer(SITIOS).filter((r) => !r.estado);   // fuera: 'retirado' y 'cerrado'
  const PUBLICAS = { ...crearPublicas({ activos, etiquetas: () => leer(ETIQUETAS), fuentes: () => leer(FUENTES) }),
    ...(almacen.leerJSON ? crearPrecios(almacen.leerJSON, activos) : {}) };
  // Lee la web oficial de un sitio y saca lo que publica de forma estructurada: foto (og:image),
  // teléfono, Instagram, enlace de reservas y, si lo tiene, su ficha schema.org (horario, precio, cocina).
  const RESERVAS = /covermanager|thefork|eltenedor|resy\.com|opentable|sevenrooms|dish\.co|tock|quandoo|restoo|bookatable|\/reserv/i;
  // Guion para que el asistente de Pablo complete una ficha con su propia búsqueda web. Es el mismo criterio que se
  // usó en la carga inicial, para que las fichas nuevas se parezcan a las existentes.
  // La voz del mapa vive en data/voz.md para que Pablo la pueda cambiar sin tocar código.
  const voz = () => { try { return almacen.leer('voz.md'); } catch { return ''; } };

  const GUION = {
    pasos: [
      'Busca el sitio por nombre y localidad. Comprueba que la dirección coincide (cuidado con sucursales y homónimos).',
      'Lee su web oficial (leer_web_oficial), su ficha de Google Maps si puedes verla, y lo que haya en las fuentes de confianza, guías y prensa.',
      'Datos: web, Instagram, teléfono, reservas, horario, foto (de su web), cocina, precio, puntuaciones con enlace, etiquetas. Deja vacío lo que no puedas comprobar.',
      'Escribe el informe siguiendo la voz (guia_de_estilo) y guárdalo todo con editar_sitio.',
    ],
    informe: {
      formato: 'Apartados con "## Título" y texto: "## Por qué está aquí", "## Qué pedir", "## Cocina y precio", "## Ambiente", "## En ruta" (solo paradas de carretera), "## Fuentes" (una URL por línea, con "- ").',
      reglas: [
        'Es la ficha de un sitio de la selección de Pablo, no una guía genérica: una síntesis única que une lo que dice Pablo con lo que dicen otras fuentes.',
        'Lo de Pablo, primero y atribuido (notas, plato, chef que lo recomienda, sus tuits). Lo demás, atribuido cuando importe.',
        'Concreto: platos con nombre, producto, quién cocina, desde cuándo. Nada de relleno ni superlativos vacíos.',
        'Solo lo que digan las fuentes. Mejor corto que inventado: omite los apartados sin material.',
        'Entre 100 y 180 palabras. Español claro, frases completas, tono cercano y formal.',
      ],
    },
  };

  // Lee un tuit con el servicio público de inserción de X (oEmbed): sin clave ni sesión. Los tuits largos llegan recortados.
  async function leerTuit(url) {
    const id = String(url).match(/status\/(\d+)/)?.[1];
    if (!id) throw new Error('No parece el enlace de un tuit.');
    const r = await fetch(`https://publish.twitter.com/oembed?url=${encodeURIComponent(`https://twitter.com/i/status/${id}`)}&omit_script=1&lang=es`, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`X no devuelve el tuit (${r.status}). ¿Es público?`);
    const j = await r.json();
    const p = j.html.match(/<p[^>]*>([\s\S]*?)<\/p>/)?.[1] ?? '';
    const texto = p.replace(/<br\s*\/?>/g, '\n').replace(/<a[^>]*>pic\.twitter\.com[^<]*<\/a>/g, '').replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
    // La fecha va dentro del propio id del tuit (milisegundos desde 2010-11-04).
    const fecha = new Date(Number((BigInt(id) >> 22n) + 1288834974657n)).toISOString().slice(0, 10);
    return { autor: j.author_name, cuenta: j.author_url, url: `https://x.com/${j.author_url.split('/').pop()}/status/${id}`,
      fecha, texto, cortado: /…\s*$/.test(texto) };
  }

  async function leerWeb(url) {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; donde-comer/1.0)' }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`La web respondió ${res.status}.`);
    const html = (await res.text()).slice(0, 2_000_000), base = res.url;
    const abs = (u) => { try { const h = new URL(u.replace(/&amp;/g, '&'), base).href; return /^https?:/i.test(h) ? h : undefined; } catch { return undefined; } };
    const meta = (k) => html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${k}["'][^>]+content=["']([^"']+)`, 'i'))?.[1]
      ?? html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${k}["']`, 'i'))?.[1];
    const hrefs = [...html.matchAll(/href=["']([^"'#]+)["']/gi)].map((m) => m[1]);
    const ld = [...html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].flatMap((m) => {
      try { const j = JSON.parse(m[1]); return [j, ...(j['@graph'] ?? [])].flat(); } catch { return []; }
    }).find((j) => /Restaurant|FoodEstablishment|BarOrPub|CafeOrCoffeeShop|LocalBusiness/.test([].concat(j?.['@type']).join()));
    const tel = hrefs.find((h) => h.startsWith('tel:'));
    return {
      web: base,
      titulo: meta('og:title') ?? html.match(/<title[^>]*>([^<]*)/i)?.[1]?.trim(),
      descripcion_de_la_web: meta('og:description') ?? meta('description'),
      foto: abs(meta('og:image') ?? ''),
      telefono: tel ? decodeURIComponent(tel.slice(4)) : ld?.telephone,
      instagram: hrefs.find((h) => /instagram\.com\/(?!p\/|reel)/i.test(h))?.split('?')[0],
      reservas: [...new Set(hrefs.filter((h) => RESERVAS.test(h)).map(abs).filter(Boolean))].slice(0, 3),
      ficha_schema_org: ld ? { horario: ld.openingHours ?? ld.openingHoursSpecification, precio: ld.priceRange, cocina: ld.servesCuisine, direccion: ld.address } : undefined,
      aviso: 'Datos sacados de la propia web. Revisa que corresponden a este local (puede haber varias sedes) antes de guardarlos.',
    };
  }

  // Saca coordenadas de un enlace de Google Maps (sigue los enlaces cortos maps.app.goo.gl).
  async function coordsDeMaps(url) {
    let u = url;
    if (/goo\.gl|maps\.app/.test(u)) { try { u = (await fetch(u.split('?')[0], { redirect: 'follow' })).url; } catch { return null; } }
    const m = u.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || u.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || u.match(/[?&]q(?:uery)?=(-?\d+\.\d+),\s*(-?\d+\.\d+)/);
    return m ? { lat: m[1], lng: m[2] } : null;
  }

  // Mismo formato que scripts/importar-listas.py: 4 letras de la zona + nombre.
  function nuevoId(rs, zona, nombre) {
    const base = `${slug(zona).slice(0, 4)}-${slug(nombre).slice(0, 24)}`.replace(/-+$/, '');
    let id = base, n = 2;
    while (rs.some((r) => r.id === id)) id = `${base}-${n++}`;
    return id;
  }

  // ---------- Herramientas de administración (solo Pablo) ----------
  const CAMPOS = {
    nombre: { type: 'string' },
    zona: { type: 'string', description: 'Lista: provincia ("Granada"), país ("Portugal") o "Paradas de carretera". Reutiliza las existentes (ver_listas).' },
    grupo: { type: 'string', enum: ['España', 'Portugal', 'Italia', 'Paradas de carretera'] },
    localidad: { type: 'string' },
    lat: { type: 'number' }, lng: { type: 'number' },
    maps_url: { type: 'string', description: 'Enlace de Google Maps. Si no se dan lat/lng, se sacan de aquí.' },
    plato: { type: 'string', description: 'Qué hay que pedir.' },
    recomienda: { type: 'string', description: 'Chef o persona que lo recomienda, si la hay.' },
    nota: { type: 'string', description: 'Comentario corto.' },
    cocina: { type: 'string' }, precio: { type: 'string', enum: ['€', '€€', '€€€', '€€€€'] },
    direccion: { type: 'string' },
    descripcion: { type: 'string', description: 'Una o dos frases neutras y verificables sobre el sitio. No es la opinión de Pablo (eso va en nota o reseña).' },
    web: { type: 'string', description: 'Web oficial (no directorios).' },
    instagram: { type: 'string', description: 'URL del Instagram oficial.' },
    telefono: { type: 'string' },
    reservas: { type: 'string', description: 'URL para reservar que enlaza el propio restaurante.' },
    horario: { type: 'string', description: 'Corto, en español. Ej.: "Mar–Sáb 13:30–16:00 y 20:30–23:30".' },
    foto: { type: 'string', description: 'URL de una imagen publicada en la web oficial (su og:image).' },
    enlaces: { type: 'array', description: 'Otros enlaces útiles, sobre todo de las fuentes de confianza (Guía Michelin, Repsol…).',
      items: { type: 'object', properties: { titulo: { type: 'string' }, url: { type: 'string' } }, required: ['titulo', 'url'] } },
    etiquetas: { type: 'array', items: { type: 'string' }, description: 'Ids de ver_etiquetas. Sustituye las que tuviera.' },
    informe: { type: 'string', description: 'Mini informe del sitio, con el formato y las reglas que da guion_ficha. Sustituye al anterior.' },
    puntuaciones: { type: 'array', description: 'Puntuaciones públicas (Google Maps, TheFork, Tripadvisor) o distinciones (Guía Michelin, Guía Repsol). Solo las que hayas visto, con su enlace. Se actualizan por fuente: las de otras fuentes se conservan.',
      items: { type: 'object', properties: {
        fuente: { type: 'string', description: 'Ej.: "Google Maps", "TheFork", "Tripadvisor", "Guía Michelin", "Guía Repsol".' },
        nota: { type: 'string', description: 'Ej.: "4,6", "9,2", "Bib Gourmand", "1 Sol".' },
        escala: { type: 'string', description: '"5" o "10"; vacío si es una distinción.' },
        resenas: { type: 'number', description: 'Número de reseñas, si se ve.' },
        url: { type: 'string' },
      }, required: ['fuente', 'nota', 'url'] } },
    criticas: { type: 'array', description: 'Reseñas firmadas de terceros que has leído: críticos, blogs con criterio, prensa, tuits o posts de Instagram de otras personas. Cada una con su enlace; el titular es una cita literal y corta. Se actualizan por URL: las demás se conservan. Una crítica negativa también se cita.',
      items: { type: 'object', properties: {
        fuente: { type: 'string', description: 'Medio o web. Ej.: "Dime un restaurante", "Observación Gastronómica", "El País", "X", "Instagram".' },
        autor: { type: 'string', description: 'Quién la firma.' },
        nota: { type: 'string' }, escala: { type: 'string', description: 'Ej.: "10", "7".' },
        fecha: { type: 'string', description: 'AAAA-MM-DD o AAAA.' },
        url: { type: 'string' },
        titular: { type: 'string', description: 'Frase literal y breve de la reseña (máx. 160 caracteres).' },
      }, required: ['fuente', 'url'] } },
  };

  // Convierte los argumentos de la herramienta al formato del CSV, validando etiquetas.
  const URLS = ['web', 'instagram', 'reservas', 'foto', 'maps_url'];
  const esUrl = (u) => /^https?:\/\/[^\s]+$/i.test(String(u ?? '').trim());
  function aFila(a) {
    const f = { ...a };
    // Solo se guardan enlaces http(s): nada de "javascript:" ni otros esquemas que la web pudiera ejecutar.
    for (const k of URLS) if (f[k] && !esUrl(f[k])) throw new Error(`${k} no es una URL http(s) válida: ${f[k]}`);
    for (const e of a.enlaces ?? []) if (!esUrl(e.url)) throw new Error(`Enlace no válido (solo http/https): ${e.url}`);
    for (const p of a.puntuaciones ?? []) if (p.url && !esUrl(p.url)) throw new Error(`URL de puntuación no válida: ${p.url}`);
    if (a.puntuaciones) {
      const previas = puntuaciones(a._previas).filter((p) => !a.puntuaciones.some((n) => slug(n.fuente) === slug(p.fuente)));
      f.puntuaciones = [...previas, ...a.puntuaciones.map((p) => ({ ...p, fecha: hoy() }))]
        .map((p) => PUNT.map((k) => String(p[k] ?? '').replace(/[|\n]/g, ' ')).join('|')).join('\n');
    }
    if (a.criticas) {
      for (const c of a.criticas) if (!esUrl(c.url)) throw new Error(`URL de crítica no válida: ${c.url}`);
      const previas = criticas(a._previasCriticas).filter((p) => !a.criticas.some((n) => n.url === p.url));
      f.criticas = [...previas, ...a.criticas].map((c) => CRIT.map((k) => String(c[k] ?? '').replace(/[|\n]/g, ' ').slice(0, k === 'titular' ? 160 : 300)).join('|')).join('\n');
    }
    delete f._previas; delete f._previasCriticas;
    if (a.enlaces) f.enlaces = a.enlaces.map((e) => `${e.titulo}|${e.url}`).join('\n');
    if (a.etiquetas) {
      const validas = leer(ETIQUETAS).map((e) => e.id), malas = a.etiquetas.filter((e) => !validas.includes(e));
      if (malas.length) throw new Error(`Etiquetas desconocidas: ${malas.join(', ')}. Válidas: ${validas.join(', ')}. Para crear una nueva, usa editar_etiquetas.`);
      f.etiquetas = a.etiquetas.join(';');
    }
    return f;
  }

  const ADMINISTRACION = {
    anadir_sitio: {
      description: 'Añade un sitio. Necesita nombre, lista (zona) y ubicación: lat/lng o un enlace de Google Maps.',
      inputSchema: { type: 'object', properties: CAMPOS, required: ['nombre', 'zona'] },
      async run(a) {
        const rs = leer(SITIOS);
        if (rs.some((r) => slug(r.nombre) === slug(a.nombre) && slug(r.zona) === slug(a.zona))) throw new Error(`Ya existe "${a.nombre}" en ${a.zona}.`);
        let { lat, lng } = a;
        if ((lat == null || lng == null) && a.maps_url) ({ lat, lng } = (await coordsDeMaps(a.maps_url)) ?? {});
        if (lat == null || lng == null) throw new Error('Falta la ubicación: pasa lat/lng o un enlace de Google Maps que la incluya.');
        const r = { grupo: 'España', ...aFila(a), id: nuevoId(rs, a.zona, a.nombre), lat, lng, anadido: hoy() };
        rs.push(r); guardar(SITIOS, rs);
        return { añadido: r, siguiente_paso: `Completa la ficha: llama a guion_ficha con id "${r.id}", investiga y guarda con editar_sitio. Si Pablo prefiere dejarlo para luego, quedará en pendientes.` };
      },
    },
    editar_sitio: {
      description: 'Cambia o completa datos de un sitio existente (id de buscar_sitios): web, Instagram, reservas, horario, foto, descripción, enlaces, etiquetas… Solo cambia los campos que pases.',
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, ...CAMPOS }, required: ['id'] },
      async run({ id, ...cambios }) {
        const rs = leer(SITIOS), r = rs.find((x) => x.id === id);
        if (!r) throw new Error(`No hay ningún sitio con id ${id}.`);
        Object.assign(r, aFila({ ...cambios, _previas: r.puntuaciones, _previasCriticas: r.criticas })); guardar(SITIOS, rs);
        return { editado: r };
      },
    },
    escribir_resena: {
      description: 'Guarda la reseña de Pablo sobre un sitio, tal como la ha dictado (puede ser larga). Por defecto la sustituye; con "anadir" la amplía.',
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, texto: { type: 'string' }, anadir: { type: 'boolean' } }, required: ['id', 'texto'] },
      async run({ id, texto, anadir }) {
        const rs = leer(SITIOS), r = rs.find((x) => x.id === id);
        if (!r) throw new Error(`No hay ningún sitio con id ${id}.`);
        r.resena = anadir && r.resena ? `${r.resena}\n\n${texto.trim()}` : texto.trim();
        guardar(SITIOS, rs);
        return { id, resena: r.resena };
      },
    },
    quitar_sitio: {
      description: 'Quita un sitio del mapa sin borrarlo: "cerrado" si el local ha cerrado, "retirado" si Pablo ya no lo recomienda.',
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, motivo: { type: 'string', enum: ['cerrado', 'retirado'] }, nota: { type: 'string', description: 'Por qué, con la fuente si es un cierre.' } }, required: ['id', 'motivo'] },
      async run({ id, motivo, nota }) {
        const rs = leer(SITIOS), r = rs.find((x) => x.id === id);
        if (!r) throw new Error(`No hay ningún sitio con id ${id}.`);
        r.estado = motivo; if (nota) r.nota = [r.nota, nota].filter(Boolean).join(' · ');
        guardar(SITIOS, rs);
        return { id, estado: motivo };
      },
    },
    leer_web_oficial: {
      description: 'Lee la web oficial de un restaurante y devuelve lo que publica: foto, teléfono, Instagram, enlaces de reserva y, si la tiene, su ficha estructurada (horario, precio, cocina). No guarda nada.',
      inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
      annotations: { readOnlyHint: true },
      async run({ url }) { return leerWeb(url); },
    },
    etiquetar: {
      description: 'Pone (o quita) una etiqueta a varios sitios de una vez. Útil para repasar una lista entera.',
      inputSchema: { type: 'object', properties: {
        etiqueta: { type: 'string', description: 'Id de ver_etiquetas.' }, ids: { type: 'array', items: { type: 'string' } }, quitar: { type: 'boolean' },
      }, required: ['etiqueta', 'ids'] },
      async run({ etiqueta, ids, quitar }) {
        aFila({ etiquetas: [etiqueta] });
        const rs = leer(SITIOS), hechos = [], noEncontrados = [];
        for (const id of ids) {
          const r = rs.find((x) => x.id === id);
          if (!r) { noEncontrados.push(id); continue; }
          const ts = lista(r.etiquetas).filter((t) => t !== etiqueta);
          r.etiquetas = (quitar ? ts : [...ts, etiqueta]).join(';'); hechos.push(id);
        }
        guardar(SITIOS, rs);
        return { etiqueta, [quitar ? 'quitada_en' : 'puesta_en']: hechos.length, no_encontrados: noEncontrados.length ? noEncontrados : undefined };
      },
    },
    guia_de_estilo: {
      description: 'La voz de "Dónde comer": cómo se escribe todo lo que va en el mapa. Léela antes de redactar un informe, una descripción o una reseña.',
      inputSchema: { type: 'object', properties: {} },
      annotations: { readOnlyHint: true },
      async run() { return { voz: voz() }; },
    },
    pendientes: {
      description: 'Los siguientes sitios a completar, de pocos en pocos: primero los añadidos más recientes y los que tienen notas o tuits de Pablo. Para cada uno, qué le falta.',
      inputSchema: { type: 'object', properties: { max: { type: 'number', description: 'Cuántos (por defecto 5).' }, lista: { type: 'string', description: 'Solo de una lista, ej. "Asturias".' } } },
      annotations: { readOnlyHint: true },
      async run({ max = 5, lista }) {
        const falta = (r) => ['informe', 'web', 'telefono', 'horario', 'foto', 'etiquetas'].filter((k) => !r[k]);
        const rs = activos().filter((r) => (!lista || slug(r.zona) === slug(lista)) && falta(r).includes('informe'))
          .sort((a, b) => (b.anadido ?? '').localeCompare(a.anadido ?? '') || (!!b.tuits + !!b.plato + !!b.nota) - (!!a.tuits + !!a.plato + !!a.nota));
        return { total_pendientes: rs.length, siguientes: rs.slice(0, max).map((r) => ({ id: r.id, nombre: r.nombre, lista: r.zona, localidad: r.localidad, falta: falta(r) })),
          como: 'Para cada uno: guion_ficha → investiga → editar_sitio. Cuando acabes la tanda, dile a Pablo cuántos quedan.' };
      },
    },
    guion_ficha: {
      description: 'Todo lo necesario para completar la ficha de un sitio: lo que ya hay, lo que falta, dónde buscar y cómo escribir el informe.',
      inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      annotations: { readOnlyHint: true },
      async run({ id }) {
        const r = leer(SITIOS).find((x) => x.id === id);
        if (!r) throw new Error(`No hay ningún sitio con id ${id}.`);
        return { sitio: r, voz: voz(), fuentes_de_confianza: leer(FUENTES), etiquetas_validas: leer(ETIQUETAS).map((e) => e.id), guion: GUION };
      },
    },
    leer_tuit: {
      description: 'Lee un tuit de Pablo a partir de su enlace (x.com o twitter.com) y propone a qué sitios del mapa se refiere. No guarda nada: después, con su confirmación, usa vincular_tuit.',
      inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
      annotations: { readOnlyHint: true },
      async run({ url }) {
        const t = await leerTuit(url);
        // Empareja primero los nombres entre comillas (“Goma”); si un nombre encaja con varios sitios, gana el de la
        // localidad o la lista que cite el tuit. Sin comillas, solo nombres de dos palabras o más.
        const rs = activos(), txt = `-${slug(t.texto)}-`;
        const nucleo = (n) => slug(n).replace(/^(restaurante|bar|taberna|casa|cafeteria|cerveceria|meson|asador|restaurant)-/, '').replace(/-(restaurante|bar|taberna)$/, '');
        const lugar = (r) => [r.localidad, r.zona].some((x) => x && txt.includes(`-${slug(x)}-`));
        const citados = [...t.texto.matchAll(/[“"«]([^”"»]{2,40})[”"»]/g)].map((m) => m[1].trim());
        const elegidos = new Map(), sinSitio = [];
        for (const c of citados) {
          const k = slug(c);
          let opciones = rs.filter((r) => `-${slug(r.nombre)}-`.includes(`-${k}-`) || `-${k}-`.includes(`-${nucleo(r.nombre)}-`) && nucleo(r.nombre).length >= 4);
          if (opciones.length > 1 && opciones.some(lugar)) opciones = opciones.filter(lugar);
          if (!opciones.length) sinSitio.push(c);
          opciones.slice(0, 3).forEach((r) => elegidos.set(r.id, r));
        }
        rs.filter((r) => { const n = nucleo(r.nombre); return n.includes('-') && n.length >= 8 && txt.includes(`-${n}-`); }).forEach((r) => elegidos.set(r.id, r));
        const candidatos = [...elegidos.values()].map((r) => ({ id: r.id, nombre: r.nombre, lista: r.zona, localidad: r.localidad, coincide_lugar: lugar(r) || undefined }));
        return { ...t, candidatos, mencionados_que_no_estan_en_el_mapa: sinSitio.length ? sinSitio : undefined,
          aviso: t.cortado ? 'X recorta los tuits largos: si Pablo quiere guardar el texto completo, pídeselo y pásalo en vincular_tuit.' : undefined };
      },
    },
    vincular_tuit: {
      description: 'Guarda un tuit de Pablo en la ficha de uno o varios sitios (cita y enlace). Si un sitio no está en el mapa, añádelo antes con anadir_sitio.',
      inputSchema: { type: 'object', properties: { url: { type: 'string' }, ids: { type: 'array', items: { type: 'string' } }, texto: { type: 'string', description: 'Texto completo, si Pablo lo ha pegado. Si no, se usa el que da X.' } }, required: ['url', 'ids'] },
      async run({ url, ids, texto }) {
        const t = await leerTuit(url);
        const linea = `${t.fecha}|${t.url}|${(texto ?? t.texto).trim().replace(/\|/g, '/').replace(/\r?\n/g, '\\n')}`;
        const rs = leer(SITIOS), hechos = [];
        for (const id of ids) {
          const r = rs.find((x) => x.id === id); if (!r) throw new Error(`No hay ningún sitio con id ${id}.`);
          r.tuits = [...String(r.tuits ?? '').split('\n').filter((l) => l && !l.includes(t.url)), linea].join('\n'); hechos.push(r.nombre);
        }
        guardar(SITIOS, rs);
        return { guardado_en: hechos, url: t.url };
      },
    },
    editar_etiquetas: {
      description: 'Añade, cambia o quita una etiqueta del vocabulario de Pablo (las que salen como filtros en cada lista).',
      inputSchema: { type: 'object', properties: {
        accion: { type: 'string', enum: ['anadir', 'quitar'] }, id: { type: 'string', description: 'Corto, sin espacios. Ej.: "sobremesa".' },
        nombre: { type: 'string', description: 'Como se ve en la web. Ej.: "Sobremesa larga".' },
        grupo: { type: 'string', enum: ['momento', 'casa', 'plato', 'otro'] },
      }, required: ['accion', 'id'] },
      async run({ accion, id, nombre, grupo = 'otro' }) {
        id = slug(id);
        let es = leer(ETIQUETAS); const prev = es.find((e) => e.id === id);
        es = es.filter((e) => e.id !== id);
        if (accion === 'anadir') es.push({ ...prev, id, nombre: nombre ?? prev?.nombre ?? id, grupo: prev?.grupo ?? grupo });
        guardar(ETIQUETAS, es);
        return { etiquetas: es.map(({ id, nombre, grupo }) => ({ id, nombre, grupo })) };
      },
    },
    editar_fuentes: {
      description: 'Añade o quita una fuente de confianza (guía, crítico o perfil gastronómico).',
      inputSchema: { type: 'object', properties: {
        accion: { type: 'string', enum: ['anadir', 'quitar'] }, nombre: { type: 'string' },
        tipo: { type: 'string', description: 'guía, crítico, perfil…' }, ambito: { type: 'string' }, url: { type: 'string' }, notas: { type: 'string' },
      }, required: ['accion', 'nombre'] },
      async run({ accion, ...f }) {
        let fs = leer(FUENTES).filter((x) => slug(x.nombre) !== slug(f.nombre));
        if (accion === 'anadir') fs.push(f);
        guardar(FUENTES, fs);
        return { fuentes: fs };
      },
    },
  };

  const HERRAMIENTAS = admin ? { ...PUBLICAS, ...ADMINISTRACION } : PUBLICAS;

  const INSTRUCCIONES = admin
    ? `Eres el asistente de ${AUTOR} para mantener su mapa de restaurantes.
  - Antes de añadir, busca el sitio con buscar_sitios para no duplicarlo.
  - Lo que dice Pablo (plato, nota, reseña) se guarda con sus palabras, sin resumir.
  - Todo lo que redactes tú sigue la voz del mapa: llama a guia_de_estilo antes de escribir.
  - Al añadir un sitio, o si te pide completar una ficha, rellénala tú: busca la web oficial (con tu búsqueda web), pásala por leer_web_oficial y, si hace falta, consulta su Instagram y las fuentes_de_confianza. Guarda descripción, web, Instagram, teléfono, reservas, horario, foto, cocina, precio y enlaces a las fuentes de confianza donde aparezca. Añade las puntuaciones públicas que encuentres (Google Maps, TheFork, Tripadvisor) y las distinciones de Michelin o Repsol, cada una con su enlace. Propón etiquetas de ver_etiquetas.
  - Solo datos verificables: comprueba que la dirección coincide (puede haber varias sedes) y deja vacío lo que no puedas confirmar. La foto, solo de la web oficial. Si descubres que ha cerrado, díselo a Pablo y, si está de acuerdo, usa quitar_sitio con motivo "cerrado".
  - Si Pablo te pide completar fichas, trabaja por tandas con pendientes (por defecto 5) y guion_ficha. No hace falta hacerlo todo de una vez.
  - Si Pablo te pasa el enlace de un tuit suyo, usa leer_tuit, confírmale a qué sitios se refiere (y si hay alguno que no está en el mapa, ofrécele añadirlo) y guárdalo con vincular_tuit.
  - Al terminar, resume en pocas líneas qué has guardado y de dónde sale cada dato.`
    : INSTRUCCIONES_PUBLICAS;

  return { herramientas: HERRAMIENTAS, publicas: PUBLICAS, instrucciones: INSTRUCCIONES, nombre: admin ? 'donde-comer-admin' : 'donde-comer' };
}
