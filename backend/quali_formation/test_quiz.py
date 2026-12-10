"""SCRUM-277 « Passer un quiz reçu par e-mail » : règles du quiz (quiz.py) et page publique GET / POST /reponses/<lien>/
pour un quiz : mélange, bonnes réponses cachées, score, palier, correction, une seule tentative."""

from decimal import Decimal
from types import SimpleNamespace

from django.test import SimpleTestCase

from quali_formation import quiz
from quali_formation.models import ReponseQuestionnaire
from quali_formation.test_reponses import ReponsesBase

PARAMETRES = {'seuil': 70, 'acquis': 70, 'en_cours': 50, 'tentatives': 1, 'melange': False, 'correction': True}
ELEMENTS = ['Un', 'Deux', 'Trois']
QUIZ = {
    'introduction': 'Bonjour {{apprenant_prenom}}',
    'sections': [
        {'titre': 'Bases', 'questions': [
            {'texte': 'Capitale ?', 'type': 'choix_unique_note', 'options': ['A', 'B', 'C'], 'bonnes_reponses': [1],
             'points': 2, 'objectif': 1, 'obligatoire': True},
            {'texte': 'Lesquelles ?', 'type': 'choix_multiple_note', 'options': ['A', 'B', 'C', 'D'],
             'bonnes_reponses': [0, 2], 'points': 4, 'objectif': 1, 'obligatoire': True},
            {'texte': 'Vrai ?', 'type': 'vrai_faux_note', 'options': ['Vrai', 'Faux'], 'bonnes_reponses': [0],
             'points': 1, 'objectif': 2, 'obligatoire': True},
        ]},
        {'titre': 'Suite', 'questions': [
            {'texte': 'Dans l’ordre', 'type': 'ordre_note', 'options': ELEMENTS, 'points': 3, 'objectif': 2,
             'obligatoire': True},
            {'texte': 'Expliquez', 'type': 'texte_long_corrige', 'options': [], 'points': 5, 'objectif': 3,
             'obligatoire': False},
            {'texte': 'Signature', 'type': 'signature', 'options': [], 'obligatoire': False},
        ]},
    ],
}


def bon_ordre(options):
    """Réponse exacte à « Remettre dans l'ordre » : indices des éléments affichés, dans l'ordre du modèle."""
    return [options.index(e) for e in ELEMENTS]


class QuizBase(ReponsesBase):
    def setUp(self):
        super().setUp()
        self.parametrer()

    def parametrer(self, **parametres):
        self.formulaire.type = 'QUIZ'
        self.formulaire.nom = 'Quiz Excel'
        self.formulaire.contenu = QUIZ
        self.formulaire.parametres = {**PARAMETRES, **parametres}
        self.formulaire.save()

    def affiche(self):
        return self.client.get(self.adresse()).json()

    def reponses(self, multiple=(0, 1)):
        """Bonne réponse (2 pts), choix multiples à moitié faux (0 pt), vrai / faux juste (1 pt), ordre exact (3 pts)."""
        options = self.affiche()['questionnaire']['sections'][1]['questions'][0]['options']
        return {'0-0': 1, '0-1': list(multiple), '0-2': 0, '1-0': bon_ordre(options), '1-1': 'Parce que'}


class AfficherQuizTests(QuizBase):
    def test_ca1_quiz_affiche_sans_connexion_ni_bonnes_reponses(self):
        reponse = self.client.get(self.adresse())
        self.assertEqual(reponse.status_code, 200)
        d = reponse.json()
        self.assertEqual((d['nom'], d['quiz'], d['deja_repondu'], d['organisme']), ('Quiz Excel', True, False,
                                                                                    'Cap Compétences'))
        q = d['questionnaire']
        self.assertEqual(q['introduction'], 'Bonjour Sophie')
        self.assertNotIn('parametres', q)
        questions = [question for partie in q['sections'] for question in partie['questions']]
        self.assertEqual([x['texte'] for x in questions],
                         ['Capitale ?', 'Lesquelles ?', 'Vrai ?', 'Dans l’ordre', 'Expliquez', 'Signature'])
        self.assertFalse(any('bonnes_reponses' in x or 'ordre' in x for x in questions))

    def test_remettre_dans_l_ordre_toujours_en_desordre_et_stable(self):
        options = self.affiche()['questionnaire']['sections'][1]['questions'][0]['options']
        self.assertEqual(sorted(options), sorted(ELEMENTS))
        self.assertNotEqual(options, ELEMENTS)
        self.assertEqual(self.affiche()['questionnaire']['sections'][1]['questions'][0]['options'], options)

    def test_melange_des_questions_dans_chaque_partie_seulement(self):
        self.parametrer(melange=True)
        premiere = self.affiche()['questionnaire']['sections']
        self.assertEqual(self.affiche()['questionnaire']['sections'], premiere)  # même quiz à chaque ouverture
        self.assertEqual(sorted(x['texte'] for x in premiere[0]['questions']), ['Capitale ?', 'Lesquelles ?', 'Vrai ?'])
        choix = next(x for x in premiere[0]['questions'] if x['texte'] == 'Lesquelles ?')
        self.assertEqual(choix['options'], ['A', 'B', 'C', 'D'])  # réponses jamais mélangées (décision BA)


class PasserQuizTests(QuizBase):
    def test_ca2_score_palier_et_correction(self):
        reponse = self.repondre(self.reponses())
        self.assertEqual(reponse.status_code, 201)
        r = reponse.json()['resultat']
        self.assertEqual((r['score'], r['total'], r['pourcentage'], r['palier'], r['palier_libelle']),
                         (6, 10, 60, 'EN_COURS', 'En cours d’acquisition'))
        correction = r['correction']
        self.assertEqual(correction['points']['0-0'], {'obtenus': 2, 'sur': 2})
        self.assertEqual(correction['points']['0-1'], {'obtenus': 0, 'sur': 4})
        self.assertEqual(correction['points']['1-1'], {'a_corriger': True, 'sur': 5})
        self.assertEqual(correction['questionnaire']['sections'][0]['questions'][0]['bonnes_reponses'], [1])
        self.assertNotIn('parametres', correction['questionnaire'])
        self.assertEqual(correction['reponses']['1-1'], 'Parce que')
        enregistree = ReponseQuestionnaire.objects.get()
        self.assertEqual((enregistree.score, enregistree.total, enregistree.pourcentage, enregistree.palier),
                         (Decimal(6), Decimal(10), 60, 'EN_COURS'))
        self.assertEqual(enregistree.questionnaire['type'], 'QUIZ')

    def test_choix_multiples_tout_ou_rien_dans_le_score_et_la_correction(self):
        """Recette SCRUM-277 : une bonne réponse oubliée ou une mauvaise cochée : 0 ; exactement les bonnes : tout."""
        cas = (((0,), 6, 60, 'EN_COURS', 0), ((0, 2, 1), 6, 60, 'EN_COURS', 0), ((0, 2), 10, 100, 'ACQUIS', 4))
        for multiple, score, pourcentage, palier, obtenus in cas:
            with self.subTest(multiple=multiple):
                ReponseQuestionnaire.objects.all().delete()
                r = self.repondre(self.reponses(multiple=multiple)).json()['resultat']
                self.assertEqual((r['score'], r['pourcentage'], r['palier']), (score, pourcentage, palier))
                self.assertEqual(r['correction']['points']['0-1'], {'obtenus': obtenus, 'sur': 4})

    def test_quiz_melange_note_dans_l_ordre_affiche(self):
        self.parametrer(melange=True)
        sections = self.affiche()['questionnaire']['sections']
        bonnes = {'Capitale ?': 1, 'Lesquelles ?': [0, 2], 'Vrai ?': 0}
        reponses = {f'0-{q}': bonnes[x['texte']] for q, x in enumerate(sections[0]['questions'])}
        for q, x in enumerate(sections[1]['questions']):
            if x['type'] == 'ordre_note':
                reponses[f'1-{q}'] = bon_ordre(x['options'])
        r = self.repondre(reponses).json()['resultat']
        self.assertEqual((r['score'], r['total'], r['pourcentage'], r['palier']), (10, 10, 100, 'ACQUIS'))
        self.assertEqual(ReponseQuestionnaire.objects.get().questionnaire['sections'][0]['questions'][0]['texte'],
                         sections[0]['questions'][0]['texte'])

    def test_sans_correction_affichee(self):
        self.parametrer(correction=False)
        r = self.repondre(self.reponses()).json()['resultat']
        self.assertNotIn('correction', r)
        self.assertEqual(r['palier'], 'EN_COURS')

    def test_ca3_question_sans_reponse_rien_n_est_envoye(self):
        reponses = self.reponses()
        del reponses['0-1']
        reponse = self.repondre(reponses)
        self.assertEqual((reponse.status_code, reponse.json()['code'], reponse.json()['questions']),
                         (400, 'QUESTIONS_OBLIGATOIRES', ['0-1']))
        self.assertFalse(ReponseQuestionnaire.objects.exists())

    def test_ordre_invalide_refuse(self):
        for valeur in ([0, 0, 1], [0, 1], [0, 1, 5], 'abc', [True, 0, 1]):
            with self.subTest(valeur=valeur):
                reponse = self.repondre({**self.reponses(), '1-0': valeur})
                self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'REPONSE_INVALIDE'))

    def test_ca4_une_seule_tentative_lien_rouvert_avec_le_resultat(self):
        reponses = self.reponses()
        self.assertEqual(self.repondre(reponses).status_code, 201)
        d = self.affiche()
        self.assertTrue(d['deja_repondu'] and d['quiz'])
        self.assertRegex(d['message'], r'^Vous avez déjà passé ce quiz le \d{2}/\d{2}/\d{4}\.$')
        self.assertNotIn('questionnaire', d)
        self.assertEqual((d['resultat']['score'], d['resultat']['palier']), (6, 'EN_COURS'))
        nouvelle = self.repondre(reponses)
        self.assertEqual((nouvelle.status_code, nouvelle.json()['code']), (409, 'DEJA_REPONDU'))
        self.assertIn('déjà passé ce quiz', nouvelle.json()['detail'])
        self.assertEqual(ReponseQuestionnaire.objects.count(), 1)


class ReglesQuizTests(SimpleTestCase):
    def question(self, type_question, bonnes, points=4):
        return {'type': type_question, 'options': ['A', 'B', 'C', 'D'], 'bonnes_reponses': bonnes, 'points': points}

    def test_choix_multiples_tout_ou_rien(self):
        q = self.question('choix_multiple_note', [0, 1])
        self.assertEqual(quiz._part_obtenue(q, [0, 1]), 1)
        self.assertEqual(quiz._part_obtenue(q, [0]), 0)  # cas de Paul : RECHERCHEV seule -> 0
        self.assertEqual(quiz._part_obtenue(q, [0, 1, 2]), 0)
        self.assertEqual(quiz._part_obtenue(q, [0, 2]), 0)
        self.assertEqual(quiz._part_obtenue(q, [2, 3]), 0)
        self.assertEqual(quiz._part_obtenue(q, None), 0)
        self.assertEqual(quiz._part_obtenue(self.question('choix_multiple_note', []), [0]), 0)

    def test_paliers(self):
        self.assertEqual([quiz.palier(p, PARAMETRES) for p in (100, 70, 69, 50, 49, 0)],
                         ['ACQUIS', 'ACQUIS', 'EN_COURS', 'EN_COURS', 'NON_ACQUIS', 'NON_ACQUIS'])

    def test_score_decimal_et_sans_question_notee(self):
        questionnaire = {'sections': [{'questions': [self.question('choix_unique_note', [0], points=1.5),
                                                     self.question('choix_unique_note', [0], points=3)]}]}
        note = quiz.noter(questionnaire, {'0-0': 0, '0-1': 1})
        self.assertEqual((note['score'], note['pourcentage'], note['palier']), (Decimal('1.50'), 33, 'NON_ACQUIS'))
        vide = quiz.noter({'sections': [{'questions': [{'type': 'texte_long_corrige', 'points': 5}]}]}, {})
        self.assertEqual((vide['total'], vide['pourcentage'], vide['palier']), (0, None, ''))

    def test_points_illisibles_valent_1(self):
        self.assertEqual(quiz._points({'points': 'deux'}), 1)
        self.assertEqual(quiz._points({}), 1)

    def test_melange_calcule_sans_hasard(self):
        """Même graine (même lien) : même ordre ; graines différentes : ordres différents."""
        self.assertEqual(quiz._melange('216-33', 6), quiz._melange('216-33', 6))
        self.assertEqual(sorted(quiz._melange('216-33', 6)), list(range(6)))
        self.assertGreater(len({tuple(quiz._melange(f'lien-{n}', 6)) for n in range(20)}), 1)

    def test_desordre_jamais_dans_l_ordre_exact(self):
        self.assertEqual(quiz._desordre('lien', 1), [0])
        self.assertEqual(quiz._desordre('lien', 0), [])
        graines = [f'lien-{n}' for n in range(20)]
        # Des graines tombent sur l'ordre exact une fois mélangées : elles sont décalées d'un cran
        self.assertTrue(any(quiz._melange(g, 2) == [0, 1] for g in graines))
        for g in graines:
            with self.subTest(graine=g):
                self.assertNotEqual(quiz._desordre(g, 2), [0, 1])
                self.assertEqual(sorted(quiz._desordre(g, 3)), [0, 1, 2])

    def test_parametres_par_defaut(self):
        self.assertEqual(quiz.parametres_du_quiz(SimpleNamespace())['acquis'], 70)
        self.assertFalse(quiz.parametres_du_quiz(SimpleNamespace(parametres={'melange': False}))['melange'])

    def test_resultat_nombres_lisibles(self):
        reponse = SimpleNamespace(questionnaire={'parametres': {'correction': False}}, score=Decimal('13.50'),
                                  total=Decimal('20.00'), pourcentage=68, palier='EN_COURS')
        self.assertEqual(quiz.resultat(reponse), {'score': 13.5, 'total': 20, 'pourcentage': 68, 'palier': 'EN_COURS',
                                                  'palier_libelle': 'En cours d’acquisition'})
