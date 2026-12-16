"""SCRUM-172 « Consulter les réponses aux questionnaires d'une session » : compteur de réponses de chaque questionnaire
d'un envoi parti (GET /sessions/<id>/envois/, demande de la BA : frise de l'onglet Questionnaires) et
GET /sessions/<id>/questionnaires/<réponse>/ (lecture seule, ouverte depuis la fenêtre « Destinataires »)."""

from datetime import date, datetime, time
from unittest import mock

from django.test import Client

from quali_formation.envois import PARIS
from quali_formation.models import (
    Envoi,
    EnvoiDestinataire,
    EnvoiElement,
    ReponseQuestionnaire,
)
from quali_formation.test_envois import EnvoisBase
from quali_formation.tests import connecter

QUESTIONNAIRE = {'nom': 'Satisfaction à chaud', 'introduction': 'Merci de votre retour.',
                 'sections': [{'titre': 'Votre avis', 'questions': [{'type': 'echelle_1_5', 'texte': 'Note globale'}]}]}


class QuestionnairesSessionBase(EnvoisBase):
    """Questionnaire « Satisfaction à chaud » envoyé à Sophie Leroy, Paul Durand (apprenants), Nadia Haddad (formatrice)
    et Atelier Leroy (entreprise de Sophie). Préparation commune (aussi SCRUM-278), sans test."""

    def setUp(self):
        super().setUp()
        self.parti = self.creer_envoi(Envoi.Statut.ENVOYE)
        self.element = self.questionnaire_de(self.parti, 'Satisfaction à chaud')
        self.d = {nom: self.destinataire(self.parti, nom, **cible) for nom, cible in (
            ('Sophie Leroy', {'apprenant': self.sophie}), ('Paul Durand', {'apprenant': self.paul}),
            ('Nadia Haddad', {'formateur': self.nadia}), ('Atelier Leroy', {'entreprise': self.leroy}))}

    def creer_envoi(self, statut, jour=2):
        return Envoi.objects.create(session=self.session, date_envoi=date(2026, 12, jour), heure_envoi=time(9),
                                    mode=Envoi.Mode.AUTOMATIQUE, statut=statut)

    @staticmethod
    def questionnaire_de(envoi, nom):
        return EnvoiElement.objects.create(envoi=envoi, type=EnvoiElement.Type.QUESTIONNAIRE, reference='1', nom=nom)

    @staticmethod
    def destinataire(envoi, nom, **cible):
        categorie = 'APPRENANT' if 'apprenant' in cible else 'FORMATEUR' if 'formateur' in cible else 'ENTREPRISE'
        return EnvoiDestinataire.objects.create(envoi=envoi, categorie=categorie, nom=nom, email='x@exemple.fr',
                                                statut=EnvoiDestinataire.Statut.ENVOYE, **cible)

    def repondre(self, nom, jour, heure, minute, element=None):
        element = element or self.element
        with mock.patch('django.utils.timezone.now', return_value=datetime(2026, 12, jour, heure, minute, tzinfo=PARIS)):
            return ReponseQuestionnaire.objects.create(envoi=element.envoi, destinataire=self.d[nom], element=element,
                                                       questionnaire=QUESTIONNAIRE, reponses={'0-0': 4})

    def elements(self, envoi=None):
        envois = self.client.get(f'/sessions/{self.session.pk}/envois/').json()['envois']
        return next(e for e in envois if e['id'] == (envoi or self.parti).pk)['elements']


class QuestionnairesSessionTests(QuestionnairesSessionBase):

    def test_compteur_des_reponses_de_chaque_questionnaire(self):
        positionnement = self.questionnaire_de(self.parti, 'Positionnement')
        EnvoiElement.objects.create(envoi=self.parti, type=EnvoiElement.Type.DOCUMENT, reference='CONVOCATION',
                                    nom='Convocation')
        self.repondre('Sophie Leroy', 5, 17, 42)
        self.repondre('Nadia Haddad', 6, 8, 5)
        self.repondre('Paul Durand', 6, 9, 0, element=positionnement)
        self.assertEqual([(e['nom'], e.get('reponses'), e.get('attendus')) for e in self.elements()], [
            ('Satisfaction à chaud', 2, 4), ('Positionnement', 1, 4), ('Convocation', None, None)])

    def test_compteur_sans_les_destinataires_en_echec(self):  # décision BA : les envoyés seulement
        self.repondre('Sophie Leroy', 5, 17, 42)
        EnvoiDestinataire.objects.filter(pk=self.d['Paul Durand'].pk).update(statut=EnvoiDestinataire.Statut.ECHEC)
        self.assertEqual((self.elements()[0]['reponses'], self.elements()[0]['attendus']), (1, 3))

    def test_pas_de_compteur_avant_le_depart(self):
        for statut in (Envoi.Statut.PROGRAMME, Envoi.Statut.NON_ENVOYE):
            with self.subTest(statut=statut):
                envoi = self.creer_envoi(statut, jour=9)
                self.questionnaire_de(envoi, 'Évaluation à froid')
                self.assertNotIn('reponses', self.elements(envoi)[0])

    def test_critere2_questionnaire_tel_que_vu_avec_ses_reponses(self):
        reponse = self.repondre('Sophie Leroy', 5, 17, 42)
        corps = self.client.get(f'/sessions/{self.session.pk}/questionnaires/{reponse.pk}/').json()
        self.assertEqual((corps['nom'], corps['destinataire'], corps['recu']),
                         ('Satisfaction à chaud', 'Sophie Leroy', {'date': '2026-12-05', 'heure': '17:42'}))
        self.assertEqual(corps['questionnaire'], QUESTIONNAIRE)
        self.assertEqual(corps['reponses'], {'0-0': 4})
        self.assertEqual((corps['formation'], corps['date_debut']), (self.session.formation.intitule, '2026-12-03'))
        self.assertIn('organisme', corps)

    def test_critere5_jamais_les_reponses_d_un_autre_centre(self):
        reponse = self.repondre('Sophie Leroy', 5, 17, 42)
        autre = Client()
        connecter(autre, email='autre@centre-b.fr')
        detail = autre.get(f'/sessions/{self.session.pk}/questionnaires/{reponse.pk}/')
        self.assertEqual((detail.status_code, detail.json()['code']), (404, 'SESSION_INTROUVABLE'))

    def test_reponse_d_une_autre_session_ou_inconnue(self):
        reponse = self.repondre('Sophie Leroy', 5, 17, 42)
        autre_session = type(self.session).objects.create(formation=self.session.formation, date_debut=date(2027, 1, 4),
                                                         date_fin=date(2027, 1, 5))
        for url in (f'/sessions/{autre_session.pk}/questionnaires/{reponse.pk}/',
                    f'/sessions/{self.session.pk}/questionnaires/999999/'):
            with self.subTest(url=url):
                detail = self.client.get(url)
                self.assertEqual((detail.status_code, detail.json()['code']), (404, 'REPONSE_INTROUVABLE'))

    def test_non_connecte(self):
        self.assertEqual(Client().get(f'/sessions/{self.session.pk}/questionnaires/1/').status_code, 401)
