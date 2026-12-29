# Configuration gunicorn (Dockerfile). Avant de démarrer les workers, applique les
# migrations Django sur la base (DATABASE_URL) : une migration en échec arrête le
# conteneur. Plusieurs réplicas : PostgreSQL sérialise les migrations concurrentes,
# elles doivent rester compatibles avec la version précédente du code.
import os

# SCRUM-308 : une demande à l'IA peut durer jusqu'à 60 secondes (RG7 de SCRUM-307) ; au-delà de 30 secondes (valeur par
# défaut), gunicorn arrêtait le worker en pleine réponse. SCRUM-310 : la proposition des blocs enchaîne deux demandes
# (blocs, puis programme), soit 120 secondes au plus
timeout = 150


def on_starting(server):
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
    import django
    from django.core.management import call_command

    django.setup()
    call_command("migrate", interactive=False, verbosity=1)
    # Connexion ouverte par les migrations dans le processus principal : la fermer avant de lancer les workers. Sinon
    # chacun hérite de la même connexion (chiffrée sur la plateforme), qui casse à sa première requête (500 juste
    # après un déploiement, puis 200).
    from django.db import connections

    connections.close_all()


def post_worker_init(worker):
    """SCRUM-175 : chaque worker vérifie toutes les minutes les envois automatiques arrivés à leur heure (verrou en
    base : un envoi ne part qu'une fois, même avec plusieurs workers et réplicas)."""
    from quali_formation.envois_automatiques import demarrer_planificateur

    if demarrer_planificateur():
        worker.log.info("Envois automatiques : vérification toutes les minutes démarrée")
