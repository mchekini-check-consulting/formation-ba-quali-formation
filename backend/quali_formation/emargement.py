"""Émargement d'une session, lot A (épic SCRUM-10, RG-E01 à RG-E08, RG-E15, RG-E34, RG-E35, RG-E46, RG-E47) :
signature électronique simple faite dans Quali-formation, sans Yousign (RG-E01).

- SCRUM-263 : une feuille par demi-journée (matin, après-midi), créée et tenue à jour à partir des dates de la session
  (RG-E02, RG-E35), avec les horaires par défaut des Paramètres (décision BA du 04/12/2026 : pas de planning par
  demi-journée) et le premier formateur de la session par ordre alphabétique (RG-E03, décision BA du 04/12/2026).
  Pas de feuille le samedi ni le dimanche. Statuts : À venir, À lancer, En cours, Clôturée, Non émargée (RG-E15).
- SCRUM-264 : lien personnel du formateur, sans compte, signé, valable de la veille du premier jour à la fin de la
  session (RG-E04) ; envoyé par e-mail dès qu'il est ajouté à la session, et « Renvoyer le lien ».
- SCRUM-265 : lancement par la signature du formateur, de 15 minutes avant le début jusqu'à l'heure de fin (RG-E06),
  puis QR code qui change toutes les 5 secondes et ne vaut que pour cette demi-journée (RG-E07, RG-E08).
- SCRUM-268 (lot C) : signature des apprenants depuis leur téléphone (emargement_apprenant.py) ; ici, la feuille
  montre leurs signatures et le nombre de signés.
- SCRUM-269 : lien personnel et rappel (emargement_lien.py) ; ici, « lien envoyé » et « Pas d'adresse e-mail » sur la
  ligne de l'apprenant, « Envoyer le lien » et les liens envoyés au lancement d'une demi-journée à distance.
- SCRUM-270 : statut de l'apprenant (une seule source, statut_apprenant), retard décidé à la signature (RG-E16),
  départ anticipé (RG-E17), suivi en direct de la feuille (RG-E29, route légère interrogée par l'écran).
- SCRUM-271 (1/2) : clôture par le formateur ou le gestionnaire (RG-E19), automatique 30 minutes après l'heure de fin
  (RG-E20), commentaire du gestionnaire sur une feuille non émargée (RG-E21) ; après la clôture, plus rien ne change
  (RG-E22). La feuille PDF et les preuves viennent avec la PR 2/2.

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
    ModificationEmargement,
    Organisme,
    Session,
    SignatureApprenant,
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


# ---- Feuilles (SCRUM-263) ----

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


# SCRUM-267 (RG-E50) : ce que « Modifier horaires et lieu » change pour une seule demi-journée
CHAMPS_HORAIRES_LIEU = ('heure_debut', 'heure_fin', 'modalite', 'lieu', 'lien_classe_virtuelle')


def _mettre_a_jour(feuille, valeurs, formateurs, defaut):
    """Feuille pas encore lancée : elle suit la session. Elle garde son formateur tant qu'il est affecté à la session,
    ou s'il remplace le formateur prévu pour cette demi-journée (RG-E48) ; sinon, le formateur par défaut (RG-E35).
    Elle garde ses horaires et son lieu s'ils ont été modifiés pour elle (RG-E50)."""
    if feuille.horaires_modifies:
        valeurs = {champ: valeur for champ, valeur in valeurs.items() if champ not in CHAMPS_HORAIRES_LIEU}
    if not feuille.formateur_remplacant and feuille.formateur_id not in formateurs:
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
    """RG-E46 : « En salle · (lieu) » ou « À distance (classe virtuelle) » ; SCRUM-267 (RG-E50) : « En salle ou à
    distance · (lieu) »."""
    if feuille.modalite == Session.Modalite.DISTANCIEL:
        return 'À distance (classe virtuelle)'
    if feuille.modalite == Session.Modalite.MIXTE:
        return f'En salle ou à distance · {feuille.lieu}' if feuille.lieu else 'En salle ou à distance'
    return f'En salle · {feuille.lieu}' if feuille.lieu else 'En salle'


def _personne(p):
    return f'{p.prenom} {p.nom}'.strip() if p else ''


def apprenants_de(feuille):
    """RG-E43, RG-E44 : les apprenants attendus sur la feuille : les inscrits à la session, moins ceux retirés de cette
    feuille. Seule source de la liste (rappel, PDF, heures des lots suivants)."""
    return (feuille.session.apprenants.exclude(pk__in=feuille.apprenants_retires.values('pk'))
            .select_related('entreprise_cliente').order_by('nom', 'prenom', 'id'))


def a_signe(feuille, apprenant):
    """RG-E44 : un apprenant qui a signé ne se retire plus (signature depuis son téléphone, SCRUM-268)."""
    return SignatureApprenant.objects.filter(feuille=feuille, apprenant=apprenant).exists()


def signatures_de(feuille):
    """SCRUM-268 : signatures des apprenants de la feuille (sans les apprenants retirés), par apprenant."""
    return {s.apprenant_id: s for s in feuille.signatures.filter(apprenant__in=apprenants_de(feuille))}


def heure_signature(signature):
    """RG-E11 : heure de la signature (heure du serveur), « 9h04 »."""
    return heure_fr(timezone.localtime(signature.signee_le))


# ---- Statut de l'apprenant (SCRUM-270, RG-E15) : une seule source pour la feuille, l'écran, le PDF et les heures ----

EN_ATTENTE, PRESENT, RETARD, PARTI, ABSENT, RETIRE = 'EN_ATTENTE', 'PRESENT', 'RETARD', 'PARTI', 'ABSENT', 'RETIRE'


def _lisible(heure):
    """« 10 h 12 »."""
    return heure_fr(heure).replace('h', ' h ')


def en_retard(feuille, signee_le):
    """RG-E16 : signature plus de `retard_minutes` (Paramètres, RG-E34) après le début de cette demi-journée (ses
    horaires, y compris après « Modifier horaires et lieu ») ; avant le début ou dans le seuil : Présent."""
    seuil = timedelta(minutes=organisme_de(feuille.session).emargement_retard_minutes)
    return signee_le > _moment(feuille.date, feuille.heure_debut) + seuil


def statut_apprenant(feuille, signature, retire=False, a=None):
    """RG-E15 : {statut, statut_libelle, depart, depart_libelle} d'un apprenant sur cette feuille. Retiré (RG-E44) ;
    signé : Présent, ou Retard · arrivé à 10 h 12 (RG-E16), et Parti à 15 h 30 (RG-E17) ; pas signé : En attente si la
    feuille est en cours, Absent si elle est clôturée (RG-E19, posé à la clôture avec SCRUM-271), rien sinon."""
    vide = {'statut': None, 'statut_libelle': '', 'depart': None, 'depart_libelle': ''}
    if retire:
        return {**vide, 'statut': RETIRE, 'statut_libelle': 'Retiré de la feuille'}
    if signature is not None:
        arrivee = timezone.localtime(signature.signee_le).time()
        resultat = ({**vide, 'statut': RETARD, 'statut_libelle': f'Retard · arrivé à {_lisible(arrivee)}'}
                    if signature.en_retard else {**vide, 'statut': PRESENT, 'statut_libelle': 'Présent'})
        if signature.depart:
            resultat.update(statut=PARTI, depart=heure_fr(signature.depart),
                            depart_libelle=f'Parti à {_lisible(signature.depart)}')
        resultat['retard'] = signature.en_retard
        return resultat
    etat = statut(feuille, a)
    if etat == EN_COURS:
        return {**vide, 'statut': EN_ATTENTE, 'statut_libelle': 'En attente'}
    if etat == CLOTUREE:
        return {**vide, 'statut': ABSENT, 'statut_libelle': 'Absent'}
    return vide


def decrire(feuille, a=None):
    """Une feuille dans l'onglet Émargement et sur l'écran formateur."""
    a = a or maintenant()
    etat = statut(feuille, a)
    attendus = apprenants_de(feuille).count()
    return {'id': feuille.pk, 'date': feuille.date, 'periode': feuille.periode,
            'periode_libelle': feuille.get_periode_display(), 'heure_debut': heure_fr(feuille.heure_debut),
            'heure_fin': heure_fr(feuille.heure_fin), 'lieu': lieu_affiche(feuille),
            'distanciel': feuille.modalite == Session.Modalite.DISTANCIEL,
            'formateur': _personne(feuille.formateur), 'remplacant': feuille.formateur_remplacant,
            'statut': etat, 'statut_libelle': LIBELLES_STATUTS[etat],
            'attendus': attendus, 'signes': len(signatures_de(feuille)), 'lancement_possible': lancement_possible(feuille, a),
            'lancement_a_partir_de': heure_fr(_debut_lancement(feuille)),
            'ouverte_le': feuille.ouverte_le, 'horaires_modifies': feuille.horaires_modifies,
            'cloturee_le': feuille.cloturee_le, 'cloture_auto': feuille.cloture_auto}


def detail(feuille, a=None):
    """RG-E47 : la feuille en consultation, dans la présentation du PDF : en-tête de l'organisme, formation, date,
    horaires, lieu, apprenants (case de signature vide tant qu'il n'a pas signé ; SCRUM-268 : sa signature, l'heure et
    le statut « Présent », le retard vient avec SCRUM-270), formateur."""
    session = feuille.session
    organisme = organisme_de(session)
    return {**decrire(feuille, a), 'formation': session.formation.intitule, 'date_libelle': date_fr(feuille.date),
            'organisme': {'nom': organisme.raison_sociale, 'nda': organisme.numero_declaration_activite,
                          'adresse': organisme.adresse},
            'apprenants': lignes_apprenants(feuille, a),
            'signature_formateur': feuille.signature_formateur or None, 'session_id': session.pk}


def lignes_apprenants(feuille, a=None):
    signatures = signatures_de(feuille)
    liens = set(feuille.liens.values_list('apprenant_id', flat=True))  # SCRUM-269
    return [_apprenant_feuille(feuille, ap, signatures.get(ap.pk), ap.pk in liens, a) for ap in apprenants_de(feuille)]


def suivi(feuille, a=None):
    """SCRUM-270 (RG-E29) : ce qui change pendant la demi-journée (statut de la feuille, « x/y signés », ligne de
    chaque apprenant), interrogé toutes les quelques secondes par l'écran ; sans le modèle de la feuille."""
    d = decrire(feuille, a)
    return {c: d[c] for c in ('id', 'statut', 'statut_libelle', 'signes', 'attendus')} | {
        'apprenants': lignes_apprenants(feuille, a)}


def _apprenant_feuille(feuille, apprenant, signature, lien_envoye=False, a=None):
    """SCRUM-269 : `sans_email` (« Pas d'adresse e-mail », jamais l'adresse elle-même) et `lien_envoye` (« Renvoyer le
    lien ») ; SCRUM-270 : statut de l'apprenant (statut_apprenant)."""
    ligne = {'id': apprenant.pk, 'nom': _personne(apprenant), 'signature': None, 'sans_email': not apprenant.email,
             'lien_envoye': lien_envoye, **statut_apprenant(feuille, signature, a=a)}
    if signature is None:
        return ligne
    ligne = {**ligne, 'signature': signature.signature, 'signe_a': heure_signature(signature)}
    if statut(feuille, a) == EN_COURS:  # « Départ » : les quarts d'heure possibles (RG-E17)
        ligne['heures_depart'] = heures_de_depart(feuille, signature)
    return ligne


# ---- Modifier la feuille (SCRUM-266) ----

# RG-E43, RG-E47 ; SCRUM-267 (RG-E49) : le modèle de la feuille aussi, seulement avant le lancement
MODIFIABLES = {'apprenants': (A_VENIR, A_LANCER, EN_COURS), 'formateur': (A_VENIR, A_LANCER), 'modele': (A_VENIR, A_LANCER),
               'horaires': (A_VENIR, A_LANCER)}  # SCRUM-267 (RG-E50)


def modifiable(feuille, quoi, a=None):
    """RG-E43 : à venir ou à lancer : apprenants et formateur ; en cours : les apprenants ; clôturée ou non émargée :
    rien (décision BA du 05/12/2026 pour la non émargée)."""
    return statut(feuille, a) in MODIFIABLES[quoi]


def _texte_modification(m):
    if m.action in (m.Action.MODELE, m.Action.HORAIRES):  # SCRUM-267 : modèle de la session ; horaires et lieu
        return f'{m.get_action_display()} : {m.precision}'
    if m.action == m.Action.CLOTURE:  # SCRUM-271 : « Demi-journée clôturée (automatiquement) · 2 absents »
        return m.get_action_display() + (f' {m.precision}' if m.precision else '')
    if m.action in (m.Action.DEPART, m.Action.SANS_DEPART):  # SCRUM-270 (RG-E17)
        personne = _personne(m.apprenant) or 'Une personne supprimée'
        return f'{personne} · {m.get_action_display().lower()}' + (f' : {m.precision}' if m.precision else '')
    personne = _personne(m.apprenant or m.formateur) or 'Une personne supprimée'
    return f'{personne} · {m.get_action_display().lower()}'


def detail_gestionnaire(feuille, a=None):
    """La feuille ouverte depuis l'onglet Émargement : ce qui peut s'y modifier et le suivi des modifications (RG-E43,
    qui et quand). Jamais sur l'écran du formateur (CA11)."""
    from quali_formation.emargement_modele import (
        decrire_modele,  # import ici : emargement_modele importe ce module
    )
    remplacant = None
    if feuille.formateur_remplacant and feuille.formateur and settings.EMARGEMENT_CLE_LIENS:
        remplacant = chemin_formateur(lien_formateur(feuille.session, feuille.formateur, feuille))
    # SCRUM-267 (RG-E50) : valeurs actuelles, pour préremplir « Modifier horaires et lieu »
    horaires_lieu = {'modalite': feuille.modalite, 'salle': feuille.lieu, 'lien_classe_virtuelle': feuille.lien_classe_virtuelle,
                     'heure_debut_saisie': feuille.heure_debut.strftime('%H:%M'),
                     'heure_fin_saisie': feuille.heure_fin.strftime('%H:%M')}
    return {**detail(feuille, a), **decrire_modele(feuille), 'horaires_lieu': horaires_lieu, 'chemin_remplacant': remplacant,
            'modifiable': {quoi: modifiable(feuille, quoi, a) for quoi in MODIFIABLES},
            # SCRUM-271 (RG-E21) : commentaire du gestionnaire, seulement sur une feuille non émargée
            'commentaire': feuille.commentaire, 'commentaire_le': feuille.commentaire_le,
            'commentaire_par': _personne(feuille.commentaire_par) or (feuille.commentaire_par.email
                                                                       if feuille.commentaire_par else ''),
            'commentable': statut(feuille, a) == NON_EMARGEE,
            'modifications': [{'texte': _texte_modification(m), 'par': _auteur(m), 'le': m.le}
                              for m in feuille.modifications.select_related('apprenant', 'formateur', 'par')]}


def _auteur(m):
    """Qui a fait la modification : le compte, sinon (SCRUM-270, départ indiqué par le lien du formateur) le formateur."""
    if m.par:
        return _personne(m.par) or m.par.email
    if m.action in (m.Action.DEPART, m.Action.SANS_DEPART, m.Action.CLOTURE):
        return f'{_personne(m.formateur)} (formateur)' if m.formateur else ''
    return ''


# ---- Clôture (SCRUM-271, RG-E19 à RG-E22) ----

CLOTURE_AUTO_APRES = timedelta(minutes=30)  # RG-E20
COMMENTAIRE_MAX = 1000


class ConfirmationRequise(ErreurMetier):
    """409 : avant l'heure de fin, le formateur ou le gestionnaire confirme (RG-E19)."""

    def __init__(self, feuille):
        super().__init__('CONFIRMATION_REQUISE', f'La demi-journée n’est pas finie ({_lisible(feuille.heure_fin)}). '
                                                 f'Clôturer quand même ? Les apprenants qui n’ont pas signé seront '
                                                 f'notés absents.', 409)


def _message_cloture(absents):
    if not absents:
        return 'Demi-journée clôturée. Tout le monde a signé.'
    return f'Demi-journée clôturée. {absents} absent{"s" if absents > 1 else ""}.'


@transaction.atomic
def cloturer(feuille_id, confirme=False, utilisateur=None, auto=False, a=None):
    """RG-E19 : clôture d'un clic, sans nouvelle signature ; avant l'heure de fin, seulement après confirmation. Les
    apprenants qui n'ont pas signé passent Absent (statut_apprenant d'une feuille clôturée). RG-E20 : `auto`, par la
    boucle de chaque minute. Tracé : le compte, sinon le formateur de la feuille (lien) ou « automatiquement ».
    Renvoie (feuille, message)."""
    feuille = (FeuilleEmargement.objects.select_for_update(of=('self',))
               .select_related('session__formation', 'formateur').get(pk=feuille_id))
    a = a or maintenant()
    etat = statut(feuille, a)
    if etat == CLOTUREE:
        raise _refus('DEJA_CLOTUREE', 'Cette demi-journée est déjà clôturée.', 409)
    if etat != EN_COURS:
        raise _refus('PAS_EN_COURS', 'Seule une demi-journée en cours se clôture.')
    if not auto and not confirme and a < _moment(feuille.date, feuille.heure_fin):
        raise ConfirmationRequise(feuille)
    feuille.cloturee_le, feuille.cloture_auto, feuille.cloturee_par = a, auto, utilisateur
    feuille.save(update_fields=['cloturee_le', 'cloture_auto', 'cloturee_par'])
    absents = apprenants_de(feuille).count() - len(signatures_de(feuille))
    precision = ('(automatiquement)' if auto else '') + f' · {absents} absent{"s" if absents > 1 else ""}'
    ModificationEmargement.objects.create(feuille=feuille, action=ModificationEmargement.Action.CLOTURE,
                                          precision=precision.strip(), par=utilisateur,
                                          formateur=None if (utilisateur or auto) else feuille.formateur)
    return feuille, _message_cloture(absents)


def cloturer_les_feuilles_dues(a=None):
    """RG-E20 : appelé chaque minute par la boucle des envois automatiques : les feuilles ouvertes, pas clôturées, dont
    l'heure de fin est passée de 30 minutes. Chaque feuille est verrouillée pendant son traitement (un autre serveur
    passe à la suivante). Renvoie le nombre de feuilles clôturées."""
    a = a or maintenant()
    cloturees = 0
    for feuille in FeuilleEmargement.objects.filter(ouverte_le__isnull=False, cloturee_le__isnull=True, date__lte=a.date()):
        if a < _moment(feuille.date, feuille.heure_fin) + CLOTURE_AUTO_APRES:
            continue
        with transaction.atomic():
            verrouillee = (FeuilleEmargement.objects.select_for_update(skip_locked=True, of=('self',))
                           .filter(pk=feuille.pk, cloturee_le__isnull=True).first())
            if verrouillee is not None:
                _cloturer_automatiquement(verrouillee.pk, a)
                cloturees += 1
    return cloturees


@log_metier("service", champs=["feuille_id"], message="Demi-journée clôturée automatiquement")
def _cloturer_automatiquement(feuille_id, a):
    feuille, message = cloturer(feuille_id, auto=True, a=a)
    _apres_cloture(feuille)
    return message


def _apres_cloture(feuille):
    """SCRUM-271 (2/2) : feuille PDF et preuves produites juste après la clôture ; SCRUM-273 : alertes au gestionnaire
    (clôture automatique, seuil d'absences) et option « Prévenir l'entreprise »."""
    # imports ici : ces modules importent celui-ci
    from quali_formation.emargement_alertes import apres_cloture as alertes
    from quali_formation.emargement_pdf import apres_cloture as documents
    documents(feuille)
    alertes(feuille)


def commenter(feuille, texte, utilisateur):
    """RG-E21 : seul un commentaire du gestionnaire est possible sur une feuille non émargée (vide : retiré)."""
    if statut(feuille) != NON_EMARGEE:
        raise _refus('COMMENTAIRE_IMPOSSIBLE', 'Le commentaire s’ajoute seulement sur une demi-journée non émargée.')
    texte = str(texte or '').strip()
    if len(texte) > COMMENTAIRE_MAX:
        raise _refus('COMMENTAIRE_TROP_LONG', f'Le commentaire ne peut pas dépasser {COMMENTAIRE_MAX} caractères.')
    feuille.commentaire = texte
    feuille.commentaire_par = utilisateur if texte else None
    feuille.commentaire_le = maintenant() if texte else None
    feuille.save(update_fields=['commentaire', 'commentaire_par', 'commentaire_le'])
    return 'Commentaire enregistré.' if texte else 'Commentaire retiré.'


# ---- Départ anticipé (SCRUM-270, RG-E17) ----

def heures_de_depart(feuille, signature):
    """Les quarts d'heure possibles (décision BA du 05/12/2026, comme le prototype) : après son arrivée (et après le
    début), avant l'heure de fin."""
    arrivee = max(timezone.localtime(signature.signee_le), _moment(feuille.date, feuille.heure_debut))
    quart = (arrivee.replace(second=0, microsecond=0) + timedelta(minutes=15 - arrivee.minute % 15))
    fin = _moment(feuille.date, feuille.heure_fin)
    heures = []
    while quart < fin:
        heures.append(quart.strftime('%H:%M'))
        quart += timedelta(minutes=15)
    return heures


def _heure_saisie(valeur):
    try:
        return datetime.strptime(str(valeur), '%H:%M').time()
    except (TypeError, ValueError):
        raise _refus('HEURE_INVALIDE', 'Choisissez une heure de départ.') from None


@transaction.atomic
def indiquer_depart(feuille, apprenant_id, heure, utilisateur=None):
    """RG-E17 : heure de départ d'un apprenant qui a signé, après son arrivée et avant la fin, avant la clôture
    (RG-E22) ; `heure` vide : départ retiré. Tracé (qui, quand) : le compte, sinon le formateur de la feuille.
    Renvoie le message de confirmation."""
    if statut(feuille) != EN_COURS:
        message = ('La demi-journée est clôturée : le départ ne peut plus changer.' if statut(feuille) == CLOTUREE
                   else 'Le départ s’indique seulement quand la demi-journée est en cours.')
        raise _refus('DEPART_IMPOSSIBLE', message)
    apprenant = apprenants_de(feuille).filter(pk=apprenant_id if str(apprenant_id or '').isdigit() else None).first()
    if apprenant is None:
        raise _refus('APPRENANT_INTROUVABLE', 'Cet apprenant n’est pas sur la feuille.', 404)
    signature = SignatureApprenant.objects.select_for_update().filter(feuille=feuille, apprenant=apprenant).first()
    if signature is None:
        raise _refus('PAS_SIGNE', 'Indiquez un départ seulement pour un apprenant qui a signé.')
    trace = {'feuille': feuille, 'apprenant': apprenant, 'par': utilisateur,
             'formateur': None if utilisateur else feuille.formateur}
    if heure in (None, ''):
        signature.depart = None
        signature.save(update_fields=['depart'])
        ModificationEmargement.objects.create(action=ModificationEmargement.Action.SANS_DEPART, **trace)
        return f'Départ de {_personne(apprenant)} retiré.'
    depart = _heure_saisie(heure)
    arrivee = timezone.localtime(signature.signee_le)
    if not arrivee < _moment(feuille.date, depart) < _moment(feuille.date, feuille.heure_fin):
        raise _refus('HEURE_INVALIDE', f'L’heure de départ doit être après son arrivée ({_lisible(arrivee.time())}) et '
                                       f'avant la fin ({_lisible(feuille.heure_fin)}).')
    signature.depart = depart
    signature.save(update_fields=['depart'])
    ModificationEmargement.objects.create(action=ModificationEmargement.Action.DEPART, precision=heure_fr(depart), **trace)
    return f'{_personne(apprenant)} : parti à {_lisible(depart)}.'


# ---- Lien du formateur (SCRUM-264) ----

def lien_formateur(session, formateur, feuille=None):
    """RG-E04 : lien du formateur pour la session ; RG-E48 : lien d'un remplaçant, pour cette seule demi-journée."""
    contenu = {'s': session.pk, 'f': formateur.pk}
    if feuille is not None:
        contenu['d'] = feuille.pk
    return signing.dumps(contenu, key=_cle(), salt=SEL_FORMATEUR)


def chemin_formateur(lien):
    return f'/emargement/formateur/{lien}'


def lien_valable(session, jour=None):
    """RG-E04 : de la veille du premier jour à la fin de la session."""
    jour = jour or maintenant().date()
    return session.date_debut - timedelta(days=1) <= jour <= session.date_fin


def _verifier_periode(debut, fin):
    """Lien utilisable du jour `debut` au jour `fin` : avant, « sera valable à partir du … » ; après, plus valable."""
    jour = maintenant().date()
    if jour < debut:
        raise _refus('LIEN_PAS_ENCORE_VALABLE', f'Ce lien sera valable à partir du {date_fr(debut)}.', 404)
    if jour > fin:
        raise lien_invalide()


def _lien_remplacant(session, formateur, feuille_id):
    """RG-E48 : le remplaçant ouvre seulement sa demi-journée, de la veille au soir de ce jour, tant qu'il en est le
    formateur ; 404 LIEN_INVALIDE sinon."""
    feuille = session.feuilles_emargement.filter(pk=feuille_id, formateur_id=formateur).first()
    if feuille is None:
        raise lien_invalide()
    _verifier_periode(feuille.date - timedelta(days=1), feuille.date)
    return Formateur.objects.get(pk=formateur), feuille.pk


def ouvrir_lien(lien):
    """(session, formateur, demi-journée) d'un lien encore valable : formateur toujours affecté à la session (lien de
    la session, demi-journée None) ou remplaçant d'une demi-journée (RG-E48) ; 404 LIEN_INVALIDE sinon."""
    try:
        contenu = signing.loads(lien, key=_cle(), salt=SEL_FORMATEUR)
        session = Session.objects.select_related('formation').get(pk=contenu['s'])
        if 'd' in contenu:
            formateur, demi = _lien_remplacant(session, contenu['f'], contenu['d'])
        else:
            formateur, demi = session.formateurs.get(pk=contenu['f']), None
    except (signing.BadSignature, KeyError, TypeError, ValueError, Session.DoesNotExist, Formateur.DoesNotExist):
        raise lien_invalide() from None
    _verifier_periode(session.date_debut - timedelta(days=1), session.date_fin)
    return session, formateur, demi


def _texte_lien(session, formateur, adresse, feuille=None):
    if feuille is not None:  # RG-E48 : remplaçant pour une demi-journée
        objet = (f'pour remplacer le formateur prévu le {date_fr(feuille.date)} '
                 f'({feuille.get_periode_display().lower()}, {heure_fr(feuille.heure_debut)} – {heure_fr(feuille.heure_fin)})')
        validite = f'Il ne vaut que pour cette demi-journée, jusqu’au {date_fr(feuille.date)}.'
    else:
        objet = f'({date_fr(session.date_debut)} – {date_fr(session.date_fin)})'
        validite = (f'Il est valable du {date_fr(session.date_debut - timedelta(days=1))} au '
                    f'{date_fr(session.date_fin)}.')
    return (f'Bonjour {formateur.prenom},\n\nVoici votre lien personnel pour l’émargement de la formation '
            f'« {session.formation.intitule} » {objet} :\n\n{adresse}\n\nIl vous permet d’ouvrir la demi-journée en '
            f'signant, puis d’afficher le QR code que les apprenants scannent pour signer leur présence. {validite} Ne le '
            f'transmettez pas : il est à votre nom.\n\n{organisme_de(session).raison_sociale}')


def envoyer_lien(session, formateur, feuille=None):
    """Envoie au formateur son lien personnel par e-mail (adresse du centre, SCRUM-206) ; `feuille` : lien du remplaçant
    pour cette demi-journée (RG-E48). False si l'e-mail ne peut pas partir (adresse du centre vide, serveur d'e-mails
    absent, adresse de l'écran inconnue)."""
    organisme = organisme_de(session)
    if not (organisme.email_envoi and settings.ENVOI_EMAILS_ACTIF and settings.ADRESSE_FRONTEND and formateur.email):
        return False
    adresse = f'{settings.ADRESSE_FRONTEND}{chemin_formateur(lien_formateur(session, formateur, feuille))}'
    email = EmailMessage(f'Émargement · {session.formation.intitule}', _texte_lien(session, formateur, adresse, feuille),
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


# ---- Lancement et QR code (SCRUM-265) ----

def controler_signature(signature, message='Signez dans le cadre pour ouvrir la demi-journée.'):
    """RG-E06 ; SCRUM-268 (RG-E11) : une signature dessinée (image PNG non vide) ; 400 SIGNATURE_VIDE sinon."""
    vide = _refus('SIGNATURE_VIDE', message)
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
    # Verrou sur la feuille seule (of=('self',)) : PostgreSQL refuse de verrouiller le formateur, facultatif
    feuille = FeuilleEmargement.objects.select_for_update(of=('self',)).select_related('session__formation', 'formateur') \
        .get(pk=feuille_id)
    a = maintenant()
    if not lancement_possible(feuille, a):
        raise _refus_lancement(feuille, a)
    if feuille.formateur is None:
        raise _refus('SANS_FORMATEUR', 'Ajoutez un formateur à la session avant d’ouvrir la demi-journée.')
    from quali_formation.emargement_modele import (
        modele_de_la_session,  # import ici : il importe ce module
    )
    feuille.signature_formateur = controler_signature(signature)
    feuille.ouverte_le = a
    feuille.ouverture = ouverture
    feuille.ouverte_par = utilisateur
    # SCRUM-267 (RG-E49, RG-E23) : la feuille garde le modèle de son lancement (PDF de clôture)
    modele = modele_de_la_session(feuille.session)
    feuille.modele_nom, feuille.modele_contenu = modele['nom'][:255], modele['contenu']
    feuille.save(update_fields=['signature_formateur', 'ouverte_le', 'ouverture', 'ouverte_par', 'modele_nom',
                                'modele_contenu'])
    return feuille


def qr_code(feuille, a=None):
    """RG-E07 : jeton du QR code de cette demi-journée (renouvelé toutes les 5 secondes par l'écran formateur) ;
    400 si la demi-journée n'est pas ouverte."""
    if statut(feuille, a) != EN_COURS:
        raise _refus('PAS_OUVERTE', 'Cette demi-journée n’est pas ouverte : il n’y a pas de QR code.')
    return {'jeton': signing.dumps({'q': feuille.pk}, key=_cle(), salt=SEL_QR, compress=True),
            'renouveler_dans': QR_RENOUVELLEMENT_SECONDES, 'fin': heure_fr(feuille.heure_fin),
            'signature_possible': (a or maintenant()) < _moment(feuille.date, feuille.heure_fin)}


def controler_periode_signature(feuille, a=None):
    """RG-E08 : un apprenant signe de l'ouverture jusqu'à l'heure de fin (ni avant, ni après la clôture)."""
    a = a or maintenant()
    etat = statut(feuille, a)
    if etat == CLOTUREE or a >= _moment(feuille.date, feuille.heure_fin):
        raise _refus('TERMINEE', 'La demi-journée est terminée.', 410)
    if etat != EN_COURS:
        raise _refus('PAS_OUVERTE', 'Cette demi-journée n’est pas encore ouverte.', 409)


def scanner(jeton, a=None):
    """RG-E07, RG-E08 : la demi-journée du QR code scanné, ou le message qui empêche de signer. La suite (choix du
    nom, code, signature) : emargement_apprenant.py (SCRUM-268)."""
    try:
        contenu = signing.loads(jeton, key=_cle(), salt=SEL_QR, max_age=QR_VALIDITE_SECONDES)
        feuille = FeuilleEmargement.objects.select_related('session__formation').get(pk=contenu['q'])
    except signing.SignatureExpired:
        raise _refus('QR_EXPIRE', 'Ce QR code a expiré. Scannez celui affiché à l’écran.', 410) from None
    except (signing.BadSignature, KeyError, TypeError, ValueError, FeuilleEmargement.DoesNotExist):
        raise _refus('QR_INVALIDE', 'Ce QR code n’est pas valable. Scannez celui affiché à l’écran.', 404) from None
    controler_periode_signature(feuille, a)
    return feuille


# ---- Services ----

def _apres_lancement(feuille, decrire_feuille):
    """SCRUM-269 (RG-E41) : demi-journée à distance : chaque apprenant reçoit son lien dès le lancement ; le message le
    dit (rien de plus en salle ni en mixte, RG-E42)."""
    from quali_formation.emargement_lien import envoyer_a_distance, message_distance
    message = message_distance(feuille, envoyer_a_distance(feuille))
    resultat = decrire_feuille(feuille)
    return {**resultat, 'message': message} if message else resultat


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
        """SCRUM-263 : les feuilles de la session, tenues à jour à partir des dates de la session (RG-E35)."""
        session = self._session(utilisateur, session_id)
        synchroniser(session)
        a = maintenant()
        return {'aujourd_hui': a.date(), 'feuilles': [decrire(f, a) for f in
                                                      session.feuilles_emargement.select_related('session', 'formateur')]}

    def obtenir(self, utilisateur, session_id, feuille_id):
        session = self._session(utilisateur, session_id)
        synchroniser(session)
        return detail_gestionnaire(self._feuille(session, feuille_id))

    @log_metier("service", champs=[CHAMP_ORGANISME, "session_id", "feuille_id"], message="Demi-journée ouverte")
    def lancer(self, utilisateur, session_id, feuille_id, signature):
        """SCRUM-265 : « Lancer » depuis l'onglet : l'écran formateur s'ouvre sur le poste du gestionnaire et le formateur
        signe dans le cadre (décision BA du 04/12/2026)."""
        feuille = self._feuille(self._session(utilisateur, session_id), feuille_id)
        return _apres_lancement(lancer(feuille.pk, signature, FeuilleEmargement.Ouverture.COMPTE, utilisateur),
                                detail_gestionnaire)

    @log_metier("service", champs=[CHAMP_ORGANISME, "session_id", "feuille_id"], message="Lien personnel envoyé")
    def envoyer_lien(self, utilisateur, session_id, feuille_id, apprenant_id):
        """SCRUM-269 (RG-E13) : « Envoyer le lien » sur la ligne d'un apprenant, depuis l'onglet Émargement."""
        from quali_formation.emargement_lien import (
            envoyer_lien,  # import ici : emargement_lien importe ce module
        )
        feuille = self._feuille(self._session(utilisateur, session_id), feuille_id)
        message = envoyer_lien(feuille, apprenant_id)
        return {**detail_gestionnaire(feuille), 'message': message}

    @log_metier("service", champs=[CHAMP_ORGANISME, "session_id", "feuille_id"], message="Départ anticipé indiqué")
    def depart(self, utilisateur, session_id, feuille_id, apprenant_id, heure):
        """SCRUM-270 (RG-E17) : départ indiqué (ou retiré) par le gestionnaire."""
        feuille = self._feuille(self._session(utilisateur, session_id), feuille_id)
        message = indiquer_depart(feuille, apprenant_id, heure, utilisateur)
        return {**detail_gestionnaire(feuille), 'message': message}

    @log_metier("service", champs=[CHAMP_ORGANISME, "session_id", "feuille_id"], message="Demi-journée clôturée")
    def cloturer(self, utilisateur, session_id, feuille_id, confirme):
        """SCRUM-271 (RG-E19) : « Clôturer » depuis l'onglet Émargement ; 409 CONFIRMATION_REQUISE avant l'heure de fin."""
        feuille = self._feuille(self._session(utilisateur, session_id), feuille_id)
        feuille, message = cloturer(feuille.pk, confirme, utilisateur)
        _apres_cloture(feuille)
        return {**detail_gestionnaire(feuille), 'message': message}

    @log_metier("service", champs=[CHAMP_ORGANISME, "session_id", "feuille_id", "quoi"],
                message="Feuille d'émargement ou preuves téléchargées")
    def fichier(self, utilisateur, session_id, feuille_id, quoi):
        """SCRUM-271 (2/2, RG-E23 à RG-E25) : feuille PDF (`pdf`) ou preuves (`preuves`), gestionnaire seulement."""
        from quali_formation.emargement_pdf import (
            fichier,  # import ici : emargement_pdf importe ce module
        )
        return fichier(self._feuille(self._session(utilisateur, session_id), feuille_id), quoi)

    def preuves(self, utilisateur, session_id, feuille_id):
        """Preuves de signature à l'écran (adresse IP masquée), gestionnaire seulement ; simple lecture : pas de log."""
        from quali_formation.emargement_pdf import (
            preuves_ecran,  # import ici : emargement_pdf importe ce module
        )
        return preuves_ecran(self._feuille(self._session(utilisateur, session_id), feuille_id))

    @log_metier("service", champs=[CHAMP_ORGANISME, "session_id", "feuille_id"],
                message="Commentaire sur une demi-journée non émargée")
    def commenter(self, utilisateur, session_id, feuille_id, texte):
        """SCRUM-271 (RG-E21) : commentaire du gestionnaire (jamais écrit dans les journaux)."""
        session = self._session(utilisateur, session_id)
        synchroniser(session)
        feuille = self._feuille(session, feuille_id)
        message = commenter(feuille, texte, utilisateur)
        return {**detail_gestionnaire(feuille), 'message': message}

    def suivi(self, utilisateur, session_id, feuille_id):
        """SCRUM-270 (RG-E29) : suivi en direct (lecture, pas de log métier : appelé toutes les 5 secondes)."""
        return suivi(self._feuille(self._session(utilisateur, session_id), feuille_id))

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
    """SCRUM-264 : écran du formateur, ouvert avec son lien personnel, sans compte. SCRUM-266 (RG-E48) : le lien d'un
    remplaçant n'ouvre que sa demi-journée ; aucune modification de la feuille ici (CA11)."""

    @staticmethod
    def _feuilles(session, formateur, demi):
        feuilles = session.feuilles_emargement.filter(formateur=formateur).select_related('session__formation', 'formateur')
        return feuilles.filter(pk=demi) if demi is not None else feuilles

    def _feuille(self, session, formateur, demi, feuille_id):
        feuille = self._feuilles(session, formateur, demi).filter(pk=feuille_id).first()
        if feuille is None:
            raise _refus('FEUILLE_INTROUVABLE', 'Feuille d’émargement introuvable', 404)
        return feuille

    def ecran(self, lien):
        """Ses demi-journées de la session (seulement celles où il est le formateur de la feuille)."""
        session, formateur, demi = ouvrir_lien(lien)
        synchroniser(session)
        a = maintenant()
        return {'formation': session.formation.intitule, 'formateur': _personne(formateur),
                'date_debut': session.date_debut, 'date_fin': session.date_fin, 'aujourd_hui': a.date(),
                'feuilles': [decrire(f, a) for f in self._feuilles(session, formateur, demi)]}

    def feuille(self, lien, feuille_id):
        return detail(self._feuille(*ouvrir_lien(lien), feuille_id))

    @log_metier("service", champs=["feuille_id"], message="Demi-journée ouverte par le formateur")
    def lancer(self, lien, feuille_id, signature):
        feuille = self._feuille(*ouvrir_lien(lien), feuille_id)
        return _apres_lancement(lancer(feuille.pk, signature, FeuilleEmargement.Ouverture.LIEN), detail)

    @log_metier("service", champs=["feuille_id"], message="Lien personnel envoyé par le formateur")
    def envoyer_lien(self, lien, feuille_id, apprenant_id):
        """SCRUM-269 (RG-E13, RG-E42) : « Envoyer le lien » depuis l'écran du formateur."""
        from quali_formation.emargement_lien import (
            envoyer_lien,  # import ici : emargement_lien importe ce module
        )
        feuille = self._feuille(*ouvrir_lien(lien), feuille_id)
        message = envoyer_lien(feuille, apprenant_id)
        return {**detail(feuille), 'message': message}

    @log_metier("service", champs=["feuille_id"], message="Départ anticipé indiqué par le formateur")
    def depart(self, lien, feuille_id, apprenant_id, heure):
        """SCRUM-270 (RG-E17) : départ indiqué (ou retiré) depuis l'écran du formateur."""
        feuille = self._feuille(*ouvrir_lien(lien), feuille_id)
        message = indiquer_depart(feuille, apprenant_id, heure)
        return {**detail(feuille), 'message': message}

    def suivi(self, lien, feuille_id):
        return suivi(self._feuille(*ouvrir_lien(lien), feuille_id))

    @log_metier("service", champs=["feuille_id"], message="Demi-journée clôturée par le formateur")
    def cloturer(self, lien, feuille_id, confirme):
        """SCRUM-271 (RG-E19) : « Clôturer » depuis l'écran du formateur."""
        feuille = self._feuille(*ouvrir_lien(lien), feuille_id)
        feuille, message = cloturer(feuille.pk, confirme)
        _apres_cloture(feuille)
        return {**detail(feuille), 'message': message}

    def qr_code(self, lien, feuille_id):
        return qr_code(self._feuille(*ouvrir_lien(lien), feuille_id))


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
