"""SCRUM-284 « Un onglet par type d'envoi » : documents importés réutilisables (liste et copie) et lignes du plan type
rangées dans l'onglet Quiz (Test de positionnement, Évaluation des acquis), qui attendent un quiz."""

from django.core.files.uploadedfile import SimpleUploadedFile

from quali_formation.models import Envoi, FichierImporte, Formulaire
from quali_formation.test_envois import connecter
from quali_formation.test_plan_type import PlanTypeBase
from quali_formation.tests import creer_centre


class DocumentsImportesTests(PlanTypeBase):
    """GET /sessions/<id>/envois/fichiers/ et POST /sessions/<id>/envois/fichiers/<fichier>/copie."""

    def importer(self, nom='reglement.pdf', contenu=b'%PDF-1.4 reglement'):
        return self.client.post(f'{self.url()}fichiers/', {'fichier': SimpleUploadedFile(nom, contenu)}).json()['id']

    def liste(self):
        return self.client.get(f'{self.url()}fichiers/').json()['fichiers']

    def test_seuls_les_fichiers_deja_dans_un_envoi_un_par_nom_et_taille(self):
        abandonne = self.importer('brouillon.pdf')  # choisi puis abandonné : pas proposé
        premier = self.importer()
        self.assertEqual(self.envoi(elements=[{'type': 'FICHIER', 'reference': str(premier)}]).status_code, 201)
        copie = self.client.post(f'{self.url()}fichiers/{premier}/copie').json()['id']
        self.assertEqual(self.envoi(elements=[{'type': 'FICHIER', 'reference': str(copie)}]).status_code, 201)
        livret = self.importer('livret.pdf', b'%PDF livret')
        self.envoi(elements=[{'type': 'FICHIER', 'reference': str(livret)}])
        fichiers = self.liste()
        self.assertEqual([(f['id'], f['nom'], f['format']) for f in fichiers],
                         [(livret, 'livret.pdf', 'pdf'), (premier, 'reglement.pdf', 'pdf')])
        self.assertNotIn(abandonne, [f['id'] for f in fichiers])
        self.assertRegex(fichiers[0]['date_import'], r'^\d{4}-\d{2}-\d{2}$')

    def test_copie_libre_l_original_reste_avec_son_envoi(self):
        original = self.importer()
        envoi = self.envoi(elements=[{'type': 'FICHIER', 'reference': str(original)}]).json()['id']
        reponse = self.client.post(f'{self.url()}fichiers/{original}/copie')
        self.assertEqual(reponse.status_code, 201)
        copie = FichierImporte.objects.get(pk=reponse.json()['id'])
        self.assertEqual((copie.nom, copie.envoi, bytes(copie.contenu)), ('reglement.pdf', None, b'%PDF-1.4 reglement'))
        self.assertEqual(FichierImporte.objects.get(pk=original).envoi_id, envoi)

    def test_fichier_d_un_autre_centre_ni_liste_ni_copie(self):
        autre = FichierImporte.objects.create(organisme=creer_centre('Autre'), nom='x.pdf', format='pdf', taille=1,
                                              contenu=b'x')
        self.assertEqual(self.liste(), [])
        reponse = self.client.post(f'{self.url()}fichiers/{autre.pk}/copie')
        self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'ELEMENT_INTROUVABLE'))
        connecter(self.client, 'autre@organisme.fr')
        self.assertEqual(self.client.get(f'{self.url()}fichiers/').json()['code'], 'SESSION_INTROUVABLE')


class LignesQuizTests(PlanTypeBase):
    """Test de positionnement et Évaluation des acquis attendent un quiz ; les autres lignes questionnaire, un
    questionnaire qui n'est pas un quiz."""

    def setUp(self):
        super().setUp()
        quiz = Formulaire.objects.create(organisme=self.compte.organisme, type='QUIZ', nom='Quiz Excel',
                                         contenu={'sections': []})
        self.quiz = {'type': 'QUESTIONNAIRE', 'reference': str(quiz.pk)}
        self.questionnaire_choisi = {'type': 'QUESTIONNAIRE', 'reference': f'origine-{self.questionnaire.code}'}

    def ligne(self, code, element):
        return [{**l, 'element': element} for l in self.tout() if l['code'] == code]

    def test_creation_quiz_pour_positionnement_questionnaire_refuse(self):
        reponse = self.creer(self.ligne('POSITIONNEMENT', self.questionnaire_choisi))
        self.assertEqual((reponse.status_code, reponse.json()['code'], reponse.json()['detail']),
                         (400, 'ELEMENT_INCOMPATIBLE', '« Test de positionnement » attend un quiz.'))
        reponse = self.creer(self.ligne('ANALYSE_BESOIN', self.quiz))
        self.assertEqual(reponse.json()['detail'], '« Analyse du besoin » attend un questionnaire.')
        self.assertFalse(Envoi.objects.exists())
        self.assertEqual(self.creer(self.ligne('EVALUATION', self.quiz)).status_code, 201)

    def test_ajout_depuis_le_tableau(self):
        self.creer(self.tout())
        evaluation = Envoi.objects.get(code_plan='EVALUATION')
        url = f'/sessions/{self.janvier.pk}/envois/{evaluation.pk}/element'
        reponse = self.client.post(url, self.questionnaire_choisi, content_type='application/json')
        self.assertEqual((reponse.status_code, reponse.json()['detail']), (400, 'Cet envoi attend un quiz.'))
        reponse = self.client.post(url, self.quiz, content_type='application/json')
        self.assertEqual(reponse.status_code, 200)
