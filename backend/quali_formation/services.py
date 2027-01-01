"""Règles de gestion du module Formations (RG01 à RG38), indépendantes de l'API pour être testées seules."""

import json
import logging
import re
import secrets
import unicodedata
from pathlib import Path
from zoneinfo import ZoneInfo

import mammoth
import nh3
import openpyxl
from django.contrib.auth.hashers import check_password, make_password
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import IntegrityError, transaction
from django.db.models import Count, ProtectedError, Q, Value
from django.db.models.functions import Concat, Lower
from django.utils import timezone
from rest_framework.exceptions import APIException

from quali_formation import objectifs as regles_objectifs
from quali_formation.blocs import blocs_manquants, nettoyer_reconnaissance
from quali_formation.comparaison import meme_document
from quali_formation.formulaire_import import (
    MAX_LIGNES_EXCEL,
    detecter_excel,
    detecter_word,
)
from quali_formation.logging.log_metier import log_metier
from quali_formation.logging.loggable import error_fields
from quali_formation.models import (
    Apprenant,
    Entreprise,
    EnvoiElement,
    Formateur,
    FormateurDocument,
    Formation,
    FormationHistorique,
    Formulaire,
    FormulaireOrigine,
    Item,
    ModeleFormation,
    ModeleGenerique,
    ModeleOrigine,
    Organisme,
    Sequence,
    Session,
    TypeFormulaire,
    TypeModele,
    Utilisateur,
    Variable,
)
from quali_formation.serializers import ItemSerializer
from quali_formation.signature import SignatureRefusee, signable
from quali_formation.signature import controler as controler_signature
from quali_formation.word_export import docx_depuis_html

Statut = Formation.Statut
Publication = Formation.Publication
# SCRUM-294 : un brouillon de session ne compte pas dans le nombre de sessions d'une personne
SANS_BROUILLON = ~Q(sessions__statut=Session.Statut.BROUILLON)
Action = FormationHistorique.Action


def email_entreprise(entreprise):
    """SCRUM-170 : adresse d'envoi d'une entreprise cliente (décision BA) : celle de l'interlocuteur, à défaut celle de
    l'entreprise ; '' si aucune."""
    return (entreprise.interlocuteur_email or entreprise.email or '').strip()


class ErreurMetier(APIException):
    """Règle de gestion non respectée ; `code` permet au frontend d'ouvrir la bonne pop-up.
    Erreur « client » (4xx) : les journaux (@log_metier) la classent en avertissement, pas en panne."""

    def __init__(self, code, message, statut_http=400, **details):
        super().__init__(message)
        self.status_code = statut_http
        self.code = code
        self.message = message
        self.statut_http = statut_http
        self.details = details


class FormationIntrouvable(ErreurMetier):
    """404 : formation inexistante ou appartenant à un autre compte (sans dire laquelle des deux)."""

    def __init__(self):
        super().__init__('FORMATION_INTROUVABLE', 'Formation introuvable', 404)


def _prochaine_reference():
    # RG03 : FOR-AAAA-NNN, numéro suivant pour l'année en cours
    annee = timezone.localdate().year
    prefixe = f'FOR-{annee}-'
    refs = Formation.objects.filter(reference__startswith=prefixe).values_list('reference', flat=True)
    numeros = [int(r[len(prefixe):]) for r in refs if r[len(prefixe):].isdigit()]
    return f'{prefixe}{max(numeros, default=0) + 1:03d}'


def _remplacer_sequences(formation, sequences):
    """Les séquences enregistrées, dans l'ordre (pour y relier les objectifs, SCRUM-110)."""
    formation.sequences.all().delete()
    Sequence.objects.bulk_create(
        Sequence(formation=formation, ordre=i, **s) for i, s in enumerate(sequences)
    )
    return list(Sequence.objects.filter(formation=formation).order_by('ordre', 'id'))


def _libelles_demandes(demandes):
    """SCRUM-110 : objectifs envoyés par l'écran ; RG-110-3 : vides ignorés, doublon refusé."""
    libelles = []
    for libelle in (x.strip() for x in demandes):
        if not libelle:
            continue
        if any(regles_objectifs.meme_objectif(libelle, o) for o in libelles):
            raise ErreurMetier('OBJECTIF_EXISTANT', 'Cet objectif existe déjà.', objectif=libelle)
        libelles.append(libelle)
    return libelles


def _positions_demandees(numero, lettres, libelles):
    """Les objectifs cochés d'une séquence (lettres) ; lettre inconnue : 400."""
    positions = set()
    for lettre in lettres:
        p = regles_objectifs.position(lettre)
        if p is None or p >= len(libelles):
            raise ErreurMetier('OBJECTIF_INCONNU', f'La séquence {numero} est reliée à un objectif qui n’existe pas ({lettre}).')
        positions.add(p)
    return sorted(positions)


def _objectifs_demandes(donnees, sequences):
    """SCRUM-110 : (libellés des objectifs dans l'ordre, positions des objectifs de chaque séquence). Sans liste
    `objectifs` (ancien format), ils sont repris du texte du bloc Objectifs ; une séquence sans `objectifs` est reliée à
    l'objectif égal à son « Objectif visé ». Retire `objectifs` des données de la formation et des séquences."""
    demandes = donnees.pop('objectifs', None)
    if demandes is None:
        libelles = regles_objectifs.decouper(donnees['valeurs'].get('objectifs'))
    else:
        libelles = _libelles_demandes(demandes)
    liens = []
    for numero, sequence in enumerate(sequences, start=1):
        lettres = sequence.pop('objectifs', None)
        if lettres is None:
            vise = str(sequence.get('objectif_vise') or '').strip().rstrip('.')
            liens.append([i for i, o in enumerate(libelles) if vise and regles_objectifs.meme_objectif(o, vise)][:1])
        else:
            liens.append(_positions_demandees(numero, lettres, libelles))
    return libelles, liens


def _statut_demande(donnees, nb_sequences, action, forcer, manques_objectifs=()):
    """Statut visé par l'enregistrement : Brouillon (RG02), ou Validée / Incomplète (RG01, RG13 à RG15). SCRUM-110
    (RG-110-8) : les contrôles des objectifs et du programme comptent comme des manques."""
    if action != 'valider':
        return Statut.BROUILLON
    duree = donnees.get('duree_heures')
    if duree is None or duree <= 0 or not donnees.get('modalite'):
        raise ErreurMetier('BASE_INCOMPLETE', "Renseignez l'intitulé et une durée supérieure à 0.")
    manque = blocs_manquants(donnees['valeurs'], donnees['modalite'], nb_sequences)
    incomplete = bool(manque or manques_objectifs)
    if incomplete and not forcer:
        message = (f'{len(manque)} bloc(s) ne sont pas remplis.' if manque
                   else 'Des objectifs ou des séquences ne sont pas reliés.')
        raise ErreurMetier('BLOCS_MANQUANTS', message, 409, blocs=[b.id for b in manque],
                           objectifs=list(manques_objectifs))
    return Statut.INCOMPLETE if incomplete else Statut.VALIDEE


def formations_visibles(utilisateur):
    """Formations que ce compte voit et modifie : celles créées par les comptes de son centre (SCRUM-221) ;
    aucune si personne n'est connecté ou si le centre n'est pas encore renseigné.
    Seul endroit qui décide « qui voit quoi » pour les formations (et donc leurs sessions)."""
    if utilisateur is None or utilisateur.organisme_id is None:
        return Formation.objects.none()
    return (Formation.objects.filter(proprietaire__organisme_id=utilisateur.organisme_id)
            .select_related('proprietaire__organisme'))


def _organisme_requis(utilisateur):
    """SCRUM-221 : rien ne se crée tant que le centre n'est pas renseigné (formulaire de première connexion)."""
    if utilisateur.organisme_id is None:
        raise ErreurMetier('ORGANISME_A_RENSEIGNER',
                           'Renseignez d’abord les informations de votre centre.', 403)
    return utilisateur.organisme


def _meme_intitule(intitule):
    # Majuscules et espaces en trop ignorés : « Excel  avancé » = « excel avancé »
    return ' '.join(intitule.split()).casefold()


def _verifier_intitule_unique(formation, donnees, utilisateur):
    """SCRUM-20 : une autre formation du compte porte déjà cet intitulé (la formation modifiée est exclue)."""
    autres = formations_visibles(utilisateur)
    if formation is not None:
        autres = autres.exclude(pk=formation.pk)
    cherche = _meme_intitule(donnees['intitule'])
    if any(_meme_intitule(i) == cherche for i in autres.values_list('intitule', flat=True)):
        raise ErreurMetier('INTITULE_EXISTANT', 'Une formation portant le même nom existe déjà.', 409)


def _etat_objectifs(formation):
    """SCRUM-110 : objectifs et liens enregistrés, au format de _objectifs_demandes (pour voir s'ils changent) ;
    None pour une nouvelle formation."""
    if formation is None:
        return None
    objectifs, par_sequence = regles_objectifs.lus(formation)
    return [o.libelle for o in objectifs], par_sequence


def _nouvelle_formation(utilisateur):
    """Une nouvelle formation appartient au compte qui la crée ; centre et auteur : ceux du compte connecté, jamais des
    valeurs saisies."""
    formation = Formation(proprietaire=utilisateur)
    if utilisateur is not None:
        formation.organisme = utilisateur.organisme.raison_sociale if utilisateur.organisme else ''
        formation.preparee_par = utilisateur.nom_complet
    return formation


def _historiser_enregistrement(formation, avant, apres, utilisateur):
    """Création ou modification ; SCRUM-110 (RG-110-10) : une ligne de plus si les objectifs ou les liens des séquences
    ont changé (`avant` : None pour une création)."""
    _historiser(formation, Action.CREATION if avant is None else Action.MODIFICATION, utilisateur)
    if avant is not None and avant != apres:
        _historiser(formation, Action.OBJECTIFS, utilisateur)


def _historiser(formation, action, utilisateur):
    # formation_historique : une ligne par action, avec l'utilisateur connecté et la date
    FormationHistorique.objects.create(formation=formation, reference=formation.reference, intitule=formation.intitule,
                                       utilisateur=utilisateur, action=action)


def _ajuster_publication(formation):
    # RG28 : une formation publiée qui repasse en brouillon redevient « À publier »
    if formation.statut == Statut.BROUILLON:
        if formation.publication == Publication.PUBLIEE:
            formation.publication = Publication.A_PUBLIER
    elif not formation.publication:
        formation.publication = Publication.A_PUBLIER  # RG24 : validée ou incomplète


def _enregistrer_avec_reference(formation):
    # RG03 + RG04 ; en cas d'enregistrements simultanés, le numéro suivant est repris
    for _ in range(5):
        formation.reference = _prochaine_reference()
        formation.version = 1
        try:
            with transaction.atomic():
                formation.save()
            return
        except IntegrityError:
            continue
    raise ErreurMetier('REFERENCE', "Impossible d'attribuer une référence, réessayez.", 409)


class FormationService:
    """Règles de gestion du module Formations (couche service, logs métier par @log_metier)."""

    @log_metier("service", champs=["action", "forcer", "doublon_accepte", "resultat.statut"])
    def enregistrer(self, formation, donnees, action, forcer=False, doublon_accepte=False, utilisateur=None):
        """Crée (formation=None) ou modifie une formation.

        action « brouillon » : seul l'intitulé est obligatoire (RG02) ;
        action « valider » : intitulé, durée > 0 et modalité obligatoires (RG01), puis Validée si tous les
        blocs sont complets (RG13), sinon refus sauf `forcer` qui l'enregistre Incomplète (RG14, RG15).
        Même intitulé qu'une autre formation du compte : refus sauf `doublon_accepte` (SCRUM-20).
        Une nouvelle formation appartient au compte `utilisateur` qui la crée.
        Une formation archivée ne se modifie pas : il faut d'abord la restaurer (SCRUM-23).
        """
        if formation is not None and formation.statut == Statut.ARCHIVEE:
            raise ErreurMetier('ARCHIVEE', "Une formation archivée ne se modifie pas : restaurez-la d'abord.", 409)
        if not donnees['intitule'].strip():
            raise ErreurMetier('INTITULE_REQUIS', "L'intitulé est obligatoire.")
        sequences = donnees.pop('sequences')
        # SCRUM-110 : objectifs un par un ; le texte du bloc Objectifs est recalculé (documents, questionnaires)
        libelles, liens = _objectifs_demandes(donnees, sequences)
        donnees['valeurs'] = {**donnees['valeurs'], 'objectifs': regles_objectifs.texte(libelles)}
        # SCRUM-296 (RG3, RG5) : réponses du bloc « Reconnaissance » qui ne servent plus retirées, code en majuscules
        donnees['valeurs'] = nettoyer_reconnaissance(donnees['valeurs'], donnees['modalite'])
        alerte = regles_objectifs.alertes(libelles, liens)

        statut = _statut_demande(donnees, len(sequences), action, forcer,
                                 regles_objectifs.manques_validation(alerte, len(sequences),
                                                                     sum(s['duree_heures'] or 0 for s in sequences),
                                                                     donnees.get('duree_heures')))
        if not doublon_accepte:
            _verifier_intitule_unique(formation, donnees, utilisateur)

        with transaction.atomic():
            nouvelle = formation is None
            avant = _etat_objectifs(formation)
            if nouvelle:
                formation = _nouvelle_formation(utilisateur)
            else:
                formation.version += 1  # RG04
            for champ, valeur in donnees.items():
                setattr(formation, champ, valeur)
            formation.statut = statut
            _ajuster_publication(formation)
            if nouvelle:
                _enregistrer_avec_reference(formation)
            else:
                formation.save()
            regles_objectifs.remplacer(formation, libelles, _remplacer_sequences(formation, sequences), liens)
            _historiser_enregistrement(formation, avant, (libelles, liens), utilisateur)
        return formation


    @log_metier("service", champs=["formation.id", "formation.statut"])
    def archiver(self, formation, utilisateur=None):
        # SCRUM-23 : la formation quitte « Toutes » pour le filtre « Archivées »
        formation.statut = Statut.ARCHIVEE
        with transaction.atomic():
            formation.save()
            _historiser(formation, Action.ARCHIVAGE, utilisateur)
        return formation


    @log_metier("service", champs=["formation.id", "formation.statut"])
    def restaurer(self, formation, utilisateur=None):
        # SCRUM-23 : retour en brouillon (et donc « À publier », RG28)
        if formation.statut != Statut.ARCHIVEE:
            raise ErreurMetier('NON_ARCHIVEE', "Seule une formation archivée peut être restaurée.", 409)
        formation.statut = Statut.BROUILLON
        _ajuster_publication(formation)
        with transaction.atomic():
            formation.save()
            _historiser(formation, Action.RESTAURATION, utilisateur)
        return formation


    @log_metier("service", champs=["formation.id", "formation.statut"])
    def supprimer(self, formation, utilisateur=None):
        # SCRUM-23 : une formation qui a des sessions doit d'abord être archivée
        if formation.sessions.exists() and formation.statut != Statut.ARCHIVEE:
            raise ErreurMetier('A_DES_SESSIONS', 'Cette formation a des sessions : archivez-la avant de la supprimer.', 409)
        with transaction.atomic():
            _historiser(formation, Action.SUPPRESSION, utilisateur)  # la ligne reste, sans lien vers la formation
            formation.delete()


    @log_metier("service", champs=["formation.id", "formation.statut"])
    def publier(self, formation, confirmer=False):
        # RG24 : un brouillon ne peut pas être publié
        if formation.statut not in (Statut.VALIDEE, Statut.INCOMPLETE):
            raise ErreurMetier('NON_PUBLIABLE', 'Seule une formation validée ou incomplète peut être publiée.', 409)
        # RG26
        if not formation.sequences.exists():
            raise ErreurMetier('PROGRAMME_REQUIS', 'Une formation ne peut pas être publiée sans son programme.', 409)
        # RG27
        if formation.statut == Statut.INCOMPLETE and not confirmer:
            raise ErreurMetier('CONFIRMATION_REQUISE', "Confirmez la publication d'une formation incomplète.", 409)
        formation.publication = Publication.PUBLIEE
        formation.save()
        return formation


    @log_metier("service", champs=["formation.id", "formation.statut"])
    def retirer_publication(self, formation):
        formation.publication = Publication.A_PUBLIER
        formation.save()
        return formation


    @log_metier("service", champs=["formation.id"])
    def ajouter_session(self, formation, date_debut, date_fin, lieu='', nombre_places=None):
        if formation.statut == Statut.ARCHIVEE:  # SCRUM-23
            raise ErreurMetier('ARCHIVEE', 'Une formation archivée ne reçoit plus de nouvelle session.', 409)
        if date_fin < date_debut:  # RG38
            raise ErreurMetier('DATES_INVALIDES', 'La date de fin ne peut pas être avant la date de début.')
        return Session.objects.create(formation=formation, date_debut=date_debut, date_fin=date_fin,
                                      lieu=lieu, nombre_places=nombre_places)


formation_service = FormationService()


MSG_ENTREPRISE_DEJA_ENREGISTREE = 'Cette entreprise est déjà enregistrée'  # SCRUM-113

# SCRUM-119 : documents d'un formateur (CV, diplômes)
FORMATS_DOCUMENT = ('pdf', 'jpg', 'jpeg', 'png', 'doc', 'docx')
TAILLE_MAX_DOCUMENT = 10 * 1024 * 1024
MAX_CV = 1
MAX_DIPLOMES = 5


def _sans_accents(texte):
    """Minuscules, sans accents (SCRUM-196) : « Lefèvre » est trouvé avec « lefevre »."""
    return ''.join(c for c in unicodedata.normalize('NFD', texte or '') if not unicodedata.combining(c)).lower()


class SessionService:
    """Règles de gestion de Sessions et planning (SCRUM-25)."""

    @log_metier("service", champs=["resultat.taille"])
    def lister_sessions(self, utilisateur):
        # Seulement les sessions des formations du compte
        return (Session.objects.filter(formation__in=formations_visibles(utilisateur))
                .select_related('formation').prefetch_related('formateurs', 'apprenants'))

    def rechercher_sessions(self, utilisateur, recherche='', formation=None, formateur=None, modalite='', du=None,
                            au=None):
        """SCRUM-196 : sessions du centre (même filtrage que la liste, SCRUM-167), filtrées par formation, formateur et
        modalité (identifiants et code), par période (`du`, `au` : au moins un jour de la session dans la période) et
        par `recherche` : intitulé de la formation, lieu ou prénom et nom d'un
        formateur, sans tenir compte des accents ni de la casse. Critères facultatifs et cumulables ; sans critère,
        la liste de la SCRUM-167."""
        sessions = self.lister_sessions(utilisateur)
        if formation:
            sessions = sessions.filter(formation_id=formation)
        if formateur:
            sessions = sessions.filter(formateurs__id=formateur)
        if modalite:
            sessions = sessions.filter(modalite=modalite)
        # Période : au moins un jour de la session entre `du` et `au` (bornes comprises, chacune facultative)
        if du:
            sessions = sessions.filter(date_fin__gte=du)
        if au:
            sessions = sessions.filter(date_debut__lte=au)
        texte = _sans_accents(recherche.strip())
        if not texte:
            return sessions
        return [s for s in sessions
                if any(texte in _sans_accents(t) for t in
                       [s.formation.intitule, s.lieu, *(f'{f.prenom} {f.nom}' for f in s.formateurs.all())])]

    def _session_du_centre(self, utilisateur, session_id):
        """Session du centre du compte (même filtrage que la liste, SCRUM-167) ; 404 SESSION_INTROUVABLE si elle
        n'existe pas ou appartient à un autre centre (sans dire laquelle des deux)."""
        session = (self.lister_sessions(utilisateur).filter(pk=session_id)
                   .prefetch_related('apprenants__entreprise_cliente').first())
        if session is None:
            raise ErreurMetier('SESSION_INTROUVABLE', 'Session introuvable', 404)
        return session

    @staticmethod
    def _inscrits(session):
        """Apprenants inscrits, triés par nom, avec leur entreprise cliente."""
        return list(session.apprenants.select_related('entreprise_cliente').order_by(Lower('nom'), Lower('prenom'), 'id'))

    def apprenants_session(self, utilisateur, session_id):
        """SCRUM-179 : (session, apprenants inscrits) de l'onglet Apprenants. Simple lecture : pas de log métier."""
        session = self._session_du_centre(utilisateur, session_id)
        return session, self._inscrits(session)

    @log_metier("service", champs=["session_id"])  # SCRUM-179 : champs approuvés par la BA
    def ajouter_apprenants(self, utilisateur, session_id, apprenants):
        """SCRUM-179 : inscrit des apprenants du centre à la session. Ceux déjà inscrits sont ignorés. 400
        PERSONNE_INTROUVABLE si un apprenant n'est pas du centre, 400 TROP_APPRENANTS si les inscrits dépasseraient le
        nombre de places (aucune limite pour une session sans nombre de places). Rend (session, inscrits, arrivées) :
        SCRUM-199, pour chaque apprenant ajouté, ce que propose la fenêtre « Que doit recevoir … ? »."""
        session = self._session_du_centre(utilisateur, session_id)
        ids = set(apprenants)
        trouves = list(Apprenant.objects.filter(pk__in=ids, organisme_id=utilisateur.organisme_id))
        if len(trouves) != len(ids):
            raise ErreurMetier('PERSONNE_INTROUVABLE', 'Un apprenant choisi n’existe pas dans votre centre.')
        deja = {a.pk for a in session.apprenants.all()}
        nouveaux = [a for a in trouves if a.pk not in deja]
        if session.nombre_places and len(deja) + len(nouveaux) > session.nombre_places:
            restantes = max(session.nombre_places - len(deja), 0)
            raise ErreurMetier('TROP_APPRENANTS',
                               f'Trop d’apprenants : {len(nouveaux)} cochés pour {restantes} '
                               f'{"place restante" if restantes <= 1 else "places restantes"}.')
        session.apprenants.add(*nouveaux)
        from quali_formation.plan_type import plan_type_service
        plan_type_service.debloquer(session)  # SCRUM-202 : une entreprise ou un particulier arrive dans la session
        from quali_formation.arrivee_apprenant import arrivee
        nouveaux.sort(key=lambda a: (a.nom.lower(), a.prenom.lower(), a.pk))
        arrivees = [arrivee(session, a) for a in nouveaux]  # SCRUM-199
        return session, self._inscrits(session), arrivees

    @log_metier("service", champs=["session_id"])  # SCRUM-179 : champs approuvés par la BA
    def retirer_apprenant(self, utilisateur, session_id, apprenant_id):
        """SCRUM-179 : retire un apprenant de la session. 404 APPRENANT_INTROUVABLE s'il n'y est pas inscrit, 400
        DERNIER_APPRENANT s'il est le seul (une session garde au moins un apprenant). SCRUM-199 : il est aussi retiré
        des envois à venir. Rend (session, inscrits, effets sur les envois)."""
        session = self._session_du_centre(utilisateur, session_id)
        inscrits = {a.pk for a in session.apprenants.all()}
        if apprenant_id not in inscrits:
            raise ErreurMetier('APPRENANT_INTROUVABLE', 'Cet apprenant n’est pas inscrit à cette session.', 404)
        if len(inscrits) == 1:
            raise ErreurMetier('DERNIER_APPRENANT',
                               'Impossible de retirer le dernier apprenant : une session doit garder au moins un apprenant.')
        from quali_formation.arrivee_apprenant import arrivee_apprenant_service
        apprenant = session.apprenants.select_related('entreprise_cliente').get(pk=apprenant_id)
        with transaction.atomic():
            effets = arrivee_apprenant_service.retirer_des_envois(session, apprenant)
            session.apprenants.remove(apprenant_id)
        return session, self._inscrits(session), effets

    @staticmethod
    def _affectes(session):
        """Formateurs affectés à la session, triés par nom."""
        return list(session.formateurs.order_by(Lower('nom'), Lower('prenom'), 'id'))

    def formateurs_session(self, utilisateur, session_id):
        """SCRUM-180 : formateurs de l'onglet Formateurs. Simple lecture : pas de log métier."""
        return self._affectes(self._session_du_centre(utilisateur, session_id))

    def ajouter_formateurs(self, utilisateur, session_id, formateurs):
        """SCRUM-180 : affecte des formateurs du centre à la session, sans limite. Ceux déjà affectés sont ignorés ;
        400 PERSONNE_INTROUVABLE si un formateur n'est pas du centre. Rend les formateurs affectés."""
        session = self._session_du_centre(utilisateur, session_id)
        ids = set(formateurs)
        trouves = list(Formateur.objects.filter(pk__in=ids, organisme_id=utilisateur.organisme_id))
        if len(trouves) != len(ids):
            raise ErreurMetier('PERSONNE_INTROUVABLE', 'Un formateur choisi n’existe pas dans votre centre.')
        deja = set(session.formateurs.values_list('pk', flat=True))
        session.formateurs.add(*trouves)
        # SCRUM-264 (RG-E04) : chaque formateur ajouté reçoit son lien d'émargement (l'ajout n'en dépend pas)
        from quali_formation.emargement import envoyer_liens
        envoyer_liens(session, [f for f in trouves if f.pk not in deja])
        return self._affectes(session)

    def retirer_formateur(self, utilisateur, session_id, formateur_id):
        """SCRUM-180 : retire un formateur de la session. 404 FORMATEUR_INTROUVABLE s'il n'y est pas affecté, 400
        DERNIER_FORMATEUR s'il est le seul (une session garde au moins un formateur). Rend les formateurs affectés."""
        session = self._session_du_centre(utilisateur, session_id)
        affectes = {f.pk for f in session.formateurs.all()}
        if formateur_id not in affectes:
            raise ErreurMetier('FORMATEUR_INTROUVABLE', 'Ce formateur n’intervient pas sur cette session.', 404)
        if len(affectes) == 1:
            raise ErreurMetier('DERNIER_FORMATEUR',
                               'Impossible de retirer le dernier formateur : une session doit garder au moins un formateur.')
        session.formateurs.remove(formateur_id)
        return self._affectes(session)

    def entreprises_session(self, utilisateur, session_id):
        """SCRUM-181 : entreprises clientes dont au moins un apprenant inscrit est salarié (entreprise_id), triées par
        raison sociale, avec leur interlocuteur et leurs salariés inscrits (triés par nom). Calculé, sans table ; lecture
        seule, pas de log métier. 404 SESSION_INTROUVABLE pour une session d'un autre centre."""
        session = self._session_du_centre(utilisateur, session_id)
        entreprises = {}
        for a in self._inscrits(session):
            if a.entreprise_cliente:
                entreprises.setdefault(a.entreprise_cliente.pk, (a.entreprise_cliente, []))[1].append(a)
        resultat = []
        for e, salaries in sorted(entreprises.values(), key=lambda x: (x[0].raison_sociale.lower(), x[0].pk)):
            interlocuteur = None
            if e.interlocuteur_prenom or e.interlocuteur_nom:
                interlocuteur = {'prenom': e.interlocuteur_prenom, 'nom': e.interlocuteur_nom,
                                 'fonction': e.get_interlocuteur_role_display() if e.interlocuteur_role else ''}
            resultat.append({'id': e.pk, 'raison_sociale': e.raison_sociale, 'interlocuteur': interlocuteur,
                             'email': email_entreprise(e),  # SCRUM-170 : adresse d'envoi
                             'apprenants': [{'id': a.pk, 'prenom': a.prenom, 'nom': a.nom} for a in salaries]})
        return resultat

    def modifier_session(self, utilisateur, session_id, formateurs=None, apprenants=None, **donnees):
        """SCRUM-36 : modifie les informations d'une session du centre (404 SESSION_INTROUVABLE sinon), avec les règles
        de la création (formation du compte, date de fin >= date de début) et une en plus : pas moins de places que
        d'inscrits (400 PLACES_INSUFFISANTES).
        SCRUM-294 : `formateurs` et `apprenants` (listes complètes, facultatives : absentes, inchangés) : mêmes contrôles
        qu'à la création (au moins un formateur, au moins un apprenant, pas plus d'apprenants que de places), le tout en
        une fois. Formateur ajouté : son lien d'émargement (SCRUM-264) ; apprenant retiré : retiré des envois à venir,
        apprenant ajouté : « Que doit recevoir … ? » (SCRUM-199). Rend (session, arrivées des apprenants ajoutés)."""
        session = self._session_du_centre(utilisateur, session_id)
        if not formations_visibles(utilisateur).filter(pk=donnees['formation'].pk).exists():
            raise FormationIntrouvable()
        if donnees['date_fin'] < donnees['date_debut']:
            raise ErreurMetier('DATES_INVALIDES', 'La date de fin doit être postérieure ou égale à la date de début.')
        self._controler_personnes(utilisateur, formateurs, apprenants, donnees['nombre_places'])
        inscrits = session.apprenants.count() if apprenants is None else len(apprenants)
        if donnees['nombre_places'] < inscrits:
            raise ErreurMetier('PLACES_INSUFFISANTES',
                               f"Le nombre de places ne peut pas être inférieur au nombre d'inscrits ({inscrits})")
        with transaction.atomic():
            for champ, valeur in donnees.items():
                setattr(session, champ, valeur)
            session.save(update_fields=list(donnees))
            nouveaux_formateurs = self._remplacer_formateurs(session, formateurs)
            arrivees = self._remplacer_apprenants(session, apprenants)
        if nouveaux_formateurs:
            from quali_formation.emargement import envoyer_liens
            envoyer_liens(session, nouveaux_formateurs)
        return session, arrivees

    @staticmethod
    def _controler_personnes(utilisateur, formateurs, apprenants, places):
        """SCRUM-294 : règles de la création (SCRUM-166) pour les listes envoyées."""
        if formateurs is not None and not formateurs:
            raise ErreurMetier('FORMATEUR_REQUIS', 'Une session doit avoir au moins un formateur.')
        if apprenants is not None and not apprenants:
            raise ErreurMetier('APPRENANT_REQUIS', 'Une session doit avoir au moins un apprenant.')
        if any(p.organisme_id != utilisateur.organisme_id for p in [*(formateurs or []), *(apprenants or [])]):
            raise ErreurMetier('PERSONNE_INTROUVABLE', 'Un formateur ou un apprenant choisi n’existe pas dans votre centre.')
        if apprenants is not None and len(apprenants) > places:
            raise ErreurMetier('TROP_APPRENANTS', f'Trop d’apprenants : {len(apprenants)} cochés pour {places} places.')

    @staticmethod
    def _remplacer_formateurs(session, formateurs):
        """Formateurs de la session = `formateurs` ; rend ceux ajoutés."""
        if formateurs is None:
            return []
        deja = set(session.formateurs.values_list('pk', flat=True))
        session.formateurs.set(formateurs)
        return [f for f in formateurs if f.pk not in deja]

    @staticmethod
    def _remplacer_apprenants(session, apprenants):
        """Apprenants de la session = `apprenants` : les retirés quittent les envois à venir, les ajoutés débloquent le
        plan type (SCRUM-202) ; rend les arrivées des ajoutés (SCRUM-199), triées par nom."""
        if apprenants is None:
            return []
        from quali_formation.arrivee_apprenant import arrivee, arrivee_apprenant_service
        voulus = {a.pk for a in apprenants}
        for retire in session.apprenants.select_related('entreprise_cliente').exclude(pk__in=voulus):
            arrivee_apprenant_service.retirer_des_envois(session, retire)
            session.apprenants.remove(retire)
        deja = set(session.apprenants.values_list('pk', flat=True))
        nouveaux = sorted((a for a in apprenants if a.pk not in deja), key=lambda a: (a.nom.lower(), a.prenom.lower(), a.pk))
        if not nouveaux:
            return []
        session.apprenants.add(*nouveaux)
        from quali_formation.plan_type import plan_type_service
        plan_type_service.debloquer(session)
        return [arrivee(session, a) for a in nouveaux]

    def fiche_session(self, utilisateur, session_id):
        """SCRUM-168 : en-tête de la fiche d'une session et nombres des onglets Apprenants, Formateurs, Entreprises et
        Planning. Même filtrage par centre que la liste (SCRUM-167) : 404 SESSION_INTROUVABLE si la session n'existe
        pas ou appartient à un autre centre (sans dire laquelle des deux). Simple lecture : pas de log métier."""
        session = self._session_du_centre(utilisateur, session_id)
        formateurs = sorted(session.formateurs.all(), key=lambda f: (f.nom.lower(), f.prenom.lower(), f.pk))
        # Entreprises clientes des apprenants inscrits (SCRUM-181 : même règle que l'onglet Entreprises ; le nom
        # d'entreprise saisi en texte des anciens apprenants n'est plus compté)
        entreprises = {}
        for a in session.apprenants.all():
            if a.entreprise_cliente:
                entreprises.setdefault(a.entreprise_cliente.pk, a.entreprise_cliente.raison_sociale)
        demi_journees = self._demi_journees(session)
        return {
            'id': session.pk,
            # RG-M35 : documents créés pour la formation, proposés dans les envois de l'onglet Documents
            'formation_id': session.formation_id,
            'formation_intitule': session.formation.intitule,
            'date_debut': session.date_debut,
            'date_fin': session.date_fin,
            # SCRUM-201 : horaires des sessions créées avant SCRUM-166 (vides depuis : plus demandés)
            'heure_debut': session.heure_debut,
            'heure_fin': session.heure_fin,
            'modalite': session.modalite,
            'lieu': session.lieu,
            # SCRUM-231 (maquette H1) : Aperçu, carte Durée (heures, nombre ou null) et lien de la classe virtuelle
            'lien_classe_virtuelle': session.lien_classe_virtuelle,
            'duree_heures': float(session.duree_heures) if session.duree_heures is not None else None,
            'nombre_places': session.nombre_places,
            'formateurs': [{'id': f.pk, 'prenom': f.prenom, 'nom': f.nom} for f in formateurs],
            'entreprises': sorted(entreprises.values(), key=str.lower),
            'nombre_apprenants': len(session.apprenants.all()),
            'nombre_formateurs': len(formateurs),
            'nombre_entreprises': len(entreprises),
            # Planning : nombre de jours, du premier au dernier inclus
            'nombre_jours': (session.date_fin - session.date_debut).days + 1,
            'demi_journees': demi_journees,
            # Maquette L3 : jours du calendrier de l'Aperçu (ceux du planning, sinon les jours ouvrés)
            'jours': self._jours_session(session, demi_journees),
            # SCRUM-32 : « Annulée » : fiche en lecture seule ; jour de l'annulation (heure de Paris)
            'statut': session.statut,
            'date_annulation': (timezone.localtime(session.date_annulation, ZoneInfo('Europe/Paris')).date()
                                if session.date_annulation else None),
        }

    @staticmethod
    def _jours_session(session, demi_journees):
        """Maquette L3 (calendrier de l'Aperçu) : jours de la session, dans l'ordre et sans doublon ; ceux du planning
        (demi-journées) s'il est saisi, sinon les jours ouvrés du premier au dernier jour (RG-E02)."""
        from quali_formation.emargement import (
            jours_de_formation,  # import ici : emargement importe ce module
        )
        return sorted({d['date'] for d in demi_journees}) or jours_de_formation(session)

    @staticmethod
    def _demi_journees(session):
        """SCRUM-267 (RG-E50) : horaires et lieu de chaque demi-journée, lus sur les feuilles d'émargement (mêmes
        valeurs que la feuille, y compris après « Modifier horaires et lieu ») pour le Planning."""
        from quali_formation.emargement import (  # import ici : emargement importe ce module
            heure_fr,
            lieu_affiche,
            synchroniser,
        )
        synchroniser(session)
        return [{'date': f.date, 'periode': f.periode, 'periode_libelle': f.get_periode_display(),
                 'heure_debut': heure_fr(f.heure_debut), 'heure_fin': heure_fr(f.heure_fin), 'lieu': lieu_affiche(f),
                 'modifiee': f.horaires_modifies}
                for f in session.feuilles_emargement.all()]

    @log_metier("service", champs=["resultat.taille"])
    def lister_formateurs(self, utilisateur, recherche=''):
        """Formateurs du centre (SCRUM-221 ; aucun tant que le centre n'est pas renseigné), triés par nom, avec leur
        nombre de sessions (SCRUM-119). `recherche` : garde ceux dont le prénom et nom ou l'e-mail contient ce texte."""
        if not utilisateur.organisme_id:
            return Formateur.objects.none()
        formateurs = (Formateur.objects.filter(organisme_id=utilisateur.organisme_id)
                      .annotate(nombre_sessions=Count('sessions', distinct=True, filter=SANS_BROUILLON),
                                nom_complet=Concat('prenom', Value(' '), 'nom'))
                      .order_by(Lower('nom'), Lower('prenom'), 'id'))
        recherche = (recherche or '').strip()
        if recherche:
            formateurs = formateurs.filter(Q(nom_complet__icontains=recherche) | Q(email__icontains=recherche))
        return formateurs

    @log_metier("service", champs=["resultat.taille"])
    def lister_apprenants(self, utilisateur, recherche=''):
        """Apprenants du centre (SCRUM-221), triés par nom, avec leur nombre de sessions (SCRUM-112).
        `recherche` : garde ceux dont le prénom et nom, l'e-mail ou l'entreprise contient ce texte."""
        if not utilisateur.organisme_id:
            return Apprenant.objects.none()
        apprenants = (Apprenant.objects.filter(organisme_id=utilisateur.organisme_id)
                      .select_related('entreprise_cliente')
                      .annotate(nombre_sessions=Count('sessions', distinct=True, filter=SANS_BROUILLON),
                                nom_complet=Concat('prenom', Value(' '), 'nom'))
                      .order_by(Lower('nom'), Lower('prenom'), 'id'))
        recherche = (recherche or '').strip()
        if recherche:
            apprenants = apprenants.filter(
                Q(nom_complet__icontains=recherche) | Q(email__icontains=recherche)
                | Q(entreprise_cliente__raison_sociale__icontains=recherche)
                | Q(entreprise_cliente__isnull=True, entreprise__icontains=recherche))
        return apprenants

    @log_metier("service", champs=["resultat.taille"])
    def lister_entreprises(self, utilisateur, recherche=''):
        """Entreprises clientes du centre (SCRUM-112 ; aucune tant que le centre n'est pas renseigné), triées par raison
        sociale, avec leur nombre de salariés : apprenants du centre qui y sont rattachés (SCRUM-120).
        `recherche` : garde celles dont la raison sociale, le SIRET (espaces ignorés) ou la ville contient ce texte."""
        if not utilisateur.organisme_id:
            return Entreprise.objects.none()
        entreprises = (Entreprise.objects.filter(organisme_id=utilisateur.organisme_id)
                       .annotate(nombre_salaries=Count('apprenants', distinct=True,
                                                       filter=Q(apprenants__organisme_id=utilisateur.organisme_id)))
                       .order_by(Lower('raison_sociale'), 'id'))
        recherche = (recherche or '').strip()
        if recherche:
            filtre = Q(raison_sociale__icontains=recherche) | Q(ville__icontains=recherche)
            siret = recherche.replace(' ', '')
            if siret:
                filtre |= Q(siret__icontains=siret)
            entreprises = entreprises.filter(filtre)
        return entreprises

    @log_metier("service", champs=["utilisateur.organisme.raison_sociale", "resultat.id"],
                message="La société {utilisateur.organisme.raison_sociale} a créé le formateur "
                        "n° {resultat.id} : création réussie",
                message_echec="La société {utilisateur.organisme.raison_sociale} n'a pas pu créer de formateur")
    def creer_formateur(self, utilisateur, prenom, nom, email, entreprise='', statut='', numero_nda='', specialites='',
                        telephone=''):
        """Enregistre un formateur du centre (SCRUM-26) ; il est ensuite proposé à l'étape 2 de « Nouvelle session ».
        SCRUM-119 : statut facultatif ; le NDA n'est gardé que pour un sous-traitant. SCRUM-298 : titre ou qualité
        (`specialites`, obligatoire à la saisie). SCRUM-295 : téléphone."""
        if statut != Formateur.Statut.SOUS_TRAITANT:
            numero_nda = ''
        return Formateur.objects.create(organisme=_organisme_requis(utilisateur), prenom=prenom, nom=nom,
                                        email=email, entreprise=entreprise, statut=statut, numero_nda=numero_nda,
                                        specialites=specialites, telephone=telephone)

    def formateur_du_centre(self, utilisateur, formateur_id):
        """SCRUM-295 : un formateur du centre ; 404 FORMATEUR_INTROUVABLE s'il est absent ou d'un autre centre."""
        formateur = (Formateur.objects.filter(pk=formateur_id, organisme_id=utilisateur.organisme_id).first()
                     if utilisateur.organisme_id else None)
        if formateur is None:
            raise ErreurMetier('FORMATEUR_INTROUVABLE', 'Formateur introuvable', 404)
        return formateur

    def modifier_formateur(self, utilisateur, formateur_id, prenom, nom, email, statut='', numero_nda='',
                           specialites='', telephone='', **_ignores):
        """SCRUM-295 : modifie un formateur du centre (mêmes règles qu'à la création ; l'ancien texte « entreprise »
        n'est pas touché). Les envois déjà partis ne changent pas ; les envois programmés lisent la fiche au départ."""
        formateur = self.formateur_du_centre(utilisateur, formateur_id)
        if statut != Formateur.Statut.SOUS_TRAITANT:
            numero_nda = ''
        for champ, valeur in (('prenom', prenom), ('nom', nom), ('email', email), ('statut', statut),
                              ('numero_nda', numero_nda), ('specialites', specialites), ('telephone', telephone)):
            setattr(formateur, champ, valeur)
        formateur.save()
        return formateur

    def modifier_titre_formateur(self, utilisateur, formateur_id, specialites):
        """SCRUM-298 (RG4, RG9) : complète le titre ou la qualité d'un formateur du centre ; 404 FORMATEUR_INTROUVABLE
        s'il est absent ou d'un autre centre. Les documents déjà générés ne changent pas (RG8)."""
        formateur = self.formateur_du_centre(utilisateur, formateur_id)
        formateur.specialites = specialites
        formateur.save(update_fields=['specialites'])
        return formateur

    def ajouter_document(self, utilisateur, formateur_id, type_document, fichier):
        """SCRUM-119 : enregistre un document (CV ou diplôme) d'un formateur du centre, appelé pour chaque fichier
        juste après sa création. PDF, JPG, PNG ou Word, 10 Mo au plus ; 1 CV et 5 diplômes au plus.
        404 FORMATEUR_INTROUVABLE (absent ou d'un autre centre) ; 400 sinon, avec un message qui nomme le fichier."""
        formateur = (Formateur.objects.filter(pk=formateur_id, organisme_id=utilisateur.organisme_id).first()
                     if utilisateur.organisme_id else None)
        if formateur is None:
            raise ErreurMetier('FORMATEUR_INTROUVABLE', 'Formateur introuvable', 404)
        if type_document not in FormateurDocument.Type.values:
            raise ErreurMetier('TYPE_INVALIDE', 'Indiquez le type du document : CV ou DIPLOME.')
        if fichier is None:
            raise ErreurMetier('FICHIER_REQUIS', 'Ajoutez un fichier.')
        nom = fichier.name[:255]
        extension = Path(nom).suffix.lower().lstrip('.')
        if extension not in FORMATS_DOCUMENT:
            raise ErreurMetier('FORMAT_INVALIDE', f'« {nom} » refusé : format non accepté (PDF, JPG, PNG ou Word)')
        if fichier.size > TAILLE_MAX_DOCUMENT:
            raise ErreurMetier('FICHIER_TROP_VOLUMINEUX', f'« {nom} » refusé : plus de 10 Mo')
        deja = formateur.documents.filter(type=type_document).count()
        if type_document == FormateurDocument.Type.CV and deja >= MAX_CV:
            raise ErreurMetier('CV_DEJA_PRESENT', f'« {nom} » refusé : 1 CV maximum')
        if type_document == FormateurDocument.Type.DIPLOME and deja >= MAX_DIPLOMES:
            raise ErreurMetier('TROP_DE_DIPLOMES', f'« {nom} » refusé : 5 diplômes maximum')
        return FormateurDocument.objects.create(formateur=formateur, type=type_document, nom_fichier=nom,
                                                format=extension, taille=fichier.size, contenu=fichier.read())

    def creer_entreprise(self, utilisateur, **donnees):
        """SCRUM-113 : enregistre une entreprise cliente du centre. Un SIRET une seule fois par centre :
        409 SIRET_DEJA_ENREGISTRE sinon (un autre centre peut enregistrer la même entreprise).
        Pas de log métier pour l'instant (à décider par la BA)."""
        organisme = _organisme_requis(utilisateur)
        if Entreprise.objects.filter(organisme=organisme, siret=donnees['siret']).exists():
            raise ErreurMetier('SIRET_DEJA_ENREGISTRE', MSG_ENTREPRISE_DEJA_ENREGISTREE, 409,
                               siret=[MSG_ENTREPRISE_DEJA_ENREGISTREE])
        try:
            with transaction.atomic():
                return Entreprise.objects.create(organisme=organisme, **donnees)
        except IntegrityError as e:  # deux enregistrements simultanés du même SIRET
            raise ErreurMetier('SIRET_DEJA_ENREGISTRE', MSG_ENTREPRISE_DEJA_ENREGISTREE, 409,
                               siret=[MSG_ENTREPRISE_DEJA_ENREGISTREE]) from e

    @log_metier("service", champs=["resultat.id"])
    def creer_apprenant(self, utilisateur, prenom, nom, email, statut, entreprise='', telephone='',
                        entreprise_id=None, poste=''):
        """Enregistre un apprenant du centre (SCRUM-27, SCRUM-112) ; il est ensuite proposé à l'étape 3 de
        « Nouvelle session ». Entreprise cliente et poste ne sont gardés que pour un salarié ; l'entreprise doit être
        une entreprise cliente du centre (400 ENTREPRISE_INTROUVABLE sinon)."""
        organisme = _organisme_requis(utilisateur)
        entreprise_cliente = None
        if statut != Apprenant.Statut.SALARIE:
            poste = ''
        elif entreprise_id is not None:
            entreprise_cliente = Entreprise.objects.filter(pk=entreprise_id, organisme=organisme).first()
            if entreprise_cliente is None:
                raise ErreurMetier('ENTREPRISE_INTROUVABLE', 'Cette entreprise n’existe pas parmi vos entreprises clientes.',
                                   champs={'entreprise_id': ['Cette entreprise n’existe pas parmi vos entreprises clientes.']})
        return Apprenant.objects.create(organisme=organisme, prenom=prenom, nom=nom, email=email,
                                        entreprise=entreprise, telephone=telephone, statut=statut,
                                        entreprise_cliente=entreprise_cliente, poste=poste)

    def apprenant_du_centre(self, utilisateur, apprenant_id):
        """SCRUM-295 : un apprenant du centre ; 404 APPRENANT_INTROUVABLE s'il est absent ou d'un autre centre."""
        apprenant = (Apprenant.objects.filter(pk=apprenant_id, organisme_id=utilisateur.organisme_id).first()
                     if utilisateur.organisme_id else None)
        if apprenant is None:
            raise ErreurMetier('APPRENANT_INTROUVABLE', 'Apprenant introuvable', 404)
        return apprenant

    def modifier_apprenant(self, utilisateur, apprenant_id, prenom, nom, email, statut, telephone='',
                           entreprise_id=None, poste='', **_ignores):
        """SCRUM-295 : modifie un apprenant du centre, avec les règles de la création ; `entreprise_id` le rattache à
        une entreprise cliente du centre, l'en change ou, vide, l'en détache (400 ENTREPRISE_INTROUVABLE si elle n'est
        pas du centre). Rattaché ou détaché d'une entreprise, l'ancien texte « entreprise » est effacé ; sinon il reste.
        Les envois déjà partis ne changent pas ; les envois programmés lisent la fiche au départ."""
        apprenant = self.apprenant_du_centre(utilisateur, apprenant_id)
        entreprise_cliente = None
        if statut != Apprenant.Statut.SALARIE:
            poste = ''
        elif entreprise_id is not None:
            entreprise_cliente = Entreprise.objects.filter(pk=entreprise_id, organisme_id=utilisateur.organisme_id).first()
            if entreprise_cliente is None:
                raise ErreurMetier('ENTREPRISE_INTROUVABLE', 'Cette entreprise n’existe pas parmi vos entreprises clientes.',
                                   champs={'entreprise_id': ['Cette entreprise n’existe pas parmi vos entreprises clientes.']})
        if entreprise_cliente is not None or apprenant.entreprise_cliente_id is not None:
            apprenant.entreprise = ''
        for champ, valeur in (('prenom', prenom), ('nom', nom), ('email', email), ('statut', statut),
                              ('telephone', telephone), ('poste', poste), ('entreprise_cliente', entreprise_cliente)):
            setattr(apprenant, champ, valeur)
        apprenant.save()
        return apprenant

    def supprimer_apprenant(self, utilisateur, apprenant_id):
        """SCRUM-295 : supprime un apprenant rattaché à aucune session (un brouillon ne compte pas : il en est
        retiré). 409 APPRENANT_RATTACHE sinon, ou s'il figure sur une facture ; 404 APPRENANT_INTROUVABLE."""
        apprenant = self.apprenant_du_centre(utilisateur, apprenant_id)
        nombre = apprenant.sessions.count()  # gestionnaire par défaut : sans les brouillons
        if nombre:
            raise ErreurMetier('APPRENANT_RATTACHE', f'Rattaché à {nombre} session(s) : suppression impossible.', 409,
                               nombre_sessions=nombre)
        try:
            with transaction.atomic():
                apprenant.delete()
        except ProtectedError as e:
            raise ErreurMetier('APPRENANT_RATTACHE', 'Présent sur une facture : suppression impossible.', 409) from e

    def entreprise_du_centre(self, utilisateur, entreprise_id):
        """SCRUM-295 : une entreprise cliente du centre ; 404 ENTREPRISE_INTROUVABLE si absente ou d'un autre centre."""
        entreprise = (Entreprise.objects.filter(pk=entreprise_id, organisme_id=utilisateur.organisme_id).first()
                      if utilisateur.organisme_id else None)
        if entreprise is None:
            raise ErreurMetier('ENTREPRISE_INTROUVABLE', 'Entreprise introuvable', 404)
        return entreprise

    def modifier_entreprise(self, utilisateur, entreprise_id, **donnees):
        """SCRUM-295 : modifie une entreprise cliente du centre, SIRET compris (une seule fois par centre :
        409 SIRET_DEJA_ENREGISTRE sinon). Les envois programmés lisent la fiche au départ."""
        entreprise = self.entreprise_du_centre(utilisateur, entreprise_id)
        if Entreprise.objects.filter(organisme_id=entreprise.organisme_id, siret=donnees['siret']).exclude(pk=entreprise.pk).exists():
            raise ErreurMetier('SIRET_DEJA_ENREGISTRE', MSG_ENTREPRISE_DEJA_ENREGISTREE, 409,
                               siret=[MSG_ENTREPRISE_DEJA_ENREGISTREE])
        for champ, valeur in donnees.items():
            setattr(entreprise, champ, valeur)
        try:
            with transaction.atomic():
                entreprise.save()
        except IntegrityError as e:  # même SIRET enregistré au même moment
            raise ErreurMetier('SIRET_DEJA_ENREGISTRE', MSG_ENTREPRISE_DEJA_ENREGISTREE, 409,
                               siret=[MSG_ENTREPRISE_DEJA_ENREGISTREE]) from e
        return entreprise

    @log_metier("service", champs=["donnees.modalite", "formateurs.taille", "apprenants.taille"])
    def creer_session(self, utilisateur, formateurs, apprenants, brouillon=None, **donnees):
        """Crée une session « Prévue » avec ses formateurs et ses apprenants, sur une formation du compte,
        sans dépasser le nombre de places (SCRUM-166). SCRUM-294 : `brouillon` (session « Brouillon » du centre) :
        mêmes contrôles, puis le brouillon devient cette session « Prévue »."""
        if not formations_visibles(utilisateur).filter(pk=donnees['formation'].pk).exists():
            raise FormationIntrouvable()
        if donnees['date_fin'] < donnees['date_debut']:
            raise ErreurMetier('DATES_INVALIDES', 'La date de fin doit être postérieure ou égale à la date de début.')
        if not formateurs:
            raise ErreurMetier('FORMATEUR_REQUIS', 'Une session doit avoir au moins un formateur.')
        if not apprenants:
            raise ErreurMetier('APPRENANT_REQUIS', 'Une session doit avoir au moins un apprenant.')
        # SCRUM-221 : formateurs et apprenants du centre seulement
        if any(p.organisme_id != utilisateur.organisme_id for p in [*formateurs, *apprenants]):
            raise ErreurMetier('PERSONNE_INTROUVABLE', 'Un formateur ou un apprenant choisi n’existe pas dans votre centre.')
        if len(apprenants) > donnees['nombre_places']:
            raise ErreurMetier('TROP_APPRENANTS',
                               f"Trop d’apprenants : {len(apprenants)} cochés pour {donnees['nombre_places']} places.")
        with transaction.atomic():
            if brouillon is None:
                session = Session.objects.create(statut=Session.Statut.PREVUE, **donnees)
            else:
                session = brouillon
                for champ, valeur in donnees.items():
                    setattr(session, champ, valeur)
                session.statut, session.etape_brouillon = Session.Statut.PREVUE, None
                session.save()
            session.formateurs.set(formateurs)
            session.apprenants.set(apprenants)
        # SCRUM-264 (RG-E04) : chaque formateur de la nouvelle session reçoit son lien d'émargement
        from quali_formation.emargement import envoyer_liens
        envoyer_liens(session, formateurs)
        return session


session_service = SessionService()


class ModeleIntrouvable(ErreurMetier):
    """404 : type de modèle inconnu (RG2 : seuls les 4 types de TypeModele existent)."""

    def __init__(self):
        super().__init__('MODELE_INTROUVABLE', 'Modèle introuvable', 404)


# SCRUM-213 : seule limite technique d'un document enregistré (RG12 : aucun contrôle de son contenu)
TAILLE_MAX_CONTENU = 1_000_000


class ContenuModeleInvalide(ErreurMetier):
    """400 : le document envoyé n'est pas un texte ou dépasse la taille maximale."""

    def __init__(self, message):
        super().__init__('CONTENU_INVALIDE', message)


# SCRUM-215 « Importer son propre document Word » (RG11) : .docx de 10 Mo au plus
FORMAT_WORD = '.docx'
TAILLE_MAX_WORD = 10 * 1024 * 1024
# Styles Word -> styles de l'éditeur (Titre 1 = h1, Titre 2 = h3, comme les modèles d'origine)
STYLES_WORD = (
    "p[style-name='Title'] => h1:fresh\n"
    "p[style-name='Heading 1'] => h1:fresh\n"
    "p[style-name='Heading 2'] => h3:fresh\n"
    "p[style-name='Heading 3'] => h3:fresh\n"
    "u => u\n"
    "strike => s"
)
# Seules balises gardées : ni script, ni lien, ni image, ni attribut. Tableaux : chaque case devient un paragraphe
BALISES_WORD = {'p', 'h1', 'h3', 'strong', 'em', 'u', 's', 'ul', 'ol', 'li', 'br'}


class ImportWordRefuse(ErreurMetier):
    """400 : FORMAT_INVALIDE, FICHIER_TROP_VOLUMINEUX ou FICHIER_ILLISIBLE (motif dans les logs)."""


def html_depuis_word(fichier):
    """Le texte du .docx avec sa mise en forme principale (mammoth), nettoyé (nh3) avant d'être affiché."""
    try:
        resultat = mammoth.convert_to_html(fichier, style_map=STYLES_WORD)
    except Exception as exc:  # pas un vrai .docx (archive ou XML illisible)
        raise ImportWordRefuse('FICHIER_ILLISIBLE',
                               'Ce fichier Word n’a pas pu être lu. Vérifiez qu’il s’ouvre dans Word.') from exc
    return nh3.clean(resultat.value, tags=BALISES_WORD, attributes={}, link_rel=None, strip_comments=True)


class ExportWordImpossible(ErreurMetier):
    """500 : le fichier Word n'a pas pu être créé (SCRUM-216)."""

    def __init__(self):
        super().__init__('EXPORT_IMPOSSIBLE', 'Le fichier Word n’a pas pu être créé. Réessayez.', 500)


logger_metier = logging.getLogger('quali_formation.metier')
# Champs des logs métier des modèles (identifiants seulement, jamais de contenu)
CHAMP_TYPE_MODELE = 'type_modele'
CHAMP_ORGANISME = 'utilisateur.organisme_id'


def fichier_word(contenu, nom, champs_log):
    """SCRUM-216 : un modèle (générique, ou de la formation avec SCRUM-219) en .docx : {fichier, nom_fichier}.
    Pas de log pour un téléchargement réussi ; en cas d'échec, une ligne ERROR avec seulement les identifiants
    de `champs_log` (organisme, type de modèle), jamais le contenu du document."""
    try:
        fichier = docx_depuis_html(contenu, nom)
    except Exception as exc:
        logger_metier.exception('Export Word en échec', extra={'layer': 'service', **champs_log, **error_fields(exc)})
        raise ExportWordImpossible() from exc
    return {'fichier': fichier, 'nom_fichier': f'Modèle - {nom}.docx'}


# Dictionnaire des variables {{code}} (code, libellé, catégorie...) ; table Variable avec SCRUM-214
VARIABLE = re.compile(r'\{\{\s*([A-Za-z0-9_]+)\s*\}\}')


def dictionnaire_variables():
    """{code: libellé} des variables du dictionnaire de données (table Variable, SCRUM-214)."""
    return dict(Variable.objects.values_list('code', 'libelle'))


def decrire_document_cree(modele, dictionnaire):
    """RG-M31 : un document créé à partir de zéro pour une formation : son nom, pas de type de document (donc pas de
    document type à comparer ni à rétablir), sa signature (RG-M32 : null sans « Ce document doit être signé »)."""
    return {'id': modele.pk, 'formation': {'id': modele.formation_id, 'intitule': modele.formation.intitule},
            'type': modele.type, 'origine': ModeleFormation.Origine.CREE, 'nom': modele.nom, 'statut': 'FORMATION',
            'contenu': modele.contenu, 'nom_fichier_importe': modele.nom_fichier_importe,
            'date_creation': modele.date_creation, 'date_maj': modele.date_maj, 'signature': modele.signature,
            'identique_generique': None,
            'variables': [{'code': c, 'libelle': dictionnaire.get(c, c)} for c in variables_du_contenu(modele.contenu)]}


def variables_du_contenu(contenu):
    """Codes {{code}} d'un document, dans l'ordre d'apparition, sans doublon."""
    return list(dict.fromkeys(VARIABLE.findall(contenu)))


def _verifier_contenu(contenu, nom_fichier_importe):
    """RG12 : aucun contrôle ni blocage sur le contenu (mentions légales, variables) ; seulement un texte lisible
    de taille raisonnable."""
    if not isinstance(contenu, str):
        raise ContenuModeleInvalide('Le document envoyé est vide ou illisible.')
    if len(contenu) > TAILLE_MAX_CONTENU:
        raise ContenuModeleInvalide('Le document est trop volumineux pour être enregistré.')
    if nom_fichier_importe is not None and not isinstance(nom_fichier_importe, str):
        raise ContenuModeleInvalide('Le nom du document importé est illisible.')


class SignatureModeleRefusee(ErreurMetier):
    """SCRUM-249 : 400 DOCUMENT_NON_SIGNABLE, SIGNATURE_SANS_SIGNATAIRE ou SIGNATURE_INVALIDE (signature.py)."""

    def __init__(self, refus):
        super().__init__(refus.code, refus.message)


# SCRUM-249 : PUT sans le champ « signature » : la signature déjà enregistrée est gardée
GARDER_SIGNATURE = object()


def _signature_a_enregistrer(type_modele, signature, existant):
    if signature is GARDER_SIGNATURE:
        return existant.signature if existant is not None else None
    try:
        return controler_signature(type_modele, signature)
    except SignatureRefusee as refus:
        raise SignatureModeleRefusee(refus) from refus


class ModeleFormationExistant(ErreurMetier):
    """409 : la formation a déjà son modèle pour ce document (RG16, SCRUM-218)."""

    def __init__(self):
        super().__init__('MODELE_FORMATION_EXISTANT', 'Cette formation a déjà son modèle pour ce document.', 409)


class FormationArchivee(ErreurMetier):
    """400 : une formation archivée ne reçoit plus de nouveau modèle (RG27)."""

    def __init__(self):
        super().__init__('FORMATION_ARCHIVEE', 'Cette formation est archivée : elle ne peut plus recevoir de modèle.')


class ModeleService:
    """Modèles de documents (épic Modèles SCRUM-125). Le modèle d'origine n'est jamais écrit (RG3) : un compte
    utilise son modèle générique s'il en a un, sinon le modèle d'origine (statut ORIGINE)."""

    def _modeles_du_compte(self, utilisateur):
        # Seulement les modèles génériques de ce compte (RGT1)
        return {m.type: m for m in ModeleGenerique.objects.filter(proprietaire=utilisateur)}

    @staticmethod
    def _decrire(origine, generique, dictionnaire):
        """Le modèle du compte, avec le libellé de chacune de ses variables (étiquettes du document).
        Une variable absente du dictionnaire garde son code comme libellé : aucun blocage (RG12).
        Jamais modifié : le modèle d'origine, sans date de mise à jour (RG4)."""
        if generique is None:
            modele = {'type': origine.type, 'nom': origine.nom, 'statut': ModeleGenerique.Statut.ORIGINE,
                      'contenu': origine.contenu, 'date_maj': None, 'nom_fichier_importe': None, 'signature': None}
        else:
            modele = {'type': origine.type, 'nom': origine.nom, 'statut': generique.statut,
                      'contenu': generique.contenu, 'date_maj': generique.date_maj,
                      'nom_fichier_importe': generique.nom_fichier_importe, 'signature': generique.signature}
        # SCRUM-249 : carte « Signature électronique » seulement sur les documents à signer (RG-S01) ; étiquette
        # « À signer » quand `signature` n'est pas null
        modele['signable'] = signable(origine.type)
        modele['variables'] = [{'code': c, 'libelle': dictionnaire.get(c, c)}
                               for c in variables_du_contenu(modele['contenu'])]
        return modele

    def lister(self, utilisateur):
        """SCRUM-211/212 : les 4 modèles génériques du compte (RG1, RG2), dans l'ordre de TypeModele
        (contenu pour la miniature). Plus de message « Pensez à remplir… » (RG13 retirée : l'organisme renseigne
        ses informations à sa première connexion)."""
        generiques = self._modeles_du_compte(utilisateur)
        origines = {m.type: m for m in ModeleOrigine.objects.all()}
        dictionnaire = dictionnaire_variables()
        modeles = [self._decrire(origines[t], generiques.get(t), dictionnaire) for t in TypeModele.values if t in origines]
        return {'modeles': modeles}

    def obtenir(self, utilisateur, type_modele):
        """Un modèle du compte, avec le libellé de chacune de ses variables."""
        origine = ModeleOrigine.objects.filter(type=str(type_modele).upper()).first()
        if origine is None:
            raise ModeleIntrouvable()
        return self._decrire(origine, self._modeles_du_compte(utilisateur).get(origine.type), dictionnaire_variables())

    @log_metier("service", champs=["utilisateur.id", CHAMP_TYPE_MODELE, "resultat.statut"])
    def enregistrer(self, utilisateur, type_modele, contenu, nom_fichier_importe=None, signature=GARDER_SIGNATURE):
        """Enregistre le modèle générique du compte, créé à partir du modèle d'origine à la première fois (RG3).
        RG12 : aucun contrôle ni blocage sur le contenu (mentions légales, variables) ; seulement un texte
        de taille raisonnable. RG4 : « Mon document » (IMPORTE) après un import Word (SCRUM-215), et le reste
        quand il est retouché sans nouvel import (même nom de fichier) ; sinon « Personnalisé ».
        SCRUM-249 : `signature` (signature.py) enregistrée avec le contenu ; absente : celle déjà enregistrée."""
        origine = ModeleOrigine.objects.filter(type=str(type_modele).upper()).first()
        if origine is None:
            raise ModeleIntrouvable()
        _verifier_contenu(contenu, nom_fichier_importe)
        existant = ModeleGenerique.objects.filter(proprietaire=utilisateur, type=origine.type).first()
        signature = _signature_a_enregistrer(origine.type, signature, existant)
        if nom_fichier_importe:
            statut, nom_fichier = ModeleGenerique.Statut.IMPORTE, nom_fichier_importe[:255]
        elif existant is not None and existant.statut == ModeleGenerique.Statut.IMPORTE:
            statut, nom_fichier = existant.statut, existant.nom_fichier_importe
        else:
            statut, nom_fichier = ModeleGenerique.Statut.PERSONNALISE, None
        modele, _ = ModeleGenerique.objects.update_or_create(
            proprietaire=utilisateur, type=origine.type,
            defaults={'contenu': contenu, 'statut': statut, 'nom_fichier_importe': nom_fichier, 'signature': signature})
        return modele

    @log_metier("service", champs=[CHAMP_ORGANISME, CHAMP_TYPE_MODELE, "extension", "taille"])
    def importer_word(self, utilisateur, type_modele, fichier, extension, taille):
        """SCRUM-215 : le contenu d'un .docx converti pour l'éditeur (RG11). RG8 : rien n'est enregistré, et le
        fichier n'est jamais gardé (lu en mémoire ou dans un fichier temporaire effacé par Django).
        Logs : jamais le nom du fichier ni son contenu (seulement extension et taille)."""
        if not ModeleOrigine.objects.filter(type=str(type_modele).upper()).exists():
            raise ModeleIntrouvable()
        if fichier is None or extension != FORMAT_WORD:
            raise ImportWordRefuse('FORMAT_INVALIDE', 'Seuls les fichiers Word (.docx) sont acceptés.')
        if taille > TAILLE_MAX_WORD:
            raise ImportWordRefuse('FICHIER_TROP_VOLUMINEUX',
                                   'Le fichier dépasse 10 Mo : choisissez un document plus léger.')
        return {'contenu': html_depuis_word(fichier)}

    def exporter_word(self, utilisateur, type_modele):
        """SCRUM-216 : la dernière version ENREGISTRÉE du modèle du compte (le modèle d'origine s'il n'a jamais été
        enregistré) en .docx, nommé « Modèle - <nom du document>.docx », variables écrites {{code}} (RG9)."""
        modele = self.obtenir(utilisateur, type_modele)
        champs_log = {'class': 'ModeleService', 'method': 'exporter_word',
                      CHAMP_TYPE_MODELE: modele['type']}
        if utilisateur.organisme_id is not None:
            champs_log[CHAMP_ORGANISME] = str(utilisateur.organisme_id)
        return fichier_word(modele['contenu'], modele['nom'], champs_log)

    def origine(self, type_modele):
        """SCRUM-217 : le modèle d'origine (lecture seule), avec le libellé de chacune de ses variables."""
        origine = ModeleOrigine.objects.filter(type=str(type_modele).upper()).first()
        if origine is None:
            raise ModeleIntrouvable()
        return self._decrire(origine, None, dictionnaire_variables())

    @log_metier("service", champs=[CHAMP_ORGANISME, CHAMP_TYPE_MODELE], message="Modèle générique rétabli")
    def retablir(self, utilisateur, type_modele):
        """SCRUM-217 : « Rétablir le modèle d'origine », après confirmation dans la fenêtre (RG5, RG8 : sans passer
        par « Enregistrer »). Le modèle générique du compte est supprimé : le compte utilise de nouveau le modèle
        d'origine (statut ORIGINE, plus de document importé, SCRUM-249 : plus de signature) et les formations sans leur
        propre modèle aussi (RG6).
        RG5 : les modèles de la formation (SCRUM-218) ne sont jamais touchés."""
        origine = ModeleOrigine.objects.filter(type=str(type_modele).upper()).first()
        if origine is None:
            raise ModeleIntrouvable()
        ModeleGenerique.objects.filter(proprietaire=utilisateur, type=origine.type).delete()
        return self._decrire(origine, None, dictionnaire_variables())

    def formations_pour_duplication(self, utilisateur, type_modele):
        """SCRUM-218 : fenêtre « Dupliquer » : les formations de l'organisme sans modèle pour ce document
        (`disponibles`, seules proposées, RG16) et celles qui en ont déjà un (`deja_crees`), hors archivées (RG27)."""
        origine = ModeleOrigine.objects.filter(type=str(type_modele).upper()).first()
        if origine is None:
            raise ModeleIntrouvable()
        formations = formations_visibles(utilisateur).exclude(statut=Formation.Statut.ARCHIVEE).order_by('intitule', 'id')
        avec_modele = set(ModeleFormation.objects.filter(formation__in=formations, type=origine.type)
                          .values_list('formation_id', flat=True))
        if origine.type == TypeModele.EMARGEMENT:  # SCRUM-267 (RG-M23) : plusieurs modèles de feuille par formation
            avec_modele = set()
        resultat = {'disponibles': [], 'deja_crees': []}
        for f in formations:
            resultat['deja_crees' if f.pk in avec_modele else 'disponibles'].append({'id': f.pk, 'intitule': f.intitule})
        return resultat

    @log_metier("service", champs=[CHAMP_ORGANISME, "formation_id", CHAMP_TYPE_MODELE],
                message="Modèle de la formation créé")
    def creer_modele_formation(self, utilisateur, formation_id, type_modele, contenu, nom_fichier_importe=None,
                               signature=GARDER_SIGNATURE):
        """SCRUM-218 : « Enregistrer » le nouveau modèle de la formation (RG8 : rien n'est créé avant). RG17 : le
        contenu envoyé part du modèle générique, puis il est indépendant. RG16 : 409 si la formation a déjà le sien.
        404 : formation d'un autre organisme ou document inconnu. SCRUM-249 : la copie garde la signature du document
        type (son bloc de signature est dans le contenu envoyé) ; signature des modèles de la formation : `signature`
        réglée dans l'éditeur de la copie (null = sans signature), sinon celle du document type."""
        formation, origine = self._formation_et_origine(utilisateur, formation_id, type_modele)
        if formation.statut == Formation.Statut.ARCHIVEE:
            raise FormationArchivee()
        _verifier_contenu(contenu, nom_fichier_importe)
        if signature is GARDER_SIGNATURE:
            signature = self._signature_generique(utilisateur, origine)
        else:
            signature = _signature_a_enregistrer(origine.type, signature, None)
        if ModeleFormation.objects.filter(formation=formation, type=origine.type).exists():
            raise ModeleFormationExistant()
        try:
            with transaction.atomic():
                modele = ModeleFormation.objects.create(formation=formation, type=origine.type, contenu=contenu,
                                                        nom_fichier_importe=nom_fichier_importe[:255] if nom_fichier_importe else None,
                                                        signature=signature)
        except IntegrityError as exc:  # deux créations en même temps : la contrainte d'unicité tranche (RG16)
            raise ModeleFormationExistant() from exc
        return self._decrire_formation(utilisateur, origine, modele, dictionnaire_variables())

    # ---- Modèles de la formation (SCRUM-219) ----

    @staticmethod
    def _formation_et_origine(utilisateur, formation_id, type_modele):
        """La formation (de l'organisme connecté, sinon 404) et le modèle d'origine du document (sinon 404)."""
        formation = formations_visibles(utilisateur).filter(pk=formation_id).first()
        if formation is None:
            raise FormationIntrouvable()
        origine = ModeleOrigine.objects.filter(type=str(type_modele).upper()).first()
        if origine is None:
            raise ModeleIntrouvable()
        return formation, origine

    def _modele_formation(self, utilisateur, formation_id, type_modele):
        """(formation, modèle d'origine, modèle de la formation) ; 404 si la formation n'a pas ce modèle."""
        formation, origine = self._formation_et_origine(utilisateur, formation_id, type_modele)
        modele = ModeleFormation.objects.filter(formation=formation, type=origine.type).first()
        if modele is None:
            raise ModeleIntrouvable()
        return formation, origine, modele

    def _signature_generique(self, utilisateur, origine):
        """SCRUM-249 : signature ACTUELLE du document type du compte (None pour le modèle d'origine)."""
        generique = self._modeles_du_compte(utilisateur).get(origine.type)
        return generique.signature if generique is not None else None

    def _contenu_generique(self, utilisateur, origine, generiques=None):
        """Contenu ACTUEL du modèle générique du compte pour ce document : sa version personnalisée ou importée,
        sinon le modèle d'origine."""
        generique = (self._modeles_du_compte(utilisateur) if generiques is None else generiques).get(origine.type)
        return generique.contenu if generique is not None else origine.contenu

    def _decrire_formation(self, utilisateur, origine, modele, dictionnaire, generiques=None):
        """Un modèle de la formation (RG18 : statut FORMATION), avec le libellé de chacune de ses variables.
        RG18 bis (décision BA du 2026-11-27) : `identique_generique`, calculé (pas enregistré) : même document à l'écran
        que le modèle générique actuel (comparaison du texte nettoyé, comparaison.py)."""
        return {'id': modele.pk, 'formation': {'id': modele.formation_id, 'intitule': modele.formation.intitule},
                'type': modele.type, 'origine': ModeleFormation.Origine.COPIE, 'nom': origine.nom, 'statut': 'FORMATION', 'contenu': modele.contenu,
                'nom_fichier_importe': modele.nom_fichier_importe, 'date_creation': modele.date_creation,
                'date_maj': modele.date_maj, 'signature': modele.signature,
                'identique_generique': meme_document(modele.contenu, self._contenu_generique(utilisateur, origine, generiques)),
                'variables': [{'code': c, 'libelle': dictionnaire.get(c, c)} for c in variables_du_contenu(modele.contenu)]}

    def bibliotheque(self, utilisateur):
        """SCRUM-234 : tuiles « Formations » de la Bibliothèque : les formations de l'organisme, hors archivées
        (RG27), qui ont au moins un élément propre (RG60 : un modèle de la formation, ou depuis SCRUM-240 une copie de
        questionnaire ou de quiz), par ordre alphabétique sans tenir compte des majuscules ni des accents (RG36)."""
        formations = (formations_visibles(utilisateur).exclude(statut=Formation.Statut.ARCHIVEE)
                      .filter(Q(modeles__isnull=False) | Q(formulaires__isnull=False)).distinct()
                      .annotate(nb_modeles=Count('modeles', distinct=True), nb_formulaires=Count('formulaires', distinct=True)))
        formations = sorted(formations, key=lambda f: (_sans_accents(f.intitule), f.pk))
        # SCRUM-276 : nombre de documents du dossier (modèles de la formation, documents créés, copies de questionnaires
        # et de quiz), pour le carré de la formation ; lecture seule
        return {'formations': [{'id': f.pk, 'intitule': f.intitule, 'nombre_documents': f.nb_modeles + f.nb_formulaires}
                               for f in formations]}

    def dossier_formation(self, utilisateur, formation_id):
        """SCRUM-219, SCRUM-247 : dossier d'une formation (RG18) : seulement ses modèles de la formation, dans l'ordre
        de TypeModele ; les autres documents ne sont pas listés (la formation utilise le document type, RG20).
        RG-M34 : puis les documents créés à partir de zéro pour la formation, dans l'ordre de création. Une formation
        sans document propre renvoie une liste vide (l'écran affiche un message). 404 : autre organisme."""
        formation = formations_visibles(utilisateur).filter(pk=formation_id).first()
        if formation is None:
            raise FormationIntrouvable()
        origines = {m.type: m for m in ModeleOrigine.objects.all()}
        tous = list(ModeleFormation.objects.filter(formation=formation).select_related('formation')
                    .order_by('date_creation', 'id'))
        siens = {m.type: m for m in tous if m.origine == ModeleFormation.Origine.COPIE}
        dictionnaire = dictionnaire_variables()
        generiques = self._modeles_du_compte(utilisateur)
        types = [t for t in TypeModele.values if t in origines]
        copies = [self._decrire_formation(utilisateur, origines[t], siens[t], dictionnaire, generiques)
                  for t in types if t in siens]
        crees = [decrire_document_cree(m, dictionnaire) for m in tous if m.origine == ModeleFormation.Origine.CREE]
        return {'formation': {'id': formation.pk, 'intitule': formation.intitule}, 'modeles': copies + crees}

    def obtenir_modele_formation(self, utilisateur, formation_id, type_modele):
        """SCRUM-219 : un modèle de la formation pour l'éditeur (RG7) ; 404 si la formation n'en a pas pour ce document."""
        _, origine, modele = self._modele_formation(utilisateur, formation_id, type_modele)
        return self._decrire_formation(utilisateur, origine, modele, dictionnaire_variables())

    @log_metier("service", champs=[CHAMP_ORGANISME, "formation_id", CHAMP_TYPE_MODELE],
                message="Modèle de la formation modifié")
    def modifier_modele_formation(self, utilisateur, formation_id, type_modele, contenu, nom_fichier_importe=None,
                                  signature=GARDER_SIGNATURE):
        """SCRUM-219 : « Enregistrer » dans l'éditeur d'un modèle de la formation (RG8). Après un import Word, le nom
        du nouveau fichier ; sinon celui déjà enregistré est gardé. Le modèle générique n'est jamais touché.
        Signature des modèles de la formation (évolution SCRUM-249/262) : `signature` enregistrée avec le modèle de la
        formation, mêmes contrôles que le document type (null = retirée ; absente = inchangée)."""
        _, origine, modele = self._modele_formation(utilisateur, formation_id, type_modele)
        _verifier_contenu(contenu, nom_fichier_importe)
        modele.signature = _signature_a_enregistrer(origine.type, signature, modele)
        modele.contenu = contenu
        if nom_fichier_importe:
            modele.nom_fichier_importe = nom_fichier_importe[:255]
        modele.save()
        return self._decrire_formation(utilisateur, origine, modele, dictionnaire_variables())

    @log_metier("service", champs=[CHAMP_ORGANISME, "formation_id", CHAMP_TYPE_MODELE],
                message="Modèle de la formation rétabli")
    def retablir_generique(self, utilisateur, formation_id, type_modele):
        """SCRUM-219 : « Rétablir le modèle générique », après confirmation (RG19, décision BA du 2026-11-27) : le contenu
        du modèle de la formation est remplacé par le contenu ACTUEL du modèle générique du compte (sa version
        personnalisée ou importée, sinon le modèle d'origine) ; le modèle reste dans le dossier de la formation et le nom
        du fichier importé est effacé. RG22 : les documents déjà générés ne changent pas. SCRUM-249 : la signature
        du document type est reprise avec son contenu."""
        _, origine, modele = self._modele_formation(utilisateur, formation_id, type_modele)
        modele.contenu = self._contenu_generique(utilisateur, origine)
        modele.signature = self._signature_generique(utilisateur, origine)
        modele.nom_fichier_importe = None
        modele.save()
        return self._decrire_formation(utilisateur, origine, modele, dictionnaire_variables())

    def exporter_word_formation(self, utilisateur, formation_id, type_modele):
        """SCRUM-219 : le modèle de la formation ENREGISTRÉ en .docx (même générateur que SCRUM-216, RG9)."""
        formation, origine, modele = self._modele_formation(utilisateur, formation_id, type_modele)
        champs_log = {'class': 'ModeleService', 'method': 'exporter_word_formation', CHAMP_TYPE_MODELE: origine.type,
                      'formation_id': str(formation.pk)}
        if utilisateur.organisme_id is not None:
            champs_log[CHAMP_ORGANISME] = str(utilisateur.organisme_id)
        return fichier_word(modele.contenu, origine.nom, champs_log)

    def formations_avec_leur_modele(self, utilisateur, type_modele):
        """SCRUM-244 RG25 : intitulés des formations de l'organisme, hors archivées, qui ont leur propre modèle pour ce
        document (elles ne suivent pas le document type), par ordre alphabétique sans tenir compte des accents."""
        formations = (formations_visibles(utilisateur).exclude(statut=Formation.Statut.ARCHIVEE)
                      .filter(modeles__type=str(type_modele).upper()).distinct())
        return [f.intitule for f in sorted(formations, key=lambda f: (_sans_accents(f.intitule), f.pk))]

    def modifier(self, utilisateur, type_modele, contenu, nom_fichier_importe=None, signature=GARDER_SIGNATURE):
        """SCRUM-213 : « Enregistrer » dans l'éditeur. Le modèle enregistré (statut PERSONNALISE, ou IMPORTE
        après un import Word) et, pour le message de confirmation (SCRUM-244 RG25), les formations qui gardent leur
        propre modèle."""
        modele = self.enregistrer(utilisateur, type_modele, contenu, nom_fichier_importe, signature)
        return {**self.obtenir(utilisateur, modele.type),
                'formations_avec_leur_modele': self.formations_avec_leur_modele(utilisateur, modele.type)}


modele_service = ModeleService()


class TypeFormulaireInvalide(ErreurMetier):
    """400 : type de formulaire inconnu (ni QUESTIONNAIRE ni QUIZ)."""

    def __init__(self):
        super().__init__('TYPE_INVALIDE', 'Type de formulaire inconnu : QUESTIONNAIRE ou QUIZ.')


class FormulaireIntrouvable(ErreurMetier):
    """404 : formulaire inexistant, d'un autre organisme, ou sans modèle d'origine (sans dire lequel des trois)."""

    def __init__(self):
        super().__init__('FORMULAIRE_INTROUVABLE', 'Questionnaire introuvable', 404)


def nombre_de_questions(contenu):
    return sum(len(s.get('questions') or []) for s in (contenu or {}).get('sections') or [])


class FormulaireInvalide(ErreurMetier):
    """400 : formulaire refusé à l'enregistrement (RG51, RG46 ter) ; `question` : numéro de la question en cause."""

    def __init__(self, message, question=None, code='FORMULAIRE_INVALIDE'):
        super().__init__(code, message, question=question)


# RG49 : types d'un questionnaire ; RG55 : types d'un quiz (modifiés à partir de SCRUM-239)
TYPES_QUESTIONNAIRE = ('choix_unique', 'choix_multiple', 'echelle_1_5', 'note_0_10', 'oui_non', 'oui_non_precision',
                       'auto_evaluation_objectifs', 'texte_court', 'texte_long', 'nombre')
TYPES_QUIZ = ('choix_unique_note', 'choix_multiple_note', 'vrai_faux_note', 'ordre_note', 'texte_long_corrige',
              'niveau_4', 'auto_evaluation_objectifs', 'texte_long', 'signature')
TYPES_AVEC_REPONSES = ('choix_unique', 'choix_multiple', 'choix_unique_note', 'choix_multiple_note', 'vrai_faux_note',
                       'ordre_note', 'niveau_4')
NOMS_PAR_DEFAUT = ('Nouveau questionnaire', 'Nouveau quiz', 'Sans titre')
TAILLE_MAX_FORMULAIRE = 500_000  # caractères du contenu en JSON


def _chaine(valeur):
    return valeur.strip() if isinstance(valeur, str) else ''


MESSAGE_ILLISIBLE = 'Le formulaire envoyé est illisible.'
# RG57 : paramètres proposés à la création d'un quiz, modifiables dans « Paramètres du quiz » (SCRUM-239)
PARAMETRES_QUIZ_DEFAUT = {'seuil': 70, 'acquis': 70, 'en_cours': 50, 'tentatives': 1, 'melange': True, 'correction': True}
# RG56 : questions notées (points, objectif évalué) ; celles qui ont une bonne réponse à cocher (rond), et une seule
TYPES_NOTES = ('choix_unique_note', 'choix_multiple_note', 'vrai_faux_note', 'ordre_note', 'texte_long_corrige')
TYPES_BONNE_REPONSE = ('choix_unique_note', 'choix_multiple_note', 'vrai_faux_note')
TYPES_UNE_BONNE_REPONSE = ('choix_unique_note', 'vrai_faux_note')


def _nombre(valeur):
    """La valeur si c'est un nombre (pas un booléen), sinon None."""
    return valeur if isinstance(valeur, (int, float)) and not isinstance(valeur, bool) else None


def _contenu_lisible(contenu):
    """Forme attendue : {introduction: texte, sections: [au moins une]}, de taille raisonnable."""
    return (isinstance(contenu, dict) and isinstance(contenu.get('sections'), list) and bool(contenu['sections'])
            and isinstance(contenu.get('introduction', ''), str)
            and len(json.dumps(contenu, ensure_ascii=False)) <= TAILLE_MAX_FORMULAIRE)


def _section_lisible(section):
    return (isinstance(section, dict) and isinstance(section.get('titre', ''), str)
            and isinstance(section.get('questions'), list))


def _question_lisible(question):
    """Une question : type connu (RG49, RG55), texte et réponses en texte."""
    if not isinstance(question, dict) or question.get('type') not in TYPES_QUESTIONNAIRE + TYPES_QUIZ:
        return False
    options = question.get('options', [])
    return (isinstance(options, list) and all(isinstance(o, str) for o in options)
            and isinstance(question.get('texte', ''), str))


def _controler_question(question, numero):
    """RG51 pour une question lisible : un texte ; une question à choix propose au moins 2 réponses."""
    if not _chaine(question.get('texte')):
        raise FormulaireInvalide(f'La question {numero} n\'a pas de texte.', numero)
    reponses = [o for o in question.get('options', []) if o.strip()]
    if question['type'] in TYPES_AVEC_REPONSES and question['type'] != 'vrai_faux_note' and len(reponses) < 2:
        raise FormulaireInvalide(f'La question {numero} doit proposer au moins 2 réponses.', numero)


def _controler_bonnes_reponses(question, numero):
    """RG56 : au moins une bonne réponse (rond) parmi les réponses proposées ; une seule pour choix unique et vrai / faux."""
    bonnes = question.get('bonnes_reponses', [])
    nombre_reponses = len(question.get('options', []))
    if not isinstance(bonnes, list) or not all(_nombre(b) is not None and int(b) == b and 0 <= b < nombre_reponses
                                               for b in bonnes):
        raise FormulaireInvalide(MESSAGE_ILLISIBLE, numero, code='CONTENU_INVALIDE')
    if not bonnes:
        raise FormulaireInvalide(f'Indiquez la bonne réponse de la question {numero}.', numero)
    if question['type'] in TYPES_UNE_BONNE_REPONSE and len(set(bonnes)) > 1:
        raise FormulaireInvalide(f'La question {numero} n\'accepte qu\'une bonne réponse.', numero)


def _controler_notation(question, numero):
    """RG56 pour une question notée de quiz : points (0 ou plus), objectif évalué (1 à 5), bonne(s) réponse(s)."""
    if question['type'] not in TYPES_NOTES:
        return
    points = _nombre(question.get('points', 1))
    if points is None or points < 0:
        raise FormulaireInvalide(f'Les points de la question {numero} doivent être 0 ou plus.', numero)
    objectif = _nombre(question.get('objectif', 1))
    if objectif is None or objectif not in (1, 2, 3, 4, 5):
        raise FormulaireInvalide(f'L\'objectif évalué de la question {numero} doit être compris entre 1 et 5.', numero)
    if question['type'] in TYPES_BONNE_REPONSE:
        _controler_bonnes_reponses(question, numero)


def controler_parametres(parametres):
    """RG57 : paramètres d'un quiz, décidés par l'organisme ; messages exacts du prototype."""
    if not isinstance(parametres, dict) or not all(isinstance(parametres.get(c), bool) for c in ('melange', 'correction')):
        raise FormulaireInvalide(MESSAGE_ILLISIBLE, code='CONTENU_INVALIDE')
    seuil, acquis, en_cours, tentatives = (_nombre(parametres.get(c)) for c in ('seuil', 'acquis', 'en_cours', 'tentatives'))
    if seuil is None or not 0 <= seuil <= 100:
        raise FormulaireInvalide('Le seuil de réussite doit être compris entre 0 et 100 %.')
    if acquis is None or not 1 <= acquis <= 100:
        raise FormulaireInvalide('Le palier « Acquis » doit être compris entre 1 et 100 %.')
    if en_cours is None or not 0 <= en_cours < acquis:
        raise FormulaireInvalide('Le palier « En cours d\'acquisition » doit être inférieur au palier « Acquis ».')
    if tentatives is None or int(tentatives) != tentatives or tentatives < 1:
        raise FormulaireInvalide('Le nombre de tentatives doit être d\'au moins 1.')


def controler_formulaire(type_formulaire, nom, contenu, parametres=None):
    """RG51 : contrôles à l'enregistrement, dans l'ordre du prototype ; lève FormulaireInvalide avec le message à
    afficher et le numéro de la question. Le contenu est aussi vérifié dans sa forme (JSON attendu). Quiz : questions
    notées (RG56) puis paramètres (RG57)."""
    if not _contenu_lisible(contenu):
        raise FormulaireInvalide(MESSAGE_ILLISIBLE, code='CONTENU_INVALIDE')
    if not _chaine(nom) or _chaine(nom) in NOMS_PAR_DEFAUT:
        mot = 'quiz' if type_formulaire == TypeFormulaire.QUIZ else 'questionnaire'
        raise FormulaireInvalide(f'Donnez un titre à votre {mot} avant d\'enregistrer.')
    numero = 0
    for section in contenu['sections']:
        if not _section_lisible(section):
            raise FormulaireInvalide(MESSAGE_ILLISIBLE, code='CONTENU_INVALIDE')
        for question in section['questions']:
            numero += 1
            if not _question_lisible(question):
                raise FormulaireInvalide(MESSAGE_ILLISIBLE, numero, code='CONTENU_INVALIDE')
            _controler_question(question, numero)
            _controler_notation(question, numero)
    if numero == 0:
        raise FormulaireInvalide('Ajoutez au moins une question.')
    if type_formulaire == TypeFormulaire.QUIZ:
        controler_parametres(parametres)


class CopieFormationExistante(ErreurMetier):
    """409 : la formation a déjà sa copie de ce questionnaire ou quiz (SCRUM-240, RG16, RG59)."""

    def __init__(self):
        super().__init__('COPIE_FORMATION_EXISTANTE', 'Cette formation a déjà sa copie de ce formulaire.', 409)


# SCRUM-242 « Importer son propre questionnaire ou quiz » (RG69 à RG73) : Word (.docx) ou Excel (.xlsx), 10 Mo au plus
FORMAT_EXCEL = '.xlsx'
FORMATS_FORMULAIRE = (FORMAT_WORD, FORMAT_EXCEL)
MESSAGE_FORMAT_FORMULAIRE = 'Format non accepté. Importez un fichier Word (.docx) ou Excel (.xlsx).'
MESSAGE_AUCUNE_QUESTION = ("Aucune question n'a été trouvée dans ce fichier. Vérifiez que chaque question finit par "
                           "« ? » ou est numérotée, ou utilisez le modèle Excel.")
MESSAGE_FICHIER_ILLISIBLE = ("Ce fichier n'a pas pu être lu. Vérifiez qu'il s'agit bien d'un fichier Word (.docx) ou "
                             "Excel (.xlsx).")
# SCRUM-242 (RG71) : modèles Excel à télécharger (« Télécharger le modèle Excel »)
DOSSIER_DONNEES = Path(__file__).resolve().parent / 'donnees_modeles'
MODELES_IMPORT = {TypeFormulaire.QUESTIONNAIRE: 'Modele-import-questionnaire.xlsx',
                  TypeFormulaire.QUIZ: 'Modele-import-quiz.xlsx'}


def lignes_excel(fichier):
    """SCRUM-242 : les valeurs des cellules de la première feuille (openpyxl, lecture seule) ; 400 si illisible."""
    try:
        classeur = openpyxl.load_workbook(fichier, read_only=True, data_only=True)
    except Exception as exc:  # pas un vrai .xlsx (archive ou XML illisible)
        raise ImportWordRefuse('FICHIER_ILLISIBLE', MESSAGE_FICHIER_ILLISIBLE) from exc
    try:
        lignes = []
        for ligne in classeur.worksheets[0].iter_rows(values_only=True):
            if len(lignes) >= MAX_LIGNES_EXCEL:
                break
            lignes.append(list(ligne))
        return lignes
    finally:
        classeur.close()


def _nom_fichier_importe(nom_fichier_importe):
    """SCRUM-242 : nom du fichier importé envoyé à « Enregistrer » (texte, 255 caractères au plus), ou None."""
    if nom_fichier_importe is None:
        return None
    if not isinstance(nom_fichier_importe, str):
        raise FormulaireInvalide(MESSAGE_ILLISIBLE, code='CONTENU_INVALIDE')
    return nom_fichier_importe.strip()[:255] or None


# SCRUM-243 « Supprimer un questionnaire ou un quiz créé ou importé » (RG77)
def _pluriel(nombre, mot):
    return f'{nombre} {mot}{"s" if nombre > 1 else ""}'


def nombre_formations_avec_copie(formulaire):
    """SCRUM-243 : formations qui ont dupliqué ce formulaire (SCRUM-240) ; une formation garde définitivement sa copie."""
    return (Formulaire.objects.filter(source=formulaire, formation__isnull=False)
            .values('formation_id').distinct().count())


def nombre_sessions_utilisant(formulaire):
    """SCRUM-243 : sessions où ce questionnaire est programmé dans un envoi (SCRUM-170 : `reference` = son identifiant).
    Les quiz ne sont pas proposés dans les envois : toujours 0 pour eux."""
    return (EnvoiElement.objects.filter(type=EnvoiElement.Type.QUESTIONNAIRE, reference=str(formulaire.pk))
            .values('envoi__session_id').distinct().count())


class SuppressionFormulaireRefusee(ErreurMetier):
    """SCRUM-243 (RG77) : 403 FORMULAIRE_FOURNI ; 409 FORMULAIRE_DUPLIQUE ou FORMULAIRE_UTILISE (avec `nombre`)."""


# SCRUM-241 (RG62) : un questionnaire rétabli (statut ORIGINE) puis modifié et enregistré redevient « Personnalisé »
STATUT_APRES_MODIFICATION = {Formulaire.Statut.ORIGINE: Formulaire.Statut.PERSONNALISE}


class FormulaireService:
    """Questionnaires et quiz de la Bibliothèque (SCRUM-235), par organisme (décision BA du 30/11/2026)."""

    @staticmethod
    def _decrire(formulaire, origine, dictionnaire):
        """Une carte : `id` « origine-CODE » tant que l'organisme n'a pas sa version (décision BA du 30/11/2026), sinon
        l'identifiant de sa version ; statut ORIGINE, PERSONNALISE, IMPORTE ou CREE (RG44) ; libellés des variables."""
        if formulaire is not None and formulaire.formation_id is not None:
            return FormulaireService._decrire_copie(formulaire, dictionnaire)
        source = formulaire or origine
        contenu = source.contenu
        return {
            'id': f'origine-{origine.code}' if formulaire is None else formulaire.pk,
            'code_origine': origine.code if origine is not None else None,
            'type': source.type, 'nom': source.nom,
            'statut': Formulaire.Statut.ORIGINE if formulaire is None else formulaire.statut,
            'contenu': contenu, 'date_maj': formulaire.date_maj if formulaire is not None else None,
            'nom_fichier_importe': formulaire.nom_fichier_importe if formulaire is not None else None,
            'variables': [{'code': c, 'libelle': dictionnaire.get(c, c)}
                          for c in variables_du_contenu(json.dumps(contenu, ensure_ascii=False))],
        }

    # ---- Copies propres à une formation (SCRUM-240, RG59, RG60, RG61) ----

    @staticmethod
    def _reference(copie):
        """Le formulaire de la Bibliothèque dont la copie est issue, tel qu'il est maintenant : (identifiant dans la
        Bibliothèque, contenu, paramètres). Questionnaire fourni : la version de l'organisme si elle existe, sinon le
        modèle d'origine ; formulaire créé ou importé : sa source."""
        if copie.origine_id is not None:
            version = Formulaire.objects.filter(organisme_id=copie.organisme_id, origine_id=copie.origine_id,
                                                formation__isnull=True).first()
            source = version or copie.origine
            identifiant = version.pk if version is not None else f'origine-{copie.origine.code}'
            return identifiant, source.contenu, getattr(source, 'parametres', None)
        if copie.source is None:  # source supprimée (SCRUM-243) : plus de référence
            return None, None, None
        return copie.source.pk, copie.source.contenu, copie.source.parametres

    @staticmethod
    def _decrire_copie(copie, dictionnaire):
        """Une copie de formation (RG45) : statut « Modèle de la formation », nom de la formation, identifiant du
        formulaire de la Bibliothèque et `different` (RG61 : son contenu, et pour un quiz ses paramètres, ne sont plus
        ceux du formulaire de la Bibliothèque actuel ; calculé, pas enregistré)."""
        identifiant, contenu, parametres = FormulaireService._reference(copie)
        # RG-M31 : créé à partir de zéro pour la formation : pas de formulaire de la Bibliothèque, donc rien à rétablir
        cree = copie.statut == Formulaire.Statut.CREE
        different = not cree and (identifiant is None or copie.contenu != contenu or (
            copie.type == TypeFormulaire.QUIZ and copie.parametres != parametres))
        return {
            'id': copie.pk, 'code_origine': None, 'type': copie.type, 'nom': copie.nom, 'statut': 'FORMATION',
            'formation': {'id': copie.formation_id, 'intitule': copie.formation.intitule},
            'bibliotheque_id': identifiant, 'different': different, 'cree': cree,
            'contenu': copie.contenu, 'date_maj': copie.date_maj, 'nom_fichier_importe': copie.nom_fichier_importe,
            'variables': [{'code': c, 'libelle': dictionnaire.get(c, c)}
                          for c in variables_du_contenu(json.dumps(copie.contenu, ensure_ascii=False))],
        }

    def _formulaire_de_la_bibliotheque(self, utilisateur, identifiant):
        """(formulaire, origine) d'un formulaire de la Bibliothèque (RG14 : jamais une copie de formation) ; 404 sinon."""
        formulaire, origine = self._trouver(utilisateur, identifiant)
        if formulaire is not None and formulaire.formation_id is not None:
            raise FormulaireIntrouvable()
        return formulaire, origine

    @staticmethod
    def _copies_de(utilisateur, formulaire, origine):
        """Les copies de formation d'un formulaire de la Bibliothèque : par modèle d'origine (questionnaire fourni) ou
        par source (formulaire créé ou importé)."""
        copies = Formulaire.objects.filter(organisme_id=utilisateur.organisme_id, formation__isnull=False)
        return copies.filter(origine=origine) if origine is not None else copies.filter(source=formulaire)

    def formations_avec_leur_copie(self, utilisateur, formulaire, origine):
        """RG59 (comme RG25) : intitulés des formations, hors archivées, qui gardent leur propre copie, triés."""
        copies = self._copies_de(utilisateur, formulaire, origine).exclude(formation__statut=Formation.Statut.ARCHIVEE)
        return sorted((c.formation.intitule for c in copies.select_related('formation')), key=_sans_accents)

    def formations_pour_duplication(self, utilisateur, identifiant):
        """SCRUM-240 : GET /formulaires/<id>/formations -> fenêtre « Dupliquer » (RG14, RG16, RG27) : {disponibles,
        deja_crees} (formations hors archivées, sans copie / avec leur copie), par ordre alphabétique."""
        formulaire, origine = self._formulaire_de_la_bibliotheque(utilisateur, identifiant)
        avec_copie = set(self._copies_de(utilisateur, formulaire, origine).values_list('formation_id', flat=True))
        formations = sorted(formations_visibles(utilisateur).exclude(statut=Formation.Statut.ARCHIVEE),
                            key=lambda f: (_sans_accents(f.intitule), f.pk))
        resultat = {'disponibles': [], 'deja_crees': []}
        for f in formations:
            resultat['deja_crees' if f.pk in avec_copie else 'disponibles'].append({'id': f.pk, 'intitule': f.intitule})
        return resultat

    @log_metier("service", champs=[CHAMP_ORGANISME, "formation_id", "identifiant", "resultat.id"],
                message="Copie de formation créée")
    def creer_copie(self, utilisateur, formation_id, identifiant, contenu, parametres=None):
        """SCRUM-240 : POST /formations/<id>/formulaires/<id_formulaire>/ « Enregistrer » la copie (RG35 : rien n'est
        créé avant). Elle part de la version actuelle puis devient indépendante (RG17) : son contenu est celui envoyé,
        son titre celui du formulaire de la Bibliothèque. 404 : formation ou formulaire d'un autre organisme ; 400 :
        formation archivée (RG27) ou contrôles RG51 / RG57 ; 409 : la formation a déjà sa copie (RG16)."""
        formation = formations_visibles(utilisateur).filter(pk=formation_id).first()
        if formation is None:
            raise FormationIntrouvable()
        formulaire, origine = self._formulaire_de_la_bibliotheque(utilisateur, identifiant)
        if formation.statut == Formation.Statut.ARCHIVEE:
            raise FormationArchivee()
        if self._copies_de(utilisateur, formulaire, origine).filter(formation=formation).exists():
            raise CopieFormationExistante()
        bibliotheque = formulaire or origine
        quiz = bibliotheque.type == TypeFormulaire.QUIZ
        if quiz and parametres is None:
            parametres = (formulaire.parametres if formulaire is not None else None) or dict(PARAMETRES_QUIZ_DEFAUT)
        controler_formulaire(bibliotheque.type, bibliotheque.nom, contenu, parametres if quiz else None)
        try:
            with transaction.atomic():
                copie = Formulaire.objects.create(
                    organisme_id=utilisateur.organisme_id, type=bibliotheque.type, formation=formation, origine=origine,
                    source=formulaire if origine is None else None, nom=bibliotheque.nom,
                    statut=Formulaire.Statut.PERSONNALISE, parametres=parametres if quiz else None, maj_par=utilisateur,
                    contenu={'introduction': contenu.get('introduction', ''), 'sections': contenu['sections']})
        except IntegrityError as exc:  # deux créations en même temps : la contrainte d'unicité tranche (RG16)
            raise CopieFormationExistante() from exc
        return self.obtenir(utilisateur, copie.pk)

    def formulaires_de_la_formation(self, utilisateur, formation_id):
        """SCRUM-240 : GET /formations/<id>/formulaires/ -> {formation, formulaires} : les questionnaires puis les quiz
        propres à la formation (RG60), avec `different` (RG61). 404 : formation d'un autre organisme."""
        formation = formations_visibles(utilisateur).filter(pk=formation_id).first()
        if formation is None:
            raise FormationIntrouvable()
        copies = (Formulaire.objects.filter(organisme_id=utilisateur.organisme_id, formation=formation)
                  .select_related('formation', 'origine', 'source'))
        ordre = {TypeFormulaire.QUESTIONNAIRE: 0, TypeFormulaire.QUIZ: 1}
        dictionnaire = dictionnaire_variables()
        return {'formation': {'id': formation.pk, 'intitule': formation.intitule},
                'formulaires': [self._decrire_copie(c, dictionnaire)
                                for c in sorted(copies, key=lambda c: (ordre.get(c.type, 2), c.pk))]}

    @log_metier("service", champs=[CHAMP_ORGANISME, "formation_id", "identifiant"],
                message="Copie de formation rétablie")
    def reinitialiser_copie(self, utilisateur, formation_id, identifiant):
        """SCRUM-240 : POST /formations/<id>/formulaires/<id_formulaire>/reinitialiser (RG61, comme RG19) : après
        confirmation, le contenu de la copie (et les paramètres d'un quiz) devient celui du formulaire de la
        Bibliothèque actuel ; la copie reste dans le dossier de la formation. 404 : pas de copie pour cette formation."""
        formation = formations_visibles(utilisateur).filter(pk=formation_id).first()
        if formation is None:
            raise FormationIntrouvable()
        formulaire, origine = self._formulaire_de_la_bibliotheque(utilisateur, identifiant)
        copie = self._copies_de(utilisateur, formulaire, origine).filter(formation=formation).first()
        if copie is None:
            raise FormulaireIntrouvable()
        _, contenu, parametres = self._reference(copie)
        copie.contenu, copie.nom_fichier_importe, copie.maj_par = contenu, None, utilisateur
        if copie.type == TypeFormulaire.QUIZ:
            copie.parametres = parametres or dict(PARAMETRES_QUIZ_DEFAUT)
        copie.version += 1
        copie.save()
        return self.obtenir(utilisateur, copie.pk)

    @log_metier("service", champs=[CHAMP_ORGANISME, "type_formulaire", "resultat.id"], message="Formulaire créé")
    def creer(self, utilisateur, type_formulaire, nom, contenu, parametres=None, nom_fichier_importe=None):
        """SCRUM-238 : POST /formulaires/ « Enregistrer » un nouveau questionnaire ou quiz (RG47 : rien n'est créé
        avant). Statut CREE (RG54), sans modèle d'origine ni formation : toujours dans la Bibliothèque, même créé
        depuis une copie de formation (RG53 ter). RG51 : mêmes contrôles qu'à la modification. Quiz : paramètres par
        défaut (RG57) s'ils ne sont pas envoyés, sinon ceux de « Paramètres du quiz » (SCRUM-239). SCRUM-242 (RG72) :
        après un import, statut IMPORTE (« Mon questionnaire / Mon quiz ») avec le nom du fichier."""
        if type_formulaire not in TypeFormulaire.values:
            raise TypeFormulaireInvalide()
        nom_fichier = _nom_fichier_importe(nom_fichier_importe)
        nom = _chaine(nom)
        quiz = type_formulaire == TypeFormulaire.QUIZ
        parametres = (parametres if parametres is not None else dict(PARAMETRES_QUIZ_DEFAUT)) if quiz else None
        controler_formulaire(type_formulaire, nom, contenu, parametres)
        formulaire = Formulaire.objects.create(
            organisme_id=utilisateur.organisme_id, type=type_formulaire, nom=nom,
            statut=Formulaire.Statut.IMPORTE if nom_fichier else Formulaire.Statut.CREE, nom_fichier_importe=nom_fichier,
            contenu={'introduction': contenu.get('introduction', ''), 'sections': contenu['sections']},
            parametres=parametres,
            maj_par=utilisateur)
        return self.obtenir(utilisateur, formulaire.pk)

    def lister(self, utilisateur, type_formulaire):
        """SCRUM-235 : GET /formulaires/?type=QUESTIONNAIRE|QUIZ -> {formulaires}. Les questionnaires d'origine (RG40,
        dans l'ordre du fichier), remplacés par la version de l'organisme quand elle existe (RG42), puis ses formulaires
        créés ou importés ; jamais les copies de formation ni les formulaires d'un autre organisme (RGT1). Aucun quiz
        fourni (RG41)."""
        if type_formulaire not in TypeFormulaire.values:
            raise TypeFormulaireInvalide()
        siens = (Formulaire.objects.filter(organisme_id=utilisateur.organisme_id, type=type_formulaire,
                                           formation__isnull=True)
                 if utilisateur.organisme_id is not None else Formulaire.objects.none())
        versions = {f.origine_id: f for f in siens if f.origine_id is not None}
        dictionnaire = dictionnaire_variables()
        cartes = [self._decrire(versions.get(o.pk), o, dictionnaire)
                  for o in FormulaireOrigine.objects.filter(type=type_formulaire)]
        # SCRUM-243 (RG77) : formulaire créé ou importé : nombre de formations qui l'ont dupliqué (refus dès le clic)
        copies = dict(Formulaire.objects.filter(organisme_id=utilisateur.organisme_id, formation__isnull=False,
                                                source__isnull=False)
                      .values_list('source_id').annotate(n=Count('formation_id', distinct=True)))
        cartes += [{**self._decrire(f, None, dictionnaire), 'nb_formations_copie': copies.get(f.pk, 0)}
                   for f in siens if f.origine_id is None]
        return {'formulaires': cartes}

    @staticmethod
    def _trouver(utilisateur, identifiant):
        """(formulaire de l'organisme ou None, questionnaire d'origine ou None) pour une adresse /formulaires/<id>/ :
        « origine-CODE » (sa version si l'organisme l'a enregistrée, sinon le questionnaire fourni) ou l'identifiant
        d'un formulaire de l'organisme connecté. 404 sinon (RGT1)."""
        siens = Formulaire.objects.filter(organisme_id=utilisateur.organisme_id).select_related('origine')
        identifiant = str(identifiant)
        if identifiant.startswith('origine-'):
            origine = FormulaireOrigine.objects.filter(code=identifiant.removeprefix('origine-')).first()
            if origine is None:
                raise FormulaireIntrouvable()
            return siens.filter(origine=origine, formation__isnull=True).first(), origine
        valide = identifiant.isdigit() and len(identifiant) < 19  # au-delà : pas un identifiant (évite une erreur 500)
        formulaire = siens.filter(pk=int(identifiant)).first() if valide else None
        if formulaire is None:
            raise FormulaireIntrouvable()
        return formulaire, formulaire.origine

    def obtenir(self, utilisateur, identifiant):
        """SCRUM-236 : GET /formulaires/<id>/ -> la page d'un formulaire (RG45) : contenu, statut, nombre de questions,
        paramètres (quiz) et libellés des variables."""
        formulaire, origine = self._trouver(utilisateur, identifiant)
        page = self._decrire(formulaire, origine, dictionnaire_variables())
        return {**page, 'nombre_questions': nombre_de_questions(page['contenu']),
                'parametres': formulaire.parametres if formulaire is not None else None}

    @staticmethod
    def _parametres_a_enregistrer(type_formulaire, formulaire, parametres):
        """SCRUM-239 (RG57) : quiz : paramètres reçus, sinon ceux déjà enregistrés, sinon ceux par défaut ;
        questionnaire : aucun."""
        if type_formulaire != TypeFormulaire.QUIZ:
            return None
        if parametres is not None:
            return parametres
        return (formulaire.parametres if formulaire is not None else None) or dict(PARAMETRES_QUIZ_DEFAUT)

    @log_metier("service", champs=[CHAMP_ORGANISME, "identifiant"], message="Formulaire enregistré")
    def enregistrer(self, utilisateur, identifiant, nom, contenu, parametres=None, nom_fichier_importe=None):
        """SCRUM-237 : PUT /formulaires/<id>/ « Enregistrer » (RG47 : rien n'est enregistré avant). Au premier
        enregistrement d'un questionnaire fourni, la version de l'organisme est créée (statut PERSONNALISE, RG42) ; le
        questionnaire d'origine n'est jamais modifié. RG46 ter : le titre ne change que pour un formulaire créé ou
        importé sans modèle d'origine (ni copie de formation). RG51 : contrôles, rien n'est enregistré s'ils échouent.
        `version` +1 à chaque enregistrement. Quiz : `parametres` de « Paramètres du quiz » (SCRUM-239, RG57), sinon
        ceux déjà enregistrés. SCRUM-242 (RG72) : après un import, statut IMPORTE (« Mon questionnaire / Mon quiz ») et
        nom du fichier, sauf pour une copie de formation (qui reste « Modèle de la formation »)."""
        formulaire, origine = self._trouver(utilisateur, identifiant)
        nom_fichier = _nom_fichier_importe(nom_fichier_importe)
        actuel = formulaire.nom if formulaire is not None else origine.nom
        # RG-M31 : un questionnaire ou quiz créé à partir de zéro pour une formation garde son titre modifiable
        titre_modifiable = formulaire is not None and formulaire.origine_id is None and (
            formulaire.formation_id is None or formulaire.statut == Formulaire.Statut.CREE)
        nom = _chaine(nom) if nom is not None else actuel
        if nom != actuel and not titre_modifiable:
            raise FormulaireInvalide('Le titre de ce questionnaire ne se modifie pas.', code='TITRE_NON_MODIFIABLE')
        type_formulaire = formulaire.type if formulaire is not None else origine.type
        parametres = self._parametres_a_enregistrer(type_formulaire, formulaire, parametres)
        controler_formulaire(type_formulaire, nom, contenu, parametres)
        contenu = {'introduction': contenu.get('introduction', ''), 'sections': contenu['sections']}
        try:
            with transaction.atomic():
                if formulaire is None:
                    formulaire = Formulaire.objects.create(
                        organisme_id=utilisateur.organisme_id, type=origine.type, origine=origine, nom=origine.nom,
                        statut=Formulaire.Statut.IMPORTE if nom_fichier else Formulaire.Statut.PERSONNALISE,
                        nom_fichier_importe=nom_fichier, contenu=contenu, maj_par=utilisateur)
                else:
                    formulaire.nom, formulaire.contenu, formulaire.maj_par = nom, contenu, utilisateur
                    formulaire.parametres = parametres
                    formulaire.statut = self._statut_apres_enregistrement(formulaire, nom_fichier)
                    formulaire.nom_fichier_importe = nom_fichier or formulaire.nom_fichier_importe
                    formulaire.version += 1
                    formulaire.save()
        except IntegrityError as exc:  # deux premiers enregistrements en même temps : une seule version par origine
            raise FormulaireInvalide('Ce questionnaire vient d\'être enregistré : rouvrez-le avant de le modifier.',
                                     code='DEJA_ENREGISTRE') from exc
        page = self.obtenir(utilisateur, formulaire.pk)
        if formulaire.formation_id is None:  # SCRUM-240 (RG59) : message qui cite les formations qui gardent leur copie
            page['formations_avec_leur_copie'] = self.formations_avec_leur_copie(utilisateur, formulaire, origine)
        return page

    @staticmethod
    def _statut_apres_enregistrement(formulaire, nom_fichier):
        """RG62 : un questionnaire rétabli puis modifié redevient « Personnalisé » ; RG72 : après un import, « Mon
        questionnaire / Mon quiz », sauf pour une copie de formation."""
        if nom_fichier and formulaire.formation_id is None:
            return Formulaire.Statut.IMPORTE
        return STATUT_APRES_MODIFICATION.get(formulaire.statut, formulaire.statut)

    @log_metier("service", champs=[CHAMP_ORGANISME, "type_formulaire", "extension", "taille",
                                   "resultat.nombre_questions"], message="Formulaire importé")
    def importer(self, utilisateur, type_formulaire, fichier, extension, taille):
        """SCRUM-242 : POST /formulaires/import -> le formulaire détecté dans un fichier Word (RG70) ou Excel (RG71) :
        {titre, introduction, sections, nombre_questions}, questions à vérifier marquées `a_verifier` (RG72). Rien n'est
        enregistré avant « Enregistrer », le fichier n'est jamais gardé (RG73) ; jamais son nom ni son contenu dans les
        logs. 400 : FORMAT_INVALIDE, FICHIER_TROP_VOLUMINEUX, FICHIER_ILLISIBLE, AUCUNE_QUESTION, TYPE_INVALIDE."""
        if type_formulaire not in TypeFormulaire.values:
            raise TypeFormulaireInvalide()
        if fichier is None or extension not in FORMATS_FORMULAIRE:
            raise ImportWordRefuse('FORMAT_INVALIDE', MESSAGE_FORMAT_FORMULAIRE)
        if taille > TAILLE_MAX_WORD:
            raise ImportWordRefuse('FICHIER_TROP_VOLUMINEUX', 'Le fichier dépasse 10 Mo.')
        quiz = type_formulaire == TypeFormulaire.QUIZ
        if extension == FORMAT_WORD:
            detecte = detecter_word(html_depuis_word(fichier), quiz)
        else:
            detecte = detecter_excel(lignes_excel(fichier), quiz)
        nombre = nombre_de_questions(detecte)
        if not nombre:
            raise ImportWordRefuse('AUCUNE_QUESTION', MESSAGE_AUCUNE_QUESTION)
        return {**detecte, 'nombre_questions': nombre}

    @staticmethod
    def modele_import(type_formulaire):
        """SCRUM-242 (RG71) : GET /formulaires/modele-import?type=… -> (chemin, nom) du modèle Excel fourni."""
        if type_formulaire not in MODELES_IMPORT:
            raise TypeFormulaireInvalide()
        nom = MODELES_IMPORT[type_formulaire]
        return DOSSIER_DONNEES / nom, nom

    @log_metier("service", champs=[CHAMP_ORGANISME, "identifiant"], message="Formulaire supprimé")
    def supprimer(self, utilisateur, identifiant):
        """SCRUM-243 : DELETE /formulaires/<id>/ (RG77) : suppression définitive d'un formulaire « Créé par vous » ou
        « Mon questionnaire / Mon quiz » sans modèle d'origine. 404 : autre organisme ou copie de formation ; 403 : un
        des questionnaires fournis (on peut seulement le rétablir, RG62) ; 409 : dupliqué pour une formation, ou utilisé
        dans une session (vrai nombre dans le message)."""
        formulaire, origine = self._formulaire_de_la_bibliotheque(utilisateur, identifiant)
        if origine is not None:
            raise SuppressionFormulaireRefusee(
                'FORMULAIRE_FOURNI', 'Les questionnaires fournis par l\'application ne se suppriment pas.', 403)
        formations = nombre_formations_avec_copie(formulaire)
        if formations:
            raise SuppressionFormulaireRefusee(
                'FORMULAIRE_DUPLIQUE', f'« {formulaire.nom} » a été dupliqué pour {_pluriel(formations, "formation")} : '
                'il ne peut pas être supprimé.', 409, nombre=formations)
        sessions = nombre_sessions_utilisant(formulaire)
        if sessions:
            raise SuppressionFormulaireRefusee(
                'FORMULAIRE_UTILISE', f'« {formulaire.nom} » est utilisé dans {_pluriel(sessions, "session")} : '
                'il ne peut pas être supprimé.', 409, nombre=sessions)
        formulaire.delete()

    @log_metier("service", champs=[CHAMP_ORGANISME, "identifiant"], message="Questionnaire rétabli")
    def reinitialiser(self, utilisateur, identifiant):
        """SCRUM-241 : POST /formulaires/<id>/reinitialiser « Rétablir le modèle d'origine » (RG62), après
        confirmation, sans passer par « Enregistrer ». La version de l'organisme est gardée (même adresse : on reste sur
        la page, RG45) et reprend le titre et le contenu du questionnaire fourni, statut ORIGINE, sans fichier importé,
        `version` +1. Les copies de formation (SCRUM-240) ne changent pas. 404 : pas de modèle d'origine (« Créé par
        vous », import seul), copie de formation ou quiz."""
        formulaire, origine = self._formulaire_de_la_bibliotheque(utilisateur, identifiant)
        if origine is None or origine.type != TypeFormulaire.QUESTIONNAIRE:
            raise FormulaireIntrouvable()
        if formulaire is not None:  # jamais enregistré par l'organisme : déjà le modèle d'origine
            formulaire.nom, formulaire.contenu, formulaire.statut = origine.nom, origine.contenu, Formulaire.Statut.ORIGINE
            formulaire.nom_fichier_importe, formulaire.maj_par = None, utilisateur
            formulaire.version += 1
            formulaire.save()
        return self.obtenir(utilisateur, identifiant)

    def origine(self, utilisateur, identifiant):
        """SCRUM-236 : GET /formulaires/<id>/origine -> la version fournie, en lecture seule (RG45) ; 404 pour un
        formulaire créé ou importé sans modèle d'origine."""
        _, origine = self._trouver(utilisateur, identifiant)
        if origine is None:
            raise FormulaireIntrouvable()
        page = self._decrire(None, origine, dictionnaire_variables())
        return {**page, 'nombre_questions': nombre_de_questions(page['contenu'])}


formulaire_service = FormulaireService()


class VariableService:
    def lister(self):
        """SCRUM-214 : variables du panneau de l'éditeur (code, libellé, catégorie, exemple). RG10 : catégories
        dans l'ordre Session, Formation, Apprenant, Client, Prix, Fin de formation, Document, Organisme
        (ordre de Variable.Categorie), puis l'ordre de chaque variable dans sa catégorie."""
        rang = {categorie: i for i, categorie in enumerate(Variable.Categorie.values)}
        variables = sorted(Variable.objects.all(), key=lambda v: (rang.get(v.categorie, len(rang)), v.ordre, v.code))
        return [{'code': v.code, 'libelle': v.libelle, 'categorie': v.categorie, 'exemple': v.exemple} for v in variables]


variable_service = VariableService()


class ItemService:
    def list_items(self):
        return Item.objects.all()

    def create_item(self, data):
        serializer = ItemSerializer(data=data)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return serializer


item_service = ItemService()


# ---- Créer un compte (SCRUM-15) ----

# RG-CC-03 et RG-CC-04 : mêmes règles que les indicateurs cochés en direct dans l'écran
REGLES_MOT_DE_PASSE = (
    ('8 caractères minimum', lambda m: len(m) >= 8),
    ('une majuscule', lambda m: any(c.isupper() for c in m)),
    ('une minuscule', lambda m: any(c.islower() for c in m)),
    ('un chiffre', lambda m: any(c.isdigit() for c in m)),
    ('un caractère spécial', lambda m: any(not c.isalnum() and not c.isspace() for c in m)),
)


class DonneesInvalides(APIException):
    """Une ou plusieurs informations du formulaire sont invalides : liste de {champ, code, message}.
    Erreur « client » (400) : journalisée en avertissement par @log_metier."""

    status_code = 400

    def __init__(self, erreurs, siret=None):
        super().__init__(f'{len(erreurs)} information(s) invalide(s)')
        self.erreurs = erreurs
        self.siret = siret  # SIRET déjà utilisé par un autre centre (SCRUM-221, critère 8), pour les logs

    @property
    def champs(self):
        """Noms des champs refusés (ex. ['siret', 'nom']), sans les valeurs saisies : lisible dans les logs."""
        return [e['champ'] for e in self.erreurs]

    @property
    def code(self):
        """Code du log (errorCode) : SIRET_DEJA_UTILISE si le refus vient d'un SIRET déjà inscrit."""
        return SIRET_DEJA_UTILISE if any(e['code'] == SIRET_DEJA_UTILISE for e in self.erreurs) else None


SIRET_DEJA_UTILISE = 'SIRET_DEJA_UTILISE'


def _erreur_champ(champ, code, message):
    return {'champ': champ, 'code': code, 'message': message}


def _erreur_email(email):
    # RG-CC-01
    if not email:
        return _erreur_champ('email', 'EMAIL_REQUIS', "L'adresse e-mail est obligatoire.")
    try:
        validate_email(email)
    except ValidationError:
        return _erreur_champ('email', 'EMAIL_INVALIDE', "L'adresse e-mail n'est pas au bon format (ex. vous@organisme.fr).")
    return None


def _erreur_mot_de_passe(mot_de_passe):
    # RG-CC-03 et RG-CC-04
    if not mot_de_passe:
        return _erreur_champ('mot_de_passe', 'MOT_DE_PASSE_REQUIS', 'Le mot de passe est obligatoire.')
    manquantes = [libelle for libelle, respectee in REGLES_MOT_DE_PASSE if not respectee(mot_de_passe)]
    if manquantes:
        return _erreur_champ('mot_de_passe', 'MOT_DE_PASSE_NON_CONFORME',
                       f"Le mot de passe doit contenir : {', '.join(manquantes)}.")
    return None


def _erreurs_inscription(email, mot_de_passe, confirmation, cgu_acceptees):
    erreurs = [_erreur_email(email), _erreur_mot_de_passe(mot_de_passe)]
    if confirmation != mot_de_passe:  # RG-CC-05
        erreurs.append(_erreur_champ('confirmation', 'CONFIRMATION_DIFFERENTE',
                               'La confirmation ne correspond pas au mot de passe.'))
    if cgu_acceptees is not True:  # RG-CC-06
        erreurs.append(_erreur_champ('cgu_acceptees', 'CGU_NON_ACCEPTEES',
                               'Vous devez accepter les CGU / CGV et la politique de confidentialité.'))
    return [e for e in erreurs if e]


class CompteService:
    """Création du compte d'un organisme de formation (SCRUM-15) et connexion (SCRUM-16). Ni l'e-mail ni le mot de passe ne sont journalisés :
    @log_metier n'écrit que le numéro du compte (resultat.id), et les messages d'erreur ne reprennent aucune donnée saisie."""

    @log_metier("service", champs=["resultat.id"])
    def creer_compte(self, email, mot_de_passe, confirmation, cgu_acceptees):
        email = str(email or '').strip().lower()  # RG-CC-02 : majuscules et espaces autour ignorés
        mot_de_passe = str(mot_de_passe or '')
        confirmation = str(confirmation or '')
        erreurs = _erreurs_inscription(email, mot_de_passe, confirmation, cgu_acceptees)
        if erreurs:
            raise DonneesInvalides(erreurs)  # RG-CC-10 : rien n'est créé
        deja = ErreurMetier('EMAIL_DEJA_UTILISE', 'Un compte existe déjà avec cet e-mail.', 409)
        if Utilisateur.objects.filter(email__iexact=email).exists():
            raise deja
        try:
            # RG-CC-07 : seul le hash du mot de passe est enregistré
            return Utilisateur.objects.create(email=email, mot_de_passe=make_password(mot_de_passe),
                                              cgu_acceptees_le=timezone.now())
        except IntegrityError:  # deux inscriptions simultanées avec la même adresse
            raise deja from None

    @log_metier("service", champs=["resultat.id"])
    def connecter(self, email, mot_de_passe):
        """SCRUM-16 « Se connecter » : renvoie l'utilisateur dont l'e-mail (majuscules et espaces ignorés, comme
        à la création) et le mot de passe (comparé au hash) correspondent."""
        email = str(email or '').strip().lower()
        mot_de_passe = str(mot_de_passe or '')
        erreurs = []  # RG-CX-03 : champs obligatoires
        if not email:
            erreurs.append(_erreur_champ('email', 'EMAIL_REQUIS', "L'adresse e-mail est obligatoire."))
        if not mot_de_passe:
            erreurs.append(_erreur_champ('mot_de_passe', 'MOT_DE_PASSE_REQUIS', 'Le mot de passe est obligatoire.'))
        if erreurs:
            raise DonneesInvalides(erreurs)
        utilisateur = Utilisateur.objects.filter(email=email).first()  # RG-CX-04
        # Hash vérifié même pour un e-mail inconnu : même temps de réponse, on ne devine pas quels comptes existent
        hash_attendu = utilisateur.mot_de_passe if utilisateur else _hash_factice()
        if not check_password(mot_de_passe, hash_attendu) or utilisateur is None:
            # RG-CX-05 : un seul message, sans dire si c'est l'e-mail ou le mot de passe qui est faux
            raise ErreurMetier('IDENTIFIANTS_INVALIDES', 'E-mail ou mot de passe incorrect', 401)
        return utilisateur


_HASH_FACTICE = []


def _hash_factice():
    if not _HASH_FACTICE:
        # Hash d'un mot de passe tiré au hasard : même temps de calcul qu'un compte existant, sans mot de passe écrit en dur
        _HASH_FACTICE.append(make_password(secrets.token_urlsafe(32)))
    return _HASH_FACTICE[0]


compte_service = CompteService()


# ---- Informations du centre à la première connexion (SCRUM-221) ----

# Champs du formulaire, dans l'ordre de l'écran : (champ, message s'il est obligatoire et vide)
# Champs du formulaire (maquettes SCRUM-221 du 25/11) ; les autres colonnes de la table organisme (représentant,
# contacts, conditions de vente) restent vides et facultatives : elles seront renseignées plus tard dans Paramètres.
CHAMPS_ORGANISME = (
    ('siret', 'Le SIRET est obligatoire'),
    ('raison_sociale', 'La raison sociale est obligatoire'),
    ('adresse', 'L’adresse est obligatoire'),
    ('numero_declaration_activite', None),
    ('region_nda', None),
    ('ville_signature', None),
)
CHAMPS_GESTIONNAIRE = (('prenom', 'Le prénom est obligatoire'), ('nom', 'Le nom est obligatoire'))


def _texte(donnees, champ):
    valeur = donnees.get(champ) if isinstance(donnees, dict) else None
    return valeur.strip() if isinstance(valeur, str) else ''


def _erreurs_organisme(valeurs):
    """Champs obligatoires et formats : SIRET 14 chiffres, N° de déclaration d'activité 11 chiffres. SCRUM-304 : seuls
    les champs présents dans `valeurs` sont contrôlés (une section des Paramètres à la fois)."""
    erreurs = [_erreur_champ(champ, 'CHAMP_REQUIS', message)
               for champ, message in (*CHAMPS_ORGANISME, *CHAMPS_GESTIONNAIRE) if message and champ in valeurs and not valeurs[champ]]
    requis = {e['champ'] for e in erreurs}
    for champ, valeur in valeurs.items():
        modele = Utilisateur if champ in ('prenom', 'nom') else Organisme
        longueur = modele._meta.get_field(champ).max_length
        if len(valeur) > longueur:
            erreurs.append(_erreur_champ(champ, 'TROP_LONG', f'{longueur} caractères maximum'))
            requis.add(champ)
    if 'siret' in valeurs and 'siret' not in requis and not re.fullmatch(r'\d{14}', valeurs['siret']):
        erreurs.append(_erreur_champ('siret', 'SIRET_INVALIDE', 'Le SIRET doit contenir 14 chiffres'))
    nda = valeurs.get('numero_declaration_activite')
    if 'numero_declaration_activite' not in requis and nda and not re.fullmatch(r'\d{11}', nda):
        erreurs.append(_erreur_champ('numero_declaration_activite', 'NDA_INVALIDE',
                                     'Le N° de déclaration d’activité doit contenir 11 chiffres'))
    return erreurs


class OrganismeService:
    """Formulaire de première connexion (SCRUM-221) : crée le centre et fait du compte connecté son gestionnaire.
    Log métier : identifiant de l'utilisateur ; réussite (info) : identifiant du centre créé (resultat.id) et rôle
    attribué ; refus (warn) : noms des champs en erreur (erreur.champs), jamais les valeurs saisies ; erreur technique
    (error) : son type ; SIRET déjà inscrit (warn, errorCode SIRET_DEJA_UTILISE) : ce SIRET (erreur.siret). Aucune autre
    donnée saisie n'est journalisée."""

    @log_metier("service", champs=["utilisateur.id", "utilisateur.role", "resultat.id", "erreur.champs", "erreur.siret"])
    def enregistrer(self, utilisateur, donnees):
        if utilisateur.organisme_id is not None:
            raise ErreurMetier('ORGANISME_DEJA_RENSEIGNE', 'Les informations de votre centre sont déjà enregistrées.', 409)
        valeurs = {champ: _texte(donnees, champ) for champ, _ in (*CHAMPS_ORGANISME, *CHAMPS_GESTIONNAIRE)}
        # Espaces ignorés dans les numéros : « 123 456 789 00012 » = « 12345678900012 »
        for champ in ('siret', 'numero_declaration_activite'):
            valeurs[champ] = valeurs[champ].replace(' ', '')
        erreurs = _erreurs_organisme(valeurs)
        # Critère 8 : un seul centre par SIRET (vérifié avec les autres champs : tous les messages d'un coup)
        deja_utilise = not any(e['champ'] == 'siret' for e in erreurs)             and Organisme.objects.filter(siret=valeurs['siret']).exists()
        if deja_utilise:
            erreurs.append(_erreur_champ('siret', SIRET_DEJA_UTILISE,
                                         'Ce centre est déjà inscrit sur Quali-formation. Contactez son gestionnaire.'))
        if erreurs:
            raise DonneesInvalides(erreurs, siret=valeurs['siret'] if deja_utilise else None)  # rien n'est enregistré
        # Le centre et le gestionnaire ensemble : si une étape échoue, rien n'est enregistré
        with transaction.atomic():
            organisme = Organisme.objects.create(**{champ: valeurs[champ] for champ, _ in CHAMPS_ORGANISME})
            utilisateur.prenom, utilisateur.nom = valeurs['prenom'], valeurs['nom']
            utilisateur.role = Utilisateur.Role.GESTIONNAIRE
            utilisateur.organisme = organisme
            utilisateur.save(update_fields=['prenom', 'nom', 'role', 'organisme'])
        return organisme


organisme_service = OrganismeService()
