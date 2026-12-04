"""SCRUM-248 : lire le statut d'une demande de signature Yousign : python manage.py yousign_statut <identifiant>
(vérification à la main ; la lecture automatique toutes les 5 minutes viendra avec une autre US). N'affiche que le
statut : jamais la clé, ni les signataires."""

from django.core.management.base import BaseCommand

from quali_formation.yousign import REUSSI, client_yousign


class Command(BaseCommand):
    help = "Affiche le statut d'une demande de signature Yousign (identifiant de la demande)."

    def add_arguments(self, parser):
        parser.add_argument('identifiant', help='identifiant de la demande de signature chez Yousign')

    def handle(self, *args, **options):
        resultat = client_yousign.lire_statut(options['identifiant'])
        if resultat['statut'] == REUSSI:
            self.stdout.write(self.style.SUCCESS(f"Statut de la demande : {resultat['statut_demande']}"))
        else:
            self.stdout.write(self.style.ERROR(f"Lecture impossible : {resultat['motif']}"))
