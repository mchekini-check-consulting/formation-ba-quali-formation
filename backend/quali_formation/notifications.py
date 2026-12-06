"""SCRUM-203 « Être prévenu avant un envoi « Me le rappeler » » (couche service).

Pour chaque envoi « Me le rappeler » encore programmé, l'utilisateur qui l'a créé reçoit dans la cloche une notification
la veille à la même heure, puis une autre une heure avant. Programmé à moins d'un jour : seulement celle d'une heure
avant. Rien pour un envoi « Automatique », déjà parti ou supprimé (ses notifications partent avec lui). Date, heure ou
mode modifiés, ou envoi parti : ses notifications non lues sont retirées (décision BA), les suivantes suivent la
nouvelle date. Le planificateur des envois (toutes les minutes) crée les notifications arrivées à échéance.
SCRUM-208 : notification « 1 échec d'envoi · … » quand l'e-mail d'un destinataire n'est pas parti.
"""

from datetime import datetime, timedelta

from django.db import IntegrityError, transaction
from django.utils import timezone

from quali_formation.envois import PARIS, envois_prets, maintenant_paris
from quali_formation.models import Envoi, Notification
from quali_formation.services import ErreurMetier

UN_JOUR = timedelta(days=1)
UNE_HEURE = timedelta(hours=1)
NOMBRE_AFFICHE = 20  # décision BA : les 20 dernières notifications, lues ou non


def moment_envoi(envoi):
    """Date et heure de l'envoi, heure de Paris."""
    return datetime.combine(envoi.date_envoi, envoi.heure_envoi, tzinfo=PARIS)


def type_du_moment(envoi, maintenant):
    """Notification due à `maintenant` pour cet envoi : HEURE_AVANT dans l'heure qui précède, VEILLE dans le jour qui
    précède s'il a été programmé au moins un jour avant ; None sinon."""
    moment = moment_envoi(envoi)
    if not maintenant < moment:
        return None
    if moment - maintenant <= UNE_HEURE:
        return Notification.Type.HEURE_AVANT
    programme_le = envoi.date_programmation or envoi.date_creation
    if moment - maintenant <= UN_JOUR and moment - programme_le >= UN_JOUR:
        return Notification.Type.VEILLE
    return None


def _heure(moment):
    return moment.strftime('%H h %M')


def texte(envoi, type_notification, maintenant):
    """« Convocation à envoyer demain à 09 h 00 · Excel avancé » ; « Convocation à envoyer dans 1 heure · Excel
    avancé ». Plusieurs éléments : leurs noms reliés par « + », comme sur la frise."""
    quoi = ' + '.join(e.nom for e in envoi.elements.all())
    moment = moment_envoi(envoi)
    if type_notification == Notification.Type.HEURE_AVANT:
        quand = 'dans 1 heure'
    elif moment.date() == maintenant.date():
        quand = f"aujourd'hui à {_heure(moment)}"
    else:
        quand = f'demain à {_heure(moment)}'
    return f'{quoi} à envoyer {quand} · {envoi.session.formation.intitule}'


def creer_les_rappels(maintenant=None):
    """Crée les notifications arrivées à échéance (une seule fois par envoi, type et échéance, même si plusieurs
    serveurs passent en même temps). Renvoie le nombre de notifications créées."""
    maintenant = maintenant or maintenant_paris()
    candidats = (envois_prets(Envoi.objects).filter(mode=Envoi.Mode.RAPPEL, statut=Envoi.Statut.PROGRAMME, cree_par__isnull=False,
                                      date_envoi__gte=maintenant.date(),
                                      date_envoi__lte=(maintenant + UN_JOUR).date())
                 .select_related('session__formation').prefetch_related('elements'))
    creees = 0
    for envoi in candidats:
        type_notification = type_du_moment(envoi, maintenant)
        if type_notification is None:
            continue
        echeance = moment_envoi(envoi)
        if Notification.objects.filter(envoi=envoi, type=type_notification, echeance=echeance).exists():
            continue
        try:
            with transaction.atomic():
                Notification.objects.create(utilisateur_id=envoi.cree_par_id, envoi=envoi, type=type_notification,
                                            echeance=echeance, texte=texte(envoi, type_notification, maintenant),
                                            date=maintenant)
            creees += 1
        except IntegrityError:  # créée au même moment par un autre serveur
            pass
    return creees


def notifier_echecs(envoi, nombre):
    """SCRUM-208 : « 1 échec d'envoi · Convocation · Excel avancé » pour l'utilisateur qui a créé l'envoi."""
    if envoi.cree_par_id is None:
        return
    quoi = ' + '.join(e.nom for e in envoi.elements.all())
    echecs = f"{nombre} échec{'s' if nombre > 1 else ''} d'envoi"
    maintenant = timezone.now()
    Notification.objects.create(utilisateur_id=envoi.cree_par_id, envoi=envoi, type=Notification.Type.ECHEC,
                                echeance=maintenant, date=maintenant,
                                texte=f'{echecs} · {quoi} · {envoi.session.formation.intitule}')


def retirer_non_lues(envoi):
    """Date, heure ou mode modifiés, ou envoi parti : ses notifications non lues sont retirées (décision BA)."""
    Notification.objects.filter(envoi=envoi, lue=False).delete()


def _decrire(n):
    session = n.envoi.session_id if n.envoi_id else n.feuille.session_id
    lien = f'/sessions/{session}/emargement/{n.feuille_id}' if n.feuille_id else None
    return {'id': n.id, 'texte': n.texte, 'date': n.date.astimezone(PARIS).isoformat(), 'lue': n.lue, 'session': session,
            'lien': lien}


class NotificationService:

    @staticmethod
    def lister(utilisateur):
        """GET /notifications/ : {non_lues, notifications} : les 20 dernières notifications du compte connecté, les plus
        récentes d'abord, avec la session à ouvrir. Jamais celles d'un autre utilisateur. SCRUM-273 : une alerte
        d'émargement a aussi `lien`, l'adresse de sa feuille (les notifications d'envoi ouvrent l'onglet Documents)."""
        siennes = Notification.objects.filter(utilisateur=utilisateur)
        return {'non_lues': siennes.filter(lue=False).count(),
                'notifications': [_decrire(n) for n in siennes.select_related('envoi', 'feuille')[:NOMBRE_AFFICHE]]}

    @staticmethod
    def marquer_lue(utilisateur, notification_id):
        """POST /notifications/<id>/lue : la notification est lue ; 404 NOTIFICATION_INTROUVABLE (autre utilisateur)."""
        if not Notification.objects.filter(utilisateur=utilisateur, pk=notification_id).update(lue=True):
            raise ErreurMetier('NOTIFICATION_INTROUVABLE', 'Notification introuvable', 404)


notification_service = NotificationService()
