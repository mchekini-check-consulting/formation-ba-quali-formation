"""SCRUM-180 « Gérer les formateurs de la session » : GET / POST /sessions/<id>/formateurs/,
DELETE /sessions/<id>/formateurs/<formateur_id>/."""

from datetime import date

from django.test import TestCase

from quali_formation.models import Formateur, Formation, Session
from quali_formation.tests import connecter


class FormateursSessionTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        org = self.compte.organisme
        formation = Formation.objects.create(reference='F-1', intitule='Excel avancé', proprietaire=self.compte)

        def formateur(prenom, nom, **autres):
            return Formateur.objects.create(organisme=org, prenom=prenom, nom=nom, email=f'{prenom.lower()}@exemple.fr', **autres)

        self.nadia = formateur('Nadia', 'Haddad', statut='SALARIE')
        self.paul = formateur('Paul', 'Durand', statut='SOUS_TRAITANT', entreprise='Durand Conseil')
        self.lea = formateur('Léa', 'Blanc')
        self.session = Session.objects.create(formation=formation, date_debut=date(2026, 12, 3), date_fin=date(2026, 12, 5),
                                              lieu='Lyon', nombre_places=8)
        self.session.formateurs.set([self.nadia])

    def url(self, suite=''):
        return f'/sessions/{self.session.pk}/formateurs/{suite}'

    def ajouter(self, *formateurs):
        return self.client.post(self.url(), {'formateurs': [f.pk for f in formateurs]}, content_type='application/json')

    def noms(self, reponse):
        return [f['nom'] for f in reponse.json()['formateurs']]

    def test_liste_des_formateurs(self):
        reponse = self.client.get(self.url())
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual(reponse.json(), {'formateurs': [
            {'id': self.nadia.pk, 'prenom': 'Nadia', 'nom': 'Haddad', 'email': 'nadia@exemple.fr', 'entreprise': '',
             'statut': 'SALARIE', 'specialites': ''},  # SCRUM-298 : avec le titre ou la qualité
        ]})

    def test_ajout_sans_limite_et_deja_affecte_ignore(self):
        reponse = self.ajouter(self.nadia, self.paul, self.lea)
        self.assertEqual(reponse.status_code, 201)
        self.assertEqual(self.noms(reponse), ['Blanc', 'Durand', 'Haddad'])

    def test_formateur_d_un_autre_centre_refuse(self):
        etranger = Formateur.objects.create(prenom='Eva', nom='Roux', email='e@exemple.fr')
        reponse = self.ajouter(etranger)
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'PERSONNE_INTROUVABLE'))
        self.assertEqual(self.session.formateurs.count(), 1)

    def test_liste_vide_refusee(self):
        self.assertEqual(self.client.post(self.url(), {'formateurs': []}, content_type='application/json').status_code, 400)

    def test_retrait(self):
        self.session.formateurs.add(self.paul)
        reponse = self.client.delete(self.url(f'{self.nadia.pk}/'))
        self.assertEqual((reponse.status_code, self.noms(reponse)), (200, ['Durand']))
        self.assertTrue(Formateur.objects.filter(pk=self.nadia.pk).exists())  # retiré de la session, pas supprimé

    def test_retrait_du_dernier_formateur_400(self):
        reponse = self.client.delete(self.url(f'{self.nadia.pk}/'))
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'DERNIER_FORMATEUR'))
        self.assertEqual(self.session.formateurs.count(), 1)

    def test_retrait_d_un_formateur_non_affecte_404(self):
        reponse = self.client.delete(self.url(f'{self.paul.pk}/'))
        self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'FORMATEUR_INTROUVABLE'))

    def test_session_d_un_autre_centre_404(self):
        connecter(self.client, 'autre@organisme.fr')
        for reponse in (self.client.get(self.url()), self.ajouter(self.paul), self.client.delete(self.url(f'{self.nadia.pk}/'))):
            self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'SESSION_INTROUVABLE'))

    def test_non_connecte_401(self):
        self.client.logout()
        self.assertEqual(self.client.get(self.url()).status_code, 401)
