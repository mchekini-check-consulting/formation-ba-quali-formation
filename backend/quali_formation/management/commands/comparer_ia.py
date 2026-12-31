"""SCRUM-307 (critère 8) : test de comparaison des fournisseurs IA, lancé à la main sur un poste, jamais en CI.

    python manage.py comparer_ia --fournisseurs mistral,bedrock

Les 3 exemples fixes et anonymes de quali_formation/ia/exemples/ sont envoyés à chaque fournisseur. Pour chacun :
durée, statut, caractères envoyés et reçus (pour estimer le coût). Les réponses sont enregistrées dans comparaison/
(ignoré par Git), pour la relecture humaine ; le résultat est noté en commentaire de SCRUM-307."""

import json
import time
from pathlib import Path

from django.core.management.base import BaseCommand

from quali_formation.ia import fournisseurs
from quali_formation.ia.erreurs import IaIndisponible
from quali_formation.ia.service import DELAI_SECONDES, REUSSI, conforme

EXEMPLES = Path(fournisseurs.__file__).resolve().parent / 'exemples'


def exemples():
    return {chemin.stem: json.loads(chemin.read_text(encoding='utf-8')) for chemin in sorted(EXEMPLES.glob('*.json'))}


def _envoye(exemple):
    return len(exemple['consignes']) + len(exemple['contenu']) + len(json.dumps(exemple['schema'], ensure_ascii=False))


class Command(BaseCommand):
    help = 'Compare les fournisseurs IA sur 3 exemples fixes (durée, statut, taille) ; réponses dans comparaison/.'

    def add_arguments(self, parser):
        parser.add_argument('--fournisseurs', default=fournisseurs.MISTRAL,
                            help='noms séparés par des virgules : mistral, bedrock, faux')
        parser.add_argument('--dossier', default='comparaison', help='dossier des réponses (ignoré par Git)')

    def handle(self, *args, **options):
        dossier = Path(options['dossier'])
        dossier.mkdir(parents=True, exist_ok=True)
        noms = [nom.strip() for nom in options['fournisseurs'].split(',') if nom.strip()]
        for nom in noms:
            for code, exemple in exemples().items():
                self.stdout.write(self._comparer(nom, code, exemple, dossier))

    @staticmethod
    def _comparer(nom, code, exemple, dossier):
        debut = time.monotonic()
        try:
            reponse = fournisseurs.fournisseur(nom).generer(exemple['consignes'], exemple['contenu'], exemple['schema'],
                                                            DELAI_SECONDES)
            statut = REUSSI if conforme(reponse, exemple['schema']) else 'ECHEC REPONSE_INVALIDE'
        except IaIndisponible as e:
            reponse, statut = None, f'ECHEC {e.motif}'
        duree = round((time.monotonic() - debut) * 1000)
        texte = json.dumps(reponse, ensure_ascii=False, indent=2) if reponse is not None else ''
        (dossier / f'{nom}-{code}.json').write_text(texte, encoding='utf-8')
        return (f'{nom:8} {code:13} {statut:24} {duree:>7} ms  envoyés : {_envoye(exemple):>5} car.  '
                f'reçus : {len(texte):>5} car.')
