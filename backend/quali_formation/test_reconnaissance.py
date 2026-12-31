"""SCRUM-296 : type de reconnaissance et nature de l'action (bloc « Reconnaissance et document remis ») : complétude
(RG2 à RG6), détail de la pop-up « Valider » (RG8), réponses nettoyées à l'enregistrement (RG3, RG5), variables des
documents (RG10), migration 0062 (RG11), version et historique (RG12)."""

import importlib

from django.apps import apps
from django.test import SimpleTestCase, TestCase

from quali_formation.blocs import (
    BLOCS,
    bloc_complet,
    manques_reconnaissance,
    nettoyer_reconnaissance,
)
from quali_formation.documents_session import _valeurs_formation, texte_reconnaissance
from quali_formation.models import DocumentGenere, Formation, FormationHistorique
from quali_formation.test_envois import EnvoisBase
from quali_formation.tests import SEQUENCE, VALEURS_COMPLETES, connecter

MIGRATION = importlib.import_module('quali_formation.migrations.0062_reconnaissance_formation')
SUIVI = next(b for b in BLOCS if b.id == 'suivi')
BASE = {'reconnaissance': 'ATTESTATION', 'nature_action': 'Action de formation', 'document': 'Attestation de réalisation'}
RNCP = {**BASE, 'reconnaissance': 'RNCP', 'reconnaissance_code': 'RNCP35123', 'certificateur': 'Ministère du Travail'}


class BlocReconnaissanceTests(SimpleTestCase):
    def complet(self, valeurs, modalite='PRESENTIEL'):
        return bloc_complet(SUIVI, valeurs, modalite, 0)

    def test_rg1_titre_et_ordre_des_questions(self):
        self.assertEqual(SUIVI.titre, 'Reconnaissance et document remis')
        self.assertEqual([q.cle for q in SUIVI.questions],
                         ['reconnaissance', 'reconnaissance_code', 'certificateur', 'reconnaissance_autre',
                          'nature_action', 'part_distance', 'document'])

    def test_rg2_chaque_type_sans_precision(self):
        for type_reconnaissance in ('ATTESTATION', 'CQP'):
            self.assertTrue(self.complet({**BASE, 'reconnaissance': type_reconnaissance}), type_reconnaissance)
        self.assertFalse(self.complet({**BASE, 'reconnaissance': ''}))
        self.assertFalse(self.complet({**BASE, 'nature_action': ''}))
        self.assertFalse(self.complet({**BASE, 'document': ''}))

    def test_rg3_certification_sans_code_ou_sans_certificateur(self):
        for type_reconnaissance in ('RNCP', 'RS', 'BLOC'):
            valeurs = {**RNCP, 'reconnaissance': type_reconnaissance}
            self.assertTrue(self.complet(valeurs), type_reconnaissance)
            self.assertFalse(self.complet({**valeurs, 'reconnaissance_code': ' '}), type_reconnaissance)
            self.assertFalse(self.complet({**valeurs, 'certificateur': ''}), type_reconnaissance)

    def test_rg3_autre_a_preciser(self):
        self.assertFalse(self.complet({**BASE, 'reconnaissance': 'AUTRE'}))
        self.assertTrue(self.complet({**BASE, 'reconnaissance': 'AUTRE', 'reconnaissance_autre': 'Certificat interne'}))

    def test_rg5_part_a_distance_ignoree_en_presentiel_obligatoire_sinon(self):
        self.assertTrue(self.complet(BASE, 'PRESENTIEL'))
        for modalite in ('MIXTE', 'DISTANCIEL'):
            self.assertFalse(self.complet(BASE, modalite), modalite)
            self.assertTrue(self.complet({**BASE, 'part_distance': '3 h sur 7 h'}, modalite), modalite)


class ManquesReconnaissanceTests(SimpleTestCase):
    def test_rg8_textes_dans_l_ordre_des_questions(self):
        self.assertEqual(manques_reconnaissance({}, 'MIXTE'),
                         ['Type de reconnaissance non renseigné', "Nature de l'action non renseignée",
                          'Part à distance non renseignée'])
        self.assertEqual(manques_reconnaissance({'reconnaissance': 'RS', 'nature_action': 'Bilan de compétences'}, 'PRESENTIEL'),
                         ['Code de la fiche (RNCP / RS) non renseigné', 'Certificateur non renseigné'])
        self.assertEqual(manques_reconnaissance({**BASE, 'reconnaissance': 'AUTRE'}, 'PRESENTIEL'),
                         ['Type de reconnaissance « Autre » à préciser'])
        self.assertEqual(manques_reconnaissance(None, 'PRESENTIEL')[0], 'Type de reconnaissance non renseigné')

    def test_complet_aucun_manque_document_signale_par_la_ligne_du_bloc(self):
        self.assertEqual(manques_reconnaissance(RNCP, 'PRESENTIEL'), [])
        self.assertEqual(manques_reconnaissance({**RNCP, 'document': ''}, 'PRESENTIEL'), [])


class NettoyageTests(SimpleTestCase):
    def test_rg3_champs_inutiles_retires_et_code_en_majuscules(self):
        valeurs = {**RNCP, 'reconnaissance_code': ' rncp35123 ', 'reconnaissance_autre': 'Ancien texte', 'public': ['x']}
        self.assertEqual(nettoyer_reconnaissance(valeurs, 'PRESENTIEL'),
                         {**RNCP, 'reconnaissance_code': 'RNCP35123', 'public': ['x']})
        autre = nettoyer_reconnaissance({**RNCP, 'reconnaissance': 'AUTRE', 'reconnaissance_autre': 'Interne'}, 'PRESENTIEL')
        self.assertNotIn('reconnaissance_code', autre)
        self.assertNotIn('certificateur', autre)
        self.assertEqual(autre['reconnaissance_autre'], 'Interne')

    def test_rg5_part_a_distance_videe_en_presentiel(self):
        self.assertNotIn('part_distance', nettoyer_reconnaissance({**BASE, 'part_distance': '3 h'}, 'PRESENTIEL'))
        self.assertEqual(nettoyer_reconnaissance({**BASE, 'part_distance': '3 h'}, 'MIXTE')['part_distance'], '3 h')
        # L'assistance à distance (autre bloc) n'est pas touchée
        self.assertEqual(nettoyer_reconnaissance({'assistance_dist': 'support'}, 'PRESENTIEL'), {'assistance_dist': 'support'})


class TexteReconnaissanceTests(SimpleTestCase):
    def test_rg10_selon_le_type(self):
        self.assertEqual(texte_reconnaissance(RNCP),
                         'Certification enregistrée au RNCP – RNCP35123, certificateur : Ministère du Travail')
        self.assertEqual(texte_reconnaissance({'reconnaissance': 'BLOC', 'reconnaissance_code': 'RNCP1BC01'}),
                         'Bloc de compétences – RNCP1BC01')
        self.assertEqual(texte_reconnaissance({'reconnaissance': 'CQP'}),
                         'Certificat de qualification professionnelle (CQP)')
        self.assertEqual(texte_reconnaissance({'reconnaissance': 'AUTRE', 'reconnaissance_autre': ' Certificat interne '}),
                         'Certificat interne')
        self.assertEqual(texte_reconnaissance({}), '')
        self.assertEqual(texte_reconnaissance(None), '')


class Base(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)

    def enregistrer(self, valeurs, modalite='MIXTE', pk=None):
        corps = {'action': 'valider', 'forcer': True, 'intitule': 'Business Analyst', 'duree_heures': '7',
                 'modalite': modalite, 'valeurs': valeurs, 'sequences': [SEQUENCE]}
        if pk is None:
            reponse = self.client.post('/formations/', corps, content_type='application/json')
        else:
            reponse = self.client.put(f'/formations/{pk}/', corps, content_type='application/json')
        self.assertIn(reponse.status_code, (200, 201), reponse.content)
        return reponse.json()


class ApiReconnaissanceTests(Base):
    def test_ca2_rncp_sans_code_enregistre_incomplete_avec_le_detail(self):
        f = self.enregistrer({**VALEURS_COMPLETES, 'reconnaissance': 'RNCP'})
        self.assertEqual(f['statut'], 'INCOMPLETE')
        self.assertEqual(f['blocs_manquants'], ['suivi'])
        self.assertEqual(f['manques_reconnaissance'],
                         ['Code de la fiche (RNCP / RS) non renseigné', 'Certificateur non renseigné'])

    def test_bloc_complet_formation_validee(self):
        f = self.enregistrer({**VALEURS_COMPLETES, **RNCP})
        self.assertEqual((f['statut'], f['blocs_manquants'], f['manques_reconnaissance']), ('VALIDEE', [], []))

    def test_rg3_rg5_nettoyage_et_majuscules_a_l_enregistrement(self):
        valeurs = {**VALEURS_COMPLETES, **RNCP, 'reconnaissance_code': 'rs5678', 'reconnaissance': 'RS',
                   'reconnaissance_autre': 'Ancien', 'part_distance': '3 h'}
        f = self.enregistrer(valeurs, modalite='PRESENTIEL')
        self.assertEqual(f['valeurs']['reconnaissance_code'], 'RS5678')
        self.assertNotIn('reconnaissance_autre', f['valeurs'])
        self.assertNotIn('part_distance', f['valeurs'])

    def test_ca9_rg12_version_et_historique(self):
        f = self.enregistrer({**VALEURS_COMPLETES})
        lignes = FormationHistorique.objects.filter(formation_id=f['id']).count()
        modifiee = self.enregistrer({**VALEURS_COMPLETES, **RNCP}, pk=f['id'])
        self.assertEqual(modifiee['version'], f['version'] + 1)
        self.assertEqual(FormationHistorique.objects.filter(formation_id=f['id']).count(), lignes + 1)


class VariablesDocumentsTests(EnvoisBase):
    """Session Mixte avec des salariés et un particulier : programme, convention et contrat se génèrent."""

    def setUp(self):
        super().setUp()
        self.formation = self.session.formation
        self.formation.modalite = 'MIXTE'
        self.formation.valeurs = {**RNCP, 'part_distance': '3 h sur 7 h'}
        self.formation.save()
        self.session.modalite = 'MIXTE'
        self.session.save()

    def test_rg10_valeurs_de_la_formation(self):
        valeurs = _valeurs_formation(self.formation)
        self.assertEqual(valeurs['formation_certification'],
                         'Certification enregistrée au RNCP – RNCP35123, certificateur : Ministère du Travail')
        self.assertEqual(valeurs['formation_nature'], 'Action de formation')
        self.assertEqual(valeurs['formation_part_distance'], '3 h sur 7 h')
        self.formation.valeurs = {}
        vide = _valeurs_formation(self.formation)
        self.assertEqual((vide['formation_certification'], vide['formation_nature'], vide['formation_part_distance']),
                         ('', '', ''))

    def test_ca7_programme_convention_contrat_remplis(self):
        certification = 'Certification enregistrée au RNCP – RNCP35123, certificateur : Ministère du Travail'
        attendus = (f'Certification visée : {certification}', "Nature de l'action (art. L6313-1", ') : Action de formation',
                    'art à distance : 3 h sur 7 h')  # « Part » : l'étiquette « Si … : » retirée
        for type_document in ('PROGRAMME', 'CONVENTION', 'CONTRAT'):
            reponse = self.client.post(f'/sessions/{self.session.pk}/documents/{type_document}/generer')
            self.assertEqual(reponse.status_code, 201, (type_document, reponse.content))
            contenu = DocumentGenere.objects.filter(session=self.session, type=type_document).first().contenu
            for attendu in attendus:
                self.assertIn(attendu, contenu, type_document)


class MigrationReconnaissanceTests(TestCase):
    def setUp(self):
        self.ancienne = Formation.objects.create(reference='F-1', intitule='Ancienne', statut='VALIDEE', version=4,
                                                 valeurs={'document': 'Attestation de réalisation'})
        self.choisie = Formation.objects.create(reference='F-2', intitule='Bilan', valeurs={'nature_action': 'VAE'})
        self.vide = Formation.objects.create(reference='F-3', intitule='Sans valeurs', valeurs={})

    def test_ca8_rg11_nature_par_defaut_statut_version_et_date_inchanges(self):
        date_maj = Formation.objects.get(pk=self.ancienne.pk).date_mise_a_jour
        MIGRATION.mettre_nature(apps, None)
        ancienne = Formation.objects.get(pk=self.ancienne.pk)
        self.assertEqual(ancienne.valeurs, {'document': 'Attestation de réalisation', 'nature_action': 'Action de formation'})
        self.assertEqual((ancienne.statut, ancienne.version, ancienne.date_mise_a_jour), ('VALIDEE', 4, date_maj))
        self.assertEqual(Formation.objects.get(pk=self.choisie.pk).valeurs, {'nature_action': 'VAE'})
        self.assertEqual(Formation.objects.get(pk=self.vide.pk).valeurs, {'nature_action': 'Action de formation'})
        self.assertFalse(FormationHistorique.objects.exists())
        # Le bloc reste « À compléter » : le type de reconnaissance n'est pas choisi
        self.assertFalse(bloc_complet(SUIVI, ancienne.valeurs, 'PRESENTIEL', 0))

    def test_retour_retire_la_nature(self):
        MIGRATION.mettre_nature(apps, None)
        MIGRATION.retirer_nature(apps, None)
        self.assertEqual(Formation.objects.get(pk=self.ancienne.pk).valeurs, {'document': 'Attestation de réalisation'})
        self.assertEqual(Formation.objects.get(pk=self.vide.pk).valeurs, {})
