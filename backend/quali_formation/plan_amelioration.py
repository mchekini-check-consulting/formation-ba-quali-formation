"""Plan d'amélioration (SCRUM-313, SCRUM-314, indicateur Qualiopi 32), gardé après le retrait de l'Agent IA : les
actions d'amélioration enregistrées et les décisions sur une action proposée (une à la fois, pas de « Tout accepter »).

- Accepter : l'action passe « À faire », avec son responsable et sa date ; l'origine ne change pas.
- Écarter : l'action est gardée avec son motif (visible pour l'audit), jamais supprimée.
Réservé au gestionnaire. Journal : identifiants et dates seulement, jamais de nom."""

from datetime import date

from django.utils import timezone

from quali_formation.logging.log_metier import log_metier
from quali_formation.models import ActionAmelioration
from quali_formation.parametres_emails import centre_du_gestionnaire
from quali_formation.services import ErreurMetier

MOTIFS_ECART = ('Déjà fait ou en cours', 'Pas prioritaire pour le moment', 'Pas pertinent')


def _actions_proposees(organisme):
    return [{'id': a.pk, 'texte': a.texte, 'origine': a.origine, 'formation': a.formation.intitule if a.formation else None}
            for a in ActionAmelioration.objects.filter(organisme=organisme, statut=ActionAmelioration.Statut.PROPOSEE)
            .select_related('formation')]


def etat(organisme):
    """Actions encore à décider et nombre d'actions du plan à faire ou en cours."""
    proposees = _actions_proposees(organisme)
    return {
        'actions_proposees': proposees,
        'compteur': len(proposees),
        'plan': {'en_cours': ActionAmelioration.objects.filter(
            organisme=organisme, statut__in=(ActionAmelioration.Statut.A_FAIRE, ActionAmelioration.Statut.EN_COURS)).count()},
    }


class PlanAmeliorationService:
    @staticmethod
    def _proposee(organisme, pk):
        action = ActionAmelioration.objects.filter(organisme=organisme, pk=pk).first()
        if action is None:
            raise ErreurMetier('ACTION_INTROUVABLE', 'Action introuvable', 404)
        if action.statut != ActionAmelioration.Statut.PROPOSEE:
            raise ErreurMetier('DEJA_DECIDEE', 'Cette action a déjà été décidée', 409)
        return action

    @staticmethod
    def _decider(action, utilisateur, statut, **champs):
        for nom, valeur in champs.items():
            setattr(action, nom, valeur)
        action.statut, action.date_decision, action.decide_par = statut, timezone.now(), utilisateur
        action.save(update_fields=[*champs, 'statut', 'date_decision', 'decide_par'])

    def responsables(self, utilisateur):
        """GET /agent-ia/responsables/ : comptes de l'organisme (liste « Responsable »)."""
        organisme = centre_du_gestionnaire(utilisateur)
        return [{'id': u.pk, 'nom': u.nom_complet or u.email} for u in organisme.utilisateurs.all()]

    @log_metier("service", champs=["utilisateur.id", "utilisateur.organisme_id", "pk", "responsable", "echeance"],
                message="ACCEPTER_ACTION : action n° {pk} ajoutée au plan, responsable n° {responsable}, échéance {echeance}")
    def accepter(self, utilisateur, pk, responsable, echeance):
        """Ajoute l'action au plan (A_FAIRE) avec son responsable et sa date ; l'origine ne change pas."""
        organisme = centre_du_gestionnaire(utilisateur)
        action = self._proposee(organisme, pk)
        if not responsable or not echeance:
            raise ErreurMetier('CHAMPS_MANQUANTS', 'Choisissez le responsable et la date')
        compte = organisme.utilisateurs.filter(pk=responsable).first() if str(responsable).isdigit() else None
        if compte is None:
            raise ErreurMetier('RESPONSABLE_INCONNU', 'Choisissez un responsable de votre organisme')
        try:
            jour = date.fromisoformat(str(echeance))
        except ValueError:
            raise ErreurMetier('DATE_INVALIDE', 'Choisissez le responsable et la date') from None
        if jour < timezone.localdate():
            raise ErreurMetier('DATE_PASSEE', 'La date doit être aujourd’hui ou plus tard')
        self._decider(action, utilisateur, ActionAmelioration.Statut.A_FAIRE, responsable=compte, echeance=jour)
        return etat(organisme)

    @log_metier("service", champs=["utilisateur.id", "utilisateur.organisme_id", "pk", "motif"],
                message="ECARTER_ACTION : action n° {pk} écartée ({motif})")
    def ecarter(self, utilisateur, pk, motif):
        """Écarte l'action avec son motif ; elle est gardée (visible pour l'audit), jamais supprimée."""
        organisme = centre_du_gestionnaire(utilisateur)
        action = self._proposee(organisme, pk)
        if motif not in MOTIFS_ECART:
            raise ErreurMetier('MOTIF_MANQUANT', 'Choisissez un motif')
        self._decider(action, utilisateur, ActionAmelioration.Statut.ECARTEE, motif=motif)
        return etat(organisme)


plan_amelioration_service = PlanAmeliorationService()
