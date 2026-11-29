"""SCRUM-196 « Rechercher et filtrer les sessions » : GET /sessions/?recherche=&formation=&formateur=&modalite=."""

from datetime import date

from django.test import TestCase

from quali_formation.models import Formateur, Formation, Session
from quali_formation.tests import connecter


class RechercherSessionsTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        org = self.compte.organisme
        self.excel = Formation.objects.create(reference='F-1', intitule='Excel avancé', proprietaire=self.compte)
        self.anglais = Formation.objects.create(reference='F-2', intitule='Anglais professionnel', proprietaire=self.compte)
        self.lefevre = Formateur.objects.create(organisme=org, prenom='Hélène', nom='Lefèvre', email='h@exemple.fr')
        self.haddad = Formateur.objects.create(organisme=org, prenom='Nadia', nom='Haddad', email='n@exemple.fr')

        def session(formation, modalite, lieu, *formateurs):
            s = Session.objects.create(formation=formation, date_debut=date(2026, 12, 3), date_fin=date(2026, 12, 4),
                                       modalite=modalite, lieu=lieu, nombre_places=8)
            s.formateurs.set(formateurs)
            return s

        self.excel_lyon = session(self.excel, 'PRESENTIEL', 'Lyon', self.lefevre)
        self.excel_visio = session(self.excel, 'DISTANCIEL', '', self.haddad)
        self.anglais_visio = session(self.anglais, 'DISTANCIEL', '', self.lefevre, self.haddad)
        self.anglais_paris = session(self.anglais, 'MIXTE', 'Saint-Étienne', self.haddad)

    def ids(self, **params):
        reponse = self.client.get('/sessions/', params)
        self.assertEqual(reponse.status_code, 200)
        return sorted(s['id'] for s in reponse.json())

    def test_sans_critere_toutes_les_sessions_du_centre(self):
        tous = sorted(s.pk for s in (self.excel_lyon, self.excel_visio, self.anglais_visio, self.anglais_paris))
        self.assertEqual(self.ids(), tous)
        self.assertEqual(self.ids(recherche='  ', formation='', formateur='', modalite=''), tous)

    def test_recherche_nom_du_formateur_avec_ou_sans_accent_ni_casse(self):
        attendu = sorted([self.excel_lyon.pk, self.anglais_visio.pk])
        self.assertEqual(self.ids(recherche='lefevre'), attendu)
        self.assertEqual(self.ids(recherche='LEFÈVRE'), attendu)
        self.assertEqual(self.ids(recherche='hélène lef'), attendu)

    def test_recherche_intitule_et_lieu(self):
        self.assertEqual(self.ids(recherche='excel avance'), sorted([self.excel_lyon.pk, self.excel_visio.pk]))
        self.assertEqual(self.ids(recherche='saint-etienne'), [self.anglais_paris.pk])
        self.assertEqual(self.ids(recherche='introuvable'), [])

    def test_filtres_cumules_modalite_et_formation(self):
        self.assertEqual(self.ids(modalite='DISTANCIEL', formation=self.excel.pk), [self.excel_visio.pk])
        self.assertEqual(self.ids(modalite='DISTANCIEL'), sorted([self.excel_visio.pk, self.anglais_visio.pk]))

    def test_filtre_formateur_et_recherche(self):
        self.assertEqual(self.ids(formateur=self.lefevre.pk), sorted([self.excel_lyon.pk, self.anglais_visio.pk]))
        self.assertEqual(self.ids(formateur=self.lefevre.pk, recherche='anglais'), [self.anglais_visio.pk])

    def test_filtre_formateur_garde_tous_les_formateurs_de_la_session(self):
        session = next(s for s in self.client.get('/sessions/', {'formateur': self.lefevre.pk}).json()
                       if s['id'] == self.anglais_visio.pk)
        self.assertEqual([f['nom'] for f in session['formateurs_noms']], ['Haddad', 'Lefèvre'])

    def test_periode_au_moins_un_jour_dans_la_periode(self):
        Session.objects.filter(pk=self.excel_visio.pk).update(date_debut=date(2026, 11, 28), date_fin=date(2026, 12, 2))
        Session.objects.filter(pk=self.anglais_paris.pk).update(date_debut=date(2027, 1, 5), date_fin=date(2027, 1, 6))
        # Sessions du 3 au 4/12 : excel_lyon, anglais_visio ; 28/11 -> 2/12 : excel_visio ; 5 -> 6/01 : anglais_paris
        self.assertEqual(self.ids(du='2026-12-01', au='2026-12-31'),
                         sorted([self.excel_lyon.pk, self.excel_visio.pk, self.anglais_visio.pk]))
        self.assertEqual(self.ids(du='2026-12-02', au='2026-12-02'), [self.excel_visio.pk])  # bornes comprises
        self.assertEqual(self.ids(du='2026-12-05'), [self.anglais_paris.pk])
        self.assertEqual(self.ids(au='2026-11-30'), [self.excel_visio.pk])
        self.assertEqual(self.ids(du='2026-12-01', au='2026-12-31', modalite='DISTANCIEL'),
                         sorted([self.excel_visio.pk, self.anglais_visio.pk]))

    def test_periode_invalide_400(self):
        reponse = self.client.get('/sessions/', {'du': '2026-12-10', 'au': '2026-12-09'})
        self.assertEqual((reponse.status_code, reponse.json()),
                         (400, {'au': ['La date « au » doit être postérieure ou égale à la date « du ».']}))
        self.assertEqual(self.client.get('/sessions/', {'du': '10/12/2026'}).status_code, 400)

    def test_sessions_d_un_autre_centre_jamais_visibles(self):
        connecter(self.client, 'autre@organisme.fr')
        self.assertEqual(self.ids(), [])
        self.assertEqual(self.ids(recherche='excel'), [])
        self.assertEqual(self.ids(formation=self.excel.pk, formateur=self.lefevre.pk, modalite='PRESENTIEL'), [])

    def test_parametres_invalides_400(self):
        self.assertEqual(self.client.get('/sessions/', {'formation': 'abc'}).status_code, 400)
        self.assertEqual(self.client.get('/sessions/', {'modalite': 'AUTRE'}).status_code, 400)
