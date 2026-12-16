"""SCRUM-172 « Consulter les réponses aux questionnaires d'une session » (couche service), en lecture seule.

Demande de la BA : l'onglet Questionnaires n'a plus de liste, mais la frise des envois (compteur de réponses de chaque
questionnaire, donné avec l'envoi) ; une réponse s'ouvre depuis la fenêtre « Destinataires » de l'envoi (SCRUM-174) :
le questionnaire tel que le destinataire l'a vu, avec ses réponses. Lecture des réponses de la SCRUM-204, sans nouvelle
table. Seulement pour une session du centre du compte connecté (404 sinon).
"""

from quali_formation import quiz
from quali_formation.destinataires_envoi import _heure_paris
from quali_formation.models import ReponseQuestionnaire
from quali_formation.reponses import SECTIONS, ReponseService, est_quiz
from quali_formation.services import ErreurMetier, session_service


class QuestionnairesSessionService:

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
        # SCRUM-278 : quiz : score, palier et toujours la correction pour le gestionnaire (décision BA)
        resultat = {'resultat': quiz.resultat(reponse, correction=True)} if est_quiz(questionnaire) else {}
        return {**resultat, **ReponseService._entete(reponse.destinataire), 'nom': questionnaire.get('nom', ''),
                'destinataire': reponse.destinataire.nom, 'recu': _heure_paris(reponse.date_reception),
                'questionnaire': {'nom': questionnaire.get('nom', ''),
                                  'introduction': questionnaire.get('introduction', ''),
                                  SECTIONS: questionnaire.get(SECTIONS, [])},
                'reponses': reponse.reponses or {}}


questionnaires_session_service = QuestionnairesSessionService()
