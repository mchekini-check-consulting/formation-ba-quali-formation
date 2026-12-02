from django.apps import AppConfig


class QualiFormationConfig(AppConfig):
    name = 'quali_formation'

    def ready(self):
        # SCRUM-248 : au démarrage, une variable Yousign manquante est journalisée (son nom seulement, jamais une
        # valeur) ; l'application démarre quand même
        from quali_formation.yousign import verifier_configuration
        verifier_configuration()
