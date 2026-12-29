"""SCRUM-310 « Proposer les séquences du programme reliées aux objectifs avec l'IA » : POST /formations/ia/programme/,
contrôles de la réponse de l'IA (durées, modalités, évaluations, objectifs), droits, rien d'enregistré, programme
proposé avec les blocs (SCRUM-308), journal. Aucun appel réseau : FournisseurFaux du service IA (SCRUM-307)."""

import json
from unittest import mock

from django.test import TestCase

from quali_formation.ia import fournisseurs
from quali_formation.ia.erreurs import MESSAGE_INDISPONIBLE, IaIndisponible
from quali_formation.ia.fournisseurs import FournisseurFaux
from quali_formation.models import Formation, Sequence, Utilisateur
from quali_formation.programme_ia import controler, modalite_par_defaut
from quali_formation.test_formation_ia import REPONSE
from quali_formation.tests import connecter

URL = '/formations/ia/programme/'
OBJECTIFS = ['Utiliser RECHERCHEX et SI', 'Créer un tableau croisé dynamique', 'Concevoir un graphique', 'Fiabiliser un fichier']


def seq(titre, duree, objectifs, **autres):
    return {'titre': titre, 'duree_heures': duree, 'modalite': 'PRESENTIEL', 'contenu': f'Contenu {titre}',
            'methodes_activites': 'Exercices', 'supports': '', 'evaluation': 'Quiz', 'objectifs': objectifs, **autres}


SIX = [seq('Rappels', 1.5, [1]), seq('Fonctions', 2.5, [1]), seq('Validation des données', 1.5, [4]),
       seq('Tableaux croisés', 3.5, [2]), seq('Graphiques', 2, [3]), seq('Cas pratique final', 3, [1, 2, 3, 4])]


class ProgrammeIaTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        self.faux = FournisseurFaux({'sequences': json.loads(json.dumps(SIX))})
        patch = mock.patch.object(fournisseurs, 'fournisseur_actif', return_value=self.faux)
        patch.start()
        self.addCleanup(patch.stop)

    def proposer(self, objectifs=OBJECTIFS, duree='14', **autres):
        return self.client.post(URL, {'objectifs': json.dumps(objectifs), 'duree_heures': duree, 'modalite': 'PRESENTIEL', **autres})

    def test_critere_1_quatre_objectifs_14_h_tous_relies_total_14_h_rien_d_enregistre(self):
        avant = (Formation.objects.count(), Sequence.objects.count())
        reponse = self.proposer()
        self.assertEqual(reponse.status_code, 200, reponse.content)
        sequences = reponse.json()['sequences']
        self.assertEqual(len(sequences), 6)
        self.assertEqual(sum(s['duree_heures'] for s in sequences), 14)
        self.assertEqual({i for s in sequences for i in s['objectifs']}, {0, 1, 2, 3})
        self.assertEqual(sequences[5]['objectifs'], [0, 1, 2, 3])
        self.assertEqual((Formation.objects.count(), Sequence.objects.count()), avant)
        appel = self.faux.appels[0]
        self.assertIn('1. Utiliser RECHERCHEX et SI\n2. Créer', appel['contenu'])
        self.assertIn('Durée de la formation : 14 h', appel['contenu'])
        self.assertIn('somme est exactement la durée de la formation', appel['consignes'])

    def test_somme_13_h_derniere_sequence_ajustee(self):
        self.faux.reponse = {'sequences': [seq('Un', 6, [1]), seq('Deux', 7, [2])]}
        sequences = self.proposer().json()['sequences']
        self.assertEqual([s['duree_heures'] for s in sequences], [6, 8])
        self.faux.reponse = {'sequences': [seq('Un', 15, [1]), seq('Deux', 2, [2])]}
        self.assertEqual(self.proposer().status_code, 503)  # ajustement impossible : réponse rejetée

    def test_valeurs_inconnues_remplacees_ou_retirees(self):
        self.faux.reponse = {'sequences': [seq('Un', 4.3, [1, 9, 0], modalite='SUR LA LUNE', evaluation='Dictée'),
                                           seq('', 2, [1]), seq('Deux', 10, [2], methodes_activites='  ')]}
        sequences = self.proposer(duree='4.5', modalite='DISTANCIEL').json()['sequences']
        self.assertEqual(len(sequences), 1)
        self.assertEqual((sequences[0]['modalite'], sequences[0]['evaluation'], sequences[0]['objectifs'], sequences[0]['duree_heures']),
                         ('DISTANCIEL_SYNCHRONE', '', [0], 4.5))
        self.assertEqual(modalite_par_defaut('MIXTE'), 'PRESENTIEL')
        with self.assertRaises(IaIndisponible):
            controler({'sequences': [seq('', 1, [1])]}, 1, 1, 'PRESENTIEL')

    def test_document_d_origine_envoye(self):
        self.proposer(texte='Excel intermédiaire : jour 1 formules, jour 2 tableaux croisés.')
        self.assertIn("Document d'origine :\nExcel intermédiaire", self.faux.appels[0]['contenu'])

    def test_sans_objectif_ni_duree_400_non_gestionnaire_403_ia_indisponible_503(self):
        reponse = self.proposer(objectifs=[' '])
        self.assertEqual((reponse.status_code, reponse.json()['detail']), (400, "Saisissez d'abord les objectifs"))
        self.assertEqual(self.proposer(duree='').json()['detail'], "Indiquez d'abord la durée de la formation")
        self.faux.erreur = IaIndisponible('DELAI')
        reponse = self.proposer()
        self.assertEqual((reponse.status_code, reponse.json()['detail']), (503, MESSAGE_INDISPONIBLE))
        Utilisateur.objects.filter(pk=self.compte.pk).update(role=Utilisateur.Role.UTILISATEUR)
        self.assertEqual(self.proposer().status_code, 403)

    def test_journal_sans_objectifs_ni_contenu(self):
        f = Formation.objects.create(reference='FOR-2026-120', intitule='Excel', proprietaire=self.compte)
        with self.assertLogs('quali_formation.metier', 'INFO') as logs:
            self.proposer(formation=str(f.pk))
        ligne = vars(next(r for r in logs.records if r.__dict__.get('class') == 'ProgrammeIaService'))
        self.assertEqual((ligne['resultat.nb_sequences'], ligne['resultat.reference']), ('6', 'FOR-2026-120'))
        self.assertIn('durationMs', ligne)
        tout = json.dumps([{**r.__dict__, 'msg': r.getMessage()} for r in logs.records], default=str, ensure_ascii=False)
        self.assertNotIn('RECHERCHEX', tout)
        self.assertNotIn('Tableaux croisés', tout)


class ProgrammeAvecLesBlocsTests(TestCase):
    """RG1 : le programme est proposé en même temps que les blocs (SCRUM-308) quand les objectifs et la durée sont là."""

    def setUp(self):
        self.compte = connecter(self.client)
        self.reponses = [json.loads(json.dumps(REPONSE)), {'sequences': json.loads(json.dumps(SIX))}]
        faux = FournisseurFaux()
        faux.generer = lambda *a: self.reponses.pop(0) if len(self.reponses) > 1 else self.reponses[0]
        patch = mock.patch.object(fournisseurs, 'fournisseur_actif', return_value=faux)
        patch.start()
        self.addCleanup(patch.stop)

    def envoyer(self, **donnees):
        return self.client.post('/formations/ia/proposition/', {'texte': 'Excel niveau intermédiaire, 14 h, pour des salariés.', **donnees}).json()

    def test_programme_propose_avec_les_blocs(self):
        p = self.envoyer()
        self.assertEqual(len(p['sequences']), 6)
        self.assertEqual(p['blocs_proposes'][-1], 'programme')
        self.assertEqual(sum(s['duree_heures'] for s in p['sequences']), 14)

    def test_pas_de_programme_si_des_sequences_sont_deja_saisies_ou_si_l_ia_echoue(self):
        self.assertEqual(self.envoyer(nb_sequences='2')['sequences'], [])
        self.reponses = [json.loads(json.dumps(REPONSE)), {'sequences': []}]
        p = self.envoyer()
        self.assertEqual(p['sequences'], [])
        self.assertNotIn('programme', p['blocs_proposes'])
        self.assertIn('public', p['blocs_proposes'])
