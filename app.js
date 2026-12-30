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
  const INICIO = { center: [-3.7, 40.0], zoom: 4.6 };

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const slug = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const num = (n) => n.toLocaleString('es-ES');
  const movil = () => matchMedia('(max-width: 760px)').matches;

  const st = { datos: [], etiquetas: new Map(), grupo: null, chefs: false, x: false, voces: false, google: false, pr: null, q: '', zona: null, sitio: null, filtro: null, filtroZona: null };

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

  // Filtros de una lista: las etiquetas de Pablo, más "con reseña" y "con plato" (lo que hay que pedir).
  const FIJOS = { '*resena': ['Con reseña', (r) => r.resena], '*plato': ['Qué pedir', (r) => r.plato] };
  const cumple = (r, f) => !f || (FIJOS[f] ? FIJOS[f][1](r) : r.tags.includes(f));
  const VOCES = 3;   // "Reseña de varias fuentes": al menos tantas voces distintas
  const pasa = (r) => (!st.grupo || r.grupo === st.grupo) && (!st.chefs || r.recomienda) && (!st.x || r.tuits) && (!st.voces || r.voces >= VOCES) && (!st.google || r.gtop);
  const visibles = () => st.datos.filter((r) => pasa(r) &&
    (!st.filtro || r.zid !== st.filtroZona || cumple(r, st.filtro)));
  // Un filtro pertenece a una lista: al ir a otra, se quita.
  function filtrar(f, zona) {
    if (f === st.filtro && zona === st.filtroZona) return;
    st.filtro = f; st.filtroZona = zona;
    mapa?.getSource('sitios')?.setData(geojson());
  }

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

    mapa.addSource('sitios', { type: 'geojson', data: geojson(), cluster: true, clusterRadius: 38, clusterMaxZoom: 11 });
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
    addEventListener('resize', relleno);
  }

  function geojson() {
    return { type: 'FeatureCollection', features: visibles().map((r) => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: [r.lng, r.lat] },
      properties: { id: r.id, nombre: r.nombre, chef: !!r.recomienda },
    })) };
  }

  // El panel tapa parte del mapa: se lo decimos para que centre en la zona visible.
  function relleno() {
    if (!mapa) return;
    mapa.setPadding(movil() ? { top: 60, bottom: innerHeight * 0.46, left: 0, right: 0 } : { top: 60, bottom: 0, left: 472, right: 0 });
  }

  function encuadrar(rs) {
    if (!mapa || !rs.length) return;
    if (rs.length === 1) return mapa.flyTo({ center: [rs[0].lng, rs[0].lat], zoom: 15 });
    const b = new maplibregl.LngLatBounds();
    rs.forEach((r) => b.extend([r.lng, r.lat]));
    mapa.fitBounds(b, { padding: 40, maxZoom: 13, duration: 900 });
  }

  function marcar(id) {
    mapa?.getLayer('sel') && mapa.setFilter('sel', ['==', ['get', 'id'], id ?? '']);
  }

  // ---------- Panel ----------
  function linea(r) {
    const lugar = [r.localidad, r.zona !== r.localidad && r.zona].filter(Boolean).join(' · ');
    return `<li class="${r.recomienda ? 'chef' : ''}"><button data-s="${esc(r.id)}"><b>${esc(r.nombre)}</b><small>${esc(lugar)}${r.plato ? ` — ${esc(r.plato)}` : ''}</small></button></li>`;
  }
  const lista = (rs, max = 300) => `<ul class="sitios">${rs.slice(0, max).map(linea).join('')}</ul>` +
    (rs.length > max ? `<p class="mas">Y ${num(rs.length - max)} más. Afina la búsqueda o acerca el mapa.</p>` : '');

  function pintarGrupos() {
    $('grupos').innerHTML =
      [null, ...GRUPOS].map((g) => `<button data-g="${esc(g ?? '')}" aria-pressed="${st.grupo === g}">${esc(g === 'Paradas de carretera' ? 'Paradas' : g ?? 'Todo')}</button>`).join('') +
      `<span class="sep"></span><button class="filtro" data-g="*chefs" aria-pressed="${st.chefs}"><i></i>Recomendados por chefs</button>` +
      `<button class="filtro" data-g="*x" aria-pressed="${st.x}">Con tuit de ${esc(AUTOR.split(' ')[0])}</button>` +
      `<button class="filtro" data-g="*voces" aria-pressed="${st.voces}" title="Reseña que cruza al menos ${VOCES} fuentes con criterio: guías, prensa y críticos">Reseña de varias fuentes</button>` +
      `<button class="filtro" data-g="*google" aria-pressed="${st.google}" title="4,5 o más en Google, con más de 900 opiniones">Google 4,5+ · +900</button>`;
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
  const eur = (n) => `${Number(n).toLocaleString('es-ES', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })} €`;
  const mesAnio = (f) => new Date(f).toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });
  const UNI = { racion: 'ración', media: 'media', tapa: 'tapa', pintxo: 'pintxo', unidad: 'unidad', kg: 'kg', '100g': '100 g', persona: 'por persona', copa: 'copa', botella: 'botella', menu: 'menú', otro: '' };

  function precioFicha(r) {
    const p = PR.indice?.[r.id]; if (!p) return '';
    const datos = [p.orientativo && `<b>${p.orientativo[0]}–${p.orientativo[1]} €</b> por persona, sin bebida`, p.menu_dia && `menú del día <b>${eur(p.menu_dia)}</b>`, p.degustacion && `degustación <b>${eur(p.degustacion)}</b>`].filter(Boolean);
    const anios = p.anios.length > 1 ? `, con precios de ${p.anios[0]} a ${p.anios.at(-1)}` : '';
    return `<div class="precio"><h3>Precio</h3>${datos.length ? `<p>${datos.join(' · ')}</p>` : ''}
      <p class="notas-fecha">Según la carta de ${p.origen === 'archivo' ? 'su web guardada en Internet Archive' : 'su web'}, ${esc(mesAnio(p.fecha))}${anios}.</p>
      <button class="ver-carta" data-carta="${esc(r.id)}">Ver carta (${num(p.lineas)} precios)</button><div class="carta" id="carta"></div></div>`;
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

  // Vista #precios: buscar un plato, vino o bebida; #precios/<nombre>[/<zona>]: su precio por año y dónde.
  async function pintarPrecios() {
    const { nombre, zona } = st.pr;
    if (!PR.nombres) { $('cuerpo').innerHTML = '<p class="vacio">Cargando precios…</p>'; PR.nombres = (await pj('nombres.json')) ?? []; if (!st.pr) return; }
    const sitios = Object.keys(PR.indice ?? {}).length;
    if (!nombre) {
      const q = slug($('pq')?.value ?? st.pr.q ?? '');
      const lista = PR.nombres.filter(([n]) => !q || slug(n).includes(q)).slice(0, 40);
      const html = `<button class="volver" data-volver>← Listas</button><h1>Precios</h1>
        <p class="sub">De las cartas de ${num(sitios)} sitios, con su histórico. Busca un plato, un vino o una bebida.</p>
        <input id="pq" class="pq" type="search" placeholder="croquetas, caña, ribera, menú del día…" value="${esc(st.pr.q ?? '')}" autocomplete="off">
        <ul class="listas precios-lista">${lista.map(([n, cat, k]) => `<li><a href="#precios/${encodeURIComponent(n)}">${esc(n)}<span>${num(k)}</span></a></li>`).join('') || '<li class="vacio">Nada con ese nombre.</li>'}</ul>`;
      const enfoque = document.activeElement?.id === 'pq', pos = $('pq')?.selectionStart;
      $('cuerpo').innerHTML = html;
      if (enfoque) { $('pq').focus(); $('pq').setSelectionRange(pos, pos); }
      return;
    }
    const d = (await pj(`resumen/${(slug(nombre) || '_').slice(0, 2)}.json`))?.[nombre];
    if (!d) { $('cuerpo').innerHTML = `<button class="volver" data-volver>← Precios</button><p class="vacio">Sin datos de “${esc(nombre)}”.</p>`; return; }
    const zonas = [...new Set(Object.values(d.u).flatMap((z) => Object.keys(z)))].filter((z) => z !== '*').sort((a, b) => a.localeCompare(b, 'es'));
    const zn = zonas.find((z) => slug(z) === zona);
    const donde = zn ? ((await pj(`zona/${slug(zn)}.json`)) ?? {})[nombre] ?? [] : [];
    const bloques = Object.entries(d.u).map(([u, porZona]) => {
      const serie = Object.entries(porZona[zn ?? '*'] ?? {}).sort();
      if (!serie.length) return '';
      // Escala del precio más bajo al más alto de la serie (con margen), para que se vea cuánto ha cambiado.
      const lo = Math.min(...serie.map(([, v]) => v[2])) * 0.9, hi = Math.max(...serie.map(([, v]) => v[3])) * 1.05, x = (v) => (((v - lo) / (hi - lo || 1)) * 100).toFixed(1);
      const filas = serie.map(([a, [n, m, p25, p75]]) => `<li><span>${a}</span><i style="--a:${x(p25)}%;--b:${Math.max(+x(p75), +x(p25) + 1)}%;--m:${x(m)}%"></i><b>${eur(m)}</b><small>${n} ${n === 1 ? 'sitio' : 'sitios'}</small></li>`).join('');
      const aqui = donde.filter((x) => x[3] === u).sort((a, b) => a[2] - b[2]);
      return `<h3 class="tit">${esc(UNI[u] || 'precio')}</h3><ul class="serie">${filas}</ul>
        ${aqui.length ? `<ul class="donde">${aqui.map(([id, a, p]) => { const r = st.datos.find((x) => x.id === id); return r ? `<li><a href="#s-${esc(id)}">${esc(r.nombre)}<span>${eur(p)} · ${a}</span></a></li>` : ''; }).join('')}</ul>` : ''}`;
    }).join('');
    $('cuerpo').innerHTML = `<button class="volver" data-volver>← Precios</button><h1>${esc(nombre[0].toUpperCase() + nombre.slice(1))}</h1>
      <p class="sub">Mediana por año${zn ? ` en ${esc(zn)}` : ', en todas las listas'}; la barra va del cuartil bajo al alto</p>
      <div class="filtros"><button data-pz="" aria-pressed="${!zn}">Todas</button>${zonas.map((z) => `<button data-pz="${esc(slug(z))}" aria-pressed="${zn === z}">${esc(z)}</button>`).join('')}</div>
      ${bloques}<p class="notas-fecha">Precios de las cartas publicadas por cada restaurante, en su web o en copias de Internet Archive.</p>`;
  }

  function pintarCuerpo() {
    if (st.pr) { pintarPrecios(); return; }
    const vs = visibles();
    let html;
    if (st.sitio) {
      const r = st.datos.find((x) => x.id === st.sitio);
      const datos = [r.cocina && r.cocina[0].toUpperCase() + r.cocina.slice(1), r.precio].filter(Boolean).join(' · ');
      const links = [
        r.web && ['Web', r.web], r.instagram && ['Instagram', r.instagram],
        ['Google Maps', r.maps],
        r.telefono && [r.telefono, `tel:${r.telefono.replace(/[^+\d]/g, '')}`],
        ...(r.enlaces ?? '').split('\n').filter(Boolean).map((l) => l.split('|')),
      ].filter(Boolean);
      html = `<div class="ficha">${r.foto ? `<img class="foto" src="${url(r.foto)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
        <button class="volver" data-volver>← ${esc(r.zona)}</button>
        <h1>${esc(r.nombre)}</h1>
        <p class="sub">${esc([...new Set([r.localidad, r.zona].filter(Boolean))].join(', '))}${datos ? ` · ${esc(datos)}` : ''}</p>
        ${r.plato ? `<p class="pide">Pide: ${esc(r.plato)}</p>` : ''}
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
        ${r.tags.length ? `<p class="tags">${r.tags.map((t) => `<a href="#${esc(r.zid)}" data-f="${esc(t)}">${esc(st.etiquetas.get(t) ?? t)}</a>`).join('')}</p>` : ''}
        <div class="datos">
          ${r.horario ? `<p><span>Horario</span><span class="v">${r.horario.split(/\s*[·\n]\s*/).map(esc).join('<br>')}</span></p>` : ''}
          ${r.direccion ? `<p><span>Dirección</span>${esc(r.direccion)}</p>` : ''}
        </div>
        <div class="botones"><a class="ir" href="${url(r.maps)}" target="_blank" rel="noopener">Cómo llegar</a>
          ${r.reservas ? `<a class="ir sec" href="${url(r.reservas)}" target="_blank" rel="noopener">Reservar</a>` : ''}</div>
        ${links.length ? `<p class="enlaces">${links.map(([t, u]) => `<a href="${/^tel:\+?\d+$/.test(u) ? esc(u) : url(u)}" target="_blank" rel="noopener">${esc(t)}</a>`).join('')}</p>` : ''}</div>`;
    } else if (st.q) {
      const q = slug(st.q), rs = vs.filter((r) => r.busca.includes(q));
      html = `<h1>${num(rs.length)}</h1><p class="sub">resultados para “${esc(st.q)}”</p>` + (rs.length ? lista(rs, 100) : '<p class="vacio">Nada por aquí.</p>');
    } else if (st.zona) {
      const todos = st.datos.filter((r) => r.zid === st.zona && pasa(r));
      const rs = todos.filter((r) => st.filtroZona !== st.zona || cumple(r, st.filtro)).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
      const nombre = st.datos.find((r) => r.zid === st.zona)?.zona ?? '';
      // Solo los filtros que tienen sentido aquí: con al menos 2 sitios y sin abarcar la lista entera.
      const n = new Map();
      todos.forEach((r) => { r.tags.forEach((t) => n.set(t, (n.get(t) ?? 0) + 1)); for (const f in FIJOS) if (FIJOS[f][1](r)) n.set(f, (n.get(f) ?? 0) + 1); });
      const filtros = [...n].filter(([f, k]) => f === st.filtro || (k >= 2 && k < todos.length))
        .sort((a, b) => (a[0][0] === '*') - (b[0][0] === '*') || b[1] - a[1]);
      const nom = (f) => FIJOS[f]?.[0] ?? st.etiquetas.get(f) ?? f;
      html = `<button class="volver" data-volver>← Listas</button><h1>${esc(nombre)}</h1>
        <p class="sub">${st.filtro ? `${num(rs.length)} de ${num(todos.length)} sitios` : `${num(todos.length)} sitios`}</p>
        ${filtros.length ? `<div class="filtros">${filtros.map(([f, k]) => `<button data-f="${esc(f)}" aria-pressed="${st.filtro === f}">${esc(nom(f))} <span>${k}</span></button>`).join('')}</div>` : ''}` + lista(rs);
    } else {
      const zonas = new Map();
      vs.forEach((r) => zonas.set(r.zona, (zonas.get(r.zona) ?? 0) + 1));
      const orden = [...zonas].sort((a, b) => a[0].localeCompare(b[0], 'es'));
      html = `<h1>${num(vs.length)} sitios</h1>${PR.indice ? `<a class="a-precios" href="#precios">Precios en las cartas →</a>` : ''}<p class="sub">${[st.chefs && 'recomendados por chefs', st.x && `con tuit de ${esc(AUTOR.split(' ')[0])}`, st.voces && 'con reseña de varias fuentes', st.google && 'con 4,5+ en Google y más de 900 opiniones'].filter(Boolean).join(' y ') || 'en ' + num(orden.length) + ' listas'}</p>
        <ul class="listas">${orden.map(([z, n]) => `<li><a href="#${esc(slug(z))}">${esc(z)}<span>${num(n)}</span></a></li>`).join('')}</ul>`;
    }
    $('cuerpo').innerHTML = html;
    $('cuerpo').scrollTop = 0;
  }

  // ---------- Navegación: #zona o #s-idDelSitio ----------
  function leerHash() {
    const h = decodeURIComponent(location.hash.slice(1));
    st.sitio = null; st.zona = null; st.pr = null;
    if (h === 'precios' || h.startsWith('precios/')) {
      const [, nombre, zona] = h.split('/');
      st.pr = { nombre: nombre || null, zona: zona || null };
      marcar(null); pintarCuerpo();
      if (zona) encuadrar(st.datos.filter((r) => r.zid === zona)); else mapa?.flyTo({ ...INICIO, duration: 900 });
      return;
    }
    if (h.startsWith('s-') && st.datos.some((r) => r.id === h.slice(2))) st.sitio = h.slice(2);
    else if (st.datos.some((r) => r.zid === h)) st.zona = h;
    if (st.sitio || st.zona) { st.q = ''; $('q').value = ''; }
    const zona = st.zona ?? st.datos.find((r) => r.id === st.sitio)?.zid;
    if (zona !== st.filtroZona) filtrar(null, null);
    pintarCuerpo();
    if (st.sitio) {
      const r = st.datos.find((x) => x.id === st.sitio);
      st.zona = r.zid;
      marcar(r.id);
      mapa?.flyTo({ center: [r.lng, r.lat], zoom: Math.max(mapa.getZoom(), 14), duration: 900 });
    } else {
      marcar(null);
      if (st.zona) encuadrar(visibles().filter((r) => r.zid === st.zona));
      else mapa?.flyTo({ ...INICIO, duration: 900 });
    }
  }

  // ---------- Eventos ----------
  $('grupos').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.g === '*chefs') st.chefs = !st.chefs;
    else if (b.dataset.g === '*x') st.x = !st.x;
    else if (b.dataset.g === '*voces') st.voces = !st.voces;
    else if (b.dataset.g === '*google') st.google = !st.google;
    else st.grupo = b.dataset.g || null;
    pintarGrupos();
    mapa?.getSource('sitios')?.setData(geojson());
    // Se sale de la lista o ficha abierta sin pasar por hashchange (que volvería a centrar en España).
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    st.sitio = null; st.zona = null; marcar(null); pintarCuerpo();
    if (st.grupo) encuadrar(visibles()); else mapa?.flyTo({ ...INICIO, duration: 900 });
  });
  $('cuerpo').addEventListener('click', (e) => {
    const f = e.target.closest('[data-f]');
    if (f) {
      e.preventDefault();
      if (st.sitio) { const z = st.datos.find((r) => r.id === st.sitio).zid; filtrar(f.dataset.f, z); location.hash = z; return; }
      filtrar(st.filtro === f.dataset.f ? null : f.dataset.f, st.zona);
      pintarCuerpo();
      encuadrar(visibles().filter((r) => r.zid === st.zona));
      return;
    }
    const s = e.target.closest('[data-s]');
    if (s) location.hash = `s-${s.dataset.s}`;
    const c = e.target.closest('[data-carta]'); if (c) { verCarta(c.dataset.carta); return; }
    const z = e.target.closest('[data-pz]'); if (z) { location.hash = `precios/${encodeURIComponent(st.pr.nombre)}${z.dataset.pz ? `/${z.dataset.pz}` : ''}`; return; }
    if (e.target.closest('[data-volver]') && st.pr) { location.hash = st.pr.nombre ? 'precios' : ''; return; }
    if (e.target.closest('[data-volver]')) location.hash = st.sitio ? st.datos.find((r) => r.id === st.sitio).zid : '';
  });
  let espera;
  $('q').addEventListener('input', (e) => {
    clearTimeout(espera);
    espera = setTimeout(() => {
      st.q = e.target.value.trim();
      if (location.hash) history.replaceState(null, '', location.pathname + location.search);
      st.sitio = st.zona = null; marcar(null);
      pintarCuerpo();
    }, 150);
  });
  $('cuerpo').addEventListener('input', (e) => { if (e.target.id === 'pq') { st.pr.q = e.target.value; pintarPrecios(); } });
  addEventListener('hashchange', leerHash);

  // Tarjeta del autor
  const tarjeta = $('tarjeta'), autor = $('autor');
  const verTarjeta = (si) => { tarjeta.hidden = !si; autor.setAttribute('aria-expanded', si); };
  autor.addEventListener('click', () => verTarjeta(tarjeta.hidden));
  addEventListener('click', (e) => { if (!e.target.closest('.autor')) verTarjeta(false); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') verTarjeta(false); });

  // ---------- Arranque ----------
  pintarGrupos();
  Promise.all([
    fetch(DATOS).then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); }),
    fetch(ETIQUETAS).then((r) => (r.ok ? r.text() : '')).catch(() => ''),
    fetch(DOMINIOS_CSV).then((r) => (r.ok ? r.text() : '')).catch(() => ''),
    crearMapa(),
  ]).then(([txt, etq, doms]) => {
    parseCSV(doms).forEach((d) => DOMINIOS.set(d.dominio, d));
    st.etiquetas = new Map(parseCSV(etq).map((e) => [e.id, e.nombre]));
    st.datos = parseCSV(txt).map(normalizar).filter(Boolean);
    mapa.getSource('sitios').setData(geojson());
    leerHash();
    pj('indice.json').then((i) => { PR.indice = i; if (!st.q && (st.sitio || (!st.zona && !st.pr))) pintarCuerpo(); });
  }).catch((e) => { $('cuerpo').innerHTML = `<p class="vacio">No se ha podido cargar el mapa (${esc(e.message)}).</p>`; });
}
