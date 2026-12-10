"""SCRUM-278 « Consulter les résultats des quiz d'une session » : un élément d'envoi dit s'il est un quiz (onglet Quiz),
un envoi de quiz ne contient que des quiz (décision BA), la fenêtre « Destinataires » donne score et palier, la copie
ouverte par le gestionnaire est toujours corrigée (décision BA), jamais pour un autre centre."""

from decimal import Decimal

from django.test import Client

from quali_formation.models import (
    EnvoiDestinataire,
    EnvoiElement,
    Formulaire,
    FormulaireOrigine,
    ReponseQuestionnaire,
    TypeFormulaire,
    reference_est_quiz,
)
from quali_formation.test_questionnaires_session import QuestionnairesSessionBase
from quali_formation.tests import connecter

QUIZ = {'nom': 'Quiz Excel', 'type': 'QUIZ', 'introduction': '',
        'sections': [{'titre': 'Bases', 'questions': [
            {'texte': 'Capitale ?', 'type': 'choix_unique_note', 'options': ['A', 'B'], 'bonnes_reponses': [1],
             'points': 2}]}],
        'parametres': {'seuil': 70, 'acquis': 70, 'en_cours': 50, 'tentatives': 1, 'melange': False,
                       'correction': False}}


class ResultatsQuizTests(QuestionnairesSessionBase):
    """L'envoi parti de la SCRUM-172 contient en plus le quiz « Quiz Excel » du centre."""

    def setUp(self):
        super().setUp()
        # « Satisfaction à chaud » : questionnaire fourni (sa référence « 1 » ne doit pas désigner le quiz créé ci-dessous)
        EnvoiElement.objects.filter(pk=self.element.pk).update(reference='origine-SAT')
        self.formulaire = Formulaire.objects.create(organisme=self.compte.organisme, type=TypeFormulaire.QUIZ,
                                                    nom='Quiz Excel', contenu={'sections': []})
        self.quiz = EnvoiElement.objects.create(envoi=self.parti, type=EnvoiElement.Type.QUESTIONNAIRE,
                                                reference=str(self.formulaire.pk), nom='Quiz Excel')

    def passer(self, nom, score, pourcentage, palier):
        return ReponseQuestionnaire.objects.create(
            envoi=self.parti, destinataire=self.d[nom], element=self.quiz, questionnaire=QUIZ, reponses={'0-0': 1},
            score=Decimal(score), total=Decimal(2), pourcentage=pourcentage, palier=palier)

    def destinataires(self):
        url = f'/sessions/{self.session.pk}/envois/{self.parti.pk}/destinataires/'
        return {d['nom']: d for d in self.client.get(url).json()['destinataires']}

    def test_element_dit_s_il_est_un_quiz(self):
        self.passer('Sophie Leroy', 2, 100, 'ACQUIS')
        quiz = {e['nom']: (e['quiz'], e.get('reponses'), e.get('attendus')) for e in self.elements()}
        self.assertEqual(quiz, {'Satisfaction à chaud': (False, 0, 4), 'Quiz Excel': (True, 1, 4)})

    def test_reference_d_un_quiz_fourni_ou_disparu(self):
        fourni = FormulaireOrigine.objects.filter(type=TypeFormulaire.QUIZ).first()
        if fourni is not None:
            self.assertTrue(reference_est_quiz(f'origine-{fourni.code}'))
        self.assertFalse(reference_est_quiz('origine-INCONNU'))
        self.assertFalse(reference_est_quiz('999999'))
        self.assertFalse(reference_est_quiz('abc'))

    def test_ca2_ca3_score_et_palier_dans_la_fenetre_destinataires(self):
        self.passer('Sophie Leroy', '1.5', 75, 'ACQUIS')
        lignes = self.destinataires()
        sophie = next(q for q in lignes['Sophie Leroy']['questionnaires'] if q['nom'] == 'Quiz Excel')
        self.assertEqual((sophie['quiz'], sophie['resultat']['score'], sophie['resultat']['pourcentage'],
                          sophie['resultat']['palier_libelle']), (True, 1.5, 75, 'Acquis'))
        paul = next(q for q in lignes['Paul Durand']['questionnaires'] if q['nom'] == 'Quiz Excel')
        self.assertEqual((paul['reponse'], paul['resultat']), (None, None))  # « En attente » : rien à ouvrir
        satisfaction = lignes['Sophie Leroy']['questionnaires'][0]
        self.assertNotIn('quiz', satisfaction)

    def test_ca2_copie_toujours_corrigee_pour_le_gestionnaire(self):
        reponse = self.passer('Sophie Leroy', 2, 100, 'ACQUIS')  # correction cachée à l'apprenant
        corps = self.client.get(f'/sessions/{self.session.pk}/questionnaires/{reponse.pk}/').json()
        self.assertEqual((corps['resultat']['palier'], corps['resultat']['score']), ('ACQUIS', 2))
        correction = corps['resultat']['correction']
        self.assertEqual(correction['questionnaire']['sections'][0]['questions'][0]['bonnes_reponses'], [1])
        self.assertNotIn('parametres', correction['questionnaire'])

    def test_questionnaire_sans_resultat(self):
        reponse = self.repondre('Sophie Leroy', 5, 17, 42)
        corps = self.client.get(f'/sessions/{self.session.pk}/questionnaires/{reponse.pk}/').json()
        self.assertNotIn('resultat', corps)

    def test_ca5_jamais_pour_un_autre_centre(self):
        reponse = self.passer('Sophie Leroy', 2, 100, 'ACQUIS')
        autre = Client()
        connecter(autre, email='autre@centre-b.fr')
        for url in (f'/sessions/{self.session.pk}/envois/{self.parti.pk}/destinataires/',
                    f'/sessions/{self.session.pk}/questionnaires/{reponse.pk}/'):
            self.assertEqual(autre.get(url).status_code, 404, url)

    def test_destinataire_en_echec_sans_resultat(self):
        EnvoiDestinataire.objects.filter(pk=self.d['Paul Durand'].pk).update(statut=EnvoiDestinataire.Statut.ECHEC)
        self.assertEqual(self.destinataires()['Paul Durand']['questionnaires'], [])


class EnvoiDeQuizTests(QuestionnairesSessionBase):
    """Décision BA : un envoi de quiz ne contient que des quiz (400 ENVOI_QUIZ_MIXTE sinon)."""

    def programmer(self, *references, destinataires=None):
        corps = {'date': '2026-12-10', 'heure': '09:00', 'mode': 'AUTOMATIQUE',
                 'elements': [{'type': t, 'reference': r} for t, r in references],
                 'destinataires': destinataires or [{'categorie': 'APPRENANT', 'id': self.sophie.pk}]}
        return self.client.post(f'/sessions/{self.session.pk}/envois/', corps, content_type='application/json')

    def test_quiz_seuls_acceptes_melange_refuse(self):
        org = self.compte.organisme
        quiz = Formulaire.objects.create(organisme=org, type='QUIZ', nom='Quiz A', contenu={'sections': []})
        autre = Formulaire.objects.create(organisme=org, type='QUIZ', nom='Quiz B', contenu={'sections': []})
        questionnaire = Formulaire.objects.create(organisme=org, type='QUESTIONNAIRE', nom='Avis', contenu={})
        ok = self.programmer(('QUESTIONNAIRE', str(quiz.pk)), ('QUESTIONNAIRE', str(autre.pk)))
        self.assertEqual(ok.status_code, 201)
        self.assertEqual([e['quiz'] for e in ok.json()['elements']], [True, True])
        for intrus in (('QUESTIONNAIRE', str(questionnaire.pk)), ('DOCUMENT', 'CONVOCATION')):
            refuse = self.programmer(('QUESTIONNAIRE', str(quiz.pk)), intrus)
            self.assertEqual((refuse.status_code, refuse.json()['code']), (400, 'ENVOI_QUIZ_MIXTE'), intrus)

    def test_quiz_aux_apprenants_seulement(self):
        quiz = Formulaire.objects.create(organisme=self.compte.organisme, type='QUIZ', nom='Quiz A', contenu={})
        refuse = self.programmer(('QUESTIONNAIRE', str(quiz.pk)), destinataires=[
            {'categorie': 'APPRENANT', 'id': self.sophie.pk}, {'categorie': 'ENTREPRISE', 'id': self.leroy.pk},
            {'categorie': 'FORMATEUR', 'id': self.nadia.pk}])
        self.assertEqual((refuse.status_code, refuse.json()['code']), (400, 'QUIZ_APPRENANTS_SEULEMENT'))
        self.assertEqual(refuse.json()['detail'],
                         'Un quiz ne s’envoie qu’aux apprenants. Retirez : Atelier Leroy, Nadia Haddad.')
        # Un questionnaire, lui, s'envoie toujours à tous
        avis = Formulaire.objects.create(organisme=self.compte.organisme, type='QUESTIONNAIRE', nom='Avis', contenu={})
        ok = self.programmer(('QUESTIONNAIRE', str(avis.pk)), destinataires=[{'categorie': 'FORMATEUR', 'id': self.nadia.pk}])
        self.assertEqual(ok.status_code, 201)
