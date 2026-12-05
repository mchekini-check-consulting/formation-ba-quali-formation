"""SCRUM-266 (E11) « Modifier la feuille d'émargement » : retirer ou ajouter un apprenant, changer de formateur
(RG-E43 à RG-E46, RG-E48). Seulement le gestionnaire, dans la feuille ouverte depuis l'onglet Émargement ; tous les
contrôles sont faits ici (statut de la feuille, centre, déjà signé, dernier apprenant, e-mail, places).

Décisions BA (05/12/2026) : retrait sans motif (point à valider n° 9) ; un apprenant inscrit depuis la feuille l'est
simplement, sans document (point n° 10) ; session complète : refus ; feuille non émargée : comme clôturée ; e-mail
d'une personne créée : même vérification du domaine que les fiches (SCRUM-208). Chaque retrait, ajout et changement de
formateur est tracé (qui, quand). Journaux : jamais de nom ni d'e-mail."""

from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import transaction

from quali_formation.emargement import (
    _personne,
    a_signe,
    apprenants_de,
    detail_gestionnaire,
    envoyer_lien,
    formateur_par_defaut,
    modifiable,
    synchroniser,
)
from quali_formation.logging.log_metier import log_metier
from quali_formation.models import (
    Apprenant,
    Entreprise,
    Formateur,
    ModificationEmargement,
)
from quali_formation.services import ErreurMetier, _sans_accents, session_service
from quali_formation.verification_email import probleme_domaine

Action = ModificationEmargement.Action
CHAMP_ORGANISME = 'utilisateur.organisme_id'
RECHERCHE_MIN = 2  # RG-E45 : au moins 2 lettres
SUGGESTIONS_MAX = 6
MESSAGES_STATUT = {
    'apprenants': 'Cette feuille ne se modifie plus : elle est clôturée ou n’a pas été émargée.',
    'formateur': 'Le formateur ne change plus une fois la demi-journée lancée : la signature d’ouverture prouve qui a '
                 'donné la séance.',
    'horaires': 'Les horaires et le lieu ne changent plus une fois la demi-journée lancée.',  # SCRUM-267 (RG-E50)
}
STATUTS_APPRENANT = dict(Apprenant.Statut.choices)


def _refus(code, message, statut_http=400):
    return ErreurMetier(code, message, statut_http)


def _correspond(personne, recherche):
    """Recherche sur le prénom et le nom, dans les deux sens, sans accents ni majuscules."""
    noms = (f'{personne.prenom} {personne.nom}', f'{personne.nom} {personne.prenom}')
    return any(recherche in _sans_accents(n) for n in noms)


def _nom_complet(texte):
    """« julie martin » -> (« Julie », « Martin ») ; 400 si le prénom et le nom ne sont pas donnés tous les deux."""
    mots = str(texte or '').split()
    if len(mots) < 2:
        raise _refus('NOM_INCOMPLET', 'Indiquez le prénom et le nom.')
    return mots[0].capitalize()[:100], ' '.join(m.capitalize() for m in mots[1:])[:100]


def _email(valeur, message):
    """E-mail obligatoire et valide, domaine vérifié comme dans les fiches (SCRUM-208)."""
    email = str(valeur or '').strip().lower()
    try:
        validate_email(email)
    except ValidationError:
        raise _refus('EMAIL_INVALIDE', message) from None
    probleme = probleme_domaine(email)
    if probleme:
        raise _refus('EMAIL_INVALIDE', probleme)
    return email


class ModificationFeuilleService:
    @staticmethod
    def _contexte(utilisateur, session_id, feuille_id, quoi):
        """(session, feuille) d'une session du centre (404 sinon), si la feuille se modifie encore pour `quoi` (400)."""
        session = session_service._session_du_centre(utilisateur, session_id)
        synchroniser(session)
        feuille = (session.feuilles_emargement.select_related('session__formation', 'formateur')
                   .filter(pk=feuille_id).first())
        if feuille is None:
            raise _refus('FEUILLE_INTROUVABLE', 'Feuille d’émargement introuvable', 404)
        if not modifiable(feuille, quoi):
            raise _refus('FEUILLE_NON_MODIFIABLE', MESSAGES_STATUT[quoi])
        return session, feuille

    @staticmethod
    def _tracer(feuille, action, utilisateur, apprenant=None, formateur=None):
        ModificationEmargement.objects.create(feuille=feuille, action=action, apprenant=apprenant, formateur=formateur,
                                              par=utilisateur)

    @staticmethod
    def _resultat(feuille, message):
        return {**detail_gestionnaire(feuille), 'message': message, 'action': True}

    # ---- Retirer un apprenant (RG-E44) ----

    @log_metier("service", champs=[CHAMP_ORGANISME, "session_id", "feuille_id"], message="Apprenant retiré de la feuille")
    @transaction.atomic
    def retirer(self, utilisateur, session_id, feuille_id, apprenant_id):
        """Pas de motif ; impossible s'il a signé ; au moins un apprenant reste sur la feuille."""
        _, feuille = self._contexte(utilisateur, session_id, feuille_id, 'apprenants')
        sur_la_feuille = list(apprenants_de(feuille))
        apprenant = next((a for a in sur_la_feuille if str(a.pk) == str(apprenant_id)), None)
        if apprenant is None:
            raise _refus('APPRENANT_INTROUVABLE', 'Cet apprenant n’est pas sur la feuille.', 404)
        if a_signe(feuille, apprenant):
            raise _refus('DEJA_SIGNE', f'{_personne(apprenant)} a déjà signé : il ne peut plus être retiré.')
        if len(sur_la_feuille) <= 1:
            raise _refus('DERNIER_APPRENANT', 'Gardez au moins un apprenant sur la feuille.')
        feuille.apprenants_retires.add(apprenant)
        self._tracer(feuille, Action.RETRAIT, utilisateur, apprenant=apprenant)
        return self._resultat(feuille, f'{_personne(apprenant)} a été retiré de la feuille.')

    # ---- Ajouter un apprenant (RG-E45) ----

    def candidats_apprenants(self, utilisateur, session_id, feuille_id, recherche):
        """Les apprenants du centre qui ne sont pas sur la feuille, pour 2 lettres et plus du prénom ou du nom."""
        session, feuille = self._contexte(utilisateur, session_id, feuille_id, 'apprenants')
        texte = _sans_accents(str(recherche or '').strip())
        if len(texte) < RECHERCHE_MIN:
            return {'apprenants': []}
        sur_la_feuille = set(apprenants_de(feuille).values_list('pk', flat=True))
        inscrits = set(session.apprenants.values_list('pk', flat=True))
        trouves = [a for a in Apprenant.objects.filter(organisme_id=utilisateur.organisme_id)
                   .select_related('entreprise_cliente').order_by('nom', 'prenom', 'id')
                   if a.pk not in sur_la_feuille and _correspond(a, texte)]
        return {'apprenants': [{'id': a.pk, 'nom': _personne(a), 'inscrit': a.pk in inscrits,
                                'detail': a.entreprise_cliente.raison_sociale if a.entreprise_cliente_id
                                else STATUTS_APPRENANT.get(a.statut, 'Particulier')}
                               for a in trouves[:SUGGESTIONS_MAX]]}

    @staticmethod
    def _verifier_places(session):
        if session.nombre_places and session.apprenants.count() >= session.nombre_places:
            raise _refus('SESSION_COMPLETE', f'La session est complète ({session.nombre_places} places) : augmentez le '
                                             'nombre de places dans la fiche de la session.')

    def _creer_apprenant(self, utilisateur, donnees):
        """« Créer « Prénom Nom » » : e-mail obligatoire (il sert à signer, RG-E09), entreprise ou « Particulier »."""
        prenom, nom = _nom_complet(donnees.get('nom_complet'))
        email = _email(donnees.get('email'), 'Indiquez un e-mail valide : l’apprenant en a besoin pour signer.')
        entreprise = None
        if donnees.get('entreprise') not in (None, ''):
            entreprise = Entreprise.objects.filter(pk=donnees.get('entreprise'), organisme_id=utilisateur.organisme_id).first()
            if entreprise is None:
                raise _refus('ENTREPRISE_INTROUVABLE', 'Cette entreprise n’existe pas dans votre centre.')
        statut = Apprenant.Statut.SALARIE if entreprise else Apprenant.Statut.PARTICULIER
        return Apprenant.objects.create(organisme_id=utilisateur.organisme_id, prenom=prenom, nom=nom, email=email,
                                        statut=statut, entreprise_cliente=entreprise)

    @log_metier("service", champs=[CHAMP_ORGANISME, "session_id", "feuille_id", "resultat.action_faite"],
                message="Apprenant ajouté à la feuille")
    @transaction.atomic
    def ajouter(self, utilisateur, session_id, feuille_id, donnees):
        """Déjà inscrit : remis sur la feuille ; du centre, non inscrit : inscrit à la session puis ajouté (il apparaît
        aussi sur les autres feuilles non clôturées) ; inconnu : créé, inscrit et ajouté. Inscription simple, sans
        document (décision BA). Session complète : refus."""
        session, feuille = self._contexte(utilisateur, session_id, feuille_id, 'apprenants')
        donnees = donnees if isinstance(donnees, dict) else {}
        if isinstance(donnees.get('creer'), dict):
            self._verifier_places(session)
            apprenant = self._creer_apprenant(utilisateur, donnees['creer'])
            action = Action.CREATION
        else:
            apprenant = Apprenant.objects.filter(pk=donnees.get('apprenant') if str(donnees.get('apprenant', '')).isdigit()
                                                 else None, organisme_id=utilisateur.organisme_id).first()
            if apprenant is None:
                raise _refus('APPRENANT_INTROUVABLE', 'Cet apprenant n’existe pas dans votre centre.', 404)
            if apprenants_de(feuille).filter(pk=apprenant.pk).exists():
                raise _refus('DEJA_SUR_LA_FEUILLE', f'{_personne(apprenant)} est déjà sur la feuille.', 409)
            inscrit = session.apprenants.filter(pk=apprenant.pk).exists()
            if not inscrit:
                self._verifier_places(session)
            action = Action.AJOUT if inscrit else Action.INSCRIPTION
        session.apprenants.add(apprenant)
        feuille.apprenants_retires.remove(apprenant)
        self._tracer(feuille, action, utilisateur, apprenant=apprenant)
        message = (f'{_personne(apprenant)} a été ajouté à la feuille.' if action == Action.AJOUT
                   else f'{_personne(apprenant)} a été inscrit à la session et ajouté à la feuille.')
        # SCRUM-269 (RG-E41) : feuille à distance déjà ouverte : il reçoit son lien personnel
        from quali_formation.emargement_lien import (
            ajoute_a_distance,  # import ici : il importe emargement
        )
        message += ajoute_a_distance(feuille, apprenant)
        return {**self._resultat(feuille, message), 'action_faite': action}

    # ---- Changer de formateur (RG-E48) ----

    def candidats_formateurs(self, utilisateur, session_id, feuille_id, recherche):
        """Les formateurs du centre, sauf celui de la feuille."""
        session, feuille = self._contexte(utilisateur, session_id, feuille_id, 'formateur')
        texte = _sans_accents(str(recherche or '').strip())
        if len(texte) < RECHERCHE_MIN:
            return {'formateurs': []}
        de_la_session = set(session.formateurs.values_list('pk', flat=True))
        trouves = [f for f in Formateur.objects.filter(organisme_id=utilisateur.organisme_id).order_by('nom', 'prenom', 'id')
                   if f.pk != feuille.formateur_id and _correspond(f, texte)]
        return {'formateurs': [{'id': f.pk, 'nom': _personne(f), 'de_la_session': f.pk in de_la_session,
                                'detail': f.get_statut_display()} for f in trouves[:SUGGESTIONS_MAX]]}

    @staticmethod
    def _formateur_choisi(utilisateur, donnees):
        if isinstance(donnees.get('creer'), dict):
            prenom, nom = _nom_complet(donnees['creer'].get('nom_complet'))
            email = _email(donnees['creer'].get('email'), 'Indiquez un e-mail valide : le formateur en a besoin pour '
                                                          'recevoir son lien.')
            return Formateur.objects.create(organisme_id=utilisateur.organisme_id, prenom=prenom, nom=nom, email=email)
        identifiant = donnees.get('formateur')
        formateur = Formateur.objects.filter(pk=identifiant if str(identifiant or '').isdigit() else None,
                                             organisme_id=utilisateur.organisme_id).first()
        if formateur is None:
            raise _refus('FORMATEUR_INTROUVABLE', 'Ce formateur n’existe pas dans votre centre.', 404)
        return formateur

    @log_metier("service", champs=[CHAMP_ORGANISME, "session_id", "feuille_id", "resultat.lien_envoye"],
                message="Formateur changé pour une demi-journée")
    @transaction.atomic
    def changer_formateur(self, utilisateur, session_id, feuille_id, donnees):
        """Seulement sur une feuille à venir ou à lancer, pour cette demi-journée. Le remplaçant porte la mention
        « Remplaçant » et reçoit un lien valable seulement pour cette demi-journée ; le formateur prévu ne la voit plus
        sur son écran et ne peut plus la lancer. Revenir au formateur prévu retire la mention."""
        session, feuille = self._contexte(utilisateur, session_id, feuille_id, 'formateur')
        formateur = self._formateur_choisi(utilisateur, donnees if isinstance(donnees, dict) else {})
        if formateur.pk == feuille.formateur_id:
            raise _refus('MEME_FORMATEUR', f'{_personne(formateur)} est déjà le formateur de cette demi-journée.', 409)
        feuille.formateur = formateur
        feuille.formateur_remplacant = formateur != formateur_par_defaut(session)
        feuille.save(update_fields=['formateur', 'formateur_remplacant'])
        self._tracer(feuille, Action.FORMATEUR, utilisateur, formateur=formateur)
        envoye = feuille.formateur_remplacant and envoyer_lien(session, formateur, feuille)
        suite = ' Son lien pour cette demi-journée lui a été envoyé.' if envoye else ''
        return {**self._resultat(feuille, f'{_personne(formateur)} assure cette demi-journée.{suite}'),
                'lien_envoye': envoye}


modification_feuille_service = ModificationFeuilleService()
