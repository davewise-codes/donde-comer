# Dónde comer · mapa de restaurantes

Todos los sitios de mis listas de Google Maps en un solo mapa: España por provincias,
Portugal, Italia y paradas de carretera. Se instala en el móvil como una app
(Compartir → "Añadir a pantalla de inicio") y no depende de que Google abra bien las listas.

## Mantener los restaurantes

Todo acaba en el mismo fichero: `data/restaurantes.csv`.

1. **Seguir usando Google Maps.** Añade sitios a tus listas como siempre y ejecuta
   `python3 scripts/importar-listas.py`. Trae los nuevos y respeta lo que hayas editado a mano.
   En la nota del sitio en Google puedes poner "Recomendación <chef>" o el plato que hay que pedir.
2. **Con Google Sheets o Excel.** Abre el CSV, edita y guárdalo como CSV separado por **comas** y en UTF-8.
   Google Sheets lo hace así (Archivo → Descargar → CSV). En Excel en español, elige "CSV UTF-8 (delimitado por comas)":
   el "CSV" a secas usa punto y coma y estropea el fichero.
3. **Hablando con un asistente** (Claude, ChatGPT…) con el conector de administración:
   dictar sitios nuevos, correcciones o reseñas completas.

Cualquier otra persona puede usar el conector público para preguntar dónde comer y recibir recomendaciones
de esta selección, y contrastarlas con las fuentes de `data/fuentes.csv`.

## Publicarla

Son ficheros estáticos: Cloudflare Pages o GitHub Pages, gratis. Para el mapa con detalle de calle
en toda España, el fichero del mapa (unos 2 GB) va en Cloudflare R2 (gratis hasta 10 GB).

## Conectar el MCP

**Desde ChatGPT, Claude u otro asistente (sin instalar nada):** añade un conector personalizado con la dirección
- `https://donde-comer.web-v3.workers.dev/mcp`: consulta, para cualquiera.
- `https://donde-comer.web-v3.workers.dev/admin/<clave>`: administración, solo Pablo (la clave no se publica).

Los cambios hechos desde el asistente se guardan en Cloudflare KV y se ven al momento. Para tenerlos en el
repositorio: `scripts/datos.sh bajar` y commit. Para publicar cambios hechos a mano en `data/`: `scripts/datos.sh subir`.

**En local:**

Necesita Node 18 o superior; no hay que instalar nada más.

```sh
claude mcp add donde-comer -- node /ruta/al/proyecto/mcp/servidor.mjs                 # público, solo lectura
claude mcp add donde-comer-admin -- node /ruta/al/proyecto/mcp/servidor.mjs --admin   # administración
```

En Claude Desktop (`claude_desktop_config.json`):

```json
{ "mcpServers": { "donde-comer-admin": { "command": "node", "args": ["/ruta/al/proyecto/mcp/servidor.mjs", "--admin"] } } }
```

## Para seguir desarrollándola

Ver `AGENTS.md`, la guía que leen los agentes de código.

Mapa: © colaboradores de OpenStreetMap, compilado por Protomaps.
