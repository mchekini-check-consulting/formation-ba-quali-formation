"""SCRUM-311 « Générer un quiz avec l'IA dans la Bibliothèque » : POST /formulaires/ia/quiz/ (fin de formation, fin de
module), contrôles de la réponse de l'IA, droits, rien d'enregistré, aucune personne envoyée à l'IA, marqueur `ia`
retiré à l'enregistrement, journal. Aucun appel réseau : FournisseurFaux du service IA (SCRUM-307)."""

import json
from unittest import mock

from django.test import TestCase

from quali_formation.ia import fournisseurs
from quali_formation.ia.erreurs import MESSAGE_INDISPONIBLE, IaIndisponible
from quali_formation.ia.fournisseurs import FournisseurFaux
from quali_formation.models import (
    Apprenant,
    Formation,
    FormationObjectif,
    Formulaire,
    Sequence,
    SequenceObjectif,
    Utilisateur,
)
from quali_formation.quiz_ia import choisir
from quali_formation.tests import connecter, creer_centre

URL = '/formulaires/ia/quiz/'
OBJECTIFS = ['Utiliser RECHERCHEX et SI', 'Créer un tableau croisé dynamique', 'Concevoir un graphique', 'Fiabiliser un fichier']


def question(texte, objectif, type_question='choix_unique_note', options=('A', 'B', 'C'), bonnes=(1,)):
    return {'texte': texte, 'type': type_question, 'options': list(options), 'bonnes_reponses': list(bonnes), 'objectif': objectif}


CINQ = [question('Quelle fonction renvoie la valeur d’un code ?', 1), question('Où place-t-on le champ à additionner ?', 2),
        question('Quel graphique pour comparer 5 produits ?', 3), question('La validation des données permet de…', 4),
        question('Que renvoie =SI(A1>10;"Oui";"Non") si A1 vaut 8 ?', 1, 'vrai_faux_note', ('x', 'y'), (1,))]


class QuizIaTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        self.formation = self.creer_formation()
        self.faux = FournisseurFaux({'questions': json.loads(json.dumps(CINQ))})
        patch = mock.patch.object(fournisseurs, 'fournisseur_actif', return_value=self.faux)
        patch.start()
        self.addCleanup(patch.stop)

    def creer_formation(self, objectifs=OBJECTIFS, proprietaire=None):
        f = Formation.objects.create(reference=f'F-{Formation.objects.count()}', intitule='Excel – niveau intermédiaire',
                                     proprietaire=proprietaire or self.compte, statut='VALIDEE')
        crees = [FormationObjectif.objects.create(formation=f, ordre=i, libelle=o) for i, o in enumerate(objectifs)]
        for i, (titre, liens) in enumerate([('Rappels', [0]), ('Fonctions', [0]), ('Tableaux croisés', [1])]):
            s = Sequence.objects.create(formation=f, ordre=i, titre=titre, duree_heures=2, modalite='PRESENTIEL',
                                        contenu=f'Contenu {titre}', methodes_activites='Exercices')
            for p in liens:
                if p < len(crees):
                    SequenceObjectif.objects.create(sequence=s, objectif=crees[p])
        return f

    def generer(self, **donnees):
        corps = {'formation': self.formation.pk, 'type': 'FIN_FORMATION', 'nombre': 5, 'types': 'SIMPLES', **donnees}
        return self.client.post(URL, corps, content_type='application/json')

    def test_critere_1_quatre_objectifs_cinq_questions_chaque_objectif_evalue(self):
        avant = Formulaire.objects.count()
        reponse = self.generer()
        self.assertEqual(reponse.status_code, 200, reponse.content)
        quiz = reponse.json()
        self.assertEqual((quiz['nom'], quiz['sections'][0]['titre']), ('Évaluation des acquis – Excel – niveau intermédiaire', 'Évaluation des acquis'))
        questions = quiz['sections'][0]['questions']
        self.assertEqual(len(questions), 5)
        self.assertEqual({q['objectif'] for q in questions}, {1, 2, 3, 4})
        self.assertEqual(questions[4]['options'], ['Vrai', 'Faux'])
        self.assertTrue(all(q['ia'] and q['points'] == 1 and q['obligatoire'] for q in questions))
        self.assertEqual(Formulaire.objects.count(), avant)
        contenu = self.faux.appels[0]['contenu']
        self.assertIn('1. Utiliser RECHERCHEX et SI\n2. Créer', contenu)
        self.assertIn('- Rappels (objectifs 1) : Contenu Rappels Méthodes : Exercices', contenu)
        self.assertIn('Types autorisés : choix_unique_note, vrai_faux_note', contenu)

    def test_critere_2_fin_de_module_seulement_les_objectifs_des_sequences_cochees(self):
        ids = list(self.formation.sequences.order_by('ordre').values_list('pk', flat=True))[:2]
        self.faux.reponse = {'questions': [question(f'Q{i}', 1) for i in range(6)] + [question('Hors module', 2)]}
        quiz = self.generer(type='FIN_MODULE', sequences=ids).json()
        self.assertEqual(quiz['nom'], 'Quiz de fin de module – Excel – niveau intermédiaire')
        self.assertEqual({q['objectif'] for q in quiz['sections'][0]['questions']}, {1})
        contenu = self.faux.appels[0]['contenu']
        self.assertIn('Objectifs à évaluer :\n1. Utiliser RECHERCHEX et SI\n\nProgramme :', contenu)
        self.assertNotIn('Tableaux croisés', contenu)

    def test_reponses_de_l_ia_corrigees_ou_rejetees(self):
        mauvaises = [question('Deux bonnes réponses', 1, bonnes=(0, 1)), question('Objectif inconnu', 9),
                     question('Type refusé', 2, 'ordre_note'), question('', 3), question('Une seule réponse', 3, options=('A',))]
        self.faux.reponse = {'questions': mauvaises + CINQ + [question('En trop', 2)]}
        questions = self.generer().json()['sections'][0]['questions']
        self.assertEqual([q['texte'] for q in questions], [q['texte'] for q in CINQ])
        # Un objectif sans question : réponse rejetée
        self.faux.reponse = {'questions': [question(f'Q{i}', 1) for i in range(5)]}
        self.assertEqual(self.generer().status_code, 503)
        self.assertEqual(choisir([{'objectif': 1}, {'objectif': 1}, {'objectif': 2}], [1, 2], 2), [{'objectif': 1}, {'objectif': 2}])

    def test_tous_les_types_notes(self):
        self.faux.reponse = {'questions': CINQ[:4] + [question('Ordre', 1, 'ordre_note', bonnes=(2,)),
                                                      question('Plusieurs', 2, 'choix_multiple_note', bonnes=(0, 2))]}
        questions = self.generer(types='TOUS_NOTES').json()['sections'][0]['questions']
        self.assertEqual([q['bonnes_reponses'] for q in questions[4:]], [[]])
        self.assertIn('ordre_note', self.faux.appels[0]['contenu'])
        self.assertNotIn('texte_long_corrige', self.faux.appels[0]['contenu'])

    def test_controles_400_403_404_503(self):
        sans_objectif = self.creer_formation(objectifs=[])
        reponse = self.generer(formation=sans_objectif.pk)
        self.assertEqual((reponse.status_code, reponse.json()['detail']), (400, "Ajoutez d'abord des objectifs à la formation"))
        self.assertEqual(self.generer(type='FIN_MODULE').json()['detail'], 'Cochez au moins une séquence du module.')
        self.assertEqual(self.generer(type='FIN_MODULE', sequences=[999999]).json()['code'], 'SEQUENCE_INCONNUE')
        self.assertEqual(self.generer(type='POSITIONNEMENT').status_code, 400)
        self.assertEqual(self.generer(nombre=7).status_code, 400)
        six = self.creer_formation(objectifs=[*OBJECTIFS, 'Cinq', 'Six'])
        self.assertEqual(self.generer(formation=six.pk).json()['code'], 'TROP_D_OBJECTIFS')
        autre = self.creer_formation(proprietaire=Utilisateur.objects.create(
            email='x@autre.fr', mot_de_passe='x', cgu_acceptees_le='2026-01-01T00:00Z', organisme=creer_centre('Autre')))
        self.assertEqual(self.generer(formation=autre.pk).status_code, 404)
        self.faux.erreur = IaIndisponible('DELAI')
        self.assertEqual((self.generer().status_code, self.generer().json()['detail']), (503, MESSAGE_INDISPONIBLE))
        Utilisateur.objects.filter(pk=self.compte.pk).update(role=Utilisateur.Role.UTILISATEUR)
        self.assertEqual(self.generer().status_code, 403)

    def test_aucune_personne_envoyee_et_journal_sans_contenu(self):
        Apprenant.objects.create(prenom='Paul', nom='Martin', email='p@exemple.fr', organisme=self.compte.organisme)
        Sequence.objects.filter(formation=self.formation, titre='Rappels').update(contenu='Exemple de Paul Martin')
        with self.assertLogs('quali_formation.metier', 'INFO') as logs:
            self.generer()
        self.assertNotIn('Paul', self.faux.appels[0]['contenu'])
        ligne = vars(next(r for r in logs.records if r.__dict__.get('class') == 'QuizIaService'))
        self.assertEqual((ligne['resultat.formation'], ligne['resultat.type'], ligne['resultat.nombre']),
                         (str(self.formation.pk), 'FIN_FORMATION', '5'))
        tout = json.dumps([{**r.__dict__, 'msg': r.getMessage()} for r in logs.records], default=str, ensure_ascii=False)
        self.assertNotIn('RECHERCHEX', tout)

    def test_marqueur_ia_retire_a_l_enregistrement(self):
        quiz = self.generer().json()
        reponse = self.client.post('/formulaires/', {'type': 'QUIZ', 'nom': quiz['nom'], 'contenu': quiz,
                                                     'parametres': None}, content_type='application/json')
        self.assertEqual(reponse.status_code, 201, reponse.content)
        cree = Formulaire.objects.get(pk=reponse.json()['id'])
        self.assertEqual(cree.statut, 'CREE')
        self.assertFalse(any('ia' in q for q in cree.contenu['sections'][0]['questions']))
        self.assertEqual(cree.parametres['seuil'], 70)

    def test_scrum_312_quiz_de_la_formation_enregistre_sans_marqueur_ia(self):
        quiz = self.generer().json()
        reponse = self.client.post(f'/formations/{self.formation.pk}/documents/', {
            'type': 'QUIZ', 'depart': 'ZERO', 'nom': quiz['nom'], 'contenu': quiz}, content_type='application/json')
        self.assertEqual(reponse.status_code, 201, reponse.content)
        cree = Formulaire.objects.get(pk=reponse.json()['id'])
        self.assertEqual((cree.formation_id, cree.statut, cree.nom), (self.formation.pk, 'CREE', quiz['nom']))
        self.assertEqual(len(cree.contenu['sections'][0]['questions']), 5)
        self.assertFalse(any('ia' in q for q in cree.contenu['sections'][0]['questions']))
