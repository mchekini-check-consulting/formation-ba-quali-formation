"""SCRUM-304 « Identité du centre, contacts et conditions de vente » : GET / PUT /organisme/parametres/ (une section à la
fois, SIRET jamais modifié, règles de la première connexion), GET /organisme/parametres/etat/, et les documents déjà
générés qui ne changent pas."""

from datetime import date, time

from django.test import TestCase

from quali_formation.models import (
    Apprenant,
    DocumentGenere,
    Formation,
    Organisme,
    Session,
    Utilisateur,
)
from quali_formation.tests import connecter, connecter_existant

URL = '/organisme/parametres/'
URL_ETAT = '/organisme/parametres/etat/'
CONTACTS = {'representant_legal': 'Camille Martin', 'fonction_representant': 'Gérante', 'email_contact': 'contact@cap.fr',
            'telephone': '04 72 00 00 00', 'referent_handicap': 'Léa Roux', 'contact_stagiaires': 'stagiaires@cap.fr',
            'contact_assistance_technique': ''}


class ParametresOrganismeTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        self.organisme = self.compte.organisme

    def centre(self):
        return Organisme.objects.get(pk=self.organisme.pk)

    def enregistrer(self, section, **valeurs):
        return self.client.put(URL, {'section': section, 'valeurs': valeurs}, content_type='application/json')

    def erreurs(self, reponse):
        self.assertEqual(reponse.status_code, 400)
        return {e['champ']: e['message'] for e in reponse.json()['erreurs']}

    def identite(self, **autres):
        return {'raison_sociale': 'Cap Compétences', 'adresse': '12 rue des Lilas, Paris', 'numero_declaration_activite': '',
                'region_nda': '', 'ville_signature': '', **autres}

    def test_lecture(self):
        d = self.client.get(URL).json()
        self.assertEqual(d['identite'], {'siret': self.organisme.siret, 'raison_sociale': 'Cap Compétences',
                                         'adresse': '12 rue des Lilas, Paris', 'numero_declaration_activite': '',
                                         'region_nda': '', 'ville_signature': '', 'ia_active': True})
        self.assertEqual(set(d['contacts']), set(CONTACTS))
        self.assertEqual(list(d['conditions_vente']), ['delai_annulation', 'montant_dedit', 'conditions_abandon',
                                                       'mediateur_consommation', 'ville_tribunal'])
        # 15 champs utiles, 3 remplis (SIRET, raison sociale, adresse)
        self.assertEqual(d['etat'], {'pourcentage': 20, 'manquants': {'identite': 3, 'contacts': 6, 'conditions_vente': 3}})

    def test_enregistrement_de_chaque_section_et_siret_ignore(self):
        reponse = self.enregistrer('identite', **self.identite(siret='11111111111111', raison_sociale='Cap Formation',
                                                                numero_declaration_activite='11 75 12345 67',
                                                                region_nda='Île-de-France', ville_signature='Paris'))
        self.assertEqual(reponse.status_code, 200)
        centre = self.centre()
        self.assertEqual((centre.raison_sociale, centre.numero_declaration_activite, centre.siret),
                         ('Cap Formation', '11751234567', self.organisme.siret))
        self.assertEqual(reponse.json()['etat']['manquants']['identite'], 0)
        self.assertEqual(self.enregistrer('contacts', **CONTACTS).status_code, 200)
        self.assertEqual(self.centre().referent_handicap, 'Léa Roux')
        reponse = self.enregistrer('conditions_vente', delai_annulation='10 jours ouvrés', montant_dedit='30 % du prix',
                                   conditions_abandon='', mediateur_consommation='CMAP', ville_tribunal='Lyon')
        self.assertEqual(reponse.json()['etat'], {'pourcentage': 100, 'manquants': {'identite': 0, 'contacts': 0,
                                                                                     'conditions_vente': 0}})
        self.assertEqual(self.client.get(URL_ETAT).json()['pourcentage'], 100)
        self.assertEqual(self.centre().raison_sociale, 'Cap Formation')  # les autres sections ne bougent pas

    def test_identite_invalide_rien_n_est_enregistre(self):
        erreurs = self.erreurs(self.enregistrer('identite', **self.identite(raison_sociale='', adresse='',
                                                                            numero_declaration_activite='12345')))
        self.assertEqual(erreurs, {'raison_sociale': 'La raison sociale est obligatoire', 'adresse': 'L’adresse est obligatoire',
                                   'numero_declaration_activite': 'Le N° de déclaration d’activité doit contenir 11 chiffres'})
        self.assertEqual(self.centre().raison_sociale, 'Cap Compétences')

    def test_contacts_representant_obligatoire_email_invalide_champ_trop_long(self):
        erreurs = self.erreurs(self.enregistrer('contacts', **{**CONTACTS, 'representant_legal': '', 'email_contact': 'pas-un-email',
                                                              'telephone': '0' * 31}))
        self.assertEqual(erreurs, {'representant_legal': 'Le nom du représentant légal est obligatoire',
                                   'email_contact': 'Adresse e-mail invalide', 'telephone': '30 caractères maximum'})
        self.assertEqual(self.centre().telephone, '')
        self.assertIn('section', self.erreurs(self.client.put(URL, {'section': 'autre'}, content_type='application/json')))
        self.assertIn('section', self.erreurs(self.client.put(URL, [], content_type='application/json')))

    def test_noms_des_champs_dans_les_journaux_jamais_les_valeurs(self):
        with self.assertLogs(level='DEBUG') as journal:
            self.enregistrer('contacts', **{**CONTACTS, 'email_contact': 'secret-mal-ecrit'})
        tout = ' '.join(str(vars(r)) for r in journal.records)
        self.assertIn("'email_contact'", tout)  # le nom du champ refusé
        for valeur in ('secret-mal-ecrit', 'Camille Martin'):
            self.assertNotIn(valeur, tout)

    def test_reserve_au_gestionnaire_du_centre(self):
        collegue = Utilisateur.objects.create(email='paul@organisme.fr', mot_de_passe='x', cgu_acceptees_le=self.compte.cgu_acceptees_le,
                                              organisme=self.organisme, role=Utilisateur.Role.UTILISATEUR)
        connecter_existant(self.client, collegue)
        for reponse in (self.client.get(URL), self.client.get(URL_ETAT), self.enregistrer('contacts', **CONTACTS)):
            self.assertEqual((reponse.status_code, reponse.json()['code']), (403, 'RESERVE_GESTIONNAIRE'))
        self.client.logout()
        self.assertEqual(self.client.get(URL).status_code, 401)

    def test_un_document_genere_avant_la_modification_ne_change_pas(self):
        Organisme.objects.filter(pk=self.organisme.pk).update(delai_annulation='10 jours ouvrés')
        formation = Formation.objects.create(reference='F-1', intitule='Excel', proprietaire=self.compte)
        session = Session.objects.create(formation=formation, date_debut=date(2026, 11, 21), date_fin=date(2026, 11, 22),
                                         heure_debut=time(9), heure_fin=time(17))
        session.apprenants.add(Apprenant.objects.create(organisme=self.organisme, prenom='Inès', nom='Moreau', email='i@exemple.fr'))
        url = f'/sessions/{session.pk}/documents/CGV/generer'
        self.assertEqual(self.client.post(url).status_code, 201)
        ancien = DocumentGenere.objects.get(type='CGV')
        self.assertIn('10 jours ouvrés', ancien.contenu)
        self.enregistrer('conditions_vente', delai_annulation='15 jours calendaires', montant_dedit='', conditions_abandon='',
                         mediateur_consommation='', ville_tribunal='')
        ancien.refresh_from_db()
        self.assertIn('10 jours ouvrés', ancien.contenu)  # le document déjà généré ne change pas
        self.assertEqual(self.client.post(url).status_code, 201)
        nouveau = DocumentGenere.objects.filter(type='CGV').order_by('-id').first()
        self.assertIn('15 jours calendaires', nouveau.contenu)
