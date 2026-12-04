"""Émargement d'une session, lot A (épic SCRUM-10, RG-E01 à RG-E08, RG-E15, RG-E34, RG-E35, RG-E46, RG-E47) :
signature électronique simple faite dans Quali-formation, sans Yousign (RG-E01).

- SCRUM-250 : une feuille par demi-journée (matin, après-midi), créée et tenue à jour à partir des dates de la session
  (RG-E02, RG-E35), avec les horaires par défaut des Paramètres (décision BA du 04/12/2026 : pas de planning par
  demi-journée) et le premier formateur de la session par ordre alphabétique (RG-E03, décision BA du 04/12/2026).
  Pas de feuille le samedi ni le dimanche. Statuts : À venir, À lancer, En cours, Clôturée, Non émargée (RG-E15).
- SCRUM-251 : lien personnel du formateur, sans compte, signé, valable de la veille du premier jour à la fin de la
  session (RG-E04) ; envoyé par e-mail dès qu'il est ajouté à la session, et « Renvoyer le lien ».
- SCRUM-252 : lancement par la signature du formateur, de 15 minutes avant le début jusqu'à l'heure de fin (RG-E06),
  puis QR code qui change toutes les 5 secondes et ne vaut que pour cette demi-journée (RG-E07, RG-E08).

Liens et QR codes signés avec EMARGEMENT_CLE_LIENS (backend/.env, secret de la plateforme). Journaux : jamais de
nom, d'e-mail, de lien ni de jeton."""

import base64
import binascii
from datetime import datetime, timedelta

from django.conf import settings
from django.core import signing
from django.core.mail import EmailMessage
from django.db import transaction
from django.utils import timezone

from quali_formation.documents_session import date_fr, heure_fr
from quali_formation.logging.log_metier import log_metier
from quali_formation.models import (
    FeuilleEmargement,
    Formateur,
    Organisme,
    Session,
    Utilisateur,
)
from quali_formation.services import ErreurMetier, session_service

Periode = FeuilleEmargement.Periode
CHAMP_ORGANISME = 'utilisateur.organisme_id'

# RG-E15 : statuts de la feuille
A_VENIR, A_LANCER, EN_COURS, CLOTUREE, NON_EMARGEE = 'A_VENIR', 'A_LANCER', 'EN_COURS', 'CLOTUREE', 'NON_EMARGEE'
LIBELLES_STATUTS = {A_VENIR: 'À venir', A_LANCER: 'À lancer', EN_COURS: 'En cours', CLOTUREE: 'Clôturée',
                    NON_EMARGEE: 'Non émargée'}
AVANCE_LANCEMENT = timedelta(minutes=15)  # RG-E06
# RG-E07 : un QR code toutes les 5 secondes, accepté encore un peu après (le temps de scanner)
QR_RENOUVELLEMENT_SECONDES = 5
QR_VALIDITE_SECONDES = 15
SEL_FORMATEUR = 'quali_formation.emargement.formateur'
SEL_QR = 'quali_formation.emargement.qr'
# Signature dessinée : image PNG, 300 Ko au plus
PREFIXE_PNG = 'data:image/png;base64,'
TAILLE_MAX_SIGNATURE = 300_000
PNG = b'\x89PNG'

# RG-E34 : valeurs autorisées des paramètres
RETARDS = (5, 10, 15, 30)
RAPPELS = (0, 5, 10, 15)
ALERTES = (1, 2, 3)


def _refus(code, message, statut_http=400):
    return ErreurMetier(code, message, statut_http)


def lien_invalide():
    return _refus('LIEN_INVALIDE', 'Ce lien n’est plus valable. Demandez un nouveau lien à l’organisme de formation.', 404)


def _cle():
    if not settings.EMARGEMENT_CLE_LIENS:
        raise _refus('EMARGEMENT_NON_CONFIGURE', 'L’émargement n’est pas encore configuré sur ce serveur.', 503)
    return settings.EMARGEMENT_CLE_LIENS


def maintenant():
    return timezone.localtime()


def _moment(jour, heure):
    return timezone.make_aware(datetime.combine(jour, heure))


# ---- Paramètres (RG-E34) ----

def horaires(organisme, periode):
    """Horaires par défaut d'une demi-journée (Paramètres › Émargement)."""
    if periode == Periode.MATIN:
        return organisme.emargement_matin_debut, organisme.emargement_matin_fin
    return organisme.emargement_apres_midi_debut, organisme.emargement_apres_midi_fin


def organisme_de(session):
    """Le centre de la session (celui du compte qui a créé la formation) ; valeurs par défaut s'il n'en a pas."""
    return getattr(session.formation.proprietaire, 'organisme', None) or Organisme()


# ---- Feuilles (SCRUM-250) ----

def jours_de_formation(session):
    """RG-E02 : du premier au dernier jour de la session, sans le samedi ni le dimanche."""
    jours, jour = [], session.date_debut
    while jour <= session.date_fin:
        if jour.weekday() < 5:
            jours.append(jour)
        jour += timedelta(days=1)
    return jours


def formateur_par_defaut(session):
    """RG-E03 : le premier formateur de la session, par ordre alphabétique (décision BA du 04/12/2026)."""
    return session.formateurs.order_by('nom', 'prenom', 'id').first()


def _valeurs_feuille(session, organisme, periode):
    debut, fin = horaires(organisme, periode)
    return {'heure_debut': debut, 'heure_fin': fin, 'modalite': session.modalite, 'lieu': session.lieu or '',
            'lien_classe_virtuelle': session.lien_classe_virtuelle or ''}


def _mettre_a_jour(feuille, valeurs, formateurs, defaut):
    """Feuille pas encore lancée : elle suit la session. Elle garde son formateur tant qu'il est affecté à la session
    (remplaçant choisi pour la demi-journée, lot B) ; sinon, le formateur par défaut (RG-E35)."""
    if feuille.formateur_id not in formateurs:
        valeurs = {**valeurs, 'formateur': defaut}
    if any(getattr(feuille, champ) != valeur for champ, valeur in valeurs.items()):
        for champ, valeur in valeurs.items():
            setattr(feuille, champ, valeur)
        feuille.save()


@transaction.atomic
def synchroniser(session):
    """RG-E02, RG-E35 : crée les feuilles qui manquent ; les feuilles pas encore lancées suivent la session (dates,
    horaires, lieu, formateur) ; celles d'un jour retiré disparaissent si elles n'ont pas été lancées. Une feuille
    lancée ne change plus."""
    organisme = organisme_de(session)
    formateurs = set(session.formateurs.values_list('pk', flat=True))
    defaut = formateur_par_defaut(session)
    attendues = {(jour, periode) for jour in jours_de_formation(session) for periode in Periode.values}
    existantes = {(f.date, f.periode): f for f in session.feuilles_emargement.select_for_update()}
    for cle, feuille in existantes.items():
        if feuille.lancee:
            continue
        if cle not in attendues:
            feuille.delete()
            continue
        _mettre_a_jour(feuille, _valeurs_feuille(session, organisme, feuille.periode), formateurs, defaut)
    for jour, periode in sorted(attendues - set(existantes)):
        FeuilleEmargement.objects.create(session=session, date=jour, periode=periode, formateur=defaut,
                                         **_valeurs_feuille(session, organisme, periode))


def statut(feuille, a=None):
    """RG-E15 : À venir (avant le jour prévu), À lancer (le jour prévu, pas encore ouverte, avant la fin), En cours
    (ouverte), Clôturée, Non émargée (pas ouverte avant l'heure de fin, RG-E21)."""
    a = a or maintenant()
    if feuille.cloturee_le:
        return CLOTUREE
    if feuille.ouverte_le:
        return EN_COURS
    if a >= _moment(feuille.date, feuille.heure_fin):
        return NON_EMARGEE
    return A_LANCER if feuille.date == a.date() else A_VENIR


def lancement_possible(feuille, a=None):
    """RG-E06 : le jour prévu, de 15 minutes avant le début jusqu'à l'heure de fin, si elle n'est pas ouverte."""
    a = a or maintenant()
    return statut(feuille, a) == A_LANCER and a >= _moment(feuille.date, feuille.heure_debut) - AVANCE_LANCEMENT


def _debut_lancement(feuille):
    """Heure à partir de laquelle la demi-journée peut être ouverte (15 minutes avant le début, RG-E06)."""
    return (datetime.combine(feuille.date, feuille.heure_debut) - AVANCE_LANCEMENT).time()


def lieu_affiche(feuille):
    """RG-E46 : « En salle · (lieu) » ou « À distance (classe virtuelle) »."""
    if feuille.modalite == Session.Modalite.DISTANCIEL:
        return 'À distance (classe virtuelle)'
    return f'En salle · {feuille.lieu}' if feuille.lieu else 'En salle'


def _personne(p):
    return f'{p.prenom} {p.nom}'.strip() if p else ''


def _apprenants(session):
    return [_personne(a) for a in session.apprenants.order_by('nom', 'prenom', 'id')]


def decrire(feuille, a=None):
    """Une feuille dans l'onglet Émargement et sur l'écran formateur."""
    a = a or maintenant()
    etat = statut(feuille, a)
    attendus = feuille.session.apprenants.count()
    return {'id': feuille.pk, 'date': feuille.date, 'periode': feuille.periode,
            'periode_libelle': feuille.get_periode_display(), 'heure_debut': heure_fr(feuille.heure_debut),
            'heure_fin': heure_fr(feuille.heure_fin), 'lieu': lieu_affiche(feuille),
            'distanciel': feuille.modalite == Session.Modalite.DISTANCIEL,
            'formateur': _personne(feuille.formateur), 'statut': etat, 'statut_libelle': LIBELLES_STATUTS[etat],
            'attendus': attendus, 'signes': 0, 'lancement_possible': lancement_possible(feuille, a),
            'lancement_a_partir_de': heure_fr(_debut_lancement(feuille)),
            'ouverte_le': feuille.ouverte_le}


def detail(feuille, a=None):
    """RG-E47 : la feuille en consultation, dans la présentation du PDF : en-tête de l'organisme, formation, date,
    horaires, lieu, apprenants (cases de signature vides tant que personne n'a signé), formateur."""
    session = feuille.session
    organisme = organisme_de(session)
    return {**decrire(feuille, a), 'formation': session.formation.intitule, 'date_libelle': date_fr(feuille.date),
            'organisme': {'nom': organisme.raison_sociale, 'nda': organisme.numero_declaration_activite,
                          'adresse': organisme.adresse},
            'apprenants': [{'nom': nom, 'signature': None} for nom in _apprenants(session)],
            'signature_formateur': feuille.signature_formateur or None, 'session_id': session.pk}


# ---- Lien du formateur (SCRUM-251) ----

def lien_formateur(session, formateur):
    return signing.dumps({'s': session.pk, 'f': formateur.pk}, key=_cle(), salt=SEL_FORMATEUR)


def chemin_formateur(lien):
    return f'/emargement/formateur/{lien}'


def lien_valable(session, jour=None):
    """RG-E04 : de la veille du premier jour à la fin de la session."""
    jour = jour or maintenant().date()
    return session.date_debut - timedelta(days=1) <= jour <= session.date_fin


def ouvrir_lien(lien):
    """(session, formateur) d'un lien encore valable et toujours affecté à la session ; 404 LIEN_INVALIDE sinon."""
    try:
        contenu = signing.loads(lien, key=_cle(), salt=SEL_FORMATEUR)
        session = Session.objects.select_related('formation').get(pk=contenu['s'])
        formateur = session.formateurs.get(pk=contenu['f'])
    except (signing.BadSignature, KeyError, TypeError, ValueError, Session.DoesNotExist, Formateur.DoesNotExist):
        raise lien_invalide() from None
    if not lien_valable(session):
        raise lien_invalide()
    return session, formateur


def _texte_lien(session, formateur, adresse):
    debut, fin = date_fr(session.date_debut - timedelta(days=1)), date_fr(session.date_fin)
    return (f'Bonjour {formateur.prenom},\n\nVoici votre lien personnel pour l’émargement de la formation '
            f'« {session.formation.intitule} » ({date_fr(session.date_debut)} – {date_fr(session.date_fin)}) :\n\n'
            f'{adresse}\n\nIl vous permet d’ouvrir chaque demi-journée en signant, puis d’afficher le QR code que les '
            f'apprenants scannent pour signer leur présence. Il est valable du {debut} au {fin}. Ne le transmettez '
            f'pas : il est à votre nom.\n\n{organisme_de(session).raison_sociale}')


def envoyer_lien(session, formateur):
    """Envoie au formateur son lien personnel par e-mail (adresse du centre, SCRUM-206). False si l'e-mail ne peut pas
    partir (adresse du centre vide, serveur d'e-mails absent, adresse de l'écran inconnue)."""
    organisme = organisme_de(session)
    if not (organisme.email_envoi and settings.ENVOI_EMAILS_ACTIF and settings.ADRESSE_FRONTEND and formateur.email):
        return False
    adresse = f'{settings.ADRESSE_FRONTEND}{chemin_formateur(lien_formateur(session, formateur))}'
    email = EmailMessage(f'Émargement · {session.formation.intitule}', _texte_lien(session, formateur, adresse),
                         from_email=organisme.email_envoi, to=[formateur.email], reply_to=[organisme.email_envoi])
    try:
        email.send()
    except OSError:
        return False
    return True


def envoyer_liens(session, formateurs):
    """Formateurs ajoutés à une session : chacun reçoit son lien (sans bloquer l'ajout si l'e-mail ne part pas)."""
    if not settings.EMARGEMENT_CLE_LIENS:
        return 0
    return sum(envoyer_lien(session, f) for f in formateurs)


# ---- Lancement et QR code (SCRUM-252) ----

def controler_signature(signature):
    """RG-E06 : une signature dessinée (image PNG non vide) ; 400 SIGNATURE_VIDE sinon."""
    vide = _refus('SIGNATURE_VIDE', 'Signez dans le cadre pour ouvrir la demi-journée.')
    if not isinstance(signature, str) or not signature.startswith(PREFIXE_PNG) or len(signature) > TAILLE_MAX_SIGNATURE:
        raise vide
    try:
        image = base64.b64decode(signature[len(PREFIXE_PNG):], validate=True)
    except (binascii.Error, ValueError):
        raise vide from None
    if not image.startswith(PNG):
        raise vide
    return signature


def _refus_lancement(feuille, a):
    etat = statut(feuille, a)
    if etat == EN_COURS:
        return _refus('DEJA_OUVERTE', 'Cette demi-journée est déjà ouverte.', 409)
    if etat in (CLOTUREE, NON_EMARGEE):
        return _refus('LANCEMENT_TERMINE', 'L’heure de fin est passée : cette demi-journée ne peut plus être ouverte.')
    debut = heure_fr(_debut_lancement(feuille))
    if etat == A_VENIR:
        return _refus('LANCEMENT_TROP_TOT', f'Cette demi-journée s’ouvre le {date_fr(feuille.date)}, à partir de {debut}.')
    return _refus('LANCEMENT_TROP_TOT', f'Cette demi-journée s’ouvre à partir de {debut} (15 minutes avant le début).')


@transaction.atomic
def lancer(feuille_id, signature, ouverture, utilisateur=None):
    """RG-E06 : ouvre la demi-journée avec la signature du formateur. `ouverture` : LIEN (lien du formateur) ou COMPTE
    (écran formateur ouvert depuis le compte d'un gestionnaire, la signature reste celle du formateur, RG-E04)."""
    feuille = FeuilleEmargement.objects.select_for_update().select_related('session__formation', 'formateur') \
        .get(pk=feuille_id)
    a = maintenant()
    if not lancement_possible(feuille, a):
        raise _refus_lancement(feuille, a)
    if feuille.formateur is None:
        raise _refus('SANS_FORMATEUR', 'Ajoutez un formateur à la session avant d’ouvrir la demi-journée.')
    feuille.signature_formateur = controler_signature(signature)
    feuille.ouverte_le = a
    feuille.ouverture = ouverture
    feuille.ouverte_par = utilisateur
    feuille.save(update_fields=['signature_formateur', 'ouverte_le', 'ouverture', 'ouverte_par'])
    return feuille


def qr_code(feuille, a=None):
    """RG-E07 : jeton du QR code de cette demi-journée (renouvelé toutes les 5 secondes par l'écran formateur) ;
    400 si la demi-journée n'est pas ouverte."""
    if statut(feuille, a) != EN_COURS:
        raise _refus('PAS_OUVERTE', 'Cette demi-journée n’est pas ouverte : il n’y a pas de QR code.')
    return {'jeton': signing.dumps({'q': feuille.pk}, key=_cle(), salt=SEL_QR, compress=True),
            'renouveler_dans': QR_RENOUVELLEMENT_SECONDES, 'fin': heure_fr(feuille.heure_fin),
            'signature_possible': (a or maintenant()) < _moment(feuille.date, feuille.heure_fin)}


def scanner(jeton, a=None):
    """RG-E07, RG-E08 : ce que voit l'apprenant qui scanne le QR code. La signature elle-même est le lot C
    (SCRUM-254) : ici, la demi-journée reconnue, ou le message qui empêche de signer."""
    try:
        contenu = signing.loads(jeton, key=_cle(), salt=SEL_QR, max_age=QR_VALIDITE_SECONDES)
        feuille = FeuilleEmargement.objects.select_related('session__formation').get(pk=contenu['q'])
    except signing.SignatureExpired:
        raise _refus('QR_EXPIRE', 'Ce QR code a expiré. Scannez celui affiché à l’écran.', 410) from None
    except (signing.BadSignature, KeyError, TypeError, ValueError, FeuilleEmargement.DoesNotExist):
        raise _refus('QR_INVALIDE', 'Ce QR code n’est pas valable. Scannez celui affiché à l’écran.', 404) from None
    a = a or maintenant()
    if statut(feuille, a) != EN_COURS:
        raise _refus('PAS_OUVERTE', 'Cette demi-journée n’est pas encore ouverte.', 409)
    if a >= _moment(feuille.date, feuille.heure_fin):
        raise _refus('TERMINEE', 'La demi-journée est terminée.', 410)
    return {'formation': feuille.session.formation.intitule, 'date_libelle': date_fr(feuille.date),
            'periode_libelle': feuille.get_periode_display(), 'heure_fin': heure_fr(feuille.heure_fin)}


# ---- Services ----

class EmargementService:
    """Côté organisme (compte connecté) : onglet Émargement, feuilles, lancement depuis l'onglet."""

    @staticmethod
    def _session(utilisateur, session_id):
        return session_service._session_du_centre(utilisateur, session_id)

    @staticmethod
    def _feuille(session, feuille_id):
        feuille = (session.feuilles_emargement.select_related('session__formation', 'formateur')
                   .filter(pk=feuille_id).first())
        if feuille is None:
            raise _refus('FEUILLE_INTROUVABLE', 'Feuille d’émargement introuvable', 404)
        return feuille

    def lister(self, utilisateur, session_id):
        """SCRUM-250 : les feuilles de la session, tenues à jour à partir des dates de la session (RG-E35)."""
        session = self._session(utilisateur, session_id)
        synchroniser(session)
        a = maintenant()
        return {'aujourd_hui': a.date(), 'feuilles': [decrire(f, a) for f in
                                                      session.feuilles_emargement.select_related('session', 'formateur')]}

    def obtenir(self, utilisateur, session_id, feuille_id):
        session = self._session(utilisateur, session_id)
        synchroniser(session)
        return detail(self._feuille(session, feuille_id))

    @log_metier("service", champs=[CHAMP_ORGANISME, "session_id", "feuille_id"], message="Demi-journée ouverte")
    def lancer(self, utilisateur, session_id, feuille_id, signature):
        """SCRUM-252 : « Lancer » depuis l'onglet : l'écran formateur s'ouvre sur le poste du gestionnaire et le formateur
        signe dans le cadre (décision BA du 04/12/2026)."""
        feuille = self._feuille(self._session(utilisateur, session_id), feuille_id)
        return detail(lancer(feuille.pk, signature, FeuilleEmargement.Ouverture.COMPTE, utilisateur))

    def qr_code(self, utilisateur, session_id, feuille_id):
        return qr_code(self._feuille(self._session(utilisateur, session_id), feuille_id))

    @log_metier("service", champs=[CHAMP_ORGANISME, "session_id", "resultat.envoye"],
                message="Lien d'émargement renvoyé au formateur")
    def renvoyer_lien(self, utilisateur, session_id, formateur_id):
        """« Renvoyer le lien » (onglet Formateurs) : 400 si l'e-mail ne peut pas partir."""
        session = self._session(utilisateur, session_id)
        formateur = session.formateurs.filter(pk=formateur_id).first()
        if formateur is None:
            raise _refus('FORMATEUR_INTROUVABLE', 'Ce formateur n’est pas affecté à la session.', 404)
        _cle()
        if not envoyer_lien(session, formateur):
            raise _refus('ENVOI_IMPOSSIBLE', 'Le lien n’a pas pu être envoyé : vérifiez l’adresse e-mail du centre '
                                             '(Paramètres) et celle du formateur.')
        return {'envoye': True}

    def lien(self, utilisateur, session_id, formateur_id):
        """Adresse de l'écran du formateur (relative), pour l'ouvrir ou la copier depuis l'onglet Formateurs."""
        session = self._session(utilisateur, session_id)
        formateur = session.formateurs.filter(pk=formateur_id).first()
        if formateur is None:
            raise _refus('FORMATEUR_INTROUVABLE', 'Ce formateur n’est pas affecté à la session.', 404)
        return {'chemin': chemin_formateur(lien_formateur(session, formateur))}


class EcranFormateurService:
    """SCRUM-251 : écran du formateur, ouvert avec son lien personnel, sans compte."""

    @staticmethod
    def _feuille(session, formateur, feuille_id):
        feuille = (session.feuilles_emargement.select_related('session__formation', 'formateur')
                   .filter(pk=feuille_id, formateur=formateur).first())
        if feuille is None:
            raise _refus('FEUILLE_INTROUVABLE', 'Feuille d’émargement introuvable', 404)
        return feuille

    def ecran(self, lien):
        """Ses demi-journées de la session (seulement celles où il est le formateur de la feuille)."""
        session, formateur = ouvrir_lien(lien)
        synchroniser(session)
        a = maintenant()
        return {'formation': session.formation.intitule, 'formateur': _personne(formateur),
                'date_debut': session.date_debut, 'date_fin': session.date_fin, 'aujourd_hui': a.date(),
                'feuilles': [decrire(f, a) for f in session.feuilles_emargement.filter(formateur=formateur)
                             .select_related('session', 'formateur')]}

    def feuille(self, lien, feuille_id):
        session, formateur = ouvrir_lien(lien)
        return detail(self._feuille(session, formateur, feuille_id))

    @log_metier("service", champs=["feuille_id"], message="Demi-journée ouverte par le formateur")
    def lancer(self, lien, feuille_id, signature):
        session, formateur = ouvrir_lien(lien)
        feuille = self._feuille(session, formateur, feuille_id)
        return detail(lancer(feuille.pk, signature, FeuilleEmargement.Ouverture.LIEN))

    def qr_code(self, lien, feuille_id):
        session, formateur = ouvrir_lien(lien)
        return qr_code(self._feuille(session, formateur, feuille_id))


# ---- Paramètres › Émargement (RG-E34) ----

CHAMPS_PARAMETRES = {'retard_minutes': RETARDS, 'rappel_minutes': RAPPELS, 'alerte_absences': ALERTES}
CHAMPS_OUI_NON = ('avis_absence', 'prevenir_entreprise')
CHAMPS_HORAIRES = ('matin_debut', 'matin_fin', 'apres_midi_debut', 'apres_midi_fin')


class ParametresEmargementService:
    @staticmethod
    def _centre(utilisateur, modification=False):
        if utilisateur.organisme is None or (modification and utilisateur.role != Utilisateur.Role.GESTIONNAIRE):
            raise _refus('RESERVE_GESTIONNAIRE', 'Seul le gestionnaire du centre peut modifier ces paramètres.', 403)
        return utilisateur.organisme

    @staticmethod
    def donnees(organisme):
        valeurs = {champ: getattr(organisme, f'emargement_{champ}') for champ in (*CHAMPS_PARAMETRES, *CHAMPS_OUI_NON)}
        valeurs.update({champ: heure_fr(getattr(organisme, f'emargement_{champ}')) for champ in CHAMPS_HORAIRES})
        return valeurs

    def lire(self, utilisateur):
        return self.donnees(self._centre(utilisateur))

    @staticmethod
    def _heure(champ, valeur):
        try:
            return datetime.strptime(str(valeur).replace(' h ', ':').replace('h', ':'), '%H:%M').time()
        except ValueError:
            raise _refus('PARAMETRE_INVALIDE', f'Heure invalide : {champ}.') from None

    def _valeur(self, champ, valeur):
        """Valeur autorisée d'un paramètre ; 400 PARAMETRE_INVALIDE sinon."""
        if champ in CHAMPS_HORAIRES:
            return self._heure(champ, valeur)
        autorisee = isinstance(valeur, bool) if champ in CHAMPS_OUI_NON \
            else not isinstance(valeur, bool) and valeur in CHAMPS_PARAMETRES[champ]
        if not autorisee:
            raise _refus('PARAMETRE_INVALIDE', 'Valeur de paramètre non autorisée.')
        return valeur

    @log_metier("service", champs=[CHAMP_ORGANISME, "resultat.champs"], message="Paramètres d'émargement enregistrés")
    def enregistrer(self, utilisateur, donnees):
        """PUT : un ou plusieurs paramètres (chaque changement est enregistré aussitôt dans l'écran)."""
        organisme = self._centre(utilisateur, modification=True)
        donnees = donnees if isinstance(donnees, dict) else {}
        modifies = {champ: self._valeur(champ, valeur) for champ, valeur in donnees.items()
                    if champ in (*CHAMPS_PARAMETRES, *CHAMPS_OUI_NON, *CHAMPS_HORAIRES)}
        for periode in ('matin', 'apres_midi'):
            debut = modifies.get(f'{periode}_debut', getattr(organisme, f'emargement_{periode}_debut'))
            fin = modifies.get(f'{periode}_fin', getattr(organisme, f'emargement_{periode}_fin'))
            if fin <= debut:
                raise _refus('HORAIRES_INVALIDES', 'L’heure de fin doit être après l’heure de début.')
        for champ, valeur in modifies.items():
            setattr(organisme, f'emargement_{champ}', valeur)
        organisme.save(update_fields=[f'emargement_{champ}' for champ in modifies])
        return {**self.donnees(organisme), 'champs': ','.join(sorted(modifies))}


emargement_service = EmargementService()
ecran_formateur_service = EcranFormateurService()
parametres_emargement_service = ParametresEmargementService()
