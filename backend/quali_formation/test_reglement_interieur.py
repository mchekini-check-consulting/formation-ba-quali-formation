"""SCRUM-297 : document type « Règlement intérieur » (REGLEMENT) : ordre (RG1), modèle d'origine chargé tel quel par la
migration 0063 (RG2, RG9), fonctions des modèles (RG4), pas de signature électronique (RG5), numéro RI- et un seul
document pour la session, même sans apprenant (RG6)."""

import importlib
import json
from datetime import date, time
from decimal import Decimal
from pathlib import Path

from django.apps import apps
from django.test import TestCase

from quali_formation.models import (
    Apprenant,
    DocumentGenere,
    Formation,
    ModeleFormation,
    ModeleGenerique,
    ModeleOrigine,
    Session,
    TypeModele,
)
from quali_formation.signature import SIGNABLES
from quali_formation.test_documents_session import texte_pdf
from quali_formation.tests import connecter

MIGRATION = importlib.import_module('quali_formation.migrations.0063_modele_reglement_interieur')
ORIGINE = json.loads((Path(MIGRATION.__file__).resolve().parent.parent / 'donnees_modeles'
                      / 'modele-origine-reglement-interieur.json').read_text(encoding='utf-8'))[0]
SIGNATURE = {'signataires': ['apprenant', 'organisme'], 'ordre': 'libre', 'verification': 'email',
             'expiration_jours': 14, 'relance_jours': 3}


class TypeReglementTests(TestCase):
    def test_rg1_juste_apres_les_cgv(self):
        types = list(TypeModele.values)
        self.assertEqual(types[types.index('CGV') + 1], 'REGLEMENT')
        self.assertEqual(TypeModele.REGLEMENT.label, 'Règlement intérieur')

    def test_rg5_pas_de_signature_electronique(self):
        self.assertNotIn('REGLEMENT', SIGNABLES)


class MigrationReglementTests(TestCase):
    def test_rg2_modele_d_origine_tel_quel(self):
        origine = ModeleOrigine.objects.get(type='REGLEMENT')
        self.assertEqual((origine.nom, origine.version, origine.contenu),
                         ('Règlement intérieur', 1, ORIGINE['contenu_html']))

    def test_rg9_rejouable_sans_doublon_modeles_des_organismes_intacts_et_retour(self):
        compte = connecter(self.client)
        ModeleGenerique.objects.create(proprietaire=compte, type='REGLEMENT', contenu='<p>Le nôtre</p>')
        MIGRATION.charger(apps, None)
        MIGRATION.charger(apps, None)
        self.assertEqual(ModeleOrigine.objects.filter(type='REGLEMENT').count(), 1)
        self.assertEqual(ModeleGenerique.objects.get(type='REGLEMENT').contenu, '<p>Le nôtre</p>')
        MIGRATION.retirer(apps, None)
        self.assertFalse(ModeleOrigine.objects.filter(type='REGLEMENT').exists())
        self.assertEqual(ModeleOrigine.objects.count(), len(TypeModele.values) - 1)  # les autres restent


class ModeleReglementTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)

    def modeles(self):
        return self.client.get('/modeles/').json()['modeles']

    def test_ca1_ca2_dans_les_documents_types_apres_les_cgv_avec_ses_11_articles(self):
        modeles = self.modeles()
        types = [m['type'] for m in modeles]
        self.assertEqual(types[types.index('CGV') + 1], 'REGLEMENT')
        reglement = next(m for m in modeles if m['type'] == 'REGLEMENT')
        self.assertEqual((reglement['nom'], reglement['statut'], reglement['signable']),
                         ('Règlement intérieur', 'ORIGINE', False))
        for n in range(1, 12):
            self.assertIn(f'Article {n} –', reglement['contenu'])
        codes = {v['code'] for v in reglement['variables']}
        self.assertLessEqual({'org_nom', 'org_adresse', 'org_siret', 'org_nda', 'org_representant',
                              'org_representant_fonction', 'org_referent_handicap', 'org_contact_stagiaires',
                              'date_document'}, codes)
        self.assertTrue(all(v['libelle'] != v['code'] for v in reglement['variables']))  # toutes au dictionnaire

    def test_ca3_rg4_modifier_puis_retablir_l_origine(self):
        reponse = self.client.put('/modeles/REGLEMENT', {'contenu': '<h1>Notre règlement</h1>'},
                                  content_type='application/json')
        self.assertEqual((reponse.status_code, reponse.json()['statut']), (200, 'PERSONNALISE'))
        retabli = self.client.post('/modeles/REGLEMENT/reinitialiser').json()
        self.assertEqual((retabli['statut'], retabli['contenu']), ('ORIGINE', ORIGINE['contenu_html']))

    def test_ca8_rg5_signature_refusee(self):
        reponse = self.client.put('/modeles/REGLEMENT', {'contenu': '<h1>R</h1>', 'signature': SIGNATURE},
                                  content_type='application/json')
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'DOCUMENT_NON_SIGNABLE'))

    def test_ca4_word_et_duplication_pour_une_formation(self):
        reponse = self.client.get('/modeles/REGLEMENT/export.docx')
        self.assertEqual(reponse.status_code, 200)
        self.assertTrue(b''.join(reponse.streaming_content if reponse.streaming else [reponse.content]).startswith(b'PK'))
        formation = Formation.objects.create(reference='F-1', intitule='Excel', proprietaire=self.compte)
        url = f'/formations/{formation.pk}/modeles/REGLEMENT/'
        reponse = self.client.post(url, {'contenu': '<h1>Pour Excel</h1>'}, content_type='application/json')
        self.assertEqual(reponse.status_code, 201, reponse.content)
        self.assertEqual(ModeleFormation.objects.get(formation=formation, type='REGLEMENT').contenu, '<h1>Pour Excel</h1>')
        self.assertEqual(self.client.get(f'{url}export.docx').status_code, 200)
        # Rétablir dans la formation : le document type actuel (ici, celui d'origine)
        self.assertEqual(self.client.post(f'{url}reinitialiser').status_code, 200)
        self.assertEqual(ModeleFormation.objects.get(formation=formation, type='REGLEMENT').contenu, ORIGINE['contenu_html'])


class GenerationReglementTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        formation = Formation.objects.create(reference='F-1', intitule='Management d’équipe', proprietaire=self.compte,
                                             duree_heures=Decimal(14))
        self.session = Session.objects.create(formation=formation, date_debut=date(2027, 1, 12),
                                              date_fin=date(2027, 1, 13), heure_debut=time(9), heure_fin=time(17),
                                              lieu='Lyon')

    def generer(self):
        reponse = self.client.post(f'/sessions/{self.session.pk}/documents/REGLEMENT/generer')
        self.assertEqual(reponse.status_code, 201, reponse.content)
        return list(DocumentGenere.objects.filter(session=self.session, type='REGLEMENT'))

    def test_ca6_rg6_sans_apprenant_numero_ri_et_organisme_rempli(self):
        [document] = self.generer()
        self.assertRegex(document.numero, r'^RI-\d{4}-\d{4}$')
        self.assertNotIn('{{', document.contenu)
        self.assertIn(self.compte.organisme.raison_sociale, document.contenu)
        texte = texte_pdf(bytes(document.fichier))
        self.assertIn('RÈGLEMENT INTÉRIEUR', texte.upper())
        self.assertIn(self.compte.organisme.raison_sociale, texte)

    def test_rg6_un_seul_document_pour_toute_la_session(self):
        for prenom in ('Paul', 'Inès'):
            self.session.apprenants.add(Apprenant.objects.create(organisme=self.compte.organisme, prenom=prenom,
                                                                 nom='Garnier', email=f'{prenom}@exemple.fr'))
        [document] = self.generer()
        self.assertEqual(document.destinataire, 'Management d’équipe')
