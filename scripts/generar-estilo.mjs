// Genera mapa/capas.json (estilo del mapa). Solo hace falta si se quiere cambiar el estilo:
//   npm i @protomaps/basemaps@5.4.0 && node scripts/generar-estilo.mjs
import { layers, namedFlavor } from '@protomaps/basemaps';
import { writeFileSync } from 'node:fs';
const f = namedFlavor('white');
const ls = layers('mapa', f, { lang: 'es' });
// Minimalista: fuera iconos de POI y rótulos de calles menores
const fuera = (id) => /pois|roads_labels_minor|roads_shields|address|landuse_pedestrian/.test(id);
const res = ls.filter((l) => !fuera(l.id));
res.forEach((l) => { if (l.layout) delete l.layout['icon-image']; });
// Fondo del color del agua: fuera de la zona descargada parece mar, no un hueco blanco.
res.forEach((l) => { if (l.type === 'background') l.paint['background-color'] = f.water; });   // sin iconos: no hace falta sprite
writeFileSync('mapa/capas.json', JSON.stringify(res));
const fonts = new Set(); res.forEach((l) => l.layout?.['text-font']?.forEach((x) => fonts.add(x)));
console.log(res.length, 'capas', [...fonts], ls.filter(l=>fuera(l.id)).map(l=>l.id));
