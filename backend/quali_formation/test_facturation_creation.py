"""SCRUM-288 « Créer une facture » : GET /sessions/<id>/factures/preparation/ et POST /sessions/<id>/factures/."""

from datetime import date, datetime, time
from decimal import Decimal
from unittest import mock

from django.test import TestCase
from django.utils import timezone

from quali_formation.facturation import (
    adresse_entreprise,
    creation_facture_service,
    duree_prevue,
)
from quali_formation.models import (
    Apprenant,
    DocumentGenere,
    DossierOpco,
    Entreprise,
    Facture,
    FeuilleEmargement,
    Formation,
    ModificationFacture,
    Organisme,
    Session,
)
from quali_formation.services import DonneesInvalides
from quali_formation.tests import connecter

# Heures de l'émargement (en minutes) : 21 h prévues, 19 h 30 suivies pour Léa, tout pour les autres
HEURES = {'Léa': (1260, 1170)}


def heures_simulees(session, apprenant, a=None):
    prevues, suivies = HEURES.get(apprenant.prenom, (1260, 1260))
    return {'prevues': prevues, 'suivies': suivies, 'suivies_arrondies': suivies, 'non_emargees': 0, 'feuilles': []}


@mock.patch('quali_formation.facturation.heures_de_la_session', heures_simulees)
class CreationFactureTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        self.organisme = self.compte.organisme
        self.formation = Formation.objects.create(reference='F-1', intitule='Excel', proprietaire=self.compte,
                                                  valeurs={'tarif': '1 050', 'unite': 'Par apprenant', 'taxe': 'HT'})
        self.session = Session.objects.create(formation=self.formation, date_debut=date(2026, 12, 8),
                                              date_fin=date(2026, 12, 10), duree_heures=Decimal(21))
        self.durand = Entreprise.objects.create(raison_sociale='Atelier Durand SARL', siret='12345678900012',
                                                organisme=self.organisme, adresse='3 rue Neuve', code_postal='69003',
                                                ville='Lyon', opco='OPCO Santé')
        self.lea = self.apprenant('Léa', 'Martin', self.durand)
        self.paul = self.apprenant('Paul', 'Durand', self.durand)
        self.zoe = self.apprenant('Zoé', 'Bernard')
        self.session.apprenants.set([self.lea, self.paul, self.zoe])
        DossierOpco.objects.create(session=self.session, apprenant=self.lea, numero='DOS-1')

    def apprenant(self, prenom, nom, entreprise=None):
        return Apprenant.objects.create(prenom=prenom, nom=nom, email=f'{prenom}@exemple.fr', organisme=self.organisme,
                                        entreprise_cliente=entreprise)

    def document(self, type_modele, numero, jour, **client):
        DocumentGenere.objects.create(session=self.session, type=type_modele, source='GENERIQUE', destinataire='x',
                                      numero=numero, contenu='', date_generation=timezone.make_aware(datetime(2026, 12, jour)),
                                      **client)

    def preparer(self):
        reponse = self.client.get(f'/sessions/{self.session.pk}/factures/preparation/')
        self.assertEqual(reponse.status_code, 200)
        return reponse.json()

    def creer(self, **valeurs):
        corps = {'client': {'type': 'ENTREPRISE', 'id': self.durand.pk}, 'date_debut': '2026-12-08',
                 'date_fin': '2026-12-10', 'duree_prevue_heures': '21', 'prix_unitaire_ht': '1050',
                 'numero_convention': 'CONV-2026-0001', 'financeur': 'OPCO Santé', 'delai_paiement': '45',
                 'lignes': [{'apprenant': self.lea.pk, 'heures_realisees': '19.5', 'numero_dossier_opco': 'DOS-1',
                             'montant_ht': '1050'},
                            {'apprenant': self.paul.pk, 'heures_realisees': '21', 'numero_dossier_opco': 'DOS-2',
                             'montant_ht': '1050'}], **valeurs}
        return self.client.post(f'/sessions/{self.session.pk}/factures/', corps, content_type='application/json')

    def erreurs(self, reponse):
        self.assertEqual(reponse.status_code, 400)
        self.assertEqual(Facture.objects.count(), 0)
        return {e['champ']: e['message'] for e in reponse.json()['erreurs']}

    # ---- Préparation ----

    def test_preparation_clients_heures_dossier_convention_contrat(self):
        self.document('CONVENTION', 'CONV-2026-0001', 5, entreprise=self.durand)
        self.document('CONVENTION', 'CONV-2026-0004', 9, entreprise=self.durand)
        self.document('CONTRAT', 'CTR-2026-0002', 6, apprenant=self.zoe)
        d = self.preparer()
        self.assertEqual(d['session'], {'date_debut': '2026-12-08', 'date_fin': '2026-12-10',
                                        'duree_prevue_heures': '21.00', 'prix_par_apprenant': '1050.00'})
        self.assertEqual((d['delai_paiement'], d['exonere_tva'], len(d['opcos'])), ('30', True, 11))
        entreprise, particulier = d['clients']
        self.assertEqual({k: entreprise[k] for k in ('type', 'id', 'nom', 'adresse', 'siren', 'financeur', 'numero_convention')},
                         {'type': 'ENTREPRISE', 'id': self.durand.pk, 'nom': 'Atelier Durand SARL',
                          'adresse': '3 rue Neuve, 69003 Lyon', 'siren': '123456789', 'financeur': 'OPCO Santé',
                          'numero_convention': 'CONV-2026-0004'})
        self.assertEqual([(s['nom'], s['heures_prevues'], s['heures_realisees'], s['numero_dossier_opco'])
                          for s in entreprise['salaries']],
                         [('Paul Durand', '21.00', '21.00', ''), ('Léa Martin', '21.00', '19.50', 'DOS-1')])
        self.assertEqual((particulier['type'], particulier['nom'], particulier['numero_convention'], particulier['adresse']),
                         ('PARTICULIER', 'Zoé Bernard', 'CTR-2026-0002', ''))

    def test_preparation_sans_document_et_apprenant_deja_facture(self):
        self.creer()
        d = self.preparer()
        self.assertEqual([c['nom'] for c in d['clients']], ['Zoé Bernard'])  # Léa et Paul sont facturés
        self.assertEqual(d['clients'][0]['numero_convention'], '')

    def test_duree_prevue_de_l_emargement_puis_de_la_formation(self):
        Session.objects.filter(pk=self.session.pk).update(duree_heures=None)
        self.session.refresh_from_db()
        self.assertEqual(duree_prevue(self.session), Decimal('0.00'))  # formation sans durée
        FeuilleEmargement.objects.create(session=self.session, date=date(2026, 12, 8), periode='MATIN',
                                         heure_debut=time(9), heure_fin=time(12, 30), modalite='PRESENTIEL')
        self.assertEqual(duree_prevue(self.session), Decimal('3.50'))

    def test_adresse_de_facturation_de_l_entreprise_en_priorite(self):
        self.durand.adresse_facturation = 'Service compta, BP 12, 69001 Lyon'
        self.assertEqual(adresse_entreprise(self.durand), 'Service compta, BP 12, 69001 Lyon')

    # ---- Création ----

    def test_facture_entreprise_a_plusieurs_lignes(self):
        reponse = self.creer()
        self.assertEqual(reponse.status_code, 201)
        self.assertEqual((reponse.json()['etat'], reponse.json()['numero'], reponse.json()['salaries']),
                         ('CREEE', None, ['Léa Martin', 'Paul Durand']))
        f = Facture.objects.get()
        self.assertEqual((f.statut, f.type_client, f.client_nom, f.client_adresse, f.client_siren, f.numero_convention),
                         ('CREEE', 'ENTREPRISE', 'Atelier Durand SARL', '3 rue Neuve, 69003 Lyon', '123456789', 'CONV-2026-0001'))
        self.assertEqual((f.total_ht, f.total_tva, f.total_ttc), (Decimal('2100.00'), Decimal('0.00'), Decimal('2100.00')))
        self.assertEqual((f.delai_paiement, f.date_echeance, f.duree_prevue_heures, f.prix_unitaire_ht, f.cree_par),
                         ('45', None, Decimal('21.00'), Decimal('1050.00'), self.compte))
        self.assertEqual([(l.apprenant.prenom, l.heures_realisees, l.heures_calculees, l.montant_calcule)
                          for l in f.lignes.order_by('id')],
                         [('Léa', Decimal('19.50'), Decimal('19.50'), Decimal('1050.00')),
                          ('Paul', Decimal('21.00'), Decimal('21.00'), Decimal('1050.00'))])

    def test_tva_20_si_non_exonere(self):
        Organisme.objects.filter(pk=self.organisme.pk).update(exonere_tva=False)
        self.creer()
        f = Facture.objects.get()
        self.assertEqual((f.total_ht, f.total_tva, f.total_ttc), (Decimal('2100.00'), Decimal('420.00'), Decimal('2520.00')))

    def test_dossier_opco_et_financeur_enregistres(self):
        self.creer(financeur='OPCO Atlas')
        self.assertEqual(Entreprise.objects.get(pk=self.durand.pk).opco, 'OPCO Atlas')
        self.assertEqual(dict(DossierOpco.objects.values_list('apprenant__prenom', 'numero')), {'Léa': 'DOS-1', 'Paul': 'DOS-2'})
        reponse = self.client.get(f'/sessions/{self.session.pk}/apprenants/')
        self.assertEqual({a['prenom']: a['dossier_opco'] for a in reponse.json()['apprenants']},
                         {'Léa': 'DOS-1', 'Paul': 'DOS-2', 'Zoé': ''})

    def test_tracabilite_seulement_si_la_valeur_change(self):
        lignes = [{'apprenant': self.lea.pk, 'heures_realisees': '19.5', 'numero_dossier_opco': 'DOS-1', 'montant_ht': '1050'},
                  {'apprenant': self.paul.pk, 'heures_realisees': '20', 'numero_dossier_opco': 'DOS-2', 'montant_ht': '900'}]
        self.creer(lignes=lignes)
        self.assertEqual([(m.ligne.apprenant.prenom, m.champ, m.ancienne_valeur, m.nouvelle_valeur, m.utilisateur)
                          for m in ModificationFacture.objects.order_by('id')],
                         [('Paul', 'HEURES', Decimal('21.00'), Decimal('20.00'), self.compte),
                          ('Paul', 'MONTANT', Decimal('1050.00'), Decimal('900.00'), self.compte)])

    def test_facture_particulier_adresse_enregistree(self):
        reponse = self.creer(client={'type': 'PARTICULIER', 'id': self.zoe.pk}, financeur='',
                             numero_convention='CTR-2026-0002',
                             adresse={'adresse': '3 place Bellecour', 'code_postal': '69002', 'ville': 'Lyon'},
                             lignes=[{'apprenant': self.zoe.pk, 'heures_realisees': 21, 'montant_ht': 1050}])
        self.assertEqual(reponse.status_code, 201)
        f = Facture.objects.get()
        self.assertEqual((f.type_client, f.client_nom, f.client_adresse, f.apprenant, f.financeur),
                         ('PARTICULIER', 'Zoé Bernard', '3 place Bellecour, 69002 Lyon', self.zoe, ''))
        zoe = Apprenant.objects.get(pk=self.zoe.pk)
        self.assertEqual((zoe.adresse, zoe.code_postal, zoe.ville), ('3 place Bellecour', '69002', 'Lyon'))

    def test_salarie_facture_a_titre_personnel(self):
        reponse = self.creer(client={'type': 'PARTICULIER', 'id': self.paul.pk}, financeur='OPCO Santé',
                             adresse={'adresse': '1 rue A', 'code_postal': '69001', 'ville': 'Lyon'},
                             lignes=[{'apprenant': self.paul.pk, 'heures_realisees': 21, 'montant_ht': 1050}])
        self.assertEqual(reponse.status_code, 201)
        f = Facture.objects.get()
        self.assertEqual((f.type_client, f.entreprise, f.financeur), ('PARTICULIER', None, ''))
        self.assertEqual([c['nom'] for c in self.preparer()['clients']], ['Atelier Durand SARL', 'Zoé Bernard'])

    def test_erreurs_d_un_particulier_sans_adresse(self):
        self.assertEqual(self.erreurs(self.creer(client={'type': 'PARTICULIER', 'id': self.zoe.pk},
                                                 adresse={'adresse': '3 place Bellecour'},
                                                 lignes=[{'apprenant': self.zoe.pk, 'heures_realisees': 21,
                                                          'montant_ht': 1050}])),
                         {'adresse': 'Indiquez l’adresse de l’apprenant : elle est obligatoire sur la facture.'})

    def test_erreurs_des_lignes(self):
        lignes = [{'apprenant': self.lea.pk, 'heures_realisees': '22', 'numero_dossier_opco': '', 'montant_ht': '-1'},
                  {'apprenant': self.zoe.pk, 'heures_realisees': '1', 'montant_ht': '1'},
                  {'apprenant': 99999, 'heures_realisees': '1', 'montant_ht': '1'}]
        self.assertEqual(self.erreurs(self.creer(lignes=lignes)), {
            f'lignes.{self.lea.pk}.heures_realisees': 'Les heures réalisées doivent être entre 0 et la durée prévue.',
            f'lignes.{self.lea.pk}.montant_ht': 'Indiquez un montant positif ou nul.',
            f'lignes.{self.lea.pk}.numero_dossier_opco': 'Complétez le n° de dossier OPCO.',
            f'lignes.{self.zoe.pk}.apprenant': 'Cet apprenant n’est pas à facturer dans cette facture (déjà facturé ou d’un autre client).',
            'lignes.?.apprenant': 'Cet apprenant n’est pas à facturer dans cette facture (déjà facturé ou d’un autre client).'})

    def test_au_moins_une_ligne_et_client_connu(self):
        self.assertEqual(self.erreurs(self.creer(lignes=[])), {'lignes': 'Cochez au moins un salarié.'})
        self.assertEqual(self.erreurs(self.creer(client={'type': 'ENTREPRISE', 'id': 0})),
                         {'client': 'Choisissez un client de la liste.'})
        self.assertIn('client', self.erreurs(self.client.post(f'/sessions/{self.session.pk}/factures/', ['x'],
                                                               content_type='application/json')))

    def test_erreurs_de_l_en_tete(self):
        self.assertEqual(self.erreurs(self.creer(date_fin='2026-12-01', duree_prevue_heures='x', prix_unitaire_ht=True,
                                                 delai_paiement='60', financeur='OPCO Inconnu')), {
            'date_fin': 'Vérifiez les dates de début et de fin de la formation.',
            'duree_prevue_heures': 'Indiquez une durée positive ou nulle.',
            'prix_unitaire_ht': 'Indiquez un prix positif ou nul.',
            'delai_paiement': 'Choisissez une échéance de la liste.',
            'financeur': 'Choisissez un OPCO de la liste.'})
        self.assertIn('date_fin', self.erreurs(self.creer(date_debut='pas une date')))

    def test_sans_financeur_le_dossier_n_est_pas_demande(self):
        lignes = [{'apprenant': self.paul.pk, 'heures_realisees': '21', 'montant_ht': '1050'}]
        self.assertEqual(self.creer(financeur='', lignes=lignes).status_code, 201)
        self.assertEqual(Entreprise.objects.get(pk=self.durand.pk).opco, 'OPCO Santé')  # inchangé

    def test_apprenant_deja_facture_refuse(self):
        self.creer()
        reponse = self.creer()
        self.assertEqual(reponse.status_code, 400)
        self.assertEqual(Facture.objects.count(), 1)

    def test_session_annulee(self):
        Session.objects.filter(pk=self.session.pk).update(statut=Session.Statut.ANNULEE)
        reponse = self.creer()  # SCRUM-32 : la fiche d'une session annulée est en lecture seule (avant la vue)
        self.assertEqual((reponse.status_code, reponse.json()['code']), (409, 'SESSION_ANNULEE'))
        with self.assertRaises(DonneesInvalides) as refus:  # et le service le refuse aussi
            creation_facture_service.creer(self.compte, self.session.pk, {})
        self.assertEqual(refus.exception.erreurs[0]['message'], 'La session est annulée : on ne peut plus créer de facture.')
        self.assertEqual(Facture.objects.count(), 0)

    def test_valeurs_figees_dans_la_facture(self):
        self.creer()
        Entreprise.objects.filter(pk=self.durand.pk).update(raison_sociale='Nouveau nom', adresse='Ailleurs')
        Formation.objects.filter(pk=self.formation.pk).update(valeurs={'tarif': '9 999'})
        f = Facture.objects.get()
        self.assertEqual((f.client_nom, f.client_adresse, f.prix_unitaire_ht),
                         ('Atelier Durand SARL', '3 rue Neuve, 69003 Lyon', Decimal('1050.00')))

    def test_session_d_un_autre_centre(self):
        connecter(self.client, email='lea@autre-centre.fr')
        self.assertEqual(self.client.get(f'/sessions/{self.session.pk}/factures/preparation/').status_code, 404)
        self.assertEqual(self.creer().status_code, 404)
