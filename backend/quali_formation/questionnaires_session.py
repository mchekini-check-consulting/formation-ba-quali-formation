"""SCRUM-172 « Consulter les réponses aux questionnaires d'une session » (couche service), en lecture seule.

Une ligne par questionnaire parti dans un e-mail reçu (décision BA : envoi parti, destinataire pas en échec SCRUM-208 ;
les envois programmés et les échecs restent dans l'onglet Documents) : « Répondu » avec la date et l'heure de réception
(heure de Paris), sinon « En attente ». Lecture des réponses de la SCRUM-204, sans nouvelle table. Seulement pour une
session du centre du compte connecté (404 sinon) : les réponses d'un autre centre ne sont jamais servies.
"""

from quali_formation.destinataires_envoi import _heure_paris
from quali_formation.models import (
    Envoi,
    EnvoiDestinataire,
    EnvoiElement,
    ReponseQuestionnaire,
)
from quali_formation.reponses import SECTIONS, ReponseService
from quali_formation.services import ErreurMetier, session_service

REPONDU, EN_ATTENTE = 'REPONDU', 'EN_ATTENTE'


def _entreprise(d):
    """Entreprise d'une ligne (filtre « Entreprise », décision BA) : l'entreprise destinataire, ou celle de
    l'apprenant salarié."""
    entreprise = d.entreprise or getattr(d.apprenant, 'entreprise_cliente', None)
    return {'id': entreprise.pk, 'nom': entreprise.raison_sociale} if entreprise else None


def _ligne(d, element, reponse):
    return {'id': f'{d.pk}-{element.pk}', 'reponse': reponse.pk if reponse else None, 'questionnaire': element.nom,
            'categorie': d.categorie, 'nom': d.nom, 'apprenant': d.apprenant_id, 'formateur': d.formateur_id,
            'entreprise': _entreprise(d), 'statut': REPONDU if reponse else EN_ATTENTE,
            'recu': _heure_paris(reponse.date_reception) if reponse else None}


def _ordre(ligne):
    """Réponses reçues d'abord, des plus récentes aux plus anciennes ; puis « En attente », dans l'ordre des envois."""
    recu = ligne['recu']
    return (0, '', '') if recu is None else (1, recu['date'], recu['heure'])


class QuestionnairesSessionService:

    def lister(self, utilisateur, session_id):
        """GET /sessions/<id>/questionnaires/ : {lignes, reponses, total} ; total et reponses : toute la session
        (« 2 réponses sur 3 »)."""
        session = session_service._session_du_centre(utilisateur, session_id)
        envois = Envoi.objects.filter(session=session, statut=Envoi.Statut.ENVOYE)
        elements = list(EnvoiElement.objects.filter(envoi__in=envois, type=EnvoiElement.Type.QUESTIONNAIRE)
                        .order_by('envoi__date_envoi', 'envoi__heure_envoi', 'envoi_id', 'ordre', 'id'))
        destinataires = {}
        for d in (EnvoiDestinataire.objects.filter(envoi__in=envois).exclude(statut=EnvoiDestinataire.Statut.ECHEC)
                  .select_related('entreprise', 'apprenant__entreprise_cliente')):
            destinataires.setdefault(d.envoi_id, []).append(d)
        reponses = {(r.destinataire_id, r.element_id): r for r in ReponseQuestionnaire.objects.filter(envoi__in=envois)}
        lignes = [_ligne(d, e, reponses.get((d.pk, e.pk))) for e in elements for d in destinataires.get(e.envoi_id, [])]
        lignes.sort(key=_ordre, reverse=True)
        return {'lignes': lignes, 'total': len(lignes), 'reponses': sum(ligne['statut'] == REPONDU for ligne in lignes)}

    def reponse(self, utilisateur, session_id, reponse_id):
        """GET /sessions/<id>/questionnaires/<réponse>/ : le questionnaire tel que le destinataire l'a vu (en-tête,
        questions figées à sa réponse) et ses réponses, en lecture seule. 404 REPONSE_INTROUVABLE (autre session ou
        autre centre)."""
        session = session_service._session_du_centre(utilisateur, session_id)
        reponse = (ReponseQuestionnaire.objects.filter(pk=reponse_id, envoi__session=session)
                   .select_related('destinataire__envoi__session__formation__proprietaire__organisme').first())
        if reponse is None:
            raise ErreurMetier('REPONSE_INTROUVABLE', 'Réponse introuvable', 404)
        questionnaire = reponse.questionnaire or {}
        return {**ReponseService._entete(reponse.destinataire), 'nom': questionnaire.get('nom', ''),
                'destinataire': reponse.destinataire.nom, 'recu': _heure_paris(reponse.date_reception),
                'questionnaire': {'nom': questionnaire.get('nom', ''),
                                  'introduction': questionnaire.get('introduction', ''),
                                  SECTIONS: questionnaire.get(SECTIONS, [])},
                'reponses': reponse.reponses or {}}


questionnaires_session_service = QuestionnairesSessionService()
