"""SCRUM-287 « Onglet Facturation » : prix d'un apprenant et GET /sessions/<id>/facturation/."""

from datetime import date, time, timedelta
from decimal import Decimal

from django.test import TestCase
from django.utils import timezone

from quali_formation.facturation import nombre_de_jours, prix_par_apprenant
from quali_formation.models import (
    Apprenant,
    Facture,
    FeuilleEmargement,
    Formation,
    LigneFacture,
    Organisme,
    Paiement,
    Session,
)
from quali_formation.tests import connecter


class FacturationTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        self.organisme = self.compte.organisme
        self.formation = Formation.objects.create(reference='F-1', intitule='Excel', proprietaire=self.compte,
                                                  valeurs={'tarif': '1 200', 'unite': 'Par apprenant', 'taxe': 'HT'})
        self.session = Session.objects.create(formation=self.formation, date_debut=date(2026, 12, 7),
                                              date_fin=date(2026, 12, 9))
        self.apprenants = [self.apprenant('Léa', 'Martin'), self.apprenant('Paul', 'Durand'), self.apprenant('Zoé', 'Bernard')]
        self.session.apprenants.set(self.apprenants)

    def apprenant(self, prenom, nom):
        return Apprenant.objects.create(prenom=prenom, nom=nom, email=f'{prenom}@exemple.fr', organisme=self.organisme)

    def tarif(self, **valeurs):
        self.formation.valeurs = {'tarif': '1 200', 'unite': 'Par apprenant', 'taxe': 'HT', **valeurs}
        self.formation.save()

    def exonere(self, exonere):
        Organisme.objects.filter(pk=self.organisme.pk).update(exonere_tva=exonere)
        self.organisme.refresh_from_db()

    def facture(self, apprenants, total_ttc, statut=Facture.Statut.ENVOYEE, echeance=None, nom='Atelier Durand SARL',
                **champs):
        f = Facture.objects.create(organisme=self.organisme, session=self.session, type_client='ENTREPRISE',
                                   client_nom=nom, statut=statut, total_ht=total_ttc, total_ttc=total_ttc,
                                   date_echeance=echeance, **champs)
        for a in apprenants:
            LigneFacture.objects.create(facture=f, apprenant=a, montant_ht=Decimal(1200))
        return f

    def payer(self, facture, montant, jour=date(2026, 12, 15)):
        Paiement.objects.create(facture=facture, montant=Decimal(montant), date=jour, moyen='VIREMENT')

    def onglet(self):
        reponse = self.client.get(f'/sessions/{self.session.pk}/facturation/')
        self.assertEqual(reponse.status_code, 200)
        return reponse.json()

    # ---- Prix d'un apprenant ----

    def test_prix_par_apprenant_par_jour_et_par_groupe(self):
        self.assertEqual(prix_par_apprenant(self.session), Decimal('1200.00'))
        self.tarif(tarif='300', unite='Par jour')
        self.assertEqual(prix_par_apprenant(self.session), Decimal('900.00'))  # 3 jours, sans planning
        self.tarif(tarif='1 000', unite='Par groupe')
        self.assertEqual(prix_par_apprenant(self.session), Decimal('333.33'))

    def test_jours_du_planning_s_il_existe(self):
        for jour in (date(2026, 12, 7), date(2026, 12, 9)):
            for periode in ('MATIN', 'APRES_MIDI'):
                FeuilleEmargement.objects.create(session=self.session, date=jour, periode=periode, heure_debut=time(9),
                                                 heure_fin=time(12), modalite='PRESENTIEL')
        self.assertEqual(nombre_de_jours(self.session), 2)

    def test_tarif_ttc_ramene_en_ht_si_l_organisme_n_est_pas_exonere(self):
        self.tarif(tarif='1 200,50', taxe='TTC')
        self.assertEqual(prix_par_apprenant(self.session, self.organisme), Decimal('1200.50'))  # exonéré par défaut
        self.exonere(False)
        self.assertEqual(prix_par_apprenant(self.session, self.organisme), Decimal('1000.42'))

    def test_tarif_vide_ou_pas_un_nombre(self):
        for tarif in ('', 'sur devis', None, '-5'):
            with self.subTest(tarif=tarif):
                self.tarif(tarif=tarif)
                self.assertEqual(prix_par_apprenant(self.session), Decimal('0.00'))

    def test_session_sans_apprenant_par_groupe(self):
        self.session.apprenants.clear()
        self.tarif(unite='Par groupe')
        self.assertEqual(prix_par_apprenant(self.session), Decimal('1200.00'))

    # ---- Onglet ----

    def test_aucune_facture(self):
        d = self.onglet()
        self.assertEqual(d, {
            'affichage_montants': 'TTC', 'exonere_tva': True, 'session_annulee': False,
            'emargement_cloture': True,  # SCRUM-290 : session passée, demi-journées non émargées
            'a_facturer': {'montant_ht': '3600.00', 'montant_ttc': '3600.00', 'nombre_apprenants': 3},
            'en_attente': {'montant_ttc': '0.00', 'montant_retard_ttc': '0.00'},
            'encaisse': {'montant_ttc': '0.00', 'pourcentage': None}, 'factures': []})

    def test_a_facturer_ttc_avec_tva_si_non_exonere(self):
        self.exonere(False)
        Organisme.objects.filter(pk=self.organisme.pk).update(affichage_montants='HT')
        d = self.onglet()
        self.assertEqual((d['affichage_montants'], d['exonere_tva']), ('HT', False))
        self.assertEqual(d['a_facturer'], {'montant_ht': '3600.00', 'montant_ttc': '4320.00', 'nombre_apprenants': 3})

    def test_une_facture_envoyee(self):
        f = self.facture(self.apprenants[:2], Decimal(2400), echeance=timezone.localdate() + timedelta(days=30),
                         numero='FAC-2026-0001', date_envoi=date(2026, 12, 10))
        d = self.onglet()
        self.assertEqual(d['a_facturer'], {'montant_ht': '1200.00', 'montant_ttc': '1200.00', 'nombre_apprenants': 1})
        self.assertEqual(d['en_attente'], {'montant_ttc': '2400.00', 'montant_retard_ttc': '0.00'})
        self.assertEqual(d['encaisse'], {'montant_ttc': '0.00', 'pourcentage': 0})
        self.assertEqual(d['factures'], [{
            'id': f.pk, 'numero': 'FAC-2026-0001', 'type_client': 'ENTREPRISE', 'client_nom': 'Atelier Durand SARL',
            'salaries': ['Léa Martin', 'Paul Durand'], 'montant_ht': '2400.00', 'montant_ttc': '2400.00',
            'reste_ttc': '2400.00', 'etat': 'ENVOYEE', 'date_envoi': '2026-12-10',
            'date_echeance': (timezone.localdate() + timedelta(days=30)).isoformat(), 'date_dernier_paiement': None,
            'date_relance': None, 'subrogation': False, 'reste_a_charge': False, 'mode_envoi': 'EMAIL', 'pour_le_compte_de': '',  # SCRUM-301
            'facture_liee': None}])

    def test_plusieurs_factures_retard_paiement_partiel_payee_et_creee(self):
        hier = timezone.localdate() - timedelta(days=1)
        retard = self.facture([self.apprenants[0]], Decimal(1200), echeance=hier, date_relance=hier)
        partielle = self.facture([self.apprenants[1]], Decimal(1000), echeance=hier, nom='Cap Formation')
        self.payer(partielle, 400)
        payee = self.facture([], Decimal(500), nom='Payée SAS')
        self.payer(payee, 200, date(2026, 12, 12))
        self.payer(payee, 300, date(2026, 12, 14))
        creee = self.facture([self.apprenants[2]], Decimal(1200), statut=Facture.Statut.CREEE, nom='Brouillon')
        annulee = self.facture([], Decimal(999), statut=Facture.Statut.ANNULEE)
        d = self.onglet()
        etats = {f['id']: f['etat'] for f in d['factures']}
        self.assertEqual(etats, {retard.pk: 'EN_RETARD', partielle.pk: 'PAYEE_PARTIE', payee.pk: 'PAYEE',
                                 creee.pk: 'CREEE'})
        self.assertNotIn(annulee.pk, etats)
        self.assertEqual([f['id'] for f in d['factures']], [creee.pk, payee.pk, partielle.pk, retard.pk])  # récentes d'abord
        self.assertEqual(d['a_facturer']['nombre_apprenants'], 0)
        self.assertEqual(d['en_attente'], {'montant_ttc': '1800.00', 'montant_retard_ttc': '1800.00'})  # 1200 + 600
        self.assertEqual(d['encaisse'], {'montant_ttc': '900.00', 'pourcentage': 33})  # 900 / 2700
        lignes = {f['id']: f for f in d['factures']}
        self.assertEqual(lignes[partielle.pk]['reste_ttc'], '600.00')
        self.assertEqual(lignes[payee.pk]['date_dernier_paiement'], '2026-12-14')
        self.assertEqual(lignes[retard.pk]['date_relance'], hier.isoformat())

    def test_session_annulee(self):
        Session.objects.filter(pk=self.session.pk).update(statut=Session.Statut.ANNULEE)
        self.assertTrue(self.onglet()['session_annulee'])

    def test_session_d_un_autre_organisme(self):
        connecter(self.client, email='lea@autre-centre.fr')
        reponse = self.client.get(f'/sessions/{self.session.pk}/facturation/')
        self.assertEqual(reponse.status_code, 404)
        self.assertEqual(reponse.json()['code'], 'SESSION_INTROUVABLE')

    def test_non_connecte(self):
        self.client.logout()
        self.assertEqual(self.client.get(f'/sessions/{self.session.pk}/facturation/').status_code, 401)
