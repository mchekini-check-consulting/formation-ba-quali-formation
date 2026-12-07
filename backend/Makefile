# Commandes appelées par la CI (formation-ba-gitops/ci-template) et utilisables en local.
.PHONY: lint test-unit test-integration

lint:
	ruff check .

test-unit:
	coverage run manage.py test --exclude-tag=integration
	coverage xml -o coverage.xml

# Toute la suite sur une base PostgreSQL neuve et jetable (Docker) : la base de qualif et de production
test-integration:
	sh test-postgresql.sh
