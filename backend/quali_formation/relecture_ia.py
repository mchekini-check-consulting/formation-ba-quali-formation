"""SCRUM-309 « Relire et valider les blocs proposés par l'IA » : blocs encore à relire (Formation.ia_a_relire), source de
chaque champ proposé (Formation.ia_sources), décompte « Encore N éléments à relire ou compléter » (RG6) et journal de la
relecture (RG4, RG-IA7 : qui a validé un bloc, tout accepté ou demandé une autre version, et quand ; jamais le contenu)."""

from datetime import datetime

from django.utils import timezone

from quali_formation.blocs import BLOCS, blocs_manquants
from quali_formation.logging.log_metier import log_metier

SOURCES = ('PDF', 'IA', 'PARAMETRES', 'FORMATIONS')
IDS_BLOCS = tuple(b.id for b in BLOCS)
VALIDER_BLOC, TOUT_ACCEPTER, AUTRE_VERSION = 'VALIDER_BLOC', 'TOUT_ACCEPTER', 'AUTRE_VERSION'
ACTIONS_RELECTURE = (VALIDER_BLOC, TOUT_ACCEPTER)


def elements_a_relire(a_relire, valeurs, modalite, nb_sequences):
    """RG6 : blocs encore à relire, puis blocs incomplets (même calcul que blocs_manquants, programme et indicateurs de
    résultats compris), sans compter deux fois un bloc."""
    manquants = [b.id for b in blocs_manquants(valeurs, modalite, nb_sequences) if b.id not in a_relire]
    return len(a_relire) + len(manquants)


def message_a_relire(nombre):
    return f"Encore {nombre} élément{'s' if nombre > 1 else ''} à relire ou compléter"


def _date(texte):
    """Date de l'action dans le navigateur (ISO) ; illisible : maintenant."""
    try:
        return datetime.fromisoformat(str(texte))
    except ValueError:
        return timezone.now()


class JournalRelecture:
    @log_metier("service", champs=["formation.reference", "utilisateur.id", "action", "blocs", "date"],
                message="Relecture IA de {formation.reference} : {action} ({blocs})")
    def ecrire(self, formation, utilisateur, action, blocs, date):
        """Une ligne par action de relecture, écrite à l'enregistrement de la formation (avant, rien n'existe en base)."""

    def ecrire_tout(self, formation, utilisateur, evenements):
        for evenement in evenements:
            self.ecrire(formation, utilisateur, evenement['action'], list(evenement['blocs']), _date(evenement.get('date')))


journal_relecture = JournalRelecture()
