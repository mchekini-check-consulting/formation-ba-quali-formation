"""SCRUM-289 « Facture PDF conforme » : document de la facture, PDF figé, GET /factures/<id>/ et /factures/<id>/pdf/."""

import re
from datetime import date, timedelta
from decimal import Decimal
from html import unescape

from django.test import TestCase
from django.utils import timezone

from quali_formation.facture_pdf import (
    contenu_pdf,
    echeance,
    figer_pdf,
    html_facture,
    nom_fichier,
)
from quali_formation.models import (
    Apprenant,
    Facture,
    Formation,
    LigneFacture,
    Organisme,
    Paiement,
    Session,
)
from quali_formation.tests import connecter


def texte(html):
    """Le document en texte simple (balises retirées, espaces regroupés)."""
    return re.sub(r'\s+', ' ', unescape(re.sub(r'<[^>]+>', ' ', html))).strip()


class FacturePdfTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        Organisme.objects.filter(pk=self.compte.organisme_id).update(
            raison_sociale='Cap Compétences', siret='12345678900012', adresse='12 rue des Lilas, 69003 Lyon',
            numero_declaration_activite='84691234569', forme_juridique='SAS', capital_social='10 000',
            rcs='Lyon 123 456 789', tva_intracommunautaire='FR12123456789', iban='FR7630006000011234567890189',
            bic='BNPAFRPP', exonere_tva=True, penalites_retard='3 fois le taux d’intérêt légal')
        self.organisme = Organisme.objects.get(pk=self.compte.organisme_id)
        formation = Formation.objects.create(reference='F-1', intitule='DevOps', proprietaire=self.compte)
        self.session = Session.objects.create(formation=formation, date_debut=date(2026, 12, 8), date_fin=date(2026, 12, 10),
                                              lieu='Lyon')
        self.lea = Apprenant.objects.create(prenom='Léa', nom='Martin', email='lea@exemple.fr', organisme=self.organisme)
        self.paul = Apprenant.objects.create(prenom='Paul', nom='Durand', email='paul@exemple.fr', organisme=self.organisme)
        self.facture = self.creer()

    def creer(self, type_client='ENTREPRISE', dossiers=('DOS-1', 'DOS-2'), **champs):
        valeurs = {'organisme': self.organisme, 'session': self.session, 'type_client': type_client,
                   'client_nom': 'Atelier Durand SARL', 'client_adresse': '3 rue Neuve, 69003 Lyon',
                   'client_siren': '987654321', 'numero_convention': 'CONV-2026-0001', 'financeur': 'OPCO Santé',
                   'date_debut_formation': date(2026, 12, 8), 'date_fin_formation': date(2026, 12, 10),
                   'duree_prevue_heures': Decimal(21), 'total_ht': Decimal(2100), 'total_tva': Decimal(0),
                   'total_ttc': Decimal(2100), 'delai_paiement': '30', **champs}
        facture = Facture.objects.create(**valeurs)
        for apprenant, dossier, heures in zip((self.lea, self.paul), dossiers, (Decimal('17.5'), Decimal(21))):
            LigneFacture.objects.create(facture=facture, apprenant=apprenant, heures_prevues=Decimal(21),
                                        heures_realisees=heures, numero_dossier_opco=dossier, montant_ht=Decimal(1050))
        return facture

    def document(self, facture=None):
        facture = facture or self.facture
        facture.organisme.refresh_from_db()
        return texte(html_facture(facture))

    def test_mentions_d_une_facture_professionnelle_exoneree(self):
        doc = self.document()
        for mention in (
                'Cap Compétences', '12 rue des Lilas, 69003 Lyon', 'SIREN 123456789 · RCS Lyon', 'NDA 84691234569',
                'FACTURE', 'N° (brouillon)', f'Date {timezone.localdate():%d/%m/%Y}',
                'Convention CONV-2026-0001', 'Bon de commande : DOS-1, DOS-2',
                'Facturé à Atelier Durand SARL 3 rue Neuve, 69003 Lyon SIREN 987654321',  # en capitales par le style
                'Désignation Durée prévue Heures réalisées Montant HT',
                ('Formation « DevOps » — Léa Martin Dossier OPCO Santé n° DOS-1 Du 08/12/2026 au 10/12/2026 · présentiel, Lyon '
                '21 h 17,5 h 1 050,00 €'),
                'Règlement par virement avant le', 'IBAN FR76 3000 6000 0112 3456 7890 189 · BIC BNPAFRPP',
                'Total HT 2 100,00 € TVA (exonérée) 0,00 € Total TTC à payer 2 100,00 €',
                'Exonération de TVA, article 261-4-4° a du CGI.',
                'Prestation de services. Escompte pour paiement anticipé : néant.',
                ('En cas de retard de paiement, pénalités égales à 3 fois le taux d’intérêt légal et indemnité forfaitaire '
                'pour frais de recouvrement de 40 €.'),
                'Pièces jointes : certificat de réalisation, feuilles d’émargement.',
                ('Cap Compétences · SAS au capital de 10 000 € · SIRET 12345678900012 · RCS Lyon 123 456 789 · '
                'TVA intracommunautaire FR12123456789 · N° de déclaration d’activité 84691234569 (cet enregistrement ne '
                'vaut pas agrément de l’État)')):
            with self.subTest(mention=mention):
                self.assertIn(mention, doc)
        self.assertIn('<b>17,5 h</b>', html_facture(self.facture))  # heures réalisées en gras
        self.assertNotIn('ACQUITTÉE', doc)
        self.assertNotIn('prix horaire', doc.lower())

    def test_non_exoneree_tva_20_sans_mention_d_exoneration(self):
        Organisme.objects.filter(pk=self.organisme.pk).update(exonere_tva=False)
        facture = self.creer(total_tva=Decimal(420), total_ttc=Decimal(2520))
        doc = self.document(facture)
        self.assertIn('TVA (20 %) 420,00 € Total TTC à payer 2 520,00 €', doc)
        self.assertNotIn('Exonération de TVA', doc)

    def test_particulier_contrat_sans_siren_ni_indemnite(self):
        facture = self.creer(type_client='PARTICULIER', client_nom='Léa Martin', client_siren='', financeur='',
                             numero_convention='CTR-2026-0002', dossiers=('', ''))
        doc = self.document(facture)
        self.assertIn('Contrat CTR-2026-0002', doc)
        self.assertNotIn('Bon de commande', doc)
        self.assertNotIn('indemnité forfaitaire', doc)
        self.assertIn('pénalités égales à 3 fois le taux d’intérêt légal.', doc)
        self.assertNotIn('SIREN 987654321', doc)

    def test_numero_date_echeance_d_une_facture_envoyee(self):
        facture = self.creer(numero='FAC-2026-0041', date_envoi=date(2026, 12, 15), delai_paiement='45')
        doc = self.document(facture)
        self.assertIn('N° FAC-2026-0041 Date 15/12/2026 Échéance 29/01/2027', doc)
        self.assertIn('avant le 29/01/2027', doc)
        self.assertEqual(nom_fichier(facture), 'Facture FAC-2026-0041.pdf')
        self.assertEqual(nom_fichier(self.facture), 'Facture brouillon.pdf')
        facture.date_echeance = date(2027, 2, 1)
        self.assertEqual(echeance(facture), date(2027, 2, 1))
        facture.date_echeance, facture.delai_paiement = None, 'RECEPTION'
        self.assertEqual(echeance(facture), date(2026, 12, 15))

    def test_bon_de_commande_groupe_sans_doublon(self):
        self.assertIn('Bon de commande : DOS-7', self.document(self.creer(dossiers=('DOS-7', 'DOS-7'))))

    def test_parties_vides_absentes(self):
        Organisme.objects.filter(pk=self.organisme.pk).update(
            numero_declaration_activite='', rcs='', forme_juridique='', capital_social='', tva_intracommunautaire='',
            iban='', bic='', penalites_retard='')
        doc = self.document(self.creer(numero_convention='', dossiers=('', ''), financeur=''))
        self.assertNotIn('NDA', doc)
        self.assertNotIn('RCS', doc)
        self.assertNotIn('IBAN', doc)
        self.assertIn('RÉFÉRENCES —', doc.upper())
        self.assertIn('Cap Compétences · SIRET 12345678900012', doc)
        self.assertIn('pénalités égales à 3 fois le taux d’intérêt légal', doc)
        Organisme.objects.filter(pk=self.organisme.pk).update(capital_social='5 000')
        self.assertIn('Cap Compétences · au capital de 5 000 €', self.document())

    def test_distanciel_sans_lieu_et_mixte(self):
        Session.objects.filter(pk=self.session.pk).update(modalite='DISTANCIEL')
        self.facture.session.refresh_from_db()
        self.assertIn('· à distance', self.document())
        self.assertNotIn('à distance, Lyon', self.document())
        Session.objects.filter(pk=self.session.pk).update(modalite='MIXTE')
        self.facture.session.refresh_from_db()
        self.assertIn('· mixte, Lyon', self.document())

    def test_texte_echappe(self):
        facture = self.creer(client_nom='<script>alert(1)</script>')
        self.assertNotIn('<script>', html_facture(facture))
        self.assertIn('&lt;script&gt;', html_facture(facture))

    def test_tampon_acquittee_seulement_si_soldee(self):
        facture = self.creer(statut='ENVOYEE', numero='FAC-2026-0042')
        Paiement.objects.create(facture=facture, montant=Decimal(1000), date=date(2026, 12, 20), moyen='VIREMENT')
        self.assertNotIn('ACQUITTÉE', self.document(facture))
        Paiement.objects.create(facture=facture, montant=Decimal(1100), date=date(2026, 12, 22), moyen='CHEQUE')
        self.assertIn('ACQUITTÉE le 22/12/2026 · chèque', self.document(facture))

    def test_pdf_fige_inchange_apres_modification_des_parametres(self):
        facture = self.creer(statut='ENVOYEE', numero='FAC-2026-0043')
        self.assertTrue(contenu_pdf(facture).startswith(b'%PDF'))  # brouillon : généré à la demande
        fige = figer_pdf(facture)
        Organisme.objects.filter(pk=self.organisme.pk).update(iban='DE89370400440532013000', raison_sociale='Autre nom')
        relue = Facture.objects.get(pk=facture.pk)
        self.assertEqual(contenu_pdf(relue), bytes(fige))
        reponse = self.client.get(f'/factures/{facture.pk}/pdf/')
        self.assertEqual(b''.join(reponse.streaming_content) if reponse.streaming else reponse.content, bytes(fige))

    # ---- API ----

    def test_lecture_de_la_facture_avec_apercu(self):
        reponse = self.client.get(f'/factures/{self.facture.pk}/')
        self.assertEqual(reponse.status_code, 200)
        d = reponse.json()
        self.assertEqual((d['id'], d['numero'], d['etat'], d['statut'], d['client_nom'], d['montant_ttc'], d['total_tva']),
                         (self.facture.pk, None, 'CREEE', 'CREEE', 'Atelier Durand SARL', '2100.00', '0.00'))
        self.assertEqual(d['lignes'][0], {'apprenant': 'Léa Martin', 'heures_prevues': '21.00', 'heures_realisees': '17.50',
                                          'numero_dossier_opco': 'DOS-1', 'montant_ht': '1050.00'})
        self.assertTrue(d['apercu_html'].startswith('<!doctype html>'))
        self.assertIn('FACTURE', d['apercu_html'])

    def test_telechargement_du_pdf(self):
        reponse = self.client.get(f'/factures/{self.facture.pk}/pdf/')
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual(reponse['Content-Type'], 'application/pdf')
        self.assertIn('attachment', reponse['Content-Disposition'])
        self.assertIn('Facture brouillon.pdf', reponse['Content-Disposition'])
        self.assertEqual(reponse['Cache-Control'], 'no-store')
        self.assertTrue(reponse.content.startswith(b'%PDF'))

    def test_facture_d_un_autre_organisme(self):
        connecter(self.client, email='lea@autre-centre.fr')
        for adresse in (f'/factures/{self.facture.pk}/', f'/factures/{self.facture.pk}/pdf/'):
            reponse = self.client.get(adresse)
            self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'FACTURE_INTROUVABLE'))

    def test_non_connecte(self):
        self.client.logout()
        self.assertEqual(self.client.get(f'/factures/{self.facture.pk}/').status_code, 401)

    def test_echeance_d_un_brouillon_calculee_depuis_aujourd_hui(self):
        self.assertEqual(echeance(self.facture), timezone.localdate() + timedelta(days=30))
