"""SCRUM-235 « Disposer des questionnaires d'origine et de la rubrique Quiz » : GET /formulaires/?type=…
(RG40, RG41, RG42, RG43, RG44, RGT1) et chargement de la clé « questionnaires » du fichier de données."""

import importlib
import json
from pathlib import Path

from django.apps import apps
from django.test import Client, TestCase

from quali_formation.models import Formation, Formulaire, FormulaireOrigine, Variable
from quali_formation.services import nombre_de_questions
from quali_formation.tests import connecter

FICHIER = Path(__file__).resolve().parent / 'donnees_modeles' / 'questionnaires-et-quiz.json'
DONNEES = json.loads(FICHIER.read_text(encoding='utf-8'))
CODES = ['ANALYSE_POSITIONNEMENT', 'ANALYSE_BESOIN_CLIENT', 'SATISFACTION_CHAUD', 'SATISFACTION_FROID',
         'AVIS_ENTREPRISE', 'AVIS_FORMATEUR', 'AVIS_FINANCEUR', 'RECLAMATION']
NOMS = ['Analyse du besoin et positionnement', "Analyse du besoin de l'entreprise", 'Satisfaction à chaud',
        'Satisfaction à froid (effets de la formation)', "Avis de l'entreprise cliente", 'Avis du formateur',
        'Avis du financeur', 'Formulaire de réclamation']
MIGRATION = importlib.import_module('quali_formation.migrations.0024_questionnaires_origine_donnees')


class QuestionnairesOrigineMigrationTests(TestCase):
    def test_ca4_les_8_questionnaires_et_leurs_144_questions(self):
        self.assertEqual(list(FormulaireOrigine.objects.values_list('code', flat=True)), CODES)
        self.assertEqual(sum(nombre_de_questions(o.contenu) for o in FormulaireOrigine.objects.all()), 144)
        for questionnaire in DONNEES['questionnaires']:
            with self.subTest(questionnaire['code']):
                origine = FormulaireOrigine.objects.get(code=questionnaire['code'])
                self.assertEqual((origine.type, origine.nom, origine.indicateurs, origine.version),
                                 ('QUESTIONNAIRE', questionnaire['nom'], questionnaire['indicateurs'], 1))
                self.assertEqual(origine.contenu, {'introduction': questionnaire['introduction'],
                                                   'sections': questionnaire['sections']})

    def test_rg40_rg41_aucune_donnee_des_autres_cles_du_fichier(self):
        self.assertEqual(FormulaireOrigine.objects.count(), 8)
        self.assertFalse(FormulaireOrigine.objects.filter(type='QUIZ').exists())
        autres = {q['code'] for cle in ('questionnaires_optionnels', 'modeles_quiz_retires')
                  for q in DONNEES[cle] if isinstance(q, dict) and 'code' in q}
        self.assertTrue(autres)
        self.assertFalse(FormulaireOrigine.objects.filter(code__in=autres).exists())
        self.assertFalse(Formulaire.objects.exists())

    def test_chaque_variable_des_questionnaires_existe_dans_le_dictionnaire(self):
        codes = set(Variable.objects.values_list('code', flat=True))
        for origine in FormulaireOrigine.objects.all():
            for morceau in json.dumps(origine.contenu, ensure_ascii=False).split('{{')[1:]:
                self.assertIn(morceau.split('}}')[0].strip(), codes, origine.code)

    def test_migration_rejouee_sans_doublon(self):
        MIGRATION.charger(apps, None)
        MIGRATION.charger(apps, None)
        self.assertEqual(FormulaireOrigine.objects.count(), 8)


class ListeFormulairesTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)

    def lister(self, type_formulaire='QUESTIONNAIRE', client=None):
        return (client or self.client).get('/formulaires/', {'type': type_formulaire})

    def satisfaction(self):
        return FormulaireOrigine.objects.get(code='SATISFACTION_CHAUD')

    def test_ca1_nouvel_organisme_les_8_questionnaires_d_origine(self):
        reponse = self.lister()
        self.assertEqual(reponse.status_code, 200)
        cartes = reponse.json()['formulaires']
        self.assertEqual([c['nom'] for c in cartes], NOMS)
        self.assertEqual([c['id'] for c in cartes], [f'origine-{code}' for code in CODES])
        self.assertTrue(all(c['statut'] == 'ORIGINE' and c['type'] == 'QUESTIONNAIRE' for c in cartes))

    def test_ca3_contenu_de_la_vignette_et_libelles_des_variables(self):
        carte = next(c for c in self.lister().json()['formulaires'] if c['id'] == 'origine-SATISFACTION_CHAUD')
        self.assertEqual(carte['contenu'], self.satisfaction().contenu)
        self.assertEqual(set(carte), {'id', 'code_origine', 'type', 'nom', 'statut', 'contenu', 'date_maj',
                                      'nom_fichier_importe', 'variables'})
        libelles = {v['code']: v['libelle'] for v in carte['variables']}
        self.assertEqual(libelles['formation_intitule'], 'Intitulé de la formation')

    def test_ca2_rg41_aucun_quiz_fourni(self):
        reponse = self.lister('QUIZ')
        self.assertEqual((reponse.status_code, reponse.json()), (200, {'formulaires': []}))

    def test_ca5_rg42_la_version_de_l_organisme_remplace_l_origine(self):
        origine = self.satisfaction()
        sienne = Formulaire.objects.create(organisme=self.compte.organisme, type='QUESTIONNAIRE', origine=origine,
                                           nom=origine.nom, statut='PERSONNALISE',
                                           contenu={'introduction': 'Merci', 'sections': []})
        cartes = self.lister().json()['formulaires']
        self.assertEqual(len(cartes), 8)
        carte = cartes[2]
        self.assertEqual((carte['id'], carte['code_origine'], carte['statut'], carte['contenu']),
                         (sienne.pk, 'SATISFACTION_CHAUD', 'PERSONNALISE', {'introduction': 'Merci', 'sections': []}))
        self.assertIsNotNone(carte['date_maj'])

    def test_rg44_formulaires_crees_ou_importes_apres_les_questionnaires_fournis(self):
        cree = Formulaire.objects.create(organisme=self.compte.organisme, type='QUESTIONNAIRE', nom='Mon point d’étape',
                                         statut='CREE', contenu={'introduction': '', 'sections': []})
        quiz = Formulaire.objects.create(organisme=self.compte.organisme, type='QUIZ', nom='Quiz Excel', statut='IMPORTE',
                                         nom_fichier_importe='quiz.xlsx', contenu={'introduction': '', 'sections': []})
        cartes = self.lister().json()['formulaires']
        self.assertEqual((cartes[-1]['id'], cartes[-1]['statut'], cartes[-1]['code_origine']), (cree.pk, 'CREE', None))
        (carte_quiz,) = self.lister('QUIZ').json()['formulaires']
        self.assertEqual((carte_quiz['id'], carte_quiz['statut'], carte_quiz['nom_fichier_importe']),
                         (quiz.pk, 'IMPORTE', 'quiz.xlsx'))

    def test_copies_de_formation_exclues(self):
        formation = Formation.objects.create(reference='F-1', intitule='Excel', proprietaire=self.compte)
        Formulaire.objects.create(organisme=self.compte.organisme, type='QUESTIONNAIRE', origine=self.satisfaction(),
                                  formation=formation, nom='Satisfaction Excel', statut='PERSONNALISE',
                                  contenu={'introduction': '', 'sections': []})
        cartes = self.lister().json()['formulaires']
        self.assertEqual([c['statut'] for c in cartes], ['ORIGINE'] * 8)

    def test_rgt1_un_organisme_ne_voit_jamais_les_formulaires_d_un_autre(self):
        Formulaire.objects.create(organisme=self.compte.organisme, type='QUESTIONNAIRE', origine=self.satisfaction(),
                                  nom='Satisfaction à chaud', statut='PERSONNALISE', contenu={'introduction': 'A', 'sections': []})
        Formulaire.objects.create(organisme=self.compte.organisme, type='QUIZ', nom='Quiz A', statut='CREE',
                                  contenu={'introduction': '', 'sections': []})
        autre = Client()
        connecter(autre, 'autre@organisme-b.fr')
        cartes = self.lister(client=autre).json()['formulaires']
        self.assertEqual([c['statut'] for c in cartes], ['ORIGINE'] * 8)
        self.assertEqual(self.lister('QUIZ', client=autre).json()['formulaires'], [])

    def test_type_inconnu_400(self):
        for valeur in ('DEVIS', ''):
            reponse = self.client.get('/formulaires/', {'type': valeur} if valeur else {})
            self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'TYPE_INVALIDE'))

    def test_non_connecte_401(self):
        self.assertEqual(Client().get('/formulaires/', {'type': 'QUESTIONNAIRE'}).status_code, 401)

    def test_simple_lecture_pas_de_log_metier(self):
        with self.assertNoLogs('quali_formation.metier', level='INFO'):
            self.lister()


class PageFormulaireTests(TestCase):
    """SCRUM-236 « Voir un questionnaire ou un quiz » : GET /formulaires/<id>/ et GET /formulaires/<id>/origine (RG45)."""

    def setUp(self):
        self.compte = connecter(self.client)
        self.origine = FormulaireOrigine.objects.get(code='SATISFACTION_CHAUD')

    def version(self, statut='PERSONNALISE', organisme=None, **champs):
        return Formulaire.objects.create(organisme=organisme or self.compte.organisme, type='QUESTIONNAIRE',
                                         origine=self.origine, nom=self.origine.nom, statut=statut,
                                         contenu={'introduction': 'Ma version', 'sections': [
                                             {'titre': 'A', 'questions': [{'texte': 'Q', 'type': 'oui_non',
                                                                           'options': [], 'obligatoire': True}]}]},
                                         **champs)

    def test_ca1_questionnaire_fourni_avec_toutes_ses_questions(self):
        reponse = self.client.get('/formulaires/origine-SATISFACTION_CHAUD/')
        self.assertEqual(reponse.status_code, 200)
        page = reponse.json()
        self.assertEqual((page['id'], page['nom'], page['statut'], page['code_origine']),
                         ('origine-SATISFACTION_CHAUD', 'Satisfaction à chaud', 'ORIGINE', 'SATISFACTION_CHAUD'))
        self.assertEqual(page['contenu'], self.origine.contenu)
        self.assertEqual(page['nombre_questions'], nombre_de_questions(self.origine.contenu))
        self.assertEqual(page['nombre_questions'], 25)
        self.assertIsNone(page['parametres'])
        self.assertIn({'code': 'formation_intitule', 'libelle': 'Intitulé de la formation'}, page['variables'])

    def test_version_de_l_organisme_par_son_identifiant_ou_par_l_adresse_d_origine(self):
        sienne = self.version()
        for adresse in (f'/formulaires/{sienne.pk}/', '/formulaires/origine-SATISFACTION_CHAUD/'):
            page = self.client.get(adresse).json()
            self.assertEqual((page['id'], page['statut'], page['nombre_questions']), (sienne.pk, 'PERSONNALISE', 1), adresse)

    def test_quiz_avec_ses_parametres(self):
        quiz = Formulaire.objects.create(organisme=self.compte.organisme, type='QUIZ', nom='Quiz Excel', statut='CREE',
                                         contenu={'introduction': '', 'sections': []}, parametres={'seuil': 70})
        page = self.client.get(f'/formulaires/{quiz.pk}/').json()
        self.assertEqual((page['type'], page['parametres'], page['nombre_questions'], page['code_origine']),
                         ('QUIZ', {'seuil': 70}, 0, None))

    def test_ca3_origine_d_un_questionnaire_personnalise_la_version_fournie(self):
        sienne = self.version()
        reponse = self.client.get(f'/formulaires/{sienne.pk}/origine')
        self.assertEqual(reponse.status_code, 200)
        origine = reponse.json()
        self.assertEqual((origine['statut'], origine['contenu'], origine['nombre_questions']),
                         ('ORIGINE', self.origine.contenu, 25))

    def test_ca4_origine_d_un_questionnaire_encore_d_origine(self):
        origine = self.client.get('/formulaires/origine-SATISFACTION_CHAUD/origine').json()
        self.assertEqual((origine['id'], origine['statut']), ('origine-SATISFACTION_CHAUD', 'ORIGINE'))

    def test_origine_d_un_formulaire_cree_404(self):
        cree = Formulaire.objects.create(organisme=self.compte.organisme, type='QUESTIONNAIRE', nom='Le mien',
                                         statut='CREE', contenu={'introduction': '', 'sections': []})
        self.assertEqual(self.client.get(f'/formulaires/{cree.pk}/').status_code, 200)
        reponse = self.client.get(f'/formulaires/{cree.pk}/origine')
        self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'FORMULAIRE_INTROUVABLE'))

    def test_rgt1_formulaire_d_un_autre_organisme_404(self):
        autre = Client()
        autre_compte = connecter(autre, 'autre@organisme-b.fr')
        sienne = self.version(organisme=autre_compte.organisme)
        for adresse in (f'/formulaires/{sienne.pk}/', f'/formulaires/{sienne.pk}/origine'):
            self.assertEqual(self.client.get(adresse).status_code, 404, adresse)
        # Son adresse d'origine donne le questionnaire fourni, pas la version de l'autre organisme
        self.assertEqual(self.client.get('/formulaires/origine-SATISFACTION_CHAUD/').json()['statut'], 'ORIGINE')

    def test_adresses_inconnues_404(self):
        for adresse in ('/formulaires/origine-INCONNU/', '/formulaires/999999/', '/formulaires/abc/',
                        '/formulaires/99999999999999999999999/', '/formulaires/origine-INCONNU/origine'):
            reponse = self.client.get(adresse)
            self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'FORMULAIRE_INTROUVABLE'), adresse)

    def test_non_connecte_401(self):
        for adresse in ('/formulaires/origine-SATISFACTION_CHAUD/', '/formulaires/origine-SATISFACTION_CHAUD/origine'):
            self.assertEqual(Client().get(adresse).status_code, 401, adresse)

    def test_simple_lecture_pas_de_log_metier(self):
        with self.assertNoLogs('quali_formation.metier', level='INFO'):
            self.client.get('/formulaires/origine-SATISFACTION_CHAUD/')
            self.client.get('/formulaires/origine-SATISFACTION_CHAUD/origine')


def question(texte='Une question', type_question='oui_non', options=None, obligatoire=True):
    return {'texte': texte, 'type': type_question, 'options': options or [], 'obligatoire': obligatoire}


class EnregistrerFormulaireTests(TestCase):
    """SCRUM-237 « Modifier un questionnaire ou un quiz sur la page » : PUT /formulaires/<id>/ (RG42, RG46 ter, RG47,
    RG51)."""

    def setUp(self):
        self.compte = connecter(self.client)
        self.origine = FormulaireOrigine.objects.get(code='SATISFACTION_CHAUD')
        self.contenu_origine = json.loads(json.dumps(self.origine.contenu))

    def put(self, contenu, identifiant='origine-SATISFACTION_CHAUD', nom=None, client=None):
        corps = {'contenu': contenu} if nom is None else {'nom': nom, 'contenu': contenu}
        return (client or self.client).put(f'/formulaires/{identifiant}/', data=json.dumps(corps),
                                           content_type='application/json')

    def modifie(self):
        contenu = json.loads(json.dumps(self.origine.contenu))
        contenu['sections'][0]['questions'][1]['texte'] = 'Le délai vous a-t-il convenu ?'
        return contenu

    def test_ca6_premier_enregistrement_cree_la_version_personnalisee_sans_toucher_a_l_origine(self):
        reponse = self.put(self.modifie())
        self.assertEqual(reponse.status_code, 200)
        page = reponse.json()
        sienne = Formulaire.objects.get(organisme=self.compte.organisme, origine=self.origine)
        self.assertEqual((page['id'], page['statut'], page['nom'], page['code_origine'], page['nombre_questions']),
                         (sienne.pk, 'PERSONNALISE', 'Satisfaction à chaud', 'SATISFACTION_CHAUD', 25))
        self.assertEqual((sienne.version, sienne.maj_par_id, sienne.type), (1, self.compte.pk, 'QUESTIONNAIRE'))
        self.assertEqual(sienne.contenu['sections'][0]['questions'][1]['texte'], 'Le délai vous a-t-il convenu ?')
        self.assertEqual(FormulaireOrigine.objects.get(pk=self.origine.pk).contenu, self.contenu_origine)
        cartes = self.client.get('/formulaires/', {'type': 'QUESTIONNAIRE'}).json()['formulaires']
        self.assertEqual((cartes[2]['nom'], cartes[2]['statut']), ('Satisfaction à chaud', 'PERSONNALISE'))

    def test_enregistrements_suivants_meme_version_numero_plus_un(self):
        self.put(self.modifie())
        sienne = Formulaire.objects.get(origine=self.origine)
        contenu = self.modifie()
        contenu['introduction'] = 'Nouvelle introduction {{formation_intitule}}'
        for identifiant in (sienne.pk, 'origine-SATISFACTION_CHAUD'):
            self.assertEqual(self.put(contenu, identifiant).status_code, 200)
        sienne.refresh_from_db()
        self.assertEqual((Formulaire.objects.count(), sienne.version, sienne.statut), (1, 3, 'PERSONNALISE'))
        self.assertEqual(sienne.contenu['introduction'], 'Nouvelle introduction {{formation_intitule}}')

    def test_rg48_parties_et_questions_dans_l_ordre_envoye(self):
        contenu = {'introduction': '', 'sections': [
            {'titre': 'B', 'questions': [question('Deuxième'), question('Choix', 'choix_unique', ['a', 'b'])]},
            {'titre': 'A', 'questions': [question('Première', 'texte_long', obligatoire=False)]}]}
        page = self.put(contenu).json()
        self.assertEqual(page['contenu'], contenu)
        self.assertEqual(page['nombre_questions'], 3)

    def test_ca4_rg51_question_sans_texte_message_et_numero_rien_n_est_enregistre(self):
        contenu = self.modifie()
        contenu['sections'][0]['questions'][2]['texte'] = '  '
        reponse = self.put(contenu)
        self.assertEqual(reponse.status_code, 400)
        self.assertEqual(reponse.json(), {'code': 'FORMULAIRE_INVALIDE', 'detail': 'La question 3 n\'a pas de texte.',
                                          'question': 3})
        self.assertFalse(Formulaire.objects.exists())

    def test_rg51_question_a_choix_avec_moins_de_2_reponses(self):
        contenu = {'introduction': '', 'sections': [{'titre': 'A', 'questions': [
            question('Q1'), question('Q2', 'choix_multiple', ['Seule', '  '])]}]}
        reponse = self.put(contenu).json()
        self.assertEqual((reponse['detail'], reponse['question']), ('La question 2 doit proposer au moins 2 réponses.', 2))

    def test_rg51_au_moins_une_question(self):
        reponse = self.put({'introduction': '', 'sections': [{'titre': 'A', 'questions': []}]}).json()
        self.assertEqual((reponse['code'], reponse['detail']), ('FORMULAIRE_INVALIDE', 'Ajoutez au moins une question.'))

    def test_rg51_titre_obligatoire_pour_un_formulaire_cree(self):
        cree = Formulaire.objects.create(organisme=self.compte.organisme, type='QUIZ', nom='Quiz', statut='CREE',
                                         contenu={'introduction': '', 'sections': []})
        contenu = {'introduction': '', 'sections': [{'titre': 'A', 'questions': [question()]}]}
        for nom in ('', 'Nouveau quiz'):
            reponse = self.put(contenu, cree.pk, nom=nom).json()
            self.assertEqual(reponse['detail'], 'Donnez un titre à votre quiz avant d\'enregistrer.', nom)

    def test_rg46_ter_titre_modifiable_seulement_sans_modele_d_origine(self):
        cree = Formulaire.objects.create(organisme=self.compte.organisme, type='QUESTIONNAIRE', nom='Point d’étape',
                                         statut='CREE', contenu={'introduction': '', 'sections': []})
        contenu = {'introduction': '', 'sections': [{'titre': 'A', 'questions': [question()]}]}
        self.assertEqual(self.put(contenu, cree.pk, nom='  Point d’étape à mi-parcours ').json()['nom'],
                         'Point d’étape à mi-parcours')
        reponse = self.put(self.modifie(), nom='Mon autre titre')
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'TITRE_NON_MODIFIABLE'))
        self.assertFalse(Formulaire.objects.filter(origine=self.origine).exists())
        self.assertEqual(self.put(self.modifie(), nom='Satisfaction à chaud').status_code, 200)  # titre inchangé : accepté

    def test_contenu_illisible_400(self):
        for contenu in (None, 'texte', {'sections': []}, {'sections': [{'titre': 'A'}]},
                        {'sections': [{'titre': 'A', 'questions': [{'texte': 'Q', 'type': 'inconnu', 'options': []}]}]},
                        {'sections': [{'titre': 'A', 'questions': [{'texte': 'Q', 'type': 'oui_non', 'options': [1]}]}]},
                        {'introduction': 5, 'sections': [{'titre': 'A', 'questions': [question()]}]}):
            reponse = self.put(contenu)
            self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'CONTENU_INVALIDE'), contenu)
        self.assertFalse(Formulaire.objects.exists())

    def test_rgt1_put_sur_le_formulaire_d_un_autre_organisme_404(self):
        autre = Client()
        autre_compte = connecter(autre, 'autre@organisme-b.fr')
        sienne = Formulaire.objects.create(organisme=autre_compte.organisme, type='QUESTIONNAIRE', origine=self.origine,
                                           nom=self.origine.nom, statut='PERSONNALISE', contenu=self.modifie())
        reponse = self.put(self.modifie(), sienne.pk)
        self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'FORMULAIRE_INTROUVABLE'))
        sienne.refresh_from_db()
        self.assertEqual(sienne.version, 1)
        # Mon enregistrement par l'adresse d'origine crée ma propre version, sans toucher à la sienne
        self.assertEqual(self.put(self.modifie()).status_code, 200)
        self.assertEqual(Formulaire.objects.filter(origine=self.origine).count(), 2)

    def test_adresse_inconnue_404_et_non_connecte_401(self):
        self.assertEqual(self.put(self.modifie(), 'origine-INCONNU').status_code, 404)
        self.assertEqual(self.put(self.modifie(), client=Client()).status_code, 401)

    def test_log_info_formulaire_enregistre_sans_contenu(self):
        with self.assertLogs('quali_formation.metier', level='INFO') as logs:
            self.put(self.modifie())
        (ligne,) = logs.records
        self.assertEqual((ligne.levelname, ligne.layer, ligne.getMessage(), ligne.identifiant),
                         ('INFO', 'service', 'Formulaire enregistré', 'origine-SATISFACTION_CHAUD'))
        self.assertNotIn('délai', json.dumps(ligne.__dict__, default=str))


class CreerFormulaireTests(TestCase):
    """SCRUM-238 « Créer un questionnaire ou un quiz » : POST /formulaires/ (RG41, RG51, RG53 ter, RG54, RG57)."""

    def setUp(self):
        self.compte = connecter(self.client)
        self.contenu = {'introduction': 'Bonjour {{apprenant_prenom}}', 'sections': [
            {'titre': 'Partie 1', 'questions': [question('Comment avez-vous connu la formation ?', 'choix_unique',
                                                         ['Internet', 'Bouche-à-oreille'])]}]}

    def post(self, corps, client=None):
        return (client or self.client).post('/formulaires/', data=json.dumps(corps), content_type='application/json')

    def test_ca5_rg54_questionnaire_cree_par_vous_sans_origine_ni_formation(self):
        reponse = self.post({'type': 'QUESTIONNAIRE', 'nom': ' Questionnaire d’accueil ', 'contenu': self.contenu})
        self.assertEqual(reponse.status_code, 201)
        page = reponse.json()
        cree = Formulaire.objects.get()
        self.assertEqual((page['id'], page['nom'], page['statut'], page['code_origine'], page['nombre_questions']),
                         (cree.pk, 'Questionnaire d’accueil', 'CREE', None, 1))
        self.assertEqual((cree.organisme_id, cree.origine_id, cree.formation_id, cree.parametres, cree.version, cree.maj_par_id),
                         (self.compte.organisme_id, None, None, None, 1, self.compte.pk))
        self.assertEqual(cree.contenu, self.contenu)
        cartes = self.client.get('/formulaires/', {'type': 'QUESTIONNAIRE'}).json()['formulaires']
        self.assertEqual((len(cartes), cartes[-1]['nom'], cartes[-1]['statut']), (9, 'Questionnaire d’accueil', 'CREE'))
        # Pas de modèle d'origine (RG54)
        self.assertEqual(self.client.get(f'/formulaires/{cree.pk}/origine').status_code, 404)

    def test_rg57_quiz_avec_les_parametres_par_defaut(self):
        contenu = {'introduction': '', 'sections': [{'titre': 'Partie 1', 'questions': [
            {**question('Quelle fonction calcule une moyenne ?', 'choix_unique_note', ['SOMME', 'MOYENNE']),
             'bonnes_reponses': [1], 'points': 1, 'objectif': 1}]}]}
        page = self.post({'type': 'QUIZ', 'nom': 'Quiz Excel', 'contenu': contenu}).json()
        self.assertEqual((page['type'], page['statut'], page['parametres']), ('QUIZ', 'CREE', {
            'seuil': 70, 'acquis': 70, 'en_cours': 50, 'tentatives': 1, 'melange': True, 'correction': True}))
        self.assertEqual(self.client.get('/formulaires/', {'type': 'QUIZ'}).json()['formulaires'][0]['nom'], 'Quiz Excel')

    def test_ca2_rg51_titre_par_defaut_refuse_rien_n_est_cree(self):
        for type_formulaire, nom, mot in (('QUESTIONNAIRE', 'Nouveau questionnaire', 'questionnaire'),
                                          ('QUIZ', 'Nouveau quiz', 'quiz'), ('QUESTIONNAIRE', '  ', 'questionnaire')):
            reponse = self.post({'type': type_formulaire, 'nom': nom, 'contenu': self.contenu})
            self.assertEqual((reponse.status_code, reponse.json()['detail']),
                             (400, f'Donnez un titre à votre {mot} avant d\'enregistrer.'), nom)
        self.assertFalse(Formulaire.objects.exists())

    def test_rg51_question_sans_texte_refusee(self):
        self.contenu['sections'][0]['questions'].append(question(''))
        reponse = self.post({'type': 'QUESTIONNAIRE', 'nom': 'Accueil', 'contenu': self.contenu}).json()
        self.assertEqual((reponse['detail'], reponse['question']), ('La question 2 n\'a pas de texte.', 2))
        self.assertFalse(Formulaire.objects.exists())

    def test_rg53_ter_jamais_rattache_a_une_formation_ni_a_un_modele_d_origine(self):
        formation = Formation.objects.create(reference='F-1', intitule='Excel', proprietaire=self.compte)
        reponse = self.post({'type': 'QUESTIONNAIRE', 'nom': 'Accueil', 'contenu': self.contenu,
                             'formation': formation.pk, 'origine': 'SATISFACTION_CHAUD', 'statut': 'PERSONNALISE'})
        self.assertEqual(reponse.status_code, 201)
        cree = Formulaire.objects.get()
        self.assertEqual((cree.formation_id, cree.origine_id, cree.statut), (None, None, 'CREE'))

    def test_type_inconnu_400_et_non_connecte_401(self):
        reponse = self.post({'type': 'DEVIS', 'nom': 'Accueil', 'contenu': self.contenu})
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'TYPE_INVALIDE'))
        self.assertEqual(self.post({'type': 'QUESTIONNAIRE', 'nom': 'Accueil', 'contenu': self.contenu},
                                   client=Client()).status_code, 401)
        self.assertFalse(Formulaire.objects.exists())

    def test_rgt1_cree_pour_son_organisme_seulement(self):
        self.post({'type': 'QUESTIONNAIRE', 'nom': 'Accueil', 'contenu': self.contenu})
        autre = Client()
        connecter(autre, 'autre@organisme-b.fr')
        self.assertEqual(len(autre.get('/formulaires/', {'type': 'QUESTIONNAIRE'}).json()['formulaires']), 8)

    def test_log_info_formulaire_cree_sans_contenu_ni_nom(self):
        with self.assertLogs('quali_formation.metier', level='INFO') as logs:
            self.post({'type': 'QUESTIONNAIRE', 'nom': 'Questionnaire d’accueil', 'contenu': self.contenu})
        (ligne,) = logs.records
        self.assertEqual((ligne.levelname, ligne.layer, ligne.getMessage(), ligne.type_formulaire),
                         ('INFO', 'service', 'Formulaire créé', 'QUESTIONNAIRE'))
        trace = json.dumps(ligne.__dict__, default=str)
        self.assertNotIn('accueil', trace)
        self.assertNotIn('Internet', trace)


def question_notee(texte='Quelle fonction calcule une moyenne ?', type_question='choix_unique_note',
                   options=('SOMME', 'MOYENNE', 'MAX'), bonnes=(1,), points=1, objectif=1):
    return {'texte': texte, 'type': type_question, 'options': list(options), 'obligatoire': True,
            'bonnes_reponses': list(bonnes), 'points': points, 'objectif': objectif}


class ParametrerQuizTests(TestCase):
    """SCRUM-239 « Paramétrer un quiz » : bonnes réponses, points, objectif et paramètres dans PUT et POST /formulaires/
    (RG51, RG55, RG56, RG57)."""

    def setUp(self):
        self.compte = connecter(self.client)
        self.parametres = {'seuil': 70, 'acquis': 70, 'en_cours': 50, 'tentatives': 1, 'melange': True, 'correction': True}

    def contenu(self, *questions):
        return {'introduction': '', 'sections': [{'titre': 'Partie 1', 'questions': list(questions or [question_notee()])}]}

    def creer(self, contenu=None, parametres=None):
        corps = {'type': 'QUIZ', 'nom': 'Quiz Excel', 'contenu': contenu or self.contenu()}
        if parametres is not None:
            corps['parametres'] = parametres
        return self.client.post('/formulaires/', data=json.dumps(corps), content_type='application/json')

    def enregistrer(self, identifiant, contenu=None, parametres=None):
        corps = {'contenu': contenu or self.contenu(), 'parametres': parametres or self.parametres}
        return self.client.put(f'/formulaires/{identifiant}/', data=json.dumps(corps), content_type='application/json')

    def refus(self, reponse):
        self.assertEqual(reponse.status_code, 400)
        return reponse.json()['detail']

    def test_rg55_rg56_les_9_types_et_les_notes_sont_enregistres(self):
        contenu = self.contenu(
            question_notee(),
            question_notee('Fonctions de texte', 'choix_multiple_note', ('GAUCHE', 'SOMME', 'DROITE'), (0, 2), points=2, objectif=3),
            question_notee('Excel est un tableur', 'vrai_faux_note', ('Vrai', 'Faux'), (0,), objectif=2),
            question_notee('Remettez dans l’ordre', 'ordre_note', ('Ouvrir', 'Saisir', 'Enregistrer'), (), points=3),
            question_notee('Expliquez un TCD', 'texte_long_corrige', (), (), points=4, objectif=5),
            {**question('Votre niveau', 'niveau_4', ['Débutant', 'Intermédiaire', 'Avancé', 'Expert'])},
            question('Vos objectifs', 'auto_evaluation_objectifs'), question('Un commentaire ?', 'texte_long'),
            question('Signature', 'signature'))
        reponse = self.creer(contenu)
        self.assertEqual(reponse.status_code, 201)
        page = reponse.json()
        self.assertEqual(page['contenu'], contenu)
        self.assertEqual(page['nombre_questions'], 9)

    def test_ca2_rg51_question_notee_sans_bonne_reponse(self):
        detail = self.refus(self.creer(self.contenu(question(), question_notee(bonnes=()))))
        self.assertEqual(detail, 'Indiquez la bonne réponse de la question 2.')
        self.assertFalse(Formulaire.objects.exists())

    def test_ca1_choix_unique_une_seule_bonne_reponse_choix_multiples_plusieurs(self):
        self.assertEqual(self.refus(self.creer(self.contenu(question_notee(bonnes=(0, 1))))),
                         'La question 1 n\'accepte qu\'une bonne réponse.')
        self.assertEqual(self.refus(self.creer(self.contenu(question_notee(type_question='vrai_faux_note', options=('Vrai', 'Faux'),
                                                                           bonnes=(0, 1))))),
                         'La question 1 n\'accepte qu\'une bonne réponse.')
        cree = self.creer(self.contenu(question_notee(type_question='choix_multiple_note', bonnes=(0, 2))))
        self.assertEqual(cree.status_code, 201)
        self.assertEqual(cree.json()['contenu']['sections'][0]['questions'][0]['bonnes_reponses'], [0, 2])

    def test_rg56_points_et_objectif(self):
        self.assertEqual(self.refus(self.creer(self.contenu(question_notee(points=-1)))),
                         'Les points de la question 1 doivent être 0 ou plus.')
        for objectif in (0, 6, 2.5, '3'):
            self.assertEqual(self.refus(self.creer(self.contenu(question_notee(objectif=objectif)))),
                             'L\'objectif évalué de la question 1 doit être compris entre 1 et 5.', objectif)
        self.assertEqual(self.creer(self.contenu(question_notee(points=0, objectif=5))).status_code, 201)

    def test_bonne_reponse_hors_des_reponses_proposees_illisible(self):
        reponse = self.creer(self.contenu(question_notee(bonnes=(7,))))
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'CONTENU_INVALIDE'))

    def test_ca4_rg57_seuil_enregistre_puis_rouvert(self):
        quiz = self.creer().json()
        self.assertEqual(quiz['parametres'], self.parametres)  # valeurs proposées à la création
        reponse = self.enregistrer(quiz['id'], parametres={**self.parametres, 'seuil': 80, 'tentatives': 3, 'melange': False})
        self.assertEqual(reponse.status_code, 200)
        rouvert = self.client.get(f'/formulaires/{quiz["id"]}/').json()
        self.assertEqual((rouvert['parametres']['seuil'], rouvert['parametres']['tentatives'], rouvert['parametres']['melange']),
                         (80, 3, False))

    def test_ca5_rg57_en_cours_superieur_ou_egal_a_acquis_refuse_rien_n_est_enregistre(self):
        quiz = self.creer().json()
        detail = self.refus(self.enregistrer(quiz['id'], parametres={**self.parametres, 'acquis': 70, 'en_cours': 80}))
        self.assertEqual(detail, 'Le palier « En cours d\'acquisition » doit être inférieur au palier « Acquis ».')
        self.assertEqual(self.refus(self.enregistrer(quiz['id'], parametres={**self.parametres, 'en_cours': 70}))[:24],
                         'Le palier « En cours d\'a')
        self.assertEqual(Formulaire.objects.get().parametres, self.parametres)

    def test_rg57_seuil_acquis_et_tentatives(self):
        quiz = self.creer().json()
        cas = (({'seuil': 101}, 'Le seuil de réussite doit être compris entre 0 et 100 %.'),
               ({'seuil': -1}, 'Le seuil de réussite doit être compris entre 0 et 100 %.'),
               ({'acquis': 0, 'en_cours': 0}, 'Le palier « Acquis » doit être compris entre 1 et 100 %.'),
               ({'acquis': 101}, 'Le palier « Acquis » doit être compris entre 1 et 100 %.'),
               ({'tentatives': 0}, 'Le nombre de tentatives doit être d\'au moins 1.'),
               ({'tentatives': 1.5}, 'Le nombre de tentatives doit être d\'au moins 1.'))
        for valeurs, message in cas:
            self.assertEqual(self.refus(self.enregistrer(quiz['id'], parametres={**self.parametres, **valeurs})), message, valeurs)
        reponse = self.enregistrer(quiz['id'], parametres={**self.parametres, 'melange': 'oui'})
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'CONTENU_INVALIDE'))

    def test_put_sans_parametres_garde_ceux_enregistres(self):
        quiz = self.creer(parametres={**self.parametres, 'seuil': 60}).json()
        corps = {'contenu': self.contenu(question_notee(points=2))}
        self.assertEqual(self.client.put(f'/formulaires/{quiz["id"]}/', data=json.dumps(corps),
                                         content_type='application/json').json()['parametres']['seuil'], 60)

    def test_un_questionnaire_n_a_pas_de_parametres(self):
        cree = self.client.post('/formulaires/', data=json.dumps({
            'type': 'QUESTIONNAIRE', 'nom': 'Accueil', 'contenu': self.contenu(question('Q')), 'parametres': self.parametres}),
            content_type='application/json').json()
        self.assertIsNone(cree['parametres'])


class CopieFormationTests(TestCase):
    """SCRUM-240 « Dupliquer un questionnaire ou un quiz pour une formation » (RG14 à RG17, RG27, RG35, RG59, RG60,
    RG61) : GET /formulaires/<id>/formations, POST /formations/<id>/formulaires/<id_formulaire>/,
    GET /formations/<id>/formulaires/, POST …/reinitialiser, GET /bibliotheque/ et message RG59 du PUT."""

    def setUp(self):
        self.compte = connecter(self.client)
        self.numero = 0
        self.ba = self.formation('BA')
        self.origine = FormulaireOrigine.objects.get(code='SATISFACTION_CHAUD')

    def formation(self, intitule, statut=Formation.Statut.BROUILLON, proprietaire=None):
        self.numero += 1
        return Formation.objects.create(reference=f'F-{self.numero}', intitule=intitule, statut=statut,
                                        proprietaire=proprietaire or self.compte)

    def contenu(self):
        return json.loads(json.dumps(self.origine.contenu))

    def dupliquer(self, formation=None, identifiant='origine-SATISFACTION_CHAUD', contenu=None, client=None):
        return (client or self.client).post(f'/formations/{(formation or self.ba).pk}/formulaires/{identifiant}/',
                                            data=json.dumps({'contenu': contenu or self.contenu()}),
                                            content_type='application/json')

    def dossier(self, formation=None):
        return self.client.get(f'/formations/{(formation or self.ba).pk}/formulaires/').json()

    def test_ca1_rg35_copie_creee_a_l_enregistrement_et_tuile_de_la_formation(self):
        self.assertEqual(self.client.get('/bibliotheque/').json()['formations'], [])
        reponse = self.dupliquer()
        self.assertEqual(reponse.status_code, 201)
        copie = reponse.json()
        sienne = Formulaire.objects.get(formation=self.ba)
        self.assertEqual((copie['id'], copie['statut'], copie['nom'], copie['formation'], copie['bibliotheque_id'], copie['different']),
                         (sienne.pk, 'FORMATION', 'Satisfaction à chaud', {'id': self.ba.pk, 'intitule': 'BA'},
                          'origine-SATISFACTION_CHAUD', False))
        self.assertEqual((sienne.origine_id, sienne.source_id, sienne.organisme_id), (self.origine.pk, None, self.compte.organisme_id))
        self.assertEqual(self.client.get('/bibliotheque/').json()['formations'], [{'id': self.ba.pk, 'intitule': 'BA', 'nombre_documents': 1}])
        # La copie n'apparaît pas dans la liste des questionnaires de la Bibliothèque
        self.assertEqual(len(self.client.get('/formulaires/', {'type': 'QUESTIONNAIRE'}).json()['formulaires']), 8)

    def test_ca2_dossier_de_la_formation_copie_identique(self):
        self.dupliquer()
        dossier = self.dossier()
        self.assertEqual(dossier['formation'], {'id': self.ba.pk, 'intitule': 'BA'})
        (carte,) = dossier['formulaires']
        self.assertEqual((carte['nom'], carte['different'], carte['statut']), ('Satisfaction à chaud', False, 'FORMATION'))

    def test_ca3_rg61_copie_modifiee_differente_puis_retablie_sans_etre_supprimee(self):
        copie = self.dupliquer().json()
        contenu = self.contenu()
        contenu['introduction'] = 'Version BA'
        reponse = self.client.put(f'/formulaires/{copie["id"]}/', data=json.dumps({'contenu': contenu}),
                                  content_type='application/json')
        self.assertEqual((reponse.status_code, reponse.json()['different']), (200, True))
        self.assertNotIn('formations_avec_leur_copie', reponse.json())  # pas de message RG59 pour une copie
        self.assertTrue(self.dossier()['formulaires'][0]['different'])
        retablie = self.client.post(f'/formations/{self.ba.pk}/formulaires/origine-SATISFACTION_CHAUD/reinitialiser')
        self.assertEqual(retablie.status_code, 200)
        self.assertEqual((retablie.json()['id'], retablie.json()['different'], retablie.json()['contenu']),
                         (copie['id'], False, self.origine.contenu))
        self.assertEqual(Formulaire.objects.filter(formation=self.ba).count(), 1)

    def test_rg17_la_copie_devient_independante_de_la_bibliotheque(self):
        copie = self.dupliquer().json()
        contenu = self.contenu()
        contenu['introduction'] = 'Bibliothèque modifiée'
        self.client.put('/formulaires/origine-SATISFACTION_CHAUD/', data=json.dumps({'contenu': contenu}),
                        content_type='application/json')
        rouverte = self.client.get(f'/formulaires/{copie["id"]}/').json()
        self.assertEqual(rouverte['contenu'], self.origine.contenu)  # la copie ne change pas
        self.assertTrue(rouverte['different'])  # mais elle n'est plus identique au questionnaire de la Bibliothèque
        version = Formulaire.objects.get(formation__isnull=True, origine=self.origine)
        self.assertEqual(rouverte['bibliotheque_id'], version.pk)
        retablie = self.client.post(f'/formations/{self.ba.pk}/formulaires/{version.pk}/reinitialiser').json()
        self.assertEqual(retablie['contenu']['introduction'], 'Bibliothèque modifiée')

    def test_ca4_rg16_rg27_formations_proposees_dans_dupliquer(self):
        self.formation('Excel')
        self.formation('Ancienne', Formation.Statut.ARCHIVEE)
        self.formation('Autre organisme', proprietaire=connecter(Client(), 'autre@organisme-b.fr'))
        avant = self.client.get('/formulaires/origine-SATISFACTION_CHAUD/formations').json()
        self.assertEqual([f['intitule'] for f in avant['disponibles']], ['BA', 'Excel'])
        self.dupliquer()
        apres = self.client.get('/formulaires/origine-SATISFACTION_CHAUD/formations').json()
        self.assertEqual(([f['intitule'] for f in apres['disponibles']], [f['intitule'] for f in apres['deja_crees']]),
                         (['Excel'], ['BA']))
        reponse = self.dupliquer()
        self.assertEqual((reponse.status_code, reponse.json()['code']), (409, 'COPIE_FORMATION_EXISTANTE'))

    def test_rg27_formation_archivee_refusee(self):
        archivee = self.formation('Ancienne', Formation.Statut.ARCHIVEE)
        reponse = self.dupliquer(archivee)
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'FORMATION_ARCHIVEE'))
        self.assertFalse(Formulaire.objects.exists())

    def test_ca6_rg59_message_qui_cite_les_formations_qui_gardent_leur_copie(self):
        self.dupliquer()
        self.dupliquer(self.formation('Excel'))
        self.dupliquer(self.formation('Ancienne'))
        Formation.objects.filter(intitule='Ancienne').update(statut=Formation.Statut.ARCHIVEE)
        reponse = self.client.put('/formulaires/origine-SATISFACTION_CHAUD/', data=json.dumps({'contenu': self.contenu()}),
                                  content_type='application/json').json()
        self.assertEqual(reponse['formations_avec_leur_copie'], ['BA', 'Excel'])
        autre = self.client.put('/formulaires/origine-AVIS_FORMATEUR/', data=json.dumps({
            'contenu': FormulaireOrigine.objects.get(code='AVIS_FORMATEUR').contenu}), content_type='application/json').json()
        self.assertEqual(autre['formations_avec_leur_copie'], [])

    def test_formulaire_cree_duplique_par_sa_source_et_quiz_avec_ses_parametres(self):
        quiz = Formulaire.objects.create(
            organisme=self.compte.organisme, type='QUIZ', nom='Quiz Excel', statut='CREE',
            parametres={'seuil': 80, 'acquis': 70, 'en_cours': 50, 'tentatives': 1, 'melange': True, 'correction': True},
            contenu={'introduction': '', 'sections': [{'titre': 'A', 'questions': [{
                'texte': 'Moyenne ?', 'type': 'choix_unique_note', 'options': ['SOMME', 'MOYENNE'], 'obligatoire': True,
                'bonnes_reponses': [1], 'points': 1, 'objectif': 1}]}]})
        copie = self.dupliquer(identifiant=quiz.pk, contenu=quiz.contenu).json()
        enregistree = Formulaire.objects.get(pk=copie['id'])
        self.assertEqual((enregistree.source_id, enregistree.origine_id, enregistree.parametres['seuil']), (quiz.pk, None, 80))
        self.assertEqual((copie['type'], copie['bibliotheque_id'], copie['different']), ('QUIZ', quiz.pk, False))
        self.assertEqual(self.dossier()['formulaires'][0]['type'], 'QUIZ')

    def test_rg14_on_ne_duplique_pas_une_copie(self):
        copie = self.dupliquer().json()
        excel = self.formation('Excel')
        self.assertEqual(self.dupliquer(excel, identifiant=copie['id']).status_code, 404)
        self.assertEqual(self.client.get(f'/formulaires/{copie["id"]}/formations').status_code, 404)

    def test_rg51_copie_controlee_et_titre_de_la_bibliotheque(self):
        contenu = self.contenu()
        contenu['sections'][0]['questions'][0]['texte'] = ''
        reponse = self.dupliquer(contenu=contenu)
        self.assertEqual(reponse.json()['detail'], 'La question 1 n\'a pas de texte.')
        copie = self.dupliquer().json()
        titre = self.client.put(f'/formulaires/{copie["id"]}/', data=json.dumps({'nom': 'Autre', 'contenu': self.contenu()}),
                                content_type='application/json')
        self.assertEqual(titre.json()['code'], 'TITRE_NON_MODIFIABLE')  # RG46 ter

    def test_rgt1_formation_ou_formulaire_d_un_autre_organisme_404_et_401(self):
        autre_formation = self.formation('Autre', proprietaire=connecter(Client(), 'autre@organisme-b.fr'))
        self.assertEqual(self.dupliquer(autre_formation).status_code, 404)
        self.assertEqual(self.client.get(f'/formations/{autre_formation.pk}/formulaires/').status_code, 404)
        self.assertEqual(self.client.post(f'/formations/{self.ba.pk}/formulaires/origine-SATISFACTION_CHAUD/reinitialiser').status_code, 404)
        self.assertEqual(self.dupliquer(client=Client()).status_code, 401)
        self.assertEqual(Client().get(f'/formations/{self.ba.pk}/formulaires/').status_code, 401)

    def test_logs_creation_et_retablissement_sans_contenu(self):
        with self.assertLogs('quali_formation.metier', level='INFO') as logs:
            self.dupliquer()
            self.client.post(f'/formations/{self.ba.pk}/formulaires/origine-SATISFACTION_CHAUD/reinitialiser')
        self.assertEqual([l.getMessage() for l in logs.records], ['Copie de formation créée', 'Copie de formation rétablie'])
        self.assertNotIn('Merci', json.dumps([l.__dict__ for l in logs.records], default=str))


class RetablirQuestionnaireTests(TestCase):
    """SCRUM-241 « Rétablir le modèle d'origine d'un questionnaire » (RG45, RG62) : POST /formulaires/<id>/reinitialiser."""

    def setUp(self):
        self.compte = connecter(self.client)
        self.origine = FormulaireOrigine.objects.get(code='SATISFACTION_CHAUD')

    def modifie(self):
        contenu = json.loads(json.dumps(self.origine.contenu))
        contenu['sections'][0]['questions'][0]['texte'] = 'Version de l’organisme'
        return contenu

    def personnaliser(self, organisme=None, statut='PERSONNALISE'):
        return Formulaire.objects.create(organisme=organisme or self.compte.organisme, type='QUESTIONNAIRE',
                                         origine=self.origine, nom=self.origine.nom, statut=statut,
                                         contenu=self.modifie(), nom_fichier_importe='mon.docx' if statut == 'IMPORTE' else None)

    def retablir(self, identifiant, client=None):
        return (client or self.client).post(f'/formulaires/{identifiant}/reinitialiser')

    def test_ca1_personnalise_retabli_questions_d_origine_statut_origine(self):
        for statut in ('PERSONNALISE', 'IMPORTE'):
            sienne = self.personnaliser(statut=statut)
            reponse = self.retablir(sienne.pk)
            self.assertEqual(reponse.status_code, 200, statut)
            page = reponse.json()
            self.assertEqual((page['id'], page['statut'], page['contenu'], page['nom'], page['nom_fichier_importe']),
                             (sienne.pk, 'ORIGINE', self.origine.contenu, 'Satisfaction à chaud', None))
            sienne.refresh_from_db()
            self.assertEqual((sienne.statut, sienne.contenu, sienne.version, sienne.nom_fichier_importe),
                             ('ORIGINE', self.origine.contenu, 2, None))
            # La carte de la liste n'a plus d'étiquette (statut « Modèle d'origine »)
            cartes = self.client.get('/formulaires/', {'type': 'QUESTIONNAIRE'}).json()['formulaires']
            self.assertEqual(next(c for c in cartes if c['code_origine'] == 'SATISFACTION_CHAUD')['statut'], 'ORIGINE')
            sienne.delete()
        self.assertEqual(self.origine.versions.count(), 0)
        self.origine.refresh_from_db()
        self.assertNotIn('Version de l’organisme', json.dumps(self.origine.contenu, ensure_ascii=False))

    def test_ca3_rg62_la_copie_de_la_formation_ne_change_pas(self):
        sienne = self.personnaliser()
        ba = Formation.objects.create(reference='F-1', intitule='BA', proprietaire=self.compte)
        copie = Formulaire.objects.create(organisme=self.compte.organisme, type='QUESTIONNAIRE', origine=self.origine,
                                          formation=ba, nom=self.origine.nom, statut='PERSONNALISE', contenu=self.modifie())
        self.assertEqual(self.retablir(sienne.pk).status_code, 200)
        copie.refresh_from_db()
        self.assertEqual((copie.contenu, copie.version), (self.modifie(), 1))
        # La copie est maintenant différente du questionnaire de la Bibliothèque : « Rétablir… » lui est proposé (RG61)
        self.assertTrue(self.client.get(f'/formations/{ba.pk}/formulaires/').json()['formulaires'][0]['different'])

    def test_retabli_puis_modifie_redevient_personnalise(self):
        sienne = self.personnaliser()
        self.retablir(sienne.pk)
        reponse = self.client.put(f'/formulaires/{sienne.pk}/', data=json.dumps({'contenu': self.modifie()}),
                                  content_type='application/json')
        self.assertEqual((reponse.status_code, reponse.json()['statut']), (200, 'PERSONNALISE'))

    def test_jamais_enregistre_reste_le_modele_d_origine(self):
        reponse = self.retablir('origine-SATISFACTION_CHAUD')
        self.assertEqual((reponse.status_code, reponse.json()['statut'], reponse.json()['id']),
                         (200, 'ORIGINE', 'origine-SATISFACTION_CHAUD'))
        self.assertFalse(Formulaire.objects.exists())

    def test_ca4_sans_modele_d_origine_copie_ou_quiz_404(self):
        cree = Formulaire.objects.create(organisme=self.compte.organisme, type='QUESTIONNAIRE', nom='Le mien',
                                         statut='CREE', contenu={'introduction': '', 'sections': []})
        importe = Formulaire.objects.create(organisme=self.compte.organisme, type='QUESTIONNAIRE', nom='Importé',
                                            statut='IMPORTE', contenu={'introduction': '', 'sections': []})
        quiz = Formulaire.objects.create(organisme=self.compte.organisme, type='QUIZ', nom='Quiz', statut='CREE',
                                         contenu={'introduction': '', 'sections': []})
        ba = Formation.objects.create(reference='F-1', intitule='BA', proprietaire=self.compte)
        copie = Formulaire.objects.create(organisme=self.compte.organisme, type='QUESTIONNAIRE', origine=self.origine,
                                          formation=ba, nom=self.origine.nom, statut='PERSONNALISE', contenu=self.modifie())
        for identifiant in (cree.pk, importe.pk, quiz.pk, copie.pk, 'origine-INCONNU', 999999, 'abc'):
            reponse = self.retablir(identifiant)
            self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'FORMULAIRE_INTROUVABLE'), identifiant)
        copie.refresh_from_db()
        self.assertEqual(copie.version, 1)

    def test_rgt1_questionnaire_d_un_autre_organisme_404(self):
        autre = Client()
        autre_compte = connecter(autre, 'autre@organisme-b.fr')
        sienne = self.personnaliser(organisme=autre_compte.organisme)
        self.assertEqual(self.retablir(sienne.pk).status_code, 404)
        sienne.refresh_from_db()
        self.assertEqual((sienne.statut, sienne.version), ('PERSONNALISE', 1))

    def test_non_connecte_401_et_get_refuse(self):
        sienne = self.personnaliser()
        self.assertEqual(self.retablir(sienne.pk, client=Client()).status_code, 401)
        self.assertEqual(self.client.get(f'/formulaires/{sienne.pk}/reinitialiser').status_code, 405)
        sienne.refresh_from_db()
        self.assertEqual(sienne.statut, 'PERSONNALISE')

    def test_log_metier_sans_contenu(self):
        sienne = self.personnaliser()
        with self.assertLogs('quali_formation.metier', level='INFO') as logs:
            self.retablir(sienne.pk)
        self.assertEqual([l.getMessage() for l in logs.records], ['Questionnaire rétabli'])
        self.assertNotIn('Version de l', json.dumps([l.__dict__ for l in logs.records], default=str))
