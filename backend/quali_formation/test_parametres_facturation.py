"""SCRUM-299 « Paramètres de facturation » : GET et PUT /organisme/facturation/, GET /organisme/facturation/etat/."""

import logging
from decimal import Decimal
from io import StringIO

from django.test import TestCase

from quali_formation.models import Organisme, Utilisateur
from quali_formation.parametres_facturation import iban_valide
from quali_formation.tests import connecter, connecter_existant

URL = '/organisme/facturation/'
URL_ETAT = '/organisme/facturation/etat/'
IBAN = 'FR76 3000 6000 0112 3456 7890 189'
VALIDE = {'forme_juridique': 'SAS', 'capital_social': '10 000', 'rcs': 'Lyon 123 456 789',
          'tva_intracommunautaire': 'FR12 123456789', 'iban': IBAN, 'bic': 'bnpa frpp', 'exonere_tva': True,
          'affichage_montants': 'TTC', 'delai_paiement': '30', 'indemnite_recouvrement': '40',
          'penalites_retard': '3 fois le taux d’intérêt légal'}


class ParametresFacturationTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)

    def enregistrer(self, **valeurs):
        return self.client.put(URL, {**VALIDE, **valeurs}, content_type='application/json')

    def centre(self):
        return Organisme.objects.get(pk=self.compte.organisme_id)

    def erreurs(self, reponse):
        self.assertEqual(reponse.status_code, 400)
        return {e['champ']: e['message'] for e in reponse.json()['erreurs']}

    def test_lecture_avec_les_valeurs_par_defaut(self):
        reponse = self.client.get(URL)
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual(reponse.json(), {
            'forme_juridique': '', 'capital_social': '', 'rcs': '', 'tva_intracommunautaire': '', 'iban': '', 'bic': '',
            'exonere_tva': True, 'affichage_montants': 'TTC', 'delai_paiement': '30', 'indemnite_recouvrement': '40',
            'penalites_retard': '3 fois le taux d’intérêt légal', 'regime_tva': '', 'complet': False,
            'siren': self.centre().siret[:9]})

    def test_enregistrement_valide_iban_et_bic_sans_espaces_en_majuscules(self):
        reponse = self.enregistrer(affichage_montants='HT', delai_paiement='RECEPTION', indemnite_recouvrement='40,5')
        self.assertEqual(reponse.status_code, 200)
        d = reponse.json()
        self.assertEqual((d['iban'], d['bic'], d['tva_intracommunautaire']),
                         ('FR7630006000011234567890189', 'BNPAFRPP', 'FR12123456789'))
        self.assertEqual((d['affichage_montants'], d['delai_paiement'], d['indemnite_recouvrement'], d['complet']),
                         ('HT', 'RECEPTION', '40.50', True))
        centre = self.centre()
        self.assertEqual((centre.forme_juridique, centre.capital_social, centre.rcs, centre.indemnite_recouvrement),
                         ('SAS', '10 000', 'Lyon 123 456 789', Decimal('40.50')))
        self.assertEqual(self.client.get(URL).json()['iban'], 'FR7630006000011234567890189')

    def test_regime_tva_calcule_selon_exonere_tva(self):
        self.enregistrer(exonere_tva=True)
        self.assertEqual(self.centre().regime_tva, 'Exonéré de TVA (art. 261-4-4° a du CGI)')
        reponse = self.enregistrer(exonere_tva=False)
        self.assertFalse(reponse.json()['exonere_tva'])
        self.assertEqual(self.centre().regime_tva, 'TVA 20 %')

    def test_penalites_vides_valeur_par_defaut(self):
        self.enregistrer(penalites_retard='  ')
        self.assertEqual(self.centre().penalites_retard, '3 fois le taux d’intérêt légal')
        self.enregistrer(penalites_retard='10 %')
        self.assertEqual(self.client.get(URL).json()['penalites_retard'], '10 %')

    def test_champs_obligatoires_vides(self):
        self.assertEqual(self.erreurs(self.enregistrer(rcs=' ', iban='', bic='')), {
            'rcs': 'Indiquez le RCS.', 'iban': 'Indiquez l’IBAN.', 'bic': 'Indiquez le BIC.'})
        self.assertEqual(self.centre().rcs, '')

    def test_iban_avec_une_mauvaise_cle_refuse_rien_n_est_enregistre(self):
        for iban in ('FR76 3000 6000 0112 3456 7890 188', 'FR76', '1234 5678 9012 3456'):
            with self.subTest(iban=iban):
                self.assertEqual(self.erreurs(self.enregistrer(iban=iban)),
                                 {'iban': 'IBAN invalide : vérifiez les chiffres.'})
        self.assertEqual(self.centre().iban, '')

    def test_bic_de_8_ou_11_caracteres(self):
        for bic in ('BNPAFR', 'BNPAFRPPX', '1NPAFRPP'):
            with self.subTest(bic=bic):
                self.assertEqual(self.erreurs(self.enregistrer(bic=bic)), {'bic': 'Le BIC a 8 ou 11 caractères.'})
        self.assertEqual(self.enregistrer(bic='BNPAFRPPXXX').json()['bic'], 'BNPAFRPPXXX')

    def test_tva_intracommunautaire_facultative_au_format_fr(self):
        self.assertEqual(self.erreurs(self.enregistrer(tva_intracommunautaire='FR12 1234')),
                         {'tva_intracommunautaire': 'Format attendu : FR + 2 caractères + 9 chiffres.'})
        self.assertEqual(self.enregistrer(tva_intracommunautaire='').status_code, 200)
        self.assertEqual(self.enregistrer(tva_intracommunautaire='fr 12 123 456 789').json()['tva_intracommunautaire'],
                         'FR12123456789')

    def test_indemnite_et_choix_controles(self):
        self.assertEqual(self.erreurs(self.enregistrer(indemnite_recouvrement='-1', forme_juridique='SCI',
                                                       affichage_montants='HTT', delai_paiement='60')), {
            'forme_juridique': 'Choisissez une valeur de la liste.', 'affichage_montants': 'Choisissez une valeur de la liste.',
            'delai_paiement': 'Choisissez une valeur de la liste.',
            'indemnite_recouvrement': 'Indiquez un montant positif ou nul.'})
        for montant in ('abc', True, None, '1e9', 'NaN'):
            with self.subTest(montant=montant):
                self.assertIn('indemnite_recouvrement', self.erreurs(self.enregistrer(indemnite_recouvrement=montant)))
        self.assertEqual(self.enregistrer(indemnite_recouvrement=0, forme_juridique='').status_code, 200)

    def test_textes_trop_longs(self):
        self.assertEqual(self.erreurs(self.enregistrer(rcs='x' * 101, capital_social='1' * 31)),
                         {'rcs': '100 caractères maximum', 'capital_social': '30 caractères maximum'})

    def test_donnees_qui_ne_sont_pas_un_objet(self):
        reponse = self.client.put(URL, ['pas', 'un', 'objet'], content_type='application/json')
        self.assertEqual(reponse.json()['code'], 'CHAMP_REQUIS')

    def test_iban_et_bic_jamais_dans_les_journaux(self):  # RG8
        journal = StringIO()
        handler = logging.StreamHandler(journal)
        racine = logging.getLogger()
        racine.addHandler(handler)
        ancien = racine.level
        racine.setLevel(logging.DEBUG)
        try:
            self.enregistrer(iban='FR76 3000 6000 0112 3456 7890 188', bic='BNPAFRPP')
            self.enregistrer()
        finally:
            racine.removeHandler(handler)
            racine.setLevel(ancien)
        for valeur in ('3000', 'FR763000', 'BNPAFRPP', 'BNPA'):
            self.assertNotIn(valeur, journal.getvalue())

    def test_parametres_d_un_centre_sans_effet_sur_un_autre(self):
        self.enregistrer()
        connecter(self.client, email='lea@autre-centre.fr')
        self.assertEqual(self.client.get(URL).json()['iban'], '')

    def test_reserve_au_gestionnaire_du_centre(self):
        collegue = Utilisateur.objects.create(email='paul@organisme.fr', mot_de_passe='x',
                                              cgu_acceptees_le=self.compte.cgu_acceptees_le,
                                              organisme=self.compte.organisme, role=Utilisateur.Role.UTILISATEUR)
        connecter_existant(self.client, collegue)
        for reponse in (self.client.get(URL), self.enregistrer()):
            self.assertEqual(reponse.status_code, 403)
            self.assertEqual(reponse.json()['code'], 'RESERVE_GESTIONNAIRE')
        self.assertEqual(self.centre().iban, '')

    def test_non_connecte(self):
        self.client.logout()
        self.assertEqual(self.client.get(URL).status_code, 401)
        self.assertEqual(self.client.get(URL_ETAT).status_code, 401)


class EtatFacturationTests(TestCase):
    """GET /organisme/facturation/etat/ : tuile des Paramètres et envoi d'une facture (SCRUM-290)."""

    def setUp(self):
        self.compte = connecter(self.client)

    def test_complet_faux_puis_vrai(self):
        self.assertEqual(self.client.get(URL_ETAT).json(), {'complet': False})
        self.client.put(URL, VALIDE, content_type='application/json')
        self.assertEqual(self.client.get(URL_ETAT).json(), {'complet': True})

    def test_lisible_par_tout_compte_du_centre(self):
        Organisme.objects.filter(pk=self.compte.organisme_id).update(iban='FR7630006000011234567890189', bic='BNPAFRPP',
                                                                     rcs='Lyon 123 456 789')
        collegue = Utilisateur.objects.create(email='paul@organisme.fr', mot_de_passe='x',
                                              cgu_acceptees_le=self.compte.cgu_acceptees_le,
                                              organisme=self.compte.organisme, role=Utilisateur.Role.UTILISATEUR)
        connecter_existant(self.client, collegue)
        self.assertEqual(self.client.get(URL_ETAT).json(), {'complet': True})


class IbanTests(TestCase):
    def test_cle_modulo_97(self):
        self.assertTrue(iban_valide('FR7630006000011234567890189'))
        self.assertTrue(iban_valide('DE89370400440532013000'))
        self.assertFalse(iban_valide('FR7630006000011234567890180'))
        self.assertFalse(iban_valide('FR76 3000'))
