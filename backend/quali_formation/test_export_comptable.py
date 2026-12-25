"""SCRUM-302 « Exporter les factures et les paiements pour le comptable » : GET /organisme/export-comptable/ en Excel et
en CSV (.zip), période, brouillons exclus, filtre session, contrôles, droits, avoirs et reste à charge, nom du fichier."""

import io
import zipfile
from datetime import date
from decimal import Decimal

import openpyxl
from django.test import TestCase

from quali_formation.export_comptable import nom_fichier
from quali_formation.models import (
    Avoir,
    Facture,
    Formation,
    Paiement,
    Session,
    Utilisateur,
)
from quali_formation.tests import connecter, connecter_existant

URL = '/organisme/export-comptable/'
DECEMBRE = {'du': '2026-12-01', 'au': '2026-12-31'}


class ExportComptableTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        self.organisme = self.compte.organisme
        self.formation = Formation.objects.create(reference='F-1', intitule='DevOps', proprietaire=self.compte)
        self.session = self.nouvelle_session()
        self.rang = 0

    def nouvelle_session(self, formation=None):
        return Session.objects.create(formation=formation or self.formation, date_debut=date(2026, 12, 8), date_fin=date(2026, 12, 10))

    def facture(self, envoi=date(2026, 12, 10), montant='1050', statut='ENVOYEE', session=None, **autres):
        self.rang += 1
        brouillon = statut == 'CREEE'
        montant = Decimal(montant)
        return Facture.objects.create(
            organisme=self.organisme, session=session or self.session, type_client='ENTREPRISE', client_nom='Atelier Durand SARL',
            client_siren='123456789', numero='' if brouillon else f'FAC-2026-{self.rang:04d}', statut=statut,
            date_envoi=None if brouillon else envoi, date_echeance=date(2099, 1, 1), total_ht=montant,
            total_tva=montant / 5, total_ttc=montant * Decimal('1.2'), **autres)

    def exporter(self, **parametres):
        return self.client.get(URL, {**DECEMBRE, 'format': 'xlsx', **parametres})

    def onglets(self, reponse):
        self.assertEqual(reponse.status_code, 200, reponse.content[:300])
        classeur = openpyxl.load_workbook(io.BytesIO(reponse.content))
        return {f.title: [list(ligne) for ligne in f.iter_rows(values_only=True)] for f in classeur.worksheets}

    def test_critere_1_factures_avoirs_et_paiements_de_decembre_rien_de_novembre(self):
        decembre = self.facture()
        novembre = self.facture(envoi=date(2026, 11, 28))
        Paiement.objects.create(facture=decembre, montant=Decimal('600.50'), date=date(2026, 12, 15), moyen='VIREMENT', reference='VIR-1')
        Paiement.objects.create(facture=novembre, montant=Decimal(100), date=date(2026, 11, 30), moyen='CHEQUE')
        onglets = self.onglets(self.exporter())
        self.assertEqual(list(onglets), ['Factures et avoirs', 'Paiements'])
        factures = onglets['Factures et avoirs']
        self.assertEqual(factures[0], ['N°', 'Type', 'Date', 'Client', 'SIREN client', 'Session', 'Formation', 'Montant HT', 'TVA',
                                       'Montant TTC', 'Statut', 'Facture liée'])
        self.assertEqual(factures[1][:7], ['FAC-2026-0001', 'Facture', factures[1][2], 'Atelier Durand SARL', '123456789',
                                           'DevOps du 08/12/2026 au 10/12/2026', 'DevOps'])
        self.assertEqual((factures[1][2].date(), factures[1][7], factures[1][10], factures[1][11]),
                         (date(2026, 12, 10), 1050, 'Payée en partie', None))
        self.assertEqual(len(factures), 2)  # rien de novembre
        self.assertEqual([ligne[1:] for ligne in onglets['Paiements']],
                         [['N° de facture', 'Client', 'Montant', 'Moyen', 'Référence'],
                          ['FAC-2026-0001', 'Atelier Durand SARL', 600.5, 'Virement', 'VIR-1']])

    def test_excel_en_tete_en_gras_figee_montants_et_dates_formates(self):
        self.facture()
        classeur = openpyxl.load_workbook(io.BytesIO(self.exporter().content))
        feuille = classeur['Factures et avoirs']
        self.assertTrue(feuille['A1'].font.bold)
        self.assertEqual(feuille.freeze_panes, 'A2')
        self.assertEqual((feuille['C2'].number_format, feuille['H2'].number_format), ('DD/MM/YYYY', '#,##0.00 "€"'))
        self.assertGreater(feuille.column_dimensions['F'].width, 20)

    def test_critere_2_un_brouillon_n_apparait_pas(self):
        self.facture(statut='CREEE')
        self.assertEqual(len(self.onglets(self.exporter())['Factures et avoirs']), 1)  # les en-têtes seulement

    def test_avoir_en_negatif_avec_la_facture_liee(self):
        annulee = self.facture(envoi=date(2026, 11, 20), statut='ANNULEE')
        Avoir.objects.create(organisme=self.organisme, facture=annulee, numero='AV-2026-0001', date=date(2026, 12, 2), motif='ERREUR',
                             total_ht=Decimal(1000), total_tva=Decimal(200), total_ttc=Decimal(1200))
        avoir = self.onglets(self.exporter())['Factures et avoirs'][1]
        self.assertEqual((avoir[0], avoir[1], avoir[7], avoir[8], avoir[9], avoir[10], avoir[11]),
                         ('AV-2026-0001', 'Avoir', -1000, -200, -1200, None, 'FAC-2026-0001'))
        lignes = self.onglets(self.exporter(du='2026-11-01'))['Factures et avoirs']
        self.assertEqual([(ligne[0], ligne[10]) for ligne in lignes[1:]], [('FAC-2026-0001', 'Annulée'), ('AV-2026-0001', None)])

    def test_reste_a_charge_avec_sa_facture_liee(self):
        opco = self.facture(subrogation=True)
        reste = self.facture(reste_a_charge=True, facture_liee=opco)
        Facture.objects.filter(pk=opco.pk).update(facture_liee=reste)
        lignes = self.onglets(self.exporter())['Factures et avoirs']
        self.assertEqual([(ligne[0], ligne[11]) for ligne in lignes[1:]], [('FAC-2026-0001', None), ('FAC-2026-0002', 'FAC-2026-0001')])

    def test_critere_3_csv_bom_point_virgule_accents_et_virgule_dans_les_montants(self):
        facture = self.facture()
        Paiement.objects.create(facture=facture, montant=Decimal(1260), date=date(2026, 12, 15), moyen='VIREMENT', reference='a;b')
        reponse = self.exporter(format='csv')
        self.assertEqual((reponse.status_code, reponse['Content-Type']), (200, 'application/zip'))
        archive = zipfile.ZipFile(io.BytesIO(reponse.content))
        self.assertEqual(sorted(archive.namelist()), ['factures-et-avoirs.csv', 'paiements.csv'])
        brut = archive.read('factures-et-avoirs.csv')
        self.assertTrue(brut.startswith(b'\xef\xbb\xbf'))
        texte = brut.decode('utf-8-sig')
        self.assertEqual(texte.split('\r\n')[0], 'N°;Type;Date;Client;SIREN client;Session;Formation;Montant HT;TVA;Montant TTC;Statut;Facture liée')
        self.assertEqual(texte.split('\r\n')[1], 'FAC-2026-0001;Facture;10/12/2026;Atelier Durand SARL;123456789;DevOps du 08/12/2026 au '
                                                 '10/12/2026;DevOps;1050,00;210,00;1260,00;Payée;')
        self.assertEqual(archive.read('paiements.csv').decode('utf-8-sig').split('\r\n')[1],
                         '15/12/2026;FAC-2026-0001;Atelier Durand SARL;1260,00;Virement;"a;b"')

    def test_filtre_session_et_session_d_un_autre_centre(self):
        self.facture()
        autre_session = self.nouvelle_session(Formation.objects.create(reference='F-2', intitule='Excel', proprietaire=self.compte))
        self.facture(session=autre_session)
        reponse = self.exporter(session=self.session.pk)
        self.assertEqual([ligne[0] for ligne in self.onglets(reponse)['Factures et avoirs'][1:]], ['FAC-2026-0001'])
        self.assertIn('export-comptable-DevOps-2026-12.xlsx', reponse['Content-Disposition'])
        self.assertEqual(len(self.onglets(self.exporter())['Factures et avoirs']), 3)  # toutes les sessions
        ailleurs = connecter(self.client.__class__(), email='autre@centre.fr')
        session_ailleurs = self.nouvelle_session(Formation.objects.create(reference='F-3', intitule='Autre', proprietaire=ailleurs))
        self.assertEqual(self.exporter(session=session_ailleurs.pk).status_code, 404)
        self.assertEqual(self.exporter(session='abc').status_code, 404)

    def test_dates_et_format_controles(self):
        erreurs = {e['champ']: e['message'] for e in self.exporter(du='2026-12-31', au='2026-12-01').json()['erreurs']}
        self.assertEqual(erreurs, {'au': 'La date de fin doit être après la date de début'})
        erreurs = {e['champ']: e['message'] for e in self.client.get(URL, {'du': '31/12/2026', 'format': 'pdf'}).json()['erreurs']}
        self.assertEqual(erreurs, {'du': 'Date invalide', 'au': 'Date invalide', 'format': 'Choisissez Excel (.xlsx) ou CSV.'})

    def test_reserve_au_gestionnaire(self):
        collegue = Utilisateur.objects.create(email='paul@organisme.fr', mot_de_passe='x', cgu_acceptees_le=self.compte.cgu_acceptees_le,
                                              organisme=self.organisme, role=Utilisateur.Role.UTILISATEUR)
        connecter_existant(self.client, collegue)
        reponse = self.exporter()
        self.assertEqual((reponse.status_code, reponse.json()['code']), (403, 'RESERVE_GESTIONNAIRE'))
        self.client.logout()
        self.assertEqual(self.exporter().status_code, 401)

    def test_periode_vide_et_nom_du_fichier(self):
        reponse = self.exporter()
        self.assertIn('export-comptable-2026-12.xlsx', reponse['Content-Disposition'])
        self.assertEqual(self.onglets(reponse), {'Factures et avoirs': [self.onglets(reponse)['Factures et avoirs'][0]],
                                                 'Paiements': [['Date', 'N° de facture', 'Client', 'Montant', 'Moyen', 'Référence']]})
        self.assertEqual(nom_fichier(date(2026, 11, 15), date(2026, 12, 31), 'csv'), 'export-comptable-2026-11-15_2026-12-31.zip')
        self.formation.intitule = 'Sécurité réseau'
        self.assertEqual(nom_fichier(date(2026, 12, 1), date(2026, 12, 31), 'xlsx', self.session), 'export-comptable-Securitereseau-2026-12.xlsx')
