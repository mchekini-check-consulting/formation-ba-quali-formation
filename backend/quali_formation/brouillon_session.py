"""SCRUM-294 : brouillon de session.

« Enregistrer le brouillon » à chaque étape de « Nouvelle session » (Informations, Formateurs, Apprenants) : seule la
formation est obligatoire. Le brouillon apparaît dans l'onglet « Brouillons » de la liste des sessions ; un clic le
rouvre à l'étape où on s'était arrêté ; on peut le supprimer. Un brouillon n'a ni plan d'envoi, ni envoi, ni feuille
d'émargement (il n'a pas de fiche : `Session.objects` l'ignore). « Créer la session » : contrôles habituels (SCRUM-166),
puis il devient une session « Prévue »."""
from django.db import transaction

from quali_formation.models import Session
from quali_formation.services import (
    ErreurMetier,
    FormationIntrouvable,
    formations_visibles,
    session_service,
)

BROUILLON = Session.Statut.BROUILLON


class BrouillonIntrouvable(ErreurMetier):
    """404 : brouillon inexistant, déjà créé ou d'un autre centre (sans dire lequel)."""

    def __init__(self):
        super().__init__('BROUILLON_INTROUVABLE', 'Brouillon introuvable', 404)


class BrouillonSessionService:

    def lister(self, utilisateur):
        """Brouillons du centre, les derniers en premier (simple lecture : pas de log métier)."""
        return (Session.tous.filter(statut=BROUILLON, formation__in=formations_visibles(utilisateur))
                .select_related('formation').prefetch_related('formateurs', 'apprenants').order_by('-id'))

    def trouver(self, utilisateur, brouillon_id):
        brouillon = self.lister(utilisateur).filter(pk=brouillon_id).first()
        if brouillon is None:
            raise BrouillonIntrouvable()
        return brouillon

    @staticmethod
    def _controler(utilisateur, formation, formateurs, apprenants):
        if not formations_visibles(utilisateur).filter(pk=formation.pk).exists():
            raise FormationIntrouvable()
        if any(p.organisme_id != utilisateur.organisme_id for p in [*formateurs, *apprenants]):
            raise ErreurMetier('PERSONNE_INTROUVABLE', 'Un formateur ou un apprenant choisi n’existe pas dans votre centre.')

    def enregistrer(self, utilisateur, formateurs, apprenants, brouillon_id=None, **donnees):
        """Crée (`brouillon_id` vide) ou remplace un brouillon : seule la formation est contrôlée, ainsi que
        l'appartenance au centre des personnes cochées."""
        self._controler(utilisateur, donnees['formation'], formateurs, apprenants)
        with transaction.atomic():
            if brouillon_id is None:
                brouillon = Session.tous.create(statut=BROUILLON, **donnees)
            else:
                brouillon = self.trouver(utilisateur, brouillon_id)
                for champ, valeur in donnees.items():
                    setattr(brouillon, champ, valeur)
                brouillon.save()
            brouillon.formateurs.set(formateurs)
            brouillon.apprenants.set(apprenants)
        return self.trouver(utilisateur, brouillon.pk)

    def supprimer(self, utilisateur, brouillon_id):
        self.trouver(utilisateur, brouillon_id).delete()

    def creer_session(self, utilisateur, brouillon_id, formateurs, apprenants, **donnees):
        """« Créer la session » depuis le brouillon : contrôles de la création (SCRUM-166), puis statut « Prévue »."""
        with transaction.atomic():
            brouillon = Session.tous.select_for_update().filter(
                pk=self.trouver(utilisateur, brouillon_id).pk, statut=BROUILLON).first()
            if brouillon is None:
                raise BrouillonIntrouvable()
            return session_service.creer_session(utilisateur, formateurs, apprenants, brouillon=brouillon, **donnees)


brouillon_session_service = BrouillonSessionService()
