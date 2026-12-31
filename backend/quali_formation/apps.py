import os

from django.apps import AppConfig


class QualiFormationConfig(AppConfig):
    name = 'quali_formation'

    def ready(self):
        # SCRUM-248 : au démarrage, une variable Yousign manquante est journalisée (son nom seulement, jamais une
        # valeur) ; l'application démarre quand même
        from quali_formation.yousign import verifier_configuration
        verifier_configuration()
        # SCRUM-175 : en local (runserver, processus qui sert les pages), vérification des envois toutes les minutes ;
        # sur la plateforme, démarrée par gunicorn (gunicorn.conf.py)
        if os.environ.get('RUN_MAIN') == 'true':
            from quali_formation.envois_automatiques import demarrer_planificateur
            demarrer_planificateur()
