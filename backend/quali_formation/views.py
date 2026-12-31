from functools import wraps
from pathlib import Path

from django.core.files.uploadhandler import MemoryFileUploadHandler
from django.http import FileResponse, HttpResponse
from django.utils import timezone
from django.utils.http import content_disposition_header
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.negotiation import DefaultContentNegotiation
from rest_framework.response import Response

from quali_formation.amelioration_ia import amelioration_ia_service
from quali_formation.annulation_session import annulation_session_service
from quali_formation.arrivee_apprenant import arrivee_apprenant_service
from quali_formation.avoirs import avoir_service
from quali_formation.brouillon_session import brouillon_session_service
from quali_formation.depot_portail import depot_portail_service
from quali_formation.destinataires_envoi import destinataires_envoi_service
from quali_formation.documents_formation import document_formation_service
from quali_formation.documents_session import document_session_service
from quali_formation.emargement import (
    ecran_formateur_service,
    emargement_service,
    parametres_emargement_service,
    scanner,
)
from quali_formation.emargement_apprenant import (
    adresse_ip,
    fin_de_session,
    nom_cookie,
    ouvrir_laissez_passer,
    presence_service,
)
from quali_formation.emargement_feuille import modification_feuille_service
from quali_formation.emargement_horaires import horaires_feuille_service
from quali_formation.emargement_lien import lien_apprenant_service
from quali_formation.emargement_modele import modele_feuille_service
from quali_formation.emargement_pdf import presences_service
from quali_formation.entreprises import (
    RechercheTropCourte,
    ServiceEntreprisesIndisponible,
    SiretInvalide,
    recherche_entreprises,
)
from quali_formation.envoi_facture import envoi_facture_service
from quali_formation.envois import envoi_service
from quali_formation.envois_automatiques import envoyer_maintenant, renvoyer
from quali_formation.etat_presence import etat_presence_service
from quali_formation.export_comptable import export_comptable_service
from quali_formation.facturation import creation_facture_service, facturation_service
from quali_formation.facture_pdf import facture_service
from quali_formation.formation_ia import TAILLE_MAX as TAILLE_MAX_IA
from quali_formation.formation_ia import formation_ia_service, trop_lourd
from quali_formation.ia.service import service_ia
from quali_formation.logging.log_metier import log_metier
from quali_formation.logging.middleware import DEJA_ECRIT
from quali_formation.models import DossierOpco, Utilisateur
from quali_formation.notifications import notification_service
from quali_formation.paiements import paiement_service
from quali_formation.parametres_emails import (
    centre_du_gestionnaire,
    parametres_emails_service,
)
from quali_formation.parametres_facturation import parametres_facturation_service
from quali_formation.parametres_organisme import parametres_organisme_service
from quali_formation.plan_type import plan_type_service
from quali_formation.programme_ia import programme_ia_service
from quali_formation.questionnaires_session import questionnaires_session_service
from quali_formation.quiz_ia import quiz_ia_service
from quali_formation.reponses import reponse_service
from quali_formation.serializers import (
    AjoutApprenantsSerializer,
    AjouterElementSerializer,
    AjoutFormateursSerializer,
    AnnulationSessionSerializer,
    ApprenantCreationSerializer,
    ApprenantInscritSerializer,
    ApprenantSerializer,
    BrouillonLectureSerializer,
    BrouillonSessionSerializer,
    CreerPlanSerializer,
    DateAPartSerializer,
    DecalerEnvoisSerializer,
    EntrepriseCreationSerializer,
    EntrepriseSerializer,
    EnvoisArriveeSerializer,
    EnvoiSerializer,
    FormateurAffecteSerializer,
    FormateurCreationSerializer,
    FormateurDocumentSerializer,
    FormateurSerializer,
    FormationEcritureSerializer,
    FormationSerializer,
    ItemSerializer,
    LignePlanSortieSerializer,
    PersonneCreationSerializer,
    ProgrammerEnvoiSerializer,
    RechercheSessionsSerializer,
    SessionCreationSerializer,
    SessionModificationSerializer,
    SessionPlanningSerializer,
    SessionSerializer,
    TitreFormateurSerializer,
)
from quali_formation.services import (
    GARDER_SIGNATURE,
    DonneesInvalides,
    ErreurMetier,
    FormationIntrouvable,
    compte_service,
    formation_service,
    formations_visibles,
    formulaire_service,
    item_service,
    modele_service,
    organisme_service,
    session_service,
    variable_service,
)
from quali_formation.signatures import signature_service
from quali_formation.tableau_de_bord import PERIODE_PAR_DEFAUT, tableau_de_bord_service
from quali_formation.tableau_de_bord_actions import actions_a_traiter_service
from quali_formation.tableau_de_bord_qualiopi import conformite_qualiopi_service
from quali_formation.verification_email import verifier as verifier_email
from quali_formation.word_export import DOCX_MIME
from quali_formation.yousign import client_yousign
from quali_formation.yousign import etat as yousign_etat

# SCRUM-242 : modèle Excel à télécharger
XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
# Documents PDF (documents de session, fichiers reçus, feuilles d'émargement et preuves)
PDF_MIME = 'application/pdf'


@api_view(["GET"])
def hello(request):
    return Response("Hello, World!")


# GET /items : liste ; POST /items {nom, description} : création (nom obligatoire).
# Exposé par la passerelle :
# https://gateway.formation-ba-quali-formation.<env>.check-consulting.net/backend/items
@api_view(["GET", "POST"])
def items(request):
    if request.method == "POST":
        serializer = item_service.create_item(request.data)
        return Response(serializer.data, status=status.HTTP_201_CREATED)
    return Response(ItemSerializer(item_service.list_items(), many=True).data)


@api_view(["GET"])
def sante(request):
    """Contrôle de vie : le frontend l'appelle pour savoir si l'API répond."""
    return Response({"statut": "ok"})


def _erreur(e):
    return Response({"code": e.code, "detail": e.message, **e.details}, status=e.statut_http)


def _lire(formation):
    return Response(FormationSerializer(formation).data)


def _formations(utilisateur):
    # Seulement les formations du compte connecté
    return formations_visibles(utilisateur).prefetch_related('sequences__liens_objectifs', 'sessions', 'objectifs')


def _trouver(utilisateur, pk):
    # 404 « Formation introuvable » aussi pour la formation d'un autre compte : on ne dit pas qu'elle existe
    formation = _formations(utilisateur).filter(pk=pk).first()
    if formation is None:
        raise FormationIntrouvable()
    return formation


def _utilisateur_connecte(request):
    # Compte de la session (SCRUM-16) ; None si personne n'est connecté
    return Utilisateur.objects.select_related('organisme').filter(pk=request.session.get(SESSION_UTILISATEUR)).first()


def _non_connecte():
    return Response({'code': 'NON_CONNECTE', 'detail': "Vous n'êtes pas connecté."},
                    status=status.HTTP_401_UNAUTHORIZED)


def _non_renseigne():
    return Response({'code': 'ORGANISME_A_RENSEIGNER', 'detail': 'Renseignez d’abord les informations de votre centre.'},
                    status=status.HTTP_403_FORBIDDEN)


def _connexion_requise(vue):
    """Vue réservée à un compte connecté : 401 NON_CONNECTE sinon ; le compte est passé à la vue après `request`."""
    @wraps(vue)
    def avec_compte(request, *args, **kwargs):
        utilisateur = _utilisateur_connecte(request)
        if utilisateur is None:
            return _non_connecte()
        return vue(request, utilisateur, *args, **kwargs)
    return avec_compte


def _enregistrer(request, utilisateur, formation):
    if utilisateur.organisme_id is None:  # SCRUM-221 : centre pas encore renseigné
        return _non_renseigne()
    entree = FormationEcritureSerializer(data=request.data)
    entree.is_valid(raise_exception=True)
    donnees = dict(entree.validated_data)
    action, forcer, doublon_accepte = donnees.pop('action'), donnees.pop('forcer'), donnees.pop('doublon_accepte')
    journal = [dict(e) for e in donnees.pop('ia_journal')]  # SCRUM-309 : actions de relecture des blocs proposés
    donnees['autres_informations'] = [dict(o) for o in donnees['autres_informations']]
    donnees['sequences'] = [dict(s) for s in donnees['sequences']]
    try:
        formation = formation_service.enregistrer(formation, donnees, action, forcer, doublon_accepte, utilisateur, journal)
    except ErreurMetier as e:
        return _erreur(e)
    return Response(FormationSerializer(_formations(utilisateur).get(pk=formation.pk)).data,
                    status=status.HTTP_201_CREATED if request.method == 'POST' else status.HTTP_200_OK)


# Formations : réservées au compte connecté (401 sinon), qui ne voit et ne modifie que les siennes (404 sinon)

@api_view(["GET", "POST"])
@log_metier("controller", champs=["request.data.action", "resultat.statut"])
@_connexion_requise
def formations(request, utilisateur):
    """GET : les formations du compte, de la plus récente à la plus ancienne (RG29). POST : création."""
    if request.method == 'POST':
        return _enregistrer(request, utilisateur, None)
    return Response(FormationSerializer(_formations(utilisateur), many=True).data)


@api_view(["GET", "PUT", "DELETE"])
@log_metier("controller", champs=["pk", "request.data.action", "resultat.statut"])
@_connexion_requise
def formation(request, utilisateur, pk):
    """GET : la formation ; PUT : modification (200/400/404) ; DELETE : suppression (204, 409 si elle a des sessions)."""
    try:
        f = _trouver(utilisateur, pk)
        if request.method == 'PUT':
            return _enregistrer(request, utilisateur, f)
        if request.method == 'DELETE':
            formation_service.supprimer(f, utilisateur)
            return Response(status=status.HTTP_204_NO_CONTENT)
    except ErreurMetier as e:
        return _erreur(e)
    return _lire(f)


def _action(fonction, methode='POST'):
    """Vue POST (ou PATCH) /api/formations/<id>/<action>/ qui applique une règle et renvoie la formation."""
    @api_view([methode])
    @log_metier("controller", champs=["pk", "resultat.publication"])
    @_connexion_requise
    def vue(request, utilisateur, pk):
        try:
            fonction(_trouver(utilisateur, pk), request, utilisateur)
        except ErreurMetier as e:
            return _erreur(e)
        return _lire(_formations(utilisateur).get(pk=pk))
    return vue


publier = _action(lambda f, request, u: formation_service.publier(f, confirmer=bool(request.data.get('confirmer'))))
retirer_publication = _action(lambda f, request, u: formation_service.retirer_publication(f))
# SCRUM-23 : PATCH /formations/<id>/archiver/ et /restaurer/ (200)
archiver = _action(lambda f, request, u: formation_service.archiver(f, u), 'PATCH')
restaurer = _action(lambda f, request, u: formation_service.restaurer(f, u), 'PATCH')


@api_view(["POST"])
@log_metier("controller", champs=["pk"])
@_connexion_requise
def sessions(request, utilisateur, pk):
    """Ajout d'une session (RG38 : début et fin obligatoires, fin ≥ début)."""
    entree = SessionSerializer(data=request.data)
    try:
        f = _trouver(utilisateur, pk)
        entree.is_valid(raise_exception=True)
        formation_service.ajouter_session(f, **entree.validated_data)
    except ErreurMetier as e:
        return _erreur(e)
    return Response(FormationSerializer(_formations(utilisateur).get(pk=pk)).data, status=status.HTTP_201_CREATED)


# ---- Sessions et planning (SCRUM-25) ----

@api_view(["GET", "POST"])
@log_metier("controller", champs=["request.data.modalite", "request.data.nombre_places", "request.data.apprenants.taille"])
@_connexion_requise
def sessions_planning(request, utilisateur):
    """GET : toutes les sessions, par date de début. POST : création d'une session « Prévue »
    (201 ; 400 si une donnée est invalide, sans formateur ou sans apprenant)."""
    if request.method == 'POST':
        entree = SessionCreationSerializer(data=request.data)
        entree.is_valid(raise_exception=True)
        try:
            session = session_service.creer_session(utilisateur, **entree.validated_data)
        except ErreurMetier as e:
            return _erreur(e)
        session = session_service.lister_sessions(utilisateur).get(pk=session.pk)
        return Response(SessionPlanningSerializer(session).data, status=status.HTTP_201_CREATED)
    # SCRUM-196 : recherche et filtres facultatifs (paramètres vides ignorés) ; sans paramètre, la liste de la SCRUM-167
    criteres = RechercheSessionsSerializer(data={k: v for k, v in request.query_params.items() if v.strip()})
    criteres.is_valid(raise_exception=True)
    sessions = session_service.rechercher_sessions(utilisateur, **criteres.validated_data)
    return Response(SessionPlanningSerializer(sessions, many=True).data)


# ---- Brouillons de session (SCRUM-294) ----

@api_view(["GET", "POST"])
@_connexion_requise
def brouillons_session(request, utilisateur):
    """GET /sessions/brouillons/ -> brouillons du centre ; POST -> nouveau brouillon (201) ; 400 (formation absente,
    PERSONNE_INTROUVABLE), 404 FORMATION_INTROUVABLE."""
    if request.method == 'POST':
        entree = BrouillonSessionSerializer(data=request.data)
        entree.is_valid(raise_exception=True)
        try:
            brouillon = brouillon_session_service.enregistrer(utilisateur, **entree.validated_data)
        except ErreurMetier as e:
            return _erreur(e)
        return Response(BrouillonLectureSerializer(brouillon).data, status=status.HTTP_201_CREATED)
    return Response(BrouillonLectureSerializer(brouillon_session_service.lister(utilisateur), many=True).data)


@api_view(["GET", "PUT", "DELETE"])
@_connexion_requise
def brouillon_session(request, utilisateur, pk):
    """GET /sessions/brouillons/<id>/ -> le brouillon ; PUT -> brouillon remplacé ; DELETE -> supprimé (204) ;
    404 BROUILLON_INTROUVABLE."""
    try:
        if request.method == 'DELETE':
            brouillon_session_service.supprimer(utilisateur, pk)
            return Response(status=status.HTTP_204_NO_CONTENT)
        if request.method == 'PUT':
            entree = BrouillonSessionSerializer(data=request.data)
            entree.is_valid(raise_exception=True)
            brouillon = brouillon_session_service.enregistrer(utilisateur, brouillon_id=pk, **entree.validated_data)
        else:
            brouillon = brouillon_session_service.trouver(utilisateur, pk)
        return Response(BrouillonLectureSerializer(brouillon).data)
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def creer_session_brouillon(request, utilisateur, pk):
    """POST /sessions/brouillons/<id>/creer : « Créer la session » depuis un brouillon, mêmes données et contrôles que
    POST /sessions/ (SCRUM-166) -> la session « Prévue » (201) ; 400, 404 BROUILLON_INTROUVABLE."""
    entree = SessionCreationSerializer(data=request.data)
    entree.is_valid(raise_exception=True)
    try:
        session = brouillon_session_service.creer_session(utilisateur, pk, **entree.validated_data)
    except ErreurMetier as e:
        return _erreur(e)
    session = session_service.lister_sessions(utilisateur).get(pk=session.pk)
    return Response(SessionPlanningSerializer(session).data, status=status.HTTP_201_CREATED)


@api_view(["GET", "PUT"])
@_connexion_requise
def fiche_session(request, utilisateur, pk):
    """SCRUM-168 : GET /sessions/<id>/ -> en-tête de la fiche et nombres des onglets ; 401, 404 SESSION_INTROUVABLE
    (session inexistante ou d'un autre centre).
    SCRUM-36 : PUT /sessions/<id>/ -> modification des informations (mêmes champs que la création) puis la fiche à
    jour ; 400 (champ, dates, PLACES_INSUFFISANTES), 401, 404. SCRUM-294 : `formateurs` et `apprenants` facultatifs
    (listes complètes ; 400 FORMATEUR_REQUIS, APPRENANT_REQUIS, TROP_APPRENANTS) ; la fiche porte alors `arrivees`
    (« Que doit recevoir … ? » des apprenants ajoutés, SCRUM-199)."""
    try:
        if request.method == 'PUT':
            entree = SessionModificationSerializer(data=request.data)
            entree.is_valid(raise_exception=True)
            _, arrivees = session_service.modifier_session(utilisateur, pk, **entree.validated_data)
            return Response({**session_service.fiche_session(utilisateur, pk), 'arrivees': arrivees})
        return Response(session_service.fiche_session(utilisateur, pk))
    except ErreurMetier as e:
        return _erreur(e)


def _inscrits(session, apprenants):
    """SCRUM-179 : réponse de l'onglet Apprenants (nombre de places et apprenants inscrits). SCRUM-288 : n° de dossier
    OPCO de chaque salarié pour cette session ('' s'il n'en a pas)."""
    dossiers = dict(DossierOpco.objects.filter(session=session).values_list('apprenant_id', 'numero'))
    return {'nombre_places': session.nombre_places,
            'apprenants': [{**a, 'dossier_opco': dossiers.get(a['id'], '')}
                           for a in ApprenantInscritSerializer(apprenants, many=True).data]}


@api_view(["GET", "POST"])
@_connexion_requise
def apprenants_session(request, utilisateur, pk):
    """SCRUM-179 : GET /sessions/<id>/apprenants/ -> {nombre_places, apprenants} ; POST {apprenants: [id]} -> 201 avec
    la liste à jour ; 400 TROP_APPRENANTS / PERSONNE_INTROUVABLE, 401, 404 SESSION_INTROUVABLE."""
    try:
        if request.method == 'POST':
            entree = AjoutApprenantsSerializer(data=request.data)
            entree.is_valid(raise_exception=True)
            session, apprenants, arrivees = session_service.ajouter_apprenants(
                utilisateur, pk, entree.validated_data['apprenants'])
            # SCRUM-199 : `arrivees` = ce que propose la fenêtre « Que doit recevoir … ? » pour chaque apprenant ajouté
            return Response({**_inscrits(session, apprenants), 'arrivees': arrivees}, status=status.HTTP_201_CREATED)
        return Response(_inscrits(*session_service.apprenants_session(utilisateur, pk)))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["DELETE"])
@_connexion_requise
def retirer_apprenant_session(request, utilisateur, pk, apprenant):
    """SCRUM-179 : DELETE /sessions/<id>/apprenants/<apprenant_id>/ -> la liste à jour ; 400 DERNIER_APPRENANT, 401,
    404 SESSION_INTROUVABLE / APPRENANT_INTROUVABLE. SCRUM-199 : `retrait` = effets sur les envois à venir."""
    try:
        session, apprenants, effets = session_service.retirer_apprenant(utilisateur, pk, apprenant)
        return Response({**_inscrits(session, apprenants), 'retrait': effets})
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def apercu_retrait_apprenant(request, utilisateur, pk, apprenant):
    """SCRUM-199 : GET /sessions/<id>/apprenants/<a>/retrait -> {envois, supprimes, bloques, recus, entreprise} pour
    le message de confirmation ; 401, 404."""
    try:
        return Response(arrivee_apprenant_service.apercu_retrait(utilisateur, pk, apprenant))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def envois_apprenant_ajoute(request, utilisateur, pk, apprenant):
    """SCRUM-199 : POST /sessions/<id>/apprenants/<a>/envois {envoyer, a_venir} (« Valider » / « Compris ») ->
    {recus, ajoutes} ; 400 DATE_PASSEE / ENVOI_EN_DOUBLE / corps invalide, 401, 404, 409."""
    entree = EnvoisArriveeSerializer(data=request.data)
    entree.is_valid(raise_exception=True)
    try:
        return Response(arrivee_apprenant_service.valider(utilisateur, pk, apprenant, entree.validated_data['envoyer'],
                                                          entree.validated_data['a_venir']))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def apercu_annulation(request, utilisateur, pk):
    """SCRUM-32 : GET /sessions/<id>/annulation -> {annulable, motif, envois, destinataires} ; 401, 404."""
    try:
        return Response(annulation_session_service.apercu(utilisateur, pk))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def annuler_session(request, utilisateur, pk):
    """SCRUM-32 : POST /sessions/<id>/annuler {prevenir, destinataires} -> {annules, email, session} (fiche à jour) ;
    400 AUCUN_DESTINATAIRE / DESTINATAIRE_INCONNU / corps invalide, 401, 404, 409 SESSION_ANNULEE / SESSION_COMMENCEE."""
    entree = AnnulationSessionSerializer(data=request.data)
    entree.is_valid(raise_exception=True)
    try:
        resultat = annulation_session_service.annuler(utilisateur, pk, entree.validated_data['prevenir'],
                                                      entree.validated_data['destinataires'])
        return Response({**resultat, 'session': session_service.fiche_session(utilisateur, pk)})
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def date_a_part(request, utilisateur, pk, apprenant, envoi):
    """SCRUM-199 : POST /sessions/<id>/apprenants/<a>/envois/<envoi>/date {date, heure} (envoi créé à la main) ->
    son envoi à part {id, date, heure} ; 400 DATE_PASSEE / corps invalide, 401, 404, 409."""
    entree = DateAPartSerializer(data=request.data)
    entree.is_valid(raise_exception=True)
    try:
        a_part = arrivee_apprenant_service.date_a_part(utilisateur, pk, apprenant, envoi, entree.validated_data['date'],
                                                       entree.validated_data['heure'])
    except ErreurMetier as e:
        return _erreur(e)
    return Response({'id': a_part.pk, 'date': a_part.date_envoi.isoformat(),
                     'heure': a_part.heure_envoi.strftime('%H:%M')})


@api_view(["POST"])
@_connexion_requise
def envoyer_rappel(request, utilisateur, pk, envoi, destinataire):
    """SCRUM-199 : POST …/envois/<envoi>/destinataires/<d>/envoyer (« Envoyer », rappel « À envoyer vous-même ») ->
    l'envoi ; 400 ENVOI_IMPOSSIBLE, 401, 404, 409 PAS_A_ENVOYER."""
    try:
        return Response(EnvoiSerializer(
            arrivee_apprenant_service.envoyer_rappel(utilisateur, pk, envoi, destinataire)).data)
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def entreprises_session(request, utilisateur, pk):
    """SCRUM-181 : GET /sessions/<id>/entreprises/ -> {entreprises: [{id, raison_sociale, interlocuteur, apprenants}]} ;
    401, 404 SESSION_INTROUVABLE."""
    try:
        return Response({'entreprises': session_service.entreprises_session(utilisateur, pk)})
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET", "POST"])
@_connexion_requise
def envois_session(request, utilisateur, pk):
    """SCRUM-170 : GET /sessions/<id>/envois/ -> {envois} ; POST {elements: [{type, reference}], destinataires:
    [{categorie, id}], date, heure, mode} -> 201 avec l'envoi enregistré ; 400 si une étape est incomplète ou
    ELEMENT_INTROUVABLE / DESTINATAIRE_INTROUVABLE / DESTINATAIRE_SANS_EMAIL (rien n'est enregistré), 401,
    404 SESSION_INTROUVABLE (session d'un autre centre)."""
    try:
        if request.method == 'POST':
            entree = ProgrammerEnvoiSerializer(data=request.data)
            entree.is_valid(raise_exception=True)
            d = entree.validated_data
            envoi = envoi_service.programmer(utilisateur, pk, d['date'], d['heure'], d['mode'], d['elements'],
                                             d['destinataires'])
            return Response(EnvoiSerializer(envoi).data, status=status.HTTP_201_CREATED)
        return Response({'envois': EnvoiSerializer(envoi_service.lister(utilisateur, pk), many=True).data})
    except ErreurMetier as e:
        return _erreur(e)

@api_view(["GET", "POST"])
@_connexion_requise
def plan_session(request, utilisateur, pk):
    """SCRUM-202 : GET /sessions/<id>/plan/ -> {formation, lignes} du plan type avec leur date calculée ; POST {lignes:
    [{code, date, heure, element?}]} -> 201 {envois} créés ; 400 PLAN_VIDE / LIGNE_INCONNUE / DATE_PASSEE /
    ELEMENT_INCOMPATIBLE / ELEMENT_INTROUVABLE (rien n'est créé), 401, 404 SESSION_INTROUVABLE, 409 PLAN_DEJA_CREE."""
    try:
        if request.method == 'POST':
            entree = CreerPlanSerializer(data=request.data)
            entree.is_valid(raise_exception=True)
            envois = plan_type_service.creer(utilisateur, pk, entree.validated_data['lignes'])
            return Response({'envois': EnvoiSerializer(envois, many=True).data}, status=status.HTTP_201_CREATED)
        session, lignes = plan_type_service.proposer(utilisateur, pk)
        return Response({'formation': session.formation.intitule,
                         'lignes': LignePlanSortieSerializer(lignes, many=True).data})
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def decaler_envois(request, utilisateur, pk):
    """SCRUM-198 : POST /sessions/<id>/envois/decaler {envois: [{id, date, heure}]} -> {envois} de la session ; 400
    DATE_PASSEE / ENVOI_EN_DOUBLE (rien n'est modifié), 401, 404 SESSION_INTROUVABLE / ENVOI_INTROUVABLE, 409
    ENVOI_DEJA_PARTI."""
    try:
        entree = DecalerEnvoisSerializer(data=request.data)
        entree.is_valid(raise_exception=True)
        envois = plan_type_service.decaler(utilisateur, pk, entree.validated_data['envois'])
        return Response({'envois': EnvoiSerializer(envois, many=True).data})
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def element_a_ajouter(request, utilisateur, pk, envoi):
    """SCRUM-202 : POST /sessions/<id>/envois/<envoi>/element {type, reference, date?, heure?} -> l'envoi complété ;
    400 DATE_PASSEE (nouvelle date obligatoire) / ELEMENT_INCOMPATIBLE / ELEMENT_INTROUVABLE, 401, 404, 409
    ENVOI_COMPLET / ENVOI_DEJA_PARTI."""
    try:
        entree = AjouterElementSerializer(data=request.data)
        entree.is_valid(raise_exception=True)
        d = entree.validated_data
        complete = plan_type_service.ajouter_element(utilisateur, pk, envoi, d, d.get('date'), d.get('heure'))
        return Response(EnvoiSerializer(complete).data)
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["PUT", "DELETE"])
@_connexion_requise
def envoi_session(request, utilisateur, pk, envoi):
    """SCRUM-173 : PUT /sessions/<id>/envois/<envoi>/ (même corps que POST) -> l'envoi modifié ; DELETE -> 204. 400 si
    une étape est incomplète ou ELEMENT_INTROUVABLE / DESTINATAIRE_INTROUVABLE / DESTINATAIRE_SANS_EMAIL (rien n'est
    modifié), 401, 404 SESSION_INTROUVABLE (autre centre) / ENVOI_INTROUVABLE."""
    try:
        if request.method == 'DELETE':
            envoi_service.supprimer(utilisateur, pk, envoi)
            return Response(status=status.HTTP_204_NO_CONTENT)
        entree = ProgrammerEnvoiSerializer(data=request.data)
        entree.is_valid(raise_exception=True)
        d = entree.validated_data
        modifie = envoi_service.modifier(utilisateur, pk, envoi, d['date'], d['heure'], d['mode'], d['elements'],
                                         d['destinataires'])
        return Response(EnvoiSerializer(modifie).data)
    except ErreurMetier as e:
        return _erreur(e)

@api_view(["POST"])
@_connexion_requise
def envoyer_envoi(request, utilisateur, pk, envoi):
    """SCRUM-176 : POST /sessions/<id>/envois/<envoi>/envoyer -> l'envoi après son départ (statut ENVOYE, ou NON_ENVOYE
    et sa raison) ; 400 DOCUMENT_FORMATEUR / CONVENTION_PARTICULIER / CONTRAT_ENTREPRISE (rien ne part), 401, 404
    SESSION_INTROUVABLE (autre centre) / ENVOI_INTROUVABLE, 409 ENVOI_DEJA_PARTI."""
    try:
        return Response(EnvoiSerializer(envoyer_maintenant(utilisateur, pk, envoi)).data)
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def verification_email(request, utilisateur):
    """Complément SCRUM-208 : POST /emails/verification {email} -> {erreur, suggestion} : vérification du domaine en
    quittant le champ d'une fiche (rien n'est enregistré, aucun e-mail envoyé) ; 401."""
    return Response(verifier_email(request.data.get('email')))


@api_view(["GET"])
@_connexion_requise
def notifications(request, utilisateur):
    """SCRUM-203 : GET /notifications/ -> {non_lues, notifications: [{id, texte, date, lue, session}]} : les 20
    dernières notifications du compte connecté, récentes d'abord ; 401."""
    return Response(notification_service.lister(utilisateur))


@api_view(["POST"])
@_connexion_requise
def notification_lue(request, utilisateur, pk):
    """SCRUM-203 : POST /notifications/<id>/lue -> 204 ; 401, 404 NOTIFICATION_INTROUVABLE (autre utilisateur)."""
    try:
        notification_service.marquer_lue(utilisateur, pk)
    except ErreurMetier as e:
        return _erreur(e)
    return Response(status=status.HTTP_204_NO_CONTENT)


@api_view(["GET"])
@_connexion_requise
def indicateurs_tableau_de_bord(request, utilisateur):
    """SCRUM-281 : GET /tableau-de-bord/indicateurs?periode=mois|dernier|trois|annee (ce mois-ci par défaut) ->
    {periode, du, au, provisoire, remplissage: {valeur, precedente, provisoire, aucune_donnee}, presence: {…}} : taux
    des sessions du centre du compte ; 400 PERIODE_INVALIDE, 401."""
    try:
        return Response(tableau_de_bord_service.indicateurs(
            utilisateur, request.query_params.get('periode') or PERIODE_PAR_DEFAUT))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def graphique_chiffre_affaires(request, utilisateur):
    """SCRUM-300 : GET /tableau-de-bord/graphique-chiffre-affaires -> [{mois, libelle, realise, prevu}] : chiffre
    d'affaires HT des 6 derniers mois du centre du compte ; 401."""
    return Response(tableau_de_bord_service.graphique_chiffre_affaires(utilisateur))


@api_view(["GET"])
@_connexion_requise
def actions_tableau_de_bord(request, utilisateur):
    """SCRUM-282 : GET /tableau-de-bord/actions -> {total, categories: [{code, nombre, elements: [{session, nom, detail,
    onglet, lien}]}]} : actions à traiter aujourd'hui dans les sessions du centre du compte (sans période) ; 401."""
    return Response(actions_a_traiter_service.actions(utilisateur))


@api_view(["GET"])
@_connexion_requise
def qualiopi_tableau_de_bord(request, utilisateur):
    """SCRUM-283 : GET /tableau-de-bord/qualiopi -> {valides, a_completer, total, taux, etiquette, formations_incompletes,
    indicateurs: [{numero, critere, libelle, valide, preuve}]} : conformité Qualiopi du centre du compte (sans période) ;
    401."""
    return Response(conformite_qualiopi_service.conformite(utilisateur))


@api_view(["PUT"])
@_connexion_requise
def corriger_adresse(request, utilisateur, pk, envoi, destinataire):
    """SCRUM-208 : PUT …/destinataires/<d>/email {email} -> {id, email} ; 400 EMAIL_INVALIDE, 401, 404, 409
    PAS_EN_ECHEC."""
    try:
        return Response(destinataires_envoi_service.corriger_adresse(utilisateur, pk, envoi, destinataire,
                                                                     request.data.get('email')))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def renvoyer_envoi(request, utilisateur, pk, envoi):
    """SCRUM-208 : POST …/envois/<envoi>/renvoyer -> l'envoi (destinataires en échec renvoyés) ; 400 RENVOI_IMPOSSIBLE,
    401, 404, 409 AUCUN_ECHEC."""
    try:
        return Response(EnvoiSerializer(renvoyer(utilisateur, pk, envoi)).data)
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def reponse_questionnaire_session(request, utilisateur, pk, reponse):
    """SCRUM-172 : GET /sessions/<id>/questionnaires/<réponse>/ -> questionnaire tel que vu et réponses, en lecture
    seule ; 401, 404 SESSION_INTROUVABLE / REPONSE_INTROUVABLE."""
    try:
        return Response(questionnaires_session_service.reponse(utilisateur, pk, reponse))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def destinataires_envoi(request, utilisateur, pk, envoi):
    """SCRUM-174 : GET /sessions/<id>/envois/<envoi>/destinataires/ -> {envoi, destinataires} en lecture seule ; 401,
    404 SESSION_INTROUVABLE (autre centre) / ENVOI_INTROUVABLE."""
    try:
        return Response(destinataires_envoi_service.lister(utilisateur, pk, envoi))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def document_recu(request, utilisateur, pk, envoi, destinataire, numero):
    """SCRUM-174 : GET …/destinataires/<d>/documents/<n°> -> le fichier exact reçu (PDF à son nom ou fichier importé,
    affiché pour un PDF ou une image, téléchargé pour un Word) ; 401, 404."""
    return _fichier(destinataires_envoi_service.document, utilisateur, pk, envoi, destinataire, numero)


@api_view(["GET"])
@_connexion_requise
def element_envoi(request, utilisateur, pk, envoi, numero):
    """SCRUM-207 : GET /sessions/<id>/envois/<envoi>/elements/<n°>/ -> {type, nom, contenu, importe, variables} en
    lecture seule ; 401, 404 SESSION_INTROUVABLE (autre centre) / ENVOI_INTROUVABLE / ELEMENT_INTROUVABLE."""
    try:
        return Response(envoi_service.element(utilisateur, pk, envoi, numero))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def element_envoi_word(request, utilisateur, pk, envoi, numero):
    """SCRUM-207 : GET /sessions/<id>/envois/<envoi>/elements/<n°>/export.docx -> le document en Word ; 401, 404."""
    try:
        return fichier_word_reponse(envoi_service.element_word(utilisateur, pk, envoi, numero))
    except ErreurMetier as e:
        return _erreur(e)

def _fichier_json(f):
    return {'id': f.pk, 'nom': f.nom, 'format': f.format, 'taille': f.taille}


@api_view(["GET", "POST"])
@_connexion_requise
def fichiers_envoi(request, utilisateur, pk):
    """SCRUM-205 : POST /sessions/<id>/envois/fichiers/ (multipart, champ « fichier ») -> 201 {id, nom, format, taille} ;
    400 FORMAT_INVALIDE / FICHIER_TROP_VOLUMINEUX / FICHIER_REQUIS, 401, 404 SESSION_INTROUVABLE (autre centre).
    SCRUM-284 : GET -> {fichiers: [{id, nom, format, taille, date_import}]}, documents déjà importés par le centre."""
    try:
        if request.method == 'GET':
            fichiers = envoi_service.fichiers_importes(utilisateur, pk)
            return Response({'fichiers': [{**_fichier_json(f), 'date_import': timezone.localtime(f.date_import).date()}
                                          for f in fichiers]})
        f = envoi_service.importer_fichier(utilisateur, pk, request.FILES.get('fichier'))
    except ErreurMetier as e:
        return _erreur(e)
    return Response(_fichier_json(f), status=status.HTTP_201_CREATED)


@api_view(["POST"])
@_connexion_requise
def copie_fichier_envoi(request, utilisateur, pk, fichier):
    """SCRUM-284 : POST /sessions/<id>/envois/fichiers/<fichier>/copie -> 201 {id, nom, format, taille} : copie d'un
    document importé, à ajouter à un nouvel envoi ; 401, 404 SESSION_INTROUVABLE / ELEMENT_INTROUVABLE."""
    try:
        f = envoi_service.copier_fichier(utilisateur, pk, fichier)
    except ErreurMetier as e:
        return _erreur(e)
    return Response(_fichier_json(f), status=status.HTTP_201_CREATED)


@api_view(["GET"])
@_connexion_requise
def element_envoi_fichier(request, utilisateur, pk, envoi, numero):
    """SCRUM-205 : GET /sessions/<id>/envois/<envoi>/elements/<n°>/fichier -> le fichier importé tel quel (affiché pour
    un PDF ou une image, téléchargé pour un Word) ; 401, 404."""
    return _fichier(envoi_service.element_fichier, utilisateur, pk, envoi, numero)


def _fichier(lire, *args):
    """Réponse d'un fichier (contenu, type MIME, nom) rendu par `lire(*args)` : affiché pour un PDF ou une image,
    téléchargé sinon ; erreur métier -> son code HTTP."""
    try:
        contenu, type_mime, nom = lire(*args)
    except ErreurMetier as e:
        return _erreur(e)
    reponse = HttpResponse(contenu, content_type=type_mime)
    a_telecharger = not type_mime.startswith((PDF_MIME, 'image/'))
    reponse['Content-Disposition'] = content_disposition_header(a_telecharger, nom)
    return reponse


def _formateurs_affectes(formateurs):
    """SCRUM-180 : réponse de l'onglet Formateurs."""
    return {'formateurs': FormateurAffecteSerializer(formateurs, many=True).data}


@api_view(["GET", "POST"])
@_connexion_requise
def formateurs_session(request, utilisateur, pk):
    """SCRUM-180 : GET /sessions/<id>/formateurs/ -> {formateurs} ; POST {formateurs: [id]} -> 201 avec la liste à
    jour ; 400 PERSONNE_INTROUVABLE, 401, 404 SESSION_INTROUVABLE."""
    try:
        if request.method == 'POST':
            entree = AjoutFormateursSerializer(data=request.data)
            entree.is_valid(raise_exception=True)
            formateurs = session_service.ajouter_formateurs(utilisateur, pk, entree.validated_data['formateurs'])
            return Response(_formateurs_affectes(formateurs), status=status.HTTP_201_CREATED)
        return Response(_formateurs_affectes(session_service.formateurs_session(utilisateur, pk)))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["DELETE"])
@_connexion_requise
def retirer_formateur_session(request, utilisateur, pk, formateur):
    """SCRUM-180 : DELETE /sessions/<id>/formateurs/<formateur_id>/ -> la liste à jour ; 400 DERNIER_FORMATEUR, 401,
    404 SESSION_INTROUVABLE / FORMATEUR_INTROUVABLE."""
    try:
        return Response(_formateurs_affectes(session_service.retirer_formateur(utilisateur, pk, formateur)))
    except ErreurMetier as e:
        return _erreur(e)


def _personnes(request, utilisateur, lister, creer, serializer, creation=PersonneCreationSerializer, **filtres):
    """GET : les personnes du centre (SCRUM-221). POST : création dans le centre ; 201, 400 si un champ manque
    ou si l'e-mail est invalide, 403 ORGANISME_A_RENSEIGNER si le centre n'est pas encore renseigné."""
    if request.method == 'POST':
        entree = creation(data=request.data)
        entree.is_valid(raise_exception=True)
        try:
            personne = creer(utilisateur, **entree.validated_data)
        except ErreurMetier as e:
            return _erreur(e)
        return Response(serializer(personne).data, status=status.HTTP_201_CREATED)
    return Response(serializer(lister(utilisateur, **filtres), many=True).data)


@api_view(["GET", "POST"])
@log_metier("controller", champs=["resultat.id"])
@_connexion_requise
def formateurs(request, utilisateur):
    """Formateurs du centre (création : SCRUM-26 ; liste, recherche ?recherche=, statut et NDA : SCRUM-119) ;
    401 NON_CONNECTE."""
    filtres = {'recherche': request.query_params.get('recherche', '')} if request.method == 'GET' else {}
    return _personnes(request, utilisateur, session_service.lister_formateurs, session_service.creer_formateur,
                      FormateurSerializer, FormateurCreationSerializer, **filtres)


@api_view(["PATCH"])
@_connexion_requise
def formateur(request, utilisateur, pk):
    """SCRUM-298 (RG4, RG9) : PATCH /formateurs/<id>/ {specialites} -> 200 le formateur ; les autres clés sont
    ignorées ; 400 titre vide ou trop long, 401, 404 FORMATEUR_INTROUVABLE (absent ou d'un autre centre)."""
    entree = TitreFormateurSerializer(data=request.data)
    entree.is_valid(raise_exception=True)
    try:
        formateur_modifie = session_service.modifier_titre_formateur(utilisateur, pk, entree.validated_data['specialites'])
    except ErreurMetier as e:
        return _erreur(e)
    return Response(FormateurSerializer(formateur_modifie).data)


@api_view(["POST"])
@_connexion_requise
def formateur_documents(request, utilisateur, pk):
    """SCRUM-119 : POST /formateurs/<id>/documents/ (multipart : « fichier » et « type » CV ou DIPLOME), un fichier par
    appel -> 201 le document enregistré (sans son contenu) ; 400 (format, taille, nombre), 401, 404. Pas de log
    métier pour l'instant (à décider par la BA)."""
    try:
        document = session_service.ajouter_document(utilisateur, pk, request.data.get('type', ''),
                                                    request.FILES.get('fichier'))
    except ErreurMetier as e:
        return _erreur(e)
    return Response(FormateurDocumentSerializer(document).data, status=status.HTTP_201_CREATED)


@api_view(["GET", "POST"])
@log_metier("controller", champs=["resultat.id"])
@_connexion_requise
def apprenants(request, utilisateur):
    """Apprenants du centre (création : SCRUM-27 ; liste, recherche ?recherche=, téléphone, statut, entreprise et
    poste : SCRUM-112) ; 401 NON_CONNECTE."""
    filtres = {'recherche': request.query_params.get('recherche', '')} if request.method == 'GET' else {}
    return _personnes(request, utilisateur, session_service.lister_apprenants, session_service.creer_apprenant,
                      ApprenantSerializer, ApprenantCreationSerializer, **filtres)


@api_view(["GET", "POST"])
@_connexion_requise
def entreprises(request, utilisateur):
    """Entreprises clientes du centre (SCRUM-112 : liste « Entreprise » de « Nouvel apprenant » ; SCRUM-120 : onglet
    Entreprises clientes, recherche ?recherche=, nombre de salariés) ; 401 NON_CONNECTE.
    POST (SCRUM-113) : création ; 201, 400 champ manquant ou format invalide, 409 SIRET_DEJA_ENREGISTRE (ce centre)."""
    if request.method == 'POST':
        entree = EntrepriseCreationSerializer(data=request.data)
        entree.is_valid(raise_exception=True)
        try:
            entreprise = session_service.creer_entreprise(utilisateur, **entree.validated_data)
        except ErreurMetier as e:
            return _erreur(e)
        return Response(EntrepriseSerializer(entreprise).data, status=status.HTTP_201_CREATED)
    entreprises = session_service.lister_entreprises(utilisateur, request.query_params.get('recherche', ''))
    return Response(EntrepriseSerializer(entreprises, many=True).data)


@api_view(["GET"])
@_connexion_requise
def annuaire_entreprises(request, utilisateur):
    """SCRUM-113 : GET /annuaire-entreprises/?recherche= → jusqu'à 10 établissements de l'annuaire officiel (raison
    sociale, SIRET, forme juridique, code NAF, adresse, code postal, ville) ; [] si rien n'est trouvé. 400
    RECHERCHE_TROP_COURTE (moins de 3 caractères) ; 503 SERVICE_INDISPONIBLE ; 401. Log métier écrit par le service."""
    try:
        resultat = recherche_entreprises.chercher(request.query_params.get('recherche', ''), utilisateur)
    except RechercheTropCourte:
        return Response({'code': 'RECHERCHE_TROP_COURTE', 'detail': 'Saisissez au moins 3 caractères.'},
                        status=status.HTTP_400_BAD_REQUEST)
    except ServiceEntreprisesIndisponible:
        setattr(request._request, DEJA_ECRIT, True)  # panne déjà journalisée par le service
        return Response({'code': 'SERVICE_INDISPONIBLE', 'detail': 'La recherche d’entreprises ne répond pas.'},
                        status=status.HTTP_503_SERVICE_UNAVAILABLE)
    return Response(resultat['etablissements'])


# ---- Informations du centre à la première connexion (SCRUM-221) ----

@api_view(["POST"])
@log_metier("controller", champs=["resultat.id"])
@_connexion_requise
def organisme(request, utilisateur):
    """POST /organisme/ {siret, raison_sociale, adresse, prenom, nom, …} : crée le centre et fait du compte connecté
    son gestionnaire, en une seule opération. 201 : le compte connecté (comme GET /auth/moi) ; 400 champs invalides
    (liste « erreurs ») ; 401 NON_CONNECTE ; 409 ORGANISME_DEJA_RENSEIGNE."""
    try:
        organisme_service.enregistrer(utilisateur, request.data)
    except DonneesInvalides as e:
        return _formulaire_invalide(e)
    except ErreurMetier as e:
        return _erreur(e)
    return Response(_donnees_compte(utilisateur), status=status.HTTP_201_CREATED)



@api_view(["GET"])
@_connexion_requise
def entreprise(request, utilisateur, siret):
    """GET /entreprises/<siret>/ : raison sociale et adresse d'un établissement, d'après l'API publique Recherche
    d'entreprises. Service partagé (SCRUM-221, SCRUM-113) ; log métier écrit par le service (entreprises.py).
    200 {siret, raison_sociale, adresse} ; 400 SIRET_INVALIDE ; 404 ENTREPRISE_INTROUVABLE ; 503 SERVICE_INDISPONIBLE ;
    401 NON_CONNECTE."""
    try:
        resultat = recherche_entreprises.rechercher(siret, utilisateur)
    except SiretInvalide:
        return Response({'code': 'SIRET_INVALIDE', 'detail': 'Le SIRET doit contenir 14 chiffres'},
                        status=status.HTTP_400_BAD_REQUEST)
    except ServiceEntreprisesIndisponible:
        # Panne déjà journalisée par le service (avec son code) : pas de deuxième ligne d'erreur (middleware.py)
        setattr(request._request, DEJA_ECRIT, True)
        return Response({'code': 'SERVICE_INDISPONIBLE', 'detail': 'La recherche d’entreprises ne répond pas.'},
                        status=status.HTTP_503_SERVICE_UNAVAILABLE)
    if resultat['entreprise'] is None:
        return Response({'code': 'ENTREPRISE_INTROUVABLE', 'detail': 'Aucune entreprise trouvée pour ce SIRET.'},
                        status=status.HTTP_404_NOT_FOUND)
    return Response(resultat['entreprise'])

# ---- Modèles (épic SCRUM-125) ----

@api_view(["GET"])
@_connexion_requise
def bibliotheque(request, utilisateur):
    """SCRUM-234 : GET /bibliotheque/ -> {formations: [{id, intitule}]} : formations de l'organisme, hors archivées,
    qui ont au moins un élément propre, par ordre alphabétique ; 401. Simple lecture : pas de log métier."""
    return Response(modele_service.bibliotheque(utilisateur))


@api_view(["GET", "POST"])
@_connexion_requise
def formulaires(request, utilisateur):
    """Questionnaires et quiz de l'organisme : /formulaires/
    - GET (SCRUM-235) ?type=QUESTIONNAIRE|QUIZ -> {formulaires: [{id, code_origine, type, nom, statut, contenu, date_maj,
      nom_fichier_importe, variables}]} ; 400 TYPE_INVALIDE, 401. Simple lecture : pas de log métier.
    - POST (SCRUM-238) {type, nom, contenu: {introduction, sections}, parametres? (quiz, SCRUM-239)} -> 201 la page
      du formulaire créé (« Créé par
      vous ») ; 400 TYPE_INVALIDE, FORMULAIRE_INVALIDE (message RG51), CONTENU_INVALIDE ; 401. Journalisé par le service."""
    try:
        if request.method == 'POST':
            cree = formulaire_service.creer(utilisateur, request.data.get('type', ''), request.data.get('nom'),
                                            request.data.get('contenu'), request.data.get('parametres'),
                                            request.data.get('nom_fichier_importe'))
            return Response(cree, status=status.HTTP_201_CREATED)
        return Response(formulaire_service.lister(utilisateur, request.query_params.get('type', '')))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET", "PUT", "DELETE"])
@_connexion_requise
def formulaire(request, utilisateur, identifiant):
    """Un questionnaire ou un quiz : /formulaires/<id>/ (<id> : « origine-CODE » ou identifiant)
    - GET (SCRUM-236) : la page du formulaire (nombre_questions, parametres en plus des champs de la liste) ; 401, 404.
    - PUT (SCRUM-237) {nom?, contenu: {introduction, sections}, parametres? (quiz, SCRUM-239)} : la page enregistrée ;
      400 FORMULAIRE_INVALIDE (message RG51 / RG57 et numéro de la question), CONTENU_INVALIDE, TITRE_NON_MODIFIABLE ;
      401, 404. Journalisé par le service."""
    try:
        if request.method == 'DELETE':  # SCRUM-243 (RG77) : 204 ; 403, 404, 409 (journalisé par le service)
            formulaire_service.supprimer(utilisateur, identifiant)
            return Response(status=status.HTTP_204_NO_CONTENT)
        if request.method == 'PUT':
            return Response(formulaire_service.enregistrer(utilisateur, identifiant, request.data.get('nom'),
                                                           request.data.get('contenu'), request.data.get('parametres'),
                                                           request.data.get('nom_fichier_importe')))
        return Response(formulaire_service.obtenir(utilisateur, identifiant))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def importer_formulaire(request, utilisateur):
    """SCRUM-242 : POST /formulaires/import (multipart : fichier, type) -> {titre, introduction, sections,
    nombre_questions, nom_fichier} : le formulaire détecté, rien n'est enregistré (RG72) ; 400 FORMAT_INVALIDE /
    FICHIER_TROP_VOLUMINEUX / FICHIER_ILLISIBLE / AUCUNE_QUESTION / TYPE_INVALIDE, 401. Journalisé par le service
    (sans le nom du fichier)."""
    fichier = request.FILES.get('fichier')
    nom = fichier.name if fichier is not None else ''
    taille = fichier.size if fichier is not None else 0
    try:
        resultat = formulaire_service.importer(utilisateur, request.data.get('type', ''), fichier,
                                               Path(nom).suffix.lower(), taille)
    except ErreurMetier as e:
        return _erreur(e)
    return Response({**resultat, 'nom_fichier': nom[:255]})


@api_view(["GET"])
@_connexion_requise
def modele_import_formulaire(request, utilisateur):
    """SCRUM-242 (RG71) : GET /formulaires/modele-import?type=QUESTIONNAIRE|QUIZ -> le modèle Excel ; 400, 401.
    Simple téléchargement : pas de log métier."""
    try:
        chemin, nom = formulaire_service.modele_import(request.query_params.get('type', ''))
    except ErreurMetier as e:
        return _erreur(e)
    return FileResponse(chemin.open('rb'), as_attachment=True, filename=nom, content_type=XLSX_MIME)


@api_view(["GET"])
@_connexion_requise
def formulaire_formations(request, utilisateur, identifiant):
    """SCRUM-240 : GET /formulaires/<id>/formations -> {disponibles, deja_crees} pour la fenêtre « Dupliquer » ; 401,
    404. Simple lecture : pas de log métier."""
    try:
        return Response(formulaire_service.formations_pour_duplication(utilisateur, identifiant))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def formulaires_formation(request, utilisateur, pk):
    """SCRUM-240 : GET /formations/<id>/formulaires/ -> {formation, formulaires} (copies propres à la formation, avec
    `different`) ; 401, 404. Simple lecture : pas de log métier."""
    try:
        return Response(formulaire_service.formulaires_de_la_formation(utilisateur, pk))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def copie_formulaire_formation(request, utilisateur, pk, identifiant):
    """SCRUM-240 : POST /formations/<id>/formulaires/<id_formulaire>/ {contenu, parametres?} -> 201 la copie ; 400
    FORMATION_ARCHIVEE, FORMULAIRE_INVALIDE, CONTENU_INVALIDE ; 401, 404, 409 COPIE_FORMATION_EXISTANTE.
    Journalisé par le service."""
    try:
        copie = formulaire_service.creer_copie(utilisateur, pk, identifiant, request.data.get('contenu'),
                                               request.data.get('parametres'))
        return Response(copie, status=status.HTTP_201_CREATED)
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def reinitialiser_copie_formulaire(request, utilisateur, pk, identifiant):
    """SCRUM-240 : POST /formations/<id>/formulaires/<id_formulaire>/reinitialiser -> la copie, dont le contenu est
    celui du formulaire de la Bibliothèque actuel (RG61) ; 401, 404. Journalisé par le service."""
    try:
        return Response(formulaire_service.reinitialiser_copie(utilisateur, pk, identifiant))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def reinitialiser_formulaire(request, utilisateur, identifiant):
    """SCRUM-241 : POST /formulaires/<id>/reinitialiser -> la page du questionnaire redevenu le modèle d'origine
    (RG62) ; 401, 404. Journalisé par le service."""
    try:
        return Response(formulaire_service.reinitialiser(utilisateur, identifiant))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def formulaire_origine(request, utilisateur, identifiant):
    """SCRUM-236 : GET /formulaires/<id>/origine -> le questionnaire fourni, en lecture seule ; 401, 404."""
    try:
        return Response(formulaire_service.origine(utilisateur, identifiant))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def modeles(request, utilisateur):
    """SCRUM-211/212 : GET /modeles/ -> {modeles: les 4 modèles génériques du compte (type, nom, statut, contenu,
    date_maj, variables)} ; 401. Simple lecture : pas de log métier."""
    return Response(modele_service.lister(utilisateur))


@api_view(["GET", "PUT"])
def modele(request, type_modele):
    """GET : ouvrir un modèle (SCRUM-211) ; PUT : l'enregistrer depuis l'éditeur (SCRUM-213)."""
    if request.method == 'PUT':
        return _modifier_modele(request, type_modele=type_modele)
    return _ouvrir_modele(request, type_modele=type_modele)


@log_metier("controller", champs=["type_modele", "resultat.statut"])
@_connexion_requise
def _ouvrir_modele(request, utilisateur, type_modele):
    """GET /modeles/<type> -> le modèle du compte et les libellés de ses variables ; 401, 404."""
    try:
        return Response(modele_service.obtenir(utilisateur, type_modele))
    except ErreurMetier as e:
        return _erreur(e)


@_connexion_requise
def _modifier_modele(request, utilisateur, type_modele):
    """PUT /modeles/<type> {contenu, signature?} -> le modèle enregistré (PERSONNALISE) et
    formations_avec_leur_modele (SCRUM-244 RG25 : intitulés triés) ; 400 CONTENU_INVALIDE, 401, 404. Journalisé par le
    service (jamais le contenu). SCRUM-249 : `signature` (null = retirée ; absente = inchangée) ; 400
    DOCUMENT_NON_SIGNABLE, SIGNATURE_SANS_SIGNATAIRE, SIGNATURE_INVALIDE."""
    donnees = request.data if isinstance(request.data, dict) else {}
    try:
        return Response(modele_service.modifier(utilisateur, type_modele, donnees.get('contenu'),
                                                donnees.get('nom_fichier_importe'),
                                                donnees.get('signature', GARDER_SIGNATURE)))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def importer_modele(request, utilisateur, type_modele):
    """SCRUM-215 : POST /modeles/<type>/import (multipart, champ « fichier ») -> {contenu, nom_fichier} : le .docx
    converti pour l'éditeur, rien n'est enregistré (RG8) ; 400 FORMAT_INVALIDE / FICHIER_TROP_VOLUMINEUX /
    FICHIER_ILLISIBLE, 401, 404. Journalisé par le service (sans le nom du fichier)."""
    fichier = request.FILES.get('fichier')
    nom = fichier.name if fichier is not None else ''
    taille = fichier.size if fichier is not None else 0
    try:
        resultat = modele_service.importer_word(utilisateur, type_modele, fichier, Path(nom).suffix.lower(), taille)
    except ErreurMetier as e:
        return _erreur(e)
    return Response({**resultat, 'nom_fichier': nom[:255]})


def fichier_word_reponse(resultat):
    """Le .docx à télécharger ; nom avec accents gardés (filename* en UTF-8). Réutilisable (SCRUM-219)."""
    reponse = HttpResponse(resultat['fichier'], content_type=DOCX_MIME)
    reponse['Content-Disposition'] = content_disposition_header(True, resultat['nom_fichier'])
    return reponse


@api_view(["GET"])
@_connexion_requise
def exporter_modele(request, utilisateur, type_modele):
    """SCRUM-216 : GET /modeles/<type>/export.docx -> « Modèle - <nom>.docx » ; 401, 404. Pas de log métier,
    sauf une ligne ERROR si le fichier n'a pas pu être créé (service)."""
    try:
        return fichier_word_reponse(modele_service.exporter_word(utilisateur, type_modele))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def modele_origine(request, utilisateur, type_modele):
    """SCRUM-217 : GET /modeles/<type>/origine -> le modèle d'origine en lecture seule (contenu, variables) ;
    401, 404. Simple lecture : pas de log métier."""
    try:
        return Response(modele_service.origine(type_modele))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def retablir_modele(request, utilisateur, type_modele):
    """SCRUM-217 : POST /modeles/<type>/reinitialiser -> le modèle rétabli (statut ORIGINE) ; 401, 404.
    Journalisé par le service (« Modèle générique rétabli »)."""
    try:
        return Response(modele_service.retablir(utilisateur, type_modele))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def formations_pour_duplication(request, utilisateur, type_modele):
    """SCRUM-218 : GET /modeles/<type>/formations -> {disponibles, deja_crees} : [{id, intitule}] des formations
    de l'organisme (hors archivées), avec ou sans modèle pour ce document ; 401, 404. Simple lecture : pas de log."""
    try:
        return Response(modele_service.formations_pour_duplication(utilisateur, type_modele))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def dossier_formation(request, utilisateur, pk):
    """SCRUM-219 : GET /formations/<id>/modeles/ -> {formation, modeles} (SCRUM-247 : seulement ses modèles) ; 401, 404.
    Simple lecture : pas de log métier."""
    try:
        return Response(modele_service.dossier_formation(utilisateur, pk))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET", "POST", "PUT"])
@_connexion_requise
def modele_formation(request, utilisateur, pk, type_modele):
    """Un modèle de la formation : /formations/<id>/modeles/<type>/
    - GET (SCRUM-219) : le modèle pour l'éditeur ; 401, 404.
    - POST (SCRUM-218) {contenu, nom_fichier_importe?, signature?} : 201 le modèle créé ; 400 CONTENU_INVALIDE /
      FORMATION_ARCHIVEE, 401, 404, 409 MODELE_FORMATION_EXISTANT.
    - PUT (SCRUM-219) {contenu, nom_fichier_importe?, signature?} : 200 le modèle enregistré ; 400, 401, 404.
    `signature` (signature des modèles de la formation) : null = sans signature ; absente = inchangée (PUT) ou celle
    du document type (POST) ; 400 DOCUMENT_NON_SIGNABLE, SIGNATURE_SANS_SIGNATAIRE, SIGNATURE_INVALIDE.
    Créations, modifications et suppressions journalisées par le service (jamais le contenu)."""
    donnees = request.data if isinstance(request.data, dict) else {}
    contenu, nom_fichier = donnees.get('contenu'), donnees.get('nom_fichier_importe')
    signature = donnees.get('signature', GARDER_SIGNATURE)
    try:
        if request.method == 'POST':
            modele = modele_service.creer_modele_formation(utilisateur, pk, type_modele, contenu, nom_fichier, signature)
            return Response(modele, status=status.HTTP_201_CREATED)
        if request.method == 'PUT':
            return Response(modele_service.modifier_modele_formation(utilisateur, pk, type_modele, contenu, nom_fichier,
                                                                     signature))
        return Response(modele_service.obtenir_modele_formation(utilisateur, pk, type_modele))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def documents_formation(request, utilisateur, pk):
    """Bibliothèque, « Créer un document » (RG-M30) : POST /formations/<id>/documents/ {type, depart, modele?, nom?,
    contenu, signature?, parametres?} au premier « Enregistrer » (RG-M33) -> 201 l'élément créé ; 400
    FORMATION_ARCHIVEE, TYPE_INVALIDE, DEPART_INVALIDE, NOM_OBLIGATOIRE, MODELE_OBLIGATOIRE, MODELE_INVALIDE, contrôles
    du contenu ; 401, 404 ; 409 la formation a déjà sa version de ce modèle. Journalisé par le service."""
    donnees = request.data if isinstance(request.data, dict) else {}
    try:
        return Response(document_formation_service.creer(utilisateur, pk, donnees), status=status.HTTP_201_CREATED)
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET", "PUT"])
@_connexion_requise
def document_formation(request, utilisateur, pk, document):
    """Document créé à partir de zéro pour la formation (RG-M31) : /formations/<id>/documents/<n°>/
    - GET : le document pour l'éditeur ; 401, 404.
    - PUT {contenu, nom_fichier_importe?, signature?} : 200 le document enregistré ; 400, 401, 404."""
    try:
        if request.method == 'PUT':
            return Response(document_formation_service.modifier(
                utilisateur, pk, document, request.data.get('contenu'), request.data.get('nom_fichier_importe'),
                request.data.get('signature', GARDER_SIGNATURE)))
        return Response(document_formation_service.obtenir(utilisateur, pk, document))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def exporter_document_formation(request, utilisateur, pk, document):
    """GET /formations/<id>/documents/<n°>/export.docx -> « Modèle - <nom>.docx » ; 401, 404."""
    try:
        return fichier_word_reponse(document_formation_service.exporter_word(utilisateur, pk, document))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def retablir_modele_formation(request, utilisateur, pk, type_modele):
    """SCRUM-219 : POST /formations/<id>/modeles/<type>/reinitialiser -> le modèle de la formation, dont le contenu est
    maintenant celui du modèle générique actuel (RG19) ; 401, 404. Journalisé par le service (« Modèle de la
    formation rétabli »)."""
    try:
        return Response(modele_service.retablir_generique(utilisateur, pk, type_modele))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def exporter_modele_formation(request, utilisateur, pk, type_modele):
    """SCRUM-219 : GET /formations/<id>/modeles/<type>/export.docx -> « Modèle - <nom>.docx » ; 401, 404."""
    try:
        return fichier_word_reponse(modele_service.exporter_word_formation(utilisateur, pk, type_modele))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def documents_session(request, utilisateur, pk):
    """SCRUM-220 : GET /sessions/<id>/documents/ -> {session, documents: [{type, nom, source, generes}]} ; 401, 404.
    Simple lecture : pas de log métier."""
    try:
        return Response(document_session_service.lister(utilisateur, pk))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def generer_documents_session(request, utilisateur, pk, type_modele):
    """SCRUM-220 : POST /sessions/<id>/documents/<type>/generer -> 201 {type, source, nombre} ; 400
    SESSION_SANS_APPRENANT / SANS_ENTREPRISE_CLIENTE, 401, 404, 500 PDF_IMPOSSIBLE. Journalisé par le service
    (organisme, session, type, nombre de documents ; jamais de nom ni de contenu)."""
    try:
        resultat = document_session_service.generer(utilisateur, pk, type_modele)
    except ErreurMetier as e:
        return _erreur(e)
    return Response(resultat, status=status.HTTP_201_CREATED)


def _fichier_prive(contenu, type_mime, nom, telecharger=True):
    """Fichier avec des données personnelles : téléchargé (ou affiché) sous son nom, jamais mis en cache."""
    reponse = HttpResponse(contenu, content_type=type_mime)
    reponse['Content-Disposition'] = content_disposition_header(telecharger, nom)
    reponse['Cache-Control'] = 'no-store'
    return reponse


@api_view(["GET"])
@_connexion_requise
def pdf_document_session(request, utilisateur, pk, document):
    """SCRUM-220 : GET /sessions/<id>/documents/<document>/pdf -> le PDF figé (RG22) ; 401, 404. Données
    personnelles : seulement l'organisme connecté, jamais de lien public, pas de mise en cache."""
    try:
        fichier, nom = document_session_service.pdf(utilisateur, pk, document)
    except ErreurMetier as e:
        return _erreur(e)
    return _fichier_prive(fichier, PDF_MIME, nom)


@api_view(["GET"])
@_connexion_requise
def variables(request, utilisateur):
    """SCRUM-214 : GET /variables/ -> [{code, libelle, categorie, exemple}] triées selon RG10 ; 401.
    Simple lecture : pas de log métier."""
    return Response(variable_service.lister())


# ---- Créer un compte (SCRUM-15) et se connecter (SCRUM-16) ----

def _formulaire_invalide(e):
    """400 : le premier champ en erreur (code, champ, detail) et la liste complète."""
    premiere = e.erreurs[0]
    return Response({'code': premiere['code'], 'champ': premiere['champ'], 'detail': premiere['message'],
                     'erreurs': e.erreurs}, status=status.HTTP_400_BAD_REQUEST)


@api_view(["POST"])
@log_metier("controller", champs=["resultat.id"])
def inscription(request):
    """POST /auth/register {email, mot_de_passe, confirmation, cgu_acceptees} : création du compte.
    201 compte créé (sans le mot de passe) et connecté : la session d'un compte déjà connecté dans ce navigateur
    est remplacée ; 400 donnée invalide (champ + code) ; 409 EMAIL_DEJA_UTILISE."""
    d = request.data
    try:
        utilisateur = compte_service.creer_compte(d.get('email'), d.get('mot_de_passe'), d.get('confirmation'),
                                                  d.get('cgu_acceptees'))
    except DonneesInvalides as e:
        return _formulaire_invalide(e)
    except ErreurMetier as e:
        return Response({'code': e.code, 'champ': 'email', 'detail': e.message}, status=e.statut_http)
    _ouvrir_session(request, utilisateur)
    return Response({'id': utilisateur.id, 'email': utilisateur.email,
                     'date_creation': utilisateur.date_creation}, status=status.HTTP_201_CREATED)


# Mémorisation de la connexion : session Django. Le navigateur garde un cookie de session (HttpOnly, illisible
# par le JavaScript) qui ne contient qu'un numéro ; le compte connecté est retenu côté serveur (table django_session).
SESSION_UTILISATEUR = 'utilisateur_id'


def _ouvrir_session(request, utilisateur):
    # Nouveau numéro de session à chaque connexion ou création de compte : rien n'est repris du compte précédent
    request.session.cycle_key()
    request.session[SESSION_UTILISATEUR] = utilisateur.id


def _donnees_compte(utilisateur):
    """Le compte connecté ; SCRUM-221 : prénom, nom, rôle et centre (null tant que le formulaire de première
    connexion n'est pas enregistré : l'écran affiche alors ce formulaire)."""
    centre = utilisateur.organisme
    return {'id': utilisateur.id, 'email': utilisateur.email, 'prenom': utilisateur.prenom, 'nom': utilisateur.nom,
            'role': utilisateur.role,
            'organisme': {'id': centre.id, 'raison_sociale': centre.raison_sociale} if centre else None}


def _compte(utilisateur):
    return Response(_donnees_compte(utilisateur))


@api_view(["POST"])
@log_metier("controller", champs=["resultat.id"])
def connexion(request):
    """POST /auth/login {email, mot_de_passe} : 200 connecté ({id, email}) et session ouverte ; 400 champ manquant ;
    401 IDENTIFIANTS_INVALIDES (« E-mail ou mot de passe incorrect », sans dire lequel)."""
    try:
        utilisateur = compte_service.connecter(request.data.get('email'), request.data.get('mot_de_passe'))
    except DonneesInvalides as e:
        return _formulaire_invalide(e)
    except ErreurMetier as e:
        return _erreur(e)
    _ouvrir_session(request, utilisateur)
    return _compte(utilisateur)


@api_view(["GET"])
def moi(request):
    """GET /auth/moi : le compte connecté ({id, email, prenom, nom, role, organisme}), ou 401 NON_CONNECTE."""
    utilisateur = _utilisateur_connecte(request)
    if utilisateur is None:
        return _non_connecte()
    return _compte(utilisateur)


@api_view(["POST"])
def deconnexion(request):
    """POST /auth/logout (SCRUM-17, menu du profil SCRUM-19) : ferme la session côté serveur et efface le cookie.
    204, que quelqu'un soit connecté ou non ; ensuite les pages protégées répondent 401 NON_CONNECTE."""
    request.session.flush()
    return Response(status=status.HTTP_204_NO_CONTENT)


# ---- Répondre à un questionnaire reçu par e-mail (SCRUM-204) : sans connexion ----

@api_view(["GET", "POST"])
def reponse_questionnaire(request, lien):
    """GET /reponses/<lien>/ : le questionnaire du lien personnel (ou « déjà répondu ») ; POST {reponses} : 201
    « Merci… », 400 QUESTIONS_OBLIGATOIRES (liste `questions`) / REPONSE_INVALIDE, 409 DEJA_REPONDU. 404 LIEN_INVALIDE
    (« Ce lien n'est pas valide. »). Aucune connexion demandée : le lien signé suffit."""
    try:
        if request.method == "POST":
            donnees = request.data if isinstance(request.data, dict) else {}
            return Response(reponse_service.repondre(lien, donnees.get('reponses')), status=status.HTTP_201_CREATED)
        return Response(reponse_service.lire(lien))
    except ErreurMetier as e:
        return _erreur(e)


# ---- Paramètres : e-mails d'envoi du centre (SCRUM-206) ----

@api_view(["GET", "PUT"])
@_connexion_requise
def parametres_emails(request, utilisateur):
    """GET /organisme/emails/ : {email_envoi, objet_email, texte_email, standard, etiquettes} ; PUT {email_envoi,
    objet_email, texte_email} : 200 paramètres enregistrés, 400 information invalide (liste « erreurs », rien n'est
    enregistré). 403 RESERVE_GESTIONNAIRE pour un compte qui n'est pas gestionnaire du centre ; 401 NON_CONNECTE."""
    try:
        if request.method == "PUT":
            return Response(parametres_emails_service.enregistrer(utilisateur, request.data))
        return Response(parametres_emails_service.lire(utilisateur))
    except DonneesInvalides as e:
        return _formulaire_invalide(e)
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def etat_parametres_emails(request, utilisateur):
    """GET /organisme/emails/etat/ : {adresse_renseignee, gestionnaire}, pour tout compte du centre (onglet Documents,
    SCRUM-206 critère 6) ; 401 NON_CONNECTE."""
    return Response(parametres_emails_service.etat(utilisateur))


# ---- Onglet Facturation de la session (SCRUM-287) ----

@api_view(["GET"])
@_connexion_requise
def facturation_session(request, utilisateur, pk):
    """GET /sessions/<id>/facturation/ : affichage HT ou TTC, cartes « À facturer », « En attente de paiement »,
    « Encaissé » et factures de la session ; 401, 404 SESSION_INTROUVABLE (session d'un autre centre)."""
    try:
        return Response(facturation_service.onglet(utilisateur, pk))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def preparation_facture(request, utilisateur, pk):
    """GET /sessions/<id>/factures/preparation/ : fenêtre « Nouvelle facture » (SCRUM-288) : dates, durée, prix par
    apprenant, échéance par défaut, OPCO et clients à facturer ; 401, 404 SESSION_INTROUVABLE."""
    try:
        return Response(creation_facture_service.preparer(utilisateur, pk, _entier(request.query_params.get('facture'))))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def creer_facture(request, utilisateur, pk):
    """POST /sessions/<id>/factures/ (SCRUM-288) : 201 la facture « Créée » ; 400 information invalide (liste
    « erreurs », rien n'est créé) ; 401, 404 SESSION_INTROUVABLE."""
    try:
        return Response(creation_facture_service.creer(utilisateur, pk, request.data), status=status.HTTP_201_CREATED)
    except DonneesInvalides as e:
        return _formulaire_invalide(e)
    except ErreurMetier as e:
        return _erreur(e)


# ---- Fenêtre d'une facture (SCRUM-289) ----

@api_view(["GET", "PUT", "DELETE"])
@_connexion_requise
def facture(request, utilisateur, pk):
    """GET /factures/<id>/ : numéro, état, client, totaux, lignes et aperçu du document ; 401, 404 FACTURE_INTROUVABLE
    (facture d'un autre centre). SCRUM-293 : PUT (mêmes données que la création) modifie un brouillon, DELETE le
    supprime (204) ; 400 information invalide ; 409 si la facture a été envoyée."""
    try:
        if request.method == "PUT":
            return Response(creation_facture_service.modifier(utilisateur, pk, request.data))
        if request.method == "DELETE":
            creation_facture_service.supprimer(utilisateur, pk)
            return Response(status=status.HTTP_204_NO_CONTENT)
        return Response(facture_service.lire(utilisateur, pk))
    except DonneesInvalides as e:
        return _formulaire_invalide(e)
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def avoir_facture(request, utilisateur, pk):
    """POST /factures/<id>/avoir/ {motif} (SCRUM-293) : 201 {id, numero, facture} ; 400 motif ou adresse du client,
    401, 404, 409 (déjà payée, déjà annulée, brouillon), 502 e-mail refusé (rien n'est enregistré)."""
    try:
        return Response(avoir_service.creer(utilisateur, pk, request.data), status=status.HTTP_201_CREATED)
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def pdf_avoir(request, utilisateur, pk):
    """GET /avoirs/<id>/pdf/ (SCRUM-293) : le PDF figé de l'avoir, à télécharger ; 401, 404."""
    try:
        contenu, nom = avoir_service.pdf(utilisateur, pk)
    except ErreurMetier as e:
        return _erreur(e)
    return _fichier_prive(contenu, PDF_MIME, nom)


@api_view(["GET"])
@_connexion_requise
def pdf_facture(request, utilisateur, pk):
    """GET /factures/<id>/pdf/ : le PDF (figé s'il a été envoyé, sinon le brouillon du moment), à télécharger ; 401,
    404. Données personnelles : jamais de lien public ni de mise en cache."""
    try:
        contenu, nom = facture_service.pdf(utilisateur, pk)
    except ErreurMetier as e:
        return _erreur(e)
    return _fichier_prive(contenu, PDF_MIME, nom)


# ---- Envoyer une facture par e-mail (SCRUM-290) ----

@api_view(["GET"])
@_connexion_requise
def envoi_facture(request, utilisateur, pk):
    """GET /factures/<id>/envoi/ : fenêtre « Envoyer la facture par e-mail » : blocages, numéro prévu, À, objet,
    message, pièces jointes ; 401, 404, 409 FACTURE_DEJA_ENVOYEE."""
    try:
        return Response(envoi_facture_service.preparer(utilisateur, pk))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def envoyer_facture(request, utilisateur, pk):
    """POST /factures/<id>/envoyer/ {a, objet, message, certificats, feuilles, numero_prevu} : {numero,
    date_echeance} ; 400 ENVOI_BLOQUE (blocages) ou adresse invalide, 401, 404, 409, 502 ENVOI_IMPOSSIBLE (rien n'est
    enregistré)."""
    try:
        return Response(envoi_facture_service.envoyer(utilisateur, pk, request.data))
    except DonneesInvalides as e:
        return _formulaire_invalide(e)
    except ErreurMetier as e:
        return _erreur(e)


# ---- Déposer une facture sur le portail de l'OPCO (SCRUM-301) ----

@api_view(["GET", "POST"])
@_connexion_requise
def depot_facture(request, utilisateur, pk):
    """GET /factures/<id>/depot/ : fenêtre « Déposer sur le portail » (blocages, numéro prévu, pièces à télécharger) ;
    POST {numero_depot} : {numero, date_echeance, numero_depot}, sans e-mail ; 400 ENVOI_BLOQUE, 401, 404, 409."""
    try:
        if request.method == "GET":
            return Response(depot_portail_service.preparer(utilisateur, pk))
        return Response(depot_portail_service.deposer(utilisateur, pk, request.data))
    except DonneesInvalides as e:
        return _formulaire_invalide(e)
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def certificat_depot(request, utilisateur, pk, apprenant):
    """GET /factures/<id>/depot/certificats/<apprenant>/ : certificat de réalisation d'un salarié de la facture, à
    télécharger ; 401, 404, 409 si la facture a déjà été envoyée."""
    try:
        contenu, nom = depot_portail_service.certificat(utilisateur, pk, apprenant)
    except ErreurMetier as e:
        return _erreur(e)
    return _fichier_prive(contenu, PDF_MIME, nom)


@api_view(["GET"])
@_connexion_requise
def presences_depot(request, utilisateur, pk):
    """GET /factures/<id>/depot/presences/ (SCRUM-291) : états de présence signés par l'apprenant, à déposer sur
    Chorus Pro ; 401, 404, 409."""
    try:
        contenu, nom = depot_portail_service.presences(utilisateur, pk)
    except ErreurMetier as e:
        return _erreur(e)
    return _fichier_prive(contenu, PDF_MIME, nom)


# ---- Encaisser un paiement et relancer (SCRUM-292) ----

@api_view(["POST"])
@_connexion_requise
def paiements_facture(request, utilisateur, pk):
    """POST /factures/<id>/paiements/ {montant, date, moyen, reference} : {reste_ttc, etat} ; 400 information invalide
    (liste « erreurs », rien n'est enregistré), 401, 404."""
    try:
        return Response(paiement_service.enregistrer(utilisateur, pk, request.data), status=status.HTTP_201_CREATED)
    except DonneesInvalides as e:
        return _formulaire_invalide(e)
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def relancer_facture(request, utilisateur, pk):
    """POST /factures/<id>/relancer/ : e-mail de rappel ; {date_relance} ; 400 adresse du client, 401, 404, 409 pas en
    retard, 502 e-mail refusé (date de relance inchangée)."""
    try:
        return Response(paiement_service.relancer(utilisateur, pk))
    except ErreurMetier as e:
        return _erreur(e)


# ---- Paramètres : facturation du centre (SCRUM-299) ----

@api_view(["GET", "PUT"])
@_connexion_requise
def parametres_facturation(request, utilisateur):
    """GET /organisme/facturation/ : identité légale, banque, TVA, affichage des montants, valeurs par défaut, complet et
    siren ; PUT : 200 paramètres enregistrés, 400 information invalide (liste « erreurs », rien n'est enregistré).
    403 RESERVE_GESTIONNAIRE pour un compte qui n'est pas gestionnaire du centre ; 401 NON_CONNECTE. Pas de log métier :
    l'IBAN et le BIC n'apparaissent jamais dans les journaux."""
    try:
        if request.method == "PUT":
            return Response(parametres_facturation_service.enregistrer(utilisateur, request.data))
        return Response(parametres_facturation_service.lire(utilisateur))
    except DonneesInvalides as e:
        return _formulaire_invalide(e)
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def etat_parametres_facturation(request, utilisateur):
    """GET /organisme/facturation/etat/ : {complet} (IBAN, BIC et RCS remplis), pour tout compte du centre (tuile des
    Paramètres ; SCRUM-290 : envoi d'une facture) ; 401 NON_CONNECTE."""
    return Response(parametres_facturation_service.etat(utilisateur))


class _NegociationSansFormat(DefaultContentNegotiation):
    """SCRUM-302 : ?format=xlsx|csv choisit le fichier de l'export, pas la présentation de la réponse : le premier
    rendu (JSON pour les erreurs) est toujours pris, sans lire ?format."""

    def select_renderer(self, request, renderers, format_suffix=None):
        return renderers[0], renderers[0].media_type


def _sans_format_url(vue):
    vue.content_negotiation_class = _NegociationSansFormat
    return vue


@api_view(["GET"])
@_sans_format_url
@_connexion_requise
def export_comptable(request, utilisateur):
    """SCRUM-302 : GET /organisme/export-comptable/?du=AAAA-MM-JJ&au=AAAA-MM-JJ&format=xlsx|csv[&session=<id>] : factures,
    avoirs et paiements de la période, en Excel ou en .zip de deux CSV ; 400 dates ou format (liste « erreurs »), 401,
    403 RESERVE_GESTIONNAIRE, 404 session d'un autre centre."""
    try:
        export = export_comptable_service.exporter(utilisateur, request.query_params.dict())
    except DonneesInvalides as e:
        return _formulaire_invalide(e)
    except ErreurMetier as e:
        return _erreur(e)
    return _fichier_prive(export['contenu'], XLSX_MIME if export['nom'].endswith('.xlsx') else 'application/zip', export['nom'])


@api_view(["GET", "PUT"])
@_connexion_requise
def parametres_organisme(request, utilisateur):
    """SCRUM-304 : GET /organisme/parametres/ : {identite, contacts, conditions_vente, etat} ; PUT {section, valeurs} :
    200 valeurs enregistrées et nouvel état, 400 information invalide (liste « erreurs », rien n'est enregistré).
    403 RESERVE_GESTIONNAIRE pour un compte qui n'est pas gestionnaire du centre ; 401 NON_CONNECTE."""
    try:
        if request.method == "PUT":
            return Response(parametres_organisme_service.enregistrer(utilisateur, request.data))
        return Response(parametres_organisme_service.lire(utilisateur))
    except DonneesInvalides as e:
        return _formulaire_invalide(e)
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def etat_parametres_organisme(request, utilisateur):
    """SCRUM-304 : GET /organisme/parametres/etat/ : {pourcentage, manquants: {identite, contacts, conditions_vente}}
    (tuiles des Paramètres) ; 403 RESERVE_GESTIONNAIRE ; 401 NON_CONNECTE."""
    try:
        return Response(parametres_organisme_service.etat(utilisateur))
    except ErreurMetier as e:
        return _erreur(e)


# ---- Signature électronique : connexion à Yousign (SCRUM-248) ----

@api_view(["GET"])
@_connexion_requise
def yousign(request, utilisateur):
    """GET /yousign/ : carte « Signature électronique (Yousign) » des Paramètres ({connecte, environnement,
    adresse_api}), jamais la clé. 401 NON_CONNECTE."""
    return Response(yousign_etat())


@api_view(["POST"])
@_connexion_requise
def tester_yousign(request, utilisateur):
    """POST /yousign/test : « Tester la connexion », appel authentifié à l'API Yousign. 200 {statut: REUSSI | ECHEC,
    motif, date} (un échec est un résultat affiché, pas une erreur) ; 401 NON_CONNECTE. Log métier écrit par le
    service."""
    return Response(client_yousign.tester(utilisateur))


# ---- SCRUM-308 : remplir une nouvelle formation avec l'IA ----

class _FichierEnMemoire(MemoryFileUploadHandler):
    """Le document reste en mémoire, même au-delà de 2,5 Mo : jamais écrit sur le disque (la taille totale est
    contrôlée avant la lecture)."""

    def handle_raw_input(self, input_data, META, content_length, boundary, encoding=None):
        self.activated = True


@api_view(["POST"])
@_connexion_requise
def proposition_formation_ia(request, utilisateur):
    """POST /formations/ia/proposition/ (multipart : fichier PDF/DOCX/PPTX ou texte, et les réponses déjà saisies :
    intitule, duree_heures, modalite, valeurs, objectifs) -> {intitule, duree_heures, modalite, objectifs, valeurs,
    sources, blocs_proposes, nom_source} : rien n'est enregistré. 400 (liste « erreurs »), 403 RESERVE_GESTIONNAIRE,
    503 IA_INDISPONIBLE, 401 NON_CONNECTE. Log métier écrit par le service."""
    # Au-delà de 10 Mo (et de la marge des autres champs), la demande est refusée sans être lue
    if int(request.META.get('CONTENT_LENGTH') or 0) > TAILLE_MAX_IA + 1024 * 1024:
        return _formulaire_invalide(trop_lourd())
    request._request.upload_handlers = [_FichierEnMemoire(request._request)]
    try:
        resultat = formation_ia_service.proposer(utilisateur, request.FILES.get('fichier'), request.data.get('texte'),
                                                 request.data)
    except DonneesInvalides as e:
        return _formulaire_invalide(e)
    except ErreurMetier as e:
        return _erreur(e)
    return Response(resultat['proposition'])


@api_view(["POST"])
@_connexion_requise
def programme_formation_ia(request, utilisateur):
    """SCRUM-310 : POST /formations/ia/programme/ (multipart : objectifs en JSON, duree_heures, modalite, et le fichier
    ou le texte d'origine, facultatif) -> {sequences: [{titre, duree_heures, modalite, contenu, methodes_activites,
    supports, evaluation, objectifs: [positions]}]} : rien n'est enregistré. 400 (liste « erreurs »), 403
    RESERVE_GESTIONNAIRE, 503 IA_INDISPONIBLE, 401 NON_CONNECTE. Log métier écrit par le service."""
    if int(request.META.get('CONTENT_LENGTH') or 0) > TAILLE_MAX_IA + 1024 * 1024:
        return _formulaire_invalide(trop_lourd())
    request._request.upload_handlers = [_FichierEnMemoire(request._request)]
    try:
        resultat = programme_ia_service.proposer(utilisateur, request.FILES.get('fichier'), request.data.get('texte'),
                                                 request.data)
    except DonneesInvalides as e:
        return _formulaire_invalide(e)
    except ErreurMetier as e:
        return _erreur(e)
    return Response({'sequences': resultat['sequences']})


# ---- SCRUM-311 : générer un quiz avec l'IA dans la Bibliothèque ----

@api_view(["POST"])
@_connexion_requise
def quiz_ia(request, utilisateur):
    """POST /formulaires/ia/quiz/ {formation, type: FIN_FORMATION | FIN_MODULE, sequences, nombre: 5 | 10 | 15, types:
    SIMPLES | TOUS_NOTES} -> {nom, introduction, sections} (questions marquées `ia`) : rien n'est enregistré. 400 (liste
    « erreurs »), 403 RESERVE_GESTIONNAIRE, 404 FORMATION_INTROUVABLE, 503 IA_INDISPONIBLE, 401 NON_CONNECTE. Log métier
    écrit par le service."""
    try:
        resultat = quiz_ia_service.proposer(utilisateur, request.data)
    except DonneesInvalides as e:
        return _formulaire_invalide(e)
    except ErreurMetier as e:
        return _erreur(e)
    return Response(resultat['quiz'])


# ---- SCRUM-313 : page Agent IA, analyse des questionnaires et des réclamations ----

@api_view(["GET"])
@_connexion_requise
def agent_ia(request, utilisateur):
    """GET /agent-ia/ -> {prets, en_cours, derniere_analyse, actions_proposees, compteur} ; 403 RESERVE_GESTIONNAIRE
    (RG9), 401 NON_CONNECTE."""
    try:
        return Response(amelioration_ia_service.lire(utilisateur))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def analyser_agent_ia(request, utilisateur):
    """POST /agent-ia/analyser/ : analyse les questionnaires prêts -> la page (même format que GET) ; 400
    AUCUN_QUESTIONNAIRE, 403 RESERVE_GESTIONNAIRE, 503 IA_INDISPONIBLE (rien n'est enregistré), 401 NON_CONNECTE. Log
    métier écrit par le service."""
    try:
        return Response(amelioration_ia_service.analyser(utilisateur)['page'])
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def responsables_agent_ia(request, utilisateur):
    """GET /agent-ia/responsables/ -> [{id, nom}] (SCRUM-314) ; 403 RESERVE_GESTIONNAIRE."""
    try:
        return Response(amelioration_ia_service.responsables(utilisateur))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def accepter_action_ia(request, utilisateur, pk):
    """POST /agent-ia/actions/<id>/accepter/ {responsable, echeance} -> la page (SCRUM-314) ; 400, 403, 404, 409
    DEJA_DECIDEE. Log métier écrit par le service."""
    try:
        return Response(amelioration_ia_service.accepter(utilisateur, pk, request.data.get('responsable'),
                                                         request.data.get('echeance')))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def ecarter_action_ia(request, utilisateur, pk):
    """POST /agent-ia/actions/<id>/ecarter/ {motif} -> la page (SCRUM-314) ; 400 MOTIF_MANQUANT, 403, 404, 409."""
    try:
        return Response(amelioration_ia_service.ecarter(utilisateur, pk, request.data.get('motif')))
    except ErreurMetier as e:
        return _erreur(e)


# ---- SCRUM-307 : service IA, vérification de l'installation ----

@api_view(["POST"])
@_connexion_requise
def tester_ia(request, utilisateur):
    """POST /ia/test/ : demande fixe sans donnée personnelle au fournisseur actif, pour vérifier la clé et l'adresse de
    chaque environnement. 200 {fournisseur, duree_ms, statut: REUSSI | ECHEC, motif} (un échec est un résultat, pas
    une erreur) ; 403 RESERVE_GESTIONNAIRE ; 401 NON_CONNECTE. Log métier écrit par le service."""
    try:
        organisme = centre_du_gestionnaire(utilisateur)
    except ErreurMetier as e:
        return _erreur(e)
    return Response(service_ia.tester(organisme, utilisateur))



# ---- SCRUM-262 : envoyer un document pour signature depuis la Bibliothèque ----

@api_view(["GET"])
@_connexion_requise
def preparer_signature(request, utilisateur):
    """GET /signatures/preparer?reference=<type ou formation-n°>&formation=<id>&session=<id> : la fenêtre « Envoyer pour
    signature » (sessions, version qui part, personnes, réglages, blocage) ; 400 DOCUMENT_NON_SIGNABLE, 401, 404."""
    p = request.query_params
    try:
        return Response(signature_service.preparer(utilisateur, p.get('reference'), _entier(p.get('formation')),
                                                   p.get('session')))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def envoyer_signature(request, utilisateur):
    """POST /signatures/ {reference, formation?, session, personnes, signataires, reglages} -> 201 {session_id,
    envoyes, echecs} ; 400 (blocage, information manquante, réglages), 409 DEJA_ENVOYE, 401, 404, 502 Yousign."""
    donnees = request.data if isinstance(request.data, dict) else {}
    try:
        return Response(signature_service.envoyer(utilisateur, {**donnees, 'formation': _entier(donnees.get('formation'))}),
                        status=status.HTTP_201_CREATED)
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["PUT"])
@_connexion_requise
def completer_personne(request, utilisateur, cle):
    """PUT /signatures/personnes/<apprenant-n°|entreprise-n°|formateur-n°>/ {email?, telephone?, prenom?, nom?} :
    « Compléter » (RG-S10), enregistré dans la fiche ; 400, 401, 404 (personne d'un autre centre)."""
    try:
        return Response(signature_service.completer(utilisateur, cle, request.data))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def signatures_session(request, utilisateur, pk):
    """GET /sessions/<id>/signatures/ : exemplaires envoyés en signature et leur statut (onglet Documents) ; 401, 404."""
    try:
        return Response(signature_service.lister(utilisateur, pk))
    except ErreurMetier as e:
        return _erreur(e)


def _entier(valeur):
    texte = str(valeur or '')
    return int(texte) if texte.isdigit() and len(texte) < 19 else None


# ---- Émargement, lot A (SCRUM-263, SCRUM-264, SCRUM-265) ----

def _corps(request):
    return request.data if isinstance(request.data, dict) else {}


@api_view(["GET"])
@_connexion_requise
def emargement_session(request, utilisateur, pk):
    """GET /sessions/<id>/emargement/ : les feuilles de la session (une par demi-journée), tenues à jour ; 401, 404."""
    try:
        return Response(emargement_service.lister(utilisateur, pk))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def feuille_emargement(request, utilisateur, pk, feuille):
    """GET /sessions/<id>/emargement/<feuille>/ : la feuille en consultation (RG-E47) ; 401, 404."""
    try:
        return Response(emargement_service.obtenir(utilisateur, pk, feuille))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def lancer_feuille(request, utilisateur, pk, feuille):
    """POST /sessions/<id>/emargement/<feuille>/lancer {signature} : le formateur signe sur l'écran ouvert depuis le
    compte (RG-E04, RG-E06) ; 400 SIGNATURE_VIDE, LANCEMENT_TROP_TOT, LANCEMENT_TERMINE, 409 DEJA_OUVERTE, 401, 404."""
    try:
        return Response(emargement_service.lancer(utilisateur, pk, feuille, _corps(request).get('signature')))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def qr_feuille(request, utilisateur, pk, feuille):
    """GET /sessions/<id>/emargement/<feuille>/qr : le QR code du moment (RG-E07) ; 400 PAS_OUVERTE, 401, 404."""
    try:
        return Response(emargement_service.qr_code(utilisateur, pk, feuille))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET", "POST"])
@_connexion_requise
def lien_formateur(request, utilisateur, pk, formateur):
    """GET /sessions/<id>/formateurs/<formateur>/lien : adresse de son écran ; POST : « Renvoyer le lien » par e-mail
    (RG-E04) ; 400 ENVOI_IMPOSSIBLE, 401, 404, 503 EMARGEMENT_NON_CONFIGURE."""
    try:
        if request.method == 'POST':
            return Response(emargement_service.renvoyer_lien(utilisateur, pk, formateur))
        return Response(emargement_service.lien(utilisateur, pk, formateur))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET", "PUT"])
@_connexion_requise
def parametres_emargement(request, utilisateur):
    """GET/PUT /organisme/emargement/ : Paramètres › Émargement (RG-E34) ; PUT réservé au gestionnaire (403) ; 400."""
    try:
        if request.method == 'PUT':
            return Response(parametres_emargement_service.enregistrer(utilisateur, request.data))
        return Response(parametres_emargement_service.lire(utilisateur))
    except ErreurMetier as e:
        return _erreur(e)


# Pages publiques, sans compte : le lien signé du formateur, le QR code scanné par l'apprenant

@api_view(["GET"])
def ecran_formateur(request, lien):
    """GET /emargement/formateur/<lien>/ : l'écran du formateur (ses demi-journées) ; 404 LIEN_INVALIDE."""
    try:
        return Response(ecran_formateur_service.ecran(lien))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
def feuille_formateur(request, lien, feuille):
    try:
        return Response(ecran_formateur_service.feuille(lien, feuille))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
def lancer_feuille_formateur(request, lien, feuille):
    try:
        return Response(ecran_formateur_service.lancer(lien, feuille, _corps(request).get('signature')))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
def qr_feuille_formateur(request, lien, feuille):
    try:
        return Response(ecran_formateur_service.qr_code(lien, feuille))
    except ErreurMetier as e:
        return _erreur(e)


# SCRUM-268 : téléphone de l'apprenant. Le scan donne un laissez-passer (`acces`) pour la demi-journée ; le téléphone
# reconnu garde un cookie sécurisé par session (jamais lisible par le JavaScript de la page).

def _numero_telephone(request, acces=None, jeton=None):
    """Numéro du cookie du téléphone pour la session de la demi-journée (None si absent ou laissez-passer illisible)."""
    feuille = None
    try:
        feuille = ouvrir_laissez_passer(acces) if acces else scanner(jeton)
    except ErreurMetier:
        return None
    return request.COOKIES.get(nom_cookie(feuille.session))


def _poser_cookie(reponse, session, numero):
    reponse.set_cookie(nom_cookie(session), numero, expires=fin_de_session(session), httponly=True, secure=True,
                       samesite='Lax')


@api_view(["GET"])
def scanner_qr(request, jeton):
    """GET /emargement/scan/<jeton>/ : la demi-journée du QR code scanné, l'étape du téléphone (choisir son nom,
    signer, déjà signé) et le laissez-passer ; 410 QR_EXPIRE / TERMINEE, 409 PAS_OUVERTE, 404 QR_INVALIDE (RG-E07,
    RG-E08)."""
    try:
        return Response(presence_service.scanner(jeton, _numero_telephone(request, jeton=jeton)))
    except ErreurMetier as e:
        return _erreur(e)


# SCRUM-269 (RG-E13) : lien personnel de l'apprenant (sans code ni cookie) et « Envoyer le lien »

@api_view(["GET"])
def lien_apprenant(request, lien):
    """GET /emargement/lien/<lien>/ : l'étape (signer, déjà signé) ; 404 LIEN_INVALIDE, 409 PAS_OUVERTE, 410 TERMINEE."""
    try:
        return Response(lien_apprenant_service.etat(lien))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
def signer_par_lien(request, lien):
    """POST /emargement/lien/<lien>/signer {signature} : mêmes règles que le QR code, preuve en mode « lien » (RG-E24)."""
    preuves = {'navigateur': request.META.get('HTTP_USER_AGENT', ''), 'ip': adresse_ip(request)}
    try:
        return Response(lien_apprenant_service.signer(lien, _corps(request).get('signature'), preuves))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def envoyer_lien_apprenant(request, utilisateur, pk, feuille, apprenant):
    """POST /sessions/<id>/emargement/<feuille>/apprenants/<apprenant>/lien : la feuille et le message ; 400
    PAS_EN_COURS, SANS_EMAIL, ENVOI_IMPOSSIBLE ; 409 DEJA_SIGNE ; 410 TERMINEE ; 401 ; 404."""
    try:
        return Response(emargement_service.envoyer_lien(utilisateur, pk, feuille, apprenant))
    except ErreurMetier as e:
        return _erreur(e)


# SCRUM-270 : départ anticipé (RG-E17) et suivi en direct (RG-E29)

@api_view(["PUT"])
@_connexion_requise
def depart_apprenant(request, utilisateur, pk, feuille, apprenant):
    """PUT /sessions/<id>/emargement/<feuille>/apprenants/<apprenant>/depart {heure: "15:30" | null} : la feuille et le
    message ; 400 DEPART_IMPOSSIBLE, PAS_SIGNE, HEURE_INVALIDE ; 401 ; 404."""
    try:
        return Response(emargement_service.depart(utilisateur, pk, feuille, apprenant, _corps(request).get('heure')))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["PUT"])
def depart_apprenant_formateur(request, lien, feuille, apprenant):
    """PUT /emargement/formateur/<lien>/feuilles/<feuille>/apprenants/<apprenant>/depart : même chose par l'écran du
    formateur."""
    try:
        return Response(ecran_formateur_service.depart(lien, feuille, apprenant, _corps(request).get('heure')))
    except ErreurMetier as e:
        return _erreur(e)


# SCRUM-271 (1/2) : clôture (RG-E19) et commentaire d'une feuille non émargée (RG-E21)

@api_view(["POST"])
@_connexion_requise
def cloturer_feuille(request, utilisateur, pk, feuille):
    """POST /sessions/<id>/emargement/<feuille>/cloturer {confirme} : la feuille et le message ; 409
    CONFIRMATION_REQUISE (avant l'heure de fin), DEJA_CLOTUREE ; 400 PAS_EN_COURS ; 401 ; 404."""
    try:
        return Response(emargement_service.cloturer(utilisateur, pk, feuille, _corps(request).get('confirme') is True))
    except ErreurMetier as e:
        return _erreur(e)


# SCRUM-271 (2/2) : feuille PDF et preuves (gestionnaire seulement), présences d'un apprenant

@api_view(["GET"])
@_connexion_requise
def etat_presence(request, utilisateur, pk, format_fichier):
    """SCRUM-274 (RG-E33) : GET /sessions/<id>/etat-presence.pdf ou .xlsx : l'état de présence de la session, à tout
    moment, pour le compte de l'organisme ; 401, 404."""
    try:
        contenu, nom = etat_presence_service.fichier(utilisateur, pk, format_fichier)
    except ErreurMetier as e:
        return _erreur(e)
    return _fichier_prive(contenu, PDF_MIME if format_fichier == 'pdf' else XLSX_MIME, nom)


def _fichier_feuille(utilisateur, pk, feuille, quoi):
    try:
        contenu, nom = emargement_service.fichier(utilisateur, pk, feuille, quoi)
    except ErreurMetier as e:
        return _erreur(e)
    return _fichier_prive(contenu, PDF_MIME, nom, telecharger=quoi == 'preuves')


@api_view(["GET"])
@_connexion_requise
def pdf_feuille(request, utilisateur, pk, feuille):
    """GET /sessions/<id>/emargement/<feuille>/feuille.pdf : la feuille PDF figée à la clôture (affichée) ; 409
    PAS_CLOTUREE ; 401 ; 404."""
    return _fichier_feuille(utilisateur, pk, feuille, 'pdf')


@api_view(["GET"])
@_connexion_requise
def preuves_ecran(request, utilisateur, pk, feuille):
    """GET /sessions/<id>/emargement/<feuille>/preuves : les preuves à l'écran ({signatures, lignes}, adresse IP
    masquée) ; 409 PAS_CLOTUREE ; 401 ; 404. Gestionnaire seulement, jamais par le lien du formateur."""
    try:
        return Response(emargement_service.preuves(utilisateur, pk, feuille))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def preuves_feuille(request, utilisateur, pk, feuille):
    """GET /sessions/<id>/emargement/<feuille>/preuves.pdf : le fichier de preuves (téléchargé) ; 409 PAS_CLOTUREE ;
    401 ; 404. Données personnelles : gestionnaire seulement, jamais par le lien du formateur."""
    return _fichier_feuille(utilisateur, pk, feuille, 'preuves')


@api_view(["GET"])
@_connexion_requise
def presences_apprenant(request, utilisateur, pk):
    """GET /apprenants/<id>/presences : ses demi-journées et son statut (fiche de l'apprenant, RG-E25) ; 401, 404."""
    try:
        return Response(presences_service.presences(utilisateur, pk))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
def cloturer_feuille_formateur(request, lien, feuille):
    """POST /emargement/formateur/<lien>/feuilles/<feuille>/cloturer {confirme} : même chose par l'écran du formateur."""
    try:
        return Response(ecran_formateur_service.cloturer(lien, feuille, _corps(request).get('confirme') is True))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["PUT"])
@_connexion_requise
def commentaire_feuille(request, utilisateur, pk, feuille):
    """PUT /sessions/<id>/emargement/<feuille>/commentaire {commentaire} : seulement une feuille non émargée ; 400
    COMMENTAIRE_IMPOSSIBLE, COMMENTAIRE_TROP_LONG ; 401 ; 404."""
    try:
        return Response(emargement_service.commenter(utilisateur, pk, feuille, _corps(request).get('commentaire')))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
@_connexion_requise
def suivi_feuille(request, utilisateur, pk, feuille):
    """GET /sessions/<id>/emargement/<feuille>/suivi : statut, « x/y signés », lignes des apprenants ; 401, 404."""
    try:
        return Response(emargement_service.suivi(utilisateur, pk, feuille))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
def suivi_feuille_formateur(request, lien, feuille):
    try:
        return Response(ecran_formateur_service.suivi(lien, feuille))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
def envoyer_lien_apprenant_formateur(request, lien, feuille, apprenant):
    """POST /emargement/formateur/<lien>/feuilles/<feuille>/apprenants/<apprenant>/lien : même chose par l'écran du
    formateur."""
    try:
        return Response(ecran_formateur_service.envoyer_lien(lien, feuille, apprenant))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET"])
def presence_apprenant(request, acces):
    """GET /emargement/presence/<acces>/ : l'étape du téléphone (page rechargée) ; 410 ACCES_EXPIRE, TERMINEE."""
    try:
        return Response(presence_service.etat(acces, _numero_telephone(request, acces)))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
def code_apprenant(request, acces):
    """POST /emargement/presence/<acces>/code {apprenant} (RG-E09) : envoie le code ; 400 SANS_EMAIL,
    ENVOI_IMPOSSIBLE ; 409 TELEPHONE_DEJA_LIE ; 429 ATTENDRE, TROP_DE_DEMANDES."""
    try:
        return Response(presence_service.demander_code(acces, _numero_telephone(request, acces),
                                                       _corps(request).get('apprenant')))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
def verifier_code_apprenant(request, acces):
    """POST /emargement/presence/<acces>/verifier {apprenant, code} (RG-E09, RG-E10) : bon code : cookie du téléphone
    reconnu ; 400 CODE_FAUX ; 410 CODE_PERIME."""
    corps = _corps(request)
    try:
        session, numero, situation = presence_service.verifier_code(
            acces, _numero_telephone(request, acces), corps.get('apprenant'), corps.get('code'))
    except ErreurMetier as e:
        return _erreur(e)
    reponse = Response(situation)
    _poser_cookie(reponse, session, numero)
    return reponse


@api_view(["POST"])
def pas_moi_apprenant(request, acces):
    """POST /emargement/presence/<acces>/pas-moi (RG-E10) : le téléphone n'est plus lié ; cookie effacé."""
    try:
        session, situation = presence_service.pas_moi(acces, _numero_telephone(request, acces))
    except ErreurMetier as e:
        return _erreur(e)
    reponse = Response(situation)
    reponse.delete_cookie(nom_cookie(session), samesite='Lax')
    return reponse


@api_view(["POST"])
def signer_presence(request, acces):
    """POST /emargement/presence/<acces>/signer {signature} (RG-E11, RG-E12, RG-E24) ; 400 SIGNATURE_VIDE ;
    401 NON_IDENTIFIE ; 403 AUTRE_GROUPE ; 409 DEJA_SIGNE."""
    preuves = {'navigateur': request.META.get('HTTP_USER_AGENT', ''), 'ip': adresse_ip(request)}
    try:
        return Response(presence_service.signer(acces, _numero_telephone(request, acces),
                                                _corps(request).get('signature'), preuves))
    except ErreurMetier as e:
        return _erreur(e)


# ---- SCRUM-266 : modifier la feuille d'émargement (gestionnaire seulement) ----

@api_view(["POST"])
@_connexion_requise
def retirer_apprenant_feuille(request, utilisateur, pk, feuille, apprenant):
    """POST /sessions/<id>/emargement/<feuille>/apprenants/<apprenant>/retirer (RG-E44) ; 400 DEJA_SIGNE,
    DERNIER_APPRENANT, FEUILLE_NON_MODIFIABLE ; 401 ; 404."""
    try:
        return Response(modification_feuille_service.retirer(utilisateur, pk, feuille, apprenant))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET", "POST"])
@_connexion_requise
def apprenants_feuille(request, utilisateur, pk, feuille):
    """GET ?q= : apprenants du centre qui ne sont pas sur la feuille ; POST {apprenant} ou {creer: {nom_complet, email,
    entreprise}} : ajouter (RG-E45) ; 400 SESSION_COMPLETE, EMAIL_INVALIDE, NOM_INCOMPLET ; 409 ; 401 ; 404."""
    try:
        if request.method == 'POST':
            return Response(modification_feuille_service.ajouter(utilisateur, pk, feuille, _corps(request)))
        return Response(modification_feuille_service.candidats_apprenants(utilisateur, pk, feuille,
                                                                          request.query_params.get('q')))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["GET", "POST"])
@_connexion_requise
def formateur_feuille(request, utilisateur, pk, feuille):
    """GET ?q= : formateurs du centre ; POST {formateur} ou {creer: {nom_complet, email}} : changer de formateur pour
    cette demi-journée (RG-E48) ; 400 FEUILLE_NON_MODIFIABLE, EMAIL_INVALIDE ; 409 MEME_FORMATEUR ; 401 ; 404."""
    try:
        if request.method == 'POST':
            return Response(modification_feuille_service.changer_formateur(utilisateur, pk, feuille, _corps(request)))
        return Response(modification_feuille_service.candidats_formateurs(utilisateur, pk, feuille,
                                                                          request.query_params.get('q')))
    except ErreurMetier as e:
        return _erreur(e)


# ---- SCRUM-267 : modèle de la feuille d'émargement (gestionnaire, feuille pas encore lancée) ----

@api_view(["POST"])
@_connexion_requise
def modele_feuille(request, utilisateur, pk, feuille):
    """POST /sessions/<id>/emargement/<feuille>/modele {source: FORMATION, modele} ou {source: DEFAUT} (RG-E49) ;
    400 FEUILLE_LANCEE, SOURCE_INVALIDE ; 401 ; 404."""
    try:
        return Response(modele_feuille_service.choisir(utilisateur, pk, feuille, _corps(request)))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def horaires_feuille(request, utilisateur, pk, feuille):
    """POST /sessions/<id>/emargement/<feuille>/horaires {heure_debut, heure_fin, modalite, salle,
    lien_classe_virtuelle, prevenir} (SCRUM-267, RG-E50) ; 400 FEUILLE_NON_MODIFIABLE, FIN_AVANT_DEBUT,
    SALLE_OBLIGATOIRE, LIEN_OBLIGATOIRE… ; 409 RIEN_CHANGE ; 401 ; 404."""
    try:
        return Response(horaires_feuille_service.modifier(utilisateur, pk, feuille, _corps(request)))
    except ErreurMetier as e:
        return _erreur(e)


@api_view(["POST"])
@_connexion_requise
def importer_modele_feuille(request, utilisateur, pk, feuille):
    """POST /sessions/<id>/emargement/<feuille>/modele/import (multipart, champ « fichier ») : .docx avec
    {emargement_tableau} (RG-E49) ; avertissements si une mention manque ; 400 FORMAT_INVALIDE, SANS_TABLEAU,
    FICHIER_TROP_VOLUMINEUX, FICHIER_ILLISIBLE, FEUILLE_LANCEE ; 401 ; 404."""
    fichier = request.FILES.get('fichier')
    nom = fichier.name if fichier is not None else ''
    try:
        return Response(modele_feuille_service.importer(utilisateur, pk, feuille, fichier, Path(nom).suffix.lower(),
                                                        fichier.size if fichier is not None else 0, nom))
    except ErreurMetier as e:
        return _erreur(e)
