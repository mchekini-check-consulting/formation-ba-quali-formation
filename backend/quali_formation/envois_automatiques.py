"""SCRUM-175 « Envoyer automatiquement un envoi à la date prévue » (couche service).

Toutes les minutes, chaque serveur cherche les envois « Automatique » encore programmés dont la date et l'heure (heure
de Paris) sont arrivées. Chaque envoi est verrouillé pendant son expédition : avec plusieurs serveurs, un envoi ne part
qu'une fois. Un e-mail par destinataire, expédié depuis l'adresse du centre (Paramètres, SCRUM-206), qui reçoit aussi
les réponses : objet et texte de Paramètres, PDF personnalisé de chaque modèle (génération de la SCRUM-220, non
enregistré dans les documents de la session, décision BA), fichiers importés tels quels, lien personnel de chaque
questionnaire (SCRUM-204). Si l'envoi ne peut pas partir : statut « Non envoyé » et sa raison (décision BA).

Logs : numéro de l'envoi, nombre d'e-mails et statut seulement ; jamais d'adresse, de nom ni de contenu.
"""

import logging
import re
import threading
import time
from smtplib import SMTPRecipientsRefused
from urllib.parse import quote

from django.conf import settings
from django.core import mail
from django.core.mail import EmailMessage
from django.db import close_old_connections, transaction
from django.db.models import Q
from django.utils import timezone

from quali_formation.documents_session import (
    PAR_SESSION,
    Contexte,
    DocumentSessionService,
    PdfImpossible,
    date_fr,
    pdf_depuis_html,
    remplir,
)
from quali_formation.emargement import cloturer_les_feuilles_dues
from quali_formation.emargement_alertes import alerter_pas_ouvertes
from quali_formation.emargement_lien import (
    envoyer_les_rappels as envoyer_les_rappels_emargement,
)
from quali_formation.emargement_pdf import produire_les_manquants
from quali_formation.envois import (
    TYPES_MIME,
    document_de_fin_dans_envoi,
    envoi_service,
    envois_prets,
    interlocuteur_destinataire,
    maintenant_paris,
)
from quali_formation.models import (
    DocumentEnvoye,
    Envoi,
    EnvoiDestinataire,
    EnvoiElement,
    FichierImporte,
    ModeleOrigine,
    TypeModele,
)
from quali_formation.notifications import (
    creer_les_rappels,
    notifier_echecs,
    retirer_non_lues,
)
from quali_formation.plan_type import plan_type_service
from quali_formation.reponses import lien_personnel
from quali_formation.services import ErreurMetier, email_entreprise, session_service
from quali_formation.verification_email import echec_simule, sans_adresse_simulee

logger = logging.getLogger(__name__)

Statut = Envoi.Statut
DStatut = EnvoiDestinataire.Statut
Categorie = EnvoiDestinataire.Categorie
Type = EnvoiElement.Type

MOTIF_ADRESSE_CENTRE = 'Adresse e-mail du centre non renseignée dans Paramètres.'
MOTIF_SERVEUR_ABSENT = 'Serveur d’envoi des e-mails non configuré.'
MOTIF_DOCUMENT = 'Un document de l’envoi n’a pas pu être préparé.'
MOTIF_SERVEUR_REFUS = 'Le serveur d’e-mails n’a pas accepté l’envoi.'
# SCRUM-208 : motifs d'échec d'un destinataire
MOTIF_AUCUNE_ADRESSE = 'Aucune adresse e-mail'
MOTIF_ADRESSE_INTROUVABLE = 'Adresse introuvable'
MOTIF_BOITE_PLEINE = 'Boîte pleine'
MOTIF_ADRESSE_REFUSEE = 'Adresse refusée par le serveur d’e-mails'
MOTIFS_SIMULES = {'INTROUVABLE': MOTIF_ADRESSE_INTROUVABLE, 'BOITE_PLEINE': MOTIF_BOITE_PLEINE}

INTERVALLE_SECONDES = 60
ETIQUETTE_QUESTIONNAIRE = '[Questionnaire]'
ETIQUETTE_DOCUMENTS = '[Documents]'


class EnvoiImpossible(Exception):
    """L'envoi ne peut pas partir ; `motif` est affiché sur la frise."""

    def __init__(self, motif):
        super().__init__(motif)
        self.motif = motif


# ---- Contenu de l'e-mail ----

def _liste(noms):
    """« A », « A et B », « A, B et C »."""
    return noms[0] if len(noms) == 1 else f'{", ".join(noms[:-1])} et {noms[-1]}'


def _sans_lignes(texte, etiquette):
    """Retire les lignes qui contiennent `etiquette` (rien à y mettre : pas de document ou pas de questionnaire)."""
    return '\n'.join(ligne for ligne in texte.split('\n') if etiquette not in ligne)


def _prenom(destinataire):
    if destinataire.apprenant is not None:
        return destinataire.apprenant.prenom
    if destinataire.formateur is not None:
        return destinataire.formateur.prenom
    return getattr(destinataire.entreprise, 'interlocuteur_prenom', '') or ''


def adresse_reponse(destinataire, element):
    """Adresse de la page publique de réponse (SCRUM-204) pour ce destinataire et ce questionnaire."""
    return f'{settings.ADRESSE_FRONTEND}/repondre/{quote(lien_personnel(destinataire, element), safe="")}'


def _liens(destinataire, questionnaires):
    """[Questionnaire] : le lien personnel ; plusieurs questionnaires : « nom : lien » séparés par « ; »."""
    if len(questionnaires) == 1:
        return adresse_reponse(destinataire, questionnaires[0])
    return ' ; '.join(f'{e.nom} : {adresse_reponse(destinataire, e)}' for e in questionnaires)


def _document(documents, questionnaires):
    """[Document] (objet) : le nom du document, « Documents » s'il y en a plusieurs, le questionnaire s'il est seul."""
    if len(documents) > 1:
        return 'Documents'
    return documents[0] if documents else _liste([e.nom for e in questionnaires])


def _texte_utile(texte, documents, questionnaires, prenom):
    """Texte de Paramètres sans la ligne du questionnaire (ou des documents) s'il n'y en a pas ; « Bonjour, » sans
    prénom connu."""
    if not questionnaires:
        texte = _sans_lignes(texte, ETIQUETTE_QUESTIONNAIRE)
    if not documents:
        texte = _sans_lignes(texte, ETIQUETTE_DOCUMENTS)
    return re.sub(r' ?\[Prénom\]', '', texte) if not prenom else texte


def objet_et_texte(organisme, session, destinataire, elements):
    """(objet, texte) de l'e-mail : ceux de Paramètres, crochets remplis. [Document] : le nom du document, « Documents »
    s'il y en a plusieurs ; la ligne de [Questionnaire] (ou de [Documents]) disparaît s'il n'y en a pas."""
    documents = [e.nom for e in elements if e.type != Type.QUESTIONNAIRE]
    questionnaires = [e for e in elements if e.type == Type.QUESTIONNAIRE]
    prenom = _prenom(destinataire)
    valeurs = {'[Prénom]': prenom, '[Document]': _document(documents, questionnaires),
               ETIQUETTE_DOCUMENTS: _liste(documents) if documents else '',
               '[Formation]': session.formation.intitule, '[Début]': date_fr(session.date_debut),
               '[Fin]': date_fr(session.date_fin), ETIQUETTE_QUESTIONNAIRE: _liens(destinataire, questionnaires),
               '[Organisme]': organisme.raison_sociale}
    texte = _texte_utile(organisme.texte_email, documents, questionnaires, prenom)
    objet = organisme.objet_email
    for etiquette, valeur in valeurs.items():
        texte, objet = texte.replace(etiquette, valeur), objet.replace(etiquette, valeur)
    return ' '.join(objet.split()), re.sub(r'\n{3,}', '\n\n', texte).strip()


# ---- Pièces jointes ----

def _contexte(session, organisme, destinataire, type_modele, apprenants):
    """Personnalisation d'un document pour ce destinataire, comme à la génération (SCRUM-220) : document de toute la
    session (programme, CGV, émargement) sans personne ; convention : l'entreprise et ses apprenants ; sinon
    l'apprenant (et son entreprise). Un formateur reçoit le document sans apprenant ; le contrat de sous-traitance le
    nomme (RG-S04)."""
    if type_modele in PAR_SESSION:
        return Contexte(session=session, organisme=organisme, apprenants=apprenants,
                        date_generation=timezone.localdate())
    apprenant = destinataire.apprenant
    entreprise = destinataire.entreprise or getattr(apprenant, 'entreprise_cliente', None)
    if type_modele == TypeModele.CONVENTION:
        # Seuls les participants de l'entreprise concernée, jamais ceux d'une autre entreprise ni les particuliers
        # (aucun sans entreprise : envoi programmé avant le blocage, décision BA de ne pas toucher au départ)
        apprenants = [a for a in apprenants if entreprise is not None and a.entreprise_cliente_id == entreprise.pk]
    formateur = destinataire.formateur if type_modele == TypeModele.CONTRAT_SOUS_TRAITANCE else None
    return Contexte(session=session, organisme=organisme, apprenant=apprenant, entreprise=entreprise,
                    apprenants=apprenants, formateur=formateur, date_generation=timezone.localdate())


def pieces_jointes(envoi, organisme, destinataire, elements, modeles, apprenants):
    """[(nom du fichier, octets, type MIME, élément du PDF ou None)] : un PDF personnalisé par document type, chaque
    fichier importé tel quel.
    `modeles` : {type: (origine, contenu)} préparés une fois pour l'envoi. EnvoiImpossible si l'un manque."""
    pieces = []
    for element in elements:
        if element.type == Type.DOCUMENT:
            origine, contenu = modeles[element.reference]
            contexte = _contexte(envoi.session, organisme, destinataire, origine.type, apprenants)
            try:
                pdf = pdf_depuis_html(remplir(contenu, contexte), origine.nom)
            except PdfImpossible:
                raise EnvoiImpossible(MOTIF_DOCUMENT) from None
            pieces.append((f'{origine.nom} - {destinataire.nom}.pdf', pdf, 'application/pdf', element))
        elif element.type == Type.FICHIER:
            fichier = FichierImporte.objects.filter(pk=int(element.reference), envoi=envoi).first()
            if fichier is None:
                raise EnvoiImpossible(MOTIF_DOCUMENT)
            pieces.append((fichier.nom, bytes(fichier.contenu),
                           TYPES_MIME.get(fichier.format, 'application/octet-stream'), None))
    return pieces


def _modeles(envoi, elements):
    """{type: (modèle d'origine, contenu à utiliser)} : la version qui sera envoyée (RG20 : modèle de la formation,
    sinon générique du compte qui a programmé l'envoi, sinon d'origine)."""
    session = envoi.session
    compte = envoi.cree_par or session.formation.proprietaire
    modeles = {}
    for element in elements:
        if element.type == Type.DOCUMENT and element.reference not in modeles:
            origine = ModeleOrigine.objects.filter(type=element.reference).first()
            if origine is None:
                raise EnvoiImpossible(MOTIF_DOCUMENT)
            contenu, _ = DocumentSessionService.modele_a_utiliser(compte, session, origine)
            modeles[element.reference] = (origine, contenu)
    return modeles


# ---- Expédition ----

def adresse_actuelle(destinataire):
    """SCRUM-208 (décision BA) : adresse de la fiche au moment de l'envoi (entreprise : celle de son interlocuteur, à
    défaut la sienne) ; fiche supprimée : l'adresse relevée à la programmation."""
    objet = getattr(destinataire, destinataire.categorie.lower())
    if objet is None:
        return destinataire.email
    if destinataire.categorie == Categorie.ENTREPRISE:
        return email_entreprise(objet)
    return (objet.email or '').strip()


def _preparer_destinataire(contexte, destinataire):
    """(destinataire, e-mail ou None s'il n'a pas d'adresse, PDF à conserver). L'adresse utilisée est relue sur la
    fiche et enregistrée avec le destinataire (fenêtre « Destinataires »)."""
    envoi, organisme, elements, modeles, apprenants = contexte
    destinataire.email = adresse_actuelle(destinataire)
    objet = getattr(destinataire, destinataire.categorie.lower())
    if objet is not None:
        destinataire.interlocuteur = interlocuteur_destinataire(destinataire.categorie, objet, destinataire.email)
    if not destinataire.email or sans_adresse_simulee(destinataire.email):  # recette : « Aucune adresse e-mail »
        return destinataire, None, []
    sujet, texte = objet_et_texte(organisme, envoi.session, destinataire, elements)
    email = EmailMessage(sujet, texte, from_email=organisme.email_envoi, to=[destinataire.email],
                         reply_to=[organisme.email_envoi])
    pdfs = []
    for nom, contenu, type_mime, element in pieces_jointes(envoi, organisme, destinataire, elements, modeles,
                                                           apprenants):
        email.attach(nom, contenu, type_mime)
        if element is not None:
            pdfs.append(DocumentEnvoye(envoi=envoi, destinataire=destinataire, element=element, nom=nom,
                                       fichier=contenu))
    return destinataire, email, pdfs


def preparer(envoi, destinataires=None):
    """[(destinataire, e-mail ou None, PDF à conserver)] pour les destinataires donnés (tous par défaut) ;
    EnvoiImpossible (adresse du centre, serveur, document) : rien ne part."""
    session = envoi.session
    organisme = getattr(session.formation.proprietaire, 'organisme', None)
    if organisme is None or not organisme.email_envoi:
        raise EnvoiImpossible(MOTIF_ADRESSE_CENTRE)
    if not settings.ENVOI_EMAILS_ACTIF:
        raise EnvoiImpossible(MOTIF_SERVEUR_ABSENT)
    bloque = document_de_fin_dans_envoi(envoi)
    if bloque:  # SCRUM-274 (RG-E33) : envoi programmé parti trop tôt : « Non envoyé » avec ce motif
        raise EnvoiImpossible(bloque)
    elements = list(envoi.elements.all())
    contexte = (envoi, organisme, elements, _modeles(envoi, elements),
                list(session.apprenants.select_related('entreprise_cliente').order_by('nom', 'prenom', 'id')))
    if destinataires is None:
        destinataires = envoi.destinataires.all()
    return [_preparer_destinataire(contexte, d)
            for d in destinataires.select_related('apprenant', 'formateur', 'entreprise')]


def motif_refus(erreur, adresse):
    """Motif d'une adresse refusée par le serveur d'e-mails, d'après son code (jamais le message brut)."""
    code = erreur.recipients.get(adresse, (0, b''))[0]
    if code == 552:
        return MOTIF_BOITE_PLEINE
    if code in (550, 551, 553):
        return MOTIF_ADRESSE_INTROUVABLE
    return MOTIF_ADRESSE_REFUSEE


def _expedier_un(connexion, destinataire, email, partis):
    """Envoie un e-mail ; le résultat est noté sur le destinataire. Serveur indisponible avant tout départ : l'erreur
    remonte (l'envoi entier ne part pas, comme avant la SCRUM-208)."""
    if email is None:
        destinataire.statut, destinataire.motif_echec = DStatut.ECHEC, MOTIF_AUCUNE_ADRESSE
        return
    simule = echec_simule(destinataire.email)  # recette (dev, qualif) : adresse réservée, rien ne part
    if simule:
        destinataire.statut, destinataire.motif_echec = DStatut.ECHEC, MOTIFS_SIMULES[simule]
        return
    try:
        connexion.send_messages([email])
        destinataire.statut, destinataire.motif_echec = DStatut.ENVOYE, ''
    except SMTPRecipientsRefused as e:
        destinataire.statut, destinataire.motif_echec = DStatut.ECHEC, motif_refus(e, destinataire.email)
    except OSError:  # dont SMTPException
        if not partis:
            raise
        destinataire.statut, destinataire.motif_echec = DStatut.ECHEC, MOTIF_SERVEUR_REFUS


def _expedier_tous(prepares):
    """Envoie chaque e-mail séparément : un échec n'empêche pas les autres de partir. Renvoie (destinataires, PDF des
    e-mails partis)."""
    partis, pdfs = [], []
    with mail.mailers.default as connexion:
        for destinataire, email, pdfs_destinataire in prepares:
            _expedier_un(connexion, destinataire, email, partis)
            if destinataire.statut == DStatut.ENVOYE:
                partis.append(destinataire)
                pdfs.extend(pdfs_destinataire)
    return [d for d, _, _ in prepares], pdfs


def _enregistrer(destinataires, pdfs):
    """Résultat de chaque destinataire, date d'envoi des partis, PDF partis (SCRUM-174 : fichier exact reçu)."""
    depart = timezone.now()
    for d in destinataires:
        d.date_envoi = depart if d.statut == DStatut.ENVOYE else d.date_envoi
    EnvoiDestinataire.objects.bulk_update(destinataires, ['email', 'interlocuteur', 'statut', 'motif_echec',
                                                          'date_envoi'])
    for pdf in pdfs:
        pdf.date_envoi = depart
    DocumentEnvoye.objects.filter(destinataire__in=[p.destinataire for p in pdfs]).delete()  # renvoi
    DocumentEnvoye.objects.bulk_create(pdfs)


def _apres_depart(envoi, destinataires):
    """Plus de rappel (SCRUM-203) ; des échecs : notification pour l'utilisateur qui a créé l'envoi (SCRUM-208)."""
    retirer_non_lues(envoi)
    echecs = sum(1 for d in destinataires if d.statut == DStatut.ECHEC)
    if echecs:
        notifier_echecs(envoi, echecs)


def expedier(envoi):
    """Expédie l'envoi et enregistre son statut (Envoyé, ou Non envoyé et sa raison), l'heure de départ, le résultat
    de chaque destinataire (SCRUM-208) et les PDF partis."""
    erreur_serveur, nombre = None, 0
    try:
        destinataires, pdfs = _expedier_tous(preparer(envoi))
        envoi.statut, envoi.motif_non_envoi = Statut.ENVOYE, ''
        envoi.reporte_lendemain = False  # SCRUM-202 : parti, plus de mention « Date conseillée dépassée »
        _enregistrer(destinataires, pdfs)
        nombre = sum(1 for d in destinataires if d.statut == DStatut.ENVOYE)
        _apres_depart(envoi, destinataires)
    except EnvoiImpossible as e:
        envoi.statut, envoi.motif_non_envoi = Statut.NON_ENVOYE, e.motif
    except OSError as e:  # dont SMTPException
        erreur_serveur = type(e).__name__
        envoi.statut, envoi.motif_non_envoi = Statut.NON_ENVOYE, MOTIF_SERVEUR_REFUS
    if erreur_serveur:
        # Type d'erreur seulement, hors du bloc except : le message du serveur peut contenir des adresses (jamais
        # de données personnelles dans les logs)
        logger.error('Envoi automatique refusé par le serveur d’e-mails',
                     extra={'envoi': envoi.pk, 'errorType': erreur_serveur})
    envoi.date_envoi_reelle = timezone.now()
    envoi.save(update_fields=['statut', 'motif_non_envoi', 'date_envoi_reelle', 'reporte_lendemain'])
    logger.info('Envoi automatique traité', extra={'envoi': envoi.pk, 'statut': envoi.statut, 'nombre': nombre})
    return envoi.statut


def envois_dus(maintenant=None):
    """Envois « Automatique » encore programmés dont la date et l'heure (Paris) sont arrivées. « Me le rappeler » et
    les envois supprimés ne partent jamais (critère 4)."""
    maintenant = maintenant or maintenant_paris()
    arrive = Q(date_envoi__lt=maintenant.date()) | Q(date_envoi=maintenant.date(), heure_envoi__lte=maintenant.time())
    # SCRUM-202 : un envoi sans fichier ou bloqué ne part pas
    return envois_prets(Envoi.objects.filter(arrive, mode=Envoi.Mode.AUTOMATIQUE, statut=Statut.PROGRAMME))


def envoyer_les_envois_dus(maintenant=None):
    """Expédie chaque envoi dû, verrouillé pendant son expédition (un autre serveur passe au suivant). Renvoie le
    nombre d'envois traités. SCRUM-202 : d'abord, débloque les envois du plan type dont un destinataire existe
    maintenant (une entreprise ajoutée à la fiche d'un apprenant, par exemple)."""
    plan_type_service.debloquer_tous()
    traites = 0
    for pk in list(envois_dus(maintenant).values_list('pk', flat=True)):
        with transaction.atomic():
            envoi = (envois_dus(maintenant).select_for_update(skip_locked=True, of=('self',))
                     .select_related('session__formation__proprietaire__organisme', 'cree_par').filter(pk=pk).first())
            if envoi is not None:
                expedier(envoi)
                traites += 1
    return traites


# ---- SCRUM-176 : envoyer moi-même un envoi programmé ----

def envoyer_maintenant(utilisateur, session_id, envoi_id):
    """POST …/envois/<envoi>/envoyer : le centre déclenche lui-même un envoi pas encore parti (« Automatique » ou « Me
    le rappeler », programmé ou « Non envoyé »), avec l'e-mail de la SCRUM-175. Verrouillé pendant l'expédition : s'il
    part en même temps tout seul, on attend la fin puis 409 ENVOI_DEJA_PARTI. Parti, il ne repart plus à sa date ;
    s'il ne peut pas partir : « Non envoyé » et sa raison, comme au départ automatique (décision BA). 400
    DOCUMENT_FORMATEUR / CONVENTION_PARTICULIER / CONTRAT_ENTREPRISE (mêmes contrôles qu'à la programmation : rien ne
    part, l'envoi reste tel quel). 404 SESSION_INTROUVABLE (autre centre), ENVOI_INTROUVABLE."""
    session = session_service._session_du_centre(utilisateur, session_id)
    envoi_service._envoi_de_la_session(session, envoi_id)
    with transaction.atomic():
        envoi = (Envoi.objects.select_for_update(of=('self',))
                 .select_related('session__formation__proprietaire__organisme', 'cree_par').get(pk=envoi_id))
        envoi_service._pas_encore_parti(envoi)
        envoi_service.controler_avant_envoi(envoi)  # règles convention / contrat : bloqué, rien ne part
        expedier(envoi)
    return Envoi.objects.prefetch_related('elements', 'destinataires').get(pk=envoi.pk)


# ---- SCRUM-208 : renvoyer aux destinataires en échec ----

def renvoyer(utilisateur, session_id, envoi_id):
    """POST …/envois/<envoi>/renvoyer : renvoie l'e-mail uniquement aux destinataires en échec, avec l'adresse actuelle
    de leur fiche ; les autres ne reçoivent rien. Nouvel échec : il reste marqué (nouvelle notification). 409
    AUCUN_ECHEC (rien à renvoyer), 400 RENVOI_IMPOSSIBLE (adresse du centre, serveur, document : rien ne part), 404
    SESSION_INTROUVABLE (autre centre), ENVOI_INTROUVABLE."""
    session = session_service._session_du_centre(utilisateur, session_id)
    envoi_service._envoi_de_la_session(session, envoi_id)
    with transaction.atomic():
        envoi = (Envoi.objects.select_for_update(of=('self',))
                 .select_related('session__formation__proprietaire__organisme', 'cree_par').get(pk=envoi_id))
        cibles = envoi.destinataires.filter(statut=DStatut.ECHEC)
        if envoi.statut != Statut.ENVOYE or not cibles.exists():
            raise ErreurMetier('AUCUN_ECHEC', 'Aucun destinataire en échec à renvoyer.', 409)
        try:
            destinataires, pdfs = _expedier_tous(preparer(envoi, cibles))
        except EnvoiImpossible as e:
            raise ErreurMetier('RENVOI_IMPOSSIBLE', e.motif, 400) from None
        except OSError:  # dont SMTPException ; jamais le message du serveur (adresses)
            raise ErreurMetier('RENVOI_IMPOSSIBLE', MOTIF_SERVEUR_REFUS, 400) from None
        _enregistrer(destinataires, pdfs)
        _apres_depart(envoi, destinataires)
    return Envoi.objects.prefetch_related('elements', 'destinataires').get(pk=envoi.pk)


# ---- Planificateur (un par processus serveur) ----

_demarre = threading.Event()


def _boucle():
    while _demarre.is_set():
        erreur = None
        try:
            close_old_connections()
            envoyer_les_envois_dus()
            creer_les_rappels()  # SCRUM-203 : notifications des envois « Me le rappeler »
            envoyer_les_rappels_emargement()  # SCRUM-269 (RG-E14) : rappel aux apprenants qui n'ont pas signé
            cloturer_les_feuilles_dues()  # SCRUM-271 (RG-E20) : clôture automatique 30 minutes après la fin
            produire_les_manquants()  # SCRUM-271 (2/2) : PDF et preuves des feuilles clôturées qui n'en ont pas
            alerter_pas_ouvertes()  # SCRUM-273 (RG-E30) : demi-journée pas ouverte 15 minutes après le début
        except Exception as e:  # noqa: BLE001 : la boucle ne doit jamais s'arrêter
            erreur = type(e).__name__
        finally:
            close_old_connections()
        if erreur:  # type d'erreur seulement (jamais le message, qui peut contenir des données personnelles)
            logger.error('Envois automatiques : erreur', extra={'errorType': erreur})
        time.sleep(INTERVALLE_SECONDES)


def demarrer_planificateur():
    """Démarre la vérification des envois toutes les minutes (gunicorn : chaque worker ; runserver : en local). Une
    seule fois par processus."""
    if _demarre.is_set():
        return False
    _demarre.set()
    threading.Thread(target=_boucle, name='envois-automatiques', daemon=True).start()
    return True
