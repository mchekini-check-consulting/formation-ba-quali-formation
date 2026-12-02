"""SCRUM-242 « Importer son propre questionnaire ou quiz (Word ou Excel) » : POST /formulaires/import,
GET /formulaires/modele-import et enregistrement après un import (RG69 à RG73), avec les fichiers de test fournis."""

import io
import json
from pathlib import Path

import openpyxl
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, TestCase

from quali_formation.formulaire_import import (
    blocs_du_html,
    detecter_excel,
    detecter_word,
    normaliser,
)
from quali_formation.models import Formation, Formulaire
from quali_formation.services import TAILLE_MAX_WORD
from quali_formation.tests import connecter

FICHIERS = Path(__file__).resolve().parent / 'fichiers_test_import'
FORMAT_REFUSE = 'Format non accepté. Importez un fichier Word (.docx) ou Excel (.xlsx).'
TETE_EXCEL = ['Partie', 'Question', 'Type', 'Réponses proposées (séparées par |)', 'Bonne(s) réponse(s)', 'Points',
              'Objectif évalué (1 à 5)', 'Obligatoire (oui / non)']


def questions(resultat):
    return [q for s in resultat['sections'] for q in s['questions']]


def excel(*lignes):
    """Un .xlsx en mémoire, une ligne par liste."""
    classeur = openpyxl.Workbook()
    for ligne in lignes:
        classeur.active.append(ligne)
    tampon = io.BytesIO()
    classeur.save(tampon)
    return tampon.getvalue()


class ImporterFormulaireTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)

    def importer(self, nom, type_formulaire='QUESTIONNAIRE', contenu=None, client=None):
        donnees = contenu if contenu is not None else (FICHIERS / nom).read_bytes()
        return (client or self.client).post('/formulaires/import',
                                            {'fichier': SimpleUploadedFile(nom, donnees), 'type': type_formulaire})

    def test_ca1_ca2_questionnaire_word_2_parties_6_questions_et_leurs_types(self):
        reponse = self.importer('Questionnaire-accueil-test.docx')
        self.assertEqual(reponse.status_code, 200)
        resultat = reponse.json()
        self.assertEqual(resultat['titre'], "Questionnaire d'accueil")
        self.assertTrue(resultat['introduction'].startswith('Merci de remplir ce questionnaire'))
        self.assertEqual([(s['titre'], len(s['questions'])) for s in resultat['sections']],
                         [('Votre situation', 3), ('Vos attentes', 3)])
        self.assertEqual(resultat['nombre_questions'], 6)
        self.assertEqual(resultat['nom_fichier'], 'Questionnaire-accueil-test.docx')
        self.assertEqual([(q['type'], len(q['options'])) for q in questions(resultat)],
                         [('texte_long', 0), ('choix_unique', 3), ('oui_non', 0), ('echelle_1_5', 0),
                          ('choix_multiple', 3), ('texte_long', 0)])
        self.assertEqual(questions(resultat)[1]['options'], ["Moins d'un an", 'De 1 à 5 ans', 'Plus de 5 ans'])
        self.assertEqual(questions(resultat)[0]['texte'], 'Décrivez votre poste et vos missions principales :')
        self.assertFalse(any(q.get('a_verifier') for q in questions(resultat)))

    def test_ca3_quiz_word_bonnes_reponses_cochees_et_question_4_a_verifier(self):
        resultat = self.importer('Quiz-final-test.docx', 'QUIZ').json()
        self.assertEqual(resultat['titre'], 'Quiz final – Excel')
        self.assertEqual([s['titre'] for s in resultat['sections']], ['Les bases', 'Les fonctions'])
        q1, q2, q3, q4, q5 = questions(resultat)
        self.assertEqual((q1['type'], q1['options'][q1['bonnes_reponses'][0]]), ('choix_unique_note', 'Ctrl + C'))
        self.assertEqual((q2['type'], q2['options'][q2['bonnes_reponses'][0]]), ('vrai_faux_note', 'Vrai'))
        self.assertEqual((q3['type'], [q3['options'][i] for i in q3['bonnes_reponses']]),
                         ('choix_multiple_note', ['SOMME', 'MOYENNE']))
        self.assertEqual((q4['bonnes_reponses'], q4.get('a_verifier')), ([], True))
        self.assertEqual(q5['type'], 'texte_long_corrige')
        self.assertEqual([bool(q.get('a_verifier')) for q in (q1, q2, q3, q5)], [False] * 4)
        self.assertEqual((q1['points'], q1['objectif']), (1, 1))

    def test_ca4_questionnaire_excel_titre_4_questions_derniere_facultative(self):
        resultat = self.importer('Questionnaire-modele-Excel-test.xlsx').json()
        self.assertEqual(resultat['titre'], 'Satisfaction - modèle Excel')
        self.assertEqual([(s['titre'], len(s['questions'])) for s in resultat['sections']],
                         [('Votre avis', 3), ('Vos suggestions', 1)])
        self.assertEqual([(q['type'], q['obligatoire']) for q in questions(resultat)],
                         [('echelle_1_5', True), ('choix_unique', True), ('oui_non', True), ('texte_long', False)])
        self.assertEqual(questions(resultat)[1]['options'], ['Trop lent', 'Adapté', 'Trop rapide'])
        self.assertNotIn('points', questions(resultat)[0])

    def test_quiz_excel_bonnes_reponses_points_et_objectifs(self):
        resultat = self.importer('Quiz-modele-Excel-test.xlsx', 'QUIZ').json()
        self.assertEqual(resultat['titre'], 'Quiz Excel - modèle')
        self.assertEqual(len(resultat['sections']), 2)
        self.assertEqual([(q['type'], q.get('bonnes_reponses'), q['points'], q['objectif']) for q in questions(resultat)],
                         [('choix_unique_note', [0], 1, 1), ('vrai_faux_note', [0], 1, 1),
                          ('choix_multiple_note', [0, 1], 2, 2), ('texte_long_corrige', None, 3, 3)])
        self.assertFalse(any(q.get('a_verifier') for q in questions(resultat)))

    def test_excel_en_tete_bonne_s_reponse_s_reconnu(self):
        fichier = excel(['Titre', 'Quiz'], [], TETE_EXCEL,
                        ['Bases', 'Quel raccourci copie ?', 'Choix unique (noté)', 'Ctrl + C | Ctrl + V', 'Ctrl + C', 1, 1, 'oui'],
                        ['Bases', 'Lesquelles ?', 'Choix multiples (noté)', 'A | B | C', '1, 3', 2, 6, 'non'])
        q1, q2 = questions(self.importer('quiz.xlsx', 'QUIZ', fichier).json())
        self.assertEqual((q1['bonnes_reponses'], q2['bonnes_reponses']), ([0], [0, 2]))
        self.assertEqual((q2['objectif'], q2['obligatoire']), (5, False))  # objectif ramené entre 1 et 5

    def test_excel_type_inconnu_ou_vide_devine_et_a_verifier(self):
        fichier = excel(TETE_EXCEL, ['', 'Votre avis ?', 'Type inventé', 'Bien | Moyen', '', '', '', ''],
                        ['', 'Vous a-t-on accueilli ?', '', 'Oui | Non', '', '', '', ''],
                        ['', 'Commentaire', 'choix multiple', 'A | B', '', '', '', ''], ['', '', 'ligne vide', '', '', '', '', ''])
        resultat = self.importer('q.xlsx', contenu=fichier).json()
        self.assertEqual(resultat['titre'], '')
        self.assertEqual([s['titre'] for s in resultat['sections']], ['Partie 1'])
        self.assertEqual([(q['type'], bool(q.get('a_verifier'))) for q in questions(resultat)],
                         [('choix_unique', True), ('oui_non', True), ('choix_multiple', False)])

    def test_excel_quiz_alias_et_vrai_faux_sans_bonne_reponse_a_verifier(self):
        fichier = excel(TETE_EXCEL, ['P', 'La terre est ronde.', 'Vrai / Faux', '', '', 'x', '', ''],
                        ['P', 'Choisissez', 'choix unique', 'A | B', '', '', '', ''],
                        ['P', 'Remettre', 'ordre', 'A | B', '', '', '', ''])
        q1, q2, q3 = questions(self.importer('q.xlsx', 'QUIZ', fichier).json())
        self.assertEqual((q1['type'], q1['options'], q1['points'], q1.get('a_verifier')), ('vrai_faux_note', ['Vrai', 'Faux'], 1, True))
        self.assertEqual((q2['type'], q2.get('a_verifier')), ('choix_unique_note', True))
        self.assertEqual((q3['type'], q3.get('a_verifier')), ('ordre_note', None))

    def test_ca5_pdf_et_autres_formats_refuses(self):
        for nom in ('Fichier-non-accepte-test.pdf', 'questionnaire.doc', 'questionnaire.xls', 'questionnaire.csv'):
            with self.subTest(nom):
                contenu = (FICHIERS / nom).read_bytes() if nom.endswith('.pdf') else b'x'
                reponse = self.importer(nom, contenu=contenu)
                self.assertEqual(reponse.status_code, 400)
                self.assertEqual(reponse.json(), {'code': 'FORMAT_INVALIDE', 'detail': FORMAT_REFUSE})
        self.assertEqual(self.client.post('/formulaires/import', {'type': 'QUIZ'}).json()['code'], 'FORMAT_INVALIDE')

    def test_plus_de_10_mo_400(self):
        reponse = self.importer('gros.xlsx', contenu=b'x' * (TAILLE_MAX_WORD + 1))
        self.assertEqual(reponse.status_code, 400)
        self.assertEqual(reponse.json(), {'code': 'FICHIER_TROP_VOLUMINEUX', 'detail': 'Le fichier dépasse 10 Mo.'})

    def test_fichier_sans_question_400_et_rien_ne_change(self):
        sans_question = excel(['Titre', 'Vide'], ['Partie', 'Question'], ['Une partie', ''])
        avant = Formulaire.objects.count()
        for nom, contenu in (('vide.xlsx', sans_question), ('sans-en-tete.xlsx', excel(['a', 'b']))):
            reponse = self.importer(nom, contenu=contenu)
            self.assertEqual(reponse.status_code, 400)
            self.assertEqual(reponse.json()['code'], 'AUCUNE_QUESTION')
            self.assertTrue(reponse.json()['detail'].startswith('Aucune question n\'a été trouvée dans ce fichier'))
        self.assertEqual(Formulaire.objects.count(), avant)

    def test_fichiers_illisibles_400(self):
        for nom in ('abime.docx', 'abime.xlsx'):
            reponse = self.importer(nom, contenu=b'pas une archive')
            self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'FICHIER_ILLISIBLE'))

    def test_type_invalide_400_et_sans_connexion_401(self):
        self.assertEqual(self.importer('Quiz-final-test.docx', 'AUTRE').json()['code'], 'TYPE_INVALIDE')
        self.assertEqual(self.importer('Quiz-final-test.docx', client=Client()).status_code, 401)

    def test_ca7_rg72_rg73_l_import_n_enregistre_rien(self):
        avant = list(Formulaire.objects.values_list('pk', 'version'))
        self.importer('Questionnaire-accueil-test.docx')
        self.importer('Quiz-final-test.docx', 'QUIZ')
        self.assertEqual(list(Formulaire.objects.values_list('pk', 'version')), avant)

    def test_logs_sans_nom_de_fichier_ni_contenu(self):
        with self.assertLogs('quali_formation.metier', level='INFO') as logs:
            self.importer('Questionnaire-accueil-test.docx')
            self.importer('Fichier-non-accepte-test.pdf')
        reussi, refuse = logs.records
        self.assertEqual((reussi.levelname, reussi.getMessage(), reussi.type_formulaire, reussi.extension,
                          getattr(reussi, 'resultat.nombre_questions')),
                         ('INFO', 'Formulaire importé', 'QUESTIONNAIRE', '.docx', '6'))
        self.assertEqual((refuse.levelname, refuse.errorCode), ('WARNING', 'FORMAT_INVALIDE'))
        trace = json.dumps([r.__dict__ for r in logs.records], default=str)
        for interdit in ('accueil', 'Questionnaire-accueil', 'Fichier-non-accepte', 'Moins d'):
            self.assertNotIn(interdit, trace)


class EnregistrerApresImportTests(TestCase):
    """RG72 : le statut devient « Mon questionnaire / Mon quiz » à « Enregistrer » (sauf copie de formation)."""

    def setUp(self):
        self.compte = connecter(self.client)
        self.contenu = {k: v for k, v in self.client.post('/formulaires/import', {
            'fichier': SimpleUploadedFile('Questionnaire-accueil-test.docx',
                                          (FICHIERS / 'Questionnaire-accueil-test.docx').read_bytes()),
            'type': 'QUESTIONNAIRE'}).json().items() if k in ('introduction', 'sections')}

    def put(self, identifiant, **donnees):
        return self.client.put(f'/formulaires/{identifiant}/', {'contenu': self.contenu, **donnees},
                               content_type='application/json')

    def test_ca6_satisfaction_a_chaud_remplacee_titre_garde_statut_mon_questionnaire(self):
        reponse = self.put('origine-SATISFACTION_CHAUD', nom_fichier_importe='Questionnaire-accueil-test.docx')
        self.assertEqual(reponse.status_code, 200)
        page = reponse.json()
        self.assertEqual((page['nom'], page['statut'], page['nom_fichier_importe'], page['nombre_questions']),
                         ('Satisfaction à chaud', 'IMPORTE', 'Questionnaire-accueil-test.docx', 6))
        self.assertTrue(page['contenu']['introduction'].startswith('Merci de remplir'))
        # Enregistré à nouveau sans nouvel import : reste « Mon questionnaire », avec son nom de fichier
        page = self.put(page['id']).json()
        self.assertEqual((page['statut'], page['nom_fichier_importe']), ('IMPORTE', 'Questionnaire-accueil-test.docx'))
        # Import sur une version déjà enregistrée (« Personnalisé ») : « Mon questionnaire »
        autre = self.put('origine-AVIS_FORMATEUR').json()
        self.assertEqual(autre['statut'], 'PERSONNALISE')
        self.assertEqual(self.put(autre['id'], nom_fichier_importe='avis.xlsx').json()['statut'], 'IMPORTE')

    def test_nouveau_questionnaire_importe_cree_mon_questionnaire(self):
        reponse = self.client.post('/formulaires/', {'type': 'QUESTIONNAIRE', 'nom': "Questionnaire d'accueil",
                                                     'contenu': self.contenu, 'nom_fichier_importe': 'accueil.docx'},
                                   content_type='application/json')
        self.assertEqual(reponse.status_code, 201)
        self.assertEqual((reponse.json()['statut'], reponse.json()['nom_fichier_importe']), ('IMPORTE', 'accueil.docx'))
        sans_import = self.client.post('/formulaires/', {'type': 'QUESTIONNAIRE', 'nom': 'Autre', 'contenu': self.contenu},
                                       content_type='application/json').json()
        self.assertEqual((sans_import['statut'], sans_import['nom_fichier_importe']), ('CREE', None))

    def test_copie_de_formation_importee_reste_modele_de_la_formation(self):
        formation = Formation.objects.create(reference='F-1', intitule='Excel', proprietaire=self.compte)
        copie = self.client.post(f'/formations/{formation.pk}/formulaires/origine-SATISFACTION_CHAUD/',
                                 {'contenu': self.contenu}, content_type='application/json').json()
        page = self.put(copie['id'], nom_fichier_importe='accueil.docx').json()
        self.assertEqual((page['statut'], page['nom_fichier_importe']), ('FORMATION', 'accueil.docx'))
        self.assertEqual(Formulaire.objects.get(pk=copie['id']).statut, 'PERSONNALISE')

    def test_nom_de_fichier_illisible_400(self):
        reponse = self.put('origine-SATISFACTION_CHAUD', nom_fichier_importe=['x'])
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'CONTENU_INVALIDE'))


class ModeleImportTests(TestCase):
    def test_modeles_excel_questionnaire_et_quiz_avec_onglet_types(self):
        connecter(self.client)
        for type_formulaire, nom in (('QUESTIONNAIRE', 'Modele-import-questionnaire.xlsx'), ('QUIZ', 'Modele-import-quiz.xlsx')):
            with self.subTest(type_formulaire):
                reponse = self.client.get(f'/formulaires/modele-import?type={type_formulaire}')
                self.assertEqual(reponse.status_code, 200)
                self.assertIn(f'filename="{nom}"', reponse['Content-Disposition'])
                classeur = openpyxl.load_workbook(io.BytesIO(b''.join(reponse.streaming_content)))
                self.assertIn('Types', classeur.sheetnames)
                # Le modèle fourni se réimporte tel quel
                lignes = list(classeur.worksheets[0].iter_rows(values_only=True))
                self.assertEqual(len(questions(detecter_excel(lignes, type_formulaire == 'QUIZ'))), 4)

    def test_type_invalide_400_et_sans_connexion_401(self):
        self.assertEqual(Client().get('/formulaires/modele-import?type=QUIZ').status_code, 401)
        connecter(self.client)
        self.assertEqual(self.client.get('/formulaires/modele-import?type=AUTRE').status_code, 400)


class DetectionWordTests(TestCase):
    """RG70 : règles de détection sur du HTML de mammoth (sans fichier)."""

    def detecter(self, html, quiz=False):
        return detecter_word(html, quiz)

    def test_blocs_listes_gras_et_texte_hors_paragraphe(self):
        blocs = blocs_du_html('<h1>T</h1>libre<p><strong>Partie A</strong></p><ul><li>a<ul><li>b</li></ul></li></ul>'
                              '<ol><li><p>q ?</p></li></ol><p>x<br>y</p>')
        self.assertEqual([(b['k'], b['t'], b['gras']) for b in blocs],
                         [('h', 'T', False), ('p', 'libre', False), ('p', 'Partie A', True), ('uli', 'a', False),
                          ('uli', 'b', False), ('oli', 'q ?', False), ('p', 'x y', False)])

    def test_titre_en_gras_parties_en_gras_et_reponses_a_puces(self):
        resultat = self.detecter('<p><strong>Mon questionnaire</strong></p><p>Bienvenue à tous, merci de répondre '
                                 'à ce questionnaire avant la formation.</p><p><strong>Partie 2 : Avis</strong></p>'
                                 '<p>Q1) Votre avis ?</p><ul><li>Bien</li><li>Pas bien</li></ul>'
                                 '<p>Votre note sur 10 ?</p><p>0 1 2 3 4 5 6 7 8 9 10</p><p>Ajoutez un mot</p>')
        self.assertEqual(resultat['titre'], 'Mon questionnaire')
        self.assertTrue(resultat['introduction'].startswith('Bienvenue'))
        self.assertEqual(resultat['sections'][0]['titre'], 'Avis')
        q1, q2, q3 = questions(resultat)
        self.assertEqual((q1['texte'], q1['type'], q1['options']), ('Votre avis ?', 'choix_unique', ['Bien', 'Pas bien']))
        self.assertEqual(q2['type'], 'note_0_10')
        self.assertEqual((q3['texte'], q3['type'], q3.get('a_verifier')), ('Ajoutez un mot', 'texte_long', True))

    def test_quiz_bonnes_reponses_x_etoile_et_reponses_sur_une_ligne(self):
        resultat = self.detecter('<h1>Quiz</h1><p>1. Capitale ?</p><p>a) Paris (x)</p><p>b) Lyon</p>'
                                 '<p>2. Couleurs ?</p><p>☒ Bleu ☑ Rouge ☐ Vert</p><p>3. Oui ou non ?</p>'
                                 '<p>- Oui *</p><p>- Non</p><p>4. Niveau ?</p><p>1 2 3 4 5</p><p>5. Seule ?</p><p>- A</p>'
                                 '<p>6. Libre ?</p>', quiz=True)
        q1, q2, q3, q4, q5, q6 = questions(resultat)
        self.assertEqual((q1['options'], q1['bonnes_reponses']), (['Paris', 'Lyon'], [0]))
        self.assertEqual((q2['type'], q2['bonnes_reponses']), ('choix_multiple_note', [0, 1]))
        self.assertEqual((q3['type'], q3['bonnes_reponses']), ('choix_unique_note', [0]))
        self.assertEqual((q4['type'], q4['a_verifier']), ('auto_evaluation_objectifs', True))
        self.assertEqual((q5['type'], q5['a_verifier']), ('choix_unique_note', True))
        self.assertEqual((q6['type'], q6['a_verifier']), ('texte_long_corrige', True))

    def test_questionnaire_vrai_faux_et_question_sur_deux_lignes(self):
        resultat = self.detecter('<p>Introduction très longue qui ne peut pas être un titre parce qu\'elle dépasse '
                                 'nettement les quatre-vingt-dix caractères.</p><p>Vrai ou faux :</p><p>- Vrai</p>'
                                 '<p>- Faux</p><p>Expliquez :</p><p>en quelques mots</p><p>..........</p>'
                                 '<ul><li>Merci ?</li></ul>')
        self.assertEqual(resultat['titre'], '')
        q1, q2, q3 = questions(resultat)
        self.assertEqual((q1['type'], q1['options']), ('choix_unique', ['Vrai', 'Faux']))
        self.assertEqual((q2['texte'], q2['type']), ('Expliquez : en quelques mots', 'texte_long'))
        self.assertEqual(q3['texte'], 'Merci ?')

    def test_normaliser(self):
        self.assertEqual(normaliser('Échelle de 1 à 5 !'), 'echelle de 1 a 5')
        self.assertEqual(normaliser(None), '')
