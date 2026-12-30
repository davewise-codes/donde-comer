# Guía para agentes de código

Mapa de restaurantes recomendados (España, Portugal, Italia y paradas de carretera).
Proyecto deliberadamente simple: HTML + CSS + JavaScript, **sin build, sin `npm install`
y sin servicios externos en tiempo de ejecución**.

## Los cinco principios

1. **Una lista curada propia.** Cada sitio está porque Pablo lo ha elegido. No es una guía.
2. **Sin dependencias externas.** La web, el mapa y los datos son ficheros propios. Nada en tiempo de ejecución
   depende de servicios de terceros (las fotos enlazadas a la web de cada restaurante son la única excepción:
   si no cargan, desaparecen sin dejar hueco).
3. **Información genuina.** Lo de Pablo (notas, tuits, reseñas) va primero y atribuido. Lo demás, solo de fuentes
   comprobables y siempre con su enlace.
4. **Una voz propia.** Todo lo que se redacta sigue `data/voz.md`. El MCP se la entrega al asistente.
5. **Al día desde el flujo natural de Pablo.** Él publica en X o dicta; su asistente, por el MCP, completa lo que
   falte, de poco en poco (`pendientes`, `guion_ficha`, `leer_tuit`, `vincular_tuit`).

## Reglas del proyecto

- Nada de frameworks ni bundlers. Las dos librerías que hay (MapLibre y PMTiles) están copiadas en `vendor/`.
- Nada que se cargue de otros dominios: ni teselas, ni fuentes, ni analíticas. El mapa de fondo son
  ficheros `.pmtiles` propios (datos de OpenStreetMap). La única salida son los enlaces "Cómo llegar".
- Los datos viven en `data/restaurantes.csv`. No metas restaurantes en el código.
- Estilo minimalista: blanco, negro y un único acento rojo (`--acento`) para lo recomendado por chefs.
  Poco texto. Antes de añadir algo visible, pregúntate si se puede quitar otra cosa.
- Código y textos en español.
- Tiene que funcionar en móvil (400 px) y en escritorio.

## Ficheros

| Fichero | Qué es |
|---|---|
| `index.html`, `app.css`, `app.js` | La web. Configuración al principio de `app.js` (`DATOS`, `MAPAS`, `GRUPOS`). |
| `data/restaurantes.csv` | Los restaurantes (una fila por sitio). |
| `data/listas.csv` | Las listas públicas de Google Maps de las que se importan (las del Linktree). |
| `mapa/*.pmtiles` | Mapa de fondo. Se generan con `scripts/descargar-mapa.sh`. |
| `mapa/capas.json` | Estilo del mapa (colores, qué se dibuja). Se genera con `scripts/generar-estilo.mjs`. |
| `mapa/fuentes/` | Tipografía de los rótulos del mapa (solo alfabeto latino). |
| `mcp/herramientas.mjs`, `mcp/nucleo.mjs` | Herramientas del MCP y protocolo, sin dependencias de Node. |
| `mcp/servidor.mjs` | Servidor MCP local por stdin/stdout. Por defecto público (solo lectura); con `--admin`, también escribe en `data/`. |
| `worker.mjs`, `wrangler.jsonc` | Cloudflare Worker: la web, los datos (desde KV), el MCP público en `/mcp` y el de administración en `/admin/<clave>`. |
| `scripts/datos.sh` | Sincroniza `data/` con los datos publicados en KV (`bajar` / `subir`). |
| `data/etiquetas.csv` | Vocabulario de filtros de Pablo: id, nombre visible, grupo y palabras para el etiquetado automático. |
| `data/voz.md` | La voz del mapa: cómo se escribe. La lee el asistente antes de redactar. |
| `data/dominios.csv` | Qué es cada dominio citado en los informes: `voz` (guía, prensa, crítico; con nombre), `directorio` (sin opinión) o `granja` (contenido generado: no se enlaza). Decide el filtro "Reseña de varias fuentes" (3+ voces). |
| `data/precios/` | Precios de las cartas (actual e históricas, de su web o de Internet Archive), generados fuera del proyecto: `indice.json` (precio orientativo por sitio), `sitio/<id>.json` (cartas), `nombres.json` + `resumen/<xx>.json` (medianas por plato, zona y año), `zona/<zid>.json` (último precio por sitio). Solo lectura: no los edita el asistente. |
| `mcp/precios.mjs` | Herramientas `precios_de_sitio` y `buscar_precios`, sobre `data/precios/`. |
| `data/fuentes.csv` | Fuentes de confianza (guías, críticos) con las que el asistente puede contrastar. |
| `DECISIONES.md` | Por qué está hecho así, coste y despliegue. Léelo antes de cambiar la arquitectura. |
| `scripts/importar-listas.py` | Trae los sitios de las listas de Google Maps al CSV. |
| `vendor/` | MapLibre GL JS 5.6.0 y PMTiles 4.3.0, sin tocar. |

## Columnas del CSV

`id, nombre, zona, grupo, localidad, lat, lng, cocina, precio, imprescindible, plato, recomienda, nota, resena, direccion, maps_url, foto, anadido, estado, descripcion, web, instagram, telefono, reservas, horario, enlaces, etiquetas, puntuaciones, tuits, informe, criticas`

- `zona`: la lista a la que pertenece (provincia, país o "Paradas de carretera"). `grupo`: España, Portugal, Italia o Paradas de carretera.
- `plato`: qué pedir. `recomienda`: chef que lo recomienda (sale en rojo). `nota`: comentario corto. `resena`: reseña larga de Pablo, con párrafos.
- El valor está en la selección de Pablo: cualquier funcionalidad debe dejar clara su autoría y no mezclar su opinión con la de terceros.
- `estado`: vacío; `retirado` si Pablo ya no lo recomienda o desapareció de su lista de Google; `cerrado` si el local cerró. En ambos casos no se muestra, pero no se borra.
- Ficha: `descripcion` (neutra y verificable, no es opinión de Pablo), `web`, `instagram`, `telefono`, `reservas` (URL), `horario` (tramos separados por ` · `), `foto` (URL de la web oficial), `enlaces` (una línea por enlace, `Título|URL`).
- `puntuaciones`: una línea por fuente, `Fuente|nota|escala|reseñas|URL|fecha` (Google Maps 4,6/5, TheFork 9,2/10, Michelin Bib Gourmand…). Son de terceros y caducan: siempre con enlace y fecha.
- `tuits`: tuits de Pablo sobre el sitio, una línea por tuit, `fecha|URL|texto` (los saltos de línea del tuit, como `\n` literal).
- `informe`: mini informe con apartados `## Título` (ver `data/voz.md`) y un apartado final `## Fuentes` con URLs.
- `criticas`: reseñas firmadas de terceros (críticos, blogs con criterio, prensa, tuits de otros), una por línea, `Fuente|autor|nota|escala|fecha|URL|titular`. El titular es una cita literal y breve. Se muestran en "Qué dicen otros", separadas de lo de Pablo, y cuentan como voz en el filtro "Reseña de varias fuentes".
- `etiquetas`: ids de `data/etiquetas.csv` separados por `;`. Son los filtros de cada lista. `scripts/etiquetar.py` propone etiquetas a los sitios que no tienen; lo puesto a mano no se toca.
- `imprescindible`: prevista, aún sin uso.
- El importador conserva lo editado a mano (`plato`, `cocina`, `precio`…) al volver a importar.
- Columnas nuevas: al final, y también en `SITIOS.columnas` de `mcp/servidor.mjs` y en `COLUMNAS` de `scripts/importar-listas.py`.

## Probar en local

```sh
python3 -m http.server 8000   # y abrir http://localhost:8000
```

## Mapa de fondo: maqueta frente a producción

- En la maqueta hay un mapa general ligero (hasta zoom 7) y detalle de calle solo en Madrid (`mapa/madrid.pmtiles`).
- En producción: un único fichero con detalle de calle (~2 GB España + Portugal, ~2,3 GB Italia) alojado en
  Cloudflare R2 o similar. Entonces en `app.js` sobra la clase `Fichero` (que lee el fichero entero en memoria):
  basta `new pmtiles.PMTiles(url)`, que pide solo los trozos que necesita.

## Ideas ya pensadas

Captar emails, chat con IA sobre los restaurantes, enlaces de reserva, fotos, "cerca de mí" (ya hay botón de ubicación),
MCP remoto en un Worker de Cloudflare (público + administración con OAuth) que haga commit del CSV en GitHub.
