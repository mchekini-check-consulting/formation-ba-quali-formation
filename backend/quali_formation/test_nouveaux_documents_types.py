"""SCRUM-245 « Disposer de 4 nouveaux documents types : programme, CGV, feuille d'émargement, certificat de
réalisation » (RG1, RG2, RG3, RG9, RG10, RG12, RGT1) et leur génération pour une session (décisions BA du 30/11/2026)."""

import importlib
import json
import re
from datetime import date, time
from decimal import Decimal
from pathlib import Path

from django.apps import apps
from django.test import Client, SimpleTestCase, TestCase

from quali_formation.documents_session import prix_fr
from quali_formation.models import (
    Apprenant,
    DocumentGenere,
    Entreprise,
    Formation,
    ModeleOrigine,
    Session,
    Variable,
)
from quali_formation.services import variables_du_contenu
from quali_formation.tests import connecter

DONNEES = Path(__file__).resolve().parent / 'donnees_modeles'
NOUVEAUX = json.loads((DONNEES / 'modeles-origine-nouveaux.json').read_text(encoding='utf-8'))
NOUVELLES_VARIABLES = json.loads((DONNEES / 'variables-nouvelles.json').read_text(encoding='utf-8'))
# RG-M01 : + le contrat de sous-traitance (la feuille d'émargement reste, sans signature)
NEUF = ['PROGRAMME', 'CGV', 'REGLEMENT', 'CONVENTION', 'CONTRAT', 'CONVOCATION', 'CONTRAT_SOUS_TRAITANCE', 'EMARGEMENT',
        'ATTESTATION', 'CERTIFICAT']  # SCRUM-297 : + le règlement intérieur
MIGRATION = importlib.import_module('quali_formation.migrations.0022_nouveaux_documents_types_donnees')


class NouveauxModelesOrigineTests(TestCase):
    def setUp(self):
        connecter(self.client)

    def test_ca1_nouvel_organisme_voit_8_cartes_dans_l_ordre(self):
        modeles = self.client.get('/modeles/').json()['modeles']
        self.assertEqual([m['type'] for m in modeles], NEUF)
        self.assertEqual([m['nom'] for m in modeles], [
            'Programme de la formation', 'Conditions générales de vente', 'Règlement intérieur', 'Convention de formation',
            'Contrat de formation', 'Convocation', 'Contrat de sous-traitance', "Feuille d'émargement",
            'Attestation de fin de formation',
            'Certificat de réalisation'])
        self.assertTrue(all(m['statut'] == 'ORIGINE' for m in modeles))

    def test_ca2_textes_charges_tels_quels_depuis_le_fichier(self):
        # SCRUM-267 : la feuille d'émargement a son nouveau modèle d'origine (test_modele_feuille_emargement.py) ;
        # SCRUM-110 : le programme est en version 2 (test_programme_document.py)
        for modele in [m for m in NOUVEAUX if m['type'] not in ('EMARGEMENT', 'PROGRAMME')]:
            with self.subTest(modele['type']):
                origine = ModeleOrigine.objects.get(type=modele['type'])
                self.assertEqual((origine.contenu, origine.version), (modele['contenu_html'], modele['version']))

    def test_ca2_cgv_ouvertes_texte_du_fichier_et_libelles_des_variables(self):
        cgv = self.client.get('/modeles/cgv').json()
        self.assertEqual((cgv['nom'], cgv['statut']), ('Conditions générales de vente', 'ORIGINE'))
        self.assertEqual(cgv['contenu'], next(m['contenu_html'] for m in NOUVEAUX if m['type'] == 'CGV'))
        self.assertIn('CONDITIONS GÉNÉRALES DE VENTE', cgv['contenu'])
        libelles = {v['code']: v['libelle'] for v in cgv['variables']}
        self.assertEqual(libelles['org_nom'], "Nom de l'organisme")
        self.assertTrue(all(libelles[c] != c for c in libelles))  # chaque variable a son libellé (étiquette)

    def test_nom_du_programme_celui_de_la_maquette_seul_le_nom_change(self):
        programme = next(m for m in NOUVEAUX if m['type'] == 'PROGRAMME')
        self.assertEqual(programme['nom'], 'Programme de formation')  # fichier non modifié
        self.assertEqual(ModeleOrigine.objects.get(type='PROGRAMME').nom, 'Programme de la formation')

    def test_ca5_chaque_variable_des_8_modeles_existe_dans_le_dictionnaire(self):
        codes = set(Variable.objects.values_list('code', flat=True))
        self.assertEqual(ModeleOrigine.objects.count(), 10)  # SCRUM-297 : + le règlement intérieur
        for origine in ModeleOrigine.objects.all():
            with self.subTest(origine.type):
                utilisees = set(variables_du_contenu(origine.contenu))
                self.assertTrue(utilisees)
                self.assertEqual(utilisees - codes, set())

    def test_rg3_les_nouveaux_documents_s_enregistrent_sans_toucher_au_modele_d_origine(self):
        origine = ModeleOrigine.objects.get(type='CERTIFICAT').contenu
        reponse = self.client.put('/modeles/CERTIFICAT', data=json.dumps({'contenu': '<p>Mon certificat</p>'}),
                                  content_type='application/json')
        self.assertEqual(reponse.json()['statut'], 'PERSONNALISE')
        self.assertEqual(ModeleOrigine.objects.get(type='CERTIFICAT').contenu, origine)
        self.assertEqual(self.client.post('/modeles/CERTIFICAT/reinitialiser').json()['contenu'], origine)

    def test_rgt1_non_connecte_401(self):
        self.assertEqual(Client().get('/modeles/programme').status_code, 401)


class NouvellesVariablesTests(TestCase):
    def setUp(self):
        connecter(self.client)
        self.variables = self.client.get('/variables/').json()

    def test_ca4_les_6_nouvelles_variables_formation_a_la_fin_de_la_categorie(self):
        formation = [v['code'] for v in self.variables if v['categorie'] == 'Formation']
        # Puis les 2 variables du programme détaillé (SCRUM-110, 0061)
        self.assertEqual(formation[-8:], ['formation_public', 'formation_delai_acces', 'formation_tarif',
                                          'formation_financements', 'formation_indicateurs', 'formation_date_maj',
                                          'formation_programme_detaille', 'formation_objectifs_liste'])
        self.assertEqual(formation[0], 'formation_intitule')

    def test_tableau_d_emargement_a_la_fin_de_la_categorie_session_rg10(self):
        # SCRUM-267 : puis les 3 variables de la demi-journée ; puis son formateur (feuille d'émargement, 0055)
        session = [v['code'] for v in self.variables if v['categorie'] == 'Session']
        self.assertEqual(session[-5:], ['emargement_tableau', 'demi_journee_date', 'demi_journee_horaires',
                                        'demi_journee_lieu', 'demi_journee_formateur'])
        categories = list(dict.fromkeys(v['categorie'] for v in self.variables))
        self.assertEqual(categories[:2], ['Session', 'Formation'])

    def test_ca3_exemple_de_l_apercu_public_vise(self):
        public = next(v for v in self.variables if v['code'] == 'formation_public')
        self.assertEqual((public['libelle'], public['exemple']), ('Public visé', "Managers de proximité, chefs d'équipe"))

    def test_les_7_variables_du_fichier_telles_quelles(self):
        for v in NOUVELLES_VARIABLES:
            variable = Variable.objects.get(code=v['code'])
            self.assertEqual((variable.libelle, variable.categorie, variable.exemple),
                             (v['libelle'], v['categorie'], v['exemple']))

    def test_migration_rejouee_deux_fois_sans_doublon(self):
        # Base telle qu'à l'époque de cette migration : sans les variables de la demi-journée (SCRUM-267, ajoutées après)
        # ni les initiales de l'organisme (feuille d'émargement, 0055), ni les variables du programme détaillé (0061)
        Variable.objects.filter(code__startswith='demi_journee_').delete()
        Variable.objects.filter(code='org_initiales').delete()
        Variable.objects.filter(code__in=['formation_programme_detaille', 'formation_objectifs_liste']).delete()
        avant = (ModeleOrigine.objects.count(), Variable.objects.count(),
                 list(Variable.objects.order_by('code').values_list('code', 'ordre')))
        MIGRATION.charger(apps, None)
        MIGRATION.charger(apps, None)
        apres = (ModeleOrigine.objects.count(), Variable.objects.count(),
                 list(Variable.objects.order_by('code').values_list('code', 'ordre')))
        self.assertEqual(apres, avant)
        self.assertEqual(avant[:2], (10, 73))  # SCRUM-297 : + le règlement intérieur


class GenerationNouveauxDocumentsTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        org = self.compte.organisme
        self.formation = Formation.objects.create(
            reference='F-1', intitule='Management d’équipe', proprietaire=self.compte, duree_heures=Decimal(14),
            valeurs={'public': ['Managers', 'Salariés'], 'delai': '15 jours après la demande', 'tarif': '1200',
                     'unite': 'Par apprenant', 'taxe': 'HT', 'financements': ['OPCO', 'CPF'],
                     'resultats_mesures': 'Satisfaction 4,6/5', 'resultats_plan': 'Questionnaire à chaud'})
        cobalt = Entreprise.objects.create(organisme=org, raison_sociale='Cobalt Industrie', siret='98765432100021')
        self.apprenants = [Apprenant.objects.create(organisme=org, prenom=p, nom=n, email=f'{p.lower()}@exemple.fr',
                                                    entreprise_cliente=cobalt)
                           for p, n in (('Paul', 'Garnier'), ('Inès', 'Moreau'), ('Léa', 'Durand'))]
        # Lundi 23 et mardi 24 novembre 2026
        self.session = self.nouvelle_session(date(2026, 11, 23), date(2026, 11, 24), self.apprenants)

    def nouvelle_session(self, debut, fin, apprenants=()):
        session = Session.objects.create(formation=self.formation, date_debut=debut, date_fin=fin,
                                         heure_debut=time(9), heure_fin=time(17), lieu='Lyon')
        session.apprenants.add(*apprenants)
        return session

    def generer(self, type_modele, session=None):
        return self.client.post(f'/sessions/{(session or self.session).pk}/documents/{type_modele}/generer')

    def documents(self, type_modele, session=None):
        return list(DocumentGenere.objects.filter(session=session or self.session, type=type_modele))

    @staticmethod
    def tableau(contenu):
        corps = re.search(r'<table class="emargement">.*?<tbody>(.*?)</tbody>', contenu, re.DOTALL).group(1)
        return [re.findall(r'<td>(.*?)</td>', ligne) for ligne in re.findall(r'<tr>(.*?)</tr>', corps)]

    def test_emargement_une_feuille_par_session_2_jours_3_apprenants_3_lignes_4_colonnes(self):
        reponse = self.generer('EMARGEMENT')
        self.assertEqual(reponse.status_code, 201)
        self.assertEqual(reponse.json()['nombre'], 1)
        (feuille,) = self.documents('EMARGEMENT')
        lignes = self.tableau(feuille.contenu)
        self.assertEqual([l[0] for l in lignes], ['Léa Durand', 'Paul Garnier', 'Inès Moreau'])
        self.assertEqual([len(l) - 1 for l in lignes], [4, 4, 4])  # 2 jours x (matin, après-midi)
        self.assertIn('<th colspan="2">lun. 23/11/2026</th><th colspan="2">mar. 24/11/2026</th>', feuille.contenu)
        self.assertEqual(feuille.contenu.count('<th>Matin</th><th>Après-midi</th>'), 2)
        self.assertNotIn('<p><table', feuille.contenu)  # le paragraphe de la variable est remplacé par le tableau
        self.assertNotIn('{{', feuille.contenu)
        self.assertEqual((feuille.destinataire, feuille.apprenant, feuille.numero[:4]),
                         ('Management d’équipe', None, 'EMG-'))
        self.assertTrue(bytes(feuille.fichier).startswith(b'%PDF'))

    def test_emargement_sans_le_samedi_ni_le_dimanche(self):
        session = self.nouvelle_session(date(2026, 11, 27), date(2026, 11, 30), self.apprenants[:1])  # ven. -> lun.
        self.generer('EMARGEMENT', session)
        (feuille,) = self.documents('EMARGEMENT', session)
        self.assertEqual([len(l) - 1 for l in self.tableau(feuille.contenu)], [4])
        self.assertIn('ven. 27/11/2026', feuille.contenu)
        self.assertIn('lun. 30/11/2026', feuille.contenu)
        self.assertNotIn('28/11/2026', feuille.contenu)

    def test_nom_d_apprenant_echappe_dans_le_tableau(self):
        self.apprenants[0].nom = '<b>Garnier</b>'
        self.apprenants[0].save()
        self.generer('EMARGEMENT')
        (feuille,) = self.documents('EMARGEMENT')
        self.assertIn('Paul &lt;b&gt;Garnier&lt;/b&gt;', feuille.contenu)

    def test_certificat_un_par_apprenant(self):
        self.assertEqual(self.generer('CERTIFICAT').json()['nombre'], 3)
        certificats = self.documents('CERTIFICAT')
        self.assertEqual(sorted(d.destinataire for d in certificats), ['Inès Moreau', 'Léa Durand', 'Paul Garnier'])
        self.assertTrue(all(d.numero.startswith('CRT-') for d in certificats))
        self.assertTrue(any('Paul' in d.contenu for d in certificats))

    def test_programme_et_cgv_un_par_session_avec_les_informations_de_la_fiche(self):
        for type_modele, prefixe in (('PROGRAMME', 'PRG-'), ('CGV', 'CGV-')):
            with self.subTest(type_modele):
                self.assertEqual(self.generer(type_modele).json()['nombre'], 1)
                (document,) = self.documents(type_modele)
                self.assertEqual((document.destinataire, document.numero[:4]), ('Management d’équipe', prefixe))
        (programme,) = self.documents('PROGRAMME')
        for texte in ('Managers, Salariés', '15 jours après la demande', '1 200 € HT par apprenant', 'OPCO, CPF',
                      'Satisfaction 4,6/5 ; Questionnaire à chaud'):
            self.assertIn(texte, programme.contenu)

    def test_programme_et_cgv_generables_sans_apprenant_les_autres_non(self):
        vide = self.nouvelle_session(date(2026, 12, 1), date(2026, 12, 2))
        for type_modele in ('PROGRAMME', 'CGV'):
            self.assertEqual(self.generer(type_modele, vide).status_code, 201, type_modele)
        for type_modele in ('EMARGEMENT', 'CERTIFICAT', 'CONVOCATION'):
            reponse = self.generer(type_modele, vide)
            self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'SESSION_SANS_APPRENANT'), type_modele)

    def test_date_de_mise_a_jour_du_programme_derniere_modification_de_la_fiche(self):
        Formation.objects.filter(pk=self.formation.pk).update(date_mise_a_jour='2026-09-15T10:00:00+02:00')
        self.generer('PROGRAMME')
        (programme,) = self.documents('PROGRAMME')
        self.assertIn('15/09/2026', programme.contenu)

    def test_autre_organisme_404(self):
        autre = Client()
        connecter(autre, 'autre@organisme-b.fr')
        self.assertEqual(autre.post(f'/sessions/{self.session.pk}/documents/EMARGEMENT/generer').status_code, 404)

    def test_liste_des_documents_de_la_session_avec_les_8_types(self):
        documents = self.client.get(f'/sessions/{self.session.pk}/documents/').json()['documents']
        self.assertEqual([d['type'] for d in documents], NEUF)


class PrixTests(SimpleTestCase):
    def test_formats(self):
        self.assertEqual(prix_fr('1200'), '1 200 €')
        self.assertEqual(prix_fr('1 200'), '1 200 €')
        self.assertEqual(prix_fr('850,50'), '850,50 €')
        self.assertEqual(prix_fr('sur devis'), 'sur devis')
        self.assertEqual(prix_fr(None), '')
