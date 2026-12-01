"""SCRUM-170 « Programmer un envoi depuis l'onglet Documents » : règles métier des envois d'une session (couche
service). Les envois ne sont lus et écrits que pour une session du centre du compte connecté (404 sinon)."""

from django.db import transaction

from quali_formation.models import (
    Envoi,
    EnvoiDestinataire,
    EnvoiElement,
    ModeleOrigine,
    TypeFormulaire,
)
from quali_formation.services import (
    ErreurMetier,
    FormulaireIntrouvable,
    email_entreprise,
    formulaire_service,
    session_service,
)

Categorie = EnvoiDestinataire.Categorie


def message_sans_email(noms):
    """« 1 destinataire n'a pas d'adresse e-mail : Thomas Petit. Ajoutez son adresse ou décochez-le pour programmer
    l'envoi. » ; au pluriel pour plusieurs destinataires (même texte que l'écran)."""
    if len(noms) == 1:
        return (f'1 destinataire n’a pas d’adresse e-mail : {noms[0]}. '
                'Ajoutez son adresse ou décochez-le pour programmer l’envoi.')
    return (f'{len(noms)} destinataires n’ont pas d’adresse e-mail : {", ".join(noms)}. '
            'Ajoutez leur adresse ou décochez-les pour programmer l’envoi.')


class EnvoiService:
    @staticmethod
    def _element(utilisateur, type_element, reference):
        """(type, référence, nom) d'un élément de la Bibliothèque : document type ou questionnaire du centre (pas de
        quiz, décision BA). 400 ELEMENT_INTROUVABLE sinon."""
        introuvable = ErreurMetier('ELEMENT_INTROUVABLE', 'Un document ou questionnaire choisi n’existe pas dans la '
                                   'Bibliothèque.')
        if type_element == EnvoiElement.Type.DOCUMENT:
            modele = ModeleOrigine.objects.filter(type=reference).first()
            if modele is None:
                raise introuvable
            return type_element, modele.type, modele.nom
        try:
            formulaire, origine = formulaire_service._trouver(utilisateur, reference)
        except FormulaireIntrouvable:
            raise introuvable from None
        source = formulaire or origine
        if source.type != TypeFormulaire.QUESTIONNAIRE:
            raise introuvable
        return type_element, str(reference), source.nom

    @staticmethod
    def _possibles(session):
        """Destinataires possibles de la session : {(catégorie, id): (objet, nom, e-mail)}. Entreprises : celles des
        apprenants inscrits (comme l'onglet Entreprises)."""
        possibles = {}
        for a in session.apprenants.select_related('entreprise_cliente'):
            possibles[(Categorie.APPRENANT, a.pk)] = (a, f'{a.prenom} {a.nom}', (a.email or '').strip())
            e = a.entreprise_cliente
            if e is not None:
                possibles[(Categorie.ENTREPRISE, e.pk)] = (e, e.raison_sociale, email_entreprise(e))
        for f in session.formateurs.all():
            possibles[(Categorie.FORMATEUR, f.pk)] = (f, f'{f.prenom} {f.nom}', (f.email or '').strip())
        return possibles

    def _controler(self, utilisateur, session, elements, destinataires):
        """Éléments et destinataires retenus (doublons ignorés) ; 400 ELEMENT_INTROUVABLE, DESTINATAIRE_INTROUVABLE (pas
        inscrit à la session), DESTINATAIRE_SANS_EMAIL. Rien n'est enregistré ici."""
        choisis = []
        for e in elements:
            element = self._element(utilisateur, e['type'], e['reference'])
            if element not in choisis:  # un même élément une seule fois
                choisis.append(element)
        possibles = self._possibles(session)
        retenus = []
        for d in destinataires:
            cle = (d['categorie'], d['id'])
            if cle not in possibles:
                raise ErreurMetier('DESTINATAIRE_INTROUVABLE', 'Un destinataire choisi n’est pas inscrit à cette session.')
            if cle not in [r[0] for r in retenus]:
                retenus.append((cle, *possibles[cle]))
        sans_email = [nom for _, _, nom, email in retenus if not email]
        if sans_email:
            raise ErreurMetier('DESTINATAIRE_SANS_EMAIL', message_sans_email(sans_email))
        return choisis, retenus

    @staticmethod
    def _ecrire_contenu(envoi, choisis, retenus):
        """(Ré)écrit les éléments et les destinataires de l'envoi."""
        EnvoiElement.objects.bulk_create(
            EnvoiElement(envoi=envoi, type=t, reference=r, nom=n, ordre=i) for i, (t, r, n) in enumerate(choisis))
        EnvoiDestinataire.objects.bulk_create(
            EnvoiDestinataire(envoi=envoi, categorie=categorie, nom=nom, email=email, **{categorie.lower(): objet})
            for (categorie, _), objet, nom, email in retenus)

    def programmer(self, utilisateur, session_id, date_envoi, heure_envoi, mode, elements, destinataires):
        """POST /sessions/<id>/envois/ : enregistre un envoi complet (au moins un élément et un destinataire, date, heure
        et mode : contrôlés par le sérialiseur). 404 SESSION_INTROUVABLE (autre centre), 400 ELEMENT_INTROUVABLE,
        DESTINATAIRE_INTROUVABLE (pas inscrit à la session), DESTINATAIRE_SANS_EMAIL (rien n'est enregistré)."""
        session = session_service._session_du_centre(utilisateur, session_id)
        choisis, retenus = self._controler(utilisateur, session, elements, destinataires)
        with transaction.atomic():
            envoi = Envoi.objects.create(session=session, date_envoi=date_envoi, heure_envoi=heure_envoi, mode=mode,
                                         cree_par=utilisateur)
            self._ecrire_contenu(envoi, choisis, retenus)
        return envoi

    @staticmethod
    def _envoi_de_la_session(session, envoi_id):
        """SCRUM-173 : envoi de cette session (donc du centre) ; 404 ENVOI_INTROUVABLE sinon."""
        envoi = session.envois.filter(pk=envoi_id).first()
        if envoi is None:
            raise ErreurMetier('ENVOI_INTROUVABLE', 'Envoi introuvable', 404)
        return envoi

    def modifier(self, utilisateur, session_id, envoi_id, date_envoi, heure_envoi, mode, elements, destinataires):
        """SCRUM-173 : PUT /sessions/<id>/envois/<envoi>/ « Enregistrer » : remplace les éléments, destinataires, date,
        heure et mode de l'envoi, avec les mêmes contrôles qu'à la création (rien n'est modifié s'ils échouent). 404
        SESSION_INTROUVABLE (autre centre), ENVOI_INTROUVABLE (pas un envoi de cette session)."""
        session = session_service._session_du_centre(utilisateur, session_id)
        envoi = self._envoi_de_la_session(session, envoi_id)
        choisis, retenus = self._controler(utilisateur, session, elements, destinataires)
        with transaction.atomic():
            envoi.date_envoi, envoi.heure_envoi, envoi.mode = date_envoi, heure_envoi, mode
            envoi.save(update_fields=['date_envoi', 'heure_envoi', 'mode'])
            envoi.elements.all().delete()
            envoi.destinataires.all().delete()
            self._ecrire_contenu(envoi, choisis, retenus)
        return Envoi.objects.prefetch_related('elements', 'destinataires').get(pk=envoi.pk)

    def supprimer(self, utilisateur, session_id, envoi_id):
        """SCRUM-173 : DELETE /sessions/<id>/envois/<envoi>/ : supprime l'envoi, ses éléments et ses destinataires. 404
        SESSION_INTROUVABLE (autre centre), ENVOI_INTROUVABLE."""
        session = session_service._session_du_centre(utilisateur, session_id)
        self._envoi_de_la_session(session, envoi_id).delete()

    def lister(self, utilisateur, session_id):
        """GET /sessions/<id>/envois/ : envois de la session, par date et heure. 404 pour une session d'un autre centre."""
        session = session_service._session_du_centre(utilisateur, session_id)
        return list(session.envois.prefetch_related('elements', 'destinataires'))


envoi_service = EnvoiService()
