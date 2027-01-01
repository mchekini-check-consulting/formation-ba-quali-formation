"""SCRUM-291 « Facturer un particulier financé par France Travail ou le CPF » : financement dans
POST /sessions/<id>/factures/, structure France Travail gardée, dépôt sur Chorus Pro et déclaration sur EDOF
(GET / POST /factures/<id>/depot/, états de présence), e-mail refusé, mentions du PDF."""

import re
from datetime import date
from decimal import Decimal
from html import unescape
from unittest import mock

from django.core import mail
from django.test import TestCase, override_settings
from django.utils import timezone

from quali_formation.depot_portail import html_presences
from quali_formation.envoi_facture import _adresse
from quali_formation.facture_pdf import html_facture
from quali_formation.models import (
    Apprenant,
    Avoir,
    DocumentGenere,
    EnvoiElement,
    Facture,
    Formation,
    Organisme,
    Session,
    StructureFranceTravail,
)
from quali_formation.test_facturation_creation import heures_simulees
from quali_formation.tests import connecter

BOITE = {'default': {'BACKEND': 'django.core.mail.backends.locmem.EmailBackend'}}
STRUCTURE = {'raison_sociale': 'France Travail DR Auvergne-Rhône-Alpes', 'siret': '130 005 481 19820'}


def texte(html):
    return re.sub(r'\s+', ' ', unescape(re.sub(r'<[^>]+>', ' ', html))).strip()


def annee():
    """Année des numéros FAC-AAAA-NNNN et AV-AAAA-NNNN : celle du jour, pour que les tests ne dépendent pas de l'année."""
    return timezone.localdate().year


@override_settings(MAILERS=BOITE, ENVOI_EMAILS_ACTIF=True)
@mock.patch('quali_formation.facturation.heures_de_la_session', heures_simulees)
class FranceTravailCpfTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        Organisme.objects.filter(pk=self.compte.organisme_id).update(
            raison_sociale='Cap Compétences', email_envoi='contact@cap.fr', iban='FR7630006000011234567890189',
            bic='BNPAFRPP', rcs='Lyon 123 456 789')
        self.organisme = Organisme.objects.get(pk=self.compte.organisme_id)
        formation = Formation.objects.create(reference='F-1', intitule='DevOps', proprietaire=self.compte,
                                             valeurs={'tarif': '1 050', 'unite': 'Par apprenant', 'taxe': 'HT'})
        # Session passée : ses demi-journées, jamais lancées, sont « non émargées » (émargement clôturé)
        self.session = Session.objects.create(formation=formation, date_debut=date(2026, 12, 7), date_fin=date(2026, 12, 8),
                                              duree_heures=Decimal(14))
        self.nadia = Apprenant.objects.create(prenom='Nadia', nom='Haddad', email='nadia@exemple.fr', organisme=self.organisme)
        self.session.apprenants.set([self.nadia])

    def corps(self, financement, **valeurs):
        return {'client': {'type': 'PARTICULIER', 'id': self.nadia.pk}, 'financement': financement, 'date_debut': '2026-12-07',
                'date_fin': '2026-12-08', 'duree_prevue_heures': '14', 'prix_unitaire_ht': '1050', 'numero_convention': '',
                'delai_paiement': '30', 'adresse': {'adresse': '', 'code_postal': '', 'ville': ''},
                'lignes': [{'apprenant': self.nadia.pk, 'heures_realisees': '12.5', 'montant_ht': '1050'}], **valeurs}

    def creer(self, financement, **valeurs):
        return self.client.post(f'/sessions/{self.session.pk}/factures/', self.corps(financement, **valeurs),
                                content_type='application/json')

    def france_travail(self):
        reponse = self.creer('FRANCE_TRAVAIL', structure=STRUCTURE, numero_engagement='41C12G33456789')
        self.assertEqual(reponse.status_code, 201)
        return Facture.objects.get(pk=reponse.json()['id'])

    def cpf(self):
        reponse = self.creer('CPF', numero_dossier_cpf='7 0123 4567 8901')
        self.assertEqual(reponse.status_code, 201)
        return Facture.objects.get(pk=reponse.json()['id'])

    def deposer(self, facture, **corps):
        return self.client.post(f'/factures/{facture.pk}/depot/', corps, content_type='application/json')

    def erreurs(self, reponse):
        self.assertEqual(reponse.status_code, 400)
        return {e['champ']: e['message'] for e in reponse.json()['erreurs']}

    # ---- Création ----

    def test_creation_france_travail_structure_gardee(self):
        preparation = self.client.get(f'/sessions/{self.session.pk}/factures/preparation/').json()
        self.assertEqual(preparation['clients'][0]['structure_france_travail'], {'raison_sociale': '', 'siret': ''})
        facture = self.france_travail()  # l'adresse de l'apprenant n'est pas demandée
        self.assertEqual((facture.type_client, facture.client_nom, facture.client_adresse, facture.client_siren),
                         ('FRANCE_TRAVAIL', 'France Travail DR Auvergne-Rhône-Alpes', 'Dépôt via Chorus Pro', '130005481'))
        self.assertEqual((facture.apprenant, facture.numero_engagement), (self.nadia, '41C12G33456789'))
        self.assertEqual((StructureFranceTravail.objects.get().siret, StructureFranceTravail.objects.count()), ('13000548119820', 1))
        facture.delete()
        preparation = self.client.get(f'/sessions/{self.session.pk}/factures/preparation/').json()
        self.assertEqual(preparation['clients'][0]['structure_france_travail'],
                         {'raison_sociale': 'France Travail DR Auvergne-Rhône-Alpes', 'siret': '13000548119820'})

    def test_france_travail_engagement_trop_court_ou_structure_incomplete(self):
        erreurs = self.erreurs(self.creer('FRANCE_TRAVAIL', structure={**STRUCTURE, 'siret': '123'},
                                          numero_engagement='41C 12G 33'))
        self.assertEqual(erreurs, {'structure': 'Complétez la structure France Travail et son SIRET.',
                                   'numero_engagement': 'Le n° de convention France Travail doit faire au moins 12 caractères.'})
        self.assertFalse(Facture.objects.exists())

    def test_cpf_sans_numero_de_dossier_puis_avec(self):
        self.assertEqual(self.erreurs(self.creer('CPF')), {'numero_dossier_cpf': 'Indiquez le n° de dossier CPF.'})
        facture = self.cpf()
        self.assertEqual((facture.type_client, facture.client_nom, facture.numero_dossier_cpf),
                         ('CPF', 'Caisse des Dépôts (Mon Compte Formation)', '7 0123 4567 8901'))

    def test_paiement_personnel_inchange(self):
        self.assertIn('adresse', self.erreurs(self.creer('PERSONNEL')))
        self.assertIn('financement', self.erreurs(self.creer('AUTRE')))
        adresse = {'adresse': '3 place Bellecour', 'code_postal': '69002', 'ville': 'Lyon'}
        reponse = self.creer('PERSONNEL', adresse=adresse)
        self.assertEqual(reponse.status_code, 201)
        facture = Facture.objects.get()
        self.assertEqual((facture.type_client, facture.client_nom, facture.numero_engagement), ('PARTICULIER', 'Nadia Haddad', ''))

    def test_brouillon_repris_et_modifie(self):
        facture = self.france_travail()
        brouillon = self.client.get(f'/sessions/{self.session.pk}/factures/preparation/?facture={facture.pk}').json()['brouillon']
        self.assertEqual((brouillon['client'], brouillon['financement'], brouillon['numero_engagement']),
                         ({'type': 'PARTICULIER', 'id': self.nadia.pk}, 'FRANCE_TRAVAIL', '41C12G33456789'))
        self.assertEqual(brouillon['structure'], {'raison_sociale': STRUCTURE['raison_sociale'], 'siret': '13000548119820'})
        reponse = self.client.put(f'/factures/{facture.pk}/', self.corps('CPF', numero_dossier_cpf='CPF-1'),
                                  content_type='application/json')
        self.assertEqual(reponse.status_code, 200)
        facture.refresh_from_db()
        self.assertEqual((facture.type_client, facture.numero_engagement, facture.numero_dossier_cpf), ('CPF', '', 'CPF-1'))

    # ---- Dépôt et déclaration ----

    def test_pieces_chorus_pro(self):
        facture = self.france_travail()
        d = self.client.get(f'/factures/{facture.pk}/depot/').json()
        self.assertEqual((d['mode'], d['portail_url'], d['numero_engagement'], d['blocages']),
                         ('CHORUS_PRO', 'https://chorus-pro.gouv.fr', '41C12G33456789', []))
        self.assertEqual(d['structure'], {'raison_sociale': STRUCTURE['raison_sociale'], 'siret': '13000548119820'})
        self.assertEqual(d['pieces'], [
            {'nom': f'Facture FAC-{annee()}-0001.pdf', 'url': f'/factures/{facture.pk}/pdf/'},
            {'nom': 'États de présence signés par l’apprenant.pdf', 'url': f'/factures/{facture.pk}/depot/presences/'},
            {'nom': 'Bilan de fin de formation.pdf', 'url': None}])  # pas encore généré : « non disponible »
        bilan = DocumentGenere.objects.create(session=self.session, type='ATTESTATION', source='GENERIQUE', apprenant=self.nadia,
                                              destinataire='Nadia Haddad', contenu='<p>x</p>', fichier=b'%PDF',
                                              date_generation=timezone.now())
        d = self.client.get(f'/factures/{facture.pk}/depot/').json()
        self.assertEqual(d['pieces'][2]['url'], f'/sessions/{self.session.pk}/documents/{bilan.pk}/pdf')
        presences = self.client.get(f'/factures/{facture.pk}/depot/presences/')
        self.assertEqual(presences.status_code, 200)
        self.assertTrue(presences.content.startswith(b'%PDF'))
        contenu = texte(html_presences(facture, self.nadia))
        self.assertIn('États de présence Nadia Haddad · formation « DevOps » du 07/12/2026 au 08/12/2026', contenu)
        self.assertIn('07/12/2026 Matin Non émargée 0 h 00', contenu)
        self.assertIn('Total : 0 h 00 suivies sur 14 h 00 prévues.', contenu)

    def test_pieces_edof(self):
        facture = self.cpf()
        d = self.client.get(f'/factures/{facture.pk}/depot/').json()
        self.assertEqual((d['mode'], d['portail_url'], d['numero_dossier_cpf'], d['heures_realisees'], d['duree_prevue_heures']),
                         ('EDOF', 'https://www.of.moncompteformation.gouv.fr', '7 0123 4567 8901', '12.50', '14.00'))
        self.assertEqual(d['pieces'], [{'nom': 'Certificat de réalisation · Nadia Haddad.pdf',
                                        'url': f'/factures/{facture.pk}/depot/certificats/{self.nadia.pk}/'}])
        self.assertEqual(self.client.get(f'/factures/{facture.pk}/depot/presences/').status_code, 409)

    def test_depot_chorus_pro_et_declaration_edof(self):
        facture = self.france_travail()
        reponse = self.deposer(facture, numero_depot='2026-FT-0045812')
        self.assertEqual((reponse.status_code, reponse.json()['numero']), (200, f'FAC-{annee()}-0001'))
        facture.refresh_from_db()
        self.assertEqual((facture.statut, facture.mode_envoi, facture.numero_depot), ('ENVOYEE', 'CHORUS_PRO', '2026-FT-0045812'))
        cpf = Facture.objects.create(organisme=self.organisme, session=self.session, type_client='CPF', apprenant=self.nadia,
                                     client_nom='Caisse des Dépôts (Mon Compte Formation)', total_ht=Decimal(10),
                                     total_ttc=Decimal(10), delai_paiement='30')
        self.assertEqual(self.deposer(cpf).status_code, 200)
        self.assertEqual(list(EnvoiElement.objects.order_by('id').values_list('nom', flat=True)),
                         [f'Facture FAC-{annee()}-0001 déposée sur Chorus Pro', f'Réalisation déclarée sur EDOF · facture FAC-{annee()}-0002'])
        self.assertEqual(mail.outbox, [])  # aucun e-mail
        onglet = self.client.get(f'/sessions/{self.session.pk}/facturation/').json()['factures']
        self.assertEqual({(f['mode_envoi'], f['date_envoi']) for f in onglet},
                         {('CHORUS_PRO', str(timezone.localdate())), ('EDOF', str(timezone.localdate()))})

    def test_depot_bloque_si_l_emargement_n_est_pas_cloture(self):
        facture = self.france_travail()
        with mock.patch('quali_formation.facturation.toutes_terminees', return_value=False):
            self.assertEqual(self.client.get(f'/factures/{facture.pk}/depot/').json()['blocages'], ['EMARGEMENT'])
            self.assertEqual(self.deposer(facture).status_code, 400)
        facture.refresh_from_db()
        self.assertEqual(facture.statut, 'CREEE')

    def test_envoi_et_relance_par_e_mail_refuses(self):
        facture = self.france_travail()
        for reponse in (self.client.get(f'/factures/{facture.pk}/envoi/'),
                        self.client.post(f'/factures/{facture.pk}/envoyer/', {'a': 'x@y.fr'}, content_type='application/json')):
            self.assertEqual((reponse.status_code, reponse.json()['detail']), (409, 'Cette facture se dépose sur Chorus Pro.'))
        facture.delete()
        cpf = self.cpf()
        self.assertEqual(self.client.get(f'/factures/{cpf.pk}/envoi/').json()['detail'], 'Cette facture se déclare sur EDOF.')
        self.deposer(cpf)
        Facture.objects.filter(pk=cpf.pk).update(date_echeance=date(2026, 12, 1))
        relance = self.client.post(f'/factures/{cpf.pk}/relancer/', {}, content_type='application/json')
        self.assertEqual((relance.status_code, relance.json()['detail']), (409, 'Cette facture se déclare sur EDOF.'))

    def test_avoir_sans_e_mail(self):
        facture = self.france_travail()
        self.deposer(facture)
        reponse = self.client.post(f'/factures/{facture.pk}/avoir/', {'motif': 'ERREUR'}, content_type='application/json')
        self.assertEqual(reponse.status_code, 201)
        self.assertEqual((Avoir.objects.count(), mail.outbox), (1, []))
        self.assertEqual(_adresse(facture), '')  # jamais l'e-mail de l'apprenant

    # ---- PDF ----

    def test_mentions_du_pdf(self):
        france_travail = texte(html_facture(self.france_travail()))
        self.assertIn('N° d’engagement 41C12G33456789', france_travail)
        self.assertNotIn('indemnité forfaitaire', france_travail)
        Facture.objects.all().delete()
        cpf = texte(html_facture(self.cpf()))
        self.assertIn('Dossier CPF 7 0123 4567 8901', cpf)
        self.assertNotIn('indemnité forfaitaire', cpf)
