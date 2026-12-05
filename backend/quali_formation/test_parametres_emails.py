"""SCRUM-206 « Paramétrer l'adresse e-mail du centre et le texte des e-mails » : GET et PUT /organisme/emails/."""

from django.test import TestCase, override_settings

from quali_formation.models import (
    OBJET_EMAIL_STANDARD,
    TEXTE_EMAIL_STANDARD,
    Organisme,
    Utilisateur,
)
from quali_formation.test_verification_email import FauxAnnuaire, annuaire
from quali_formation.tests import connecter, connecter_existant, creer_centre

URL = '/organisme/emails/'
VALIDE = {'email_envoi': 'contact@cap-competences.fr', 'objet_email': 'Vos documents – [Formation]',
          'texte_email': 'Bonjour [Prénom],\n\nVoici [Documents].\n\n[Organisme]'}


class ParametresEmailsTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)

    def enregistrer(self, **valeurs):
        return self.client.put(URL, {**VALIDE, **valeurs}, content_type='application/json')

    def test_premiere_ouverture_adresse_vide_objet_et_texte_standard(self):  # critère 1
        reponse = self.client.get(URL)
        self.assertEqual(reponse.status_code, 200)
        d = reponse.json()
        self.assertEqual(d['email_envoi'], '')
        self.assertEqual(d['objet_email'], '[Document] – [Formation]')
        self.assertTrue(d['texte_email'].startswith('Bonjour [Prénom],\n\nVous trouverez ci-joint [Documents]'))
        self.assertIn('Merci de répondre à ce questionnaire : [Questionnaire]', d['texte_email'])
        self.assertEqual(d['standard'], {'objet_email': OBJET_EMAIL_STANDARD, 'texte_email': TEXTE_EMAIL_STANDARD})
        self.assertEqual(d['etiquettes'], ['[Prénom]', '[Documents]', '[Formation]', '[Début]', '[Fin]',
                                           '[Questionnaire]', '[Organisme]'])

    def test_enregistrer_garde_adresse_objet_et_texte(self):  # critère 4 (texte enregistré)
        reponse = self.enregistrer(email_envoi='  contact@cap-competences.fr ')
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual(reponse.json()['email_envoi'], 'contact@cap-competences.fr')
        centre = Organisme.objects.get(pk=self.compte.organisme_id)
        self.assertEqual((centre.email_envoi, centre.objet_email, centre.texte_email),
                         (VALIDE['email_envoi'], VALIDE['objet_email'], VALIDE['texte_email']))
        self.assertEqual(self.client.get(URL).json()['objet_email'], VALIDE['objet_email'])

    def test_adresse_vide_ou_mal_ecrite_rien_n_est_enregistre(self):  # critère 2
        for adresse, code in (('', 'EMAIL_REQUIS'), ('contact@', 'EMAIL_INVALIDE'), ('pas une adresse', 'EMAIL_INVALIDE')):
            with self.subTest(adresse=adresse):
                reponse = self.enregistrer(email_envoi=adresse)
                self.assertEqual(reponse.status_code, 400)
                self.assertEqual((reponse.json()['champ'], reponse.json()['code']), ('email_envoi', code))
        centre = Organisme.objects.get(pk=self.compte.organisme_id)
        self.assertEqual((centre.email_envoi, centre.objet_email), ('', OBJET_EMAIL_STANDARD))

    def test_objet_et_texte_obligatoires_objet_255_caracteres(self):
        reponse = self.enregistrer(objet_email=' ', texte_email='')
        self.assertEqual(reponse.status_code, 400)
        self.assertEqual([(e['champ'], e['code']) for e in reponse.json()['erreurs']],
                         [('objet_email', 'CHAMP_REQUIS'), ('texte_email', 'CHAMP_REQUIS')])
        reponse = self.enregistrer(objet_email='x' * 256)
        self.assertEqual(reponse.json()['code'], 'TROP_LONG')

    def test_donnees_qui_ne_sont_pas_du_texte(self):
        reponse = self.client.put(URL, ['pas', 'un', 'objet'], content_type='application/json')
        self.assertEqual(reponse.status_code, 400)
        self.assertEqual(reponse.json()['code'], 'EMAIL_REQUIS')

    def test_parametres_d_un_centre_sans_effet_sur_un_autre(self):  # critère 7
        self.enregistrer()
        autre = connecter(self.client, email='lea@autre-centre.fr')
        d = self.client.get(URL).json()
        self.assertEqual((d['email_envoi'], d['objet_email']), ('', OBJET_EMAIL_STANDARD))
        self.assertNotEqual(autre.organisme_id, self.compte.organisme_id)

    def test_reserve_au_gestionnaire_du_centre(self):
        collegue = Utilisateur.objects.create(email='paul@organisme.fr', mot_de_passe='x',
                                              cgu_acceptees_le=self.compte.cgu_acceptees_le, organisme=self.compte.organisme, role=Utilisateur.Role.UTILISATEUR)
        connecter_existant(self.client, collegue)
        for reponse in (self.client.get(URL), self.enregistrer()):
            self.assertEqual(reponse.status_code, 403)
            self.assertEqual(reponse.json()['code'], 'RESERVE_GESTIONNAIRE')
        self.assertEqual(Organisme.objects.get(pk=self.compte.organisme_id).email_envoi, '')

    def test_non_connecte(self):
        self.client.logout()
        self.assertEqual(self.client.get(URL).status_code, 401)


class EtatAdresseTests(TestCase):
    """GET /organisme/emails/etat/ : onglet Documents, critère 6."""
    URL_ETAT = '/organisme/emails/etat/'

    def setUp(self):
        self.compte = connecter(self.client)

    def test_adresse_vide_puis_enregistree(self):
        self.assertEqual(self.client.get(self.URL_ETAT).json(), {'adresse_renseignee': False, 'gestionnaire': True})
        self.client.put(URL, VALIDE, content_type='application/json')
        reponse = self.client.get(self.URL_ETAT)
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual(reponse.json(), {'adresse_renseignee': True, 'gestionnaire': True})  # ni adresse ni texte

    def test_ouvert_aux_autres_comptes_du_centre(self):
        Organisme.objects.filter(pk=self.compte.organisme_id).update(email_envoi='contact@cap.fr')
        collegue = Utilisateur.objects.create(email='paul@organisme.fr', mot_de_passe='x',
                                              cgu_acceptees_le=self.compte.cgu_acceptees_le,
                                              organisme=self.compte.organisme, role=Utilisateur.Role.UTILISATEUR)
        connecter_existant(self.client, collegue)
        self.assertEqual(self.client.get(self.URL_ETAT).json(), {'adresse_renseignee': True, 'gestionnaire': False})

    def test_adresse_d_un_autre_centre_sans_effet(self):  # critère 7
        self.client.put(URL, VALIDE, content_type='application/json')
        connecter(self.client, email='lea@autre-centre.fr')
        self.assertFalse(self.client.get(self.URL_ETAT).json()['adresse_renseignee'])

    def test_non_connecte(self):
        self.client.logout()
        self.assertEqual(self.client.get(self.URL_ETAT).status_code, 401)


class TexteStandardTests(TestCase):
    def test_un_nouveau_centre_a_le_texte_standard(self):
        centre = creer_centre()
        self.assertEqual((centre.email_envoi, centre.objet_email, centre.texte_email),
                         ('', OBJET_EMAIL_STANDARD, TEXTE_EMAIL_STANDARD))
        self.assertTrue(TEXTE_EMAIL_STANDARD.endswith('Cordialement,\n[Organisme]'))


@override_settings(VERIFICATION_DOMAINE_EMAIL=True, RECETTE_EMAILS=False)
class DomaineAdresseCentreTests(TestCase):
    """SCRUM-200 critère 7 : adresse du centre vérifiée comme celle des fiches (complément SCRUM-208) ; jamais
    Internet (faux annuaire)."""

    def setUp(self):
        self.compte = connecter(self.client)
        Organisme.objects.filter(pk=self.compte.organisme_id).update(email_envoi='contact@gmail.com')
        patch = annuaire()
        patch.start()
        self.addCleanup(patch.stop)

    def enregistrer(self, adresse):
        return self.client.put(URL, {**VALIDE, 'email_envoi': adresse}, content_type='application/json')

    def adresse(self):
        return Organisme.objects.get(pk=self.compte.organisme_id).email_envoi

    def test_domaine_inexistant_bloque_et_ancienne_adresse_conservee(self):
        reponse = self.enregistrer('contact@domaine-inexistant.fr')
        self.assertEqual(reponse.status_code, 400)
        self.assertEqual((reponse.json()['champ'], reponse.json()['code'], reponse.json()['detail']), (
            'email_envoi', 'DOMAINE_INEXISTANT', 'Le domaine « domaine-inexistant.fr » n’existe pas. Vérifiez l’adresse.'))
        self.assertEqual(self.adresse(), 'contact@gmail.com')

    def test_domaine_qui_ne_recoit_pas_d_emails_bloque(self):
        self.assertEqual(self.enregistrer('contact@example.com').json()['code'], 'DOMAINE_INEXISTANT')
        self.assertEqual(self.adresse(), 'contact@gmail.com')

    def test_domaine_existant_ou_reseau_muet_enregistre(self):
        for adresse in ('contact@orange.fr', 'contact@lent.fr'):
            with self.subTest(adresse=adresse):
                self.assertEqual(self.enregistrer(adresse).status_code, 200)
                self.assertEqual(self.adresse(), adresse)

    def test_format_verifie_avant_le_domaine(self):
        self.assertEqual(self.enregistrer('contact@').json()['code'], 'EMAIL_INVALIDE')
        self.assertEqual(FauxAnnuaire.questions, [])

    @override_settings(RECETTE_EMAILS=True)
    def test_recette_centres_de_test_en_exemple_fr_enregistrables(self):
        for adresse in ('contact@exemple.fr', 'contact@test113.fr'):
            with self.subTest(adresse=adresse):
                self.assertEqual(self.enregistrer(adresse).status_code, 200)
        self.assertEqual(FauxAnnuaire.questions, [])
        self.assertEqual(self.enregistrer('contact@domaine-inexistant.fr').status_code, 400)
