"""SCRUM-172 « Consulter les réponses aux questionnaires d'une session » : GET /sessions/<id>/questionnaires/ et
GET /sessions/<id>/questionnaires/<réponse>/ (lecture seule)."""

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


class QuestionnairesSessionTests(EnvoisBase):
    """Questionnaire « Satisfaction à chaud » envoyé à Sophie Leroy, Paul Durand (apprenants), Nadia Haddad (formatrice)
    et Atelier Leroy (entreprise de Sophie)."""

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

    def lister(self, client=None):
        reponse = (client or self.client).get(f'/sessions/{self.session.pk}/questionnaires/')
        self.assertEqual(reponse.status_code, 200, reponse.content)
        return reponse.json()

    def test_critere1_une_ligne_par_personne_et_compteur(self):
        self.repondre('Sophie Leroy', 5, 17, 42)
        self.repondre('Nadia Haddad', 6, 8, 5)
        corps = self.lister()
        self.assertEqual((corps['reponses'], corps['total']), (2, 4))
        self.assertEqual([(ligne['nom'], ligne['questionnaire'], ligne['statut'], ligne['recu']) for ligne in corps['lignes']], [
            ('Nadia Haddad', 'Satisfaction à chaud', 'REPONDU', {'date': '2026-12-06', 'heure': '08:05'}),
            ('Sophie Leroy', 'Satisfaction à chaud', 'REPONDU', {'date': '2026-12-05', 'heure': '17:42'}),
            ('Paul Durand', 'Satisfaction à chaud', 'EN_ATTENTE', None),
            ('Atelier Leroy', 'Satisfaction à chaud', 'EN_ATTENTE', None)])

    def test_informations_des_filtres(self):
        reponse = self.repondre('Sophie Leroy', 5, 17, 42)
        lignes = {ligne['nom']: ligne for ligne in self.lister()['lignes']}
        sophie = lignes['Sophie Leroy']
        self.assertEqual((sophie['reponse'], sophie['categorie'], sophie['apprenant'], sophie['formateur']),
                         (reponse.pk, 'APPRENANT', self.sophie.pk, None))
        # Filtre « Entreprise » (décision BA) : l'entreprise destinataire et l'entreprise de l'apprenant salarié
        self.assertEqual(sophie['entreprise'], {'id': self.leroy.pk, 'nom': 'Atelier Leroy'})
        self.assertEqual(lignes['Atelier Leroy']['entreprise'], {'id': self.leroy.pk, 'nom': 'Atelier Leroy'})
        self.assertEqual(lignes['Paul Durand']['entreprise'], {'id': self.durand.pk, 'nom': 'Société Durand'})
        self.assertEqual((lignes['Nadia Haddad']['formateur'], lignes['Nadia Haddad']['entreprise']), (self.nadia.pk, None))
        self.assertIsNone(lignes['Paul Durand']['reponse'])

    def test_recus_seulement_ni_programmes_ni_echecs(self):  # décision BA
        programme = self.creer_envoi(Envoi.Statut.PROGRAMME, jour=9)
        self.destinataire(programme, 'Thomas Petit', apprenant=self.thomas)
        self.questionnaire_de(programme, 'Évaluation à froid')
        non_envoye = self.creer_envoi(Envoi.Statut.NON_ENVOYE, jour=1)
        self.destinataire(non_envoye, 'Thomas Petit', apprenant=self.thomas)
        self.questionnaire_de(non_envoye, 'Positionnement')
        EnvoiDestinataire.objects.filter(pk=self.d['Paul Durand'].pk).update(statut=EnvoiDestinataire.Statut.ECHEC)
        documents = EnvoiElement.objects.create(envoi=self.parti, type=EnvoiElement.Type.DOCUMENT,
                                                reference='CONVOCATION', nom='Convocation')
        corps = self.lister()
        self.assertEqual(sorted(ligne['nom'] for ligne in corps['lignes']), ['Atelier Leroy', 'Nadia Haddad', 'Sophie Leroy'])
        self.assertNotIn(documents.nom, {ligne['questionnaire'] for ligne in corps['lignes']})
        self.assertEqual(corps['total'], 3)

    def test_deux_questionnaires_et_deux_envois(self):
        autre = self.questionnaire_de(self.parti, 'Positionnement')
        envoi2 = self.creer_envoi(Envoi.Statut.ENVOYE, jour=4)
        froid = self.questionnaire_de(envoi2, 'Évaluation à froid')
        self.d['Sophie 2'] = self.destinataire(envoi2, 'Sophie Leroy', apprenant=self.sophie)
        self.repondre('Sophie 2', 7, 10, 0, element=froid)
        corps = self.lister()
        self.assertEqual((corps['reponses'], corps['total']), (1, 9))
        self.assertEqual(corps['lignes'][0]['questionnaire'], 'Évaluation à froid')
        self.assertEqual([ligne['questionnaire'] for ligne in corps['lignes'] if ligne['nom'] == 'Paul Durand'],
                         ['Satisfaction à chaud', autre.nom])

    def test_aucun_questionnaire_envoye(self):
        EnvoiElement.objects.all().delete()
        self.assertEqual(self.lister(), {'lignes': [], 'total': 0, 'reponses': 0})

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
        self.assertEqual(autre.get(f'/sessions/{self.session.pk}/questionnaires/').status_code, 404)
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
        self.assertEqual(Client().get(f'/sessions/{self.session.pk}/questionnaires/').status_code, 401)
        self.assertEqual(Client().get(f'/sessions/{self.session.pk}/questionnaires/1/').status_code, 401)
