"""SCRUM-298 : titre ou qualité de chaque formateur (champ `specialites`) : obligatoire à la création (RG1, RG2),
complété par PATCH /formateurs/<id>/ (RG4, RG9), renvoyé dans l'onglet Formateurs de la session, repris par
{{formateur_qualites}} dans les documents (RG8)."""

from datetime import date

from django.test import TestCase

from quali_formation.models import DocumentGenere, Formateur, Formation, Session
from quali_formation.tests import connecter, creer_centre

MESSAGE = 'Indiquez le titre ou la qualité du formateur.'
TITRE = 'Consultant en management, 15 ans d’expérience'


class CreationTests(TestCase):
    def setUp(self):
        connecter(self.client)

    def poster(self, **changements):
        corps = {'prenom': 'Léa', 'nom': 'Martin', 'email': 'lea.martin@exemple.fr', 'specialites': TITRE, **changements}
        corps = {k: v for k, v in corps.items() if v is not None}
        return self.client.post('/formateurs/', corps, content_type='application/json')

    def test_rg2_titre_obligatoire_rien_n_est_enregistre(self):
        for valeur in (None, '', '   '):
            reponse = self.poster(specialites=valeur)
            self.assertEqual((reponse.status_code, reponse.json()), (400, {'specialites': [MESSAGE]}), repr(valeur))
        self.assertFalse(Formateur.objects.filter(email='lea.martin@exemple.fr').exists())

    def test_rg1_enregistre_sans_les_espaces_et_255_caracteres_au_plus(self):
        reponse = self.poster(specialites=f'  {TITRE}  ')
        self.assertEqual((reponse.status_code, reponse.json()['specialites']), (201, TITRE))
        self.assertEqual(Formateur.objects.get(email='lea.martin@exemple.fr').specialites, TITRE)
        self.assertEqual(self.poster(email='a@exemple.fr', specialites='x' * 255).status_code, 201)
        self.assertEqual(self.poster(email='b@exemple.fr', specialites='x' * 256).status_code, 400)

    def test_ca2_titre_dans_la_liste(self):
        self.poster()
        lea = next(f for f in self.client.get('/formateurs/').json() if f['email'] == 'lea.martin@exemple.fr')
        self.assertEqual(lea['specialites'], TITRE)


class ModifierTitreTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        self.karim = Formateur.objects.create(organisme=self.compte.organisme, prenom='Karim', nom='Haddad',
                                              email='k.haddad@exemple.fr')

    def patch(self, corps, formateur=None):
        return self.client.patch(f'/formateurs/{(formateur or self.karim).pk}/', corps, content_type='application/json')

    def test_ca4_rg4_titre_enregistre_les_autres_cles_ignorees(self):
        reponse = self.patch({'specialites': f' {TITRE} ', 'nom': 'Autre', 'email': 'pirate@exemple.fr'})
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual((reponse.json()['id'], reponse.json()['specialites'], reponse.json()['nom']),
                         (self.karim.pk, TITRE, 'Haddad'))
        self.karim.refresh_from_db()
        self.assertEqual((self.karim.specialites, self.karim.nom, self.karim.email), (TITRE, 'Haddad', 'k.haddad@exemple.fr'))

    def test_rg4_vide_ou_trop_long_refuse(self):
        for corps in ({}, {'specialites': '  '}, {'specialites': 'x' * 256}):
            self.assertEqual(self.patch(corps).status_code, 400, corps)
        self.assertEqual(self.patch({'specialites': ''}).json(), {'specialites': [MESSAGE]})
        self.karim.refresh_from_db()
        self.assertEqual(self.karim.specialites, '')

    def test_ca7_rg9_formateur_d_un_autre_organisme_404(self):
        autre = Formateur.objects.create(organisme=creer_centre('Autre centre'), prenom='Julie', nom='Roy',
                                         email='julie@exemple.fr')
        reponse = self.patch({'specialites': TITRE}, autre)
        self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'FORMATEUR_INTROUVABLE'))
        self.assertEqual(self.patch({'specialites': TITRE}, Formateur(pk=9999)).status_code, 404)
        autre.refresh_from_db()
        self.assertEqual(autre.specialites, '')

    def test_compte_sans_centre_403_et_non_connecte_401(self):
        self.compte.organisme = None
        self.compte.save()
        reponse = self.patch({'specialites': TITRE})  # refus commun à toutes les routes tant que le centre manque
        self.assertEqual((reponse.status_code, reponse.json()['code']), (403, 'ORGANISME_A_RENSEIGNER'))
        self.client.logout()
        reponse = self.patch({'specialites': TITRE})
        self.assertEqual((reponse.status_code, reponse.json()['code']), (401, 'NON_CONNECTE'))

    def test_ni_post_ni_delete(self):  # SCRUM-295 : GET et PUT s'ajoutent au PATCH
        self.assertEqual(self.client.post(f'/formateurs/{self.karim.pk}/').status_code, 405)
        self.assertEqual(self.client.delete(f'/formateurs/{self.karim.pk}/').status_code, 405)


class SessionEtDocumentsTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        formation = Formation.objects.create(reference='F-1', intitule='Management', proprietaire=self.compte)
        self.karim = Formateur.objects.create(organisme=self.compte.organisme, prenom='Karim', nom='Haddad',
                                              email='k.haddad@exemple.fr')
        self.session = Session.objects.create(formation=formation, date_debut=date(2027, 1, 12),
                                              date_fin=date(2027, 1, 13), lieu='Lyon')
        self.session.formateurs.add(self.karim)

    def test_onglet_formateurs_de_la_session_avec_le_titre(self):
        formateurs = self.client.get(f'/sessions/{self.session.pk}/formateurs/').json()['formateurs']
        self.assertEqual([f['specialites'] for f in formateurs], [''])

    def test_ca6_rg8_titre_dans_le_document_genere_apres_la_mise_a_jour_les_anciens_inchanges(self):
        url = f'/sessions/{self.session.pk}/documents/PROGRAMME/generer'
        self.client.post(url)
        avant = DocumentGenere.objects.get(type='PROGRAMME')
        self.assertNotIn(TITRE, avant.contenu)
        self.client.patch(f'/formateurs/{self.karim.pk}/', {'specialites': TITRE}, content_type='application/json')
        avant.refresh_from_db()
        self.assertNotIn(TITRE, avant.contenu)  # un document déjà généré ne change pas
        self.assertEqual(self.client.post(url).status_code, 201)
        self.assertIn(TITRE, DocumentGenere.objects.get(type='PROGRAMME').contenu)
