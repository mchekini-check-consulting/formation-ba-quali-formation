"""SCRUM-235 « Disposer des questionnaires d'origine et de la rubrique Quiz » : GET /formulaires/?type=…
(RG40, RG41, RG42, RG43, RG44, RGT1) et chargement de la clé « questionnaires » du fichier de données."""

import importlib
import json
from pathlib import Path

from django.apps import apps
from django.test import Client, TestCase

from quali_formation.models import Formation, Formulaire, FormulaireOrigine, Variable
from quali_formation.tests import connecter

FICHIER = Path(__file__).resolve().parent / 'donnees_modeles' / 'questionnaires-et-quiz.json'
DONNEES = json.loads(FICHIER.read_text(encoding='utf-8'))
CODES = ['ANALYSE_POSITIONNEMENT', 'ANALYSE_BESOIN_CLIENT', 'SATISFACTION_CHAUD', 'SATISFACTION_FROID',
         'AVIS_ENTREPRISE', 'AVIS_FORMATEUR', 'AVIS_FINANCEUR', 'RECLAMATION']
NOMS = ['Analyse du besoin et positionnement', "Analyse du besoin de l'entreprise", 'Satisfaction à chaud',
        'Satisfaction à froid (effets de la formation)', "Avis de l'entreprise cliente", 'Avis du formateur',
        'Avis du financeur', 'Formulaire de réclamation']
MIGRATION = importlib.import_module('quali_formation.migrations.0024_questionnaires_origine_donnees')


def nombre_de_questions(contenu):
    return sum(len(s['questions']) for s in contenu['sections'])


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
