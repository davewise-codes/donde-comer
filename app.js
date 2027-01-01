// Mapa de restaurantes. Sin build ni servicios externos: MapLibre pinta un mapa de
// OpenStreetMap guardado en ficheros .pmtiles de la propia web, y los sitios salen de un CSV.
{
  // ---------- Configuración ----------
  const DATOS = 'data/restaurantes.csv';      // o la URL CSV de una hoja de Google Sheets publicada
  const ETIQUETAS = 'data/etiquetas.csv';      // vocabulario de filtros de Pablo
  const DOMINIOS_CSV = 'data/dominios.csv';    // qué fuente es una voz, un directorio o una granja de contenido
  const MAPAS = [                              // ficheros de mapa (ver scripts/descargar-mapa.sh)
    { id: 'general', url: 'mapa/general.pmtiles', maxzoom: 7 },
    { id: 'madrid', url: 'mapa/madrid.pmtiles', minzoom: 9, maxzoom: 15, bounds: [-3.80, 40.36, -3.62, 40.48] },
  ];
  const AUTOR = 'Pablo Briones';
  const GRUPOS = ['España', 'Portugal', 'Italia', 'Paradas de carretera'];
  const INICIO = { center: [-3.7, 40.0], zoom: 5.2 };
  const PANEL = 560;                           // ancho del panel en escritorio (igual que --panel en app.css)

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const slug = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const num = (n) => Number(n).toLocaleString('es-ES', { useGrouping: 'always' });
  const movil = () => matchMedia('(max-width: 760px)').matches;

  const st = { datos: [], etiquetas: new Map(), r: { v: 'inicio' }, eje: 'sitios', f: { sitios: new Set(), platos: new Set() }, fZona: null, cat: 0, unidad: null };

  // ---------- CSV ----------
  function parseCSV(txt) {
    const filas = []; let fila = [], campo = '', q = false;
    for (let i = 0; i < txt.length; i++) {
      const c = txt[i];
      if (q) { if (c === '"' && txt[i + 1] === '"') { campo += '"'; i++; } else if (c === '"') q = false; else campo += c; }
      else if (c === '"') q = true;
      else if (c === ',') { fila.push(campo); campo = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && txt[i + 1] === '\n') i++; fila.push(campo); filas.push(fila); fila = []; campo = ''; }
      else campo += c;
    }
    if (campo || fila.length) { fila.push(campo); filas.push(fila); }
    const [cab, ...resto] = filas.filter((f) => f.some((v) => v.trim()));
    return resto.map((f) => Object.fromEntries(cab.map((k, i) => [k.trim(), (f[i] ?? '').trim()])));
  }

  // Fuentes de un informe. data/dominios.csv dice qué dominio es una voz (guía, prensa, crítico), un directorio
  // sin opinión o una granja de contenido (páginas generadas que no se enlazan). Lo no clasificado cuenta como voz,
  // salvo la web del propio sitio, Google, X y los dominios con nombre de negocio (suelen ser minisitios generados).
  const DOMINIOS = new Map();
  const host = (u) => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };
  const tipoDe = (d) => { for (let x = d; x; x = x.split('.').slice(1).join('.')) if (DOMINIOS.has(x)) return DOMINIOS.get(x); };
  const NEGOCIO = /meson|restaurante?|cafe|bar|pizzeria|panaderia|hotel|hostal|churr|sidreria|tapas|gastrobar|taberna|albergue|asador|bodega|pasteleria|heladeria/;
  function fuentes(r) {
    const txt = (r.informe ?? '').split(/^## Fuentes/m)[1] ?? '';
    const propia = host(r.web);
    return [...new Set(txt.match(/https?:\/\/[^\s)]+/g) ?? [])].map((u) => {
      const d = host(u), t = tipoDe(d);
      const tipo = t?.tipo ?? (!d || (propia && (d === propia || d.endsWith('.' + propia))) || /(^|\.)(google\.[a-z.]+|goo\.gl|x\.com|twitter\.com)$/.test(d) || NEGOCIO.test(d.split('.')[0]) ? 'otra' : 'voz');
      return { u, d, tipo, nombre: t?.nombre || d };
    });
  }
  // Google: 4,5 o más con más de 900 opiniones.
  const googleTop = (r) => (r.puntuaciones ?? '').split('\n').some((l) => { const [f, n, , k] = l.split('|'); return /^google/i.test(f) && parseFloat(String(n).replace(',', '.')) >= 4.5 && +k > 900; });

  function normalizar(r) {
    const lat = parseFloat(r.lat), lng = parseFloat(r.lng);
    if (!r.nombre || !isFinite(lat) || !isFinite(lng) || r.estado) return null;   // 'retirado' o 'cerrado'
    const fs = fuentes(r);
    return {
      ...r, lat, lng, zid: slug(r.zona), fuentes: fs, voces: new Set([...fs.filter((f) => f.tipo === 'voz').map((f) => f.nombre), ...leerCriticas(r.criticas).map((c) => c.fuente)]).size, gtop: googleTop(r), tags: (r.etiquetas ?? '').split(';').filter(Boolean),
      busca: slug([r.nombre, r.localidad, r.zona, r.plato, r.recomienda, r.nota, r.cocina, r.descripcion, r.tuits, r.informe].join(' ')),
      maps: r.maps_url || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${r.nombre}, ${r.localidad || r.zona}`)}`,
    };
  }

  // ---------- Filtros ----------
  // «Dónde» es la navegación (todas las listas → una lista → un sitio). Los filtros afinan lo que se está viendo.
  // Dentro de un grupo basta con cumplir una opción (hasta 25 € o de 25 a 50 €); entre grupos, todas.
  // Familias de cocina: la columna `cocina` es texto libre (cientos de valores); se agrupa aquí con reglas.
  const FAMILIAS = [
    ['tradicional', 'Tradicional y regional', /españ|castell|galleg|asturian|andaluz|vasc|catal|c[aá]ntabr|mancheg|valencian|extreme|madrile|mallorquin|canari|riojan|aragon|navarr|murcian|leones|mediterr|casera|tradicional|mercado|regional|sidrer|cocido|montañ|cordobes|ibéric|temporada/],
    ['marisco', 'Pescado y marisco', /maris|pescad|cevich|pulper/],
    ['tapas', 'Tapas y bares', /tapa|pintx|petisc|\bbar\b|cafeter|taberna|bodega|vermut|cervecer|vinoteca/],
    ['brasa', 'Asador y brasa', /asador|parrilla|brasa|carne|grill|steak|barbacoa|pollo|filete/],
    ['arroces', 'Arroces', /arroz|arroc|paella/],
    ['alta', 'Alta cocina', /alta cocina|autor|creativ|vanguard|degustaci|estrella|contempor/],
    ['italiana', 'Italiana y pizza', /italian|napolitan|roman|pizz|toscan|venecian|sicilian|pasta|ligur|emilian|piamont|lombard|apul|sard|trattor|osteri|milanes/],
    ['portuguesa', 'Portuguesa', /portugu|lisboet|alentej|minh|tasca|madeir/],
    ['mundo', 'Del mundo', /japon|sushi|chin|asi[aá]t|indi|thai|tailand|peruan|mexic|corean|vietnam|libanes|marroqu|fusi|argentin|nikkei|ramen|frances|internacional|hamburgues/],
    ['dulce', 'Dulces y desayunos', /pasteler|helader|churrer|dulce|desayun|chocolat/],
  ];
  const VOCES = 3;   // "Varias fuentes": al menos tantas voces distintas (guías, prensa, críticos)
  const FIJOS = { '*resena': ['Con reseña de Pablo', (r) => r.resena], '*plato': ['Con qué pedir', (r) => r.plato] };
  const TIPOS = { plato: ['entrante', 'principal', 'postre'], vino: ['vino'], bebida: ['cerveza', 'bebida', 'cafe'], menu: ['menu'] };
  let ZONAS_PRECIO = [];   // listas con algún sitio con carta

  // Etiquetas de Pablo de la lista abierta (las que tienen sentido: 2 o más sitios y sin abarcar la lista entera)
  function etiquetasDe(zid) {
    const todos = st.datos.filter((r) => r.zid === zid), n = new Map();
    todos.forEach((r) => { r.tags.forEach((t) => n.set(t, (n.get(t) ?? 0) + 1)); for (const f in FIJOS) if (FIJOS[f][1](r)) n.set(f, (n.get(f) ?? 0) + 1); });
    return [...n].filter(([f, k]) => st.f.sitios.has(`e:${f}`) || (k >= 2 && k < todos.length))
      .sort((a, b) => (a[0][0] === '*') - (b[0][0] === '*') || b[1] - a[1])
      .map(([f]) => [`e:${f}`, FIJOS[f]?.[0] ?? st.etiquetas.get(f) ?? f]);
  }
  const GRUPOS_F = {
    sitios: () => [
      ...(st.fZona ? [['Esta lista', etiquetasDe(st.fZona)]] : []),
      ['Cocina', FAMILIAS.map(([k, t]) => [`c:${k}`, t])],
      ['Precio', [['p25', 'Hasta 25 €'], ['p50', '25–50 €'], ['p51', 'Más de 50 €'], ['menu', 'Menú del día']]],
      ['Opiniones', [['voces', 'Varias fuentes'], ['critica', 'Crítica firmada'], ['google', 'Google 4,5+ (+900)']]],
      [AUTOR.split(' ')[0], [['chefs', 'Lo recomiendan chefs'], ['tuit', `Con tuit de ${AUTOR.split(' ')[0]}`]]],
    ].filter(([, fs]) => fs.length),
    platos: () => [
      ['Tipo', [['t:plato', 'Platos'], ['t:vino', 'Vinos'], ['t:bebida', 'Cervezas, cafés y bebidas'], ['t:menu', 'Menús']]],
      ['Lista', ZONAS_PRECIO.map((z) => [`z:${z}`, z])],
    ],
  };
  const filtros = () => st.f[st.eje];
  const nombreF = (k) => Object.values(GRUPOS_F).flatMap((g) => g()).flatMap(([, fs]) => fs).find(([x]) => x === k)?.[1] ?? k;
  function rasgos(r) {
    const p = PR.indice?.[r.id]?.orientativo, c = `${r.cocina} ${r.etiquetas}`.toLowerCase();
    return { ...Object.fromEntries(FAMILIAS.map(([k, , re]) => [`c:${k}`, re.test(c)])),
      p25: p && p[1] <= 25, p50: p && p[0] >= 20 && p[1] <= 55, p51: p && p[0] > 50, menu: !!PR.indice?.[r.id]?.menu_dia,
      voces: r.voces >= VOCES, critica: !!r.criticas, google: r.gtop, chefs: !!r.recomienda, tuit: !!r.tuits };
  }
  const cumple = (r) => {
    const t = r.rasgos ??= rasgos(r);
    return GRUPOS_F.sitios().every(([g, fs]) => {
      const on = fs.filter(([k]) => st.f.sitios.has(k));
      if (!on.length) return true;
      if (g === 'Esta lista') return r.zid !== st.fZona || on.some(([k]) => { const f = k.slice(2); return FIJOS[f] ? FIJOS[f][1](r) : r.tags.includes(f); });
      return on.some(([k]) => t[k]);
    });
  };
  // Las etiquetas pertenecen a una lista: al salir de ella, se quitan.
  function fijarZona(zid) {
    if (zid === st.fZona) return;
    st.fZona = zid;
    [...st.f.sitios].filter((k) => k.startsWith('e:')).forEach((k) => st.f.sitios.delete(k));
  }
  const tiposOn = () => [...st.f.platos].filter((k) => k.startsWith('t:')).map((k) => k.slice(2));
  const zonaOn = () => [...st.f.platos].find((k) => k.startsWith('z:'))?.slice(2);

  // ---------- Mapa ----------
  // Lee un .pmtiles entero la primera vez que se necesita. En producción, con un alojamiento
  // que admita peticiones por rangos (R2, Pages…), basta con new pmtiles.PMTiles(url).
  class Fichero {
    constructor(url) { this.url = url; }
    getKey() { return this.url; }
    async getBytes(offset, length) {
      this.buf ??= fetch(this.url).then((r) => r.arrayBuffer());
      return { data: (await this.buf).slice(offset, offset + length) };
    }
  }
  const protocolo = new pmtiles.Protocol();
  MAPAS.forEach((m) => protocolo.add(new pmtiles.PMTiles(new Fichero(m.url))));
  maplibregl.addProtocol('pmtiles', protocolo.tile);

  // Tipografías de los rótulos, guardadas en mapa/fuentes/. Los rangos que no tenemos
  // (alfabetos no latinos) se devuelven vacíos para que el mapa no se quede esperando.
  const FUENTES = { 'Noto Sans Regular': 'noto-regular', 'Noto Sans Medium': 'noto-medium', 'Noto Sans Italic': 'noto-italic' };
  const RANGOS = ['0-255', '256-511', '8192-8447'];
  maplibregl.addProtocol('fuentes', async ({ url }) => {
    const [, pila, rango] = url.match(/^fuentes:\/\/(.+)\/(\d+-\d+)$/);
    const dir = FUENTES[decodeURIComponent(pila).split(',')[0]] ?? 'noto-regular';
    if (!RANGOS.includes(rango)) return { data: new ArrayBuffer(0) };
    return { data: await (await fetch(`mapa/fuentes/${dir}/${rango}.pbf`)).arrayBuffer() };
  });

  async function estilo() {
    const capas = await (await fetch('mapa/capas.json')).json();
    const sources = {}, layers = [];
    MAPAS.forEach((m, i) => {
      sources[m.id] = {
        type: 'vector', tiles: [`pmtiles://${m.url}/{z}/{x}/{y}`],
        minzoom: m.minzoom ?? 0, maxzoom: m.maxzoom, ...(m.bounds && { bounds: m.bounds }),
        ...(i === 0 && { attribution: '© <a href="https://openstreetmap.org/copyright">OpenStreetMap</a> · Protomaps' }),
      };
      capas.forEach((l) => {
        if (i > 0 && l.type === 'background') return;
        layers.push({ ...l, id: `${m.id}:${l.id}`, ...(l.source && { source: m.id }), ...(i > 0 && { minzoom: Math.max(l.minzoom ?? 0, m.minzoom) }) });
      });
    });
    return { version: 8, glyphs: 'fuentes://{fontstack}/{range}', sources, layers };
  }

  let mapa;
  async function crearMapa() {
    mapa = new maplibregl.Map({
      container: 'mapa', style: await estilo(), ...INICIO, attributionControl: { compact: true },
    });
    mapa.on('error', (e) => console.warn('mapa:', e.error?.message ?? e));
    mapa.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    mapa.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true } }), 'bottom-right');
    await new Promise((ok) => mapa.on('load', ok));

    mapa.addSource('sitios', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, cluster: true, clusterRadius: 38, clusterMaxZoom: 11 });
    mapa.addLayer({ id: 'grupos', type: 'circle', source: 'sitios', filter: ['has', 'point_count'],
      paint: { 'circle-color': '#111', 'circle-radius': ['step', ['get', 'point_count'], 13, 10, 16, 50, 20, 200, 25], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
    mapa.addLayer({ id: 'grupos-n', type: 'symbol', source: 'sitios', filter: ['has', 'point_count'],
      layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': ['Noto Sans Medium'], 'text-size': 12, 'text-allow-overlap': true },
      paint: { 'text-color': '#fff' } });
    mapa.addLayer({ id: 'puntos', type: 'circle', source: 'sitios', filter: ['!', ['has', 'point_count']],
      paint: {
        'circle-color': ['case', ['get', 'chef'], '#e5322d', '#111'],
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 4.5, 15, 7],
        'circle-stroke-color': '#fff', 'circle-stroke-width': 2,
      } });
    mapa.addLayer({ id: 'sel', type: 'circle', source: 'sitios', filter: ['==', ['get', 'id'], ''],
      paint: { 'circle-radius': 14, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#111', 'circle-stroke-width': 2 } });
    mapa.addLayer({ id: 'puntos-n', type: 'symbol', source: 'sitios', filter: ['!', ['has', 'point_count']], minzoom: 12.5,
      layout: { 'text-field': ['get', 'nombre'], 'text-font': ['Noto Sans Medium'], 'text-size': 13, 'text-anchor': 'left', 'text-offset': [0.9, 0], 'text-optional': true },
      paint: { 'text-color': '#111', 'text-halo-color': '#fff', 'text-halo-width': 1.6 } });

    mapa.on('click', 'grupos', async (e) => {
      const f = e.features[0];
      const z = await mapa.getSource('sitios').getClusterExpansionZoom(f.properties.cluster_id);
      mapa.easeTo({ center: f.geometry.coordinates, zoom: z + 0.3 });
    });
    mapa.on('click', 'puntos', (e) => { location.hash = `s-${e.features[0].properties.id}`; });
    for (const l of ['grupos', 'puntos']) {
      mapa.on('mouseenter', l, () => { mapa.getCanvas().style.cursor = 'pointer'; });
      mapa.on('mouseleave', l, () => { mapa.getCanvas().style.cursor = ''; });
    }
    relleno();
  }

  // Puntos del mapa: los de la vista actual (todo, una lista o la lista del sitio abierto), con los filtros.
  function puntos(rs) {
    mapa?.getSource('sitios')?.setData({ type: 'FeatureCollection', features: rs.map((r) => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: [r.lng, r.lat] },
      properties: { id: r.id, nombre: r.nombre, chef: !!r.recomienda },
    })) });
  }
  // Etiquetas con precio (vista de un plato): marcadores propios, encima del mapa en gris.
  let marcas = [];
  function pines(lista) {
    marcas.forEach((m) => m.remove()); marcas = [];
    for (const [r, texto] of lista) {
      const el = document.createElement('button'); el.className = 'pin'; el.textContent = texto; el.setAttribute('aria-label', `${r.nombre}, ${texto}`);
      el.addEventListener('click', (e) => { e.stopPropagation(); location.hash = `s-${r.id}`; });
      marcas.push(new maplibregl.Marker({ element: el }).setLngLat([r.lng, r.lat]).addTo(mapa));
    }
  }

  // La tarjeta tapa parte del mapa: se le dice al mapa para que centre en la zona que se ve.
  const hueco = () => {
    if (!movil()) return { top: 70, bottom: 10, left: PANEL + 10, right: 10 };
    const h = $('hoja'); return { top: 64, bottom: Math.min(innerHeight * 0.7, h.offsetHeight * (1 - altura())) + 10, left: 0, right: 0 };
  };
  function relleno() { mapa?.setPadding(hueco()); }
  const INICIOS = { 'España': { center: [-3.7, 40.0], zoom: 5.2 }, 'Portugal': { center: [-8.2, 39.6], zoom: 5.8 }, 'Italia': { center: [12.5, 42.5], zoom: 5.2 } };
  function volar(c) { if (!mapa) return; relleno(); mapa.flyTo({ ...c, zoom: movil() ? c.zoom - 0.6 : c.zoom, duration: 800 }); }
  function encuadrar(rs, max = 13) {
    if (!mapa || !rs.length) return;
    relleno();
    if (rs.length === 1) return mapa.flyTo({ center: [rs[0].lng, rs[0].lat], zoom: Math.max(mapa.getZoom(), Math.min(max, 15)), duration: 800 });
    const b = new maplibregl.LngLatBounds();
    rs.forEach((r) => b.extend([r.lng, r.lat]));
    mapa.fitBounds(b, { padding: 40, maxZoom: max, duration: 800 });
  }
  function marcar(id) {
    mapa?.getLayer('sel') && mapa.setFilter('sel', ['==', ['get', 'id'], id ?? '']);
  }

  // Puntuaciones de terceros, cada una enlazada a su fuente. Nombres cortos para que quepan en una línea.
  const CORTO = { 'google maps': 'Google', 'guia michelin': 'Michelin', 'guia repsol': 'Repsol', 'eltenedor': 'TheFork' };
  function notas(r) {
    const ps = (r.puntuaciones ?? '').split('\n').filter(Boolean).map((l) => l.split('|'));
    if (!ps.length) return '';
    const fecha = ps.map((p) => p[5]).filter(Boolean).sort().pop();
    const mes = fecha && new Date(fecha).toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });
    return `<div class="notas">${ps.map(([f, nota, escala, n, url_]) => `<a href="${url(url_)}" target="_blank" rel="noopener">
      <b>${esc(nota)}${escala ? `<small>/${esc(escala)}</small>` : ''}</b>
      <span>${esc(CORTO[slug(f).replace(/-/g, ' ')] ?? f)}${n ? ` · ${num(+n)}` : ''}</span></a>`).join('')}</div>
      ${mes ? `<p class="notas-fecha">Valoraciones de terceros, consultadas en ${esc(mes)}</p>` : ''}`;
  }

  // Críticas firmadas de terceros: cita breve, quién la firma, nota, año y enlace. Nunca se mezclan con lo de Pablo.
  const CRIT = ['fuente', 'autor', 'nota', 'escala', 'fecha', 'url', 'titular'];
  const leerCriticas = (v) => String(v ?? '').split('\n').filter(Boolean).map((l) => Object.fromEntries(l.split('|').map((x, i) => [CRIT[i], x])));
  function criticas(r) {
    const cs = leerCriticas(r.criticas);
    if (!cs.length) return '';
    return `<div class="criticas"><h3>Qué dicen otros</h3>${cs.map((c) => `<blockquote class="critica">
      ${c.titular ? `<p>“${esc(c.titular)}”</p>` : ''}
      <a href="${url(c.url)}" target="_blank" rel="noopener">${esc([c.autor, c.fuente].filter(Boolean).join(' · '))}${c.nota ? ` · <b>${esc(c.nota)}${c.escala ? `/${esc(c.escala)}` : ''}</b>` : ''}${c.fecha ? ` · ${/^\d{4}$/.test(c.fecha) ? 'hasta ' : ''}${esc(c.fecha.slice(0, 4))}` : ''}</a></blockquote>`).join('')}</div>`;
  }

  // Informe: apartados "## Título" con texto; el de fuentes se muestra como enlaces discretos.
  // Solo se enlaza lo que sea http(s): un "javascript:" en el CSV no debe poder ejecutarse.
  const url = (u) => (/^https?:\/\//i.test(String(u ?? '').trim()) ? esc(String(u).trim()) : '#');
  const dominio = (u) => { try { const h = new URL(u).hostname.replace(/^www\./, ''); return /(^|\.)google\.|goo\.gl$/.test(h) ? 'Google Maps' : h; } catch { return u; } };
  function informe(r) {
    return `<div class="informe">${r.informe.split(/^## /m).filter((x) => x.trim()).map((b) => {
      const [titulo, ...resto] = b.split('\n'), cuerpo = resto.join('\n').trim();
      if (/^fuentes/i.test(titulo)) {
        // Primero las voces (con su nombre), luego el resto; las granjas de contenido no se enlazan.
        const a = (f) => `<a href="${url(f.u)}" target="_blank" rel="noopener">${esc(f.tipo === 'voz' ? f.nombre : /x\.com|twitter\.com/.test(f.u) ? 'X' : dominio(f.u))}</a>`;
        const voces = r.fuentes.filter((f) => f.tipo === 'voz'), resto = r.fuentes.filter((f) => f.tipo !== 'voz' && f.tipo !== 'granja');
        if (!voces.length && !resto.length) return '';
        return `<p class="fuentes">${voces.length ? `Fuentes: ${voces.map(a).join(', ')}` : ''}${voces.length && resto.length ? ' · ' : ''}${resto.length ? `${voces.length ? 'también' : 'Fuentes:'} ${resto.map(a).join(', ')}` : ''}</p>`;
      }
      return `<h3>${esc(titulo)}</h3>${cuerpo.split(/\n\s*\n/).map((x) => `<p>${esc(x)}</p>`).join('')}`;
    }).join('')}</div>`;
  }

  // ---------- Precios de las cartas (data/precios/, ver DECISIONES.md) ----------
  // Se cargan aparte y solo cuando hacen falta: el índice (precio orientativo de cada sitio) al arrancar, la carta de un
  // sitio al pedirla, y para buscar, la lista de nombres y el trozo de resumen del plato elegido.
  const PR = { indice: null, nombres: null, json: new Map() };
  const pj = (ruta) => { if (!PR.json.has(ruta)) PR.json.set(ruta, fetch(`data/precios/${ruta}`).then((r) => (r.ok ? r.json() : null)).catch(() => null)); return PR.json.get(ruta); };
  const eur = (n) => `${Number(n).toLocaleString('es-ES', { useGrouping: 'always', minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })} €`;
  const mesAnio = (f) => new Date(f).toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });
  const UNI = { racion: 'ración', media: 'media', tapa: 'tapa', pintxo: 'pintxo', unidad: 'unidad', kg: 'kg', '100g': '100 g', persona: 'por persona', copa: 'copa', botella: 'botella', menu: 'menú', otro: '' };

  function precioFicha(r) {
    const p = PR.indice?.[r.id]; if (!p) return '';
    const datos = [p.orientativo && `<b>${p.orientativo[0]}–${p.orientativo[1]} €</b> por persona, sin bebida`, p.menu_dia && `menú del día <b>${eur(p.menu_dia)}</b>`, p.degustacion && `degustación <b>${eur(p.degustacion)}</b>`].filter(Boolean);
    const anios = p.anios.length > 1 ? `, con precios de ${p.anios[0]} a ${p.anios.at(-1)}` : '';
    return `<div class="precio"><h3>Precio</h3>${datos.length ? `<p>${datos.join(' · ')}</p>` : ''}
      <p class="notas-fecha">Según la carta de ${p.origen === 'archivo' ? 'su web guardada en Internet Archive' : 'su web'}, ${esc(mesAnio(p.fecha))}${anios}.</p>
      <div id="muestra"></div><button class="ver-carta" data-carta="${esc(r.id)}">Ver carta (${num(p.lineas)} precios)</button><div class="carta" id="carta"></div></div>`;
  }
  async function verCarta(id) {
    const caja = $('carta'); if (!caja) return;
    if (caja.innerHTML) { caja.innerHTML = ''; return; }
    caja.innerHTML = '<p class="vacio">Cargando…</p>';
    const s = await pj(`sitio/${id}.json`); if (!s) { caja.innerHTML = '<p class="vacio">No se ha podido cargar.</p>'; return; }
    // Precio anterior de cada línea (la primera vez que aparece con otro precio en años anteriores).
    // La carta de hoy puede venir en varias páginas (comida, vinos, bebidas): se juntan las de la fecha más reciente.
    const hoy = s.cartas.filter((c) => c.fecha === s.cartas[0].fecha), c = hoy[0];
    const antes = new Map();
    for (const v of s.cartas.filter((x) => x.fecha < c.fecha)) for (const l of v.lineas) { const k = `${l.comun}|${l.unidad}`; if (!antes.has(k)) antes.set(k, [l.precio, v.fecha.slice(0, 4)]); }
    const secciones = new Map(), vistas = new Set();
    hoy.flatMap((x) => x.lineas).filter((l) => { const k = `${l.nombre}|${l.precio}`; return !vistas.has(k) && vistas.add(k); }).forEach((l) => { const k = l.seccion || (l.categoria === 'vino' ? 'Vinos' : 'Carta'); if (!secciones.has(k)) secciones.set(k, []); secciones.get(k).push(l); });
    caja.innerHTML = `<p class="notas-fecha">${hoy.map((x, i) => `<a href="${url(x.archivo ?? x.url)}" target="_blank" rel="noopener">${i ? `página ${i + 1}` : `Carta de ${esc(mesAnio(c.fecha))}`}</a>`).join(' · ')}${antes.size ? ' · entre paréntesis, el precio anterior' : ''}</p>` +
      [...secciones].map(([sec, ls]) => `<details${secciones.size < 4 ? ' open' : ''}><summary>${esc(sec)} <span>${ls.length}</span></summary><ul>${ls.map((l) => {
        const a = antes.get(`${l.comun}|${l.unidad}`), u = UNI[l.unidad];
        return `<li><span>${esc(l.nombre)}${u && !['racion', 'unidad'].includes(l.unidad) ? ` <i>${esc(u)}</i>` : ''}</span><b>${eur(l.precio)}${a && a[0] !== l.precio ? ` <i>(${eur(a[0])} en ${a[1]})</i>` : ''}</b></li>`;
      }).join('')}</ul></details>`).join('');
  }

  // ---------- Piezas de la tarjeta ----------
  const ICONO = {
    atras: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
    filtro: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>',
    cruz: (t) => `<svg width="${t}" height="${t}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>`,
  };
  // Fila del título: volver (si hay a dónde), título y, a la derecha, el filtro (solo icono)
  const titular = (t, { atras = true, grande = false, filtro = true } = {}) =>
    `<div class="titular${grande ? ' grande' : ''}">${atras ? `<button class="atras" data-atras aria-label="Volver">${ICONO.atras}</button>` : ''}<h1>${esc(t)}</h1>` +
    (filtro ? `<button class="icono${filtros().size ? ' activo' : ''}" data-abrir-filtros aria-label="Filtrar">${ICONO.filtro}${filtros().size ? `<i>${filtros().size}</i>` : ''}</button>` : '') + '</div>';
  // Debajo: los filtros activos y, al final, el recuento (es su consecuencia)
  const activos = (cuenta) => (filtros().size ? `<div class="chips">${[...filtros()].map((f) => `<button class="chip" data-quitar="${esc(f)}">${esc(nombreF(f))}${ICONO.cruz(12)}</button>`).join('')}</div>` : '') + `<p class="cuenta">${cuenta}</p>`;
  const fila = (attr, izq, der) => `<button class="fila" ${attr}><span>${izq}</span>${der}</button>`;
  const mayus = (s) => s[0].toUpperCase() + s.slice(1);

  // ---------- Vistas: sitios ----------
  function vistaInicio() {
    const vs = st.datos.filter(cumple), z = new Map();
    vs.forEach((r) => z.set(r.zid, (z.get(r.zid) ?? 0) + 1));
    puntos(vs); pines([]); marcar(null); volar(INICIO);
    const listas = (g) => [...new Map(st.datos.filter((r) => r.grupo === g).map((r) => [r.zid, r.zona]))].sort((a, b) => a[1].localeCompare(b[1], 'es'));
    const f = ([zid, n], t = n) => `<a class="fila${z.get(zid) ? '' : ' vacia'}" href="#${esc(zid)}"><span>${esc(t)}</span><small>${num(z.get(zid) ?? 0)}</small></a>`;
    return titular(`Las listas de ${AUTOR.split(' ')[0]}`, { atras: false, grande: true }) + activos(`${num(vs.length)} sitios`) +
      GRUPOS.map((g) => { const ls = listas(g); if (!ls.length) return '';
        return ls.length === 1 ? `<h3>&nbsp;</h3>${f(ls[0], g)}` : `<h3>${esc(g)}</h3><div class="rejilla">${ls.map((x) => f(x)).join('')}</div>`; }).join('');
  }
  function vistaLista(zid) {
    const todos = st.datos.filter((r) => r.zid === zid), rs = todos.filter(cumple).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    puntos(rs); pines([]); marcar(null); encuadrar(rs.length ? rs : todos);
    return titular(todos[0].zona) + activos(rs.length === todos.length ? `${num(rs.length)} sitios` : `${num(rs.length)} de ${num(todos.length)} sitios`) +
      `<ul class="sitios">${rs.map((r) => { const p = PR.indice?.[r.id]?.orientativo;
        return `<li><a class="fila" href="#s-${esc(r.id)}"><span>${esc(r.nombre)}${r.recomienda ? ' <i class="punto" title="Recomendado por chefs"></i>' : ''}${r.plato ? `<small class="linea2">${esc(r.plato)}</small>` : ''}</span><small>${p ? `${p[0]}–${p[1]} €` : esc(r.localidad !== r.zona ? r.localidad : '')}</small></a></li>`; }).join('')}</ul>` +
      (rs.length ? '' : `<p class="vacio">Ningún sitio de ${esc(todos[0].zona)} cumple estos filtros.</p>`);
  }
  function vistaSitio(id) {
    const r = st.datos.find((x) => x.id === id);
    const lista = st.datos.filter((x) => x.zid === r.zid && (x.id === id || cumple(x)));
    puntos(lista); pines([]); marcar(r.id); encuadrar([r], 15);
    const datos = [r.cocina && mayus(r.cocina), r.precio].filter(Boolean).join(' · ');
    const acciones = [
      ['Cómo llegar', r.maps, 'prin'], r.reservas && ['Reservar', r.reservas], r.web && ['Web', r.web], r.instagram && ['Instagram', r.instagram],
      r.telefono && ['Llamar', `tel:${r.telefono.replace(/[^+\d]/g, '')}`],
    ].filter(Boolean);
    const extra = [['Google Maps', r.maps], ...(r.enlaces ?? '').split('\n').filter(Boolean).map((l) => l.split('|'))];
    const enlace = (u) => (/^tel:\+?\d+$/.test(u) ? esc(u) : url(u));
    if (PR.indice?.[id]) setTimeout(() => muestraCarta(id), 0);
    return `<div class="ficha">${r.foto ? `<img class="foto" src="${url(r.foto)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
      ${titular(r.nombre, { filtro: false })}
      <p class="donde">${esc(r.localidad && r.localidad !== r.zona ? `${r.localidad} · ` : '')}<a href="#${esc(r.zid)}">${esc(r.zona)}</a>${datos ? ` · ${esc(datos)}` : ''}</p>
      <div class="acciones">${acciones.map(([t, u, c]) => `<a class="${c ?? ''}" href="${enlace(u)}" target="_blank" rel="noopener">${esc(t)}</a>`).join('')}</div>
      ${r.plato ? `<p class="pide">Pide: <b>${esc(r.plato)}</b></p>` : ''}
      ${r.recomienda ? `<p class="recom">Recomendado por ${esc(r.recomienda)}</p>` : ''}
      ${r.nota ? `<p>${esc(r.nota)}</p>` : ''}
      ${(r.tuits ?? '').split('\n').filter(Boolean).map((l) => { const [f, u, ...t] = l.split('|');
        return `<blockquote class="tuit">${t.join('|').split('\\n').filter((x) => x.trim()).map((x) => `<p>${esc(x)}</p>`).join('')}
          <a href="${url(u)}" target="_blank" rel="noopener">${esc(AUTOR)} en X · ${esc(new Date(f).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' }))}</a></blockquote>`; }).join('')}
      ${r.resena ? `<div class="resena">${r.resena.split(/\n\s*\n/).map((p) => `<p>${esc(p)}</p>`).join('')}<p class="firma-resena">${esc(AUTOR)}</p></div>` : ''}
      ${notas(r)}
      ${criticas(r)}
      ${precioFicha(r)}
      ${r.informe ? informe(r) : r.descripcion ? `<p class="desc">${esc(r.descripcion)}</p>` : ''}
      ${r.tags.length ? `<p class="tags">${r.tags.map((t) => `<a href="#${esc(r.zid)}" data-etq="${esc(t)}">${esc(st.etiquetas.get(t) ?? t)}</a>`).join('')}</p>` : ''}
      <div class="datos">
        ${r.horario ? `<p><span>Horario</span><span class="v">${r.horario.split(/\s*[·\n]\s*/).map(esc).join('<br>')}</span></p>` : ''}
        ${r.direccion ? `<p><span>Dirección</span>${esc(r.direccion)}</p>` : ''}
      </div>
      <p class="enlaces">${extra.map(([t, u]) => `<a href="${enlace(u)}" target="_blank" rel="noopener">${esc(t)}</a>`).join('')}</p></div>`;
  }
  // En la ficha, unos cuantos platos de su carta: cada uno lleva a compararlo con otros sitios.
  async function muestraCarta(id) {
    const caja = $('muestra'), s = await pj(`sitio/${id}.json`);
    if (!caja || !s || st.r.id !== id) return;
    const hoy = s.cartas.filter((c) => c.fecha === s.cartas[0].fecha).flatMap((c) => c.lineas).filter((l) => ['entrante', 'principal', 'postre', 'vino', 'cerveza'].includes(l.categoria));
    const ls = [...new Map(hoy.map((l) => [l.comun, l])).values()].slice(0, 6);
    if (ls.length) caja.innerHTML = ls.map((l) => fila(`data-plato="${esc(l.comun)}"`, esc(l.nombre), `<b>${eur(l.precio)}</b>`)).join('') + '<p class="notas-fecha">Toca un plato para compararlo con otros sitios.</p>';
  }

  // ---------- Vistas: platos y vinos ----------
  async function cargarNombres() { PR.nombres ??= (await pj('nombres.json')) ?? []; return PR.nombres; }
  async function vistaPlatos() {
    puntos([]); pines([]); marcar(null); volar(INICIO);
    const ns = await cargarNombres(), ts = tiposOn(), z = zonaOn();
    const SEC = [['Platos', 'plato'], ['Vinos', 'vino'], ['Cervezas, cafés y bebidas', 'bebida'], ['Menús', 'menu']].filter(([, k]) => !ts.length || ts.includes(k));
    let total = 0;
    const html = SEC.map(([t, k]) => { const xs = ns.filter(([, c, n]) => TIPOS[k].includes(c) && n >= 2); total += xs.length;
      return xs.length ? `<h3>${t}</h3>${xs.slice(0, ts.length ? 60 : 8).map(([n, , c]) => fila(`data-plato="${esc(n)}"`, esc(n), `<small>${num(c)} sitios</small>`)).join('')}` : ''; }).join('');
    return titular('Platos y vinos', { atras: false, grande: true }) +
      activos(`${num(total)} ${ts.length === 1 ? { plato: 'platos', vino: 'vinos', bebida: 'bebidas', menu: 'menús' }[ts[0]] : 'nombres'}`) +
      `<p class="sub">Lo que cuestan en las cartas${z ? ` de ${esc(z)}` : ` de ${num(Object.keys(PR.indice ?? {}).length)} sitios`} y cómo han cambiado con los años. Busca uno con la lupa o elige.</p>` + html;
  }
  const UNID = { racion: 'la ración', media: 'la media', tapa: 'la tapa', pintxo: 'el pintxo', unidad: 'la unidad', kg: 'el kilo', '100g': 'los 100 g', persona: 'por persona', copa: 'la copa', botella: 'la botella', menu: 'el menú', otro: '' };
  async function vistaPlato(nombre) {
    puntos([]); marcar(null);
    const d = (await pj(`resumen/${(slug(nombre) || '_').slice(0, 2)}.json`))?.[nombre];
    if (!d) { pines([]); return titular(mayus(nombre)) + `<p class="vacio">Aún no hay precios de “${esc(nombre)}”.</p>`; }
    // Unidades (ración, media, copa…): la que más años tiene, salvo que se elija otra.
    const us = Object.entries(d.u).sort((a, b) => Object.keys(b[1]['*'] ?? {}).length - Object.keys(a[1]['*'] ?? {}).length || JSON.stringify(b[1]).length - JSON.stringify(a[1]).length);
    const [u, z] = us.find(([x]) => x === st.unidad) ?? us[0];
    const zf = zonaOn(), clave = zf && z[zf] ? zf : '*';
    // La evolución solo con los años que tienen al menos 3 sitios: con uno o dos, la mediana es ruido.
    const todos = Object.entries(z[clave] ?? {}).sort(), fiables = todos.filter(([, v]) => v[0] >= 3);
    const serie = fiables.length ? fiables : todos.slice(-1), ult = serie.at(-1), pri = serie[0];
    // Subida: la de los mismos sitios (mediana de la subida anual de cada uno), no la de medianas de sitios distintos.
    const sube = d.s?.[u] ?? null;
    // Evolución: mediana por año y, en gris, del cuartil bajo al alto.
    const W = 440, H = 110, xs = (i) => (serie.length > 1 ? (i / (serie.length - 1)) * (W - 30) + 15 : W / 2);
    const vals = serie.flatMap(([, v]) => [v[2], v[3]]), lo = Math.min(...vals) * 0.9, hi = Math.max(...vals) * 1.08, ys = (v) => H - 18 - ((v - lo) / (hi - lo || 1)) * (H - 36);
    const banda = serie.map(([, v], i) => `${xs(i)},${ys(v[3])}`).join(' ') + ' ' + serie.map(([, v], i) => `${xs(i)},${ys(v[2])}`).reverse().join(' ');
    const svg = `<svg class="linea" viewBox="0 0 ${W} ${H}" role="img" aria-label="Mediana por año"><polygon points="${banda}" fill="#efefef"/><polyline points="${serie.map(([, v], i) => `${xs(i)},${ys(v[1])}`).join(' ')}" fill="none" stroke="#111" stroke-width="2"/>${serie.map(([a, v], i) => `<circle cx="${xs(i)}" cy="${ys(v[1])}" r="3.5" fill="#111"><title>${a}: ${eur(v[1])} (${v[0]} ${v[0] === 1 ? 'sitio' : 'sitios'})</title></circle><text x="${xs(i)}" y="${H - 2}" font-size="11" text-anchor="middle" fill="#8a8a8a">${a}</text>`).join('')}</svg>`;
    const zonas = Object.entries(z).filter(([k]) => k !== '*').map(([k, a]) => { const y = Object.keys(a).sort().pop(); return [k, a[y][1]]; }).sort((a, b) => a[1] - b[1]);
    const maxz = Math.max(...zonas.map((x) => x[1])), donde = [];
    for (const [k] of zonas) if (clave === '*' || k === clave) for (const [id, anio, precio, uu] of (((await pj(`zona/${slug(k)}.json`)) ?? {})[nombre] ?? [])) if (uu === u) donde.push([id, anio, precio]);
    donde.sort((a, b) => a[2] - b[2]);
    const ss = donde.map(([id, , p]) => [st.datos.find((x) => x.id === id), p]).filter(([r]) => r);
    pines(ss.map(([r, p]) => [r, eur(p)])); if (ss.length) encuadrar(ss.map(([r]) => r), 11); else volar(INICIO);
    return titular(mayus(nombre)) + activos(`${num(ss.length)} ${ss.length === 1 ? 'sitio' : 'sitios'}`) +
      (us.length > 1 ? `<div class="unidades">${us.map(([x]) => `<button data-unidad="${esc(x)}" aria-pressed="${x === u}">${esc(mayus(UNI[x] || 'otro'))}</button>`).join('')}</div>` : '') +
      (zf && clave === '*' ? `<p class="sub">Aún no hay precios en ${esc(zf)}; abajo, todas las listas.</p>` : '') +
      `<div class="cifra"><b>${eur(ult[1][1])}</b><span>${UNID[u] ?? ''}, mediana ${ult[0]}</span></div>
      <p class="sub">Entre ${eur(ult[1][2])} y ${eur(ult[1][3])} en la mitad de los sitios</p>
      ${sube ? `<span class="sube" title="Comparando cada sitio consigo mismo: mediana de la subida anual de los ${num(sube[1])} sitios con este plato en dos o más años">${sube[0] >= 0 ? '+' : ''}${num(sube[0])} % al año · ${num(sube[1])} sitios, ${sube[2]}–${sube[3]}</span>` : ''}
      <h3>Evolución</h3>${svg}
      ${zonas.length > 1 && clave === '*' ? `<h3>Por lista</h3><ul class="barras">${zonas.map(([k, m]) => `<li><span>${esc(k)}</span><i style="width:${(m / maxz) * 100}%"></i><b>${eur(m)}</b></li>`).join('')}</ul>` : ''}
      <h3>Dónde, de más barato a más caro</h3>${ss.map(([r, p]) => `<a class="fila" href="#s-${esc(r.id)}"><span>${esc(r.nombre)}<small class="linea2">${esc(r.zona)} · carta de ${donde.find((x) => x[0] === r.id)[1]}</small></span><b>${eur(p)}</b></a>`).join('')}
      <p class="notas-fecha">Precios de las cartas publicadas por cada restaurante, en su web o en copias de Internet Archive.</p>`;
  }

  // ---------- Búsqueda única: platos y vinos, sitios y listas ----------
  async function buscar(q) {
    const s = slug(q), caja = $('resultados');
    if (s.length < 2) { caja.innerHTML = '<p class="vacio">Prueba con “croquetas”, “Lakasa”, “Asturias” o “ribera”.</p>'; return; }
    const ns = await cargarNombres(); if (slug($('q').value) !== s) return;
    const pla = ns.filter(([n]) => slug(n).includes(s)).slice(0, 6);
    const sit = st.datos.filter((r) => r.busca.includes(s)).sort((a, b) => slug(b.nombre).includes(s) - slug(a.nombre).includes(s)).slice(0, 30);
    const lis = [...new Map(st.datos.map((r) => [r.zid, r.zona]))].filter(([, z]) => slug(z).includes(s)).slice(0, 4);
    const g = (t, xs) => (xs ? `<h3>${t}</h3>${xs}` : '');
    caja.innerHTML = g('Listas', lis.map(([zid, z]) => `<a class="fila" href="#${esc(zid)}"><span>${esc(z)}</span><small>lista</small></a>`).join('')) +
      g('Platos y vinos', pla.map(([n, , k]) => fila(`data-plato="${esc(n)}"`, esc(n), `<small>precios en ${num(k)} sitios</small>`)).join('')) +
      g('Sitios', sit.map((r) => `<a class="fila" href="#s-${esc(r.id)}"><span>${esc(r.nombre)}${r.plato ? `<small class="linea2">${esc(r.plato)}</small>` : ''}</span><small>${esc(r.localidad || r.zona)}</small></a>`).join('')) ||
      '<p class="vacio">Nada con ese nombre.</p>';
  }

  // ---------- Capas: menú, búsqueda, filtros ----------
  function abrir(id) {
    cerrarCapas();
    $(id).classList.add('abierta'); $('capa').classList.add('abierta', id === 'filtros' ? 'clara' : 'oscura');
    if (id === 'busqueda') { $('q').value = ''; buscar(''); setTimeout(() => $('q').focus(), 50); }
  }
  function cerrarCapas() { document.querySelectorAll('.modal.abierta, .capa.abierta').forEach((x) => x.classList.remove('abierta', 'clara', 'oscura')); }
  // Filtros: grupos y, al lado (escritorio) o debajo (móvil), sus opciones. Se aplican al tocarlas.
  function pintarFiltros() {
    const grupos = GRUPOS_F[st.eje](); st.cat = Math.min(st.cat, grupos.length - 1);
    const [, ops] = grupos[st.cat], de = (k) => grupos.findIndex(([, fs]) => fs.some(([x]) => x === k));
    $('filtros').innerHTML = `<div class="cats"><div class="carril">${grupos.map(([t], i) => `<button data-cat="${i}" aria-pressed="${i === st.cat}">${esc(t)}${[...filtros()].some((k) => de(k) === i) ? '<i></i>' : ''}</button>`).join('')}</div>
      <button class="cerrar" data-cerrar aria-label="Cerrar filtros">${ICONO.cruz(18)}</button></div>
      <div class="opciones">${ops.map(([k, t]) => `<button data-f="${esc(k)}" aria-pressed="${filtros().has(k)}">${esc(t)}</button>`).join('')}</div>`;
  }

  // ---------- Hoja inferior (móvil): tres alturas, se arrastra desde el asa o el título ----------
  const ALTURAS = [0.86, 0.45, 0];   // fracción oculta: asomada, media, casi completa
  const altura = () => parseFloat($('hoja').style.getPropertyValue('--y')) / 100 || 0.45;
  function fijar(f) { $('hoja').style.setProperty('--y', `${f * 100}%`); setTimeout(relleno, 360); }
  (() => {
    let y0, t0, f0, h;
    const ini = (e) => { if (!movil()) return; y0 = e.clientY; t0 = performance.now(); f0 = altura(); h = $('hoja').offsetHeight; $('hoja').classList.add('arrastrando'); };
    const mov = (e) => { if (y0 != null) $('hoja').style.setProperty('--y', `${Math.min(0.9, Math.max(0, f0 + (e.clientY - y0) / h)) * 100}%`); };
    const fin = (e) => {
      if (y0 == null) return;
      $('hoja').classList.remove('arrastrando');
      const f = altura() + ((e.clientY - y0) / (performance.now() - t0 || 1)) * 0.25;   // con inercia
      fijar(ALTURAS.reduce((a, b) => (Math.abs(b - f) < Math.abs(a - f) ? b : a))); y0 = null;
    };
    $('asa').addEventListener('pointerdown', ini);
    $('cuerpo').addEventListener('pointerdown', (e) => { if (e.target.closest('.titular') && !e.target.closest('button, a')) ini(e); });
    addEventListener('pointermove', mov); addEventListener('pointerup', fin); addEventListener('pointercancel', fin);
  })();

  // ---------- Navegación por la dirección: #zona, #s-sitio, #platos, #platos/<nombre> ----------
  // (#precios… de versiones anteriores sigue funcionando)
  function leerRuta() {
    const h = decodeURIComponent(location.hash.slice(1));
    if (/^(platos|precios)(\/|$)/.test(h)) {
      const [, nombre, zona] = h.split('/');
      if (zona) { const z = ZONAS_PRECIO.find((x) => slug(x) === zona); if (z) { [...st.f.platos].filter((k) => k.startsWith('z:')).forEach((k) => st.f.platos.delete(k)); st.f.platos.add(`z:${z}`); } }
      return nombre ? { v: 'plato', nombre } : { v: 'platos' };
    }
    if (h.startsWith('s-') && st.datos.some((r) => r.id === h.slice(2))) return { v: 'sitio', id: h.slice(2) };
    if (st.datos.some((r) => r.zid === h)) return { v: 'lista', zid: h };
    return { v: 'inicio' };
  }
  // Pila propia para que «volver» use el historial cuando se llegó navegando, y si no, suba un nivel.
  const pila = [];
  function alCambiar() {
    const h = location.hash;
    if (pila.at(-2) === h) pila.pop(); else pila.push(h);
    st.r = leerRuta();
    if (st.r.v === 'plato' && st.r.nombre !== st.platoAntes) { st.unidad = null; st.platoAntes = st.r.nombre; }
    const eje = st.r.v === 'platos' || st.r.v === 'plato' ? 'platos' : st.r.v === 'sitio' ? st.eje : 'sitios';
    fijarZona(st.r.v === 'lista' ? st.r.zid : st.r.v === 'sitio' ? st.datos.find((r) => r.id === st.r.id).zid : null);
    ponerEje(eje);
    cerrarCapas();
    pintar();
  }
  function atras() {
    if (pila.length > 1) return history.back();
    const r = st.r;
    location.hash = r.v === 'sitio' ? st.datos.find((x) => x.id === r.id).zid : r.v === 'plato' ? 'platos' : '';
  }
  function ponerEje(e) {
    st.eje = e;
    document.querySelectorAll('[data-eje]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.eje === e));
    document.body.classList.toggle('en-platos', e === 'platos');
    $('modo').classList.remove('abierto');
  }

  let turno = 0;
  async function pintar() {
    const yo = ++turno, r = st.r;
    const html = r.v === 'sitio' ? vistaSitio(r.id) : r.v === 'lista' ? vistaLista(r.zid) : r.v === 'plato' ? await vistaPlato(r.nombre) : r.v === 'platos' ? await vistaPlatos() : vistaInicio();
    if (yo !== turno) return;   // llegó otra navegación mientras se cargaba
    $('cuerpo').innerHTML = html; $('cuerpo').scrollTop = 0;
    if (r.v !== 'inicio' && r.v !== 'platos' && movil() && altura() > 0.5) fijar(0.45);
    if ($('filtros').classList.contains('abierta')) pintarFiltros();
  }

  // ---------- Eventos ----------
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button, a'); if (!b) return;
    const d = b.dataset;
    if (b.id === 'abrir-menu') return abrir('menu');
    if (b.id === 'abrir-busqueda') return abrir('busqueda');
    if (b.id === 'copiar-mcp') {
      const u = `${location.origin}/mcp`;
      navigator.clipboard?.writeText(u).catch(() => {});
      $('ayuda-mcp').hidden = false;
      $('ayuda-mcp').innerHTML = `Copiado: <b>${esc(u)}</b>. Añádelo como conector en Claude o ChatGPT y pregúntale por sitios, platos o precios.`;
      return;
    }
    if ('abrirFiltros' in d) { pintarFiltros(); return abrir('filtros'); }
    if (d.eje) {
      // En móvil, la burbuja del modo primero se abre; se elige con el segundo toque.
      if (movil() && !$('modo').classList.contains('abierto')) { $('modo').classList.add('abierto'); return; }
      $('modo').classList.remove('abierto');
      const h = d.eje === 'platos' ? '#platos' : '#';
      if (location.hash === h || (h === '#' && !location.hash)) { ponerEje(d.eje); return pintar(); }
      location.hash = h; return;
    }
    if (d.cat) { st.cat = +d.cat; return pintarFiltros(); }
    if (d.f) {
      const f = filtros(), k = d.f;
      if (f.has(k)) f.delete(k);
      else { if (k.startsWith('z:')) [...f].filter((x) => x.startsWith('z:')).forEach((x) => f.delete(x)); f.add(k); }   // una sola lista a la vez
      return pintar();
    }
    if ('cerrar' in d) return cerrarCapas();
    if (d.quitar) { filtros().delete(d.quitar); return pintar(); }
    if ('atras' in d) return atras();
    if (d.unidad) { st.unidad = d.unidad; return pintar(); }
    if (d.plato) { e.preventDefault(); location.hash = `platos/${encodeURIComponent(d.plato)}`; return; }
    if (d.etq) { st.f.sitios.add(`e:${d.etq}`); return; }   // el enlace lleva a su lista, ya filtrada
    if (d.carta) return verCarta(d.carta);
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('#modo')) $('modo').classList.remove('abierto'); });
  $('capa').addEventListener('click', cerrarCapas);
  let espera;
  $('q').addEventListener('input', (e) => { clearTimeout(espera); espera = setTimeout(() => buscar(e.target.value), 120); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') cerrarCapas(); });
  addEventListener('hashchange', alCambiar);
  addEventListener('resize', relleno);

  // ---------- Arranque ----------
  Promise.all([
    fetch(DATOS).then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); }),
    fetch(ETIQUETAS).then((r) => (r.ok ? r.text() : '')).catch(() => ''),
    fetch(DOMINIOS_CSV).then((r) => (r.ok ? r.text() : '')).catch(() => ''),
    pj('indice.json'),
    crearMapa(),
  ]).then(([txt, etq, doms, indice]) => {
    parseCSV(doms).forEach((d) => DOMINIOS.set(d.dominio, d));
    st.etiquetas = new Map(parseCSV(etq).map((e) => [e.id, e.nombre]));
    st.datos = parseCSV(txt).map(normalizar).filter(Boolean);
    PR.indice = indice ?? {};
    const zonaDe = new Map(st.datos.map((r) => [r.id, r.zona]));
    ZONAS_PRECIO = [...new Set(Object.keys(PR.indice).map((id) => zonaDe.get(id)).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
    mapa.on('click', (e) => { if (movil() && !mapa.queryRenderedFeatures(e.point, { layers: ['grupos', 'puntos'] }).length) fijar(0.86); });
    alCambiar();
  }).catch((e) => { $('cuerpo').innerHTML = `<p class="vacio">No se ha podido cargar el mapa (${esc(e.message)}).</p>`; });
}
