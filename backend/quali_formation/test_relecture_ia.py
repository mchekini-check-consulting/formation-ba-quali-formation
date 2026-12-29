"""SCRUM-309 « Relire et valider les blocs proposés par l'IA » : blocs à relire et sources enregistrés avec le brouillon et
relus par GET, validation refusée tant qu'un bloc est à relire (« Encore N éléments à relire ou compléter »), contrôles,
« autre version » d'un seul bloc, journal de la relecture sans contenu."""

import json
from unittest import mock

from django.test import TestCase

from quali_formation.ia import fournisseurs
from quali_formation.ia.fournisseurs import FournisseurFaux
from quali_formation.models import Formation, Organisme
from quali_formation.relecture_ia import elements_a_relire, message_a_relire
from quali_formation.test_formation_ia import REPONSE
from quali_formation.tests import VALEURS_COMPLETES, connecter

A_RELIRE = ['public', 'objectifs']
SOURCES = {'besoin': 'IA', 'public': 'PDF', 'ref_handicap': 'PARAMETRES', 'delai': 'FORMATIONS'}


class RelectureIaTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)

    def envoyer(self, pk=None, **donnees):
        corps = {'action': 'brouillon', 'intitule': 'Excel – niveau intermédiaire', 'modalite': 'PRESENTIEL',
                 'duree_heures': '14', 'valeurs': {'public': ['Salariés'], 'besoin': 'Gagner du temps'}, **donnees}
        if pk:
            return self.client.put(f'/formations/{pk}/', corps, content_type='application/json')
        return self.client.post('/formations/', corps, content_type='application/json')

    def test_brouillon_garde_les_blocs_a_relire_et_les_sources(self):
        reponse = self.envoyer(ia_a_relire=A_RELIRE, ia_sources=SOURCES)
        self.assertEqual(reponse.status_code, 201, reponse.content)
        lu = self.client.get(f"/formations/{reponse.json()['id']}/").json()
        self.assertEqual((lu['ia_a_relire'], lu['ia_sources']), (A_RELIRE, SOURCES))
        # Absents d'un enregistrement suivant : les valeurs enregistrées sont gardées
        self.assertEqual(self.envoyer(lu['id']).json()['ia_a_relire'], A_RELIRE)
        self.assertEqual(self.envoyer(lu['id'], ia_a_relire=[]).json()['ia_a_relire'], [])

    def test_critere_3_validation_refusee_tant_qu_un_bloc_est_a_relire(self):
        avant = Formation.objects.count()
        for forcer in (False, True):
            reponse = self.envoyer(action='valider', forcer=forcer, ia_a_relire=A_RELIRE)
            corps = reponse.json()
            self.assertEqual((reponse.status_code, corps['code']), (400, 'BLOCS_A_RELIRE'))
            # 2 blocs à relire + les blocs incomplets (hors Public et Objectifs, déjà comptés ; Indicateurs compris)
            attendu = 2 + 11
            self.assertEqual((corps['nombre'], corps['detail']), (attendu, f'Encore {attendu} éléments à relire ou compléter'))
        self.assertEqual(Formation.objects.count(), avant)

    def test_validation_d_un_brouillon_dont_les_blocs_restent_a_relire(self):
        pk = self.envoyer(ia_a_relire=['methodes'], valeurs=VALEURS_COMPLETES).json()['id']
        reponse = self.envoyer(pk, action='valider', valeurs=VALEURS_COMPLETES)
        self.assertEqual(reponse.json()['detail'], 'Encore 2 éléments à relire ou compléter')  # + programme
        self.assertEqual(self.envoyer(pk, action='valider', forcer=True, valeurs=VALEURS_COMPLETES, ia_a_relire=[]).status_code, 200)

    def test_decompte(self):
        complet = {**VALEURS_COMPLETES, 'objectifs': 'Fixer'}
        self.assertEqual(elements_a_relire(['public'], complet, 'PRESENTIEL', 1), 1)
        self.assertEqual(elements_a_relire([], {**complet, 'resultats_plan': ''}, 'PRESENTIEL', 1), 1)
        self.assertEqual(message_a_relire(1), 'Encore 1 élément à relire ou compléter')

    def test_bloc_ou_source_inconnus_400(self):
        for donnees in ({'ia_a_relire': ['inconnu']}, {'ia_sources': {'public': 'INTERNET'}},
                        {'ia_journal': [{'action': 'EFFACER', 'blocs': ['public']}]}, {'ia_journal': [{'action': 'TOUT_ACCEPTER', 'blocs': []}]}):
            with self.subTest(donnees=donnees):
                self.assertEqual(self.envoyer(**donnees).status_code, 400)

    def test_critere_4_journal_tout_accepter_et_valider_bloc_sans_contenu(self):
        journal = [{'action': 'VALIDER_BLOC', 'blocs': ['objectifs'], 'date': '2026-12-29T10:15:00+01:00'},
                   {'action': 'TOUT_ACCEPTER', 'blocs': ['public', 'methodes'], 'date': 'illisible'}]
        with self.assertLogs('quali_formation.metier', 'INFO') as logs:
            reponse = self.envoyer(ia_a_relire=[], ia_journal=journal)
        reference = reponse.json()['reference']
        lignes = [vars(r) for r in logs.records if r.__dict__.get('method') == 'ecrire']
        self.assertEqual([(ligne['action'], ligne['blocs'], ligne['formation.reference'], ligne['utilisateur.id']) for ligne in lignes],
                         [('VALIDER_BLOC', 'objectifs', reference, str(self.compte.pk)),
                          ('TOUT_ACCEPTER', 'public,methodes', reference, str(self.compte.pk))])
        self.assertTrue(lignes[0]['date'].startswith('2026-12-29T10:15:00'))
        self.assertIn('date', lignes[1])
        self.assertEqual(logs.records[[r.__dict__.get('method') for r in logs.records].index('ecrire')].getMessage(),
                         f'Relecture IA de {reference} : VALIDER_BLOC (objectifs)')
        tout = json.dumps([{**r.__dict__, 'msg': r.getMessage()} for r in logs.records], default=str, ensure_ascii=False)
        self.assertNotIn('Gagner du temps', tout)


class AutreVersionTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        Organisme.objects.filter(pk=self.compte.organisme_id).update(referent_handicap='Sophie Martin')
        self.faux = FournisseurFaux(json.loads(json.dumps(REPONSE)))
        patch = mock.patch.object(fournisseurs, 'fournisseur_actif', return_value=self.faux)
        patch.start()
        self.addCleanup(patch.stop)

    def autre_version(self, bloc, **donnees):
        texte = 'Excel niveau intermédiaire, 14 h en présentiel, pour des salariés.'
        return self.client.post('/formations/ia/proposition/', {'texte': texte, 'bloc': bloc, **donnees})

    def test_critere_5_seuls_les_champs_du_bloc_meme_deja_remplis(self):
        deja = json.dumps({'public': ['Managers'], 'tarif': '900', 'methodes': ['Ateliers']})
        p = self.autre_version('methodes', valeurs=deja, intitule='').json()
        self.assertEqual(p['valeurs'], {'methodes': ['Exposés', 'Ateliers'], 'materiel': ['Salle équipée'], 'supports': ['Support de cours']})
        self.assertEqual((p['intitule'], p['duree_heures'], p['objectifs'], p['blocs_proposes']), (None, None, [], ['methodes']))
        self.assertIn('Nouvelle proposition demandée pour le bloc « Méthodes et moyens » seulement', self.faux.appels[0]['consignes'])

    def test_jamais_tarif_ni_formateurs_et_regles_du_logiciel(self):
        p = self.autre_version('handicap').json()
        self.assertEqual(p['valeurs'], {'amenagements': ['Rythme aménagé'], 'locaux': 'Locaux accessibles PMR', 'ref_handicap': 'Sophie Martin'})
        self.assertEqual(p['sources']['ref_handicap'], 'PARAMETRES')
        self.assertEqual(self.autre_version('objectifs').json()['objectifs'], REPONSE['objectifs'])
        for bloc in ('tarif', 'intervenants', 'resultats', 'inconnu'):
            reponse = self.autre_version(bloc)
            self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'BLOC_INVALIDE'))

    def test_journal_autre_version_avec_la_reference_du_brouillon(self):
        f = Formation.objects.create(reference='FOR-2026-099', intitule='Excel', proprietaire=self.compte)
        with self.assertLogs('quali_formation.metier', 'INFO') as logs:
            self.autre_version('public', formation=str(f.pk))
            self.autre_version('public', formation='abc')
        lignes = [vars(r) for r in logs.records if r.__dict__.get('method') == 'proposer']
        self.assertEqual((lignes[0]['resultat.action'], lignes[0]['resultat.bloc'], lignes[0]['resultat.reference']),
                         ('AUTRE_VERSION', 'public', 'FOR-2026-099'))
        self.assertNotIn('resultat.reference', lignes[1])
