"""SCRUM-293 « Brouillons et avoirs » : PUT / DELETE /factures/<id>/, préparation d'un brouillon, POST
/factures/<id>/avoir/, GET /avoirs/<id>/pdf/."""

import re
from datetime import date, timedelta
from decimal import Decimal
from html import unescape
from smtplib import SMTPException
from unittest import mock

from django.core import mail
from django.test import TestCase, override_settings
from django.utils import timezone

from quali_formation.facture_pdf import html_avoir
from quali_formation.models import (
    Apprenant,
    Avoir,
    DossierOpco,
    Entreprise,
    Envoi,
    Facture,
    Formation,
    LigneFacture,
    ModificationFacture,
    Organisme,
    Paiement,
    Session,
)
from quali_formation.test_facturation_creation import heures_simulees
from quali_formation.tests import connecter

BOITE = {'default': {'BACKEND': 'django.core.mail.backends.locmem.EmailBackend'}}


def texte(html):
    return re.sub(r'\s+', ' ', unescape(re.sub(r'<[^>]+>', ' ', html))).strip()


@override_settings(MAILERS=BOITE, ENVOI_EMAILS_ACTIF=True)
@mock.patch('quali_formation.facturation.heures_de_la_session', heures_simulees)
class BrouillonsAvoirsTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        Organisme.objects.filter(pk=self.compte.organisme_id).update(raison_sociale='Cap Compétences', email_envoi='contact@cap.fr')
        self.organisme = Organisme.objects.get(pk=self.compte.organisme_id)
        self.formation = Formation.objects.create(reference='F-1', intitule='DevOps', proprietaire=self.compte,
                                                  valeurs={'tarif': '1 050', 'unite': 'Par apprenant', 'taxe': 'HT'})
        self.session = Session.objects.create(formation=self.formation, date_debut=date(2026, 12, 8), date_fin=date(2026, 12, 10),
                                              duree_heures=Decimal(21))
        self.durand = Entreprise.objects.create(raison_sociale='Atelier Durand SARL', siret='12345678900012',
                                                organisme=self.organisme, email='compta@durand.fr', opco='OPCO Santé')
        self.lea = self.apprenant('Léa', 'Martin', self.durand)
        self.paul = self.apprenant('Paul', 'Durand', self.durand)
        self.session.apprenants.set([self.lea, self.paul])

    def apprenant(self, prenom, nom, entreprise=None):
        return Apprenant.objects.create(prenom=prenom, nom=nom, email=f'{prenom}@exemple.fr', organisme=self.organisme,
                                        entreprise_cliente=entreprise)

    def corps(self, **valeurs):
        return {'client': {'type': 'ENTREPRISE', 'id': self.durand.pk}, 'date_debut': '2026-12-08', 'date_fin': '2026-12-10',
                'duree_prevue_heures': '21', 'prix_unitaire_ht': '1050', 'numero_convention': 'CONV-1', 'financeur': '',
                'delai_paiement': '30',
                'lignes': [{'apprenant': self.lea.pk, 'heures_realisees': '19.5', 'montant_ht': '1050'},
                           {'apprenant': self.paul.pk, 'heures_realisees': '21', 'montant_ht': '1050'}], **valeurs}

    def brouillon(self, **valeurs):
        reponse = self.client.post(f'/sessions/{self.session.pk}/factures/', self.corps(**valeurs), content_type='application/json')
        self.assertEqual(reponse.status_code, 201)
        return Facture.objects.get(pk=reponse.json()['id'])

    def envoyee(self, numero='FAC-2026-0001', echeance=None, total=Decimal(2100), lignes=(None,)):
        facture = Facture.objects.create(
            organisme=self.organisme, session=self.session, type_client='ENTREPRISE', entreprise=self.durand,
            client_nom='Atelier Durand SARL', numero=numero, statut='ENVOYEE', date_envoi=date(2026, 12, 11),
            date_echeance=echeance or timezone.localdate() + timedelta(days=30), total_ht=total, total_ttc=total)
        for apprenant in (self.lea, self.paul) if lignes == (None,) else lignes:
            LigneFacture.objects.create(facture=facture, apprenant=apprenant, heures_prevues=21, heures_realisees=21,
                                        montant_ht=Decimal(1050))
        return facture

    def a_facturer(self):
        return self.client.get(f'/sessions/{self.session.pk}/facturation/').json()['a_facturer']['nombre_apprenants']

    def avoir(self, facture, motif='ERREUR'):
        return self.client.post(f'/factures/{facture.pk}/avoir/', {'motif': motif}, content_type='application/json')

    # ---- Brouillons ----

    def test_preparation_d_un_brouillon(self):
        facture = self.brouillon()
        d = self.client.get(f'/sessions/{self.session.pk}/factures/preparation/?facture={facture.pk}').json()
        self.assertEqual([c['nom'] for c in d['clients']], ['Atelier Durand SARL'])  # ses apprenants restent proposés
        self.assertEqual(d['brouillon']['client'], {'type': 'ENTREPRISE', 'id': self.durand.pk})
        self.assertEqual(d['brouillon']['lignes'][0], {'apprenant': self.lea.pk, 'heures_realisees': '19.50',
                                                       'numero_dossier_opco': '', 'montant_ht': '1050.00'})
        self.assertEqual((d['brouillon']['numero_convention'], d['brouillon']['adresse']), ('CONV-1', None))
        self.assertEqual(self.client.get(f'/sessions/{self.session.pk}/factures/preparation/').json()['clients'], [])
        autre = Session.objects.create(formation=self.formation, date_debut=date(2027, 1, 4), date_fin=date(2027, 1, 5))
        self.assertEqual(self.client.get(f'/sessions/{autre.pk}/factures/preparation/?facture={facture.pk}').status_code, 404)

    def test_modifier_un_brouillon_lignes_totaux_et_tracabilite(self):
        facture = self.brouillon()
        corps = self.corps(lignes=[{'apprenant': self.lea.pk, 'heures_realisees': '18', 'montant_ht': '900'}], numero_convention='CONV-2')
        reponse = self.client.put(f'/factures/{facture.pk}/', corps, content_type='application/json')
        self.assertEqual(reponse.status_code, 200)
        facture.refresh_from_db()
        self.assertEqual((facture.total_ht, facture.numero_convention, facture.lignes.count()), (Decimal(900), 'CONV-2', 1))
        self.assertEqual([(m.champ, m.nouvelle_valeur) for m in ModificationFacture.objects.order_by('id')],
                         [('HEURES', Decimal(18)), ('MONTANT', Decimal(900))])
        self.assertEqual(self.a_facturer(), 1)  # Paul redevient à facturer

    def test_modifier_refuse_un_autre_client_ou_une_erreur(self):
        facture = self.brouillon()
        autre = Entreprise.objects.create(raison_sociale='Autre', siret='1' * 14, organisme=self.organisme)
        reponse = self.client.put(f'/factures/{facture.pk}/', self.corps(client={'type': 'ENTREPRISE', 'id': autre.pk}),
                                  content_type='application/json')
        self.assertEqual(reponse.json()['champ'], 'client')
        self.assertEqual(self.client.put(f'/factures/{facture.pk}/', self.corps(lignes=[]), content_type='application/json').status_code, 400)

    def test_supprimer_un_brouillon(self):
        facture = self.brouillon(financeur='OPCO Santé', lignes=[{'apprenant': self.lea.pk, 'heures_realisees': '21',
                                                                   'numero_dossier_opco': 'DOS-1', 'montant_ht': '1050'}])
        self.assertEqual(self.a_facturer(), 1)
        self.assertEqual(self.client.delete(f'/factures/{facture.pk}/').status_code, 204)
        self.assertFalse(Facture.objects.exists())
        self.assertEqual(self.a_facturer(), 2)
        self.assertTrue(DossierOpco.objects.filter(apprenant=self.lea, numero='DOS-1').exists())  # gardé

    def test_modifier_ou_supprimer_une_facture_envoyee(self):
        facture = self.envoyee()
        reponse = self.client.put(f'/factures/{facture.pk}/', self.corps(), content_type='application/json')
        self.assertEqual((reponse.status_code, reponse.json()['detail']), (409, 'Une facture envoyée ne peut pas être modifiée.'))
        reponse = self.client.delete(f'/factures/{facture.pk}/')
        self.assertEqual((reponse.status_code, reponse.json()['detail']),
                         (409, 'Une facture envoyée ne peut pas être supprimée : annulez-la par un avoir.'))
        self.assertEqual(self.client.get(f'/sessions/{self.session.pk}/factures/preparation/?facture={facture.pk}').status_code, 409)

    # ---- Avoirs ----

    def test_avoir_sur_facture_envoyee_puis_en_retard(self):
        annee = timezone.localdate().year
        premiere = self.envoyee()
        reponse = self.avoir(premiere)
        self.assertEqual((reponse.status_code, reponse.json()['numero'], reponse.json()['facture']),
                         (201, f'AV-{annee}-0001', 'FAC-2026-0001'))
        premiere.refresh_from_db()
        self.assertEqual(premiere.statut, 'ANNULEE')
        avoir = Avoir.objects.get()
        self.assertEqual((avoir.motif, avoir.total_ttc, avoir.cree_par), ('ERREUR', Decimal(2100), self.compte))
        self.assertTrue(bytes(avoir.fichier_pdf).startswith(b'%PDF'))
        self.assertEqual(self.a_facturer(), 2)  # les deux salariés redeviennent à facturer
        onglet = self.client.get(f'/sessions/{self.session.pk}/facturation/').json()
        self.assertEqual(onglet['factures'], [])
        email = mail.outbox[0]
        self.assertEqual((email.to, email.subject), (['compta@durand.fr'], f'Avoir AV-{annee}-0001 · annulation de la facture FAC-2026-0001'))
        self.assertEqual(email.body, f'Bonjour,\n\nVeuillez trouver ci-joint l’avoir AV-{annee}-0001 qui annule la facture '
                                     'FAC-2026-0001 d’un montant de 2 100,00 €.\n\nCordialement,\nCap Compétences')
        self.assertEqual(email.attachments[0][0], f'Avoir AV-{annee}-0001.pdf')
        envoi = Envoi.objects.get()
        self.assertEqual(envoi.elements.get().nom, f'Avoir AV-{annee}-0001')
        self.assertEqual(envoi.documents_envoyes.get().nom, f'Avoir AV-{annee}-0001.pdf')
        en_retard = self.envoyee('FAC-2026-0002', echeance=timezone.localdate() - timedelta(days=3))
        self.assertEqual(self.avoir(en_retard, 'FORMATION_ANNULEE').json()['numero'], f'AV-{annee}-0002')

    def test_avoir_refuse_si_paiement_recu_deja_annulee_brouillon_ou_motif(self):
        facture = self.envoyee()
        Paiement.objects.create(facture=facture, montant=Decimal(100), date=timezone.localdate(), moyen='VIREMENT')
        reponse = self.avoir(facture)
        self.assertEqual((reponse.status_code, reponse.json()['detail']),
                         (409, 'Cette facture a déjà reçu un paiement : elle ne peut pas être annulée depuis le logiciel.'))
        autre = self.envoyee('FAC-2026-0002', lignes=())
        self.assertEqual(self.avoir(autre, 'INCONNU').status_code, 400)
        self.avoir(autre)
        self.assertEqual(self.avoir(autre).json()['code'], 'FACTURE_DEJA_ANNULEE')
        brouillon = Facture.objects.create(organisme=self.organisme, session=self.session, type_client='ENTREPRISE',
                                           client_nom='X', statut='CREEE')
        self.assertEqual(self.avoir(brouillon).json()['code'], 'FACTURE_BROUILLON')

    def test_avoir_d_une_facture_groupee_et_pdf(self):
        facture = self.envoyee()
        self.avoir(facture, 'CHANGEMENT_PAYEUR')
        doc = texte(html_avoir(Avoir.objects.get()))
        annee = timezone.localdate().year
        self.assertIn(f'AVOIR N° AV-{annee}-0001', doc)
        self.assertIn('Annule la facture FAC-2026-0001 du 11/12/2026', doc)
        self.assertEqual(doc.count('−1 050,00 €'), 2)  # une ligne par salarié, en négatif
        self.assertIn('Total HT −2 100,00 €', doc)
        self.assertIn('Total TTC −2 100,00 €', doc)
        self.assertIn('TVA (exonérée) 0,00 €', doc)  # pas de « −0,00 € »
        self.assertIn('Motif : Changement de payeur', doc)
        self.assertNotIn('Règlement', doc)
        self.assertNotIn('IBAN', doc)
        self.assertIn('Prestation de services.', doc)

    def test_echec_smtp_sans_numero_consomme(self):
        facture = self.envoyee()
        with mock.patch('quali_formation.envoi_facture.mail.mailers') as mailers:
            mailers.default.__enter__.return_value.send_messages.side_effect = SMTPException
            reponse = self.avoir(facture)
        self.assertEqual((reponse.status_code, reponse.json()['code']), (502, 'ENVOI_IMPOSSIBLE'))
        facture.refresh_from_db()
        self.assertEqual(facture.statut, 'ENVOYEE')
        self.assertFalse(Avoir.objects.exists())
        self.assertEqual(self.avoir(facture).json()['numero'], f'AV-{timezone.localdate().year}-0001')

    def test_avoir_sans_adresse_du_client(self):
        Entreprise.objects.filter(pk=self.durand.pk).update(email='')
        self.assertEqual(self.avoir(self.envoyee()).json()['code'], 'EMAIL_INVALIDE')

    def test_avoir_possible_quand_la_session_est_annulee(self):
        facture = self.envoyee()
        Session.objects.filter(pk=self.session.pk).update(statut=Session.Statut.ANNULEE)
        self.assertEqual(self.avoir(facture, 'FORMATION_ANNULEE').status_code, 201)

    def test_pdf_de_l_avoir(self):
        self.avoir(self.envoyee())
        avoir = Avoir.objects.get()
        reponse = self.client.get(f'/avoirs/{avoir.pk}/pdf/')
        self.assertEqual(reponse.status_code, 200)
        self.assertIn(f'Avoir {avoir.numero}.pdf', reponse['Content-Disposition'])
        self.assertEqual(self.client.get('/avoirs/999999/pdf/').status_code, 404)

    def test_autre_organisme(self):
        facture = self.envoyee()
        connecter(self.client, email='lea@autre-centre.fr')
        self.assertEqual(self.avoir(facture).status_code, 404)
        self.assertEqual(self.client.delete(f'/factures/{facture.pk}/').status_code, 404)
        self.assertEqual(self.client.put(f'/factures/{facture.pk}/', {}, content_type='application/json').status_code, 404)
