"""SCRUM-181 « Consulter les entreprises de la session » : GET /sessions/<id>/entreprises/."""

from datetime import date

from django.test import TestCase

from quali_formation.models import Apprenant, Entreprise, Formation, Session
from quali_formation.tests import connecter


class EntreprisesSessionTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        org = self.compte.organisme
        formation = Formation.objects.create(reference='F-1', intitule='Excel avancé', proprietaire=self.compte)
        self.durand = Entreprise.objects.create(organisme=org, raison_sociale='Société Durand', siret='98765432100021',
                                                interlocuteur_prenom='Julie', interlocuteur_nom='Bernard',
                                                interlocuteur_role='RESSOURCES_HUMAINES')
        self.leroy = Entreprise.objects.create(organisme=org, raison_sociale='Atelier Leroy', siret='12345678900011')

        def apprenant(prenom, nom, entreprise=None):
            return Apprenant.objects.create(organisme=org, prenom=prenom, nom=nom, email=f'{prenom.lower()}@exemple.fr',
                                            statut='SALARIE' if entreprise else 'PARTICULIER', entreprise_cliente=entreprise)

        self.camille = apprenant('Camille', 'Martin', self.durand)
        self.hugo = apprenant('Hugo', 'Weber', self.durand)
        self.sophie = apprenant('Sophie', 'Leroy', self.leroy)
        self.thomas = apprenant('Thomas', 'Petit')
        self.session = Session.objects.create(formation=formation, date_debut=date(2026, 12, 3), date_fin=date(2026, 12, 5),
                                              lieu='Lyon', nombre_places=8)
        self.session.apprenants.set([self.camille, self.hugo, self.sophie, self.thomas])

    def lire(self):
        return self.client.get(f'/sessions/{self.session.pk}/entreprises/')

    def test_deux_entreprises_avec_salaries_tri_par_raison_sociale_et_sans_interlocuteur(self):
        reponse = self.lire()
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual(reponse.json()['entreprises'], [
            {'id': self.leroy.pk, 'raison_sociale': 'Atelier Leroy', 'interlocuteur': None, 'email': '',  # SCRUM-170
             'apprenants': [{'id': self.sophie.pk, 'prenom': 'Sophie', 'nom': 'Leroy'}]},
            {'id': self.durand.pk, 'raison_sociale': 'Société Durand',
             'interlocuteur': {'prenom': 'Julie', 'nom': 'Bernard', 'fonction': 'Ressources humaines'}, 'email': '',
             'apprenants': [{'id': self.camille.pk, 'prenom': 'Camille', 'nom': 'Martin'},
                            {'id': self.hugo.pk, 'prenom': 'Hugo', 'nom': 'Weber'}]},
        ])
        self.assertEqual(self.client.get(f'/sessions/{self.session.pk}/').json()['nombre_entreprises'], 2)

    def test_aucune_entreprise(self):
        self.session.apprenants.set([self.thomas])
        self.assertEqual(self.lire().json(), {'entreprises': []})

    def test_ajout_puis_retrait_d_un_salarie_fait_apparaitre_puis_disparaitre_son_entreprise(self):
        self.session.apprenants.set([self.thomas, self.camille])
        url = f'/sessions/{self.session.pk}/apprenants/'
        self.client.post(url, {'apprenants': [self.sophie.pk]}, content_type='application/json')
        self.assertEqual([e['raison_sociale'] for e in self.lire().json()['entreprises']], ['Atelier Leroy', 'Société Durand'])
        self.client.delete(f'{url}{self.sophie.pk}/')
        self.assertEqual([e['raison_sociale'] for e in self.lire().json()['entreprises']], ['Société Durand'])

    def test_session_d_un_autre_centre_404(self):
        connecter(self.client, 'autre@organisme.fr')
        reponse = self.lire()
        self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'SESSION_INTROUVABLE'))
