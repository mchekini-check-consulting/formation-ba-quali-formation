"""SCRUM-292 « Encaisser un paiement et suivre les retards » : POST /factures/<id>/paiements/ et /relancer/."""

from datetime import date, timedelta
from decimal import Decimal
from smtplib import SMTPException
from unittest import mock

from django.core import mail
from django.test import TestCase, override_settings
from django.utils import timezone

from quali_formation.models import (
    Apprenant,
    Entreprise,
    Envoi,
    EnvoiDestinataire,
    EnvoiElement,
    Facture,
    Formation,
    LigneFacture,
    Organisme,
    Paiement,
    Session,
)
from quali_formation.tests import connecter

BOITE = {'default': {'BACKEND': 'django.core.mail.backends.locmem.EmailBackend'}}


@override_settings(MAILERS=BOITE, ENVOI_EMAILS_ACTIF=True)
class PaiementsTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        Organisme.objects.filter(pk=self.compte.organisme_id).update(raison_sociale='Cap Compétences', email_envoi='contact@cap.fr')
        self.organisme = Organisme.objects.get(pk=self.compte.organisme_id)
        formation = Formation.objects.create(reference='F-1', intitule='DevOps', proprietaire=self.compte)
        self.session = Session.objects.create(formation=formation, date_debut=date(2026, 12, 7), date_fin=date(2026, 12, 8))
        self.durand = Entreprise.objects.create(raison_sociale='Atelier Durand SARL', siret='98765432100012',
                                                organisme=self.organisme, email='compta@durand.fr')
        self.lea = Apprenant.objects.create(prenom='Léa', nom='Martin', email='lea@exemple.fr', organisme=self.organisme)
        self.aujourd_hui = timezone.localdate()
        self.facture = self.creer()

    def creer(self, statut='ENVOYEE', echeance=None, **champs):
        valeurs = {'organisme': self.organisme, 'session': self.session, 'type_client': 'ENTREPRISE', 'entreprise': self.durand,
                   'client_nom': 'Atelier Durand SARL', 'numero': f'FAC-2026-{Facture.objects.count() + 1:04d}',
                   'statut': statut, 'total_ht': Decimal(1000), 'total_ttc': Decimal(1000),
                   'date_envoi': self.aujourd_hui - timedelta(days=40),
                   'date_echeance': echeance or self.aujourd_hui + timedelta(days=10), **champs}
        facture = Facture.objects.create(**valeurs)
        LigneFacture.objects.create(facture=facture, apprenant=self.lea, montant_ht=Decimal(1000))
        return facture

    def payer(self, facture=None, **valeurs):
        corps = {'montant': '1000', 'date': self.aujourd_hui.isoformat(), 'moyen': 'VIREMENT', 'reference': ' VIR-1 ', **valeurs}
        return self.client.post(f'/factures/{(facture or self.facture).pk}/paiements/', corps, content_type='application/json')

    def relancer(self, facture):
        return self.client.post(f'/factures/{facture.pk}/relancer/')

    def erreurs(self, reponse):
        self.assertEqual(reponse.status_code, 400)
        return {e['champ']: e['message'] for e in reponse.json()['erreurs']}

    # ---- Paiements ----

    def test_paiement_complet_facture_soldee_et_pdf_fige_avec_le_tampon(self):
        reponse = self.payer()
        self.assertEqual(reponse.status_code, 201)
        self.assertEqual(reponse.json(), {'reste_ttc': '0.00', 'etat': 'PAYEE'})
        paiement = Paiement.objects.get()
        self.assertEqual((paiement.montant, paiement.date, paiement.moyen, paiement.reference, paiement.enregistre_par),
                         (Decimal(1000), self.aujourd_hui, 'VIREMENT', 'VIR-1', self.compte))
        self.assertTrue(bytes(Facture.objects.get(pk=self.facture.pk).fichier_pdf).startswith(b'%PDF'))
        d = self.client.get(f'/factures/{self.facture.pk}/').json()
        self.assertIn('ACQUITTÉE', d['apercu_html'])
        self.assertEqual(d['paiements'], [{'date': self.aujourd_hui.isoformat(), 'moyen': 'VIREMENT', 'moyen_libelle': 'Virement',
                                           'montant': '1000.00', 'reference': 'VIR-1'}])
        self.assertEqual(d['reste_ttc'], '0.00')

    def test_paiement_partiel_puis_solde(self):
        reponse = self.payer(montant='400,50', moyen='CPF', reference=None)
        self.assertEqual(reponse.json(), {'reste_ttc': '599.50', 'etat': 'PAYEE_PARTIE'})
        self.assertIsNone(Facture.objects.get(pk=self.facture.pk).fichier_pdf)  # pas encore soldée
        hier = self.aujourd_hui - timedelta(days=1)
        self.payer(montant='599.50', date=hier.isoformat(), moyen='CHEQUE')
        d = self.client.get(f'/factures/{self.facture.pk}/').json()
        self.assertEqual(d['etat'], 'PAYEE')
        self.assertEqual([(p['date'], p['moyen_libelle']) for p in d['paiements']],
                         [(hier.isoformat(), 'Chèque'), (self.aujourd_hui.isoformat(), 'CPF (Caisse des Dépôts)')])
        onglet = self.client.get(f'/sessions/{self.session.pk}/facturation/').json()
        self.assertEqual((onglet['en_attente']['montant_ttc'], onglet['encaisse']), ('0.00', {'montant_ttc': '1000.00', 'pourcentage': 100}))

    def test_cartes_avec_un_paiement_partiel(self):
        self.payer(montant='250')
        onglet = self.client.get(f'/sessions/{self.session.pk}/facturation/').json()
        self.assertEqual(onglet['en_attente']['montant_ttc'], '750.00')
        self.assertEqual(onglet['encaisse'], {'montant_ttc': '250.00', 'pourcentage': 25})

    def test_montant_trop_eleve_nul_date_future_ou_avant_l_envoi_moyen_inconnu(self):
        self.assertEqual(self.erreurs(self.payer(montant='1000.01')), {'montant': 'Le montant dépasse le reste à payer (1 000,00 €).'})
        self.assertEqual(self.erreurs(self.payer(montant='0', date=(self.aujourd_hui + timedelta(days=1)).isoformat(), moyen='BITCOIN')), {
            'montant': 'Indiquez un montant supérieur à 0.', 'date': 'La date du paiement ne peut pas être dans le futur.',
            'moyen': 'Choisissez un moyen de paiement de la liste.'})
        envoi = self.aujourd_hui - timedelta(days=40)
        self.assertEqual(self.erreurs(self.payer(date=(envoi - timedelta(days=1)).isoformat())),
                         {'date': f'La date du paiement ne peut pas être avant l’envoi de la facture ({envoi:%d/%m/%Y}).'})
        self.assertIn('date', self.erreurs(self.payer(date='hier')))
        self.assertEqual(Paiement.objects.count(), 0)

    def test_facture_creee_refusee(self):
        facture = self.creer(statut='CREEE', numero='', date_envoi=None)
        self.assertEqual(self.erreurs(self.payer(facture)), {'facture': 'Seule une facture envoyée peut recevoir un paiement.'})
        self.assertEqual(self.client.post(f'/factures/{self.facture.pk}/paiements/', ['x'], content_type='application/json').status_code, 400)

    # ---- Relances ----

    def test_relance_d_une_facture_en_retard(self):
        echue = self.aujourd_hui - timedelta(days=5)
        facture = self.creer(echeance=echue)
        envoi = Envoi.objects.create(session=self.session, date_envoi=echue, heure_envoi='09:00', mode='AUTOMATIQUE', statut='ENVOYE')
        EnvoiElement.objects.create(envoi=envoi, type='FACTURE', reference=str(facture.pk), nom='Facture')
        EnvoiDestinataire.objects.create(envoi=envoi, categorie='ENTREPRISE', nom='Durand', email='rh@durand.fr', statut='ENVOYE')
        reponse = self.relancer(facture)
        self.assertEqual((reponse.status_code, reponse.json()), (200, {'date_relance': self.aujourd_hui.isoformat()}))
        self.assertEqual(Facture.objects.get(pk=facture.pk).date_relance, self.aujourd_hui)
        email = mail.outbox[0]
        self.assertEqual((email.to, email.subject), (['rh@durand.fr'], f'Rappel · Facture {facture.numero} · échue le {echue:%d/%m/%Y}'))
        self.assertEqual(email.body, (
            f'Bonjour,\n\nSauf erreur de notre part, la facture {facture.numero} d’un montant de 1 000,00 €, échue le {echue:%d/%m/%Y}, '
            'n’a pas encore été réglée. Vous la trouverez ci-jointe.\nSi le paiement a déjà été fait, merci de ne pas tenir compte de ce '
            'message.\n\nCordialement,\nCap Compétences'))
        self.assertEqual(email.attachments[0][0], f'Facture {facture.numero}.pdf')
        relance = Envoi.objects.order_by('-id').first()
        self.assertEqual(relance.elements.get().nom, f'Relance facture {facture.numero}')
        self.assertEqual(relance.destinataires.get().email, 'rh@durand.fr')

    def test_relance_payee_en_partie_echue_au_client(self):
        facture = self.creer(echeance=self.aujourd_hui - timedelta(days=1))
        Paiement.objects.create(facture=facture, montant=Decimal(600), date=self.aujourd_hui, moyen='VIREMENT')
        self.assertEqual(self.relancer(facture).status_code, 200)
        self.assertEqual(mail.outbox[0].to, ['compta@durand.fr'])  # pas d'envoi tracé : l'adresse du client
        self.assertIn('d’un montant de 400,00 €', mail.outbox[0].body)

    def test_relance_d_une_facture_pas_echue(self):
        for facture in (self.facture, self.creer(statut='CREEE', numero='')):
            reponse = self.relancer(facture)
            self.assertEqual((reponse.status_code, reponse.json()['code']), (409, 'RELANCE_IMPOSSIBLE'))
        self.assertEqual(mail.outbox, [])

    def test_erreur_smtp_date_de_relance_inchangee(self):
        facture = self.creer(echeance=self.aujourd_hui - timedelta(days=5))
        with mock.patch('quali_formation.envoi_facture.mail.mailers') as mailers:
            mailers.default.__enter__.return_value.send_messages.side_effect = SMTPException
            reponse = self.relancer(facture)
        self.assertEqual((reponse.status_code, reponse.json()['detail']), (502, 'L’e-mail n’a pas pu partir. Réessayez dans quelques minutes.'))
        self.assertIsNone(Facture.objects.get(pk=facture.pk).date_relance)
        self.assertFalse(Envoi.objects.exists())

    def test_relance_sans_adresse_du_client(self):
        Entreprise.objects.filter(pk=self.durand.pk).update(email='')
        facture = self.creer(echeance=self.aujourd_hui - timedelta(days=5))
        reponse = self.relancer(facture)
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'EMAIL_INVALIDE'))

    def test_autre_organisme(self):
        connecter(self.client, email='lea@autre-centre.fr')
        self.assertEqual(self.payer().status_code, 404)
        self.assertEqual(self.relancer(self.facture).status_code, 404)
