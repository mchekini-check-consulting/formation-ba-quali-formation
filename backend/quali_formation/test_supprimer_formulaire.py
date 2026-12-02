"""SCRUM-243 « Supprimer un questionnaire ou un quiz créé ou importé » : DELETE /formulaires/<id>/ (RG77)."""

import json
from datetime import date, time

from django.test import Client, TestCase

from quali_formation.models import Envoi, EnvoiElement, Formation, Formulaire, Session
from quali_formation.tests import connecter

QUESTION = {'texte': 'Votre avis ?', 'type': 'texte_long', 'options': [], 'obligatoire': True}
CONTENU = {'introduction': '', 'sections': [{'titre': 'Partie 1', 'questions': [QUESTION]}]}


class SupprimerFormulaireTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        self.numero = 0

    def creer(self, nom='Quiz de test à supprimer', type_formulaire='QUIZ', statut='CREE', **autres):
        return Formulaire.objects.create(organisme=self.compte.organisme, type=type_formulaire, nom=nom, statut=statut,
                                         contenu=CONTENU, **autres)

    def formation(self, intitule='BA'):
        self.numero += 1
        return Formation.objects.create(reference=f'F-{self.numero}', intitule=intitule, proprietaire=self.compte)

    def dans_une_session(self, formulaire, nombre_envois=1):
        """Une session dont `nombre_envois` envois programment ce questionnaire (SCRUM-170)."""
        session = Session.objects.create(formation=self.formation(), date_debut=date(2026, 12, 3),
                                         date_fin=date(2026, 12, 4))
        for _ in range(nombre_envois):
            envoi = Envoi.objects.create(session=session, date_envoi=date(2026, 12, 2), heure_envoi=time(9),
                                         mode=Envoi.Mode.AUTOMATIQUE)
            EnvoiElement.objects.create(envoi=envoi, type=EnvoiElement.Type.QUESTIONNAIRE, reference=str(formulaire.pk),
                                        nom=formulaire.nom)
        return session

    def supprimer(self, identifiant, client=None):
        return (client or self.client).delete(f'/formulaires/{identifiant}/')

    def test_ca1_quiz_cree_par_vous_supprime_204(self):
        quiz = self.creer()
        reponse = self.supprimer(quiz.pk)
        self.assertEqual(reponse.status_code, 204)
        self.assertFalse(Formulaire.objects.filter(pk=quiz.pk).exists())
        noms = [f['nom'] for f in self.client.get('/formulaires/?type=QUIZ').json()['formulaires']]
        self.assertNotIn('Quiz de test à supprimer', noms)

    def test_questionnaire_importe_sans_origine_supprime(self):
        importe = self.creer('Questionnaire d\'accueil', 'QUESTIONNAIRE', 'IMPORTE', nom_fichier_importe='accueil.docx')
        self.assertEqual(self.supprimer(importe.pk).status_code, 204)

    def test_ca3_questionnaire_fourni_ou_sa_version_403(self):
        reponse = self.supprimer('origine-SATISFACTION_CHAUD')
        self.assertEqual(reponse.status_code, 403)
        self.assertEqual(reponse.json()['code'], 'FORMULAIRE_FOURNI')
        version = self.client.put('/formulaires/origine-SATISFACTION_CHAUD/', {'contenu': CONTENU},
                                  content_type='application/json').json()
        self.assertEqual(self.supprimer(version['id']).status_code, 403)
        self.assertTrue(Formulaire.objects.filter(pk=version['id']).exists())

    def test_ca4_utilise_dans_2_sessions_409(self):
        questionnaire = self.creer('Questionnaire de positionnement', 'QUESTIONNAIRE')
        self.dans_une_session(questionnaire, nombre_envois=2)  # 2 envois de la même session : 1 session
        self.dans_une_session(questionnaire)
        reponse = self.supprimer(questionnaire.pk)
        self.assertEqual(reponse.status_code, 409)
        self.assertEqual(reponse.json(), {
            'code': 'FORMULAIRE_UTILISE', 'nombre': 2,
            'detail': '« Questionnaire de positionnement » est utilisé dans 2 sessions : il ne peut pas être supprimé.'})
        self.assertTrue(Formulaire.objects.filter(pk=questionnaire.pk).exists())

    def test_utilise_dans_1_session_singulier(self):
        questionnaire = self.creer('Avis', 'QUESTIONNAIRE')
        self.dans_une_session(questionnaire)
        self.assertEqual(self.supprimer(questionnaire.pk).json()['detail'],
                         '« Avis » est utilisé dans 1 session : il ne peut pas être supprimé.')

    def test_ca5_quiz_duplique_pour_1_formation_409_et_rien_n_est_supprime(self):
        quiz = self.creer('Quiz final Excel')
        ba = self.formation('BA')
        copie = self.client.post(f'/formations/{ba.pk}/formulaires/{quiz.pk}/', {'contenu': CONTENU},
                                 content_type='application/json')
        self.assertEqual(copie.status_code, 201)
        reponse = self.supprimer(quiz.pk)
        self.assertEqual(reponse.status_code, 409)
        self.assertEqual(reponse.json(), {
            'code': 'FORMULAIRE_DUPLIQUE', 'nombre': 1,
            'detail': '« Quiz final Excel » a été dupliqué pour 1 formation : il ne peut pas être supprimé.'})
        self.assertEqual(Formulaire.objects.filter(pk__in=[quiz.pk, copie.json()['id']]).count(), 2)
        # La liste donne ce nombre pour refuser dès le clic
        (carte,) = self.client.get('/formulaires/?type=QUIZ').json()['formulaires']
        self.assertEqual(carte['nb_formations_copie'], 1)

    def test_duplique_pour_2_formations_pluriel(self):
        quiz = self.creer('Quiz')
        for intitule in ('BA', 'Excel'):
            self.client.post(f'/formations/{self.formation(intitule).pk}/formulaires/{quiz.pk}/', {'contenu': CONTENU},
                             content_type='application/json')
        self.assertIn('dupliqué pour 2 formations', self.supprimer(quiz.pk).json()['detail'])

    def test_copie_de_formation_autre_organisme_inexistant_404_et_sans_connexion_401(self):
        quiz = self.creer()
        copie = self.client.post(f'/formations/{self.formation().pk}/formulaires/{quiz.pk}/', {'contenu': CONTENU},
                                 content_type='application/json').json()
        self.assertEqual(self.supprimer(copie['id']).status_code, 404)
        autre = Client()
        connecter(autre, email='autre@organisme.fr')
        self.assertEqual(self.supprimer(quiz.pk, autre).status_code, 404)
        self.assertEqual(self.supprimer('999999').status_code, 404)
        self.assertEqual(self.supprimer(quiz.pk, Client()).status_code, 401)
        self.assertTrue(Formulaire.objects.filter(pk=quiz.pk).exists())

    def test_cartes_nb_formations_copie_seulement_sans_origine(self):
        self.creer('Questionnaire créé', 'QUESTIONNAIRE')
        cartes = self.client.get('/formulaires/?type=QUESTIONNAIRE').json()['formulaires']
        self.assertEqual({c['nom']: c.get('nb_formations_copie') for c in cartes if not c['code_origine']},
                         {'Questionnaire créé': 0})
        self.assertTrue(all('nb_formations_copie' not in c for c in cartes if c['code_origine']))

    def test_logs_sans_nom_du_formulaire(self):
        quiz = self.creer('Quiz confidentiel')
        fourni = 'origine-SATISFACTION_CHAUD'
        with self.assertLogs('quali_formation.metier', level='INFO') as logs:
            self.supprimer(fourni)
            self.supprimer(quiz.pk)
        refus, reussi = logs.records
        self.assertEqual((refus.levelname, refus.errorCode), ('WARNING', 'FORMULAIRE_FOURNI'))
        self.assertEqual((reussi.levelname, reussi.getMessage(), reussi.identifiant), ('INFO', 'Formulaire supprimé', str(quiz.pk)))
        self.assertNotIn('confidentiel', json.dumps([r.__dict__ for r in logs.records], default=str))
