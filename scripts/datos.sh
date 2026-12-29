#!/bin/sh
# Sincroniza los datos publicados (Cloudflare KV, donde guarda los cambios el asistente de Pablo) con data/.
#
#   scripts/datos.sh bajar    KV → data/     (para tener en el repositorio lo último y hacer commit)
#   scripts/datos.sh subir    data/ → KV     (tras editar a mano o importar; pisa lo publicado)
#
# Necesita sesión en Cloudflare (npx wrangler login). Con varias cuentas, exporta CLOUDFLARE_ACCOUNT_ID.
set -e
cd "$(dirname "$0")/.."
FICHEROS="restaurantes.csv etiquetas.csv fuentes.csv voz.md"
case "$1" in
  bajar)
    for f in $FICHEROS; do
      npx -y wrangler kv key get --binding DATOS --remote "datos:$f" > "data/$f.tmp" && mv "data/$f.tmp" "data/$f"
      echo "  ↓ data/$f"
    done ;;
  subir)
    printf "Esto sustituye los datos publicados por los de data/. ¿Seguro? (s/N) "; read r; [ "$r" = s ] || exit 1
    for f in $FICHEROS; do
      npx -y wrangler kv key put --binding DATOS --remote "datos:$f" --path "data/$f" >/dev/null
      echo "  ↑ data/$f"
    done
    npx -y wrangler kv key put --binding DATOS --remote ultimo-cambio "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >/dev/null ;;
  *) echo "Uso: scripts/datos.sh bajar | subir"; exit 1 ;;
esac
