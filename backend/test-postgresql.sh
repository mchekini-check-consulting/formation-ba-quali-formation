#!/bin/sh
# Toute la suite de tests sur une base PostgreSQL neuve et jetable (comme en qualif et en production), appelée par
# « make test-integration » (contrôles GitHub : formation-ba-gitops/ci-template/integration-test). Les tests unitaires
# (« make test-unit ») restent sur SQLite. Prérequis : Docker. La base est supprimée à la fin, même en cas d'échec.
set -eu

conteneur="quali-formation-tests-$$"
docker run -d --rm --name "$conteneur" -p 127.0.0.1::5432 \
  -e POSTGRES_DB=quali_formation -e POSTGRES_USER=app -e POSTGRES_PASSWORD=app postgres:16 > /dev/null
trap 'docker rm -f "$conteneur" > /dev/null 2>&1 || true' EXIT

# Attendre que la base accepte les connexions (60 s au plus)
essais=0
until docker exec "$conteneur" pg_isready -U app -d quali_formation > /dev/null 2>&1; do
  essais=$((essais + 1))
  if [ "$essais" -ge 60 ]; then echo "PostgreSQL n'a pas démarré" >&2; exit 1; fi
  sleep 1
done

port=$(docker port "$conteneur" 5432/tcp | head -n 1 | sed 's/.*://')
DATABASE_URL="postgresql://app:app@127.0.0.1:${port}/quali_formation" python manage.py test --noinput
