"""Émargement, lot E : SCRUM-273 (E9, RG-E30, RG-E31, RG-E34) : alertes au gestionnaire et option « Prévenir
l'entreprise ».

- Alertes (RG-E30), dans la cloche, avec un lien vers la feuille concernée : demi-journée pas ouverte 15 minutes après
  le début (boucle de chaque minute) ; clôture automatique faite (RG-E20) ; apprenant qui atteint le seuil d'absences
  sur la session (Paramètres, 1, 2 par défaut ou 3), vérifié à chaque clôture. Seules les feuilles clôturées comptent
  (décision BA du 06/12/2026 : une feuille non émargée n'est pas une absence) ; un apprenant retiré d'une feuille
  (RG-E44) n'y est pas absent. Chaque alerte n'est créée qu'une fois par compte (clé unique en base : ni doublon
  entre deux passages de la boucle, ni entre deux serveurs).
- Destinataires (décision BA du 06/12/2026) : les comptes Gestionnaire de l'organisme de la session.
- Prévenir l'entreprise (RG-E31) : option des Paramètres, désactivée par défaut. À la clôture, l'interlocuteur de chaque
  entreprise cliente (e-mail de sa fiche, signataire de la convention) reçoit la liste des absents de son entreprise
  pour cette demi-journée, depuis l'adresse du centre ; rien sans absent, pour les particuliers ou sans e-mail.

Journaux : jamais de nom ni d'e-mail."""

import logging
from collections import defaultdict
from datetime import timedelta

from django.conf import settings
from django.core.mail import EmailMessage
from django.db import IntegrityError, transaction

from quali_formation.documents_session import date_fr, heure_fr
from quali_formation.emargement import (
    _moment,
    _personne,
    apprenants_de,
    maintenant,
    organisme_de,
    signatures_de,
)
from quali_formation.logging.log_metier import log_metier
from quali_formation.models import (
    FeuilleEmargement,
    Notification,
    SignatureApprenant,
    Utilisateur,
)

logger = logging.getLogger(__name__)
Type = Notification.Type
PAS_OUVERTE_APRES = timedelta(minutes=15)  # RG-E30


def destinataires(session):
    """Les comptes Gestionnaire de l'organisme de la session."""
    return Utilisateur.objects.filter(organisme=organisme_de(session), role=Utilisateur.Role.GESTIONNAIRE)


def _demi(feuille):
    return f'{feuille.date.strftime("%d/%m")} {feuille.get_periode_display().lower()}'


def alerter(feuille, type_alerte, cle, texte, a=None):
    """Crée l'alerte pour chaque gestionnaire qui ne l'a pas encore ; renvoie le nombre d'alertes créées."""
    a = a or maintenant()
    creees = 0
    for utilisateur in destinataires(feuille.session):
        if Notification.objects.filter(utilisateur=utilisateur, cle=cle).exists():
            continue
        try:
            with transaction.atomic():
                Notification.objects.create(utilisateur=utilisateur, feuille=feuille, type=type_alerte, cle=cle,
                                            texte=texte[:500], echeance=a, date=a)
            creees += 1
        except IntegrityError:  # créée au même moment par un autre serveur
            pass
    return creees


# ---- Demi-journée pas ouverte 15 minutes après le début ----

def alerter_pas_ouvertes(a=None):
    """Appelé chaque minute par la boucle des envois automatiques : feuilles du jour pas ouvertes 15 minutes après
    leur début. Renvoie le nombre d'alertes créées."""
    a = a or maintenant()
    creees = 0
    feuilles = (FeuilleEmargement.objects.filter(date=a.date(), ouverte_le__isnull=True, cloturee_le__isnull=True)
                .exclude(session__statut='ANNULEE')  # SCRUM-32 : session annulée, pas d'alerte
                .select_related('session__formation__proprietaire'))
    for feuille in feuilles:
        if a < _moment(feuille.date, feuille.heure_debut) + PAS_OUVERTE_APRES:
            continue
        texte = (f'Demi-journée pas ouverte · {_demi(feuille)} ({heure_fr(feuille.heure_debut)}) · '
                 f'{feuille.session.formation.intitule}')
        creees += alerter(feuille, Type.PAS_OUVERTE, f'pas-ouverte:{feuille.pk}', texte, a)
    return creees


# ---- À la clôture : clôture automatique, seuil d'absences, entreprises ----

def _absents(feuille):
    signes = signatures_de(feuille)
    return [ap for ap in apprenants_de(feuille).select_related('entreprise_cliente') if ap.pk not in signes]


def nombre_absences(session, apprenant):
    """Demi-journées clôturées de la session où l'apprenant est absent (sur la feuille, sans signature)."""
    cloturees = (FeuilleEmargement.objects.filter(session=session, cloturee_le__isnull=False)
                 .exclude(apprenants_retires=apprenant))
    signees = SignatureApprenant.objects.filter(apprenant=apprenant, feuille__in=cloturees).values('feuille')
    return cloturees.exclude(pk__in=signees).count()


def alerter_absences(feuille, absents):
    seuil = organisme_de(feuille.session).emargement_alerte_absences
    creees = 0
    for apprenant in absents:
        if nombre_absences(feuille.session, apprenant) < seuil:
            continue
        texte = (f'{_personne(apprenant)} : {seuil} demi-journée{"s" if seuil > 1 else ""} d’absence · '
                 f'{feuille.session.formation.intitule}')
        creees += alerter(feuille, Type.ABSENCES, f'absences:{feuille.session_id}:{apprenant.pk}:{seuil}', texte)
    return creees


def _texte_entreprise(feuille, entreprise, absents):
    liste = '\n'.join(f'- {_personne(ap)}' for ap in absents)
    bonjour = f'Bonjour {entreprise.interlocuteur_prenom},' if entreprise.interlocuteur_prenom else 'Bonjour,'
    return (f'{bonjour}\n\nVoici les absents de {entreprise.raison_sociale} à la formation '
            f'« {feuille.session.formation.intitule} » le {date_fr(feuille.date)} '
            f'({feuille.get_periode_display().lower()}, {heure_fr(feuille.heure_debut)} – {heure_fr(feuille.heure_fin)}) :'
            f'\n\n{liste}\n\nCe message vous est envoyé automatiquement à la clôture de la demi-journée.\n\n'
            f'{organisme_de(feuille.session).raison_sociale}')


def prevenir_entreprises(feuille, absents):
    """RG-E31 : option activée : un e-mail par entreprise qui a des absents ; renvoie le nombre d'e-mails partis."""
    organisme = organisme_de(feuille.session)
    if not (organisme.emargement_prevenir_entreprise and organisme.email_envoi and settings.ENVOI_EMAILS_ACTIF):
        return 0
    par_entreprise = defaultdict(list)
    for apprenant in absents:
        if apprenant.entreprise_cliente_id:  # particuliers : rien
            par_entreprise[apprenant.entreprise_cliente].append(apprenant)
    envoyes = 0
    for entreprise, siens in par_entreprise.items():
        if not entreprise.interlocuteur_email:
            continue
        email = EmailMessage(f'Absences · {feuille.session.formation.intitule} · {date_fr(feuille.date)} '
                             f'{feuille.get_periode_display().lower()}', _texte_entreprise(feuille, entreprise, siens),
                             from_email=organisme.email_envoi, to=[entreprise.interlocuteur_email],
                             reply_to=[organisme.email_envoi])
        try:
            email.send()
            envoyes += 1
        except OSError:
            continue
    return envoyes


@log_metier("service", champs=["feuille_id", "resultat.alertes", "resultat.entreprises"],
            message="Alertes d'émargement à la clôture")
def _a_la_cloture(feuille_id, feuille):
    absents = _absents(feuille)
    alertes = alerter_absences(feuille, absents)
    if feuille.cloture_auto:
        texte = (f'Clôture automatique · {_demi(feuille)} · {feuille.session.formation.intitule} · {len(absents)} '
                 f'absent{"s" if len(absents) > 1 else ""}')
        alertes += alerter(feuille, Type.CLOTURE_AUTO, f'cloture-auto:{feuille.pk}', texte)
    return {'alertes': alertes, 'entreprises': prevenir_entreprises(feuille, absents)}


def apres_cloture(feuille):
    """RG-E20, RG-E30, RG-E31 : à la clôture (manuelle ou automatique) ; un échec ne bloque jamais la clôture."""
    try:
        _a_la_cloture(feuille.pk, feuille)
    except Exception as e:  # noqa: BLE001 : la clôture est faite
        logger.warning('Alertes d’émargement : erreur à la clôture', extra={'errorType': type(e).__name__})
