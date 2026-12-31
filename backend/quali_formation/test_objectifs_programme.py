"""SCRUM-110 : relier les objectifs au programme (RG-110-1 à RG-110-10), API /formations/ et reprise des anciennes
données (migration 0060)."""

import importlib

from django.apps import apps
from django.test import SimpleTestCase, TestCase

from quali_formation import objectifs
from quali_formation.documents_session import _valeurs_formation
from quali_formation.models import (
    Formation,
    FormationHistorique,
    FormationObjectif,
    Sequence,
    SequenceObjectif,
)
from quali_formation.reponses import _objectifs
from quali_formation.tests import SEQUENCE, VALEURS_COMPLETES, connecter

MIGRATION = importlib.import_module('quali_formation.migrations.0060_objectifs_programme')

TROIS = ['Identifier les parties prenantes', 'Rédiger une user story', 'Prioriser le backlog']


def sequence(titre='Séquence', lettres=None, **autres):
    s = {**SEQUENCE, 'titre': titre, 'objectif_vise': '', **autres}
    if lettres is not None:
        s['objectifs'] = lettres
    return s


class ReglesObjectifsTests(SimpleTestCase):
    def test_lettres_apres_z(self):
        # RG-110-2 : A… Z, puis AA, AB
        self.assertEqual([objectifs.lettre(i) for i in (0, 1, 25, 26, 27, 51, 52)], ['A', 'B', 'Z', 'AA', 'AB', 'AZ', 'BA'])
        self.assertEqual([objectifs.position(x) for x in ('A', 'z', 'AA', 'AB', 'BA')], [0, 25, 26, 27, 52])
        self.assertEqual([objectifs.position(x) for x in ('', '1', 'É', None)], [None, None, None, None])

    def test_decouper_comme_objlist(self):
        texte = '- rédiger une user story.\n• Prioriser le backlog ; rédiger une User Story\n\n'
        self.assertEqual(objectifs.decouper(texte), ['Rédiger une user story', 'Prioriser le backlog'])
        self.assertEqual(objectifs.decouper(None), [])

    def test_alertes(self):
        self.assertEqual(objectifs.alertes([], []), {'aucun_objectif': True, 'objectifs_sans_sequence': [],
                                                     'sequences_sans_objectif': [], 'tout_relie': False})
        self.assertEqual(objectifs.alertes(TROIS, [[0], [1], []]), {
            'aucun_objectif': False, 'objectifs_sans_sequence': ['C'], 'sequences_sans_objectif': [3], 'tout_relie': False})
        self.assertTrue(objectifs.alertes(TROIS, [[0, 2], [1]])['tout_relie'])

    def test_lignes_de_la_pop_up_valider(self):
        # Comme le prototype : sans séquence, pas de ligne par objectif ; sans objectif, pas de ligne par séquence
        self.assertEqual(objectifs.manques_validation(objectifs.alertes(TROIS, []), 0), [])
        self.assertEqual(objectifs.manques_validation(objectifs.alertes([], [[]]), 1), ['Aucun objectif pédagogique saisi'])
        self.assertEqual(objectifs.manques_validation(objectifs.alertes(TROIS[:2], [[0], []]), 2), [
            "L'objectif B n'est travaillé dans aucune séquence", "La séquence 2 n'est reliée à aucun objectif"])


class ApiObjectifsTests(TestCase):
    def setUp(self):
        connecter(self.client)

    def creer(self, **donnees):
        corps = {'action': 'brouillon', 'intitule': 'Business Analyst', 'modalite': 'PRESENTIEL', 'duree_heures': '7', **donnees}
        return self.client.post('/formations/', corps, content_type='application/json')

    def modifier(self, f, **donnees):
        corps = {'action': 'brouillon', 'intitule': f['intitule'], 'modalite': f['modalite'], 'duree_heures': f['duree_heures'],
                 'valeurs': f['valeurs'], 'objectifs': [o['libelle'] for o in f['objectifs']], 'sequences': f['sequences'],
                 **donnees}
        return self.client.put(f'/formations/{f["id"]}/', corps, content_type='application/json')

    def test_creation_avec_trois_objectifs_et_sequences_liees_par_lettres(self):
        r = self.creer(objectifs=TROIS, sequences=[sequence('Parties prenantes', ['A']), sequence('User stories', ['B', 'A'])])
        self.assertEqual(r.status_code, 201, r.content)
        f = r.json()
        self.assertEqual(f['objectifs'], [
            {'id': f['objectifs'][0]['id'], 'lettre': 'A', 'libelle': TROIS[0], 'sequences': [1, 2]},
            {'id': f['objectifs'][1]['id'], 'lettre': 'B', 'libelle': TROIS[1], 'sequences': [2]},
            {'id': f['objectifs'][2]['id'], 'lettre': 'C', 'libelle': TROIS[2], 'sequences': []}])
        self.assertEqual([s['objectifs'] for s in f['sequences']], [['A'], ['A', 'B']])
        self.assertEqual(f['alertes_objectifs'], {'aucun_objectif': False, 'objectifs_sans_sequence': ['C'],
                                                  'sequences_sans_objectif': [], 'tout_relie': False})
        # Le texte du bloc Objectifs est recalculé : un objectif par ligne ; le bloc est complet (RG-110-9)
        self.assertEqual(f['valeurs']['objectifs'], '\n'.join(TROIS))
        self.assertNotIn('objectifs', f['blocs_manquants'])

    def test_lettre_inconnue_refusee(self):
        r = self.creer(objectifs=TROIS[:1], sequences=[sequence('Un', ['A']), sequence('Deux', ['B'])])
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()['code'], 'OBJECTIF_INCONNU')
        self.assertIn('séquence 2', r.json()['detail'])
        self.assertEqual(self.creer(objectifs=TROIS, sequences=[sequence('Un', ['1'])]).json()['code'], 'OBJECTIF_INCONNU')
        self.assertEqual(self.creer(objectifs=TROIS, sequences=[sequence('Un', 'A')]).status_code, 400)
        self.assertFalse(Formation.objects.exists())

    def test_objectif_en_double_refuse_et_vide_ignore(self):
        r = self.creer(objectifs=['Rédiger une user story', '  ', 'rédiger  une USER story'])
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()['code'], 'OBJECTIF_EXISTANT')
        self.assertEqual(r.json()['detail'], 'Cet objectif existe déjà.')
        f = self.creer(objectifs=['  ', 'Rédiger une user story']).json()
        self.assertEqual([o['libelle'] for o in f['objectifs']], ['Rédiger une user story'])

    def test_suppression_retire_les_liens_et_decale_les_lettres(self):
        f = self.creer(objectifs=TROIS, sequences=[sequence('Un', ['A']), sequence('Deux', ['B', 'C'])]).json()
        # L'écran envoie les lettres recalculées après la suppression de A : B devient A, C devient B
        r = self.modifier(f, objectifs=TROIS[1:], sequences=[sequence('Un', []), sequence('Deux', ['A', 'B'])])
        self.assertEqual(r.status_code, 200, r.content)
        f = r.json()
        self.assertEqual([(o['lettre'], o['libelle'], o['sequences']) for o in f['objectifs']],
                         [('A', TROIS[1], [2]), ('B', TROIS[2], [2])])
        self.assertEqual(f['alertes_objectifs']['sequences_sans_objectif'], [1])
        self.assertEqual(FormationObjectif.objects.count(), 2)
        self.assertEqual(SequenceObjectif.objects.count(), 2)

    def test_sequence_sans_objectif_acceptee(self):
        r = self.creer(objectifs=TROIS[:1], sequences=[sequence('Sans objectif', [])])
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.json()['sequences'][0]['objectifs'], [])
        self.assertEqual(r.json()['sequences'][0]['objectif_vise'], '')

    def test_alertes_aucun_objectif_et_tout_relie(self):
        f = self.creer(sequences=[sequence('Un', [])]).json()
        self.assertEqual(f['alertes_objectifs'], {'aucun_objectif': True, 'objectifs_sans_sequence': [],
                                                  'sequences_sans_objectif': [1], 'tout_relie': False})
        self.assertIn('objectifs', f['blocs_manquants'])
        f = self.creer(intitule='Autre', objectifs=TROIS[:2], sequences=[sequence('Un', ['A', 'B'])]).json()
        self.assertTrue(f['alertes_objectifs']['tout_relie'])

    def test_validation_avec_alerte_puis_valider_quand_meme(self):
        valeurs = {**VALEURS_COMPLETES}
        r = self.creer(action='valider', duree_heures='14', valeurs=valeurs, objectifs=TROIS[:2], sequences=[sequence('Un', ['A']), sequence('Deux', [])])
        self.assertEqual(r.status_code, 409)
        self.assertEqual(r.json()['code'], 'BLOCS_MANQUANTS')
        self.assertEqual(r.json()['blocs'], [])
        self.assertEqual(r.json()['objectifs'], ["L'objectif B n'est travaillé dans aucune séquence",
                                                 "La séquence 2 n'est reliée à aucun objectif"])
        r = self.creer(action='valider', duree_heures='14', forcer=True, valeurs=valeurs, objectifs=TROIS[:2],
                       sequences=[sequence('Un', ['A']), sequence('Deux', [])])
        self.assertEqual(r.json()['statut'], 'INCOMPLETE')
        r = self.creer(action='valider', duree_heures='14', intitule='Tout relié', valeurs=valeurs, objectifs=TROIS[:2],
                       sequences=[sequence('Un', ['A']), sequence('Deux', ['B'])])
        self.assertEqual(r.json()['statut'], 'VALIDEE')

    def test_scrum_310_duree_des_sequences_differente_de_celle_de_la_formation(self):
        valeurs = {**VALEURS_COMPLETES}
        r = self.creer(action='valider', valeurs=valeurs, objectifs=TROIS[:1], duree_heures='14',
                       sequences=[sequence('Un', ['A']), sequence('Deux', ['A'], duree_heures='6')])
        self.assertEqual(r.status_code, 409)
        self.assertEqual(r.json()['objectifs'], ['La durée des séquences (13 h) ne correspond pas à la durée de la formation (14 h)'])
        r = self.creer(action='valider', intitule='Durée juste', valeurs=valeurs, objectifs=TROIS[:1], duree_heures='13.5',
                       sequences=[sequence('Un', ['A']), sequence('Deux', ['A'], duree_heures='6.5')])
        self.assertEqual(r.json()['statut'], 'VALIDEE')

    def test_version_et_historique_objectifs(self):
        f = self.creer(objectifs=TROIS[:1], sequences=[sequence('Un', ['A'])]).json()
        actions = lambda: list(FormationHistorique.objects.filter(formation_id=f['id']).values_list('action', flat=True))
        self.assertEqual(actions(), ['CREATION'])
        # Rien ne change dans les objectifs : pas de ligne OBJECTIFS
        f = self.modifier(f).json()
        self.assertEqual(f['version'], 2)
        self.assertEqual(actions(), ['CREATION', 'MODIFICATION'])
        # Ajouter un objectif (RG-110-10)
        f = self.modifier(f, objectifs=TROIS[:2]).json()
        self.assertEqual(f['version'], 3)
        self.assertEqual(actions()[-2:], ['MODIFICATION', 'OBJECTIFS'])
        # Changer les objectifs d'une séquence
        f = self.modifier(f, sequences=[sequence('Un', ['A', 'B'])]).json()
        self.assertEqual(f['version'], 4)
        self.assertEqual(actions().count('OBJECTIFS'), 2)
        # Modifier un libellé
        f = self.modifier(f, objectifs=['Identifier les acteurs', TROIS[1]]).json()
        self.assertEqual(f['objectifs'][0]['libelle'], 'Identifier les acteurs')
        self.assertEqual(actions().count('OBJECTIFS'), 3)

    def test_ancien_format_sans_liste_objectifs(self):
        # Écran ou client d'avant SCRUM-110 : texte libre et « Objectif visé »
        r = self.creer(valeurs={'objectifs': 'Fixer des objectifs ; déléguer'}, sequences=[SEQUENCE])
        f = r.json()
        self.assertEqual([o['libelle'] for o in f['objectifs']], ['Fixer des objectifs', 'Déléguer'])
        self.assertEqual(f['sequences'][0]['objectifs'], ['A'])

    def test_texte_recalcule_pour_documents_et_auto_evaluation(self):
        f = self.creer(valeurs={'objectifs': 'ancien texte'}, objectifs=TROIS, sequences=[sequence('Un', ['A'])]).json()
        formation = Formation.objects.get(pk=f['id'])
        self.assertEqual(_valeurs_formation(formation)['formation_objectifs'], '\n'.join(TROIS))
        self.assertEqual(_objectifs(formation), TROIS)

    def test_formation_sans_objectif_ni_sequence(self):
        f = self.creer().json()
        self.assertEqual(f['objectifs'], [])
        self.assertEqual(f['valeurs']['objectifs'], '')


class MigrationObjectifsTests(TestCase):
    def ancienne_formation(self, texte, vises):
        f = Formation.objects.create(reference='FOR-2026-900', intitule='Ancienne', valeurs={'objectifs': texte})
        for i, vise in enumerate(vises):
            Sequence.objects.create(formation=f, ordre=i, titre=f'S{i + 1}', duree_heures=1, objectif_vise=vise,
                                    modalite='PRESENTIEL', contenu='c', methodes_activites='m')
        return f

    def test_reprise_des_objectifs_et_des_liens(self):
        f = self.ancienne_formation('Rédiger…\nPrioriser…', ['Prioriser…'])
        MIGRATION.reprendre(apps, None)
        self.assertEqual([o.libelle for o in f.objectifs.all()], ['Rédiger…', 'Prioriser…'])
        lien = SequenceObjectif.objects.get()
        self.assertEqual(lien.objectif.libelle, 'Prioriser…')
        # Le texte n'est pas touché : documents et questionnaires restent identiques
        f.refresh_from_db()
        self.assertEqual(f.valeurs['objectifs'], 'Rédiger…\nPrioriser…')

    def test_reprise_casse_espaces_point_final_et_objectif_inconnu(self):
        f = self.ancienne_formation('- fixer des objectifs ; déléguer une tâche.', ['FIXER  des objectifs.', 'Autre chose', ''])
        MIGRATION.reprendre(apps, None)
        self.assertEqual([o.libelle for o in f.objectifs.all()], ['Fixer des objectifs', 'Déléguer une tâche'])
        self.assertEqual(list(SequenceObjectif.objects.values_list('sequence__titre', 'objectif__libelle')),
                         [('S1', 'Fixer des objectifs')])

    def test_retour_remet_l_objectif_vise(self):
        f = self.ancienne_formation('A faire ; B faire', [''])
        MIGRATION.reprendre(apps, None)
        SequenceObjectif.objects.create(sequence=f.sequences.get(), objectif=f.objectifs.get(libelle='B faire'))
        MIGRATION.revenir(apps, None)
        self.assertEqual(f.sequences.get().objectif_vise, 'B faire')

    def test_charger_demo_relie_les_sequences(self):
        f = self.ancienne_formation('Un ; Deux', ['Deux'])
        objectifs.reprendre(f)
        self.assertEqual([o.libelle for o in f.objectifs.all()], ['Un', 'Deux'])
        self.assertEqual(SequenceObjectif.objects.get().objectif.libelle, 'Deux')
