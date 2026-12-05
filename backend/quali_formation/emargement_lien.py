"""Émargement, lot C : SCRUM-269 (E5, RG-E13, RG-E14, RG-E41, RG-E42) : lien personnel de secours et rappel automatique.

- Lien personnel (RG-E13) : un lien par apprenant et par demi-journée, déjà à son nom, sans code et non lié à un
  téléphone. Signé avec EMARGEMENT_CLE_LIENS (jamais gardé), il ne marche que pendant la période de signature
  (RG-E08) et 24 heures au plus. Envoyé par e-mail, depuis l'adresse du centre, par le formateur ou le gestionnaire
  quand la feuille est en cours et que l'apprenant n'a pas signé.
- Rappel automatique (RG-E14) : `rappel_minutes` après le début (Paramètres, RG-E34 ; 0 = désactivé), un e-mail avec
  son lien à chaque apprenant de la feuille qui n'a pas signé, une seule fois par apprenant et par feuille (décision BA
  du 05/12/2026 : même s'il a déjà reçu son lien). Envoyé par la boucle des envois automatiques, chaque feuille
  verrouillée pendant son traitement (un autre serveur passe à la suivante).
- À distance (RG-E41) : chaque apprenant reçoit son lien dès le lancement, et dès son ajout sur une feuille ouverte.
  Mixte (RG-E42) : rien d'automatique, QR code ou lien personnel au choix.
- Signature par lien : mêmes règles que par QR code (emargement_apprenant.signer), preuve en mode « lien » (RG-E24).

Journaux : jamais de lien, de nom, d'e-mail ni d'adresse IP."""

from datetime import timedelta
from types import SimpleNamespace

from django.conf import settings
from django.core import signing
from django.core.mail import EmailMessage
from django.db import transaction

from quali_formation import emargement
from quali_formation.documents_session import date_fr, heure_fr
from quali_formation.emargement import (
    EN_COURS,
    _cle,
    _moment,
    _personne,
    _refus,
    apprenants_de,
    controler_periode_signature,
    lien_invalide,
    organisme_de,
    signatures_de,
    statut,
)
from quali_formation.emargement_apprenant import etat, signer
from quali_formation.logging.log_metier import log_metier
from quali_formation.models import (
    FeuilleEmargement,
    LienEmargement,
    Session,
    SignatureApprenant,
)

Motif = LienEmargement.Motif
SEL_LIEN = 'quali_formation.emargement.lien_apprenant'
LIEN_VALIDITE_SECONDES = 24 * 60 * 60


def lien_apprenant(feuille, apprenant):
    return signing.dumps({'f': feuille.pk, 'a': apprenant.pk}, key=_cle(), salt=SEL_LIEN)


def chemin_lien(lien):
    return f'/emargement/lien/{lien}'


def liens_envoyes(feuille):
    """Les apprenants de la feuille qui ont déjà reçu leur lien (« Renvoyer le lien »)."""
    return set(feuille.liens.values_list('apprenant_id', flat=True))


def a_distance(feuille):
    """RG-E41 : demi-journée à distance (session Distanciel ou lieu changé pour cette demi-journée, RG-E50)."""
    return feuille.modalite == Session.Modalite.DISTANCIEL


# ---- Envoi par e-mail ----

def _texte(feuille, apprenant, adresse, rappel):
    demi = (f'{date_fr(feuille.date)} ({feuille.get_periode_display().lower()}, {heure_fr(feuille.heure_debut)} – '
            f'{heure_fr(feuille.heure_fin)})')
    debut = (f'Vous n’avez pas encore signé votre présence à la formation « {feuille.session.formation.intitule} » du '
             f'{demi}.' if rappel else
             f'Voici votre lien personnel pour signer votre présence à la formation '
             f'« {feuille.session.formation.intitule} » du {demi}.')
    return (f'Bonjour {apprenant.prenom},\n\n{debut} Signez avec le doigt sur votre téléphone, sans code :\n\n{adresse}\n\n'
            f'Il ne marche que pendant cette demi-journée, jusqu’à {heure_fr(feuille.heure_fin)}. Ne le transmettez pas : '
            f'il est à votre nom.\n\n{organisme_de(feuille.session).raison_sociale}')


def envoyer(feuille, apprenant, motif):
    """Envoie à l'apprenant son lien personnel et le note ; False si l'e-mail ne peut pas partir (pas d'adresse,
    adresse du centre vide, serveur d'e-mails absent, adresse de l'écran inconnue)."""
    organisme = organisme_de(feuille.session)
    if not (apprenant.email and organisme.email_envoi and settings.ENVOI_EMAILS_ACTIF and settings.ADRESSE_FRONTEND):
        return False
    adresse = f'{settings.ADRESSE_FRONTEND}{chemin_lien(lien_apprenant(feuille, apprenant))}'
    rappel = motif == Motif.RAPPEL
    objet = 'Rappel : signez votre présence' if rappel else 'Votre lien pour signer votre présence'
    email = EmailMessage(f'{objet} · {feuille.session.formation.intitule}', _texte(feuille, apprenant, adresse, rappel),
                         from_email=organisme.email_envoi, to=[apprenant.email], reply_to=[organisme.email_envoi])
    try:
        email.send()
    except OSError:
        return False
    LienEmargement.objects.create(feuille=feuille, apprenant=apprenant, envoye_le=emargement.maintenant(), motif=motif)
    return True


def envoyer_a_distance(feuille):
    """RG-E41 : au lancement d'une demi-journée à distance, chaque apprenant avec un e-mail reçoit son lien. Renvoie le
    nombre d'e-mails partis."""
    if not a_distance(feuille):
        return 0
    return sum(envoyer(feuille, ap, Motif.DISTANCE) for ap in apprenants_de(feuille))


def message_distance(feuille, envoyes):
    if not a_distance(feuille):
        return ''
    if not envoyes:
        return 'Demi-journée à distance : aucun lien personnel n’a pu être envoyé (adresses e-mail manquantes).'
    return (f'Demi-journée à distance : lien personnel envoyé par e-mail à {envoyes} apprenant'
            f'{"s" if envoyes > 1 else ""}.')


def ajoute_a_distance(feuille, apprenant):
    """RG-E41 : apprenant ajouté sur une feuille à distance déjà ouverte : il reçoit son lien. Le texte à ajouter au
    message de l'ajout ('' sinon)."""
    if not a_distance(feuille) or statut(feuille) != EN_COURS:
        return ''
    if envoyer(feuille, apprenant, Motif.DISTANCE):
        return ' Son lien personnel lui a été envoyé par e-mail.'
    return ' Son lien personnel n’a pas pu être envoyé (pas d’adresse e-mail).'


def envoyer_lien(feuille, apprenant_id):
    """RG-E13 : « Envoyer le lien » (formateur ou gestionnaire), seulement sur une feuille en cours, pour un apprenant
    de la feuille qui n'a pas signé et qui a un e-mail. Renvoie le message de confirmation."""
    apprenant = apprenants_de(feuille).filter(pk=apprenant_id if str(apprenant_id or '').isdigit() else None).first()
    if apprenant is None:
        raise _refus('APPRENANT_INTROUVABLE', 'Cet apprenant n’est pas sur la feuille.', 404)
    if statut(feuille) != EN_COURS:
        raise _refus('PAS_EN_COURS', 'Le lien s’envoie seulement quand la demi-journée est en cours.')
    controler_periode_signature(feuille)
    if apprenant.pk in signatures_de(feuille):
        raise _refus('DEJA_SIGNE', f'{_personne(apprenant)} a déjà signé.', 409)
    if not apprenant.email:
        raise _refus('SANS_EMAIL', f'{_personne(apprenant)} n’a pas d’adresse e-mail : complétez sa fiche.')
    if not envoyer(feuille, apprenant, Motif.MANUEL):
        raise _refus('ENVOI_IMPOSSIBLE', 'Le lien n’a pas pu être envoyé : vérifiez l’adresse e-mail du centre '
                                         '(Paramètres).')
    return f'Lien personnel envoyé à {_personne(apprenant)}.'


# ---- Rappel automatique (RG-E14) ----

def _rappel_du(feuille, a):
    delai = organisme_de(feuille.session).emargement_rappel_minutes
    if not delai or statut(feuille, a) != EN_COURS:
        return False
    return _moment(feuille.date, feuille.heure_debut) + timedelta(minutes=delai) <= a < _moment(feuille.date, feuille.heure_fin)


@log_metier("service", champs=["feuille_id", "resultat"], message="Rappel d'émargement : {resultat} e-mail(s)")
def _rappeler(feuille_id, feuille, a):
    deja = set(feuille.liens.filter(motif=Motif.RAPPEL).values_list('apprenant_id', flat=True))
    signes = signatures_de(feuille)
    return sum(envoyer(feuille, ap, Motif.RAPPEL) for ap in apprenants_de(feuille)
               if ap.pk not in deja and ap.pk not in signes and ap.email)


def envoyer_les_rappels(a=None):
    """Appelé chaque minute par la boucle des envois automatiques : les feuilles ouvertes du jour dont le rappel est dû.
    Renvoie le nombre d'e-mails partis."""
    a = a or emargement.maintenant()
    envoyes = 0
    candidates = FeuilleEmargement.objects.filter(date=a.date(), ouverte_le__isnull=False, cloturee_le__isnull=True)
    for pk in candidates.values_list('pk', flat=True):
        with transaction.atomic():
            feuille = (FeuilleEmargement.objects.select_for_update(skip_locked=True, of=('self',))
                       .select_related('session__formation').filter(pk=pk).first())
            if feuille is not None and _rappel_du(feuille, a):
                envoyes += _rappeler(feuille.pk, feuille, a)
    return envoyes


# ---- Page du lien personnel (téléphone de l'apprenant) ----

def ouvrir(lien, a=None):
    """(feuille, apprenant) d'un lien valable, pendant la période de signature ; 404 LIEN_INVALIDE (lien faux, trop
    ancien, apprenant retiré de la feuille), 409 PAS_OUVERTE, 410 TERMINEE."""
    try:
        contenu = signing.loads(lien, key=_cle(), salt=SEL_LIEN, max_age=LIEN_VALIDITE_SECONDES)
        feuille = FeuilleEmargement.objects.select_related('session__formation').get(pk=contenu['f'])
    except (signing.BadSignature, KeyError, TypeError, ValueError, FeuilleEmargement.DoesNotExist):
        raise lien_invalide() from None
    apprenant = apprenants_de(feuille).filter(pk=contenu.get('a')).first()
    if apprenant is None:
        raise lien_invalide()
    controler_periode_signature(feuille, a)
    return feuille, apprenant


class LienApprenantService:
    """Routes du lien personnel : l'étape (signer, déjà signé) et la signature, en mode « lien »."""

    def etat(self, lien):
        feuille, apprenant = ouvrir(lien)
        return etat(feuille, SimpleNamespace(apprenant=apprenant))

    @log_metier("service", champs=["resultat.etape"], message="Présence signée par lien personnel")
    def signer(self, lien, signature, preuves):
        feuille, apprenant = ouvrir(lien)
        return signer(feuille, SimpleNamespace(apprenant=apprenant), signature, preuves,
                      mode=SignatureApprenant.Mode.LIEN)


lien_apprenant_service = LienApprenantService()
