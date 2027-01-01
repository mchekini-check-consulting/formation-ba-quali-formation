"""SCRUM-301 « Facturer l'OPCO directement (subrogation) et le reste à charge » : POST /sessions/<id>/factures/ avec
`qui_paie` OPCO, coordonnées de l'OPCO gardées, e-mail, dépôt sur le portail (GET / POST /factures/<id>/depot/), PDF,
avoirs liés, brouillons liés."""

import re
from datetime import date
from decimal import Decimal
from html import unescape
from unittest import mock

from django.core import mail
from django.test import TestCase, override_settings
from django.utils import timezone

from quali_formation.facture_pdf import html_facture
from quali_formation.models import (
    Apprenant,
    Avoir,
    CoordonneesOpco,
    DossierOpco,
    Entreprise,
    EnvoiDestinataire,
    Facture,
    Formation,
    Organisme,
    Paiement,
    Session,
)
from quali_formation.test_facturation_creation import heures_simulees
from quali_formation.tests import connecter

BOITE = {'default': {'BACKEND': 'django.core.mail.backends.locmem.EmailBackend'}}
OPCO = {'raison_sociale': 'OPCO Santé', 'adresse': '31 rue Anatole France, 92300 Levallois', 'siret': '851 296 632 00015',
        'email': 'factures@opco-sante.fr'}


def texte(html):
    return re.sub(r'\s+', ' ', unescape(re.sub(r'<[^>]+>', ' ', html))).strip()


def annee():
    """Année des numéros FAC-AAAA-NNNN et AV-AAAA-NNNN : celle du jour, pour que les tests ne dépendent pas de l'année."""
    return timezone.localdate().year


@override_settings(MAILERS=BOITE, ENVOI_EMAILS_ACTIF=True)
@mock.patch('quali_formation.facturation.heures_de_la_session', heures_simulees)
class SubrogationTests(TestCase):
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
        self.durand = Entreprise.objects.create(raison_sociale='Atelier Durand SARL', siret='12345678900012',
                                                organisme=self.organisme, email='compta@durand.fr')
        self.lea = self.apprenant('Léa', 'Martin')
        self.paul = self.apprenant('Paul', 'Durand')
        self.session.apprenants.set([self.lea, self.paul])

    def apprenant(self, prenom, nom):
        return Apprenant.objects.create(prenom=prenom, nom=nom, email=f'{prenom}@exemple.fr', organisme=self.organisme,
                                        entreprise_cliente=self.durand)

    def corps(self, lea='1050', paul='1050', **valeurs):
        return {'client': {'type': 'ENTREPRISE', 'id': self.durand.pk}, 'qui_paie': 'OPCO', 'financeur': 'OPCO Santé',
                'opco': OPCO, 'date_debut': '2026-12-07', 'date_fin': '2026-12-08', 'duree_prevue_heures': '14',
                'prix_unitaire_ht': '1050', 'numero_convention': 'CONV-1', 'delai_paiement': '30',
                'lignes': [{'apprenant': self.lea.pk, 'heures_realisees': '14', 'montant_ht': '1050',
                            'numero_dossier_opco': 'DOS-1', 'montant_pris_en_charge': lea},
                           {'apprenant': self.paul.pk, 'heures_realisees': '14', 'montant_ht': '1050',
                            'numero_dossier_opco': 'DOS-2', 'montant_pris_en_charge': paul}], **valeurs}

    def creer(self, **valeurs):
        return self.client.post(f'/sessions/{self.session.pk}/factures/', self.corps(**valeurs), content_type='application/json')

    def deux_factures(self):
        reponse = self.creer(lea='800')
        self.assertEqual(reponse.status_code, 201)
        opco, reste = (Facture.objects.get(pk=f['id']) for f in reponse.json()['factures'])
        return opco, reste

    def deposer(self, facture, **corps):
        return self.client.post(f'/factures/{facture.pk}/depot/', corps, content_type='application/json')

    # ---- Création ----

    def test_tout_pris_en_charge_une_seule_facture_a_l_opco(self):
        reponse = self.creer()
        self.assertEqual(reponse.status_code, 201)
        self.assertEqual(len(reponse.json()['factures']), 1)
        facture = Facture.objects.get()
        self.assertEqual((facture.type_client, facture.client_nom, facture.client_siren, facture.subrogation),
                         ('OPCO', 'OPCO Santé', '851296632', True))
        self.assertEqual((facture.pour_le_compte_de, facture.entreprise, facture.facture_liee), (self.durand, None, None))
        self.assertEqual((facture.total_ht, facture.total_tva, facture.total_ttc), (Decimal(2100), Decimal(0), Decimal(2100)))  # centre exonéré
        self.assertEqual(reponse.json()['pour_le_compte_de'], 'Atelier Durand SARL')
        self.assertEqual(DossierOpco.objects.get(apprenant=self.lea).numero, 'DOS-1')
        self.durand.refresh_from_db()
        self.assertEqual(self.durand.opco, 'OPCO Santé')

    def test_800_sur_1050_deux_factures_liees(self):
        opco, reste = self.deux_factures()
        self.assertEqual((opco.total_ht, reste.total_ht), (Decimal(1850), Decimal(250)))
        self.assertEqual((opco.facture_liee, reste.facture_liee), (reste, opco))
        self.assertEqual((reste.type_client, reste.entreprise, reste.reste_a_charge, reste.client_siren),
                         ('ENTREPRISE', self.durand, True, '123456789'))
        ligne_opco = opco.lignes.get(apprenant=self.lea)
        self.assertEqual((ligne_opco.montant_ht, ligne_opco.montant_total_ht), (Decimal(800), Decimal(1050)))
        self.assertEqual([(ligne.apprenant, ligne.montant_ht) for ligne in reste.lignes.all()], [(self.lea, Decimal(250))])
        # Les deux factures comptent normalement dans l'onglet ; plus personne n'est à facturer
        onglet = self.client.get(f'/sessions/{self.session.pk}/facturation/').json()
        self.assertEqual(onglet['a_facturer']['nombre_apprenants'], 0)
        lignes = {f['id']: f for f in onglet['factures']}
        self.assertEqual(lignes[reste.pk]['facture_liee'], {'id': opco.pk, 'numero': None, 'client_nom': 'OPCO Santé',
                                                             'etat': 'CREEE'})
        self.assertTrue(lignes[reste.pk]['reste_a_charge'])
        self.assertTrue(lignes[opco.pk]['subrogation'])

    def test_montant_pris_en_charge_trop_eleve(self):
        reponse = self.creer(lea='1200')
        self.assertEqual(reponse.status_code, 400)
        erreur = reponse.json()['erreurs'][0]
        self.assertEqual((erreur['champ'], erreur['message']),
                         (f'lignes.{self.lea.pk}.montant_pris_en_charge', 'Le montant pris en charge ne peut pas dépasser 1 050,00 €.'))
        self.assertEqual(self.creer(lea='-5').status_code, 400)
        self.assertFalse(Facture.objects.exists())

    def test_coordonnees_de_l_opco_manquantes_ou_invalides(self):
        reponse = self.creer(opco={'raison_sociale': 'OPCO Santé', 'adresse': '', 'siret': '', 'email': ''})
        self.assertEqual(reponse.status_code, 400)
        self.assertEqual({e['champ'] for e in reponse.json()['erreurs']}, {'opco.adresse', 'opco.siret'})
        self.assertEqual(reponse.json()['erreurs'][0]['message'], 'Complétez les coordonnées de l’OPCO.')
        champs = {e['champ'] for e in self.creer(opco={**OPCO, 'siret': '123', 'email': 'pas-un-email'}, financeur='').json()['erreurs']}
        self.assertEqual(champs, {'opco.siret', 'opco.email', 'financeur'})
        lignes = self.corps()['lignes']
        lignes[0]['numero_dossier_opco'] = ''
        self.assertEqual(self.creer(lignes=lignes).json()['erreurs'][0]['champ'], f'lignes.{self.lea.pk}.numero_dossier_opco')
        self.assertFalse(Facture.objects.exists())

    def test_montant_du_salarie_invalide_une_seule_erreur(self):
        lignes = self.corps()['lignes']
        lignes[0]['montant_ht'] = 'abc'
        champs = [e['champ'] for e in self.creer(lignes=lignes).json()['erreurs']]
        self.assertEqual(champs, [f'lignes.{self.lea.pk}.montant_ht'])  # pas d'erreur en plus sur la part de l'OPCO

    def test_un_particulier_ne_peut_pas_etre_en_subrogation(self):
        seul = Apprenant.objects.create(prenom='Nina', nom='Roux', email='nina@exemple.fr', organisme=self.organisme)
        self.session.apprenants.add(seul)
        reponse = self.creer(client={'type': 'PARTICULIER', 'id': seul.pk})
        self.assertIn('qui_paie', {e['champ'] for e in reponse.json()['erreurs']})

    def test_coordonnees_gardees_et_relues(self):
        preparation = self.client.get(f'/sessions/{self.session.pk}/factures/preparation/').json()
        self.assertEqual(preparation['clients'][0]['coordonnees_opco'],
                         {'raison_sociale': '', 'adresse': '', 'siret': '', 'email': ''})
        self.durand.opco = 'OPCO Santé'
        self.durand.save()
        preparation = self.client.get(f'/sessions/{self.session.pk}/factures/preparation/').json()
        self.assertEqual(preparation['clients'][0]['coordonnees_opco']['raison_sociale'], 'OPCO Santé')
        self.creer(lignes=self.corps()['lignes'][:1])
        self.creer(lignes=self.corps()['lignes'][1:], opco={**OPCO, 'adresse': '1 place Neuve, 75001 Paris'})
        self.assertEqual(CoordonneesOpco.objects.count(), 1)  # mises à jour, jamais en double
        coordonnees = self.client.get(f'/sessions/{self.session.pk}/factures/preparation/').json()
        self.assertEqual(CoordonneesOpco.objects.get().adresse, '1 place Neuve, 75001 Paris')
        self.assertEqual(CoordonneesOpco.objects.get().siret, '85129663200015')
        self.assertEqual(coordonnees['clients'], [])  # tout est facturé

    # ---- Envoi par e-mail ----

    def test_e_mail_a_l_opco_et_reste_a_charge(self):
        opco, reste = self.deux_factures()
        envoi = self.client.get(f'/factures/{opco.pk}/envoi/').json()
        self.assertEqual(envoi['a'], 'factures@opco-sante.fr')
        self.assertIn('Facture établie pour le compte de Atelier Durand SARL (subrogation de paiement). Les certificats de '
                      'réalisation et les feuilles d’émargement sont joints.', envoi['message'])
        message = self.client.get(f'/factures/{reste.pk}/envoi/').json()['message']
        self.assertIn('Cette facture correspond au reste à charge, après la prise en charge de OPCO Santé.', message)
        corps = {'a': envoi['a'], 'objet': envoi['objet'], 'message': envoi['message'], 'certificats': [], 'feuilles': False}
        self.assertEqual(self.client.post(f'/factures/{opco.pk}/envoyer/', corps, content_type='application/json').status_code, 200)
        self.assertEqual(mail.outbox[0].to, ['factures@opco-sante.fr'])
        destinataire = EnvoiDestinataire.objects.get()
        self.assertEqual((destinataire.categorie, destinataire.entreprise), ('ENTREPRISE', self.durand))

    # ---- Dépôt sur le portail ----

    def test_depot_sur_le_portail(self):
        opco, _ = self.deux_factures()
        d = self.client.get(f'/factures/{opco.pk}/depot/').json()
        self.assertEqual((d['opco'], d['pour_le_compte_de'], d['numero_prevu'], d['blocages']),
                         ('OPCO Santé', 'Atelier Durand SARL', f'FAC-{annee()}-0001', []))
        self.assertEqual(d['salaries'], [{'nom': 'Léa Martin', 'dossier': 'DOS-1'}, {'nom': 'Paul Durand', 'dossier': 'DOS-2'}])
        self.assertEqual(d['pieces'][:2], [
            {'nom': f'Facture FAC-{annee()}-0001.pdf', 'url': f'/factures/{opco.pk}/pdf/'},
            {'nom': 'Certificat de réalisation · Léa Martin.pdf', 'url': f'/factures/{opco.pk}/depot/certificats/{self.lea.pk}/'}])
        with mock.patch('quali_formation.depot_portail.document_session_service.certificat', return_value=b'%PDF certificat'):
            certificat = self.client.get(f'/factures/{opco.pk}/depot/certificats/{self.lea.pk}/')
            self.assertEqual((certificat.status_code, certificat.content), (200, b'%PDF certificat'))
            autre = self.client.get(f'/factures/{opco.pk}/depot/certificats/999999/')
            self.assertEqual(autre.status_code, 404)
        reponse = self.deposer(opco, numero_depot='  OS-DEP-2026-1187 ')
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual((reponse.json()['numero'], reponse.json()['numero_depot']), (f'FAC-{annee()}-0001', 'OS-DEP-2026-1187'))
        opco.refresh_from_db()
        self.assertEqual((opco.statut, opco.mode_envoi, opco.numero_depot), ('ENVOYEE', 'DEPOT_PORTAIL', 'OS-DEP-2026-1187'))
        self.assertIsNotNone(opco.fichier_pdf)
        self.assertEqual(mail.outbox, [])  # aucun e-mail ne part
        self.assertEqual(self.client.get(f'/sessions/{self.session.pk}/envois/').status_code, 200)
        self.assertEqual(self.deposer(opco).status_code, 409)

    def test_le_reste_a_charge_ne_se_depose_pas(self):
        _, reste = self.deux_factures()
        self.assertEqual(self.client.get(f'/factures/{reste.pk}/depot/').status_code, 409)
        self.assertEqual(self.deposer(reste).status_code, 409)

    def test_depot_bloque_par_les_parametres(self):
        opco, _ = self.deux_factures()
        Organisme.objects.filter(pk=self.organisme.pk).update(iban='')
        reponse = self.deposer(opco)
        self.assertEqual(reponse.status_code, 400)
        opco.refresh_from_db()
        self.assertEqual(opco.statut, 'CREEE')

    # ---- PDF ----

    def test_mentions_du_pdf(self):
        opco, reste = self.deux_factures()
        self.assertIn('Facture établie pour le compte de Atelier Durand SARL – subrogation de paiement', texte(html_facture(opco)))
        self.assertIn('Reste à charge après prise en charge de OPCO Santé (facture liée)', texte(html_facture(reste)))
        self.deposer(opco)
        reste.refresh_from_db()
        self.assertIn(f'(facture FAC-{annee()}-0001)', texte(html_facture(reste)))

    # ---- Avoirs ----

    def envoyer_les_deux(self):
        opco, reste = self.deux_factures()
        self.deposer(opco)
        envoi = self.client.get(f'/factures/{reste.pk}/envoi/').json()
        corps = {'a': envoi['a'], 'objet': envoi['objet'], 'message': envoi['message'], 'certificats': [], 'feuilles': False}
        self.assertEqual(self.client.post(f'/factures/{reste.pk}/envoyer/', corps, content_type='application/json').status_code, 200)
        mail.outbox.clear()
        return opco, reste

    def test_avoir_sans_annuler_la_facture_liee(self):
        opco, reste = self.envoyer_les_deux()
        reponse = self.client.post(f'/factures/{reste.pk}/avoir/', {'motif': 'ERREUR'}, content_type='application/json')
        self.assertEqual(reponse.status_code, 201)
        self.assertEqual(len(reponse.json()['avoirs']), 1)
        opco.refresh_from_db()
        self.assertEqual(opco.statut, 'ENVOYEE')
        self.assertEqual(mail.outbox[0].to, ['compta@durand.fr'])

    def test_avoir_qui_annule_aussi_la_facture_liee(self):
        opco, _ = self.envoyer_les_deux()
        reponse = self.client.post(f'/factures/{opco.pk}/avoir/', {'motif': 'ERREUR', 'annuler_liee': True},
                                   content_type='application/json')
        self.assertEqual(reponse.status_code, 201)
        self.assertEqual([a['numero'] for a in reponse.json()['avoirs']], [f'AV-{annee()}-0001', f'AV-{annee()}-0002'])
        self.assertEqual(set(Facture.objects.values_list('statut', flat=True)), {'ANNULEE'})
        self.assertEqual(sorted(m.to[0] for m in mail.outbox), ['compta@durand.fr', 'factures@opco-sante.fr'])

    def test_avoir_ne_touche_pas_une_facture_liee_payee_et_supprime_un_brouillon_lie(self):
        opco, reste = self.envoyer_les_deux()
        Paiement.objects.create(facture=reste, montant=Decimal(100), date=date(2026, 12, 20), moyen='VIREMENT')
        self.client.post(f'/factures/{opco.pk}/avoir/', {'motif': 'ERREUR', 'annuler_liee': True}, content_type='application/json')
        reste.refresh_from_db()
        self.assertEqual((reste.statut, Avoir.objects.count()), ('ENVOYEE', 1))
        Facture.objects.all().delete()
        opco, reste = self.deux_factures()
        self.deposer(opco)
        self.client.post(f'/factures/{opco.pk}/avoir/', {'motif': 'ERREUR', 'annuler_liee': True}, content_type='application/json')
        self.assertFalse(Facture.objects.filter(pk=reste.pk).exists())

    # ---- Brouillons liés ----

    def test_modifier_un_brouillon_lie(self):
        opco, reste = self.deux_factures()
        preparation = self.client.get(f'/sessions/{self.session.pk}/factures/preparation/?facture={reste.pk}').json()
        brouillon = preparation['brouillon']
        self.assertEqual((brouillon['qui_paie'], brouillon['opco']['siret'], brouillon['client']['id']),
                         ('OPCO', '85129663200015', self.durand.pk))
        self.assertEqual([(ligne['montant_ht'], ligne['montant_pris_en_charge']) for ligne in brouillon['lignes']],
                         [('1050.00', '800.00'), ('1050.00', '1050.00')])
        self.assertEqual(len(preparation['clients'][0]['salaries']), 2)  # les salariés des deux brouillons sont proposés
        reponse = self.client.put(f'/factures/{reste.pk}/', self.corps(), content_type='application/json')
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual(len(reponse.json()['factures']), 1)  # désormais tout pris en charge
        self.assertFalse(Facture.objects.filter(pk__in=[opco.pk, reste.pk]).exists())
        nouvelle = Facture.objects.get()
        reponse = self.client.put(f'/factures/{nouvelle.pk}/', {**self.corps(), 'qui_paie': 'ENTREPRISE'},
                                  content_type='application/json')
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual(Facture.objects.get().type_client, 'ENTREPRISE')

    def test_supprimer_un_brouillon_lie_et_facture_liee_deja_envoyee(self):
        opco, reste = self.deux_factures()
        self.deposer(opco)
        opco.refresh_from_db()
        for reponse in (self.client.delete(f'/factures/{reste.pk}/'),
                        self.client.put(f'/factures/{reste.pk}/', self.corps(), content_type='application/json'),
                        self.client.get(f'/sessions/{self.session.pk}/factures/preparation/?facture={reste.pk}')):
            self.assertEqual(reponse.status_code, 409)
            self.assertEqual(reponse.json()['detail'],
                             f'Cette facture est liée à FAC-{annee()}-0001, déjà envoyée : annulez-la par un avoir.')
        Facture.objects.all().delete()
        opco, reste = self.deux_factures()
        self.assertEqual(self.client.delete(f'/factures/{opco.pk}/').status_code, 204)
        self.assertFalse(Facture.objects.exists())

    def test_autre_organisme_404(self):
        opco, _ = self.deux_factures()
        connecter(self.client, email='autre@centre.fr')
        self.assertEqual(self.client.get(f'/factures/{opco.pk}/depot/').status_code, 404)
        self.assertEqual(self.deposer(opco).status_code, 404)
        self.assertEqual(self.client.get(f'/factures/{opco.pk}/depot/certificats/{self.lea.pk}/').status_code, 404)
