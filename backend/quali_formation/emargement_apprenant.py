"""Émargement, lot C : SCRUM-268 (E4, RG-E05, RG-E09 à RG-E12, RG-E18, RG-E24) : l'apprenant signe sa présence depuis
son téléphone en scannant le QR code, sans compte ni application.

- Le QR code ne vaut que quelques secondes (RG-E07) : il sert seulement à entrer. Le scan donne au téléphone un
  laissez-passer pour cette demi-journée (30 minutes au plus, jamais après l'heure de fin, RG-E08).
- Première identification (RG-E09) : l'apprenant choisit son nom dans la liste de la feuille, puis saisit le code à
  6 chiffres reçu sur l'e-mail de sa fiche (10 minutes, 3 essais). Demandes de code limitées (décision BA du
  05/12/2026) : 1 par minute, 5 par heure et par apprenant.
- Téléphone reconnu (RG-E10) : cookie sécurisé (HttpOnly, HTTPS), un par session, jusqu'à la fin du dernier jour ;
  le serveur ne garde que son empreinte. Un téléphone = un apprenant ; un apprenant = un téléphone (le dernier
  identifié remplace l'ancien, décision BA du 05/12/2026). « Ce n'est pas moi » retire le lien.
- Signature (RG-E11, RG-E12) : au doigt, non vide, une seule fois par demi-journée, avec ses preuves (RG-E24) : heure
  du serveur, mode QR code, appareil (système et navigateur), adresse IP. Statut « Présent » (retard : SCRUM-270).
- RG-E18 : seul l'apprenant identifié signe pour lui-même ; aucune route ne permet de signer pour un autre.

Journaux : jamais de nom, d'e-mail, de code, de jeton, de cookie ni d'adresse IP."""

import hashlib
import ipaddress
import re
import secrets
from datetime import datetime, time, timedelta

from django.conf import settings
from django.core import signing
from django.core.mail import EmailMessage
from django.db import IntegrityError, transaction
from django.utils import timezone
from django.utils.crypto import constant_time_compare, salted_hmac

from quali_formation import emargement
from quali_formation.documents_session import date_fr, heure_fr
from quali_formation.emargement import (
    _cle,
    _personne,
    _refus,
    apprenants_de,
    controler_periode_signature,
    controler_signature,
    heure_signature,
    organisme_de,
    scanner,
)
from quali_formation.logging.log_metier import log_metier
from quali_formation.models import (
    CodeIdentification,
    FeuilleEmargement,
    SignatureApprenant,
    TelephoneReconnu,
)

SEL_ACCES = 'quali_formation.emargement.acces'
SEL_CODE = 'quali_formation.emargement.code'
ACCES_SECONDES = 30 * 60
CODE_VALIDITE = timedelta(minutes=10)
CODE_ESSAIS = 3
ATTENTE_CODE = timedelta(minutes=1)
CODES_PAR_HEURE = 5
PREFIXE_COOKIE = 'emargement_telephone_'

# Étapes de l'écran du téléphone
CHOISIR, SIGNER, DEJA_SIGNE, AUTRE_GROUPE, SIGNE = 'CHOISIR', 'SIGNER', 'DEJA_SIGNE', 'AUTRE_GROUPE', 'SIGNE'


def _heure_lisible(signature):
    """« 9 h 04 » (messages du serveur, RG-E12)."""
    return heure_signature(signature).replace('h', ' h ')


def email_masque(email):
    """« p•••@gmail.com » : l'apprenant reconnaît sa boîte sans que l'e-mail soit montré à qui choisit ce nom
    (décision BA du 05/12/2026)."""
    local, _, domaine = email.partition('@')
    return f'{local[:1]}•••@{domaine}'


# ---- Laissez-passer de la demi-journée ----

def laissez_passer(feuille):
    return signing.dumps({'p': feuille.pk}, key=_cle(), salt=SEL_ACCES)


def ouvrir_laissez_passer(acces, a=None):
    """La feuille d'un laissez-passer encore valable (30 minutes après le scan), pendant la période de signature."""
    try:
        contenu = signing.loads(acces, key=_cle(), salt=SEL_ACCES, max_age=ACCES_SECONDES)
        feuille = FeuilleEmargement.objects.select_related('session__formation').get(pk=contenu['p'])
    except signing.SignatureExpired:
        raise _refus('ACCES_EXPIRE', 'Le temps pour signer est écoulé. Scannez à nouveau le QR code affiché à l’écran.',
                     410) from None
    except (signing.BadSignature, KeyError, TypeError, ValueError, FeuilleEmargement.DoesNotExist):
        raise _refus('ACCES_INVALIDE', 'Scannez le QR code affiché à l’écran.', 404) from None
    controler_periode_signature(feuille, a)
    return feuille


# ---- Téléphone reconnu (cookie) ----

def nom_cookie(session):
    return f'{PREFIXE_COOKIE}{session.pk}'


def _empreinte_telephone(numero):
    return hashlib.sha256(numero.encode()).hexdigest()


def telephone(feuille, numero):
    """Le lien téléphone → apprenant de la session, d'après le numéro du cookie (None si inconnu)."""
    if not numero:
        return None
    return (TelephoneReconnu.objects.select_related('apprenant')
            .filter(session=feuille.session, empreinte=_empreinte_telephone(numero)).first())


def fin_de_session(session):
    """RG-E10 : le téléphone est reconnu jusqu'à la fin du dernier jour de la session."""
    return timezone.make_aware(datetime.combine(session.date_fin, time(23, 59, 59)))


# ---- Ce que montre le téléphone ----

def _entreprise(apprenant):
    return apprenant.entreprise_cliente.raison_sociale if apprenant.entreprise_cliente_id else apprenant.entreprise


def etat(feuille, tel):
    """L'étape du téléphone : choisir son nom (pas encore reconnu), signer, déjà signé (RG-E12), ou pas sur cette
    feuille (téléphone d'un apprenant retiré ou d'un autre groupe)."""
    base = {'formation': feuille.session.formation.intitule, 'date_libelle': date_fr(feuille.date),
            'periode_libelle': feuille.get_periode_display(), 'heure_fin': heure_fr(feuille.heure_fin)}
    if tel is None:
        return {**base, 'etape': CHOISIR, 'apprenants': [
            {'id': ap.pk, 'nom': _personne(ap), 'entreprise': _entreprise(ap)} for ap in apprenants_de(feuille)]}
    apprenant = tel.apprenant
    if not apprenants_de(feuille).filter(pk=apprenant.pk).exists():
        return {**base, 'etape': AUTRE_GROUPE}
    signature = SignatureApprenant.objects.filter(feuille=feuille, apprenant=apprenant).first()
    if signature:
        return {**base, 'etape': DEJA_SIGNE, 'prenom': apprenant.prenom, 'signe_a': heure_signature(signature)}
    return {**base, 'etape': SIGNER, 'prenom': apprenant.prenom}


# ---- Code à 6 chiffres (RG-E09) ----

def _empreinte_code(apprenant, code):
    return salted_hmac(SEL_CODE, f'{apprenant.pk}:{code}', secret=_cle(), algorithm='sha256').hexdigest()


def _apprenant_de_la_feuille(feuille, apprenant_id):
    try:
        apprenant = apprenants_de(feuille).filter(pk=int(apprenant_id)).first()
    except (TypeError, ValueError):
        apprenant = None
    if apprenant is None:
        raise _refus('APPRENANT_INTROUVABLE', 'Choisissez votre nom dans la liste.', 404)
    return apprenant


def _texte_code(feuille, apprenant, code):
    return (f'Bonjour {apprenant.prenom},\n\nVotre code pour signer votre présence à la formation '
            f'« {feuille.session.formation.intitule} » : {code}\n\nIl est valable 10 minutes. Si vous n’avez rien '
            f'demandé, ignorez ce message.\n\n{organisme_de(feuille.session).raison_sociale}')


def envoyer_code(feuille, apprenant, code):
    """Le code par e-mail, depuis l'adresse du centre (comme les autres e-mails) ; False s'il ne peut pas partir."""
    organisme = organisme_de(feuille.session)
    if not (organisme.email_envoi and settings.ENVOI_EMAILS_ACTIF):
        return False
    email = EmailMessage(f'Votre code d’émargement · {feuille.session.formation.intitule}',
                         _texte_code(feuille, apprenant, code), from_email=organisme.email_envoi, to=[apprenant.email],
                         reply_to=[organisme.email_envoi])
    try:
        email.send()
    except OSError:
        return False
    return True


def demander_code(feuille, tel, apprenant_id, a=None):
    a = a or emargement.maintenant()
    if tel is not None:
        raise _refus('TELEPHONE_DEJA_LIE', 'Ce téléphone est déjà lié à un apprenant. Touchez « Ce n’est pas moi » '
                                           'pour changer.', 409)
    apprenant = _apprenant_de_la_feuille(feuille, apprenant_id)
    if not apprenant.email:
        raise _refus('SANS_EMAIL', 'Votre fiche n’a pas d’adresse e-mail : vous ne pouvez pas signer. Contactez votre '
                                   'organisme de formation pour la compléter.')
    codes = CodeIdentification.objects.filter(session=feuille.session, apprenant=apprenant)
    if codes.filter(cree_le__gt=a - ATTENTE_CODE).exists():
        raise _refus('ATTENDRE', 'Un code vient d’être envoyé. Attendez 1 minute avant d’en demander un nouveau.', 429)
    if codes.filter(cree_le__gt=a - timedelta(hours=1)).count() >= CODES_PAR_HEURE:
        raise _refus('TROP_DE_DEMANDES', 'Trop de demandes de code. Prévenez votre formateur.', 429)
    code = f'{secrets.randbelow(10 ** 6):06d}'
    if not envoyer_code(feuille, apprenant, code):
        raise _refus('ENVOI_IMPOSSIBLE', 'Le code n’a pas pu être envoyé. Prévenez votre formateur.')
    codes.filter(utilise=False).update(utilise=True)  # seul le dernier code compte
    CodeIdentification.objects.create(session=feuille.session, apprenant=apprenant, cree_le=a,
                                      empreinte=_empreinte_code(apprenant, code))
    return {'apprenant': apprenant.pk, 'email_masque': email_masque(apprenant.email)}


def _essayer_code(feuille, apprenant, code, a):
    """Le dernier code de l'apprenant : 'BON', 'PERIME' ou le nombre d'essais restants. Hors exception, pour que
    l'essai raté reste compté."""
    with transaction.atomic():
        dernier = (CodeIdentification.objects.select_for_update()
                   .filter(session=feuille.session, apprenant=apprenant, utilise=False).last())
        if dernier is None or dernier.essais >= CODE_ESSAIS or a - dernier.cree_le > CODE_VALIDITE:
            return 'PERIME'
        if constant_time_compare(_empreinte_code(apprenant, str(code).strip()), dernier.empreinte):
            dernier.utilise = True
            dernier.save(update_fields=['utilise'])
            return 'BON'
        dernier.essais += 1
        dernier.save(update_fields=['essais'])
        return CODE_ESSAIS - dernier.essais


def verifier_code(feuille, tel, apprenant_id, code, a=None):
    """RG-E09, RG-E10 : bon code : le téléphone est reconnu pour cet apprenant (nouveau numéro, l'ancien téléphone de
    l'apprenant ne l'est plus). Renvoie (numéro du cookie, état)."""
    a = a or emargement.maintenant()
    if tel is not None:
        raise _refus('TELEPHONE_DEJA_LIE', 'Ce téléphone est déjà lié à un apprenant. Touchez « Ce n’est pas moi » '
                                           'pour changer.', 409)
    apprenant = _apprenant_de_la_feuille(feuille, apprenant_id)
    resultat = _essayer_code(feuille, apprenant, code, a)
    if resultat == 'PERIME':
        raise _refus('CODE_PERIME', 'Ce code n’est plus valable. Demandez un nouveau code.', 410)
    if resultat == 0:
        raise _refus('CODE_PERIME', 'Code incorrect 3 fois : ce code n’est plus valable. Demandez un nouveau code.', 410)
    if resultat != 'BON':
        raise _refus('CODE_FAUX', f'Code incorrect. Il vous reste {resultat} essai{"s" if resultat > 1 else ""}.')
    numero = secrets.token_urlsafe(32)
    with transaction.atomic():
        TelephoneReconnu.objects.filter(session=feuille.session, apprenant=apprenant).delete()
        tel = TelephoneReconnu.objects.create(session=feuille.session, apprenant=apprenant, cree_le=a,
                                              empreinte=_empreinte_telephone(numero))
    return numero, etat(feuille, tel)


# ---- Signature (RG-E11, RG-E12, RG-E24) ----

SYSTEMES = ((r'iPhone|iPad|iPod', r'OS (\d+)[_.](\d+)', 'iOS'), (r'Android', r'Android (\d+)(?:\.(\d+))?', 'Android'),
            (r'Windows', None, 'Windows'), (r'Mac OS X|Macintosh', None, 'macOS'), (r'CrOS', None, 'ChromeOS'),
            (r'Linux', None, 'Linux'))
NAVIGATEURS = (('SamsungBrowser', 'Samsung Internet'), ('Edg', 'Edge'), ('OPR', 'Opera'), ('Firefox', 'Firefox'),
               ('FxiOS', 'Firefox'), ('CriOS', 'Chrome'), ('Chrome', 'Chrome'), ('Safari', 'Safari'))


def appareil(navigateur_brut):
    """RG-E24 : système et navigateur lus dans le texte envoyé par le navigateur, « iOS 17.2 · Safari »."""
    texte = navigateur_brut or ''
    systeme = 'Système inconnu'
    for motif, version, nom in SYSTEMES:
        if re.search(motif, texte):
            trouve = re.search(version, texte) if version else None
            systeme = f'{nom} {".".join(v for v in trouve.groups() if v)}' if trouve else nom
            break
    navigateur = next((nom for motif, nom in NAVIGATEURS if motif in texte), 'Navigateur inconnu')
    return f'{systeme} · {navigateur}'


def adresse_ip(request):
    """RG-E24 : adresse du téléphone, transmise par la passerelle (X-Forwarded-For), à défaut celle de la connexion."""
    candidates = request.META.get('HTTP_X_FORWARDED_FOR', '').split(',') + [request.META.get('REMOTE_ADDR', '')]
    for candidate in candidates:
        try:
            return str(ipaddress.ip_address(candidate.strip()))
        except ValueError:
            continue
    return None


def _deja_signe(feuille, apprenant):
    existante = SignatureApprenant.objects.get(feuille=feuille, apprenant=apprenant)
    return _refus('DEJA_SIGNE', f'Vous avez déjà signé à {_heure_lisible(existante)}.', 409)


def signer(feuille, tel, signature, preuves, a=None, mode=SignatureApprenant.Mode.QR):
    """RG-E11 : signature non vide ; RG-E12 : une seule fois ; RG-E24 : preuves ; RG-E18 : seulement pour l'apprenant
    du téléphone reconnu. SCRUM-269 : `tel` peut aussi être l'apprenant du lien personnel (mode LIEN)."""
    a = a or emargement.maintenant()
    if tel is None:
        raise _refus('NON_IDENTIFIE', 'Identifiez-vous avant de signer : scannez à nouveau le QR code.', 401)
    situation = etat(feuille, tel)
    if situation['etape'] == AUTRE_GROUPE:
        raise _refus('AUTRE_GROUPE', 'Ce QR code n’est pas celui de votre groupe. Scannez le QR code affiché par le '
                                     'formateur de votre groupe.', 403)
    if situation['etape'] == DEJA_SIGNE:
        raise _deja_signe(feuille, tel.apprenant)
    image = controler_signature(signature, 'Signez avec le doigt dans le cadre pour confirmer votre présence.')
    retard = emargement.en_retard(feuille, a)  # SCRUM-270 (RG-E16) : décidé maintenant, avec le seuil d'aujourd'hui
    navigateur_brut = (preuves.get('navigateur') or '')[:500]
    try:
        with transaction.atomic():
            faite = SignatureApprenant.objects.create(
                feuille=feuille, apprenant=tel.apprenant, signature=image, signee_le=a, mode=mode, en_retard=retard,
                appareil=appareil(navigateur_brut)[:120], navigateur_brut=navigateur_brut, adresse_ip=preuves.get('ip'))
    except IntegrityError:  # deux envois en même temps : la première signature compte
        raise _deja_signe(feuille, tel.apprenant) from None
    return {**situation, 'etape': SIGNE, 'signe_a': heure_signature(faite)}


class PresenceService:
    """Les routes du téléphone : `numero` = numéro du cookie de la session (ou None)."""

    @log_metier("service", champs=["resultat.etape"], message="QR code scanné par un apprenant")
    def scanner(self, jeton, numero):
        feuille = scanner(jeton)
        return {**etat(feuille, telephone(feuille, numero)), 'acces': laissez_passer(feuille)}

    def etat(self, acces, numero):
        feuille = ouvrir_laissez_passer(acces)
        return etat(feuille, telephone(feuille, numero))

    @log_metier("service", champs=[], message="Code d'émargement envoyé à un apprenant")
    def demander_code(self, acces, numero, apprenant_id):
        feuille = ouvrir_laissez_passer(acces)
        return demander_code(feuille, telephone(feuille, numero), apprenant_id)

    @log_metier("service", champs=[], message="Téléphone d'un apprenant reconnu")
    def verifier_code(self, acces, numero, apprenant_id, code):
        """Renvoie (session, nouveau numéro, état)."""
        feuille = ouvrir_laissez_passer(acces)
        nouveau, situation = verifier_code(feuille, telephone(feuille, numero), apprenant_id, code)
        return feuille.session, nouveau, situation

    @log_metier("service", champs=[], message="Lien entre un téléphone et un apprenant retiré")
    def pas_moi(self, acces, numero):
        """RG-E10 : « Ce n'est pas moi » : le téléphone n'est plus lié ; retour au choix du nom."""
        feuille = ouvrir_laissez_passer(acces)
        tel = telephone(feuille, numero)
        if tel is not None:
            tel.delete()
        return feuille.session, etat(feuille, None)

    @log_metier("service", champs=["resultat.etape"], message="Présence signée par un apprenant")
    def signer(self, acces, numero, signature, preuves):
        feuille = ouvrir_laissez_passer(acces)
        return signer(feuille, telephone(feuille, numero), signature, preuves)


presence_service = PresenceService()
