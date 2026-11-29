"""SCRUM-36 « Modifier une session » : PUT /sessions/<id>/ (informations de l'étape 1 de la création, sans formateurs
ni apprenants)."""

from datetime import date
from decimal import Decimal

from django.test import TestCase

from quali_formation.models import Apprenant, Formateur, Formation, Session
from quali_formation.tests import connecter


class ModifierSessionTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        org = self.compte.organisme
        self.formation = Formation.objects.create(reference='F-1', intitule='Excel avancé', proprietaire=self.compte)
        self.autre_formation = Formation.objects.create(reference='F-2', intitule='Word', proprietaire=self.compte)
        self.session = Session.objects.create(formation=self.formation, date_debut=date(2026, 12, 3),
                                              date_fin=date(2026, 12, 5), duree_heures=Decimal(21),
                                              modalite='PRESENTIEL', lieu='Lyon', nombre_places=8)
        self.apprenants = [Apprenant.objects.create(organisme=org, prenom=p, nom=n, email=f'{p}@exemple.fr')
                           for p, n in (('Paul', 'Garnier'), ('Inès', 'Moreau'), ('Léa', 'Roux'))]
        self.session.apprenants.set(self.apprenants)
        self.formateur = Formateur.objects.create(organisme=org, prenom='Nadia', nom='Haddad', email='n@exemple.fr')
        self.session.formateurs.add(self.formateur)

    def modifier(self, pk=None, **modif):
        corps = {'formation': self.formation.pk, 'date_debut': '2026-12-03', 'date_fin': '2026-12-05',
                 'duree_heures': '21', 'modalite': 'PRESENTIEL', 'lieu': 'Lyon', 'lien_classe_virtuelle': '',
                 'nombre_places': 8, **modif}
        return self.client.put(f'/sessions/{pk or self.session.pk}/', corps, content_type='application/json')

    def test_modification_reussie_renvoie_la_fiche_a_jour(self):
        reponse = self.modifier(formation=self.autre_formation.pk, date_debut='2026-12-10', date_fin='2026-12-13',
                                duree_heures='28', lieu='  Paris  ', nombre_places=12)
        self.assertEqual(reponse.status_code, 200)
        fiche = reponse.json()
        self.assertEqual((fiche['formation_intitule'], fiche['date_debut'], fiche['date_fin'], fiche['lieu'],
                          fiche['nombre_places'], fiche['nombre_jours']),
                         ('Word', '2026-12-10', '2026-12-13', 'Paris', 12, 4))
        self.session.refresh_from_db()
        self.assertEqual((self.session.duree_heures, self.session.formation), (Decimal(28), self.autre_formation))

    def test_formateurs_et_apprenants_inchanges_meme_si_envoyes(self):
        reponse = self.modifier(nombre_places=5, formateurs=[], apprenants=[])
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual(list(self.session.formateurs.all()), [self.formateur])
        self.assertEqual(set(self.session.apprenants.all()), set(self.apprenants))

    def test_passage_presentiel_a_distanciel(self):
        reponse = self.modifier(modalite='DISTANCIEL', lieu='', lien_classe_virtuelle='https://visio.exemple.fr/x')
        self.assertEqual(reponse.status_code, 200)
        self.session.refresh_from_db()
        self.assertEqual((self.session.modalite, self.session.lieu, self.session.lien_classe_virtuelle),
                         ('DISTANCIEL', '', 'https://visio.exemple.fr/x'))

    def assert_rien_modifie(self):
        self.session.refresh_from_db()
        self.assertEqual((self.session.date_debut, self.session.date_fin, self.session.nombre_places, self.session.lieu),
                         (date(2026, 12, 3), date(2026, 12, 5), 8, 'Lyon'))

    def test_places_inferieures_aux_inscrits_400(self):
        reponse = self.modifier(nombre_places=2, lieu='Paris')
        self.assertEqual(reponse.status_code, 400)
        self.assertEqual(reponse.json(), {
            'code': 'PLACES_INSUFFISANTES',
            'detail': "Le nombre de places ne peut pas être inférieur au nombre d'inscrits (3)"})
        self.assert_rien_modifie()

    def test_places_egales_aux_inscrits_acceptees(self):
        self.assertEqual(self.modifier(nombre_places=3).status_code, 200)

    def test_date_de_fin_avant_debut_400(self):
        reponse = self.modifier(date_debut='2026-12-10', date_fin='2026-12-09')
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'DATES_INVALIDES'))
        self.assertEqual(reponse.json()['detail'], 'La date de fin doit être postérieure ou égale à la date de début.')
        self.assert_rien_modifie()

    def test_champ_obligatoire_vide_400(self):
        reponse = self.modifier(lieu='  ', nombre_places=10)
        self.assertEqual(reponse.status_code, 400)
        self.assertEqual(reponse.json(), {'lieu': ['Ce champ est obligatoire.']})
        reponse = self.modifier(date_debut='')
        self.assertEqual(reponse.status_code, 400)
        self.assertIn('date_debut', reponse.json())
        self.assert_rien_modifie()

    def test_formation_d_un_autre_compte_404(self):
        autre = connecter(self.client.__class__(), 'autre@organisme.fr')
        formation = Formation.objects.create(reference='F-9', intitule='Autre', proprietaire=autre)
        reponse = self.modifier(formation=formation.pk)
        self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'FORMATION_INTROUVABLE'))
        self.assert_rien_modifie()

    def test_session_d_un_autre_centre_404(self):
        connecter(self.client, 'autre@organisme.fr')
        reponse = self.modifier(nombre_places=20)
        self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'SESSION_INTROUVABLE'))
        self.assert_rien_modifie()

    def test_session_inexistante_404(self):
        reponse = self.modifier(999999)
        self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'SESSION_INTROUVABLE'))

    def test_non_connecte_401(self):
        self.client.logout()
        self.assertEqual(self.modifier().status_code, 401)
